import * as THREE from 'three';
import { type GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export const DEFAULT_BASIS_TRANSCODER_PATH = './basis/';
export const DEFAULT_MAX_UPLOADS_PER_FRAME = 2;

export const ENEMY_LIMB_MESH_NAMES = [
  'mesh_torso',
  'mesh_head',
  'mesh_arm_l',
  'mesh_arm_r',
  'mesh_leg_l',
  'mesh_leg_r',
] as const;

export type EnemyLimbMeshName = (typeof ENEMY_LIMB_MESH_NAMES)[number];

export const ENEMY_STUMP_CAP_NAMES = [
  'stump_neck',
  'stump_shoulder_l',
  'stump_shoulder_r',
  'stump_hip_l',
  'stump_hip_r',
] as const;

export type EnemyStumpCapName = (typeof ENEMY_STUMP_CAP_NAMES)[number];

export interface EnemyDismembermentHandles {
  readonly limbs: Partial<Record<EnemyLimbMeshName, THREE.Object3D>>;
  readonly stumps: Partial<Record<EnemyStumpCapName, THREE.Object3D>>;
  readonly missingLimbs: readonly EnemyLimbMeshName[];
  readonly missingStumps: readonly EnemyStumpCapName[];
}

export interface GpuUploadTarget {
  initTexture(texture: THREE.Texture): void;
}

export interface SpreadUploadQueue {
  enqueue(texture: THREE.Texture): void;
  enqueueFromObject(root: THREE.Object3D): number;
  flushFrame(target: GpuUploadTarget, maxUploads?: number): number;
  pendingCount(): number;
  totalUploaded(): number;
  clear(): void;
}

/**
 * Spreads GPU texture uploads across frames (`<= 2` uploads/frame by default) so streaming
 * KTX2/PNG assets never introduce frame-time spikes during Quest 3 XR playback.
 */
export function createSpreadUploadQueue(
  maxUploadsPerFrame = DEFAULT_MAX_UPLOADS_PER_FRAME,
): SpreadUploadQueue {
  const cap = Math.max(1, Math.floor(maxUploadsPerFrame));
  const pending: THREE.Texture[] = [];
  const seen = new Set<string>();
  let uploaded = 0;

  function enqueue(texture: THREE.Texture): void {
    if (seen.has(texture.uuid)) return;
    seen.add(texture.uuid);
    pending.push(texture);
  }

  function enqueueMaterialTextures(material: THREE.Material): number {
    let added = 0;
    const matRecord = material as unknown as Record<string, unknown>;
    for (const key of [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'aoMap',
      'emissiveMap',
      'alphaMap',
    ]) {
      const candidate = matRecord[key];
      if (candidate instanceof THREE.Texture && !seen.has(candidate.uuid)) {
        enqueue(candidate);
        added += 1;
      }
    }
    return added;
  }

  function enqueueFromObject(root: THREE.Object3D): number {
    let added = 0;
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat instanceof THREE.Material) {
          added += enqueueMaterialTextures(mat);
        }
      }
    });
    return added;
  }

  function flushFrame(target: GpuUploadTarget, maxUploads = cap): number {
    const budget = Math.max(1, Math.floor(maxUploads));
    let count = 0;
    while (count < budget && pending.length > 0) {
      const next = pending.shift();
      if (!next) break;
      target.initTexture(next);
      uploaded += 1;
      count += 1;
    }
    return count;
  }

  return {
    enqueue,
    enqueueFromObject,
    flushFrame,
    pendingCount: () => pending.length,
    totalUploaded: () => uploaded,
    clear: () => {
      pending.length = 0;
      seen.clear();
    },
  };
}

/**
 * Decodes an image Blob off the main thread via `createImageBitmap` when supported,
 * returning a `THREE.Texture` ready for the spread upload queue.
 */
export async function decodeImageBitmapTexture(
  blob: Blob,
  options: {
    readonly colorSpace?: THREE.ColorSpace;
    readonly flipY?: boolean;
    readonly createBitmap?: typeof createImageBitmap;
  } = {},
): Promise<THREE.Texture> {
  const createBitmap =
    options.createBitmap ??
    (typeof globalThis.createImageBitmap === 'function' ? globalThis.createImageBitmap : null);

  if (!createBitmap) {
    throw new Error('createImageBitmap is unavailable in this environment');
  }

  const bitmap = await createBitmap(blob, {
    imageOrientation: options.flipY ? 'flipY' : 'none',
    premultiplyAlpha: 'none',
  });

  const texture = new THREE.Texture(bitmap);
  texture.colorSpace = options.colorSpace ?? THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Extracts dismemberment limb sub-meshes and hidden stump caps from an enemy asset root,
 * enforcing default `visible = false` on all stump caps.
 */
export function extractEnemyDismembermentHandles(root: THREE.Object3D): EnemyDismembermentHandles {
  const limbs: Partial<Record<EnemyLimbMeshName, THREE.Object3D>> = {};
  const stumps: Partial<Record<EnemyStumpCapName, THREE.Object3D>> = {};
  const limbSet = new Set<string>(ENEMY_LIMB_MESH_NAMES);
  const stumpSet = new Set<string>(ENEMY_STUMP_CAP_NAMES);

  root.traverse((obj) => {
    if (limbSet.has(obj.name)) {
      limbs[obj.name as EnemyLimbMeshName] = obj;
    } else if (stumpSet.has(obj.name)) {
      obj.visible = false;
      stumps[obj.name as EnemyStumpCapName] = obj;
    }
  });

  const missingLimbs = ENEMY_LIMB_MESH_NAMES.filter((name) => !limbs[name]);
  const missingStumps = ENEMY_STUMP_CAP_NAMES.filter((name) => !stumps[name]);

  return { limbs, stumps, missingLimbs, missingStumps };
}

export interface ClonedRiggedInstance {
  readonly root: THREE.Object3D;
  readonly dismemberment: EnemyDismembermentHandles;
}

/**
 * Clones a skinned GLB template via `SkeletonUtils.clone`, preserving shared GPU geometries
 * and materials across enemy pool instances while giving each instance independent bones.
 */
export function cloneRiggedAsset(template: THREE.Object3D): ClonedRiggedInstance {
  const root = SkeletonUtils.clone(template);
  const dismemberment = extractEnemyDismembermentHandles(root);
  return { root, dismemberment };
}

export interface LoadedGltfAsset {
  readonly url: string;
  readonly scene: THREE.Group;
  readonly animations: readonly THREE.AnimationClip[];
}

export interface StreamingAssetLoaderOptions {
  readonly renderer?: THREE.WebGLRenderer | null;
  readonly transcoderPath?: string;
  readonly maxUploadsPerFrame?: number;
  /** Rewrites every GLB/KTX2 sub-resource URL (e.g. relative texture URIs to manifest URLs). */
  readonly urlModifier?: (url: string) => string;
}

export interface StreamingAssetLoader {
  readonly uploadQueue: SpreadUploadQueue;
  readonly transcoderPath: string;
  loadGltf(url: string): Promise<LoadedGltfAsset>;
  loadKtx2(url: string): Promise<THREE.CompressedTexture>;
  getCachedGltf(url: string): LoadedGltfAsset | null;
  cloneRigged(url: string): ClonedRiggedInstance | null;
  flushUploads(renderer: GpuUploadTarget, maxUploads?: number): number;
  dispose(): void;
}

export function createStreamingAssetLoader(
  options: StreamingAssetLoaderOptions = {},
): StreamingAssetLoader {
  const transcoderPath = options.transcoderPath ?? DEFAULT_BASIS_TRANSCODER_PATH;
  const uploadQueue = createSpreadUploadQueue(
    options.maxUploadsPerFrame ?? DEFAULT_MAX_UPLOADS_PER_FRAME,
  );

  const manager = new THREE.LoadingManager();
  if (options.urlModifier) {
    manager.setURLModifier(options.urlModifier);
  }
  const ktx2Loader = new KTX2Loader(manager);
  ktx2Loader.setTranscoderPath(transcoderPath);
  if (options.renderer) {
    ktx2Loader.detectSupport(options.renderer);
  }

  const gltfLoader = new GLTFLoader(manager);
  gltfLoader.setKTX2Loader(ktx2Loader);

  const gltfCache = new Map<string, LoadedGltfAsset>();
  const inflightGltf = new Map<string, Promise<LoadedGltfAsset>>();
  const textureCache = new Map<string, THREE.CompressedTexture>();
  let disposed = false;

  async function loadGltf(url: string): Promise<LoadedGltfAsset> {
    if (disposed) {
      throw new Error(`StreamingAssetLoader is disposed (cannot load ${url})`);
    }
    const cached = gltfCache.get(url);
    if (cached) return cached;
    const inflight = inflightGltf.get(url);
    if (inflight) return inflight;

    const promise = gltfLoader
      .loadAsync(url)
      .then((gltf: GLTF): LoadedGltfAsset => {
        const asset: LoadedGltfAsset = {
          url,
          scene: gltf.scene,
          animations: gltf.animations,
        };
        if (!disposed) {
          gltfCache.set(url, asset);
          uploadQueue.enqueueFromObject(gltf.scene);
        }
        return asset;
      })
      .finally(() => {
        inflightGltf.delete(url);
      });

    inflightGltf.set(url, promise);
    return promise;
  }

  async function loadKtx2(url: string): Promise<THREE.CompressedTexture> {
    if (disposed) {
      throw new Error(`StreamingAssetLoader is disposed (cannot load ${url})`);
    }
    const cached = textureCache.get(url);
    if (cached) return cached;
    const texture = await ktx2Loader.loadAsync(url);
    if (!disposed) {
      textureCache.set(url, texture);
      uploadQueue.enqueue(texture);
    }
    return texture;
  }

  function disposeObjectResources(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!(mat instanceof THREE.Material)) continue;
        const record = mat as unknown as Record<string, unknown>;
        for (const value of Object.values(record)) {
          if (value instanceof THREE.Texture) {
            value.dispose();
          }
        }
        mat.dispose();
      }
    });
  }

  return {
    uploadQueue,
    transcoderPath,
    loadGltf,
    loadKtx2,
    getCachedGltf: (url: string) => gltfCache.get(url) ?? null,
    cloneRigged: (url: string) => {
      const cached = gltfCache.get(url);
      return cached ? cloneRiggedAsset(cached.scene) : null;
    },
    flushUploads: (renderer: GpuUploadTarget, maxUploads?: number) =>
      uploadQueue.flushFrame(renderer, maxUploads),
    dispose(): void {
      if (disposed) return;
      disposed = true;
      uploadQueue.clear();
      for (const asset of gltfCache.values()) {
        disposeObjectResources(asset.scene);
      }
      gltfCache.clear();
      for (const tex of textureCache.values()) {
        tex.dispose();
      }
      textureCache.clear();
      ktx2Loader.dispose();
    },
  };
}
