import type { EnvironmentFactory, EnvironmentInstance } from '@par/xr-workspace';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** World id registered with `createEnvironmentController`; `arena-manager.ts` selects it in VR. */
export const WAR_ROOM_WORLD_ID = 'dark_fantasy_hall';
/** Root name kept from the P1 hall so the `xr-emu` VR walkthrough keeps resolving it. */
export const WAR_ROOM_ROOT_NAME = 'dark-fantasy-hall';
export const WAR_ROOM_MAX_DRAW_CALLS = 8;
export const WAR_ROOM_MAX_TRIANGLES = 24_000;
export const WAR_ROOM_HALF_EXTENT = 5.2;
export const WAR_ROOM_WALL_HEIGHT = 4.2;
export const WAR_ROOM_DUST_MOTES = 180;
export const WAR_ROOM_DEFAULT_FLAME_HEX = 0xff9f38;
export const WAR_ROOM_BANNER_HEX = 0x9e2a2b;

export interface WarRoomStats {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly torches: number;
  readonly banners: number;
  readonly dustMotes: number;
}

export interface WarRoomInstance extends EnvironmentInstance {
  readonly stats: WarRoomStats;
  readonly kit: WarRoomMaterialKit;
  setAccent(accent: THREE.Color | null): void;
}

/**
 * Materials shared by every war-room instance. The kit outlives individual worlds so the
 * environment controller can rebuild the hall on each VR entry while the GPU programs compiled
 * behind the loading veil stay resident (zero runtime shader compiles).
 */
export interface WarRoomMaterialKit {
  readonly stone: THREE.MeshStandardMaterial;
  readonly timber: THREE.MeshStandardMaterial;
  readonly iron: THREE.MeshStandardMaterial;
  readonly banner: THREE.MeshStandardMaterial;
  readonly flame: THREE.ShaderMaterial;
  readonly dust: THREE.ShaderMaterial;
  readonly uniforms: {
    readonly uTime: THREE.IUniform<number>;
    readonly uFlameColor: THREE.IUniform<THREE.Color>;
  };
  setAccent(accent: THREE.Color | null): void;
  advance(dt: number): void;
  dispose(): void;
}

const FLAME_VERTEX = /* glsl */ `
attribute float aPhase;
uniform float uTime;
varying vec2 vUv;
varying float vFlicker;
void main() {
  vUv = uv;
  float flicker = 0.88 + 0.1 * sin(uTime * 7.3 + aPhase) + 0.06 * sin(uTime * 13.1 + aPhase * 1.7);
  vFlicker = flicker;
  vec3 p = position;
  float sway = sin(uTime * 4.2 + aPhase * 2.3) * 0.025 * uv.y;
  p.x += sway;
  p.y *= flicker;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

const FLAME_FRAGMENT = /* glsl */ `
uniform vec3 uFlameColor;
varying vec2 vUv;
varying float vFlicker;
void main() {
  vec2 c = vec2(vUv.x - 0.5, vUv.y);
  float width = mix(0.5, 0.04, pow(vUv.y, 0.8));
  float shape = 1.0 - smoothstep(width * 0.55, width, abs(c.x));
  shape *= smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
  float core = (1.0 - smoothstep(0.0, width * 0.45, abs(c.x))) * (1.0 - smoothstep(0.1, 0.55, vUv.y));
  vec3 col = mix(uFlameColor, vec3(1.0, 0.93, 0.7), core) * (1.6 * vFlicker);
  if (shape < 0.01) discard;
  gl_FragColor = vec4(col * shape, shape);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const DUST_VERTEX = /* glsl */ `
attribute vec3 aOrigin;
attribute float aSeed;
uniform float uTime;
varying float vAlpha;
void main() {
  float t = uTime * (0.05 + aSeed * 0.04) + aSeed * 37.0;
  vec3 center = aOrigin;
  center.x += sin(t * 1.3) * 0.35;
  center.z += cos(t * 0.9) * 0.35;
  center.y += mod(t * 0.22, 1.0) * 1.4 - 0.7;
  vAlpha = 0.28 * (0.5 + 0.5 * sin(t * 3.0 + aSeed * 11.0));
  vec4 mv = modelViewMatrix * vec4(center, 1.0);
  mv.xy += position.xy * (0.006 + aSeed * 0.006);
  gl_Position = projectionMatrix * mv;
}
`;

const DUST_FRAGMENT = /* glsl */ `
uniform vec3 uFlameColor;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(mix(vec3(0.85, 0.8, 0.95), uFlameColor, 0.35) * vAlpha, vAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function patchBannerMaterial(material: THREE.MeshStandardMaterial, time: THREE.IUniform<number>) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = `uniform float uTime;\nvarying vec2 vBannerUv;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vBannerUv = uv;
      float bannerSway = (1.0 - uv.y) * (1.0 - uv.y);
      #ifdef USE_INSTANCING
      float bannerPhase = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 0.9;
      #else
      float bannerPhase = 0.0;
      #endif
      transformed.z += sin(uTime * 1.3 + bannerPhase + uv.y * 4.0) * 0.045 * bannerSway;`,
    )}`;
    shader.fragmentShader = `varying vec2 vBannerUv;\n${shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      vec2 bq = vBannerUv - vec2(0.5, 0.62);
      float chevron = 1.0 - smoothstep(0.015, 0.03, abs(abs(bq.x) * 0.9 + bq.y * 0.6 - 0.05));
      chevron *= step(abs(bq.x), 0.28) * step(abs(bq.y), 0.2);
      float hem = step(vBannerUv.y, 0.08) * step(0.5, fract(vBannerUv.x * 9.0));
      float trim = step(abs(vBannerUv.x - 0.5), 0.47) > 0.5 ? 0.0 : 1.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.57, 0.24), clamp(chevron + hem + trim, 0.0, 1.0));`,
    )}`;
  };
  material.customProgramCacheKey = () => 'tw-war-room-banner-v1';
}

export function createWarRoomMaterialKit(): WarRoomMaterialKit {
  const uTime: THREE.IUniform<number> = { value: 0 };
  const uFlameColor: THREE.IUniform<THREE.Color> = {
    value: new THREE.Color(WAR_ROOM_DEFAULT_FLAME_HEX),
  };

  const stone = new THREE.MeshStandardMaterial({
    name: 'war-room-stone',
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });
  const timber = new THREE.MeshStandardMaterial({
    name: 'war-room-timber',
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.03,
  });
  const iron = new THREE.MeshStandardMaterial({
    name: 'war-room-iron',
    color: 0x3b404a,
    roughness: 0.42,
    metalness: 0.85,
    emissive: new THREE.Color(0x2a1406),
  });
  const banner = new THREE.MeshStandardMaterial({
    name: 'war-room-banner',
    color: WAR_ROOM_BANNER_HEX,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  patchBannerMaterial(banner, uTime);

  const flame = new THREE.ShaderMaterial({
    name: 'war-room-torch-flame',
    uniforms: { uTime, uFlameColor },
    vertexShader: FLAME_VERTEX,
    fragmentShader: FLAME_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const dust = new THREE.ShaderMaterial({
    name: 'war-room-dust-motes',
    uniforms: { uTime, uFlameColor },
    vertexShader: DUST_VERTEX,
    fragmentShader: DUST_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  let disposed = false;
  return {
    stone,
    timber,
    iron,
    banner,
    flame,
    dust,
    uniforms: { uTime, uFlameColor },
    setAccent(accent: THREE.Color | null): void {
      if (accent) uFlameColor.value.copy(accent);
      else uFlameColor.value.setHex(WAR_ROOM_DEFAULT_FLAME_HEX);
    },
    advance(dt: number): void {
      if (!Number.isFinite(dt) || dt <= 0) return;
      uTime.value = (uTime.value + Math.min(dt, 0.25)) % 3600;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stone.dispose();
      timber.dispose();
      iron.dispose();
      banner.dispose();
      flame.dispose();
      dust.dispose();
    },
  };
}

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function paint(geo: THREE.BufferGeometry, hex: number, jitter = 0, seed = 0): THREE.BufferGeometry {
  const count = geo.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hex);
  const scale = 1 + (hash01(seed) - 0.5) * jitter;
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = c.r * scale;
    colors[i * 3 + 1] = c.g * scale;
    colors[i * 3 + 2] = c.b * scale;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function placed(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  if (rx !== 0) geo.rotateX(rx);
  if (rz !== 0) geo.rotateZ(rz);
  if (ry !== 0) geo.rotateY(ry);
  geo.translate(x, y, z);
  return geo;
}

function mergeOwned(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('war-room geometry merge failed');
  merged.computeBoundingSphere();
  return merged;
}

function triangleCount(geo: THREE.BufferGeometry): number {
  const index = geo.getIndex();
  return Math.floor((index ? index.count : geo.getAttribute('position').count) / 3);
}

interface TorchSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facing: number;
}

function buildTorchSpots(half: number): TorchSpot[] {
  const inset = half - 0.2;
  const y = 2.05;
  return [
    { x: -2.6, y, z: -inset, facing: 0 },
    { x: 2.6, y, z: -inset, facing: 0 },
    { x: -2.6, y, z: inset, facing: Math.PI },
    { x: 2.6, y, z: inset, facing: Math.PI },
    { x: -inset, y, z: -1.8, facing: Math.PI / 2 },
    { x: -inset, y, z: 1.8, facing: Math.PI / 2 },
    { x: inset, y, z: -1.8, facing: -Math.PI / 2 },
    { x: inset, y, z: 1.8, facing: -Math.PI / 2 },
  ];
}

/**
 * Builds the stylized dark-fantasy stone war-room hall around the promoted dungeon war-table:
 * flagstone floor, buttressed walls, ribbed vaulted arches, oak roof timbers, iron wall-sconce
 * torches with GPU-flickered flame shaders, swaying heraldic crimson banners, and GPU-instanced
 * dust motes. Six draw calls and ~5k triangles; adds no lights so MR and VR share one light rig.
 */
export function createVrWarRoomEnvironment(
  accent: THREE.Color | null = null,
  kitOverride?: WarRoomMaterialKit,
): WarRoomInstance {
  const ownsKit = !kitOverride;
  const kit = kitOverride ?? createWarRoomMaterialKit();
  kit.setAccent(accent);

  const half = WAR_ROOM_HALF_EXTENT;
  const wallH = WAR_ROOM_WALL_HEIGHT;
  const root = new THREE.Group();
  root.name = WAR_ROOM_ROOT_NAME;

  // ---- Stone: flagstone floor, walls, buttress pillars, ribbed vault arches, dais ----
  const stoneParts: THREE.BufferGeometry[] = [];
  const tiles = 12;
  const tile = (half * 2) / tiles;
  for (let ix = 0; ix < tiles; ix += 1) {
    for (let iz = 0; iz < tiles; iz += 1) {
      const seed = ix * 31 + iz * 7;
      const geo = new THREE.BoxGeometry(tile - 0.03, 0.02, tile - 0.03);
      const tone = hash01(seed) > 0.82 ? 0x4f554f : 0x5a5f66;
      paint(geo, tone, 0.28, seed);
      stoneParts.push(
        placed(geo, -half + tile * (ix + 0.5), -0.014, -half + tile * (iz + 0.5), 0, 0, 0),
      );
    }
  }
  const grout = paint(new THREE.PlaneGeometry(half * 2, half * 2), 0x24262b);
  stoneParts.push(placed(grout, 0, -0.022, 0, -Math.PI / 2));

  const wallSpecs: Array<[number, number, number, number]> = [
    [0, -half, half * 2, 0.3],
    [0, half, half * 2, 0.3],
    [-half, 0, 0.3, half * 2],
    [half, 0, 0.3, half * 2],
  ];
  for (let i = 0; i < wallSpecs.length; i += 1) {
    const [x, z, w, d] = wallSpecs[i];
    stoneParts.push(
      placed(paint(new THREE.BoxGeometry(w, wallH, d), 0x4a4f57, 0.1, 90 + i), x, wallH / 2, z),
    );
    // Plinth course along the wall base.
    stoneParts.push(
      placed(
        paint(new THREE.BoxGeometry(w + 0.04, 0.32, d + 0.12), 0x3c3a47, 0.05, 120 + i),
        x,
        0.16,
        z,
      ),
    );
  }

  const pillarXs = [-half + 0.25, half - 0.25];
  const archZs = [-3.6, -1.2, 1.2, 3.6];
  for (const z of archZs) {
    for (const x of pillarXs) {
      const pillar = paint(
        new THREE.CylinderGeometry(0.24, 0.3, wallH, 8),
        0x5c6168,
        0.12,
        z * 3 + x,
      );
      stoneParts.push(placed(pillar, x, wallH / 2, z));
      const capital = paint(new THREE.BoxGeometry(0.62, 0.18, 0.62), 0x6e757a, 0.08, z + x * 5);
      stoneParts.push(placed(capital, x, wallH - 0.05, z));
    }
    // Ribbed vault arch spanning the hall width (flattened semicircle).
    const arch = new THREE.TorusGeometry(half - 0.25, 0.13, 6, 18, Math.PI);
    arch.scale(1, 0.42, 1);
    paint(arch, 0x6e757a, 0.06, z * 11);
    stoneParts.push(placed(arch, 0, wallH - 0.05, z));
  }
  // Longitudinal ridge rib.
  stoneParts.push(
    placed(
      paint(new THREE.BoxGeometry(0.22, 0.2, half * 2), 0x6e757a, 0, 404),
      0,
      wallH + (half - 0.25) * 0.42 - 0.06,
      0,
    ),
  );
  const dais = paint(new THREE.CylinderGeometry(1.7, 1.9, 0.012, 20), 0x3c3a47, 0.04, 77);
  stoneParts.push(placed(dais, 0, -0.008, -0.6));
  const daisInlay = paint(new THREE.TorusGeometry(1.45, 0.012, 4, 32), 0xb58942, 0, 78);
  stoneParts.push(placed(daisInlay, 0, -0.002, -0.6, -Math.PI / 2));

  const stoneGeo = mergeOwned(stoneParts);
  const stoneMesh = new THREE.Mesh(stoneGeo, kit.stone);
  stoneMesh.name = 'war-room-stone';
  stoneMesh.receiveShadow = true;
  root.add(stoneMesh);

  // ---- Timber: roof purlins and banner poles ----
  const timberParts: THREE.BufferGeometry[] = [];
  for (const x of [-2.4, 0, 2.4]) {
    const beam = paint(new THREE.BoxGeometry(0.2, 0.24, half * 2), 0x855834, 0.12, x * 9);
    timberParts.push(placed(beam, x, wallH + (x === 0 ? 1.85 : 1.25), 0));
  }
  const torchSpots = buildTorchSpots(half);
  const bannerSpots: TorchSpot[] = [
    { x: 0, y: 2.6, z: -half + 0.2, facing: 0 },
    { x: -half + 0.2, y: 2.6, z: 0, facing: Math.PI / 2 },
    { x: half - 0.2, y: 2.6, z: 0, facing: -Math.PI / 2 },
    { x: -1.2, y: 2.6, z: half - 0.2, facing: Math.PI },
    { x: 1.2, y: 2.6, z: half - 0.2, facing: Math.PI },
    { x: 0, y: 2.6, z: half - 0.2, facing: Math.PI },
  ];
  for (let i = 0; i < bannerSpots.length; i += 1) {
    const s = bannerSpots[i];
    const pole = paint(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6), 0x543720, 0, i);
    const fx = Math.sin(s.facing) * 0.08;
    const fz = Math.cos(s.facing) * 0.08;
    timberParts.push(placed(pole, s.x + fx, s.y + 1.2, s.z + fz, 0, s.facing, Math.PI / 2));
  }
  const timberGeo = mergeOwned(timberParts);
  const timberMesh = new THREE.Mesh(timberGeo, kit.timber);
  timberMesh.name = 'war-room-timber';
  root.add(timberMesh);

  // ---- Iron: wall-sconce brackets and torch cups ----
  const ironParts: THREE.BufferGeometry[] = [];
  for (const s of torchSpots) {
    const fx = Math.sin(s.facing);
    const fz = Math.cos(s.facing);
    const plate = new THREE.BoxGeometry(0.16, 0.34, 0.03);
    ironParts.push(placed(plate, s.x - fx * 0.06, s.y - 0.1, s.z - fz * 0.06, 0, s.facing));
    const arm = new THREE.CylinderGeometry(0.018, 0.018, 0.22, 6);
    ironParts.push(
      placed(arm, s.x + fx * 0.05, s.y - 0.12, s.z + fz * 0.05, Math.PI / 2.6, s.facing),
    );
    const cup = new THREE.CylinderGeometry(0.07, 0.035, 0.12, 8);
    ironParts.push(placed(cup, s.x + fx * 0.14, s.y, s.z + fz * 0.14));
  }
  const ironGeo = mergeOwned(ironParts);
  const ironMesh = new THREE.Mesh(ironGeo, kit.iron);
  ironMesh.name = 'war-room-iron';
  root.add(ironMesh);

  // ---- Torch flames: instanced crossed quads, flicker driven on the GPU ----
  const flameA = new THREE.PlaneGeometry(0.2, 0.36, 1, 1);
  flameA.translate(0, 0.18, 0);
  const flameB = flameA.clone();
  flameB.rotateY(Math.PI / 2);
  const flameGeo = mergeOwned([flameA, flameB]);
  const phases = new Float32Array(torchSpots.length);
  for (let i = 0; i < torchSpots.length; i += 1) phases[i] = hash01(i + 5) * Math.PI * 2;
  flameGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  const flames = new THREE.InstancedMesh(flameGeo, kit.flame, torchSpots.length);
  flames.name = 'war-room-torch-flames';
  flames.frustumCulled = false;
  const m = new THREE.Matrix4();
  for (let i = 0; i < torchSpots.length; i += 1) {
    const s = torchSpots[i];
    m.makeTranslation(s.x + Math.sin(s.facing) * 0.14, s.y + 0.05, s.z + Math.cos(s.facing) * 0.14);
    flames.setMatrixAt(i, m);
  }
  flames.instanceMatrix.needsUpdate = true;
  root.add(flames);

  // ---- Heraldic banners: one instanced draw ----
  const bannerGeo = new THREE.PlaneGeometry(0.9, 2.1, 1, 10);
  bannerGeo.translate(0, -1.05, 0);
  const banners = new THREE.InstancedMesh(bannerGeo, kit.banner, bannerSpots.length);
  banners.name = 'war-room-banners';
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < bannerSpots.length; i += 1) {
    const s = bannerSpots[i];
    q.setFromAxisAngle(yAxis, s.facing);
    pos.set(s.x + Math.sin(s.facing) * 0.1, s.y + 1.2, s.z + Math.cos(s.facing) * 0.1);
    m.compose(pos, q, one);
    banners.setMatrixAt(i, m);
  }
  banners.instanceMatrix.needsUpdate = true;
  root.add(banners);

  // ---- Dust motes drifting through the torch light: instanced billboards ----
  const dustGeo = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  dustGeo.index = quad.index;
  dustGeo.setAttribute('position', quad.getAttribute('position'));
  const origins = new Float32Array(WAR_ROOM_DUST_MOTES * 3);
  const seeds = new Float32Array(WAR_ROOM_DUST_MOTES);
  for (let i = 0; i < WAR_ROOM_DUST_MOTES; i += 1) {
    origins[i * 3] = (hash01(i * 3 + 1) - 0.5) * 6.0;
    origins[i * 3 + 1] = 0.9 + hash01(i * 3 + 2) * 2.4;
    origins[i * 3 + 2] = (hash01(i * 3 + 3) - 0.5) * 6.0 - 0.6;
    seeds[i] = hash01(i * 13 + 9);
  }
  dustGeo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  dustGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  dustGeo.instanceCount = WAR_ROOM_DUST_MOTES;
  const dust = new THREE.Mesh(dustGeo, kit.dust);
  dust.name = 'war-room-dust-motes';
  dust.frustumCulled = false;
  dust.renderOrder = 3;
  root.add(dust);

  const stats: WarRoomStats = {
    drawCalls: root.children.length,
    triangles:
      triangleCount(stoneGeo) +
      triangleCount(timberGeo) +
      triangleCount(ironGeo) +
      triangleCount(flameGeo) * torchSpots.length +
      triangleCount(bannerGeo) * bannerSpots.length +
      triangleCount(quad) * WAR_ROOM_DUST_MOTES,
    torches: torchSpots.length,
    banners: bannerSpots.length,
    dustMotes: WAR_ROOM_DUST_MOTES,
  };

  let disposed = false;
  return {
    root,
    floorY: 0,
    stats,
    kit,
    update(deltaSeconds: number): void {
      if (disposed || !root.visible) return;
      kit.advance(deltaSeconds);
    },
    setAccent(next: THREE.Color | null): void {
      if (disposed) return;
      kit.setAccent(next);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      stoneGeo.dispose();
      timberGeo.dispose();
      ironGeo.dispose();
      flameGeo.dispose();
      bannerGeo.dispose();
      dustGeo.dispose();
      quad.dispose();
      flames.dispose();
      banners.dispose();
      if (ownsKit) kit.dispose();
    },
  };
}

/** Factory registered for `WAR_ROOM_WORLD_ID`; every built world shares the long-lived kit. */
export function createVrWarRoomFactory(kit: WarRoomMaterialKit): EnvironmentFactory {
  return (accent) => createVrWarRoomEnvironment(accent, kit);
}

export interface PromotedWarTableHandle {
  readonly root: THREE.Object3D;
  readonly flames: THREE.InstancedMesh | null;
  dispose(): void;
}

/**
 * Mounts the promoted `vr_table.glb` (1.40 × 1.00 m deck flush at local `Y = 0`, 0.82 m tall)
 * inside the arena manager's `virtual-war-table` group, hides the P1 blockout slab/legs, and puts
 * kit-driven torch flames on the table's four `torch_*` sockets.
 */
export function attachPromotedWarTable(
  virtualTableGroup: THREE.Object3D,
  template: THREE.Object3D,
  kit: WarRoomMaterialKit,
  applyMaterial?: <T extends THREE.Material>(material: T) => T,
): PromotedWarTableHandle {
  const root = template.clone(true);
  root.name = 'promoted-vr-table';
  const sockets: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.name.startsWith('torch_')) sockets.push(obj);
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = obj.name !== 'play_deck';
      obj.receiveShadow = true;
      if (applyMaterial) {
        obj.material = Array.isArray(obj.material)
          ? obj.material.map((mat) => applyMaterial(mat))
          : applyMaterial(obj.material);
      }
    }
  });
  const hidden: THREE.Object3D[] = [];
  for (const child of virtualTableGroup.children) {
    if (child.name.startsWith('virtual-table-') && child.visible) {
      child.visible = false;
      hidden.push(child);
    }
  }
  virtualTableGroup.add(root);

  let flames: THREE.InstancedMesh | null = null;
  let flameGeo: THREE.BufferGeometry | null = null;
  if (sockets.length > 0) {
    flameGeo = new THREE.PlaneGeometry(0.05, 0.09);
    flameGeo.translate(0, 0.045, 0);
    const phases = new Float32Array(sockets.length);
    for (let i = 0; i < sockets.length; i += 1) phases[i] = hash01(i + 41) * Math.PI * 2;
    flameGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    flames = new THREE.InstancedMesh(flameGeo, kit.flame, sockets.length);
    flames.name = 'promoted-vr-table-flames';
    flames.frustumCulled = false;
    flames.userData.skipArenaOcclusion = true;
    const m = new THREE.Matrix4();
    for (let i = 0; i < sockets.length; i += 1) {
      const p = sockets[i].position;
      m.makeTranslation(p.x, p.y, p.z);
      flames.setMatrixAt(i, m);
    }
    flames.instanceMatrix.needsUpdate = true;
    root.add(flames);
  }

  return {
    root,
    flames,
    dispose(): void {
      root.removeFromParent();
      flameGeo?.dispose();
      flames?.dispose();
      for (const obj of hidden) obj.visible = true;
    },
  };
}
