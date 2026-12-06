import * as THREE from 'three';

export const KEY_SHADOW_MAP_SIZE = 1024;
export const KEY_SHADOW_HALF_EXTENT = 0.9;
export const TRANSIENT_LIGHT_COUNT = 2;
export const DEFAULT_ENVIRONMENT_INTENSITY = { mr: 0.55, vr: 0.8 } as const;
export const PMREM_BLUR_SIGMA = 0.04;

export type TransientLightKind = 'muzzle_flash' | 'keg_explosion' | 'portal_surge';
export type LightingMode = 'mr' | 'vr' | null;

export interface TransientLightPreset {
  readonly color: number;
  readonly intensity: number;
  readonly distance: number;
  readonly durationSec: number;
}

export const TRANSIENT_LIGHT_PRESETS: Readonly<Record<TransientLightKind, TransientLightPreset>> =
  Object.freeze({
    muzzle_flash: Object.freeze({
      color: 0xffb35c,
      intensity: 1.6,
      distance: 0.75,
      durationSec: 0.08,
    }),
    keg_explosion: Object.freeze({
      color: 0xff7a2a,
      intensity: 4.2,
      distance: 1.3,
      durationSec: 0.55,
    }),
    portal_surge: Object.freeze({
      color: 0xb066ff,
      intensity: 2.2,
      distance: 0.9,
      durationSec: 0.7,
    }),
  });

interface ModeLook {
  readonly skyColor: number;
  readonly groundColor: number;
  readonly hemiIntensity: number;
  readonly keyColor: number;
  readonly keyIntensity: number;
}

const MODE_LOOKS: Readonly<Record<'mr' | 'vr' | 'idle', ModeLook>> = {
  // Passthrough: neutral daylight-friendly fill so miniatures sit naturally on real tables.
  mr: {
    skyColor: 0xcdd8f0,
    groundColor: 0x3a2e25,
    hemiIntensity: 0.95,
    keyColor: 0xffe6c7,
    keyIntensity: 1.45,
  },
  // War room: cool moonlight fill with a warm torch-amber key.
  vr: {
    skyColor: 0x5b6b98,
    groundColor: 0x2a1d14,
    hemiIntensity: 0.7,
    keyColor: 0xffc88a,
    keyIntensity: 1.6,
  },
  idle: {
    skyColor: 0xcdd8f0,
    groundColor: 0x3a2e25,
    hemiIntensity: 0.9,
    keyColor: 0xffe6c7,
    keyIntensity: 1.4,
  },
};

export interface PmremGeneratorLike {
  fromScene(
    scene: THREE.Scene,
    sigma?: number,
  ): { readonly texture: THREE.Texture; dispose(): void };
  dispose(): void;
}

export type PmremFactory = (renderer: THREE.WebGLRenderer) => PmremGeneratorLike;

export interface TableWarLightingOptions {
  readonly pmremFactory?: PmremFactory;
}

export interface ShadowCatcherLike {
  receiveShadow: boolean;
  castShadow: boolean;
  readonly material: THREE.Material;
}

export interface TableWarLighting {
  readonly root: THREE.Group;
  readonly hemisphere: THREE.HemisphereLight;
  readonly keyLight: THREE.DirectionalLight;
  readonly transientLights: readonly THREE.PointLight[];
  readonly environment: THREE.Texture | null;
  readonly mode: LightingMode;
  configureRenderer(renderer: THREE.WebGLRenderer): void;
  applyEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer): THREE.Texture | null;
  configureShadowCatcher(catcher: ShadowCatcherLike): void;
  setMode(mode: LightingMode): void;
  flash(kind: TransientLightKind, x: number, y: number, z: number, strength?: number): number;
  update(dt: number): void;
  activeTransientCount(): number;
  dispose(): void;
}

/**
 * Builds the procedural dark-fantasy environment scene baked into PMREM: a cool moonlit vault
 * gradient, a pale moon disc, and a ring of warm torch glows. Nothing is fetched from a CDN.
 */
export function createDarkFantasyEnvironmentScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  envScene.name = 'dark-fantasy-ibl-source';

  const skyGeo = new THREE.SphereGeometry(10, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    name: 'dark-fantasy-ibl-sky',
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x26324f) },
      uHorizon: { value: new THREE.Color(0x3a2c2a) },
      uFloor: { value: new THREE.Color(0x1c1612) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uFloor;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, 0.85, h));
        vec3 col = h >= 0.0 ? sky : mix(uHorizon, uFloor, smoothstep(0.0, -0.4, h));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(0.9, 16, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9fb4ff).multiplyScalar(2.2) }),
  );
  moon.name = 'ibl-moon';
  moon.position.set(-4.5, 6.5, -5.0);
  envScene.add(moon);

  const torchGeo = new THREE.SphereGeometry(0.35, 12, 6);
  const torchMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xff9f38).multiplyScalar(3.0),
  });
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2 + 0.4;
    const torch = new THREE.Mesh(torchGeo, torchMat);
    torch.name = `ibl-torch-${i}`;
    torch.position.set(Math.cos(angle) * 7.5, 1.4, Math.sin(angle) * 7.5);
    envScene.add(torch);
  }
  return envScene;
}

function disposeSceneTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) mat.dispose();
    }
  });
}

/**
 * Creates the single shared dark-fantasy light rig: one hemisphere fill, one crisp 1024² PCF
 * shadow-casting key light that follows the arena it is parented to, and two always-present
 * pooled transient point lights. Light count and shadow flags never change at runtime, so
 * toggling MR/VR or firing a flash never forces a shader program rebuild.
 */
export function createTableWarLighting(options: TableWarLightingOptions = {}): TableWarLighting {
  const pmremFactory: PmremFactory =
    options.pmremFactory ?? ((renderer) => new THREE.PMREMGenerator(renderer));

  const root = new THREE.Group();
  root.name = 'table-war-lighting';

  const hemisphere = new THREE.HemisphereLight(
    MODE_LOOKS.idle.skyColor,
    MODE_LOOKS.idle.groundColor,
    MODE_LOOKS.idle.hemiIntensity,
  );
  hemisphere.name = 'table-war-hemisphere';
  root.add(hemisphere);

  const keyLight = new THREE.DirectionalLight(
    MODE_LOOKS.idle.keyColor,
    MODE_LOOKS.idle.keyIntensity,
  );
  keyLight.name = 'table-war-key-light';
  keyLight.position.set(0.85, 1.75, 0.6);
  keyLight.target.name = 'table-war-key-light-target';
  keyLight.target.position.set(0, 0, 0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(KEY_SHADOW_MAP_SIZE, KEY_SHADOW_MAP_SIZE);
  const shadowCam = keyLight.shadow.camera;
  shadowCam.near = 0.05;
  shadowCam.far = 4.5;
  shadowCam.left = -KEY_SHADOW_HALF_EXTENT;
  shadowCam.right = KEY_SHADOW_HALF_EXTENT;
  shadowCam.top = KEY_SHADOW_HALF_EXTENT;
  shadowCam.bottom = -KEY_SHADOW_HALF_EXTENT;
  shadowCam.updateProjectionMatrix();
  // ~1.8 mm texels over the arena: small biases keep 0.13 m goblins free of acne and peter-panning.
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.0025;
  root.add(keyLight, keyLight.target);

  const transientLights: THREE.PointLight[] = [];
  const remaining = new Float64Array(TRANSIENT_LIGHT_COUNT);
  const duration = new Float64Array(TRANSIENT_LIGHT_COUNT);
  const peak = new Float64Array(TRANSIENT_LIGHT_COUNT);
  for (let i = 0; i < TRANSIENT_LIGHT_COUNT; i += 1) {
    const light = new THREE.PointLight(0xffffff, 0, 1, 2);
    light.name = `table-war-transient-light-${i}`;
    light.castShadow = false;
    light.position.set(0, -50, 0);
    transientLights.push(light);
    root.add(light);
  }

  let environment: THREE.Texture | null = null;
  let environmentTarget: { dispose(): void } | null = null;
  let boundScene: THREE.Scene | null = null;
  let mode: LightingMode = null;
  let disposed = false;

  function applyLook(look: ModeLook): void {
    hemisphere.color.setHex(look.skyColor);
    hemisphere.groundColor.setHex(look.groundColor);
    hemisphere.intensity = look.hemiIntensity;
    keyLight.color.setHex(look.keyColor);
    keyLight.intensity = look.keyIntensity;
  }

  function setMode(next: LightingMode): void {
    if (disposed) return;
    mode = next;
    applyLook(next === null ? MODE_LOOKS.idle : MODE_LOOKS[next]);
    if (boundScene) {
      boundScene.environmentIntensity =
        next === 'vr' ? DEFAULT_ENVIRONMENT_INTENSITY.vr : DEFAULT_ENVIRONMENT_INTENSITY.mr;
    }
  }

  function configureRenderer(renderer: THREE.WebGLRenderer): void {
    if (!renderer.shadowMap) return;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }

  function applyEnvironment(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
  ): THREE.Texture | null {
    if (disposed) return null;
    boundScene = scene;
    if (!environment) {
      const envScene = createDarkFantasyEnvironmentScene();
      const generator = pmremFactory(renderer);
      try {
        const target = generator.fromScene(envScene, PMREM_BLUR_SIGMA);
        environment = target.texture;
        environmentTarget = target;
      } finally {
        generator.dispose();
        disposeSceneTree(envScene);
      }
    }
    scene.environment = environment;
    scene.environmentIntensity =
      mode === 'vr' ? DEFAULT_ENVIRONMENT_INTENSITY.vr : DEFAULT_ENVIRONMENT_INTENSITY.mr;
    return environment;
  }

  function configureShadowCatcher(catcher: ShadowCatcherLike): void {
    catcher.receiveShadow = true;
    catcher.castShadow = false;
  }

  function flash(kind: TransientLightKind, x: number, y: number, z: number, strength = 1): number {
    if (disposed) return -1;
    const preset = TRANSIENT_LIGHT_PRESETS[kind];
    let slot = 0;
    for (let i = 0; i < TRANSIENT_LIGHT_COUNT; i += 1) {
      if (remaining[i] <= 0) {
        slot = i;
        break;
      }
      if (remaining[i] < remaining[slot]) slot = i;
    }
    const light = transientLights[slot];
    light.color.setHex(preset.color);
    light.distance = preset.distance;
    light.position.set(x, y, z);
    const scale = Number.isFinite(strength) ? Math.max(0, strength) : 1;
    peak[slot] = preset.intensity * scale;
    duration[slot] = preset.durationSec;
    remaining[slot] = preset.durationSec;
    light.intensity = peak[slot];
    return slot;
  }

  function update(dt: number): void {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    for (let i = 0; i < TRANSIENT_LIGHT_COUNT; i += 1) {
      if (remaining[i] <= 0) continue;
      remaining[i] = Math.max(0, remaining[i] - dt);
      const t = duration[i] > 0 ? remaining[i] / duration[i] : 0;
      transientLights[i].intensity = peak[i] * t * t;
    }
  }

  function activeTransientCount(): number {
    let count = 0;
    for (let i = 0; i < TRANSIENT_LIGHT_COUNT; i += 1) {
      if (remaining[i] > 0) count += 1;
    }
    return count;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (boundScene && boundScene.environment === environment) {
      boundScene.environment = null;
    }
    environmentTarget?.dispose();
    environmentTarget = null;
    environment = null;
    keyLight.shadow.dispose();
    keyLight.dispose();
    hemisphere.dispose();
    for (const light of transientLights) light.dispose();
    root.clear();
    root.removeFromParent();
  }

  setMode(null);

  return {
    root,
    hemisphere,
    keyLight,
    transientLights,
    get environment() {
      return environment;
    },
    get mode() {
      return mode;
    },
    configureRenderer,
    applyEnvironment,
    configureShadowCatcher,
    setMode,
    flash,
    update,
    activeTransientCount,
    dispose,
  };
}
