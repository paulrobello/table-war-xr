import type { SimEvent } from '../sim/combat-engine.ts';
import type { WeaponCombatEvent } from '../weapons/types.ts';

/**
 * The 13 gameplay moments P4-T6 binds to both the spatial-audio bridge and the gore/VFX system.
 * They are categories, not raw event types: several `SimEvent` / `WeaponCombatEvent` / defense
 * sub-events collapse into one category (see `simEventFxCategory` / `weaponEventFxCategory`).
 */
export const COMBAT_FX_CATEGORIES = [
  'enemy_grabbed',
  'enemy_thrown',
  'fist_smash',
  'limb_severed',
  'blood_splat',
  'weapon_fire',
  'wall_damaged',
  'wall_breached',
  'wall_repaired',
  'keep_hit',
  'sapper_explode',
  'wave_start',
  'game_over',
] as const;

export type CombatFxCategory = (typeof COMBAT_FX_CATEGORIES)[number];

export interface CombatFxSinkCounts {
  audio: number;
  vfx: number;
}

export type CombatFxCounters = Record<CombatFxCategory, CombatFxSinkCounts>;

export function createCombatFxCounters(): CombatFxCounters {
  const counters = {} as CombatFxCounters;
  for (const category of COMBAT_FX_CATEGORIES) {
    counters[category] = { audio: 0, vfx: 0 };
  }
  return counters;
}

/** Maps a simulation event onto its audio/VFX category (`null` when it drives neither sink). */
export function simEventFxCategory(ev: SimEvent): CombatFxCategory | null {
  switch (ev.type) {
    case 'wave_started':
      return 'wave_start';
    case 'enemy_damaged':
    case 'enemy_killed':
      return 'blood_splat';
    case 'enemy_dismembered':
      return 'limb_severed';
    case 'sapper_exploded':
      return 'sapper_explode';
    case 'keep_damaged':
      return 'keep_hit';
    case 'game_over':
      return 'game_over';
    case 'defense_event':
      switch (ev.event.type) {
        case 'segment_damaged':
          return 'wall_damaged';
        case 'segment_breached':
          return 'wall_breached';
        case 'segment_repaired':
        case 'segment_rebuilt':
          return 'wall_repaired';
        default:
          return null;
      }
    default:
      return null;
  }
}

/** Maps a weapon/hand combat event onto its audio/VFX category (`null` when it drives neither sink). */
export function weaponEventFxCategory(ev: WeaponCombatEvent): CombatFxCategory | null {
  switch (ev.type) {
    case 'grab_start':
      return 'enemy_grabbed';
    case 'grab_release':
      return 'enemy_thrown';
    case 'fist_smash_impact':
      return 'fist_smash';
    case 'handgun_fire':
    case 'arrow_release':
    case 'spear_throw':
      return 'weapon_fire';
    default:
      return null;
  }
}
