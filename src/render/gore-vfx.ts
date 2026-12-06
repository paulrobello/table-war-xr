import * as THREE from 'three';
import type { EnemyArchetypeId } from '../content/enemies.ts';
import type { GoreIntensity } from '../persist/settings.ts';
import {
  BLOOD_GRAVITY_Y,
  BLOOD_POOL_FADE_DURATION_SEC,
  BLOOD_POOL_GROW_DURATION_SEC,
  BLOOD_POOL_HOLD_DURATION_FULL_SEC,
  BLOOD_POOL_HOLD_DURATION_REDUCED_SEC,
  type BloodVec3Input,
  DEFAULT_MAX_BLOOD_DROPLETS,
  DEFAULT_MAX_BLOOD_POOLS,
  REDUCED_BURST_SCALE,
  REDUCED_MAX_BLOOD_POOLS,
} from './blood-pool.ts';

export {
  BLOOD_POOL_FADE_DURATION_SEC,
  BLOOD_POOL_GROW_DURATION_SEC,
  BLOOD_POOL_HOLD_DURATION_FULL_SEC,
  BLOOD_POOL_HOLD_DURATION_REDUCED_SEC,
  DEFAULT_MAX_BLOOD_DROPLETS,
  DEFAULT_MAX_BLOOD_POOLS,
  REDUCED_BURST_SCALE,
  REDUCED_MAX_BLOOD_POOLS,
};

export type GoreVec3Input = BloodVec3Input;

export const DEFAULT_MAX_GORE_DEBRIS = 250;
export const DEFAULT_MAX_GLOW_FX = 128;
export const DEFAULT_MAX_SMOKE_FX = 64;
export const GORE_DROPLET_MAX_LIFETIME_SEC = 2.8;
export const GORE_POOL_Y_BIAS = 0.0025;
export const GORE_POOL_BASE_OPACITY = 0.92;
export const GORE_POOL_MIN_RADIUS = 0.032;
export const GORE_POOL_MAX_RADIUS = 0.115;
export const GORE_FULL_POOL_TTL_SEC =
  BLOOD_POOL_GROW_DURATION_SEC + BLOOD_POOL_HOLD_DURATION_FULL_SEC + BLOOD_POOL_FADE_DURATION_SEC;
export const GORE_REDUCED_POOL_TTL_SEC =
  BLOOD_POOL_GROW_DURATION_SEC +
  BLOOD_POOL_HOLD_DURATION_REDUCED_SEC +
  BLOOD_POOL_FADE_DURATION_SEC;
/** Longest time any gore/VFX instance can survive after its last spawn (droplet flight + full pool TTL). */
export const GORE_SETTLE_HORIZON_SEC = GORE_DROPLET_MAX_LIFETIME_SEC + GORE_FULL_POOL_TTL_SEC;

/** Default dismemberment jet droplet count before Reduced scaling. */
export const DISMEMBERMENT_BURST_DROPLETS = 34;

/** sRGB palette from docs/art-bible.md §3 and §5. */
export const GORE_PALETTE = {
  droplet: '#8f0d16',
  dropletEmissive: '#2a0205',
  pool: '#6f070f',
  poolEmissive: '#1c0103',
  freshJet: '#a10f1a',
  boneIvory: '#d9d2be',
  boneCrevice: '#8c7d66',
  boneDust: '#cfc6b0',
  ember: '#f59e0b',
  torchAmber: '#ff9f38',
  fireCore: '#ffd27a',
  fireOrange: '#ff7a1a',
  woodRaw: '#b89362',
  woodOak: '#855834',
  woodGrain: '#543720',
  brass: '#b58942',
  kegSmoke: '#3a3640',
  gunSmoke: '#6a6670',
  woodDust: '#8a7458',
  impactRing: '#ffcf7a',
  arrowViolet: '#8b5cf6',
  riftViolet: '#9c4dff',
  spearGold: '#e6a832',
} as const;

const BLOODLESS_ARCHETYPES: ReadonlySet<EnemyArchetypeId> = new Set<EnemyArchetypeId>([
  'skeleton_sapper',
]);

/** Skeleton Sappers never bleed: they shed ivory bone dust and amber sparks (art-bible §5.2). */
export function isBloodlessArchetype(archetype: EnemyArchetypeId | null | undefined): boolean {
  return archetype != null && BLOODLESS_ARCHETYPES.has(archetype);
}

export interface GoreBurstOptions {
  readonly archetype?: EnemyArchetypeId | null;
  readonly intensity?: number;
  readonly droplets?: number;
}

export interface WoodSplinterOptions {
  readonly count?: number;
  readonly breach?: boolean;
}

export type GoreWeaponEffect =
  | {
      readonly kind: 'muzzle_flash';
      readonly origin: GoreVec3Input;
      readonly direction: GoreVec3Input;
      readonly ejectDirection?: GoreVec3Input;
    }
  | { readonly kind: 'arrow_trail'; readonly from: GoreVec3Input; readonly to: GoreVec3Input }
  | {
      readonly kind: 'arrow_impact';
      readonly origin: GoreVec3Input;
      readonly normal: GoreVec3Input;
      readonly archetype?: EnemyArchetypeId | null;
    }
  | {
      readonly kind: 'bullet_exit';
      readonly origin: GoreVec3Input;
      readonly direction: GoreVec3Input;
      readonly archetype?: EnemyArchetypeId | null;
    }
  | {
      readonly kind: 'spear_impale';
      readonly origin: GoreVec3Input;
      readonly normal: GoreVec3Input;
      readonly archetype?: EnemyArchetypeId | null;
    }
  | { readonly kind: 'spear_recall'; readonly origin: GoreVec3Input }
  | { readonly kind: 'rift_surge'; readonly origin: GoreVec3Input; readonly strength?: number };

export type GoreWeaponEffectKind = GoreWeaponEffect['kind'];

export type DustMaterial = 'wood' | 'stone';

export interface GoreActiveCounts {
  droplets: number;
  pools: number;
  debris: number;
  splinters: number;
  boneShards: number;
  embers: number;
  shells: number;
  glowFx: number;
  smokeFx: number;
  total: number;
}

export interface GoreVfxOptions {
  readonly maxDroplets?: number;
  readonly maxPools?: number;
  readonly reducedMaxPools?: number;
  readonly maxDebris?: number;
  readonly maxGlowFx?: number;
  readonly maxSmokeFx?: number;
  readonly floorOffsetY?: number;
  readonly arenaWidth?: number;
  readonly arenaDepth?: number;
  readonly goreIntensity?: GoreIntensity;
  readonly keyLightDirection?: GoreVec3Input;
  readonly rng?: { next(): number };
  readonly applyMaterial?: <T extends THREE.Material>(material: T) => T;
}

export interface GoreVfxSystem {
  readonly group: THREE.Group;
  readonly dropletMesh: THREE.InstancedMesh;
  readonly poolMesh: THREE.InstancedMesh;
  readonly debrisMesh: THREE.InstancedMesh;
  readonly glowFxMesh: THREE.InstancedMesh;
  readonly smokeFxMesh: THREE.InstancedMesh;
  readonly maxDroplets: number;
  readonly maxPools: number;
  readonly reducedMaxPools: number;
  readonly maxDebris: number;
  readonly maxGlowFx: number;
  readonly maxSmokeFx: number;
  readonly goreIntensity: GoreIntensity;
  /** Severed-limb stump jet (or bone-dust shatter for bloodless archetypes). Returns particles spawned. */
  spawnDismembermentBurst(
    origin: GoreVec3Input,
    normal: GoreVec3Input,
    options?: GoreBurstOptions,
  ): number;
  /** Directional velocity-stretched droplet jet. Returns particles spawned. */
  spawnBloodJet(
    origin: GoreVec3Input,
    direction: GoreVec3Input,
    count: number,
    intensity?: number,
    archetype?: EnemyArchetypeId | null,
  ): number;
  /** Glossy TTL surface decal. Returns false (no crimson) for bloodless archetypes. */
  spawnBloodPool(
    x: number,
    y: number,
    z: number,
    radius?: number,
    archetype?: EnemyArchetypeId | null,
  ): boolean;
  spawnWoodSplinters(
    origin: GoreVec3Input,
    normal: GoreVec3Input,
    options?: WoodSplinterOptions,
  ): number;
  spawnSapperExplosion(origin: GoreVec3Input, intensity?: number): number;
  spawnFistSmashRing(x: number, y: number, z: number, strength?: number): number;
  /** Soft billboard dust puff (wood sawdust or stone grit) for grabs, throws, repairs and Keep hits. */
  spawnDustPuff(
    x: number,
    y: number,
    z: number,
    strength?: number,
    material?: DustMaterial,
  ): number;
  spawnWeaponEffect(effect: GoreWeaponEffect): number;
  setGoreIntensity(mode: GoreIntensity): void;
  setArenaSurface(width: number, depth: number, floorOffsetY: number): void;
  setKeyLightDirection(direction: GoreVec3Input): void;
  update(dt: number): void;
  /** Returns one reused counts object; copy fields if they must outlive the next call. */
  getActiveCounts(): Readonly<GoreActiveCounts>;
  getPoolInstanceAlpha(index: number): number;
  totalPoolsSpawned(): number;
  /** Pools retired by TTL fade-out, cap eviction, or a Reduced-gore trim (mirrors `blood-pool.ts`). */
  totalPoolsExpired(): number;
  clear(): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Shader patches (exported so tests can verify every injection site resolves)
// ---------------------------------------------------------------------------

export const GORE_POOL_PROGRAM_KEY = 'table-war-gore-pool-decal-v2';
export const GORE_DEBRIS_PROGRAM_KEY = 'table-war-gore-debris-glow-v1';
export const GORE_FX_PROGRAM_KEY = 'table-war-gore-fx-quad-v1';

interface ShaderLike {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, { value: unknown }>;
}

function injectAfter(source: string, anchor: string, code: string): string {
  if (!source.includes(anchor)) {
    throw new Error(`gore-vfx shader anchor missing: ${anchor}`);
  }
  return source.replace(anchor, `${anchor}\n${code}`);
}

function injectBefore(source: string, anchor: string, code: string): string {
  if (!source.includes(anchor)) {
    throw new Error(`gore-vfx shader anchor missing: ${anchor}`);
  }
  return source.replace(anchor, `${code}\n${anchor}`);
}

const GORE_NOISE_GLSL = `
float goreHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float goreNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(goreHash(i), goreHash(i + vec2(1.0, 0.0)), u.x),
    mix(goreHash(i + vec2(0.0, 1.0)), goreHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`;

/** Organic multi-lobe splatter decal with seeded noise, edge-dissolve and key-light wet sheen. */
export function patchGorePoolShader(shader: ShaderLike, keyLight: { value: THREE.Vector3 }): void {
  shader.uniforms.uGoreKeyLightDir = keyLight;
  shader.uniforms.uGoreSheen = { value: 1.35 };
  let vs = shader.vertexShader;
  vs = injectAfter(
    vs,
    '#include <common>',
    `attribute float goreSeed;
attribute vec2 goreFade;
varying float vGoreSeed;
varying vec2 vGoreFade;
varying vec2 vGoreLocal;
varying vec3 vGoreWorld;`,
  );
  vs = injectAfter(
    vs,
    '#include <begin_vertex>',
    `vGoreSeed = goreSeed;
vGoreFade = goreFade;
vGoreLocal = position.xz;`,
  );
  vs = injectAfter(
    vs,
    '#include <project_vertex>',
    `#ifdef USE_INSTANCING
vGoreWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
vGoreWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
  );
  shader.vertexShader = vs;

  let fs = shader.fragmentShader;
  fs = injectAfter(
    fs,
    '#include <common>',
    `uniform vec3 uGoreKeyLightDir;
uniform float uGoreSheen;
varying float vGoreSeed;
varying vec2 vGoreFade;
varying vec2 vGoreLocal;
varying vec3 vGoreWorld;
${GORE_NOISE_GLSL}`,
  );
  fs = injectAfter(
    fs,
    '#include <color_fragment>',
    `float goreR = length(vGoreLocal);
float goreA = atan(vGoreLocal.y, vGoreLocal.x + 1e-5);
float goreS = vGoreSeed * 6.2831853;
float goreN = goreNoise(vGoreLocal * 5.0 + vGoreSeed * 13.0);
float goreRim = 0.68 + 0.12 * sin(goreA * 3.0 + goreS) + 0.08 * sin(goreA * 5.0 + goreS * 1.7)
  + 0.05 * sin(goreA * 11.0 + goreS * 2.3) + (goreN - 0.5) * 0.12;
float goreBody = 1.0 - smoothstep(goreRim - 0.05, goreRim, goreR);
float goreSat = 0.0;
for (int goreI = 0; goreI < 3; goreI++) {
  float goreFi = float(goreI);
  float goreAng = goreS + goreFi * 2.1;
  vec2 goreC = vec2(cos(goreAng), sin(goreAng)) * (0.8 + 0.06 * goreFi);
  float goreRr = 0.06 + 0.05 * fract(vGoreSeed * (7.0 + goreFi));
  goreSat = max(goreSat, 1.0 - smoothstep(goreRr * 0.65, goreRr, length(vGoreLocal - goreC)));
}
float goreInner = clamp(1.0 - goreR / max(goreRim, 0.001), 0.0, 1.0);
float goreErosion = max(goreInner, goreSat * 0.35) + (goreN - 0.5) * 0.45;
float goreThreshold = vGoreFade.y * 1.7 - 0.35;
float goreKeep = smoothstep(goreThreshold - 0.05, goreThreshold + 0.05, goreErosion);
float goreWet = max(goreBody, goreSat) * goreKeep;
diffuseColor.rgb *= mix(0.72, 1.06, smoothstep(0.0, 0.55, goreInner));
diffuseColor.a *= goreWet * clamp(vGoreFade.x, 0.0, 1.0);
if (diffuseColor.a < 0.01) discard;`,
  );
  fs = injectBefore(
    fs,
    '#include <opaque_fragment>',
    `{
  vec3 goreV = normalize(cameraPosition - vGoreWorld);
  vec3 goreH = normalize(goreV + normalize(uGoreKeyLightDir));
  float goreSpec = pow(max(goreH.y, 0.0), 96.0) * uGoreSheen + pow(max(goreH.y, 0.0), 14.0) * 0.06;
  outgoingLight += goreSpec * goreWet * smoothstep(0.05, 0.4, goreInner) * vec3(1.0, 0.88, 0.84);
}`,
  );
  shader.fragmentShader = fs;
}

/** Ember glow for debris: per-instance emissive gain on top of the instance color. */
export function patchGoreDebrisShader(shader: ShaderLike): void {
  let vs = shader.vertexShader;
  vs = injectAfter(vs, '#include <common>', 'attribute float goreGlow;\nvarying float vGoreGlow;');
  vs = injectAfter(vs, '#include <begin_vertex>', 'vGoreGlow = goreGlow;');
  shader.vertexShader = vs;
  let fs = shader.fragmentShader;
  fs = injectAfter(fs, '#include <common>', 'varying float vGoreGlow;');
  fs = injectAfter(
    fs,
    '#include <emissivemap_fragment>',
    'totalEmissiveRadiance += diffuseColor.rgb * vGoreGlow;',
  );
  shader.fragmentShader = fs;
}

/** Procedural FX quads: shockwave ring, soft disc, star flash and sparkle, optionally camera-facing. */
export function patchGoreFxShader(shader: ShaderLike): void {
  let vs = shader.vertexShader;
  vs = injectAfter(
    vs,
    '#include <common>',
    `attribute vec4 goreFx;
attribute float goreBillboard;
varying vec4 vGoreFx;
varying vec2 vGoreFxLocal;`,
  );
  vs = injectAfter(vs, '#include <begin_vertex>', 'vGoreFx = goreFx;\nvGoreFxLocal = position.xy;');
  vs = injectAfter(
    vs,
    '#include <project_vertex>',
    `#ifdef USE_INSTANCING
if (goreBillboard > 0.5) {
  vec4 goreCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float goreModelScale = length(modelMatrix[0].xyz);
  float goreSx = length(instanceMatrix[0].xyz) * goreModelScale;
  float goreSy = length(instanceMatrix[1].xyz) * goreModelScale;
  mvPosition = goreCenter + vec4(position.x * goreSx, position.y * goreSy, 0.0, 0.0);
  gl_Position = projectionMatrix * mvPosition;
}
#endif`,
  );
  shader.vertexShader = vs;
  let fs = shader.fragmentShader;
  fs = injectAfter(fs, '#include <common>', 'varying vec4 vGoreFx;\nvarying vec2 vGoreFxLocal;');
  fs = injectAfter(
    fs,
    '#include <color_fragment>',
    `{
  vec2 goreP = vGoreFxLocal;
  float goreR = length(goreP);
  float goreT = clamp(vGoreFx.y, 0.0, 1.0);
  float goreShape = vGoreFx.x;
  float goreSeed = vGoreFx.w * 6.2831853;
  float goreAng = atan(goreP.y, goreP.x + 1e-5);
  float goreM = 0.0;
  if (goreShape < 0.5) {
    float goreRadius = 0.42 + 0.5 * goreT;
    float goreWidth = mix(0.16, 0.035, goreT);
    goreM = (1.0 - smoothstep(0.0, goreWidth, abs(goreR - goreRadius))) * (1.0 - smoothstep(0.93, 1.0, goreR));
  } else if (goreShape < 1.5) {
    float goreLobes = 0.84 + 0.09 * sin(goreAng * 5.0 + goreSeed) + 0.05 * sin(goreAng * 9.0 + goreSeed * 2.0);
    goreM = 1.0 - smoothstep(goreLobes * 0.35, goreLobes, goreR);
  } else if (goreShape < 2.5) {
    float goreRays = pow(abs(cos(goreAng * 3.0 + goreSeed)), 10.0);
    goreM = max(1.0 - smoothstep(0.0, 0.4, goreR), goreRays * (1.0 - smoothstep(0.2, 1.0, goreR)));
  } else {
    float goreCross = max(1.0 - smoothstep(0.0, 0.12, abs(goreP.x)), 1.0 - smoothstep(0.0, 0.12, abs(goreP.y)));
    goreM = max(goreCross * (1.0 - smoothstep(0.1, 1.0, goreR)), 1.0 - smoothstep(0.0, 0.28, goreR));
  }
  diffuseColor.a *= goreM * vGoreFx.z;
  if (diffuseColor.a < 0.004) discard;
}`,
  );
  shader.fragmentShader = fs;
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

interface DropletSlot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ageSec: number;
  scale: number;
  seq: number;
  startedAboveTable: boolean;
}

interface PoolSlot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
  aspectZ: number;
  seed: number;
  ageSec: number;
  alpha: number;
  dissolve: number;
  seq: number;
}

const DEBRIS_SPLINTER = 0;
const DEBRIS_BONE = 1;
const DEBRIS_EMBER = 2;
const DEBRIS_SHELL = 3;
const DEBRIS_STAVE = 4;

const DEBRIS_LIFE = [2.6, 1.7, 1.1, 2.0, 2.8] as const;
const DEBRIS_GRAVITY = [-9.81, -9.81, -2.2, -9.81, -9.81] as const;
const DEBRIS_BOUNCE = [0.25, 0.2, 0, 0.45, 0.2] as const;
const DEBRIS_DRAG = [0.4, 0.6, 1.6, 0.2, 0.3] as const;

interface DebrisSlot {
  kind: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  wx: number;
  wy: number;
  wz: number;
  sx: number;
  sy: number;
  sz: number;
  r: number;
  g: number;
  b: number;
  glow: number;
  ageSec: number;
  life: number;
  settled: boolean;
  startedAboveTable: boolean;
  seq: number;
}

const FX_RING = 0;
const FX_DISC = 1;
const FX_STAR = 2;
const FX_SPARKLE = 3;

const FADE_LINEAR = 0;
const FADE_QUAD = 1;
const FADE_SMOKE = 2;

interface FxSlot {
  shape: number;
  billboard: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size0: number;
  size1: number;
  alpha0: number;
  fade: number;
  r: number;
  g: number;
  b: number;
  seed: number;
  ageSec: number;
  life: number;
  seq: number;
}

interface FxPool {
  readonly mesh: THREE.InstancedMesh;
  readonly slots: FxSlot[];
  readonly max: number;
  readonly params: Float32Array;
  readonly paramsAttr: THREE.InstancedBufferAttribute;
  readonly billboard: Float32Array;
  readonly billboardAttr: THREE.InstancedBufferAttribute;
  readonly colors: Float32Array;
  readonly colorAttr: THREE.InstancedBufferAttribute;
  active: number;
  nextSeq: number;
  dirty: boolean;
}

function sanitizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

function createDeterministicFallbackRng(): { next(): number } {
  let state = 0x76667821;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    },
  };
}

function readVec3Into(input: GoreVec3Input, out: THREE.Vector3): THREE.Vector3 {
  if (Array.isArray(input)) {
    out.set(
      Number.isFinite(input[0]) ? input[0] : 0,
      Number.isFinite(input[1]) ? input[1] : 0,
      Number.isFinite(input[2]) ? input[2] : 0,
    );
    return out;
  }
  const v = input as { readonly x: number; readonly y: number; readonly z: number };
  out.set(
    Number.isFinite(v.x) ? v.x : 0,
    Number.isFinite(v.y) ? v.y : 0,
    Number.isFinite(v.z) ? v.z : 0,
  );
  return out;
}

function normalizeOrUp(v: THREE.Vector3): THREE.Vector3 {
  if (v.lengthSq() <= 1e-8) return v.set(0, 1, 0);
  return v.normalize();
}

function linearColor(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

const COLOR = {
  woodRaw: linearColor(GORE_PALETTE.woodRaw),
  woodOak: linearColor(GORE_PALETTE.woodOak),
  woodGrain: linearColor(GORE_PALETTE.woodGrain),
  boneIvory: linearColor(GORE_PALETTE.boneIvory),
  boneCrevice: linearColor(GORE_PALETTE.boneCrevice),
  boneDust: linearColor(GORE_PALETTE.boneDust),
  ember: linearColor(GORE_PALETTE.ember),
  torchAmber: linearColor(GORE_PALETTE.torchAmber),
  fireCore: linearColor(GORE_PALETTE.fireCore),
  fireOrange: linearColor(GORE_PALETTE.fireOrange),
  brass: linearColor(GORE_PALETTE.brass),
  kegSmoke: linearColor(GORE_PALETTE.kegSmoke),
  gunSmoke: linearColor(GORE_PALETTE.gunSmoke),
  woodDust: linearColor(GORE_PALETTE.woodDust),
  impactRing: linearColor(GORE_PALETTE.impactRing),
  arrowViolet: linearColor(GORE_PALETTE.arrowViolet),
  riftViolet: linearColor(GORE_PALETTE.riftViolet),
  spearGold: linearColor(GORE_PALETTE.spearGold),
  freshJet: linearColor(GORE_PALETTE.freshJet),
} as const;

const DROPLET_RADIUS = 0.0065;
const POOL_MERGE_DIST_SQ = 0.02 * 0.02;

/**
 * Stylized dark-fantasy gore and combat VFX: velocity-stretched blood droplets, glossy
 * TTL splatter decals, wood/bone/ember/brass debris and procedural flash/ring/smoke quads.
 * Every pool is a pre-allocated `InstancedMesh`; spawn and `update(dt)` paths allocate nothing.
 */
export function createGoreVfxSystem(options: GoreVfxOptions = {}): GoreVfxSystem {
  const maxDroplets = sanitizePositiveInt(options.maxDroplets, DEFAULT_MAX_BLOOD_DROPLETS);
  const maxPools = sanitizePositiveInt(options.maxPools, DEFAULT_MAX_BLOOD_POOLS);
  const reducedMaxPools = Math.min(
    maxPools,
    sanitizePositiveInt(options.reducedMaxPools, REDUCED_MAX_BLOOD_POOLS),
  );
  const maxDebris = sanitizePositiveInt(options.maxDebris, DEFAULT_MAX_GORE_DEBRIS);
  const maxGlowFx = sanitizePositiveInt(options.maxGlowFx, DEFAULT_MAX_GLOW_FX);
  const maxSmokeFx = sanitizePositiveInt(options.maxSmokeFx, DEFAULT_MAX_SMOKE_FX);
  const rng = options.rng ?? createDeterministicFallbackRng();
  const applyMaterial = options.applyMaterial ?? (<T extends THREE.Material>(m: T): T => m);

  let goreIntensity: GoreIntensity = options.goreIntensity === 'reduced' ? 'reduced' : 'full';
  let floorOffsetY = Number.isFinite(options.floorOffsetY) ? (options.floorOffsetY as number) : 0;
  let halfArenaWidth = Number.POSITIVE_INFINITY;
  let halfArenaDepth = Number.POSITIVE_INFINITY;

  const group = new THREE.Group();
  group.name = 'table-war-gore-vfx';

  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownMaterial = <T extends THREE.Material>(raw: T): T => {
    ownedMaterials.push(raw);
    const applied = applyMaterial(raw);
    if (applied !== raw) ownedMaterials.push(applied);
    return applied;
  };

  const keyLightUniform = { value: new THREE.Vector3(0.35, 0.85, 0.4).normalize() };
  if (options.keyLightDirection) {
    normalizeOrUp(readVec3Into(options.keyLightDirection, keyLightUniform.value));
  }

  // 1. Droplets ---------------------------------------------------------------
  const dropletGeometry = new THREE.IcosahedronGeometry(DROPLET_RADIUS, 0);
  ownedGeometries.push(dropletGeometry);
  const dropletMaterial = ownMaterial(
    new THREE.MeshStandardMaterial({
      color: GORE_PALETTE.droplet,
      emissive: GORE_PALETTE.dropletEmissive,
      roughness: 0.25,
      metalness: 0.05,
    }),
  );
  const dropletMesh = new THREE.InstancedMesh(dropletGeometry, dropletMaterial, maxDroplets);
  dropletMesh.name = 'gore-blood-droplets';
  configureInstanced(dropletMesh, 3);

  // 2. Surface pools ------------------------------------------------------------
  const poolGeometry = new THREE.PlaneGeometry(2, 2, 1, 1);
  poolGeometry.rotateX(-Math.PI / 2);
  ownedGeometries.push(poolGeometry);
  const poolSeedArray = new Float32Array(maxPools);
  const poolFadeArray = new Float32Array(maxPools * 2);
  const poolSeedAttr = new THREE.InstancedBufferAttribute(poolSeedArray, 1);
  const poolFadeAttr = new THREE.InstancedBufferAttribute(poolFadeArray, 2);
  poolSeedAttr.setUsage(THREE.DynamicDrawUsage);
  poolFadeAttr.setUsage(THREE.DynamicDrawUsage);
  poolGeometry.setAttribute('goreSeed', poolSeedAttr);
  poolGeometry.setAttribute('goreFade', poolFadeAttr);
  const rawPoolMaterial = new THREE.MeshStandardMaterial({
    color: GORE_PALETTE.pool,
    emissive: GORE_PALETTE.poolEmissive,
    roughness: 0.16,
    metalness: 0.04,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  rawPoolMaterial.customProgramCacheKey = () => GORE_POOL_PROGRAM_KEY;
  rawPoolMaterial.onBeforeCompile = (shader) => patchGorePoolShader(shader, keyLightUniform);
  const poolMaterial = ownMaterial(rawPoolMaterial);
  const poolMesh = new THREE.InstancedMesh(poolGeometry, poolMaterial, maxPools);
  poolMesh.name = 'gore-blood-pools';
  configureInstanced(poolMesh, 2);

  // 3. Debris (splinters, bone shards, embers, brass shells, keg staves) -------
  const debrisGeometry = new THREE.BoxGeometry(1, 1, 1);
  ownedGeometries.push(debrisGeometry);
  const debrisGlowArray = new Float32Array(maxDebris);
  const debrisGlowAttr = new THREE.InstancedBufferAttribute(debrisGlowArray, 1);
  debrisGlowAttr.setUsage(THREE.DynamicDrawUsage);
  debrisGeometry.setAttribute('goreGlow', debrisGlowAttr);
  const rawDebrisMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.08,
  });
  rawDebrisMaterial.customProgramCacheKey = () => GORE_DEBRIS_PROGRAM_KEY;
  rawDebrisMaterial.onBeforeCompile = (shader) => patchGoreDebrisShader(shader);
  const debrisMaterial = ownMaterial(rawDebrisMaterial);
  const debrisMesh = new THREE.InstancedMesh(debrisGeometry, debrisMaterial, maxDebris);
  debrisMesh.name = 'gore-debris';
  const debrisColorArray = new Float32Array(maxDebris * 3);
  debrisMesh.instanceColor = new THREE.InstancedBufferAttribute(debrisColorArray, 3);
  debrisMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  configureInstanced(debrisMesh, 3);

  // 4. FX quads (additive glow + alpha smoke) ------------------------------------
  const fxGeometry = new THREE.PlaneGeometry(2, 2, 1, 1);
  ownedGeometries.push(fxGeometry);
  const glowPool = createFxPool(maxGlowFx, THREE.AdditiveBlending, 'gore-glow-fx', 5);
  const smokePool = createFxPool(maxSmokeFx, THREE.NormalBlending, 'gore-smoke-fx', 4);

  group.add(poolMesh, dropletMesh, debrisMesh, smokePool.mesh, glowPool.mesh);

  function configureInstanced(mesh: THREE.InstancedMesh, renderOrder: number): void {
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  function createFxPool(
    max: number,
    blending: THREE.Blending,
    name: string,
    renderOrder: number,
  ): FxPool {
    const geometry = fxGeometry.clone();
    ownedGeometries.push(geometry);
    const params = new Float32Array(max * 4);
    const paramsAttr = new THREE.InstancedBufferAttribute(params, 4);
    paramsAttr.setUsage(THREE.DynamicDrawUsage);
    const billboard = new Float32Array(max);
    const billboardAttr = new THREE.InstancedBufferAttribute(billboard, 1);
    billboardAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('goreFx', paramsAttr);
    geometry.setAttribute('goreBillboard', billboardAttr);
    const raw = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      blending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    raw.customProgramCacheKey = () => `${GORE_FX_PROGRAM_KEY}:${blending}`;
    raw.onBeforeCompile = (shader) => patchGoreFxShader(shader);
    const material = ownMaterial(raw);
    const mesh = new THREE.InstancedMesh(geometry, material, max);
    mesh.name = name;
    const colors = new Float32Array(max * 3);
    const colorAttr = new THREE.InstancedBufferAttribute(colors, 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = colorAttr;
    configureInstanced(mesh, renderOrder);
    const slots: FxSlot[] = new Array<FxSlot>(max);
    for (let i = 0; i < max; i += 1) {
      slots[i] = {
        shape: 0,
        billboard: true,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size0: 0,
        size1: 0,
        alpha0: 0,
        fade: 0,
        r: 1,
        g: 1,
        b: 1,
        seed: 0,
        ageSec: 0,
        life: 1,
        seq: 0,
      };
    }
    return {
      mesh,
      slots,
      max,
      params,
      paramsAttr,
      billboard,
      billboardAttr,
      colors,
      colorAttr,
      active: 0,
      nextSeq: 1,
      dirty: false,
    };
  }

  const droplets: DropletSlot[] = new Array<DropletSlot>(maxDroplets);
  for (let i = 0; i < maxDroplets; i += 1) {
    droplets[i] = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      ageSec: 0,
      scale: 1,
      seq: 0,
      startedAboveTable: true,
    };
  }
  const pools: PoolSlot[] = new Array<PoolSlot>(maxPools);
  for (let i = 0; i < maxPools; i += 1) {
    pools[i] = {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      radius: 0.05,
      aspectZ: 1,
      seed: 0,
      ageSec: 0,
      alpha: 0,
      dissolve: 0,
      seq: 0,
    };
  }
  const debris: DebrisSlot[] = new Array<DebrisSlot>(maxDebris);
  for (let i = 0; i < maxDebris; i += 1) {
    debris[i] = {
      kind: 0,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      sx: 0.01,
      sy: 0.01,
      sz: 0.01,
      r: 1,
      g: 1,
      b: 1,
      glow: 0,
      ageSec: 0,
      life: 1,
      settled: false,
      startedAboveTable: true,
      seq: 0,
    };
  }

  let activeDroplets = 0;
  let activePools = 0;
  let activeDebris = 0;
  let dropletSeq = 1;
  let poolSeq = 1;
  let debrisSeq = 1;
  let poolsSpawnedTotal = 0;
  let poolsExpiredTotal = 0;
  let dropletsDirty = false;
  let poolsDirty = false;
  let debrisDirty = false;
  let disposed = false;

  const scratchA = new THREE.Vector3();
  const scratchB = new THREE.Vector3();
  const scratchC = new THREE.Vector3();
  const scratchPos = new THREE.Vector3();
  const scratchScale = new THREE.Vector3();
  const scratchDir = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchEuler = new THREE.Euler();
  const scratchMatrix = new THREE.Matrix4();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const xAxis = new THREE.Vector3(1, 0, 0);
  const flatQuat = new THREE.Quaternion().setFromAxisAngle(xAxis, -Math.PI / 2);
  const counts: GoreActiveCounts = {
    droplets: 0,
    pools: 0,
    debris: 0,
    splinters: 0,
    boneShards: 0,
    embers: 0,
    shells: 0,
    glowFx: 0,
    smokeFx: 0,
    total: 0,
  };
  let rdX = 0;
  let rdY = 1;
  let rdZ = 0;

  /** Writes `normalize(dir + randomUnit * spread)` into rdX/rdY/rdZ. */
  function randomDirection(dx: number, dy: number, dz: number, spread: number): void {
    const z = rng.next() * 2 - 1;
    const t = rng.next() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const x = dx + Math.cos(t) * s * spread;
    const y = dy + Math.sin(t) * s * spread;
    const w = dz + z * spread;
    const len = Math.sqrt(x * x + y * y + w * w);
    if (len <= 1e-6) {
      rdX = 0;
      rdY = 1;
      rdZ = 0;
      return;
    }
    rdX = x / len;
    rdY = y / len;
    rdZ = w / len;
  }

  function between(min: number, max: number): number {
    return min + rng.next() * (max - min);
  }

  function holdDuration(): number {
    return goreIntensity === 'reduced'
      ? BLOOD_POOL_HOLD_DURATION_REDUCED_SEC
      : BLOOD_POOL_HOLD_DURATION_FULL_SEC;
  }

  function poolCap(): number {
    return goreIntensity === 'reduced' ? reducedMaxPools : maxPools;
  }

  function scaledDropletCount(count: number): number {
    if (!Number.isFinite(count) || count <= 0) return 0;
    const raw = Math.floor(count);
    return goreIntensity === 'reduced' ? Math.max(1, Math.round(raw * REDUCED_BURST_SCALE)) : raw;
  }

  function isInsideTable(x: number, z: number): boolean {
    return Math.abs(x) <= halfArenaWidth && Math.abs(z) <= halfArenaDepth;
  }

  // --- droplets -----------------------------------------------------------------

  function acquireDroplet(): DropletSlot {
    if (activeDroplets < maxDroplets) {
      const slot = droplets[activeDroplets];
      activeDroplets += 1;
      return slot;
    }
    let oldest = 0;
    for (let i = 1; i < activeDroplets; i += 1) {
      if (droplets[i].seq < droplets[oldest].seq) oldest = i;
    }
    return droplets[oldest];
  }

  function emitDroplets(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    intensity: number,
    spread: number,
    speedMin: number,
    speedMax: number,
    upBias: number,
  ): number {
    const startedAbove = origin.y >= -0.005;
    for (let i = 0; i < count; i += 1) {
      const slot = acquireDroplet();
      randomDirection(dir.x, dir.y, dir.z, spread * between(0.35, 1));
      const speed = between(speedMin, speedMax) * intensity;
      slot.x = origin.x + (rng.next() - 0.5) * 0.012;
      slot.y = origin.y + (rng.next() - 0.5) * 0.012;
      slot.z = origin.z + (rng.next() - 0.5) * 0.012;
      slot.vx = rdX * speed;
      slot.vy = rdY * speed + upBias * intensity;
      slot.vz = rdZ * speed;
      slot.ageSec = 0;
      slot.scale = between(0.6, 1.4);
      slot.seq = dropletSeq;
      dropletSeq += 1;
      slot.startedAboveTable = startedAbove;
    }
    dropletsDirty = true;
    return count;
  }

  function removeDroplet(index: number): void {
    const last = activeDroplets - 1;
    if (index < last) {
      const tmp = droplets[index];
      droplets[index] = droplets[last];
      droplets[last] = tmp;
    }
    activeDroplets = last;
  }

  // --- pools ----------------------------------------------------------------------

  function addPool(x: number, y: number, z: number, radius: number, allowMerge: boolean): void {
    const sx = Number.isFinite(x) ? x : 0;
    const sy = Number.isFinite(y) ? y : 0;
    const sz = Number.isFinite(z) ? z : 0;
    const r = Math.min(
      GORE_POOL_MAX_RADIUS,
      Math.max(GORE_POOL_MIN_RADIUS, Number.isFinite(radius) ? radius : 0.055),
    );
    const fadeStart = BLOOD_POOL_GROW_DURATION_SEC + holdDuration();
    if (allowMerge) {
      for (let i = 0; i < activePools; i += 1) {
        const p = pools[i];
        if (p.ageSec >= fadeStart || Math.abs(p.y - sy) > 0.05) continue;
        const dx = p.x - sx;
        const dz = p.z - sz;
        if (dx * dx + dz * dz <= POOL_MERGE_DIST_SQ) {
          p.radius = Math.min(GORE_POOL_MAX_RADIUS, p.radius + r * 0.25);
          poolsDirty = true;
          return;
        }
      }
    }
    let slot: PoolSlot;
    if (activePools < poolCap()) {
      slot = pools[activePools];
      activePools += 1;
    } else {
      let oldest = 0;
      for (let i = 1; i < activePools; i += 1) {
        if (pools[i].seq < pools[oldest].seq) oldest = i;
      }
      slot = pools[oldest];
      poolsExpiredTotal += 1;
    }
    slot.x = sx;
    slot.y = sy;
    slot.z = sz;
    slot.yaw = rng.next() * Math.PI * 2;
    slot.radius = r;
    slot.aspectZ = between(0.8, 1.2);
    slot.seed = rng.next();
    slot.ageSec = 0;
    slot.alpha = GORE_POOL_BASE_OPACITY;
    slot.dissolve = 0;
    slot.seq = poolSeq;
    poolSeq += 1;
    poolsSpawnedTotal += 1;
    poolsDirty = true;
  }

  function removePool(index: number): void {
    const last = activePools - 1;
    if (index < last) {
      const tmp = pools[index];
      pools[index] = pools[last];
      pools[last] = tmp;
    }
    activePools = last;
  }

  // --- debris ---------------------------------------------------------------------

  function emitDebris(
    kind: number,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    spread: number,
    speedMin: number,
    speedMax: number,
  ): void {
    let slot: DebrisSlot;
    if (activeDebris < maxDebris) {
      slot = debris[activeDebris];
      activeDebris += 1;
    } else {
      let oldest = 0;
      for (let i = 1; i < activeDebris; i += 1) {
        if (debris[i].seq < debris[oldest].seq) oldest = i;
      }
      slot = debris[oldest];
    }
    randomDirection(dx, dy, dz, spread);
    const speed = between(speedMin, speedMax);
    slot.kind = kind;
    slot.x = ox + (rng.next() - 0.5) * 0.01;
    slot.y = oy + (rng.next() - 0.5) * 0.01;
    slot.z = oz + (rng.next() - 0.5) * 0.01;
    slot.vx = rdX * speed;
    slot.vy = rdY * speed;
    slot.vz = rdZ * speed;
    slot.rx = rng.next() * Math.PI * 2;
    slot.ry = rng.next() * Math.PI * 2;
    slot.rz = rng.next() * Math.PI * 2;
    slot.wx = between(-18, 18);
    slot.wy = between(-12, 12);
    slot.wz = between(-18, 18);
    slot.ageSec = 0;
    slot.life = DEBRIS_LIFE[kind] * between(0.75, 1.15);
    slot.settled = false;
    slot.startedAboveTable = oy >= -0.005;
    slot.seq = debrisSeq;
    debrisSeq += 1;
    slot.glow = 0;
    const mix = rng.next();
    let c0: THREE.Color = COLOR.woodRaw;
    let c1: THREE.Color = COLOR.woodOak;
    switch (kind) {
      case DEBRIS_SPLINTER:
        slot.sx = between(0.0025, 0.0045);
        slot.sy = between(0.0025, 0.004);
        slot.sz = between(0.016, 0.034);
        break;
      case DEBRIS_BONE:
        c0 = COLOR.boneIvory;
        c1 = COLOR.boneCrevice;
        slot.sx = between(0.003, 0.007);
        slot.sy = between(0.003, 0.006);
        slot.sz = between(0.004, 0.009);
        break;
      case DEBRIS_EMBER:
        c0 = COLOR.ember;
        c1 = COLOR.torchAmber;
        slot.sx = between(0.0018, 0.003);
        slot.sy = slot.sx;
        slot.sz = slot.sx * between(1, 2.2);
        slot.glow = between(2.4, 3.6);
        break;
      case DEBRIS_SHELL:
        c0 = COLOR.brass;
        c1 = COLOR.brass;
        slot.sx = 0.0034;
        slot.sy = 0.0034;
        slot.sz = 0.0085;
        slot.glow = 0.15;
        break;
      default:
        c0 = COLOR.woodOak;
        c1 = COLOR.woodGrain;
        slot.sx = between(0.005, 0.008);
        slot.sy = between(0.0025, 0.0035);
        slot.sz = between(0.022, 0.036);
        break;
    }
    slot.r = c0.r + (c1.r - c0.r) * mix * 0.6;
    slot.g = c0.g + (c1.g - c0.g) * mix * 0.6;
    slot.b = c0.b + (c1.b - c0.b) * mix * 0.6;
    debrisDirty = true;
  }

  function removeDebris(index: number): void {
    const last = activeDebris - 1;
    if (index < last) {
      const tmp = debris[index];
      debris[index] = debris[last];
      debris[last] = tmp;
    }
    activeDebris = last;
  }

  // --- fx -------------------------------------------------------------------------

  function emitFx(
    pool: FxPool,
    shape: number,
    billboard: boolean,
    x: number,
    y: number,
    z: number,
    size0: number,
    size1: number,
    life: number,
    alpha0: number,
    color: THREE.Color,
    fade: number,
    delaySec = 0,
    vx = 0,
    vy = 0,
    vz = 0,
  ): void {
    let slot: FxSlot;
    if (pool.active < pool.max) {
      slot = pool.slots[pool.active];
      pool.active += 1;
    } else {
      let oldest = 0;
      for (let i = 1; i < pool.active; i += 1) {
        if (pool.slots[i].seq < pool.slots[oldest].seq) oldest = i;
      }
      slot = pool.slots[oldest];
    }
    slot.shape = shape;
    slot.billboard = billboard;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.size0 = size0;
    slot.size1 = size1;
    slot.life = Math.max(0.02, life);
    slot.alpha0 = alpha0;
    slot.fade = fade;
    slot.r = color.r;
    slot.g = color.g;
    slot.b = color.b;
    slot.seed = rng.next();
    slot.ageSec = -Math.max(0, delaySec);
    slot.seq = pool.nextSeq;
    pool.nextSeq += 1;
    pool.dirty = true;
  }

  function removeFx(pool: FxPool, index: number): void {
    const last = pool.active - 1;
    if (index < last) {
      const tmp = pool.slots[index];
      pool.slots[index] = pool.slots[last];
      pool.slots[last] = tmp;
    }
    pool.active = last;
  }

  // --- composite spawners ---------------------------------------------------------

  function emitBoneShatter(origin: THREE.Vector3, dir: THREE.Vector3, intensity: number): number {
    const shards = Math.round(14 * intensity);
    const sparks = Math.round(8 * intensity);
    for (let i = 0; i < shards; i += 1) {
      emitDebris(
        DEBRIS_BONE,
        origin.x,
        origin.y,
        origin.z,
        dir.x,
        dir.y + 0.5,
        dir.z,
        0.9,
        0.5,
        1.6,
      );
    }
    for (let i = 0; i < sparks; i += 1) {
      emitDebris(
        DEBRIS_EMBER,
        origin.x,
        origin.y,
        origin.z,
        dir.x,
        dir.y + 0.8,
        dir.z,
        1.0,
        0.6,
        1.8,
      );
    }
    emitFx(
      smokePool,
      FX_DISC,
      true,
      origin.x,
      origin.y,
      origin.z,
      0.02,
      0.07,
      0.9,
      0.45,
      COLOR.boneDust,
      FADE_SMOKE,
      0,
      0,
      0.06,
      0,
    );
    emitFx(
      glowPool,
      FX_SPARKLE,
      true,
      origin.x,
      origin.y,
      origin.z,
      0.012,
      0.03,
      0.22,
      0.85,
      COLOR.ember,
      FADE_QUAD,
    );
    return shards + sparks + 2;
  }

  function spawnBloodJet(
    origin: GoreVec3Input,
    direction: GoreVec3Input,
    count: number,
    intensity = 1,
    archetype?: EnemyArchetypeId | null,
  ): number {
    if (disposed) return 0;
    readVec3Into(origin, scratchA);
    normalizeOrUp(readVec3Into(direction, scratchB));
    const safeIntensity = Number.isFinite(intensity) ? Math.min(2.5, Math.max(0.25, intensity)) : 1;
    if (isBloodlessArchetype(archetype)) {
      return emitBoneShatter(scratchA, scratchB, Math.min(1.5, safeIntensity));
    }
    const n = scaledDropletCount(count);
    if (n === 0) return 0;
    return emitDroplets(scratchA, scratchB, n, safeIntensity, 0.32, 1.4, 2.8, 0.35);
  }

  function spawnDismembermentBurst(
    origin: GoreVec3Input,
    normal: GoreVec3Input,
    burst: GoreBurstOptions = {},
  ): number {
    if (disposed) return 0;
    readVec3Into(origin, scratchA);
    normalizeOrUp(readVec3Into(normal, scratchB));
    const intensity =
      typeof burst.intensity === 'number' && Number.isFinite(burst.intensity)
        ? Math.min(2.5, Math.max(0.25, burst.intensity))
        : 1.3;
    if (isBloodlessArchetype(burst.archetype)) {
      return emitBoneShatter(scratchA, scratchB, Math.min(1.6, intensity));
    }
    const requested =
      typeof burst.droplets === 'number' && Number.isFinite(burst.droplets)
        ? burst.droplets
        : DISMEMBERMENT_BURST_DROPLETS;
    const total = scaledDropletCount(requested);
    if (total === 0) return 0;
    const jet = Math.max(1, Math.round(total * 0.7));
    const spray = total - jet;
    let spawned = emitDroplets(scratchA, scratchB, jet, intensity, 0.22, 1.6, 3.1, 0.3);
    if (spray > 0) {
      spawned += emitDroplets(scratchA, scratchB, spray, intensity, 1.1, 0.6, 1.5, 0.5);
    }
    return spawned;
  }

  function spawnBloodPool(
    x: number,
    y: number,
    z: number,
    radius = 0.06,
    archetype?: EnemyArchetypeId | null,
  ): boolean {
    if (disposed || isBloodlessArchetype(archetype)) return false;
    addPool(x, y, z, radius, false);
    return true;
  }

  function spawnWoodSplinters(
    origin: GoreVec3Input,
    normal: GoreVec3Input,
    splinter: WoodSplinterOptions = {},
  ): number {
    if (disposed) return 0;
    readVec3Into(origin, scratchA);
    normalizeOrUp(readVec3Into(normal, scratchB));
    const breach = splinter.breach === true;
    const base =
      typeof splinter.count === 'number' && Number.isFinite(splinter.count)
        ? Math.max(0, Math.floor(splinter.count))
        : 22;
    const count = breach ? Math.round(base * 1.6) : base;
    const speedMax = breach ? 2.6 : 1.7;
    for (let i = 0; i < count; i += 1) {
      emitDebris(
        i % 5 === 4 ? DEBRIS_STAVE : DEBRIS_SPLINTER,
        scratchA.x,
        scratchA.y,
        scratchA.z,
        scratchB.x,
        scratchB.y + 0.45,
        scratchB.z,
        0.85,
        0.5,
        speedMax,
      );
    }
    const puffs = breach ? 3 : 1;
    for (let i = 0; i < puffs; i += 1) {
      emitFx(
        smokePool,
        FX_DISC,
        true,
        scratchA.x + (rng.next() - 0.5) * 0.03,
        scratchA.y + i * 0.012,
        scratchA.z + (rng.next() - 0.5) * 0.03,
        0.02,
        breach ? 0.09 : 0.055,
        0.8 + i * 0.15,
        0.5,
        COLOR.woodDust,
        FADE_SMOKE,
        i * 0.05,
        scratchB.x * 0.05,
        0.05,
        scratchB.z * 0.05,
      );
    }
    return count + puffs;
  }

  function spawnSapperExplosion(origin: GoreVec3Input, intensity = 1): number {
    if (disposed) return 0;
    readVec3Into(origin, scratchA);
    const k = Number.isFinite(intensity) ? Math.min(2, Math.max(0.4, intensity)) : 1;
    const { x, y, z } = scratchA;
    emitFx(glowPool, FX_STAR, true, x, y + 0.02, z, 0.05, 0.16, 0.16, 1, COLOR.fireCore, FADE_QUAD);
    emitFx(
      glowPool,
      FX_DISC,
      true,
      x,
      y + 0.03,
      z,
      0.04,
      0.14 * k,
      0.45,
      0.95,
      COLOR.fireOrange,
      FADE_QUAD,
    );
    emitFx(
      glowPool,
      FX_DISC,
      true,
      x,
      y + 0.05,
      z,
      0.03,
      0.09 * k,
      0.6,
      0.8,
      COLOR.ember,
      FADE_QUAD,
      0.05,
      0,
      0.18,
      0,
    );
    emitFx(
      glowPool,
      FX_RING,
      false,
      x,
      y + 0.002,
      z,
      0.04,
      0.24 * k,
      0.4,
      0.85,
      COLOR.torchAmber,
      FADE_LINEAR,
    );
    let spawned = 4;
    for (let i = 0; i < 4; i += 1) {
      emitFx(
        smokePool,
        FX_DISC,
        true,
        x + (rng.next() - 0.5) * 0.05,
        y + 0.04 + i * 0.02,
        z + (rng.next() - 0.5) * 0.05,
        0.04,
        0.14 * k,
        1.3 + i * 0.12,
        0.62,
        COLOR.kegSmoke,
        FADE_SMOKE,
        0.06 + i * 0.05,
        (rng.next() - 0.5) * 0.06,
        0.12,
        (rng.next() - 0.5) * 0.06,
      );
      spawned += 1;
    }
    const embers = Math.round(36 * k);
    const staves = Math.round(14 * k);
    const shards = Math.round(16 * k);
    for (let i = 0; i < embers; i += 1) {
      emitDebris(DEBRIS_EMBER, x, y + 0.03, z, 0, 1, 0, 1.4, 0.8, 2.6);
    }
    for (let i = 0; i < staves; i += 1) {
      emitDebris(DEBRIS_STAVE, x, y + 0.03, z, 0, 1, 0, 1.3, 0.9, 2.4);
    }
    for (let i = 0; i < shards; i += 1) {
      emitDebris(DEBRIS_BONE, x, y + 0.04, z, 0, 1, 0, 1.2, 0.7, 2.0);
    }
    return spawned + embers + staves + shards;
  }

  function spawnFistSmashRing(x: number, y: number, z: number, strength = 1): number {
    if (disposed) return 0;
    const k = Number.isFinite(strength) ? Math.min(2, Math.max(0.3, strength)) : 1;
    const sx = Number.isFinite(x) ? x : 0;
    const sy = (Number.isFinite(y) ? y : 0) + GORE_POOL_Y_BIAS * 2;
    const sz = Number.isFinite(z) ? z : 0;
    emitFx(
      glowPool,
      FX_RING,
      false,
      sx,
      sy,
      sz,
      0.03,
      0.2 * k,
      0.32,
      0.95,
      COLOR.impactRing,
      FADE_LINEAR,
    );
    emitFx(
      glowPool,
      FX_RING,
      false,
      sx,
      sy,
      sz,
      0.02,
      0.13 * k,
      0.42,
      0.55,
      COLOR.torchAmber,
      FADE_LINEAR,
      0.06,
    );
    emitFx(
      smokePool,
      FX_DISC,
      true,
      sx,
      sy + 0.015,
      sz,
      0.03,
      0.08 * k,
      0.7,
      0.35,
      COLOR.woodDust,
      FADE_SMOKE,
      0,
      0,
      0.05,
      0,
    );
    return 3;
  }

  function spawnDustPuff(
    x: number,
    y: number,
    z: number,
    strength = 1,
    material: DustMaterial = 'wood',
  ): number {
    if (disposed) return 0;
    const k = Number.isFinite(strength) ? Math.min(2, Math.max(0.3, strength)) : 1;
    const sx = Number.isFinite(x) ? x : 0;
    const sy = Number.isFinite(y) ? y : 0;
    const sz = Number.isFinite(z) ? z : 0;
    const stone = material === 'stone';
    emitFx(
      smokePool,
      FX_DISC,
      true,
      sx,
      sy + 0.01,
      sz,
      0.015,
      0.06 * k,
      0.6,
      0.45,
      stone ? COLOR.boneDust : COLOR.woodDust,
      FADE_SMOKE,
      0,
      0,
      0.06,
      0,
    );
    emitFx(
      smokePool,
      FX_DISC,
      true,
      sx,
      sy + 0.02,
      sz,
      0.01,
      0.04 * k,
      0.8,
      0.3,
      stone ? COLOR.kegSmoke : COLOR.woodRaw,
      FADE_SMOKE,
      0.05,
      0,
      0.04,
      0,
    );
    return 2;
  }

  function spawnWeaponEffect(effect: GoreWeaponEffect): number {
    if (disposed) return 0;
    switch (effect.kind) {
      case 'muzzle_flash': {
        readVec3Into(effect.origin, scratchA);
        normalizeOrUp(readVec3Into(effect.direction, scratchB));
        const { x, y, z } = scratchA;
        emitFx(glowPool, FX_STAR, true, x, y, z, 0.022, 0.05, 0.07, 1, COLOR.fireCore, FADE_QUAD);
        emitFx(
          glowPool,
          FX_DISC,
          true,
          x + scratchB.x * 0.015,
          y + scratchB.y * 0.015,
          z + scratchB.z * 0.015,
          0.016,
          0.034,
          0.09,
          0.9,
          COLOR.torchAmber,
          FADE_QUAD,
        );
        emitFx(
          smokePool,
          FX_DISC,
          true,
          x,
          y,
          z,
          0.012,
          0.05,
          0.75,
          0.4,
          COLOR.gunSmoke,
          FADE_SMOKE,
          0.02,
          scratchB.x * 0.12,
          0.05 + scratchB.y * 0.12,
          scratchB.z * 0.12,
        );
        if (effect.ejectDirection) {
          normalizeOrUp(readVec3Into(effect.ejectDirection, scratchC));
        } else {
          scratchC.crossVectors(scratchB, upAxis);
          if (scratchC.lengthSq() < 1e-6) scratchC.set(1, 0, 0);
          scratchC.normalize().addScaledVector(upAxis, 0.7).normalize();
        }
        emitDebris(
          DEBRIS_SHELL,
          x - scratchB.x * 0.04,
          y,
          z - scratchB.z * 0.04,
          scratchC.x,
          scratchC.y,
          scratchC.z,
          0.18,
          1.1,
          1.6,
        );
        return 4;
      }
      case 'arrow_trail': {
        readVec3Into(effect.from, scratchA);
        readVec3Into(effect.to, scratchB);
        const steps = 9;
        for (let i = 0; i < steps; i += 1) {
          const t = i / (steps - 1);
          emitFx(
            glowPool,
            FX_DISC,
            true,
            scratchA.x + (scratchB.x - scratchA.x) * t,
            scratchA.y + (scratchB.y - scratchA.y) * t,
            scratchA.z + (scratchB.z - scratchA.z) * t,
            0.009,
            0.004,
            0.32,
            0.85 - 0.35 * (1 - t),
            COLOR.arrowViolet,
            FADE_LINEAR,
            t * 0.08,
          );
        }
        return steps;
      }
      case 'arrow_impact': {
        readVec3Into(effect.origin, scratchA);
        normalizeOrUp(readVec3Into(effect.normal, scratchB));
        emitFx(
          glowPool,
          FX_SPARKLE,
          true,
          scratchA.x,
          scratchA.y,
          scratchA.z,
          0.012,
          0.035,
          0.2,
          0.9,
          COLOR.riftViolet,
          FADE_QUAD,
        );
        return 1 + spawnImpactSpray(scratchA, scratchB, 9, 1.0, effect.archetype);
      }
      case 'bullet_exit': {
        readVec3Into(effect.origin, scratchA);
        normalizeOrUp(readVec3Into(effect.direction, scratchB));
        return spawnImpactSpray(scratchA, scratchB, 12, 1.6, effect.archetype);
      }
      case 'spear_impale': {
        readVec3Into(effect.origin, scratchA);
        normalizeOrUp(readVec3Into(effect.normal, scratchB));
        emitFx(
          glowPool,
          FX_RING,
          true,
          scratchA.x,
          scratchA.y,
          scratchA.z,
          0.015,
          0.06,
          0.28,
          0.8,
          COLOR.spearGold,
          FADE_LINEAR,
        );
        emitFx(
          glowPool,
          FX_SPARKLE,
          true,
          scratchA.x,
          scratchA.y,
          scratchA.z,
          0.01,
          0.03,
          0.22,
          0.9,
          COLOR.spearGold,
          FADE_QUAD,
        );
        return 2 + spawnImpactSpray(scratchA, scratchB, 10, 1.1, effect.archetype);
      }
      case 'spear_recall': {
        readVec3Into(effect.origin, scratchA);
        emitFx(
          glowPool,
          FX_RING,
          true,
          scratchA.x,
          scratchA.y,
          scratchA.z,
          0.06,
          0.02,
          0.35,
          0.75,
          COLOR.riftViolet,
          FADE_LINEAR,
        );
        for (let i = 0; i < 3; i += 1) {
          emitFx(
            glowPool,
            FX_SPARKLE,
            true,
            scratchA.x + (rng.next() - 0.5) * 0.05,
            scratchA.y + (rng.next() - 0.5) * 0.05,
            scratchA.z + (rng.next() - 0.5) * 0.05,
            0.008,
            0.022,
            0.3,
            0.85,
            COLOR.arrowViolet,
            FADE_QUAD,
            i * 0.05,
          );
        }
        return 4;
      }
      case 'rift_surge': {
        readVec3Into(effect.origin, scratchA);
        const k =
          typeof effect.strength === 'number' && Number.isFinite(effect.strength)
            ? Math.min(2, Math.max(0.3, effect.strength))
            : 1;
        emitFx(
          glowPool,
          FX_RING,
          true,
          scratchA.x,
          scratchA.y,
          scratchA.z,
          0.03,
          0.14 * k,
          0.5,
          0.9,
          COLOR.riftViolet,
          FADE_LINEAR,
        );
        emitFx(
          glowPool,
          FX_SPARKLE,
          true,
          scratchA.x,
          scratchA.y,
          scratchA.z,
          0.02,
          0.06 * k,
          0.35,
          0.85,
          COLOR.arrowViolet,
          FADE_QUAD,
          0.04,
        );
        return 2;
      }
      default:
        return 0;
    }
  }

  function spawnImpactSpray(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    intensity: number,
    archetype: EnemyArchetypeId | null | undefined,
  ): number {
    if (isBloodlessArchetype(archetype)) {
      return emitBoneShatter(origin, dir, 0.6);
    }
    const n = scaledDropletCount(count);
    return emitDroplets(origin, dir, n, intensity, 0.4, 1.2, 2.4, 0.25);
  }

  // --- simulation -------------------------------------------------------------------

  function stepDroplets(dt: number): void {
    const elevated = floorOffsetY < -0.01;
    for (let i = activeDroplets - 1; i >= 0; i -= 1) {
      const d = droplets[i];
      d.ageSec += dt;
      if (d.ageSec >= GORE_DROPLET_MAX_LIFETIME_SEC) {
        removeDroplet(i);
        continue;
      }
      const prevY = d.y;
      d.vy += BLOOD_GRAVITY_Y * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (
        d.y <= 0 &&
        (!elevated || (d.startedAboveTable && prevY >= -0.005 && isInsideTable(d.x, d.z)))
      ) {
        addPool(d.x, 0, d.z, 0.034 + d.scale * 0.026, true);
        removeDroplet(i);
        continue;
      }
      if (d.y <= floorOffsetY) {
        addPool(d.x, floorOffsetY, d.z, 0.04 + d.scale * 0.028, true);
        removeDroplet(i);
      }
    }
    dropletsDirty = true;
  }

  function stepPools(dt: number): void {
    if (activePools === 0) return;
    const ttl = BLOOD_POOL_GROW_DURATION_SEC + holdDuration() + BLOOD_POOL_FADE_DURATION_SEC;
    for (let i = activePools - 1; i >= 0; i -= 1) {
      const p = pools[i];
      p.ageSec += dt;
      if (p.ageSec >= ttl) {
        removePool(i);
        poolsExpiredTotal += 1;
      }
    }
    poolsDirty = true;
  }

  function stepDebris(dt: number): void {
    if (activeDebris === 0) return;
    const elevated = floorOffsetY < -0.01;
    for (let i = activeDebris - 1; i >= 0; i -= 1) {
      const s = debris[i];
      s.ageSec += dt;
      if (s.ageSec >= s.life) {
        removeDebris(i);
        continue;
      }
      if (s.settled) continue;
      const drag = Math.max(0, 1 - DEBRIS_DRAG[s.kind] * dt);
      s.vx *= drag;
      s.vz *= drag;
      s.vy = s.vy * drag + DEBRIS_GRAVITY[s.kind] * dt;
      const prevY = s.y;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += s.wx * dt;
      s.ry += s.wy * dt;
      s.rz += s.wz * dt;
      let surface = Number.NEGATIVE_INFINITY;
      if (
        s.y <= 0 &&
        (!elevated || (s.startedAboveTable && prevY >= -0.005 && isInsideTable(s.x, s.z)))
      ) {
        surface = 0;
      } else if (s.y <= floorOffsetY) {
        surface = floorOffsetY;
      }
      if (surface === Number.NEGATIVE_INFINITY) continue;
      if (s.kind === DEBRIS_EMBER) {
        removeDebris(i);
        continue;
      }
      s.y = surface + s.sy * 0.5;
      const bounce = DEBRIS_BOUNCE[s.kind];
      if (bounce > 0 && s.vy < -0.6) {
        s.vy = -s.vy * bounce;
        s.vx *= 0.55;
        s.vz *= 0.55;
        s.wx *= 0.5;
        s.wz *= 0.5;
      } else {
        s.settled = true;
        s.rx = s.kind === DEBRIS_BONE ? s.rx : Math.PI / 2;
        s.vx = 0;
        s.vy = 0;
        s.vz = 0;
      }
    }
    debrisDirty = true;
  }

  function stepFx(pool: FxPool, dt: number): void {
    if (pool.active === 0) return;
    for (let i = pool.active - 1; i >= 0; i -= 1) {
      const f = pool.slots[i];
      f.ageSec += dt;
      if (f.ageSec >= f.life) {
        removeFx(pool, i);
        continue;
      }
      if (f.ageSec > 0) {
        const damp = Math.max(0, 1 - 1.4 * dt);
        f.vx *= damp;
        f.vy *= damp;
        f.vz *= damp;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.z += f.vz * dt;
      }
    }
    pool.dirty = true;
  }

  // --- GPU sync ---------------------------------------------------------------------

  function syncDroplets(): void {
    for (let i = 0; i < activeDroplets; i += 1) {
      const d = droplets[i];
      scratchPos.set(d.x, d.y, d.z);
      scratchDir.set(d.vx, d.vy, d.vz);
      const speed = scratchDir.length();
      if (speed > 1e-4) {
        scratchDir.multiplyScalar(1 / speed);
        scratchQuat.setFromUnitVectors(upAxis, scratchDir);
      } else {
        scratchQuat.identity();
      }
      const stretch = 1 + Math.min(2.4, speed * 0.5);
      scratchScale.set(d.scale, d.scale * stretch, d.scale);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      dropletMesh.setMatrixAt(i, scratchMatrix);
    }
    dropletMesh.count = activeDroplets;
    dropletMesh.visible = activeDroplets > 0;
    if (activeDroplets > 0) dropletMesh.instanceMatrix.needsUpdate = true;
    dropletsDirty = false;
  }

  function syncPools(): void {
    const grow = BLOOD_POOL_GROW_DURATION_SEC;
    const holdEnd = grow + holdDuration();
    for (let i = 0; i < activePools; i += 1) {
      const p = pools[i];
      let scale = 1;
      if (p.ageSec < grow) {
        const inv = 1 - p.ageSec / grow;
        scale = 0.2 + 0.8 * (1 - inv * inv * inv);
        p.alpha = GORE_POOL_BASE_OPACITY;
        p.dissolve = 0;
      } else if (p.ageSec < holdEnd) {
        p.alpha = GORE_POOL_BASE_OPACITY;
        p.dissolve = 0;
      } else {
        const f = Math.min(1, (p.ageSec - holdEnd) / BLOOD_POOL_FADE_DURATION_SEC);
        scale = 1 + 0.06 * f;
        p.alpha = GORE_POOL_BASE_OPACITY * (1 - f * f);
        p.dissolve = f;
      }
      const radius = p.radius * scale;
      scratchPos.set(p.x, p.y + GORE_POOL_Y_BIAS, p.z);
      scratchQuat.setFromAxisAngle(upAxis, p.yaw);
      scratchScale.set(radius, 1, radius * p.aspectZ);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      poolMesh.setMatrixAt(i, scratchMatrix);
      poolSeedArray[i] = p.seed;
      poolFadeArray[i * 2] = p.alpha;
      poolFadeArray[i * 2 + 1] = p.dissolve;
    }
    poolMesh.count = activePools;
    poolMesh.visible = activePools > 0;
    if (activePools > 0) {
      poolMesh.instanceMatrix.needsUpdate = true;
      poolSeedAttr.needsUpdate = true;
      poolFadeAttr.needsUpdate = true;
    }
    poolsDirty = false;
  }

  function syncDebris(): void {
    for (let i = 0; i < activeDebris; i += 1) {
      const s = debris[i];
      const remaining = s.life - s.ageSec;
      const shrink = remaining < s.life * 0.3 ? Math.max(0, remaining / (s.life * 0.3)) : 1;
      scratchPos.set(s.x, s.y, s.z);
      scratchEuler.set(s.rx, s.ry, s.rz);
      scratchQuat.setFromEuler(scratchEuler);
      scratchScale.set(s.sx * shrink, s.sy * shrink, s.sz * shrink);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      debrisMesh.setMatrixAt(i, scratchMatrix);
      debrisColorArray[i * 3] = s.r;
      debrisColorArray[i * 3 + 1] = s.g;
      debrisColorArray[i * 3 + 2] = s.b;
      debrisGlowArray[i] = s.kind === DEBRIS_EMBER ? s.glow * shrink : s.glow;
    }
    debrisMesh.count = activeDebris;
    debrisMesh.visible = activeDebris > 0;
    if (activeDebris > 0) {
      debrisMesh.instanceMatrix.needsUpdate = true;
      if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
      debrisGlowAttr.needsUpdate = true;
    }
    debrisDirty = false;
  }

  function syncFx(pool: FxPool): void {
    for (let i = 0; i < pool.active; i += 1) {
      const f = pool.slots[i];
      let size = 0;
      let alpha = 0;
      let progress = 0;
      if (f.ageSec >= 0) {
        progress = f.ageSec / f.life;
        const ease = 1 - (1 - progress) * (1 - progress);
        size = f.size0 + (f.size1 - f.size0) * ease;
        const inv = 1 - progress;
        if (f.fade === FADE_QUAD) {
          alpha = f.alpha0 * inv * inv;
        } else if (f.fade === FADE_SMOKE) {
          alpha = f.alpha0 * Math.min(1, progress / 0.12) * inv;
        } else {
          alpha = f.alpha0 * inv;
        }
      }
      scratchPos.set(f.x, f.y, f.z);
      if (f.billboard) {
        scratchQuat.identity();
      } else {
        scratchQuat.copy(flatQuat);
      }
      scratchScale.set(size, size, size);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      pool.mesh.setMatrixAt(i, scratchMatrix);
      pool.params[i * 4] = f.shape;
      pool.params[i * 4 + 1] = progress;
      pool.params[i * 4 + 2] = alpha;
      pool.params[i * 4 + 3] = f.seed;
      pool.billboard[i] = f.billboard ? 1 : 0;
      pool.colors[i * 3] = f.r;
      pool.colors[i * 3 + 1] = f.g;
      pool.colors[i * 3 + 2] = f.b;
    }
    pool.mesh.count = pool.active;
    pool.mesh.visible = pool.active > 0;
    if (pool.active > 0) {
      pool.mesh.instanceMatrix.needsUpdate = true;
      pool.paramsAttr.needsUpdate = true;
      pool.billboardAttr.needsUpdate = true;
      pool.colorAttr.needsUpdate = true;
    }
    pool.dirty = false;
  }

  function syncDirty(): void {
    if (dropletsDirty) syncDroplets();
    if (poolsDirty) syncPools();
    if (debrisDirty) syncDebris();
    if (glowPool.dirty) syncFx(glowPool);
    if (smokePool.dirty) syncFx(smokePool);
  }

  function update(dt: number): void {
    if (disposed) return;
    if (Number.isFinite(dt) && dt > 0) {
      const safeDt = Math.min(dt, 0.25);
      if (activeDroplets > 0) stepDroplets(safeDt);
      stepPools(safeDt);
      stepDebris(safeDt);
      stepFx(glowPool, safeDt);
      stepFx(smokePool, safeDt);
    }
    syncDirty();
  }

  function setGoreIntensity(mode: GoreIntensity): void {
    if (disposed) return;
    const next: GoreIntensity = mode === 'reduced' ? 'reduced' : 'full';
    if (next === goreIntensity) return;
    goreIntensity = next;
    const cap = poolCap();
    while (activePools > cap) {
      let oldest = 0;
      for (let i = 1; i < activePools; i += 1) {
        if (pools[i].seq < pools[oldest].seq) oldest = i;
      }
      removePool(oldest);
      poolsExpiredTotal += 1;
    }
    const ttl = BLOOD_POOL_GROW_DURATION_SEC + holdDuration() + BLOOD_POOL_FADE_DURATION_SEC;
    for (let i = activePools - 1; i >= 0; i -= 1) {
      if (pools[i].ageSec >= ttl) {
        removePool(i);
        poolsExpiredTotal += 1;
      }
    }
    poolsDirty = true;
    syncDirty();
  }

  function setArenaSurface(width: number, depth: number, nextFloorOffsetY: number): void {
    halfArenaWidth = Number.isFinite(width) && width > 0 ? width * 0.5 : Number.POSITIVE_INFINITY;
    halfArenaDepth = Number.isFinite(depth) && depth > 0 ? depth * 0.5 : Number.POSITIVE_INFINITY;
    floorOffsetY = Number.isFinite(nextFloorOffsetY) ? nextFloorOffsetY : 0;
  }
  setArenaSurface(options.arenaWidth ?? Number.NaN, options.arenaDepth ?? Number.NaN, floorOffsetY);

  function setKeyLightDirection(direction: GoreVec3Input): void {
    normalizeOrUp(readVec3Into(direction, keyLightUniform.value));
  }

  function getActiveCounts(): Readonly<GoreActiveCounts> {
    let splinters = 0;
    let bone = 0;
    let embers = 0;
    let shells = 0;
    for (let i = 0; i < activeDebris; i += 1) {
      const kind = debris[i].kind;
      if (kind === DEBRIS_SPLINTER || kind === DEBRIS_STAVE) splinters += 1;
      else if (kind === DEBRIS_BONE) bone += 1;
      else if (kind === DEBRIS_EMBER) embers += 1;
      else if (kind === DEBRIS_SHELL) shells += 1;
    }
    counts.droplets = activeDroplets;
    counts.pools = activePools;
    counts.debris = activeDebris;
    counts.splinters = splinters;
    counts.boneShards = bone;
    counts.embers = embers;
    counts.shells = shells;
    counts.glowFx = glowPool.active;
    counts.smokeFx = smokePool.active;
    counts.total = activeDroplets + activePools + activeDebris + glowPool.active + smokePool.active;
    return counts;
  }

  function clear(): void {
    activeDroplets = 0;
    activePools = 0;
    activeDebris = 0;
    glowPool.active = 0;
    smokePool.active = 0;
    dropletsDirty = true;
    poolsDirty = true;
    debrisDirty = true;
    glowPool.dirty = true;
    smokePool.dirty = true;
    syncDirty();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    activeDroplets = 0;
    activePools = 0;
    activeDebris = 0;
    glowPool.active = 0;
    smokePool.active = 0;
    for (const mesh of [dropletMesh, poolMesh, debrisMesh, glowPool.mesh, smokePool.mesh]) {
      mesh.count = 0;
      mesh.dispose();
    }
    for (const geometry of ownedGeometries) geometry.dispose();
    for (const material of ownedMaterials) material.dispose();
    group.clear();
    group.removeFromParent();
  }

  return {
    group,
    dropletMesh,
    poolMesh,
    debrisMesh,
    glowFxMesh: glowPool.mesh,
    smokeFxMesh: smokePool.mesh,
    maxDroplets,
    maxPools,
    reducedMaxPools,
    maxDebris,
    maxGlowFx,
    maxSmokeFx,
    get goreIntensity() {
      return goreIntensity;
    },
    spawnDismembermentBurst,
    spawnBloodJet,
    spawnBloodPool,
    spawnWoodSplinters,
    spawnSapperExplosion,
    spawnFistSmashRing,
    spawnDustPuff,
    spawnWeaponEffect,
    setGoreIntensity,
    setArenaSurface,
    setKeyLightDirection,
    update,
    getActiveCounts,
    getPoolInstanceAlpha: (index: number) =>
      index >= 0 && index < activePools ? pools[index].alpha : 0,
    totalPoolsSpawned: () => poolsSpawnedTotal,
    totalPoolsExpired: () => poolsExpiredTotal,
    clear,
    dispose,
  };
}
