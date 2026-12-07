import {
  type AnchorHandle,
  type AnchorStorage,
  type Anchors,
  type ArenaSurfaceSpec,
  createAnchors,
  createEnvironmentController,
  createHitTest,
  createRoomScan,
  createVirtualArenaSurface,
  disposeObjectTree,
  type EnvironmentController,
  type EnvironmentInstance,
  type ExtractArenaOptions,
  extractArenaSurface,
  type HitTest,
  type RoomScan,
  type RoomSurface,
} from '@par/xr-workspace';
import * as THREE from 'three';
import {
  DEFAULT_SETTINGS,
  TABLE_DISTANCE_CM_RANGE,
  TABLE_HEIGHT_OFFSET_CM_RANGE,
} from '../persist/settings.ts';

import {
  type AddCornerOutcome,
  type ArenaPlacementMode,
  type CalibrationPreviewState,
  createTableCalibrator,
  type EndDragOutcome,
} from './table-calibrator.ts';

export type { AddCornerOutcome, ArenaPlacementMode, CalibrationPreviewState, EndDragOutcome };
export type ArenaMode = 'mr' | 'vr';
export type ArenaPlacementState = 'scanning' | 'placed' | 'repositioning';
export type RoomScanStatus = 'available' | 'empty' | 'unavailable';

export interface ArenaSeatedSettings {
  seatedMode: boolean;
  tableDistanceCm: number;
  tableHeightOffsetCm: number;
}

export interface ArenaViewerPose {
  position: THREE.Vector3;
  yaw: number;
}

export interface ArenaCandidateSurface {
  readonly surface: RoomSurface;
  readonly spec: ArenaSurfaceSpec;
  readonly score: number;
}

export interface ArenaSurfaceSpecStorage {
  load(uuid: string): ArenaSurfaceSpec | null;
  save(uuid: string, spec: ArenaSurfaceSpec): void;
  remove?(uuid: string): void;
}

export interface ArenaManagerOptions {
  anchorStorage?: AnchorStorage;
  specStorage?: ArenaSurfaceSpecStorage;
  extractOptions?: ExtractArenaOptions;
  initialSeatedSettings?: Partial<ArenaSeatedSettings>;
  roomScan?: RoomScan;
  hitTest?: HitTest;
  anchors?: Anchors;
  vrWorldFactory?: (accent: THREE.Color | null) => EnvironmentInstance;
  virtualWidth?: number;
  virtualDepth?: number;
  virtualElevation?: number;
}

export interface ArenaManager {
  readonly root: THREE.Group;
  readonly arenaRoot: THREE.Group;
  readonly previewGroup: THREE.Group;
  readonly vrWorldGroup: THREE.Group;
  readonly roomScan: RoomScan;
  readonly hitTest: HitTest;
  readonly anchors: Anchors;
  readonly mode: ArenaMode | null;
  readonly spec: ArenaSurfaceSpec | null;
  readonly state: ArenaPlacementState;
  readonly roomScanStatus: RoomScanStatus;
  readonly anchorUuid: string | null;
  readonly seatedSettings: Readonly<ArenaSeatedSettings>;
  readonly placementMode: ArenaPlacementMode;
  readonly calibrationPreview: CalibrationPreviewState;
  readonly hasHighlightedCandidate: boolean;
  readonly resolvedPlacementCursor: THREE.Vector3 | null;
  readonly nearestScannedSurfaceY: number | null;
  readonly manualPlaneY: number;
  readonly tableHeightMeters: number;
  readonly tableDistanceMeters: number;
  readonly viewerPosition: THREE.Vector3;
  readonly viewerYaw: number;
  enterMode(
    mode: ArenaMode,
    session?: XRSession | null,
    viewerPose?: ArenaViewerPose,
  ): Promise<void>;
  exitMode(): Promise<void>;
  tryRestorePersistentAnchor(session: XRSession): Promise<boolean>;
  update(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    dt: number,
  ): void;
  confirmPlacement(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    candidate?: ArenaCandidateSurface | ArenaSurfaceSpec,
  ): Promise<ArenaSurfaceSpec | null>;
  placeVirtualFallback(
    viewerPose?: ArenaViewerPose,
    frame?: XRFrame | null,
    referenceSpace?: XRReferenceSpace | null,
  ): ArenaSurfaceSpec;
  repositionBase(): Promise<void>;
  setPlacementPointer(origin: THREE.Vector3 | null, direction: THREE.Vector3 | null): void;
  setDirectCursor(point: THREE.Vector3 | null): void;
  setPlacementMode(mode: ArenaPlacementMode): void;
  adjustManualPlaneHeight(deltaMeters: number): void;
  snapToFloor(): void;
  nudgeTablePose(
    deltaDistanceMeters: number,
    deltaHeightMeters: number,
    deltaYawRadians?: number,
  ): boolean;
  translateTableWorld(deltaX: number, deltaY: number, deltaZ: number): boolean;
  resetCalibration(): void;
  undoCalibrationCorner(): boolean;
  addCalibrationCorner(point?: THREE.Vector3): AddCornerOutcome;
  beginCalibrationDrag(point?: THREE.Vector3, yawRadians?: number): boolean;
  updateCalibrationDrag(point?: THREE.Vector3, yawDeltaRadians?: number): void;
  endCalibrationDrag(): EndDragOutcome;
  applySeatedSettings(
    settings: ArenaSeatedSettings,
    viewerPosition?: THREE.Vector3,
    viewerYaw?: number,
  ): void;
  getCandidateSurfaces(): readonly ArenaCandidateSurface[];
  dispose(): void;
}

export const DEFAULT_VR_ARENA_WIDTH = 1.4;
export const DEFAULT_VR_ARENA_DEPTH = 1.0;
export const DEFAULT_VR_ARENA_ELEVATION = 0.82;

const DEFAULT_FALLBACK_RESTORE_WIDTH = 1.2;
const DEFAULT_FALLBACK_RESTORE_DEPTH = 0.85;
const ELEVATED_THRESHOLD_METERS = 0.25;
const DEFAULT_EYE_HEIGHT_METERS = 1.5;
const SPEC_STORAGE_PREFIX = 'table-war-xr:arena-spec:';
const MIN_WORLD_NORMAL_Y = 0.85;
const TORCH_FLAME_PHASES = [0.0, 1.37, 2.74, 4.11, 5.48, 0.72, 2.09, 3.46] as const;

interface CachedCandidate {
  surface: RoomSurface;
  spec: ArenaSurfaceSpec;
  score: number;
  localOffsetMatrix: THREE.Matrix4;
  inverseWorld: THREE.Matrix4;
}

interface TorchFlameEntry {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  baseY: number;
  phase: number;
}

function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeSeatedSettings(
  input: Partial<ArenaSeatedSettings> | undefined,
  fallback: ArenaSeatedSettings,
): ArenaSeatedSettings {
  return {
    seatedMode: typeof input?.seatedMode === 'boolean' ? input.seatedMode : fallback.seatedMode,
    tableDistanceCm: clampFinite(
      input?.tableDistanceCm ?? fallback.tableDistanceCm,
      TABLE_DISTANCE_CM_RANGE.min,
      TABLE_DISTANCE_CM_RANGE.max,
      DEFAULT_SETTINGS.tableDistanceCm,
    ),
    tableHeightOffsetCm: clampFinite(
      input?.tableHeightOffsetCm ?? fallback.tableHeightOffsetCm,
      TABLE_HEIGHT_OFFSET_CM_RANGE.min,
      TABLE_HEIGHT_OFFSET_CM_RANGE.max,
      DEFAULT_SETTINGS.tableHeightOffsetCm,
    ),
  };
}

function hasSessionFeature(session: XRSession | null | undefined, feature: string): boolean {
  const features = session?.enabledFeatures as
    | ReadonlyArray<string>
    | ReadonlySet<string>
    | undefined;
  if (!features) return false;
  if (typeof (features as ReadonlyArray<string>).includes === 'function') {
    return (features as ReadonlyArray<string>).includes(feature);
  }
  if (typeof (features as ReadonlySet<string>).has === 'function') {
    return (features as ReadonlySet<string>).has(feature);
  }
  return false;
}

function createLocalSpecStorage(): ArenaSurfaceSpecStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
  } catch {
    return null;
  }
  return {
    load(uuid: string): ArenaSurfaceSpec | null {
      try {
        const raw = localStorage.getItem(`${SPEC_STORAGE_PREFIX}${uuid}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
          surfaceKind?: 'table' | 'floor' | 'virtual';
          worldMatrix?: number[];
          width?: number;
          depth?: number;
          polygonXZ?: Array<{ x: number; z: number }>;
          elevated?: boolean;
          elevationAboveFloor?: number;
        };
        if (
          !parsed ||
          !Array.isArray(parsed.worldMatrix) ||
          parsed.worldMatrix.length !== 16 ||
          !Array.isArray(parsed.polygonXZ) ||
          parsed.polygonXZ.length < 3 ||
          typeof parsed.width !== 'number' ||
          typeof parsed.depth !== 'number'
        ) {
          return null;
        }
        const worldMatrix = new THREE.Matrix4().fromArray(parsed.worldMatrix);
        const elevationAboveFloor = Math.max(0, parsed.elevationAboveFloor ?? 0);
        const elevated = Boolean(parsed.elevated);
        const polygonXZ = parsed.polygonXZ.map((p) => ({ x: Number(p.x), z: Number(p.z) }));
        const climbEdges: ArenaSurfaceSpec['climbEdges'][number][] = [];
        if (elevated) {
          for (let i = 0; i < polygonXZ.length; i += 1) {
            const a = polygonXZ[i];
            const b = polygonXZ[(i + 1) % polygonXZ.length];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const length = Math.hypot(dx, dz);
            if (length < 0.15) continue;
            climbEdges.push({
              id: `edge-${climbEdges.length}`,
              start: new THREE.Vector3(a.x, 0, a.z),
              end: new THREE.Vector3(b.x, 0, b.z),
              outwardNormal: new THREE.Vector3(dz / length, 0, -dx / length),
              length,
              dropHeight: elevationAboveFloor,
            });
          }
        }
        return {
          surfaceKind: parsed.surfaceKind ?? 'table',
          worldMatrix,
          width: parsed.width,
          depth: parsed.depth,
          polygonXZ,
          elevated,
          elevationAboveFloor,
          climbEdges,
        };
      } catch {
        return null;
      }
    },
    save(uuid: string, spec: ArenaSurfaceSpec): void {
      try {
        localStorage.setItem(
          `${SPEC_STORAGE_PREFIX}${uuid}`,
          JSON.stringify({
            surfaceKind: spec.surfaceKind,
            worldMatrix: spec.worldMatrix.elements,
            width: spec.width,
            depth: spec.depth,
            polygonXZ: spec.polygonXZ,
            elevated: spec.elevated,
            elevationAboveFloor: spec.elevationAboveFloor,
          }),
        );
      } catch {}
    },
    remove(uuid: string): void {
      try {
        localStorage.removeItem(`${SPEC_STORAGE_PREFIX}${uuid}`);
      } catch {}
    },
  };
}

function signedDistanceToLocalPolygonXZ(
  polygon: ReadonlyArray<{ x: number; z: number }>,
  lx: number,
  lz: number,
): number {
  let inside = false;
  let minDistSq = Infinity;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[j];
    const b = polygon[i];
    if (a.z > lz !== b.z > lz && lx < ((b.x - a.x) * (lz - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const lenSq = ex * ex + ez * ez;
    let t = 0;
    if (lenSq > 1e-12) {
      t = Math.min(1, Math.max(0, ((lx - a.x) * ex + (lz - a.z) * ez) / lenSq));
    }
    const cx = a.x + t * ex;
    const cz = a.z + t * ez;
    const dx = lx - cx;
    const dz = lz - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDistSq) {
      minDistSq = distSq;
    }
  }
  const dist = Math.sqrt(minDistSq);
  return inside ? -dist : dist;
}

function computePolygonMaxRadiusXZ(polygon: ReadonlyArray<{ x: number; z: number }>): number {
  let maxRadius = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const p = polygon[i];
    const r = Math.hypot(p.x, p.z);
    if (r > maxRadius) maxRadius = r;
  }
  return maxRadius;
}

const _distMatrix = new THREE.Matrix4();
const _distQuat = new THREE.Quaternion();
const _distPos = new THREE.Vector3();
const _distScale = new THREE.Vector3();

/**
 * Computes the horizontal XZ clearance (in metres) from `viewerPosition` to the nearest
 * perimeter edge of `spec.polygonXZ` under `worldMatrix`. Returns 0 if the viewer sits
 * inside the footprint.
 */
export function computeNearestArenaEdgeDistanceXZ(
  spec: ArenaSurfaceSpec,
  worldMatrix: THREE.Matrix4,
  viewerPosition: THREE.Vector3,
): number {
  if (spec.polygonXZ.length < 3) return 0;
  worldMatrix.decompose(_distPos, _distQuat, _distScale);
  _distMatrix.makeRotationFromQuaternion(_distQuat);
  const e = _distMatrix.elements;
  const ux = e[0];
  const uz = e[2];
  const wx = e[8];
  const wz = e[10];
  const det = ux * wz - wx * uz;
  if (Math.abs(det) < 1e-6) return 0;
  const dx = viewerPosition.x - _distPos.x;
  const dz = viewerPosition.z - _distPos.z;
  const lx = (dx * wz - dz * wx) / det;
  const lz = (ux * dz - uz * dx) / det;
  const signed = signedDistanceToLocalPolygonXZ(spec.polygonXZ, lx, lz);
  return Math.max(0, signed);
}

/**
 * Builds the blockout dark-fantasy stone-and-timber VR war hall environment registered under
 * `'dark_fantasy_hall'` with `createEnvironmentController`. Replaced with Blender/shader art in P4.
 */
export function createDarkFantasyHallEnvironment(
  accent: THREE.Color | null = null,
): EnvironmentInstance {
  const root = new THREE.Group();
  root.name = 'dark-fantasy-hall';

  const half = 6.5;
  const wallHeight = 4.2;
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x262930,
    roughness: 0.92,
    metalness: 0.08,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x1c1f26,
    roughness: 0.9,
    metalness: 0.1,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x3b2719,
    roughness: 0.85,
    metalness: 0.05,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x2a2f36,
    roughness: 0.45,
    metalness: 0.78,
  });
  const daisMat = new THREE.MeshStandardMaterial({
    color: 0x30333b,
    roughness: 0.88,
    metalness: 0.12,
  });
  const flameColor = accent ? accent.clone() : new THREE.Color(0xff9238);
  const flameMat = new THREE.MeshBasicMaterial({
    color: flameColor,
    toneMapped: false,
  });

  // Stone flagstone floor
  const floorGeo = new THREE.PlaneGeometry(half * 2, half * 2);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.name = 'hall-floor';
  floor.receiveShadow = true;
  root.add(floor);

  // Subtle carved stone dais ring at the room center
  const daisGeo = new THREE.CylinderGeometry(1.65, 1.85, 0.04, 16);
  const dais = new THREE.Mesh(daisGeo, daisMat);
  dais.name = 'hall-dais';
  dais.position.set(0, 0.02, -0.4);
  dais.receiveShadow = true;
  root.add(dais);

  // Perimeter stone walls
  const wallGeoEW = new THREE.BoxGeometry(half * 2, wallHeight, 0.24);
  const wallGeoNS = new THREE.BoxGeometry(0.24, wallHeight, half * 2);
  const wallConfigs: Array<[string, THREE.BufferGeometry, number, number, number]> = [
    ['hall-wall-north', wallGeoEW, 0, wallHeight * 0.5, -half],
    ['hall-wall-south', wallGeoEW, 0, wallHeight * 0.5, half],
    ['hall-wall-west', wallGeoNS, -half, wallHeight * 0.5, 0],
    ['hall-wall-east', wallGeoNS, half, wallHeight * 0.5, 0],
  ];
  for (const [name, geo, x, y, z] of wallConfigs) {
    const wall = new THREE.Mesh(geo, wallMat);
    wall.name = name;
    wall.position.set(x, y, z);
    root.add(wall);
  }

  // Timber roof beams & corner stone/oak pillars
  const beamGeo = new THREE.BoxGeometry(half * 2, 0.26, 0.24);
  for (let z = -4.5; z <= 4.5; z += 3.0) {
    const beam = new THREE.Mesh(beamGeo, timberMat);
    beam.name = 'hall-timber-beam';
    beam.position.set(0, wallHeight - 0.25, z);
    root.add(beam);
  }

  const pillarGeo = new THREE.BoxGeometry(0.42, wallHeight, 0.42);
  const collarGeo = new THREE.BoxGeometry(0.5, 0.16, 0.5);
  const sconceGeo = new THREE.CylinderGeometry(0.045, 0.03, 0.34, 8);
  const flameGeo = new THREE.ConeGeometry(0.065, 0.22, 8);
  const flames: TorchFlameEntry[] = [];
  let torchIndex = 0;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (half - 0.36);
      const pz = sz * (half - 0.36);
      const pillar = new THREE.Mesh(pillarGeo, timberMat);
      pillar.name = 'hall-pillar';
      pillar.position.set(px, wallHeight * 0.5, pz);
      root.add(pillar);

      const collar = new THREE.Mesh(collarGeo, ironMat);
      collar.name = 'hall-pillar-iron';
      collar.position.set(px, 1.8, pz);
      root.add(collar);
    }
  }

  // Wall-mounted iron torches around the hall perimeter
  const torchPositions: Array<[number, number, number, number]> = [
    [-3.2, 2.1, -(half - 0.24), 0.18],
    [3.2, 2.1, -(half - 0.24), 0.18],
    [-3.2, 2.1, half - 0.24, -0.18],
    [3.2, 2.1, half - 0.24, -0.18],
    [-(half - 0.24), 2.1, -2.5, 0],
    [-(half - 0.24), 2.1, 2.5, 0],
    [half - 0.24, 2.1, -2.5, 0],
    [half - 0.24, 2.1, 2.5, 0],
  ];
  for (const [tx, ty, tz, tiltX] of torchPositions) {
    const sconce = new THREE.Mesh(sconceGeo, ironMat);
    sconce.name = 'hall-torch-sconce';
    sconce.position.set(tx, ty, tz);
    sconce.rotation.x = tiltX;
    root.add(sconce);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.name = 'hall-torch-flame';
    flame.position.set(tx, ty + 0.24, tz);
    root.add(flame);

    flames.push({
      mesh: flame,
      baseY: ty + 0.24,
      phase: TORCH_FLAME_PHASES[torchIndex % TORCH_FLAME_PHASES.length],
    });
    torchIndex += 1;
  }

  // Balanced blockout lighting (1 directional key light + cool stone ambient)
  const ambient = new THREE.HemisphereLight(0x5b6b88, 0x261d17, 0.9);
  ambient.name = 'hall-ambient';
  root.add(ambient);

  const keyLight = new THREE.DirectionalLight(0xffdcb8, 1.35);
  keyLight.name = 'hall-key-light';
  keyLight.position.set(2.4, 4.5, 1.6);
  root.add(keyLight);

  let elapsed = 0;
  let disposed = false;

  return {
    root,
    floorY: 0,
    update(deltaSeconds: number): void {
      if (disposed || !root.visible || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return;
      elapsed += Math.min(deltaSeconds, 0.25);
      for (let i = 0; i < flames.length; i += 1) {
        const entry = flames[i];
        const flicker =
          0.9 +
          0.12 * Math.sin(elapsed * 7.5 + entry.phase) +
          0.06 * Math.sin(elapsed * 13.2 + entry.phase * 1.7);
        entry.mesh.scale.set(0.95 + (flicker - 0.9) * 0.4, flicker, 0.95 + (flicker - 0.9) * 0.4);
        entry.mesh.position.y = entry.baseY + (flicker - 1) * 0.03;
      }
    },
    setAccent(next: THREE.Color | null): void {
      if (disposed) return;
      if (next) {
        flameMat.color.copy(next);
      } else {
        flameMat.color.setHex(0xff9238);
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      disposeObjectTree(root);
      root.removeFromParent();
    },
  };
}

function buildPolygonShapeGeometry(
  polygonXZ: ReadonlyArray<{ x: number; z: number }>,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < polygonXZ.length; i += 1) {
    const p = polygonXZ[i];
    if (i === 0) shape.moveTo(p.x, -p.z);
    else shape.lineTo(p.x, -p.z);
  }
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export function createArenaManager(
  scene: THREE.Scene,
  options: ArenaManagerOptions = {},
): ArenaManager {
  const arenaRoot = new THREE.Group();
  arenaRoot.name = 'arena-root';
  scene.add(arenaRoot);

  const previewGroup = new THREE.Group();
  previewGroup.name = 'arena-preview-group';
  previewGroup.visible = false;
  scene.add(previewGroup);

  const vrWorldGroup = new THREE.Group();
  vrWorldGroup.name = 'vr-world-group';
  scene.add(vrWorldGroup);

  const roomScan = options.roomScan ?? createRoomScan({ planes: true, meshes: true });
  const hitTest = options.hitTest ?? createHitTest({ entityTypes: ['plane'], reticle: true });
  const anchors = options.anchors ?? createAnchors({ storage: options.anchorStorage });
  const specStorage = options.specStorage ?? createLocalSpecStorage();
  const extractOptions = options.extractOptions;
  const virtualWidth = options.virtualWidth ?? DEFAULT_VR_ARENA_WIDTH;
  const virtualDepth = options.virtualDepth ?? DEFAULT_VR_ARENA_DEPTH;
  const virtualElevation = options.virtualElevation ?? DEFAULT_VR_ARENA_ELEVATION;

  previewGroup.add(hitTest.reticle);

  const placementRayPositions = new Float32Array(6);
  const placementRayGeo = new THREE.BufferGeometry();
  placementRayGeo.setAttribute('position', new THREE.BufferAttribute(placementRayPositions, 3));
  const placementRayMat = new THREE.LineBasicMaterial({
    color: 0x9df7c4,
    transparent: true,
    opacity: 0.9,
  });
  const placementRayLine = new THREE.Line(placementRayGeo, placementRayMat);
  placementRayLine.name = 'arena-placement-ray';
  placementRayLine.visible = false;
  placementRayLine.frustumCulled = false;
  previewGroup.add(placementRayLine);

  const handPointerOrigin = new THREE.Vector3();
  const handPointerDirection = new THREE.Vector3(0, 0, -1);
  let hasHandPointer = false;
  const handHitPoint = new THREE.Vector3();
  const handHitNormal = new THREE.Vector3(0, 1, 0);
  const handHitMatrix = new THREE.Matrix4();
  let hasHandHit = false;
  const directCursorPoint = new THREE.Vector3();
  let hasDirectCursor = false;
  const resolvedCursorPoint = new THREE.Vector3();
  let hasResolvedCursor = false;
  let nearestScannedSurfaceY: number | null = null;
  let manualPlaneHeightOffset = 0;
  const calibrator = createTableCalibrator();
  const _rayLocalOrigin = new THREE.Vector3();
  const _rayLocalDir = new THREE.Vector3();
  const _rayLocalHit = new THREE.Vector3();
  const _rayWorldEnd = new THREE.Vector3();

  // Reusable zero-allocation custom calibration visuals (corner beacons, edge guide, live rect).
  const customCalibrationGroup = new THREE.Group();
  customCalibrationGroup.name = 'arena-custom-calibration';
  customCalibrationGroup.visible = false;
  previewGroup.add(customCalibrationGroup);

  const customRectGroup = new THREE.Group();
  customRectGroup.name = 'arena-custom-rect-preview';
  customRectGroup.visible = false;
  customCalibrationGroup.add(customRectGroup);

  const customPadGeo = new THREE.PlaneGeometry(1, 1);
  customPadGeo.rotateX(-Math.PI / 2);
  const customPadMat = new THREE.MeshBasicMaterial({
    color: 0x4cd38a,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const customPadMesh = new THREE.Mesh(customPadGeo, customPadMat);
  customPadMesh.name = 'arena-custom-rect-pad';
  customPadMesh.position.y = 0.003;
  customPadMesh.renderOrder = 950;
  customRectGroup.add(customPadMesh);

  const customOutlineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.5, 0.006, -0.5),
    new THREE.Vector3(0.5, 0.006, -0.5),
    new THREE.Vector3(0.5, 0.006, 0.5),
    new THREE.Vector3(-0.5, 0.006, 0.5),
  ]);
  const customOutlineMat = new THREE.LineBasicMaterial({
    color: 0x9df7c4,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const customOutlineMesh = new THREE.LineLoop(customOutlineGeo, customOutlineMat);
  customOutlineMesh.name = 'arena-custom-rect-outline';
  customOutlineMesh.renderOrder = 951;
  customRectGroup.add(customOutlineMesh);

  const customKeepReticleGeo = new THREE.RingGeometry(0.11, 0.145, 24);
  customKeepReticleGeo.rotateX(-Math.PI / 2);
  const customKeepReticleMat = new THREE.MeshBasicMaterial({
    color: 0xf4b956,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const customKeepReticleMesh = new THREE.Mesh(customKeepReticleGeo, customKeepReticleMat);
  customKeepReticleMesh.name = 'arena-custom-keep-preview';
  customKeepReticleMesh.position.y = 0.007;
  customKeepReticleMesh.renderOrder = 952;
  customRectGroup.add(customKeepReticleMesh);

  const cornerRingGeo = new THREE.RingGeometry(0.018, 0.032, 20);
  cornerRingGeo.rotateX(-Math.PI / 2);
  const cornerPinGeo = new THREE.CylinderGeometry(0.005, 0.009, 0.055, 10);
  const cornerMarkerMat = new THREE.MeshBasicMaterial({
    color: 0xf4c562,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const cornerMarkers: THREE.Group[] = [];
  for (let i = 0; i < 3; i += 1) {
    const marker = new THREE.Group();
    marker.name = `arena-corner-marker-${i}`;
    marker.visible = false;
    const ring = new THREE.Mesh(cornerRingGeo, cornerMarkerMat);
    ring.position.y = 0.004;
    ring.renderOrder = 954;
    const pin = new THREE.Mesh(cornerPinGeo, cornerMarkerMat);
    pin.position.y = 0.03;
    pin.renderOrder = 954;
    marker.add(ring, pin);
    customCalibrationGroup.add(marker);
    cornerMarkers.push(marker);
  }

  const edgeGuidePositions = new Float32Array(6);
  const edgeGuideGeo = new THREE.BufferGeometry();
  edgeGuideGeo.setAttribute('position', new THREE.BufferAttribute(edgeGuidePositions, 3));
  const edgeGuideMat = new THREE.LineBasicMaterial({
    color: 0xf4c562,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const edgeGuideLine = new THREE.Line(edgeGuideGeo, edgeGuideMat);
  edgeGuideLine.name = 'arena-calibration-edge-guide';
  edgeGuideLine.visible = false;
  edgeGuideLine.frustumCulled = false;
  edgeGuideLine.renderOrder = 953;
  customCalibrationGroup.add(edgeGuideLine);

  const fingertipCursorGeo = new THREE.RingGeometry(0.012, 0.022, 20);
  fingertipCursorGeo.rotateX(-Math.PI / 2);
  const fingertipCursorMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const fingertipCursorMesh = new THREE.Mesh(fingertipCursorGeo, fingertipCursorMat);
  fingertipCursorMesh.name = 'arena-fingertip-cursor';
  fingertipCursorMesh.visible = false;
  fingertipCursorMesh.renderOrder = 955;
  previewGroup.add(fingertipCursorMesh);

  const candidatePreviewRoot = new THREE.Group();
  candidatePreviewRoot.name = 'arena-candidate-preview';
  candidatePreviewRoot.matrixAutoUpdate = false;
  candidatePreviewRoot.visible = false;
  previewGroup.add(candidatePreviewRoot);

  const previewPadMaterial = new THREE.MeshBasicMaterial({
    color: 0x4cd38a,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const previewOutlineMaterial = new THREE.LineBasicMaterial({
    color: 0x9df7c4,
    transparent: true,
    opacity: 0.9,
  });
  const keepReticleMaterial = new THREE.MeshBasicMaterial({
    color: 0xf4b956,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const keepReticleGeo = new THREE.RingGeometry(0.11, 0.145, 24);
  keepReticleGeo.rotateX(-Math.PI / 2);
  const keepReticleMesh = new THREE.Mesh(keepReticleGeo, keepReticleMaterial);
  keepReticleMesh.name = 'arena-keep-footprint-preview';
  keepReticleMesh.position.y = 0.004;
  candidatePreviewRoot.add(keepReticleMesh);

  let previewPadMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
  let previewOutlineMesh: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial> | null =
    null;
  let lastPreviewSpec: ArenaSurfaceSpec | null = null;

  // Virtual dark-fantasy tabletop blockout (shown when spec.surfaceKind === 'virtual')
  const virtualTableGroup = new THREE.Group();
  virtualTableGroup.name = 'virtual-war-table';
  virtualTableGroup.visible = false;
  arenaRoot.add(virtualTableGroup);

  const tableWoodMat = new THREE.MeshStandardMaterial({
    color: 0x4b301f,
    roughness: 0.84,
    metalness: 0.08,
  });
  const tableTrimMat = new THREE.MeshStandardMaterial({
    color: 0x2d323a,
    roughness: 0.45,
    metalness: 0.78,
  });
  const tableTopGeo = new THREE.BoxGeometry(1, 0.06, 1);
  const tableTopMesh = new THREE.Mesh(tableTopGeo, tableWoodMat);
  tableTopMesh.name = 'virtual-table-slab';
  tableTopMesh.position.set(0, -0.03, 0);
  tableTopMesh.receiveShadow = true;
  tableTopMesh.castShadow = true;
  virtualTableGroup.add(tableTopMesh);

  const tableRimMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.028, 1), tableTrimMat);
  tableRimMesh.name = 'virtual-table-trim';
  tableRimMesh.position.set(0, -0.015, 0);
  virtualTableGroup.add(tableRimMesh);

  const legGeo = new THREE.BoxGeometry(0.09, 1, 0.09);
  const tableLegs: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i += 1) {
    const leg = new THREE.Mesh(legGeo, tableWoodMat);
    leg.name = `virtual-table-leg-${i}`;
    tableLegs.push(leg);
    virtualTableGroup.add(leg);
  }

  const vrEnvController: EnvironmentController = createEnvironmentController(vrWorldGroup, {
    dark_fantasy_hall: options.vrWorldFactory ?? createDarkFantasyHallEnvironment,
  });

  // Instance-scoped scratch math objects (zero allocations in update hot loop)
  const _scratchVecA = new THREE.Vector3();
  const _scratchVecB = new THREE.Vector3();
  const _scratchPos = new THREE.Vector3();
  const _scratchQuat = new THREE.Quaternion();
  const _scratchScale = new THREE.Vector3();
  const _scratchMat = new THREE.Matrix4();
  const _scratchViewerPos = new THREE.Vector3();
  const _scratchViewerQuat = new THREE.Quaternion();
  const _scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  let seatedSettings: ArenaSeatedSettings = normalizeSeatedSettings(options.initialSeatedSettings, {
    ...DEFAULT_SETTINGS,
  });

  let mode: ArenaMode | null = null;
  let state: ArenaPlacementState = 'scanning';
  let roomScanStatus: RoomScanStatus = 'unavailable';
  let currentSpec: ArenaSurfaceSpec | null = null;
  let anchorUuid: string | null = null;
  let activeSession: XRSession | null = null;
  let sessionGeneration = 0;
  let disposed = false;

  const basePosition = new THREE.Vector3(0, 0, -1.05);
  const baseQuaternion = new THREE.Quaternion();
  const anchorViewerPosition = new THREE.Vector3(0, DEFAULT_EYE_HEIGHT_METERS, 0);
  let anchorViewerYaw = 0;
  let hasExplicitViewerPose = false;
  let hasCapturedXrViewerPose = false;

  const cachedCandidates: CachedCandidate[] = [];
  const publicCandidates: ArenaCandidateSurface[] = [];
  let candidatesDirty = true;
  let highlightedCandidate: CachedCandidate | null = null;
  let pendingRestoreSpecRefresh = false;
  let userAdjustedPose = false;

  const unsubscribeRoomChange = roomScan.onChange(() => {
    candidatesDirty = true;
  });

  function syncVirtualTableGeometry(spec: ArenaSurfaceSpec | null): void {
    if (spec?.surfaceKind !== 'virtual') {
      virtualTableGroup.visible = false;
      return;
    }
    const w = Math.max(0.4, spec.width);
    const d = Math.max(0.4, spec.depth);
    const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
    const effectiveHeight = userAdjustedPose
      ? Math.max(0, basePosition.y - floorY)
      : spec.elevationAboveFloor;
    const isFloorMode = effectiveHeight < 0.12;
    const promotedTable = virtualTableGroup.getObjectByName('promoted-vr-table');

    if (promotedTable) {
      promotedTable.visible = !isFloorMode;
      if (!isFloorMode) {
        tableTopMesh.visible = false;
        tableRimMesh.visible = false;
        for (let i = 0; i < 4; i += 1) {
          tableLegs[i].visible = false;
        }
        virtualTableGroup.visible = true;
        return;
      }
    }

    const showLegs = !isFloorMode;
    const slabThicknessScale = isFloorMode ? 0.32 : 1;
    const slabHalfH = 0.03 * slabThicknessScale;
    tableTopMesh.visible = true;
    tableTopMesh.scale.set(Math.max(0.36, w - 0.02), slabThicknessScale, Math.max(0.36, d - 0.02));
    tableTopMesh.position.set(0, -slabHalfH, 0);

    tableRimMesh.visible = true;
    tableRimMesh.scale.set(w, isFloorMode ? 0.45 : 1, d);
    tableRimMesh.position.set(0, isFloorMode ? -0.007 : -0.015, 0);

    const legH = Math.max(0.05, effectiveHeight - 0.04);
    const legOffsetX = w * 0.5 - 0.08;
    const legOffsetZ = d * 0.5 - 0.08;
    const legCenterY = -0.04 - legH * 0.5;
    const corners: Array<[number, number]> = [
      [-legOffsetX, -legOffsetZ],
      [legOffsetX, -legOffsetZ],
      [legOffsetX, legOffsetZ],
      [-legOffsetX, legOffsetZ],
    ];
    for (let i = 0; i < 4; i += 1) {
      tableLegs[i].visible = showLegs;
      tableLegs[i].scale.set(1, legH, 1);
      tableLegs[i].position.set(corners[i][0], legCenterY, corners[i][1]);
    }
    virtualTableGroup.visible = true;
  }

  function syncSpecElevation(floorY: number): void {
    if (!currentSpec) return;
    const elevation = Math.max(0, basePosition.y - floorY);
    const elevated = elevation >= ELEVATED_THRESHOLD_METERS;
    const poly = currentSpec.polygonXZ;
    const climbEdges: ArenaSurfaceSpec['climbEdges'][number][] =
      elevated && poly.length >= 3
        ? poly.map((a, idx) => {
            const b = poly[(idx + 1) % poly.length];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const length = Math.hypot(dx, dz) || 1;
            const midX = (a.x + b.x) * 0.5;
            const midZ = (a.z + b.z) * 0.5;
            let nx = dz / length;
            let nz = -dx / length;
            if (midX * nx + midZ * nz < 0) {
              nx = -nx;
              nz = -nz;
            }
            return {
              id: `edge-${idx}`,
              start: new THREE.Vector3(a.x, 0, a.z),
              end: new THREE.Vector3(b.x, 0, b.z),
              outwardNormal: new THREE.Vector3(nx, 0, nz),
              length,
              dropHeight: elevation,
            };
          })
        : [];
    currentSpec = {
      ...currentSpec,
      worldMatrix: currentSpec.worldMatrix.compose(
        basePosition,
        baseQuaternion,
        _scratchScale.set(1, 1, 1),
      ),
      elevated,
      elevationAboveFloor: elevation,
      climbEdges,
    };
  }

  function updatePreviewVisual(spec: ArenaSurfaceSpec | null): void {
    if (!spec || (state !== 'scanning' && state !== 'repositioning') || mode !== 'mr') {
      candidatePreviewRoot.visible = false;
      return;
    }
    if (spec !== lastPreviewSpec) {
      lastPreviewSpec = spec;
      if (previewPadMesh) {
        candidatePreviewRoot.remove(previewPadMesh);
        previewPadMesh.geometry.dispose();
        previewPadMesh = null;
      }
      if (previewOutlineMesh) {
        candidatePreviewRoot.remove(previewOutlineMesh);
        previewOutlineMesh.geometry.dispose();
        previewOutlineMesh = null;
      }
      if (spec.polygonXZ.length >= 3) {
        const padGeo = buildPolygonShapeGeometry(spec.polygonXZ);
        previewPadMesh = new THREE.Mesh(padGeo, previewPadMaterial);
        previewPadMesh.name = 'arena-candidate-pad';
        previewPadMesh.position.y = 0.002;
        candidatePreviewRoot.add(previewPadMesh);

        const outlinePoints: THREE.Vector3[] = [];
        for (let i = 0; i < spec.polygonXZ.length; i += 1) {
          const p = spec.polygonXZ[i];
          outlinePoints.push(new THREE.Vector3(p.x, 0.006, p.z));
        }
        const outlineGeo = new THREE.BufferGeometry().setFromPoints(outlinePoints);
        previewOutlineMesh = new THREE.LineLoop(outlineGeo, previewOutlineMaterial);
        previewOutlineMesh.name = 'arena-candidate-outline';
        candidatePreviewRoot.add(previewOutlineMesh);
      }
    }
    candidatePreviewRoot.matrix.copy(spec.worldMatrix);
    candidatePreviewRoot.matrixWorldNeedsUpdate = true;
    candidatePreviewRoot.visible = true;
  }

  function applyRootTransformWithSeatedOffset(): void {
    arenaRoot.quaternion.copy(baseQuaternion);
    if (!currentSpec) {
      arenaRoot.position.copy(basePosition);
      arenaRoot.updateMatrix();
      arenaRoot.updateMatrixWorld(true);
      return;
    }

    const applySeatedTranslation =
      !userAdjustedPose && (seatedSettings.seatedMode || currentSpec.surfaceKind === 'virtual');

    if (!applySeatedTranslation) {
      arenaRoot.position.copy(basePosition);
      arenaRoot.updateMatrix();
      arenaRoot.updateMatrixWorld(true);
      return;
    }

    const targetClearanceM = seatedSettings.tableDistanceCm * 0.01;
    const heightOffsetM = seatedSettings.tableHeightOffsetCm * 0.01;

    // Direction from viewer to base surface center in horizontal XZ plane
    let dirX = basePosition.x - anchorViewerPosition.x;
    let dirZ = basePosition.z - anchorViewerPosition.z;
    const horizLen = Math.hypot(dirX, dirZ);
    if (horizLen > 1e-4) {
      dirX /= horizLen;
      dirZ /= horizLen;
    } else {
      dirX = -Math.sin(anchorViewerYaw);
      dirZ = -Math.cos(anchorViewerYaw);
      const fwdLen = Math.hypot(dirX, dirZ);
      if (fwdLen > 1e-4) {
        dirX /= fwdLen;
        dirZ /= fwdLen;
      } else {
        dirX = 0;
        dirZ = -1;
      }
    }

    // Build orthonormal horizontal basis from baseQuaternion
    _scratchMat.makeRotationFromQuaternion(baseQuaternion);
    const e = _scratchMat.elements;
    const ux = e[0];
    const uz = e[2];
    const wx = e[8];
    const wz = e[10];
    const det = ux * wz - wx * uz;

    if (Math.abs(det) > 1e-6 && currentSpec.polygonXZ.length >= 3) {
      const maxRadius = computePolygonMaxRadiusXZ(currentSpec.polygonXZ);
      let lo = 0;
      let hi = maxRadius + targetClearanceM + 0.5;
      for (let iter = 0; iter < 28; iter += 1) {
        const mid = (lo + hi) * 0.5;
        const dx = -mid * dirX;
        const dz = -mid * dirZ;
        const lx = (dx * wz - dz * wx) / det;
        const lz = (ux * dz - uz * dx) / det;
        const signed = signedDistanceToLocalPolygonXZ(currentSpec.polygonXZ, lx, lz);
        if (signed < targetClearanceM) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const solvedS = (lo + hi) * 0.5;
      arenaRoot.position.set(
        anchorViewerPosition.x + dirX * solvedS,
        basePosition.y + heightOffsetM,
        anchorViewerPosition.z + dirZ * solvedS,
      );
    } else {
      const halfDepth = currentSpec.depth * 0.5;
      const solvedS = targetClearanceM + halfDepth;
      arenaRoot.position.set(
        anchorViewerPosition.x + dirX * solvedS,
        basePosition.y + heightOffsetM,
        anchorViewerPosition.z + dirZ * solvedS,
      );
    }

    arenaRoot.updateMatrix();
    arenaRoot.updateMatrixWorld(true);
  }

  function scoreCandidate(surface: RoomSurface, spec: ArenaSurfaceSpec): number {
    let score = 0;
    if (spec.surfaceKind === 'table') {
      score += 1000;
      if (spec.elevated) score += 400;
      if (surface.kind === 'table') score += 200;
    } else {
      score += 100;
    }
    const area = spec.width * spec.depth;
    // Prefer compact tabletop footprints near ~1.2m^2 without oversized floors beating tables
    score += Math.min(80, area * 35);
    if (!surface.inferred) score += 25;
    return score;
  }

  function resolveEffectiveFloorY(): number | null {
    let hasTrackedFloor = false;
    roomScan.surfaces.forEach((surface) => {
      if (surface.tracked && surface.type === 'plane' && surface.kind === 'floor') {
        hasTrackedFloor = true;
      }
    });
    return hasTrackedFloor ? roomScan.floorY() : null;
  }

  function rebuildCandidates(): void {
    candidatesDirty = false;
    highlightedCandidate = null;
    cachedCandidates.length = 0;
    publicCandidates.length = 0;
    const floorY = resolveEffectiveFloorY();

    roomScan.surfaces.forEach((surface) => {
      const spec = extractArenaSurface(surface, floorY, extractOptions);
      if (!spec) return;
      const inverseWorld = spec.worldMatrix.clone().invert();
      const localOffsetMatrix = surface.matrix.clone().invert().multiply(spec.worldMatrix);
      const score = scoreCandidate(surface, spec);
      cachedCandidates.push({
        surface,
        spec,
        score,
        localOffsetMatrix,
        inverseWorld,
      });
    });

    cachedCandidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < cachedCandidates.length; i += 1) {
      const entry = cachedCandidates[i];
      publicCandidates.push({
        surface: entry.surface,
        spec: entry.spec,
        score: entry.score,
      });
    }
  }

  function syncCandidateMatrices(): void {
    for (let i = 0; i < cachedCandidates.length; i += 1) {
      const entry = cachedCandidates[i];
      entry.spec.worldMatrix.copy(entry.surface.matrix).multiply(entry.localOffsetMatrix);
      entry.inverseWorld.copy(entry.spec.worldMatrix).invert();
    }
  }

  function intersectHandPointerWithCandidates(): CachedCandidate | null {
    hasHandHit = false;
    if (!hasHandPointer) return null;

    const floorModeForced = manualPlaneHeightOffset <= -virtualElevation + 0.02;
    let bestCandidate: CachedCandidate | null = null;
    let bestT = Number.POSITIVE_INFINITY;

    if (!floorModeForced) {
      for (let i = 0; i < cachedCandidates.length; i += 1) {
        const entry = cachedCandidates[i];
        _rayLocalOrigin.copy(handPointerOrigin).applyMatrix4(entry.inverseWorld);
        _rayWorldEnd.copy(handPointerOrigin).add(handPointerDirection);
        _rayLocalDir.copy(_rayWorldEnd).applyMatrix4(entry.inverseWorld).sub(_rayLocalOrigin);
        if (Math.abs(_rayLocalDir.y) < 1e-5) continue;
        const t = -_rayLocalOrigin.y / _rayLocalDir.y;
        if (t <= 0.05 || t > 6.0 || t >= bestT) continue;
        _rayLocalHit.copy(_rayLocalOrigin).addScaledVector(_rayLocalDir, t);
        const signed = signedDistanceToLocalPolygonXZ(
          entry.spec.polygonXZ,
          _rayLocalHit.x,
          _rayLocalHit.z,
        );
        // Floor planes are clipped to 2.4 m at room center by extractArenaSurface; allow aiming
        // anywhere across the room floor so users can place or drag a battlefield on the floor.
        const isFloorHit = entry.spec.surfaceKind === 'floor' && t <= 5.5;
        if (signed <= 0.14 || isFloorHit) {
          bestT = t;
          bestCandidate = entry;
          handHitPoint.copy(handPointerOrigin).addScaledVector(handPointerDirection, t);
          handHitNormal.set(0, 1, 0);
          hasHandHit = true;
        }
      }
    }

    if (bestCandidate) {
      // Shift the preview center to the pointed location while keeping the candidate's surface height/orientation.
      _scratchEuler.set(0, anchorViewerYaw, 0, 'YXZ');
      handHitMatrix.makeRotationY(_scratchEuler.y).setPosition(handHitPoint);
      return bestCandidate;
    }

    // If custom calibration has an active anchor plane Y (dragging or corner 2/3 via ray),
    // stay locked on that horizontal plane so dragging past a scanned edge never jumps to the floor.
    const lockedY = calibrator.anchorPlaneY;
    if (lockedY !== null && !hasDirectCursor) {
      if (Math.abs(handPointerDirection.y) > 0.03) {
        const t = (lockedY - handPointerOrigin.y) / handPointerDirection.y;
        if (t > 0.08 && t < 5.5) {
          handHitPoint.copy(handPointerOrigin).addScaledVector(handPointerDirection, t);
          handHitNormal.set(0, 1, 0);
          handHitMatrix.makeRotationY(anchorViewerYaw).setPosition(handHitPoint);
          hasHandHit = true;
          return null;
        }
      }
      return null;
    }

    // No scanned room surface under the hand ray (or Floor mode active): intersect the target plane.
    const floorY = resolveEffectiveFloorY() ?? 0;
    const targetPlaneY = floorModeForced
      ? floorY
      : clampFinite(
          floorY + virtualElevation + manualPlaneHeightOffset,
          floorY,
          Math.max(floorY, handPointerOrigin.y - 0.12),
          floorY + virtualElevation,
        );
    if (handPointerDirection.y < -0.04) {
      const t = (targetPlaneY - handPointerOrigin.y) / handPointerDirection.y;
      if (t > 0.12 && t < 6.0) {
        handHitPoint.copy(handPointerOrigin).addScaledVector(handPointerDirection, t);
        handHitNormal.set(0, 1, 0);
        handHitMatrix.makeRotationY(anchorViewerYaw).setPosition(handHitPoint);
        hasHandHit = true;
      }
    }
    return null;
  }

  function findNearestScannedSurfaceYAt(point: THREE.Vector3): number | null {
    let bestY: number | null = null;
    let bestDy = 0.08;
    for (let i = 0; i < cachedCandidates.length; i += 1) {
      const entry = cachedCandidates[i];
      _scratchVecA.copy(point).applyMatrix4(entry.inverseWorld);
      const absDy = Math.abs(_scratchVecA.y);
      if (absDy > bestDy) continue;
      const signed = signedDistanceToLocalPolygonXZ(
        entry.spec.polygonXZ,
        _scratchVecA.x,
        _scratchVecA.z,
      );
      if (signed <= 0.18) {
        bestDy = absDy;
        entry.spec.worldMatrix.decompose(_scratchPos, _scratchQuat, _scratchScale);
        bestY = _scratchPos.y;
      }
    }
    return bestY;
  }

  function hideCustomCalibrationVisuals(): void {
    customCalibrationGroup.visible = false;
    customRectGroup.visible = false;
    edgeGuideLine.visible = false;
    fingertipCursorMesh.visible = false;
    for (let i = 0; i < cornerMarkers.length; i += 1) {
      cornerMarkers[i].visible = false;
    }
  }

  function syncCustomCalibrationVisuals(preview: CalibrationPreviewState): void {
    const inPlacement = mode === 'mr' && (state === 'scanning' || state === 'repositioning');
    if (!inPlacement) {
      hideCustomCalibrationVisuals();
      return;
    }

    if (hasDirectCursor) {
      fingertipCursorMesh.position.set(
        directCursorPoint.x,
        directCursorPoint.y + 0.004,
        directCursorPoint.z,
      );
      fingertipCursorMesh.visible = true;
    } else {
      fingertipCursorMesh.visible = false;
    }

    const activeCustom =
      preview.phase !== 'idle' || preview.mode === 'corners' || preview.hasRectangle;
    customCalibrationGroup.visible = activeCustom;
    if (!activeCustom) {
      customRectGroup.visible = false;
      edgeGuideLine.visible = false;
      for (let i = 0; i < cornerMarkers.length; i += 1) {
        cornerMarkers[i].visible = false;
      }
      return;
    }

    for (let i = 0; i < cornerMarkers.length; i += 1) {
      const marker = cornerMarkers[i];
      if (preview.dragActive && preview.dragStart) {
        if (i === 0) {
          marker.position.copy(preview.dragStart);
          marker.visible = true;
        } else {
          marker.visible = false;
        }
      } else if (i < preview.corners.length) {
        marker.position.copy(preview.corners[i]);
        marker.visible = true;
      } else {
        marker.visible = false;
      }
    }

    if (preview.corners.length === 1 && hasResolvedCursor) {
      const c0 = preview.corners[0];
      edgeGuidePositions[0] = c0.x;
      edgeGuidePositions[1] = c0.y + 0.008;
      edgeGuidePositions[2] = c0.z;
      edgeGuidePositions[3] = resolvedCursorPoint.x;
      edgeGuidePositions[4] = resolvedCursorPoint.y + 0.008;
      edgeGuidePositions[5] = resolvedCursorPoint.z;
      (edgeGuideGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      edgeGuideMat.color.setHex(preview.valid ? 0x9df7c4 : 0xf4c562);
      edgeGuideLine.visible = true;
    } else if (preview.corners.length >= 2) {
      const c0 = preview.corners[0];
      const c1 = preview.corners[1];
      edgeGuidePositions[0] = c0.x;
      edgeGuidePositions[1] = c0.y + 0.008;
      edgeGuidePositions[2] = c0.z;
      edgeGuidePositions[3] = c1.x;
      edgeGuidePositions[4] = c1.y + 0.008;
      edgeGuidePositions[5] = c1.z;
      (edgeGuideGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      edgeGuideMat.color.setHex(0x9df7c4);
      edgeGuideLine.visible = true;
    } else {
      edgeGuideLine.visible = false;
    }

    if (preview.hasRectangle && preview.width > 0.02 && preview.depth > 0.02) {
      customRectGroup.position.copy(preview.center);
      customRectGroup.rotation.set(0, preview.yawRadians, 0);
      customPadMesh.scale.set(preview.width, 1, preview.depth);
      customOutlineMesh.scale.set(preview.width, 1, preview.depth);
      customPadMat.color.setHex(preview.valid ? 0x4cd38a : 0xf4b956);
      customOutlineMat.color.setHex(preview.valid ? 0x9df7c4 : 0xffd166);
      customKeepReticleMesh.visible = preview.valid;
      customRectGroup.visible = true;
    } else {
      customRectGroup.visible = false;
    }
  }

  function pickHighlightedCandidate(): CachedCandidate | null {
    if (hasHandPointer) {
      const handCandidate = intersectHandPointerWithCandidates();
      if (handCandidate) return handCandidate;
      if (hasHandHit) return null;
    }
    if (cachedCandidates.length === 0) return null;
    const hit = hitTest.result();
    if (hit) {
      let bestHitCandidate: CachedCandidate | null = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < cachedCandidates.length; i += 1) {
        const entry = cachedCandidates[i];
        _scratchVecA.copy(hit.position).applyMatrix4(entry.inverseWorld);
        if (Math.abs(_scratchVecA.y) > 0.14) continue;
        const signed = signedDistanceToLocalPolygonXZ(
          entry.spec.polygonXZ,
          _scratchVecA.x,
          _scratchVecA.z,
        );
        if (signed <= 0.12) {
          const distSq = _scratchVecA.x * _scratchVecA.x + _scratchVecA.z * _scratchVecA.z;
          if (signed <= 0 || distSq < bestDistSq) {
            bestDistSq = distSq;
            bestHitCandidate = entry;
            if (signed <= 0) break;
          }
        }
      }
      if (bestHitCandidate) return bestHitCandidate;
    }
    return cachedCandidates[0];
  }

  function evaluateRoomScanStatus(
    frame: XRFrame | null | undefined,
    session: XRSession | null,
  ): void {
    const features = session?.enabledFeatures;
    const hasPlanes = hasSessionFeature(session, 'plane-detection');
    const hasMeshes = hasSessionFeature(session, 'mesh-detection');
    const planesSupported = features ? hasPlanes : frame?.detectedPlanes !== undefined;
    const meshesSupported = features ? hasMeshes : frame?.detectedMeshes !== undefined;

    if (!planesSupported && !meshesSupported) {
      roomScanStatus = 'unavailable';
    } else if (roomScan.surfaces.size === 0) {
      roomScanStatus = 'empty';
    } else {
      roomScanStatus = 'available';
    }
  }

  function buildVirtualSurfaceAtViewer(viewerPose?: ArenaViewerPose): ArenaSurfaceSpec {
    const posePos = viewerPose?.position ?? anchorViewerPosition;
    const poseYaw = viewerPose?.yaw ?? anchorViewerYaw;
    if (viewerPose) {
      anchorViewerPosition.copy(viewerPose.position);
      anchorViewerYaw = viewerPose.yaw;
      hasExplicitViewerPose = true;
    }

    const dirX = -Math.sin(poseYaw);
    const dirZ = -Math.cos(poseYaw);
    const dirLen = Math.hypot(dirX, dirZ);
    const nx = dirLen > 1e-4 ? dirX / dirLen : 0;
    const nz = dirLen > 1e-4 ? dirZ / dirLen : -1;

    const clearanceM = seatedSettings.tableDistanceCm * 0.01;
    const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
    const centerDistance = clearanceM + virtualDepth * 0.5;
    const origin = new THREE.Vector3(
      posePos.x + nx * centerDistance,
      floorY + virtualElevation,
      posePos.z + nz * centerDistance,
    );

    return createVirtualArenaSurface(virtualWidth, virtualDepth, virtualElevation, origin, poseYaw);
  }

  function lockArenaSpec(spec: ArenaSurfaceSpec, preserveUserPose = false): void {
    currentSpec = spec;
    state = 'placed';
    userAdjustedPose = preserveUserPose;
    calibrator.reset();
    manualPlaneHeightOffset = 0;
    hasDirectCursor = false;
    hasResolvedCursor = false;
    hideCustomCalibrationVisuals();
    previewGroup.visible = false;
    candidatePreviewRoot.visible = false;
    spec.worldMatrix.decompose(basePosition, baseQuaternion, _scratchScale);
    syncVirtualTableGeometry(spec);
    applyRootTransformWithSeatedOffset();
  }

  function synthesizeRestoredSpec(uuid: string | null): ArenaSurfaceSpec {
    if (uuid && specStorage) {
      const saved = specStorage.load(uuid);
      if (saved) {
        saved.worldMatrix.copy(arenaRoot.matrix);
        return saved;
      }
    }

    // Try matching a currently tracked room-scan surface near the restored anchor
    const floorY = resolveEffectiveFloorY();
    if (cachedCandidates.length === 0 && roomScan.surfaces.size > 0) {
      rebuildCandidates();
    }
    let matched: ArenaSurfaceSpec | null = null;
    let bestDist = 0.45;
    for (let i = 0; i < cachedCandidates.length; i += 1) {
      const cand = cachedCandidates[i];
      cand.spec.worldMatrix.decompose(_scratchPos, _scratchQuat, _scratchScale);
      const dist = _scratchPos.distanceTo(basePosition);
      if (dist < bestDist) {
        bestDist = dist;
        matched = cand.spec;
      }
    }
    if (matched) {
      return {
        ...matched,
        worldMatrix: arenaRoot.matrix.clone(),
      };
    }

    const refFloorY = floorY ?? 0;
    const elevation = Math.max(0, basePosition.y - refFloorY);
    const elevated = elevation > ELEVATED_THRESHOLD_METERS;
    const hw = DEFAULT_FALLBACK_RESTORE_WIDTH * 0.5;
    const hd = DEFAULT_FALLBACK_RESTORE_DEPTH * 0.5;
    const polygonXZ = [
      { x: -hw, z: -hd },
      { x: hw, z: -hd },
      { x: hw, z: hd },
      { x: -hw, z: hd },
    ];
    const climbEdges: ArenaSurfaceSpec['climbEdges'][number][] = elevated
      ? polygonXZ.map((a, idx) => {
          const b = polygonXZ[(idx + 1) % polygonXZ.length];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const length = Math.hypot(dx, dz);
          return {
            id: `edge-${idx}`,
            start: new THREE.Vector3(a.x, 0, a.z),
            end: new THREE.Vector3(b.x, 0, b.z),
            outwardNormal: new THREE.Vector3(dz / length, 0, -dx / length),
            length,
            dropHeight: elevation,
          };
        })
      : [];

    return {
      surfaceKind: elevated ? 'table' : 'floor',
      worldMatrix: arenaRoot.matrix.clone(),
      width: DEFAULT_FALLBACK_RESTORE_WIDTH,
      depth: DEFAULT_FALLBACK_RESTORE_DEPTH,
      polygonXZ,
      elevated,
      elevationAboveFloor: elevation,
      climbEdges,
    };
  }

  function captureViewerPose(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
  ): boolean {
    if (!frame || !referenceSpace || typeof frame.getViewerPose !== 'function') return false;
    let viewerPose: XRViewerPose | null | undefined;
    try {
      viewerPose = frame.getViewerPose(referenceSpace);
    } catch {
      return false;
    }
    if (!viewerPose) return false;
    const t = viewerPose.transform;
    _scratchViewerPos.set(t.position.x, t.position.y, t.position.z);
    _scratchViewerQuat.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
    _scratchEuler.setFromQuaternion(_scratchViewerQuat, 'YXZ');
    anchorViewerPosition.copy(_scratchViewerPos);
    anchorViewerYaw = _scratchEuler.y;
    return true;
  }

  function buildHitFallbackSpec(
    hitPos: THREE.Vector3,
    hitNormal: THREE.Vector3,
    hitMatrix: THREE.Matrix4,
  ): ArenaSurfaceSpec | null {
    if (hitNormal.y <= MIN_WORLD_NORMAL_Y) return null;
    const floorY = resolveEffectiveFloorY() ?? 0;
    const elevation = Math.max(0, hitPos.y - floorY);
    const elevated = elevation > ELEVATED_THRESHOLD_METERS;
    const hw = 0.5;
    const hd = 0.4;
    const polygonXZ = [
      { x: -hw, z: -hd },
      { x: hw, z: -hd },
      { x: hw, z: hd },
      { x: -hw, z: hd },
    ];
    hitMatrix.decompose(_scratchPos, _scratchQuat, _scratchScale);
    _scratchEuler.setFromQuaternion(_scratchQuat, 'YXZ');
    const worldMatrix = new THREE.Matrix4().makeRotationY(_scratchEuler.y).setPosition(hitPos);
    const climbEdges: ArenaSurfaceSpec['climbEdges'][number][] = elevated
      ? polygonXZ.map((a, idx) => {
          const b = polygonXZ[(idx + 1) % polygonXZ.length];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const length = Math.hypot(dx, dz);
          return {
            id: `edge-${idx}`,
            start: new THREE.Vector3(a.x, 0, a.z),
            end: new THREE.Vector3(b.x, 0, b.z),
            outwardNormal: new THREE.Vector3(dz / length, 0, -dx / length),
            length,
            dropHeight: elevation,
          };
        })
      : [];

    return {
      surfaceKind: elevated ? 'table' : 'floor',
      worldMatrix,
      width: hw * 2,
      depth: hd * 2,
      polygonXZ,
      elevated,
      elevationAboveFloor: elevation,
      climbEdges,
    };
  }

  async function tryRestorePersistentAnchor(session: XRSession): Promise<boolean> {
    if (disposed || mode === 'vr') return false;
    const myGeneration = sessionGeneration;
    const stored = options.anchorStorage?.load() ?? [];
    const known = session.persistentAnchors ? Array.from(session.persistentAnchors) : [];
    const candidates = stored.length > 0 ? stored : known;
    if (candidates.length === 0) return false;

    // Pick the newest known (or newest stored) handle to bind onto arenaRoot
    let targetUuid: string | null = null;
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const candidate = candidates[i];
      if (known.length === 0 || known.includes(candidate)) {
        targetUuid = candidate;
        break;
      }
    }
    if (!targetUuid && candidates.length > 0) {
      targetUuid = candidates[candidates.length - 1];
    }

    const restoredCount = await anchors.restoreAll(session, (uuid) =>
      uuid === targetUuid ? arenaRoot : null,
    );
    if (disposed || myGeneration !== sessionGeneration || restoredCount === 0) {
      return false;
    }

    const handle: AnchorHandle | null = anchors.handle(arenaRoot);
    if (!handle) return false;

    anchorUuid = handle.uuid ?? targetUuid;
    arenaRoot.updateMatrix();
    arenaRoot.matrix.decompose(basePosition, baseQuaternion, _scratchScale);
    const savedSpec = anchorUuid && specStorage ? specStorage.load(anchorUuid) : null;
    if (savedSpec) {
      savedSpec.worldMatrix.copy(arenaRoot.matrix);
      pendingRestoreSpecRefresh = false;
      lockArenaSpec(savedSpec);
    } else {
      pendingRestoreSpecRefresh = true;
      lockArenaSpec(synthesizeRestoredSpec(anchorUuid));
    }
    return true;
  }

  async function enterMode(
    nextMode: ArenaMode,
    session?: XRSession | null,
    viewerPose?: ArenaViewerPose,
  ): Promise<void> {
    if (disposed) return;
    sessionGeneration += 1;
    const myGeneration = sessionGeneration;

    mode = nextMode;
    activeSession = session ?? null;
    hasCapturedXrViewerPose = false;
    highlightedCandidate = null;
    pendingRestoreSpecRefresh = false;
    userAdjustedPose = false;

    if (viewerPose) {
      anchorViewerPosition.copy(viewerPose.position);
      anchorViewerYaw = viewerPose.yaw;
      hasExplicitViewerPose = true;
    } else {
      hasExplicitViewerPose = false;
      anchorViewerPosition.set(0, DEFAULT_EYE_HEIGHT_METERS, 0);
      anchorViewerYaw = 0;
    }

    const detaching = anchors.detach(arenaRoot, { forget: false });
    anchorUuid = null;

    if (nextMode === 'vr') {
      hitTest.stop();
      roomScanStatus = 'unavailable';
      previewGroup.visible = false;
      candidatePreviewRoot.visible = false;
      vrEnvController.select('dark_fantasy_hall', { enabled: true });
      const vrSpec = buildVirtualSurfaceAtViewer(viewerPose);
      lockArenaSpec(vrSpec);
      await detaching;
      return;
    }

    // MR Mode: ensure passthrough is completely unobstructed by VR geometry
    vrEnvController.select(null, { enabled: false });
    currentSpec = null;
    calibrator.reset();
    calibrator.setMode('auto');
    manualPlaneHeightOffset = 0;
    hasDirectCursor = false;
    hasResolvedCursor = false;
    hideCustomCalibrationVisuals();
    syncVirtualTableGeometry(null);
    state = 'scanning';
    previewGroup.visible = true;
    candidatesDirty = true;

    if (session) {
      evaluateRoomScanStatus(null, session);
      const hitStart = hitTest.start(session, 'viewer');
      await detaching;
      if (disposed || myGeneration !== sessionGeneration) return;
      const restored = await tryRestorePersistentAnchor(session);
      if (restored) {
        hitTest.stop('viewer');
      } else {
        await hitStart;
      }
    } else {
      roomScanStatus = 'empty';
      await detaching;
    }
  }

  async function exitMode(): Promise<void> {
    if (disposed) return;
    sessionGeneration += 1;
    activeSession = null;
    mode = null;
    state = 'scanning';
    roomScanStatus = 'unavailable';
    currentSpec = null;
    anchorUuid = null;
    highlightedCandidate = null;
    pendingRestoreSpecRefresh = false;
    hasCapturedXrViewerPose = false;
    userAdjustedPose = false;
    hitTest.stop();
    calibrator.reset();
    calibrator.setMode('auto');
    manualPlaneHeightOffset = 0;
    hasDirectCursor = false;
    hasResolvedCursor = false;
    hideCustomCalibrationVisuals();
    previewGroup.visible = false;
    candidatePreviewRoot.visible = false;
    syncVirtualTableGeometry(null);
    vrEnvController.select(null, { enabled: false });
    await anchors.detach(arenaRoot, { forget: false });
  }

  async function confirmPlacement(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    candidate?: ArenaCandidateSurface | ArenaSurfaceSpec,
  ): Promise<ArenaSurfaceSpec | null> {
    if (disposed) return null;

    if (frame && referenceSpace && !hasExplicitViewerPose) {
      if (captureViewerPose(frame, referenceSpace)) {
        hasCapturedXrViewerPose = true;
      }
    }

    if (mode === 'vr') {
      const vrChosen =
        candidate !== undefined
          ? 'spec' in candidate
            ? candidate.spec
            : candidate
          : (currentSpec ?? buildVirtualSurfaceAtViewer());
      lockArenaSpec(vrChosen, userAdjustedPose);
      return vrChosen;
    }

    let chosenSpec: ArenaSurfaceSpec | null = null;
    let isExplicitCustomSpec = false;
    if (candidate) {
      if ('spec' in candidate) {
        chosenSpec = candidate.spec;
      } else {
        chosenSpec = candidate;
        isExplicitCustomSpec = true;
      }
    } else {
      if (candidatesDirty) rebuildCandidates();
      const picked = highlightedCandidate ?? pickHighlightedCandidate();
      if (picked) {
        chosenSpec = picked.spec;
      } else if (hasHandPointer && hasHandHit) {
        chosenSpec = buildHitFallbackSpec(handHitPoint, handHitNormal, handHitMatrix);
      } else {
        const hit = hitTest.result();
        if (hit) {
          chosenSpec = buildHitFallbackSpec(hit.position, hit.normal, hit.matrix);
        }
      }
    }

    if (!chosenSpec) return null;

    const myGeneration = sessionGeneration;
    pendingRestoreSpecRefresh = false;
    lockArenaSpec(chosenSpec, isExplicitCustomSpec);

    if (frame && referenceSpace) {
      const attachMatrix = chosenSpec.worldMatrix.clone();
      const handle = await anchors.attach(
        arenaRoot,
        frame,
        { matrix: attachMatrix },
        referenceSpace,
        { persist: true },
      );
      if (disposed || myGeneration !== sessionGeneration || state !== 'placed') {
        return chosenSpec;
      }
      if (handle) {
        anchorUuid = handle.uuid;
        if (handle.uuid) {
          specStorage?.save(handle.uuid, chosenSpec);
        }
      }
    }

    return chosenSpec;
  }

  function placeVirtualFallback(
    viewerPose?: ArenaViewerPose,
    frame?: XRFrame | null,
    referenceSpace?: XRReferenceSpace | null,
  ): ArenaSurfaceSpec {
    const virtualSpec = buildVirtualSurfaceAtViewer(viewerPose);
    anchorUuid = null;
    pendingRestoreSpecRefresh = false;
    lockArenaSpec(virtualSpec);
    if (frame && referenceSpace) {
      const attachMatrix = virtualSpec.worldMatrix.clone();
      const myGeneration = sessionGeneration;
      void anchors
        .attach(arenaRoot, frame, { matrix: attachMatrix }, referenceSpace, { persist: true })
        .then((handle) => {
          if (disposed || myGeneration !== sessionGeneration || state !== 'placed') return;
          if (handle) {
            anchorUuid = handle.uuid;
            if (handle.uuid) {
              specStorage?.save(handle.uuid, virtualSpec);
            }
          }
        });
    }
    return virtualSpec;
  }

  async function repositionBase(): Promise<void> {
    if (disposed) return;
    if (mode === 'vr') {
      calibrator.reset();
      manualPlaneHeightOffset = 0;
      hideCustomCalibrationVisuals();
      if (!currentSpec) {
        currentSpec = buildVirtualSurfaceAtViewer();
        currentSpec.worldMatrix.decompose(basePosition, baseQuaternion, _scratchScale);
      } else {
        // Keep the existing VR war table visible at its current pose while adjusting height/distance.
        basePosition.copy(arenaRoot.position);
        baseQuaternion.copy(arenaRoot.quaternion);
        currentSpec.worldMatrix.compose(basePosition, baseQuaternion, _scratchScale.set(1, 1, 1));
      }
      userAdjustedPose = true;
      state = 'repositioning';
      syncVirtualTableGeometry(currentSpec);
      applyRootTransformWithSeatedOffset();
      return;
    }

    const previousUuid = anchorUuid;
    anchorUuid = null;
    currentSpec = null;
    pendingRestoreSpecRefresh = false;
    userAdjustedPose = false;
    calibrator.reset();
    manualPlaneHeightOffset = 0;
    hideCustomCalibrationVisuals();
    syncVirtualTableGeometry(null);
    state = 'repositioning';
    let hitStart: Promise<boolean> | null = null;
    if (mode === 'mr') {
      previewGroup.visible = true;
      if (activeSession) {
        hitStart = hitTest.start(activeSession, 'viewer');
      }
    }
    await anchors.detach(arenaRoot, { forget: true });
    if (hitStart) {
      await hitStart;
    }
    if (previousUuid) {
      specStorage?.remove?.(previousUuid);
    }
  }

  function nudgeTablePose(
    deltaDistanceMeters: number,
    deltaHeightMeters: number,
    deltaYawRadians = 0,
  ): boolean {
    if (disposed || !currentSpec) return false;
    if (
      !Number.isFinite(deltaDistanceMeters) ||
      !Number.isFinite(deltaHeightMeters) ||
      !Number.isFinite(deltaYawRadians)
    ) {
      return false;
    }
    if (!userAdjustedPose) {
      basePosition.copy(arenaRoot.position);
      baseQuaternion.copy(arenaRoot.quaternion);
    }
    const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
    let dirX = basePosition.x - anchorViewerPosition.x;
    let dirZ = basePosition.z - anchorViewerPosition.z;
    const horizLen = Math.hypot(dirX, dirZ);
    if (horizLen > 1e-4) {
      dirX /= horizLen;
      dirZ /= horizLen;
    } else {
      dirX = -Math.sin(anchorViewerYaw);
      dirZ = -Math.cos(anchorViewerYaw);
    }

    const minCenterDist = currentSpec.depth * 0.5 + 0.15;
    const maxCenterDist = currentSpec.depth * 0.5 + 2.2;
    const nextDist = clampFinite(
      horizLen + deltaDistanceMeters,
      minCenterDist,
      maxCenterDist,
      horizLen,
    );
    basePosition.x = anchorViewerPosition.x + dirX * nextDist;
    basePosition.z = anchorViewerPosition.z + dirZ * nextDist;
    basePosition.y = clampFinite(
      basePosition.y + deltaHeightMeters,
      floorY,
      floorY + 1.65,
      basePosition.y,
    );
    if (Math.abs(deltaYawRadians) > 1e-6) {
      _scratchQuat.setFromAxisAngle(_scratchVecB.set(0, 1, 0), deltaYawRadians);
      baseQuaternion.premultiply(_scratchQuat).normalize();
    }
    userAdjustedPose = true;
    syncSpecElevation(floorY);
    syncVirtualTableGeometry(currentSpec);
    applyRootTransformWithSeatedOffset();
    return true;
  }

  function translateTableWorld(deltaX: number, deltaY: number, deltaZ: number): boolean {
    if (disposed || !currentSpec) return false;
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY) || !Number.isFinite(deltaZ)) {
      return false;
    }
    if (!userAdjustedPose) {
      basePosition.copy(arenaRoot.position);
      baseQuaternion.copy(arenaRoot.quaternion);
    }
    const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
    let nextX = basePosition.x + deltaX;
    let nextZ = basePosition.z + deltaZ;
    const dx = nextX - anchorViewerPosition.x;
    const dz = nextZ - anchorViewerPosition.z;
    const horizDist = Math.hypot(dx, dz);
    const maxHorizDist = 2.6;
    if (horizDist > maxHorizDist) {
      const scale = maxHorizDist / horizDist;
      nextX = anchorViewerPosition.x + dx * scale;
      nextZ = anchorViewerPosition.z + dz * scale;
    }
    basePosition.set(
      nextX,
      clampFinite(basePosition.y + deltaY, floorY, floorY + 1.65, basePosition.y),
      nextZ,
    );
    userAdjustedPose = true;
    syncSpecElevation(floorY);
    syncVirtualTableGeometry(currentSpec);
    applyRootTransformWithSeatedOffset();
    return true;
  }

  function applySeatedSettings(
    settings: ArenaSeatedSettings,
    viewerPosition?: THREE.Vector3,
    viewerYaw?: number,
  ): void {
    const prev = seatedSettings;
    const next = normalizeSeatedSettings(settings, seatedSettings);
    const settingsChanged =
      prev.seatedMode !== next.seatedMode ||
      prev.tableDistanceCm !== next.tableDistanceCm ||
      prev.tableHeightOffsetCm !== next.tableHeightOffsetCm;
    seatedSettings = next;
    const explicitPosePassed =
      viewerPosition !== undefined || (viewerYaw !== undefined && Number.isFinite(viewerYaw));
    if (viewerPosition) {
      anchorViewerPosition.copy(viewerPosition);
      hasExplicitViewerPose = true;
    }
    if (viewerYaw !== undefined && Number.isFinite(viewerYaw)) {
      anchorViewerYaw = viewerYaw;
      hasExplicitViewerPose = true;
    }
    if (settingsChanged || explicitPosePassed) {
      userAdjustedPose = false;
    }
    applyRootTransformWithSeatedOffset();
  }

  function update(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    dt: number,
  ): void {
    if (disposed) return;

    if (mode === 'vr') {
      if (!hasExplicitViewerPose && frame && referenceSpace) {
        const firstCapture = !hasCapturedXrViewerPose;
        if (firstCapture || state === 'repositioning') {
          if (captureViewerPose(frame, referenceSpace)) {
            hasCapturedXrViewerPose = true;
            if (firstCapture && !userAdjustedPose && currentSpec?.surfaceKind === 'virtual') {
              const clearanceM = seatedSettings.tableDistanceCm * 0.01;
              const dirX = -Math.sin(anchorViewerYaw);
              const dirZ = -Math.cos(anchorViewerYaw);
              const centerDistance = clearanceM + currentSpec.depth * 0.5;
              basePosition.set(
                anchorViewerPosition.x + dirX * centerDistance,
                currentSpec.elevationAboveFloor,
                anchorViewerPosition.z + dirZ * centerDistance,
              );
              baseQuaternion.setFromAxisAngle(_scratchVecB.set(0, 1, 0), anchorViewerYaw);
              currentSpec.worldMatrix.compose(
                basePosition,
                baseQuaternion,
                _scratchScale.set(1, 1, 1),
              );
              applyRootTransformWithSeatedOffset();
            }
          }
        }
      }
      vrEnvController.update(dt);
      return;
    }

    if (mode !== 'mr' || !frame || !referenceSpace) return;

    if (
      !hasExplicitViewerPose &&
      (!hasCapturedXrViewerPose || state === 'scanning' || state === 'repositioning')
    ) {
      if (captureViewerPose(frame, referenceSpace)) {
        hasCapturedXrViewerPose = true;
      }
    }

    roomScan.update(frame, referenceSpace);
    evaluateRoomScanStatus(frame, frame.session ?? activeSession);

    if (candidatesDirty) {
      rebuildCandidates();
    } else if (cachedCandidates.length > 0) {
      syncCandidateMatrices();
    }

    if (state === 'scanning' || state === 'repositioning') {
      previewGroup.visible = true;
      hitTest.update(frame, referenceSpace);
      highlightedCandidate = pickHighlightedCandidate();

      const floorY = resolveEffectiveFloorY() ?? 0;
      nearestScannedSurfaceY = hasDirectCursor
        ? findNearestScannedSurfaceYAt(directCursorPoint)
        : null;

      if (hasDirectCursor) {
        resolvedCursorPoint.copy(directCursorPoint);
        if (
          nearestScannedSurfaceY !== null &&
          Math.abs(resolvedCursorPoint.y - nearestScannedSurfaceY) <= 0.035
        ) {
          resolvedCursorPoint.y = nearestScannedSurfaceY;
        }
        hasResolvedCursor = true;
        placementRayLine.visible = false;
        hitTest.reticle.visible = false;
      } else if (hasHandPointer && hasHandHit) {
        resolvedCursorPoint.copy(handHitPoint);
        hasResolvedCursor = true;
        placementRayPositions[0] = handPointerOrigin.x;
        placementRayPositions[1] = handPointerOrigin.y;
        placementRayPositions[2] = handPointerOrigin.z;
        placementRayPositions[3] = handHitPoint.x;
        placementRayPositions[4] = handHitPoint.y;
        placementRayPositions[5] = handHitPoint.z;
        (placementRayGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        placementRayLine.visible = true;
        hitTest.reticle.position.copy(handHitPoint);
        hitTest.reticle.visible = true;
      } else {
        hasResolvedCursor = false;
        placementRayLine.visible = false;
      }

      const calPreview = calibrator.updateHover(
        hasResolvedCursor ? resolvedCursorPoint : null,
        floorY,
        anchorViewerPosition,
      );
      syncCustomCalibrationVisuals(calPreview);

      const suppressAutoPreview =
        calPreview.phase !== 'idle' || calPreview.mode === 'corners' || calPreview.hasRectangle;
      if (suppressAutoPreview) {
        candidatePreviewRoot.visible = false;
      } else {
        updatePreviewVisual(highlightedCandidate?.spec ?? null);
      }
    } else {
      previewGroup.visible = false;
      candidatePreviewRoot.visible = false;
      placementRayLine.visible = false;
      hideCustomCalibrationVisuals();
      hasResolvedCursor = false;
      nearestScannedSurfaceY = null;
    }

    anchors.update(frame, referenceSpace);
    if (state === 'placed' && anchors.isTracked(arenaRoot)) {
      arenaRoot.updateMatrix();
      basePosition.copy(arenaRoot.position);
      baseQuaternion.copy(arenaRoot.quaternion);
      if (pendingRestoreSpecRefresh) {
        pendingRestoreSpecRefresh = false;
        currentSpec = synthesizeRestoredSpec(anchorUuid);
        syncVirtualTableGeometry(currentSpec);
      } else if (currentSpec) {
        currentSpec.worldMatrix.compose(basePosition, baseQuaternion, _scratchScale.set(1, 1, 1));
      }
      applyRootTransformWithSeatedOffset();
    }
  }

  function getCandidateSurfaces(): readonly ArenaCandidateSurface[] {
    if (candidatesDirty) {
      rebuildCandidates();
    }
    return publicCandidates;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    sessionGeneration += 1;
    unsubscribeRoomChange();
    roomScan.dispose();
    hitTest.dispose();
    anchors.dispose();
    vrEnvController.dispose();

    if (previewPadMesh) {
      previewPadMesh.geometry.dispose();
      previewPadMesh = null;
    }
    if (previewOutlineMesh) {
      previewOutlineMesh.geometry.dispose();
      previewOutlineMesh = null;
    }
    keepReticleGeo.dispose();
    placementRayGeo.dispose();
    placementRayMat.dispose();
    previewPadMaterial.dispose();
    previewOutlineMaterial.dispose();
    keepReticleMaterial.dispose();
    customPadGeo.dispose();
    customPadMat.dispose();
    customOutlineGeo.dispose();
    customOutlineMat.dispose();
    customKeepReticleGeo.dispose();
    customKeepReticleMat.dispose();
    cornerRingGeo.dispose();
    cornerPinGeo.dispose();
    cornerMarkerMat.dispose();
    edgeGuideGeo.dispose();
    edgeGuideMat.dispose();
    fingertipCursorGeo.dispose();
    fingertipCursorMat.dispose();

    disposeObjectTree(virtualTableGroup);
    arenaRoot.removeFromParent();
    previewGroup.removeFromParent();
    vrWorldGroup.removeFromParent();
    cachedCandidates.length = 0;
    publicCandidates.length = 0;
  }

  return {
    get root() {
      return arenaRoot;
    },
    arenaRoot,
    previewGroup,
    vrWorldGroup,
    roomScan,
    hitTest,
    anchors,
    get mode() {
      return mode;
    },
    get spec() {
      return currentSpec;
    },
    get state() {
      return state;
    },
    get roomScanStatus() {
      return roomScanStatus;
    },
    get anchorUuid() {
      return anchorUuid;
    },
    get seatedSettings() {
      return seatedSettings;
    },
    get placementMode() {
      return calibrator.mode;
    },
    get calibrationPreview() {
      return calibrator.getPreview();
    },
    get hasHighlightedCandidate() {
      return highlightedCandidate !== null;
    },
    get resolvedPlacementCursor() {
      return hasResolvedCursor ? resolvedCursorPoint : null;
    },
    get nearestScannedSurfaceY() {
      return nearestScannedSurfaceY;
    },
    get manualPlaneY() {
      const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
      return clampFinite(
        floorY + virtualElevation + manualPlaneHeightOffset,
        floorY,
        floorY + 1.65,
        floorY + virtualElevation,
      );
    },
    get tableHeightMeters() {
      const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
      if (currentSpec) {
        return Math.max(0, arenaRoot.position.y - floorY);
      }
      return clampFinite(virtualElevation + manualPlaneHeightOffset, 0, 1.65, virtualElevation);
    },
    get tableDistanceMeters() {
      if (!currentSpec) return seatedSettings.tableDistanceCm * 0.01;
      return computeNearestArenaEdgeDistanceXZ(
        currentSpec,
        arenaRoot.matrixWorld,
        anchorViewerPosition,
      );
    },
    get viewerPosition() {
      return anchorViewerPosition;
    },
    get viewerYaw() {
      return anchorViewerYaw;
    },
    enterMode,
    exitMode,
    tryRestorePersistentAnchor,
    update,
    confirmPlacement,
    placeVirtualFallback,
    repositionBase,
    setPlacementPointer(origin, direction) {
      if (origin && direction && direction.lengthSq() > 1e-8) {
        handPointerOrigin.copy(origin);
        handPointerDirection.copy(direction).normalize();
        hasHandPointer = true;
      } else {
        hasHandPointer = false;
        hasHandHit = false;
        placementRayLine.visible = false;
      }
    },
    setDirectCursor(point) {
      if (point) {
        directCursorPoint.copy(point);
        hasDirectCursor = true;
      } else {
        hasDirectCursor = false;
        fingertipCursorMesh.visible = false;
      }
    },
    setPlacementMode(nextMode) {
      calibrator.setMode(nextMode);
      syncCustomCalibrationVisuals(calibrator.getPreview());
    },
    adjustManualPlaneHeight(deltaMeters) {
      if (!Number.isFinite(deltaMeters)) return;
      manualPlaneHeightOffset = clampFinite(
        manualPlaneHeightOffset + deltaMeters,
        -virtualElevation,
        0.8,
        0,
      );
    },
    snapToFloor() {
      const floorY = mode === 'mr' ? (resolveEffectiveFloorY() ?? 0) : 0;
      manualPlaneHeightOffset = -virtualElevation;
      if (mode === 'vr' && currentSpec) {
        if (!userAdjustedPose) {
          basePosition.copy(arenaRoot.position);
          baseQuaternion.copy(arenaRoot.quaternion);
        }
        basePosition.y = floorY;
        userAdjustedPose = true;
        syncSpecElevation(floorY);
        syncVirtualTableGeometry(currentSpec);
        applyRootTransformWithSeatedOffset();
      }
    },
    nudgeTablePose,
    translateTableWorld,
    resetCalibration() {
      calibrator.reset();
      syncCustomCalibrationVisuals(calibrator.getPreview());
    },
    undoCalibrationCorner() {
      const undone = calibrator.undoCorner();
      if (undone) {
        syncCustomCalibrationVisuals(calibrator.getPreview());
      }
      return undone;
    },
    addCalibrationCorner(point) {
      const target = point ?? (hasResolvedCursor ? resolvedCursorPoint : null);
      if (!target) {
        return {
          accepted: false,
          completed: false,
          cornerCount: calibrator.cornerCount,
          spec: null,
          reason: 'too_close',
        };
      }
      const floorY = resolveEffectiveFloorY() ?? 0;
      const outcome = calibrator.addCorner(target, floorY, anchorViewerPosition);
      syncCustomCalibrationVisuals(calibrator.getPreview());
      return outcome;
    },
    beginCalibrationDrag(point, yawRadians) {
      const target = point ?? (hasResolvedCursor ? resolvedCursorPoint : null);
      if (!target) return false;
      calibrator.beginDrag(target, yawRadians ?? anchorViewerYaw);
      return true;
    },
    updateCalibrationDrag(point, yawDeltaRadians = 0) {
      const target = point ?? (hasResolvedCursor ? resolvedCursorPoint : null);
      if (!target) return;
      calibrator.updateDrag(target, yawDeltaRadians);
      syncCustomCalibrationVisuals(calibrator.getPreview());
    },
    endCalibrationDrag() {
      const floorY = resolveEffectiveFloorY() ?? 0;
      const outcome = calibrator.endDrag(floorY);
      syncCustomCalibrationVisuals(calibrator.getPreview());
      return outcome;
    },
    applySeatedSettings,
    getCandidateSurfaces,
    dispose,
  };
}
