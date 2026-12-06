import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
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

import { type Handedness, OVERLAY_RENDER_ORDER, waitForLabelSync } from '@par/xr-workspace';
import { createActionBus, type GameAction } from '../src/core/actions.ts';
import { createHudPanel } from '../src/xr/hud-panel.ts';
import {
  createInputRig,
  DARK_FANTASY_ARM_COLOR,
  DARK_FANTASY_HAND_COLOR,
} from '../src/xr/input-rig.ts';
import { createWarChestMenu, WAR_CHEST_BRANCHES } from '../src/xr/war-chest-menu.ts';
import { parseWarChestIconAtlas } from '../src/xr/war-chest-theme.ts';

const HAND_JOINTS: readonly XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
];

interface MockHandConfig {
  translation: THREE.Vector3;
  pinch?: boolean;
  ringTouch?: boolean;
  tracked?: boolean;
}

function makeMockHandSource(side: Handedness, initial: MockHandConfig) {
  const spaces = HAND_JOINTS.map((jointName) => ({ jointName }) as unknown as XRJointSpace);
  const xrHand = new Map<XRHandJoint, XRJointSpace>(
    HAND_JOINTS.map((jointName, idx) => [jointName, spaces[idx]]),
  ) as unknown as XRHand;

  const matrices = new Map<XRHandJoint, Float32Array>();
  let cfg: MockHandConfig = { ...initial, translation: initial.translation.clone() };

  const rebuild = (next: MockHandConfig): void => {
    cfg = { ...next, translation: next.translation.clone() };
    matrices.clear();
    if (cfg.tracked === false) return;

    const sign = side === 'left' ? 1 : -1;
    const positions = new Map<XRHandJoint, THREE.Vector3>();
    positions.set('wrist', new THREE.Vector3(0, 0, 0));

    const addFinger = (
      name: 'index-finger' | 'middle-finger' | 'ring-finger' | 'pinky-finger',
      x: number,
    ) => {
      positions.set(`${name}-metacarpal`, new THREE.Vector3(x, 0, -0.035));
      positions.set(`${name}-phalanx-proximal`, new THREE.Vector3(x, 0, -0.09));
      positions.set(`${name}-phalanx-intermediate`, new THREE.Vector3(x, 0, -0.13));
      positions.set(`${name}-phalanx-distal`, new THREE.Vector3(x, 0, -0.155));
      positions.set(`${name}-tip`, new THREE.Vector3(x, 0, -0.177));
    };

    addFinger('index-finger', 0.028 * sign);
    addFinger('middle-finger', 0);
    addFinger('ring-finger', -0.024 * sign);
    addFinger('pinky-finger', -0.046 * sign);

    positions.set('thumb-metacarpal', new THREE.Vector3(0.034 * sign, 0, -0.035));
    positions.set('thumb-phalanx-proximal', new THREE.Vector3(0.055 * sign, 0.015, -0.055));
    positions.set('thumb-phalanx-distal', new THREE.Vector3(0.07 * sign, 0.025, -0.075));

    if (cfg.ringTouch) {
      const curledRing = new THREE.Vector3(-0.024 * sign, -0.06, -0.09);
      positions.set(
        'ring-finger-phalanx-intermediate',
        new THREE.Vector3(-0.024 * sign, -0.03, -0.095),
      );
      positions.set('ring-finger-phalanx-distal', new THREE.Vector3(-0.024 * sign, -0.05, -0.092));
      positions.set('ring-finger-tip', curledRing);
      positions.set('thumb-tip', curledRing.clone().add(new THREE.Vector3(0.01 * sign, 0, 0)));
    } else if (cfg.pinch) {
      const indexTip = positions.get('index-finger-tip') as THREE.Vector3;
      positions.set('thumb-tip', indexTip.clone().add(new THREE.Vector3(0.01 * sign, 0, 0)));
    } else {
      positions.set('thumb-tip', new THREE.Vector3(0.085 * sign, 0.045, -0.082));
    }

    const mat = new THREE.Matrix4();
    const identityQuat = new THREE.Quaternion();
    const unitScale = new THREE.Vector3(1, 1, 1);
    for (const joint of HAND_JOINTS) {
      const p = (positions.get(joint) ?? new THREE.Vector3()).clone().add(cfg.translation);
      mat.compose(p, identityQuat, unitScale);
      matrices.set(joint, new Float32Array(mat.elements));
    }
  };

  rebuild(initial);

  const targetRaySpace = { kind: `${side}-hand-ray` } as unknown as XRSpace;
  const source = {
    handedness: side,
    targetRayMode: 'tracked-pointer',
    targetRaySpace,
    hand: xrHand,
    profiles: ['generic-hand'],
  } as unknown as XRInputSource;

  return {
    source,
    matrices,
    targetRaySpace,
    updateConfig: rebuild,
  };
}

function makeMockControllerSource(
  side: Handedness,
  position: THREE.Vector3,
  options: { trigger?: number; grip?: number; stickPressed?: boolean; tracked?: boolean } = {},
) {
  let tracked = options.tracked ?? true;
  const triggerBtn = {
    value: options.trigger ?? 0,
    pressed: (options.trigger ?? 0) >= 0.65,
    touched: (options.trigger ?? 0) > 0,
  };
  const gripBtn = {
    value: options.grip ?? 0,
    pressed: (options.grip ?? 0) >= 0.65,
    touched: (options.grip ?? 0) > 0,
  };
  const stickBtn = {
    value: options.stickPressed ? 1 : 0,
    pressed: Boolean(options.stickPressed),
    touched: Boolean(options.stickPressed),
  };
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
    triggerBtn,
    gripBtn,
    stickBtn,
    pulseSpy,
    setTracked(next: boolean) {
      tracked = next;
    },
    isTracked() {
      return tracked;
    },
  };
}

function makeMockXrEnvironment(
  sources: XRInputSource[],
  hands: ReturnType<typeof makeMockHandSource>[],
  controllers: ReturnType<typeof makeMockControllerSource>[],
  viewerPosition = new THREE.Vector3(0, 1.6, 0),
) {
  const inputSources = [...sources] as unknown as XRInputSourceArray;
  const session = { inputSources } as unknown as XRSession;
  const referenceSpace = {} as XRReferenceSpace;
  const identityQuat = new THREE.Quaternion();

  const fillPoses = (list: XRSpace[], _base: XRSpace, out: Float32Array): boolean => {
    for (let i = 0; i < list.length; i += 1) {
      const jointName = (list[i] as XRJointSpace).jointName;
      let matrix: Float32Array | undefined;
      for (const h of hands) {
        if (h.source.hand?.get(jointName) === list[i]) {
          matrix = h.matrices.get(jointName);
          break;
        }
      }
      if (!matrix) return false;
      out.set(matrix, i * 16);
    }
    return true;
  };

  const getJointPose = (space: XRJointSpace) => {
    for (const h of hands) {
      if (h.source.hand?.get(space.jointName) === space) {
        const matrix = h.matrices.get(space.jointName);
        if (!matrix) return undefined;
        const pos = { x: matrix[12], y: matrix[13], z: matrix[14] };
        return {
          transform: {
            matrix,
            position: pos,
            orientation: { x: 0, y: 0, z: 0, w: 1 },
          },
        };
      }
    }
    return undefined;
  };

  const getPose = (space: XRSpace) => {
    for (const c of controllers) {
      if (space === c.gripSpace || space === c.targetRaySpace) {
        if (!c.isTracked()) return undefined;
        return {
          transform: {
            position: { x: c.position.x, y: c.position.y, z: c.position.z },
            orientation: { x: 0, y: 0, z: 0, w: 1 },
          },
        };
      }
    }
    for (const h of hands) {
      if (space === h.targetRaySpace) {
        const wrist = h.matrices.get('wrist');
        if (!wrist) return undefined;
        return {
          transform: {
            position: { x: wrist[12], y: wrist[13], z: wrist[14] },
            orientation: { x: 0, y: 0, z: 0, w: 1 },
          },
        };
      }
    }
    return undefined;
  };

  const frame = {
    session,
    fillPoses,
    getJointPose,
    getPose,
    getViewerPose: () => ({
      transform: {
        position: { x: viewerPosition.x, y: viewerPosition.y, z: viewerPosition.z },
        orientation: identityQuat,
      },
    }),
  } as unknown as XRFrame;

  return {
    session,
    frame,
    referenceSpace,
    setSources(next: XRInputSource[]) {
      (inputSources as unknown as XRInputSource[]).splice(0, inputSources.length, ...next);
    },
  };
}

describe('P1-T6 InputRig: hand-over-controller priority, velocity, haptics, and zero alloc', () => {
  it('prioritizes tracked optical hand over Touch controller and seamlessly falls back when untracked/absent', () => {
    const rightHand = makeMockHandSource('right', {
      translation: new THREE.Vector3(0.25, 1.2, -0.4),
      pinch: true,
    });
    const rightCtrl = makeMockControllerSource('right', new THREE.Vector3(0.3, 1.1, -0.35), {
      trigger: 0.9,
      grip: 0.85,
    });

    // Place controller BEFORE hand in inputSources to prove priority is independent of array order.
    const env = makeMockXrEnvironment(
      [rightCtrl.source, rightHand.source],
      [rightHand],
      [rightCtrl],
    );
    const rig = createInputRig({ mountVisuals: false });

    const s1 = rig.update(env.session, env.frame, env.referenceSpace, 0.016);
    expect(s1.right.tracked).toBe(true);
    expect(s1.right.sourceKind).toBe('hand');
    expect(s1.right.gesture.sourceKind).toBe('hand');
    expect(s1.right.gesture.pinchActive).toBe(true);
    expect(s1.activeInputKind).toBe('hand');
    expect(s1.left.tracked).toBe(false);
    expect(s1.left.sourceKind).toBe('none');

    // Optical hand loses tracking -> Touch controller seamlessly takes over with identical snapshot shape.
    rightHand.updateConfig({
      translation: new THREE.Vector3(0.25, 1.2, -0.4),
      tracked: false,
    });
    const s2 = rig.update(env.session, env.frame, env.referenceSpace, 0.032);
    expect(s2.right.tracked).toBe(true);
    expect(s2.right.sourceKind).toBe('controller');
    expect(s2.right.gesture.sourceKind).toBe('controller');
    expect(s2.right.gesture.pinchActive).toBe(true);
    expect(s2.right.gesture.fistActive).toBe(true);
    expect(s2.right.gesture.triggerCurl).toBeCloseTo(0.9);
    expect(s2.activeInputKind).toBe('controller');
    expect(typeof s2.right.gesture.openPalmUp).toBe('boolean');
    expect(typeof s2.right.gesture.thumbIndexSpanActive).toBe('boolean');
    expect(s2.right.gesture.wristPosition).toBeInstanceOf(THREE.Vector3);
    expect(s2.right.gesture.aimOrigin).toBeInstanceOf(THREE.Vector3);
    expect(s2.right.gesture.aimDirection).toBeInstanceOf(THREE.Vector3);

    // Controller haptics delegate cleanly to createHaptics presets.
    expect(rig.pulse('right', 'confirm')).toBe(true);
    expect(rightCtrl.pulseSpy).toHaveBeenCalledWith(0.6, 40);

    // Optical hand returns -> immediately takes priority again even when controller stays present.
    rightHand.updateConfig({
      translation: new THREE.Vector3(0.28, 1.22, -0.4),
      pinch: false,
      tracked: true,
    });
    const s3 = rig.update(env.session, env.frame, env.referenceSpace, 0.048);
    expect(s3.right.sourceKind).toBe('hand');
    expect(s3.right.gesture.pinchActive).toBe(false);
    expect(s3.activeInputKind).toBe('hand');

    // Removing hand source leaves controller active; removing both resets velocity to zero.
    env.setSources([rightCtrl.source]);
    const s4 = rig.update(env.session, env.frame, env.referenceSpace, 0.064);
    expect(s4.right.sourceKind).toBe('controller');

    rightCtrl.setTracked(false);
    const s5 = rig.update(env.session, env.frame, env.referenceSpace, 0.08);
    expect(s5.right.tracked).toBe(false);
    expect(s5.right.sourceKind).toBe('none');
    expect(s5.right.currentVelocity.speed).toBe(0);
    expect(s5.right.releaseVelocity.speed).toBe(0);
    expect(s5.activeInputKind).toBe('none');

    rig.dispose();
  });

  it('tracks wrist velocity across frames, resets on tracking loss, and mounts themed StandardHands', () => {
    const failingLoader = {
      loadAsync: () => Promise.reject(new Error('headless test')),
    } as unknown as GLTFLoader;

    const rightHand = makeMockHandSource('right', {
      translation: new THREE.Vector3(0, 1.2, -0.4),
    });
    const rightCtrl = makeMockControllerSource('right', new THREE.Vector3(0.3, 1.15, -0.35), {
      trigger: 0.8,
      grip: 0.7,
    });
    const env = makeMockXrEnvironment([rightHand.source], [rightHand], [rightCtrl]);
    const rig = createInputRig({
      mountVisuals: true,
      handColor: DARK_FANTASY_HAND_COLOR,
      armColor: DARK_FANTASY_ARM_COLOR,
      armNearFade: true,
      loader: failingLoader,
    });

    expect(rig.getHandVisual('left')).not.toBeNull();
    expect(rig.getHandVisual('right')).not.toBeNull();
    expect(rig.root.children).toHaveLength(2);

    rig.setDominantHand('left');
    expect(rig.state.dominantHand).toBe('left');
    rig.setDominantHand('right');

    // Move hand forward along -Z at 2.0 m/s across frames.
    for (let i = 0; i < 5; i += 1) {
      rightHand.updateConfig({
        translation: new THREE.Vector3(0, 1.2, -0.4 - i * 0.04),
      });
      rig.update(env.session, env.frame, env.referenceSpace, i * 0.02);
    }

    expect(rig.state.right.currentVelocity.speed).toBeCloseTo(2.0, 2);
    expect(rig.state.right.releaseVelocity.speed).toBeCloseTo(2.0, 2);
    expect(rig.getHandVisual('right')?.root.visible).toBe(true);

    // Tracking loss resets velocity and hides visual.
    rightHand.updateConfig({
      translation: new THREE.Vector3(0, 1.2, -0.6),
      tracked: false,
    });
    rig.update(env.session, env.frame, env.referenceSpace, 0.12);
    expect(rig.state.right.currentVelocity.speed).toBe(0);
    expect(rig.state.right.releaseVelocity.speed).toBe(0);
    expect(rig.getHandVisual('right')?.root.visible).toBe(false);

    // Controller fallback also poses StandardHand visual when optical hand is absent.
    env.setSources([rightCtrl.source]);
    rig.update(env.session, env.frame, env.referenceSpace, 0.14);
    expect(rig.state.right.sourceKind).toBe('controller');
    expect(rig.getHandVisual('right')?.root.visible).toBe(true);

    rig.dispose();
  });

  it('performs zero per-frame heap allocations during inputRig.update hot loop', () => {
    const leftHand = makeMockHandSource('left', {
      translation: new THREE.Vector3(-0.2, 1.2, -0.4),
    });
    const rightHand = makeMockHandSource('right', {
      translation: new THREE.Vector3(0.2, 1.2, -0.4),
    });
    const env = makeMockXrEnvironment(
      [leftHand.source, rightHand.source],
      [leftHand, rightHand],
      [],
    );
    const rig = createInputRig({ mountVisuals: false });

    // Warm up WeakMap joint caches on frame 0.
    const first = rig.update(env.session, env.frame, env.referenceSpace, 0.016);
    const firstLeftGesture = first.left.gesture;
    const firstRightGesture = first.right.gesture;
    const firstRightCurVel = first.right.currentVelocity;
    const firstRightRelVel = first.right.releaseVelocity;

    const vecCloneSpy = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatCloneSpy = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const matCloneSpy = vi.spyOn(THREE.Matrix4.prototype, 'clone');
    const float32Spy = vi.spyOn(globalThis, 'Float32Array');
    const int8Spy = vi.spyOn(globalThis, 'Int8Array');
    const uint8Spy = vi.spyOn(globalThis, 'Uint8Array');

    for (let i = 1; i <= 500; i += 1) {
      const next = rig.update(env.session, env.frame, env.referenceSpace, 0.016 + i * 0.016);
      expect(next).toBe(first);
      expect(next.left.gesture).toBe(firstLeftGesture);
      expect(next.right.gesture).toBe(firstRightGesture);
      expect(next.right.currentVelocity).toBe(firstRightCurVel);
      expect(next.right.releaseVelocity).toBe(firstRightRelVel);
    }

    expect(vecCloneSpy).not.toHaveBeenCalled();
    expect(quatCloneSpy).not.toHaveBeenCalled();
    expect(matCloneSpy).not.toHaveBeenCalled();
    expect(float32Spy).not.toHaveBeenCalled();
    expect(int8Spy).not.toHaveBeenCalled();
    expect(uint8Spy).not.toHaveBeenCalled();

    vi.restoreAllMocks();
    rig.dispose();
  });
});

describe('P1-T6 WarChestMenu: gesture suppression, 3-branch navigation & ActionBus', () => {
  it('suppresses hand-menu gesture and wrist watch triggers while isCombatBusy() is true', () => {
    const leftHand = makeMockHandSource('left', {
      translation: new THREE.Vector3(-0.22, 1.2, -0.4),
      ringTouch: false,
    });
    const rightHand = makeMockHandSource('right', {
      translation: new THREE.Vector3(0.22, 1.2, -0.4),
      ringTouch: false,
    });
    const env = makeMockXrEnvironment(
      [leftHand.source, rightHand.source],
      [leftHand, rightHand],
      [],
    );
    const rig = createInputRig({ mountVisuals: false });
    const bus = createActionBus();
    let combatBusy = true;

    const chest = createWarChestMenu({
      actionBus: bus,
      inputRig: rig,
      isCombatBusy: () => combatBusy,
    });

    // Step 1: Neutral frame while combat busy, then hold thumb-to-ring for > 0.6s while busy.
    let t = 0;
    const step = (dt = 0.05) => {
      t += dt;
      const inputState = rig.update(env.session, env.frame, env.referenceSpace, t);
      chest.update(inputState, env.frame, env.referenceSpace, dt);
    };

    step(0.05);
    leftHand.updateConfig({
      translation: new THREE.Vector3(-0.22, 1.2, -0.4),
      ringTouch: true,
    });
    for (let i = 0; i < 16; i += 1) {
      step(0.05);
    }
    expect(chest.isOpen).toBe(false);

    // Also verify wrist watch tap is suppressed during combat busy:
    // Move right hand fingertips away, then onto left wrist watch while combatBusy === true.
    rightHand.updateConfig({ translation: new THREE.Vector3(0.35, 1.2, -0.4) });
    step(0.05);
    chest.wristWatch.root.updateMatrixWorld(true);
    const watchWorld = chest.wristWatch.root.getWorldPosition(new THREE.Vector3());
    // Place right index-tip onto watch center.
    rightHand.updateConfig({
      translation: watchWorld.clone().add(new THREE.Vector3(0.028, 0, 0.177)),
    });
    step(0.05);
    expect(chest.isOpen).toBe(false);

    // Clear combat busy -> first release to neutral, then hold thumb-to-ring -> opens War-Chest!
    combatBusy = false;
    leftHand.updateConfig({
      translation: new THREE.Vector3(-0.22, 1.2, -0.4),
      ringTouch: false,
    });
    rightHand.updateConfig({ translation: new THREE.Vector3(0.35, 1.2, -0.4) });
    step(0.05);

    leftHand.updateConfig({
      translation: new THREE.Vector3(-0.22, 1.2, -0.4),
      ringTouch: true,
    });
    for (let i = 0; i < 14; i += 1) {
      step(0.05);
    }
    expect(chest.isOpen).toBe(true);
    expect(bus.history()).toContainEqual({ type: 'open_war_chest', open: true });

    // Close and verify wrist tap also opens normally when combatBusy === false.
    chest.close();
    expect(chest.isOpen).toBe(false);
    expect(bus.history()).toContainEqual({ type: 'open_war_chest', open: false });

    leftHand.updateConfig({
      translation: new THREE.Vector3(-0.22, 1.2, -0.4),
      ringTouch: false,
    });
    rightHand.updateConfig({ translation: new THREE.Vector3(0.35, 1.2, -0.4) });
    step(0.05);
    chest.wristWatch.root.updateMatrixWorld(true);
    const watchWorldIdle = chest.wristWatch.root.getWorldPosition(new THREE.Vector3());
    rightHand.updateConfig({
      translation: watchWorldIdle.clone().add(new THREE.Vector3(0.028, 0, 0.177)),
    });
    step(0.05);
    expect(chest.isOpen).toBe(true);

    chest.dispose();
    rig.dispose();
  });

  it('suppresses controller thumbstick radial menu opening while busy and opens when idle', () => {
    const rightCtrl = makeMockControllerSource('right', new THREE.Vector3(0.25, 1.1, -0.4));
    const env = makeMockXrEnvironment([rightCtrl.source], [], [rightCtrl]);
    const rig = createInputRig({ mountVisuals: false });
    const bus = createActionBus();
    let combatBusy = true;

    const chest = createWarChestMenu({
      actionBus: bus,
      inputRig: rig,
      isCombatBusy: () => combatBusy,
    });

    let t = 0;
    const step = (dt = 1 / 60) => {
      t += dt;
      const inputState = rig.update(env.session, env.frame, env.referenceSpace, t);
      chest.update(inputState, env.frame, env.referenceSpace, dt);
    };

    step();
    rightCtrl.stickBtn.pressed = true;
    step();
    rightCtrl.stickBtn.pressed = false;
    expect(chest.isOpen).toBe(false);

    combatBusy = false;
    step();
    rightCtrl.stickBtn.pressed = true;
    step();
    rightCtrl.stickBtn.pressed = false;
    expect(chest.isOpen).toBe(true);

    // Wait for radial open animation to settle, tilt up for wedge 0 (branch:weapons), and select it.
    for (let i = 0; i < 48; i += 1) step();
    (rightCtrl.source.gamepad?.axes as number[])[2] = 0;
    (rightCtrl.source.gamepad?.axes as number[])[3] = -1;
    step();
    chest.handleSelectStart(rightCtrl.source);
    expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    expect(chest.activeBranch).toBe('weapons');

    // Next update opens the weapons radial branch cleanly via requestOpen.
    step();
    for (let i = 0; i < 48; i += 1) step();
    (rightCtrl.source.gamepad?.axes as number[])[2] = 0;
    (rightCtrl.source.gamepad?.axes as number[])[3] = -1;
    step();
    chest.handleSelectStart(rightCtrl.source);
    expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    expect(bus.history()).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'bare_hands',
      hand: 'right',
    });

    chest.dispose();
    rig.dispose();
  });

  it('navigates all 3 War-Chest branches, dispatches typed GameActions, and rejects locked P6 teasers', () => {
    const rightCtrl = makeMockControllerSource('right', new THREE.Vector3(0.25, 1.1, -0.4));
    const env = makeMockXrEnvironment([rightCtrl.source], [], [rightCtrl]);
    const rig = createInputRig({ mountVisuals: false });
    rig.update(env.session, env.frame, env.referenceSpace, 0.016);

    const pulseSpy = vi.spyOn(rig, 'pulse');
    const bus = createActionBus();
    const dispatched: GameAction[] = [];
    bus.subscribe((a) => dispatched.push(a));

    const toolSelections: string[] = [];
    const repositionCalls = vi.fn();
    const recenterCalls = vi.fn();

    const chest = createWarChestMenu({
      actionBus: bus,
      inputRig: rig,
      onToolSelected: (tool) => toolSelections.push(tool),
      onRepositionBase: repositionCalls,
      onRecenter: recenterCalls,
    });

    expect(WAR_CHEST_BRANCHES).toEqual(['weapons', 'fortifications', 'match']);

    // Open with explicit anchor pose
    chest.open({
      position: new THREE.Vector3(0.1, 1.3, -0.5),
      quaternion: new THREE.Quaternion(),
    });
    expect(chest.isOpen).toBe(true);
    expect(dispatched).toContainEqual({ type: 'open_war_chest', open: true });

    // Branch 1: Weapons
    chest.selectBranch('weapons');
    expect(chest.activeBranch).toBe('weapons');

    const weaponItems = chest.getItems('weapons');
    expect(weaponItems.map((w) => w.id)).toEqual([
      'bare_hands',
      'spear',
      'bow_arrow',
      'handgun',
      'machine_gun',
      'dark_magic',
    ]);
    const machineGun = weaponItems.find((w) => w.id === 'machine_gun');
    const darkMagic = weaponItems.find((w) => w.id === 'dark_magic');
    expect(machineGun?.locked).toBe(true);
    expect(machineGun?.displayLabel).toContain('150 Souls');
    expect(darkMagic?.locked).toBe(true);
    expect(darkMagic?.displayLabel).toContain('200 Souls');

    // Selecting locked P6 teaser triggers 'error' haptic and does NOT dispatch equip_weapon
    pulseSpy.mockClear();
    expect(chest.selectItem('machine_gun')).toBe(false);
    expect(chest.selectItem('dark_magic')).toBe(false);
    expect(pulseSpy).toHaveBeenCalledWith('right', 'error');
    expect(dispatched.some((a) => a.type === 'equip_weapon')).toBe(false);

    // Selecting affordable MVP weapon dispatches equip_weapon + 'confirm' haptic
    chest.setGold(120);
    pulseSpy.mockClear();
    expect(chest.selectItem('spear')).toBe(true);
    expect(chest.selectedWeapon).toBe('spear');
    expect(pulseSpy).toHaveBeenCalledWith('right', 'confirm');
    expect(dispatched).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'spear',
      hand: 'right',
    });

    // Insufficient gold rejects unaffordable un-owned weapon with 'error' haptic
    chest.setGold(20);
    pulseSpy.mockClear();
    expect(chest.selectItem('bow_arrow')).toBe(false);
    expect(pulseSpy).toHaveBeenCalledWith('right', 'error');

    // Unlocking weapon via setUnlockedWeapons lets it equip even with 0 gold
    chest.setGold(0);
    chest.setUnlockedWeapons(['bare_hands', 'bow_arrow']);
    expect(chest.selectItem('bow_arrow')).toBe(true);
    expect(dispatched).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'bow_arrow',
      hand: 'right',
    });

    // Unlocking P6 weapon via Meta progression clears its locked teaser flag
    chest.setUnlockedWeapons(['bare_hands', 'bow_arrow', 'machine_gun']);
    expect(chest.getItems('weapons').find((w) => w.id === 'machine_gun')?.locked).toBe(false);
    expect(chest.selectItem('machine_gun')).toBe(true);
    expect(dispatched).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'machine_gun',
      hand: 'right',
    });

    // Switching dominant hand reflects in equip_weapon hand field
    rig.setDominantHand('left');
    expect(chest.selectItem('bare_hands')).toBe(true);
    expect(dispatched).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'bare_hands',
      hand: 'left',
    });
    rig.setDominantHand('right');

    // Branch 2: Fortifications
    chest.selectBranch('fortifications');
    expect(chest.activeBranch).toBe('fortifications');
    chest.setGold(50);
    expect(chest.selectItem('wooden_fence')).toBe(true);
    expect(chest.selectItem('wooden_wall')).toBe(true);
    expect(chest.selectItem('repair_tool')).toBe(true);
    expect(toolSelections).toEqual(['wooden_fence', 'wooden_wall', 'repair_tool']);
    expect(dispatched).toContainEqual({
      type: 'place_defense',
      defenseId: 'wooden_fence',
      points: [],
    });
    expect(dispatched).toContainEqual({
      type: 'place_defense',
      defenseId: 'wooden_wall',
      points: [],
    });
    expect(dispatched).toContainEqual({ type: 'repair_defense', segmentId: '' });

    // Branch 3: Match / Settings
    chest.selectBranch('match');
    expect(chest.activeBranch).toBe('match');
    expect(chest.selectItem('start_wave')).toBe(true);
    expect(dispatched).toContainEqual({ type: 'start_wave', early: true });

    expect(chest.isSettingsOpen).toBe(false);
    expect(chest.selectItem('settings')).toBe(true);
    expect(chest.isSettingsOpen).toBe(true);
    expect(chest.settingsPanel.root.visible).toBe(true);
    expect(chest.pressControl('war-chest-settings-seatedMode')).toBe(true);
    expect(dispatched).toContainEqual({
      type: 'update_setting',
      key: 'seatedMode',
      value: true,
    });

    expect(chest.selectItem('reposition_base')).toBe(true);
    expect(repositionCalls).toHaveBeenCalledTimes(1);

    expect(chest.selectItem('recenter')).toBe(true);
    expect(recenterCalls).toHaveBeenCalledTimes(1);
    expect(dispatched).toContainEqual({ type: 'recenter' });

    chest.close();
    expect(chest.isOpen).toBe(false);
    expect(chest.isSettingsOpen).toBe(false);

    chest.dispose();
    rig.dispose();
  });

  it('switches radial branches reliably via createXrRadialMenu when session uptime exceeds 5s', () => {
    const rightCtrl = makeMockControllerSource('right', new THREE.Vector3(0.25, 1.1, -0.4));
    const env = makeMockXrEnvironment([rightCtrl.source], [], [rightCtrl]);
    const rig = createInputRig({ mountVisuals: false });
    const bus = createActionBus();
    const chest = createWarChestMenu({
      actionBus: bus,
      inputRig: rig,
    });

    // Advance session clock and menu elapsedTime past 5.0 seconds before opening radial menu.
    let t = 5.0;
    const step = (dt = 1 / 60) => {
      t += dt;
      const inputState = rig.update(env.session, env.frame, env.referenceSpace, t);
      chest.update(inputState, env.frame, env.referenceSpace, dt);
    };

    for (let i = 0; i < 25; i += 1) {
      step(0.25);
    }

    // Open root radial wheel via thumbstick click at t > 10s.
    rightCtrl.stickBtn.pressed = true;
    step();
    rightCtrl.stickBtn.pressed = false;
    expect(chest.isOpen).toBe(true);

    // Wait for open animation, tilt stick clockwise to wedge 1 (branch:fortifications), select it.
    for (let i = 0; i < 48; i += 1) step();
    (rightCtrl.source.gamepad?.axes as number[])[2] = Math.sin((2 * Math.PI) / 3);
    (rightCtrl.source.gamepad?.axes as number[])[3] = -Math.cos((2 * Math.PI) / 3);
    step();

    // P4-T5: the War-Chest skin re-themes the real createXrRadialMenu wheel (iron sectors, amber hover).
    const sectorColors = (): string[] => {
      const out: string[] = [];
      chest.root.traverse((node) => {
        const mesh = node as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
        if (mesh.isMesh && mesh.geometry.type === 'ShapeGeometry') {
          out.push(`#${mesh.material.color.getHexString()}`);
        }
      });
      return out;
    };
    const themed = sectorColors();
    expect(themed.length).toBe(3);
    expect(themed.filter((c) => c === '#f59e0b')).toHaveLength(1);
    expect(themed.filter((c) => c === '#3b404a')).toHaveLength(2);
    chest.radialSkin.setIconAtlas(
      parseWarChestIconAtlas(
        JSON.parse(
          readFileSync(
            resolve(import.meta.dirname, '../public/assets/ui/war-chest-icons.json'),
            'utf8',
          ),
        ),
      ),
      new THREE.Texture(),
    );
    expect(chest.radialSkin.badgeCount()).toBe(3);
    chest.handleSelectStart(rightCtrl.source);
    expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    expect(chest.activeBranch).toBe('fortifications');

    // Reopen onto fortifications branch cleanly without dropping requestOpen at t > 11s.
    step();
    for (let i = 0; i < 48; i += 1) step();
    (rightCtrl.source.gamepad?.axes as number[])[2] = 0;
    (rightCtrl.source.gamepad?.axes as number[])[3] = -1;
    step();
    chest.handleSelectStart(rightCtrl.source);
    expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    expect(bus.history()).toContainEqual({
      type: 'place_defense',
      defenseId: 'wooden_fence',
      points: [],
    });
    // Leaf radial selection closes the menu and resets radialView back to root.
    expect(chest.isOpen).toBe(false);

    // Reopen radial wheel: reset stick axes and advance one neutral frame so pressed map sees false -> true.
    (rightCtrl.source.gamepad?.axes as number[])[2] = 0;
    (rightCtrl.source.gamepad?.axes as number[])[3] = 0;
    step();
    rightCtrl.stickBtn.pressed = true;
    step();
    rightCtrl.stickBtn.pressed = false;
    expect(chest.isOpen).toBe(true);
    const panelGroup = chest.root.getObjectByName('table-war-chest-panels');
    expect(panelGroup?.visible).toBe(false);

    for (let i = 0; i < 48; i += 1) step();
    // Tilt down-left toward wedge 2 (Match) at 240 deg: x = sin(4pi/3), y = -cos(4pi/3)
    (rightCtrl.source.gamepad?.axes as number[])[2] = Math.sin((4 * Math.PI) / 3);
    (rightCtrl.source.gamepad?.axes as number[])[3] = -Math.cos((4 * Math.PI) / 3);
    step();
    chest.handleSelectStart(rightCtrl.source);
    expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    expect(chest.activeBranch).toBe('match');

    // Wait for Match branch radial wheel, then select Settings (wedge 3 of 7 in Match) and verify handover to settingsPanel.
    step();
    for (let i = 0; i < 48; i += 1) step();
    (rightCtrl.source.gamepad?.axes as number[])[2] = Math.sin((3 * 2 * Math.PI) / 7);
    (rightCtrl.source.gamepad?.axes as number[])[3] = -Math.cos((3 * 2 * Math.PI) / 7);
    step();
    chest.handleSelectStart(rightCtrl.source);
    expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    step();
    expect(chest.isOpen).toBe(true);
    expect(chest.isSettingsOpen).toBe(true);
    expect(panelGroup?.visible).toBe(true);
    expect(chest.settingsPanel.root.visible).toBe(true);

    chest.dispose();
    rig.dispose();
  });

  it('pages into the P6 weapons overflow wheel via More when session uptime exceeds 5s', () => {
    const rightCtrl = makeMockControllerSource('right', new THREE.Vector3(0.25, 1.1, -0.4));
    const env = makeMockXrEnvironment([rightCtrl.source], [], [rightCtrl]);
    const rig = createInputRig({ mountVisuals: false });
    const bus = createActionBus();
    const chest = createWarChestMenu({ actionBus: bus, inputRig: rig });
    chest.setUnlockedWeapons(['sword']);

    let t = 5.0;
    const step = (dt = 1 / 60) => {
      t += dt;
      const inputState = rig.update(env.session, env.frame, env.referenceSpace, t);
      chest.update(inputState, env.frame, env.referenceSpace, dt);
    };
    const axes = rightCtrl.source.gamepad?.axes as number[];
    const pickWedge = (index: number, count: number): void => {
      axes[2] = 0;
      axes[3] = 0;
      step();
      for (let i = 0; i < 48; i += 1) step();
      const angle = (2 * Math.PI * index) / count;
      axes[2] = Math.sin(angle);
      axes[3] = -Math.cos(angle);
      step();
      chest.handleSelectStart(rightCtrl.source);
      expect(chest.handleSelect(rightCtrl.source)).toBe(true);
    };

    for (let i = 0; i < 25; i += 1) step(0.25);
    rightCtrl.stickBtn.pressed = true;
    step();
    rightCtrl.stickBtn.pressed = false;
    expect(chest.isOpen).toBe(true);

    pickWedge(0, 3);
    expect(chest.activeBranch).toBe('weapons');
    expect(chest.getRadialItems()).toHaveLength(8);

    pickWedge(6, 8);
    expect(chest.radialPage).toBe('overflow');
    expect(chest.getRadialItems()).toHaveLength(5);

    pickWedge(0, 5);
    expect(bus.history()).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'sword',
      hand: 'right',
    });
    expect(chest.selectedWeapon).toBe('sword');
    expect(chest.isOpen).toBe(false);

    chest.dispose();
    rig.dispose();
  });

  it('gates pressControl on isOpen and isSettingsOpen', () => {
    const bus = createActionBus();
    const chest = createWarChestMenu({ actionBus: bus });

    // Closed chest rejects all pressControl activations.
    expect(chest.isOpen).toBe(false);
    expect(chest.pressControl('war-chest-spear')).toBe(false);
    expect(chest.pressControl('spear')).toBe(false);
    expect(chest.pressControl('war-chest-settings-seatedMode')).toBe(false);
    expect(bus.history()).toHaveLength(0);

    // Open chest allows branch/item controls, but rejects settings controls while settings panel is closed.
    chest.open();
    expect(chest.isSettingsOpen).toBe(false);
    expect(chest.pressControl('war-chest-settings-seatedMode')).toBe(false);
    expect(chest.pressControl('war-chest-spear')).toBe(true);
    expect(bus.history()).toContainEqual({
      type: 'equip_weapon',
      weaponId: 'spear',
      hand: 'right',
    });

    // Opening settings enables settings controls; closing chest blocks them again.
    chest.selectBranch('match');
    expect(chest.pressControl('war-chest-settings')).toBe(true);
    expect(chest.isSettingsOpen).toBe(true);
    expect(chest.pressControl('war-chest-settings-seatedMode')).toBe(true);
    expect(bus.history()).toContainEqual({
      type: 'update_setting',
      key: 'seatedMode',
      value: true,
    });

    chest.close();
    expect(chest.isOpen).toBe(false);
    expect(chest.pressControl('war-chest-spear')).toBe(false);
    expect(chest.pressControl('war-chest-settings-seatedMode')).toBe(false);

    chest.dispose();
  });
});

describe('P1-T6 HudPanel: stats, Keep HP bar, keepAbove & Update: Reload', () => {
  it('updates stats, enforces keepAbove, and gates Update: Reload visibility + callback', () => {
    const onReload = vi.fn();
    const hud = createHudPanel({ onReloadRequested: onReload });

    // keepAbove applied
    expect(hud.root.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    expect(hud.panel.root.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    expect(hud.textBatch.renderOrder).toBeGreaterThanOrEqual(OVERLAY_RENDER_ORDER);

    // Update: Reload hidden by default and ignores pressControl while hidden
    const reloadMesh = hud.panel.root.getObjectByName('hud-update_reload');
    expect(reloadMesh).toBeDefined();
    expect(reloadMesh?.visible).toBe(false);
    expect(hud.updateAvailable).toBe(false);
    expect(hud.pressControl('hud-update_reload')).toBe(false);
    expect(onReload).not.toHaveBeenCalled();

    // Update stats
    hud.setStats({
      wave: 3,
      phase: 'wave',
      gold: 120,
      keepHp: 60,
      keepMaxHp: 100,
      metaSouls: 45,
    });

    expect(hud.panel.root.getObjectByName('hud-wave')?.userData.labelText).toBe('Wave 3 · Wave');
    expect(hud.panel.root.getObjectByName('hud-gold')?.userData.labelText).toBe('120g');
    expect(hud.panel.root.getObjectByName('hud-keep_hp')?.userData.labelText).toBe('Keep 60 / 100');
    expect(hud.panel.root.getObjectByName('hud-meta_souls')?.userData.labelText).toBe('45 Souls');

    const hpFill = hud.root.getObjectByName('hud-keep-hp-bar-fill') as THREE.Mesh;
    expect(hpFill).toBeDefined();
    expect(hpFill.scale.x).toBeCloseTo(0.6);

    // Show Update: Reload when build id is set, invoke callback on press, hide on null
    hud.setUpdateAvailable('b2c3d4e5');
    expect(hud.updateAvailable).toBe(true);
    expect(reloadMesh?.visible).toBe(true);
    expect(hud.pressControl('hud-update_reload')).toBe(true);
    expect(onReload).toHaveBeenCalledWith('b2c3d4e5');

    hud.setUpdateAvailable(null);
    expect(hud.updateAvailable).toBe(false);
    expect(reloadMesh?.visible).toBe(false);
    expect(hud.pressControl('hud-update_reload')).toBe(false);

    hud.dispose();
  });

  it('re-syncs CachedTextBatch memberMatrices with fitted Troika scales after async label sync', async () => {
    const hud = createHudPanel();
    const waveCell = hud.panel.root.getObjectByName('hud-wave') as THREE.Mesh;
    const waveText = waveCell.userData.labelTextObject as THREE.Object3D;
    const batch = hud.textBatch as unknown as {
      revision: number;
      memberMatrices: Map<THREE.Object3D, THREE.Matrix4>;
    };

    hud.setStats({
      wave: 12,
      phase: 'intermission',
      gold: 420,
      keepHp: 85,
      keepMaxHp: 100,
      metaSouls: 90,
    });

    const revisionImmediatelyAfterSetStats = batch.revision;
    const preSyncScale = new THREE.Vector3();
    const extractedPos = new THREE.Vector3();
    const extractedQuat = new THREE.Quaternion();
    batch.memberMatrices.get(waveText)?.decompose(extractedPos, extractedQuat, preSyncScale);
    expect(preSyncScale.x).toBeCloseTo(1, 4);

    await waitForLabelSync(waveCell);
    // Allow promise continuation on labelSyncPromise to settle.
    await Promise.resolve();

    expect(waveText.scale.x).toBeLessThan(1);
    expect(batch.revision).toBeGreaterThan(revisionImmediatelyAfterSetStats);

    const syncedMatrix = batch.memberMatrices.get(waveText);
    expect(syncedMatrix).toBeDefined();
    const extractedScale = new THREE.Vector3();
    syncedMatrix?.decompose(extractedPos, extractedQuat, extractedScale);
    expect(extractedScale.x).toBeCloseTo(waveText.scale.x, 4);
    expect(extractedScale.y).toBeCloseTo(waveText.scale.y, 4);

    // Direct synccomplete event on member text also refreshes memberMatrices and revision.
    const revBeforeEvent = batch.revision;
    waveText.scale.setScalar(0.42);
    waveText.dispatchEvent({ type: 'synccomplete' } as never);
    expect(batch.revision).toBe(revBeforeEvent + 1);
    batch.memberMatrices.get(waveText)?.decompose(extractedPos, extractedQuat, extractedScale);
    expect(extractedScale.x).toBeCloseTo(0.42, 4);

    hud.dispose();
  });
});
