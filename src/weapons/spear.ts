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

export const SPEAR_TIP_OFFSET_METERS = 0.28;
export const SPEAR_BUTT_OFFSET_METERS = -0.18;
export const SPEAR_TIP_RADIUS_METERS = 0.065;
export const SPEAR_IMPALE_SOCKET_SPACING_METERS = 0.055;
export const SPEAR_FLICK_SPEED_THRESHOLD = 2.2;
export const SPEAR_THROW_SPEED_THRESHOLD = 1.4;
export const SPEAR_GRAVITY_Y = -4.5;
export const SPEAR_TWO_HAND_STABILIZE_RADIUS = 0.25;
export const SPEAR_TWO_HAND_DAMAGE_MULTIPLIER = 1.15;

export type SpearMode = 'held' | 'thrown';

export interface ImpaledSocketState {
  readonly enemyId: string;
  readonly socketIndex: number;
  readonly position: THREE.Vector3;
}

export interface SpearState {
  readonly mode: SpearMode;
  readonly hand: Handedness;
  readonly twoHandStabilized: boolean;
  readonly gripPosition: THREE.Vector3;
  readonly tipPosition: THREE.Vector3;
  readonly shaftDirection: THREE.Vector3;
  readonly upDirection?: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly throwElapsedSec: number;
  readonly pinned: boolean;
  readonly impaled: readonly ImpaledSocketState[];
}

export interface SpearController {
  readonly state: SpearState;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  clearImpaled(): void;
  reset(): void;
}

function pointToSegmentDistSq3D(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  scratchAb: THREE.Vector3,
  scratchAp: THREE.Vector3,
): number {
  scratchAb.subVectors(b, a);
  const lenSq = scratchAb.lengthSq();
  if (lenSq <= 1e-10) {
    return p.distanceToSquared(a);
  }
  scratchAp.subVectors(p, a);
  const t = Math.min(1, Math.max(0, scratchAp.dot(scratchAb) / lenSq));
  scratchAp.copy(a).addScaledVector(scratchAb, t);
  return p.distanceToSquared(scratchAp);
}

/**
 * Creates the dominant-hand Spear controller with optional off-hand shaft stabilization,
 * forward thrust impaling (up to 2 enemies), lateral wrist-flick launch, and ballistic
 * overhand throw with `1.2 s` auto-recall or instant pinch-beckon.
 */
export function createSpearController(): SpearController {
  const spec = WEAPON_BY_ID.spear;
  const maxImpaled = spec.maxImpaled;
  const stabilizeRadiusSq = SPEAR_TWO_HAND_STABILIZE_RADIUS * SPEAR_TWO_HAND_STABILIZE_RADIUS;

  const impaledPool: Array<{
    enemyId: string;
    socketIndex: number;
    readonly position: THREE.Vector3;
  }> = [];
  for (let i = 0; i < maxImpaled; i += 1) {
    impaledPool.push({
      enemyId: '',
      socketIndex: i,
      position: new THREE.Vector3(),
    });
  }
  const activeImpaled: ImpaledSocketState[] = [];

  const mutableState = {
    mode: 'held' as SpearMode,
    hand: 'right' as Handedness,
    twoHandStabilized: false,
    gripPosition: new THREE.Vector3(),
    tipPosition: new THREE.Vector3(0, 0, -SPEAR_TIP_OFFSET_METERS),
    shaftDirection: new THREE.Vector3(0, 0, -1),
    upDirection: new THREE.Vector3(0, 1, 0),
    velocity: new THREE.Vector3(),
    throwElapsedSec: 0,
    pinned: false,
    impaled: activeImpaled as readonly ImpaledSocketState[],
  };

  let thrustCooldownSec = 0;
  let prevGripHeld = false;
  let prevBeckonPinch = false;
  let hasPrevTipPos = false;

  const prevTipPos = new THREE.Vector3();
  const prevFlightPos = new THREE.Vector3();
  const scratchButt = new THREE.Vector3();
  const scratchTip = new THREE.Vector3();
  const scratchOffPos = new THREE.Vector3();
  const scratchSpan = new THREE.Vector3();
  const scratchAb = new THREE.Vector3();
  const scratchAp = new THREE.Vector3();
  const scratchPerp = new THREE.Vector3();
  const scratchRot = new THREE.Vector3();
  const scratchCombinedPerp = new THREE.Vector3();
  const scratchTipVec = new THREE.Vector3();
  const scratchSocket = new THREE.Vector3();

  const aliveCandidates: WeaponEnemyTarget[] = [];
  const piercedInThrow = new Set<string>();

  function isImpaled(enemyId: string): boolean {
    for (let i = 0; i < activeImpaled.length; i += 1) {
      if (activeImpaled[i].enemyId === enemyId) return true;
    }
    return false;
  }

  function addImpaledEnemy(enemyId: string, tipPos: THREE.Vector3, dir: THREE.Vector3): number {
    const idx = activeImpaled.length;
    if (idx >= maxImpaled) return -1;
    const slot = impaledPool[idx];
    slot.enemyId = enemyId;
    slot.socketIndex = idx;
    slot.position.copy(tipPos).addScaledVector(dir, -idx * SPEAR_IMPALE_SOCKET_SPACING_METERS);
    activeImpaled.push(slot);
    return idx;
  }

  function clearImpaled(): void {
    activeImpaled.length = 0;
  }

  function resolveBaseDirection(
    aimDir: THREE.Vector3,
    wristQuat: THREE.Quaternion,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    out.copy(aimDir);
    if (out.lengthSq() > 1e-8) {
      return out.normalize();
    }
    return out.set(0, 0, -1).applyQuaternion(wristQuat).normalize();
  }

  function buildAliveCandidates(
    enemies: readonly WeaponEnemyTarget[],
    excludeSet?: Set<string>,
  ): void {
    aliveCandidates.length = 0;
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i];
      if (!isEnemyTargetAlive(e)) continue;
      if (isImpaled(e.id)) continue;
      if (excludeSet?.has(e.id)) continue;
      aliveCandidates.push(e);
    }
  }

  return {
    state: mutableState,

    clearImpaled,

    reset() {
      mutableState.mode = 'held';
      mutableState.twoHandStabilized = false;
      mutableState.gripPosition.set(0, 0, 0);
      mutableState.shaftDirection.set(0, 0, -1);
      mutableState.upDirection.set(0, 1, 0);
      mutableState.tipPosition.set(0, 0, -SPEAR_TIP_OFFSET_METERS);
      mutableState.velocity.set(0, 0, 0);
      mutableState.throwElapsedSec = 0;
      mutableState.pinned = false;
      clearImpaled();
      thrustCooldownSec = 0;
      prevGripHeld = false;
      prevBeckonPinch = false;
      hasPrevTipPos = false;
      piercedInThrow.clear();
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (thrustCooldownSec > 0) {
        thrustCooldownSec = Math.max(0, thrustCooldownSec - safeDt);
      }

      const domHand = input.dominantHand;
      const offHand = otherHandedness(domHand);
      const dom = input[domHand];
      const off = input[offHand];
      mutableState.hand = domHand;

      const domTracked = dom.tracked && dom.gesture.tracked;
      const events: WeaponCombatEvent[] = [];

      if (mutableState.mode === 'thrown') {
        mutableState.throwElapsedSec += safeDt;
        const beckonPinch = domTracked && dom.gesture.pinchActive;
        const beckonTriggered = !prevBeckonPinch && beckonPinch;
        prevBeckonPinch = beckonPinch;

        if (!mutableState.pinned && safeDt > 0) {
          const substeps = Math.max(1, Math.min(4, Math.ceil(safeDt / (1 / 120))));
          const subDt = safeDt / substeps;
          for (let s = 0; s < substeps; s += 1) {
            prevFlightPos.copy(mutableState.gripPosition);
            mutableState.velocity.y += SPEAR_GRAVITY_Y * subDt;
            mutableState.gripPosition.addScaledVector(mutableState.velocity, subDt);

            if (mutableState.velocity.lengthSq() > 1e-8) {
              mutableState.shaftDirection.copy(mutableState.velocity).normalize();
            }
            mutableState.tipPosition
              .copy(mutableState.gripPosition)
              .addScaledVector(mutableState.shaftDirection, SPEAR_TIP_OFFSET_METERS);

            buildAliveCandidates(context.enemies, piercedInThrow);
            const hits = sweepSphereAgainstEnemies(
              prevFlightPos,
              mutableState.tipPosition,
              SPEAR_TIP_RADIUS_METERS,
              aliveCandidates,
            );
            for (let h = 0; h < hits.length; h += 1) {
              const hit = hits[h];
              if (piercedInThrow.has(hit.enemyId)) continue;
              piercedInThrow.add(hit.enemyId);
              events.push({
                type: 'hit',
                hand: domHand,
                weaponId: 'spear',
                enemyId: hit.enemyId,
                zone: hit.zone,
                damage: spec.damage,
                impulse: [
                  mutableState.shaftDirection.x * spec.impulse,
                  mutableState.shaftDirection.y * spec.impulse,
                  mutableState.shaftDirection.z * spec.impulse,
                ],
                hitPosition: [hit.hitX, hit.hitY, hit.hitZ],
                isCrit: hit.zone === 'head',
                pinEnemy: true,
              });
              events.push({ type: 'haptic', hand: domHand, preset: 'hit' });
            }

            if (mutableState.gripPosition.y <= 0) {
              mutableState.gripPosition.y = 0;
              mutableState.velocity.set(0, 0, 0);
              mutableState.pinned = true;
              mutableState.tipPosition
                .copy(mutableState.gripPosition)
                .addScaledVector(mutableState.shaftDirection, SPEAR_TIP_OFFSET_METERS);
              break;
            }
          }
        }

        if (mutableState.throwElapsedSec >= spec.throwRecallSec || beckonTriggered) {
          events.push({
            type: 'spear_recall',
            hand: domHand,
            fromPosition: [
              mutableState.gripPosition.x,
              mutableState.gripPosition.y,
              mutableState.gripPosition.z,
            ],
          });
          events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });

          mutableState.mode = 'held';
          mutableState.throwElapsedSec = 0;
          mutableState.pinned = false;
          mutableState.velocity.set(0, 0, 0);
          piercedInThrow.clear();
          hasPrevTipPos = false;
          prevGripHeld = domTracked && (dom.gesture.fistActive || dom.gesture.pinchActive);
        }

        return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
      }

      // Held mode
      if (!domTracked) {
        mutableState.twoHandStabilized = false;
        prevGripHeld = false;
        hasPrevTipPos = false;
        return EMPTY_WEAPON_EVENTS;
      }

      mutableState.gripPosition.copy(dom.gesture.wristPosition);
      resolveBaseDirection(
        dom.gesture.aimDirection,
        dom.gesture.wristQuaternion,
        mutableState.shaftDirection,
      );

      // Optional off-hand shaft stabilization bonus
      let stabilized = false;
      const offTracked = off.tracked && off.gesture.tracked;
      if (offTracked && (off.gesture.pinchActive || off.gesture.fistActive)) {
        scratchOffPos.copy(
          off.gesture.pinchActive ? off.gesture.pinchMidpoint : off.gesture.wristPosition,
        );
        scratchButt
          .copy(mutableState.gripPosition)
          .addScaledVector(mutableState.shaftDirection, SPEAR_BUTT_OFFSET_METERS);
        scratchTip
          .copy(mutableState.gripPosition)
          .addScaledVector(mutableState.shaftDirection, SPEAR_TIP_OFFSET_METERS);

        const distSq = pointToSegmentDistSq3D(
          scratchOffPos,
          scratchButt,
          scratchTip,
          scratchAb,
          scratchAp,
        );
        if (
          distSq <= stabilizeRadiusSq &&
          scratchOffPos.distanceToSquared(mutableState.gripPosition) > 0.0016
        ) {
          stabilized = true;
          scratchSpan.subVectors(scratchOffPos, mutableState.gripPosition);
          if (scratchSpan.dot(mutableState.shaftDirection) < 0) {
            scratchSpan.negate();
          }
          if (scratchSpan.lengthSq() > 1e-8) {
            scratchSpan.normalize();
            mutableState.shaftDirection.lerp(scratchSpan, 0.85).normalize();
          }
        }
      }
      mutableState.twoHandStabilized = stabilized;

      mutableState.tipPosition
        .copy(mutableState.gripPosition)
        .addScaledVector(mutableState.shaftDirection, SPEAR_TIP_OFFSET_METERS);
      resolveWeaponUpVector(dom.gesture, mutableState.shaftDirection, mutableState.upDirection);
      mutableState.velocity.copy(dom.currentVelocity.linear);

      const gripHeld = dom.gesture.fistActive || dom.gesture.pinchActive;

      // 1. Overhand throw check on grip release with sufficient forward swing velocity
      if (prevGripHeld && !gripHeld && dom.releaseVelocity.speed >= SPEAR_THROW_SPEED_THRESHOLD) {
        if (activeImpaled.length > 0) {
          for (let i = 0; i < activeImpaled.length; i += 1) {
            events.push({
              type: 'impale_launch',
              hand: domHand,
              enemyId: activeImpaled[i].enemyId,
              velocity: [
                dom.releaseVelocity.linear.x,
                dom.releaseVelocity.linear.y,
                dom.releaseVelocity.linear.z,
              ],
            });
          }
          clearImpaled();
        }

        mutableState.mode = 'thrown';
        mutableState.throwElapsedSec = 0;
        mutableState.pinned = false;
        mutableState.twoHandStabilized = false;
        // Blend release velocity with the spear's forward aim direction and slight upward lift
        // so overhand throws fly cleanly toward aimed enemies instead of diving into the floor.
        const throwSpeed = Math.max(dom.releaseVelocity.speed * 1.15, 4.2);
        mutableState.velocity
          .copy(dom.releaseVelocity.linear)
          .normalize()
          .lerp(mutableState.shaftDirection, 0.55)
          .normalize()
          .multiplyScalar(throwSpeed);
        mutableState.velocity.y = Math.max(mutableState.velocity.y, -0.35 * throwSpeed);
        mutableState.shaftDirection.copy(mutableState.velocity).normalize();
        mutableState.tipPosition
          .copy(mutableState.gripPosition)
          .addScaledVector(mutableState.shaftDirection, SPEAR_TIP_OFFSET_METERS);
        piercedInThrow.clear();
        prevBeckonPinch = dom.gesture.pinchActive;
        prevGripHeld = false;
        hasPrevTipPos = false;

        events.push({
          type: 'spear_throw',
          hand: domHand,
          position: [
            mutableState.gripPosition.x,
            mutableState.gripPosition.y,
            mutableState.gripPosition.z,
          ],
          velocity: [mutableState.velocity.x, mutableState.velocity.y, mutableState.velocity.z],
        });
        events.push({ type: 'haptic', hand: domHand, preset: 'press' });
        return events;
      }
      prevGripHeld = gripHeld;

      // 2. Flick release: lateral wrist linear/angular velocity perpendicular to shaft >= 2.2 m/s
      if (activeImpaled.length > 0) {
        const axialSpeed = dom.currentVelocity.linear.dot(mutableState.shaftDirection);
        scratchPerp
          .copy(dom.currentVelocity.linear)
          .addScaledVector(mutableState.shaftDirection, -axialSpeed);

        scratchTipVec.copy(mutableState.shaftDirection).multiplyScalar(SPEAR_TIP_OFFSET_METERS);
        scratchRot.crossVectors(dom.currentVelocity.angular, scratchTipVec);
        const rotAxial = scratchRot.dot(mutableState.shaftDirection);
        scratchRot.addScaledVector(mutableState.shaftDirection, -rotAxial);

        scratchCombinedPerp.addVectors(scratchPerp, scratchRot);
        const perpSpeed = scratchPerp.length();
        const combinedSpeed = scratchCombinedPerp.length();
        const lateralSpeed = Math.max(perpSpeed, combinedSpeed);

        if (lateralSpeed >= SPEAR_FLICK_SPEED_THRESHOLD) {
          const launchDir = combinedSpeed >= perpSpeed ? scratchCombinedPerp : scratchPerp;
          if (launchDir.lengthSq() > 1e-8) {
            launchDir.normalize();
          } else {
            launchDir.copy(mutableState.shaftDirection);
          }
          const launchMag = Math.max(lateralSpeed * 1.2, 3.0);
          for (let i = 0; i < activeImpaled.length; i += 1) {
            events.push({
              type: 'impale_launch',
              hand: domHand,
              enemyId: activeImpaled[i].enemyId,
              velocity: [
                launchDir.x * launchMag,
                launchDir.y * launchMag + 1.0,
                launchDir.z * launchMag,
              ],
            });
          }
          clearImpaled();
          events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
        }
      }

      // 3. Forward thrust & impale
      const thrustSpeed = dom.currentVelocity.linear.dot(mutableState.shaftDirection);
      if (thrustCooldownSec <= 0 && thrustSpeed >= spec.thrustSpeedThreshold) {
        const sweepStart = hasPrevTipPos ? prevTipPos : mutableState.tipPosition;
        buildAliveCandidates(context.enemies);
        const hits = sweepSphereAgainstEnemies(
          sweepStart,
          mutableState.tipPosition,
          SPEAR_TIP_RADIUS_METERS,
          aliveCandidates,
        );

        if (hits.length > 0) {
          const bonusMult = stabilized ? SPEAR_TWO_HAND_DAMAGE_MULTIPLIER : 1.0;
          const damage = Math.round(spec.damage * bonusMult * 100) / 100;
          const impulseMag = spec.impulse * bonusMult;

          for (let i = 0; i < hits.length; i += 1) {
            const hit = hits[i];
            events.push({
              type: 'hit',
              hand: domHand,
              weaponId: 'spear',
              enemyId: hit.enemyId,
              zone: hit.zone,
              damage,
              impulse: [
                mutableState.shaftDirection.x * impulseMag,
                mutableState.shaftDirection.y * impulseMag,
                mutableState.shaftDirection.z * impulseMag,
              ],
              hitPosition: [hit.hitX, hit.hitY, hit.hitZ],
              isCrit: hit.zone === 'head',
            });

            if (activeImpaled.length < maxImpaled && !isImpaled(hit.enemyId)) {
              const socketIdx = addImpaledEnemy(
                hit.enemyId,
                mutableState.tipPosition,
                mutableState.shaftDirection,
              );
              if (socketIdx >= 0) {
                const socketPos = impaledPool[socketIdx].position;
                events.push({
                  type: 'impale_start',
                  hand: domHand,
                  enemyId: hit.enemyId,
                  socketIndex: socketIdx,
                  position: [socketPos.x, socketPos.y, socketPos.z],
                });
              }
            }
          }

          events.push({ type: 'haptic', hand: domHand, preset: 'hit' });
          thrustCooldownSec = spec.cooldownSec;
        }
      }

      // 4. Update live socket poses for impaled enemies
      const wq = dom.gesture.wristQuaternion;
      for (let i = 0; i < activeImpaled.length; i += 1) {
        const imp = activeImpaled[i];
        scratchSocket
          .copy(mutableState.tipPosition)
          .addScaledVector(
            mutableState.shaftDirection,
            -imp.socketIndex * SPEAR_IMPALE_SOCKET_SPACING_METERS,
          );
        impaledPool[i].position.copy(scratchSocket);
        events.push({
          type: 'impale_hold',
          hand: domHand,
          enemyId: imp.enemyId,
          socketIndex: imp.socketIndex,
          position: [scratchSocket.x, scratchSocket.y, scratchSocket.z],
          quaternion: [wq.x, wq.y, wq.z, wq.w],
        });
      }

      prevTipPos.copy(mutableState.tipPosition);
      hasPrevTipPos = true;

      return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
    },
  };
}
