import * as THREE from 'three';

export interface PrecompileRendererLike {
  compile(scene: THREE.Object3D, camera: THREE.Camera): void;
  compileAsync?(scene: THREE.Object3D, camera: THREE.Camera): Promise<THREE.Object3D>;
}

export interface LoadingVeilHandle {
  readonly group: THREE.Group;
  setVisible(visible: boolean): void;
  setProgress(fraction: number): void;
  dispose(): void;
}

export interface PrecompileResult {
  readonly materialCount: number;
  readonly revealedHiddenNodes: number;
  readonly usedAsync: boolean;
  readonly durationMs: number;
}

export interface PrecompileOptions {
  readonly veil?: LoadingVeilHandle | null;
  readonly extraVariants?: readonly THREE.Object3D[];
  readonly now?: () => number;
}

/**
 * Translucent dark-fantasy loading veil placed cleanly ahead of the camera while shaders
 * precompile via `renderer.compileAsync()`, preventing first-frame XR combat hitches.
 */
export function createLoadingVeil(): LoadingVeilHandle {
  const group = new THREE.Group();
  group.name = 'table-war-loading-veil';
  group.renderOrder = 999;

  const backdropGeo = new THREE.PlaneGeometry(0.9, 0.42);
  const backdropMat = new THREE.MeshBasicMaterial({
    color: 0x16101c,
    transparent: true,
    opacity: 0.86,
    depthTest: false,
    depthWrite: false,
  });
  const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
  backdrop.name = 'loading-veil-backdrop';
  backdrop.renderOrder = 999;
  group.add(backdrop);

  const trackGeo = new THREE.PlaneGeometry(0.64, 0.032);
  const trackMat = new THREE.MeshBasicMaterial({
    color: 0x2b2135,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
  });
  const track = new THREE.Mesh(trackGeo, trackMat);
  track.position.set(0, -0.06, 0.001);
  track.renderOrder = 1000;
  group.add(track);

  const barGeo = new THREE.PlaneGeometry(0.62, 0.02);
  const barMat = new THREE.MeshBasicMaterial({
    color: 0xe6a145,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  });
  const bar = new THREE.Mesh(barGeo, barMat);
  bar.position.set(-0.31, -0.06, 0.002);
  bar.scale.x = 0.001;
  bar.renderOrder = 1001;
  group.add(bar);

  function setProgress(fraction: number): void {
    const clamped = Math.min(1, Math.max(0.001, Number.isFinite(fraction) ? fraction : 0.001));
    bar.scale.x = clamped;
    bar.position.x = -0.31 + 0.31 * clamped;
  }

  return {
    group,
    setVisible(visible: boolean): void {
      group.visible = visible;
    },
    setProgress,
    dispose(): void {
      backdropGeo.dispose();
      backdropMat.dispose();
      trackGeo.dispose();
      trackMat.dispose();
      barGeo.dispose();
      barMat.dispose();
    },
  };
}

interface SavedVisibility {
  readonly object: THREE.Object3D;
  readonly visible: boolean;
  readonly frustumCulled: boolean;
}

/**
 * Compiles every material/shader variant in `scene` (plus any detached pool templates passed via
 * `extraVariants`) behind the loading veil so hidden stump caps, breached walls, portals, and
 * gore decals incur zero runtime shader link hitches during XR gameplay.
 */
export async function precompileSceneShaders(
  renderer: PrecompileRendererLike,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: PrecompileOptions = {},
): Promise<PrecompileResult> {
  const now = options.now ?? (() => performance.now());
  const startMs = now();
  const veil = options.veil ?? null;
  veil?.setVisible(true);
  veil?.setProgress(0.15);

  const tempContainer = new THREE.Group();
  tempContainer.name = 'table-war-precompile-staging';
  const attachedExtras: THREE.Object3D[] = [];

  if (options.extraVariants && options.extraVariants.length > 0) {
    for (const variant of options.extraVariants) {
      if (variant.parent === null) {
        tempContainer.add(variant);
        attachedExtras.push(variant);
      }
    }
    if (attachedExtras.length > 0) {
      scene.add(tempContainer);
    }
  }

  const saved: SavedVisibility[] = [];
  const materials = new Set<string>();
  let revealedHiddenNodes = 0;

  scene.traverse((obj) => {
    if (veil && obj === veil.group) return;
    if (!obj.visible) {
      revealedHiddenNodes += 1;
    }
    if (!obj.visible || obj.frustumCulled) {
      saved.push({
        object: obj,
        visible: obj.visible,
        frustumCulled: obj.frustumCulled,
      });
      obj.visible = true;
      obj.frustumCulled = false;
    }
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of matList) {
        if (mat instanceof THREE.Material) {
          materials.add(mat.uuid);
        }
      }
    }
  });

  let usedAsync = false;
  try {
    veil?.setProgress(0.45);
    if (typeof renderer.compileAsync === 'function') {
      usedAsync = true;
      await renderer.compileAsync(scene, camera);
    } else {
      renderer.compile(scene, camera);
    }
    veil?.setProgress(1.0);
  } finally {
    for (const entry of saved) {
      entry.object.visible = entry.visible;
      entry.object.frustumCulled = entry.frustumCulled;
    }
    for (const extra of attachedExtras) {
      tempContainer.remove(extra);
    }
    if (tempContainer.parent === scene) {
      scene.remove(tempContainer);
    }
    veil?.setVisible(false);
  }

  return {
    materialCount: materials.size,
    revealedHiddenNodes,
    usedAsync,
    durationMs: Math.max(0, now() - startMs),
  };
}
