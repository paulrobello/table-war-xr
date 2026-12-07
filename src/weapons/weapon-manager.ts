import * as THREE from 'three';
import type { WeaponId } from '../content/weapons.ts';
import type { InputRigState } from '../xr/input-rig.ts';
import { type BareHandsController, createBareHandsController } from './bare-hands.ts';
import { type BowArrowController, createBowArrowController } from './bow-arrow.ts';
import {
  createDarkMagicController,
  type DarkMagicController,
  type DarkMagicEvent,
  type DarkMagicStepContext,
} from './dark-magic.ts';
import { createGrenadeController, type GrenadeController } from './grenade.ts';
import { createHandgunController, type HandgunController } from './handgun.ts';
import { createMachineGunController, type MachineGunController } from './machine-gun.ts';
import { createMeleeBladeController, type MeleeBladeController } from './melee-blade.ts';
import { createShotgunController, type ShotgunController } from './shotgun.ts';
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

export const EMPTY_DARK_MAGIC_EVENTS: readonly DarkMagicEvent[] = Object.freeze([]);

export interface WeaponManagerOptions {
  readonly initialWeaponId?: WeaponId;
  readonly initialBuildTool?: BuildToolId;
}

export interface WeaponManager {
  readonly bareHands: BareHandsController;
  readonly spear: SpearController;
  readonly bowArrow: BowArrowController;
  readonly handgun: HandgunController;
  readonly machineGun: MachineGunController;
  readonly sword: MeleeBladeController;
  readonly battleAxe: MeleeBladeController;
  readonly shotgun: ShotgunController;
  readonly grenade: GrenadeController;
  readonly darkMagic: DarkMagicController;
  readonly wallPlacer: WallPlacerController;
  readonly activeWeaponId: WeaponId;
  readonly activeBuildTool: BuildToolId;
  equipWeapon(weaponId: WeaponId): readonly WeaponCombatEvent[];
  setBuildTool(tool: BuildToolId): readonly WeaponCombatEvent[];
  isCombatBusy(): boolean;
  /** War-Chest open state fed into the Dark Magic step context (cancels charges, blocks casts). */
  setMenuOpen(open: boolean): void;
  step(
    inputState: InputRigState,
    dt: number,
    context: WeaponStepContext,
  ): readonly WeaponCombatEvent[];
  /**
   * Dark Magic events from the most recent `step`. The gauntlet keeps ticking in the background
   * while frozen enemies or fireballs are live so thaw timers and in-flight orbs never stall.
   */
  takeDarkMagicEvents(): readonly DarkMagicEvent[];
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
 * Coordinates the MVP weapon controllers (`bare_hands`, `spear`, `bow_arrow`, `handgun`), the
 * Phase 6 arsenal (`machine_gun`, `sword`, `battle_axe`, `shotgun`, `grenade`, `dark_magic`) and
 * `wall-placer.ts` (every defense id plus `repair_tool`), exposing `isCombatBusy()` for
 * `WarChestMenu` suppression and emitting typed `WeaponCombatEvent[]`.
 */
export function createWeaponManager(options: WeaponManagerOptions = {}): WeaponManager {
  const bareHands = createBareHandsController();
  const spear = createSpearController();
  const bowArrow = createBowArrowController();
  const handgun = createHandgunController();
  const machineGun = createMachineGunController();
  const sword = createMeleeBladeController('sword');
  const battleAxe = createMeleeBladeController('battle_axe');
  const shotgun = createShotgunController();
  const grenade = createGrenadeController();
  const darkMagic = createDarkMagicController();
  const wallPlacer = createWallPlacer();
  const arenaTransformer: ArenaInputTransformer = createArenaInputTransformer();
  const idleRightInput = createUntrackedIdleInput('right');
  const makeMutableSuppressedSide = (handedness: 'left' | 'right') => ({
    tracked: false,
    sourceKind: 'none' as InputRigState['left']['sourceKind'],
    gesture: {
      tracked: false,
      sourceKind: 'none' as InputRigState['left']['sourceKind'],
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
      thumbIndexSpanMeters: 0,
      thumbTip: new THREE.Vector3(),
      indexTip: new THREE.Vector3(),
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
  const suppressedInput = {
    left: makeMutableSuppressedSide('left'),
    right: makeMutableSuppressedSide('right'),
    activeInputKind: 'none' as InputRigState['activeInputKind'],
    dominantHand: 'right' as InputRigState['dominantHand'],
  };

  const copySuppressedSide = (
    dst: ReturnType<typeof makeMutableSuppressedSide>,
    src: InputRigState['left'],
  ): void => {
    dst.tracked = src.tracked;
    dst.sourceKind = src.sourceKind;
    const dg = dst.gesture;
    const sg = src.gesture;
    dg.tracked = sg.tracked;
    dg.sourceKind = sg.sourceKind;
    dg.wristPosition.copy(sg.wristPosition);
    dg.wristQuaternion.copy(sg.wristQuaternion);
    dg.palmNormal.copy(sg.palmNormal);
    dg.aimOrigin.copy(sg.aimOrigin);
    dg.aimDirection.copy(sg.aimDirection);
    dg.pinchMidpoint.copy(sg.pinchMidpoint);
    dg.thumbTip.copy(sg.thumbTip);
    dg.indexTip.copy(sg.indexTip);
    // Zero all trigger/grip/gesture activations and swing velocities so menus never fire weapons,
    // while keeping pistolPoseActive so a held handgun stays visually seated in hand.
    dg.pinchActive = false;
    dg.pinchStrength = 0;
    dg.fistActive = false;
    dg.fistStrength = 0;
    dg.pistolPoseActive = sg.pistolPoseActive;
    dg.triggerCurl = 0;
    dg.openPalmUp = false;
    dg.thumbIndexSpanActive = false;
    dg.thumbIndexSpanMeters = 0;
    dst.currentVelocity.linear.set(0, 0, 0);
    dst.currentVelocity.angular.set(0, 0, 0);
    dst.currentVelocity.speed = 0;
    dst.releaseVelocity.linear.set(0, 0, 0);
    dst.releaseVelocity.angular.set(0, 0, 0);
    dst.releaseVelocity.speed = 0;
  };

  const buildSuppressedInput = (src: InputRigState): InputRigState => {
    suppressedInput.activeInputKind = src.activeInputKind;
    suppressedInput.dominantHand = src.dominantHand;
    copySuppressedSide(suppressedInput.left, src.left);
    copySuppressedSide(suppressedInput.right, src.right);
    return suppressedInput;
  };
  const darkMagicContext: { -readonly [K in keyof DarkMagicStepContext]: DarkMagicStepContext[K] } =
    {
      enemies: [],
      menuOpen: false,
    };

  let activeWeaponId: WeaponId = options.initialWeaponId ?? 'bare_hands';
  let activeBuildTool: BuildToolId = options.initialBuildTool ?? 'none';
  let menuOpen = false;
  let lastDarkMagicEvents: readonly DarkMagicEvent[] = EMPTY_DARK_MAGIC_EVENTS;

  function resetP6Transients(previous: WeaponId): void {
    switch (previous) {
      case 'machine_gun':
        machineGun.reset();
        break;
      case 'sword':
        sword.reset();
        break;
      case 'battle_axe':
        battleAxe.reset();
        break;
      case 'shotgun':
        shotgun.reset();
        break;
      case 'grenade':
        // A thrown grenade keeps flying and detonates in the background.
        if (grenade.state.phase !== 'thrown') grenade.reset();
        break;
      case 'dark_magic':
        darkMagic.cancelCasting();
        break;
      default:
        break;
    }
  }

  function stepDarkMagic(
    input: InputRigState,
    dt: number,
    context: WeaponStepContext,
  ): readonly DarkMagicEvent[] {
    darkMagicContext.enemies = context.enemies;
    darkMagicContext.canGrab = context.canGrab;
    darkMagicContext.defenses = context.defenses;
    darkMagicContext.menuOpen = menuOpen;
    return darkMagic.step(input, dt, darkMagicContext);
  }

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
    machineGun,
    sword,
    battleAxe,
    shotgun,
    grenade,
    darkMagic,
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
        } else {
          resetP6Transients(activeWeaponId);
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
        resetP6Transients(activeWeaponId);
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
      return (
        bareHands.isHoldingEnemy() ||
        bowArrow.isActivelyDrawing() ||
        (activeWeaponId === 'dark_magic' && darkMagic.isCasting())
      );
    },

    setMenuOpen(open) {
      menuOpen = open;
    },

    takeDarkMagicEvents() {
      const out = lastDarkMagicEvents;
      lastDarkMagicEvents = EMPTY_DARK_MAGIC_EVENTS;
      return out;
    },

    step(inputState, dt, context) {
      const localInput = context.arenaWorldMatrix
        ? arenaTransformer.transform(inputState, context.arenaWorldMatrix)
        : inputState;

      const activeInput = menuOpen ? buildSuppressedInput(localInput) : localInput;

      let primaryEvents: readonly WeaponCombatEvent[] = EMPTY_WEAPON_EVENTS;
      lastDarkMagicEvents = EMPTY_DARK_MAGIC_EVENTS;
      const magicActive = activeBuildTool === 'none' && activeWeaponId === 'dark_magic';
      if (magicActive) {
        lastDarkMagicEvents = stepDarkMagic(activeInput, dt, context);
      } else if (darkMagic.frozenCount() > 0 || darkMagic.activeProjectileCount() > 0) {
        lastDarkMagicEvents = stepDarkMagic(idleRightInput, dt, context);
      }
      if (activeBuildTool !== 'none') {
        primaryEvents = wallPlacer.step(activeBuildTool, activeInput, dt, context);
      } else {
        switch (activeWeaponId) {
          case 'bare_hands':
            primaryEvents = bareHands.step(activeInput, dt, context);
            break;
          case 'spear':
            primaryEvents = spear.step(activeInput, dt, context);
            break;
          case 'bow_arrow':
            primaryEvents = bowArrow.step(activeInput, dt, context);
            break;
          case 'handgun':
            primaryEvents = handgun.step(activeInput, dt, context);
            break;
          case 'machine_gun':
            primaryEvents = machineGun.step(activeInput, dt, context);
            break;
          case 'sword':
            primaryEvents = sword.step(activeInput, dt, context);
            break;
          case 'battle_axe':
            primaryEvents = battleAxe.step(activeInput, dt, context);
            break;
          case 'shotgun':
            primaryEvents = shotgun.step(activeInput, dt, context);
            break;
          case 'grenade':
            primaryEvents = grenade.step(activeInput, dt, context);
            break;
          case 'dark_magic':
            break;
        }
      }

      // A thrown grenade keeps flying and detonates while another weapon or build tool is active.
      if (
        (activeBuildTool !== 'none' || activeWeaponId !== 'grenade') &&
        grenade.state.phase === 'thrown'
      ) {
        const bgGrenadeEvents = grenade.step(idleRightInput, dt, context);
        if (bgGrenadeEvents.length > 0) {
          primaryEvents =
            primaryEvents.length === 0 ? bgGrenadeEvents : [...primaryEvents, ...bgGrenadeEvents];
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
      machineGun.reset();
      sword.reset();
      battleAxe.reset();
      shotgun.reset();
      grenade.reset();
      darkMagic.reset();
      menuOpen = false;
      lastDarkMagicEvents = EMPTY_DARK_MAGIC_EVENTS;
      wallPlacer.reset();
    },
  };
}
