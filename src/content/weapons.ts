export type WeaponCategory =
  | 'bare_hands'
  | 'polearm'
  | 'bow'
  | 'handgun'
  | 'melee_blade'
  | 'firearm_auto'
  | 'shotgun'
  | 'throwable_explosive'
  | 'spell';

export type ContentPhase = 'mvp' | 'p6';

export type MvpWeaponId = 'bare_hands' | 'spear' | 'bow_arrow' | 'handgun';
export type P6WeaponId =
  | 'machine_gun'
  | 'sword'
  | 'battle_axe'
  | 'shotgun'
  | 'grenade'
  | 'dark_magic';
export type WeaponId = MvpWeaponId | P6WeaponId;

export interface WeaponBaseSpec {
  readonly id: string;
  readonly name: string;
  readonly category: WeaponCategory;
  readonly phase: ContentPhase;
  readonly goldCost: number;
  readonly metaUnlockCost: number;
  readonly metaUnlockedByDefault: boolean;
  readonly damage: number;
  readonly severMultiplier: number;
  readonly impulse: number;
  readonly cooldownSec: number;
}

export interface BareHandsWeaponSpec extends WeaponBaseSpec {
  readonly category: 'bare_hands';
  readonly grabRadiusMeters: number;
  readonly throwAssistMultiplier: number;
  readonly fistSmashSpeedThreshold: number;
  readonly fistSmashShockwaveRadius: number;
  readonly fistSmashDamage: number;
}

export interface PolearmWeaponSpec extends WeaponBaseSpec {
  readonly category: 'polearm';
  readonly thrustSpeedThreshold: number;
  readonly maxImpaled: number;
  readonly throwRecallSec: number;
}

export interface BowWeaponSpec extends WeaponBaseSpec {
  readonly category: 'bow';
  readonly nockSnapRadiusMeters: number;
  readonly minDrawMeters: number;
  readonly maxDrawMeters: number;
  readonly occlusionHoldMs: number;
  readonly maxArrowSpeed: number;
  readonly headshotCritMultiplier: number;
  readonly stickDurationSec: number;
}

export interface HandgunWeaponSpec extends WeaponBaseSpec {
  readonly category: 'handgun';
  readonly magazineSize: number;
  readonly triggerPressThreshold: number;
  readonly triggerResetThreshold: number;
  readonly reloadDurationSec: number;
}

export interface MeleeBladeWeaponSpec extends WeaponBaseSpec {
  readonly category: 'melee_blade';
  readonly cleaveSpeedThreshold: number;
  readonly bladeLengthMeters: number;
  readonly maxCleavedTargets: number;
}

export interface FirearmAutoWeaponSpec extends WeaponBaseSpec {
  readonly category: 'firearm_auto';
  readonly magazineSize: number;
  readonly triggerHoldThreshold: number;
  readonly roundsPerSecond: number;
  readonly reloadDurationSec: number;
}

export interface ShotgunWeaponSpec extends WeaponBaseSpec {
  readonly category: 'shotgun';
  readonly magazineSize: number;
  readonly pelletCount: number;
  readonly spreadConeRadians: number;
  readonly reloadDurationSec: number;
}

export interface ThrowableExplosiveWeaponSpec extends WeaponBaseSpec {
  readonly category: 'throwable_explosive';
  readonly fuseSec: number;
  readonly blastRadiusMeters: number;
  readonly throwAssistMultiplier: number;
}

export interface SpellWeaponSpec extends WeaponBaseSpec {
  readonly category: 'spell';
  readonly manaCost: number;
  readonly chargeDurationSec: number;
  readonly blastRadiusMeters: number;
  readonly chainTargets: number;
  readonly freezeDurationSec: number;
}

export type WeaponSpec =
  | BareHandsWeaponSpec
  | PolearmWeaponSpec
  | BowWeaponSpec
  | HandgunWeaponSpec
  | MeleeBladeWeaponSpec
  | FirearmAutoWeaponSpec
  | ShotgunWeaponSpec
  | ThrowableExplosiveWeaponSpec
  | SpellWeaponSpec;

export const MVP_WEAPON_IDS: readonly MvpWeaponId[] = Object.freeze([
  'bare_hands',
  'spear',
  'bow_arrow',
  'handgun',
]);

const BARE_HANDS_SPEC: BareHandsWeaponSpec = Object.freeze({
  id: 'bare_hands',
  name: 'Bare Hands',
  category: 'bare_hands',
  phase: 'mvp',
  goldCost: 0,
  metaUnlockCost: 0,
  metaUnlockedByDefault: true,
  damage: 28,
  severMultiplier: 1.25,
  impulse: 4.5,
  cooldownSec: 0.25,
  grabRadiusMeters: 0.075,
  throwAssistMultiplier: 1.25,
  fistSmashSpeedThreshold: 1.6,
  fistSmashShockwaveRadius: 0.14,
  fistSmashDamage: 45,
});

const SPEAR_SPEC: PolearmWeaponSpec = Object.freeze({
  id: 'spear',
  name: 'Spear',
  category: 'polearm',
  phase: 'mvp',
  goldCost: 45,
  metaUnlockCost: 0,
  metaUnlockedByDefault: true,
  damage: 55,
  severMultiplier: 1.35,
  impulse: 6.0,
  cooldownSec: 0.35,
  thrustSpeedThreshold: 1.2,
  maxImpaled: 2,
  throwRecallSec: 1.2,
});

const BOW_ARROW_SPEC: BowWeaponSpec = Object.freeze({
  id: 'bow_arrow',
  name: 'Bow & Arrow',
  category: 'bow',
  phase: 'mvp',
  goldCost: 75,
  metaUnlockCost: 0,
  metaUnlockedByDefault: true,
  damage: 65,
  severMultiplier: 1.5,
  impulse: 5.5,
  cooldownSec: 0.25,
  nockSnapRadiusMeters: 0.09,
  minDrawMeters: 0.06,
  maxDrawMeters: 0.38,
  occlusionHoldMs: 350,
  maxArrowSpeed: 18,
  headshotCritMultiplier: 2.5,
  stickDurationSec: 5,
});

const HANDGUN_SPEC: HandgunWeaponSpec = Object.freeze({
  id: 'handgun',
  name: 'Handgun',
  category: 'handgun',
  phase: 'mvp',
  goldCost: 110,
  metaUnlockCost: 0,
  metaUnlockedByDefault: true,
  damage: 80,
  severMultiplier: 1.85,
  impulse: 8.5,
  cooldownSec: 0.22,
  magazineSize: 8,
  triggerPressThreshold: 0.65,
  triggerResetThreshold: 0.35,
  reloadDurationSec: 1.0,
});

const MACHINE_GUN_SPEC: FirearmAutoWeaponSpec = Object.freeze({
  id: 'machine_gun',
  name: 'Machine Gun',
  category: 'firearm_auto',
  phase: 'p6',
  goldCost: 0,
  metaUnlockCost: 150,
  metaUnlockedByDefault: false,
  damage: 38,
  severMultiplier: 1.45,
  impulse: 5.2,
  cooldownSec: 0.09,
  magazineSize: 45,
  triggerHoldThreshold: 0.6,
  roundsPerSecond: 11,
  reloadDurationSec: 1.4,
});

const SWORD_SPEC: MeleeBladeWeaponSpec = Object.freeze({
  id: 'sword',
  name: 'Sword',
  category: 'melee_blade',
  phase: 'p6',
  goldCost: 0,
  metaUnlockCost: 120,
  metaUnlockedByDefault: false,
  damage: 70,
  severMultiplier: 2.2,
  impulse: 7.0,
  cooldownSec: 0.3,
  cleaveSpeedThreshold: 1.8,
  bladeLengthMeters: 0.3,
  maxCleavedTargets: 2,
});

const BATTLE_AXE_SPEC: MeleeBladeWeaponSpec = Object.freeze({
  id: 'battle_axe',
  name: 'Battle Axe',
  category: 'melee_blade',
  phase: 'p6',
  goldCost: 0,
  metaUnlockCost: 160,
  metaUnlockedByDefault: false,
  damage: 95,
  severMultiplier: 2.6,
  impulse: 9.0,
  cooldownSec: 0.45,
  cleaveSpeedThreshold: 1.8,
  bladeLengthMeters: 0.14,
  maxCleavedTargets: 3,
});

const SHOTGUN_SPEC: ShotgunWeaponSpec = Object.freeze({
  id: 'shotgun',
  name: 'Blunderbuss',
  category: 'shotgun',
  phase: 'p6',
  goldCost: 0,
  metaUnlockCost: 170,
  metaUnlockedByDefault: false,
  damage: 32,
  severMultiplier: 2.2,
  impulse: 9.0,
  cooldownSec: 0.65,
  magazineSize: 4,
  pelletCount: 7,
  spreadConeRadians: 0.28,
  reloadDurationSec: 1.2,
});

const GRENADE_SPEC: ThrowableExplosiveWeaponSpec = Object.freeze({
  id: 'grenade',
  name: 'Alchemical Grenade',
  category: 'throwable_explosive',
  phase: 'p6',
  goldCost: 0,
  metaUnlockCost: 130,
  metaUnlockedByDefault: false,
  damage: 130,
  severMultiplier: 2.0,
  impulse: 10.0,
  cooldownSec: 0.8,
  fuseSec: 2.2,
  blastRadiusMeters: 0.28,
  throwAssistMultiplier: 1.25,
});

const DARK_MAGIC_SPEC: SpellWeaponSpec = Object.freeze({
  id: 'dark_magic',
  name: 'Dark Magic',
  category: 'spell',
  phase: 'p6',
  goldCost: 0,
  metaUnlockCost: 200,
  metaUnlockedByDefault: false,
  damage: 95,
  severMultiplier: 1.6,
  impulse: 9.0,
  cooldownSec: 0.45,
  manaCost: 25,
  chargeDurationSec: 0.35,
  blastRadiusMeters: 0.35,
  chainTargets: 4,
  freezeDurationSec: 3.5,
});

export const WEAPONS: readonly WeaponSpec[] = Object.freeze([
  BARE_HANDS_SPEC,
  SPEAR_SPEC,
  BOW_ARROW_SPEC,
  HANDGUN_SPEC,
  MACHINE_GUN_SPEC,
  SWORD_SPEC,
  BATTLE_AXE_SPEC,
  SHOTGUN_SPEC,
  GRENADE_SPEC,
  DARK_MAGIC_SPEC,
]);

export const WEAPON_BY_ID = Object.freeze({
  bare_hands: BARE_HANDS_SPEC,
  spear: SPEAR_SPEC,
  bow_arrow: BOW_ARROW_SPEC,
  handgun: HANDGUN_SPEC,
  machine_gun: MACHINE_GUN_SPEC,
  sword: SWORD_SPEC,
  battle_axe: BATTLE_AXE_SPEC,
  shotgun: SHOTGUN_SPEC,
  grenade: GRENADE_SPEC,
  dark_magic: DARK_MAGIC_SPEC,
} as const satisfies Record<WeaponId, WeaponSpec>);

const WEAPON_LOOKUP = new Map<string, WeaponSpec>(WEAPONS.map((spec) => [spec.id, spec]));

export function getWeaponSpec<K extends WeaponId>(id: K): (typeof WEAPON_BY_ID)[K];
export function getWeaponSpec(id: string): WeaponSpec | undefined;
export function getWeaponSpec(id: string): WeaponSpec | undefined {
  return WEAPON_LOOKUP.get(id);
}
