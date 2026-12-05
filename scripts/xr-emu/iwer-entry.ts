import {
  type BuiltinHandPoseId,
  type XRDevice as IwerXRDevice,
  XRRigidTransform as IwerXRRigidTransform,
  type XRSession as IwerXRSession,
  type XRWebGLLayer as IwerXRWebGLLayer,
  metaQuest3,
  NativeMesh,
  NativePlane,
  XRDevice,
  type XRHandFinger,
  XRSemanticLabels,
} from 'iwer';

type SemConstructor = Parameters<IwerXRDevice['installSEM']>[0];
type SemModule = InstanceType<SemConstructor>;
type WebXRFeature = IwerXRDevice['supportedFeatures'][number];
type RayMatrix = Parameters<SemModule['computeHitTestResults']>[0];
type HitTestResultMatrices = ReturnType<SemModule['computeHitTestResults']>;
type DepthData = ReturnType<SemModule['computeDepthBuffer']>;

const IWER_PERSISTENT_ANCHORS_STORAGE_KEY = '@immersive-web-emulation-runtime/persistent-anchors';

export interface IwerLayerMetrics {
  framebufferScales: number[];
  foveationWrites: number[];
}

export interface IwerSessionRequestRecord {
  mode: XRSessionMode;
  optionalFeatures: string[];
  requiredFeatures: string[];
  hasDepthSensing: boolean;
}

export interface IwerPlaneSpec {
  position?: { x: number; y: number; z: number };
  orientation?: { x: number; y: number; z: number; w: number };
  width?: number;
  depth?: number;
  polygon?: ReadonlyArray<{ x: number; y: number; z: number }>;
  semanticLabel?: XRSemanticLabels | `${XRSemanticLabels}`;
}

export interface IwerMeshSpec {
  position?: { x: number; y: number; z: number };
  orientation?: { x: number; y: number; z: number; w: number };
  vertices: Float32Array | number[];
  indices: Uint32Array | number[];
  semanticLabel?: XRSemanticLabels | `${XRSemanticLabels}`;
}

export type IwerHandPoseAlias = 'pinch' | 'fist' | 'pistol' | 'thumbIndexSpan';

export interface IwerHandPoseOptions {
  hand: 'left' | 'right';
  connected?: boolean;
  position?: { x: number; y: number; z: number };
  quaternion?: { x: number; y: number; z: number; w: number };
  poseId?: BuiltinHandPoseId | IwerHandPoseAlias | string;
  pinchValue?: number;
  triggerCurl?: number;
  fingerPoses?: Partial<Record<XRHandFinger, { poseId: string; weight?: number }>>;
  setPrimaryInputMode?: boolean;
}

export interface IwerControllerStateOptions {
  hand: 'left' | 'right';
  connected?: boolean;
  position?: { x: number; y: number; z: number };
  quaternion?: { x: number; y: number; z: number; w: number };
  buttons?: Record<string, number>;
  axes?: Record<string, { x: number; y: number }>;
  setPrimaryInputMode?: boolean;
}

export interface TableWarIwerApi {
  readonly xrDevice: IwerXRDevice;
  readonly layerMetrics: IwerLayerMetrics;
  readonly sessionRequests: IwerSessionRequestRecord[];
  readonly activeSession: IwerXRSession | XRSession | null;
  frames(count?: number): Promise<number>;
  setHeadPose(
    position: { x: number; y: number; z: number },
    quaternion?: { x: number; y: number; z: number; w: number },
  ): void;
  setHandPose(options: IwerHandPoseOptions): void;
  setHandTrackingEnabled(enabled: boolean): void;
  setControllerState(options: IwerControllerStateOptions): void;
  setPlanes(planes: ReadonlyArray<NativePlane | IwerPlaneSpec>): void;
  setMeshes(meshes: ReadonlyArray<NativeMesh | IwerMeshSpec>): void;
  clearPersistentAnchors(): void;
  resetMetrics(): void;
}

declare global {
  interface Window {
    __TABLE_WAR_IWER_API__?: TableWarIwerApi;
  }
}

const REQUIRED_EMULATED_FEATURES: readonly WebXRFeature[] = [
  'viewer',
  'local',
  'local-floor',
  'bounded-floor',
  'anchors',
  'plane-detection',
  'mesh-detection',
  'hit-test',
  'hand-tracking',
  'depth-sensing',
];

const HAND_POSE_ALIASES: Readonly<Record<string, string>> = {
  pistol: 'finger-gun',
  thumbIndexSpan: 'open',
};

function buildPolygonRect(width: number, depth: number): DOMPointReadOnly[] {
  const hw = width / 2;
  const hd = depth / 2;
  return [
    new DOMPointReadOnly(-hw, 0, -hd),
    new DOMPointReadOnly(hw, 0, -hd),
    new DOMPointReadOnly(hw, 0, hd),
    new DOMPointReadOnly(-hw, 0, hd),
  ];
}

function toSemanticLabel(label?: XRSemanticLabels | `${XRSemanticLabels}`): XRSemanticLabels {
  if (!label) return XRSemanticLabels.Other;
  const values = Object.values(XRSemanticLabels) as string[];
  return values.includes(label) ? (label as XRSemanticLabels) : XRSemanticLabels.Other;
}

function toNativePlane(spec: NativePlane | IwerPlaneSpec): NativePlane {
  if (spec instanceof NativePlane) return spec;
  const pos = spec.position ?? { x: 0, y: 0, z: 0 };
  const rot = spec.orientation ?? { x: 0, y: 0, z: 0, w: 1 };
  const transform = new IwerXRRigidTransform(
    { x: pos.x, y: pos.y, z: pos.z, w: 1 },
    { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
  );
  const polygon = spec.polygon
    ? spec.polygon.map((pt) => new DOMPointReadOnly(pt.x, pt.y, pt.z))
    : buildPolygonRect(spec.width ?? 1.2, spec.depth ?? 0.8);
  return new NativePlane(transform, polygon, toSemanticLabel(spec.semanticLabel));
}

function toNativeMesh(spec: NativeMesh | IwerMeshSpec): NativeMesh {
  if (spec instanceof NativeMesh) return spec;
  const pos = spec.position ?? { x: 0, y: 0, z: 0 };
  const rot = spec.orientation ?? { x: 0, y: 0, z: 0, w: 1 };
  const transform = new IwerXRRigidTransform(
    { x: pos.x, y: pos.y, z: pos.z, w: 1 },
    { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
  );
  const vertices =
    spec.vertices instanceof Float32Array ? spec.vertices : new Float32Array(spec.vertices);
  const indices =
    spec.indices instanceof Uint32Array ? spec.indices : new Uint32Array(spec.indices);
  return new NativeMesh(transform, vertices, indices, toSemanticLabel(spec.semanticLabel));
}

function createDefaultPlanes(): NativePlane[] {
  return [
    toNativePlane({
      position: { x: 0, y: 0, z: 0 },
      width: 4.5,
      depth: 4.5,
      semanticLabel: XRSemanticLabels.Floor,
    }),
    toNativePlane({
      position: { x: 0, y: 0.75, z: -0.55 },
      width: 1.2,
      depth: 0.8,
      semanticLabel: XRSemanticLabels.Table,
    }),
    toNativePlane({
      position: { x: 0, y: 1.4, z: -2.2 },
      orientation: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
      width: 4.5,
      depth: 2.8,
      semanticLabel: XRSemanticLabels.Wall,
    }),
  ];
}

function createDefaultMeshes(): NativeMesh[] {
  return [
    toNativeMesh({
      position: { x: 0, y: 0.75, z: -0.55 },
      vertices: new Float32Array([-0.6, 0, -0.4, 0.6, 0, -0.4, 0.6, 0, 0.4, -0.6, 0, 0.4]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      semanticLabel: XRSemanticLabels.Table,
    }),
  ];
}

class TableWarSyntheticEnvironment implements SemModule {
  readonly version = 'table-war-iwer-sem-1';
  readonly environmentCanvas = document.createElement('canvas');
  readonly trackedPlanes = new Set<NativePlane>();
  readonly trackedMeshes = new Set<NativeMesh>();
  planesVisible = true;
  boundingBoxesVisible = false;
  meshesVisible = true;

  constructor(_xrDevice: IwerXRDevice) {
    for (const plane of createDefaultPlanes()) {
      this.trackedPlanes.add(plane);
    }
    for (const mesh of createDefaultMeshes()) {
      this.trackedMeshes.add(mesh);
    }
  }

  render(_time: number): void {}
  loadEnvironment(_json: unknown): void {}
  async loadDefaultEnvironment(_envId: string): Promise<void> {}

  deleteAll(): void {
    this.trackedPlanes.clear();
    this.trackedMeshes.clear();
  }

  computeHitTestResults(rayMatrix: RayMatrix): HitTestResultMatrices {
    const m = rayMatrix as ArrayLike<number>;
    const ox = m[12] ?? 0;
    const oy = m[13] ?? 0;
    const oz = m[14] ?? 0;
    // WebXR ray forward is -Z column of the transform matrix.
    const dx = -(m[8] ?? 0);
    const dy = -(m[9] ?? 0);
    const dz = -(m[10] ?? 1);
    if (Math.abs(dy) < 1e-5) return [];

    const orderedHits: Array<{ t: number; matrix: HitTestResultMatrices[number] }> = [];
    for (const plane of this.trackedPlanes) {
      const q = plane.transform.orientation;
      const normalY = 1 - 2 * (q.x * q.x + q.z * q.z);
      if (Math.abs(normalY) < Math.SQRT1_2) continue;
      const py = plane.transform.position.y;
      const t = (py - oy) / dy;
      if (t <= 0) continue;
      const hx = ox + dx * t;
      const hz = oz + dz * t;
      const px = plane.transform.position.x;
      const pz = plane.transform.position.z;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;
      for (const pt of plane.polygon) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.z < minZ) minZ = pt.z;
        if (pt.z > maxZ) maxZ = pt.z;
      }
      if (hx >= px + minX && hx <= px + maxX && hz >= pz + minZ && hz <= pz + maxZ) {
        orderedHits.push({
          t,
          matrix: new Float32Array([
            1,
            0,
            0,
            0,
            0,
            1,
            0,
            0,
            0,
            0,
            1,
            0,
            hx,
            py,
            hz,
            1,
          ]) as unknown as HitTestResultMatrices[number],
        });
      }
    }
    orderedHits.sort((a, b) => a.t - b.t);
    return orderedHits.map((entry) => entry.matrix);
  }

  computeDepthBuffer(
    _viewMatrix: RayMatrix,
    _projectionMatrix: RayMatrix,
    _width: number,
    _height: number,
    _depthNear: number,
    _depthFar: number,
  ): DepthData {
    return null;
  }
}

function removePersistedIwerAnchor(uuid: string): void {
  try {
    const raw = localStorage.getItem(IWER_PERSISTENT_ANCHORS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && uuid in parsed) {
      delete parsed[uuid];
      localStorage.setItem(IWER_PERSISTENT_ANCHORS_STORAGE_KEY, JSON.stringify(parsed));
    }
  } catch {
    // Ignore storage cleanup errors in restricted contexts.
  }
}

function installTableWarIwer(): TableWarIwerApi {
  if (window.__TABLE_WAR_IWER_API__) {
    return window.__TABLE_WAR_IWER_API__;
  }

  const supportedFeatures = Array.from(
    new Set<WebXRFeature>([...metaQuest3.supportedFeatures, ...REQUIRED_EMULATED_FEATURES]),
  );

  const xrDevice = new XRDevice(
    {
      ...metaQuest3,
      supportedFeatures,
    },
    { stereoEnabled: true },
  );

  xrDevice.installSEM(TableWarSyntheticEnvironment);
  xrDevice.installRuntime({ forceInstall: true });
  xrDevice.primaryInputMode = 'controller';

  const xrSessionProto = (globalThis as { XRSession?: { prototype?: Partial<XRSession> } })
    .XRSession?.prototype;
  if (xrSessionProto && typeof xrSessionProto.deletePersistentAnchor === 'function') {
    const rawDeletePersistentAnchor = xrSessionProto.deletePersistentAnchor;
    xrSessionProto.deletePersistentAnchor = async function (uuid: string) {
      removePersistedIwerAnchor(uuid);
      return rawDeletePersistentAnchor.call(this, uuid);
    };
  }

  const layerMetrics: IwerLayerMetrics = {
    framebufferScales: [],
    foveationWrites: [],
  };
  const sessionRequests: IwerSessionRequestRecord[] = [];
  let activeSession: XRSession | null = null;
  let activeSessionEnded = false;

  const xrSystem = navigator.xr;
  if (xrSystem) {
    const rawRequestSession = xrSystem.requestSession.bind(xrSystem);
    xrSystem.requestSession = async (mode: XRSessionMode, init?: XRSessionInit) => {
      sessionRequests.push({
        mode,
        optionalFeatures: Array.isArray(init?.optionalFeatures) ? [...init.optionalFeatures] : [],
        requiredFeatures: Array.isArray(init?.requiredFeatures) ? [...init.requiredFeatures] : [],
        hasDepthSensing: Boolean(init?.depthSensing),
      });
      const session = await rawRequestSession(mode, init);
      activeSession = session;
      activeSessionEnded = false;
      session.addEventListener(
        'end',
        () => {
          if (activeSession === session) {
            activeSessionEnded = true;
            activeSession = null;
          }
        },
        { once: true },
      );
      return session;
    };
  }

  const xrGlobals = globalThis as unknown as {
    XRWebGLLayer: typeof IwerXRWebGLLayer;
    XRWebGLBinding?: typeof XRWebGLBinding;
  };

  const BaseLayer = xrGlobals.XRWebGLLayer;
  class RecordingXRWebGLLayer extends BaseLayer {
    #foveation = 0;

    constructor(
      session: IwerXRSession,
      context: WebGLRenderingContext | WebGL2RenderingContext,
      layerInit?: XRWebGLLayerInit,
    ) {
      super(session, context, layerInit);
      const scale =
        typeof layerInit?.framebufferScaleFactor === 'number' &&
        Number.isFinite(layerInit.framebufferScaleFactor)
          ? layerInit.framebufferScaleFactor
          : 1;
      layerMetrics.framebufferScales.push(scale);
    }

    // Three.js writes `fixedFoveation` only when the getter returns a defined value;
    // IWER's non-host XRWebGLLayer leaves it undefined, so define a getter/setter here.
    override get fixedFoveation(): number {
      return this.#foveation;
    }

    override set fixedFoveation(value: number | undefined) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        this.#foveation = value;
        layerMetrics.foveationWrites.push(value);
      }
    }
  }
  xrGlobals.XRWebGLLayer = RecordingXRWebGLLayer as unknown as typeof IwerXRWebGLLayer;

  type ProjectionBindingPrototype = {
    createProjectionLayer?: (init?: XRProjectionLayerInit) => XRProjectionLayer;
  };
  const bindingProto = xrGlobals.XRWebGLBinding?.prototype as
    | ProjectionBindingPrototype
    | undefined;
  if (bindingProto && typeof bindingProto.createProjectionLayer === 'function') {
    const rawCreateProjectionLayer = bindingProto.createProjectionLayer;
    bindingProto.createProjectionLayer = function (init: XRProjectionLayerInit = {}) {
      const scale =
        typeof init?.scaleFactor === 'number' && Number.isFinite(init.scaleFactor)
          ? init.scaleFactor
          : 1;
      layerMetrics.framebufferScales.push(scale);
      const layer = rawCreateProjectionLayer.call(this, init);
      const mutableLayer = layer as unknown as { fixedFoveation?: number };
      if (mutableLayer && mutableLayer.fixedFoveation === undefined) {
        let current = 0;
        Object.defineProperty(mutableLayer, 'fixedFoveation', {
          configurable: true,
          get() {
            return current;
          },
          set(value: number) {
            if (typeof value === 'number' && Number.isFinite(value)) {
              current = value;
              layerMetrics.foveationWrites.push(value);
            }
          },
        });
      }
      return layer;
    };
  }

  const api: TableWarIwerApi = {
    xrDevice,
    layerMetrics,
    sessionRequests,
    get activeSession() {
      return xrDevice.activeSession ?? activeSession;
    },
    frames(count = 2): Promise<number> {
      return new Promise((resolve) => {
        const session =
          (xrDevice.activeSession as unknown as XRSession | undefined) ?? activeSession;
        if (!session || activeSessionEnded) {
          resolve(0);
          return;
        }
        const total = Math.max(1, Math.floor(count));
        let remaining = total;
        let completed = 0;
        let settled = false;
        const finish = (value: number): void => {
          if (settled) return;
          settled = true;
          session.removeEventListener('end', onEnd);
          resolve(value);
        };
        const onEnd = (): void => {
          finish(completed);
        };
        session.addEventListener('end', onEnd, { once: true });
        const step = (): void => {
          if (settled) return;
          completed += 1;
          remaining -= 1;
          if (remaining <= 0) {
            finish(completed);
          } else {
            session.requestAnimationFrame(step);
          }
        };
        session.requestAnimationFrame(step);
      });
    },
    setHeadPose(position, quaternion) {
      xrDevice.position.set(position.x, position.y, position.z);
      if (quaternion) {
        xrDevice.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
      }
      xrDevice.notifyStateChange();
    },
    setHandPose(options) {
      const handInput = xrDevice.hands[options.hand];
      if (!handInput) {
        throw new Error(`Unknown IWER hand: ${options.hand}`);
      }
      if (options.setPrimaryInputMode !== false) {
        xrDevice.primaryInputMode = 'hand';
      }
      handInput.connected = options.connected ?? true;
      if (options.position) {
        handInput.position.set(options.position.x, options.position.y, options.position.z);
      }
      if (options.quaternion) {
        handInput.quaternion.set(
          options.quaternion.x,
          options.quaternion.y,
          options.quaternion.z,
          options.quaternion.w,
        );
      }
      if (options.poseId) {
        const resolvedPoseId = HAND_POSE_ALIASES[options.poseId] ?? options.poseId;
        handInput.clearFingerPoses();
        handInput.poseId = resolvedPoseId;
        if (options.pinchValue === undefined) {
          handInput.updatePinchValue(options.poseId === 'pinch' ? 1 : 0);
        }
      }
      if (options.fingerPoses) {
        for (const [finger, blend] of Object.entries(options.fingerPoses)) {
          if (blend) {
            handInput.setFingerPose(
              finger as XRHandFinger,
              blend.poseId,
              blend.weight !== undefined ? blend.weight : 1,
            );
          }
        }
      }
      if (options.triggerCurl !== undefined) {
        const clampedCurl = Math.min(1, Math.max(0, options.triggerCurl));
        if (clampedCurl > 0) {
          handInput.setFingerPose('index', 'fist', clampedCurl);
        } else {
          handInput.clearFingerPoses('index');
        }
      }
      if (options.pinchValue !== undefined) {
        handInput.updatePinchValue(options.pinchValue);
      }
      handInput.updateHandPose();
      xrDevice.notifyStateChange();
    },
    setHandTrackingEnabled(enabled) {
      if (enabled) {
        if (xrDevice.hands.left) xrDevice.hands.left.connected = true;
        if (xrDevice.hands.right) xrDevice.hands.right.connected = true;
        xrDevice.primaryInputMode = 'hand';
      } else {
        if (xrDevice.hands.left) xrDevice.hands.left.connected = false;
        if (xrDevice.hands.right) xrDevice.hands.right.connected = false;
        if (xrDevice.controllers.left) xrDevice.controllers.left.connected = true;
        if (xrDevice.controllers.right) xrDevice.controllers.right.connected = true;
        xrDevice.primaryInputMode = 'controller';
      }
      xrDevice.notifyStateChange();
    },
    setControllerState(options) {
      const controller = xrDevice.controllers[options.hand];
      if (!controller) {
        throw new Error(`Unknown IWER controller: ${options.hand}`);
      }
      if (options.setPrimaryInputMode !== false) {
        xrDevice.primaryInputMode = 'controller';
      }
      controller.connected = options.connected ?? true;
      if (options.position) {
        controller.position.set(options.position.x, options.position.y, options.position.z);
      }
      if (options.quaternion) {
        controller.quaternion.set(
          options.quaternion.x,
          options.quaternion.y,
          options.quaternion.z,
          options.quaternion.w,
        );
      }
      if (options.buttons) {
        for (const [id, value] of Object.entries(options.buttons)) {
          controller.updateButtonValue(id, value);
        }
      }
      if (options.axes) {
        for (const [id, axis] of Object.entries(options.axes)) {
          controller.updateAxes(id, axis.x, axis.y);
        }
      }
      xrDevice.notifyStateChange();
    },
    setPlanes(planes) {
      const sem = xrDevice.sem;
      if (!sem) {
        throw new Error('IWER SEM is not installed');
      }
      sem.trackedPlanes.clear();
      for (const spec of planes) {
        sem.trackedPlanes.add(toNativePlane(spec));
      }
    },
    setMeshes(meshes) {
      const sem = xrDevice.sem;
      if (!sem) {
        throw new Error('IWER SEM is not installed');
      }
      sem.trackedMeshes.clear();
      for (const spec of meshes) {
        sem.trackedMeshes.add(toNativeMesh(spec));
      }
    },
    clearPersistentAnchors() {
      try {
        localStorage.removeItem(IWER_PERSISTENT_ANCHORS_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    },
    resetMetrics() {
      layerMetrics.framebufferScales.length = 0;
      layerMetrics.foveationWrites.length = 0;
      sessionRequests.length = 0;
    },
  };

  window.__TABLE_WAR_IWER_API__ = api;
  return api;
}

installTableWarIwer();
