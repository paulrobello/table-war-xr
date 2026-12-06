import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { createSimAudioBridge } from '../src/audio/sim-audio-bridge.ts';
import type { PlaySfxOptions, SfxCueId, SpatialAudioEngine } from '../src/audio/spatial-audio.ts';
import {
  COMBAT_FX_CATEGORIES,
  createCombatFxCounters,
  simEventFxCategory,
  weaponEventFxCategory,
} from '../src/render/combat-fx-categories.ts';
import {
  BLOOD_POOL_FADE_DURATION_SEC,
  BLOOD_POOL_GROW_DURATION_SEC,
  BLOOD_POOL_HOLD_DURATION_FULL_SEC,
  createGoreVfxSystem,
  DEFAULT_MAX_BLOOD_POOLS,
  type GoreVfxSystem,
} from '../src/render/gore-vfx.ts';
import type { SimEvent } from '../src/sim/combat-engine.ts';
import type { WeaponCombatEvent } from '../src/weapons/types.ts';

function seededRng(seed = 0x5eed): { next(): number } {
  let s = seed >>> 0;
  return {
    next(): number {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x100000000;
    },
  };
}

const systems: GoreVfxSystem[] = [];
function make(): GoreVfxSystem {
  const system = createGoreVfxSystem({ rng: seededRng() });
  systems.push(system);
  return system;
}

afterEach(() => {
  for (const system of systems.splice(0)) system.dispose();
});

describe('P4-T6 combat FX category map', () => {
  it('maps every sim/weapon event family onto exactly the 13 audio+VFX categories', () => {
    const sim: SimEvent[] = [
      { type: 'wave_started', waveNumber: 1, isBossWave: false, earlyBonusGold: 0 },
      {
        type: 'enemy_damaged',
        enemyId: 'e',
        zone: 'torso',
        damage: 1,
        hp: 1,
        weaponId: 'bare_hands',
        x: 0,
        y: 0,
        z: 0,
        impulse: [0, 0, 0],
      },
      {
        type: 'enemy_dismembered',
        enemyId: 'e',
        zone: 'head',
        x: 0,
        y: 0,
        z: 0,
        impulse: [0, 0, 0],
      },
      {
        type: 'sapper_exploded',
        enemyId: 's',
        x: 0,
        y: 0,
        z: 0,
        radiusMeters: 0.28,
        damagedSegmentIds: [],
        damagedEnemyIds: [],
        playerThrown: false,
      },
      { type: 'keep_damaged', damage: 1, keepHp: 1, keepMaxHp: 2, sourceEnemyId: 'e' },
      {
        type: 'defense_event',
        event: {
          type: 'segment_damaged',
          segmentId: 'seg',
          damage: 1,
          hp: 1,
          maxHp: 2,
          state: 'splintered',
        },
      },
      { type: 'defense_event', event: { type: 'segment_breached', segmentId: 'seg', x: 0, z: 0 } },
      {
        type: 'defense_event',
        event: {
          type: 'segment_repaired',
          segmentId: 'seg',
          hpRestored: 1,
          goldSpent: 1,
          state: 'intact',
        },
      },
      {
        type: 'game_over',
        waveReached: 1,
        score: 0,
        kills: 0,
        dismemberments: 0,
        metaSoulsEarned: 0,
      },
    ];
    const weapon: WeaponCombatEvent[] = [
      { type: 'grab_start', hand: 'right', enemyId: 'e' },
      {
        type: 'grab_release',
        hand: 'right',
        enemyId: 'e',
        throwVelocity: [0, 0, 0],
        angularVelocity: [0, 0, 0],
      },
      { type: 'fist_smash_impact', hand: 'right', position: [0, 0, 0], speed: 2 },
      {
        type: 'handgun_fire',
        hand: 'right',
        origin: [0, 0, 0],
        direction: [0, 0, -1],
        remainingAmmo: 7,
        magazineSize: 8,
      },
    ];
    const seen = new Set([...sim.map(simEventFxCategory), ...weapon.map(weaponEventFxCategory)]);
    expect([...seen].sort()).toEqual([...COMBAT_FX_CATEGORIES].sort());
    expect(Object.keys(createCombatFxCounters()).sort()).toEqual([...COMBAT_FX_CATEGORIES].sort());
  });
});

describe('P4-T6 gore-vfx integration additions', () => {
  it('counts pools retired by TTL fade-out and by cap eviction', () => {
    const vfx = make();
    for (let i = 0; i < DEFAULT_MAX_BLOOD_POOLS + 3; i += 1) {
      vfx.spawnBloodPool((i % 9) * 0.1, 0, Math.floor(i / 9) * 0.1, 0.05);
    }
    expect(vfx.totalPoolsSpawned()).toBe(DEFAULT_MAX_BLOOD_POOLS + 3);
    expect(vfx.totalPoolsExpired()).toBe(3);
    const ttl =
      BLOOD_POOL_GROW_DURATION_SEC +
      BLOOD_POOL_HOLD_DURATION_FULL_SEC +
      BLOOD_POOL_FADE_DURATION_SEC;
    for (let t = 0; t <= ttl + 0.2; t += 1 / 30) vfx.update(1 / 30);
    expect(vfx.getActiveCounts().pools).toBe(0);
    expect(vfx.totalPoolsExpired()).toBe(DEFAULT_MAX_BLOOD_POOLS + 3);
  });

  it('spawns rift-surge glow and wood/stone dust puffs inside the shared FX pools', () => {
    const vfx = make();
    expect(vfx.spawnWeaponEffect({ kind: 'rift_surge', origin: [0, 0.17, -0.4] })).toBe(2);
    expect(vfx.spawnDustPuff(0, 0.05, 0, 1, 'wood')).toBe(2);
    expect(vfx.spawnDustPuff(0, 0.05, 0, 1, 'stone')).toBe(2);
    const counts = vfx.getActiveCounts();
    expect(counts.glowFx).toBe(2);
    expect(counts.smokeFx).toBe(4);
    for (let i = 0; i < 90; i += 1) vfx.update(1 / 30);
    expect(vfx.getActiveCounts().total).toBe(0);
  });
});

describe('P4-T6 audio bridge segment positioning', () => {
  it('plays splinter and repair cues at the damaged segment center, not the arena origin', () => {
    const positions: Array<{ id: SfxCueId; position: PlaySfxOptions['position'] }> = [];
    const engine = {
      playSfx(id: SfxCueId, options?: PlaySfxOptions) {
        positions.push({ id, position: options?.position });
        return null;
      },
    } as unknown as SpatialAudioEngine;
    const bridge = createSimAudioBridge(engine, {
      toWorldPoint: (x, y, z) => new THREE.Vector3(x, y, z),
      resolveSegmentCenter: (id) => (id === 'seg-7' ? { x: 0.31, z: -0.22 } : null),
    });
    bridge.handleSimEvents([
      {
        type: 'defense_event',
        event: {
          type: 'segment_damaged',
          segmentId: 'seg-7',
          damage: 8,
          hp: 40,
          maxHp: 90,
          state: 'splintered',
        },
      },
      {
        type: 'defense_event',
        event: { type: 'segment_rebuilt', segmentId: 'seg-7', goldSpent: 15, state: 'intact' },
      },
      {
        type: 'defense_event',
        event: {
          type: 'segment_repaired',
          segmentId: 'missing',
          hpRestored: 5,
          goldSpent: 1,
          state: 'intact',
        },
      },
    ]);
    expect(positions.map((p) => p.id)).toEqual([
      'wood-fence-splinter',
      'wall-repair-hammer',
      'wall-repair-hammer',
    ]);
    expect(positions[0].position).toMatchObject({ x: 0.31, y: 0.08, z: -0.22 });
    expect(positions[1].position).toMatchObject({ x: 0.31, y: 0.08, z: -0.22 });
    expect(positions[2].position).toMatchObject({ x: 0, y: 0.08, z: 0 });
  });
});
