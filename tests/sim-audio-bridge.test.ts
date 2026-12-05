import { describe, expect, it } from 'vitest';
import { createSimAudioBridge } from '../src/audio/sim-audio-bridge.ts';
import type {
  MusicLayerId,
  MusicStingerId,
  PlaySfxOptions,
  SfxCueId,
  SpatialAudioEngine,
} from '../src/audio/spatial-audio.ts';
import type { SimEvent } from '../src/sim/combat-engine.ts';
import type { WeaponCombatEvent } from '../src/weapons/types.ts';

interface RecordedCall {
  readonly kind: 'sfx' | 'music' | 'stinger';
  readonly id: string | null;
  readonly options?: PlaySfxOptions;
}

function makeSpyAudio(): { readonly engine: SpatialAudioEngine; readonly calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const engine = {
    playSfx(cueId: SfxCueId, options?: PlaySfxOptions) {
      calls.push({ kind: 'sfx', id: cueId, options });
      return null;
    },
    setMusicLayer(layerId: MusicLayerId | null) {
      calls.push({ kind: 'music', id: layerId });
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
    playStinger(stingerId: MusicStingerId) {
      calls.push({ kind: 'stinger', id: stingerId });
      return true;
    },
  } as unknown as SpatialAudioEngine;
  return { engine, calls };
}

describe('P4-T6 Sim-to-Audio Event Bridge', () => {
  it('routes wave, dismemberment, sapper, wall breach, low-HP alarm cooldown, and game_over events', () => {
    let clockSec = 10;
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine, {
      toWorldPoint: (x, y, z) => ({ x: x + 1, y: y + 0.8, z: z - 0.5 }),
      nowSec: () => clockSec,
    });

    const events: SimEvent[] = [
      { type: 'wave_started', waveNumber: 5, isBossWave: false, earlyBonusGold: 0 },
      {
        type: 'enemy_spawned',
        enemyId: 'e1',
        archetype: 'orc_marauder',
        channel: 'portal',
        x: 0.4,
        y: 0,
        z: -0.3,
      },
      {
        type: 'enemy_dismembered',
        enemyId: 'e1',
        zone: 'head',
        x: 0.2,
        y: 0,
        z: -0.1,
        impulse: [0, 1, 0],
      },
      {
        type: 'sapper_exploded',
        enemyId: 'e2',
        x: -0.2,
        y: 0,
        z: 0.1,
        radiusMeters: 0.25,
        damagedSegmentIds: ['s1'],
        damagedEnemyIds: [],
        playerThrown: false,
      },
      {
        type: 'defense_event',
        event: { type: 'segment_breached', segmentId: 's1', x: -0.2, z: 0.1 },
      },
      {
        type: 'keep_damaged',
        damage: 25,
        keepHp: 30,
        keepMaxHp: 100,
        sourceEnemyId: 'e1',
      },
      {
        type: 'keep_damaged',
        damage: 5,
        keepHp: 25,
        keepMaxHp: 100,
        sourceEnemyId: 'e1',
      },
      {
        type: 'game_over',
        waveReached: 5,
        score: 1200,
        kills: 40,
        dismemberments: 12,
        metaSoulsEarned: 5,
      },
    ];

    bridge.handleSimEvents(events);

    expect(calls.map((c) => `${c.kind}:${c.id}`)).toEqual([
      'sfx:wave-horn',
      'music:breach-at-the-palisade',
      'sfx:rift-portal-tear',
      'sfx:orc-roar',
      'sfx:limb-sever-01',
      'sfx:blood-splat-01',
      'sfx:sapper-explosion',
      'sfx:wood-wall-breach',
      'sfx:keep-stone-impact',
      'sfx:keep-alarm-horn',
      'sfx:keep-stone-impact', // second keep_damaged within 4s cooldown suppresses repeat alarm
      'music:null',
      'stinger:the-keep-has-fallen',
    ]);

    // Verify arena->world coordinate transform applied to spatialized cues.
    const portalCall = calls.find((c) => c.id === 'rift-portal-tear');
    expect(portalCall?.options?.position).toEqual({ x: 1.4, y: 0.8, z: -0.8 });

    // After cooldown expires, low-HP alarm triggers again.
    clockSec += 5;
    bridge.handleSimEvents([
      { type: 'keep_damaged', damage: 5, keepHp: 20, keepMaxHp: 100, sourceEnemyId: 'e1' },
    ]);
    expect(calls.at(-1)?.id).toBe('keep-alarm-horn');
  });

  it('routes all MVP weapon events and ragdoll impact splats cleanly', () => {
    const { engine, calls } = makeSpyAudio();
    const bridge = createSimAudioBridge(engine);

    const weaponEvents: WeaponCombatEvent[] = [
      { type: 'grab_start', hand: 'right', enemyId: 'e1' },
      {
        type: 'grab_release',
        hand: 'right',
        enemyId: 'e1',
        throwVelocity: [2.5, 1.0, -2.0],
        angularVelocity: [0, 0, 0],
      },
      { type: 'fist_smash_impact', hand: 'left', position: [0.1, 0, 0.2], speed: 3.1 },
      {
        type: 'impale_start',
        hand: 'right',
        enemyId: 'e2',
        socketIndex: 0,
        position: [0, 0.05, 0],
      },
      { type: 'spear_throw', hand: 'right', position: [0, 0.2, 0], velocity: [0, 0, -5] },
      { type: 'spear_recall', hand: 'right', fromPosition: [0, 0.1, -1] },
      { type: 'bow_nock', bowHand: 'left', drawHand: 'right' },
      {
        type: 'arrow_release',
        arrowId: 1,
        bowHand: 'left',
        drawHand: 'right',
        origin: [0, 0.2, 0],
        velocity: [0, 0, -9],
        drawTension: 0.85,
      },
      {
        type: 'arrow_stick',
        arrowId: 1,
        targetKind: 'enemy',
        position: [0.1, 0.08, -0.4],
        direction: [0, 0, -1],
        durationSec: 4,
      },
      {
        type: 'handgun_fire',
        hand: 'right',
        origin: [0.1, 0.2, 0.1],
        direction: [0, 0, -1],
        remainingAmmo: 5,
        magazineSize: 6,
      },
      { type: 'handgun_reload_start', hand: 'right', quickReload: true, durationSec: 0.5 },
    ];

    bridge.handleWeaponEvents(weaponEvents);
    bridge.handleRagdollImpact([0.2, 0, -0.2], 0.5); // below 1.8 m/s threshold -> ignored
    bridge.handleRagdollImpact([0.2, 0, -0.2], 3.4); // above threshold -> enemy-splat

    expect(calls.map((c) => c.id)).toEqual([
      'hand-grab',
      'hand-throw-whoosh',
      'fist-smash-crunch',
      'spear-thrust-impale',
      'spear-throw-whoosh',
      'spear-recall-chime',
      'bow-draw-creak',
      'bow-twang-release',
      'arrow-impact',
      'handgun-shot',
      'handgun-reload',
      'enemy-splat',
    ]);
  });
});
