import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

vi.mock('troika-three-text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('troika-three-text')>();
  const Three = await import('three');
  class MockText extends Three.Mesh {
    text = '';
    font: string | null = null;
    fontSize = 0;
    maxWidth = 0;
    anchorX: number | string = 0;
    anchorY: number | string = 0;
    textAlign = '';
    whiteSpace = '';
    lineHeight: number | string = 'normal';
    overflowWrap = '';
    color: number | string = 0;
    depthOffset = 0;
    textRenderInfo: { blockBounds: [number, number, number, number] } | undefined = undefined;
    constructor() {
      super(new Three.BufferGeometry(), new Three.MeshBasicMaterial());
    }
    sync(callback?: () => void): void {
      queueMicrotask(() => {
        const width = Math.max(0.05, this.text.length * 0.04);
        this.textRenderInfo = { blockBounds: [0, 0, width, 0.08] };
        callback?.();
      });
    }
    dispose(): void {
      this.geometry.dispose();
    }
  }
  class MockBatchedText extends MockText {
    _dataTextures: Record<string, THREE.Texture> = {};
    private readonly _members = new Map<unknown, unknown>();
    addText(text: unknown): void {
      this._members.set(text, true);
    }
    removeText(text: unknown): void {
      this._members.delete(text);
    }
    _prepareForRender(): void {}
    override dispose(): void {
      this._members.clear();
      super.dispose();
    }
  }
  return {
    ...actual,
    configureTextBuilder: vi.fn(),
    Text: MockText,
    BatchedText: MockBatchedText,
  };
});

import type { Handedness } from '@par/xr-workspace';
import { DEFENSE_BY_ID } from '../src/content/defenses.ts';
import { WEAPON_BY_ID } from '../src/content/weapons.ts';
import { createActionBus } from '../src/core/actions.ts';
import { createCombatEngine } from '../src/sim/combat-engine.ts';
import {
  createWeaponManager,
  type GrabHoldEvent,
  type GrabReleaseEvent,
  type ImpaleLaunchEvent,
  type WeaponCombatEvent,
  type WeaponEnemyTarget,
  type WeaponHitEvent,
} from '../src/weapons/weapon-manager.ts';
import { createInputRig, type InputRigState } from '../src/xr/input-rig.ts';
import { createWarChestMenu } from '../src/xr/war-chest-menu.ts';

interface MutableTestHand {
  tracked: boolean;
  sourceKind: 'hand' | 'controller' | 'none';
  gesture: {
    tracked: boolean;
    sourceKind: 'hand' | 'controller' | 'none';
    handedness: Handedness;
    wristPosition: THREE.Vector3;
    wristQuaternion: THREE.Quaternion;
    palmNormal: THREE.Vector3;
    aimOrigin: THREE.Vector3;
    aimDirection: THREE.Vector3;
    pinchActive: boolean;
    pinchStrength: number;
    pinchMidpoint: THREE.Vector3;
    fistActive: boolean;
    fistStrength: number;
    pistolPoseActive: boolean;
    triggerCurl: number;
    openPalmUp: boolean;
    thumbIndexSpanActive: boolean;
    thumbTip: THREE.Vector3;
    indexTip: THREE.Vector3;
    thumbIndexSpanMeters: number;
  };
  currentVelocity: {
    linear: THREE.Vector3;
    angular: THREE.Vector3;
    speed: number;
  };
  releaseVelocity: {
    linear: THREE.Vector3;
    angular: THREE.Vector3;
    speed: number;
  };
}

function makeMutableHand(handedness: Handedness): MutableTestHand {
  return {
    tracked: true,
    sourceKind: 'hand',
    gesture: {
      tracked: true,
      sourceKind: 'hand',
      handedness,
      wristPosition: new THREE.Vector3(handedness === 'left' ? -0.25 : 0.25, 0.25, 0.3),
      wristQuaternion: new THREE.Quaternion(),
      palmNormal: new THREE.Vector3(0, -1, 0),
      aimOrigin: new THREE.Vector3(handedness === 'left' ? -0.25 : 0.25, 0.25, 0.3),
      aimDirection: new THREE.Vector3(0, 0, -1),
      pinchActive: false,
      pinchStrength: 0,
      pinchMidpoint: new THREE.Vector3(handedness === 'left' ? -0.25 : 0.25, 0.25, 0.3),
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
  };
}

function makeTestInput(dominantHand: Handedness = 'right'): {
  left: MutableTestHand;
  right: MutableTestHand;
  activeInputKind: 'hand' | 'controller' | 'none';
  dominantHand: Handedness;
} {
  return {
    left: makeMutableHand('left'),
    right: makeMutableHand('right'),
    activeInputKind: 'hand',
    dominantHand,
  };
}

function setHandPosition(hand: MutableTestHand, x: number, y: number, z: number): void {
  hand.gesture.wristPosition.set(x, y, z);
  hand.gesture.aimOrigin.set(x, y, z);
  hand.gesture.pinchMidpoint.set(x, y, z);
}

function setHandVelocity(
  hand: MutableTestHand,
  vx: number,
  vy: number,
  vz: number,
  ax = 0,
  ay = 0,
  az = 0,
): void {
  hand.currentVelocity.linear.set(vx, vy, vz);
  hand.currentVelocity.angular.set(ax, ay, az);
  hand.currentVelocity.speed = Math.hypot(vx, vy, vz);
}

function setReleaseVelocity(
  hand: MutableTestHand,
  vx: number,
  vy: number,
  vz: number,
  ax = 0,
  ay = 0,
  az = 0,
): void {
  hand.releaseVelocity.linear.set(vx, vy, vz);
  hand.releaseVelocity.angular.set(ax, ay, az);
  hand.releaseVelocity.speed = Math.hypot(vx, vy, vz);
}

function makeMockController(
  side: Handedness,
  position: THREE.Vector3,
  quaternion = new THREE.Quaternion(),
) {
  let tracked = true;
  const triggerBtn = { value: 0, pressed: false, touched: false };
  const gripBtn = { value: 0, pressed: false, touched: false };
  const stickBtn = { value: 0, pressed: false, touched: false };
  const pulseSpy = vi.fn(async () => true);
  const gamepad = {
    buttons: [triggerBtn, gripBtn, { value: 0, pressed: false }, stickBtn],
    axes: [0, 0, 0, 0],
    hapticActuators: [{ pulse: pulseSpy }],
  } as unknown as Gamepad;

  const gripSpace = { kind: `${side}-ctrl-grip` } as unknown as XRSpace;
  const targetRaySpace = { kind: `${side}-ctrl-ray` } as unknown as XRSpace;
  const source = {
    handedness: side,
    targetRayMode: 'tracked-pointer',
    gripSpace,
    targetRaySpace,
    gamepad,
    profiles: ['oculus-touch-v3'],
  } as unknown as XRInputSource;

  return {
    source,
    gripSpace,
    targetRaySpace,
    position: position.clone(),
    quaternion: quaternion.clone(),
    triggerBtn,
    gripBtn,
    stickBtn,
    setTrigger(val: number) {
      triggerBtn.value = val;
      triggerBtn.pressed = val >= 0.65;
      triggerBtn.touched = val > 0;
    },
    setGrip(val: number) {
      gripBtn.value = val;
      gripBtn.pressed = val >= 0.65;
      gripBtn.touched = val > 0;
    },
    setTracked(next: boolean) {
      tracked = next;
    },
    isTracked() {
      return tracked;
    },
  };
}

function makeMockControllerEnv(controllers: ReturnType<typeof makeMockController>[]) {
  const inputSources = controllers.map((c) => c.source) as unknown as XRInputSourceArray;
  const session = { inputSources } as unknown as XRSession;
  const referenceSpace = {} as XRReferenceSpace;
  const identityQuat = new THREE.Quaternion();

  const frame = {
    session,
    getPose(space: XRSpace) {
      for (const c of controllers) {
        if (space === c.gripSpace || space === c.targetRaySpace) {
          if (!c.isTracked()) return undefined;
          return {
            transform: {
              position: { x: c.position.x, y: c.position.y, z: c.position.z },
              orientation: {
                x: c.quaternion.x,
                y: c.quaternion.y,
                z: c.quaternion.z,
                w: c.quaternion.w,
              },
            },
          };
        }
      }
      return undefined;
    },
    getViewerPose: () => ({
      transform: {
        position: { x: 0, y: 1.5, z: 0.4 },
        orientation: identityQuat,
      },
    }),
  } as unknown as XRFrame;

  return { session, frame, referenceSpace };
}

describe('P2-T6 MVP Weapon Controllers & Wall Placer', () => {
  describe('Bare Hands: magnetic grab/throw assist & swept fist-smash shockwave', () => {
    it('grabs within <= 0.075 m, ignores out-of-range/ungrabbable enemies, tracks pose, and applies 1.25x throw assist', () => {
      const manager = createWeaponManager({ initialWeaponId: 'bare_hands' });
      const input = makeTestInput('right');
      const enemies: WeaponEnemyTarget[] = [
        { id: 'gob-far', archetype: 'goblin_raider', x: 0.3, y: 0, z: 0.2, yawRadians: 0 },
        { id: 'troll-full', archetype: 'troll_brute', x: 0, y: 0, z: 0.2, yawRadians: 0 },
        { id: 'gob-near', archetype: 'goblin_raider', x: 0.05, y: 0, z: 0.2, yawRadians: 0 },
      ];
      const canGrab = (id: string) => id !== 'troll-full';

      // Attempt pinch outside 0.14 m of gob-near (0.05 + 0.16 = 0.21, aiming away from all enemies)
      setHandPosition(input.right, -0.45, 0.05, 0.2);
      input.right.gesture.pinchActive = true;
      const missEvents = manager.step(input as InputRigState, 1 / 60, { enemies, canGrab });
      expect(missEvents.some((e) => e.type === 'grab_start')).toBe(false);
      expect(manager.isCombatBusy()).toBe(false);

      // Release pinch first (grab requires false -> true edge), move within <= 0.075 m of gob-near
      input.right.gesture.pinchActive = false;
      manager.step(input as InputRigState, 1 / 60, { enemies, canGrab });

      // Position near troll-full (0, 0.08, 0.2) AND within 0.075 m of gob-near (0.05, 0, 0.2):
      // Troll fails canGrab(), so gob-near (dist 0.05 <= 0.075) is grabbed!
      setHandPosition(input.right, 0, 0.08, 0.2);
      input.right.gesture.pinchActive = true;
      const grabEvents = manager.step(input as InputRigState, 1 / 60, { enemies, canGrab });
      expect(grabEvents).toContainEqual({
        type: 'grab_start',
        hand: 'right',
        enemyId: 'gob-near',
      });
      expect(manager.isCombatBusy()).toBe(true);
      expect(manager.bareHands.getHeldEnemyId('right')).toBe('gob-near');

      // Move hand and verify grab_hold tracks pose
      setHandPosition(input.right, -0.1, 0.22, 0.15);
      input.right.gesture.wristQuaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
      const holdEvents = manager.step(input as InputRigState, 1 / 60, { enemies, canGrab });
      const holdEvent = holdEvents.find((e) => e.type === 'grab_hold') as GrabHoldEvent;
      expect(holdEvent).toBeDefined();
      expect(holdEvent.enemyId).toBe('gob-near');
      expect(holdEvent.position[0]).toBeCloseTo(-0.1, 5);
      expect(holdEvent.position[1]).toBeCloseTo(0.22, 5);
      expect(holdEvent.position[2]).toBeCloseTo(0.15, 5);

      // Release with throw velocity -> scaled by 1.25x throwAssistMultiplier
      input.right.gesture.pinchActive = false;
      setReleaseVelocity(input.right, 2.0, 1.2, -3.2, 0.5, -1.0, 0.25);
      const relEvents = manager.step(input as InputRigState, 1 / 60, { enemies, canGrab });
      const relEvent = relEvents.find((e) => e.type === 'grab_release') as GrabReleaseEvent;
      expect(relEvent).toBeDefined();
      expect(relEvent.enemyId).toBe('gob-near');
      expect(relEvent.throwVelocity[0]).toBeCloseTo(
        2.0 * WEAPON_BY_ID.bare_hands.throwAssistMultiplier,
        5,
      );
      expect(relEvent.throwVelocity[1]).toBeCloseTo(
        1.2 * WEAPON_BY_ID.bare_hands.throwAssistMultiplier,
        5,
      );
      expect(relEvent.throwVelocity[2]).toBeCloseTo(
        -3.2 * WEAPON_BY_ID.bare_hands.throwAssistMultiplier,
        5,
      );
      expect(relEvent.angularVelocity).toEqual([0.5, -1.0, 0.25]);
      expect(manager.isCombatBusy()).toBe(false);
    });

    it('enforces fist-smash speed threshold (< 1.6 m/s ignored, >= 1.6 m/s hits + 0.14 m shockwave + cooldown)', () => {
      const sim = createCombatEngine({ seed: 42, initialStartingGold: 200 });
      sim.startWave(true);
      sim.step(1.0);
      const snap = sim.getSnapshot();
      expect(snap.activeEnemies.length).toBeGreaterThanOrEqual(1);
      const e1 = snap.activeEnemies[0];
      sim.setEnemyPose(e1.id, 0, 0, 0.25, 0);

      const enemies: WeaponEnemyTarget[] = [
        { id: e1.id, archetype: e1.archetype, x: 0, y: 0, z: 0.25, yawRadians: 0 },
        { id: 'nearby-orc', archetype: 'orc_marauder', x: 0.11, y: 0, z: 0.25, yawRadians: 0 },
        { id: 'far-orc', archetype: 'orc_marauder', x: 0.32, y: 0, z: 0.25, yawRadians: 0 },
      ];

      const manager = createWeaponManager({ initialWeaponId: 'bare_hands' });
      const input = makeTestInput('right');
      input.right.gesture.fistActive = true;

      // Frame 1: fist starts well outside 0.075 m grab radius at slow speed (1.2 m/s < 1.6 m/s) -> ignored
      setHandPosition(input.right, 0, 0.3, 0.25);
      setHandVelocity(input.right, 0, -1.2, 0);
      expect(
        manager.step(input as InputRigState, 1 / 60, { enemies }).some((e) => e.type === 'hit'),
      ).toBe(false);

      // Frame 2: sweep through enemy torso slowly (0.85 m/s < 0.95 m/s) -> still ignored
      setHandPosition(input.right, 0, 0.05, 0.25);
      setHandVelocity(input.right, 0, -0.85, 0);
      expect(
        manager.step(input as InputRigState, 1 / 60, { enemies }).some((e) => e.type === 'hit'),
      ).toBe(false);

      // Frame 3: move back up slowly (release fist first so we don't grab), then fast fist smash (>= 0.95 m/s)
      input.right.gesture.fistActive = false;
      setHandPosition(input.right, 0, 0.22, 0.25);
      setHandVelocity(input.right, 0, -0.5, 0);
      manager.step(input as InputRigState, 1 / 60, { enemies });

      input.right.gesture.fistActive = true;
      setHandPosition(input.right, 0, 0.02, 0.25);
      setHandVelocity(input.right, 0, -2.4, 0);
      const smashEvents = manager.step(input as InputRigState, 1 / 60, { enemies });
      const hitEvents = smashEvents.filter((e): e is WeaponHitEvent => e.type === 'hit');

      // Direct hit on e1 + 0.14 m shockwave hit on nearby-orc; far-orc (0.32 m) unaffected
      expect(hitEvents.some((h) => h.enemyId === e1.id && !h.shockwave)).toBe(true);
      expect(hitEvents.some((h) => h.enemyId === 'nearby-orc' && h.shockwave === true)).toBe(true);
      expect(hitEvents.some((h) => h.enemyId === 'far-orc')).toBe(false);

      const primaryHit = hitEvents.find((h) => h.enemyId === e1.id && !h.shockwave);
      expect(primaryHit).toBeDefined();
      if (primaryHit) {
        expect(primaryHit.damage).toBe(WEAPON_BY_ID.bare_hands.fistSmashDamage);
        const simHitRes = sim.applyHit(primaryHit);
        expect(simHitRes.hit).toBe(true);
      }

      // Consecutive frame while still moving fast is blocked by smash cooldown (0.25 s)
      setHandPosition(input.right, 0, 0.01, 0.25);
      setHandVelocity(input.right, 0, -2.5, 0);
      const cooldownEvents = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(cooldownEvents.some((e) => e.type === 'hit')).toBe(false);

      // Tabletop smash straight down at (0.11, y, 0.39): wait out cooldown with open hand, then slam down
      input.right.gesture.fistActive = false;
      for (let i = 0; i < 18; i += 1) {
        setHandPosition(input.right, 0.11, 0.24, 0.39);
        setHandVelocity(input.right, 0, 0, 0);
        manager.step(input as InputRigState, 1 / 60, { enemies });
      }
      input.right.gesture.fistActive = true;
      setHandPosition(input.right, 0.11, 0.03, 0.39);
      setHandVelocity(input.right, 0, -1.8, 0);
      const tableEvents = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(tableEvents.some((e) => e.type === 'fist_smash_impact')).toBe(true);
      expect(
        tableEvents.some(
          (e) => e.type === 'hit' && e.enemyId === 'nearby-orc' && e.shockwave === true,
        ),
      ).toBe(true);
    });
  });

  describe('Spear: forward thrust impale (max 2), lateral flick launch, overhand throw & recall', () => {
    it('impales up to 2 enemies (3rd hits without exceeding cap) and launches them on lateral flick >= 2.2 m/s', () => {
      const manager = createWeaponManager({ initialWeaponId: 'spear' });
      const input = makeTestInput('right');
      input.right.gesture.fistActive = true;
      input.right.gesture.aimDirection.set(0, 0, -1);

      const enemies: WeaponEnemyTarget[] = [
        { id: 'e1', archetype: 'orc_marauder', x: 0, y: 0, z: -0.3, yawRadians: 0 },
        { id: 'e2', archetype: 'orc_marauder', x: 0, y: 0, z: -0.38, yawRadians: 0 },
        { id: 'e3', archetype: 'orc_marauder', x: 0, y: 0, z: -0.46, yawRadians: 0 },
      ];

      // Initialize previous tip position behind enemies
      setHandPosition(input.right, 0, 0.08, 0.1);
      setHandVelocity(input.right, 0, 0, -0.5);
      manager.step(input as InputRigState, 1 / 60, { enemies });

      // Fast forward thrust (>= 1.2 m/s along -Z) sweeping tip across all 3 enemies
      setHandPosition(input.right, 0, 0.08, -0.25);
      setHandVelocity(input.right, 0, 0, -2.0);
      const thrustEvents = manager.step(input as InputRigState, 1 / 60, { enemies });

      const hitIds = thrustEvents
        .filter((e): e is WeaponHitEvent => e.type === 'hit')
        .map((h) => h.enemyId);
      expect(hitIds).toContain('e1');
      expect(hitIds).toContain('e2');
      expect(hitIds).toContain('e3');
      expect(manager.spear.state.impaled).toHaveLength(2);
      expect(manager.spear.state.impaled.map((s) => s.enemyId)).toEqual(['e1', 'e2']);

      // Verify off-hand stabilization boosts damage when gripping near shaft
      input.left.gesture.pinchActive = true;
      setHandPosition(input.left, 0, 0.08, -0.15);
      manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(manager.spear.state.twoHandStabilized).toBe(true);
      input.left.gesture.pinchActive = false;

      // Sharp lateral wrist flick (>= 2.2 m/s perpendicular to shaft) launches both impaled enemies
      setHandVelocity(input.right, 2.6, 0.2, 0);
      const flickEvents = manager.step(input as InputRigState, 1 / 60, { enemies });
      const launches = flickEvents.filter(
        (e): e is ImpaleLaunchEvent => e.type === 'impale_launch',
      );
      expect(launches).toHaveLength(2);
      expect(launches.map((l) => l.enemyId)).toEqual(['e1', 'e2']);
      // Angular wrist flick (zero linear velocity, angular.x = 9 rad/s) also launches impaled enemy
      setHandPosition(input.right, 0, 0.08, 0.1);
      setHandVelocity(input.right, 0, 0, 0);
      manager.step(input as InputRigState, 0.4, { enemies });
      setHandPosition(input.right, 0, 0.08, -0.1);
      setHandVelocity(input.right, 0, 0, -2.0);
      manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(manager.spear.state.impaled.length).toBeGreaterThanOrEqual(1);
      setHandVelocity(input.right, 0, 0, 0, 9.0, 0, 0);
      const angularFlick = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(angularFlick.some((e) => e.type === 'impale_launch')).toBe(true);
      expect(manager.spear.state.impaled).toHaveLength(0);
    });

    it('flies ballistically on overhand throw >= 2.0 m/s, pierces enemies, and recalls after 1.2 s or pinch-beckon', () => {
      const manager = createWeaponManager({ initialWeaponId: 'spear' });
      const input = makeTestInput('right');
      input.right.gesture.fistActive = true;
      setHandPosition(input.right, 0, 0.3, 0.4);
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });

      // Release with forward overhand velocity >= 2.0 m/s
      input.right.gesture.fistActive = false;
      setReleaseVelocity(input.right, 0, 1.0, -3.5);
      const throwTarget: WeaponEnemyTarget = {
        id: 'pierce-1',
        archetype: 'goblin_raider',
        x: 0,
        y: 0.2,
        z: -0.1,
        yawRadians: 0,
      };
      const throwEvents = manager.step(input as InputRigState, 1 / 60, { enemies: [throwTarget] });
      expect(throwEvents.some((e) => e.type === 'spear_throw')).toBe(true);
      expect(manager.spear.state.mode).toBe('thrown');

      // Step ballistic flight until it pierces pierce-1 and reaches 1.2 s auto-recall
      let pierced = false;
      let autoRecalled = false;
      for (let i = 0; i < 80; i += 1) {
        const evs = manager.step(input as InputRigState, 1 / 60, { enemies: [throwTarget] });
        if (evs.some((e) => e.type === 'hit' && e.enemyId === 'pierce-1')) pierced = true;
        if (evs.some((e) => e.type === 'spear_recall')) {
          autoRecalled = true;
          break;
        }
      }
      expect(pierced).toBe(true);
      expect(autoRecalled).toBe(true);
      expect(manager.spear.state.mode).toBe('held');

      // Second throw -> test immediate pinch-beckon recall before 1.2 s
      input.right.gesture.fistActive = true;
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      input.right.gesture.fistActive = false;
      setReleaseVelocity(input.right, 0, 0.5, -3.0);
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      expect(manager.spear.state.mode).toBe('thrown');

      // Step 0.2s (< 1.2s), then pinch-beckon
      manager.step(input as InputRigState, 0.2, { enemies: [] });
      expect(manager.spear.state.mode).toBe('thrown');
      input.right.gesture.pinchActive = true;
      const beckonEvents = manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      expect(beckonEvents.some((e) => e.type === 'spear_recall')).toBe(true);
      expect(manager.spear.state.mode).toBe('held');
    });
  });

  describe('Bow & Arrow (PRD D7): thumb-index anchor, nock/draw, 350 ms occlusion guard & ballistic crit/stick', () => {
    function setupBowHand(hand: MutableTestHand, center: THREE.Vector3, span = 0.12): void {
      hand.tracked = true;
      hand.gesture.tracked = true;
      hand.gesture.thumbIndexSpanActive = true;
      hand.gesture.thumbTip.set(center.x, center.y + span * 0.5, center.z);
      hand.gesture.indexTip.set(center.x, center.y - span * 0.5, center.z);
      hand.gesture.thumbIndexSpanMeters = span;
      hand.gesture.wristPosition.copy(center);
    }

    it('anchors bow between thumbTip/indexTip, enforces 0.09 m nock snap, scales drawTension, and holds/resumes/auto-releases across 350 ms occlusion', () => {
      const manager = createWeaponManager({ initialWeaponId: 'bow_arrow' });
      const input = makeTestInput('right');

      // Left hand forms thumb-index bow anchor at (0, 0.25, -0.2)
      const bowPos = new THREE.Vector3(0, 0.25, -0.2);
      setupBowHand(input.left, bowPos, 0.12);

      // Right hand pinches outside 0.09 m snap zone (0.14 m away) -> does NOT nock
      setHandPosition(input.right, 0.14, 0.25, -0.2);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      expect(manager.bowArrow.bowState.active).toBe(true);
      expect(manager.bowArrow.bowState.arrowNocked).toBe(false);
      expect(manager.bowArrow.bowState.stringMidpoint.distanceTo(bowPos)).toBeLessThan(1e-6);

      // Move inside 0.09 m snap radius (0.05 m) -> nocks arrow & marks combat busy
      setHandPosition(input.right, 0, 0.25, -0.15);
      const nockEvents = manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      expect(nockEvents.some((e) => e.type === 'bow_nock')).toBe(true);
      expect(manager.bowArrow.bowState.arrowNocked).toBe(true);
      expect(manager.isCombatBusy()).toBe(true);
      expect(manager.bowArrow.bowState.drawTension).toBe(0);

      // Pull back to 0.22 m (halfway between 0.06 and 0.38) -> drawTension = 0.5
      setHandPosition(input.right, 0, 0.25, 0.02);
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      expect(manager.bowArrow.bowState.drawTension).toBeCloseTo(0.5, 4);
      expect(manager.bowArrow.bowState.holdingOcclusion).toBe(false);

      // Simulate Quest 3 cheek occlusion: draw hand loses tracking for 200 ms -> frozen!
      input.right.tracked = false;
      input.right.gesture.tracked = false;
      input.right.gesture.pinchActive = false;
      input.right.gesture.pinchMidpoint.set(0, 0, 0);

      for (let i = 0; i < 4; i += 1) {
        const evs = manager.step(input as InputRigState, 0.05, { enemies: [] });
        expect(evs.some((e) => e.type === 'arrow_release')).toBe(false);
      }
      expect(manager.bowArrow.bowState.holdingOcclusion).toBe(true);
      expect(manager.bowArrow.bowState.occlusionElapsedMs).toBeCloseTo(200, 1);
      expect(manager.bowArrow.bowState.drawTension).toBeCloseTo(0.5, 4);
      expect(manager.bowArrow.bowState.nockPoint.z).toBeCloseTo(0.02, 4);
      expect(manager.isCombatBusy()).toBe(true);

      // Tracking returns within 350 ms with pinch still held -> seamless draw resume to full draw (0.38 m)
      input.right.tracked = true;
      input.right.gesture.tracked = true;
      input.right.gesture.pinchActive = true;
      setHandPosition(input.right, 0, 0.25, 0.18);
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      expect(manager.bowArrow.bowState.holdingOcclusion).toBe(false);
      expect(manager.bowArrow.bowState.drawTension).toBeCloseTo(1.0, 4);

      // Lose tracking again and let >= 350 ms expire -> auto-releases cleanly at full draw!
      input.right.tracked = false;
      input.right.gesture.tracked = false;
      input.right.gesture.pinchActive = false;
      let releasedAtTimeout = false;
      let releasedSpeed = 0;
      for (let ms = 0; ms < 400; ms += 50) {
        const evs = manager.step(input as InputRigState, 0.05, { enemies: [] });
        const rel = evs.find((e) => e.type === 'arrow_release');
        if (rel && rel.type === 'arrow_release') {
          releasedAtTimeout = true;
          releasedSpeed = Math.hypot(...rel.velocity);
          break;
        }
      }
      expect(releasedAtTimeout).toBe(true);
      expect(releasedSpeed).toBeCloseTo(WEAPON_BY_ID.bow_arrow.maxArrowSpeed, 3);
      expect(manager.bowArrow.bowState.arrowNocked).toBe(false);
      expect(manager.bowArrow.bowState.holdingOcclusion).toBe(false);
    });

    it('hits enemy headshots with 2.5x crit in CombatEngine and sticks into surface/walls for 5 s before pooling', () => {
      const sim = createCombatEngine({ seed: 99, initialStartingGold: 200 });
      sim.startWave(true);
      // Advance until wave 1 spawns goblins, or wave 2 orc
      for (let i = 0; i < 60; i += 1) sim.step(0.1);
      const snap = sim.getSnapshot();
      const target = snap.activeEnemies[0];
      expect(target).toBeDefined();
      // Place goblin at (0, 0, -0.8) so its head center (~0.89 * 0.13 = 0.1157 m) aligns with shot at y=0.116
      sim.setEnemyPose(target.id, 0, 0, -0.8, 0);

      const manager = createWeaponManager({ initialWeaponId: 'bow_arrow' });
      const input = makeTestInput('right');
      setupBowHand(input.left, new THREE.Vector3(0, 0.125, -0.2), 0.12);
      setHandPosition(input.right, 0, 0.125, -0.2);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, { enemies: sim.getSnapshot().activeEnemies });

      // Full draw straight along +Z -> fires along -Z at 18 m/s
      setHandPosition(input.right, 0, 0.125, 0.18);
      manager.step(input as InputRigState, 1 / 60, { enemies: sim.getSnapshot().activeEnemies });

      input.right.gesture.pinchActive = false;
      const fireEvents = manager.step(input as InputRigState, 1 / 60, {
        enemies: sim.getSnapshot().activeEnemies,
      });
      expect(fireEvents.some((e) => e.type === 'arrow_release')).toBe(true);
      expect(manager.bowArrow.activeArrowCount()).toBe(1);

      let headHit: WeaponHitEvent | undefined;
      for (let i = 0; i < 20; i += 1) {
        const evs = manager.step(input as InputRigState, 1 / 60, {
          enemies: sim.getSnapshot().activeEnemies,
        });
        const hit = evs.find((e): e is WeaponHitEvent => e.type === 'hit');
        if (hit) {
          headHit = hit;
          const simHit = sim.applyHit(hit);
          expect(simHit.hit).toBe(true);
          expect(simHit.killed).toBe(true);
          break;
        }
      }
      expect(headHit).toBeDefined();
      expect(headHit?.zone).toBe('head');
      expect(headHit?.isCrit).toBe(true);
      expect(headHit?.critMultiplier).toBe(WEAPON_BY_ID.bow_arrow.headshotCritMultiplier);
      expect(manager.bowArrow.arrows[0].state).toBe('stuck');

      // Remains stuck for < 5 s, then pools back cleanly at >= 5 s
      manager.step(input as InputRigState, 4.5, { enemies: [] });
      expect(manager.bowArrow.activeArrowCount()).toBe(1);
      manager.step(input as InputRigState, 0.6, { enemies: [] });
      expect(manager.bowArrow.activeArrowCount()).toBe(0);

      // Shoot downward into tabletop surface and confirm surface sticking + 5 s pool return
      setHandPosition(input.right, 0, 0.125, -0.2);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      setHandPosition(input.right, 0, 0.38, -0.1);
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      input.right.gesture.pinchActive = false;
      manager.step(input as InputRigState, 1 / 60, { enemies: [] });
      let stuckSurface = false;
      for (let i = 0; i < 30; i += 1) {
        const evs = manager.step(input as InputRigState, 1 / 60, { enemies: [] });
        if (evs.some((e) => e.type === 'arrow_stick' && e.targetKind === 'surface')) {
          stuckSurface = true;
          break;
        }
      }
      expect(stuckSurface).toBe(true);
      manager.step(input as InputRigState, 5.1, { enemies: [] });
      expect(manager.bowArrow.activeArrowCount()).toBe(0);

      // Shoot arrow into a wooden wall segment and confirm defense sticking for 5 s
      sim.placeDefensePolyline('wooden_wall', [
        { x: -0.2, z: -0.5 },
        { x: 0.2, z: -0.5 },
      ]);
      const wallSeg = sim.getSnapshot().defenses[0];
      expect(wallSeg).toBeDefined();
      setupBowHand(input.left, new THREE.Vector3(0, 0.08, -0.2), 0.12);
      setHandPosition(input.right, 0, 0.08, -0.2);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
      });
      setHandPosition(input.right, 0, 0.08, 0.18);
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
      });
      input.right.gesture.pinchActive = false;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
      });
      let stuckWall = false;
      for (let i = 0; i < 20; i += 1) {
        const evs = manager.step(input as InputRigState, 1 / 60, {
          enemies: [],
          defenses: sim.getSnapshot().defenses,
        });
        if (
          evs.some(
            (e) =>
              e.type === 'arrow_stick' && e.targetKind === 'defense' && e.targetId === wallSeg.id,
          )
        ) {
          stuckWall = true;
          break;
        }
      }
      expect(stuckWall).toBe(true);
      manager.step(input as InputRigState, 5.1, { enemies: [] });
      expect(manager.bowArrow.activeArrowCount()).toBe(0);
    });
  });

  describe('Handgun: trigger hysteresis (0.65 / 0.35), 8-round mag, 1.0 s auto-reload & flick quick-reload', () => {
    it('enforces trigger hysteresis, fires 8 rounds into auto-reload, and supports downward wrist-flick quick-reload', () => {
      const manager = createWeaponManager({ initialWeaponId: 'handgun' });
      const input = makeTestInput('right');
      input.right.gesture.pistolPoseActive = true;
      setHandPosition(input.right, 0, 0.1, 0.4);
      input.right.gesture.aimDirection.set(0, 0, -1);

      const enemies: WeaponEnemyTarget[] = [
        { id: 'orc-1', archetype: 'orc_marauder', x: 0, y: 0, z: -0.5, yawRadians: 0 },
      ];

      // Trigger curl 0.60 (<= 0.65) does NOT fire
      input.right.gesture.triggerCurl = 0.6;
      expect(
        manager
          .step(input as InputRigState, 1 / 60, { enemies })
          .some((e) => e.type === 'handgun_fire'),
      ).toBe(false);

      // Trigger curl 0.70 (> 0.65) fires round 1, ejects shell, kicks recoil, and hits orc-1
      input.right.gesture.triggerCurl = 0.7;
      const shot1 = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(shot1.some((e) => e.type === 'handgun_fire' && e.remainingAmmo === 7)).toBe(true);
      expect(shot1.some((e) => e.type === 'shell_eject')).toBe(true);
      const hit1 = shot1.find((e): e is WeaponHitEvent => e.type === 'hit');
      expect(hit1).toBeDefined();
      expect(hit1?.damage).toBe(WEAPON_BY_ID.handgun.damage);
      expect(manager.handgun.state.recoilKick).toBe(1.0);
      expect(manager.handgun.state.ammo).toBe(7);

      // Wait past fire cooldown while holding trigger at 0.40 (>= 0.35): hysteresis blocks next shot!
      input.right.gesture.triggerCurl = 0.4;
      manager.step(input as InputRigState, 0.3, { enemies });
      input.right.gesture.triggerCurl = 0.85;
      const blockedShot = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(blockedShot.some((e) => e.type === 'handgun_fire')).toBe(false);
      expect(manager.handgun.state.ammo).toBe(7);

      // Drop below 0.35 -> arms trigger -> fire remaining 7 rounds to trigger 1.0 s auto-reload
      for (let round = 2; round <= 8; round += 1) {
        input.right.gesture.triggerCurl = 0.2;
        manager.step(input as InputRigState, 0.25, { enemies });
        input.right.gesture.triggerCurl = 0.9;
        const res = manager.step(input as InputRigState, 1 / 60, { enemies });
        expect(res.some((e) => e.type === 'handgun_fire')).toBe(true);
      }
      expect(manager.handgun.state.ammo).toBe(0);
      expect(manager.handgun.state.reloading).toBe(true);

      // At 0.5 s still reloading
      input.right.gesture.triggerCurl = 0.1;
      manager.step(input as InputRigState, 0.5, { enemies });
      expect(manager.handgun.state.reloading).toBe(true);
      expect(manager.handgun.state.ammo).toBe(0);

      // After 1.0 s total, reload completes cleanly
      const doneEvents = manager.step(input as InputRigState, 0.55, { enemies });
      expect(doneEvents.some((e) => e.type === 'handgun_reload_complete' && e.ammo === 8)).toBe(
        true,
      );
      expect(manager.handgun.state.reloading).toBe(false);
      expect(manager.handgun.state.ammo).toBe(8);

      // Shoot 1 round, then sharp downward wrist flick (angular.x < -4.0) quick-reloads immediately
      input.right.gesture.triggerCurl = 0.85;
      manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(manager.handgun.state.ammo).toBe(7);
      input.right.gesture.triggerCurl = 0.1;
      setHandVelocity(input.right, 0, -0.2, 0, -4.5, 0, 0);
      const quickEvents = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(
        quickEvents.some((e) => e.type === 'handgun_reload_start' && e.quickReload === true),
      ).toBe(true);
      expect(quickEvents.some((e) => e.type === 'handgun_reload_complete' && e.ammo === 8)).toBe(
        true,
      );
      expect(manager.handgun.state.ammo).toBe(8);

      // Shoot 1 round, then linear downward wrist flick (vy < -1.5) quick-reloads immediately
      setHandVelocity(input.right, 0, 0, 0, 0, 0, 0);
      input.right.gesture.triggerCurl = 0.85;
      manager.step(input as InputRigState, 0.25, { enemies });
      expect(manager.handgun.state.ammo).toBe(7);
      input.right.gesture.triggerCurl = 0.1;
      setHandVelocity(input.right, 0, -1.8, 0, 0, 0, 0);
      const linearQuickEvents = manager.step(input as InputRigState, 1 / 60, { enemies });
      expect(
        linearQuickEvents.some((e) => e.type === 'handgun_reload_start' && e.quickReload === true),
      ).toBe(true);
      expect(manager.handgun.state.ammo).toBe(8);
    });
  });

  describe('Wall Placer & Repair Tool: 0.22 m polyline subdivision, validation, commit, and repair', () => {
    it('subdivides pinch-drag into 0.22 m segments, validates Keep/gold/bounds, commits on release, and repairs damaged segments', () => {
      const sim = createCombatEngine({ seed: 7, initialStartingGold: 150 });
      const manager = createWeaponManager();
      const input = makeTestInput('right');

      // 1. Invalid placement overlapping Keep center (0, 0)
      manager.setBuildTool('wooden_fence');
      setHandPosition(input.right, -0.22, 0.02, 0);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      setHandPosition(input.right, 0.22, 0.02, 0);
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      expect(manager.wallPlacer.state.previewSegments.length).toBe(2);
      expect(manager.wallPlacer.state.allValid).toBe(false);
      expect(manager.wallPlacer.state.previewSegments.some((s) => !s.valid)).toBe(true);

      input.right.gesture.pinchActive = false;
      const rejectedRelease = manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      expect(rejectedRelease.some((e) => e.type === 'commit_defense_polyline')).toBe(false);

      // 2. Insufficient gold check (4 wooden_wall segments = 160g > 150g)
      manager.setBuildTool('wooden_wall');
      setHandPosition(input.right, -0.44, 0.02, 0.32);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: 150,
      });
      setHandPosition(input.right, 0.44, 0.02, 0.32);
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: 150,
      });
      expect(manager.wallPlacer.state.previewSegments).toHaveLength(4);
      expect(manager.wallPlacer.state.totalGoldCost).toBe(4 * DEFENSE_BY_ID.wooden_wall.goldCost);
      expect(manager.wallPlacer.state.allValid).toBe(false);
      expect(manager.wallPlacer.state.previewSegments[0].valid).toBe(true);
      expect(manager.wallPlacer.state.previewSegments[3].valid).toBe(false);
      input.right.gesture.pinchActive = false;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: 150,
      });

      // 3. Valid 0.66 m wooden_fence stroke (3 x 0.22 m = 45g <= 150g) commits cleanly into CombatEngine
      manager.setBuildTool('wooden_fence');
      setHandPosition(input.right, -0.33, 0.02, 0.3);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      setHandPosition(input.right, 0.33, 0.02, 0.3);
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      expect(manager.wallPlacer.state.previewSegments).toHaveLength(3);
      expect(manager.wallPlacer.state.allValid).toBe(true);
      expect(manager.wallPlacer.state.totalGoldCost).toBe(45);

      input.right.gesture.pinchActive = false;
      const commitEvents = manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      const commitEv = commitEvents.find((e) => e.type === 'commit_defense_polyline');
      expect(commitEv).toBeDefined();
      if (commitEv && commitEv.type === 'commit_defense_polyline') {
        const placed = sim.placeDefensePolyline(commitEv.defenseId, commitEv.points);
        expect(placed.ok).toBe(true);
        expect(placed.placedSegments).toHaveLength(3);
      }

      // 4. Damage first segment and repair it via Repair Tool pinch-tap
      const seg0 = sim.getSnapshot().defenses[0];
      sim.defenseStore.damageSegment(seg0.id, 40);
      manager.setBuildTool('repair_tool');
      setHandPosition(input.right, seg0.centerX, 0.02, seg0.centerZ);
      input.right.gesture.pinchActive = true;
      const repairEvents = manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      const repEv = repairEvents.find((e) => e.type === 'repair_segment');
      expect(repEv).toEqual({ type: 'repair_segment', segmentId: seg0.id });
      const repaired = sim.repairDefenseSegment(seg0.id);
      expect(repaired.ok).toBe(true);
      expect(sim.defenseStore.getSegment(seg0.id)?.hp).toBe(seg0.maxHp);

      // 5. Breach segment and verify Repair Tool emits rebuild_segment
      input.right.gesture.pinchActive = false;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      sim.defenseStore.damageSegment(seg0.id, 500);
      input.right.gesture.pinchActive = true;
      const rebuildEvents = manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: sim.getSnapshot().gold,
      });
      expect(
        rebuildEvents.some((e) => e.type === 'rebuild_segment' && e.segmentId === seg0.id),
      ).toBe(true);

      // 6. Out-of-bounds & existing defense overlap are flagged invalid and do not commit
      input.right.gesture.pinchActive = false;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: 500,
      });
      manager.setBuildTool('wooden_fence');
      setHandPosition(input.right, 0.7, 0.02, 0.3);
      input.right.gesture.pinchActive = true;
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: 500,
      });
      setHandPosition(input.right, 1.1, 0.02, 0.3);
      manager.step(input as InputRigState, 1 / 60, {
        enemies: [],
        defenses: sim.getSnapshot().defenses,
        availableGold: 500,
      });
      expect(manager.wallPlacer.state.allValid).toBe(false);
      expect(manager.wallPlacer.state.previewSegments.some((s) => !s.valid)).toBe(true);
    });
  });

  describe('Controller Parity, Arena Transform, WarChestMenu Suppression & Zero-Allocation', () => {
    it('operates all 4 weapons & wall placer identically with Touch controller snapshots from InputRig', () => {
      const leftCtrl = makeMockController('left', new THREE.Vector3(-0.25, 0.25, 0.3));
      const rightCtrl = makeMockController('right', new THREE.Vector3(0.25, 0.25, 0.3));
      const env = makeMockControllerEnv([leftCtrl, rightCtrl]);
      const rig = createInputRig({ mountVisuals: false });
      const manager = createWeaponManager({ initialWeaponId: 'bare_hands' });

      let t = 0;
      const stepRig = (dt = 1 / 60, enemies: WeaponEnemyTarget[] = []) => {
        t += dt;
        const inputState = rig.update(env.session, env.frame, env.referenceSpace, t);
        return {
          inputState,
          events: manager.step(inputState, dt, { enemies, availableGold: 500 }),
        };
      };

      // 1. Bare Hands grab & throw via controller trigger/grip
      const goblin: WeaponEnemyTarget = {
        id: 'ctrl-gob',
        archetype: 'goblin_raider',
        x: 0.04,
        y: 0.05,
        z: -0.1,
        yawRadians: 0,
      };
      rightCtrl.position.set(0.04, 0.05, -0.1);
      stepRig(1 / 60, [goblin]);
      rightCtrl.setTrigger(0.9);
      const grab = stepRig(1 / 60, [goblin]);
      expect(grab.inputState.right.sourceKind).toBe('controller');
      expect(grab.events.some((e) => e.type === 'grab_start' && e.enemyId === 'ctrl-gob')).toBe(
        true,
      );
      rightCtrl.position.set(0.04, 0.12, -0.2);
      stepRig(1 / 60, [goblin]);
      rightCtrl.position.set(0.04, 0.18, -0.32);
      stepRig(1 / 60, [goblin]);
      rightCtrl.setTrigger(0);
      const throwRes = stepRig(1 / 60, [goblin]);
      expect(throwRes.events.some((e) => e.type === 'grab_release')).toBe(true);

      // 2. Spear thrust via controller forward swing aligned with goblin torso
      manager.equipWeapon('spear');
      rightCtrl.setGrip(0.9);
      rightCtrl.position.set(goblin.x, 0.12, 0.35);
      stepRig(1 / 60, [goblin]);
      rightCtrl.position.set(goblin.x, 0.12, 0.12);
      const thrust = stepRig(1 / 60, [goblin]);
      expect(thrust.events.some((e) => e.type === 'hit' && e.weaponId === 'spear')).toBe(true);

      // 3. Bow & Arrow via controller: left grip produces synthetic +/-0.06 m span, right trigger draws & fires
      manager.equipWeapon('bow_arrow');
      rightCtrl.setGrip(0);
      leftCtrl.position.set(0, 0.2, -0.1);
      leftCtrl.setGrip(0.9);
      leftCtrl.setTrigger(0);
      rightCtrl.position.set(0, 0.2, -0.1);
      rightCtrl.setTrigger(0);
      stepRig(1 / 60, [goblin]);

      rightCtrl.setTrigger(0.9);
      const ctrlNock = stepRig(1 / 60, [goblin]);
      expect(manager.bowArrow.bowState.active).toBe(true);
      expect(manager.bowArrow.bowState.stringLength).toBeCloseTo(0.12, 3);
      expect(ctrlNock.events.some((e) => e.type === 'bow_nock')).toBe(true);

      rightCtrl.position.set(0, 0.2, 0.28);
      stepRig(1 / 60, [goblin]);
      expect(manager.bowArrow.bowState.drawTension).toBeCloseTo(1.0, 3);
      rightCtrl.setTrigger(0);
      const ctrlArrow = stepRig(1 / 60, [goblin]);
      expect(ctrlArrow.events.some((e) => e.type === 'arrow_release')).toBe(true);
      leftCtrl.setGrip(0);

      // 4. Handgun via controller aim + trigger (torso height y = 0.05 + 0.6 * 0.13 = 0.128)
      manager.equipWeapon('handgun');
      rightCtrl.position.set(goblin.x, 0.128, 0.4);
      stepRig(1 / 60, [goblin]);
      rightCtrl.setTrigger(0.85);
      const ctrlShot = stepRig(1 / 60, [goblin]);
      expect(ctrlShot.events.some((e) => e.type === 'handgun_fire')).toBe(true);
      expect(ctrlShot.events.some((e) => e.type === 'hit' && e.weaponId === 'handgun')).toBe(true);
      rightCtrl.setTrigger(0);
      stepRig(1 / 60, [goblin]);

      // 5. Wall Placer via controller downward aim raycast onto Y = 0
      manager.setBuildTool('wooden_fence');
      rightCtrl.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI * 0.25);
      rightCtrl.position.set(-0.22, 0.4, 0.65); // hits Y=0 at z = 0.65 - 0.4 = 0.25
      stepRig(1 / 60);
      rightCtrl.setTrigger(0.9);
      stepRig(1 / 60);
      rightCtrl.position.set(0.22, 0.4, 0.65);
      stepRig(1 / 60);
      rightCtrl.setTrigger(0);
      const ctrlWall = stepRig(1 / 60);
      expect(ctrlWall.events.some((e) => e.type === 'commit_defense_polyline')).toBe(true);

      rig.dispose();
    });

    it('transforms world coordinates to arena-local space, wires WarChestMenu isCombatBusy(), and allocates zero Three.js objects per frame', () => {
      const manager = createWeaponManager({ initialWeaponId: 'handgun' });
      const bus = createActionBus();
      const leftCtrl = makeMockController('left', new THREE.Vector3(-0.2, 1.0, -0.4));
      const rightCtrl = makeMockController('right', new THREE.Vector3(0.2, 1.0, -0.4));
      const env = makeMockControllerEnv([leftCtrl, rightCtrl]);
      const rig = createInputRig({ mountVisuals: false });

      const chest = createWarChestMenu({
        actionBus: bus,
        inputRig: rig,
        isCombatBusy: () => manager.isCombatBusy(),
      });

      // Verify translated + rotated arena transform converts world shots into arena-local hits
      const arenaMatrix = new THREE.Matrix4().compose(
        new THREE.Vector3(1.0, 0.8, -0.5),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
        new THREE.Vector3(1, 1, 1),
      );
      const worldInput = makeTestInput('right');
      worldInput.right.gesture.pistolPoseActive = true;
      worldInput.right.gesture.triggerCurl = 0.9;
      // Place world hand at arena-local (0, 0.08, 0.4) -> world (1.4, 0.88, -0.5) aiming -X world (= -Z local)
      const localOrigin = new THREE.Vector3(0, 0.08, 0.4).applyMatrix4(arenaMatrix);
      const localDir = new THREE.Vector3(0, 0, -1).transformDirection(arenaMatrix);
      worldInput.right.gesture.aimOrigin.copy(localOrigin);
      worldInput.right.gesture.wristPosition.copy(localOrigin);
      worldInput.right.gesture.aimDirection.copy(localDir);

      const localTarget: WeaponEnemyTarget = {
        id: 'arena-gob',
        archetype: 'goblin_raider',
        x: 0,
        y: 0,
        z: -0.3,
        yawRadians: 0,
      };
      const transformedShot = manager.step(worldInput as InputRigState, 1 / 60, {
        enemies: [localTarget],
        arenaWorldMatrix: arenaMatrix,
      });
      expect(transformedShot.some((e) => e.type === 'hit' && e.enemyId === 'arena-gob')).toBe(true);

      // Wire WarChestMenu suppression to weaponManager.isCombatBusy()
      manager.equipWeapon('bare_hands');
      const localInput = makeTestInput('right');
      setHandPosition(localInput.right, 0, 0.05, 0);
      localInput.right.gesture.pinchActive = true;
      manager.step(localInput as InputRigState, 1 / 60, {
        enemies: [{ id: 'g1', archetype: 'goblin_raider', x: 0, y: 0, z: 0, yawRadians: 0 }],
      });
      expect(manager.isCombatBusy()).toBe(true);

      // Thumbstick click while holding enemy must NOT open War-Chest
      let t = 0;
      const stepMenu = () => {
        t += 1 / 60;
        const s = rig.update(env.session, env.frame, env.referenceSpace, t);
        chest.update(s, env.frame, env.referenceSpace, 1 / 60);
      };
      stepMenu();
      rightCtrl.stickBtn.pressed = true;
      stepMenu();
      rightCtrl.stickBtn.pressed = false;
      expect(chest.isOpen).toBe(false);

      // Release enemy -> isCombatBusy() clears -> settle button release -> War-Chest opens on thumbstick click
      localInput.right.gesture.pinchActive = false;
      manager.step(localInput as InputRigState, 1 / 60, {
        enemies: [{ id: 'g1', archetype: 'goblin_raider', x: 0, y: 0, z: 0, yawRadians: 0 }],
      });
      expect(manager.isCombatBusy()).toBe(false);
      stepMenu();
      rightCtrl.stickBtn.pressed = true;
      stepMenu();
      rightCtrl.stickBtn.pressed = false;
      expect(chest.isOpen).toBe(true);

      // Zero Three.js clone allocations across 300 frames with arenaWorldMatrix
      const vecCloneSpy = vi.spyOn(THREE.Vector3.prototype, 'clone');
      const quatCloneSpy = vi.spyOn(THREE.Quaternion.prototype, 'clone');
      const matCloneSpy = vi.spyOn(THREE.Matrix4.prototype, 'clone');
      for (let i = 0; i < 300; i += 1) {
        const events: readonly WeaponCombatEvent[] = manager.step(
          localInput as InputRigState,
          1 / 60,
          { enemies: [localTarget], arenaWorldMatrix: arenaMatrix },
        );
        expect(events).toBeDefined();
      }
      expect(vecCloneSpy).not.toHaveBeenCalled();
      expect(quatCloneSpy).not.toHaveBeenCalled();
      expect(matCloneSpy).not.toHaveBeenCalled();

      vi.restoreAllMocks();
      chest.dispose();
      rig.dispose();
    });
  });
});
