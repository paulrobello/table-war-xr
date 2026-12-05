import * as THREE from 'three';
import type { GoreIntensity } from '../persist/settings.ts';

export const DEFAULT_MAX_BLOOD_DROPLETS = 400;
export const DEFAULT_MAX_BLOOD_POOLS = 80;
export const REDUCED_MAX_BLOOD_POOLS = 20;
export const BLOOD_GRAVITY_Y = -9.81;
export const BLOOD_POOL_GROW_DURATION_SEC = 0.25;
export const BLOOD_POOL_HOLD_DURATION_FULL_SEC = 9.0;
export const BLOOD_POOL_HOLD_DURATION_REDUCED_SEC = 1.75;
export const BLOOD_POOL_FADE_DURATION_SEC = 2.0;
export const REDUCED_BURST_SCALE = 0.35;

const POOL_SURFACE_Y_BIAS = 0.0025;
const POOL_BASE_OPACITY = 0.92;
const DROPLET_RADIUS_METERS = 0.0065;
const DROPLET_MAX_LIFETIME_SEC = 2.8;
const POOL_MIN_RADIUS_METERS = 0.032;
const POOL_MAX_RADIUS_METERS = 0.115;
const POOL_MERGE_DIST_SQ = 0.02 * 0.02;

export type BloodVec3Input =
  | THREE.Vector3
  | { readonly x: number; readonly y: number; readonly z: number }
  | readonly [number, number, number];

export interface BloodPoolOptions {
  readonly maxDroplets?: number;
  readonly maxPools?: number;
  readonly reducedMaxPools?: number;
  readonly floorOffsetY?: number;
  readonly arenaWidth?: number;
  readonly arenaDepth?: number;
  readonly growDurationSec?: number;
  readonly holdDurationSec?: number;
  readonly reducedHoldDurationSec?: number;
  readonly fadeDurationSec?: number;
  readonly goreIntensity?: GoreIntensity;
  readonly rng?: { next(): number };
  readonly applyMaterial?: <T extends THREE.Material>(material: T) => T;
}

export interface BloodPoolSystem {
  readonly group: THREE.Group;
  readonly dropletMesh: THREE.InstancedMesh;
  readonly poolMesh: THREE.InstancedMesh;
  readonly maxDroplets: number;
  readonly maxPools: number;
  readonly goreIntensity: GoreIntensity;
  spawnBurst(
    origin: BloodVec3Input,
    normal: BloodVec3Input,
    count: number,
    intensity?: number,
  ): number;
  spawnPool(x: number, y: number, z: number, radius?: number): void;
  update(dt: number): void;
  setGoreIntensity(mode: GoreIntensity): void;
  setArenaSurface(width: number, depth: number, floorOffsetY: number): void;
  activeDropletCount(): number;
  activePoolCount(): number;
  totalPoolsSpawned(): number;
  totalPoolsExpired(): number;
  getPoolInstanceAlpha(index: number): number;
  clear(): void;
  dispose(): void;
}

interface DropletSlot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ageSec: number;
  scale: number;
  spawnSeq: number;
  startedAboveTable: boolean;
}

interface PoolSlot {
  x: number;
  y: number;
  z: number;
  yawRadians: number;
  targetRadius: number;
  aspectZ: number;
  ageSec: number;
  alpha: number;
  spawnSeq: number;
}

function readVec3Into(input: BloodVec3Input, out: THREE.Vector3): void {
  if (Array.isArray(input)) {
    out.set(
      Number.isFinite(input[0]) ? input[0] : 0,
      Number.isFinite(input[1]) ? input[1] : 0,
      Number.isFinite(input[2]) ? input[2] : 0,
    );
    return;
  }
  const v = input as { readonly x: number; readonly y: number; readonly z: number };
  out.set(
    Number.isFinite(v.x) ? v.x : 0,
    Number.isFinite(v.y) ? v.y : 0,
    Number.isFinite(v.z) ? v.z : 0,
  );
}

function sanitizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

function sanitizePositiveNum(value: number | undefined, fallback: number, minVal: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minVal) return fallback;
  return value;
}

function createDeterministicFallbackRng(): { next(): number } {
  let state = 0x676f7265;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    },
  };
}

/**
 * Creates a zero-allocation GPU-instanced blood splatter droplet and TTL-fading
 * surface blood pool system for tabletop (`y = 0`) and floor (`y = floorOffsetY`) splatters.
 */
export function createBloodPoolSystem(options: BloodPoolOptions = {}): BloodPoolSystem {
  const maxDroplets = sanitizePositiveInt(options.maxDroplets, DEFAULT_MAX_BLOOD_DROPLETS);
  const maxPools = sanitizePositiveInt(options.maxPools, DEFAULT_MAX_BLOOD_POOLS);
  const reducedMaxPools = Math.min(
    maxPools,
    sanitizePositiveInt(options.reducedMaxPools, REDUCED_MAX_BLOOD_POOLS),
  );
  const growDurationSec = sanitizePositiveNum(
    options.growDurationSec,
    BLOOD_POOL_GROW_DURATION_SEC,
    0.01,
  );
  const fullHoldDurationSec = sanitizePositiveNum(
    options.holdDurationSec,
    BLOOD_POOL_HOLD_DURATION_FULL_SEC,
    0.05,
  );
  const reducedHoldDurationSec = sanitizePositiveNum(
    options.reducedHoldDurationSec,
    BLOOD_POOL_HOLD_DURATION_REDUCED_SEC,
    0.05,
  );
  const fadeDurationSec = sanitizePositiveNum(
    options.fadeDurationSec,
    BLOOD_POOL_FADE_DURATION_SEC,
    0.05,
  );
  const rng = options.rng ?? createDeterministicFallbackRng();
  const applyMaterial = options.applyMaterial ?? (<T extends THREE.Material>(m: T): T => m);

  let floorOffsetY = Number.isFinite(options.floorOffsetY) ? (options.floorOffsetY as number) : 0;
  let halfArenaWidth =
    typeof options.arenaWidth === 'number' &&
    Number.isFinite(options.arenaWidth) &&
    options.arenaWidth > 0
      ? options.arenaWidth * 0.5
      : Number.POSITIVE_INFINITY;
  let halfArenaDepth =
    typeof options.arenaDepth === 'number' &&
    Number.isFinite(options.arenaDepth) &&
    options.arenaDepth > 0
      ? options.arenaDepth * 0.5
      : Number.POSITIVE_INFINITY;
  let goreIntensity: GoreIntensity = options.goreIntensity === 'reduced' ? 'reduced' : 'full';

  const group = new THREE.Group();
  group.name = 'table-war-blood-pools';

  // 1. Droplet InstancedMesh (pre-allocated pool)
  const dropletGeometry = new THREE.IcosahedronGeometry(DROPLET_RADIUS_METERS, 0);
  const rawDropletMaterial = new THREE.MeshStandardMaterial({
    color: 0x8f0d16,
    emissive: 0x2a0205,
    roughness: 0.25,
    metalness: 0.05,
  });
  const dropletMaterial = applyMaterial(rawDropletMaterial);
  const dropletMesh = new THREE.InstancedMesh(dropletGeometry, dropletMaterial, maxDroplets);
  dropletMesh.name = 'blood-droplets-instanced';
  dropletMesh.count = 0;
  dropletMesh.visible = false;
  dropletMesh.frustumCulled = false;
  dropletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(dropletMesh);

  // 2. Surface Blood Pool InstancedMesh with per-instance `instanceAlpha`
  const poolGeometry = new THREE.CircleGeometry(1, 14);
  poolGeometry.rotateX(-Math.PI / 2);

  const poolAlphaArray = new Float32Array(maxPools);
  const poolAlphaAttr = new THREE.InstancedBufferAttribute(poolAlphaArray, 1);
  poolAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  poolGeometry.setAttribute('instanceAlpha', poolAlphaAttr);

  const rawPoolMaterial = new THREE.MeshStandardMaterial({
    color: 0x6f070f,
    emissive: 0x1c0103,
    roughness: 0.16,
    metalness: 0.04,
    transparent: true,
    opacity: 1,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  rawPoolMaterial.customProgramCacheKey = () => 'table-war-blood-pool-alpha-v1';
  rawPoolMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float instanceAlpha;\nvarying float vInstanceAlpha;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvInstanceAlpha = instanceAlpha;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vInstanceAlpha;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.a *= clamp(vInstanceAlpha, 0.0, 1.0);',
      );
  };
  const poolMaterial = applyMaterial(rawPoolMaterial);

  const poolMesh = new THREE.InstancedMesh(poolGeometry, poolMaterial, maxPools);
  poolMesh.name = 'blood-pools-instanced';
  poolMesh.count = 0;
  poolMesh.visible = false;
  poolMesh.frustumCulled = false;
  poolMesh.renderOrder = 2;
  poolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(poolMesh);

  // Pre-allocated slot pools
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
      spawnSeq: 0,
      startedAboveTable: true,
    };
  }

  const pools: PoolSlot[] = new Array<PoolSlot>(maxPools);
  for (let i = 0; i < maxPools; i += 1) {
    pools[i] = {
      x: 0,
      y: 0,
      z: 0,
      yawRadians: 0,
      targetRadius: 0.05,
      aspectZ: 1,
      ageSec: 0,
      alpha: 0,
      spawnSeq: 0,
    };
  }

  let activeDroplets = 0;
  let activePools = 0;
  let nextDropletSeq = 1;
  let nextPoolSeq = 1;
  let poolsSpawnedTotal = 0;
  let poolsExpiredTotal = 0;
  let disposed = false;

  // Pre-allocated scratch math objects (zero per-frame heap allocations)
  const scratchOrigin = new THREE.Vector3();
  const scratchNormal = new THREE.Vector3();
  const scratchTangentA = new THREE.Vector3();
  const scratchTangentB = new THREE.Vector3();
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchMatrix = new THREE.Matrix4();
  const scratchVelDir = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const scratchPoolVisuals = { scaleFactor: 1, alpha: POOL_BASE_OPACITY };

  function currentHoldDuration(): number {
    return goreIntensity === 'reduced' ? reducedHoldDurationSec : fullHoldDurationSec;
  }

  function currentMaxPools(): number {
    return goreIntensity === 'reduced' ? reducedMaxPools : maxPools;
  }

  function swapRemoveDroplet(index: number): void {
    const lastIdx = activeDroplets - 1;
    if (index < lastIdx) {
      const tmp = droplets[index];
      droplets[index] = droplets[lastIdx];
      droplets[lastIdx] = tmp;
    }
    activeDroplets = lastIdx;
  }

  function swapRemovePool(index: number): void {
    const lastIdx = activePools - 1;
    if (index < lastIdx) {
      const tmp = pools[index];
      pools[index] = pools[lastIdx];
      pools[lastIdx] = tmp;
    }
    activePools = lastIdx;
  }

  function findOldestDropletIndex(): number {
    let oldestIdx = 0;
    let minSeq = droplets[0].spawnSeq;
    for (let i = 1; i < activeDroplets; i += 1) {
      if (droplets[i].spawnSeq < minSeq) {
        minSeq = droplets[i].spawnSeq;
        oldestIdx = i;
      }
    }
    return oldestIdx;
  }

  function findOldestPoolIndex(): number {
    let oldestIdx = 0;
    let minSeq = pools[0].spawnSeq;
    for (let i = 1; i < activePools; i += 1) {
      if (pools[i].spawnSeq < minSeq) {
        minSeq = pools[i].spawnSeq;
        oldestIdx = i;
      }
    }
    return oldestIdx;
  }

  function computePoolVisuals(slot: PoolSlot, holdSec: number): void {
    const age = slot.ageSec;
    if (age < growDurationSec) {
      const t = age / growDurationSec;
      const inv = 1 - t;
      scratchPoolVisuals.scaleFactor = 0.25 + 0.75 * (1 - inv * inv);
      scratchPoolVisuals.alpha = POOL_BASE_OPACITY;
      return;
    }
    const holdEnd = growDurationSec + holdSec;
    if (age < holdEnd) {
      scratchPoolVisuals.scaleFactor = 1.0;
      scratchPoolVisuals.alpha = POOL_BASE_OPACITY;
      return;
    }
    const fadeT = (age - holdEnd) / fadeDurationSec;
    if (fadeT >= 1) {
      scratchPoolVisuals.scaleFactor = 1.08;
      scratchPoolVisuals.alpha = 0;
      return;
    }
    scratchPoolVisuals.scaleFactor = 1.0 + 0.08 * fadeT;
    scratchPoolVisuals.alpha = POOL_BASE_OPACITY * (1 - fadeT);
  }

  function syncDropletGpuBuffers(): void {
    for (let i = 0; i < activeDroplets; i += 1) {
      const d = droplets[i];
      scratchPos.set(d.x, d.y, d.z);
      scratchVelDir.set(d.vx, d.vy, d.vz);
      const speed = scratchVelDir.length();
      if (speed > 1e-4) {
        scratchVelDir.multiplyScalar(1 / speed);
        scratchQuat.setFromUnitVectors(upAxis, scratchVelDir);
      } else {
        scratchQuat.identity();
      }
      const stretch = 1 + Math.min(2.2, speed * 0.45);
      scratchScale.set(d.scale, d.scale * stretch, d.scale);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      dropletMesh.setMatrixAt(i, scratchMatrix);
    }
    dropletMesh.count = activeDroplets;
    dropletMesh.visible = activeDroplets > 0;
    if (activeDroplets > 0) {
      dropletMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function syncPoolGpuBuffers(): void {
    const holdSec = currentHoldDuration();
    for (let i = 0; i < activePools; i += 1) {
      const p = pools[i];
      computePoolVisuals(p, holdSec);
      p.alpha = scratchPoolVisuals.alpha;
      const radius = p.targetRadius * scratchPoolVisuals.scaleFactor;
      scratchPos.set(p.x, p.y + POOL_SURFACE_Y_BIAS, p.z);
      scratchQuat.setFromAxisAngle(upAxis, p.yawRadians);
      scratchScale.set(radius, 1, radius * p.aspectZ);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      poolMesh.setMatrixAt(i, scratchMatrix);
      poolAlphaArray[i] = scratchPoolVisuals.alpha;
    }
    for (let i = activePools; i < maxPools; i += 1) {
      poolAlphaArray[i] = 0;
    }
    poolMesh.count = activePools;
    poolMesh.visible = activePools > 0;
    if (activePools > 0) {
      poolMesh.instanceMatrix.needsUpdate = true;
    }
    poolAlphaAttr.needsUpdate = true;
  }

  function addPoolInternal(
    x: number,
    y: number,
    z: number,
    radius: number,
    allowMerge: boolean,
  ): void {
    const safeX = Number.isFinite(x) ? x : 0;
    const safeY = Number.isFinite(y) ? y : 0;
    const safeZ = Number.isFinite(z) ? z : 0;
    const clampedRadius = Math.min(
      POOL_MAX_RADIUS_METERS,
      Math.max(POOL_MIN_RADIUS_METERS, Number.isFinite(radius) ? radius : 0.055),
    );

    if (allowMerge && activePools > 0) {
      for (let i = 0; i < activePools; i += 1) {
        const existing = pools[i];
        if (Math.abs(existing.y - safeY) > 0.05) continue;
        const dx = existing.x - safeX;
        const dz = existing.z - safeZ;
        if (dx * dx + dz * dz <= POOL_MERGE_DIST_SQ) {
          existing.targetRadius = Math.min(
            POOL_MAX_RADIUS_METERS,
            existing.targetRadius + clampedRadius * 0.25,
          );
          if (existing.ageSec > growDurationSec) {
            existing.ageSec = growDurationSec;
          }
          return;
        }
      }
    }

    const cap = currentMaxPools();
    let slot: PoolSlot;
    if (activePools < cap) {
      slot = pools[activePools];
      activePools += 1;
    } else {
      const evictIdx = findOldestPoolIndex();
      slot = pools[evictIdx];
      poolsExpiredTotal += 1;
    }

    slot.x = safeX;
    slot.y = safeY;
    slot.z = safeZ;
    slot.yawRadians = rng.next() * Math.PI * 2;
    slot.targetRadius = clampedRadius;
    slot.aspectZ = 0.78 + rng.next() * 0.44;
    slot.ageSec = 0;
    slot.alpha = POOL_BASE_OPACITY;
    slot.spawnSeq = nextPoolSeq;
    nextPoolSeq += 1;
    poolsSpawnedTotal += 1;
  }

  function spawnPool(x: number, y: number, z: number, radius = 0.06): void {
    if (disposed) return;
    addPoolInternal(x, y, z, radius, false);
    syncPoolGpuBuffers();
  }

  function spawnBurst(
    origin: BloodVec3Input,
    normal: BloodVec3Input,
    count: number,
    intensity = 1.0,
  ): number {
    if (disposed || !Number.isFinite(count) || count <= 0) return 0;

    readVec3Into(origin, scratchOrigin);
    readVec3Into(normal, scratchNormal);
    if (scratchNormal.lengthSq() <= 1e-8) {
      scratchNormal.set(0, 1, 0);
    } else {
      scratchNormal.normalize();
    }

    // Build orthonormal basis around jet normal
    if (Math.abs(scratchNormal.y) < 0.92) {
      scratchTangentA.set(0, 1, 0).cross(scratchNormal).normalize();
    } else {
      scratchTangentA.set(1, 0, 0).cross(scratchNormal).normalize();
    }
    scratchTangentB.crossVectors(scratchNormal, scratchTangentA).normalize();

    const safeIntensity = Number.isFinite(intensity)
      ? Math.min(2.5, Math.max(0.25, intensity))
      : 1.0;
    const rawCount = Math.floor(count);
    const effectiveCount =
      goreIntensity === 'reduced'
        ? Math.max(1, Math.round(rawCount * REDUCED_BURST_SCALE))
        : rawCount;

    const startedAboveTable = scratchOrigin.y >= -0.005;
    let spawned = 0;

    for (let i = 0; i < effectiveCount; i += 1) {
      let slot: DropletSlot;
      if (activeDroplets < maxDroplets) {
        slot = droplets[activeDroplets];
        activeDroplets += 1;
      } else {
        slot = droplets[findOldestDropletIndex()];
      }

      const angle = rng.next() * Math.PI * 2;
      const spread = (0.15 + rng.next() * 0.55) * safeIntensity;
      const forwardSpeed = (1.1 + rng.next() * 1.9) * safeIntensity;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const dirX = scratchNormal.x + (scratchTangentA.x * cosA + scratchTangentB.x * sinA) * spread;
      const dirY = scratchNormal.y + (scratchTangentA.y * cosA + scratchTangentB.y * sinA) * spread;
      const dirZ = scratchNormal.z + (scratchTangentA.z * cosA + scratchTangentB.z * sinA) * spread;

      slot.x = scratchOrigin.x + (rng.next() - 0.5) * 0.014;
      slot.y = scratchOrigin.y + (rng.next() - 0.5) * 0.014;
      slot.z = scratchOrigin.z + (rng.next() - 0.5) * 0.014;
      slot.vx = dirX * forwardSpeed;
      slot.vy = dirY * forwardSpeed + 0.45 * safeIntensity;
      slot.vz = dirZ * forwardSpeed;
      slot.ageSec = 0;
      slot.scale = 0.65 + rng.next() * 0.75;
      slot.spawnSeq = nextDropletSeq;
      nextDropletSeq += 1;
      slot.startedAboveTable = startedAboveTable;
      spawned += 1;
    }

    syncDropletGpuBuffers();
    return spawned;
  }

  function update(dt: number): void {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.25);

    const elevatedTable = floorOffsetY < -0.01;
    let poolsModified = false;

    for (let i = activeDroplets - 1; i >= 0; i -= 1) {
      const d = droplets[i];
      d.ageSec += safeDt;
      if (d.ageSec >= DROPLET_MAX_LIFETIME_SEC) {
        swapRemoveDroplet(i);
        continue;
      }

      const prevY = d.y;
      d.vy += BLOOD_GRAVITY_Y * safeDt;
      d.x += d.vx * safeDt;
      d.y += d.vy * safeDt;
      d.z += d.vz * safeDt;

      const insideTable = Math.abs(d.x) <= halfArenaWidth && Math.abs(d.z) <= halfArenaDepth;

      if (d.y <= 0 && (!elevatedTable || (d.startedAboveTable && prevY >= -0.005 && insideTable))) {
        addPoolInternal(d.x, 0, d.z, 0.036 + d.scale * 0.028, true);
        swapRemoveDroplet(i);
        poolsModified = true;
        continue;
      }

      if (d.y <= floorOffsetY) {
        addPoolInternal(d.x, floorOffsetY, d.z, 0.042 + d.scale * 0.03, true);
        swapRemoveDroplet(i);
        poolsModified = true;
      }
    }

    const holdSec = currentHoldDuration();
    const totalTtl = growDurationSec + holdSec + fadeDurationSec;
    for (let i = activePools - 1; i >= 0; i -= 1) {
      const p = pools[i];
      p.ageSec += safeDt;
      if (p.ageSec >= totalTtl) {
        swapRemovePool(i);
        poolsExpiredTotal += 1;
        poolsModified = true;
      }
    }

    syncDropletGpuBuffers();
    if (activePools > 0 || poolsModified) {
      syncPoolGpuBuffers();
    }
  }

  function setGoreIntensity(mode: GoreIntensity): void {
    if (disposed) return;
    const nextMode: GoreIntensity = mode === 'reduced' ? 'reduced' : 'full';
    if (goreIntensity === nextMode) return;
    goreIntensity = nextMode;

    const cap = currentMaxPools();
    while (activePools > cap) {
      const oldestIdx = findOldestPoolIndex();
      swapRemovePool(oldestIdx);
      poolsExpiredTotal += 1;
    }

    const totalTtl = growDurationSec + currentHoldDuration() + fadeDurationSec;
    for (let i = activePools - 1; i >= 0; i -= 1) {
      if (pools[i].ageSec >= totalTtl) {
        swapRemovePool(i);
        poolsExpiredTotal += 1;
      }
    }
    syncPoolGpuBuffers();
  }

  function setArenaSurface(width: number, depth: number, nextFloorOffsetY: number): void {
    halfArenaWidth = Number.isFinite(width) && width > 0 ? width * 0.5 : Number.POSITIVE_INFINITY;
    halfArenaDepth = Number.isFinite(depth) && depth > 0 ? depth * 0.5 : Number.POSITIVE_INFINITY;
    floorOffsetY = Number.isFinite(nextFloorOffsetY) ? nextFloorOffsetY : 0;
  }

  function clear(): void {
    activeDroplets = 0;
    activePools = 0;
    syncDropletGpuBuffers();
    syncPoolGpuBuffers();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    activeDroplets = 0;
    activePools = 0;
    dropletMesh.count = 0;
    dropletMesh.dispose();
    dropletGeometry.dispose();
    rawDropletMaterial.dispose();
    if (dropletMaterial !== rawDropletMaterial) {
      dropletMaterial.dispose();
    }
    poolMesh.count = 0;
    poolMesh.dispose();
    poolGeometry.dispose();
    rawPoolMaterial.dispose();
    if (poolMaterial !== rawPoolMaterial) {
      poolMaterial.dispose();
    }
    group.clear();
    group.removeFromParent();
  }

  return {
    group,
    dropletMesh,
    poolMesh,
    maxDroplets,
    maxPools,
    get goreIntensity() {
      return goreIntensity;
    },
    spawnBurst,
    spawnPool,
    update,
    setGoreIntensity,
    setArenaSurface,
    activeDropletCount: () => activeDroplets,
    activePoolCount: () => activePools,
    totalPoolsSpawned: () => poolsSpawnedTotal,
    totalPoolsExpired: () => poolsExpiredTotal,
    getPoolInstanceAlpha: (index: number) =>
      index >= 0 && index < activePools ? pools[index].alpha : 0,
    clear,
    dispose,
  };
}
