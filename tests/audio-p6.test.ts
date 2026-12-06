import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSimAudioBridge } from '../src/audio/sim-audio-bridge.ts';
import {
  ALL_SFX_CUE_TABLE,
  type AnySfxCueId,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  createSpatialAudioEngine,
  type GainNodeLike,
  type MusicLayerId,
  P6_SFX_CUE_IDS,
  P6_SFX_CUE_TABLE,
  type PannerNodeLike,
  type PlaySfxOptions,
  SFX_CUE_IDS,
  SFX_CUE_TABLE,
  type SpatialAudioEngine,
  VOICE_CLASS_CAPS,
} from '../src/audio/spatial-audio.ts';
import type { SimEvent } from '../src/sim/combat-engine.ts';
import type { DefenseSegment } from '../src/sim/defense-store.ts';
import type { DarkMagicEvent } from '../src/weapons/dark-magic.ts';
import type { WeaponCombatEvent } from '../src/weapons/types.ts';

interface SfxCall {
  readonly id: AnySfxCueId;
  readonly options?: PlaySfxOptions;
}

function makeSpyAudio(): { readonly engine: SpatialAudioEngine; readonly calls: SfxCall[] } {
  const calls: SfxCall[] = [];
  const engine = {
    playSfx(cueId: AnySfxCueId, options?: PlaySfxOptions) {
      calls.push({ id: cueId, options });
      return null;
    },
    setMusicLayer(layerId: MusicLayerId | null) {
      return {
        currentLayer: layerId,
        targetLayer: layerId,
        crossfading: false,
        fadeSeconds: 2,
        transitionStartedAt: 0,
        transitionEndsAt: 0,
        silentFallback: false,
      };
    },
    playStinger() {
      return true;
    },
  } as unknown as SpatialAudioEngine;
  return { engine, calls };
}

const SHIFT = (x: number, y: number, z: number) => ({ x: x + 1, y: y + 0.8, z: z - 0.5 });

function makeSegment(id: string, defenseId: DefenseSegment['defenseId']): DefenseSegment {
  return {
    id,
    defenseId,
    startX: 0,
    startZ: 0,
    endX: 0.1,
    endZ: 0,
    centerX: 0.05,
    centerZ: 0,
    yawRadians: 0,
    widthMeters: 0.1,
    heightMeters: 0.05,
    thicknessMeters: 0.01,
    hp: 100,
    maxHp: 100,
    state: 'intact',
  } as DefenseSegment;
}

function damaged(segmentId: string): SimEvent {
  return {
    type: 'defense_event',
    event: {
      type: 'segment_damaged',
      segmentId,
      damage: 5,
      hp: 50,
      maxHp: 100,
      state: 'splintered',
    },
  };
}

function breached(segmentId: string): SimEvent {
  return { type: 'defense_event', event: { type: 'segment_breached', segmentId, x: 0.2, z: 0.3 } };
}

const P3: readonly [number, number, number] = [0.1, 0.2, 0.3];

function weaponEvents(): WeaponCombatEvent[] {
  return [
    {
      type: 'machine_gun_fire',
      hand: 'right',
      origin: P3,
      direction: [0, 0, -1],
      tracerSlot: 0,
      remainingAmmo: 10,
      magazineSize: 60,
      heat: 0.2,
    },
    { type: 'machine_gun_overheat', hand: 'right', vented: false },
    {
      type: 'p6_reload_start',
      hand: 'right',
      weaponId: 'machine_gun',
      method: 'auto',
      durationSec: 2,
    },
    { type: 'p6_reload_start', hand: 'left', weaponId: 'shotgun', method: 'pump', durationSec: 1 },
    {
      type: 'blade_swing',
      hand: 'right',
      weaponId: 'sword',
      tipPosition: P3,
      speed: 3,
      edgeAligned: true,
    },
    {
      type: 'shotgun_blast',
      hand: 'left',
      origin: P3,
      direction: [0, 0, -1],
      pelletCount: 8,
      remainingAmmo: 1,
      magazineSize: 2,
    },
    { type: 'grenade_ignite', hand: 'left', position: P3, fuseSec: 3, mode: 'fuse' },
    { type: 'grenade_throw', hand: 'left', position: P3, velocity: [0, 1, -2] },
    {
      type: 'grenade_detonate',
      hand: 'left',
      position: P3,
      radiusMeters: 0.2,
      trigger: 'fuse',
      enemiesCaught: 2,
    },
  ];
}

function bladeHit(
  weaponId: 'sword' | 'battle_axe' | 'handgun',
  zone: 'head' | 'torso',
): WeaponCombatEvent {
  return {
    type: 'hit',
    hand: 'right',
    weaponId,
    enemyId: 'e1',
    zone,
    damage: 20,
    impulse: [0, 0, 0],
    hitPosition: P3,
    isCrit: false,
  };
}

function darkMagicEvents(): DarkMagicEvent[] {
  return [
    { type: 'spell_charge_start', spell: 'fireball', hand: 'right' },
    {
      type: 'fireball_launch',
      projectileId: 1,
      hand: 'right',
      origin: P3,
      velocity: [0, 0, -1],
    },
    { type: 'fireball_explode', projectileId: 1, position: P3, radius: 0.1 },
    { type: 'chain_lightning', hand: 'right', origin: P3, targetIds: ['e1', 'e2'] },
    {
      type: 'frost_nova',
      hand: 'left',
      position: P3,
      radius: 0.2,
      frozenIds: ['e1'],
      durationSec: 3,
    },
    {
      type: 'enemy_shatter',
      enemyId: 'e1',
      source: 'fist',
      damage: 40,
      position: P3,
      chunkCount: 8,
      chunkSpeed: 2.4,
    },
    { type: 'enemy_thaw', enemyId: 'e2' },
  ] as DarkMagicEvent[];
}

function simP6Events(): SimEvent[] {
  return [
    damaged('stone'),
    breached('stone'),
    damaged('chain'),
    {
      type: 'trap_triggered',
      segmentId: 'spike',
      defenseId: 'spike_trap',
      enemyId: 'e1',
      chargesRemaining: 2,
      x: 0.1,
      z: 0.2,
    },
    {
      type: 'trap_triggered',
      segmentId: 'wire',
      defenseId: 'barbed_wire',
      enemyId: 'e2',
      chargesRemaining: 5,
      x: 0.3,
      z: 0.4,
    },
    {
      type: 'turret_fired',
      turretSegmentId: 'ballista',
      targetEnemyId: 'e3',
      x: 0.5,
      z: -0.1,
      targetX: 0.6,
      targetZ: 0.2,
      yawRadians: 0.4,
    },
  ];
}

const DEFENSE_BY_SEGMENT: Readonly<Record<string, string>> = {
  stone: 'stone_wall',
  chain: 'chain_link',
  wood: 'wooden_fence',
  spike: 'spike_trap',
  wire: 'barbed_wire',
  ballista: 'ballista_turret',
};

describe('P6-T6 SFX cue registry', () => {
  it('keeps the pinned 32 MVP cues and a disjoint 20-cue Phase 6 set', () => {
    expect(SFX_CUE_IDS).toHaveLength(32);
    expect(P6_SFX_CUE_IDS).toHaveLength(20);
    const mvp = new Set<string>(SFX_CUE_IDS);
    for (const id of P6_SFX_CUE_IDS) expect(mvp.has(id)).toBe(false);
    expect(new Set(P6_SFX_CUE_IDS).size).toBe(20);
    expect(Object.keys(SFX_CUE_TABLE)).toHaveLength(32);
    expect(Object.keys(ALL_SFX_CUE_TABLE)).toHaveLength(52);
  });

  it('assigns every Phase 6 cue an existing voice class and a positive priority', () => {
    for (const id of P6_SFX_CUE_IDS) {
      const meta = P6_SFX_CUE_TABLE[id];
      expect(meta.id).toBe(id);
      expect(VOICE_CLASS_CAPS[meta.voiceClass]).toBeGreaterThan(0);
      expect(meta.voiceClass).not.toBe('alarm');
      expect(meta.priority).toBeGreaterThan(0);
      expect(meta.loop).toBe(false);
      expect(ALL_SFX_CUE_TABLE[id]).toBe(meta);
    }
  });

  it('lists every Phase 6 cue in the promoted manifest with mp3 and ogg on disk', () => {
    const root = resolve(__dirname, '..');
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'public/assets/manifest.json'), 'utf8'),
    ) as { audio: { sfx: Record<string, { mp3: string; ogg: string }> } };
    for (const id of P6_SFX_CUE_IDS) {
      const entry = manifest.audio.sfx[id];
      expect(entry, id).toBeDefined();
      expect(entry?.mp3).toBe(`./assets/audio/sfx/${id}.mp3`);
      expect(entry?.ogg).toBe(`./assets/audio/sfx/${id}.ogg`);
      expect(existsSync(resolve(root, 'public/assets/audio/sfx', `${id}.mp3`)), id).toBe(true);
      expect(existsSync(resolve(root, 'public/assets/audio/sfx', `${id}.ogg`)), id).toBe(true);
    }
  });
});

class MockParam implements AudioParamLike {
  value = 1;
  setValueAtTime(): AudioParamLike {
    return this;
  }
  linearRampToValueAtTime(): AudioParamLike {
    return this;
  }
  setTargetAtTime(): AudioParamLike {
    return this;
  }
  setValueCurveAtTime(): AudioParamLike {
    return this;
  }
  cancelScheduledValues(): AudioParamLike {
    return this;
  }
}

class MockNode implements AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }
  disconnect(): void {}
}

class MockGain extends MockNode implements GainNodeLike {
  readonly gain = new MockParam();
}

class MockPanner extends MockNode implements PannerNodeLike {
  panningModel: PanningModelType = 'equalpower';
  distanceModel: DistanceModelType = 'inverse';
  refDistance = 1;
  maxDistance = 100;
  rolloffFactor = 1;
  readonly positionX = new MockParam();
  readonly positionY = new MockParam();
  readonly positionZ = new MockParam();
}

class MockSource extends MockNode implements AudioBufferSourceNodeLike {
  buffer: AudioBuffer | null = null;
  loop = false;
  readonly playbackRate = new MockParam();
  onended: (() => void) | null = null;
  start(): void {}
  stop(): void {}
}

function makeMockContext(): AudioContextLike & { currentTime: number } {
  return {
    state: 'running',
    currentTime: 0,
    destination: new MockNode(),
    listener: {},
    createGain: () => new MockGain(),
    createPanner: () => new MockPanner(),
    createBufferSource: () => new MockSource(),
    decodeAudioData: async () => ({ duration: 1 }) as AudioBuffer,
    resume: async () => {},
    close: async () => {},
  };
}

describe('P6-T6 spatial engine accepts Phase 6 cues', () => {
  it('loads a Phase 6 cue from ./assets/audio/sfx/<id>.<ext>', async () => {
    const urls: string[] = [];
    const engine = createSpatialAudioEngine({
      context: makeMockContext(),
      preferOpus: true,
      fetchImpl: (async (url: string) => {
        urls.push(url);
        return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
      }) as unknown as typeof fetch,
    });
    await expect(engine.loadCue('frost-nova-freeze-shatter')).resolves.toBe(true);
    expect(urls).toEqual(['./assets/audio/sfx/frost-nova-freeze-shatter.ogg']);
    expect(engine.hasBuffer('frost-nova-freeze-shatter')).toBe(true);
  });

  it('lets sustained machine-gun bursts steal only each other so overheat and reload still play', () => {
    const ctx = makeMockContext();
    const engine = createSpatialAudioEngine({ context: ctx });
    const buffer = { duration: 1.2 } as AudioBuffer;
    for (const id of ['mg-burst-chatter', 'mg-barrel-overheat-hiss', 'mg-belt-reload'] as const) {
      engine.setBuffer(id, buffer);
    }
    const cap = VOICE_CLASS_CAPS.weapon;
    for (let i = 0; i < cap + 2; i += 1) {
      ctx.currentTime = i * 0.18;
      expect(engine.playSfx('mg-burst-chatter', { position: { x: 0, y: 0, z: 0 } })).not.toBeNull();
    }
    expect(engine.getStats().activeByClass.weapon).toBe(cap);
    expect(engine.getStats().droppedByCap).toBe(0);

    const hiss = engine.playSfx('mg-barrel-overheat-hiss');
    const reload = engine.playSfx('mg-belt-reload');
    expect(hiss?.cueId).toBe('mg-barrel-overheat-hiss');
    expect(reload?.cueId).toBe('mg-belt-reload');
    expect(engine.getStats().activeByClass.weapon).toBe(cap);
    expect(engine.getStats().droppedByCap).toBe(0);
  });
});

describe('P6-T6 sim-audio bridge Phase 6 routing', () => {
  it('maps every Phase 6 weapon event to its cue at the arena-mapped position', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, { toWorldPoint: SHIFT, nowSec: () => 5 });
    bridge.handleWeaponEvents(weaponEvents());
    expect(calls.map((c) => c.id)).toEqual([
      'mg-burst-chatter',
      'mg-barrel-overheat-hiss',
      'mg-belt-reload',
      'blunderbuss-pump-reload',
      'blade-heavy-whoosh',
      'blunderbuss-boom',
      'grenade-ignite-hiss',
      'grenade-fuse-sizzle',
      'grenade-shrapnel-blast',
    ]);
    const burst = calls[0]?.options?.position;
    expect(burst?.x).toBeCloseTo(1.1);
    expect(burst?.y).toBeCloseTo(1.0);
    expect(burst?.z).toBeCloseTo(-0.2);
  });

  it('routes blade hits to cleave or head clang and keeps other weapon hits silent', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, { toWorldPoint: SHIFT });
    bridge.handleWeaponEvents([
      bladeHit('sword', 'torso'),
      bladeHit('battle_axe', 'head'),
      bladeHit('battle_axe', 'torso'),
      bladeHit('handgun', 'head'),
    ]);
    expect(calls.map((c) => c.id)).toEqual([
      'blade-cleave-sever',
      'blade-armor-clang',
      'blade-cleave-sever',
    ]);
    expect(calls[0]?.options?.position?.x).toBeCloseTo(1.1);
  });

  it('throttles machine-gun burst chatter to one trigger per 0.18 s of bridge time', () => {
    let clock = 10;
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, { nowSec: () => clock });
    const fire = weaponEvents().slice(0, 1);
    bridge.handleWeaponEvents([...fire, ...fire, ...fire]);
    expect(calls).toHaveLength(1);
    clock = 10.1;
    bridge.handleWeaponEvents(fire);
    expect(calls).toHaveLength(1);
    clock = 10.18;
    bridge.handleWeaponEvents(fire);
    expect(calls).toHaveLength(2);
    clock = 10.5;
    bridge.handleWeaponEvents(fire);
    expect(calls).toHaveLength(3);

    bridge.resetRunState();
    clock = 0;
    bridge.handleWeaponEvents(fire);
    expect(calls).toHaveLength(4);
  });

  it('honors a custom machine-gun burst interval', () => {
    let clock = 0;
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, {
      nowSec: () => clock,
      machineGunBurstIntervalSec: 0.5,
    });
    const fire = weaponEvents().slice(0, 1);
    bridge.handleWeaponEvents(fire);
    clock = 0.3;
    bridge.handleWeaponEvents(fire);
    clock = 0.5;
    bridge.handleWeaponEvents(fire);
    expect(calls).toHaveLength(2);
  });

  it('branches defense cues by defenseId and routes trap and turret events', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, {
      toWorldPoint: SHIFT,
      resolveSegmentCenter: (id) => {
        const defenseId = DEFENSE_BY_SEGMENT[id];
        return defenseId ? { x: 0.25, z: -0.1, defenseId } : null;
      },
    });
    bridge.handleSimEvents(simP6Events());
    expect(calls.map((c) => c.id)).toEqual([
      'stone-wall-impact',
      'stone-wall-crumble',
      'chainlink-rattle-snap',
      'spike-trap-impale',
      'barbed-wire-snare',
      'ballista-crank-fire',
    ]);
    expect(calls[0]?.options?.position?.x).toBeCloseTo(1.25);
    expect(calls[1]?.options?.position?.x).toBeCloseTo(1.2);
    expect(calls[1]?.options?.position?.z).toBeCloseTo(-0.2);
    expect(calls[5]?.options?.position?.x).toBeCloseTo(1.5);
    expect(calls[5]?.options?.position?.z).toBeCloseTo(-0.6);
  });

  it('keeps wood cues for wooden, unknown, and missing defense ids', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, {
      resolveSegmentCenter: (id) => {
        if (id === 'wood') return { x: 0, z: 0, defenseId: 'wooden_wall' };
        if (id === 'mystery') return { x: 0, z: 0, defenseId: 'toString' };
        if (id === 'legacy') return { x: 0, z: 0 };
        return null;
      },
    });
    bridge.handleSimEvents([
      damaged('wood'),
      breached('wood'),
      damaged('mystery'),
      damaged('legacy'),
      breached('unresolved'),
    ]);
    expect(calls.map((c) => c.id)).toEqual([
      'wood-fence-splinter',
      'wood-wall-breach',
      'wood-fence-splinter',
      'wood-fence-splinter',
      'wood-wall-breach',
    ]);
    expect(calls[0]?.options?.gain).toBe(0.85);
  });

  it('remembers a placed stone wall so a breach after store removal still crumbles', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, { resolveSegmentCenter: () => null });
    bridge.handleSimEvents([
      {
        type: 'defense_event',
        event: { type: 'segment_placed', segment: makeSegment('s1', 'stone_wall'), goldSpent: 30 },
      },
      breached('s1'),
    ]);
    expect(calls.map((c) => c.id)).toEqual(['wall-repair-hammer', 'stone-wall-crumble']);

    bridge.resetRunState();
    bridge.handleSimEvents([breached('s1')]);
    expect(calls[2]?.id).toBe('wood-wall-breach');
  });

  it('remembers a resolver-reported defense id for a later unresolvable breach', () => {
    const { engine, calls } = makeSpyAudio();
    let present = true;
    const bridge = createSimAudioBridge(engine, {
      resolveSegmentCenter: () => (present ? { x: 0, z: 0, defenseId: 'chain_link' } : null),
    });
    bridge.handleSimEvents([damaged('c1')]);
    present = false;
    bridge.handleSimEvents([breached('c1')]);
    expect(calls.map((c) => c.id)).toEqual(['chainlink-rattle-snap', 'chainlink-rattle-snap']);
  });

  it('maps dark-magic events through the arena-to-world transform', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, { toWorldPoint: SHIFT });
    bridge.handleDarkMagicEvents(darkMagicEvents());
    expect(calls.map((c) => c.id)).toEqual([
      'fireball-conjure-explode',
      'chain-lightning-crackle',
      'frost-nova-freeze-shatter',
      'frost-nova-freeze-shatter',
    ]);
    for (const call of calls) {
      expect(call.options?.position?.x).toBeCloseTo(1.1);
      expect(call.options?.position?.y).toBeCloseTo(1.0);
      expect(call.options?.position?.z).toBeCloseTo(-0.2);
    }
  });

  it('reaches every one of the 20 Phase 6 cues from some event', () => {
    const { engine, calls } = makeSpyAudio();
    let clock = 0;
    const bridge = createSimAudioBridge(engine, {
      nowSec: () => clock,
      resolveSegmentCenter: (id) => {
        const defenseId = DEFENSE_BY_SEGMENT[id];
        return defenseId ? { x: 0, z: 0, defenseId } : null;
      },
    });
    bridge.handleWeaponEvents(weaponEvents());
    clock = 1;
    bridge.handleWeaponEvents([bladeHit('sword', 'torso'), bladeHit('sword', 'head')]);
    bridge.handleSimEvents(simP6Events());
    bridge.handleDarkMagicEvents(darkMagicEvents());
    const reached = new Set(calls.map((c) => c.id));
    for (const id of P6_SFX_CUE_IDS) expect(reached.has(id), id).toBe(true);
  });
});
