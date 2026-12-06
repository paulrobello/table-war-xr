import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFENSE_BY_ID,
  DEFENSE_SEGMENT_WIDTH_METERS,
  DEFENSES,
  type DefenseSpec,
  getDefenseSpec,
  MVP_DEFENSE_IDS,
} from '../src/content/defenses.ts';
import {
  ENEMY_ARCHETYPES,
  ENEMY_BY_ID,
  getEnemySpec,
  HIT_ZONES,
  SEVER_ZONES,
} from '../src/content/enemies.ts';
import {
  BASE_KEEP_MAX_HP,
  BASE_STARTING_GOLD,
  computeMetaBonuses,
  getMetaUpgradeCost,
  getMetaUpgradeSpec,
  META_UPGRADE_BY_ID,
  META_UPGRADES,
} from '../src/content/meta-tree.ts';
import {
  DEFAULT_MAX_CONCURRENT_ENEMIES,
  generateWavePlan,
  type WavePlan,
} from '../src/content/waves.ts';
import {
  getWeaponSpec,
  MVP_WEAPON_IDS,
  WEAPON_BY_ID,
  WEAPONS,
  type WeaponCategory,
  type WeaponSpec,
} from '../src/content/weapons.ts';
import { createRng } from '../src/core/rng.ts';

const repoRoot = resolve(import.meta.dirname, '..');

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

function describeWeaponCategory(spec: WeaponSpec): string {
  switch (spec.category) {
    case 'bare_hands':
      return `hands:${spec.grabRadiusMeters}`;
    case 'polearm':
      return `polearm:${spec.maxImpaled}`;
    case 'bow':
      return `bow:${spec.occlusionHoldMs}`;
    case 'handgun':
      return `handgun:${spec.magazineSize}`;
    case 'melee_blade':
      return `blade:${spec.cleaveSpeedThreshold}`;
    case 'firearm_auto':
      return `auto:${spec.roundsPerSecond}`;
    case 'shotgun':
      return `shotgun:${spec.pelletCount}`;
    case 'throwable_explosive':
      return `explosive:${spec.fuseSec}`;
    case 'spell':
      return `spell:${spec.chainTargets}`;
  }
}

function describeDefenseCategory(spec: DefenseSpec): string {
  switch (spec.category) {
    case 'barricade':
      return `barricade:pass=${spec.allowsProjectilePassThrough}`;
    case 'wall':
      return `wall:sapper=${spec.sapperDamageMultiplier}`;
    case 'trap':
      return `trap:slow=${spec.slowRatio}`;
    case 'turret':
      return `turret:cap=${spec.maxActiveCount}`;
  }
}

describe('P2-T1 pure content boundary', () => {
  it('contains zero three or @dimforge/rapier3d-compat imports in src/content/', () => {
    const contentDir = join(repoRoot, 'src', 'content');
    const contentFiles = listTsFiles(contentDir);
    const fileNames = contentFiles.map((f) => f.slice(contentDir.length + 1)).sort();

    expect(fileNames).toEqual([
      'defenses.ts',
      'enemies.ts',
      'meta-tree.ts',
      'quality-tiers.ts',
      'waves.ts',
      'weapons.ts',
    ]);

    for (const file of contentFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/from\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/import\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/from\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/import\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/require\(['"](?:three|@dimforge\/rapier3d-compat)/);
    }
  });
});

describe('src/content/weapons.ts', () => {
  it('has unique IDs, valid lookup maps, and positive weapon stats', () => {
    const ids = WEAPONS.map((w) => w.id);
    expect(new Set(ids).size).toBe(WEAPONS.length);
    expect(MVP_WEAPON_IDS).toEqual(['bare_hands', 'spear', 'bow_arrow', 'handgun']);

    for (const mvpId of MVP_WEAPON_IDS) {
      const spec = getWeaponSpec(mvpId);
      expect(spec.phase).toBe('mvp');
      expect(spec.metaUnlockedByDefault).toBe(true);
      expect(spec.metaUnlockCost).toBe(0);
      expect(WEAPON_BY_ID[mvpId]).toBe(spec);
    }

    for (const weapon of WEAPONS) {
      expect(weapon.name.length).toBeGreaterThan(0);
      expect(weapon.damage).toBeGreaterThan(0);
      expect(weapon.severMultiplier).toBeGreaterThan(0);
      expect(weapon.impulse).toBeGreaterThan(0);
      expect(weapon.cooldownSec).toBeGreaterThan(0);
      expect(weapon.goldCost).toBeGreaterThanOrEqual(0);
      expect(weapon.metaUnlockCost).toBeGreaterThanOrEqual(0);
      if (weapon.phase === 'p6') {
        expect(weapon.metaUnlockedByDefault).toBe(false);
        expect(weapon.metaUnlockCost).toBeGreaterThan(0);
      }
      expect(getWeaponSpec(weapon.id)).toBe(weapon);
      expect(describeWeaponCategory(weapon).length).toBeGreaterThan(0);
    }

    expect(getWeaponSpec('nonexistent')).toBeUndefined();
    expect(getWeaponSpec('__proto__')).toBeUndefined();
    expect(getWeaponSpec('constructor')).toBeUndefined();
  });

  it('matches exact MVP parameters, escalating gold costs, and P6 discriminated-union schemas', () => {
    const bareHands = getWeaponSpec('bare_hands');
    expect(bareHands.category).toBe('bare_hands');
    expect(bareHands.grabRadiusMeters).toBe(0.14);
    expect(bareHands.throwAssistMultiplier).toBe(1.25);
    expect(bareHands.fistSmashSpeedThreshold).toBe(0.95);
    expect(bareHands.fistSmashShockwaveRadius).toBe(0.18);
    expect(bareHands.fistSmashDamage).toBe(45);
    expect(bareHands.goldCost).toBe(0);

    const spear = getWeaponSpec('spear');
    expect(spear.category).toBe('polearm');
    expect(spear.thrustSpeedThreshold).toBe(1.2);
    expect(spear.maxImpaled).toBe(2);
    expect(spear.throwRecallSec).toBe(1.2);
    expect(spear.goldCost).toBe(45);

    const bow = getWeaponSpec('bow_arrow');
    expect(bow.category).toBe('bow');
    expect(bow.nockSnapRadiusMeters).toBe(0.09);
    expect(bow.minDrawMeters).toBe(0.06);
    expect(bow.maxDrawMeters).toBe(0.38);
    expect(bow.minDrawMeters).toBeLessThan(bow.maxDrawMeters);
    expect(bow.occlusionHoldMs).toBe(350);
    expect(bow.maxArrowSpeed).toBe(18);
    expect(bow.headshotCritMultiplier).toBe(2.5);
    expect(bow.stickDurationSec).toBe(5);
    expect(bow.goldCost).toBe(75);

    const handgun = getWeaponSpec('handgun');
    expect(handgun.category).toBe('handgun');
    expect(handgun.magazineSize).toBe(8);
    expect(handgun.triggerPressThreshold).toBe(0.65);
    expect(handgun.triggerResetThreshold).toBe(0.35);
    expect(handgun.triggerResetThreshold).toBeLessThan(handgun.triggerPressThreshold);
    expect(handgun.reloadDurationSec).toBe(1.0);
    expect(handgun.goldCost).toBe(110);

    expect(bareHands.goldCost).toBeLessThan(spear.goldCost);
    expect(spear.goldCost).toBeLessThan(bow.goldCost);
    expect(bow.goldCost).toBeLessThan(handgun.goldCost);

    const machineGun = getWeaponSpec('machine_gun');
    expect(machineGun.phase).toBe('p6');
    expect(machineGun.category).toBe('firearm_auto');
    expect(machineGun.metaUnlockedByDefault).toBe(false);
    expect(machineGun.metaUnlockCost).toBe(150);

    const darkMagic = getWeaponSpec('dark_magic');
    expect(darkMagic.phase).toBe('p6');
    expect(darkMagic.category).toBe('spell');
    expect(darkMagic.metaUnlockedByDefault).toBe(false);
    expect(darkMagic.metaUnlockCost).toBe(200);

    // Verify P6 discriminated-union variants plug cleanly into WeaponSpec without refactoring
    const p6Samples: WeaponSpec[] = [
      {
        id: 'great_axe',
        name: 'Great Axe',
        category: 'melee_blade',
        phase: 'p6',
        goldCost: 90,
        metaUnlockCost: 140,
        metaUnlockedByDefault: false,
        damage: 90,
        severMultiplier: 2.4,
        impulse: 7.5,
        cooldownSec: 0.4,
        cleaveSpeedThreshold: 1.8,
        bladeLengthMeters: 0.24,
        maxCleavedTargets: 3,
      },
      {
        id: 'blunderbuss',
        name: 'Blunderbuss',
        category: 'shotgun',
        phase: 'p6',
        goldCost: 140,
        metaUnlockCost: 170,
        metaUnlockedByDefault: false,
        damage: 110,
        severMultiplier: 2.2,
        impulse: 11,
        cooldownSec: 0.65,
        magazineSize: 4,
        pelletCount: 7,
        spreadConeRadians: 0.28,
        reloadDurationSec: 1.2,
      },
      {
        id: 'fire_grenade',
        name: 'Alchemical Grenade',
        category: 'throwable_explosive',
        phase: 'p6',
        goldCost: 50,
        metaUnlockCost: 130,
        metaUnlockedByDefault: false,
        damage: 130,
        severMultiplier: 2.0,
        impulse: 10,
        cooldownSec: 0.8,
        fuseSec: 2.2,
        blastRadiusMeters: 0.28,
        throwAssistMultiplier: 1.25,
      },
    ];

    const coveredCategories = new Set<WeaponCategory>([
      ...WEAPONS.map((w) => w.category),
      ...p6Samples.map((w) => w.category),
    ]);
    expect(coveredCategories).toEqual(
      new Set<WeaponCategory>([
        'bare_hands',
        'polearm',
        'bow',
        'handgun',
        'melee_blade',
        'firearm_auto',
        'shotgun',
        'throwable_explosive',
        'spell',
      ]),
    );
    for (const sample of p6Samples) {
      expect(describeWeaponCategory(sample).length).toBeGreaterThan(0);
    }
  });
});

describe('src/content/defenses.ts', () => {
  it('validates unique IDs, exact MVP & P6 stats, and ratios', () => {
    const ids = DEFENSES.map((d) => d.id);
    expect(new Set(ids).size).toBe(DEFENSES.length);
    expect(MVP_DEFENSE_IDS).toEqual(['wooden_fence', 'wooden_wall']);

    for (const spec of DEFENSES) {
      expect(spec.segmentWidthMeters).toBe(DEFENSE_SEGMENT_WIDTH_METERS);
      expect(spec.segmentWidthMeters).toBe(0.22);
      expect(spec.heightMeters).toBeGreaterThan(0);
      expect(spec.thicknessMeters).toBeGreaterThan(0);
      expect(spec.maxHp).toBeGreaterThan(0);
      expect(spec.goldCost).toBeGreaterThan(0);
      expect(spec.repairCostPerHp).toBeGreaterThan(0);
      expect(spec.navTraversalCost).toBeGreaterThan(0);
      expect(spec.splinteredHpRatio).toBeGreaterThan(0);
      expect(spec.splinteredHpRatio).toBeLessThan(1);
      expect(getDefenseSpec(spec.id)).toBe(spec);
      expect(describeDefenseCategory(spec).length).toBeGreaterThan(0);
      if (spec.phase === 'mvp') {
        expect(spec.metaUnlockedByDefault).toBe(true);
        expect(spec.metaUnlockCost).toBe(0);
      } else {
        expect(spec.metaUnlockedByDefault).toBe(false);
        expect(spec.metaUnlockCost).toBeGreaterThan(0);
      }
    }

    const fence = getDefenseSpec('wooden_fence');
    expect(fence).toMatchObject({
      id: 'wooden_fence',
      category: 'barricade',
      phase: 'mvp',
      segmentWidthMeters: 0.22,
      heightMeters: 0.11,
      thicknessMeters: 0.035,
      maxHp: 90,
      goldCost: 15,
      repairCostPerHp: 0.12,
      navTraversalCost: 18,
      splinteredHpRatio: 0.55,
      metaUnlockedByDefault: true,
    });

    const wall = getDefenseSpec('wooden_wall');
    expect(wall).toMatchObject({
      id: 'wooden_wall',
      category: 'wall',
      phase: 'mvp',
      segmentWidthMeters: 0.22,
      heightMeters: 0.16,
      thicknessMeters: 0.045,
      maxHp: 240,
      goldCost: 40,
      repairCostPerHp: 0.14,
      navTraversalCost: 30,
      splinteredHpRatio: 0.55,
      metaUnlockedByDefault: true,
    });
    expect(wall.maxHp).toBeGreaterThan(fence.maxHp);
    expect(wall.navTraversalCost).toBeGreaterThan(fence.navTraversalCost);
    expect(DEFENSE_BY_ID.wooden_fence).toBe(fence);
    expect(DEFENSE_BY_ID.wooden_wall).toBe(wall);

    // P6 extensible fortifications/traps/turrets
    expect(getDefenseSpec('chain_link').allowsProjectilePassThrough).toBe(true);
    expect(getDefenseSpec('stone_wall').maxHp).toBeGreaterThan(wall.maxHp);
    expect(getDefenseSpec('spike_trap').blocksMovement).toBe(false);
    expect(getDefenseSpec('barbed_wire').blocksMovement).toBe(false);
    expect(getDefenseSpec('ballista_turret').maxActiveCount).toBe(4);

    expect(getDefenseSpec('unknown')).toBeUndefined();
    expect(getDefenseSpec('__proto__')).toBeUndefined();
  });
});

describe('src/content/enemies.ts', () => {
  it('validates unique IDs, tabletop physical sizes, sever zones, Sapper blast, and Troll grab cap', () => {
    const ids = ENEMY_ARCHETYPES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ENEMY_ARCHETYPES.length);
    expect(ids).toEqual(['goblin_raider', 'orc_marauder', 'skeleton_sapper', 'troll_brute']);
    expect(HIT_ZONES).toHaveLength(6);
    expect(SEVER_ZONES).toHaveLength(6);

    for (const enemy of ENEMY_ARCHETYPES) {
      expect(enemy.heightMeters).toBeGreaterThanOrEqual(0.13);
      expect(enemy.heightMeters).toBeLessThanOrEqual(0.26);
      expect(enemy.colliderRadiusMeters).toBeGreaterThan(0);
      expect(enemy.maxHp).toBeGreaterThan(0);
      expect(enemy.moveSpeedMps).toBeGreaterThan(0);
      expect(enemy.climbSpeedMps).toBeGreaterThan(0);
      expect(enemy.wallDps).toBeGreaterThan(0);
      expect(enemy.keepDps).toBeGreaterThan(0);
      expect(enemy.attackIntervalSec).toBeGreaterThan(0);
      expect(enemy.attackRangeMeters).toBeGreaterThan(0);
      expect(enemy.goldReward).toBeGreaterThan(0);
      expect(enemy.metaSoulReward).toBeGreaterThan(0);
      expect(enemy.scoreValue).toBeGreaterThan(0);
      expect(enemy.maxOneHandGrabHpRatio).toBeGreaterThan(0);
      expect(enemy.maxOneHandGrabHpRatio).toBeLessThanOrEqual(1);
      for (const zone of SEVER_ZONES) {
        expect(enemy.severThresholds[zone]).toBeGreaterThan(0);
      }
      expect(getEnemySpec(enemy.id)).toBe(enemy);
      expect(ENEMY_BY_ID[enemy.id]).toBe(enemy);
    }

    const goblin = getEnemySpec('goblin_raider');
    expect(goblin.heightMeters).toBe(0.13);
    expect(goblin.maxHp).toBe(30);
    expect(goblin.maxOneHandGrabHpRatio).toBe(1.0);

    const orc = getEnemySpec('orc_marauder');
    expect(orc.heightMeters).toBe(0.17);
    expect(orc.maxHp).toBe(85);
    expect(orc.wallDps).toBe(24);
    expect(orc.maxOneHandGrabHpRatio).toBe(1.0);

    const sapper = getEnemySpec('skeleton_sapper');
    expect(sapper.heightMeters).toBe(0.15);
    expect(sapper.maxHp).toBe(35);
    expect(sapper.maxOneHandGrabHpRatio).toBe(1.0);
    expect(sapper.sapperBlast).toEqual({
      radiusMeters: 0.28,
      wallDamage: 160,
      enemyDamage: 95,
    });

    const troll = getEnemySpec('troll_brute');
    expect(troll.heightMeters).toBe(0.26);
    expect(troll.maxHp).toBe(320);
    expect(troll.wallDps).toBe(45);
    expect(troll.maxOneHandGrabHpRatio).toBe(0.45);
    expect(troll.maxOneHandGrabHpRatio).toBeLessThan(1.0);
    expect(troll.goldReward).toBeGreaterThan(orc.goldReward);
    expect(troll.metaSoulReward).toBeGreaterThan(orc.metaSoulReward);

    expect(getEnemySpec('dragon')).toBeUndefined();
    expect(getEnemySpec('toString')).toBeUndefined();
  });
});

describe('src/content/waves.ts', () => {
  it('generates bit-identical plans for waves 1..50 given the same RNG seed', () => {
    const rngA = createRng(20261204);
    const rngB = createRng(20261204);
    const rngOther = createRng(999999);

    const plansA: WavePlan[] = [];
    const plansB: WavePlan[] = [];
    const plansOther: WavePlan[] = [];

    for (let wave = 1; wave <= 50; wave += 1) {
      plansA.push(generateWavePlan(wave, rngA));
      plansB.push(generateWavePlan(wave, rngB));
      plansOther.push(generateWavePlan(wave, rngOther));
    }

    expect(plansA).toEqual(plansB);
    expect(plansA).not.toEqual(plansOther);
  });

  it('enforces enemy introduction progression, boss waves, milestones, HP scaling, and concurrency cap across waves 1..50', () => {
    const rng = createRng(4242);
    let prevHpScale = 0;

    for (let wave = 1; wave <= 50; wave += 1) {
      const plan = generateWavePlan(wave, rng);
      const archetypes = new Set(plan.entries.map((e) => e.archetype));

      expect(plan.waveNumber).toBe(wave);
      expect(plan.maxConcurrent).toBe(DEFAULT_MAX_CONCURRENT_ENEMIES);
      expect(plan.maxConcurrent).toBe(24);
      expect(plan.prepDurationSec).toBeGreaterThan(0);
      expect(plan.earlyStartBonusGold).toBeGreaterThan(0);
      expect(plan.entries.length).toBeGreaterThanOrEqual(8);
      expect(plan.entries.length).toBeLessThanOrEqual(52);

      if (wave === 1) {
        expect(plan.entries.length).toBeGreaterThanOrEqual(8);
        expect(plan.entries.length).toBeLessThanOrEqual(10);
        expect(archetypes).toEqual(new Set(['goblin_raider']));
        expect(plan.entries[0]?.hpScale).toBe(1);
      }

      if (wave === 2) {
        expect(archetypes.has('goblin_raider')).toBe(true);
        expect(archetypes.has('orc_marauder')).toBe(true);
        expect(archetypes.has('skeleton_sapper')).toBe(false);
        expect(archetypes.has('troll_brute')).toBe(false);
      }

      if (wave >= 3) {
        expect(archetypes.has('orc_marauder')).toBe(true);
        expect(archetypes.has('skeleton_sapper')).toBe(true);
      }

      const expectedBoss = wave >= 5 && (wave - 5) % 3 === 0;
      expect(plan.isBossWave).toBe(expectedBoss);
      expect(archetypes.has('troll_brute')).toBe(expectedBoss);

      if (wave % 5 === 0) {
        expect(plan.milestoneMetaSouls).toBeGreaterThanOrEqual(10 * (wave / 5));
      } else {
        expect(plan.milestoneMetaSouls).toBe(0);
      }

      let prevDelay = 0;
      for (const entry of plan.entries) {
        expect(entry.delaySec).toBeGreaterThanOrEqual(prevDelay);
        expect(entry.hpScale).toBeGreaterThanOrEqual(1);
        expect(['climb', 'portal']).toContain(entry.preferredChannel);
        prevDelay = entry.delaySec;
      }

      const waveHpScale = plan.entries[0]?.hpScale ?? 0;
      expect(waveHpScale).toBeGreaterThanOrEqual(prevHpScale);
      prevHpScale = waveHpScale;
    }

    // Specific boss wave cadence spot checks
    expect(generateWavePlan(5, createRng(1)).isBossWave).toBe(true);
    expect(generateWavePlan(8, createRng(1)).isBossWave).toBe(true);
    expect(generateWavePlan(11, createRng(1)).isBossWave).toBe(true);
    expect(generateWavePlan(6, createRng(1)).isBossWave).toBe(false);
    expect(generateWavePlan(7, createRng(1)).isBossWave).toBe(false);

    // Custom concurrency cap & invalid input checks
    expect(generateWavePlan(10, createRng(1), 16).maxConcurrent).toBe(16);
    expect(() => generateWavePlan(0, createRng(1))).toThrow(RangeError);
    expect(() => generateWavePlan(1.5, createRng(1))).toThrow(RangeError);
    expect(() => generateWavePlan(1, createRng(1), 0)).toThrow(RangeError);
  });
});

describe('src/content/meta-tree.ts', () => {
  it('validates unique IDs, base Keep constants, escalating soul costs, and bonus computation', () => {
    const ids = META_UPGRADES.map((u) => u.id);
    expect(new Set(ids).size).toBe(META_UPGRADES.length);
    expect(ids).toEqual([
      'keep_max_hp',
      'starting_gold',
      'wall_durability',
      'unlock_machine_gun',
      'unlock_dark_magic',
      'unlock_stone_wall',
      'unlock_sword',
      'unlock_battle_axe',
      'unlock_shotgun',
      'unlock_grenade',
    ]);

    expect(BASE_KEEP_MAX_HP).toBe(500);
    expect(BASE_STARTING_GOLD).toBe(60);

    for (const node of META_UPGRADES) {
      expect(node.name.length).toBeGreaterThan(0);
      expect(node.description.length).toBeGreaterThan(0);
      expect(node.maxLevel).toBeGreaterThanOrEqual(1);
      expect(node.baseCostSouls).toBeGreaterThan(0);
      expect(node.costStepSouls).toBeGreaterThanOrEqual(0);
      expect(node.bonusPerLevel).toBeGreaterThan(0);
      expect(getMetaUpgradeSpec(node.id)).toBe(node);
      expect(META_UPGRADE_BY_ID[node.id]).toBe(node);

      if (node.kind === 'content_unlock') {
        expect(node.maxLevel).toBe(1);
        expect(node.phase).toBe('p6');
        expect(node.unlocksContentId).toBeTruthy();
      }
    }

    // Unlock node costs align 1:1 with weapons/defenses registries
    expect(getMetaUpgradeCost('unlock_machine_gun', 0)).toBe(
      getWeaponSpec('machine_gun').metaUnlockCost,
    );
    expect(getMetaUpgradeCost('unlock_dark_magic', 0)).toBe(
      getWeaponSpec('dark_magic').metaUnlockCost,
    );
    expect(getMetaUpgradeCost('unlock_stone_wall', 0)).toBe(
      getDefenseSpec('stone_wall').metaUnlockCost,
    );
    expect(getMetaUpgradeCost('unlock_machine_gun', 1)).toBeNull();

    // Multi-level cost escalation & max-level bounds
    const keepCosts = [0, 1, 2, 3, 4].map((lvl) => getMetaUpgradeCost('keep_max_hp', lvl));
    expect(keepCosts).toEqual([45, 75, 105, 135, 165]);
    expect(getMetaUpgradeCost('keep_max_hp', 5)).toBeNull();
    expect(getMetaUpgradeCost('keep_max_hp', -1)).toBeNull();
    expect(getMetaUpgradeCost('keep_max_hp', Number.NaN)).toBeNull();
    expect(getMetaUpgradeCost('keep_max_hp', 1.5)).toBeNull();
    expect(getMetaUpgradeCost('unknown_node', 0)).toBeNull();
    expect(getMetaUpgradeCost('__proto__', 0)).toBeNull();

    // Bonus calculations & clamping
    expect(computeMetaBonuses({})).toEqual({
      extraKeepHp: 0,
      extraStartingGold: 0,
      wallHpMultiplier: 1,
    });

    expect(
      computeMetaBonuses({
        keep_max_hp: 2,
        starting_gold: 3,
        wall_durability: 4,
      }),
    ).toEqual({
      extraKeepHp: 150,
      extraStartingGold: 60,
      wallHpMultiplier: 1.6,
    });

    // Clamps levels beyond maxLevel and ignores invalid/negative/unknown inputs
    expect(
      computeMetaBonuses({
        keep_max_hp: 99,
        starting_gold: -5,
        wall_durability: Number.NaN,
        unknown_key: 10,
      }),
    ).toEqual({
      extraKeepHp: 5 * META_UPGRADE_BY_ID.keep_max_hp.bonusPerLevel,
      extraStartingGold: 0,
      wallHpMultiplier: 1,
    });
  });
});
