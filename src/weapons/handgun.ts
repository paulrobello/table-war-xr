import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import { raycastEnemies } from '../physics/hand-colliders.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import {
  EMPTY_WEAPON_EVENTS,
  isEnemyTargetAlive,
  resolveWeaponUpVector,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from './types.ts';

export const HANDGUN_RANGE_METERS = 8.0;
export const HANDGUN_RECOIL_DECAY_SEC = 0.18;
export const HANDGUN_QUICK_RELOAD_ANGULAR_X = -4.0;
export const HANDGUN_QUICK_RELOAD_LINEAR_Y = -1.5;

export interface HandgunState {
  readonly hand: Handedness;
  readonly aimActive: boolean;
  readonly gripOrigin?: THREE.Vector3;
  readonly muzzleOrigin: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  readonly upDirection?: THREE.Vector3;
  readonly ammo: number;
  readonly magazineSize: number;
  readonly reloading: boolean;
  readonly reloadProgress: number;
  readonly recoilKick: number;
  readonly triggerArmed: boolean;
}

export interface HandgunController {
  readonly state: HandgunState;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  reset(): void;
}

/**
 * Creates the dominant-hand Handgun controller with `0.65 / 0.35` trigger hysteresis,
 * `8`-round magazine, hitscan `raycastEnemies(...)` limb-sever rounds, shell ejection,
 * recoil kick state, `1.0 s` empty auto-reload, and downward wrist-flick quick-reload.
 */
export function createHandgunController(): HandgunController {
  const spec = WEAPON_BY_ID.handgun;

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
  };

  let fireCooldownSec = 0;
  let reloadElapsedSec = 0;

  const scratchRight = new THREE.Vector3();
  const scratchUp = new THREE.Vector3(0, 1, 0);
  const scratchBarrelUp = new THREE.Vector3(0, 1, 0);
  const scratchEject = new THREE.Vector3();
  const aliveEnemies: WeaponEnemyTarget[] = [];

  return {
    state: mutableState,

    reset() {
      mutableState.aimActive = false;
      mutableState.gripOrigin.set(0, 0, 0);
      mutableState.muzzleOrigin.set(0, 0, 0);
      mutableState.aimDirection.set(0, 0, -1);
      mutableState.upDirection.set(0, 1, 0);
      mutableState.ammo = spec.magazineSize;
      mutableState.reloading = false;
      mutableState.reloadProgress = 0;
      mutableState.recoilKick = 0;
      mutableState.triggerArmed = true;
      fireCooldownSec = 0;
      reloadElapsedSec = 0;
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (fireCooldownSec > 0) {
        fireCooldownSec = Math.max(0, fireCooldownSec - safeDt);
      }
      if (mutableState.recoilKick > 0 && safeDt > 0) {
        mutableState.recoilKick = Math.max(
          0,
          mutableState.recoilKick - safeDt / HANDGUN_RECOIL_DECAY_SEC,
        );
      }

      const domHand = input.dominantHand;
      const dom = input[domHand];
      mutableState.hand = domHand;
      const tracked = dom.tracked && dom.gesture.tracked;
      const events: WeaponCombatEvent[] = [];

      // Advance active chamber reload timer
      if (mutableState.reloading && safeDt > 0) {
        reloadElapsedSec += safeDt;
        mutableState.reloadProgress = Math.min(1, reloadElapsedSec / spec.reloadDurationSec);
        if (reloadElapsedSec >= spec.reloadDurationSec) {
          mutableState.reloading = false;
          mutableState.reloadProgress = 0;
          reloadElapsedSec = 0;
          mutableState.ammo = spec.magazineSize;
          events.push({
            type: 'handgun_reload_complete',
            hand: domHand,
            ammo: spec.magazineSize,
          });
          events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
        }
      }

      if (!tracked) {
        mutableState.aimActive = false;
        return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
      }

      const g = dom.gesture;
      mutableState.gripOrigin.copy(g.sourceKind === 'controller' ? g.wristPosition : g.aimOrigin);
      mutableState.aimDirection.copy(g.aimDirection);
      if (mutableState.aimDirection.lengthSq() > 1e-8) {
        mutableState.aimDirection.normalize();
      } else {
        mutableState.aimDirection.set(0, 0, -1).applyQuaternion(g.wristQuaternion).normalize();
      }
      // Compute true barrel muzzle matching handgun.glb (-gripSocket = (0, +0.048, +0.141))
      // using the hand/controller's true rolled up vector.
      resolveWeaponUpVector(g, mutableState.aimDirection, mutableState.upDirection);
      scratchBarrelUp.copy(mutableState.upDirection);
      mutableState.muzzleOrigin
        .copy(mutableState.gripOrigin)
        .addScaledVector(scratchBarrelUp, 0.048)
        .addScaledVector(mutableState.aimDirection, 0.141);
      mutableState.aimActive = g.pistolPoseActive;

      // Trigger hysteresis reset
      if (g.triggerCurl < spec.triggerResetThreshold) {
        mutableState.triggerArmed = true;
      }

      // Quick wrist-flick reload when magazine is below full
      if (
        mutableState.ammo < spec.magazineSize &&
        (dom.currentVelocity.angular.x < HANDGUN_QUICK_RELOAD_ANGULAR_X ||
          dom.currentVelocity.linear.y < HANDGUN_QUICK_RELOAD_LINEAR_Y)
      ) {
        mutableState.reloading = false;
        mutableState.reloadProgress = 0;
        reloadElapsedSec = 0;
        mutableState.ammo = spec.magazineSize;
        events.push({
          type: 'handgun_reload_start',
          hand: domHand,
          quickReload: true,
          durationSec: 0,
        });
        events.push({
          type: 'handgun_reload_complete',
          hand: domHand,
          ammo: spec.magazineSize,
        });
        events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
        return events;
      }

      // Semi-auto fire on trigger rising edge while in pistol pose
      if (
        g.pistolPoseActive &&
        !mutableState.reloading &&
        mutableState.ammo > 0 &&
        fireCooldownSec <= 0 &&
        mutableState.triggerArmed &&
        g.triggerCurl > spec.triggerPressThreshold
      ) {
        mutableState.triggerArmed = false;
        mutableState.ammo -= 1;
        fireCooldownSec = spec.cooldownSec;
        mutableState.recoilKick = 1.0;

        events.push({
          type: 'handgun_fire',
          hand: domHand,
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
          remainingAmmo: mutableState.ammo,
          magazineSize: spec.magazineSize,
        });

        // Compute outward shell-casing eject velocity
        scratchUp.set(0, 1, 0);
        scratchRight.crossVectors(mutableState.aimDirection, scratchUp);
        if (scratchRight.lengthSq() <= 1e-6) {
          scratchRight.set(1, 0, 0);
        } else {
          scratchRight.normalize();
        }
        const sideSign = domHand === 'right' ? 1 : -1;
        scratchEject
          .set(0, 1.3, 0)
          .addScaledVector(scratchRight, 1.1 * sideSign)
          .addScaledVector(mutableState.aimDirection, -0.35);

        events.push({
          type: 'shell_eject',
          hand: domHand,
          position: [
            mutableState.muzzleOrigin.x,
            mutableState.muzzleOrigin.y,
            mutableState.muzzleOrigin.z,
          ],
          velocity: [scratchEject.x, scratchEject.y, scratchEject.z],
        });
        events.push({ type: 'haptic', hand: domHand, preset: 'hit' });

        // Hitscan raycast against alive enemies
        aliveEnemies.length = 0;
        for (let i = 0; i < context.enemies.length; i += 1) {
          const enemy = context.enemies[i];
          if (isEnemyTargetAlive(enemy)) {
            aliveEnemies.push(enemy);
          }
        }
        const hit = raycastEnemies(
          mutableState.muzzleOrigin,
          mutableState.aimDirection,
          HANDGUN_RANGE_METERS,
          aliveEnemies,
        );
        if (hit) {
          events.push({
            type: 'hit',
            hand: domHand,
            weaponId: 'handgun',
            enemyId: hit.enemyId,
            zone: hit.zone,
            damage: spec.damage,
            impulse: [
              mutableState.aimDirection.x * spec.impulse,
              mutableState.aimDirection.y * spec.impulse,
              mutableState.aimDirection.z * spec.impulse,
            ],
            hitPosition: [hit.hitX, hit.hitY, hit.hitZ],
            isCrit: hit.zone === 'head',
          });
        }

        // Auto-start reload when magazine hits 0
        if (mutableState.ammo === 0) {
          mutableState.reloading = true;
          mutableState.reloadProgress = 0;
          reloadElapsedSec = 0;
          events.push({
            type: 'handgun_reload_start',
            hand: domHand,
            quickReload: false,
            durationSec: spec.reloadDurationSec,
          });
        }
      }

      return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
    },
  };
}
