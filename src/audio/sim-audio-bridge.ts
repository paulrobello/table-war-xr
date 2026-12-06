import type { SimEvent } from '../sim/combat-engine.ts';
import type { WeaponCombatEvent } from '../weapons/types.ts';
import {
  resolveMusicLayerForWave,
  type SfxCueId,
  type SpatialAudioEngine,
  type SpatialVec3,
} from './spatial-audio.ts';

export type ArenaToWorldPoint = (x: number, y: number, z: number) => SpatialVec3;

/** Resolves a defense segment's arena-local center so splinter/repair cues play at the wall. */
export type SegmentCenterResolver = (
  segmentId: string,
) => { readonly x: number; readonly z: number } | null | undefined;

export interface SimAudioBridgeOptions {
  readonly toWorldPoint?: ArenaToWorldPoint;
  readonly resolveSegmentCenter?: SegmentCenterResolver;
  readonly keepLowHpRatio?: number;
  readonly keepAlarmCooldownSec?: number;
  readonly spawnVocalCooldownSec?: number;
  readonly splatMinSpeed?: number;
  readonly nowSec?: () => number;
}

export interface SimAudioBridge {
  handleSimEvents(events: readonly SimEvent[]): void;
  handleWeaponEvents(events: readonly WeaponCombatEvent[]): void;
  handleRagdollImpact(position: readonly [number, number, number], speed: number): void;
  handlePhaseChange(
    phase: 'launch' | 'place_base' | 'prep' | 'wave' | 'intermission' | 'game_over',
    waveNumber?: number,
    hasTrollBoss?: boolean,
  ): void;
  playUiConfirm(): void;
  playWarChestOpen(position?: readonly [number, number, number]): void;
  resetRunState(): void;
}

const DEFAULT_KEEP_LOW_HP_RATIO = 0.35;
const DEFAULT_KEEP_ALARM_COOLDOWN_SEC = 4.0;
const DEFAULT_SPAWN_VOCAL_COOLDOWN_SEC = 0.9;
const DEFAULT_SPLAT_MIN_SPEED = 1.8;

const IDENTITY_TO_WORLD: ArenaToWorldPoint = (x, y, z) => ({ x, y, z });

function archetypeVocalCue(archetype: string): SfxCueId {
  switch (archetype) {
    case 'orc_marauder':
      return 'orc-roar';
    case 'skeleton_sapper':
      return 'skeleton-rattle-fuse';
    case 'troll_brute':
      return 'troll-bellow-stomp';
    default:
      return 'goblin-vocal';
  }
}

/**
 * Pure event-to-audio adapter mapping simulation events, weapon combat events, and ragdoll
 * impacts into spatialized 3D SFX cues and adaptive 2.0 s Suno music layer transitions.
 */
export function createSimAudioBridge(
  audio: SpatialAudioEngine,
  options: SimAudioBridgeOptions = {},
): SimAudioBridge {
  const toWorld = options.toWorldPoint ?? IDENTITY_TO_WORLD;
  const resolveSegmentCenter = options.resolveSegmentCenter;
  const keepLowHpRatio = options.keepLowHpRatio ?? DEFAULT_KEEP_LOW_HP_RATIO;
  const keepAlarmCooldownSec = options.keepAlarmCooldownSec ?? DEFAULT_KEEP_ALARM_COOLDOWN_SEC;
  const spawnVocalCooldownSec = options.spawnVocalCooldownSec ?? DEFAULT_SPAWN_VOCAL_COOLDOWN_SEC;
  const splatMinSpeed = options.splatMinSpeed ?? DEFAULT_SPLAT_MIN_SPEED;
  const nowSec = options.nowSec ?? (() => performance.now() / 1000);

  let severToggle = 0;
  let bloodToggle = 0;
  let lastKeepAlarmSec = -Infinity;
  let lastSpawnVocalSec = -Infinity;

  function worldFromTuple(pos: readonly [number, number, number]): SpatialVec3 {
    return toWorld(pos[0], pos[1], pos[2]);
  }

  function segmentWorldPoint(segmentId: string): SpatialVec3 {
    const center = resolveSegmentCenter?.(segmentId);
    return center ? toWorld(center.x, 0.08, center.z) : toWorld(0, 0.08, 0);
  }

  function handleSimEvents(events: readonly SimEvent[]): void {
    const t = nowSec();
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      switch (ev.type) {
        case 'wave_started': {
          audio.playSfx('wave-horn');
          audio.setMusicLayer(resolveMusicLayerForWave('wave', ev.waveNumber, ev.isBossWave));
          break;
        }
        case 'wave_completed': {
          audio.playStinger('keep-holds');
          audio.setMusicLayer('tavern-war-room');
          break;
        }
        case 'enemy_spawned': {
          const pos = toWorld(ev.x, ev.y, ev.z);
          if (ev.channel === 'portal') {
            audio.playSfx('rift-portal-tear', { position: pos, gain: 0.85 });
          }
          if (ev.archetype === 'troll_brute' || t - lastSpawnVocalSec >= spawnVocalCooldownSec) {
            lastSpawnVocalSec = t;
            audio.playSfx(archetypeVocalCue(ev.archetype), { position: pos, gain: 0.8 });
          }
          break;
        }
        case 'enemy_dismembered': {
          const pos = toWorld(ev.x, ev.y + 0.08, ev.z);
          const severCue: SfxCueId = severToggle % 2 === 0 ? 'limb-sever-01' : 'limb-sever-02';
          severToggle += 1;
          audio.playSfx(severCue, { position: pos });
          const bloodCue: SfxCueId = bloodToggle % 2 === 0 ? 'blood-splat-01' : 'blood-splat-02';
          bloodToggle += 1;
          audio.playSfx(bloodCue, { position: pos, gain: 0.9 });
          break;
        }
        case 'enemy_killed': {
          const pos = toWorld(ev.x, ev.y + 0.05, ev.z);
          const bloodCue: SfxCueId = bloodToggle % 2 === 0 ? 'blood-splat-01' : 'blood-splat-02';
          bloodToggle += 1;
          audio.playSfx(bloodCue, { position: pos, gain: 0.8 });
          if (ev.goldAwarded > 0) {
            audio.playSfx('gold-coin-clink', { gain: 0.65 });
          }
          break;
        }
        case 'sapper_exploded': {
          audio.playSfx('sapper-explosion', { position: toWorld(ev.x, ev.y + 0.06, ev.z) });
          break;
        }
        case 'keep_damaged': {
          audio.playSfx('keep-stone-impact', { position: toWorld(0, 0.16, 0) });
          const ratio = ev.keepMaxHp > 0 ? ev.keepHp / ev.keepMaxHp : 0;
          if (
            ev.keepHp > 0 &&
            ratio <= keepLowHpRatio &&
            t - lastKeepAlarmSec >= keepAlarmCooldownSec
          ) {
            lastKeepAlarmSec = t;
            audio.playSfx('keep-alarm-horn');
          }
          break;
        }
        case 'defense_event': {
          const def = ev.event;
          switch (def.type) {
            case 'segment_damaged': {
              audio.playSfx('wood-fence-splinter', {
                position: segmentWorldPoint(def.segmentId),
                gain: 0.85,
              });
              break;
            }
            case 'segment_breached': {
              audio.playSfx('wood-wall-breach', { position: toWorld(def.x, 0.08, def.z) });
              break;
            }
            case 'segment_placed': {
              audio.playSfx('wall-repair-hammer', {
                position: toWorld(def.segment.centerX, 0.08, def.segment.centerZ),
                gain: 0.85,
              });
              break;
            }
            case 'segment_repaired':
            case 'segment_rebuilt': {
              audio.playSfx('wall-repair-hammer', { position: segmentWorldPoint(def.segmentId) });
              break;
            }
          }
          break;
        }
        case 'weapon_unlocked': {
          audio.playSfx('war-chest-open');
          if (ev.goldSpent > 0) {
            audio.playSfx('gold-coin-clink', { gain: 0.8 });
          }
          break;
        }
        case 'game_over': {
          audio.setMusicLayer(null, { fadeSeconds: 1.5 });
          audio.playStinger('the-keep-has-fallen');
          break;
        }
        case 'enemy_damaged':
          break;
      }
    }
  }

  function handleWeaponEvents(events: readonly WeaponCombatEvent[]): void {
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      switch (ev.type) {
        case 'grab_start': {
          audio.playSfx('hand-grab');
          break;
        }
        case 'grab_release': {
          const speed = Math.hypot(ev.throwVelocity[0], ev.throwVelocity[1], ev.throwVelocity[2]);
          if (speed >= 0.8) {
            audio.playSfx('hand-throw-whoosh', { gain: Math.min(1, 0.65 + speed * 0.1) });
          }
          break;
        }
        case 'fist_smash_impact': {
          audio.playSfx('fist-smash-crunch', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'impale_start': {
          audio.playSfx('spear-thrust-impale', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'spear_throw': {
          audio.playSfx('spear-throw-whoosh', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'spear_recall': {
          audio.playSfx('spear-recall-chime', { position: worldFromTuple(ev.fromPosition) });
          break;
        }
        case 'bow_nock': {
          audio.playSfx('bow-draw-creak', { gain: 0.75 });
          break;
        }
        case 'arrow_release': {
          audio.playSfx('bow-twang-release', {
            position: worldFromTuple(ev.origin),
            playbackRate: 0.92 + Math.min(1, Math.max(0, ev.drawTension)) * 0.16,
          });
          break;
        }
        case 'arrow_stick': {
          audio.playSfx('arrow-impact', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'handgun_fire': {
          audio.playSfx('handgun-shot', { position: worldFromTuple(ev.origin) });
          break;
        }
        case 'handgun_reload_start': {
          audio.playSfx('handgun-reload');
          break;
        }
        case 'hit':
        case 'grab_hold':
        case 'impale_hold':
        case 'impale_launch':
        case 'shell_eject':
        case 'handgun_reload_complete':
        case 'commit_defense_polyline':
        case 'repair_segment':
        case 'rebuild_segment':
        case 'haptic':
          break;
      }
    }
  }

  function handleRagdollImpact(position: readonly [number, number, number], speed: number): void {
    if (!Number.isFinite(speed) || speed < splatMinSpeed) return;
    const gain = Math.min(1, 0.5 + (speed - splatMinSpeed) * 0.15);
    audio.playSfx('enemy-splat', { position: worldFromTuple(position), gain });
  }

  function handlePhaseChange(
    phase: 'launch' | 'place_base' | 'prep' | 'wave' | 'intermission' | 'game_over',
    waveNumber = 1,
    hasTrollBoss = false,
  ): void {
    audio.setMusicLayer(resolveMusicLayerForWave(phase, waveNumber, hasTrollBoss));
  }

  return {
    handleSimEvents,
    handleWeaponEvents,
    handleRagdollImpact,
    handlePhaseChange,
    playUiConfirm: () => {
      audio.playSfx('ui-radial-confirm');
    },
    playWarChestOpen: (position) => {
      audio.playSfx('war-chest-open', position ? { position: worldFromTuple(position) } : {});
    },
    resetRunState: () => {
      severToggle = 0;
      bloodToggle = 0;
      lastKeepAlarmSec = -Infinity;
      lastSpawnVocalSec = -Infinity;
    },
  };
}
