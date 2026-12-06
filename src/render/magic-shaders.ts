import * as THREE from 'three';

export const FIREBALL_COMBUSTION_PROGRAM_KEY = 'table-war-p6-fireball-combustion-v1';
export const FIREBALL_EMBER_PROGRAM_KEY = 'table-war-p6-fireball-ember-v1';
export const CHAIN_LIGHTNING_PROGRAM_KEY = 'table-war-p6-chain-lightning-v1';
export const FROST_NOVA_PROGRAM_KEY = 'table-war-p6-frost-nova-v1';
export const FROST_SHARD_PROGRAM_KEY = 'table-war-p6-frost-shard-v1';
export const GRENADE_BLAST_PROGRAM_KEY = 'table-war-p6-grenade-blast-v1';
export const GRENADE_SHRAPNEL_PROGRAM_KEY = 'table-war-p6-grenade-shrapnel-v1';
export const FROZEN_TINT_PROGRAM_KEY = 'table-war-p6-frozen-enemy-tint-v1';

export const DEFAULT_MAX_FIREBALLS = 16;
export const DEFAULT_MAX_EMBERS = 192;
export const DEFAULT_MAX_LIGHTNING_ARCS = 24;
export const DEFAULT_MAX_FROST_NOVAS = 8;
export const DEFAULT_MAX_FROST_SHARDS = 96;
export const DEFAULT_MAX_GRENADE_BLASTS = 8;
export const DEFAULT_MAX_SHRAPNEL_STREAKS = 128;

export const FIREBALL_DETONATION_DURATION_SEC = 0.55;
export const EMBER_LIFETIME_SEC = 0.65;
export const LIGHTNING_ARC_DURATION_SEC = 0.32;
export const FROST_NOVA_DURATION_SEC = 0.72;
export const FROST_SHARD_LIFETIME_SEC = 0.85;
export const GRENADE_BLAST_DURATION_SEC = 0.62;
export const SHRAPNEL_LIFETIME_SEC = 0.52;

const GRAVITY_Y = -9.81;

/** Art-bible aligned sRGB palette for Phase 6 Dark Magic & Alchemical VFX. */
export const MAGIC_SHADER_PALETTE = Object.freeze({
  fireCore: '#fff1c2',
  fireAmber: '#ff9f38',
  fireOrange: '#ff5a14',
  fireChar: '#5e141a',
  lightningCore: '#f0f9ff',
  lightningArc: '#7dd3fc',
  lightningViolet: '#9c4dff',
  frostCore: '#e8fbff',
  frostIce: '#56ccf2',
  frostDeep: '#245d9c',
  shrapnelHot: '#fff4c8',
  shrapnelSpark: '#ff7a1a',
  shrapnelSmoke: '#3a3640',
});

export type MagicVec3Input = THREE.Vector3 | readonly [number, number, number];

export interface MagicShaderSystemOptions {
  readonly maxFireballs?: number;
  readonly maxEmbers?: number;
  readonly maxLightningArcs?: number;
  readonly maxFrostNovas?: number;
  readonly maxFrostShards?: number;
  readonly maxGrenadeBlasts?: number;
  readonly maxShrapnelStreaks?: number;
}

export interface MagicActiveCounts {
  readonly fireballs: number;
  readonly embers: number;
  readonly lightningArcs: number;
  readonly frostNovas: number;
  readonly frostShards: number;
  readonly grenadeBlasts: number;
  readonly shrapnelStreaks: number;
}

export interface FrozenEnemyTintUniforms {
  readonly uFrostAmount: { value: number };
  readonly uFrostTime: { value: number };
  readonly uFrostColor: { value: THREE.Color };
  readonly uFrostRimColor: { value: THREE.Color };
  readonly uFrostCrackScale: { value: number };
}

export interface MagicShaderSystem {
  readonly group: THREE.Group;
  readonly fireballMesh: THREE.InstancedMesh;
  readonly emberMesh: THREE.InstancedMesh;
  readonly lightningMesh: THREE.InstancedMesh;
  readonly frostNovaMesh: THREE.InstancedMesh;
  readonly frostShardMesh: THREE.InstancedMesh;
  readonly grenadeBlastMesh: THREE.InstancedMesh;
  readonly shrapnelMesh: THREE.InstancedMesh;
  readonly materials: readonly THREE.ShaderMaterial[];

  /**
   * Upserts or refreshes a persistent palm-charged or in-flight fireball by integer `id`
   * (e.g. `projectileId`, or `-1`/`-2` for left/right held palm charges), automatically
   * trailing pooled embers along its motion without per-frame allocations.
   */
  syncFireballOrb(
    id: number,
    position: MagicVec3Input,
    radiusMeters: number,
    chargeIntensity: number,
    emitTrail?: boolean,
  ): void;
  /** Removes a synced palm/flight fireball orb (e.g. on cancel or detonation). */
  clearFireballOrb(id: number): void;
  /** Spawns an expanding fireball combustion burst + ember shower at `position`. */
  spawnFireballExplosion(position: MagicVec3Input, radiusMeters?: number): void;
  /** Spawns a jagged chain-lightning arc across sequential 3D waypoints (`origin -> targets`). */
  spawnChainLightning(points: readonly MagicVec3Input[]): void;
  /** Spawns an expanding Frost Nova crystalline shockwave ring + rising ice spikes. */
  spawnFrostNova(position: MagicVec3Input, radiusMeters?: number): void;
  /** Spawns flying brittle ice chunks when a frozen enemy shatters. */
  spawnFrostShatter(position: MagicVec3Input, chunkCount?: number, speedMps?: number): void;
  /** Spawns an alchemical grenade shockwave blast dome + radial shrapnel streaks. */
  spawnGrenadeBlast(position: MagicVec3Input, radiusMeters?: number): void;

  /** Advances all pooled shader effects and GPU instance buffers with zero per-frame allocations. */
  update(dt: number): void;
  /** Writes current active slot counts into `out` (or returns a reusable internal snapshot). */
  getActiveCounts(): MagicActiveCounts;
  /** Clears all active VFX slots back to zero instances without releasing GPU buffers. */
  reset(): void;
  /** Disposes every geometry and ShaderMaterial owned by this system. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// GLSL Shader Sources (WebGL2 / Quest 3 Mobile-Friendly, No Loops > 3)
// ---------------------------------------------------------------------------

export const FIREBALL_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
attribute vec4 aFireState; // x: progress [0..1], y: intensity [0..1], z: seed, w: kind (0=orb, 1=blast)
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying vec4 vFireState;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

void main() {
  vFireState = aFireState;
  float seed = aFireState.z;
  float isBlast = aFireState.w;
  float scroll = uTime * (isBlast > 0.5 ? 4.8 : 6.2) + seed * 17.0;
  vec3 samplePos = position * 3.2 - vec3(0.0, scroll, 0.0);
  float turb = noise3(samplePos) * 0.65 + noise3(samplePos * 2.1 + 4.3) * 0.35;
  float dispAmp = mix(0.16, 0.34, isBlast) * (0.4 + 0.6 * aFireState.y);
  vec3 displaced = position + normal * ((turb - 0.45) * dispAmp);
  vLocalPos = displaced;

  vec4 worldPos = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
  mat3 normalMat = mat3(modelMatrix) * mat3(instanceMatrix);
  vNormalDir = normalize(normalMat * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const FIREBALL_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uOuterColor;
uniform vec3 uCharColor;
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying vec4 vFireState;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float fbmFire(vec3 p) {
  float v = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    vec3 fl = floor(p);
    vec3 fr = fract(p);
    fr = fr * fr * (3.0 - 2.0 * fr);
    float a = mix(hash31(fl), hash31(fl + vec3(1.0, 0.0, 0.0)), fr.x);
    float b = mix(hash31(fl + vec3(0.0, 1.0, 0.0)), hash31(fl + vec3(1.0, 1.0, 0.0)), fr.x);
    float c = mix(hash31(fl + vec3(0.0, 0.0, 1.0)), hash31(fl + vec3(1.0, 0.0, 1.0)), fr.x);
    float d = mix(hash31(fl + vec3(0.0, 1.0, 1.0)), hash31(fl + vec3(1.0, 1.0, 1.0)), fr.x);
    v += amp * mix(mix(a, b, fr.y), mix(c, d, fr.y), fr.z);
    p = p * 2.05 + vec3(3.1, -2.4, 1.7);
    amp *= 0.5;
  }
  return v;
}

void main() {
  float progress = clamp(vFireState.x, 0.0, 1.0);
  float intensity = clamp(vFireState.y, 0.0, 1.0);
  float seed = vFireState.z;
  float isBlast = vFireState.w;

  vec3 n = normalize(vNormalDir);
  vec3 v = normalize(vViewDir);
  float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.2);

  vec3 p = vLocalPos * 4.2 - vec3(0.0, uTime * 5.0 + seed * 11.0, 0.0);
  float flame = fbmFire(p);
  float heat = clamp(ndotv * 0.72 + flame * 0.65 - progress * isBlast * 0.75, 0.0, 1.0);

  vec3 col = mix(uCharColor, uOuterColor, smoothstep(0.12, 0.42, heat));
  col = mix(col, uMidColor, smoothstep(0.38, 0.72, heat));
  col = mix(col, uCoreColor, smoothstep(0.68, 0.94, heat));
  col += uMidColor * fresnel * (0.65 * intensity);

  float blastFade = 1.0 - smoothstep(0.45, 1.0, progress);
  float dissolve = smoothstep(progress * 0.92, progress * 0.92 + 0.18, flame + ndotv * 0.35);
  float alpha = isBlast > 0.5 ? blastFade * dissolve : clamp(0.75 + 0.25 * flame, 0.0, 1.0) * intensity;
  if (alpha < 0.02) discard;

  gl_FragColor = vec4(col * (1.15 + 0.55 * intensity), alpha);
}
`;

export const EMBER_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
attribute vec4 aEmberState; // x: ageNorm [0..1], y: heat [0..1], z: seed, w: stretch
varying vec2 vUv;
varying vec4 vEmberState;

void main() {
  vUv = uv;
  vEmberState = aEmberState;
  float pulse = 0.85 + 0.15 * sin(uTime * 18.0 + aEmberState.z * 31.0);
  vec3 scaled = position * vec3(pulse, pulse * max(1.0, aEmberState.w), pulse);
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(scaled, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const EMBER_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uCoreColor;
uniform vec3 uEmberColor;
varying vec2 vUv;
varying vec4 vEmberState;

void main() {
  float age = clamp(vEmberState.x, 0.0, 1.0);
  float heat = clamp(vEmberState.y, 0.0, 1.0);
  vec2 centered = vUv * 2.0 - 1.0;
  float radial = 1.0 - clamp(dot(centered, centered), 0.0, 1.0);
  float glow = pow(radial, 1.6);
  float fade = (1.0 - age) * (1.0 - age * 0.35);
  vec3 col = mix(uEmberColor, uCoreColor, clamp(radial * heat * (1.0 - age * 0.5), 0.0, 1.0));
  float alpha = glow * fade;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col * 1.5, alpha);
}
`;

export const CHAIN_LIGHTNING_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
attribute vec3 aArcStart;
attribute vec3 aArcEnd;
attribute vec4 aArcState; // x: ageNorm [0..1], y: seed, z: widthMeters, w: jitterAmplitude
varying vec2 vUv;
varying vec4 vArcState;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Base geometry is a subdivided unit strip: position.x in [0, 1] along arc, position.y in [-0.5, 0.5] across ribbon width
  vUv = uv;
  vArcState = aArcState;
  float t = clamp(position.x, 0.0, 1.0);
  float side = position.y;
  float seed = aArcState.y;
  float width = aArcState.z;
  float jitterAmp = aArcState.w;

  vec3 segVec = aArcEnd - aArcStart;
  float segLen = max(length(segVec), 0.0001);
  vec3 dir = segVec / segLen;
  vec3 upRef = abs(dir.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 perpA = normalize(cross(dir, upRef));
  vec3 perpB = normalize(cross(dir, perpA));

  // Pin endpoints tightly to hand/enemy anchors; displace interior vertices with quantized jagged step noise
  float envelope = sin(t * 3.14159265);
  float frameStep = floor(uTime * 28.0 + seed * 19.0);
  float coarseK = floor(t * 10.0);
  float fineK = floor(t * 22.0);
  float jagA = (hash12(vec2(coarseK, frameStep + seed * 7.0)) - 0.5) * 2.0;
  float jagB = (hash12(vec2(fineK, frameStep * 1.3 + seed * 13.0)) - 0.5) * 2.0;
  float jagC = (hash12(vec2(coarseK + 5.0, frameStep * 0.7 + seed * 23.0)) - 0.5) * 2.0;

  vec3 spinePos = mix(aArcStart, aArcEnd, t);
  spinePos += perpA * ((jagA * 0.72 + jagB * 0.28) * jitterAmp * envelope);
  spinePos += perpB * ((jagC * 0.72 - jagB * 0.28) * jitterAmp * envelope);

  // Camera-facing ribbon expansion perpendicular to the bolt spine
  vec3 toCam = normalize(cameraPosition - spinePos);
  vec3 ribbonSide = cross(dir, toCam);
  float sideLen = length(ribbonSide);
  ribbonSide = sideLen > 0.0001 ? ribbonSide / sideLen : perpA;

  float taper = 0.45 + 0.55 * envelope;
  vec3 worldPos = spinePos + ribbonSide * (side * width * taper);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

export const CHAIN_LIGHTNING_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uCoreColor;
uniform vec3 uArcColor;
uniform vec3 uVioletColor;
varying vec2 vUv;
varying vec4 vArcState;

void main() {
  float age = clamp(vArcState.x, 0.0, 1.0);
  float seed = vArcState.y;
  float across = abs(vUv.y * 2.0 - 1.0);
  float core = exp(-across * across * 16.0);
  float halo = exp(-across * across * 3.4);
  float flicker = 0.78 + 0.22 * sin(uTime * 64.0 + vUv.x * 24.0 + seed * 17.0);
  float life = (1.0 - smoothstep(0.55, 1.0, age)) * flicker;

  vec3 col = mix(uVioletColor, uArcColor, clamp(halo * 1.2, 0.0, 1.0));
  col = mix(col, uCoreColor, clamp(core * 1.35, 0.0, 1.0));
  float alpha = clamp((core * 1.1 + halo * 0.65) * life, 0.0, 1.0);
  if (alpha < 0.02) discard;

  gl_FragColor = vec4(col * (1.5 + 0.8 * core), alpha);
}
`;

export const FROST_NOVA_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
attribute vec4 aNovaState; // x: progress [0..1], y: maxRadius, z: seed, w: intensity
varying vec2 vUv;
varying vec3 vLocalPos;
varying vec4 vNovaState;

void main() {
  vUv = uv;
  vNovaState = aNovaState;
  float progress = clamp(aNovaState.x, 0.0, 1.0);
  float seed = aNovaState.z;
  float angle = atan(position.z, position.x);
  float radius = length(position.xz);

  // Faceted hexagonal crystalline ridge crest along the expanding frost wavefront
  float hexWave = abs(sin(angle * 6.0 + seed * 6.2831)) * 0.55 + abs(sin(angle * 12.0 - seed * 3.1)) * 0.45;
  float crest = smoothstep(0.58, 0.92, radius) * (1.0 - smoothstep(0.92, 1.02, radius));
  float spikeLift = crest * hexWave * (1.0 - progress * 0.55) * 0.065;

  vec3 p = position;
  p.y += spikeLift;
  vLocalPos = p;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const FROST_NOVA_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uFrostCore;
uniform vec3 uFrostIce;
uniform vec3 uFrostDeep;
varying vec2 vUv;
varying vec3 vLocalPos;
varying vec4 vNovaState;

void main() {
  float progress = clamp(vNovaState.x, 0.0, 1.0);
  float seed = vNovaState.z;
  float intensity = vNovaState.w;

  float r = length(vLocalPos.xz);
  float angle = atan(vLocalPos.z, vLocalPos.x);
  float facet = 0.5 + 0.5 * cos(angle * 12.0 + r * 18.0 + seed * 9.0);
  float glint = pow(0.5 + 0.5 * sin(angle * 18.0 - uTime * 9.0 + r * 24.0), 4.0);

  // Crisp leading shockwave crystal ring + trailing frost sheet
  float outerEdge = 1.0 - smoothstep(0.92, 1.0, r);
  float ringBand = smoothstep(0.52, 0.86, r) * outerEdge;
  float innerFrost = smoothstep(0.08, 0.60, r) * (1.0 - smoothstep(0.60, 0.94, r)) * 0.42;
  float fade = 1.0 - smoothstep(0.45, 1.0, progress);

  vec3 col = mix(uFrostDeep, uFrostIce, clamp(ringBand * 0.85 + facet * 0.35, 0.0, 1.0));
  col = mix(col, uFrostCore, clamp(ringBand * (0.45 + 0.55 * glint), 0.0, 1.0));

  float alpha = clamp((ringBand * 0.95 + innerFrost) * fade * intensity, 0.0, 1.0);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col * (1.2 + 0.5 * glint), alpha);
}
`;

export const FROST_SHARD_VERTEX_SHADER = /* glsl */ `
attribute vec4 aShardState; // x: ageNorm [0..1], y: glintSeed, z: iceTint, w: alphaScale
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec4 vShardState;

void main() {
  vShardState = aShardState;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  mat3 normalMat = mat3(modelMatrix) * mat3(instanceMatrix);
  vNormalDir = normalize(normalMat * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const FROST_SHARD_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uFrostCore;
uniform vec3 uFrostIce;
uniform vec3 uFrostDeep;
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec4 vShardState;

void main() {
  float age = clamp(vShardState.x, 0.0, 1.0);
  vec3 n = normalize(vNormalDir);
  vec3 v = normalize(vViewDir);
  float rim = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 1.8);
  float spec = pow(clamp(dot(n, normalize(vec3(0.4, 0.85, 0.35))), 0.0, 1.0), 4.0);
  vec3 col = mix(uFrostDeep, uFrostIce, 0.45 + 0.55 * spec);
  col = mix(col, uFrostCore, clamp(rim * 0.8 + spec * 0.4, 0.0, 1.0));
  float alpha = (1.0 - smoothstep(0.62, 1.0, age)) * vShardState.w;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col * 1.25, alpha);
}
`;

export const GRENADE_BLAST_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
attribute vec4 aBlastState; // x: progress [0..1], y: intensity, z: seed, w: unused
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying vec4 vBlastState;

void main() {
  vBlastState = aBlastState;
  float p = clamp(aBlastState.x, 0.0, 1.0);
  float seed = aBlastState.z;
  float ripple = sin(position.x * 14.0 + seed * 9.0) * cos(position.y * 14.0 - uTime * 8.0) * sin(position.z * 14.0 + seed * 5.0);
  vec3 displaced = position + normal * (ripple * 0.14 * (0.3 + 0.7 * p));
  vLocalPos = displaced;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
  mat3 normalMat = mat3(modelMatrix) * mat3(instanceMatrix);
  vNormalDir = normalize(normalMat * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const GRENADE_BLAST_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uFlashColor;
uniform vec3 uBlastOrange;
uniform vec3 uSmokeColor;
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying vec4 vBlastState;

void main() {
  float p = clamp(vBlastState.x, 0.0, 1.0);
  float seed = vBlastState.z;
  vec3 n = normalize(vNormalDir);
  vec3 v = normalize(vViewDir);
  float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.4);

  float cells = 0.5 + 0.5 * sin(vLocalPos.x * 16.0 + seed * 11.0) * sin(vLocalPos.y * 16.0 - uTime * 7.0) * cos(vLocalPos.z * 16.0);
  float flashPhase = 1.0 - smoothstep(0.0, 0.28, p);
  float firePhase = 1.0 - smoothstep(0.18, 0.72, p);

  vec3 col = mix(uSmokeColor, uBlastOrange, clamp(firePhase + cells * 0.35 * firePhase, 0.0, 1.0));
  col = mix(col, uFlashColor, clamp(flashPhase * (0.65 + 0.35 * ndotv) + fresnel * firePhase * 0.7, 0.0, 1.0));

  float fade = 1.0 - smoothstep(0.45, 1.0, p);
  float shellAlpha = clamp((0.35 + 0.65 * fresnel + flashPhase * 0.45) * fade * vBlastState.y, 0.0, 1.0);
  if (shellAlpha < 0.02) discard;
  gl_FragColor = vec4(col * (1.25 + 0.85 * flashPhase), shellAlpha);
}
`;

export const GRENADE_SHRAPNEL_VERTEX_SHADER = /* glsl */ `
attribute vec4 aShrapnelState; // x: ageNorm [0..1], y: heat [0..1], z: seed, w: unused
varying vec2 vUv;
varying vec4 vShrapnelState;

void main() {
  vUv = uv;
  vShrapnelState = aShrapnelState;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const GRENADE_SHRAPNEL_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uHotColor;
uniform vec3 uSparkColor;
varying vec2 vUv;
varying vec4 vShrapnelState;

void main() {
  float age = clamp(vShrapnelState.x, 0.0, 1.0);
  float heat = clamp(vShrapnelState.y, 0.0, 1.0);
  float tip = smoothstep(0.0, 0.85, vUv.y);
  float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
  vec3 col = mix(uSparkColor, uHotColor, clamp(tip * heat * (1.0 - age * 0.6), 0.0, 1.0));
  float alpha = clamp(edge * (0.35 + 0.65 * tip) * (1.0 - smoothstep(0.55, 1.0, age)), 0.0, 1.0);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col * 1.65, alpha);
}
`;

// ---------------------------------------------------------------------------
// Frozen Enemy Uniform Tint Helper (Zero-Allocation Per-Frame Updates)
// ---------------------------------------------------------------------------

/** Creates a reusable uniform block for tinting frozen enemies with crystalline frost & rim glow. */
export function createFrozenEnemyTintUniforms(): FrozenEnemyTintUniforms {
  return {
    uFrostAmount: { value: 0 },
    uFrostTime: { value: 0 },
    uFrostColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostIce) },
    uFrostRimColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostCore) },
    uFrostCrackScale: { value: 18.0 },
  };
}

/**
 * Updates `uniforms` in-place from `remainingSec` / `totalDurationSec` with zero allocations.
 * Snaps cleanly to full ice on freeze, shimmers while frozen, and pulses down over the final 0.45 s.
 */
export function setFrozenTintState(
  uniforms: FrozenEnemyTintUniforms,
  remainingSec: number,
  totalDurationSec: number,
  elapsedSec: number,
): number {
  uniforms.uFrostTime.value = Number.isFinite(elapsedSec) ? elapsedSec : 0;
  if (!Number.isFinite(remainingSec) || remainingSec <= 0 || totalDurationSec <= 0) {
    uniforms.uFrostAmount.value = 0;
    return 0;
  }
  const thawWindow = Math.min(0.45, totalDurationSec * 0.25);
  let amount = 1.0;
  if (remainingSec < thawWindow) {
    const t = remainingSec / thawWindow;
    const pulse = 0.88 + 0.12 * Math.sin(uniforms.uFrostTime.value * 24.0);
    amount = Math.min(1, Math.max(0, t * pulse));
  }
  uniforms.uFrostAmount.value = amount;
  return amount;
}

/**
 * Patches any `MeshStandardMaterial` (or compatible Three.js PBR material) via `onBeforeCompile`
 * so enemies turn brittle crystalline ice when `uniforms.uFrostAmount.value > 0`. Sets a stable
 * `customProgramCacheKey` so shader compilation is cached once behind the loading veil.
 */
export function patchMaterialWithFrostTint(
  material: THREE.Material,
  uniforms: FrozenEnemyTintUniforms,
): FrozenEnemyTintUniforms {
  const previousCompile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey.bind(material);

  material.customProgramCacheKey = () => `${previousKey()}|${FROZEN_TINT_PROGRAM_KEY}`;
  material.onBeforeCompile = (shader, renderer) => {
    previousCompile(shader, renderer);
    shader.uniforms.uFrostAmount = uniforms.uFrostAmount;
    shader.uniforms.uFrostTime = uniforms.uFrostTime;
    shader.uniforms.uFrostColor = uniforms.uFrostColor;
    shader.uniforms.uFrostRimColor = uniforms.uFrostRimColor;
    shader.uniforms.uFrostCrackScale = uniforms.uFrostCrackScale;

    if (!shader.vertexShader.includes('vFrostWorldPos')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec3 vFrostWorldPos;\nvarying vec3 vFrostNormal;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>\nvFrostWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFrostNormal = normalize(mat3(modelMatrix) * objectNormal);`,
        );
    }
    if (!shader.fragmentShader.includes('uFrostAmount')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uFrostAmount;
uniform float uFrostTime;
uniform vec3 uFrostColor;
uniform vec3 uFrostRimColor;
uniform float uFrostCrackScale;
varying vec3 vFrostWorldPos;
varying vec3 vFrostNormal;`,
        )
        .replace(
          '#include <dithering_fragment>',
          `if (uFrostAmount > 0.001) {
  vec3 fn = normalize(vFrostNormal);
  vec3 fv = normalize(cameraPosition - vFrostWorldPos);
  float fRim = pow(1.0 - clamp(abs(dot(fn, fv)), 0.0, 1.0), 2.1);
  float fCrack = abs(sin(vFrostWorldPos.x * uFrostCrackScale) * cos(vFrostWorldPos.y * uFrostCrackScale * 1.2 + uFrostTime * 1.4) * sin(vFrostWorldPos.z * uFrostCrackScale));
  vec3 iceMix = mix(uFrostColor, uFrostRimColor, clamp(fRim * 0.85 + fCrack * 0.45, 0.0, 1.0));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, iceMix, clamp(uFrostAmount * 0.68, 0.0, 0.85));
  gl_FragColor.rgb += uFrostRimColor * (fRim * 0.45 + fCrack * 0.18) * uFrostAmount;
}
#include <dithering_fragment>`,
        );
    }
  };
  material.needsUpdate = true;
  return uniforms;
}

// ---------------------------------------------------------------------------
// Internal Geometry & Slot Helpers
// ---------------------------------------------------------------------------

function readVec3(input: MagicVec3Input, out: THREE.Vector3): THREE.Vector3 {
  if (input instanceof THREE.Vector3) {
    return out.copy(input);
  }
  return out.set(input[0], input[1], input[2]);
}

function buildLightningStripGeometry(segments = 16): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const vertCount = (segments + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const base = i * 2;
    positions[base * 3] = t;
    positions[base * 3 + 1] = -0.5;
    positions[base * 3 + 2] = 0;
    uvs[base * 2] = t;
    uvs[base * 2 + 1] = 0;

    positions[(base + 1) * 3] = t;
    positions[(base + 1) * 3 + 1] = 0.5;
    positions[(base + 1) * 3 + 2] = 0;
    uvs[(base + 1) * 2] = t;
    uvs[(base + 1) * 2 + 1] = 1;

    if (i < segments) {
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      indices.push(a, c, b, b, c, d);
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildFrostNovaRingGeometry(radialSegs = 36): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(0.06, 1.0, radialSegs, 3);
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

interface FireballSlot {
  active: boolean;
  syncId: number; // -1 for one-shot detonation bursts, >= -2 for synced orbs
  isBlast: boolean;
  age: number;
  duration: number;
  baseRadius: number;
  intensity: number;
  seed: number;
  trailAccum: number;
  readonly pos: THREE.Vector3;
}

interface EmberSlot {
  active: boolean;
  age: number;
  duration: number;
  size: number;
  heat: number;
  seed: number;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
}

interface LightningSlot {
  active: boolean;
  age: number;
  duration: number;
  seed: number;
  width: number;
  jitterAmp: number;
  readonly start: THREE.Vector3;
  readonly end: THREE.Vector3;
}

interface FrostNovaSlot {
  active: boolean;
  age: number;
  duration: number;
  maxRadius: number;
  seed: number;
  intensity: number;
  readonly pos: THREE.Vector3;
}

interface FrostShardSlot {
  active: boolean;
  age: number;
  duration: number;
  scale: number;
  seed: number;
  gravityScale: number;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  readonly rot: THREE.Euler;
  readonly rotVel: THREE.Vector3;
}

interface GrenadeBlastSlot {
  active: boolean;
  age: number;
  duration: number;
  maxRadius: number;
  seed: number;
  intensity: number;
  readonly pos: THREE.Vector3;
}

interface ShrapnelSlot {
  active: boolean;
  age: number;
  duration: number;
  length: number;
  heat: number;
  seed: number;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
}

// ---------------------------------------------------------------------------
// Factory: Unified GPU-Instanced Phase 6 Spell & Explosive Shader System
// ---------------------------------------------------------------------------

/**
 * Creates the pooled, GPU-instanced Phase 6 spell & grenade shader system:
 * - Fireball combustion orbs, detonations, and trailing embers
 * - Chain Lightning camera-facing jagged ribbons
 * - Frost Nova crystalline shockwave rings and brittle shatter shards
 * - Alchemical Grenade blast domes and radial shrapnel streaks
 *
 * Every typed buffer, scratch vector, quaternion, and matrix is pre-allocated up front;
 * `update(dt)` and all `spawn*` calls perform zero heap allocations.
 */
export function createMagicShaderSystem(options: MagicShaderSystemOptions = {}): MagicShaderSystem {
  const maxFireballs = Math.max(1, Math.floor(options.maxFireballs ?? DEFAULT_MAX_FIREBALLS));
  const maxEmbers = Math.max(1, Math.floor(options.maxEmbers ?? DEFAULT_MAX_EMBERS));
  const maxLightningArcs = Math.max(
    1,
    Math.floor(options.maxLightningArcs ?? DEFAULT_MAX_LIGHTNING_ARCS),
  );
  const maxFrostNovas = Math.max(1, Math.floor(options.maxFrostNovas ?? DEFAULT_MAX_FROST_NOVAS));
  const maxFrostShards = Math.max(
    1,
    Math.floor(options.maxFrostShards ?? DEFAULT_MAX_FROST_SHARDS),
  );
  const maxGrenadeBlasts = Math.max(
    1,
    Math.floor(options.maxGrenadeBlasts ?? DEFAULT_MAX_GRENADE_BLASTS),
  );
  const maxShrapnelStreaks = Math.max(
    1,
    Math.floor(options.maxShrapnelStreaks ?? DEFAULT_MAX_SHRAPNEL_STREAKS),
  );

  const group = new THREE.Group();
  group.name = 'table-war-p6-magic-shaders';

  const uTime = { value: 0 };

  // 1. Fireball combustion mesh
  const fireballGeo = new THREE.IcosahedronGeometry(1.0, 2);
  const fireStateData = new Float32Array(maxFireballs * 4);
  const fireStateAttr = new THREE.InstancedBufferAttribute(fireStateData, 4);
  fireStateAttr.setUsage(THREE.DynamicDrawUsage);
  fireballGeo.setAttribute('aFireState', fireStateAttr);

  const fireballMat = new THREE.ShaderMaterial({
    vertexShader: FIREBALL_VERTEX_SHADER,
    fragmentShader: FIREBALL_FRAGMENT_SHADER,
    uniforms: {
      uTime,
      uCoreColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.fireCore) },
      uMidColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.fireAmber) },
      uOuterColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.fireOrange) },
      uCharColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.fireChar) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  fireballMat.customProgramCacheKey = () => FIREBALL_COMBUSTION_PROGRAM_KEY;
  const fireballMesh = new THREE.InstancedMesh(fireballGeo, fireballMat, maxFireballs);
  fireballMesh.name = 'p6-fireball-combustion';
  fireballMesh.frustumCulled = false;
  fireballMesh.count = 0;
  group.add(fireballMesh);

  // 2. Fireball ember trail mesh
  const emberGeo = new THREE.OctahedronGeometry(1.0, 0);
  const emberStateData = new Float32Array(maxEmbers * 4);
  const emberStateAttr = new THREE.InstancedBufferAttribute(emberStateData, 4);
  emberStateAttr.setUsage(THREE.DynamicDrawUsage);
  emberGeo.setAttribute('aEmberState', emberStateAttr);

  const emberMat = new THREE.ShaderMaterial({
    vertexShader: EMBER_VERTEX_SHADER,
    fragmentShader: EMBER_FRAGMENT_SHADER,
    uniforms: {
      uTime,
      uCoreColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.fireCore) },
      uEmberColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.fireOrange) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  emberMat.customProgramCacheKey = () => FIREBALL_EMBER_PROGRAM_KEY;
  const emberMesh = new THREE.InstancedMesh(emberGeo, emberMat, maxEmbers);
  emberMesh.name = 'p6-fireball-embers';
  emberMesh.frustumCulled = false;
  emberMesh.count = 0;
  group.add(emberMesh);

  // 3. Chain Lightning jagged ribbon mesh
  const lightningGeo = buildLightningStripGeometry(16);
  const arcStartData = new Float32Array(maxLightningArcs * 3);
  const arcEndData = new Float32Array(maxLightningArcs * 3);
  const arcStateData = new Float32Array(maxLightningArcs * 4);
  const arcStartAttr = new THREE.InstancedBufferAttribute(arcStartData, 3);
  const arcEndAttr = new THREE.InstancedBufferAttribute(arcEndData, 3);
  const arcStateAttr = new THREE.InstancedBufferAttribute(arcStateData, 4);
  arcStartAttr.setUsage(THREE.DynamicDrawUsage);
  arcEndAttr.setUsage(THREE.DynamicDrawUsage);
  arcStateAttr.setUsage(THREE.DynamicDrawUsage);
  lightningGeo.setAttribute('aArcStart', arcStartAttr);
  lightningGeo.setAttribute('aArcEnd', arcEndAttr);
  lightningGeo.setAttribute('aArcState', arcStateAttr);

  const lightningMat = new THREE.ShaderMaterial({
    vertexShader: CHAIN_LIGHTNING_VERTEX_SHADER,
    fragmentShader: CHAIN_LIGHTNING_FRAGMENT_SHADER,
    uniforms: {
      uTime,
      uCoreColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.lightningCore) },
      uArcColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.lightningArc) },
      uVioletColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.lightningViolet) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  lightningMat.customProgramCacheKey = () => CHAIN_LIGHTNING_PROGRAM_KEY;
  const lightningMesh = new THREE.InstancedMesh(lightningGeo, lightningMat, maxLightningArcs);
  lightningMesh.name = 'p6-chain-lightning';
  lightningMesh.frustumCulled = false;
  lightningMesh.count = 0;
  group.add(lightningMesh);

  // 4. Frost Nova expanding crystal ring mesh
  const frostNovaGeo = buildFrostNovaRingGeometry(36);
  const novaStateData = new Float32Array(maxFrostNovas * 4);
  const novaStateAttr = new THREE.InstancedBufferAttribute(novaStateData, 4);
  novaStateAttr.setUsage(THREE.DynamicDrawUsage);
  frostNovaGeo.setAttribute('aNovaState', novaStateAttr);

  const frostNovaMat = new THREE.ShaderMaterial({
    vertexShader: FROST_NOVA_VERTEX_SHADER,
    fragmentShader: FROST_NOVA_FRAGMENT_SHADER,
    uniforms: {
      uTime,
      uFrostCore: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostCore) },
      uFrostIce: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostIce) },
      uFrostDeep: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostDeep) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  frostNovaMat.customProgramCacheKey = () => FROST_NOVA_PROGRAM_KEY;
  const frostNovaMesh = new THREE.InstancedMesh(frostNovaGeo, frostNovaMat, maxFrostNovas);
  frostNovaMesh.name = 'p6-frost-nova-rings';
  frostNovaMesh.frustumCulled = false;
  frostNovaMesh.count = 0;
  group.add(frostNovaMesh);

  // 5. Frost Nova crystal spikes & frozen-shatter chunks mesh
  const frostShardGeo = new THREE.ConeGeometry(0.42, 1.6, 5);
  const shardStateData = new Float32Array(maxFrostShards * 4);
  const shardStateAttr = new THREE.InstancedBufferAttribute(shardStateData, 4);
  shardStateAttr.setUsage(THREE.DynamicDrawUsage);
  frostShardGeo.setAttribute('aShardState', shardStateAttr);

  const frostShardMat = new THREE.ShaderMaterial({
    vertexShader: FROST_SHARD_VERTEX_SHADER,
    fragmentShader: FROST_SHARD_FRAGMENT_SHADER,
    uniforms: {
      uFrostCore: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostCore) },
      uFrostIce: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostIce) },
      uFrostDeep: { value: new THREE.Color(MAGIC_SHADER_PALETTE.frostDeep) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
  });
  frostShardMat.customProgramCacheKey = () => FROST_SHARD_PROGRAM_KEY;
  const frostShardMesh = new THREE.InstancedMesh(frostShardGeo, frostShardMat, maxFrostShards);
  frostShardMesh.name = 'p6-frost-shards';
  frostShardMesh.frustumCulled = false;
  frostShardMesh.count = 0;
  group.add(frostShardMesh);

  // 6. Grenade shrapnel blast dome mesh
  const grenadeBlastGeo = new THREE.IcosahedronGeometry(1.0, 2);
  const blastStateData = new Float32Array(maxGrenadeBlasts * 4);
  const blastStateAttr = new THREE.InstancedBufferAttribute(blastStateData, 4);
  blastStateAttr.setUsage(THREE.DynamicDrawUsage);
  grenadeBlastGeo.setAttribute('aBlastState', blastStateAttr);

  const grenadeBlastMat = new THREE.ShaderMaterial({
    vertexShader: GRENADE_BLAST_VERTEX_SHADER,
    fragmentShader: GRENADE_BLAST_FRAGMENT_SHADER,
    uniforms: {
      uTime,
      uFlashColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.shrapnelHot) },
      uBlastOrange: { value: new THREE.Color(MAGIC_SHADER_PALETTE.shrapnelSpark) },
      uSmokeColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.shrapnelSmoke) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  grenadeBlastMat.customProgramCacheKey = () => GRENADE_BLAST_PROGRAM_KEY;
  const grenadeBlastMesh = new THREE.InstancedMesh(
    grenadeBlastGeo,
    grenadeBlastMat,
    maxGrenadeBlasts,
  );
  grenadeBlastMesh.name = 'p6-grenade-blasts';
  grenadeBlastMesh.frustumCulled = false;
  grenadeBlastMesh.count = 0;
  group.add(grenadeBlastMesh);

  // 7. Grenade shrapnel streak mesh
  const shrapnelGeo = new THREE.ConeGeometry(0.18, 1.0, 4);
  const shrapnelStateData = new Float32Array(maxShrapnelStreaks * 4);
  const shrapnelStateAttr = new THREE.InstancedBufferAttribute(shrapnelStateData, 4);
  shrapnelStateAttr.setUsage(THREE.DynamicDrawUsage);
  shrapnelGeo.setAttribute('aShrapnelState', shrapnelStateAttr);

  const shrapnelMat = new THREE.ShaderMaterial({
    vertexShader: GRENADE_SHRAPNEL_VERTEX_SHADER,
    fragmentShader: GRENADE_SHRAPNEL_FRAGMENT_SHADER,
    uniforms: {
      uHotColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.shrapnelHot) },
      uSparkColor: { value: new THREE.Color(MAGIC_SHADER_PALETTE.shrapnelSpark) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  shrapnelMat.customProgramCacheKey = () => GRENADE_SHRAPNEL_PROGRAM_KEY;
  const shrapnelMesh = new THREE.InstancedMesh(shrapnelGeo, shrapnelMat, maxShrapnelStreaks);
  shrapnelMesh.name = 'p6-grenade-shrapnel';
  shrapnelMesh.frustumCulled = false;
  shrapnelMesh.count = 0;
  group.add(shrapnelMesh);

  const materials: readonly THREE.ShaderMaterial[] = Object.freeze([
    fireballMat,
    emberMat,
    lightningMat,
    frostNovaMat,
    frostShardMat,
    grenadeBlastMat,
    shrapnelMat,
  ]);

  // Pre-allocated slot pools
  const fireballs: FireballSlot[] = [];
  for (let i = 0; i < maxFireballs; i += 1) {
    fireballs.push({
      active: false,
      syncId: -999,
      isBlast: false,
      age: 0,
      duration: FIREBALL_DETONATION_DURATION_SEC,
      baseRadius: 0.025,
      intensity: 1,
      seed: 0,
      trailAccum: 0,
      pos: new THREE.Vector3(),
    });
  }
  const embers: EmberSlot[] = [];
  for (let i = 0; i < maxEmbers; i += 1) {
    embers.push({
      active: false,
      age: 0,
      duration: EMBER_LIFETIME_SEC,
      size: 0.004,
      heat: 1,
      seed: 0,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    });
  }
  const lightningArcs: LightningSlot[] = [];
  for (let i = 0; i < maxLightningArcs; i += 1) {
    lightningArcs.push({
      active: false,
      age: 0,
      duration: LIGHTNING_ARC_DURATION_SEC,
      seed: 0,
      width: 0.014,
      jitterAmp: 0.025,
      start: new THREE.Vector3(),
      end: new THREE.Vector3(),
    });
  }
  const frostNovas: FrostNovaSlot[] = [];
  for (let i = 0; i < maxFrostNovas; i += 1) {
    frostNovas.push({
      active: false,
      age: 0,
      duration: FROST_NOVA_DURATION_SEC,
      maxRadius: 0.35,
      seed: 0,
      intensity: 1,
      pos: new THREE.Vector3(),
    });
  }
  const frostShards: FrostShardSlot[] = [];
  for (let i = 0; i < maxFrostShards; i += 1) {
    frostShards.push({
      active: false,
      age: 0,
      duration: FROST_SHARD_LIFETIME_SEC,
      scale: 0.016,
      seed: 0,
      gravityScale: 1,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(),
      rotVel: new THREE.Vector3(),
    });
  }
  const grenadeBlasts: GrenadeBlastSlot[] = [];
  for (let i = 0; i < maxGrenadeBlasts; i += 1) {
    grenadeBlasts.push({
      active: false,
      age: 0,
      duration: GRENADE_BLAST_DURATION_SEC,
      maxRadius: 0.28,
      seed: 0,
      intensity: 1,
      pos: new THREE.Vector3(),
    });
  }
  const shrapnelStreaks: ShrapnelSlot[] = [];
  for (let i = 0; i < maxShrapnelStreaks; i += 1) {
    shrapnelStreaks.push({
      active: false,
      age: 0,
      duration: SHRAPNEL_LIFETIME_SEC,
      length: 0.035,
      heat: 1,
      seed: 0,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    });
  }

  // Deterministic LCG + pre-allocated scratch transforms (zero allocations in update/spawn)
  let rngState = 0x9e3779b9;
  function nextRand(): number {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 0x100000000;
  }

  let fireballCursor = 0;
  let emberCursor = 0;
  let lightningCursor = 0;
  let frostNovaCursor = 0;
  let frostShardCursor = 0;
  let grenadeBlastCursor = 0;
  let shrapnelCursor = 0;

  const scratchPos = new THREE.Vector3();
  const scratchNext = new THREE.Vector3();
  const scratchDir = new THREE.Vector3();
  const scratchScale = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchMat = new THREE.Matrix4();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const identityQuat = new THREE.Quaternion();
  const identityMat = new THREE.Matrix4();

  const counts = {
    fireballs: 0,
    embers: 0,
    lightningArcs: 0,
    frostNovas: 0,
    frostShards: 0,
    grenadeBlasts: 0,
    shrapnelStreaks: 0,
  };

  function emitEmber(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    heat: number,
  ): void {
    const slot = embers[emberCursor];
    emberCursor = (emberCursor + 1) % maxEmbers;
    slot.active = true;
    slot.age = 0;
    slot.duration = EMBER_LIFETIME_SEC * (0.65 + 0.7 * nextRand());
    slot.size = size;
    slot.heat = heat;
    slot.seed = nextRand();
    slot.pos.set(px, py, pz);
    slot.vel.set(vx, vy, vz);
  }

  function emitLightningSegment(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    width: number,
    jitterAmp: number,
  ): void {
    const slot = lightningArcs[lightningCursor];
    lightningCursor = (lightningCursor + 1) % maxLightningArcs;
    slot.active = true;
    slot.age = 0;
    slot.duration = LIGHTNING_ARC_DURATION_SEC * (0.85 + 0.3 * nextRand());
    slot.seed = nextRand();
    slot.width = width;
    slot.jitterAmp = jitterAmp;
    slot.start.set(ax, ay, az);
    slot.end.set(bx, by, bz);
  }

  function syncFireballOrb(
    id: number,
    position: MagicVec3Input,
    radiusMeters: number,
    chargeIntensity: number,
    emitTrail = true,
  ): void {
    let slot: FireballSlot | null = null;
    for (let i = 0; i < maxFireballs; i += 1) {
      if (fireballs[i].active && !fireballs[i].isBlast && fireballs[i].syncId === id) {
        slot = fireballs[i];
        break;
      }
    }
    if (slot === null) {
      for (let i = 0; i < maxFireballs; i += 1) {
        const idx = (fireballCursor + i) % maxFireballs;
        if (!fireballs[idx].active) {
          slot = fireballs[idx];
          fireballCursor = (idx + 1) % maxFireballs;
          break;
        }
      }
      if (slot === null) {
        slot = fireballs[fireballCursor];
        fireballCursor = (fireballCursor + 1) % maxFireballs;
      }
      slot.active = true;
      slot.syncId = id;
      slot.isBlast = false;
      slot.age = 0;
      slot.seed = nextRand();
      slot.trailAccum = 0;
    }
    readVec3(position, slot.pos);
    slot.baseRadius = Math.max(0.005, radiusMeters);
    slot.intensity = Math.min(1, Math.max(0.05, chargeIntensity));

    if (emitTrail) {
      const ang = nextRand() * Math.PI * 2;
      const spread = 0.25 + 0.35 * nextRand();
      emitEmber(
        slot.pos.x + Math.cos(ang) * slot.baseRadius * 0.4,
        slot.pos.y,
        slot.pos.z + Math.sin(ang) * slot.baseRadius * 0.4,
        Math.cos(ang) * spread,
        0.35 + 0.45 * nextRand(),
        Math.sin(ang) * spread,
        0.0032 + 0.0022 * nextRand(),
        slot.intensity,
      );
    }
  }

  function clearFireballOrb(id: number): void {
    for (let i = 0; i < maxFireballs; i += 1) {
      if (fireballs[i].active && !fireballs[i].isBlast && fireballs[i].syncId === id) {
        fireballs[i].active = false;
      }
    }
  }

  function spawnFireballExplosion(position: MagicVec3Input, radiusMeters = 0.14): void {
    readVec3(position, scratchPos);
    const slot = fireballs[fireballCursor];
    fireballCursor = (fireballCursor + 1) % maxFireballs;
    slot.active = true;
    slot.syncId = -999;
    slot.isBlast = true;
    slot.age = 0;
    slot.duration = FIREBALL_DETONATION_DURATION_SEC;
    slot.baseRadius = Math.max(0.04, radiusMeters);
    slot.intensity = 1.0;
    slot.seed = nextRand();
    slot.pos.copy(scratchPos);

    const emberBurst = Math.min(28, maxEmbers);
    for (let i = 0; i < emberBurst; i += 1) {
      const theta = nextRand() * Math.PI * 2;
      const elev = 0.2 + 0.75 * nextRand();
      const speed = 0.65 + 1.45 * nextRand();
      emitEmber(
        scratchPos.x,
        scratchPos.y + 0.01,
        scratchPos.z,
        Math.cos(theta) * speed * (1 - elev * 0.4),
        0.7 + elev * speed,
        Math.sin(theta) * speed * (1 - elev * 0.4),
        0.004 + 0.003 * nextRand(),
        1.0,
      );
    }
  }

  function spawnChainLightning(points: readonly MagicVec3Input[]): void {
    if (points.length < 2) return;
    for (let i = 0; i < points.length - 1; i += 1) {
      readVec3(points[i], scratchPos);
      readVec3(points[i + 1], scratchNext);
      const dist = scratchPos.distanceTo(scratchNext);
      const jitter = Math.min(0.055, Math.max(0.012, dist * 0.14));
      // Primary bolt + thinner secondary crackling filament along each chain hop
      emitLightningSegment(
        scratchPos.x,
        scratchPos.y,
        scratchPos.z,
        scratchNext.x,
        scratchNext.y,
        scratchNext.z,
        0.016,
        jitter,
      );
      emitLightningSegment(
        scratchPos.x,
        scratchPos.y,
        scratchPos.z,
        scratchNext.x,
        scratchNext.y,
        scratchNext.z,
        0.007,
        jitter * 1.45,
      );
    }
  }

  function spawnFrostNova(position: MagicVec3Input, radiusMeters = 0.35): void {
    readVec3(position, scratchPos);
    const slot = frostNovas[frostNovaCursor];
    frostNovaCursor = (frostNovaCursor + 1) % maxFrostNovas;
    slot.active = true;
    slot.age = 0;
    slot.duration = FROST_NOVA_DURATION_SEC;
    slot.maxRadius = Math.max(0.08, radiusMeters);
    slot.seed = nextRand();
    slot.intensity = 1.0;
    slot.pos.copy(scratchPos);

    // Ring of crystalline icicle shards erupting outward along the floor perimeter
    const spikeCount = Math.min(16, maxFrostShards);
    for (let i = 0; i < spikeCount; i += 1) {
      const shard = frostShards[frostShardCursor];
      frostShardCursor = (frostShardCursor + 1) % maxFrostShards;
      const theta = (i / spikeCount) * Math.PI * 2 + nextRand() * 0.2;
      const r0 = slot.maxRadius * (0.25 + 0.55 * nextRand());
      shard.active = true;
      shard.age = 0;
      shard.duration = FROST_NOVA_DURATION_SEC * (0.85 + 0.3 * nextRand());
      shard.scale = 0.018 + 0.014 * nextRand();
      shard.seed = nextRand();
      shard.gravityScale = 0.2;
      shard.pos.set(
        scratchPos.x + Math.cos(theta) * r0,
        scratchPos.y + 0.008,
        scratchPos.z + Math.sin(theta) * r0,
      );
      shard.vel.set(Math.cos(theta) * 0.35, 0.35 + 0.25 * nextRand(), Math.sin(theta) * 0.35);
      shard.rot.set((nextRand() - 0.5) * 0.4, theta, (nextRand() - 0.5) * 0.4);
      shard.rotVel.set(0.4, 0.8, 0.4);
    }
  }

  function spawnFrostShatter(position: MagicVec3Input, chunkCount = 8, speedMps = 2.4): void {
    readVec3(position, scratchPos);
    const count = Math.min(Math.max(1, Math.floor(chunkCount)), maxFrostShards);
    for (let i = 0; i < count; i += 1) {
      const shard = frostShards[frostShardCursor];
      frostShardCursor = (frostShardCursor + 1) % maxFrostShards;
      const theta = (i / count) * Math.PI * 2 + nextRand() * 0.5;
      const speed = speedMps * (0.55 + 0.65 * nextRand());
      shard.active = true;
      shard.age = 0;
      shard.duration = FROST_SHARD_LIFETIME_SEC * (0.7 + 0.5 * nextRand());
      shard.scale = 0.014 + 0.012 * nextRand();
      shard.seed = nextRand();
      shard.gravityScale = 1.0;
      shard.pos.set(scratchPos.x, scratchPos.y + 0.04, scratchPos.z);
      shard.vel.set(
        Math.cos(theta) * speed,
        speed * (0.45 + 0.4 * nextRand()),
        Math.sin(theta) * speed,
      );
      shard.rot.set(nextRand() * 6.28, nextRand() * 6.28, nextRand() * 6.28);
      shard.rotVel.set((nextRand() - 0.5) * 14, (nextRand() - 0.5) * 14, (nextRand() - 0.5) * 14);
    }
  }

  function spawnGrenadeBlast(position: MagicVec3Input, radiusMeters = 0.28): void {
    readVec3(position, scratchPos);
    const slot = grenadeBlasts[grenadeBlastCursor];
    grenadeBlastCursor = (grenadeBlastCursor + 1) % maxGrenadeBlasts;
    slot.active = true;
    slot.age = 0;
    slot.duration = GRENADE_BLAST_DURATION_SEC;
    slot.maxRadius = Math.max(0.08, radiusMeters);
    slot.seed = nextRand();
    slot.intensity = 1.0;
    slot.pos.copy(scratchPos);

    const shrapnelCount = Math.min(24, maxShrapnelStreaks);
    for (let i = 0; i < shrapnelCount; i += 1) {
      const sp = shrapnelStreaks[shrapnelCursor];
      shrapnelCursor = (shrapnelCursor + 1) % maxShrapnelStreaks;
      const theta = (i / shrapnelCount) * Math.PI * 2 + (nextRand() - 0.5) * 0.25;
      const elev = 0.12 + 0.72 * nextRand();
      const speed = 1.4 + 2.2 * nextRand();
      sp.active = true;
      sp.age = 0;
      sp.duration = SHRAPNEL_LIFETIME_SEC * (0.65 + 0.6 * nextRand());
      sp.length = 0.028 + 0.026 * nextRand();
      sp.heat = 0.8 + 0.2 * nextRand();
      sp.seed = nextRand();
      sp.pos.set(scratchPos.x, scratchPos.y + 0.015, scratchPos.z);
      sp.vel.set(
        Math.cos(theta) * speed * Math.cos(elev),
        Math.sin(elev) * speed + 0.55,
        Math.sin(theta) * speed * Math.cos(elev),
      );
    }
  }

  function update(dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    uTime.value += safeDt;

    // 1. Fireballs (synced orbs + expanding detonations)
    let activeFireballs = 0;
    for (let i = 0; i < maxFireballs; i += 1) {
      const f = fireballs[i];
      if (!f.active) continue;
      if (f.isBlast) {
        f.age += safeDt;
        if (f.age >= f.duration) {
          f.active = false;
          continue;
        }
      }
      const p = f.isBlast ? f.age / f.duration : 0;
      const radius = f.isBlast
        ? f.baseRadius * (0.28 + 0.88 * Math.sqrt(p))
        : f.baseRadius * (0.75 + 0.25 * f.intensity);
      scratchScale.set(radius, radius, radius);
      scratchMat.compose(f.pos, identityQuat, scratchScale);
      fireballMesh.setMatrixAt(activeFireballs, scratchMat);
      const o = activeFireballs * 4;
      fireStateData[o] = p;
      fireStateData[o + 1] = f.intensity;
      fireStateData[o + 2] = f.seed;
      fireStateData[o + 3] = f.isBlast ? 1 : 0;
      activeFireballs += 1;
    }
    fireballMesh.count = activeFireballs;
    counts.fireballs = activeFireballs;
    if (activeFireballs > 0) {
      fireballMesh.instanceMatrix.needsUpdate = true;
      fireStateAttr.needsUpdate = true;
    }

    // 2. Embers (thermal buoyancy + gentle drag)
    let activeEmbers = 0;
    for (let i = 0; i < maxEmbers; i += 1) {
      const e = embers[i];
      if (!e.active) continue;
      e.age += safeDt;
      if (e.age >= e.duration) {
        e.active = false;
        continue;
      }
      e.vel.y += 0.9 * safeDt;
      e.vel.multiplyScalar(1 - Math.min(0.9, 1.8 * safeDt));
      e.pos.addScaledVector(e.vel, safeDt);
      const ageNorm = e.age / e.duration;
      const r = e.size * (1 - 0.55 * ageNorm);
      scratchScale.set(r, r, r);
      scratchMat.compose(e.pos, identityQuat, scratchScale);
      emberMesh.setMatrixAt(activeEmbers, scratchMat);
      const o = activeEmbers * 4;
      emberStateData[o] = ageNorm;
      emberStateData[o + 1] = e.heat;
      emberStateData[o + 2] = e.seed;
      emberStateData[o + 3] = 1.0 + Math.min(2.5, e.vel.length() * 1.4);
      activeEmbers += 1;
    }
    emberMesh.count = activeEmbers;
    counts.embers = activeEmbers;
    if (activeEmbers > 0) {
      emberMesh.instanceMatrix.needsUpdate = true;
      emberStateAttr.needsUpdate = true;
    }

    // 3. Chain Lightning ribbons (positioned directly in world space via aArcStart / aArcEnd)
    let activeArcs = 0;
    for (let i = 0; i < maxLightningArcs; i += 1) {
      const a = lightningArcs[i];
      if (!a.active) continue;
      a.age += safeDt;
      if (a.age >= a.duration) {
        a.active = false;
        continue;
      }
      lightningMesh.setMatrixAt(activeArcs, identityMat);
      const o3 = activeArcs * 3;
      arcStartData[o3] = a.start.x;
      arcStartData[o3 + 1] = a.start.y;
      arcStartData[o3 + 2] = a.start.z;
      arcEndData[o3] = a.end.x;
      arcEndData[o3 + 1] = a.end.y;
      arcEndData[o3 + 2] = a.end.z;
      const o4 = activeArcs * 4;
      arcStateData[o4] = a.age / a.duration;
      arcStateData[o4 + 1] = a.seed;
      arcStateData[o4 + 2] = a.width;
      arcStateData[o4 + 3] = a.jitterAmp;
      activeArcs += 1;
    }
    lightningMesh.count = activeArcs;
    counts.lightningArcs = activeArcs;
    if (activeArcs > 0) {
      lightningMesh.instanceMatrix.needsUpdate = true;
      arcStartAttr.needsUpdate = true;
      arcEndAttr.needsUpdate = true;
      arcStateAttr.needsUpdate = true;
    }

    // 4. Frost Nova shockwave rings
    let activeNovas = 0;
    for (let i = 0; i < maxFrostNovas; i += 1) {
      const n = frostNovas[i];
      if (!n.active) continue;
      n.age += safeDt;
      if (n.age >= n.duration) {
        n.active = false;
        continue;
      }
      const p = n.age / n.duration;
      const r = n.maxRadius * (0.12 + 0.88 * p ** 0.55);
      scratchPos.set(n.pos.x, n.pos.y + 0.004, n.pos.z);
      scratchScale.set(r, 1, r);
      scratchMat.compose(scratchPos, identityQuat, scratchScale);
      frostNovaMesh.setMatrixAt(activeNovas, scratchMat);
      const o = activeNovas * 4;
      novaStateData[o] = p;
      novaStateData[o + 1] = n.maxRadius;
      novaStateData[o + 2] = n.seed;
      novaStateData[o + 3] = n.intensity;
      activeNovas += 1;
    }
    frostNovaMesh.count = activeNovas;
    counts.frostNovas = activeNovas;
    if (activeNovas > 0) {
      frostNovaMesh.instanceMatrix.needsUpdate = true;
      novaStateAttr.needsUpdate = true;
    }

    // 5. Frost crystal spikes & shatter chunks
    let activeShards = 0;
    for (let i = 0; i < maxFrostShards; i += 1) {
      const s = frostShards[i];
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.duration) {
        s.active = false;
        continue;
      }
      s.vel.y += GRAVITY_Y * s.gravityScale * safeDt;
      s.pos.addScaledVector(s.vel, safeDt);
      if (s.pos.y < 0) {
        s.pos.y = 0;
        s.vel.multiplyScalar(0.35);
      }
      s.rot.x += s.rotVel.x * safeDt;
      s.rot.y += s.rotVel.y * safeDt;
      s.rot.z += s.rotVel.z * safeDt;
      const ageNorm = s.age / s.duration;
      const sc = s.scale * (1 - 0.35 * ageNorm);
      scratchQuat.setFromEuler(s.rot);
      scratchScale.set(sc, sc, sc);
      scratchMat.compose(s.pos, scratchQuat, scratchScale);
      frostShardMesh.setMatrixAt(activeShards, scratchMat);
      const o = activeShards * 4;
      shardStateData[o] = ageNorm;
      shardStateData[o + 1] = s.seed;
      shardStateData[o + 2] = 1.0;
      shardStateData[o + 3] = 0.92;
      activeShards += 1;
    }
    frostShardMesh.count = activeShards;
    counts.frostShards = activeShards;
    if (activeShards > 0) {
      frostShardMesh.instanceMatrix.needsUpdate = true;
      shardStateAttr.needsUpdate = true;
    }

    // 6. Grenade blast domes
    let activeBlasts = 0;
    for (let i = 0; i < maxGrenadeBlasts; i += 1) {
      const b = grenadeBlasts[i];
      if (!b.active) continue;
      b.age += safeDt;
      if (b.age >= b.duration) {
        b.active = false;
        continue;
      }
      const p = b.age / b.duration;
      const r = b.maxRadius * (0.2 + 0.88 * p ** 0.45);
      scratchScale.set(r, r * 0.85, r);
      scratchMat.compose(b.pos, identityQuat, scratchScale);
      grenadeBlastMesh.setMatrixAt(activeBlasts, scratchMat);
      const o = activeBlasts * 4;
      blastStateData[o] = p;
      blastStateData[o + 1] = b.intensity;
      blastStateData[o + 2] = b.seed;
      blastStateData[o + 3] = 0;
      activeBlasts += 1;
    }
    grenadeBlastMesh.count = activeBlasts;
    counts.grenadeBlasts = activeBlasts;
    if (activeBlasts > 0) {
      grenadeBlastMesh.instanceMatrix.needsUpdate = true;
      blastStateAttr.needsUpdate = true;
    }

    // 7. Grenade shrapnel streaks (aligned to flight velocity)
    let activeShrapnel = 0;
    for (let i = 0; i < maxShrapnelStreaks; i += 1) {
      const sp = shrapnelStreaks[i];
      if (!sp.active) continue;
      sp.age += safeDt;
      if (sp.age >= sp.duration) {
        sp.active = false;
        continue;
      }
      sp.vel.y += GRAVITY_Y * 0.75 * safeDt;
      sp.pos.addScaledVector(sp.vel, safeDt);
      if (sp.pos.y < 0) {
        sp.pos.y = 0;
        sp.vel.y = Math.abs(sp.vel.y) * 0.25;
        sp.vel.x *= 0.45;
        sp.vel.z *= 0.45;
      }
      const speed = sp.vel.length();
      if (speed > 1e-4) {
        scratchDir.copy(sp.vel).multiplyScalar(1 / speed);
        scratchQuat.setFromUnitVectors(upAxis, scratchDir);
      } else {
        scratchQuat.copy(identityQuat);
      }
      const ageNorm = sp.age / sp.duration;
      const len = sp.length * (1 - 0.55 * ageNorm);
      scratchScale.set(0.008, Math.max(0.004, len), 0.008);
      scratchMat.compose(sp.pos, scratchQuat, scratchScale);
      shrapnelMesh.setMatrixAt(activeShrapnel, scratchMat);
      const o = activeShrapnel * 4;
      shrapnelStateData[o] = ageNorm;
      shrapnelStateData[o + 1] = sp.heat;
      shrapnelStateData[o + 2] = sp.seed;
      shrapnelStateData[o + 3] = 0;
      activeShrapnel += 1;
    }
    shrapnelMesh.count = activeShrapnel;
    counts.shrapnelStreaks = activeShrapnel;
    if (activeShrapnel > 0) {
      shrapnelMesh.instanceMatrix.needsUpdate = true;
      shrapnelStateAttr.needsUpdate = true;
    }
  }

  function reset(): void {
    for (let i = 0; i < maxFireballs; i += 1) fireballs[i].active = false;
    for (let i = 0; i < maxEmbers; i += 1) embers[i].active = false;
    for (let i = 0; i < maxLightningArcs; i += 1) lightningArcs[i].active = false;
    for (let i = 0; i < maxFrostNovas; i += 1) frostNovas[i].active = false;
    for (let i = 0; i < maxFrostShards; i += 1) frostShards[i].active = false;
    for (let i = 0; i < maxGrenadeBlasts; i += 1) grenadeBlasts[i].active = false;
    for (let i = 0; i < maxShrapnelStreaks; i += 1) shrapnelStreaks[i].active = false;
    fireballMesh.count = 0;
    emberMesh.count = 0;
    lightningMesh.count = 0;
    frostNovaMesh.count = 0;
    frostShardMesh.count = 0;
    grenadeBlastMesh.count = 0;
    shrapnelMesh.count = 0;
    counts.fireballs = 0;
    counts.embers = 0;
    counts.lightningArcs = 0;
    counts.frostNovas = 0;
    counts.frostShards = 0;
    counts.grenadeBlasts = 0;
    counts.shrapnelStreaks = 0;
    uTime.value = 0;
  }

  function dispose(): void {
    fireballGeo.dispose();
    fireballMat.dispose();
    emberGeo.dispose();
    emberMat.dispose();
    lightningGeo.dispose();
    lightningMat.dispose();
    frostNovaGeo.dispose();
    frostNovaMat.dispose();
    frostShardGeo.dispose();
    frostShardMat.dispose();
    grenadeBlastGeo.dispose();
    grenadeBlastMat.dispose();
    shrapnelGeo.dispose();
    shrapnelMat.dispose();
  }

  return {
    group,
    fireballMesh,
    emberMesh,
    lightningMesh,
    frostNovaMesh,
    frostShardMesh,
    grenadeBlastMesh,
    shrapnelMesh,
    materials,
    syncFireballOrb,
    clearFireballOrb,
    spawnFireballExplosion,
    spawnChainLightning,
    spawnFrostNova,
    spawnFrostShatter,
    spawnGrenadeBlast,
    update,
    getActiveCounts: () => counts,
    reset,
    dispose,
  };
}
