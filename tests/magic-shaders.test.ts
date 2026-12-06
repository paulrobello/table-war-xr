import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHAIN_LIGHTNING_FRAGMENT_SHADER,
  CHAIN_LIGHTNING_PROGRAM_KEY,
  CHAIN_LIGHTNING_VERTEX_SHADER,
  createFrozenEnemyTintUniforms,
  createMagicShaderSystem,
  DEFAULT_MAX_EMBERS,
  DEFAULT_MAX_FIREBALLS,
  DEFAULT_MAX_FROST_NOVAS,
  DEFAULT_MAX_FROST_SHARDS,
  DEFAULT_MAX_GRENADE_BLASTS,
  DEFAULT_MAX_LIGHTNING_ARCS,
  DEFAULT_MAX_SHRAPNEL_STREAKS,
  EMBER_FRAGMENT_SHADER,
  EMBER_LIFETIME_SEC,
  EMBER_VERTEX_SHADER,
  FIREBALL_COMBUSTION_PROGRAM_KEY,
  FIREBALL_DETONATION_DURATION_SEC,
  FIREBALL_EMBER_PROGRAM_KEY,
  FIREBALL_FRAGMENT_SHADER,
  FIREBALL_VERTEX_SHADER,
  FROST_NOVA_DURATION_SEC,
  FROST_NOVA_FRAGMENT_SHADER,
  FROST_NOVA_PROGRAM_KEY,
  FROST_NOVA_VERTEX_SHADER,
  FROST_SHARD_FRAGMENT_SHADER,
  FROST_SHARD_LIFETIME_SEC,
  FROST_SHARD_PROGRAM_KEY,
  FROST_SHARD_VERTEX_SHADER,
  FROZEN_TINT_PROGRAM_KEY,
  GRENADE_BLAST_DURATION_SEC,
  GRENADE_BLAST_FRAGMENT_SHADER,
  GRENADE_BLAST_PROGRAM_KEY,
  GRENADE_BLAST_VERTEX_SHADER,
  GRENADE_SHRAPNEL_FRAGMENT_SHADER,
  GRENADE_SHRAPNEL_PROGRAM_KEY,
  GRENADE_SHRAPNEL_VERTEX_SHADER,
  LIGHTNING_ARC_DURATION_SEC,
  type MagicShaderSystem,
  patchMaterialWithFrostTint,
  SHRAPNEL_LIFETIME_SEC,
  setFrozenTintState,
} from '../src/render/magic-shaders.ts';

const systems: MagicShaderSystem[] = [];

function makeSystem(options?: Parameters<typeof createMagicShaderSystem>[0]): MagicShaderSystem {
  const sys = createMagicShaderSystem(options);
  systems.push(sys);
  return sys;
}

function stepFrames(sys: MagicShaderSystem, seconds: number, dt = 1 / 72): void {
  const frames = Math.ceil(seconds / dt);
  for (let i = 0; i < frames; i += 1) {
    sys.update(dt);
  }
}

afterEach(() => {
  while (systems.length > 0) {
    systems.pop()?.dispose();
  }
});

describe('Phase 6 Magic & Explosive Shaders (P6-T4)', () => {
  it('assigns distinct stable customProgramCacheKey values and zero-count idle pools', () => {
    const sys = makeSystem();
    const keys = sys.materials.map((mat) => mat.customProgramCacheKey());
    expect(keys).toEqual([
      FIREBALL_COMBUSTION_PROGRAM_KEY,
      FIREBALL_EMBER_PROGRAM_KEY,
      CHAIN_LIGHTNING_PROGRAM_KEY,
      FROST_NOVA_PROGRAM_KEY,
      FROST_SHARD_PROGRAM_KEY,
      GRENADE_BLAST_PROGRAM_KEY,
      GRENADE_SHRAPNEL_PROGRAM_KEY,
    ]);
    expect(new Set([...keys, FROZEN_TINT_PROGRAM_KEY]).size).toBe(8);

    const meshes = [
      sys.fireballMesh,
      sys.emberMesh,
      sys.lightningMesh,
      sys.frostNovaMesh,
      sys.frostShardMesh,
      sys.grenadeBlastMesh,
      sys.shrapnelMesh,
    ];
    for (const mesh of meshes) {
      expect(mesh.count).toBe(0);
      expect(mesh.frustumCulled).toBe(false);
    }
    expect(sys.group.children.length).toBe(7);
  });

  it('includes required uniforms and instanced attributes across all GLSL shader pairs', () => {
    const pairs: readonly (readonly [string, string, string])[] = [
      [FIREBALL_VERTEX_SHADER, FIREBALL_FRAGMENT_SHADER, 'aFireState'],
      [EMBER_VERTEX_SHADER, EMBER_FRAGMENT_SHADER, 'aEmberState'],
      [CHAIN_LIGHTNING_VERTEX_SHADER, CHAIN_LIGHTNING_FRAGMENT_SHADER, 'aArcStart'],
      [FROST_NOVA_VERTEX_SHADER, FROST_NOVA_FRAGMENT_SHADER, 'aNovaState'],
      [FROST_SHARD_VERTEX_SHADER, FROST_SHARD_FRAGMENT_SHADER, 'aShardState'],
      [GRENADE_BLAST_VERTEX_SHADER, GRENADE_BLAST_FRAGMENT_SHADER, 'aBlastState'],
      [GRENADE_SHRAPNEL_VERTEX_SHADER, GRENADE_SHRAPNEL_FRAGMENT_SHADER, 'aShrapnelState'],
    ];
    for (const [vs, fs, attr] of pairs) {
      expect(vs).toContain('void main()');
      expect(vs).toContain('gl_Position');
      expect(vs).toContain(attr);
      expect(fs).toContain('void main()');
      expect(fs).toContain('gl_FragColor');
    }
    expect(CHAIN_LIGHTNING_VERTEX_SHADER).toContain('aArcEnd');
    expect(CHAIN_LIGHTNING_VERTEX_SHADER).toContain('aArcState');
  });

  it('syncs palm/flight fireballs, trails embers, and expires fireball explosions cleanly', () => {
    const sys = makeSystem();
    sys.syncFireballOrb(1, [0.1, 0.25, -0.2], 0.025, 0.6, true);
    sys.syncFireballOrb(1, [0.12, 0.26, -0.18], 0.025, 1.0, true);
    sys.update(1 / 72);

    expect(sys.getActiveCounts().fireballs).toBe(1);
    expect(sys.fireballMesh.count).toBe(1);
    expect(sys.getActiveCounts().embers).toBe(2);
    expect(sys.emberMesh.count).toBe(2);

    sys.clearFireballOrb(1);
    sys.spawnFireballExplosion([0.2, 0.05, -0.3], 0.14);
    sys.update(1 / 72);

    expect(sys.getActiveCounts().fireballs).toBe(1);
    expect(sys.getActiveCounts().embers).toBeGreaterThan(2);

    // Wait past detonation + max ember lifetime
    stepFrames(sys, Math.max(FIREBALL_DETONATION_DURATION_SEC, EMBER_LIFETIME_SEC * 1.4) + 0.1);
    expect(sys.getActiveCounts().fireballs).toBe(0);
    expect(sys.getActiveCounts().embers).toBe(0);
    expect(sys.fireballMesh.count).toBe(0);
    expect(sys.emberMesh.count).toBe(0);
  });

  it('spawns paired primary and secondary chain lightning ribbons across multi-target hops', () => {
    const sys = makeSystem();
    sys.spawnChainLightning([
      [0, 0.2, 0.3],
      [0.1, 0.1, 0.0],
      [-0.12, 0.1, -0.15],
      [0.2, 0.12, -0.25],
      [0.05, 0.09, -0.4],
    ]);
    sys.update(1 / 72);

    // 4 hops x 2 ribbons (primary bolt + secondary fork filament)
    expect(sys.getActiveCounts().lightningArcs).toBe(8);
    expect(sys.lightningMesh.count).toBe(8);

    const startAttr = sys.lightningMesh.geometry.getAttribute(
      'aArcStart',
    ) as THREE.InstancedBufferAttribute;
    const endAttr = sys.lightningMesh.geometry.getAttribute(
      'aArcEnd',
    ) as THREE.InstancedBufferAttribute;
    expect(startAttr.getX(0)).toBeCloseTo(0, 5);
    expect(startAttr.getY(0)).toBeCloseTo(0.2, 5);
    expect(endAttr.getX(0)).toBeCloseTo(0.1, 5);

    stepFrames(sys, LIGHTNING_ARC_DURATION_SEC * 1.25 + 0.05);
    expect(sys.getActiveCounts().lightningArcs).toBe(0);
    expect(sys.lightningMesh.count).toBe(0);
  });

  it('spawns Frost Nova expanding rings and frozen shatter chunks within pool ceilings', () => {
    const sys = makeSystem();
    sys.spawnFrostNova([0, 0, 0], 0.35);
    sys.spawnFrostShatter([0.15, 0.06, -0.1], 8, 2.4);
    sys.update(1 / 72);

    expect(sys.getActiveCounts().frostNovas).toBe(1);
    expect(sys.getActiveCounts().frostShards).toBe(24); // 16 nova spikes + 8 shatter chunks
    expect(sys.frostNovaMesh.count).toBe(1);
    expect(sys.frostShardMesh.count).toBe(24);

    stepFrames(sys, Math.max(FROST_NOVA_DURATION_SEC, FROST_SHARD_LIFETIME_SEC * 1.3) + 0.1);
    expect(sys.getActiveCounts().frostNovas).toBe(0);
    expect(sys.getActiveCounts().frostShards).toBe(0);
  });

  it('spawns grenade blast dome and velocity-aligned shrapnel streaks that settle to zero', () => {
    const sys = makeSystem();
    sys.spawnGrenadeBlast([0.05, 0.02, -0.15], 0.28);
    sys.update(1 / 72);

    expect(sys.getActiveCounts().grenadeBlasts).toBe(1);
    expect(sys.getActiveCounts().shrapnelStreaks).toBe(24);
    expect(sys.grenadeBlastMesh.count).toBe(1);
    expect(sys.shrapnelMesh.count).toBe(24);

    stepFrames(sys, Math.max(GRENADE_BLAST_DURATION_SEC, SHRAPNEL_LIFETIME_SEC * 1.4) + 0.1);
    expect(sys.getActiveCounts().grenadeBlasts).toBe(0);
    expect(sys.getActiveCounts().shrapnelStreaks).toBe(0);
  });

  it('caps all pools cleanly under heavy concurrent spam and resets to zero', () => {
    const sys = makeSystem();
    for (let i = 0; i < 40; i += 1) {
      sys.spawnFireballExplosion([i * 0.01, 0.05, 0], 0.14);
      sys.spawnChainLightning([
        [0, 0.2, 0],
        [0.2, 0.1, -0.2],
      ]);
      sys.spawnFrostNova([0, 0, 0], 0.35);
      sys.spawnFrostShatter([0, 0.05, 0], 8, 2.4);
      sys.spawnGrenadeBlast([0, 0.02, 0], 0.28);
    }
    sys.update(1 / 72);
    const c = sys.getActiveCounts();
    expect(c.fireballs).toBeLessThanOrEqual(DEFAULT_MAX_FIREBALLS);
    expect(c.embers).toBeLessThanOrEqual(DEFAULT_MAX_EMBERS);
    expect(c.lightningArcs).toBeLessThanOrEqual(DEFAULT_MAX_LIGHTNING_ARCS);
    expect(c.frostNovas).toBeLessThanOrEqual(DEFAULT_MAX_FROST_NOVAS);
    expect(c.frostShards).toBeLessThanOrEqual(DEFAULT_MAX_FROST_SHARDS);
    expect(c.grenadeBlasts).toBeLessThanOrEqual(DEFAULT_MAX_GRENADE_BLASTS);
    expect(c.shrapnelStreaks).toBeLessThanOrEqual(DEFAULT_MAX_SHRAPNEL_STREAKS);

    sys.reset();
    expect(sys.getActiveCounts()).toEqual({
      fireballs: 0,
      embers: 0,
      lightningArcs: 0,
      frostNovas: 0,
      frostShards: 0,
      grenadeBlasts: 0,
      shrapnelStreaks: 0,
    });
  });

  it('performs zero heap or buffer allocations inside update(dt)', () => {
    const sys = makeSystem();
    sys.syncFireballOrb(7, [0, 0.2, 0], 0.025, 0.9, true);
    sys.spawnFireballExplosion([0.1, 0.05, -0.1], 0.14);
    sys.spawnChainLightning([
      [0, 0.2, 0.2],
      [0.2, 0.1, -0.1],
      [-0.1, 0.1, -0.25],
    ]);
    sys.spawnFrostNova([0, 0, 0], 0.35);
    sys.spawnFrostShatter([0.1, 0.06, 0], 8, 2.4);
    sys.spawnGrenadeBlast([-0.1, 0.02, 0.1], 0.28);

    // Warm up one tick and capture every GPU attribute buffer + counts snapshot identity
    sys.update(1 / 72);
    const countsRef = sys.getActiveCounts();
    const fireMatBuf = sys.fireballMesh.instanceMatrix.array;
    const emberMatBuf = sys.emberMesh.instanceMatrix.array;
    const arcStartBuf = sys.lightningMesh.geometry.getAttribute('aArcStart').array;
    const novaBuf = sys.frostNovaMesh.geometry.getAttribute('aNovaState').array;
    const shardBuf = sys.frostShardMesh.geometry.getAttribute('aShardState').array;
    const blastBuf = sys.grenadeBlastMesh.geometry.getAttribute('aBlastState').array;
    const shrapnelBuf = sys.shrapnelMesh.geometry.getAttribute('aShrapnelState').array;

    for (let i = 0; i < 60; i += 1) {
      sys.update(1 / 72);
    }

    expect(sys.getActiveCounts()).toBe(countsRef);
    expect(sys.fireballMesh.instanceMatrix.array).toBe(fireMatBuf);
    expect(sys.emberMesh.instanceMatrix.array).toBe(emberMatBuf);
    expect(sys.lightningMesh.geometry.getAttribute('aArcStart').array).toBe(arcStartBuf);
    expect(sys.frostNovaMesh.geometry.getAttribute('aNovaState').array).toBe(novaBuf);
    expect(sys.frostShardMesh.geometry.getAttribute('aShardState').array).toBe(shardBuf);
    expect(sys.grenadeBlastMesh.geometry.getAttribute('aBlastState').array).toBe(blastBuf);
    expect(sys.shrapnelMesh.geometry.getAttribute('aShrapnelState').array).toBe(shrapnelBuf);

    // Verify the update(dt) implementation itself contains zero `new ` allocations
    const src = readFileSync(
      resolve(import.meta.dirname, '../src/render/magic-shaders.ts'),
      'utf8',
    );
    const startIdx = src.indexOf('function update(dt: number): void {');
    const endIdx = src.indexOf('function reset(): void {', startIdx);
    expect(startIdx).toBeGreaterThan(0);
    expect(endIdx).toBeGreaterThan(startIdx);
    const updateBody = src.slice(startIdx, endIdx);
    expect(updateBody).not.toMatch(/\bnew\s+/);
  });

  it('updates frozen enemy tint uniforms monotonically and patches PBR materials via onBeforeCompile', () => {
    const uniforms = createFrozenEnemyTintUniforms();
    expect(uniforms.uFrostAmount.value).toBe(0);

    // Full freeze hold
    expect(setFrozenTintState(uniforms, 3.0, 3.5, 1.0)).toBe(1);
    expect(uniforms.uFrostAmount.value).toBe(1);

    // Near-thaw fade window (< 0.45 s)
    const thawing = setFrozenTintState(uniforms, 0.2, 3.5, 4.3);
    expect(thawing).toBeGreaterThan(0);
    expect(thawing).toBeLessThan(1);

    // Expired / thawed
    expect(setFrozenTintState(uniforms, 0, 3.5, 4.5)).toBe(0);
    expect(uniforms.uFrostAmount.value).toBe(0);

    const mat = new THREE.MeshStandardMaterial({ color: 0x5b9442 });
    patchMaterialWithFrostTint(mat, uniforms);
    expect(mat.customProgramCacheKey()).toContain(FROZEN_TINT_PROGRAM_KEY);

    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <worldpos_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <dithering_fragment>\n}',
    };
    mat.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(mockShader.uniforms.uFrostAmount).toBe(uniforms.uFrostAmount);
    expect(mockShader.uniforms.uFrostColor).toBe(uniforms.uFrostColor);
    expect(mockShader.vertexShader).toContain('vFrostWorldPos');
    expect(mockShader.fragmentShader).toContain('uFrostAmount');
    mat.dispose();
  });
});
