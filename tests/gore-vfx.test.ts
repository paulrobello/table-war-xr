import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRadialMenu, type RadialMenuItem } from '@par/xr-workspace';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('troika-three-text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('troika-three-text')>();
  const Three = await import('three');
  class MockText extends Three.Mesh {
    text = '';
    font: string | null = null;
    fontSize = 0;
    maxWidth = 0;
    anchorX: number | string = 0;
    anchorY: number | string = 0;
    textAlign = '';
    whiteSpace = '';
    lineHeight: number | string = 'normal';
    overflowWrap = '';
    color: number | string = 0;
    depthOffset = 0;
    textRenderInfo: { blockBounds: [number, number, number, number] } | undefined = undefined;
    constructor() {
      super(new Three.BufferGeometry(), new Three.MeshBasicMaterial());
    }
    sync(callback?: () => void): void {
      queueMicrotask(() => {
        const width = Math.max(0.05, this.text.length * 0.04);
        this.textRenderInfo = { blockBounds: [0, 0, width, 0.08] };
        callback?.();
      });
    }
    dispose(): void {
      this.geometry.dispose();
    }
  }
  class MockBatchedText extends MockText {
    _dataTextures: Record<string, THREE.Texture> = {};
    private readonly _members = new Map<unknown, unknown>();
    addText(text: unknown): void {
      this._members.set(text, true);
    }
    removeText(text: unknown): void {
      this._members.delete(text);
    }
    _prepareForRender(): void {}
    override dispose(): void {
      this._members.clear();
      super.dispose();
    }
  }
  return {
    ...actual,
    configureTextBuilder: vi.fn(),
    Text: MockText,
    BatchedText: MockBatchedText,
  };
});

import {
  BLOOD_POOL_FADE_DURATION_SEC,
  BLOOD_POOL_GROW_DURATION_SEC,
  BLOOD_POOL_HOLD_DURATION_FULL_SEC,
  BLOOD_POOL_HOLD_DURATION_REDUCED_SEC,
  createGoreVfxSystem,
  DEFAULT_MAX_BLOOD_DROPLETS,
  DEFAULT_MAX_BLOOD_POOLS,
  DEFAULT_MAX_GORE_DEBRIS,
  DISMEMBERMENT_BURST_DROPLETS,
  GORE_DEBRIS_PROGRAM_KEY,
  GORE_FX_PROGRAM_KEY,
  GORE_POOL_PROGRAM_KEY,
  GORE_SETTLE_HORIZON_SEC,
  type GoreVfxSystem,
  isBloodlessArchetype,
  REDUCED_BURST_SCALE,
  REDUCED_MAX_BLOOD_POOLS,
} from '../src/render/gore-vfx.ts';
import {
  createWarChestRadialSkin,
  parseWarChestIconAtlas,
  resolveWarChestItemUv,
  resolveWarChestUvWindow,
  TOOLKIT_RADIAL_DEFAULT_COLORS,
  WAR_CHEST_ICON_KEYS,
  WAR_CHEST_PALETTE,
  WAR_CHEST_RADIAL_THEME,
} from '../src/xr/war-chest-theme.ts';

const ATLAS_JSON = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../public/assets/ui/war-chest-icons.json'), 'utf8'),
) as unknown;

function seededRng(seed = 0x5eed): { next(): number } {
  let s = seed >>> 0;
  return {
    next(): number {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x100000000;
    },
  };
}

function step(system: GoreVfxSystem, seconds: number, dt = 1 / 72): void {
  const frames = Math.ceil(seconds / dt);
  for (let i = 0; i < frames; i += 1) system.update(dt);
}

function expectWithinCeilings(system: GoreVfxSystem): void {
  const c = system.getActiveCounts();
  expect(c.droplets).toBeLessThanOrEqual(DEFAULT_MAX_BLOOD_DROPLETS);
  expect(c.pools).toBeLessThanOrEqual(DEFAULT_MAX_BLOOD_POOLS);
  expect(c.debris).toBeLessThanOrEqual(DEFAULT_MAX_GORE_DEBRIS);
  expect(system.dropletMesh.count).toBe(c.droplets);
  expect(system.poolMesh.count).toBe(c.pools);
  expect(system.debrisMesh.count).toBe(c.debris);
}

const systems: GoreVfxSystem[] = [];
function make(options: Parameters<typeof createGoreVfxSystem>[0] = {}): GoreVfxSystem {
  const system = createGoreVfxSystem({ rng: seededRng(), ...options });
  systems.push(system);
  return system;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const system of systems.splice(0)) system.dispose();
});

describe('P4-T5 gore-vfx: pool ceilings and stress scene', () => {
  it('pre-allocates every InstancedMesh at the art-bible ceilings', () => {
    const vfx = make();
    expect(vfx.dropletMesh.instanceMatrix.count).toBe(400);
    expect(vfx.poolMesh.instanceMatrix.count).toBe(80);
    expect(vfx.debrisMesh.instanceMatrix.count).toBe(250);
    expect(vfx.reducedMaxPools).toBe(20);
    expect(vfx.debrisMesh.instanceColor).not.toBeNull();
    expect(vfx.glowFxMesh.instanceColor).not.toBeNull();
    expect(vfx.smokeFxMesh.instanceColor).not.toBeNull();
    const pool = vfx.poolMesh.material as THREE.MeshStandardMaterial;
    expect(pool.depthWrite).toBe(false);
    expect(pool.polygonOffset).toBe(true);
    expect(pool.polygonOffsetFactor).toBe(-2);
    expect(
      `#${(vfx.dropletMesh.material as THREE.MeshStandardMaterial).color.getHexString()}`,
    ).toBe('#8f0d16');
    expect(`#${pool.color.getHexString()}`).toBe('#6f070f');
    for (const mesh of [vfx.dropletMesh, vfx.poolMesh, vfx.debrisMesh]) {
      expect(mesh.parent).toBe(vfx.group);
      expect(mesh.count).toBe(0);
    }
  });

  it('keeps 10 simultaneous dismemberments + 80 decals + splinters/explosions within ceilings with zero allocations', () => {
    const vfx = make({ arenaWidth: 1.2, arenaDepth: 0.8 });
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    // Warm one frame so lazy three.js internals are already initialised.
    vfx.update(1 / 72);

    const vecClone = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatClone = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const matClone = vi.spyOn(THREE.Matrix4.prototype, 'clone');
    const colorClone = vi.spyOn(THREE.Color.prototype, 'clone');
    const float32 = vi.spyOn(globalThis, 'Float32Array');
    const dropletArray = vfx.dropletMesh.instanceMatrix.array;
    const poolArray = vfx.poolMesh.instanceMatrix.array;
    const debrisArray = vfx.debrisMesh.instanceMatrix.array;

    for (let wave = 0; wave < 3; wave += 1) {
      for (let i = 0; i < 10; i += 1) {
        const x = -0.45 + i * 0.1;
        vfx.spawnDismembermentBurst([x, 0.09, 0.05 * wave], [0.3, 0.8, 0.2], {
          archetype: 'orc_marauder',
          intensity: 1.4,
          droplets: 60,
        });
      }
      for (let i = 0; i < 80; i += 1) {
        vfx.spawnBloodPool(-0.5 + (i % 10) * 0.11, 0, -0.35 + Math.floor(i / 10) * 0.1, 0.06);
      }
      vfx.spawnWoodSplinters([0.2, 0.05, 0.3], [0, 0, -1], { breach: true, count: 60 });
      vfx.spawnSapperExplosion([-0.2, 0.02, 0.2], 1.5);
      vfx.spawnFistSmashRing(0, 0, 0, 1.2);
      vfx.spawnWeaponEffect({ kind: 'muzzle_flash', origin: [0, 0.3, 0.4], direction: [0, 0, -1] });
      vfx.spawnWeaponEffect({ kind: 'arrow_trail', from: [0, 0.3, 0.4], to: [0.1, 0.05, -0.2] });
      vfx.spawnWeaponEffect({
        kind: 'bullet_exit',
        origin: [0.1, 0.06, -0.1],
        direction: [0, 0.2, -1],
        archetype: 'goblin_raider',
      });
      vfx.spawnWeaponEffect({
        kind: 'spear_impale',
        origin: [-0.1, 0.06, -0.1],
        normal: [0, 1, 0],
        archetype: 'troll_brute',
      });
      vfx.spawnWeaponEffect({ kind: 'spear_recall', origin: [0, 0.2, 0.3] });
      vfx.spawnWeaponEffect({ kind: 'arrow_impact', origin: [0, 0.07, 0], normal: [0, 1, 0] });
      // update(0) only flushes GPU buffers; spawns are batched until the next frame.
      vfx.update(0);
      expectWithinCeilings(vfx);
      for (let f = 0; f < 90; f += 1) {
        vfx.update(1 / 72);
        expectWithinCeilings(vfx);
      }
    }

    const peak = vfx.getActiveCounts();
    expect(peak.pools).toBe(80);
    expect(peak.splinters).toBeGreaterThan(0);
    expect(vfx.totalPoolsSpawned()).toBeGreaterThan(80);

    expect(vecClone).not.toHaveBeenCalled();
    expect(quatClone).not.toHaveBeenCalled();
    expect(matClone).not.toHaveBeenCalled();
    expect(colorClone).not.toHaveBeenCalled();
    expect(float32).not.toHaveBeenCalled();
    expect(vfx.dropletMesh.instanceMatrix.array).toBe(dropletArray);
    expect(vfx.poolMesh.instanceMatrix.array).toBe(poolArray);
    expect(vfx.debrisMesh.instanceMatrix.array).toBe(debrisArray);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('saturates the droplet ceiling with oldest-first eviction instead of overflowing', () => {
    const vfx = make();
    let spawned = 0;
    for (let i = 0; i < 20; i += 1) {
      spawned += vfx.spawnBloodJet([0, 0.3, 0], [0, 1, 0], 40, 1);
    }
    expect(spawned).toBe(800);
    expect(vfx.getActiveCounts().droplets).toBe(400);
    for (let i = 0; i < 20; i += 1) {
      vfx.spawnWoodSplinters([0, 0.3, 0], [0, 1, 0], { count: 40 });
    }
    expect(vfx.getActiveCounts().debris).toBe(250);
  });

  it('returns one reused counts object', () => {
    const vfx = make();
    expect(vfx.getActiveCounts()).toBe(vfx.getActiveCounts());
  });
});

describe('P4-T5 gore-vfx: TTL lifecycle', () => {
  it('runs spread-in, hold and edge-dissolve fade on the exact art-bible envelope', () => {
    const vfx = make();
    vfx.spawnBloodPool(0, 0, 0, 0.08);
    vfx.update(0.001);
    const growth = vfx.poolMesh.geometry.getAttribute('goreFade') as THREE.InstancedBufferAttribute;
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    vfx.poolMesh.getMatrixAt(0, m);
    m.decompose(pos, quat, scl);
    expect(scl.x).toBeLessThan(0.08 * 0.3);
    expect(pos.y).toBeCloseTo(0.0025, 6);

    step(vfx, BLOOD_POOL_GROW_DURATION_SEC + 1);
    vfx.poolMesh.getMatrixAt(0, m);
    m.decompose(pos, quat, scl);
    expect(scl.x).toBeCloseTo(0.08, 5);
    expect(vfx.getPoolInstanceAlpha(0)).toBeCloseTo(0.92, 5);
    expect(growth.getY(0)).toBe(0);

    step(vfx, BLOOD_POOL_HOLD_DURATION_FULL_SEC - 1 + BLOOD_POOL_FADE_DURATION_SEC * 0.5);
    expect(vfx.getActiveCounts().pools).toBe(1);
    expect(vfx.getPoolInstanceAlpha(0)).toBeLessThan(0.92);
    expect(growth.getY(0)).toBeGreaterThan(0.3);
    expect(growth.getY(0)).toBeLessThan(0.7);

    step(vfx, BLOOD_POOL_FADE_DURATION_SEC * 0.5 + 0.05);
    expect(vfx.getActiveCounts().pools).toBe(0);
    expect(vfx.poolMesh.count).toBe(0);
    expect(vfx.poolMesh.visible).toBe(false);
  });

  it('fades every decal and particle back to 0 after the full settle horizon (> 12 s)', () => {
    const vfx = make({ arenaWidth: 1.2, arenaDepth: 0.8 });
    for (let i = 0; i < 10; i += 1) {
      vfx.spawnDismembermentBurst([-0.4 + i * 0.09, 0.1, 0], [0, 1, 0.3], {
        archetype: 'goblin_raider',
      });
    }
    for (let i = 0; i < 80; i += 1) vfx.spawnBloodPool((i % 10) * 0.1 - 0.5, 0, 0.1, 0.05);
    vfx.spawnWoodSplinters([0, 0.05, 0], [0, 0, 1], { breach: true });
    vfx.spawnSapperExplosion([0.1, 0.02, 0.1]);
    vfx.spawnFistSmashRing(0, 0, 0);
    vfx.spawnWeaponEffect({ kind: 'muzzle_flash', origin: [0, 0.2, 0.3], direction: [0, 0, -1] });
    vfx.spawnWeaponEffect({ kind: 'arrow_trail', from: [0, 0.2, 0.3], to: [0, 0.05, -0.2] });

    // Merging droplets into fading pools must never extend decal life past the horizon.
    step(vfx, 4);
    vfx.spawnBloodJet([0, 0.25, 0.1], [0, 1, 0], 40, 1.2);
    expect(vfx.getActiveCounts().total).toBeGreaterThan(0);

    expect(GORE_SETTLE_HORIZON_SEC).toBeGreaterThan(12);
    step(vfx, GORE_SETTLE_HORIZON_SEC + 0.25);
    const c = vfx.getActiveCounts();
    expect(c).toMatchObject({
      droplets: 0,
      pools: 0,
      debris: 0,
      glowFx: 0,
      smokeFx: 0,
      total: 0,
    });
    for (const mesh of [
      vfx.dropletMesh,
      vfx.poolMesh,
      vfx.debrisMesh,
      vfx.glowFxMesh,
      vfx.smokeFxMesh,
    ]) {
      expect(mesh.count).toBe(0);
      expect(mesh.visible).toBe(false);
    }
  });

  it('turns falling droplets into merged surface pools on table contact', () => {
    const vfx = make();
    vfx.spawnBloodJet([0, 0.15, 0], [0, -1, 0], 30, 1);
    step(vfx, 1.5);
    const c = vfx.getActiveCounts();
    expect(c.droplets).toBe(0);
    expect(c.pools).toBeGreaterThan(0);
    expect(c.pools).toBeLessThan(30);
  });
});

describe('P4-T5 gore-vfx: Reduced gore intensity', () => {
  it('enforces the 20-pool cap, 0.35x burst scaling and 1.75 s hold TTL', () => {
    const vfx = make({ goreIntensity: 'reduced' });
    expect(vfx.goreIntensity).toBe('reduced');
    for (let i = 0; i < 80; i += 1) vfx.spawnBloodPool(i * 0.1, 0, 0, 0.05);
    expect(vfx.getActiveCounts().pools).toBe(REDUCED_MAX_BLOOD_POOLS);

    expect(vfx.spawnBloodJet([0, 0.5, 0], [0, 1, 0], 40)).toBe(
      Math.round(40 * REDUCED_BURST_SCALE),
    );
    expect(vfx.spawnDismembermentBurst([0, 0.5, 0], [0, 1, 0])).toBe(
      Math.round(DISMEMBERMENT_BURST_DROPLETS * REDUCED_BURST_SCALE),
    );

    vfx.clear();
    vfx.spawnBloodPool(0, 0, 0, 0.05);
    const reducedTtl =
      BLOOD_POOL_GROW_DURATION_SEC +
      BLOOD_POOL_HOLD_DURATION_REDUCED_SEC +
      BLOOD_POOL_FADE_DURATION_SEC;
    step(vfx, BLOOD_POOL_GROW_DURATION_SEC + BLOOD_POOL_HOLD_DURATION_REDUCED_SEC - 0.05);
    expect(vfx.getPoolInstanceAlpha(0)).toBeCloseTo(0.92, 5);
    step(vfx, 0.2);
    expect(vfx.getPoolInstanceAlpha(0)).toBeLessThan(0.92);
    step(vfx, reducedTtl);
    expect(vfx.getActiveCounts().pools).toBe(0);
  });

  it('trims live pools to the Reduced cap when the setting flips mid-match', () => {
    const vfx = make();
    for (let i = 0; i < 60; i += 1) vfx.spawnBloodPool(i * 0.1, 0, 0, 0.05);
    vfx.update(1 / 72);
    expect(vfx.getActiveCounts().pools).toBe(60);
    vfx.setGoreIntensity('reduced');
    expect(vfx.getActiveCounts().pools).toBe(20);
    expect(vfx.poolMesh.count).toBe(20);
    vfx.setGoreIntensity('full');
    expect(vfx.spawnBloodJet([0, 0.5, 0], [0, 1, 0], 40)).toBe(40);
  });
});

describe('P4-T5 gore-vfx: Skeleton Sapper zero-blood exception', () => {
  it('routes every blood path to bone dust + amber embers with zero crimson pools', () => {
    const vfx = make();
    expect(isBloodlessArchetype('skeleton_sapper')).toBe(true);
    expect(isBloodlessArchetype('goblin_raider')).toBe(false);

    vfx.spawnDismembermentBurst([0, 0.08, 0], [0, 1, 0], { archetype: 'skeleton_sapper' });
    vfx.spawnBloodJet([0, 0.08, 0], [1, 0, 0], 30, 1, 'skeleton_sapper');
    expect(vfx.spawnBloodPool(0, 0, 0, 0.09, 'skeleton_sapper')).toBe(false);
    vfx.spawnWeaponEffect({
      kind: 'bullet_exit',
      origin: [0, 0.08, 0],
      direction: [0, 0, -1],
      archetype: 'skeleton_sapper',
    });
    vfx.spawnSapperExplosion([0, 0.02, 0], 1.4);

    const c = vfx.getActiveCounts();
    expect(c.droplets).toBe(0);
    expect(c.pools).toBe(0);
    expect(c.boneShards).toBeGreaterThan(0);
    expect(c.embers).toBeGreaterThan(0);
    expect(c.glowFx).toBeGreaterThan(0);
    expect(c.smokeFx).toBeGreaterThan(0);

    step(vfx, 3);
    expect(vfx.getActiveCounts().pools).toBe(0);
    expect(vfx.totalPoolsSpawned()).toBe(0);
  });

  it('colors bone shards ivory and embers amber (no crimson in the debris buffer)', () => {
    const vfx = make();
    vfx.spawnDismembermentBurst([0, 0.3, 0], [0, 1, 0], { archetype: 'skeleton_sapper' });
    vfx.update(1 / 72);
    const colors = vfx.debrisMesh.instanceColor as THREE.InstancedBufferAttribute;
    const crimson = new THREE.Color('#8f0d16');
    const sample = new THREE.Color();
    for (let i = 0; i < vfx.debrisMesh.count; i += 1) {
      sample.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i));
      // Bone/ember debris carries strong green; crimson gore does not.
      expect(sample.g).toBeGreaterThan(crimson.g * 4);
    }
  });
});

describe('P4-T5 gore-vfx: shader injection', () => {
  type PatchableMaterial = THREE.Material & {
    onBeforeCompile: (
      shader: THREE.WebGLProgramParametersWithUniforms,
      r: THREE.WebGLRenderer,
    ) => void;
  };

  function compileStub(material: THREE.Material, lib: 'standard' | 'basic') {
    const shader = {
      vertexShader: THREE.ShaderLib[lib].vertexShader,
      fragmentShader: THREE.ShaderLib[lib].fragmentShader,
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib[lib].uniforms),
    };
    (material as PatchableMaterial).onBeforeCompile(
      shader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    return shader;
  }

  it('injects the organic splatter decal, dissolve and key-light sheen into MeshStandardMaterial', () => {
    const vfx = make();
    const material = vfx.poolMesh.material as THREE.Material;
    expect(material.customProgramCacheKey()).toBe(GORE_POOL_PROGRAM_KEY);
    const shader = compileStub(material, 'standard');
    expect(shader.vertexShader).toContain('attribute float goreSeed;');
    expect(shader.vertexShader).toContain('vGoreWorld = (modelMatrix * instanceMatrix');
    expect(shader.fragmentShader).toContain('float goreThreshold = vGoreFade.y');
    expect(shader.fragmentShader).toContain('outgoingLight += goreSpec');
    expect(shader.fragmentShader.indexOf('outgoingLight += goreSpec')).toBeLessThan(
      shader.fragmentShader.indexOf('#include <opaque_fragment>'),
    );
    expect(shader.uniforms).toHaveProperty('uGoreKeyLightDir');

    vfx.setKeyLightDirection([0, 0, 2]);
    const key = (shader.uniforms as Record<string, { value: THREE.Vector3 }>).uGoreKeyLightDir
      .value;
    expect(key.z).toBeCloseTo(1, 6);
  });

  it('injects debris ember glow and procedural FX quad shapes', () => {
    const vfx = make();
    const debris = vfx.debrisMesh.material as THREE.Material;
    expect(debris.customProgramCacheKey()).toBe(GORE_DEBRIS_PROGRAM_KEY);
    expect(compileStub(debris, 'standard').fragmentShader).toContain(
      'totalEmissiveRadiance += diffuseColor.rgb * vGoreGlow;',
    );
    const glow = vfx.glowFxMesh.material as THREE.Material;
    const smoke = vfx.smokeFxMesh.material as THREE.Material;
    expect(glow.customProgramCacheKey()).toContain(GORE_FX_PROGRAM_KEY);
    expect(glow.customProgramCacheKey()).not.toBe(smoke.customProgramCacheKey());
    const fx = compileStub(glow, 'basic');
    expect(fx.vertexShader).toContain('if (goreBillboard > 0.5)');
    expect(fx.fragmentShader).toContain('diffuseColor.a *= goreM * vGoreFx.z;');
  });

  it('chains through applyMaterial wrappers without losing the patch', () => {
    const wrapped: THREE.Material[] = [];
    const vfx = make({
      applyMaterial: <T extends THREE.Material>(m: T): T => {
        const copy = m.clone() as T;
        copy.onBeforeCompile = (shader, renderer) => {
          m.onBeforeCompile.call(copy, shader, renderer);
          shader.fragmentShader += '\n// wrapped';
        };
        copy.customProgramCacheKey = () => `${m.customProgramCacheKey()}:wrap`;
        wrapped.push(copy);
        return copy;
      },
    });
    expect(wrapped.length).toBe(5);
    const shader = compileStub(vfx.poolMesh.material as THREE.Material, 'standard');
    expect(shader.fragmentShader).toContain('goreThreshold');
    expect(shader.fragmentShader).toContain('// wrapped');
  });
});

describe('P4-T5 War-Chest dark-fantasy radial theme', () => {
  const items: RadialMenuItem<string>[] = [
    { id: 'branch:weapons', label: 'Weapons' },
    { id: 'branch:fortifications', label: 'Fortify' },
    { id: 'branch:match', label: 'Match' },
    { id: 'machine_gun', label: 'Machine Gun (Locked)' },
    { id: 'back:root', label: 'Back' },
  ];

  it('builds a valid RadialMenuTheme accepted by the toolkit hex validator', () => {
    expect(WAR_CHEST_RADIAL_THEME).toEqual({
      glass: '#3b404a',
      selected: '#f59e0b',
      cancel: '#24232c',
      text: WAR_CHEST_PALETTE.parchment,
      outline: '#e6a832',
    });
    for (const value of Object.values(WAR_CHEST_RADIAL_THEME)) {
      expect(value).toMatch(/^#[0-9a-f]{6}$/i);
    }
    const menu = createRadialMenu({ items, theme: WAR_CHEST_RADIAL_THEME });
    expect(menu.root.userData.radialMenu).toBe(true);
    menu.dispose();
    expect(WAR_CHEST_PALETTE.heraldicCrimson).toBe('#9e2a2b');
  });

  it('parses the promoted atlas and resolves UV frames for every War-Chest icon', () => {
    const atlas = parseWarChestIconAtlas(ATLAS_JSON);
    expect(atlas.width).toBe(1024);
    expect(atlas.frames.size).toBe(16);
    for (const [itemId, key] of Object.entries(WAR_CHEST_ICON_KEYS)) {
      expect(atlas.frames.has(key), `${itemId} -> ${key}`).toBe(true);
      const uv = resolveWarChestItemUv(atlas, itemId);
      expect(uv).not.toBeNull();
      expect(uv?.repeatX).toBeCloseTo(0.25, 6);
      expect(uv?.repeatY).toBeCloseTo(0.25, 6);
      expect(uv?.offsetX).toBeGreaterThanOrEqual(0);
      expect(uv?.offsetY).toBeGreaterThanOrEqual(0);
      expect((uv?.offsetY ?? 0) + (uv?.repeatY ?? 0)).toBeLessThanOrEqual(1);
    }
    // bare-hands sits top-left: flipY window starts at v = 0.75.
    expect(resolveWarChestUvWindow(atlas, 'bare-hands')).toEqual({
      offsetX: 0,
      offsetY: 0.75,
      repeatX: 0.25,
      repeatY: 0.25,
    });
    expect(resolveWarChestItemUv(atlas, 'back:root')).toBeNull();
    expect(atlas.frames.get('machine-gun')?.locked).toBe(true);
    expect(() =>
      parseWarChestIconAtlas({ image: 'x.png', width: 64, height: 64, frames: [] }),
    ).toThrow();
    expect(() =>
      parseWarChestIconAtlas({
        image: 'x.png',
        width: 64,
        height: 64,
        frames: [
          { key: 'a', frame: { x: 32, y: 0, w: 64, h: 64 }, content: { x: 0, y: 0, w: 1, h: 1 } },
        ],
      }),
    ).toThrow(RangeError);
  });

  it('re-skins a toolkit-default wheel with iron/obsidian/amber colors and non-raycastable badges', () => {
    const host = new THREE.Group();
    host.name = 'xr-radial-menu-host';
    const menu = createRadialMenu({ items });
    host.add(menu.root);
    const atlas = parseWarChestIconAtlas(ATLAS_JSON);
    const texture = new THREE.Texture();
    const skin = createWarChestRadialSkin(host, { isLocked: (id) => id === 'machine_gun' });
    skin.setIconAtlas(atlas, texture);

    menu.open();
    skin.update();
    expect(skin.badgeCount()).toBe(4);

    const sectors: THREE.MeshBasicMaterial[] = [];
    let disc: THREE.MeshBasicMaterial | null = null;
    let outline: THREE.MeshBasicMaterial | null = null;
    menu.root.traverse((node) => {
      const mesh = node as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      if (!mesh.isMesh || node.userData.labelText !== undefined) return;
      if (node.name === 'radial-outline') outline = mesh.material;
      else if (mesh.geometry.type === 'CircleGeometry') disc = mesh.material;
      else if (mesh.geometry.type === 'ShapeGeometry') sectors.push(mesh.material);
    });
    expect(sectors.length).toBe(items.length);
    for (const material of sectors) {
      expect(`#${material.color.getHexString()}`).toBe(WAR_CHEST_PALETTE.forgedIron);
    }
    expect(`#${(disc as unknown as THREE.MeshBasicMaterial).color.getHexString()}`).toBe(
      WAR_CHEST_PALETTE.obsidian,
    );
    expect(`#${(outline as unknown as THREE.MeshBasicMaterial).color.getHexString()}`).toBe(
      WAR_CHEST_PALETTE.goldRim,
    );

    const badges: THREE.Mesh[] = [];
    menu.root.traverse((node) => {
      if (node.userData.warChestBadge) badges.push(node as THREE.Mesh);
    });
    expect(badges.length).toBe(4);
    const raycaster = new THREE.Raycaster();
    const hits: THREE.Intersection[] = [];
    for (const badge of badges) {
      badge.raycast(raycaster, hits);
      expect(badge.userData.radialAction).toBeUndefined();
    }
    expect(hits.length).toBe(0);
    const locked = badges.find((b) => b.name === 'war-chest-badge-machine-gun') as THREE.Mesh;
    expect(locked).toBeDefined();
    expect((locked.material as THREE.MeshBasicMaterial).name).toBe('war-chest-badge-locked');

    // Toolkit hover writes its authored fill; the skin maps it to the amber selection.
    for (let i = 0; i < 60; i += 1) menu.update(1 / 60);
    menu.setHovered('branch:match');
    expect(`#${sectors[2].color.getHexString()}`).toBe(TOOLKIT_RADIAL_DEFAULT_COLORS.selected);
    skin.update();
    expect(`#${sectors[2].color.getHexString()}`).toBe(WAR_CHEST_PALETTE.amberSelect);
    expect(`#${sectors[0].color.getHexString()}`).toBe(WAR_CHEST_PALETTE.forgedIron);
    expect(menu.actionAt(sectors.length > 0 ? (badges[0].parent as THREE.Object3D) : host)).toBe(
      'branch:weapons',
    );

    // Steady-state skin updates allocate nothing.
    const vecClone = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const colorClone = vi.spyOn(THREE.Color.prototype, 'clone');
    for (let i = 0; i < 120; i += 1) skin.update();
    expect(vecClone).not.toHaveBeenCalled();
    expect(colorClone).not.toHaveBeenCalled();

    // A rebuilt toolkit wheel (new branch layout) is re-skinned automatically.
    menu.root.removeFromParent();
    menu.dispose();
    const next = createRadialMenu({ items: items.slice(0, 3) });
    host.add(next.root);
    next.open();
    skin.update();
    expect(skin.badgeCount()).toBe(3);

    skin.dispose();
    next.dispose();
    texture.dispose();
  });
});
