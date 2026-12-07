import {
  type ArmNearFade,
  createHandGestureRecognizer,
  createHaptics,
  createStandardHand,
  createVelocityTracker,
  type Handedness,
  type HandGestureOptions,
  type HandGestureRecognizer,
  type HandGestureSnapshot,
  type HapticPreset,
  type Haptics,
  type HapticsOptions,
  STANDARD_HAND_JOINTS,
  type StandardHand,
  type StandardHandOptions,
  type VelocitySample,
  type VelocityTracker,
  type VelocityTrackerOptions,
} from '@par/xr-workspace';
import * as THREE from 'three';

export const DARK_FANTASY_HAND_COLOR = '#3b2d26';
export const DARK_FANTASY_ARM_COLOR = '#28232c';
export const DEFAULT_ARM_NEAR_FADE: ArmNearFade = [0.3, 0.55];

export type InputSourceKind = 'hand' | 'controller' | 'none';

export interface HandInputFrame {
  readonly gesture: HandGestureSnapshot;
  readonly currentVelocity: VelocitySample;
  readonly releaseVelocity: VelocitySample;
  readonly sourceKind: InputSourceKind;
  readonly tracked: boolean;
}

export interface InputRigState {
  readonly left: HandInputFrame;
  readonly right: HandInputFrame;
  readonly activeInputKind: InputSourceKind;
  readonly dominantHand: Handedness;
}

export interface InputRigOptions {
  dominantHand?: Handedness;
  mountVisuals?: boolean;
  handColor?: THREE.ColorRepresentation | null;
  armColor?: THREE.ColorRepresentation | null;
  arm?: boolean;
  armNearFade?: boolean | ArmNearFade;
  armPulse?: boolean;
  theme?: StandardHandOptions['theme'];
  camera?: THREE.Object3D;
  loader?: StandardHandOptions['loader'];
  assetUrls?: StandardHandOptions['assetUrls'];
  gestureOptions?: HandGestureOptions;
  velocityOptions?: VelocityTrackerOptions;
  hapticsOptions?: HapticsOptions;
}

export interface InputRig {
  readonly root: THREE.Group;
  readonly state: InputRigState;
  readonly haptics: Haptics;
  setDominantHand(handedness: Handedness): void;
  setCamera(camera: THREE.Object3D | null): void;
  setMode(mode: 'mr' | 'vr' | null): void;
  setHiddenHandVisual(handedness: Handedness, hidden: boolean): void;
  pulse(handedness: Handedness, preset: HapticPreset): boolean;
  getInputSource(handedness: Handedness): XRInputSource | null;
  getHandVisual(handedness: Handedness): StandardHand | null;
  update(
    session: XRSession | null | undefined,
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    timeSeconds: number,
  ): InputRigState;
  dispose(): void;
}

interface MutableVelocitySample {
  readonly linear: THREE.Vector3;
  readonly angular: THREE.Vector3;
  speed: number;
}

interface MutableHandInputFrame {
  gesture: HandGestureSnapshot;
  readonly currentVelocity: MutableVelocitySample;
  readonly releaseVelocity: MutableVelocitySample;
  sourceKind: InputSourceKind;
  tracked: boolean;
}

interface MutableInputRigState {
  readonly left: MutableHandInputFrame;
  readonly right: MutableHandInputFrame;
  activeInputKind: InputSourceKind;
  dominantHand: Handedness;
}

type SyntheticHandGroup = THREE.Group & { joints: Record<string, THREE.Group> };

interface VisualJointBatch {
  readonly spaces: XRJointSpace[];
  readonly jointNames: readonly XRHandJoint[];
  readonly poses: Float32Array;
  readonly handSize: number;
}

type BatchFrame = XRFrame & {
  fillPoses?(spaces: XRSpace[], baseSpace: XRSpace, transforms: Float32Array): boolean;
};

interface XrPoseTransformLike {
  readonly matrix?: Float32Array;
  readonly position?: { readonly x: number; readonly y: number; readonly z: number };
  readonly orientation?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
  };
}

const HAND_SIDES: readonly Handedness[] = ['left', 'right'];
const HAND_JOINT_NAMES: readonly XRHandJoint[] = STANDARD_HAND_JOINTS as readonly XRHandJoint[];
const JOINT_COUNT = HAND_JOINT_NAMES.length;

function resolveArmNearFade(option: boolean | ArmNearFade | undefined): ArmNearFade | false {
  if (option === false) return false;
  if (option === undefined || option === true) return DEFAULT_ARM_NEAR_FADE;
  return option;
}

function createMutableVelocitySample(): MutableVelocitySample {
  return {
    linear: new THREE.Vector3(),
    angular: new THREE.Vector3(),
    speed: 0,
  };
}

function createSyntheticHand(side: Handedness): SyntheticHandGroup {
  const group = new THREE.Group() as SyntheticHandGroup;
  group.name = `input-rig-synthetic-hand-${side}`;
  group.joints = {};
  for (let i = 0; i < JOINT_COUNT; i += 1) {
    const jointName = HAND_JOINT_NAMES[i];
    const joint = new THREE.Group();
    joint.name = jointName;
    joint.visible = false;
    group.joints[jointName] = joint;
    group.add(joint);
  }
  return group;
}

function buildVisualJointBatch(hand: XRHand): VisualJointBatch {
  const spaces: XRJointSpace[] = [];
  const jointNames: XRHandJoint[] = [];
  for (let i = 0; i < JOINT_COUNT; i += 1) {
    const name = HAND_JOINT_NAMES[i];
    const space = hand.get(name);
    if (!space) continue;
    spaces.push(space);
    jointNames.push(name);
  }
  return {
    spaces,
    jointNames,
    poses: new Float32Array(Math.max(1, spaces.length) * 16),
    handSize: typeof hand.size === 'number' ? hand.size : spaces.length,
  };
}

function readPoseInto(
  transform: XrPoseTransformLike,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
  scratchMat: THREE.Matrix4,
  scratchScale: THREE.Vector3,
): boolean {
  if (transform.position) {
    const { x, y, z } = transform.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
    outPos.set(x, y, z);
    const ori = transform.orientation;
    if (
      ori &&
      Number.isFinite(ori.x) &&
      Number.isFinite(ori.y) &&
      Number.isFinite(ori.z) &&
      Number.isFinite(ori.w)
    ) {
      outQuat.set(ori.x, ori.y, ori.z, ori.w);
      if (outQuat.lengthSq() > 1e-10) outQuat.normalize();
      else outQuat.identity();
    } else if (transform.matrix && transform.matrix.length >= 16) {
      scratchMat.fromArray(transform.matrix);
      scratchMat.decompose(outPos, outQuat, scratchScale);
    } else {
      outQuat.identity();
    }
    return true;
  }
  if (transform.matrix && transform.matrix.length >= 16) {
    scratchMat.fromArray(transform.matrix);
    scratchMat.decompose(outPos, outQuat, scratchScale);
    return Number.isFinite(outPos.x) && Number.isFinite(outPos.y) && Number.isFinite(outPos.z);
  }
  return false;
}

/**
 * Creates a unified hand-tracking (primary) + Touch controller (secondary) XR input rig.
 * Optical hand tracking always takes precedence per side whenever `tracked === true`;
 * controllers serve as an automatic seamless fallback when hand tracking is absent or lost.
 */
export function createInputRig(options: InputRigOptions = {}): InputRig {
  const root = new THREE.Group();
  root.name = 'table-war-input-rig';

  const gestures: HandGestureRecognizer = createHandGestureRecognizer(options.gestureOptions);
  const velocityTrackers: Record<Handedness, VelocityTracker> = {
    left: createVelocityTracker(options.velocityOptions),
    right: createVelocityTracker(options.velocityOptions),
  };
  const haptics: Haptics = createHaptics(options.hapticsOptions);

  const mountVisuals = options.mountVisuals !== false;
  const handColor = options.handColor !== undefined ? options.handColor : DARK_FANTASY_HAND_COLOR;
  const armColor = options.armColor !== undefined ? options.armColor : DARK_FANTASY_ARM_COLOR;
  const armNearFade = resolveArmNearFade(options.armNearFade);

  const handColorOption =
    typeof handColor === 'string' || handColor === null ? handColor : undefined;
  const armColorOption = typeof armColor === 'string' || armColor === null ? armColor : undefined;

  const visuals: Record<Handedness, StandardHand | null> = mountVisuals
    ? {
        left: createStandardHand({
          handColor: handColorOption,
          armColor: armColorOption,
          arm: options.arm,
          armNearFade,
          armPulse: options.armPulse,
          theme: options.theme,
          loader: options.loader,
          assetUrls: options.assetUrls,
        }),
        right: createStandardHand({
          handColor: handColorOption,
          armColor: armColorOption,
          arm: options.arm,
          armNearFade,
          armPulse: options.armPulse,
          theme: options.theme,
          loader: options.loader,
          assetUrls: options.assetUrls,
        }),
      }
    : { left: null, right: null };

  if (visuals.left) {
    if (handColorOption === undefined || armColorOption === undefined) {
      visuals.left.setColor(handColor, armColor);
    }
    root.add(visuals.left.root);
  }
  if (visuals.right) {
    if (handColorOption === undefined || armColorOption === undefined) {
      visuals.right.setColor(handColor, armColor);
    }
    root.add(visuals.right.root);
  }

  const syntheticHands: Record<Handedness, SyntheticHandGroup> = {
    left: createSyntheticHand('left'),
    right: createSyntheticHand('right'),
  };
  const controllerPoses: Record<Handedness, THREE.Object3D> = {
    left: new THREE.Object3D(),
    right: new THREE.Object3D(),
  };
  const visualBatches = new WeakMap<XRHand, VisualJointBatch>();
  const fallbackCamera = new THREE.PerspectiveCamera();
  fallbackCamera.position.set(0, 1.6, 0);
  let cameraOverride: THREE.Object3D | null = options.camera ?? null;

  const emptyFrame = {} as XRFrame;
  const emptyRef = {} as XRReferenceSpace;

  const state: MutableInputRigState = {
    left: {
      gesture: gestures.updateFromHand(null as unknown as XRHand, emptyFrame, emptyRef, 'left'),
      currentVelocity: createMutableVelocitySample(),
      releaseVelocity: createMutableVelocitySample(),
      sourceKind: 'none',
      tracked: false,
    },
    right: {
      gesture: gestures.updateFromHand(null as unknown as XRHand, emptyFrame, emptyRef, 'right'),
      currentVelocity: createMutableVelocitySample(),
      releaseVelocity: createMutableVelocitySample(),
      sourceKind: 'none',
      tracked: false,
    },
    activeInputKind: 'none',
    dominantHand: options.dominantHand ?? 'right',
  };

  const activeSources: Record<Handedness, XRInputSource | null> = {
    left: null,
    right: null,
  };
  const prevSourceKinds: Record<Handedness, InputSourceKind> = {
    left: 'none',
    right: 'none',
  };
  const candidateHands: Record<Handedness, XRInputSource | null> = {
    left: null,
    right: null,
  };
  const candidateControllers: Record<Handedness, XRInputSource | null> = {
    left: null,
    right: null,
  };

  const scratchMatrix = new THREE.Matrix4();
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3(1, 1, 1);

  let lastTimeSeconds: number | null = null;
  let activeXrMode: 'mr' | 'vr' | null = null;
  const hiddenHandVisuals: Record<Handedness, boolean> = { left: false, right: false };
  let disposed = false;

  const batchForVisual = (hand: XRHand): VisualJointBatch => {
    let batch = visualBatches.get(hand);
    const currentSize = typeof hand.size === 'number' ? hand.size : -1;
    if (batch && (currentSize < 0 || batch.handSize === currentSize)) {
      return batch;
    }
    batch = buildVisualJointBatch(hand);
    visualBatches.set(hand, batch);
    return batch;
  };

  const syncSyntheticHand = (
    hand: XRHand,
    frame: XRFrame,
    referenceSpace: XRReferenceSpace,
    side: Handedness,
  ): void => {
    const synthetic = syntheticHands[side];
    const batch = batchForVisual(hand);
    for (let i = 0; i < JOINT_COUNT; i += 1) {
      synthetic.joints[HAND_JOINT_NAMES[i]].visible = false;
    }
    if (batch.spaces.length === 0) {
      synthetic.visible = false;
      return;
    }

    const batchFrame = frame as BatchFrame;
    const filled =
      typeof batchFrame.fillPoses === 'function' &&
      batchFrame.fillPoses(batch.spaces, referenceSpace, batch.poses);

    if (filled) {
      for (let i = 0; i < batch.spaces.length; i += 1) {
        const offset = i * 16;
        const x = batch.poses[offset + 12];
        const y = batch.poses[offset + 13];
        const z = batch.poses[offset + 14];
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        scratchMatrix.fromArray(batch.poses, offset);
        scratchMatrix.decompose(scratchPos, scratchQuat, scratchScale);
        const joint = synthetic.joints[batch.jointNames[i]];
        joint.position.copy(scratchPos);
        joint.quaternion.copy(scratchQuat);
        joint.visible = true;
      }
      synthetic.visible = true;
      return;
    }

    if (typeof frame.getJointPose !== 'function') {
      synthetic.visible = false;
      return;
    }

    let anyJoint = false;
    for (let i = 0; i < batch.spaces.length; i += 1) {
      const pose = frame.getJointPose(batch.spaces[i], referenceSpace);
      if (!pose?.transform) continue;
      if (
        !readPoseInto(
          pose.transform as unknown as XrPoseTransformLike,
          scratchPos,
          scratchQuat,
          scratchMatrix,
          scratchScale,
        )
      ) {
        continue;
      }
      const joint = synthetic.joints[batch.jointNames[i]];
      joint.position.copy(scratchPos);
      joint.quaternion.copy(scratchQuat);
      joint.visible = true;
      anyJoint = true;
    }
    synthetic.visible = anyJoint;
  };

  const resetSide = (side: Handedness): void => {
    const sideFrame = state[side];
    gestures.reset(side);
    sideFrame.gesture = gestures.updateFromHand(
      null as unknown as XRHand,
      emptyFrame,
      emptyRef,
      side,
    );
    velocityTrackers[side].reset();
    velocityTrackers[side].current(sideFrame.currentVelocity);
    velocityTrackers[side].releaseVelocity(sideFrame.releaseVelocity);
    sideFrame.sourceKind = 'none';
    sideFrame.tracked = false;
    activeSources[side] = null;
    prevSourceKinds[side] = 'none';
    visuals[side]?.hide();
  };

  return {
    root,
    state,
    haptics,

    setDominantHand(handedness) {
      state.dominantHand = handedness;
    },

    setCamera(camera) {
      cameraOverride = camera;
    },

    setMode(mode) {
      activeXrMode = mode;
      if (mode === 'mr' || mode === null) {
        visuals.left?.hide();
        visuals.right?.hide();
      }
      if (mode === null) {
        hiddenHandVisuals.left = false;
        hiddenHandVisuals.right = false;
      }
    },

    setHiddenHandVisual(handedness, hidden) {
      hiddenHandVisuals[handedness] = hidden;
      if (hidden) {
        visuals[handedness]?.hide();
      }
    },

    pulse(handedness, preset) {
      if (disposed) return false;
      const target = activeSources[handedness] ?? candidateControllers[handedness];
      return haptics.preset(target, preset);
    },

    getInputSource(handedness) {
      return activeSources[handedness];
    },

    getHandVisual(handedness) {
      return visuals[handedness];
    },

    update(session, frame, referenceSpace, timeSeconds) {
      if (disposed) {
        return state;
      }

      const dt =
        lastTimeSeconds === null || !Number.isFinite(timeSeconds)
          ? 0
          : THREE.MathUtils.clamp(timeSeconds - lastTimeSeconds, 0, 0.1);
      if (Number.isFinite(timeSeconds)) {
        lastTimeSeconds = timeSeconds;
      }

      if (!session || !frame || !referenceSpace) {
        resetSide('left');
        resetSide('right');
        state.activeInputKind = 'none';
        return state;
      }

      if (!cameraOverride && typeof frame.getViewerPose === 'function') {
        const viewer = frame.getViewerPose(referenceSpace);
        if (viewer?.transform) {
          readPoseInto(
            viewer.transform as unknown as XrPoseTransformLike,
            fallbackCamera.position,
            fallbackCamera.quaternion,
            scratchMatrix,
            scratchScale,
          );
          fallbackCamera.updateMatrixWorld(true);
        }
      }
      const activeCamera = cameraOverride ?? fallbackCamera;

      candidateHands.left = null;
      candidateHands.right = null;
      candidateControllers.left = null;
      candidateControllers.right = null;

      const sources = session.inputSources;
      if (sources && typeof sources.length === 'number') {
        for (let i = 0; i < sources.length; i += 1) {
          const source = sources[i];
          if (!source) continue;
          const handedness = source.handedness;
          if (handedness !== 'left' && handedness !== 'right') continue;
          if (source.hand) {
            if (!candidateHands[handedness]) {
              candidateHands[handedness] = source;
            }
          } else if (source.gamepad) {
            if (!candidateControllers[handedness]) {
              candidateControllers[handedness] = source;
            }
          }
        }
      } else if (sources) {
        for (const source of sources) {
          const handedness = source.handedness;
          if (handedness !== 'left' && handedness !== 'right') continue;
          if (source.hand) {
            if (!candidateHands[handedness]) {
              candidateHands[handedness] = source;
            }
          } else if (source.gamepad) {
            if (!candidateControllers[handedness]) {
              candidateControllers[handedness] = source;
            }
          }
        }
      }

      for (let sideIdx = 0; sideIdx < HAND_SIDES.length; sideIdx += 1) {
        const side = HAND_SIDES[sideIdx];
        const sideFrame = state[side];
        const handSource = candidateHands[side];
        const ctrlSource = candidateControllers[side];

        let chosenSource: XRInputSource | null = null;
        let snapshot: HandGestureSnapshot | null = null;

        // Hand-over-controller priority: optical hand wins whenever tracked === true.
        if (handSource?.hand) {
          const handSnap = gestures.updateFromHand(handSource.hand, frame, referenceSpace, side);
          if (handSnap.tracked) {
            snapshot = handSnap;
            chosenSource = handSource;
          }
        }

        if (!snapshot && ctrlSource) {
          const ctrlSnap = gestures.updateFromController(ctrlSource, frame, referenceSpace, side);
          if (ctrlSnap.tracked) {
            snapshot = ctrlSnap;
            chosenSource = ctrlSource;
          }
        }

        if (!snapshot || !chosenSource) {
          resetSide(side);
          continue;
        }

        const nextKind: InputSourceKind = snapshot.sourceKind;
        if (prevSourceKinds[side] !== nextKind) {
          velocityTrackers[side].reset();
          prevSourceKinds[side] = nextKind;
        }

        velocityTrackers[side].push(snapshot.wristPosition, snapshot.wristQuaternion, timeSeconds);
        velocityTrackers[side].current(sideFrame.currentVelocity);
        velocityTrackers[side].releaseVelocity(sideFrame.releaseVelocity);

        sideFrame.gesture = snapshot;
        sideFrame.sourceKind = nextKind;
        sideFrame.tracked = true;
        activeSources[side] = chosenSource;

        const visual = visuals[side];
        if (visual) {
          if (activeXrMode === 'mr' || hiddenHandVisuals[side]) {
            // In MR passthrough, real hands and Touch controllers are visible directly; in VR,
            // suppress the open glove mesh while that hand holds a physical weapon model.
            visual.hide();
          } else if (nextKind === 'hand' && chosenSource.hand) {
            syncSyntheticHand(chosenSource.hand, frame, referenceSpace, side);
            if (syntheticHands[side].visible) {
              visual.update(syntheticHands[side], activeCamera, side, dt);
            } else {
              visual.hide();
            }
          } else {
            const poseSpace = chosenSource.gripSpace ?? chosenSource.targetRaySpace;
            const xrPose =
              poseSpace && typeof frame.getPose === 'function'
                ? frame.getPose(poseSpace, referenceSpace)
                : undefined;
            if (
              xrPose?.transform &&
              readPoseInto(
                xrPose.transform as unknown as XrPoseTransformLike,
                controllerPoses[side].position,
                controllerPoses[side].quaternion,
                scratchMatrix,
                scratchScale,
              )
            ) {
              controllerPoses[side].visible = true;
              controllerPoses[side].updateMatrixWorld(true);
              visual.updateController(
                controllerPoses[side],
                activeCamera,
                side,
                chosenSource.gamepad ?? undefined,
                dt,
              );
            } else {
              visual.hide();
            }
          }
        }
      }

      if (state.left.sourceKind === 'hand' || state.right.sourceKind === 'hand') {
        state.activeInputKind = 'hand';
      } else if (
        state.left.sourceKind === 'controller' ||
        state.right.sourceKind === 'controller'
      ) {
        state.activeInputKind = 'controller';
      } else {
        state.activeInputKind = 'none';
      }

      return state;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      resetSide('left');
      resetSide('right');
      state.activeInputKind = 'none';
      visuals.left?.dispose();
      visuals.right?.dispose();
      visuals.left = null;
      visuals.right = null;
      root.clear();
      root.removeFromParent();
    },
  };
}
