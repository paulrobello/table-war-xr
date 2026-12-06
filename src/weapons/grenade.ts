import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import type { HitZone } from '../content/enemies.ts';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import { sweepSphereAgainstEnemies } from '../physics/hand-colliders.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import {
  distanceSqToEnemySpine,
  EMPTY_WEAPON_EVENTS,
  type GrenadeDetonationMode,
  getEnemyHeightMeters,
  isEnemyTargetAlive,
  otherHandedness,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from './types.ts';

export const GRENADE_PIN_PULL_RADIUS_METERS = 0.09;
export const GRENADE_BODY_RADIUS_METERS = 0.02;
export const GRENADE_GRAVITY_Y = -9.81;
export const GRENADE_FLIGHT_SUBSTEP_SEC = 1 / 120;
export const GRENADE_MAX_FLIGHT_SUBSTEPS = 4;
export const GRENADE_EDGE_FALLOFF_RATIO = 0.5;
export const GRENADE_SHRAPNEL_DAMAGE_RATIO = 0.05;
export const GRENADE_SHRAPNEL_IMPULSE_MULTIPLIER = 1.6;
export const GRENADE_UPWARD_LAUNCH_BIAS = 0.6;
export const GRENADE_TORSO_HEIGHT_RATIO = 0.6;

/** Limb order shredded by shrapnel before the fatal core blast hits the torso. */
export const GRENADE_SHRAPNEL_ZONES: readonly HitZone[] = Object.freeze([
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
]);

export type GrenadePhase = 'ready' | 'lit' | 'thrown' | 'cooldown';

export interface GrenadeState {
  readonly hand: Handedness;
  readonly phase: GrenadePhase;
  readonly mode: GrenadeDetonationMode;
  readonly gripped: boolean;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly fuseRemainingSec: number;
  readonly cooldownRemainingSec: number;
  readonly resting: boolean;
}

export interface GrenadeController {
  readonly state: GrenadeState;
  setMode(mode: GrenadeDetonationMode): void;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  reset(): void;
}

/**
 * Creates the Alchemical Fire/Shrapnel Grenade controller. The dominant hand grips the
 * grenade (fist or pinch); an off-hand pinch within `0.09 m` pulls the pin and lights the
 * `2.2 s` fuse. Releasing the grip throws it ballistically with the velocity tracker's
 * `releaseVelocity` (x `throwAssistMultiplier`). In `fuse` mode it rests on the table until the
 * fuse expires; in `impact` mode it detonates on first enemy or table contact. The blast
 * shreds every enemy whose body is within `0.28 m`: shrapnel limb hits first, then a core
 * torso blast that launches the remains as ragdolls.
 */
export function createGrenadeController(): GrenadeController {
  const spec = WEAPON_BY_ID.grenade;
  const pinRadiusSq = GRENADE_PIN_PULL_RADIUS_METERS * GRENADE_PIN_PULL_RADIUS_METERS;
  const blastRadiusSq = spec.blastRadiusMeters * spec.blastRadiusMeters;

  const mutableState = {
    hand: 'right' as Handedness,
    phase: 'ready' as GrenadePhase,
    mode: 'fuse' as GrenadeDetonationMode,
    gripped: false,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    fuseRemainingSec: spec.fuseSec,
    cooldownRemainingSec: 0,
    resting: false,
  };

  let prevGrip = false;
  let prevOffPinch = false;

  const prevFlightPos = new THREE.Vector3();
  const blastDir = new THREE.Vector3();
  const heldAimDir = new THREE.Vector3();
  const heldUp = new THREE.Vector3(0, 1, 0);
  const aliveCandidates: WeaponEnemyTarget[] = [];

  function enterCooldown(): void {
    mutableState.phase = 'cooldown';
    mutableState.cooldownRemainingSec = spec.cooldownSec;
    mutableState.fuseRemainingSec = spec.fuseSec;
    mutableState.velocity.set(0, 0, 0);
    mutableState.resting = false;
  }

  function buildAlive(enemies: readonly WeaponEnemyTarget[]): void {
    aliveCandidates.length = 0;
    for (let i = 0; i < enemies.length; i += 1) {
      if (isEnemyTargetAlive(enemies[i])) aliveCandidates.push(enemies[i]);
    }
  }

  function detonate(
    hand: Handedness,
    trigger: 'fuse' | 'impact',
    context: WeaponStepContext,
    events: WeaponCombatEvent[],
  ): void {
    const bx = mutableState.position.x;
    const by = mutableState.position.y;
    const bz = mutableState.position.z;
    const detonateIndex = events.length;
    events.push({
      type: 'grenade_detonate',
      hand,
      position: [bx, by, bz],
      radiusMeters: spec.blastRadiusMeters,
      trigger,
      enemiesCaught: 0,
    });

    let caught = 0;
    for (let i = 0; i < context.enemies.length; i += 1) {
      const enemy = context.enemies[i];
      if (!isEnemyTargetAlive(enemy)) continue;
      const distSq = distanceSqToEnemySpine(bx, by, bz, enemy);
      if (distSq > blastRadiusSq) continue;
      caught += 1;

      const distance = Math.sqrt(distSq);
      const falloff = 1 - (1 - GRENADE_EDGE_FALLOFF_RATIO) * (distance / spec.blastRadiusMeters);
      const torsoY = enemy.y + getEnemyHeightMeters(enemy.archetype) * GRENADE_TORSO_HEIGHT_RATIO;
      blastDir.set(enemy.x - bx, Math.max(0, torsoY - by), enemy.z - bz);
      if (blastDir.lengthSq() <= 1e-8) blastDir.set(0, 1, 0);
      blastDir.normalize();
      blastDir.y += GRENADE_UPWARD_LAUNCH_BIAS;
      blastDir.normalize();

      const shrapnelDamage = Math.round(spec.damage * GRENADE_SHRAPNEL_DAMAGE_RATIO * 100) / 100;
      const shrapnelImpulse = spec.impulse * GRENADE_SHRAPNEL_IMPULSE_MULTIPLIER;
      for (let z = 0; z < GRENADE_SHRAPNEL_ZONES.length; z += 1) {
        events.push({
          type: 'hit',
          hand,
          weaponId: 'grenade',
          enemyId: enemy.id,
          zone: GRENADE_SHRAPNEL_ZONES[z],
          damage: shrapnelDamage,
          impulse: [
            blastDir.x * shrapnelImpulse,
            blastDir.y * shrapnelImpulse,
            blastDir.z * shrapnelImpulse,
          ],
          hitPosition: [enemy.x, torsoY, enemy.z],
          isCrit: false,
        });
      }

      const coreDamage = Math.round(spec.damage * falloff * 100) / 100;
      const coreImpulse = spec.impulse * falloff;
      events.push({
        type: 'hit',
        hand,
        weaponId: 'grenade',
        enemyId: enemy.id,
        zone: 'torso',
        damage: coreDamage,
        impulse: [blastDir.x * coreImpulse, blastDir.y * coreImpulse, blastDir.z * coreImpulse],
        hitPosition: [enemy.x, torsoY, enemy.z],
        isCrit: false,
      });
    }

    events[detonateIndex] = {
      type: 'grenade_detonate',
      hand,
      position: [bx, by, bz],
      radiusMeters: spec.blastRadiusMeters,
      trigger,
      enemiesCaught: caught,
    };
    events.push({ type: 'haptic', hand, preset: 'hit' });
    enterCooldown();
  }

  return {
    state: mutableState,

    setMode(mode) {
      if (mutableState.phase === 'ready' || mutableState.phase === 'cooldown') {
        mutableState.mode = mode;
      }
    },

    reset() {
      mutableState.phase = 'ready';
      mutableState.gripped = false;
      mutableState.position.set(0, 0, 0);
      mutableState.velocity.set(0, 0, 0);
      mutableState.fuseRemainingSec = spec.fuseSec;
      mutableState.cooldownRemainingSec = 0;
      mutableState.resting = false;
      prevGrip = false;
      prevOffPinch = false;
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      const domHand = input.dominantHand;
      const dom = input[domHand];
      const off = input[otherHandedness(domHand)];
      mutableState.hand = domHand;
      const domTracked = dom.tracked && dom.gesture.tracked;
      const offTracked = off.tracked && off.gesture.tracked;
      const grip = domTracked && (dom.gesture.fistActive || dom.gesture.pinchActive);
      const gripRising = grip && !prevGrip;
      const offPinch = offTracked && off.gesture.pinchActive;
      const offPinchRising = offPinch && !prevOffPinch;
      const gripReleased = prevGrip && !grip;
      prevGrip = grip;
      prevOffPinch = offPinch;
      mutableState.gripped = grip;

      let events: WeaponCombatEvent[] | null = null;

      if (mutableState.phase === 'cooldown') {
        mutableState.cooldownRemainingSec = Math.max(0, mutableState.cooldownRemainingSec - safeDt);
        if (mutableState.cooldownRemainingSec <= 0) mutableState.phase = 'ready';
        return EMPTY_WEAPON_EVENTS;
      }

      if (mutableState.phase === 'thrown') {
        mutableState.fuseRemainingSec = Math.max(0, mutableState.fuseRemainingSec - safeDt);
        if (!mutableState.resting && safeDt > 0) {
          const substeps = Math.max(
            1,
            Math.min(
              GRENADE_MAX_FLIGHT_SUBSTEPS,
              Math.ceil(safeDt / GRENADE_FLIGHT_SUBSTEP_SEC - 1e-6),
            ),
          );
          const subDt = safeDt / substeps;
          for (let s = 0; s < substeps; s += 1) {
            prevFlightPos.copy(mutableState.position);
            mutableState.velocity.y += GRENADE_GRAVITY_Y * subDt;
            mutableState.position.addScaledVector(mutableState.velocity, subDt);

            if (mutableState.mode === 'impact') {
              buildAlive(context.enemies);
              const hits = sweepSphereAgainstEnemies(
                prevFlightPos,
                mutableState.position,
                GRENADE_BODY_RADIUS_METERS,
                aliveCandidates,
              );
              if (hits.length > 0) {
                mutableState.position.set(hits[0].hitX, hits[0].hitY, hits[0].hitZ);
                events ??= [];
                detonate(domHand, 'impact', context, events);
                return events;
              }
            }

            if (mutableState.position.y <= 0) {
              mutableState.position.y = 0;
              if (mutableState.mode === 'impact') {
                events ??= [];
                detonate(domHand, 'impact', context, events);
                return events;
              }
              mutableState.velocity.set(0, 0, 0);
              mutableState.resting = true;
              break;
            }
          }
        }
        if (mutableState.fuseRemainingSec <= 0) {
          events ??= [];
          detonate(domHand, 'fuse', context, events);
          return events;
        }
        return events ?? EMPTY_WEAPON_EVENTS;
      }

      if (domTracked) {
        heldAimDir.copy(dom.gesture.aimDirection);
        if (heldAimDir.lengthSq() > 1e-8) heldAimDir.normalize();
        else heldAimDir.set(0, 0, -1);
        // Offset the held grenade forward and slightly above the controller/palm so it is clearly visible.
        mutableState.position
          .copy(dom.gesture.wristPosition)
          .addScaledVector(heldAimDir, 0.055)
          .addScaledVector(heldUp, 0.045);
      }

      if (mutableState.phase === 'ready') {
        const twoHandPinPull =
          grip &&
          offPinchRising &&
          off.gesture.pinchMidpoint.distanceToSquared(mutableState.position) <= pinRadiusSq;
        // Single-hand pinch/trigger press also primes the grenade immediately so controller and
        // one-handed players can cook & throw effortlessly without needing a 2-hand pin pull.
        const singleHandPrime = domTracked && dom.gesture.pinchActive && gripRising;
        if (twoHandPinPull || singleHandPrime) {
          mutableState.phase = 'lit';
          mutableState.fuseRemainingSec = spec.fuseSec;
          events = [];
          events.push({
            type: 'grenade_ignite',
            hand: domHand,
            position: [mutableState.position.x, mutableState.position.y, mutableState.position.z],
            fuseSec: spec.fuseSec,
            mode: mutableState.mode,
          });
          events.push({
            type: 'haptic',
            hand: twoHandPinPull ? otherHandedness(domHand) : domHand,
            preset: 'press',
          });
        }
        return events ?? EMPTY_WEAPON_EVENTS;
      }

      // phase === 'lit': fuse burns in hand (cooking) until thrown.
      mutableState.fuseRemainingSec = Math.max(0, mutableState.fuseRemainingSec - safeDt);
      if (gripReleased) {
        const assist = spec.throwAssistMultiplier;
        mutableState.velocity.copy(dom.releaseVelocity.linear).multiplyScalar(assist);
        // If released gently (e.g. controller trigger release without a hard arm swing), give it
        // a clean forward lob along the hand's aiming line so it arcs onto the arena.
        if (mutableState.velocity.length() < 1.8) {
          heldAimDir.copy(dom.gesture.aimDirection);
          if (heldAimDir.lengthSq() > 1e-8) heldAimDir.normalize();
          else heldAimDir.set(0, 0, -1);
          mutableState.velocity.copy(heldAimDir).multiplyScalar(2.6);
          mutableState.velocity.y = Math.max(mutableState.velocity.y + 1.4, 1.4);
        }
        mutableState.phase = 'thrown';
        mutableState.resting = false;
        events = [];
        events.push({
          type: 'grenade_throw',
          hand: domHand,
          position: [mutableState.position.x, mutableState.position.y, mutableState.position.z],
          velocity: [mutableState.velocity.x, mutableState.velocity.y, mutableState.velocity.z],
        });
        events.push({ type: 'haptic', hand: domHand, preset: 'press' });
        return events;
      }
      if (mutableState.fuseRemainingSec <= 0) {
        events = [];
        detonate(domHand, 'fuse', context, events);
        return events;
      }
      return EMPTY_WEAPON_EVENTS;
    },
  };
}
