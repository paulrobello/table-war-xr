import { describe, expect, it } from 'vitest';
import { getDefenseSpec } from '../src/content/defenses.ts';
import { type EnemyArchetypeId, getEnemySpec, type SeverZone } from '../src/content/enemies.ts';
import { createArenaNavGrid } from '../src/nav/nav-grid.ts';
import { FIXED_DT, type SimEnemy } from '../src/sim/combat-engine.ts';
import { createDefenseStore, type DefenseStore } from '../src/sim/defense-store.ts';
import {
  applyStructureDamage,
  computeStructureDamage,
  computeTurretKillGold,
  createTrapSystem,
  createTurretSystem,
  type ExpansionEnemyView,
  type ExpansionRng,
  findProjectileBlocker,
  getExpansionDamageState,
  getTrapChargesRemaining,
  placeSingleSegment,
  projectilePassesThroughDefense,
  TRAP_BLEED_LINGER_SEC,
  type TrapEvent,
  type TurretEvent,
  trapSpeedMultiplier,
} from '../src/sim/expansion-defenses.ts';

const ARENA = { arenaWidth: 1.6, arenaDepth: 1.2 } as const;
const RICH = 100_000;

function newStore(): DefenseStore {
  return createDefenseStore(ARENA);
}

function enemy(
  id: string,
  archetype: EnemyArchetypeId,
  x: number,
  z: number,
  overrides: Partial<SimEnemy> = {},
): SimEnemy {
  const spec = getEnemySpec(archetype);
  return {
    id,
    archetype,
    state: 'marching',
    x,
    y: 0,
    z,
    yawRadians: 0,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    climbSplineIndex: null,
    climbProgress: 0,
    targetSegmentId: null,
    attackCooldownSec: 0,
    stunnedRemainingSec: 0,
    severedZones: [],
    thrownByPlayer: false,
    hitFlashSec: 0,
    ...overrides,
  };
}

function constRng(value: number): ExpansionRng {
  return { next: () => value };
}

function placeOne(
  store: DefenseStore,
  id: Parameters<typeof placeSingleSegment>[1],
  x: number,
  z: number,
) {
  const res = placeSingleSegment(store, id, x, z, RICH);
  expect(res.reason).toBeUndefined();
  expect(res.ok).toBe(true);
  expect(res.placedSegments).toHaveLength(1);
  const seg = res.placedSegments[0];
  if (!seg) throw new Error('segment not placed');
  return seg;
}

describe('P6-T2 Chain-Link Fence', () => {
  it('lets arrows, bullets and spears pass through while blocking enemies on the nav grid', () => {
    const store = newStore();
    const chain = placeOne(store, 'chain_link', 0.5, 0.3);
    const fence = placeOne(store, 'wooden_fence', -0.5, 0.3);

    for (const kind of ['arrow', 'bullet', 'spear', 'ballista_bolt', 'arcane_orb'] as const) {
      expect(projectilePassesThroughDefense(chain, kind)).toBe(true);
      expect(findProjectileBlocker(store.getAllSegments(), 0.5, 0.1, 0.5, 0.5, kind)).toBeNull();
      expect(findProjectileBlocker(store.getAllSegments(), -0.5, 0.1, -0.5, 0.5, kind)?.id).toBe(
        fence.id,
      );
    }
    // A thrown enemy body is not a mesh-passing projectile.
    expect(
      findProjectileBlocker(store.getAllSegments(), 0.5, 0.1, 0.5, 0.5, 'thrown_enemy')?.id,
    ).toBe(chain.id);

    const navSegs = store.toNavSegments();
    expect(navSegs.map((s) => s.id)).toContain(chain.id);
    const grid = createArenaNavGrid({ width: 1.6, depth: 1.2 });
    grid.setDefenseSegments(navSegs);
    expect(grid.isBlockedAt(chain.centerX, chain.centerZ)).toBe(true);
  });

  it('walks intact -> torn_mesh -> collapsed_breach and then stops nothing', () => {
    const store = newStore();
    const chain = placeOne(store, 'chain_link', 0.5, 0.3);
    expect(getExpansionDamageState(chain)).toBe('intact');
    store.damageSegment(chain.id, chain.maxHp * 0.5);
    expect(getExpansionDamageState(chain)).toBe('torn_mesh');
    const res = store.damageSegment(chain.id, chain.maxHp);
    expect(res.navDirty).toBe(true);
    expect(getExpansionDamageState(chain)).toBe('collapsed_breach');
    expect(
      findProjectileBlocker(store.getAllSegments(), 0.5, 0.1, 0.5, 0.5, 'thrown_enemy'),
    ).toBeNull();
  });
});

describe('P6-T2 Reinforced Stone Wall', () => {
  const stone = getDefenseSpec('stone_wall');

  it('resists Goblin/Orc slashes but takes full Troll and amplified Sapper damage', () => {
    const raw = 100;
    const slashed = raw * (1 - stone.lightSlashResistance);
    expect(
      computeStructureDamage('stone_wall', raw, {
        kind: 'enemy_melee',
        archetype: 'goblin_raider',
      }),
    ).toBeCloseTo(slashed);
    expect(
      computeStructureDamage('stone_wall', raw, { kind: 'enemy_melee', archetype: 'orc_marauder' }),
    ).toBeCloseTo(slashed);
    expect(
      computeStructureDamage('stone_wall', raw, { kind: 'enemy_melee', archetype: 'troll_brute' }),
    ).toBe(raw);
    expect(computeStructureDamage('stone_wall', raw, { kind: 'sapper_blast' })).toBeCloseTo(
      raw * stone.sapperDamageMultiplier,
    );
    expect(stone.sapperDamageMultiplier).toBeGreaterThan(1);
    // Wooden wall has no slash resistance; non-wall defenses take raw damage.
    expect(
      computeStructureDamage('wooden_wall', raw, {
        kind: 'enemy_melee',
        archetype: 'goblin_raider',
      }),
    ).toBe(raw);
    expect(computeStructureDamage('chain_link', raw, { kind: 'sapper_blast' })).toBe(raw);
    expect(computeStructureDamage('stone_wall', -5, { kind: 'generic' })).toBe(0);
  });

  it('needs far more Goblin swings than Troll swings or Sapper blasts to breach', () => {
    function swingsToBreach(
      source: Parameters<typeof applyStructureDamage>[3],
      perHit: number,
    ): number {
      const store = newStore();
      const wall = placeOne(store, 'stone_wall', 0.5, 0.3);
      let hits = 0;
      while (wall.state !== 'breached' && hits < 10_000) {
        applyStructureDamage(store, wall.id, perHit, source);
        hits += 1;
      }
      return hits;
    }
    const goblin = getEnemySpec('goblin_raider');
    const troll = getEnemySpec('troll_brute');
    const sapperBlast = getEnemySpec('skeleton_sapper').sapperBlast;
    if (!sapperBlast) throw new Error('sapper blast spec missing');

    const goblinSwings = swingsToBreach(
      { kind: 'enemy_melee', archetype: 'goblin_raider' },
      goblin.wallDps * goblin.attackIntervalSec,
    );
    const trollSwings = swingsToBreach(
      { kind: 'enemy_melee', archetype: 'troll_brute' },
      troll.wallDps * troll.attackIntervalSec,
    );
    const blasts = swingsToBreach({ kind: 'sapper_blast' }, sapperBlast.wallDamage);

    expect(goblinSwings).toBe(
      Math.ceil(
        stone.maxHp /
          (goblin.wallDps * goblin.attackIntervalSec * (1 - stone.lightSlashResistance)),
      ),
    );
    expect(trollSwings).toBe(Math.ceil(stone.maxHp / (troll.wallDps * troll.attackIntervalSec)));
    expect(blasts).toBe(
      Math.ceil(stone.maxHp / (sapperBlast.wallDamage * stone.sapperDamageMultiplier)),
    );
    expect(goblinSwings).toBeGreaterThan(trollSwings * 10);
    expect(blasts).toBeLessThan(trollSwings);
  });

  it('walks intact -> cracked_masonry -> rubble_breach and blocks every projectile until breached', () => {
    const store = newStore();
    const wall = placeOne(store, 'stone_wall', 0.5, 0.3);
    expect(projectilePassesThroughDefense(wall, 'arrow')).toBe(false);
    store.damageSegment(wall.id, wall.maxHp * 0.5);
    expect(getExpansionDamageState(wall)).toBe('cracked_masonry');
    store.damageSegment(wall.id, wall.maxHp);
    expect(getExpansionDamageState(wall)).toBe('rubble_breach');
    expect(projectilePassesThroughDefense(wall, 'arrow')).toBe(true);
    // MVP defenses keep their generic state names.
    const fence = placeOne(store, 'wooden_fence', -0.5, 0.3);
    store.damageSegment(fence.id, fence.maxHp * 0.5);
    expect(getExpansionDamageState(fence)).toBe('splintered');
  });
});

describe('P6-T2 Spike Trap & Barbed Wire', () => {
  for (const trapId of ['spike_trap', 'barbed_wire'] as const) {
    const spec = getDefenseSpec(trapId);

    it(`${trapId}: low nav detour cost, absent from nav walls, 45% slow + bleed`, () => {
      expect(spec.navTraversalCost).toBeLessThan(getDefenseSpec('wooden_fence').navTraversalCost);
      expect(spec.slowRatio).toBe(0.45);
      expect(trapSpeedMultiplier(spec)).toBeCloseTo(0.55, 10);

      const store = newStore();
      const trap = placeOne(store, trapId, 0.5, 0.3);
      expect(store.toNavSegments().map((s) => s.id)).not.toContain(trap.id);

      const traps = createTrapSystem({ store, rng: constRng(0.99) });
      const victim = enemy('e1', 'orc_marauder', 0.5, 0.3);
      let totalBleed = 0;
      for (let i = 0; i < 30; i += 1) {
        const res = traps.step([victim], FIXED_DT);
        const effect = res.effects.find((e) => e.enemyId === 'e1');
        expect(effect?.speedMultiplier).toBeCloseTo(0.55, 10);
        totalBleed += effect?.bleedDamage ?? 0;
      }
      expect(totalBleed).toBeCloseTo(spec.dps * 30 * FIXED_DT, 6);

      // Step off: bleed lingers but slow ends.
      victim.x = -0.5;
      let lingerBleed = 0;
      for (let i = 0; i < 120; i += 1) {
        const effect = traps.step([victim], FIXED_DT).effects.find((e) => e.enemyId === 'e1');
        if (effect) expect(effect.speedMultiplier).toBe(1);
        lingerBleed += effect?.bleedDamage ?? 0;
      }
      expect(lingerBleed).toBeCloseTo(spec.dps * TRAP_BLEED_LINGER_SEC, 6);
    });

    it(`${trapId}: consumes one charge per contact entry and depletes cleanly`, () => {
      const store = newStore();
      const trap = placeOne(store, trapId, 0.5, 0.3);
      const traps = createTrapSystem({ store, rng: constRng(0.99) });
      const victim = enemy('e1', 'troll_brute', 0.5, 0.3);
      expect(getTrapChargesRemaining(trap)).toBe(spec.maxTriggerCharges);

      // Lingering 30 ticks costs exactly one charge.
      const lingerEvents: TrapEvent[] = [];
      for (let i = 0; i < 30; i += 1) lingerEvents.push(...traps.step([victim], FIXED_DT).events);
      expect(lingerEvents.filter((e) => e.type === 'trap_triggered')).toHaveLength(1);
      expect(getTrapChargesRemaining(trap)).toBe(spec.maxTriggerCharges - 1);

      // Each re-entry costs another charge.
      const allEvents: TrapEvent[] = [];
      for (let entry = 1; entry < spec.maxTriggerCharges; entry += 1) {
        victim.x = -0.5;
        traps.step([victim], FIXED_DT);
        victim.x = 0.5;
        allEvents.push(...traps.step([victim], FIXED_DT).events);
        expect(getTrapChargesRemaining(trap)).toBe(spec.maxTriggerCharges - 1 - entry);
      }
      expect(trap.state).toBe('breached');
      expect(trap.hp).toBe(0);
      expect(allEvents.filter((e) => e.type === 'trap_depleted')).toEqual([
        { type: 'trap_depleted', segmentId: trap.id },
      ]);
      // Depleted traps neither slow nor bleed fresh victims, and never dirty the nav grid.
      const fresh = enemy('e2', 'goblin_raider', 0.5, 0.3);
      const after = traps.step([fresh], FIXED_DT);
      expect(after.effects.find((e) => e.enemyId === 'e2')).toBeUndefined();
      expect(after.events).toHaveLength(0);
      expect(store.toNavSegments().map((s) => s.id)).not.toContain(trap.id);
    });

    it(`${trapId}: leg-sever risk is rolled on entry and skips already-severed legs`, () => {
      const store = newStore();
      placeOne(store, trapId, 0.5, 0.3);

      const lucky = createTrapSystem({ store, rng: constRng(0.99) });
      const safe = lucky.step([enemy('e1', 'goblin_raider', 0.5, 0.3)], FIXED_DT);
      expect(safe.events.some((e) => e.type === 'trap_leg_severed')).toBe(false);

      const unlucky = createTrapSystem({ store, rng: constRng(0) });
      const victim = enemy('e2', 'goblin_raider', 0.5, 0.3, { severedZones: ['left_leg'] });
      const res = unlucky.step([victim], FIXED_DT);
      const severed = res.events.filter((e) => e.type === 'trap_leg_severed');
      expect(severed).toHaveLength(1);
      expect(severed[0]).toMatchObject({ enemyId: 'e2', zone: 'right_leg' satisfies SeverZone });
      expect(res.effects.find((e) => e.enemyId === 'e2')?.severedZones).toEqual(['right_leg']);

      const legless = enemy('e3', 'goblin_raider', 0.5, 0.3, {
        severedZones: ['left_leg', 'right_leg'],
      });
      expect(
        unlucky.step([legless], FIXED_DT).events.some((e) => e.type === 'trap_leg_severed'),
      ).toBe(false);
    });
  }

  it('ignores grabbed/dead enemies and clears contact tracking on reset', () => {
    const store = newStore();
    const trap = placeOne(store, 'spike_trap', 0.5, 0.3);
    const traps = createTrapSystem({ store, rng: constRng(0.99) });
    const held = enemy('e1', 'goblin_raider', 0.5, 0.3, { state: 'grabbed' });
    const dead = enemy('e2', 'goblin_raider', 0.5, 0.3, { state: 'dead', hp: 0 });
    expect(traps.step([held, dead], FIXED_DT).effects).toHaveLength(0);
    expect(getTrapChargesRemaining(trap)).toBe(12);

    const walker = enemy('e3', 'goblin_raider', 0.5, 0.3);
    traps.step([walker], FIXED_DT);
    traps.reset();
    traps.step([walker], FIXED_DT);
    expect(getTrapChargesRemaining(trap)).toBe(10);
  });
});

describe('P6-T2 Automated Ballista / Arcane Turret', () => {
  const turretSpec = getDefenseSpec('ballista_turret');
  const SLOTS = [
    [-0.6, -0.45],
    [-0.25, -0.45],
    [0.25, -0.45],
    [0.6, -0.45],
  ] as const;

  function placeFour(store: DefenseStore): string[] {
    return SLOTS.map(([x, z]) => placeOne(store, 'ballista_turret', x, z).id);
  }

  it('caps active turrets at 4 and rejects the 5th placement cleanly', () => {
    expect(turretSpec.maxActiveCount).toBe(4);
    const store = newStore();
    placeFour(store);
    const before = store.getAllSegments().length;
    const fifth = placeSingleSegment(store, 'ballista_turret', 0, 0.45, RICH);
    expect(fifth.ok).toBe(false);
    expect(fifth.reason).toMatch(/cap \(4\)/);
    expect(fifth.goldCost).toBe(0);
    expect(fifth.events).toHaveLength(0);
    expect(store.getAllSegments()).toHaveLength(before);
    expect(createTurretSystem({ store }).getActiveTurrets()).toHaveLength(4);
  });

  it('frees a slot when a turret is destroyed but refuses a rebuild that would exceed the cap', () => {
    const store = newStore();
    const ids = placeFour(store);
    const victimId = ids[0] ?? '';
    store.damageSegment(victimId, 10_000);
    expect(createTurretSystem({ store }).getActiveTurrets()).toHaveLength(3);

    const replacement = placeSingleSegment(store, 'ballista_turret', 0, 0.45, RICH);
    expect(replacement.ok).toBe(true);

    const rebuild = store.rebuildBreachedSegment(victimId, RICH);
    expect(rebuild.ok).toBe(false);
    expect(rebuild.reason).toMatch(/cap \(4\)/);
    expect(store.getSegment(victimId)?.state).toBe('breached');
    expect(createTurretSystem({ store }).getActiveTurrets()).toHaveLength(4);
  });

  it('tracks the nearest valid enemy in range, skipping grabbed, dead and out-of-range enemies', () => {
    const store = newStore();
    const turret = placeOne(store, 'ballista_turret', -0.6, -0.45);
    const turrets = createTurretSystem({ store });
    const enemies = [
      enemy('held', 'goblin_raider', -0.6, -0.4, { state: 'grabbed' }),
      enemy('corpse', 'goblin_raider', -0.58, -0.45, { state: 'dead', hp: 0 }),
      enemy('far', 'goblin_raider', 0.6, 0.5),
      enemy('orc', 'orc_marauder', -0.2, -0.45),
      enemy('gob', 'goblin_raider', -0.4, -0.45),
    ];
    expect(turrets.acquireTarget(turret, enemies)?.id).toBe('gob');
    expect(turrets.acquireTarget(turret, [enemies[2] as SimEnemy])).toBeNull();
  });

  it('fires pooled bolts on cooldown, awards reduced gold and emits ragdoll kills', () => {
    const store = newStore();
    const turret = placeOne(store, 'ballista_turret', -0.6, -0.45);
    const turrets = createTurretSystem({ store });
    const gob = enemy('gob', 'goblin_raider', -0.4, -0.45);
    const orc = enemy('orc', 'orc_marauder', -0.3, -0.45);
    const roster: ExpansionEnemyView[] = [gob, orc];

    const events: TurretEvent[] = [];
    const steps = Math.ceil((turretSpec.fireIntervalSec * 2 + 0.5) / FIXED_DT);
    for (let i = 0; i < steps; i += 1) events.push(...turrets.step(roster, FIXED_DT));

    const fired = events.filter((e) => e.type === 'turret_fired');
    expect(fired.length).toBe(3);
    expect(fired[0]).toMatchObject({
      turretSegmentId: turret.id,
      targetEnemyId: 'gob',
      kind: 'ballista_bolt',
    });
    expect(fired[1]).toMatchObject({ targetEnemyId: 'orc' });
    // Pooled: the released bolt id is reused by the next shot.
    expect(fired[1]?.projectileId).toBe(fired[0]?.projectileId);

    const kills = events.filter((e) => e.type === 'turret_kill');
    expect(kills).toHaveLength(2);
    const gobKill = kills.find((e) => e.enemyId === 'gob');
    expect(gobKill).toMatchObject({
      ragdoll: true,
      weaponId: 'ballista_turret',
      archetype: 'goblin_raider',
    });
    expect(gobKill?.goldAwarded).toBe(
      Math.floor(getEnemySpec('goblin_raider').goldReward * turretSpec.goldRewardMultiplier),
    );
    expect(gobKill?.goldAwarded).toBeLessThan(getEnemySpec('goblin_raider').goldReward);
    expect(computeTurretKillGold('troll_brute')).toBe(27);
    expect(gob.hp).toBe(0);
    expect(orc.hp).toBe(0);

    // Cooldown spacing between consecutive shots matches the spec interval.
    const fireTicks: number[] = [];
    const t2 = createTurretSystem({ store });
    const troll = enemy('troll', 'troll_brute', -0.4, -0.45);
    for (let i = 0; i < steps; i += 1) {
      if (t2.step([troll], FIXED_DT).some((e) => e.type === 'turret_fired')) fireTicks.push(i);
    }
    expect(fireTicks.length).toBeGreaterThanOrEqual(2);
    const gap = ((fireTicks[1] ?? 0) - (fireTicks[0] ?? 0)) * FIXED_DT;
    expect(gap).toBeCloseTo(turretSpec.fireIntervalSec, 1);
  });

  it('holds fire when the projectile pool is exhausted and resumes after release', () => {
    const store = newStore();
    placeOne(store, 'ballista_turret', -0.6, -0.45);
    placeOne(store, 'ballista_turret', -0.25, -0.45);
    const turrets = createTurretSystem({ store, poolSize: 1, projectileKind: 'arcane_orb' });
    const troll = enemy('troll', 'troll_brute', -0.42, -0.2);

    const first = turrets.step([troll], FIXED_DT);
    const fired = first.filter((e) => e.type === 'turret_fired');
    expect(fired).toHaveLength(1);
    expect(fired[0]?.kind).toBe('arcane_orb');
    expect(turrets.getProjectiles().filter((p) => p.active)).toHaveLength(1);

    const later: TurretEvent[] = [];
    for (let i = 0; i < 30; i += 1) later.push(...turrets.step([troll], FIXED_DT));
    expect(later.some((e) => e.type === 'turret_projectile_hit')).toBe(true);
    const secondShot = later.find((e) => e.type === 'turret_fired');
    expect(secondShot?.turretSegmentId).not.toBe(fired[0]?.turretSegmentId);
    expect(secondShot?.projectileId).toBe(fired[0]?.projectileId);
  });

  it('expires in-flight bolts whose target was grabbed mid-flight', () => {
    const store = newStore();
    placeOne(store, 'ballista_turret', -0.6, -0.45);
    const turrets = createTurretSystem({ store });
    const gob = enemy('gob', 'goblin_raider', 0.1, -0.45);
    turrets.step([gob], FIXED_DT);
    gob.state = 'grabbed';
    const res = turrets.step([gob], FIXED_DT);
    expect(res.some((e) => e.type === 'turret_projectile_expired')).toBe(true);
    expect(gob.hp).toBe(getEnemySpec('goblin_raider').maxHp);
  });
});

describe('P6-T2 localized breach flow-field updates', () => {
  it('re-stamps the nav grid on a stone wall breach and only opens the breached gap', () => {
    const store = newStore();
    const placed = store.placePolyline(
      'stone_wall',
      [
        { x: -0.8, z: 0.35 },
        { x: 0.8, z: 0.35 },
      ],
      RICH,
    );
    expect(placed.ok).toBe(true);
    const segs = placed.placedSegments;
    expect(segs.length).toBeGreaterThanOrEqual(5);

    const grid = createArenaNavGrid({ width: 1.6, depth: 1.2 });
    grid.setDefenseSegments(store.toNavSegments());
    const gapIdx = Math.floor(segs.length / 2) + 1;
    const gap = segs[gapIdx];
    const left = segs[gapIdx - 1];
    const right = segs[gapIdx + 1];
    if (!gap || !left || !right) throw new Error('wall too short');

    const behindZ = 0.47;
    const before = grid.sampleDirection(gap.centerX, behindZ);
    const revisionBefore = grid.revision;
    expect(grid.isBlockedAt(gap.centerX, gap.centerZ)).toBe(true);

    let breached = false;
    let swings = 0;
    while (!breached && swings < 100) {
      const res = applyStructureDamage(
        store,
        gap.id,
        60.75,
        { kind: 'enemy_melee', archetype: 'troll_brute' },
        grid,
      );
      breached = res.events.some((e) => e.type === 'segment_breached');
      if (!breached) expect(res.navDirty).toBe(false);
      swings += 1;
    }
    expect(breached).toBe(true);
    expect(grid.revision).toBeGreaterThan(revisionBefore);

    const after = grid.sampleDirection(gap.centerX, behindZ);
    expect(after.distanceToGoal).toBeLessThan(before.distanceToGoal);
    expect(grid.isBlockedAt(gap.centerX, gap.centerZ)).toBe(false);
    expect(grid.isBlockedAt(left.centerX, left.centerZ)).toBe(true);
    expect(grid.isBlockedAt(right.centerX, right.centerZ)).toBe(true);

    // Walking the flow field from behind the gap crosses the wall line without touching a wall cell.
    let x = gap.centerX;
    let z = behindZ;
    let crossed = false;
    for (let i = 0; i < 40 && !crossed; i += 1) {
      const sample = grid.sampleDirection(x, z);
      expect(sample.blockingSegmentId).toBeNull();
      x += sample.dirX * 0.02;
      z += sample.dirZ * 0.02;
      crossed = z < gap.centerZ - 0.05;
    }
    expect(crossed).toBe(true);
  });

  it('only dirties the nav grid for movement-blocking defenses', () => {
    const store = newStore();
    const trap = placeOne(store, 'barbed_wire', 0.5, 0.3);
    const fence = placeOne(store, 'chain_link', -0.5, 0.3);
    let revisions = 0;
    const grid = { setDefenseSegments: () => (revisions += 1) };
    const trapBreach = applyStructureDamage(store, trap.id, 10_000, { kind: 'generic' }, grid);
    expect(trapBreach.events.some((e) => e.type === 'segment_breached')).toBe(true);
    expect(trapBreach.navDirty).toBe(false);
    expect(revisions).toBe(0);
    expect(store.toNavSegments().map((s) => s.id)).toEqual([fence.id]);
    applyStructureDamage(store, fence.id, 10_000, { kind: 'generic' }, grid);
    expect(revisions).toBe(1);
    expect(store.toNavSegments().find((s) => s.id === fence.id)?.breached).toBe(true);
  });
});
