import * as THREE from 'three';
import type { MvpWeaponId } from '../content/weapons.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import { type BareHandsController, createBareHandsController } from './bare-hands.ts';
import { type BowArrowController, createBowArrowController } from './bow-arrow.ts';
import { createHandgunController, type HandgunController } from './handgun.ts';
import { createSpearController, type SpearController } from './spear.ts';
import {
  type ArenaInputTransformer,
  type BuildToolId,
  createArenaInputTransformer,
  EMPTY_WEAPON_EVENTS,
  type WeaponCombatEvent,
  type WeaponStepContext,
} from './types.ts';
import { createWallPlacer, type WallPlacerController } from './wall-placer.ts';

export * from './bare-hands.ts';
export * from './bow-arrow.ts';
export * from './handgun.ts';
export * from './spear.ts';
export * from './types.ts';
export * from './wall-placer.ts';

export interface WeaponManagerOptions {
  readonly initialWeaponId?: MvpWeaponId;
  readonly initialBuildTool?: BuildToolId;
}

export interface WeaponManager {
  readonly bareHands: BareHandsController;
  readonly spear: SpearController;
  readonly bowArrow: BowArrowController;
  readonly handgun: HandgunController;
  readonly wallPlacer: WallPlacerController;
  readonly activeWeaponId: MvpWeaponId;
  readonly activeBuildTool: BuildToolId;
  equipWeapon(weaponId: MvpWeaponId): readonly WeaponCombatEvent[];
  setBuildTool(tool: BuildToolId): readonly WeaponCombatEvent[];
  isCombatBusy(): boolean;
  step(
    inputState: InputRigState,
    dt: number,
    context: WeaponStepContext,
  ): readonly WeaponCombatEvent[];
  reset(): void;
}

function createUntrackedIdleInput(dominantHand: InputRigState['dominantHand']): InputRigState {
  const makeSide = (handedness: 'left' | 'right') => ({
    tracked: false,
    sourceKind: 'none' as const,
    gesture: {
      tracked: false,
      sourceKind: 'none' as const,
      handedness,
      wristPosition: new THREE.Vector3(),
      wristQuaternion: new THREE.Quaternion(),
      palmNormal: new THREE.Vector3(),
      aimOrigin: new THREE.Vector3(),
      aimDirection: new THREE.Vector3(0, 0, -1),
      pinchActive: false,
      pinchStrength: 0,
      pinchMidpoint: new THREE.Vector3(),
      fistActive: false,
      fistStrength: 0,
      pistolPoseActive: false,
      triggerCurl: 0,
      openPalmUp: false,
      thumbIndexSpanActive: false,
      thumbTip: new THREE.Vector3(),
      indexTip: new THREE.Vector3(),
      thumbIndexSpanMeters: 0,
    },
    currentVelocity: {
      linear: new THREE.Vector3(),
      angular: new THREE.Vector3(),
      speed: 0,
    },
    releaseVelocity: {
      linear: new THREE.Vector3(),
      angular: new THREE.Vector3(),
      speed: 0,
    },
  });

  return {
    left: makeSide('left'),
    right: makeSide('right'),
    activeInputKind: 'none',
    dominantHand,
  };
}

/**
 * Coordinates the 4 MVP weapon controllers (`bare_hands`, `spear`, `bow_arrow`, `handgun`)
 * and `wall-placer.ts` (`wooden_fence`, `wooden_wall`, `repair_tool`), exposing
 * `isCombatBusy()` for `WarChestMenu` suppression and emitting typed `WeaponCombatEvent[]`.
 */
export function createWeaponManager(options: WeaponManagerOptions = {}): WeaponManager {
  const bareHands = createBareHandsController();
  const spear = createSpearController();
  const bowArrow = createBowArrowController();
  const handgun = createHandgunController();
  const wallPlacer = createWallPlacer();
  const arenaTransformer: ArenaInputTransformer = createArenaInputTransformer();
  const idleRightInput = createUntrackedIdleInput('right');

  let activeWeaponId: MvpWeaponId = options.initialWeaponId ?? 'bare_hands';
  let activeBuildTool: BuildToolId = options.initialBuildTool ?? 'none';

  function releaseActiveWeaponTransients(): readonly WeaponCombatEvent[] {
    const releaseEvents = bareHands.forceReleaseAll();
    spear.clearImpaled();
    if (bowArrow.isActivelyDrawing()) {
      // Clear active draw without clearing already-flying pooled arrows
      bowArrow.step(idleRightInput, 0, { enemies: [] });
    }
    return releaseEvents;
  }

  return {
    bareHands,
    spear,
    bowArrow,
    handgun,
    wallPlacer,

    get activeWeaponId() {
      return activeWeaponId;
    },

    get activeBuildTool() {
      return activeBuildTool;
    },

    equipWeapon(weaponId) {
      const prevWasBareHands = activeWeaponId === 'bare_hands' && activeBuildTool === 'none';
      const events = prevWasBareHands ? bareHands.forceReleaseAll() : EMPTY_WEAPON_EVENTS;
      if (activeWeaponId !== weaponId) {
        if (activeWeaponId === 'spear') {
          spear.reset();
        } else if (activeWeaponId === 'bow_arrow' && bowArrow.isActivelyDrawing()) {
          bowArrow.step(idleRightInput, 0, { enemies: [] });
        }
      }
      wallPlacer.cancelStroke();
      activeWeaponId = weaponId;
      activeBuildTool = 'none';
      return events;
    },

    setBuildTool(tool) {
      let events = EMPTY_WEAPON_EVENTS;
      if (tool !== 'none') {
        events = releaseActiveWeaponTransients();
      } else {
        wallPlacer.cancelStroke();
      }
      activeBuildTool = tool;
      return events;
    },

    isCombatBusy() {
      if (activeBuildTool !== 'none') {
        return false;
      }
      return bareHands.isHoldingEnemy() || bowArrow.isActivelyDrawing();
    },

    step(inputState, dt, context) {
      const localInput = context.arenaWorldMatrix
        ? arenaTransformer.transform(inputState, context.arenaWorldMatrix)
        : inputState;

      let primaryEvents: readonly WeaponCombatEvent[];
      if (activeBuildTool !== 'none') {
        primaryEvents = wallPlacer.step(activeBuildTool, localInput, dt, context);
      } else {
        switch (activeWeaponId) {
          case 'bare_hands':
            primaryEvents = bareHands.step(localInput, dt, context);
            break;
          case 'spear':
            primaryEvents = spear.step(localInput, dt, context);
            break;
          case 'bow_arrow':
            primaryEvents = bowArrow.step(localInput, dt, context);
            break;
          case 'handgun':
            primaryEvents = handgun.step(localInput, dt, context);
            break;
        }
      }

      // Continue ticking any already-launched arrows while using another weapon or build tool
      if (
        (activeBuildTool !== 'none' || activeWeaponId !== 'bow_arrow') &&
        bowArrow.activeArrowCount() > 0
      ) {
        const bgArrowEvents = bowArrow.step(idleRightInput, dt, context);
        if (bgArrowEvents.length > 0) {
          if (primaryEvents.length === 0) return bgArrowEvents;
          return [...primaryEvents, ...bgArrowEvents];
        }
      }

      return primaryEvents;
    },

    reset() {
      activeWeaponId = options.initialWeaponId ?? 'bare_hands';
      activeBuildTool = options.initialBuildTool ?? 'none';
      bareHands.reset();
      spear.reset();
      bowArrow.reset();
      handgun.reset();
      wallPlacer.reset();
    },
  };
}
