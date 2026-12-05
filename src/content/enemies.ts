export type EnemyArchetypeId = 'goblin_raider' | 'orc_marauder' | 'skeleton_sapper' | 'troll_brute';

export type SeverZone =
  | 'head'
  | 'left_arm'
  | 'right_arm'
  | 'left_leg'
  | 'right_leg'
  | 'torso_split';

export type HitZone = 'head' | 'torso' | 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg';

export interface SapperBlastSpec {
  readonly radiusMeters: number;
  readonly wallDamage: number;
  readonly enemyDamage: number;
}

export interface EnemyArchetypeSpec {
  readonly id: EnemyArchetypeId;
  readonly name: string;
  readonly heightMeters: number;
  readonly colliderRadiusMeters: number;
  readonly maxHp: number;
  readonly moveSpeedMps: number;
  readonly climbSpeedMps: number;
  readonly wallDps: number;
  readonly keepDps: number;
  readonly attackIntervalSec: number;
  readonly attackRangeMeters: number;
  readonly goldReward: number;
  readonly metaSoulReward: number;
  readonly scoreValue: number;
  readonly maxOneHandGrabHpRatio: number;
  readonly sapperBlast?: SapperBlastSpec;
  readonly severThresholds: Readonly<Record<SeverZone, number>>;
}

export const SEVER_ZONES: readonly SeverZone[] = Object.freeze([
  'head',
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
  'torso_split',
]);

export const HIT_ZONES: readonly HitZone[] = Object.freeze([
  'head',
  'torso',
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
]);

const GOBLIN_RAIDER_SPEC: EnemyArchetypeSpec = Object.freeze({
  id: 'goblin_raider',
  name: 'Goblin Raider',
  heightMeters: 0.13,
  colliderRadiusMeters: 0.032,
  maxHp: 30,
  moveSpeedMps: 0.24,
  climbSpeedMps: 0.28,
  wallDps: 8,
  keepDps: 10,
  attackIntervalSec: 0.75,
  attackRangeMeters: 0.06,
  goldReward: 6,
  metaSoulReward: 1,
  scoreValue: 100,
  maxOneHandGrabHpRatio: 1.0,
  severThresholds: Object.freeze({
    head: 18,
    left_arm: 14,
    right_arm: 14,
    left_leg: 16,
    right_leg: 16,
    torso_split: 26,
  }),
});

const ORC_MARAUDER_SPEC: EnemyArchetypeSpec = Object.freeze({
  id: 'orc_marauder',
  name: 'Orc Marauder',
  heightMeters: 0.17,
  colliderRadiusMeters: 0.045,
  maxHp: 85,
  moveSpeedMps: 0.16,
  climbSpeedMps: 0.18,
  wallDps: 24,
  keepDps: 22,
  attackIntervalSec: 1.0,
  attackRangeMeters: 0.075,
  goldReward: 14,
  metaSoulReward: 2,
  scoreValue: 240,
  maxOneHandGrabHpRatio: 1.0,
  severThresholds: Object.freeze({
    head: 48,
    left_arm: 38,
    right_arm: 38,
    left_leg: 42,
    right_leg: 42,
    torso_split: 72,
  }),
});

const SKELETON_SAPPER_SPEC: EnemyArchetypeSpec = Object.freeze({
  id: 'skeleton_sapper',
  name: 'Skeleton Sapper',
  heightMeters: 0.15,
  colliderRadiusMeters: 0.036,
  maxHp: 35,
  moveSpeedMps: 0.21,
  climbSpeedMps: 0.22,
  wallDps: 10,
  keepDps: 16,
  attackIntervalSec: 0.9,
  attackRangeMeters: 0.065,
  goldReward: 12,
  metaSoulReward: 2,
  scoreValue: 200,
  maxOneHandGrabHpRatio: 1.0,
  sapperBlast: Object.freeze({
    radiusMeters: 0.28,
    wallDamage: 160,
    enemyDamage: 95,
  }),
  severThresholds: Object.freeze({
    head: 20,
    left_arm: 15,
    right_arm: 15,
    left_leg: 18,
    right_leg: 18,
    torso_split: 30,
  }),
});

const TROLL_BRUTE_SPEC: EnemyArchetypeSpec = Object.freeze({
  id: 'troll_brute',
  name: 'Troll Brute',
  heightMeters: 0.26,
  colliderRadiusMeters: 0.07,
  maxHp: 320,
  moveSpeedMps: 0.11,
  climbSpeedMps: 0.13,
  wallDps: 45,
  keepDps: 38,
  attackIntervalSec: 1.35,
  attackRangeMeters: 0.095,
  goldReward: 45,
  metaSoulReward: 8,
  scoreValue: 750,
  maxOneHandGrabHpRatio: 0.45,
  severThresholds: Object.freeze({
    head: 110,
    left_arm: 85,
    right_arm: 85,
    left_leg: 95,
    right_leg: 95,
    torso_split: 175,
  }),
});

export const ENEMY_ARCHETYPES: readonly EnemyArchetypeSpec[] = Object.freeze([
  GOBLIN_RAIDER_SPEC,
  ORC_MARAUDER_SPEC,
  SKELETON_SAPPER_SPEC,
  TROLL_BRUTE_SPEC,
]);

export const ENEMY_BY_ID = Object.freeze({
  goblin_raider: GOBLIN_RAIDER_SPEC,
  orc_marauder: ORC_MARAUDER_SPEC,
  skeleton_sapper: SKELETON_SAPPER_SPEC,
  troll_brute: TROLL_BRUTE_SPEC,
} as const satisfies Record<EnemyArchetypeId, EnemyArchetypeSpec>);

const ENEMY_LOOKUP = new Map<string, EnemyArchetypeSpec>(
  ENEMY_ARCHETYPES.map((spec) => [spec.id, spec]),
);

export function getEnemySpec<K extends EnemyArchetypeId>(id: K): (typeof ENEMY_BY_ID)[K];
export function getEnemySpec(id: string): EnemyArchetypeSpec | undefined;
export function getEnemySpec(id: string): EnemyArchetypeSpec | undefined {
  return ENEMY_LOOKUP.get(id);
}
