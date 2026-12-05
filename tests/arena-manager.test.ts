import type { AnchorStorage, DepthSource } from '@par/xr-workspace';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeNearestArenaEdgeDistanceXZ,
  createArenaManager,
  DEFAULT_VR_ARENA_DEPTH,
  DEFAULT_VR_ARENA_ELEVATION,
  DEFAULT_VR_ARENA_WIDTH,
} from '../src/mr/arena-manager.ts';
import { createArenaOcclusion, SHADOW_CATCHER_OPACITY } from '../src/mr/occlusion.ts';

class FakeRigidTransform {
  readonly position: DOMPointReadOnly;
  readonly orientation: DOMPointReadOnly;
  readonly matrix: Float32Array;

  constructor(pos: DOMPointInit = {}, ori: DOMPointInit = {}) {
    const x = pos.x ?? 0;
    const y = pos.y ?? 0;
    const z = pos.z ?? 0;
    const qx = ori.x ?? 0;
    const qy = ori.y ?? 0;
    const qz = ori.z ?? 0;
    const qw = ori.w ?? 1;
    this.position = { x, y, z, w: 1 } as DOMPointReadOnly;
    this.orientation = { x: qx, y: qy, z: qz, w: qw } as DOMPointReadOnly;
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion(qx, qy, qz, qw),
      new THREE.Vector3(1, 1, 1),
    );
    this.matrix = new Float32Array(mat.elements);
  }
}

class FakeAnchor {
  readonly anchorSpace = {} as XRSpace;
  readonly delete = vi.fn();
  readonly uuid: string | null;
  requestPersistentHandle?: () => Promise<string>;

  constructor(uuid: string | null = null) {
    this.uuid = uuid;
    if (uuid) {
      this.requestPersistentHandle = vi.fn(async () => uuid);
    }
  }
}

function makeMemoryAnchorStorage(initial: string[] = []): AnchorStorage & { uuids: string[] } {
  let saved = [...initial];
  return {
    get uuids() {
      return saved;
    },
    load: vi.fn(() => [...saved]),
    save: vi.fn((uuids: string[]) => {
      saved = [...uuids];
    }),
  };
}

function makePlane(options: {
  semanticLabel?: string;
  orientation?: XRPlaneOrientation;
  width: number;
  depth: number;
  lastChangedTime?: number;
}): XRPlane {
  const hw = options.width * 0.5;
  const hd = options.depth * 0.5;
  return {
    planeSpace: {} as XRSpace,
    orientation: options.orientation ?? 'horizontal',
    semanticLabel: options.semanticLabel,
    lastChangedTime: options.lastChangedTime ?? 1,
    polygon: [
      { x: -hw, y: 0, z: -hd, w: 1 },
      { x: hw, y: 0, z: -hd, w: 1 },
      { x: hw, y: 0, z: hd, w: 1 },
      { x: -hw, y: 0, z: hd, w: 1 },
    ] as unknown as DOMPointReadOnly[],
  } as unknown as XRPlane;
}

function makeRoomMesh(options: {
  semanticLabel?: string;
  vertices: number[];
  indices: number[];
  lastChangedTime?: number;
}): XRMesh {
  return {
    meshSpace: {} as XRSpace,
    semanticLabel: options.semanticLabel ?? 'global-mesh',
    vertices: new Float32Array(options.vertices),
    indices: new Uint32Array(options.indices),
    lastChangedTime: options.lastChangedTime ?? 1,
  } as unknown as XRMesh;
}

function makeFakeSession(
  options: {
    enabledFeatures?: string[];
    persistentAnchors?: string[];
    poseByAnchorUuid?: Map<string, THREE.Matrix4>;
    anchorSpacePoses?: Map<XRSpace, THREE.Matrix4>;
    depthUsage?: XRDepthUsage;
    depthDataFormat?: XRDepthDataFormat;
  } = {},
) {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const createdAnchors = new Map<string, FakeAnchor>();
  let nextAnchorCounter = 1;

  const session = {
    enabledFeatures: options.enabledFeatures ?? [
      'local-floor',
      'plane-detection',
      'mesh-detection',
      'hit-test',
      'anchors',
    ],
    persistentAnchors: options.persistentAnchors ?? [],
    depthUsage: options.depthUsage ?? 'cpu-optimized',
    depthDataFormat: options.depthDataFormat ?? 'float32',
    requestReferenceSpace: vi.fn(async () => ({}) as XRReferenceSpace),
    requestHitTestSource: vi.fn(async () => ({ cancel: vi.fn() }) as unknown as XRHitTestSource),
    restorePersistentAnchor: vi.fn(async (uuid: string) => {
      if (!session.persistentAnchors.includes(uuid)) {
        throw new DOMException(`Unknown anchor ${uuid}`, 'InvalidStateError');
      }
      const anchor = new FakeAnchor(uuid);
      createdAnchors.set(uuid, anchor);
      const savedMat = options.poseByAnchorUuid?.get(uuid);
      if (savedMat && options.anchorSpacePoses) {
        options.anchorSpacePoses.set(anchor.anchorSpace, savedMat.clone());
      }
      return anchor as unknown as XRAnchor;
    }),
    deletePersistentAnchor: vi.fn(async (uuid: string) => {
      session.persistentAnchors = session.persistentAnchors.filter((u) => u !== uuid);
      createdAnchors.delete(uuid);
    }),
    addEventListener: vi.fn((type: string, cb: (event: Event) => void) => {
      let bucket = listeners.get(type);
      if (!bucket) {
        bucket = new Set();
        listeners.set(type, bucket);
      }
      bucket.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (event: Event) => void) => {
      listeners.get(type)?.delete(cb);
    }),
    allocateNewAnchorUuid: () => {
      const uuid = `anchor-uuid-${nextAnchorCounter++}`;
      session.persistentAnchors = [...session.persistentAnchors, uuid];
      return uuid;
    },
    createdAnchors,
  };

  return session as unknown as XRSession & {
    persistentAnchors: string[];
    restorePersistentAnchor: ReturnType<typeof vi.fn>;
    deletePersistentAnchor: ReturnType<typeof vi.fn>;
    allocateNewAnchorUuid: () => string;
    createdAnchors: Map<string, FakeAnchor>;
  };
}

function makeFakeFrame(options: {
  session: ReturnType<typeof makeFakeSession>;
  planes?: XRPlane[];
  meshes?: XRMesh[];
  poses?: Map<XRSpace, THREE.Matrix4>;
  viewerPoseMatrix?: THREE.Matrix4;
  hitTestResults?: XRHitTestResult[];
  depthByView?: (view: XRView) => XRCPUDepthInformation | null;
  views?: XRView[] | null;
  supportAnchors?: boolean;
}) {
  const poses = options.poses ?? new Map<XRSpace, THREE.Matrix4>();
  const trackedAnchors = new Set<XRAnchor>();

  const frame = {
    session: options.session,
    detectedPlanes: options.planes !== undefined ? new Set(options.planes) : undefined,
    detectedMeshes: options.meshes !== undefined ? new Set(options.meshes) : undefined,
    trackedAnchors,
    getPose: vi.fn((space: XRSpace) => {
      const mat = poses.get(space);
      if (!mat) return undefined;
      return {
        transform: { matrix: new Float32Array(mat.elements) },
      } as unknown as XRPose;
    }),
    getHitTestResults: vi.fn(() => options.hitTestResults ?? []),
    getHitTestResultsForTransientInput: vi.fn(() => []),
    getViewerPose: vi.fn(() => {
      const views =
        options.views === null
          ? undefined
          : (options.views ?? ([{ eye: 'left' }, { eye: 'right' }] as unknown as XRView[]));
      if (!views && !options.viewerPoseMatrix) return null;
      const mat = options.viewerPoseMatrix ?? new THREE.Matrix4().makeTranslation(0, 1.5, 0);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      mat.decompose(pos, quat, scl);
      return {
        transform: {
          position: { x: pos.x, y: pos.y, z: pos.z, w: 1 },
          orientation: { x: quat.x, y: quat.y, z: quat.z, w: quat.w },
          matrix: new Float32Array(mat.elements),
        },
        views: views ?? [],
      } as unknown as XRViewerPose;
    }),
    getDepthInformation: options.depthByView ? vi.fn(options.depthByView) : undefined,
    createAnchor:
      options.supportAnchors === false
        ? undefined
        : vi.fn(async (transform: FakeRigidTransform) => {
            const uuid = options.session.allocateNewAnchorUuid();
            const anchor = new FakeAnchor(uuid);
            const mat = new THREE.Matrix4().fromArray(transform.matrix);
            poses.set(anchor.anchorSpace, mat);
            trackedAnchors.add(anchor as unknown as XRAnchor);
            options.session.createdAnchors.set(uuid, anchor);
            return anchor as unknown as XRAnchor;
          }),
  };

  return frame as unknown as XRFrame & {
    trackedAnchors: Set<XRAnchor>;
    createAnchor?: ReturnType<typeof vi.fn>;
  };
}

function makeMockRenderer() {
  const cameras = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
  const threeDepthMesh = new THREE.Mesh();
  const renderer = {
    xr: {
      isPresenting: true,
      getCamera: () => ({ cameras }),
      getDepthSensingMesh: vi.fn(() => threeDepthMesh),
      getBinding: vi.fn(() => {
        throw new ReferenceError('XRWebGLBinding unavailable in happy-dom');
      }),
    },
  } as unknown as THREE.WebGLRenderer;
  return { renderer, cameras, threeDepthMesh };
}

function makeCpuDepthInfo(values: number[], width = 2, height = 2): XRCPUDepthInformation {
  const data = new Float32Array(values);
  return {
    width,
    height,
    data: data.buffer,
    rawValueToMeters: 1,
    normDepthBufferFromNormView: { matrix: new Float32Array(new THREE.Matrix4().elements) },
  } as unknown as XRCPUDepthInformation;
}

describe('P1-T5 ArenaManager & ArenaOcclusion', () => {
  const referenceSpace = {} as XRReferenceSpace;

  beforeEach(() => {
    vi.stubGlobal('XRRigidTransform', FakeRigidTransform);
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('classifies elevated MR tables with 4 outward climb edges vs floor surfaces with []', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);

    const floorPlane = makePlane({ semanticLabel: 'floor', width: 3.0, depth: 3.0 });
    const tablePlane = makePlane({ semanticLabel: 'table', width: 1.2, depth: 0.8 });

    const poses = new Map<XRSpace, THREE.Matrix4>([
      [floorPlane.planeSpace, new THREE.Matrix4().makeTranslation(0, 0, 0)],
      [tablePlane.planeSpace, new THREE.Matrix4().makeTranslation(0.2, 0.78, -0.9)],
    ]);

    const session = makeFakeSession();
    const frame = makeFakeFrame({ session, planes: [floorPlane, tablePlane], poses });

    await manager.enterMode('mr', session);
    manager.update(frame, referenceSpace, 1 / 72);

    expect(manager.roomScanStatus).toBe('available');
    expect(manager.state).toBe('scanning');
    expect(manager.previewGroup.visible).toBe(true);

    const candidates = manager.getCandidateSurfaces();
    expect(candidates).toHaveLength(2);

    // Table candidate ranks ahead of floor
    const tableCandidate = candidates[0];
    const floorCandidate = candidates[1];

    expect(tableCandidate.spec.surfaceKind).toBe('table');
    expect(tableCandidate.spec.elevated).toBe(true);
    expect(tableCandidate.spec.elevationAboveFloor).toBeCloseTo(0.78, 5);
    expect(tableCandidate.spec.climbEdges).toHaveLength(4);
    for (const edge of tableCandidate.spec.climbEdges) {
      expect(edge.outwardNormal.y).toBe(0);
      expect(edge.outwardNormal.length()).toBeCloseTo(1, 5);
      const midX = (edge.start.x + edge.end.x) * 0.5;
      const midZ = (edge.start.z + edge.end.z) * 0.5;
      // Normal points strictly outward from table center
      expect(midX * edge.outwardNormal.x + midZ * edge.outwardNormal.z).toBeGreaterThan(0);
    }

    expect(floorCandidate.spec.surfaceKind).toBe('floor');
    expect(floorCandidate.spec.elevated).toBe(false);
    expect(floorCandidate.spec.climbEdges).toEqual([]);

    // Confirm floor placement explicitly
    const lockedFloor = await manager.confirmPlacement(frame, referenceSpace, floorCandidate);
    expect(lockedFloor?.surfaceKind).toBe('floor');
    expect(lockedFloor?.elevated).toBe(false);
    expect(lockedFloor?.climbEdges).toEqual([]);
    expect(manager.state).toBe('placed');
    expect(manager.previewGroup.visible).toBe(false);

    // Steady-state update keeps candidates stable with zero rebuilds
    const beforeRef = manager.getCandidateSurfaces()[0];
    manager.update(frame, referenceSpace, 1 / 72);
    expect(manager.getCandidateSurfaces()[0]).toBe(beforeRef);

    manager.dispose();
  });

  it('persists spatial anchors on placement, restores them in returning sessions, and forgets on repositionBase()', async () => {
    const anchorStorage = makeMemoryAnchorStorage();
    const poseByAnchorUuid = new Map<string, THREE.Matrix4>();

    // Session 1: scan table, confirm placement, save persistent anchor
    const scene1 = new THREE.Scene();
    const manager1 = createArenaManager(scene1, { anchorStorage });
    const tablePlane = makePlane({ semanticLabel: 'table', width: 1.3, depth: 0.9 });
    const tableMatrix = new THREE.Matrix4().makeRotationY(0.35).setPosition(0.4, 0.82, -1.1);
    const poses1 = new Map<XRSpace, THREE.Matrix4>([[tablePlane.planeSpace, tableMatrix]]);
    const session1 = makeFakeSession();
    const frame1 = makeFakeFrame({ session: session1, planes: [tablePlane], poses: poses1 });

    await manager1.enterMode('mr', session1);
    manager1.update(frame1, referenceSpace, 1 / 72);

    const lockedSpec = await manager1.confirmPlacement(frame1, referenceSpace);
    expect(lockedSpec).not.toBeNull();
    expect(manager1.state).toBe('placed');
    expect(manager1.anchorUuid).toBe('anchor-uuid-1');
    expect(anchorStorage.uuids).toEqual(['anchor-uuid-1']);
    poseByAnchorUuid.set('anchor-uuid-1', tableMatrix.clone());
    manager1.dispose();

    // Session 2: returning session restores Keep pose automatically from storage
    const scene2 = new THREE.Scene();
    const manager2 = createArenaManager(scene2, { anchorStorage });
    const poses2 = new Map<XRSpace, THREE.Matrix4>();
    const session2 = makeFakeSession({
      persistentAnchors: ['anchor-uuid-1'],
      poseByAnchorUuid,
      anchorSpacePoses: poses2,
    });

    await manager2.enterMode('mr', session2);
    expect(session2.restorePersistentAnchor).toHaveBeenCalledWith('anchor-uuid-1');
    expect(manager2.state).toBe('placed');
    expect(manager2.anchorUuid).toBe('anchor-uuid-1');

    const restoredAnchor = session2.createdAnchors.get('anchor-uuid-1');
    expect(restoredAnchor).toBeDefined();

    const frame2 = makeFakeFrame({ session: session2, planes: [], poses: poses2 });
    if (restoredAnchor) {
      frame2.trackedAnchors.add(restoredAnchor as unknown as XRAnchor);
    }
    manager2.update(frame2, referenceSpace, 1 / 72);

    expect(manager2.root.position.x).toBeCloseTo(0.4, 4);
    expect(manager2.root.position.y).toBeCloseTo(0.82, 4);
    expect(manager2.root.position.z).toBeCloseTo(-1.1, 4);
    expect(manager2.spec?.elevated).toBe(true);

    // Reposition detaches and forgets persistent anchor + stored UUID
    const detachSpy = vi.spyOn(manager2.anchors, 'detach');
    await manager2.repositionBase();

    expect(detachSpy).toHaveBeenCalledWith(manager2.root, { forget: true });
    expect(session2.deletePersistentAnchor).toHaveBeenCalledWith('anchor-uuid-1');
    expect(anchorStorage.uuids).toEqual([]);
    expect(manager2.anchorUuid).toBeNull();
    expect(manager2.spec).toBeNull();
    expect(manager2.state).toBe('repositioning');
    expect(manager2.previewGroup.visible).toBe(true);

    manager2.dispose();
  });

  it('activates VR dark_fantasy_hall and enforces seated tableDistanceCm [35..85] & tableHeightOffsetCm [-25..+25] without mutating child coordinates', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);
    const viewerPosition = new THREE.Vector3(0.3, 1.45, 0.2);
    const viewerYaw = Math.PI / 6;

    await manager.enterMode('vr', null, { position: viewerPosition, yaw: viewerYaw });

    expect(manager.mode).toBe('vr');
    expect(manager.state).toBe('placed');
    expect(manager.vrWorldGroup.children.length).toBeGreaterThan(0);
    expect(manager.spec).not.toBeNull();
    const vrSpec = manager.spec;
    if (!vrSpec) throw new Error('Expected VR arena spec');
    expect(vrSpec.surfaceKind).toBe('virtual');
    expect(vrSpec.width).toBe(DEFAULT_VR_ARENA_WIDTH);
    expect(vrSpec.depth).toBe(DEFAULT_VR_ARENA_DEPTH);
    expect(vrSpec.elevationAboveFloor).toBe(DEFAULT_VR_ARENA_ELEVATION);

    // Mount a Keep child at fixed arena-local coordinates
    const keepGroup = new THREE.Group();
    keepGroup.position.set(0.12, 0.05, -0.08);
    manager.root.add(keepGroup);

    // Default spawn distance = 55 cm (0.55 m)
    const defaultEdgeDist = computeNearestArenaEdgeDistanceXZ(
      vrSpec,
      manager.root.matrixWorld,
      viewerPosition,
    );
    expect(defaultEdgeDist).toBeCloseTo(0.55, 4);

    // Clamp below min: 10 cm -> 35 cm (0.35 m), -60 cm -> -25 cm (-0.25 m)
    manager.applySeatedSettings(
      { seatedMode: true, tableDistanceCm: 10, tableHeightOffsetCm: -60 },
      viewerPosition,
      viewerYaw,
    );
    expect(manager.seatedSettings.tableDistanceCm).toBe(35);
    expect(manager.seatedSettings.tableHeightOffsetCm).toBe(-25);
    expect(manager.root.position.y).toBeCloseTo(DEFAULT_VR_ARENA_ELEVATION - 0.25, 4);
    expect(
      computeNearestArenaEdgeDistanceXZ(vrSpec, manager.root.matrixWorld, viewerPosition),
    ).toBeCloseTo(0.35, 4);
    // Child local coordinates remain completely untouched
    expect(keepGroup.position.toArray()).toEqual([0.12, 0.05, -0.08]);

    // Clamp above max: 140 cm -> 85 cm (0.85 m), +90 cm -> +25 cm (+0.25 m)
    manager.applySeatedSettings(
      { seatedMode: true, tableDistanceCm: 140, tableHeightOffsetCm: 90 },
      viewerPosition,
      viewerYaw,
    );
    expect(manager.seatedSettings.tableDistanceCm).toBe(85);
    expect(manager.seatedSettings.tableHeightOffsetCm).toBe(25);
    expect(manager.root.position.y).toBeCloseTo(DEFAULT_VR_ARENA_ELEVATION + 0.25, 4);
    expect(
      computeNearestArenaEdgeDistanceXZ(vrSpec, manager.root.matrixWorld, viewerPosition),
    ).toBeCloseTo(0.85, 4);
    expect(keepGroup.position.toArray()).toEqual([0.12, 0.05, -0.08]);

    // VR update animates environment cleanly without throwing
    manager.update(null, null, 0.016);
    manager.dispose();
  });

  it('distinguishes unavailable vs empty MR room scan and provides a virtual movable table fallback', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);

    // Unavailable spatial features (neither plane-detection nor mesh-detection)
    const unavailableSession = makeFakeSession({
      enabledFeatures: ['local-floor', 'hand-tracking'],
    });
    const unavailableFrame = makeFakeFrame({ session: unavailableSession });

    await manager.enterMode('mr', unavailableSession);
    manager.update(unavailableFrame, referenceSpace, 1 / 72);
    expect(manager.roomScanStatus).toBe('unavailable');
    expect(manager.getCandidateSurfaces()).toEqual([]);

    // Empty Quest Room Setup (feature granted, zero scanned planes/meshes)
    const emptySession = makeFakeSession({
      enabledFeatures: ['local-floor', 'plane-detection', 'mesh-detection'],
    });
    const emptyFrame = makeFakeFrame({
      session: emptySession,
      planes: [],
      meshes: [],
    });

    await manager.enterMode('mr', emptySession);
    manager.update(emptyFrame, referenceSpace, 1 / 72);
    expect(manager.roomScanStatus).toBe('empty');
    expect(manager.getCandidateSurfaces()).toEqual([]);
    // VR world must be unmounted in MR passthrough
    expect(manager.vrWorldGroup.children).toHaveLength(0);

    // Virtual fallback creates a movable table in front of viewer pose
    const viewerPos = new THREE.Vector3(0, 1.5, 0);
    const fallbackSpec = manager.placeVirtualFallback({ position: viewerPos, yaw: 0 });
    expect(fallbackSpec.surfaceKind).toBe('virtual');
    expect(fallbackSpec.elevated).toBe(true);
    expect(fallbackSpec.climbEdges).toHaveLength(4);
    expect(manager.state).toBe('placed');
    expect(manager.previewGroup.visible).toBe(false);
    expect(
      computeNearestArenaEdgeDistanceXZ(fallbackSpec, manager.root.matrixWorld, viewerPos),
    ).toBeCloseTo(0.55, 4);

    // Virtual fallback remains movable via seated distance/height settings
    manager.applySeatedSettings(
      { seatedMode: true, tableDistanceCm: 40, tableHeightOffsetCm: 15 },
      viewerPos,
      0,
    );
    expect(
      computeNearestArenaEdgeDistanceXZ(fallbackSpec, manager.root.matrixWorld, viewerPos),
    ).toBeCloseTo(0.4, 4);
    expect(manager.root.position.y).toBeCloseTo(DEFAULT_VR_ARENA_ELEVATION + 0.15, 4);

    manager.dispose();
  });

  it('switches occlusion modes (auto / mesh / off), activates room-mesh fallback, registers PortalOcclusion apertures, and sizes shadow catcher', async () => {
    const scene = new THREE.Scene();
    const arenaRoot = new THREE.Group();
    scene.add(arenaRoot);
    const { renderer, threeDepthMesh } = makeMockRenderer();
    expect(threeDepthMesh.visible).toBe(true);

    const occlusion = createArenaOcclusion(renderer, {
      mode: 'auto',
      softness: 0.025,
      arenaRoot,
      occluderParent: scene,
    });

    // Build a room scan containing a 3D mesh surface
    const roomMesh = makeRoomMesh({
      semanticLabel: 'table',
      vertices: [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5],
      indices: [0, 1, 2, 0, 2, 3],
    });
    const session = makeFakeSession({
      enabledFeatures: [
        'local-floor',
        'plane-detection',
        'mesh-detection',
        'depth-sensing',
        'anchors',
      ],
    });
    const poses = new Map<XRSpace, THREE.Matrix4>([
      [roomMesh.meshSpace, new THREE.Matrix4().makeTranslation(0, 0.75, -1)],
    ]);

    const manager = createArenaManager(scene);
    await manager.enterMode('mr', session);

    // Frame 1: depth sensing provides CPU depth -> activeDepthSource === 'cpu', mesh fallback hidden
    const depthInfo = makeCpuDepthInfo([1.2, 1.2, 1.2, 1.2]);
    const cpuFrame = makeFakeFrame({
      session,
      meshes: [roomMesh],
      poses,
      depthByView: () => depthInfo,
    });
    manager.update(cpuFrame, referenceSpace, 1 / 72);
    const source1: DepthSource | 'mesh' = occlusion.update(
      cpuFrame,
      referenceSpace,
      manager.roomScan,
    );
    expect(source1).toBe('cpu');
    expect(occlusion.activeDepthSource).toBe('cpu');
    expect(occlusion.meshOccluderGroup.visible).toBe(false);

    // Frame 2: depth sensing returns 'none' in 'auto' mode -> room-mesh depth-only fallback activates!
    const noDepthFrame = makeFakeFrame({
      session,
      meshes: [roomMesh],
      poses,
      depthByView: () => null,
    });
    const source2 = occlusion.update(noDepthFrame, referenceSpace, manager.roomScan);
    expect(source2).toBe('mesh');
    expect(occlusion.activeDepthSource).toBe('mesh');
    expect(occlusion.meshOccluderGroup.visible).toBe(true);
    expect(occlusion.meshOccluderGroup.children).toHaveLength(1);
    const occluderMesh = occlusion.meshOccluderGroup.children[0] as THREE.Mesh;
    const occluderMat = occluderMesh.material as THREE.MeshBasicMaterial;
    expect(occluderMat.colorWrite).toBe(false);
    expect(occluderMat.depthWrite).toBe(true);
    expect(occlusion.meshOccluderGroup.userData.skipArenaOcclusion).toBe(true);
    expect(occluderMesh.userData.skipArenaOcclusion).toBe(true);

    // Explicit mode switching: 'off' disables both depth & mesh occluders and suppresses Three's depth mesh
    occlusion.setMode('off');
    expect(occlusion.mode).toBe('off');
    expect(threeDepthMesh.visible).toBe(false);
    expect(occlusion.update(cpuFrame, referenceSpace, manager.roomScan)).toBe('none');
    expect(occlusion.activeDepthSource).toBe('none');
    expect(occlusion.meshOccluderGroup.visible).toBe(false);
    expect(threeDepthMesh.visible).toBe(false);

    // Explicit mode switching: 'mesh' forces room-mesh occluders and keeps Three's depth mesh hidden
    occlusion.setMode('mesh');
    expect(occlusion.mode).toBe('mesh');
    expect(threeDepthMesh.visible).toBe(false);
    expect(occlusion.update(cpuFrame, referenceSpace, manager.roomScan)).toBe('mesh');
    expect(occlusion.activeDepthSource).toBe('mesh');
    expect(occlusion.meshOccluderGroup.visible).toBe(true);
    expect(threeDepthMesh.visible).toBe(false);

    // PortalOcclusion aperture registration & removal + applyMaterial(mat) exact composition order
    const portalMouth = new THREE.Object3D();
    portalMouth.position.set(0, 0.2, -0.8);
    scene.add(portalMouth);
    const unregisterPortal = occlusion.registerPortalOpening(portalMouth, 0.35);
    expect(occlusion.getPortalOpenings()).toHaveLength(1);

    const testPropMat = new THREE.MeshStandardMaterial({ color: 0x884422 });
    const propMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), testPropMat);
    const propRoot = new THREE.Group();
    propRoot.add(propMesh);
    scene.add(propRoot);

    // maskRoot(scene) masks gameplay meshes while skipping room-mesh depth occluders
    occlusion.maskRoot(scene);
    expect(occluderMesh.material).toBe(occluderMat);
    expect(occlusion.applyMaterial(occluderMat)).toBe(occluderMat);

    const maskedMat = propMesh.material as THREE.Material;
    expect(maskedMat).not.toBe(testPropMat);
    // Re-masking is idempotent (no double-wrapping)
    occlusion.maskRoot(propRoot);
    expect(propMesh.material).toBe(maskedMat);

    // Compile shader and verify BOTH portal-occlusion and depth-occlusion hooks are present
    const fakeShader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    maskedMat.onBeforeCompile(fakeShader, renderer);
    expect(fakeShader.vertexShader).toContain('portalOcclusionWorldPosition');
    expect(fakeShader.vertexShader).toContain('depthOcclusionClip');
    expect(fakeShader.fragmentShader).toContain('occlusionDisks');
    expect(fakeShader.fragmentShader).toContain('depthOcclusionVisibility');
    expect((fakeShader.uniforms.occlusionDiskCount as { value: number }).value).toBe(1);

    unregisterPortal();
    expect(occlusion.getPortalOpenings()).toHaveLength(0);
    expect((fakeShader.uniforms.occlusionDiskCount as { value: number }).value).toBe(0);

    // Shadow-catcher sizing to locked ArenaSurfaceSpec footprint
    const tablePlane = makePlane({ semanticLabel: 'table', width: 1.5, depth: 0.9 });
    const planePoses = new Map<XRSpace, THREE.Matrix4>([
      [tablePlane.planeSpace, new THREE.Matrix4().makeTranslation(0, 0.8, -0.9)],
    ]);
    const tableFrame = makeFakeFrame({ session, planes: [tablePlane], poses: planePoses });
    manager.update(tableFrame, referenceSpace, 1 / 72);
    const placedSpec = await manager.confirmPlacement(tableFrame, referenceSpace);
    expect(placedSpec).not.toBeNull();

    occlusion.setArenaFootprint(placedSpec);
    expect(occlusion.shadowCatcher.parent).toBe(arenaRoot);
    expect(occlusion.shadowCatcher.visible).toBe(true);
    expect(occlusion.shadowCatcher.receiveShadow).toBe(true);
    expect(occlusion.shadowCatcher.material).toBeInstanceOf(THREE.ShadowMaterial);
    expect(occlusion.shadowCatcher.material.opacity).toBeCloseTo(SHADOW_CATCHER_OPACITY, 5);

    const bounds = new THREE.Box3().setFromObject(occlusion.shadowCatcher);
    const size = new THREE.Vector3();
    bounds.getSize(size);
    expect(size.x).toBeCloseTo(1.5, 4);
    expect(size.z).toBeCloseTo(0.9, 4);

    // Clearing footprint hides shadow catcher
    occlusion.setArenaFootprint(null);
    expect(occlusion.shadowCatcher.visible).toBe(false);

    // resetSession() clears depth views, hides/clears mesh occluders, clears footprint, and sets activeDepthSource = 'none'
    occlusion.setMode('auto');
    occlusion.setArenaFootprint(placedSpec);
    expect(occlusion.shadowCatcher.visible).toBe(true);
    expect(occlusion.update(noDepthFrame, referenceSpace, manager.roomScan)).toBe('mesh');
    expect(occlusion.activeDepthSource).toBe('mesh');
    expect(occlusion.meshOccluderGroup.visible).toBe(true);
    expect(occlusion.meshOccluderGroup.children).toHaveLength(1);

    const depthUpdateSpy = vi.spyOn(occlusion.depthOcclusion, 'update');
    occlusion.resetSession();
    expect(depthUpdateSpy).toHaveBeenCalled();
    expect(occlusion.activeDepthSource).toBe('none');
    expect(occlusion.meshOccluderGroup.visible).toBe(false);
    expect(occlusion.meshOccluderGroup.children).toHaveLength(0);
    expect(occlusion.shadowCatcher.visible).toBe(false);
    expect(threeDepthMesh.visible).toBe(true);
    depthUpdateSpy.mockRestore();

    // Subtrees flagged with skipArenaOcclusion skip descending into children
    const skippedGroup = new THREE.Group();
    skippedGroup.userData.skipArenaOcclusion = true;
    const unflaggedChildMat = new THREE.MeshStandardMaterial({ color: 0x336699 });
    const skippedChildMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      unflaggedChildMat,
    );
    skippedGroup.add(skippedChildMesh);
    occlusion.maskRoot(skippedGroup);
    expect(skippedChildMesh.material).toBe(unflaggedChildMat);

    occlusion.dispose();
    expect(threeDepthMesh.visible).toBe(true);

    // Initial mode 'off' or 'mesh' suppresses Three's depth mesh before the first update()
    const offPreFrameOcclusion = createArenaOcclusion(renderer, { mode: 'off' });
    expect(threeDepthMesh.visible).toBe(false);
    offPreFrameOcclusion.dispose();
    expect(threeDepthMesh.visible).toBe(true);

    const meshPreFrameOcclusion = createArenaOcclusion(renderer, { mode: 'mesh' });
    expect(threeDepthMesh.visible).toBe(false);
    meshPreFrameOcclusion.dispose();
    expect(threeDepthMesh.visible).toBe(true);

    manager.dispose();
  });

  it('restores elevated anchor pose even without cached specStorage metadata and respects MR seated toggle', async () => {
    const anchorStorage = makeMemoryAnchorStorage(['persisted-table-uuid']);
    const tableMatrix = new THREE.Matrix4().makeTranslation(0.6, 0.78, -1.4);
    const poses = new Map<XRSpace, THREE.Matrix4>();
    const session = makeFakeSession({
      persistentAnchors: ['persisted-table-uuid'],
      poseByAnchorUuid: new Map([['persisted-table-uuid', tableMatrix]]),
      anchorSpacePoses: poses,
    });

    const scene = new THREE.Scene();
    // Explicitly omit spec metadata cache (simulate fresh browser storage with only AnchorStorage)
    const manager = createArenaManager(scene, {
      anchorStorage,
      specStorage: { load: () => null, save: () => {} },
    });

    await manager.enterMode('mr', session);
    expect(manager.state).toBe('placed');

    const restoredAnchor = session.createdAnchors.get('persisted-table-uuid');
    const frame = makeFakeFrame({ session, planes: [], poses });
    if (restoredAnchor) {
      frame.trackedAnchors.add(restoredAnchor as unknown as XRAnchor);
    }
    manager.update(frame, referenceSpace, 1 / 72);

    expect(manager.root.position.x).toBeCloseTo(0.6, 4);
    expect(manager.root.position.y).toBeCloseTo(0.78, 4);
    expect(manager.root.position.z).toBeCloseTo(-1.4, 4);
    const restoredSpec = manager.spec;
    if (!restoredSpec) throw new Error('Expected restored spec');
    expect(restoredSpec.elevated).toBe(true);
    expect(restoredSpec.climbEdges).toHaveLength(4);

    // Mount child in arenaRoot and toggle MR seated mode on/off
    const wallSegment = new THREE.Object3D();
    wallSegment.position.set(-0.22, 0.04, 0.15);
    manager.root.add(wallSegment);

    const viewerPos = new THREE.Vector3(0, 1.4, 0);
    // seatedMode: false keeps Keep pinned to real physical table pose
    manager.applySeatedSettings(
      { seatedMode: false, tableDistanceCm: 35, tableHeightOffsetCm: 20 },
      viewerPos,
      0,
    );
    expect(manager.root.position.y).toBeCloseTo(0.78, 4);
    expect(manager.root.position.z).toBeCloseTo(-1.4, 4);

    // seatedMode: true shifts arena to exact 0.35 m clearance and +0.20 m height offset
    manager.applySeatedSettings(
      { seatedMode: true, tableDistanceCm: 35, tableHeightOffsetCm: 20 },
      viewerPos,
      0,
    );
    expect(manager.root.position.y).toBeCloseTo(0.98, 4);
    expect(
      computeNearestArenaEdgeDistanceXZ(restoredSpec, manager.root.matrixWorld, viewerPos),
    ).toBeCloseTo(0.35, 4);
    expect(wallSegment.position.toArray()).toEqual([-0.22, 0.04, 0.15]);

    // Toggling seatedMode back to false returns arenaRoot to physical table pose
    manager.applySeatedSettings(
      { seatedMode: false, tableDistanceCm: 35, tableHeightOffsetCm: 20 },
      viewerPos,
      0,
    );
    expect(manager.root.position.y).toBeCloseTo(0.78, 4);
    expect(manager.root.position.z).toBeCloseTo(-1.4, 4);

    manager.dispose();
  });

  it('selects the hit-tested candidate surface among multiple tables and runs steady-state updates cleanly', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);

    const tableA = makePlane({ semanticLabel: 'table', width: 1.2, depth: 0.8 });
    const tableB = makePlane({ semanticLabel: 'table', width: 1.0, depth: 0.7 });

    const matA = new THREE.Matrix4().makeTranslation(-1.2, 0.76, -1.0);
    const matB = new THREE.Matrix4().makeTranslation(1.2, 0.8, -1.0);
    const poses = new Map<XRSpace, THREE.Matrix4>([
      [tableA.planeSpace, matA],
      [tableB.planeSpace, matB],
    ]);

    const hitResult = {
      getPose: vi.fn(() => ({
        transform: {
          matrix: new Float32Array(new THREE.Matrix4().makeTranslation(1.2, 0.8, -1.0).elements),
        },
      })),
      createAnchor: vi.fn(),
    } as unknown as XRHitTestResult;

    const session = makeFakeSession();
    const frame = makeFakeFrame({
      session,
      planes: [tableA, tableB],
      poses,
      hitTestResults: [hitResult],
    });

    await manager.enterMode('mr', session);
    // Run 500 steady-state frames without mutating planes/meshes
    manager.update(frame, referenceSpace, 1 / 72);
    const initialCandidates = manager.getCandidateSurfaces();
    expect(initialCandidates).toHaveLength(2);
    const firstSpecRef = initialCandidates[0].spec;
    for (let i = 0; i < 500; i += 1) {
      manager.update(frame, referenceSpace, 1 / 72);
    }
    expect(manager.getCandidateSurfaces()[0].spec).toBe(firstSpecRef);

    // Confirming without explicit candidate selects hit-targeted tableB (width 1.0, x=1.2)
    const locked = await manager.confirmPlacement(frame, referenceSpace);
    expect(locked?.width).toBeCloseTo(1.0, 4);
    expect(manager.root.position.x).toBeCloseTo(1.2, 4);

    manager.dispose();
  });

  it('rebuilds stale highlightedCandidate when roomScan replaces tableA with tableB before update()', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);

    const tableA = makePlane({
      semanticLabel: 'table',
      width: 1.4,
      depth: 0.9,
      lastChangedTime: 1,
    });
    const tableB = makePlane({
      semanticLabel: 'table',
      width: 1.0,
      depth: 0.65,
      lastChangedTime: 2,
    });

    const poses = new Map<XRSpace, THREE.Matrix4>([
      [tableA.planeSpace, new THREE.Matrix4().makeTranslation(-0.8, 0.78, -1.0)],
      [tableB.planeSpace, new THREE.Matrix4().makeTranslation(0.9, 0.82, -1.1)],
    ]);

    const session = makeFakeSession();
    const frame1 = makeFakeFrame({ session, planes: [tableA], poses });
    const frame2 = makeFakeFrame({ session, planes: [tableB], poses });

    await manager.enterMode('mr', session);
    manager.update(frame1, referenceSpace, 1 / 72);
    expect(manager.getCandidateSurfaces()).toHaveLength(1);

    // Mutate roomScan directly (firing onChange -> candidatesDirty = true) without calling manager.update()
    manager.roomScan.update(frame2, referenceSpace);

    // confirmPlacement() before the next update() must drop stale tableA and select tableB
    const locked = await manager.confirmPlacement(frame2, referenceSpace);
    expect(locked).not.toBeNull();
    expect(locked?.width).toBeCloseTo(1.0, 4);
    expect(manager.root.position.x).toBeCloseTo(0.9, 4);

    manager.dispose();
  });

  it('awaits session.requestHitTestSource for viewer target inside repositionBase()', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);

    const tablePlane = makePlane({ semanticLabel: 'table', width: 1.2, depth: 0.8 });
    const poses = new Map<XRSpace, THREE.Matrix4>([
      [tablePlane.planeSpace, new THREE.Matrix4().makeTranslation(0, 0.78, -1.0)],
    ]);

    const viewerSpace = { kind: 'viewer' } as unknown as XRReferenceSpace;
    const session = makeFakeSession();
    (session.requestReferenceSpace as ReturnType<typeof vi.fn>).mockResolvedValue(viewerSpace);

    const frame = makeFakeFrame({ session, planes: [tablePlane], poses });
    await manager.enterMode('mr', session);
    manager.update(frame, referenceSpace, 1 / 72);
    await manager.confirmPlacement(frame, referenceSpace);

    let resolveHitSource!: (source: XRHitTestSource) => void;
    const deferredHitSource = new Promise<XRHitTestSource>((resolve) => {
      resolveHitSource = resolve;
    });
    const requestReferenceSpaceSpy = session.requestReferenceSpace as ReturnType<typeof vi.fn>;
    const requestHitTestSourceSpy = session.requestHitTestSource as ReturnType<typeof vi.fn>;
    requestReferenceSpaceSpy.mockClear();
    requestHitTestSourceSpy.mockClear();
    requestHitTestSourceSpy.mockReturnValueOnce(deferredHitSource);

    let settled = false;
    const repositionPromise = manager.repositionBase().then(() => {
      settled = true;
    });

    // Flush microtasks; repositionBase must remain pending until requestHitTestSource settles
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
    expect(manager.state).toBe('repositioning');
    expect(requestReferenceSpaceSpy).toHaveBeenCalledWith('viewer');
    expect(requestHitTestSourceSpy).toHaveBeenCalledWith(
      expect.objectContaining({ space: viewerSpace }),
    );
    expect(settled).toBe(false);

    resolveHitSource({ cancel: vi.fn() } as unknown as XRHitTestSource);
    await repositionPromise;
    expect(settled).toBe(true);
    expect(manager.state).toBe('repositioning');

    manager.dispose();
  });
});
