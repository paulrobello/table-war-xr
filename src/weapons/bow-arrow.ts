import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { getDefenseSpec } from '../content/defenses.ts';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import { raycastEnemies } from '../physics/hand-colliders.ts';
import type { DefenseSegment } from '../sim/defense-store.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import {
  EMPTY_WEAPON_EVENTS,
  isEnemyTargetAlive,
  otherHandedness,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from './types.ts';

export const MIN_ARROW_SPEED_MPS = 4;
export const ARROW_GRAVITY_Y = -9.81;
export const OCCLUSION_HOLD_MIN_TENSION = 0.25;
export const MAX_POOLED_ARROWS = 24;
export const MAX_ARROW_FLIGHT_DISTANCE_METERS = 14;

export interface BowState {
  readonly active: boolean;
  readonly bowHand: Handedness;
  readonly drawHand: Handedness;
  readonly thumbTip: THREE.Vector3;
  readonly indexTip: THREE.Vector3;
  readonly stringMidpoint: THREE.Vector3;
  readonly stringLength: number;
  readonly nockPoint: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  readonly drawTension: number;
  readonly arrowNocked: boolean;
  readonly holdingOcclusion: boolean;
  readonly occlusionElapsedMs: number;
}

export type ArrowFlightState = 'flying' | 'stuck';
export type ArrowStickTargetKind = 'enemy' | 'defense' | 'surface';

export interface PooledArrowSnapshot {
  readonly id: number;
  readonly active: boolean;
  readonly state: ArrowFlightState;
  readonly position: THREE.Vector3;
  readonly direction: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly drawTension: number;
  readonly remainingStickSec: number;
  readonly targetKind: ArrowStickTargetKind | null;
  readonly targetId: string | null;
}

export interface BowArrowController {
  readonly bowState: BowState;
  readonly state: BowState;
  readonly arrows: readonly PooledArrowSnapshot[];
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  isActivelyDrawing(): boolean;
  activeArrowCount(): number;
  reset(): void;
}

interface MutableArrowSlot {
  readonly id: number;
  active: boolean;
  activationSeq: number;
  state: ArrowFlightState;
  readonly position: THREE.Vector3;
  readonly direction: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  drawTension: number;
  remainingStickSec: number;
  flightDistance: number;
  bowHand: Handedness;
  targetKind: ArrowStickTargetKind | null;
  targetId: string | null;
}

function intersectSegmentDefenseBox(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  seg: DefenseSegment,
): number | null {
  const cosY = Math.cos(seg.yawRadians);
  const sinY = Math.sin(seg.yawRadians);
  const rAx = ax - seg.centerX;
  const rAz = az - seg.centerZ;
  const rBx = bx - seg.centerX;
  const rBz = bz - seg.centerZ;

  const lAx = rAx * cosY - rAz * sinY;
  const lAz = rAx * sinY + rAz * cosY;
  const lBx = rBx * cosY - rBz * sinY;
  const lBz = rBx * sinY + rBz * cosY;

  const halfW = seg.widthMeters * 0.5;
  const halfT = seg.thicknessMeters * 0.5;
  const minY = 0;
  const maxY = seg.heightMeters;

  const dx = lBx - lAx;
  const dy = by - ay;
  const dz = lBz - lAz;

  let tMin = 0;
  let tMax = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) <= 1e-10) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > tMax) return false;
      if (r > tMin) tMin = r;
    } else {
      if (r < tMin) return false;
      if (r < tMax) tMax = r;
    }
    return true;
  };

  if (
    !clip(-dx, lAx + halfW) ||
    !clip(dx, halfW - lAx) ||
    !clip(-dy, ay - minY) ||
    !clip(dy, maxY - ay) ||
    !clip(-dz, lAz + halfT) ||
    !clip(dz, halfT - lAz) ||
    tMin > tMax
  ) {
    return null;
  }

  return tMin;
}

/**
 * Creates the Thumb-Index Bow & Arrow controller implementing PRD D7:
 * fingertip-anchored bowstring, `0.09 m` nock snap, `0.06–0.38 m` tension draw,
 * `350 ms` cheek-occlusion freeze/resume guard, and pooled ballistic arrows with
 * `2.5x` headshot crit & `5 s` surface/wall/body sticking.
 */
export function createBowArrowController(): BowArrowController {
  const spec = WEAPON_BY_ID.bow_arrow;
  const nockSnapRadiusSq = spec.nockSnapRadiusMeters * spec.nockSnapRadiusMeters;
  const drawSpan = Math.max(1e-4, spec.maxDrawMeters - spec.minDrawMeters);

  const mutableBowState = {
    active: false,
    bowHand: 'left' as Handedness,
    drawHand: 'right' as Handedness,
    thumbTip: new THREE.Vector3(),
    indexTip: new THREE.Vector3(),
    stringMidpoint: new THREE.Vector3(),
    stringLength: 0,
    nockPoint: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(0, 0, -1),
    drawTension: 0,
    arrowNocked: false,
    holdingOcclusion: false,
    occlusionElapsedMs: 0,
  };

  const arrowPool: MutableArrowSlot[] = [];
  for (let i = 0; i < MAX_POOLED_ARROWS; i += 1) {
    arrowPool.push({
      id: i + 1,
      active: false,
      activationSeq: 0,
      state: 'flying',
      position: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, -1),
      velocity: new THREE.Vector3(),
      drawTension: 0,
      remainingStickSec: 0,
      flightDistance: 0,
      bowHand: 'left',
      targetKind: null,
      targetId: null,
    });
  }
  const activeArrows: PooledArrowSnapshot[] = [];

  let nextSeq = 1;
  let fireCooldownSec = 0;
  let requirePinchReset = false;

  const scratchAim = new THREE.Vector3();
  const scratchPrevPos = new THREE.Vector3();
  const scratchNextPos = new THREE.Vector3();
  const scratchSeg = new THREE.Vector3();
  const scratchSegDir = new THREE.Vector3();
  const aliveEnemies: WeaponEnemyTarget[] = [];

  function syncActiveArrowList(): void {
    activeArrows.length = 0;
    for (let i = 0; i < arrowPool.length; i += 1) {
      if (arrowPool[i].active) {
        activeArrows.push(arrowPool[i]);
      }
    }
  }

  function claimArrowSlot(): MutableArrowSlot {
    for (let i = 0; i < arrowPool.length; i += 1) {
      if (!arrowPool[i].active) return arrowPool[i];
    }
    let oldestStuck: MutableArrowSlot | null = null;
    let oldestAny = arrowPool[0];
    for (let i = 0; i < arrowPool.length; i += 1) {
      const slot = arrowPool[i];
      if (slot.activationSeq < oldestAny.activationSeq) oldestAny = slot;
      if (
        slot.state === 'stuck' &&
        (!oldestStuck || slot.activationSeq < oldestStuck.activationSeq)
      ) {
        oldestStuck = slot;
      }
    }
    return oldestStuck ?? oldestAny;
  }

  function releaseArrowFromBow(events: WeaponCombatEvent[]): void {
    const tension = mutableBowState.drawTension;
    const speed = MIN_ARROW_SPEED_MPS + (spec.maxArrowSpeed - MIN_ARROW_SPEED_MPS) * tension;

    scratchAim.copy(mutableBowState.aimDirection);
    if (scratchAim.lengthSq() <= 1e-8) {
      scratchAim.set(0, 0, -1);
    } else {
      scratchAim.normalize();
    }

    const slot = claimArrowSlot();
    slot.active = true;
    slot.activationSeq = nextSeq;
    nextSeq += 1;
    slot.state = 'flying';
    slot.position.copy(mutableBowState.nockPoint);
    slot.direction.copy(scratchAim);
    slot.velocity.copy(scratchAim).multiplyScalar(speed);
    slot.drawTension = tension;
    slot.remainingStickSec = spec.stickDurationSec;
    slot.flightDistance = 0;
    slot.bowHand = mutableBowState.bowHand;
    slot.targetKind = null;
    slot.targetId = null;

    events.push({
      type: 'arrow_release',
      arrowId: slot.id,
      bowHand: mutableBowState.bowHand,
      drawHand: mutableBowState.drawHand,
      origin: [slot.position.x, slot.position.y, slot.position.z],
      velocity: [slot.velocity.x, slot.velocity.y, slot.velocity.z],
      drawTension: tension,
    });
    events.push({ type: 'haptic', hand: mutableBowState.drawHand, preset: 'confirm' });

    mutableBowState.arrowNocked = false;
    mutableBowState.holdingOcclusion = false;
    mutableBowState.occlusionElapsedMs = 0;
    mutableBowState.drawTension = 0;
    mutableBowState.nockPoint.copy(mutableBowState.stringMidpoint);
    fireCooldownSec = spec.cooldownSec;
  }

  function updateFallbackBowAim(bowGesture: InputRigState['left']['gesture']): void {
    scratchAim.copy(bowGesture.aimDirection);
    if (scratchAim.lengthSq() > 1e-8) {
      mutableBowState.aimDirection.copy(scratchAim).normalize();
    } else {
      mutableBowState.aimDirection
        .set(0, 0, -1)
        .applyQuaternion(bowGesture.wristQuaternion)
        .normalize();
    }
  }

  function stepArrows(
    safeDt: number,
    defenses: readonly DefenseSegment[] | undefined,
    events: WeaponCombatEvent[],
  ): void {
    if (safeDt <= 0) {
      syncActiveArrowList();
      return;
    }

    for (let i = 0; i < arrowPool.length; i += 1) {
      const arrow = arrowPool[i];
      if (!arrow.active) continue;

      if (arrow.state === 'stuck') {
        arrow.remainingStickSec -= safeDt;
        if (arrow.remainingStickSec <= 0) {
          arrow.active = false;
          arrow.targetKind = null;
          arrow.targetId = null;
        }
        continue;
      }

      const substeps = Math.max(1, Math.min(4, Math.ceil(safeDt / (1 / 120))));
      const subDt = safeDt / substeps;

      for (let s = 0; s < substeps; s += 1) {
        scratchPrevPos.copy(arrow.position);
        arrow.velocity.y += ARROW_GRAVITY_Y * subDt;
        scratchNextPos.copy(arrow.position).addScaledVector(arrow.velocity, subDt);

        scratchSeg.subVectors(scratchNextPos, scratchPrevPos);
        const stepDist = scratchSeg.length();
        if (stepDist <= 1e-8) continue;
        scratchSegDir.copy(scratchSeg).multiplyScalar(1 / stepDist);
        arrow.direction.copy(scratchSegDir);

        // 1. Enemy hit-zone raycast
        const enemyHit = raycastEnemies(scratchPrevPos, scratchSegDir, stepDist, aliveEnemies);

        // 2. Blocking wooden wall / fence check
        let bestWallT = 2;
        let hitWallId: string | null = null;
        if (defenses && defenses.length > 0) {
          for (let d = 0; d < defenses.length; d += 1) {
            const seg = defenses[d];
            if (seg.state === 'breached') continue;
            const defSpec = getDefenseSpec(seg.defenseId);
            if (
              defSpec &&
              'allowsProjectilePassThrough' in defSpec &&
              defSpec.allowsProjectilePassThrough
            ) {
              continue;
            }
            if (defSpec && !defSpec.blocksMovement) continue;
            const wallT = intersectSegmentDefenseBox(
              scratchPrevPos.x,
              scratchPrevPos.y,
              scratchPrevPos.z,
              scratchNextPos.x,
              scratchNextPos.y,
              scratchNextPos.z,
              seg,
            );
            if (wallT !== null && wallT < bestWallT) {
              bestWallT = wallT;
              hitWallId = seg.id;
            }
          }
        }

        // Check whichever hit occurs earlier along the substep segment
        if (enemyHit && (!hitWallId || enemyHit.t <= bestWallT)) {
          const damageScale = 0.35 + 0.65 * arrow.drawTension;
          const damage = Math.round(spec.damage * damageScale * 100) / 100;
          const isHeadshot = enemyHit.zone === 'head';
          const impulseScale = (0.4 + 0.6 * arrow.drawTension) * (isHeadshot ? 1.4 : 1.0);
          const impulseMag = spec.impulse * impulseScale;

          events.push({
            type: 'hit',
            hand: arrow.bowHand,
            weaponId: 'bow_arrow',
            enemyId: enemyHit.enemyId,
            zone: enemyHit.zone,
            damage,
            impulse: [
              scratchSegDir.x * impulseMag,
              scratchSegDir.y * impulseMag,
              scratchSegDir.z * impulseMag,
            ],
            hitPosition: [enemyHit.hitX, enemyHit.hitY, enemyHit.hitZ],
            isCrit: isHeadshot,
            critMultiplier: isHeadshot ? spec.headshotCritMultiplier : 1.0,
            pinEnemy: true,
          });
          events.push({ type: 'haptic', hand: arrow.bowHand, preset: 'hit' });

          arrow.position.set(enemyHit.hitX, enemyHit.hitY, enemyHit.hitZ);
          arrow.velocity.set(0, 0, 0);
          arrow.state = 'stuck';
          arrow.remainingStickSec = spec.stickDurationSec;
          arrow.targetKind = 'enemy';
          arrow.targetId = enemyHit.enemyId;

          events.push({
            type: 'arrow_stick',
            arrowId: arrow.id,
            targetKind: 'enemy',
            targetId: enemyHit.enemyId,
            position: [arrow.position.x, arrow.position.y, arrow.position.z],
            direction: [arrow.direction.x, arrow.direction.y, arrow.direction.z],
            durationSec: spec.stickDurationSec,
          });
          break;
        }

        if (hitWallId !== null && bestWallT <= 1) {
          arrow.position.copy(scratchPrevPos).addScaledVector(scratchSeg, bestWallT);
          arrow.velocity.set(0, 0, 0);
          arrow.state = 'stuck';
          arrow.remainingStickSec = spec.stickDurationSec;
          arrow.targetKind = 'defense';
          arrow.targetId = hitWallId;

          events.push({
            type: 'arrow_stick',
            arrowId: arrow.id,
            targetKind: 'defense',
            targetId: hitWallId,
            position: [arrow.position.x, arrow.position.y, arrow.position.z],
            direction: [arrow.direction.x, arrow.direction.y, arrow.direction.z],
            durationSec: spec.stickDurationSec,
          });
          break;
        }

        // 3. Tabletop surface intersection (Y = 0)
        if (scratchPrevPos.y > 0 && scratchNextPos.y <= 0) {
          const denom = scratchPrevPos.y - scratchNextPos.y;
          const surfaceT = denom > 1e-8 ? scratchPrevPos.y / denom : 1;
          arrow.position.copy(scratchPrevPos).addScaledVector(scratchSeg, surfaceT);
          arrow.position.y = 0;
          arrow.velocity.set(0, 0, 0);
          arrow.state = 'stuck';
          arrow.remainingStickSec = spec.stickDurationSec;
          arrow.targetKind = 'surface';
          arrow.targetId = null;

          events.push({
            type: 'arrow_stick',
            arrowId: arrow.id,
            targetKind: 'surface',
            position: [arrow.position.x, arrow.position.y, arrow.position.z],
            direction: [arrow.direction.x, arrow.direction.y, arrow.direction.z],
            durationSec: spec.stickDurationSec,
          });
          break;
        }

        arrow.position.copy(scratchNextPos);
        arrow.flightDistance += stepDist;
        if (arrow.flightDistance > MAX_ARROW_FLIGHT_DISTANCE_METERS || arrow.position.y < -2.0) {
          arrow.active = false;
          break;
        }
      }
    }

    syncActiveArrowList();
  }

  return {
    bowState: mutableBowState,
    state: mutableBowState,
    arrows: activeArrows,

    isActivelyDrawing() {
      return mutableBowState.active && mutableBowState.arrowNocked;
    },

    activeArrowCount() {
      return activeArrows.length;
    },

    reset() {
      mutableBowState.active = false;
      mutableBowState.bowHand = 'left';
      mutableBowState.drawHand = 'right';
      mutableBowState.thumbTip.set(0, 0, 0);
      mutableBowState.indexTip.set(0, 0, 0);
      mutableBowState.stringMidpoint.set(0, 0, 0);
      mutableBowState.stringLength = 0;
      mutableBowState.nockPoint.set(0, 0, 0);
      mutableBowState.aimDirection.set(0, 0, -1);
      mutableBowState.drawTension = 0;
      mutableBowState.arrowNocked = false;
      mutableBowState.holdingOcclusion = false;
      mutableBowState.occlusionElapsedMs = 0;
      fireCooldownSec = 0;
      requirePinchReset = false;
      for (let i = 0; i < arrowPool.length; i += 1) {
        arrowPool[i].active = false;
        arrowPool[i].targetKind = null;
        arrowPool[i].targetId = null;
      }
      activeArrows.length = 0;
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (fireCooldownSec > 0) {
        fireCooldownSec = Math.max(0, fireCooldownSec - safeDt);
      }

      aliveEnemies.length = 0;
      for (let i = 0; i < context.enemies.length; i += 1) {
        const enemy = context.enemies[i];
        if (isEnemyTargetAlive(enemy)) {
          aliveEnemies.push(enemy);
        }
      }

      const events: WeaponCombatEvent[] = [];

      // Choose bow hand: keep locked bowHand while nocked, else non-dominant first then dominant.
      // When Bow & Arrow is explicitly equipped, show the bow on any tracked non-dominant hand or
      // controller (without requiring a rigid thumb-index span) so drawing feels natural.
      const defaultBowHand = otherHandedness(input.dominantHand);
      let chosenBowHand: Handedness | null = null;
      const canHoldBow = (f: InputRigState['left']): boolean =>
        f.tracked &&
        f.gesture.tracked &&
        (f.gesture.thumbIndexSpanActive || f.sourceKind === 'controller');

      if (mutableBowState.arrowNocked) {
        const curFrame = input[mutableBowState.bowHand];
        if (canHoldBow(curFrame)) {
          chosenBowHand = mutableBowState.bowHand;
        }
      } else {
        const nonDom = input[defaultBowHand];
        const dom = input[input.dominantHand];
        if (canHoldBow(nonDom)) {
          chosenBowHand = defaultBowHand;
        } else if (canHoldBow(dom)) {
          chosenBowHand = input.dominantHand;
        }
      }

      if (chosenBowHand === null) {
        mutableBowState.active = false;
        mutableBowState.arrowNocked = false;
        mutableBowState.holdingOcclusion = false;
        mutableBowState.occlusionElapsedMs = 0;
        mutableBowState.drawTension = 0;
        mutableBowState.stringLength = 0;
        requirePinchReset = false;
        stepArrows(safeDt, context.defenses, events);
        return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
      }

      const drawHand = otherHandedness(chosenBowHand);
      const bowFrame = input[chosenBowHand];
      const drawFrame = input[drawHand];
      const bowGesture = bowFrame.gesture;
      const drawGesture = drawFrame.gesture;

      mutableBowState.active = true;
      mutableBowState.bowHand = chosenBowHand;
      mutableBowState.drawHand = drawHand;
      if (bowGesture.thumbIndexSpanActive && bowGesture.thumbIndexSpanMeters > 0.03) {
        mutableBowState.thumbTip.copy(bowGesture.thumbTip);
        mutableBowState.indexTip.copy(bowGesture.indexTip);
      } else {
        // Synthesize vertical bow limb endpoints around the controller/hand grip.
        mutableBowState.thumbTip
          .copy(bowGesture.wristPosition)
          .add(new THREE.Vector3(0, -0.065, 0));
        mutableBowState.indexTip.copy(bowGesture.wristPosition).add(new THREE.Vector3(0, 0.065, 0));
      }
      mutableBowState.stringMidpoint
        .addVectors(mutableBowState.thumbTip, mutableBowState.indexTip)
        .multiplyScalar(0.5);
      mutableBowState.stringLength = mutableBowState.thumbTip.distanceTo(mutableBowState.indexTip);

      const drawTracked = drawFrame.tracked && drawGesture.tracked;
      if (drawTracked && !drawGesture.pinchActive) {
        requirePinchReset = false;
      }

      if (!mutableBowState.arrowNocked) {
        mutableBowState.nockPoint.copy(mutableBowState.stringMidpoint);
        mutableBowState.drawTension = 0;
        mutableBowState.holdingOcclusion = false;
        mutableBowState.occlusionElapsedMs = 0;
        updateFallbackBowAim(bowGesture);

        const effectiveSnapSq =
          drawFrame.sourceKind === 'controller' ? 0.35 * 0.35 : nockSnapRadiusSq;
        if (
          fireCooldownSec <= 0 &&
          !requirePinchReset &&
          drawTracked &&
          drawGesture.pinchActive &&
          drawGesture.pinchMidpoint.distanceToSquared(mutableBowState.stringMidpoint) <=
            effectiveSnapSq
        ) {
          mutableBowState.arrowNocked = true;
          mutableBowState.nockPoint.copy(drawGesture.pinchMidpoint);
          const drawDist = mutableBowState.nockPoint.distanceTo(mutableBowState.stringMidpoint);
          mutableBowState.drawTension = Math.min(
            1,
            Math.max(0, (drawDist - spec.minDrawMeters) / drawSpan),
          );
          scratchAim.subVectors(mutableBowState.stringMidpoint, mutableBowState.nockPoint);
          if (scratchAim.lengthSq() > 1e-8) {
            mutableBowState.aimDirection.copy(scratchAim).normalize();
          }
          events.push({ type: 'bow_nock', bowHand: chosenBowHand, drawHand });
          events.push({ type: 'haptic', hand: drawHand, preset: 'tick' });
        }
      } else if (drawTracked) {
        // Draw hand tracked: clear occlusion hold and resume seamlessly or release on pinch open
        mutableBowState.holdingOcclusion = false;
        mutableBowState.occlusionElapsedMs = 0;

        if (drawGesture.pinchActive) {
          mutableBowState.nockPoint.copy(drawGesture.pinchMidpoint);
          const drawDist = mutableBowState.nockPoint.distanceTo(mutableBowState.stringMidpoint);
          mutableBowState.drawTension = Math.min(
            1,
            Math.max(0, (drawDist - spec.minDrawMeters) / drawSpan),
          );
          scratchAim.subVectors(mutableBowState.stringMidpoint, mutableBowState.nockPoint);
          if (scratchAim.lengthSq() > 1e-8) {
            mutableBowState.aimDirection.copy(scratchAim).normalize();
          } else {
            updateFallbackBowAim(bowGesture);
          }
        } else {
          // Pinch opened cleanly -> fire!
          releaseArrowFromBow(events);
        }
      } else {
        // Draw hand lost tracking (!drawTracked) while arrow is nocked!
        if (!mutableBowState.holdingOcclusion) {
          if (mutableBowState.drawTension > OCCLUSION_HOLD_MIN_TENSION) {
            mutableBowState.holdingOcclusion = true;
            mutableBowState.occlusionElapsedMs = safeDt * 1000;
            if (mutableBowState.occlusionElapsedMs >= spec.occlusionHoldMs) {
              requirePinchReset = true;
              releaseArrowFromBow(events);
            }
            // nockPoint, drawTension, and aimDirection stay frozen at their last valid values
          } else if (mutableBowState.drawTension > 0.02) {
            releaseArrowFromBow(events);
          } else {
            mutableBowState.arrowNocked = false;
            mutableBowState.drawTension = 0;
            mutableBowState.nockPoint.copy(mutableBowState.stringMidpoint);
          }
        } else {
          mutableBowState.occlusionElapsedMs += safeDt * 1000;
          if (mutableBowState.occlusionElapsedMs >= spec.occlusionHoldMs) {
            requirePinchReset = true;
            releaseArrowFromBow(events);
          }
        }
      }

      stepArrows(safeDt, context.defenses, events);
      return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
    },
  };
}
