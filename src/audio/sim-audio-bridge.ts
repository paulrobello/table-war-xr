import type { SimEvent } from '../sim/combat-engine.ts';
import type { DarkMagicEvent } from '../weapons/dark-magic.ts';
import type { WeaponCombatEvent } from '../weapons/types.ts';
import {
  type AnySfxCueId,
  resolveMusicLayerForWave,
  type SfxCueId,
  type SpatialAudioEngine,
  type SpatialVec3,
} from './spatial-audio.ts';

export type ArenaToWorldPoint = (x: number, y: number, z: number) => SpatialVec3;

/**
 * Resolves a defense segment's arena-local center so splinter/repair cues play at the wall.
 * `defenseId` (optional) selects the material cue family; missing or unknown ids keep the MVP
 * wood cues.
 */
export type SegmentCenterResolver = (
  segmentId: string,
) => { readonly x: number; readonly z: number; readonly defenseId?: string } | null | undefined;

export interface SimAudioBridgeOptions {
  readonly toWorldPoint?: ArenaToWorldPoint;
  readonly resolveSegmentCenter?: SegmentCenterResolver;
  readonly keepLowHpRatio?: number;
  readonly keepAlarmCooldownSec?: number;
  readonly spawnVocalCooldownSec?: number;
  readonly splatMinSpeed?: number;
  /** Minimum bridge-clock gap between `mg-burst-chatter` triggers (the clip is a 1.2 s burst). */
  readonly machineGunBurstIntervalSec?: number;
  readonly nowSec?: () => number;
}

export interface SimAudioBridge {
  handleSimEvents(events: readonly SimEvent[]): void;
  handleWeaponEvents(events: readonly WeaponCombatEvent[]): void;
  handleDarkMagicEvents(events: readonly DarkMagicEvent[]): void;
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
export const DEFAULT_MACHINE_GUN_BURST_INTERVAL_SEC = 0.18;
const THROTTLE_EPSILON_SEC = 1e-3;

const IDENTITY_TO_WORLD: ArenaToWorldPoint = (x, y, z) => ({ x, y, z });

interface DefenseCueSet {
  readonly damaged: AnySfxCueId;
  readonly breached: AnySfxCueId;
  readonly damagedGain: number;
}

const WOOD_CUES: DefenseCueSet = {
  damaged: 'wood-fence-splinter',
  breached: 'wood-wall-breach',
  damagedGain: 0.85,
};

const DEFENSE_CUES: Readonly<Record<string, DefenseCueSet>> = Object.freeze({
  stone_wall: { damaged: 'stone-wall-impact', breached: 'stone-wall-crumble', damagedGain: 0.85 },
  chain_link: {
    damaged: 'chainlink-rattle-snap',
    breached: 'chainlink-rattle-snap',
    damagedGain: 0.7,
  },
  barbed_wire: { damaged: 'barbed-wire-snare', breached: 'barbed-wire-snare', damagedGain: 0.85 },
  spike_trap: {
    damaged: 'chainlink-rattle-snap',
    breached: 'chainlink-rattle-snap',
    damagedGain: 0.55,
  },
  ballista_turret: {
    damaged: 'wood-fence-splinter',
    breached: 'wood-wall-breach',
    damagedGain: 0.85,
  },
});

function defenseCues(defenseId: string | undefined): DefenseCueSet {
  return defenseId !== undefined && Object.hasOwn(DEFENSE_CUES, defenseId)
    ? (DEFENSE_CUES[defenseId] ?? WOOD_CUES)
    : WOOD_CUES;
}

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
  const machineGunBurstIntervalSec =
    options.machineGunBurstIntervalSec ?? DEFAULT_MACHINE_GUN_BURST_INTERVAL_SEC;
  const nowSec = options.nowSec ?? (() => performance.now() / 1000);

  let severToggle = 0;
  let bloodToggle = 0;
  let lastKeepAlarmSec = -Infinity;
  let lastSpawnVocalSec = -Infinity;
  let lastMachineGunBurstSec = -Infinity;
  // Breached segments may already be gone from the store when the event is routed, so remember
  // each segment's defense type from placement and earlier resolver hits.
  const segmentDefenseIds = new Map<string, string>();

  function worldFromTuple(pos: readonly [number, number, number]): SpatialVec3 {
    return toWorld(pos[0], pos[1], pos[2]);
  }

  function resolveSegment(segmentId: string): {
    readonly position: SpatialVec3;
    readonly cues: DefenseCueSet;
  } {
    const center = resolveSegmentCenter?.(segmentId);
    if (center?.defenseId !== undefined) segmentDefenseIds.set(segmentId, center.defenseId);
    return {
      position: center ? toWorld(center.x, 0.08, center.z) : toWorld(0, 0.08, 0),
      cues: defenseCues(segmentDefenseIds.get(segmentId)),
    };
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
              const seg = resolveSegment(def.segmentId);
              audio.playSfx(seg.cues.damaged, {
                position: seg.position,
                gain: seg.cues.damagedGain,
              });
              break;
            }
            case 'segment_breached': {
              const seg = resolveSegment(def.segmentId);
              audio.playSfx(seg.cues.breached, { position: toWorld(def.x, 0.08, def.z) });
              break;
            }
            case 'segment_placed': {
              segmentDefenseIds.set(def.segment.id, def.segment.defenseId);
              audio.playSfx('wall-repair-hammer', {
                position: toWorld(def.segment.centerX, 0.08, def.segment.centerZ),
                gain: 0.85,
              });
              break;
            }
            case 'segment_repaired':
            case 'segment_rebuilt': {
              audio.playSfx('wall-repair-hammer', {
                position: resolveSegment(def.segmentId).position,
              });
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
        case 'trap_triggered': {
          if (ev.defenseId === 'spike_trap' || ev.defenseId === 'barbed_wire') {
            audio.playSfx(
              ev.defenseId === 'spike_trap' ? 'spike-trap-impale' : 'barbed-wire-snare',
              {
                position: toWorld(ev.x, 0.04, ev.z),
              },
            );
          }
          break;
        }
        case 'turret_fired': {
          audio.playSfx('ballista-crank-fire', { position: toWorld(ev.x, 0.1, ev.z) });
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
        case 'hit': {
          if (ev.weaponId === 'sword' || ev.weaponId === 'battle_axe') {
            audio.playSfx(ev.zone === 'head' ? 'blade-armor-clang' : 'blade-cleave-sever', {
              position: worldFromTuple(ev.hitPosition),
            });
          }
          break;
        }
        case 'machine_gun_fire': {
          const t = nowSec();
          if (t - lastMachineGunBurstSec + THROTTLE_EPSILON_SEC >= machineGunBurstIntervalSec) {
            lastMachineGunBurstSec = t;
            audio.playSfx('mg-burst-chatter', { position: worldFromTuple(ev.origin) });
          }
          break;
        }
        case 'machine_gun_overheat': {
          audio.playSfx('mg-barrel-overheat-hiss');
          break;
        }
        case 'p6_reload_start': {
          audio.playSfx(
            ev.weaponId === 'machine_gun' ? 'mg-belt-reload' : 'blunderbuss-pump-reload',
          );
          break;
        }
        case 'blade_swing': {
          audio.playSfx('blade-heavy-whoosh', { position: worldFromTuple(ev.tipPosition) });
          break;
        }
        case 'shotgun_blast': {
          audio.playSfx('blunderbuss-boom', { position: worldFromTuple(ev.origin) });
          break;
        }
        case 'grenade_ignite': {
          audio.playSfx('grenade-ignite-hiss', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'grenade_throw': {
          audio.playSfx('grenade-fuse-sizzle', {
            position: worldFromTuple(ev.position),
            gain: 0.8,
          });
          break;
        }
        case 'grenade_detonate': {
          audio.playSfx('grenade-shrapnel-blast', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'p6_reload_complete':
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

  function handleDarkMagicEvents(events: readonly DarkMagicEvent[]): void {
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      switch (ev.type) {
        case 'fireball_explode': {
          audio.playSfx('fireball-conjure-explode', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'chain_lightning': {
          audio.playSfx('chain-lightning-crackle', { position: worldFromTuple(ev.origin) });
          break;
        }
        case 'frost_nova': {
          audio.playSfx('frost-nova-freeze-shatter', { position: worldFromTuple(ev.position) });
          break;
        }
        case 'enemy_shatter': {
          audio.playSfx('frost-nova-freeze-shatter', {
            position: worldFromTuple(ev.position),
            gain: 0.75,
            playbackRate: 1.15,
          });
          break;
        }
        // The single conjure+explode clip plays once on detonation; launch, charge, hit and
        // fizzle stay silent so the explosion is not doubled.
        case 'spell_charge_start':
        case 'spell_charge_cancel':
        case 'fireball_ready':
        case 'fireball_launch':
        case 'enemy_thaw':
        case 'spell_hit':
        case 'spell_fizzle':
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
    handleDarkMagicEvents,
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
      lastMachineGunBurstSec = -Infinity;
      segmentDefenseIds.clear();
    },
  };
}
