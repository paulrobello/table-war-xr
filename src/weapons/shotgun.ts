import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import { sweepSphereAgainstEnemies } from '../physics/hand-colliders.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import {
  EMPTY_WEAPON_EVENTS,
  isEnemyTargetAlive,
  otherHandedness,
  resolveWeaponUpVector,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from './types.ts';

export const SHOTGUN_RANGE_METERS = 1.6;
export const SHOTGUN_PELLET_RADIUS_METERS = 0.012;
export const SHOTGUN_TRIGGER_PRESS_THRESHOLD = 0.65;
export const SHOTGUN_TRIGGER_RESET_THRESHOLD = 0.35;
export const SHOTGUN_CLOSE_RANGE_METERS = 0.35;
export const SHOTGUN_CLOSE_RANGE_DAMAGE_MULTIPLIER = 1.5;
export const SHOTGUN_CLOSE_RANGE_IMPULSE_MULTIPLIER = 1.6;
export const SHOTGUN_FAR_IMPULSE_RATIO = 0.4;
export const SHOTGUN_FORE_END_OFFSET_METERS = 0.15;
export const SHOTGUN_PUMP_GRAB_RADIUS_METERS = 0.1;
export const SHOTGUN_PUMP_STROKE_METERS = 0.06;
export const SHOTGUN_WRIST_SNAP_ANGULAR_X = -4.0;
export const SHOTGUN_WRIST_SNAP_LINEAR_Y = -1.5;
export const SHOTGUN_RECOIL_DECAY_SEC = 0.3;

export interface ShotgunPellet {
  active: boolean;
  readonly origin: THREE.Vector3;
  readonly direction: THREE.Vector3;
  hitEnemyId: string;
  travelMeters: number;
}

export interface ShotgunState {
  readonly hand: Handedness;
  readonly aimActive: boolean;
  readonly gripOrigin: THREE.Vector3;
  readonly muzzleOrigin: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  readonly upDirection: THREE.Vector3;
  readonly ammo: number;
  readonly magazineSize: number;
  readonly reloading: boolean;
  readonly reloadProgress: number;
  readonly recoilKick: number;
  readonly triggerArmed: boolean;
  readonly pumpGripped: boolean;
  readonly pellets: readonly ShotgunPellet[];
}

export interface ShotgunController {
  readonly state: ShotgunState;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  reset(): void;
}

/**
 * Deterministic unit-cone pellet layout: one center pellet plus a ring at half the
 * spread cone, giving exactly `pelletCount` pellets per blast.
 */
export function computeShotgunPelletOffsets(
  pelletCount: number,
  spreadConeRadians: number,
): readonly (readonly [number, number])[] {
  const offsets: [number, number][] = [[0, 0]];
  const ringCount = Math.max(0, pelletCount - 1);
  const ringAngle = spreadConeRadians * 0.5;
  for (let i = 0; i < ringCount; i += 1) {
    const theta = (i / ringCount) * Math.PI * 2;
    offsets.push([Math.cos(theta) * ringAngle, Math.sin(theta) * ringAngle]);
  }
  return Object.freeze(offsets.map((o) => Object.freeze(o) as readonly [number, number]));
}

/**
 * Creates the dominant-hand Blunderbuss: trigger hysteresis (`0.65 / 0.35`) fires a
 * `7`-pellet swept cone; each pellet is a continuous sphere sweep, so pellets clustering
 * on one enemy stack damage. Point-blank blasts (`<= 0.35 m`) multiply damage and knockback
 * for torso splits and limb gibs. Reload via a two-hand pump stroke (off-hand grips the
 * fore-end and pulls back `>= 0.06 m`), a downward wrist snap, or auto-reload when empty.
 */
export function createShotgunController(): ShotgunController {
  const spec = WEAPON_BY_ID.shotgun;
  const pelletOffsets = computeShotgunPelletOffsets(spec.pelletCount, spec.spreadConeRadians);

  const pellets: ShotgunPellet[] = [];
  for (let i = 0; i < spec.pelletCount; i += 1) {
    pellets.push({
      active: false,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, -1),
      hitEnemyId: '',
      travelMeters: 0,
    });
  }

  const mutableState = {
    hand: 'right' as Handedness,
    aimActive: false,
    gripOrigin: new THREE.Vector3(),
    muzzleOrigin: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(0, 0, -1),
    upDirection: new THREE.Vector3(0, 1, 0),
    ammo: spec.magazineSize,
    magazineSize: spec.magazineSize,
    reloading: false,
    reloadProgress: 0,
    recoilKick: 0,
    triggerArmed: true,
    pumpGripped: false,
    pellets: pellets as readonly ShotgunPellet[],
  };

  let fireCooldownSec = 0;
  let reloadElapsedSec = 0;
  let pumpStartAxial = 0;

  const scratchRight = new THREE.Vector3();
  const scratchUp = new THREE.Vector3();
  const scratchSweepOrigin = new THREE.Vector3();
  const scratchEnd = new THREE.Vector3();
  const scratchForeEnd = new THREE.Vector3();
  const scratchOffPos = new THREE.Vector3();
  const aliveEnemies: WeaponEnemyTarget[] = [];

  function completeReload(
    hand: Handedness,
    method: 'auto' | 'pump' | 'wrist_snap',
    events: WeaponCombatEvent[],
  ): void {
    if (method !== 'auto') {
      events.push({ type: 'p6_reload_start', hand, weaponId: 'shotgun', method, durationSec: 0 });
    }
    mutableState.reloading = false;
    mutableState.reloadProgress = 0;
    reloadElapsedSec = 0;
    mutableState.ammo = spec.magazineSize;
    events.push({ type: 'p6_reload_complete', hand, weaponId: 'shotgun', ammo: spec.magazineSize });
    events.push({ type: 'haptic', hand, preset: 'confirm' });
  }

  function fireBlast(
    hand: Handedness,
    context: WeaponStepContext,
    events: WeaponCombatEvent[],
  ): void {
    mutableState.triggerArmed = false;
    mutableState.ammo -= 1;
    mutableState.recoilKick = 1.0;
    fireCooldownSec = spec.cooldownSec;

    events.push({
      type: 'shotgun_blast',
      hand,
      origin: [
        mutableState.muzzleOrigin.x,
        mutableState.muzzleOrigin.y,
        mutableState.muzzleOrigin.z,
      ],
      direction: [
        mutableState.aimDirection.x,
        mutableState.aimDirection.y,
        mutableState.aimDirection.z,
      ],
      pelletCount: spec.pelletCount,
      remainingAmmo: mutableState.ammo,
      magazineSize: spec.magazineSize,
    });
    events.push({ type: 'haptic', hand, preset: 'hit' });

    scratchUp.set(0, 1, 0);
    scratchRight.crossVectors(mutableState.aimDirection, scratchUp);
    if (scratchRight.lengthSq() <= 1e-6) {
      scratchRight.set(1, 0, 0);
    } else {
      scratchRight.normalize();
    }
    scratchUp.crossVectors(scratchRight, mutableState.aimDirection).normalize();

    aliveEnemies.length = 0;
    for (let i = 0; i < context.enemies.length; i += 1) {
      const enemy = context.enemies[i];
      if (isEnemyTargetAlive(enemy)) aliveEnemies.push(enemy);
    }

    for (let p = 0; p < pellets.length; p += 1) {
      const pellet = pellets[p];
      const offset = pelletOffsets[p];
      pellet.active = true;
      pellet.hitEnemyId = '';
      pellet.travelMeters = SHOTGUN_RANGE_METERS;
      pellet.origin.copy(mutableState.muzzleOrigin);
      pellet.direction
        .copy(mutableState.aimDirection)
        .addScaledVector(scratchRight, Math.tan(offset[0]))
        .addScaledVector(scratchUp, Math.tan(offset[1]))
        .normalize();

      if (aliveEnemies.length === 0) continue;
      // Start the pellet sweep at the barrel breech (grip + barrelY) so point-blank enemies
      // standing inside the 23 cm barrel length still get blasted cleanly.
      scratchSweepOrigin.copy(mutableState.gripOrigin).addScaledVector(scratchUp, 0.042);
      scratchEnd.copy(scratchSweepOrigin).addScaledVector(pellet.direction, SHOTGUN_RANGE_METERS);
      const hits = sweepSphereAgainstEnemies(
        scratchSweepOrigin,
        scratchEnd,
        SHOTGUN_PELLET_RADIUS_METERS,
        aliveEnemies,
      );
      if (hits.length === 0) continue;
      const hit = hits[0];
      const distance = hit.t * SHOTGUN_RANGE_METERS;
      pellet.hitEnemyId = hit.enemyId;
      pellet.travelMeters = distance;

      const closeRange = distance <= SHOTGUN_CLOSE_RANGE_METERS;
      const falloff = closeRange
        ? SHOTGUN_CLOSE_RANGE_IMPULSE_MULTIPLIER
        : 1 -
          (1 - SHOTGUN_FAR_IMPULSE_RATIO) *
            Math.min(
              1,
              (distance - SHOTGUN_CLOSE_RANGE_METERS) /
                (SHOTGUN_RANGE_METERS - SHOTGUN_CLOSE_RANGE_METERS),
            );
      const damage = closeRange
        ? Math.round(spec.damage * SHOTGUN_CLOSE_RANGE_DAMAGE_MULTIPLIER * 100) / 100
        : spec.damage;
      const impulseMag = spec.impulse * falloff;
      events.push({
        type: 'hit',
        hand,
        weaponId: 'shotgun',
        enemyId: hit.enemyId,
        zone: hit.zone,
        damage,
        impulse: [
          pellet.direction.x * impulseMag,
          pellet.direction.y * impulseMag + (closeRange ? 1.5 : 0),
          pellet.direction.z * impulseMag,
        ],
        hitPosition: [hit.hitX, hit.hitY, hit.hitZ],
        isCrit: hit.zone === 'head',
      });
    }

    if (mutableState.ammo === 0) {
      mutableState.reloading = true;
      mutableState.reloadProgress = 0;
      reloadElapsedSec = 0;
      events.push({
        type: 'p6_reload_start',
        hand,
        weaponId: 'shotgun',
        method: 'auto',
        durationSec: spec.reloadDurationSec,
      });
    }
  }

  return {
    state: mutableState,

    reset() {
      mutableState.aimActive = false;
      mutableState.muzzleOrigin.set(0, 0, 0);
      mutableState.aimDirection.set(0, 0, -1);
      mutableState.upDirection.set(0, 1, 0);
      mutableState.ammo = spec.magazineSize;
      mutableState.reloading = false;
      mutableState.reloadProgress = 0;
      mutableState.recoilKick = 0;
      mutableState.triggerArmed = true;
      mutableState.pumpGripped = false;
      for (let i = 0; i < pellets.length; i += 1) pellets[i].active = false;
      fireCooldownSec = 0;
      reloadElapsedSec = 0;
      pumpStartAxial = 0;
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (fireCooldownSec > 0) fireCooldownSec = Math.max(0, fireCooldownSec - safeDt);
      if (mutableState.recoilKick > 0 && safeDt > 0) {
        mutableState.recoilKick = Math.max(
          0,
          mutableState.recoilKick - safeDt / SHOTGUN_RECOIL_DECAY_SEC,
        );
        if (mutableState.recoilKick === 0) {
          for (let i = 0; i < pellets.length; i += 1) pellets[i].active = false;
        }
      }

      const domHand = input.dominantHand;
      const dom = input[domHand];
      const off = input[otherHandedness(domHand)];
      mutableState.hand = domHand;
      let events: WeaponCombatEvent[] | null = null;

      if (mutableState.reloading && safeDt > 0) {
        reloadElapsedSec += safeDt;
        mutableState.reloadProgress = Math.min(1, reloadElapsedSec / spec.reloadDurationSec);
        if (reloadElapsedSec >= spec.reloadDurationSec) {
          events ??= [];
          completeReload(domHand, 'auto', events);
        }
      }

      if (!(dom.tracked && dom.gesture.tracked)) {
        mutableState.aimActive = false;
        mutableState.pumpGripped = false;
        return events ?? EMPTY_WEAPON_EVENTS;
      }

      const g = dom.gesture;
      mutableState.gripOrigin.copy(g.sourceKind === 'controller' ? g.wristPosition : g.aimOrigin);
      mutableState.aimDirection.copy(g.aimDirection);
      if (mutableState.aimDirection.lengthSq() > 1e-8) {
        mutableState.aimDirection.normalize();
      } else {
        mutableState.aimDirection.set(0, 0, -1).applyQuaternion(g.wristQuaternion).normalize();
      }
      // Compute true barrel muzzle matching shotgun.glb muzzleSocket (0, +0.042, +0.234)
      // using the hand/controller's rolled up vector.
      resolveWeaponUpVector(g, mutableState.aimDirection, mutableState.upDirection);
      scratchUp.copy(mutableState.upDirection);
      scratchRight.crossVectors(scratchUp, mutableState.aimDirection).normalize();
      mutableState.muzzleOrigin
        .copy(mutableState.gripOrigin)
        .addScaledVector(scratchUp, 0.042)
        .addScaledVector(mutableState.aimDirection, 0.234);
      mutableState.aimActive = g.pistolPoseActive;

      if (g.triggerCurl < SHOTGUN_TRIGGER_RESET_THRESHOLD) mutableState.triggerArmed = true;

      // Two-hand pump: off-hand grips the fore-end, then strokes back toward the stock.
      const offTracked = off.tracked && off.gesture.tracked;
      const offGrip = offTracked && (off.gesture.pinchActive || off.gesture.fistActive);
      if (offGrip) {
        scratchOffPos.copy(
          off.gesture.pinchActive ? off.gesture.pinchMidpoint : off.gesture.wristPosition,
        );
        const axial = scratchEnd
          .subVectors(scratchOffPos, mutableState.gripOrigin)
          .dot(mutableState.aimDirection);
        if (!mutableState.pumpGripped) {
          scratchForeEnd
            .copy(mutableState.gripOrigin)
            .addScaledVector(mutableState.aimDirection, SHOTGUN_FORE_END_OFFSET_METERS);
          if (
            scratchOffPos.distanceToSquared(scratchForeEnd) <=
            SHOTGUN_PUMP_GRAB_RADIUS_METERS * SHOTGUN_PUMP_GRAB_RADIUS_METERS
          ) {
            mutableState.pumpGripped = true;
            pumpStartAxial = axial;
          }
        } else if (pumpStartAxial - axial >= SHOTGUN_PUMP_STROKE_METERS) {
          pumpStartAxial = axial;
          if (mutableState.ammo < spec.magazineSize) {
            events ??= [];
            completeReload(domHand, 'pump', events);
            return events;
          }
        }
      } else {
        mutableState.pumpGripped = false;
      }

      // Wrist-snap reload (one-handed) when the magazine is below full.
      if (
        mutableState.ammo < spec.magazineSize &&
        g.triggerCurl < SHOTGUN_TRIGGER_RESET_THRESHOLD &&
        (dom.currentVelocity.angular.x < SHOTGUN_WRIST_SNAP_ANGULAR_X ||
          dom.currentVelocity.linear.y < SHOTGUN_WRIST_SNAP_LINEAR_Y)
      ) {
        events ??= [];
        completeReload(domHand, 'wrist_snap', events);
        return events;
      }

      if (
        g.pistolPoseActive &&
        !mutableState.reloading &&
        mutableState.ammo > 0 &&
        fireCooldownSec <= 0 &&
        mutableState.triggerArmed &&
        g.triggerCurl > SHOTGUN_TRIGGER_PRESS_THRESHOLD
      ) {
        events ??= [];
        fireBlast(domHand, context, events);
      }

      return events ?? EMPTY_WEAPON_EVENTS;
    },
  };
}
