export type MetaUpgradeId =
  | 'keep_max_hp'
  | 'starting_gold'
  | 'wall_durability'
  | 'unlock_machine_gun'
  | 'unlock_dark_magic'
  | 'unlock_stone_wall'
  | 'unlock_sword'
  | 'unlock_battle_axe'
  | 'unlock_shotgun'
  | 'unlock_grenade';

export type MetaUpgradeKind = 'stat_upgrade' | 'content_unlock';
export type MetaUpgradePhase = 'mvp' | 'p6';

export interface MetaUpgradeSpec {
  readonly id: MetaUpgradeId;
  readonly name: string;
  readonly description: string;
  readonly kind: MetaUpgradeKind;
  readonly maxLevel: number;
  readonly baseCostSouls: number;
  readonly costStepSouls: number;
  readonly bonusPerLevel: number;
  readonly phase: MetaUpgradePhase;
  readonly unlocksContentId?: string;
}

export interface MetaBonuses {
  readonly extraKeepHp: number;
  readonly extraStartingGold: number;
  readonly wallHpMultiplier: number;
}

export const BASE_KEEP_MAX_HP = 500;
export const BASE_STARTING_GOLD = 60;

const KEEP_MAX_HP_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'keep_max_hp',
  name: 'Fortified Keep Masonry',
  description: 'Increases Keep starting and maximum HP by +75 per level.',
  kind: 'stat_upgrade',
  maxLevel: 5,
  baseCostSouls: 45,
  costStepSouls: 30,
  bonusPerLevel: 75,
  phase: 'mvp',
});

const STARTING_GOLD_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'starting_gold',
  name: 'War-Chest Treasury',
  description: 'Increases starting in-run gold by +20 per level.',
  kind: 'stat_upgrade',
  maxLevel: 5,
  baseCostSouls: 35,
  costStepSouls: 25,
  bonusPerLevel: 20,
  phase: 'mvp',
});

const WALL_DURABILITY_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'wall_durability',
  name: 'Iron-Bound Timber',
  description: 'Increases built defense segment max HP by +15% per level.',
  kind: 'stat_upgrade',
  maxLevel: 5,
  baseCostSouls: 40,
  costStepSouls: 30,
  bonusPerLevel: 0.15,
  phase: 'mvp',
});

const UNLOCK_MACHINE_GUN_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_machine_gun',
  name: 'Unlock: Machine Gun',
  description: 'Unlocks the rapid-fire dark-fantasy Machine Gun in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 150,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'machine_gun',
});

const UNLOCK_DARK_MAGIC_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_dark_magic',
  name: 'Unlock: Dark Magic',
  description: 'Unlocks hand-cast Dark Magic spells in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 200,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'dark_magic',
});

const UNLOCK_STONE_WALL_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_stone_wall',
  name: 'Unlock: Stone Wall',
  description: 'Unlocks reinforced Stone Wall fortification segments in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 180,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'stone_wall',
});

const UNLOCK_SWORD_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_sword',
  name: 'Unlock: Sword',
  description: 'Unlocks the edge-aligned cleaving Sword in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 120,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'sword',
});

const UNLOCK_BATTLE_AXE_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_battle_axe',
  name: 'Unlock: Battle Axe',
  description: 'Unlocks the heavy cleaving Battle Axe in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 160,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'battle_axe',
});

const UNLOCK_SHOTGUN_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_shotgun',
  name: 'Unlock: Blunderbuss',
  description: 'Unlocks the 7-pellet Blunderbuss shotgun in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 170,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'shotgun',
});

const UNLOCK_GRENADE_SPEC: MetaUpgradeSpec = Object.freeze({
  id: 'unlock_grenade',
  name: 'Unlock: Alchemical Grenade',
  description: 'Unlocks pin-pull Alchemical Fire/Shrapnel Grenades in the War-Chest.',
  kind: 'content_unlock',
  maxLevel: 1,
  baseCostSouls: 130,
  costStepSouls: 0,
  bonusPerLevel: 1,
  phase: 'p6',
  unlocksContentId: 'grenade',
});

export const META_UPGRADES: readonly MetaUpgradeSpec[] = Object.freeze([
  KEEP_MAX_HP_SPEC,
  STARTING_GOLD_SPEC,
  WALL_DURABILITY_SPEC,
  UNLOCK_MACHINE_GUN_SPEC,
  UNLOCK_DARK_MAGIC_SPEC,
  UNLOCK_STONE_WALL_SPEC,
  UNLOCK_SWORD_SPEC,
  UNLOCK_BATTLE_AXE_SPEC,
  UNLOCK_SHOTGUN_SPEC,
  UNLOCK_GRENADE_SPEC,
]);

export const META_UPGRADE_BY_ID = Object.freeze({
  keep_max_hp: KEEP_MAX_HP_SPEC,
  starting_gold: STARTING_GOLD_SPEC,
  wall_durability: WALL_DURABILITY_SPEC,
  unlock_machine_gun: UNLOCK_MACHINE_GUN_SPEC,
  unlock_dark_magic: UNLOCK_DARK_MAGIC_SPEC,
  unlock_stone_wall: UNLOCK_STONE_WALL_SPEC,
  unlock_sword: UNLOCK_SWORD_SPEC,
  unlock_battle_axe: UNLOCK_BATTLE_AXE_SPEC,
  unlock_shotgun: UNLOCK_SHOTGUN_SPEC,
  unlock_grenade: UNLOCK_GRENADE_SPEC,
} as const satisfies Record<MetaUpgradeId, MetaUpgradeSpec>);

const META_UPGRADE_LOOKUP = new Map<string, MetaUpgradeSpec>(
  META_UPGRADES.map((spec) => [spec.id, spec]),
);

export function getMetaUpgradeSpec<K extends MetaUpgradeId>(id: K): (typeof META_UPGRADE_BY_ID)[K];
export function getMetaUpgradeSpec(id: string): MetaUpgradeSpec | undefined;
export function getMetaUpgradeSpec(id: string): MetaUpgradeSpec | undefined {
  return META_UPGRADE_LOOKUP.get(id);
}

export function getMetaUpgradeCost(
  id: MetaUpgradeId | string,
  currentLevel: number,
): number | null {
  const spec = META_UPGRADE_LOOKUP.get(id);
  if (!spec) return null;
  if (!Number.isInteger(currentLevel) || currentLevel < 0 || currentLevel >= spec.maxLevel) {
    return null;
  }
  return spec.baseCostSouls + currentLevel * spec.costStepSouls;
}

function readClampedUpgradeLevel(
  upgradeLevels: Readonly<Record<string, number>>,
  id: MetaUpgradeId,
): number {
  if (!Object.hasOwn(upgradeLevels, id)) return 0;
  const raw = upgradeLevels[id];
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  return Math.min(META_UPGRADE_BY_ID[id].maxLevel, Math.floor(raw));
}

export function computeMetaBonuses(upgradeLevels: Readonly<Record<string, number>>): MetaBonuses {
  const keepLevel = readClampedUpgradeLevel(upgradeLevels, 'keep_max_hp');
  const goldLevel = readClampedUpgradeLevel(upgradeLevels, 'starting_gold');
  const wallLevel = readClampedUpgradeLevel(upgradeLevels, 'wall_durability');

  return Object.freeze({
    extraKeepHp: keepLevel * META_UPGRADE_BY_ID.keep_max_hp.bonusPerLevel,
    extraStartingGold: goldLevel * META_UPGRADE_BY_ID.starting_gold.bonusPerLevel,
    wallHpMultiplier:
      Math.round((1 + wallLevel * META_UPGRADE_BY_ID.wall_durability.bonusPerLevel) * 1000) / 1000,
  });
}
