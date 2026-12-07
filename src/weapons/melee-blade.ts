import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import type { HitZone } from '../content/enemies.ts';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import { type SweptHitResult, sweepSphereAgainstEnemies } from '../physics/hand-colliders.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import {
  EMPTY_WEAPON_EVENTS,
  isEnemyTargetAlive,
  type MeleeBladeWeaponId,
  resolveWeaponUpVector,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from './types.ts';

export const BLADE_TRACK_HZ = 60;
export const BLADE_MAX_SUBSTEPS = 4;
/** Edge sample spacing kept below the smallest Goblin hit-zone diameter so no zone slips between samples. */
export const BLADE_EDGE_SAMPLE_SPACING_METERS = 0.03;
/** Max `|cos|` between swing velocity and blade-plane normal for an edge-aligned cleave (~45° off-plane). */
export const BLADE_EDGE_ALIGNMENT_MAX_COS = 0.7;
export const BLADE_FLAT_SLAP_DAMAGE_RATIO = 0.35;
export const BLADE_FLAT_SLAP_IMPULSE_RATIO = 0.5;
export const BLADE_MAX_SPEED_IMPULSE_SCALE = 1.6;
export const BLADE_TROLL_STAGGER_IMPULSE_MULTIPLIER = 1.6;
export const BLADE_SWING_REARM_RATIO = 0.6;

export interface MeleeBladeGeometry {
  /** Distance from grip to the start of the cutting edge along the blade axis. */
  readonly edgeStartMeters: number;
  /** Distance from grip to the tip of the cutting edge along the blade axis. */
  readonly edgeEndMeters: number;
  readonly edgeRadiusMeters: number;
}

export const MELEE_BLADE_GEOMETRY: Readonly<Record<MeleeBladeWeaponId, MeleeBladeGeometry>> =
  Object.freeze({
    sword: Object.freeze({
      edgeStartMeters: 0.04,
      edgeEndMeters: 0.04 + WEAPON_BY_ID.sword.bladeLengthMeters,
      edgeRadiusMeters: 0.012,
    }),
    battle_axe: Object.freeze({
      edgeStartMeters: 0.34 - WEAPON_BY_ID.battle_axe.bladeLengthMeters,
      edgeEndMeters: 0.34,
      edgeRadiusMeters: 0.02,
    }),
  });

export interface MeleeBladeState {
  readonly weaponId: MeleeBladeWeaponId;
  readonly hand: Handedness;
  readonly active: boolean;
  readonly swinging: boolean;
  readonly edgeAligned: boolean;
  readonly swingSpeed: number;
  readonly gripPosition: THREE.Vector3;
  readonly bladeAxis: THREE.Vector3;
  readonly upDirection: THREE.Vector3;
  readonly planeNormal: THREE.Vector3;
  readonly edgeStart: THREE.Vector3;
  readonly edgeTip: THREE.Vector3;
  readonly cleavedThisSwing: number;
}

export interface MeleeBladeController {
  readonly state: MeleeBladeState;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  reset(): void;
}

/**
 * Creates a dominant-hand Sword or Battle Axe controller. The blade's cutting edge is a
 * swept capsule sampled at `60 Hz` (sub-stepped between frames). A swing whose
 * center-of-percussion speed is `>= cleaveSpeedThreshold` (`1.8 m/s`) and whose velocity lies
 * in the blade plane cleaves the first limb or head it crosses on Goblins, Skeletons and Orcs;
 * Trolls take a torso blow with boosted impulse that forces a heavy ragdoll stagger.
 * Off-plane swings land as flat-of-blade slaps with reduced damage.
 */
export function createMeleeBladeController(weaponId: MeleeBladeWeaponId): MeleeBladeController {
  const spec = WEAPON_BY_ID[weaponId];
  const geometry = MELEE_BLADE_GEOMETRY[weaponId];
  const trackStepSec = 1 / BLADE_TRACK_HZ;
  const edgeLengthMeters = geometry.edgeEndMeters - geometry.edgeStartMeters;
  const percussionMeters = geometry.edgeStartMeters + edgeLengthMeters * 0.7;
  const edgeSampleCount = Math.max(
    2,
    Math.ceil(edgeLengthMeters / BLADE_EDGE_SAMPLE_SPACING_METERS) + 1,
  );

  const mutableState = {
    weaponId,
    hand: 'right' as Handedness,
    active: false,
    swinging: false,
    edgeAligned: false,
    swingSpeed: 0,
    gripPosition: new THREE.Vector3(),
    bladeAxis: new THREE.Vector3(0, 0, -1),
    upDirection: new THREE.Vector3(0, 1, 0),
    planeNormal: new THREE.Vector3(1, 0, 0),
    edgeStart: new THREE.Vector3(0, 0, -geometry.edgeStartMeters),
    edgeTip: new THREE.Vector3(0, 0, -geometry.edgeEndMeters),
    cleavedThisSwing: 0,
  };

  let hasPrevPose = false;
  let swingCooldownSec = 0;

  const prevGrip = new THREE.Vector3();
  const prevAxis = new THREE.Vector3(0, 0, -1);
  const subGripA = new THREE.Vector3();
  const subGripB = new THREE.Vector3();
  const subAxisA = new THREE.Vector3();
  const subAxisB = new THREE.Vector3();
  const sampleA = new THREE.Vector3();
  const sampleB = new THREE.Vector3();
  const scratchLever = new THREE.Vector3();
  const swingVelocity = new THREE.Vector3();
  const swingDir = new THREE.Vector3();

  const cleavedIds = new Set<string>();
  const aliveCandidates: WeaponEnemyTarget[] = [];
  const substepHits: SweptHitResult[] = [];
  const archetypeById = new Map<string, WeaponEnemyTarget['archetype']>();

  function resolveAxis(
    aimDir: THREE.Vector3,
    wristQuat: THREE.Quaternion,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    out.copy(aimDir);
    if (out.lengthSq() > 1e-8) return out.normalize();
    return out.set(0, 0, -1).applyQuaternion(wristQuat).normalize();
  }

  function resolvePlaneNormal(
    palmNormal: THREE.Vector3,
    wristQuat: THREE.Quaternion,
    axis: THREE.Vector3,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    // Hammer grip: the palm faces the blade's flat, so the palm normal is the blade-plane normal.
    out.copy(palmNormal);
    if (out.lengthSq() <= 1e-8) out.set(1, 0, 0).applyQuaternion(wristQuat);
    out.addScaledVector(axis, -out.dot(axis));
    if (out.lengthSq() <= 1e-8) {
      out.set(0, 1, 0).addScaledVector(axis, -axis.y);
      if (out.lengthSq() <= 1e-8) out.set(1, 0, 0);
    }
    return out.normalize();
  }

  function pickZone(
    hits: readonly SweptHitResult[],
    enemyId: string,
    preferLimb: boolean,
  ): SweptHitResult | null {
    let best: SweptHitResult | null = null;
    let bestLimb: SweptHitResult | null = null;
    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      if (hit.enemyId !== enemyId) continue;
      if (!best || hit.t < best.t) best = hit;
      if (hit.zone !== 'torso' && (!bestLimb || hit.t < bestLimb.t)) bestLimb = hit;
    }
    return preferLimb && bestLimb ? bestLimb : best;
  }

  function endSwing(): void {
    if (mutableState.swinging) {
      swingCooldownSec = spec.cooldownSec;
    }
    mutableState.swinging = false;
    mutableState.cleavedThisSwing = 0;
    cleavedIds.clear();
  }

  return {
    state: mutableState,

    reset() {
      mutableState.active = false;
      mutableState.swinging = false;
      mutableState.edgeAligned = false;
      mutableState.swingSpeed = 0;
      mutableState.gripPosition.set(0, 0, 0);
      mutableState.bladeAxis.set(0, 0, -1);
      mutableState.upDirection.set(0, 1, 0);
      mutableState.planeNormal.set(1, 0, 0);
      mutableState.edgeStart.set(0, 0, -geometry.edgeStartMeters);
      mutableState.edgeTip.set(0, 0, -geometry.edgeEndMeters);
      mutableState.cleavedThisSwing = 0;
      hasPrevPose = false;
      swingCooldownSec = 0;
      cleavedIds.clear();
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (swingCooldownSec > 0) swingCooldownSec = Math.max(0, swingCooldownSec - safeDt);

      const domHand = input.dominantHand;
      const dom = input[domHand];
      mutableState.hand = domHand;
      const tracked = dom.tracked && dom.gesture.tracked;
      if (!tracked) {
        mutableState.active = false;
        mutableState.swingSpeed = 0;
        hasPrevPose = false;
        endSwing();
        return EMPTY_WEAPON_EVENTS;
      }

      const g = dom.gesture;
      mutableState.active = true;
      mutableState.gripPosition.copy(g.wristPosition);
      resolveAxis(g.aimDirection, g.wristQuaternion, mutableState.bladeAxis);
      resolveWeaponUpVector(g, mutableState.bladeAxis, mutableState.upDirection);
      resolvePlaneNormal(
        g.palmNormal,
        g.wristQuaternion,
        mutableState.bladeAxis,
        mutableState.planeNormal,
      );
      mutableState.edgeStart
        .copy(mutableState.gripPosition)
        .addScaledVector(mutableState.bladeAxis, geometry.edgeStartMeters);
      mutableState.edgeTip
        .copy(mutableState.gripPosition)
        .addScaledVector(mutableState.bladeAxis, geometry.edgeEndMeters);

      // Center-of-percussion velocity = hand linear + angular x lever arm along the blade.
      scratchLever.copy(mutableState.bladeAxis).multiplyScalar(percussionMeters);
      swingVelocity
        .crossVectors(dom.currentVelocity.angular, scratchLever)
        .add(dom.currentVelocity.linear);
      const speed = swingVelocity.length();
      mutableState.swingSpeed = speed;
      if (speed > 1e-6) {
        swingDir.copy(swingVelocity).multiplyScalar(1 / speed);
        mutableState.edgeAligned =
          Math.abs(swingDir.dot(mutableState.planeNormal)) <= BLADE_EDGE_ALIGNMENT_MAX_COS;
      } else {
        swingDir.copy(mutableState.bladeAxis);
        mutableState.edgeAligned = false;
      }

      let events: WeaponCombatEvent[] | null = null;
      if (speed < spec.cleaveSpeedThreshold * BLADE_SWING_REARM_RATIO) {
        endSwing();
      }

      const canSwing =
        hasPrevPose &&
        speed >= spec.cleaveSpeedThreshold &&
        (mutableState.swinging || swingCooldownSec <= 0);

      if (canSwing) {
        if (!mutableState.swinging) {
          mutableState.swinging = true;
          mutableState.cleavedThisSwing = 0;
          cleavedIds.clear();
          events = [];
          events.push({
            type: 'blade_swing',
            hand: domHand,
            weaponId,
            tipPosition: [mutableState.edgeTip.x, mutableState.edgeTip.y, mutableState.edgeTip.z],
            speed,
            edgeAligned: mutableState.edgeAligned,
          });
        }

        aliveCandidates.length = 0;
        for (let i = 0; i < context.enemies.length; i += 1) {
          const enemy = context.enemies[i];
          if (!isEnemyTargetAlive(enemy) || cleavedIds.has(enemy.id)) continue;
          aliveCandidates.push(enemy);
          archetypeById.set(enemy.id, enemy.archetype);
        }

        const impulseScale = Math.min(
          BLADE_MAX_SPEED_IMPULSE_SCALE,
          speed / spec.cleaveSpeedThreshold,
        );
        const substeps = Math.max(
          1,
          Math.min(BLADE_MAX_SUBSTEPS, Math.ceil(safeDt / trackStepSec - 1e-6)),
        );

        for (let s = 0; s < substeps && aliveCandidates.length > 0; s += 1) {
          const t0 = s / substeps;
          const t1 = (s + 1) / substeps;
          subGripA.lerpVectors(prevGrip, mutableState.gripPosition, t0);
          subGripB.lerpVectors(prevGrip, mutableState.gripPosition, t1);
          subAxisA.lerpVectors(prevAxis, mutableState.bladeAxis, t0).normalize();
          subAxisB.lerpVectors(prevAxis, mutableState.bladeAxis, t1).normalize();

          // Gather every zone the whole edge crosses this substep before resolving per enemy.
          substepHits.length = 0;
          for (let k = 0; k < edgeSampleCount; k += 1) {
            const along = geometry.edgeStartMeters + (edgeLengthMeters * k) / (edgeSampleCount - 1);
            sampleA.copy(subGripA).addScaledVector(subAxisA, along);
            sampleB.copy(subGripB).addScaledVector(subAxisB, along);
            const sampleHits = sweepSphereAgainstEnemies(
              sampleA,
              sampleB,
              geometry.edgeRadiusMeters,
              aliveCandidates,
              { allZones: true },
            );
            for (let h = 0; h < sampleHits.length; h += 1) substepHits.push(sampleHits[h]);
          }

          {
            const hits = substepHits;
            for (let h = 0; h < hits.length; h += 1) {
              const enemyId = hits[h].enemyId;
              if (cleavedIds.has(enemyId)) continue;
              if (mutableState.cleavedThisSwing >= spec.maxCleavedTargets) break;

              const isTroll = archetypeById.get(enemyId) === 'troll_brute';
              const aligned = mutableState.edgeAligned;
              const chosen = pickZone(hits, enemyId, aligned && !isTroll);
              if (!chosen) continue;

              let zone: HitZone = chosen.zone;
              let damage = spec.damage;
              let impulseMag = spec.impulse * impulseScale;
              if (isTroll) {
                zone = 'torso';
                if (aligned) impulseMag *= BLADE_TROLL_STAGGER_IMPULSE_MULTIPLIER;
              }
              if (!aligned) {
                zone = 'torso';
                damage = Math.round(spec.damage * BLADE_FLAT_SLAP_DAMAGE_RATIO * 100) / 100;
                impulseMag *= BLADE_FLAT_SLAP_IMPULSE_RATIO;
              }

              cleavedIds.add(enemyId);
              mutableState.cleavedThisSwing += 1;
              for (let c = 0; c < aliveCandidates.length; c += 1) {
                if (aliveCandidates[c].id === enemyId) {
                  aliveCandidates[c] = aliveCandidates[aliveCandidates.length - 1];
                  aliveCandidates.length -= 1;
                  break;
                }
              }

              events ??= [];
              events.push({
                type: 'hit',
                hand: domHand,
                weaponId,
                enemyId,
                zone,
                damage,
                impulse: [
                  swingDir.x * impulseMag,
                  swingDir.y * impulseMag,
                  swingDir.z * impulseMag,
                ],
                hitPosition: [chosen.hitX, chosen.hitY, chosen.hitZ],
                isCrit: zone === 'head',
              });
              events.push({ type: 'haptic', hand: domHand, preset: 'hit' });
            }
          }
        }
        substepHits.length = 0;
        archetypeById.clear();
      }

      prevGrip.copy(mutableState.gripPosition);
      prevAxis.copy(mutableState.bladeAxis);
      hasPrevPose = true;

      return events ?? EMPTY_WEAPON_EVENTS;
    },
  };
}
