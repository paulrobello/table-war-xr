import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import { sweepSphereAgainstEnemies } from '../physics/hand-colliders.ts';
import type { HandInputFrame, InputRigState } from '../xr/input-rig.ts';
import {
  distanceSqToEnemySpine,
  EMPTY_WEAPON_EVENTS,
  isEnemyTargetAlive,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from './types.ts';

export const FIST_SMASH_SPHERE_RADIUS_METERS = 0.085;
export const TABLE_SMASH_MAX_Y_METERS = 0.06;
export const TABLE_SMASH_MIN_DOWNWARD_VY = -0.8;
export const TELEKINETIC_GRAB_MAX_RANGE_METERS = 1.8;
export const TELEKINETIC_GRAB_CONE_RADIUS_METERS = 0.14;

const SIDES: readonly Handedness[] = ['left', 'right'];
const SHOCKWAVE_MIN_UP_IMPULSE = 2.6;
const SHOCKWAVE_RADIAL_IMPULSE = 3.8;

export interface BareHandSlotState {
  readonly hand: Handedness;
  readonly heldEnemyId: string | null;
  readonly smashCooldownSec: number;
}

export interface BareHandsState {
  readonly left: BareHandSlotState;
  readonly right: BareHandSlotState;
}

export interface BareHandsController {
  readonly state: BareHandsState;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  isHoldingEnemy(hand?: Handedness): boolean;
  getHeldEnemyId(hand: Handedness): string | null;
  forceReleaseAll(): readonly WeaponCombatEvent[];
  reset(): void;
}

interface MutableHandState {
  readonly hand: Handedness;
  heldEnemyId: string | null;
  prevGrabGestureActive: boolean;
  smashCooldownSec: number;
  hasPrevFistPos: boolean;
  readonly prevFistPos: THREE.Vector3;
}

function resolveFistCenter(frame: HandInputFrame, out: THREE.Vector3): THREE.Vector3 {
  const g = frame.gesture;
  if (g.sourceKind === 'controller') {
    return out.copy(g.wristPosition);
  }
  return out.copy(g.aimOrigin);
}

function resolveGrabPoint(frame: HandInputFrame, out: THREE.Vector3): THREE.Vector3 {
  const g = frame.gesture;
  if (g.pinchActive) {
    return out.copy(g.pinchMidpoint);
  }
  return resolveFistCenter(frame, out);
}

/**
 * Creates the Bare Hands controller supporting magnetic grab/throw with ergonomic velocity
 * assist (`1.25x`) and swept high-speed Fist Smash shockwave hits on both hands.
 */
export function createBareHandsController(): BareHandsController {
  const spec = WEAPON_BY_ID.bare_hands;
  const grabRadiusSq = spec.grabRadiusMeters * spec.grabRadiusMeters;
  const shockwaveRadiusSq = spec.fistSmashShockwaveRadius * spec.fistSmashShockwaveRadius;

  const hands: Record<Handedness, MutableHandState> = {
    left: {
      hand: 'left',
      heldEnemyId: null,
      prevGrabGestureActive: false,
      smashCooldownSec: 0,
      hasPrevFistPos: false,
      prevFistPos: new THREE.Vector3(),
    },
    right: {
      hand: 'right',
      heldEnemyId: null,
      prevGrabGestureActive: false,
      smashCooldownSec: 0,
      hasPrevFistPos: false,
      prevFistPos: new THREE.Vector3(),
    },
  };

  const stateLeft = {
    hand: 'left' as Handedness,
    heldEnemyId: null as string | null,
    smashCooldownSec: 0,
  };
  const stateRight = {
    hand: 'right' as Handedness,
    heldEnemyId: null as string | null,
    smashCooldownSec: 0,
  };
  const state: BareHandsState = {
    left: stateLeft,
    right: stateRight,
  };

  function syncState(): void {
    stateLeft.heldEnemyId = hands.left.heldEnemyId;
    stateLeft.smashCooldownSec = hands.left.smashCooldownSec;
    stateRight.heldEnemyId = hands.right.heldEnemyId;
    stateRight.smashCooldownSec = hands.right.smashCooldownSec;
  }

  const scratchGrabPos = new THREE.Vector3();
  const scratchFistPos = new THREE.Vector3();
  const scratchSmashDir = new THREE.Vector3();
  const aliveEnemies: WeaponEnemyTarget[] = [];
  const enemyById = new Map<string, WeaponEnemyTarget>();

  function isHeldByAnyHand(enemyId: string): boolean {
    return hands.left.heldEnemyId === enemyId || hands.right.heldEnemyId === enemyId;
  }

  function findNearestGrabbableEnemy(
    gx: number,
    gy: number,
    gz: number,
    canGrab?: (enemyId: string) => boolean,
  ): WeaponEnemyTarget | null {
    let best: WeaponEnemyTarget | null = null;
    let bestDistSq = grabRadiusSq;
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      if (isHeldByAnyHand(enemy.id)) continue;
      if (canGrab && !canGrab(enemy.id)) continue;
      const distSq = distanceSqToEnemySpine(gx, gy, gz, enemy);
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = enemy;
      }
    }
    return best;
  }

  function findAimedGrabbableEnemy(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    canGrab?: (enemyId: string) => boolean,
  ): WeaponEnemyTarget | null {
    if (direction.lengthSq() < 1e-6) return null;
    const coneRadiusSq = TELEKINETIC_GRAB_CONE_RADIUS_METERS * TELEKINETIC_GRAB_CONE_RADIUS_METERS;
    let best: WeaponEnemyTarget | null = null;
    let bestPerpSq = coneRadiusSq;
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      if (isHeldByAnyHand(enemy.id)) continue;
      if (canGrab && !canGrab(enemy.id)) continue;
      const midY = enemy.y + 0.08;
      const dx = enemy.x - origin.x;
      const dy = midY - origin.y;
      const dz = enemy.z - origin.z;
      const proj = dx * direction.x + dy * direction.y + dz * direction.z;
      if (proj < 0.04 || proj > TELEKINETIC_GRAB_MAX_RANGE_METERS) continue;
      const px = dx - direction.x * proj;
      const py = dy - direction.y * proj;
      const pz = dz - direction.z * proj;
      const perpSq = px * px + py * py + pz * pz;
      if (perpSq <= bestPerpSq) {
        bestPerpSq = perpSq;
        best = enemy;
      }
    }
    return best;
  }

  function emitShockwaveHits(
    hand: Handedness,
    cx: number,
    cy: number,
    cz: number,
    excludeEnemyId: string | null,
    damage: number,
    events: WeaponCombatEvent[],
  ): void {
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const other = aliveEnemies[i];
      if (other.id === excludeEnemyId) continue;
      const distSq = distanceSqToEnemySpine(cx, cy, cz, other);
      if (distSq > shockwaveRadiusSq) continue;

      const dx = other.x - cx;
      const dz = other.z - cz;
      const horiz = Math.hypot(dx, dz);
      const nx = horiz > 1e-5 ? dx / horiz : 1;
      const nz = horiz > 1e-5 ? dz / horiz : 0;

      events.push({
        type: 'hit',
        hand,
        weaponId: 'bare_hands',
        enemyId: other.id,
        zone: 'torso',
        damage,
        impulse: [
          nx * SHOCKWAVE_RADIAL_IMPULSE,
          SHOCKWAVE_MIN_UP_IMPULSE,
          nz * SHOCKWAVE_RADIAL_IMPULSE,
        ],
        hitPosition: [other.x, other.y, other.z],
        isCrit: false,
        shockwave: true,
      });
    }
  }

  return {
    state,

    isHoldingEnemy(hand) {
      if (hand) return hands[hand].heldEnemyId !== null;
      return hands.left.heldEnemyId !== null || hands.right.heldEnemyId !== null;
    },

    getHeldEnemyId(hand) {
      return hands[hand].heldEnemyId;
    },

    forceReleaseAll() {
      const events: WeaponCombatEvent[] = [];
      for (let i = 0; i < SIDES.length; i += 1) {
        const slot = hands[SIDES[i]];
        if (slot.heldEnemyId !== null) {
          events.push({
            type: 'grab_release',
            hand: slot.hand,
            enemyId: slot.heldEnemyId,
            throwVelocity: [0, 0, 0],
            angularVelocity: [0, 0, 0],
          });
          slot.heldEnemyId = null;
        }
        slot.prevGrabGestureActive = false;
        slot.hasPrevFistPos = false;
      }
      syncState();
      return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
    },

    reset() {
      for (let i = 0; i < SIDES.length; i += 1) {
        const slot = hands[SIDES[i]];
        slot.heldEnemyId = null;
        slot.prevGrabGestureActive = false;
        slot.smashCooldownSec = 0;
        slot.hasPrevFistPos = false;
        slot.prevFistPos.set(0, 0, 0);
      }
      syncState();
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      aliveEnemies.length = 0;
      enemyById.clear();
      for (let i = 0; i < context.enemies.length; i += 1) {
        const enemy = context.enemies[i];
        if (!isEnemyTargetAlive(enemy)) continue;
        aliveEnemies.push(enemy);
        enemyById.set(enemy.id, enemy);
      }

      const events: WeaponCombatEvent[] = [];

      for (let i = 0; i < SIDES.length; i += 1) {
        const side = SIDES[i];
        const slot = hands[side];
        const frame = input[side];
        const gesture = frame.gesture;

        if (slot.smashCooldownSec > 0) {
          slot.smashCooldownSec = Math.max(0, slot.smashCooldownSec - safeDt);
        }

        const tracked = frame.tracked && gesture.tracked;
        const grabPoseActive =
          tracked &&
          (gesture.pinchActive || (frame.sourceKind === 'controller' && gesture.fistActive));
        const grabRisingEdge = !slot.prevGrabGestureActive && grabPoseActive;

        if (tracked) {
          resolveFistCenter(frame, scratchFistPos);
        }

        let grabbedThisFrame = false;

        if (slot.heldEnemyId !== null) {
          const heldAlive = enemyById.has(slot.heldEnemyId);
          if (!heldAlive || !grabPoseActive) {
            const rel = frame.releaseVelocity;
            const mult = heldAlive ? spec.throwAssistMultiplier : 0;
            events.push({
              type: 'grab_release',
              hand: side,
              enemyId: slot.heldEnemyId,
              throwVelocity: [rel.linear.x * mult, rel.linear.y * mult, rel.linear.z * mult],
              angularVelocity: heldAlive
                ? [rel.angular.x, rel.angular.y, rel.angular.z]
                : [0, 0, 0],
            });
            if (heldAlive) {
              events.push({ type: 'haptic', hand: side, preset: 'tick' });
            }
            slot.heldEnemyId = null;
          } else {
            resolveGrabPoint(frame, scratchGrabPos);
            const q = gesture.wristQuaternion;
            events.push({
              type: 'grab_hold',
              hand: side,
              enemyId: slot.heldEnemyId,
              position: [scratchGrabPos.x, scratchGrabPos.y, scratchGrabPos.z],
              quaternion: [q.x, q.y, q.z, q.w],
            });
          }
        } else if (
          grabPoseActive &&
          (gesture.pinchActive || frame.currentVelocity.speed < spec.fistSmashSpeedThreshold)
        ) {
          resolveGrabPoint(frame, scratchGrabPos);
          let candidate = findNearestGrabbableEnemy(
            scratchGrabPos.x,
            scratchGrabPos.y,
            scratchGrabPos.z,
            context.canGrab,
          );
          // Allow ranged telekinetic grab on rising edge when pointing at an enemy (essential in Seated Mode).
          if (!candidate && grabRisingEdge) {
            candidate = findAimedGrabbableEnemy(
              gesture.aimOrigin,
              gesture.aimDirection,
              context.canGrab,
            );
          }
          if (candidate) {
            slot.heldEnemyId = candidate.id;
            grabbedThisFrame = true;
            const q = gesture.wristQuaternion;
            events.push({ type: 'grab_start', hand: side, enemyId: candidate.id });
            events.push({
              type: 'grab_hold',
              hand: side,
              enemyId: candidate.id,
              position: [scratchGrabPos.x, scratchGrabPos.y, scratchGrabPos.z],
              quaternion: [q.x, q.y, q.z, q.w],
            });
            events.push({ type: 'haptic', hand: side, preset: 'press' });
          }
        }

        // Fist Smash (optical hand requires a closed fist so reaching with an open hand never kills
        // the target before you pinch to grab; Touch controllers can smash/swat when not pinching).
        const smashGestureReady =
          frame.sourceKind === 'controller' ? !gesture.pinchActive : gesture.fistActive;
        if (
          slot.heldEnemyId === null &&
          !grabbedThisFrame &&
          tracked &&
          smashGestureReady &&
          slot.smashCooldownSec <= 0 &&
          frame.currentVelocity.speed >= spec.fistSmashSpeedThreshold
        ) {
          const prevPos = slot.hasPrevFistPos ? slot.prevFistPos : scratchFistPos;
          const hits = sweepSphereAgainstEnemies(
            prevPos,
            scratchFistPos,
            FIST_SMASH_SPHERE_RADIUS_METERS,
            aliveEnemies,
          );

          if (hits.length > 0) {
            const primary = hits[0];
            scratchSmashDir.copy(frame.currentVelocity.linear);
            const dirLen = scratchSmashDir.length();
            if (dirLen > 1e-5) {
              scratchSmashDir.multiplyScalar(1 / dirLen);
            } else {
              scratchSmashDir.set(0, -1, 0);
            }
            const impulseMag = Math.max(spec.impulse, frame.currentVelocity.speed * 1.4);
            events.push({
              type: 'hit',
              hand: side,
              weaponId: 'bare_hands',
              enemyId: primary.enemyId,
              zone: primary.zone,
              damage: spec.fistSmashDamage,
              impulse: [
                scratchSmashDir.x * impulseMag,
                scratchSmashDir.y * impulseMag,
                scratchSmashDir.z * impulseMag,
              ],
              hitPosition: [primary.hitX, primary.hitY, primary.hitZ],
              isCrit: false,
            });
            emitShockwaveHits(
              side,
              primary.hitX,
              primary.hitY,
              primary.hitZ,
              primary.enemyId,
              spec.damage,
              events,
            );
            events.push({
              type: 'fist_smash_impact',
              hand: side,
              position: [primary.hitX, primary.hitY, primary.hitZ],
              speed: frame.currentVelocity.speed,
            });
            events.push({ type: 'haptic', hand: side, preset: 'hit' });
            slot.smashCooldownSec = spec.cooldownSec;
          } else if (
            scratchFistPos.y <= TABLE_SMASH_MAX_Y_METERS &&
            frame.currentVelocity.linear.y < TABLE_SMASH_MIN_DOWNWARD_VY
          ) {
            events.push({
              type: 'fist_smash_impact',
              hand: side,
              position: [scratchFistPos.x, 0, scratchFistPos.z],
              speed: frame.currentVelocity.speed,
            });
            emitShockwaveHits(
              side,
              scratchFistPos.x,
              0,
              scratchFistPos.z,
              null,
              spec.fistSmashDamage,
              events,
            );
            events.push({ type: 'haptic', hand: side, preset: 'hit' });
            slot.smashCooldownSec = spec.cooldownSec;
          }
        }

        slot.prevGrabGestureActive = grabPoseActive;
        if (tracked) {
          slot.prevFistPos.copy(scratchFistPos);
          slot.hasPrevFistPos = true;
        } else {
          slot.hasPrevFistPos = false;
        }
      }

      syncState();
      return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
    },
  };
}
