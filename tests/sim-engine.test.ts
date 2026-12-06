import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getDefenseSpec } from '../src/content/defenses.ts';
import { getEnemySpec } from '../src/content/enemies.ts';
import { BASE_KEEP_MAX_HP, BASE_STARTING_GOLD } from '../src/content/meta-tree.ts';
import { getWeaponSpec, type WeaponId } from '../src/content/weapons.ts';
import {
  type CombatEngine,
  createCombatEngine,
  FIXED_DT,
  type SimEnemy,
  type SimEvent,
} from '../src/sim/combat-engine.ts';
import { createDefenseStore, subdividePolylineToSegments } from '../src/sim/defense-store.ts';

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

function advanceSteps(engine: CombatEngine, ticks: number, collected: SimEvent[]): void {
  for (let i = 0; i < ticks; i += 1) {
    collected.push(...engine.step(FIXED_DT));
  }
}

function findEnemyByArchetype(
  engine: CombatEngine,
  archetype: SimEnemy['archetype'],
): SimEnemy | undefined {
  return engine.getSnapshot().activeEnemies.find((e) => e.archetype === archetype);
}

describe('P2-T4 Authoritative Pure-TS Combat Simulation Engine', () => {
  it('enforces pure TypeScript in src/sim/ with zero three or @dimforge/rapier3d-compat imports', () => {
    const simDir = join(repoRoot, 'src', 'sim');
    const simFiles = listTsFiles(simDir);
    const relativeNames = simFiles.map((f) => f.slice(simDir.length + 1)).sort();

    expect(relativeNames).toEqual([
      'combat-engine.ts',
      'defense-store.ts',
      'expansion-defenses.ts',
    ]);

    for (const filePath of simFiles) {
      const source = readFileSync(filePath, 'utf8');
      expect(source).not.toMatch(/from\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/import\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/from\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/import\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/require\(\s*['"](?:three|@dimforge\/rapier3d-compat)/);
      expect(source).not.toMatch(/import\(\s*['"](?:three|@dimforge\/rapier3d-compat)/);
    }
  });

  it('subdivides polylines into 0.22 m segments, snaps endpoints within 0.06 m, and validates placement bounds/Keep clearance/overlap', () => {
    // 0.88 m straight line -> 4 exact 0.22 m segments
    const straight = subdividePolylineToSegments([
      { x: -0.44, z: -0.44 },
      { x: 0.44, z: -0.44 },
    ]);
    expect(straight).toHaveLength(4);
    for (const seg of straight) {
      expect(seg.widthMeters).toBeCloseTo(0.22, 6);
    }

    // Endpoint snapping within 0.06 m onto existing segment endpoints
    const existingEndpoints = [
      { x: 0.44, z: -0.44 },
      { x: -0.44, z: -0.44 },
    ];
    const snapped = subdividePolylineToSegments(
      [
        { x: 0.46, z: -0.42 }, // dist ~0.028 m <= 0.06 m -> snaps to (0.44, -0.44)
        { x: 0.44, z: 0.44 },
      ],
      0.22,
      existingEndpoints,
      0.06,
    );
    expect(snapped[0]?.startX).toBe(0.44);
    expect(snapped[0]?.startZ).toBe(-0.44);
    expect(snapped).toHaveLength(4);

    // Store placement checks: Keep clearance, arena bounds, overlap, insufficient gold
    const store = createDefenseStore({ arenaWidth: 1.6, arenaDepth: 1.2 });

    // Overlaps 0.28 x 0.28 m Keep footprint
    const throughKeep = store.placePolyline(
      'wooden_wall',
      [
        { x: -0.3, z: 0 },
        { x: 0.3, z: 0 },
      ],
      500,
    );
    expect(throughKeep.ok).toBe(false);
    expect(throughKeep.reason).toContain('Keep');

    // Out of arena bounds
    const outOfBounds = store.placePolyline(
      'wooden_fence',
      [
        { x: -0.95, z: -0.4 },
        { x: -0.95, z: 0.4 },
      ],
      500,
    );
    expect(outOfBounds.ok).toBe(false);
    expect(outOfBounds.reason).toContain('bounds');

    // Valid placement
    const placed = store.placePolyline(
      'wooden_fence',
      [
        { x: -0.22, z: -0.33 },
        { x: 0.22, z: -0.33 },
      ],
      100,
    );
    expect(placed.ok).toBe(true);
    expect(placed.placedSegments).toHaveLength(2);
    expect(placed.goldCost).toBe(30);

    // Identical non-breached overlap rejected
    const duplicate = store.placePolyline(
      'wooden_fence',
      [
        { x: -0.22, z: -0.33 },
        { x: 0.22, z: -0.33 },
      ],
      100,
    );
    expect(duplicate.ok).toBe(false);
    expect(duplicate.reason).toContain('overlaps');

    // Nearest segment, getSegment, getAllSegments, and reset()
    const firstSeg = placed.placedSegments[0];
    if (!firstSeg) throw new Error('Expected firstSeg');
    expect(store.getSegment(firstSeg.id)).toBeDefined();
    expect(store.getAllSegments()).toHaveLength(2);
    expect(store.findNearestSegment(firstSeg.centerX, firstSeg.centerZ, 0.05)?.id).toBe(
      firstSeg.id,
    );
    expect(store.findNearestSegment(0.7, 0.5, 0.05)).toBeUndefined();
    store.reset();
    expect(store.getAllSegments()).toHaveLength(0);

    // Insufficient gold rejected
    const broke = store.placePolyline(
      'wooden_wall',
      [
        { x: -0.22, z: 0.33 },
        { x: 0.22, z: 0.33 },
      ],
      40,
    );
    expect(broke.ok).toBe(false);
    expect(broke.goldCost).toBe(80);
    expect(broke.reason).toContain('gold');
  });

  it('always rejects Keep repair and repairs damaged non-breached segments while requiring full-cost rebuild on breached segments', () => {
    const engine = createCombatEngine({
      seed: 101,
      initialStartingGold: 300,
      metaUpgradeLevels: { keep_max_hp: 2, wall_durability: 1 },
    });

    expect(engine.getSnapshot().keepMaxHp).toBe(BASE_KEEP_MAX_HP + 150);
    expect(engine.repairKeep()).toEqual({
      ok: false,
      reason: 'Keep cannot be repaired mid-run',
    });

    const fenceSpec = getDefenseSpec('wooden_fence');
    const wallSpec = getDefenseSpec('wooden_wall');

    const placed = engine.placeDefensePolyline('wooden_wall', [
      { x: -0.22, z: 0.33 },
      { x: 0.22, z: 0.33 },
    ]);
    expect(placed.ok).toBe(true);
    expect(placed.placedSegments).toHaveLength(2);

    const seg0 = placed.placedSegments[0];
    const seg1 = placed.placedSegments[1];
    if (!seg0 || !seg1) throw new Error('Expected 2 placed segments');

    // +15% wall durability from metaUpgradeLevels.wall_durability = 1
    expect(seg0.maxHp).toBe(Math.round(wallSpec.maxHp * 1.15));
    expect(seg0.state).toBe('intact');

    // Damage seg0 to splintered (<= 55% HP)
    const dmg1 = engine.defenseStore.damageSegment(seg0.id, 160, 'enemy-test');
    expect(dmg1.navDirty).toBe(false);
    expect(seg0.state).toBe('splintered');

    // Repair damaged non-breached segment for ceil(missingHp * repairCostPerHp)
    const expectedRepairCost = Math.ceil((seg0.maxHp - seg0.hp) * wallSpec.repairCostPerHp);
    const goldBeforeRepair = engine.getSnapshot().gold;
    const repairRes = engine.repairDefenseSegment(seg0.id);
    expect(repairRes.ok).toBe(true);
    expect(repairRes.goldCost).toBe(expectedRepairCost);
    expect(seg0.hp).toBe(seg0.maxHp);
    expect(seg0.state).toBe('intact');
    expect(engine.getSnapshot().gold).toBe(goldBeforeRepair - expectedRepairCost);

    // Breach seg1 completely
    const breachRes = engine.defenseStore.damageSegment(seg1.id, seg1.maxHp + 50, 'enemy-test');
    expect(breachRes.navDirty).toBe(true);
    expect(seg1.hp).toBe(0);
    expect(seg1.state).toBe('breached');

    // Breached segment MUST reject repair
    const breachedRepair = engine.repairDefenseSegment(seg1.id);
    expect(breachedRepair.ok).toBe(false);

    // Breached segment MUST rebuild at full goldCost
    const goldBeforeRebuild = engine.getSnapshot().gold;
    const rebuildRes = engine.rebuildDefenseSegment(seg1.id);
    expect(rebuildRes.ok).toBe(true);
    expect(rebuildRes.goldCost).toBe(wallSpec.goldCost);
    expect(seg1.hp).toBe(seg1.maxHp);
    expect(seg1.state).toBe('intact');
    expect(engine.getSnapshot().gold).toBe(goldBeforeRebuild - wallSpec.goldCost);
    expect(fenceSpec.goldCost).toBe(15);
  });

  it('stops enemies at an enclosed wall ring, breaches only the targeted segment, and funnels nearby enemies through the breach', () => {
    const engine = createCombatEngine({
      seed: 777,
      initialStartingGold: 1000,
      arena: {
        width: 2.0,
        depth: 2.0,
        elevated: false,
        climbEdges: [],
      },
      portalCount: 4,
    });

    // Build an enclosed 4-sided wall ring around Keep at halfSpan = 0.33 m (3 x 0.22 m per side = 12 segments).
    const north = engine.placeDefensePolyline('wooden_fence', [
      { x: -0.33, z: -0.33 },
      { x: 0.33, z: -0.33 },
    ]);
    const east = engine.placeDefensePolyline('wooden_fence', [
      { x: 0.33, z: -0.33 },
      { x: 0.33, z: 0.33 },
    ]);
    const south = engine.placeDefensePolyline('wooden_fence', [
      { x: 0.33, z: 0.33 },
      { x: -0.33, z: 0.33 },
    ]);
    const west = engine.placeDefensePolyline('wooden_fence', [
      { x: -0.33, z: 0.33 },
      { x: -0.33, z: -0.33 },
    ]);

    expect(north.ok && east.ok && south.ok && west.ok).toBe(true);
    expect(engine.getSnapshot().defenses).toHaveLength(12);

    const events: SimEvent[] = [];
    const startRes = engine.startWave(true);
    expect(startRes.ok).toBe(true);
    events.push(...engine.step(0));

    // Advance until enemies reach the enclosed ring and begin breaching one segment.
    let sawBreach = false;
    let breachedSegmentId = '';
    for (let tick = 0; tick < 60 * 30; tick += 1) {
      const stepEvents = engine.step(FIXED_DT);
      events.push(...stepEvents);
      for (const ev of stepEvents) {
        if (ev.type === 'defense_event' && ev.event.type === 'segment_breached') {
          sawBreach = true;
          breachedSegmentId = ev.event.segmentId;
        }
      }
      if (sawBreach) break;
    }

    expect(sawBreach).toBe(true);
    expect(breachedSegmentId.length).toBeGreaterThan(0);

    // Keep must still be completely untouched at full HP at the moment of first breach!
    expect(engine.getSnapshot().keepHp).toBe(BASE_KEEP_MAX_HP);

    // Majority of ring segments remain intact/standing while the targeted segment is breached.
    const defensesAfterBreach = engine.getSnapshot().defenses;
    const breachedCount = defensesAfterBreach.filter((s) => s.state === 'breached').length;
    const intactCount = defensesAfterBreach.filter((s) => s.state === 'intact').length;
    expect(breachedCount).toBe(1);
    expect(intactCount).toBeGreaterThanOrEqual(8);

    // Confirm nav-grid sample from outside the breached segment now funnels directly through the breach without hitting any wall.
    const breachedSeg = engine.defenseStore.getSegment(breachedSegmentId);
    if (!breachedSeg) throw new Error('Expected breached segment');
    const outsideDist = Math.hypot(breachedSeg.centerX, breachedSeg.centerZ);
    const probeX = (breachedSeg.centerX / outsideDist) * (outsideDist + 0.25);
    const probeZ = (breachedSeg.centerZ / outsideDist) * (outsideDist + 0.25);

    let x = probeX;
    let z = probeZ;
    let reachedGoal = false;
    for (let s = 0; s < 120; s += 1) {
      const nav = engine.navGrid.sampleDirection(x, z);
      if (nav.inGoal) {
        reachedGoal = true;
        break;
      }
      expect(nav.blockingSegmentId).toBeNull();
      x += nav.dirX * 0.035;
      z += nav.dirZ * 0.035;
    }
    expect(reachedGoal).toBe(true);

    // Continue stepping until enemies march through the breach and strike the Keep!
    let keepDamaged = false;
    for (let tick = 0; tick < 60 * 15; tick += 1) {
      const stepEvents = engine.step(FIXED_DT);
      if (stepEvents.some((e) => e.type === 'keep_damaged')) {
        keepDamaged = true;
        break;
      }
    }
    expect(keepDamaged).toBe(true);
    expect(engine.getSnapshot().keepHp).toBeLessThan(BASE_KEEP_MAX_HP);
  });

  it('detonates Skeleton Sapper kegs against walls when marching AND against enemy packs when thrown by the player', () => {
    // 1. Enemy-triggered wall detonation on Wave 3 (first wave with skeleton_sapper)
    const wallEngine = createCombatEngine({
      seed: 303,
      initialStartingGold: 1000,
      arena: { width: 2.0, depth: 2.0, elevated: false, climbEdges: [] },
    });

    const ringNorth = wallEngine.placeDefensePolyline('wooden_wall', [
      { x: -0.33, z: -0.33 },
      { x: 0.33, z: -0.33 },
    ]);
    const ringEast = wallEngine.placeDefensePolyline('wooden_wall', [
      { x: 0.33, z: -0.33 },
      { x: 0.33, z: 0.33 },
    ]);
    const ringSouth = wallEngine.placeDefensePolyline('wooden_wall', [
      { x: 0.33, z: 0.33 },
      { x: -0.33, z: 0.33 },
    ]);
    const ringWest = wallEngine.placeDefensePolyline('wooden_wall', [
      { x: -0.33, z: 0.33 },
      { x: -0.33, z: -0.33 },
    ]);
    expect(ringNorth.ok && ringEast.ok && ringSouth.ok && ringWest.ok).toBe(true);

    // Fast-forward waves 1 and 2 by killing all spawned enemies cleanly to reach Wave 3
    for (let w = 1; w <= 2; w += 1) {
      wallEngine.startWave(true);
      for (let t = 0; t < 60 * 40; t += 1) {
        for (const e of wallEngine.getSnapshot().activeEnemies) {
          wallEngine.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 200,
            impulse: [0, 0, -5],
            weaponId: 'handgun',
          });
        }
        wallEngine.step(FIXED_DT);
        if (wallEngine.getSnapshot().runState === 'intermission') break;
      }
    }

    // Start Wave 3 (contains skeleton_sapper)
    const w3Start = wallEngine.startWave(true);
    expect(w3Start.waveNumber).toBe(3);

    let wallBlastEvent: Extract<SimEvent, { type: 'sapper_exploded' }> | undefined;
    for (let t = 0; t < 60 * 35; t += 1) {
      const evs = wallEngine.step(FIXED_DT);
      for (const ev of evs) {
        if (ev.type === 'sapper_exploded' && !ev.playerThrown) {
          wallBlastEvent = ev;
        }
      }
      if (wallBlastEvent) break;
    }

    expect(wallBlastEvent).toBeDefined();
    expect(wallBlastEvent?.playerThrown).toBe(false);
    expect(wallBlastEvent?.damagedSegmentIds.length).toBeGreaterThanOrEqual(1);
    expect(wallBlastEvent?.radiusMeters).toBe(0.28);

    // 2. Player-thrown Sapper detonation against an enemy cluster
    const throwEngine = createCombatEngine({ seed: 404, initialStartingGold: 200 });
    for (let w = 1; w <= 2; w += 1) {
      throwEngine.startWave(true);
      for (let t = 0; t < 60 * 40; t += 1) {
        for (const e of throwEngine.getSnapshot().activeEnemies) {
          throwEngine.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 200,
            impulse: [0, 0, -5],
            weaponId: 'handgun',
          });
        }
        throwEngine.step(FIXED_DT);
        if (throwEngine.getSnapshot().runState === 'intermission') break;
      }
    }

    throwEngine.startWave(true);
    let sapper: SimEnemy | undefined;
    const victims: SimEnemy[] = [];

    for (let t = 0; t < 60 * 35; t += 1) {
      throwEngine.step(FIXED_DT);
      const active = throwEngine.getSnapshot().activeEnemies;
      sapper = active.find((e) => e.archetype === 'skeleton_sapper');
      if (sapper && active.length >= 4) {
        for (const other of active) {
          if (other.id !== sapper.id) victims.push(other);
        }
        break;
      }
    }

    if (!sapper || victims.length < 2) {
      throw new Error('Expected sapper and nearby cluster enemies in wave 3');
    }

    // Grab the sapper, cluster 2 victims near (0.4, 0, 0.2), and throw the sapper onto them!
    expect(throwEngine.canOneHandGrab(sapper.id)).toBe(true);
    expect(throwEngine.setEnemyGrabbed(sapper.id, true).ok).toBe(true);

    const v0 = victims[0];
    const v1 = victims[1];
    if (!v0 || !v1) throw new Error('Expected 2 victim enemies');
    throwEngine.setEnemyPose(v0.id, 0.4, 0, 0.2);
    throwEngine.setEnemyPose(v1.id, 0.48, 0, 0.24);

    expect(throwEngine.releaseEnemyThrow(sapper.id, 3.0, 1.0, 2.0).ok).toBe(true);
    const impactRes = throwEngine.reportThrowImpact(sapper.id, { x: 0.42, y: 0, z: 0.21 }, 4.2);

    expect(impactRes.ok).toBe(true);
    expect(impactRes.sapperDetonated).toBe(true);
    const blast = impactRes.events.find(
      (e): e is Extract<SimEvent, { type: 'sapper_exploded' }> => e.type === 'sapper_exploded',
    );
    expect(blast).toBeDefined();
    expect(blast?.playerThrown).toBe(true);
    expect(blast?.damagedEnemyIds).toContain(v0.id);
    expect(blast?.damagedEnemyIds).toContain(v1.id);
    expect(throwEngine.getEnemy(sapper.id)?.state).toBe('dead');
  });

  it('enforces Troll Brute <= 45% HP grab threshold, 5-seam dismemberment, edge-throw kills, and deterministic 15-wave survival + Keep destruction game_over', () => {
    const config = {
      seed: 20261204,
      metaUpgradeLevels: { starting_gold: 2 },
    };

    const engineA = createCombatEngine(config);
    const engineB = createCombatEngine(config);

    const eventsA: SimEvent[] = [];
    const eventsB: SimEvent[] = [];

    // Verify starting gold includes meta upgrade (+40g)
    expect(engineA.getSnapshot().gold).toBe(BASE_STARTING_GOLD + 40);

    // Step initial prep & verify early-start bonus
    const start1A = engineA.startWave(true);
    const start1B = engineB.startWave(true);
    expect(start1A.earlyBonusGold).toBeGreaterThan(0);
    expect(start1A.earlyBonusGold).toBe(start1B.earlyBonusGold);

    // Play Wave 1 manually enough to verify dismemberment & edge-throw on Goblins
    let testedGoblinDismember = false;
    let testedEdgeThrow = false;
    let testedHeadDecap = false;
    let testedTorsoSplit = false;

    for (let t = 0; t < 60 * 30; t += 1) {
      advanceSteps(engineA, 1, eventsA);
      advanceSteps(engineB, 1, eventsB);

      const goblinsA = engineA
        .getSnapshot()
        .activeEnemies.filter((e) => e.archetype === 'goblin_raider');
      const goblinsB = engineB
        .getSnapshot()
        .activeEnemies.filter((e) => e.archetype === 'goblin_raider');

      if (!testedGoblinDismember && goblinsA.length >= 1 && goblinsB.length >= 1) {
        const gA = goblinsA[0];
        const gB = goblinsB[0];
        if (gA && gB) {
          // Light tap below sever threshold should NOT dismember
          const lightA = engineA.applyHit({
            enemyId: gA.id,
            zone: 'left_arm',
            damage: 5,
            impulse: [0.5, 0, 0],
            weaponId: 'bare_hands',
          });
          const lightB = engineB.applyHit({
            enemyId: gB.id,
            zone: 'left_arm',
            damage: 5,
            impulse: [0.5, 0, 0],
            weaponId: 'bare_hands',
          });
          expect(lightA.newlySevered).toEqual([]);
          expect(lightB.newlySevered).toEqual([]);

          // Strong strike above left_arm threshold (14) MUST dismember left_arm
          const heavyA = engineA.applyHit({
            enemyId: gA.id,
            zone: 'left_arm',
            damage: 18,
            impulse: [3, 0, 0],
            weaponId: 'spear',
          });
          const heavyB = engineB.applyHit({
            enemyId: gB.id,
            zone: 'left_arm',
            damage: 18,
            impulse: [3, 0, 0],
            weaponId: 'spear',
          });
          expect(heavyA.newlySevered).toEqual(['left_arm']);
          expect(heavyB.newlySevered).toEqual(['left_arm']);

          // Repeated hit on already-severed left_arm should NOT double-sever left_arm
          const repeatA = engineA.applyHit({
            enemyId: gA.id,
            zone: 'left_arm',
            damage: 18,
            impulse: [3, 0, 0],
            weaponId: 'spear',
          });
          const repeatB = engineB.applyHit({
            enemyId: gB.id,
            zone: 'left_arm',
            damage: 18,
            impulse: [3, 0, 0],
            weaponId: 'spear',
          });
          expect(repeatA.newlySevered).toEqual([]);
          expect(repeatB.newlySevered).toEqual([]);
          testedGoblinDismember = true;
        }
      } else if (!testedHeadDecap && goblinsA.length >= 1 && goblinsB.length >= 1) {
        const gA = goblinsA[0];
        const gB = goblinsB[0];
        if (gA && gB) {
          const decapA = engineA.applyHit({
            enemyId: gA.id,
            zone: 'head',
            damage: 30,
            impulse: [0, 2, 5],
            weaponId: 'bow_arrow',
          });
          const decapB = engineB.applyHit({
            enemyId: gB.id,
            zone: 'head',
            damage: 30,
            impulse: [0, 2, 5],
            weaponId: 'bow_arrow',
          });
          expect(decapA.newlySevered).toEqual(['head']);
          expect(decapA.killed).toBe(true);
          expect(decapB).toEqual(decapA);
          testedHeadDecap = true;
        }
      } else if (!testedTorsoSplit && goblinsA.length >= 1 && goblinsB.length >= 1) {
        const gA = goblinsA[0];
        const gB = goblinsB[0];
        if (gA && gB) {
          const splitA = engineA.applyHit({
            enemyId: gA.id,
            zone: 'torso',
            damage: 80,
            impulse: [0, 1, 8.5],
            weaponId: 'handgun',
          });
          const splitB = engineB.applyHit({
            enemyId: gB.id,
            zone: 'torso',
            damage: 80,
            impulse: [0, 1, 8.5],
            weaponId: 'handgun',
          });
          expect(splitA.newlySevered).toEqual(['torso_split']);
          expect(splitA.killed).toBe(true);
          expect(splitB).toEqual(splitA);
          testedTorsoSplit = true;
        }
      } else if (!testedEdgeThrow && goblinsA.length >= 1 && goblinsB.length >= 1) {
        const gA = goblinsA[0];
        const gB = goblinsB[0];
        if (gA && gB) {
          expect(engineA.setEnemyGrabbed(gA.id, true).ok).toBe(true);
          expect(engineB.setEnemyGrabbed(gB.id, true).ok).toBe(true);
          engineA.releaseEnemyThrow(gA.id, 3, 1, 0);
          engineB.releaseEnemyThrow(gB.id, 3, 1, 0);

          const goldBefore = engineA.getSnapshot().gold;
          const fallA = engineA.reportThrowImpact(gA.id, { x: 1.2, y: -0.78, z: 0 }, 4.5, {
            fellOffTable: true,
          });
          const fallB = engineB.reportThrowImpact(gB.id, { x: 1.2, y: -0.78, z: 0 }, 4.5, {
            fellOffTable: true,
          });
          expect(fallA.fellOffTable).toBe(true);
          expect(fallA).toEqual(fallB);
          expect(engineA.getEnemy(gA.id)?.state).toBe('dead');
          expect(engineA.getSnapshot().gold).toBeGreaterThan(
            goldBefore + getEnemySpec('goblin_raider').goldReward,
          );
          testedEdgeThrow = true;
        }
      } else {
        // Clear remaining Wave 1 enemies
        for (const e of goblinsA) {
          engineA.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 65,
            impulse: [0, 0, -5],
            weaponId: 'bow_arrow',
          });
        }
        for (const e of goblinsB) {
          engineB.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 65,
            impulse: [0, 0, -5],
            weaponId: 'bow_arrow',
          });
        }
      }

      if (engineA.getSnapshot().runState === 'intermission') break;
    }

    expect(testedGoblinDismember).toBe(true);
    expect(testedHeadDecap).toBe(true);
    expect(testedTorsoSplit).toBe(true);
    expect(testedEdgeThrow).toBe(true);

    // Purchase MVP weapons from War-Chest across the run as gold accumulates
    const purchasedWeapons = new Set<string>(['bare_hands']);
    const buyIfAffordable = (engine: CombatEngine, weaponId: WeaponId): void => {
      const spec = getWeaponSpec(weaponId);
      if (
        !engine.getSnapshot().unlockedWeapons.includes(weaponId) &&
        engine.getSnapshot().gold >= spec.goldCost
      ) {
        const res = engine.purchaseWeapon(weaponId);
        expect(res.ok).toBe(true);
        purchasedWeapons.add(weaponId);
      }
    };

    let testedTrollGrabResistance = false;
    let sawWave5Milestone = false;
    let sawWave10Milestone = false;
    let sawWave15Milestone = false;

    // Simulate Waves 2 through 15 deterministically on both engines!
    for (let wave = 2; wave <= 15; wave += 1) {
      buyIfAffordable(engineA, 'spear');
      buyIfAffordable(engineA, 'bow_arrow');
      buyIfAffordable(engineA, 'handgun');
      buyIfAffordable(engineB, 'spear');
      buyIfAffordable(engineB, 'bow_arrow');
      buyIfAffordable(engineB, 'handgun');

      // Test 10s intermission countdown auto-starting Wave 2, and early start on subsequent waves
      if (wave === 2) {
        expect(engineA.getSnapshot().phaseTimeRemainingSec).toBe(10);
        advanceSteps(engineA, 60 * 10, eventsA);
        advanceSteps(engineB, 60 * 10, eventsB);
        expect(engineA.getSnapshot().runState).toBe('wave');
        expect(engineA.getSnapshot().waveNumber).toBe(2);
      } else {
        engineA.startWave(true);
        engineB.startWave(true);
      }

      for (let t = 0; t < 60 * 50; t += 1) {
        // Test Troll Brute grab resistance on Wave 5!
        if (wave === 5 && !testedTrollGrabResistance) {
          const trollA = findEnemyByArchetype(engineA, 'troll_brute');
          const trollB = findEnemyByArchetype(engineB, 'troll_brute');
          if (trollA && trollB) {
            // At full HP (100% > 45%), one-hand grab MUST be rejected
            expect(engineA.canOneHandGrab(trollA.id)).toBe(false);
            expect(engineA.setEnemyGrabbed(trollA.id, true).ok).toBe(false);
            expect(engineB.canOneHandGrab(trollB.id)).toBe(false);

            // Soften Troll below 45% HP (without triggering >4.0 ragdoll stun yet)
            const softenDamage = Math.ceil(trollA.maxHp * 0.6);
            engineA.applyHit({
              enemyId: trollA.id,
              zone: 'torso',
              damage: softenDamage,
              impulse: [1, 0, 0],
              weaponId: 'spear',
            });
            engineB.applyHit({
              enemyId: trollB.id,
              zone: 'torso',
              damage: softenDamage,
              impulse: [1, 0, 0],
              weaponId: 'spear',
            });

            expect(engineA.canOneHandGrab(trollA.id)).toBe(true);
            expect(engineA.setEnemyGrabbed(trollA.id, true).ok).toBe(true);
            expect(engineA.setEnemyGrabbed(trollA.id, false).ok).toBe(true);
            expect(engineB.canOneHandGrab(trollB.id)).toBe(true);
            expect(engineB.setEnemyGrabbed(trollB.id, true).ok).toBe(true);
            expect(engineB.setEnemyGrabbed(trollB.id, false).ok).toBe(true);
            testedTrollGrabResistance = true;
          }
        }

        // Dispatch active enemies quickly with handgun headshots
        for (const e of engineA.getSnapshot().activeEnemies) {
          engineA.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 250,
            impulse: [0, 1, 8],
            weaponId: 'handgun',
          });
        }
        for (const e of engineB.getSnapshot().activeEnemies) {
          engineB.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 250,
            impulse: [0, 1, 8],
            weaponId: 'handgun',
          });
        }

        const stepEvA = engineA.step(FIXED_DT);
        const stepEvB = engineB.step(FIXED_DT);
        eventsA.push(...stepEvA);
        eventsB.push(...stepEvB);

        for (const ev of stepEvA) {
          if (ev.type === 'wave_completed') {
            if (ev.waveNumber === 5) sawWave5Milestone = ev.milestoneMetaSouls === 10;
            if (ev.waveNumber === 10) sawWave10Milestone = ev.milestoneMetaSouls === 20;
            if (ev.waveNumber === 15) sawWave15Milestone = ev.milestoneMetaSouls === 30;
          }
        }

        if (engineA.getSnapshot().runState === 'intermission') break;
      }

      expect(engineA.getSnapshot().runState).toBe('intermission');
      expect(engineA.getSnapshot().waveNumber).toBe(wave);
    }

    // Check determinism across the entire 15-wave run
    expect(engineA.getSnapshot()).toEqual(engineB.getSnapshot());
    expect(eventsA).toEqual(eventsB);

    expect(testedTrollGrabResistance).toBe(true);
    expect(sawWave5Milestone).toBe(true);
    expect(sawWave10Milestone).toBe(true);
    expect(sawWave15Milestone).toBe(true);
    expect(purchasedWeapons.has('spear')).toBe(true);
    expect(purchasedWeapons.has('bow_arrow')).toBe(true);
    expect(purchasedWeapons.has('handgun')).toBe(true);

    // Keep cannot be repaired after taking damage or across waves; letting Keep hit 0 emits game_over cleanly once.
    expect(engineA.repairKeep().ok).toBe(false);

    // Let Wave 16 enemies breach/reach the Keep and destroy it completely!
    engineA.startWave(true);
    const keepCollapseEvents: SimEvent[] = [];
    for (let t = 0; t < 60 * 120; t += 1) {
      const evs = engineA.step(FIXED_DT);
      keepCollapseEvents.push(...evs);
      if (engineA.getSnapshot().runState === 'game_over') break;
    }

    const snapFinal = engineA.getSnapshot();
    expect(snapFinal.runState).toBe('game_over');
    expect(snapFinal.keepHp).toBe(0);

    const gameOverEvents = keepCollapseEvents.filter(
      (e): e is Extract<SimEvent, { type: 'game_over' }> => e.type === 'game_over',
    );
    expect(gameOverEvents).toHaveLength(1);
    const gameOver = gameOverEvents[0];
    expect(gameOver).toBeDefined();
    expect(gameOver?.waveReached).toBe(16);
    expect(gameOver?.score).toBe(snapFinal.score);
    expect(gameOver?.kills).toBe(snapFinal.kills);
    expect(gameOver?.dismemberments).toBe(snapFinal.dismemberments);
    expect(gameOver?.metaSoulsEarned).toBe(snapFinal.metaSoulsEarned);
    expect(gameOver?.metaSoulsEarned).toBeGreaterThanOrEqual(60);

    // Subsequent step calls after game_over emit nothing and keep repairKeep rejected
    expect(engineA.step(FIXED_DT)).toEqual([]);
    expect(engineA.repairKeep().ok).toBe(false);
  });

  it('persists Keep damage across waves, completes 0.8 s edge climbs, allows stunned Troll grabs, handles bowling throws, and enforces meta unlocks', () => {
    const engine = createCombatEngine({
      seed: 909,
      initialStartingGold: 500,
      unlockedMetaContentIds: ['stone_wall'],
    });

    // Meta-unlocked stone_wall succeeds; locked machine_gun rejects
    const stoneWallRes = engine.placeDefensePolyline('stone_wall', [
      { x: -0.22, z: -0.35 },
      { x: 0.22, z: -0.35 },
    ]);
    expect(stoneWallRes.ok).toBe(true);
    expect(engine.purchaseWeapon('machine_gun').ok).toBe(false);

    // Clear stone wall by resetting store? No, leave north wall on north side; enemies from south still reach Keep!
    engine.startWave(false);
    let sawClimbing = false;
    let climberId = '';

    for (let t = 0; t < 60 * 15; t += 1) {
      engine.step(FIXED_DT);
      const climbing = engine.getSnapshot().activeEnemies.find((e) => e.state === 'climbing_edge');
      if (climbing && !sawClimbing) {
        sawClimbing = true;
        climberId = climbing.id;
        expect(climbing.y).toBeLessThan(0.05);
      }
      if (sawClimbing && climberId) {
        const current = engine.getEnemy(climberId);
        if (current && current.state === 'marching') {
          expect(current.y).toBe(0);
          break;
        }
      }
    }
    expect(sawClimbing).toBe(true);

    // Let enemies hit Keep once, then clear Wave 1 and advance into Wave 2 -> Keep HP damage must persist!
    let keepHitHp = BASE_KEEP_MAX_HP;
    for (let t = 0; t < 60 * 25; t += 1) {
      const evs = engine.step(FIXED_DT);
      if (evs.some((e) => e.type === 'keep_damaged')) {
        keepHitHp = engine.getSnapshot().keepHp;
        break;
      }
    }
    expect(keepHitHp).toBeLessThan(BASE_KEEP_MAX_HP);
    expect(engine.repairKeep().ok).toBe(false);

    let killedInWave1Id = '';
    for (let t = 0; t < 60 * 30; t += 1) {
      for (const e of engine.getSnapshot().activeEnemies) {
        if (!killedInWave1Id) killedInWave1Id = e.id;
        engine.applyHit({
          enemyId: e.id,
          zone: 'head',
          damage: 200,
          impulse: [0, 0, -5],
          weaponId: 'handgun',
        });
      }
      engine.step(FIXED_DT);
      if (engine.getSnapshot().runState === 'intermission') break;
    }

    expect(killedInWave1Id.length).toBeGreaterThan(0);
    expect(engine.getEnemy(killedInWave1Id)?.state).toBe('dead');
    expect(engine.getSnapshot().keepHp).toBe(keepHitHp);
    engine.startWave(true);
    expect(engine.getEnemy(killedInWave1Id)).toBeUndefined();
    expect(engine.getSnapshot().keepHp).toBe(keepHitHp);

    // Test leg severing slows march speed and bowling knockback during Wave 2
    let orc: SimEnemy | undefined;
    for (let t = 0; t < 60 * 25; t += 1) {
      engine.step(FIXED_DT);
      const active = engine.getSnapshot().activeEnemies;
      if (!orc) {
        orc = active.find((e) => e.archetype === 'orc_marauder' && e.state === 'marching');
      }
      if (orc && active.length >= 2) break;
    }
    if (!orc) throw new Error('Expected marching Orc Marauder in wave 2');
    engine.setEnemyPose(orc.id, 0.55, 0, 0.4);
    const orcBefore = engine.getEnemy(orc.id);
    engine.step(FIXED_DT);
    const orcAfterIntactStep = engine.getEnemy(orc.id);
    if (!orcBefore || !orcAfterIntactStep) throw new Error('Expected orc before/after step');
    const intactStepDist = Math.hypot(
      orcAfterIntactStep.x - orcBefore.x,
      orcAfterIntactStep.z - orcBefore.z,
    );
    expect(intactStepDist).toBeGreaterThan(0);

    const legSeverRes = engine.applyHit({
      enemyId: orc.id,
      zone: 'left_leg',
      damage: 32,
      impulse: [1.5, 0, 0],
      weaponId: 'spear',
    });
    expect(legSeverRes.newlySevered).toEqual(['left_leg']);
    expect(
      legSeverRes.events.some(
        (e) => e.type === 'enemy_dismembered' && e.enemyId === orc?.id && e.zone === 'left_leg',
      ),
    ).toBe(true);
    expect(engine.getEnemy(orc.id)?.state).toBe('marching');

    const orcBeforeSlow = engine.getEnemy(orc.id);
    engine.step(FIXED_DT);
    const orcAfterSlow = engine.getEnemy(orc.id);
    if (!orcBeforeSlow || !orcAfterSlow) throw new Error('Expected orc during slow step');
    const slowedStepDist = Math.hypot(
      orcAfterSlow.x - orcBeforeSlow.x,
      orcAfterSlow.z - orcBeforeSlow.z,
    );
    expect(slowedStepDist).toBeCloseTo(intactStepDist * 0.5, 5);

    const pair = engine.getSnapshot().activeEnemies;
    const thrown = pair[0];
    const pin = pair[1];
    if (!thrown || !pin) throw new Error('Expected 2 enemies for bowling test');
    engine.setEnemyGrabbed(thrown.id, true);
    engine.setEnemyPose(pin.id, 0.3, 0, 0.3);
    expect(engine.releaseEnemyThrow(thrown.id, 4, 0.5, 0).ok).toBe(true);
    const bowlRes = engine.reportThrowImpact(thrown.id, { x: 0.28, y: 0, z: 0.3 }, 4.5);
    expect(bowlRes.ok).toBe(true);
    expect(bowlRes.events.some((e) => e.type === 'enemy_damaged' && e.enemyId === pin.id)).toBe(
      true,
    );

    // Advance to Wave 5 and verify heavy impulse stun allows grabbing Troll Brute even above 45% HP
    for (let w = 2; w <= 4; w += 1) {
      if (engine.getSnapshot().runState === 'intermission') {
        engine.startWave(true);
      }
      for (let t = 0; t < 60 * 40; t += 1) {
        for (const e of engine.getSnapshot().activeEnemies) {
          engine.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 250,
            impulse: [0, 0, -5],
            weaponId: 'handgun',
          });
        }
        engine.step(FIXED_DT);
        if (engine.getSnapshot().runState === 'intermission') break;
      }
    }

    expect(engine.getSnapshot().runState).toBe('intermission');
    engine.startWave(true);
    expect(engine.getSnapshot().waveNumber).toBe(5);

    let troll: SimEnemy | undefined;
    for (let t = 0; t < 60 * 40; t += 1) {
      for (const e of engine.getSnapshot().activeEnemies) {
        if (e.archetype !== 'troll_brute') {
          engine.applyHit({
            enemyId: e.id,
            zone: 'head',
            damage: 250,
            impulse: [0, 0, -5],
            weaponId: 'handgun',
          });
        }
      }
      engine.step(FIXED_DT);
      troll = findEnemyByArchetype(engine, 'troll_brute');
      if (troll) break;
    }
    if (!troll) throw new Error('Expected Troll Brute in wave 5');
    expect(engine.canOneHandGrab(troll.id)).toBe(false);
    expect(engine.releaseEnemyThrow(troll.id, 3, 1, 0).ok).toBe(false);

    // Deliver small damage with high knockback impulse (>= 4.0) to trigger ragdoll_stunned while HP > 45%
    engine.applyHit({
      enemyId: troll.id,
      zone: 'torso',
      damage: 30,
      impulse: [0, 2, 8.5],
      weaponId: 'handgun',
    });
    const stunnedTroll = engine.getEnemy(troll.id);
    expect(stunnedTroll?.state).toBe('ragdoll_stunned');
    expect((stunnedTroll?.hp ?? 0) / (stunnedTroll?.maxHp ?? 1)).toBeGreaterThan(0.45);
    expect(engine.canOneHandGrab(troll.id)).toBe(true);

    // Recover from stun after 0.8s back to marching
    for (let t = 0; t < 60; t += 1) {
      engine.step(FIXED_DT);
    }
    expect(engine.getEnemy(troll.id)?.state).toBe('marching');
  });
});
