import {
  type ArenaSurfaceSpec,
  createDepthOcclusion,
  type DepthOcclusion,
  type DepthSource,
  PortalOcclusion,
  type PortalOpening,
  type RoomScan,
  type RoomSurface,
} from '@par/xr-workspace';
import * as THREE from 'three';
import type { RoomOcclusionMode } from '../persist/settings.ts';

export type ActiveDepthSource = DepthSource | 'mesh';

export const DEFAULT_DEPTH_SOFTNESS = 0.025;
export const DEFAULT_PORTAL_CAPACITY = 8;
export const SHADOW_CATCHER_OPACITY = 0.42;

export interface ArenaOcclusionOptions {
  mode?: RoomOcclusionMode;
  roomMeshOverlay?: boolean;
  softness?: number;
  portalCapacity?: number;
  arenaRoot?: THREE.Object3D;
  occluderParent?: THREE.Object3D;
  keepThreeDepthMesh?: boolean;
  binding?: XRWebGLBinding;
  depthOcclusion?: DepthOcclusion;
  portalOcclusion?: PortalOcclusion;
}

export interface ArenaOcclusion {
  readonly mode: RoomOcclusionMode;
  readonly roomMeshOverlay: boolean;
  readonly activeDepthSource: ActiveDepthSource;
  readonly shadowCatcher: THREE.Mesh<THREE.BufferGeometry, THREE.ShadowMaterial>;
  readonly meshOccluderGroup: THREE.Group;
  readonly roomOverlayGroup: THREE.Group;
  readonly depthOcclusion: DepthOcclusion;
  readonly portalOcclusion: PortalOcclusion;
  setMode(mode: RoomOcclusionMode): void;
  setRoomMeshOverlay(enabled: boolean): void;
  applyMaterial<T extends THREE.Material>(material: T): T;
  maskRoot(root: THREE.Object3D): void;
  setArenaFootprint(spec: ArenaSurfaceSpec | null): void;
  registerPortalOpening(mouth: THREE.Object3D, radius: number): () => void;
  registerPortalOpening(opening: PortalOpening): () => void;
  removePortalOpening(mouth: THREE.Object3D): boolean;
  getPortalOpenings(): readonly PortalOpening[];
  update(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    roomScan?: RoomScan | null,
  ): ActiveDepthSource;
  resetSession(): void;
  dispose(): void;
}

interface OccluderEntry {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  lastChangedTime: number;
  seenStamp: number;
  footprintVersion: number;
  hasGeometry: boolean;
}

interface ArenaSurfaceExclusionBounds {
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly isFloor: boolean;
}

const CLEAR_DEPTH_FRAME = {
  session: {
    enabledFeatures: [] as string[],
    depthUsage: 'cpu-optimized' as const,
  },
} as unknown as XRFrame;

const DUMMY_REFERENCE_SPACE = {} as XRReferenceSpace;
const ROOM_FLOOR_NORMAL_Y_THRESHOLD = 0.7;
const ARENA_SURFACE_NORMAL_Y_THRESHOLD = 0.65;
const ROOM_FLOOR_MAX_ABOVE_Y = 0.14;
const ARENA_FOOTPRINT_MARGIN_METERS = 0.25;
const ARENA_SURFACE_BELOW_TOLERANCE = 0.04;
const ARENA_SURFACE_ABOVE_TOLERANCE = 0.16;
const ARENA_DEPTH_FLOOR_BIAS_METERS = 0.07;

const _triV0 = new THREE.Vector3();
const _triV1 = new THREE.Vector3();
const _triV2 = new THREE.Vector3();
const _triEdge1 = new THREE.Vector3();
const _triEdge2 = new THREE.Vector3();
const _triNormal = new THREE.Vector3();

function buildMeshSurfaceGeometry(surface: RoomSurface): THREE.BufferGeometry | null {
  if (surface.vertices.length < 9) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(surface.vertices, 3));
  if (surface.indices.length >= 3) {
    geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Strips floor-level horizontal triangles (which on Quest 3 often float 2-6 cm above `local-floor`
 * in the combined global room mesh) and horizontal triangles overlapping the active arena surface
 * so real furniture/walls still occlude while enemies and portals standing on the floor are never
 * clipped at the ankles.
 */
function buildFilteredOccluderGeometry(
  surface: RoomSurface,
  floorRefY: number,
  arenaBounds: ArenaSurfaceExclusionBounds | null,
): THREE.BufferGeometry | null {
  const verts = surface.vertices;
  if (verts.length < 9) return null;
  const indices = surface.indices;
  const hasIndices = indices.length >= 3;
  const triCount = hasIndices ? Math.floor(indices.length / 3) : Math.floor(verts.length / 9);
  if (triCount <= 0) return null;

  const mat = surface.matrix;
  const floorCutoffY =
    (arenaBounds?.isFloor ? Math.max(floorRefY, arenaBounds.centerY) : floorRefY) +
    ROOM_FLOOR_MAX_ABOVE_Y;

  const keptIndices: number[] = [];
  for (let t = 0; t < triCount; t += 1) {
    const i0 = hasIndices ? indices[t * 3] : t * 3;
    const i1 = hasIndices ? indices[t * 3 + 1] : t * 3 + 1;
    const i2 = hasIndices ? indices[t * 3 + 2] : t * 3 + 2;
    const o0 = i0 * 3;
    const o1 = i1 * 3;
    const o2 = i2 * 3;
    if (o0 + 2 >= verts.length || o1 + 2 >= verts.length || o2 + 2 >= verts.length) continue;

    _triV0.set(verts[o0], verts[o0 + 1], verts[o0 + 2]).applyMatrix4(mat);
    _triV1.set(verts[o1], verts[o1 + 1], verts[o1 + 2]).applyMatrix4(mat);
    _triV2.set(verts[o2], verts[o2 + 1], verts[o2 + 2]).applyMatrix4(mat);

    _triEdge1.subVectors(_triV1, _triV0);
    _triEdge2.subVectors(_triV2, _triV0);
    _triNormal.crossVectors(_triEdge1, _triEdge2);
    const areaLen = _triNormal.length();
    if (areaLen < 1e-8) continue;
    const absNy = Math.abs(_triNormal.y) / areaLen;

    const minY = Math.min(_triV0.y, _triV1.y, _triV2.y);
    const maxY = Math.max(_triV0.y, _triV1.y, _triV2.y);

    // Drop room-floor triangles anywhere in the scan so floating carpet mesh cannot clip feet.
    if (absNy >= ROOM_FLOOR_NORMAL_Y_THRESHOLD && maxY <= floorCutoffY) {
      continue;
    }

    // Drop horizontal triangles intersecting the placed arena surface (e.g. noisy tabletop mesh).
    if (
      arenaBounds &&
      absNy >= ARENA_SURFACE_NORMAL_Y_THRESHOLD &&
      minY >= arenaBounds.centerY - ARENA_SURFACE_BELOW_TOLERANCE &&
      maxY <= arenaBounds.centerY + ARENA_SURFACE_ABOVE_TOLERANCE
    ) {
      const cx = (_triV0.x + _triV1.x + _triV2.x) / 3;
      const cz = (_triV0.z + _triV1.z + _triV2.z) / 3;
      const inFootprint =
        (Math.abs(cx - arenaBounds.centerX) <= arenaBounds.halfWidth &&
          Math.abs(cz - arenaBounds.centerZ) <= arenaBounds.halfDepth) ||
        (Math.abs(_triV0.x - arenaBounds.centerX) <= arenaBounds.halfWidth &&
          Math.abs(_triV0.z - arenaBounds.centerZ) <= arenaBounds.halfDepth) ||
        (Math.abs(_triV1.x - arenaBounds.centerX) <= arenaBounds.halfWidth &&
          Math.abs(_triV1.z - arenaBounds.centerZ) <= arenaBounds.halfDepth) ||
        (Math.abs(_triV2.x - arenaBounds.centerX) <= arenaBounds.halfWidth &&
          Math.abs(_triV2.z - arenaBounds.centerZ) <= arenaBounds.halfDepth);
      if (inFootprint) {
        continue;
      }
    }

    keptIndices.push(i0, i1, i2);
  }

  if (keptIndices.length < 3) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geometry.setIndex(keptIndices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildFootprintGeometry(spec: ArenaSurfaceSpec): THREE.BufferGeometry {
  if (spec.polygonXZ.length >= 3) {
    const shape = new THREE.Shape();
    for (let i = 0; i < spec.polygonXZ.length; i += 1) {
      const p = spec.polygonXZ[i];
      if (i === 0) shape.moveTo(p.x, -p.z);
      else shape.lineTo(p.x, -p.z);
    }
    shape.closePath();
    const geometry = new THREE.ShapeGeometry(shape);
    geometry.rotateX(-Math.PI / 2);
    geometry.computeBoundingBox();
    return geometry;
  }
  const geometry = new THREE.PlaneGeometry(Math.max(0.01, spec.width), Math.max(0.01, spec.depth));
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingBox();
  return geometry;
}

export function createArenaOcclusion(
  renderer: THREE.WebGLRenderer,
  options: ArenaOcclusionOptions = {},
): ArenaOcclusion {
  const portalCapacity = options.portalCapacity ?? DEFAULT_PORTAL_CAPACITY;
  const depthOcclusion =
    options.depthOcclusion ??
    createDepthOcclusion(renderer, {
      mode: 'auto',
      softness: options.softness ?? DEFAULT_DEPTH_SOFTNESS,
      keepThreeDepthMesh: options.keepThreeDepthMesh,
      binding: options.binding,
    });
  const portalOcclusion = options.portalOcclusion ?? new PortalOcclusion(portalCapacity);

  const baseOccluderMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  baseOccluderMaterial.name = 'room-mesh-depth-occluder';
  const occluderMaterial = portalOcclusion.material(baseOccluderMaterial);

  const meshOccluderGroup = new THREE.Group();
  meshOccluderGroup.name = 'room-mesh-occluders';
  meshOccluderGroup.visible = false;
  meshOccluderGroup.userData.skipArenaOcclusion = true;
  if (options.occluderParent) {
    options.occluderParent.add(meshOccluderGroup);
  }

  const roomOverlayMaterial = new THREE.MeshBasicMaterial({
    color: 0x58c4ff,
    wireframe: true,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  roomOverlayMaterial.name = 'room-mesh-overlay-wireframe';
  const roomOverlayGroup = new THREE.Group();
  roomOverlayGroup.name = 'room-mesh-overlay';
  roomOverlayGroup.visible = false;
  roomOverlayGroup.userData.skipArenaOcclusion = true;
  if (options.occluderParent) {
    options.occluderParent.add(roomOverlayGroup);
  }

  const shadowCatcherMaterial = new THREE.ShadowMaterial({
    opacity: SHADOW_CATCHER_OPACITY,
  });
  shadowCatcherMaterial.name = 'arena-shadow-catcher';
  const initialShadowGeo: THREE.BufferGeometry = new THREE.PlaneGeometry(1, 1);
  initialShadowGeo.rotateX(-Math.PI / 2);
  const shadowCatcher: THREE.Mesh<THREE.BufferGeometry, THREE.ShadowMaterial> = new THREE.Mesh(
    initialShadowGeo,
    shadowCatcherMaterial,
  );
  shadowCatcher.name = 'arena-shadow-catcher';
  shadowCatcher.receiveShadow = true;
  shadowCatcher.visible = false;
  shadowCatcher.position.set(0, 0.001, 0);
  shadowCatcher.userData.skipArenaOcclusion = true;
  if (options.arenaRoot) {
    options.arenaRoot.add(shadowCatcher);
  }

  const patchedByInput = new WeakMap<THREE.Material, THREE.Material>();
  const patchedOutputs = new WeakSet<THREE.Material>();
  patchedOutputs.add(occluderMaterial);
  patchedOutputs.add(baseOccluderMaterial);

  const activeOpenings: PortalOpening[] = [];
  const occluders = new Map<XRPlane | XRMesh, OccluderEntry>();
  const overlayMeshes = new Map<XRPlane | XRMesh, OccluderEntry>();
  const staleSources: Array<XRPlane | XRMesh> = [];
  let occluderStamp = 0;
  let overlayStamp = 0;
  let activeTrackedMeshCount = 0;
  let activeOverlayCount = 0;
  let seenExistingCount = 0;
  let seenOverlayCount = 0;

  let currentMode: RoomOcclusionMode = options.mode ?? 'auto';
  let roomMeshOverlayEnabled = Boolean(options.roomMeshOverlay);
  let activeDepthSource: ActiveDepthSource = 'none';
  let suppressedThreeMesh: THREE.Mesh | null = null;
  let suppressedThreeMeshPrevVisible: boolean | null = null;
  let disposed = false;

  let currentFootprintSpec: ArenaSurfaceSpec | null = null;
  let activeArenaBounds: ArenaSurfaceExclusionBounds | null = null;
  let footprintVersion = 0;
  let currentFloorRefY = 0;
  const scratchArenaPos = new THREE.Vector3();
  const arenaFloorGuardUniform: THREE.IUniform<THREE.Vector4> = {
    value: new THREE.Vector4(0, 0, 0, 0),
  };
  const arenaFloorExtentsUniform: THREE.IUniform<THREE.Vector2> = {
    value: new THREE.Vector2(0.5, 0.5),
  };

  function syncArenaExclusionBounds(): void {
    if (!currentFootprintSpec) {
      if (activeArenaBounds !== null) {
        activeArenaBounds = null;
        footprintVersion += 1;
      }
      arenaFloorGuardUniform.value.set(0, 0, 0, 0);
      return;
    }
    const useArenaRoot =
      options.arenaRoot !== undefined && options.arenaRoot.position.lengthSq() > 1e-6;
    if (useArenaRoot && options.arenaRoot) {
      options.arenaRoot.getWorldPosition(scratchArenaPos);
    } else {
      scratchArenaPos.setFromMatrixPosition(currentFootprintSpec.worldMatrix);
    }
    const halfWidth =
      Math.max(0.25, currentFootprintSpec.width * 0.5) + ARENA_FOOTPRINT_MARGIN_METERS;
    const halfDepth =
      Math.max(0.25, currentFootprintSpec.depth * 0.5) + ARENA_FOOTPRINT_MARGIN_METERS;
    const isFloor = !currentFootprintSpec.elevated || currentFootprintSpec.surfaceKind === 'floor';

    if (
      !activeArenaBounds ||
      Math.abs(activeArenaBounds.centerX - scratchArenaPos.x) > 0.005 ||
      Math.abs(activeArenaBounds.centerY - scratchArenaPos.y) > 0.005 ||
      Math.abs(activeArenaBounds.centerZ - scratchArenaPos.z) > 0.005 ||
      Math.abs(activeArenaBounds.halfWidth - halfWidth) > 0.005 ||
      Math.abs(activeArenaBounds.halfDepth - halfDepth) > 0.005 ||
      activeArenaBounds.isFloor !== isFloor
    ) {
      activeArenaBounds = {
        centerX: scratchArenaPos.x,
        centerY: scratchArenaPos.y,
        centerZ: scratchArenaPos.z,
        halfWidth,
        halfDepth,
        isFloor,
      };
      footprintVersion += 1;
    }
    arenaFloorGuardUniform.value.set(scratchArenaPos.x, scratchArenaPos.y, scratchArenaPos.z, 1);
    arenaFloorExtentsUniform.value.set(halfWidth, halfDepth);
  }

  function applyMaterial<T extends THREE.Material>(material: T): T {
    if (material === occluderMaterial || patchedOutputs.has(material)) {
      return material;
    }
    const cached = patchedByInput.get(material);
    if (cached) return cached as T;
    // Exact order required by @par/xr-workspace: depth.material(portal.material(mat))
    const portalMat = portalOcclusion.material(material);
    const finalMat = depthOcclusion.material(portalMat) as T;
    const prevOnBeforeCompile = finalMat.onBeforeCompile;
    finalMat.onBeforeCompile = (shader, rendererArg) => {
      prevOnBeforeCompile.call(finalMat, shader, rendererArg);
      shader.uniforms.uArenaFloorGuard = arenaFloorGuardUniform;
      shader.uniforms.uArenaFloorExtents = arenaFloorExtentsUniform;
      if (
        shader.fragmentShader.includes('varying vec3 portalOcclusionWorldPosition;') &&
        shader.fragmentShader.includes('float gap = meters - depthOcclusionClip.w;')
      ) {
        // Hoist `varying vec3 portalOcclusionWorldPosition;` above `depthOcclusionVisibility()`
        // because `depthOcclusion` prepends its block ahead of `portalOcclusion`.
        shader.fragmentShader = shader.fragmentShader
          .replace('varying vec3 portalOcclusionWorldPosition;', '')
          .replace(
            'float depthOcclusionVisibility() {',
            `varying vec3 portalOcclusionWorldPosition;
uniform vec4 uArenaFloorGuard;
uniform vec2 uArenaFloorExtents;
float arenaSurfaceDepthBias() {
  if (uArenaFloorGuard.w < 0.5) return 0.0;
  float dy = portalOcclusionWorldPosition.y - uArenaFloorGuard.y;
  if (dy < -${ARENA_SURFACE_BELOW_TOLERANCE.toFixed(3)} || dy > ${ROOM_FLOOR_MAX_ABOVE_Y.toFixed(3)}) return 0.0;
  vec2 dxz = abs(portalOcclusionWorldPosition.xz - uArenaFloorGuard.xz);
  if (dxz.x > uArenaFloorExtents.x || dxz.y > uArenaFloorExtents.y) return 0.0;
  return ${ARENA_DEPTH_FLOOR_BIAS_METERS.toFixed(3)};
}
float depthOcclusionVisibility() {`,
          )
          .replace(
            'float gap = meters - depthOcclusionClip.w;',
            'float gap = meters - depthOcclusionClip.w + arenaSurfaceDepthBias();',
          );
      }
    };
    patchedByInput.set(material, finalMat);
    patchedOutputs.add(finalMat);
    return finalMat;
  }

  function maskNodeRecursive(node: THREE.Object3D): void {
    if (node.userData.skipArenaOcclusion) return;
    if (node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Points) {
      if (Array.isArray(node.material)) {
        const mats = node.material;
        for (let i = 0; i < mats.length; i += 1) {
          mats[i] = applyMaterial(mats[i]);
        }
      } else if (node.material) {
        node.material = applyMaterial(node.material);
      }
    }
    const children = node.children;
    for (let i = 0; i < children.length; i += 1) {
      maskNodeRecursive(children[i]);
    }
  }

  function maskRoot(root: THREE.Object3D): void {
    if (disposed) return;
    maskNodeRecursive(root);
  }

  function restoreThreeDepthMesh(): void {
    if (suppressedThreeMesh && suppressedThreeMeshPrevVisible !== null) {
      suppressedThreeMesh.visible = suppressedThreeMeshPrevVisible;
    }
    suppressedThreeMesh = null;
    suppressedThreeMeshPrevVisible = null;
  }

  function clearDepthViews(): void {
    depthOcclusion.update(CLEAR_DEPTH_FRAME, DUMMY_REFERENCE_SPACE);
    if (options.keepThreeDepthMesh) return;
    const threeMesh = renderer.xr.getDepthSensingMesh?.() ?? null;
    if (!threeMesh) return;
    if (suppressedThreeMesh !== threeMesh) {
      restoreThreeDepthMesh();
      suppressedThreeMesh = threeMesh;
      suppressedThreeMeshPrevVisible = threeMesh.visible;
    }
    threeMesh.visible = false;
  }

  function resetSession(): void {
    if (disposed) return;
    clearDepthViews();
    restoreThreeDepthMesh();
    occluders.forEach((entry) => {
      meshOccluderGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    });
    occluders.clear();
    overlayMeshes.forEach((entry) => {
      roomOverlayGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    });
    overlayMeshes.clear();
    staleSources.length = 0;
    activeTrackedMeshCount = 0;
    activeOverlayCount = 0;
    meshOccluderGroup.visible = false;
    roomOverlayGroup.visible = false;
    setArenaFootprint(null);
    activeDepthSource = 'none';
  }

  function setRoomMeshOverlay(enabled: boolean): void {
    if (disposed) return;
    roomMeshOverlayEnabled = Boolean(enabled);
    if (!roomMeshOverlayEnabled) {
      roomOverlayGroup.visible = false;
    } else {
      roomOverlayGroup.visible = activeOverlayCount > 0;
    }
  }

  function setMode(nextMode: RoomOcclusionMode): void {
    if (disposed) return;
    currentMode = nextMode;
    if (nextMode === 'auto') {
      restoreThreeDepthMesh();
    } else if (nextMode === 'off') {
      clearDepthViews();
      meshOccluderGroup.visible = false;
      activeDepthSource = 'none';
    } else if (nextMode === 'mesh') {
      clearDepthViews();
      meshOccluderGroup.visible = activeTrackedMeshCount > 0;
      activeDepthSource = activeTrackedMeshCount > 0 ? 'mesh' : 'none';
    }
  }

  function setArenaFootprint(spec: ArenaSurfaceSpec | null): void {
    if (disposed) return;
    currentFootprintSpec = spec;
    syncArenaExclusionBounds();
    if (!spec) {
      shadowCatcher.visible = false;
      return;
    }
    shadowCatcher.geometry.dispose();
    shadowCatcher.geometry = buildFootprintGeometry(spec);
    shadowCatcher.position.set(0, 0.001, 0);
    shadowCatcher.visible = true;
  }

  function removePortalOpening(mouth: THREE.Object3D): boolean {
    for (let i = 0; i < activeOpenings.length; i += 1) {
      if (activeOpenings[i].mouth === mouth) {
        activeOpenings.splice(i, 1);
        portalOcclusion.update(activeOpenings);
        return true;
      }
    }
    return false;
  }

  function registerPortalOpening(
    mouthOrOpening: THREE.Object3D | PortalOpening,
    radius?: number,
  ): () => void {
    const mouth = mouthOrOpening instanceof THREE.Object3D ? mouthOrOpening : mouthOrOpening.mouth;
    const resolvedRadius =
      mouthOrOpening instanceof THREE.Object3D ? (radius ?? 0) : mouthOrOpening.radius;

    for (let i = 0; i < activeOpenings.length; i += 1) {
      if (activeOpenings[i].mouth === mouth) {
        activeOpenings[i].radius = resolvedRadius;
        portalOcclusion.update(activeOpenings);
        return () => {
          removePortalOpening(mouth);
        };
      }
    }

    if (activeOpenings.length >= portalCapacity) {
      throw new RangeError(`Portal opening count exceeds capacity (${portalCapacity})`);
    }
    activeOpenings.push({ mouth, radius: resolvedRadius });
    portalOcclusion.update(activeOpenings);
    return () => {
      removePortalOpening(mouth);
    };
  }

  const visitRoomSurface = (surface: RoomSurface): void => {
    if (surface.type !== 'mesh') return;
    // Never write room floor meshes into the occluder depth buffer: real floor meshes sit slightly
    // above local-floor y=0 on Quest 3 carpet scans and clip enemies/portals standing on the floor.
    if (surface.kind === 'floor') return;

    let entry = occluders.get(surface.source);
    if (!entry) {
      const geometry = buildFilteredOccluderGeometry(surface, currentFloorRefY, activeArenaBounds);
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, occluderMaterial);
      mesh.name = `room-occluder-${surface.kind}`;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = -100;
      mesh.userData.skipArenaOcclusion = true;
      meshOccluderGroup.add(mesh);
      entry = {
        mesh,
        lastChangedTime: surface.lastChangedTime,
        seenStamp: occluderStamp,
        footprintVersion,
        hasGeometry: true,
      };
      occluders.set(surface.source, entry);
    } else {
      entry.seenStamp = occluderStamp;
      seenExistingCount += 1;
      if (
        entry.lastChangedTime !== surface.lastChangedTime ||
        entry.footprintVersion !== footprintVersion
      ) {
        entry.lastChangedTime = surface.lastChangedTime;
        entry.footprintVersion = footprintVersion;
        const nextGeo = buildFilteredOccluderGeometry(surface, currentFloorRefY, activeArenaBounds);
        if (nextGeo) {
          entry.mesh.geometry.dispose();
          entry.mesh.geometry = nextGeo;
          entry.hasGeometry = true;
        } else {
          entry.hasGeometry = false;
        }
      }
    }

    const visibleNow = surface.tracked && entry.hasGeometry;
    entry.mesh.visible = visibleNow;
    if (visibleNow) {
      activeTrackedMeshCount += 1;
      entry.mesh.matrix.copy(surface.matrix);
      entry.mesh.matrixWorldNeedsUpdate = true;
    }
  };

  const collectStaleOccluder = (entry: OccluderEntry, source: XRPlane | XRMesh): void => {
    if (entry.seenStamp !== occluderStamp) {
      staleSources.push(source);
    }
  };

  function syncMeshOccluders(roomScan: RoomScan | null | undefined): number {
    occluderStamp += 1;
    activeTrackedMeshCount = 0;
    seenExistingCount = 0;
    let nextFloorRefY = 0;
    if (roomScan) {
      let hasFloorPlane = false;
      roomScan.surfaces.forEach((s) => {
        if (s.tracked && s.type === 'plane' && s.kind === 'floor') {
          hasFloorPlane = true;
        }
      });
      if (hasFloorPlane && typeof roomScan.floorY === 'function') {
        nextFloorRefY = roomScan.floorY() ?? 0;
      }
    }
    if (Math.abs(nextFloorRefY - currentFloorRefY) > 0.005) {
      currentFloorRefY = nextFloorRefY;
      footprintVersion += 1;
    }
    const prevCount = occluders.size;
    if (roomScan) {
      roomScan.surfaces.forEach(visitRoomSurface);
    }

    if (seenExistingCount < prevCount) {
      staleSources.length = 0;
      occluders.forEach(collectStaleOccluder);
      for (let i = 0; i < staleSources.length; i += 1) {
        const source = staleSources[i];
        const entry = occluders.get(source);
        if (entry) {
          meshOccluderGroup.remove(entry.mesh);
          entry.mesh.geometry.dispose();
          occluders.delete(source);
        }
      }
    }
    return activeTrackedMeshCount;
  }

  const visitOverlaySurface = (surface: RoomSurface): void => {
    let entry = overlayMeshes.get(surface.source);
    if (!entry) {
      const geometry = buildMeshSurfaceGeometry(surface);
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, roomOverlayMaterial);
      mesh.name = `room-overlay-${surface.type}-${surface.kind}`;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = 5;
      mesh.userData.skipArenaOcclusion = true;
      roomOverlayGroup.add(mesh);
      entry = {
        mesh,
        lastChangedTime: surface.lastChangedTime,
        seenStamp: overlayStamp,
        footprintVersion: 0,
        hasGeometry: true,
      };
      overlayMeshes.set(surface.source, entry);
    } else {
      entry.seenStamp = overlayStamp;
      seenOverlayCount += 1;
      if (entry.lastChangedTime !== surface.lastChangedTime) {
        entry.lastChangedTime = surface.lastChangedTime;
        const nextGeo = buildMeshSurfaceGeometry(surface);
        if (nextGeo) {
          entry.mesh.geometry.dispose();
          entry.mesh.geometry = nextGeo;
        }
      }
    }

    entry.mesh.visible = surface.tracked;
    if (surface.tracked) {
      activeOverlayCount += 1;
      entry.mesh.matrix.copy(surface.matrix);
      entry.mesh.matrixWorldNeedsUpdate = true;
    }
  };

  function syncRoomOverlay(roomScan: RoomScan | null | undefined): void {
    if (!roomMeshOverlayEnabled) {
      roomOverlayGroup.visible = false;
      return;
    }
    overlayStamp += 1;
    activeOverlayCount = 0;
    seenOverlayCount = 0;
    const prevCount = overlayMeshes.size;
    if (roomScan) {
      roomScan.surfaces.forEach(visitOverlaySurface);
    }
    if (seenOverlayCount < prevCount) {
      staleSources.length = 0;
      overlayMeshes.forEach((entry, source) => {
        if (entry.seenStamp !== overlayStamp) staleSources.push(source);
      });
      for (let i = 0; i < staleSources.length; i += 1) {
        const source = staleSources[i];
        const entry = overlayMeshes.get(source);
        if (entry) {
          roomOverlayGroup.remove(entry.mesh);
          entry.mesh.geometry.dispose();
          overlayMeshes.delete(source);
        }
      }
    }
    roomOverlayGroup.visible = activeOverlayCount > 0;
  }

  function update(
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    roomScan?: RoomScan | null,
  ): ActiveDepthSource {
    if (disposed) return 'none';

    syncArenaExclusionBounds();
    portalOcclusion.update(activeOpenings);
    syncRoomOverlay(roomScan);

    if (currentMode === 'off') {
      clearDepthViews();
      meshOccluderGroup.visible = false;
      activeDepthSource = 'none';
      return activeDepthSource;
    }

    if (currentMode === 'mesh') {
      clearDepthViews();
      const meshCount = syncMeshOccluders(roomScan);
      meshOccluderGroup.visible = meshCount > 0;
      activeDepthSource = meshCount > 0 ? 'mesh' : 'none';
      return activeDepthSource;
    }

    // 'auto': prefer WebXR depth sensing; fall back to room-mesh depth occluders when 'none'
    const depthSource: DepthSource =
      frame && referenceSpace ? depthOcclusion.update(frame, referenceSpace) : 'none';

    if (depthSource === 'gpu' || depthSource === 'cpu') {
      meshOccluderGroup.visible = false;
      activeDepthSource = depthSource;
      return activeDepthSource;
    }

    const meshCount = syncMeshOccluders(roomScan);
    meshOccluderGroup.visible = meshCount > 0;
    activeDepthSource = meshCount > 0 ? 'mesh' : 'none';
    return activeDepthSource;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    activeOpenings.length = 0;
    occluders.forEach((entry) => {
      meshOccluderGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    });
    occluders.clear();
    overlayMeshes.forEach((entry) => {
      roomOverlayGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    });
    overlayMeshes.clear();
    staleSources.length = 0;
    meshOccluderGroup.removeFromParent();
    roomOverlayGroup.removeFromParent();
    roomOverlayMaterial.dispose();

    shadowCatcher.removeFromParent();
    shadowCatcher.geometry.dispose();
    shadowCatcherMaterial.dispose();

    baseOccluderMaterial.dispose();
    depthOcclusion.dispose();
    restoreThreeDepthMesh();
    portalOcclusion.dispose();
    activeDepthSource = 'none';
  }

  if (currentMode !== 'auto') {
    setMode(currentMode);
  }

  return {
    get mode() {
      return currentMode;
    },
    get roomMeshOverlay() {
      return roomMeshOverlayEnabled;
    },
    get activeDepthSource() {
      return activeDepthSource;
    },
    shadowCatcher,
    meshOccluderGroup,
    roomOverlayGroup,
    depthOcclusion,
    portalOcclusion,
    setMode,
    setRoomMeshOverlay,
    applyMaterial,
    maskRoot,
    setArenaFootprint,
    registerPortalOpening,
    removePortalOpening,
    getPortalOpenings: () => activeOpenings,
    update,
    resetSession,
    dispose,
  };
}
