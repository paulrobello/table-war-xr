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
}

const CLEAR_DEPTH_FRAME = {
  session: {
    enabledFeatures: [] as string[],
    depthUsage: 'cpu-optimized' as const,
  },
} as unknown as XRFrame;

const DUMMY_REFERENCE_SPACE = {} as XRReferenceSpace;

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

  function applyMaterial<T extends THREE.Material>(material: T): T {
    if (material === occluderMaterial || patchedOutputs.has(material)) {
      return material;
    }
    const cached = patchedByInput.get(material);
    if (cached) return cached as T;
    // Exact order required by @par/xr-workspace: depth.material(portal.material(mat))
    const portalMat = portalOcclusion.material(material);
    const finalMat = depthOcclusion.material(portalMat) as T;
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
    let entry = occluders.get(surface.source);
    if (!entry) {
      const geometry = buildMeshSurfaceGeometry(surface);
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
      };
      occluders.set(surface.source, entry);
    } else {
      entry.seenStamp = occluderStamp;
      seenExistingCount += 1;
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
