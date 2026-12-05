export type DefenseCategory = 'barricade' | 'wall' | 'trap' | 'turret';
export type DefensePhase = 'mvp' | 'p6';

export type MvpDefenseId = 'wooden_fence' | 'wooden_wall';
export type P6DefenseId =
  | 'chain_link'
  | 'stone_wall'
  | 'spike_trap'
  | 'barbed_wire'
  | 'ballista_turret';
export type DefenseId = MvpDefenseId | P6DefenseId;

export interface DefenseBaseSpec {
  readonly id: string;
  readonly name: string;
  readonly category: DefenseCategory;
  readonly phase: DefensePhase;
  readonly segmentWidthMeters: number;
  readonly heightMeters: number;
  readonly thicknessMeters: number;
  readonly maxHp: number;
  readonly goldCost: number;
  readonly repairCostPerHp: number;
  readonly navTraversalCost: number;
  readonly splinteredHpRatio: number;
  readonly metaUnlockCost: number;
  readonly metaUnlockedByDefault: boolean;
}

export interface BarricadeDefenseSpec extends DefenseBaseSpec {
  readonly category: 'barricade';
  readonly blocksMovement: true;
  readonly allowsProjectilePassThrough: boolean;
}

export interface WallDefenseSpec extends DefenseBaseSpec {
  readonly category: 'wall';
  readonly blocksMovement: true;
  readonly allowsProjectilePassThrough: false;
  readonly sapperDamageMultiplier: number;
  readonly lightSlashResistance: number;
}

export interface TrapDefenseSpec extends DefenseBaseSpec {
  readonly category: 'trap';
  readonly blocksMovement: false;
  readonly slowRatio: number;
  readonly dps: number;
  readonly severLegChance: number;
  readonly maxTriggerCharges: number;
}

export interface TurretDefenseSpec extends DefenseBaseSpec {
  readonly category: 'turret';
  readonly blocksMovement: true;
  readonly maxActiveCount: number;
  readonly rangeMeters: number;
  readonly fireIntervalSec: number;
  readonly projectileDamage: number;
  readonly goldRewardMultiplier: number;
}

export type DefenseSpec =
  | BarricadeDefenseSpec
  | WallDefenseSpec
  | TrapDefenseSpec
  | TurretDefenseSpec;

export const DEFENSE_SEGMENT_WIDTH_METERS = 0.22;
export const DEFAULT_SPLINTERED_HP_RATIO = 0.55;

export const MVP_DEFENSE_IDS: readonly MvpDefenseId[] = Object.freeze([
  'wooden_fence',
  'wooden_wall',
]);

const WOODEN_FENCE_SPEC: BarricadeDefenseSpec = Object.freeze({
  id: 'wooden_fence',
  name: 'Wooden Fence',
  category: 'barricade',
  phase: 'mvp',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.11,
  thicknessMeters: 0.035,
  maxHp: 90,
  goldCost: 15,
  repairCostPerHp: 0.12,
  navTraversalCost: 18,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 0,
  metaUnlockedByDefault: true,
  blocksMovement: true,
  allowsProjectilePassThrough: false,
});

const WOODEN_WALL_SPEC: WallDefenseSpec = Object.freeze({
  id: 'wooden_wall',
  name: 'Wooden Wall',
  category: 'wall',
  phase: 'mvp',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.16,
  thicknessMeters: 0.045,
  maxHp: 240,
  goldCost: 40,
  repairCostPerHp: 0.14,
  navTraversalCost: 30,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 0,
  metaUnlockedByDefault: true,
  blocksMovement: true,
  allowsProjectilePassThrough: false,
  sapperDamageMultiplier: 1.0,
  lightSlashResistance: 0,
});

const CHAIN_LINK_SPEC: BarricadeDefenseSpec = Object.freeze({
  id: 'chain_link',
  name: 'Chain-Link Fence',
  category: 'barricade',
  phase: 'p6',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.15,
  thicknessMeters: 0.025,
  maxHp: 180,
  goldCost: 35,
  repairCostPerHp: 0.12,
  navTraversalCost: 26,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 120,
  metaUnlockedByDefault: false,
  blocksMovement: true,
  allowsProjectilePassThrough: true,
});

const STONE_WALL_SPEC: WallDefenseSpec = Object.freeze({
  id: 'stone_wall',
  name: 'Reinforced Stone Wall',
  category: 'wall',
  phase: 'p6',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.18,
  thicknessMeters: 0.055,
  maxHp: 460,
  goldCost: 75,
  repairCostPerHp: 0.16,
  navTraversalCost: 45,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 180,
  metaUnlockedByDefault: false,
  blocksMovement: true,
  allowsProjectilePassThrough: false,
  sapperDamageMultiplier: 1.4,
  lightSlashResistance: 0.65,
});

const SPIKE_TRAP_SPEC: TrapDefenseSpec = Object.freeze({
  id: 'spike_trap',
  name: 'Floor Spike Trap',
  category: 'trap',
  phase: 'p6',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.03,
  thicknessMeters: 0.09,
  maxHp: 120,
  goldCost: 30,
  repairCostPerHp: 0.15,
  navTraversalCost: 3,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 100,
  metaUnlockedByDefault: false,
  blocksMovement: false,
  slowRatio: 0.45,
  dps: 14,
  severLegChance: 0.25,
  maxTriggerCharges: 12,
});

const BARBED_WIRE_SPEC: TrapDefenseSpec = Object.freeze({
  id: 'barbed_wire',
  name: 'Barbed Wire Strip',
  category: 'trap',
  phase: 'p6',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.05,
  thicknessMeters: 0.08,
  maxHp: 100,
  goldCost: 25,
  repairCostPerHp: 0.14,
  navTraversalCost: 4,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 90,
  metaUnlockedByDefault: false,
  blocksMovement: false,
  slowRatio: 0.45,
  dps: 10,
  severLegChance: 0.1,
  maxTriggerCharges: 16,
});

const BALLISTA_TURRET_SPEC: TurretDefenseSpec = Object.freeze({
  id: 'ballista_turret',
  name: 'Automated Ballista',
  category: 'turret',
  phase: 'p6',
  segmentWidthMeters: DEFENSE_SEGMENT_WIDTH_METERS,
  heightMeters: 0.14,
  thicknessMeters: 0.18,
  maxHp: 160,
  goldCost: 95,
  repairCostPerHp: 0.18,
  navTraversalCost: 22,
  splinteredHpRatio: DEFAULT_SPLINTERED_HP_RATIO,
  metaUnlockCost: 220,
  metaUnlockedByDefault: false,
  blocksMovement: true,
  maxActiveCount: 4,
  rangeMeters: 0.85,
  fireIntervalSec: 1.1,
  projectileDamage: 55,
  goldRewardMultiplier: 0.6,
});

export const DEFENSES: readonly DefenseSpec[] = Object.freeze([
  WOODEN_FENCE_SPEC,
  WOODEN_WALL_SPEC,
  CHAIN_LINK_SPEC,
  STONE_WALL_SPEC,
  SPIKE_TRAP_SPEC,
  BARBED_WIRE_SPEC,
  BALLISTA_TURRET_SPEC,
]);

export const DEFENSE_BY_ID = Object.freeze({
  wooden_fence: WOODEN_FENCE_SPEC,
  wooden_wall: WOODEN_WALL_SPEC,
  chain_link: CHAIN_LINK_SPEC,
  stone_wall: STONE_WALL_SPEC,
  spike_trap: SPIKE_TRAP_SPEC,
  barbed_wire: BARBED_WIRE_SPEC,
  ballista_turret: BALLISTA_TURRET_SPEC,
} as const satisfies Record<DefenseId, DefenseSpec>);

const DEFENSE_LOOKUP = new Map<string, DefenseSpec>(DEFENSES.map((spec) => [spec.id, spec]));

export function getDefenseSpec<K extends DefenseId>(id: K): (typeof DEFENSE_BY_ID)[K];
export function getDefenseSpec(id: string): DefenseSpec | undefined;
export function getDefenseSpec(id: string): DefenseSpec | undefined {
  return DEFENSE_LOOKUP.get(id);
}
