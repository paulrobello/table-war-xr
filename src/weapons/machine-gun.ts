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

export const MACHINE_GUN_RANGE_METERS = 6.0;
export const MACHINE_GUN_PIERCE_COUNT = 2;
export const MACHINE_GUN_PIERCE_IMPULSE_FALLOFF = 0.8;
export const MACHINE_GUN_MAX_ROUNDS_PER_STEP = 3;
export const MACHINE_GUN_HEAT_PER_ROUND = 0.035;
export const MACHINE_GUN_COOL_PER_SEC = 0.45;
export const MACHINE_GUN_VENT_RESUME_HEAT = 0.35;
export const MACHINE_GUN_TRACER_POOL_SIZE = 24;
export const MACHINE_GUN_TRACER_LIFETIME_SEC = 0.12;
export const MACHINE_GUN_SHELL_POOL_SIZE = 24;
export const MACHINE_GUN_SHELL_LIFETIME_SEC = 0.6;
export const MACHINE_GUN_SHELL_GRAVITY_Y = -9.81;
export const MACHINE_GUN_RECOIL_DECAY_SEC = 0.1;
export const MACHINE_GUN_QUICK_RELOAD_ANGULAR_X = -4.0;
export const MACHINE_GUN_QUICK_RELOAD_LINEAR_Y = -1.5;

/** Deterministic `[yaw, pitch]` radian offsets cycled per round (no `Math.random`). */
export const MACHINE_GUN_SPREAD_PATTERN: readonly (readonly [number, number])[] = Object.freeze([
  [0, 0],
  [0.006, 0.004],
  [-0.005, 0.007],
  [0.003, -0.004],
  [-0.007, -0.002],
  [0.008, 0.006],
  [-0.002, 0.009],
  [0.005, -0.007],
]);

export interface MachineGunTracer {
  active: boolean;
  ageSec: number;
  readonly origin: THREE.Vector3;
  readonly direction: THREE.Vector3;
  lengthMeters: number;
}

export interface MachineGunShell {
  active: boolean;
  ageSec: number;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
}

export interface MachineGunState {
  readonly hand: Handedness;
  readonly aimActive: boolean;
  readonly firing: boolean;
  readonly gripOrigin: THREE.Vector3;
  readonly muzzleOrigin: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  readonly upDirection: THREE.Vector3;
  readonly ammo: number;
  readonly magazineSize: number;
  readonly heat: number;
  readonly overheated: boolean;
  readonly reloading: boolean;
  readonly reloadProgress: number;
  readonly recoilKick: number;
  readonly roundsFired: number;
  readonly tracers: readonly MachineGunTracer[];
  readonly shells: readonly MachineGunShell[];
}

export interface MachineGunController {
  readonly state: MachineGunState;
  step(input: InputRigState, dt: number, context: WeaponStepContext): readonly WeaponCombatEvent[];
  reset(): void;
}

/**
 * Creates the dominant-hand runic Machine Gun: sustained full-auto fire while
 * `triggerCurl > 0.60` in pistol pose at `roundsPerSecond`, heat build-up into a vent
 * lockout, `45`-round magazine with `1.4 s` auto-reload or wrist-snap quick reload,
 * 2-enemy piercing hitscan rounds, and fixed pools of tracers and shell casings.
 */
export function createMachineGunController(): MachineGunController {
  const spec = WEAPON_BY_ID.machine_gun;
  const roundIntervalSec = 1 / spec.roundsPerSecond;

  const tracers: MachineGunTracer[] = [];
  for (let i = 0; i < MACHINE_GUN_TRACER_POOL_SIZE; i += 1) {
    tracers.push({
      active: false,
      ageSec: 0,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, -1),
      lengthMeters: 0,
    });
  }
  const shells: MachineGunShell[] = [];
  for (let i = 0; i < MACHINE_GUN_SHELL_POOL_SIZE; i += 1) {
    shells.push({
      active: false,
      ageSec: 0,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
    });
  }

  const mutableState = {
    hand: 'right' as Handedness,
    aimActive: false,
    firing: false,
    gripOrigin: new THREE.Vector3(),
    muzzleOrigin: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(0, 0, -1),
    upDirection: new THREE.Vector3(0, 1, 0),
    ammo: spec.magazineSize,
    magazineSize: spec.magazineSize,
    heat: 0,
    overheated: false,
    reloading: false,
    reloadProgress: 0,
    recoilKick: 0,
    roundsFired: 0,
    tracers: tracers as readonly MachineGunTracer[],
    shells: shells as readonly MachineGunShell[],
  };

  let fireAccumulatorSec = roundIntervalSec;
  let reloadElapsedSec = 0;
  let tracerCursor = 0;
  let shellCursor = 0;

  const scratchRight = new THREE.Vector3();
  const scratchUp = new THREE.Vector3();
  const scratchDir = new THREE.Vector3();
  const aliveEnemies: WeaponEnemyTarget[] = [];

  function advancePools(dt: number): void {
    for (let i = 0; i < tracers.length; i += 1) {
      const tracer = tracers[i];
      if (!tracer.active) continue;
      tracer.ageSec += dt;
      if (tracer.ageSec >= MACHINE_GUN_TRACER_LIFETIME_SEC) tracer.active = false;
    }
    for (let i = 0; i < shells.length; i += 1) {
      const shell = shells[i];
      if (!shell.active) continue;
      shell.ageSec += dt;
      shell.velocity.y += MACHINE_GUN_SHELL_GRAVITY_Y * dt;
      shell.position.addScaledVector(shell.velocity, dt);
      if (shell.ageSec >= MACHINE_GUN_SHELL_LIFETIME_SEC || shell.position.y <= 0) {
        shell.active = false;
      }
    }
  }

  function startReload(hand: Handedness, events: WeaponCombatEvent[]): void {
    mutableState.reloading = true;
    mutableState.reloadProgress = 0;
    reloadElapsedSec = 0;
    events.push({
      type: 'p6_reload_start',
      hand,
      weaponId: 'machine_gun',
      method: 'auto',
      durationSec: spec.reloadDurationSec,
    });
  }

  function completeReload(hand: Handedness, events: WeaponCombatEvent[]): void {
    mutableState.reloading = false;
    mutableState.reloadProgress = 0;
    reloadElapsedSec = 0;
    mutableState.ammo = spec.magazineSize;
    events.push({
      type: 'p6_reload_complete',
      hand,
      weaponId: 'machine_gun',
      ammo: spec.magazineSize,
    });
    events.push({ type: 'haptic', hand, preset: 'confirm' });
  }

  function fireRound(
    hand: Handedness,
    context: WeaponStepContext,
    events: WeaponCombatEvent[],
  ): void {
    const pattern =
      MACHINE_GUN_SPREAD_PATTERN[mutableState.roundsFired % MACHINE_GUN_SPREAD_PATTERN.length];
    scratchUp.set(0, 1, 0);
    scratchRight.crossVectors(mutableState.aimDirection, scratchUp);
    if (scratchRight.lengthSq() <= 1e-6) {
      scratchRight.set(1, 0, 0);
    } else {
      scratchRight.normalize();
    }
    scratchUp.crossVectors(scratchRight, mutableState.aimDirection).normalize();
    scratchDir
      .copy(mutableState.aimDirection)
      .addScaledVector(scratchRight, pattern[0])
      .addScaledVector(scratchUp, pattern[1])
      .normalize();

    mutableState.ammo -= 1;
    mutableState.roundsFired += 1;
    mutableState.recoilKick = 1.0;
    mutableState.heat = Math.min(1, mutableState.heat + MACHINE_GUN_HEAT_PER_ROUND);

    const tracerSlot = tracerCursor;
    const tracer = tracers[tracerSlot];
    tracerCursor = (tracerCursor + 1) % tracers.length;
    tracer.active = true;
    tracer.ageSec = 0;
    tracer.origin.copy(mutableState.muzzleOrigin);
    tracer.direction.copy(scratchDir);
    tracer.lengthMeters = MACHINE_GUN_RANGE_METERS;

    const shell = shells[shellCursor];
    shellCursor = (shellCursor + 1) % shells.length;
    const sideSign = hand === 'right' ? 1 : -1;
    shell.active = true;
    shell.ageSec = 0;
    shell.position.copy(mutableState.muzzleOrigin);
    shell.velocity
      .set(0, 1.2, 0)
      .addScaledVector(scratchRight, 1.0 * sideSign)
      .addScaledVector(mutableState.aimDirection, -0.3);

    events.push({
      type: 'machine_gun_fire',
      hand,
      origin: [
        mutableState.muzzleOrigin.x,
        mutableState.muzzleOrigin.y,
        mutableState.muzzleOrigin.z,
      ],
      direction: [scratchDir.x, scratchDir.y, scratchDir.z],
      tracerSlot,
      remainingAmmo: mutableState.ammo,
      magazineSize: spec.magazineSize,
      heat: mutableState.heat,
    });

    // Piercing hitscan: each round tears through up to MACHINE_GUN_PIERCE_COUNT enemies.
    aliveEnemies.length = 0;
    for (let i = 0; i < context.enemies.length; i += 1) {
      const enemy = context.enemies[i];
      if (isEnemyTargetAlive(enemy)) aliveEnemies.push(enemy);
    }
    let impulseScale = 1;
    for (let p = 0; p < MACHINE_GUN_PIERCE_COUNT && aliveEnemies.length > 0; p += 1) {
      const hit = raycastEnemies(
        mutableState.muzzleOrigin,
        scratchDir,
        MACHINE_GUN_RANGE_METERS,
        aliveEnemies,
      );
      if (!hit) break;
      const impulseMag = spec.impulse * impulseScale;
      events.push({
        type: 'hit',
        hand,
        weaponId: 'machine_gun',
        enemyId: hit.enemyId,
        zone: hit.zone,
        damage: spec.damage,
        impulse: [scratchDir.x * impulseMag, scratchDir.y * impulseMag, scratchDir.z * impulseMag],
        hitPosition: [hit.hitX, hit.hitY, hit.hitZ],
        isCrit: hit.zone === 'head',
      });
      for (let i = 0; i < aliveEnemies.length; i += 1) {
        if (aliveEnemies[i].id === hit.enemyId) {
          aliveEnemies[i] = aliveEnemies[aliveEnemies.length - 1];
          aliveEnemies.length -= 1;
          break;
        }
      }
      impulseScale *= MACHINE_GUN_PIERCE_IMPULSE_FALLOFF;
    }
    events.push({ type: 'haptic', hand, preset: 'tick' });
  }

  return {
    state: mutableState,

    reset() {
      mutableState.aimActive = false;
      mutableState.firing = false;
      mutableState.muzzleOrigin.set(0, 0, 0);
      mutableState.aimDirection.set(0, 0, -1);
      mutableState.upDirection.set(0, 1, 0);
      mutableState.ammo = spec.magazineSize;
      mutableState.heat = 0;
      mutableState.overheated = false;
      mutableState.reloading = false;
      mutableState.reloadProgress = 0;
      mutableState.recoilKick = 0;
      mutableState.roundsFired = 0;
      for (let i = 0; i < tracers.length; i += 1) tracers[i].active = false;
      for (let i = 0; i < shells.length; i += 1) shells[i].active = false;
      fireAccumulatorSec = roundIntervalSec;
      reloadElapsedSec = 0;
      tracerCursor = 0;
      shellCursor = 0;
    },

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      const domHand = input.dominantHand;
      const dom = input[domHand];
      mutableState.hand = domHand;
      let events: WeaponCombatEvent[] | null = null;

      advancePools(safeDt);
      if (mutableState.recoilKick > 0 && safeDt > 0) {
        mutableState.recoilKick = Math.max(
          0,
          mutableState.recoilKick - safeDt / MACHINE_GUN_RECOIL_DECAY_SEC,
        );
      }

      if (mutableState.reloading && safeDt > 0) {
        reloadElapsedSec += safeDt;
        mutableState.reloadProgress = Math.min(1, reloadElapsedSec / spec.reloadDurationSec);
        if (reloadElapsedSec >= spec.reloadDurationSec) {
          events ??= [];
          completeReload(domHand, events);
        }
      }

      const tracked = dom.tracked && dom.gesture.tracked;
      const g = dom.gesture;
      const triggerHeld =
        tracked && g.pistolPoseActive && g.triggerCurl > spec.triggerHoldThreshold;
      const wasFiring = mutableState.firing;
      let ventedThisStep = false;
      mutableState.firing = false;

      // Barrel cools whenever it is not actively cycling rounds.
      if (!triggerHeld || mutableState.overheated || mutableState.reloading) {
        if (mutableState.heat > 0 && safeDt > 0) {
          mutableState.heat = Math.max(0, mutableState.heat - MACHINE_GUN_COOL_PER_SEC * safeDt);
        }
        if (mutableState.overheated && mutableState.heat <= MACHINE_GUN_VENT_RESUME_HEAT) {
          mutableState.overheated = false;
          ventedThisStep = true;
          events ??= [];
          events.push({ type: 'machine_gun_overheat', hand: domHand, vented: true });
        }
      }

      if (!tracked) {
        mutableState.aimActive = false;
        fireAccumulatorSec = roundIntervalSec;
        return events ?? EMPTY_WEAPON_EVENTS;
      }

      mutableState.gripOrigin.copy(g.sourceKind === 'controller' ? g.wristPosition : g.aimOrigin);
      mutableState.aimDirection.copy(g.aimDirection);
      if (mutableState.aimDirection.lengthSq() > 1e-8) {
        mutableState.aimDirection.normalize();
      } else {
        mutableState.aimDirection.set(0, 0, -1).applyQuaternion(g.wristQuaternion).normalize();
      }
      // Compute true barrel muzzle matching machine_gun.glb muzzleSocket (0, +0.040, +0.214)
      // using the hand/controller's rolled up vector.
      resolveWeaponUpVector(g, mutableState.aimDirection, mutableState.upDirection);
      scratchUp.copy(mutableState.upDirection);
      scratchRight.crossVectors(scratchUp, mutableState.aimDirection).normalize();
      mutableState.muzzleOrigin
        .copy(mutableState.gripOrigin)
        .addScaledVector(scratchUp, 0.04)
        .addScaledVector(mutableState.aimDirection, 0.214);
      mutableState.aimActive = g.pistolPoseActive;

      // Wrist-snap quick reload while trigger is released and magazine is not full.
      if (
        !triggerHeld &&
        !mutableState.reloading &&
        mutableState.ammo < spec.magazineSize &&
        (dom.currentVelocity.angular.x < MACHINE_GUN_QUICK_RELOAD_ANGULAR_X ||
          dom.currentVelocity.linear.y < MACHINE_GUN_QUICK_RELOAD_LINEAR_Y)
      ) {
        events ??= [];
        events.push({
          type: 'p6_reload_start',
          hand: domHand,
          weaponId: 'machine_gun',
          method: 'wrist_snap',
          durationSec: 0,
        });
        completeReload(domHand, events);
        return events;
      }

      if (!triggerHeld || mutableState.overheated || mutableState.reloading || ventedThisStep) {
        fireAccumulatorSec = roundIntervalSec;
        return events ?? EMPTY_WEAPON_EVENTS;
      }

      // Sustained fire: first round on the trigger's rising edge, then fixed cadence.
      fireAccumulatorSec = wasFiring
        ? Math.min(fireAccumulatorSec + safeDt, roundIntervalSec * MACHINE_GUN_MAX_ROUNDS_PER_STEP)
        : Math.max(fireAccumulatorSec, roundIntervalSec);
      mutableState.firing = true;

      let roundsThisStep = 0;
      while (
        fireAccumulatorSec >= roundIntervalSec - 1e-9 &&
        roundsThisStep < MACHINE_GUN_MAX_ROUNDS_PER_STEP &&
        mutableState.ammo > 0 &&
        !mutableState.overheated
      ) {
        fireAccumulatorSec -= roundIntervalSec;
        roundsThisStep += 1;
        events ??= [];
        fireRound(domHand, context, events);

        if (mutableState.heat >= 1) {
          mutableState.overheated = true;
          mutableState.firing = false;
          events.push({ type: 'machine_gun_overheat', hand: domHand, vented: false });
          events.push({ type: 'haptic', hand: domHand, preset: 'error' });
        }
        if (mutableState.ammo === 0) {
          mutableState.firing = false;
          startReload(domHand, events);
        }
      }

      return events ?? EMPTY_WEAPON_EVENTS;
    },
  };
}
