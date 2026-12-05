import { afterEach, describe, expect, it } from 'vitest';
import { type EnemyArchetypeId, getEnemySpec } from '../src/content/enemies.ts';
import {
  computeEnemyHitZones,
  createHandColliderRig,
  type EnemyPoseInput,
  raycastEnemies,
  sweepSphereAgainstEnemies,
} from '../src/physics/hand-colliders.ts';
import {
  createRagdollPool,
  RAGDOLL_PART_NAMES,
  type RagdollImpactEvent,
  SEVERABLE_JOINT_NAMES,
} from '../src/physics/ragdoll-pool.ts';
import {
  initRapier,
  isRapierInitialized,
  PHYSICS_FIXED_DT,
  TableWarPhysicsWorld,
} from '../src/physics/rapier-world.ts';
import { createDefenseStore, type DefenseSegment } from '../src/sim/defense-store.ts';

describe('P2-T5 Rapier3D physics world, pooled 6-body ragdolls, and 5-seam dismemberment', () => {
  const worldsToDispose: TableWarPhysicsWorld[] = [];

  afterEach(() => {
    while (worldsToDispose.length > 0) {
      const world = worldsToDispose.pop();
      world?.dispose();
    }
  });

  async function setupArenaWorld(
    overrides: {
      width?: number;
      depth?: number;
      tableY?: number;
      floorY?: number;
      elevated?: boolean;
    } = {},
  ): Promise<TableWarPhysicsWorld> {
    await initRapier();
    const world = new TableWarPhysicsWorld({
      width: overrides.width ?? 1.6,
      depth: overrides.depth ?? 1.2,
      tableY: overrides.tableY ?? 0.78,
      floorY: overrides.floorY ?? 0,
      elevated: overrides.elevated ?? true,
    });
    worldsToDispose.push(world);
    return world;
  }

  it('initializes Rapier once, enforces 60 Hz / max 2 substeps, and syncs wall-segment colliders cleanly', async () => {
    const [r1, r2] = await Promise.all([initRapier(), initRapier()]);
    expect(r1).toBe(r2);
    expect(isRapierInitialized()).toBe(true);

    const physicsWorld = await setupArenaWorld();
    const baseBodies = physicsWorld.bodyCount();
    const baseColliders = physicsWorld.colliderCount();
    expect(baseBodies).toBe(2); // table + floor slabs
    expect(baseColliders).toBe(2);

    // Deterministic 60 Hz accumulator capped at maxSubsteps = 2.
    expect(physicsWorld.step(PHYSICS_FIXED_DT * 0.5)).toBe(0);
    expect(physicsWorld.step(PHYSICS_FIXED_DT * 0.5)).toBe(1);
    expect(physicsWorld.step(PHYSICS_FIXED_DT * 2)).toBe(2);
    expect(physicsWorld.step(1.0)).toBe(2);

    // Sync intact/splintered wall segments and verify breached segments are removed immediately.
    const store = createDefenseStore({ arenaWidth: 1.6, arenaDepth: 1.2 });
    const placed = store.placePolyline(
      'wooden_wall',
      [
        { x: -0.44, z: 0.25 },
        { x: 0.44, z: 0.25 },
      ],
      500,
    );
    expect(placed.ok).toBe(true);
    expect(placed.placedSegments.length).toBe(4);

    // Also include a floor trap (non-blocking) to verify it does not spawn a blocking wall box.
    const trapSegment: DefenseSegment = {
      id: 'trap-1',
      defenseId: 'spike_trap',
      startX: -0.1,
      startZ: -0.2,
      endX: 0.1,
      endZ: -0.2,
      centerX: 0,
      centerZ: -0.2,
      yawRadians: 0,
      widthMeters: 0.2,
      heightMeters: 0.03,
      thicknessMeters: 0.09,
      hp: 120,
      maxHp: 120,
      state: 'intact',
    };

    physicsWorld.syncDefenseSegments([...store.getAllSegments(), trapSegment]);
    expect(physicsWorld.defenseColliderCount()).toBe(4);
    expect(physicsWorld.bodyCount()).toBe(baseBodies + 4);
    expect(physicsWorld.colliderCount()).toBe(baseColliders + 4);

    // Splinter one segment (remains solid) and breach another (removed immediately).
    const firstId = placed.placedSegments[0].id;
    const secondId = placed.placedSegments[1].id;
    store.damageSegment(firstId, 150);
    store.damageSegment(secondId, 500);

    physicsWorld.syncDefenseSegments(store.getAllSegments());
    expect(physicsWorld.defenseColliderCount()).toBe(3);
    expect(physicsWorld.bodyCount()).toBe(baseBodies + 3);
    expect(physicsWorld.colliderCount()).toBe(baseColliders + 3);

    // Clearing all segments restores baseline body/collider counts.
    physicsWorld.syncDefenseSegments([]);
    expect(physicsWorld.defenseColliderCount()).toBe(0);
    expect(physicsWorld.bodyCount()).toBe(baseBodies);
    expect(physicsWorld.colliderCount()).toBe(baseColliders);

    // Verify rotated wall segments physically block thrown ragdolls and breached gaps let them pass.
    const wallStore = createDefenseStore({ arenaWidth: 1.6, arenaDepth: 1.2 });
    const wallPlaced = wallStore.placePolyline(
      'wooden_wall',
      [
        { x: 0.25, z: -0.22 },
        { x: 0.25, z: 0.22 },
      ],
      500,
    );
    expect(wallPlaced.ok).toBe(true);
    physicsWorld.syncDefenseSegments(wallStore.getAllSegments());

    const pool = createRagdollPool(physicsWorld);
    const blockedSlot = pool.activateFromEnemy({
      enemyId: 'wall-blocker',
      archetype: 'goblin_raider',
      position: [0.05, physicsWorld.config.tableY, 0],
      yawRadians: Math.PI * 0.5,
      initialImpulse: [4.0, 0.4, 0],
    });
    for (let f = 0; f < 30; f += 1) {
      physicsWorld.step(PHYSICS_FIXED_DT);
      pool.update(PHYSICS_FIXED_DT);
    }
    const blockedSnap = pool.getRagdollSlot(blockedSlot);
    expect(blockedSnap?.parts.torso.x).toBeLessThan(0.25);

    // Breach every segment along z=0 and verify ragdoll passes straight past x = 0.25.
    for (const seg of wallStore.getAllSegments()) {
      wallStore.damageSegment(seg.id, 999);
    }
    physicsWorld.syncDefenseSegments(wallStore.getAllSegments());
    expect(physicsWorld.defenseColliderCount()).toBe(0);

    const breachSlot = pool.activateFromEnemy({
      enemyId: 'wall-pass',
      archetype: 'goblin_raider',
      position: [0.05, physicsWorld.config.tableY, 0],
      yawRadians: Math.PI * 0.5,
      initialImpulse: [4.0, 0.4, 0],
    });
    for (let f = 0; f < 30; f += 1) {
      physicsWorld.step(PHYSICS_FIXED_DT);
      pool.update(PHYSICS_FIXED_DT);
    }
    const passSnap = pool.getRagdollSlot(breachSlot);
    expect(passSnap?.parts.torso.x).toBeGreaterThan(0.35);

    pool.dispose();
  });

  it('maintains zero Rapier body/collider/joint leaks across 200 enemy deaths with oldest-first recycling', async () => {
    const physicsWorld = await setupArenaWorld();
    const pool = createRagdollPool(physicsWorld, {
      maxActiveRagdolls: 10,
      maxSeveredParts: 20,
      sleepSpeedThreshold: 0.12,
      sleepDelaySec: 1.5,
      corpseTtlSec: 8.0,
    });

    const baselineBodies = physicsWorld.bodyCount();
    const baselineColliders = physicsWorld.colliderCount();
    expect(baselineBodies).toBe(2 + 10 * 6 + 20);
    expect(baselineColliders).toBe(2 + 10 * 6 + 20);

    const archetypes: readonly EnemyArchetypeId[] = [
      'goblin_raider',
      'orc_marauder',
      'skeleton_sapper',
      'troll_brute',
    ];

    // Verify exact oldest-first recycling for first 11 consecutive activations.
    for (let i = 0; i < 10; i += 1) {
      pool.activateFromEnemy({
        enemyId: `order-${i}`,
        archetype: 'goblin_raider',
        position: [-0.5 + i * 0.1, physicsWorld.config.tableY, 0],
        yawRadians: 0,
      });
    }
    expect(pool.activeRagdollCount()).toBe(10);
    expect(physicsWorld.jointCount()).toBe(50);

    pool.activateFromEnemy({
      enemyId: 'order-10',
      archetype: 'orc_marauder',
      position: [0, physicsWorld.config.tableY, 0.2],
      yawRadians: 0.5,
    });
    expect(pool.activeRagdollCount()).toBe(10);
    expect(pool.findSlotByEnemyId('order-0')).toBeNull();
    expect(pool.findSlotByEnemyId('order-1')).not.toBeNull();
    expect(pool.findSlotByEnemyId('order-10')).not.toBeNull();

    // Run 200 consecutive deaths + limb severs + physics steps.
    for (let i = 0; i < 200; i += 1) {
      const archetype = archetypes[i % archetypes.length];
      const slotId = pool.activateFromEnemy({
        enemyId: `death-${i}`,
        archetype,
        position: [((i % 5) - 2) * 0.2, physicsWorld.config.tableY, ((i % 3) - 1) * 0.2],
        yawRadians: (i * 0.4) % (Math.PI * 2),
        initialImpulse: [((i % 3) - 1) * 1.4, 1.0, ((i % 2) * 2 - 1) * 1.2],
      });
      expect(slotId).toBeGreaterThanOrEqual(0);
      expect(slotId).toBeLessThan(10);

      if (i % 2 === 0) {
        const severZone = SEVERABLE_JOINT_NAMES[i % SEVERABLE_JOINT_NAMES.length];
        const severRes = pool.severLimb(slotId, severZone, [0.5, 1.5, -0.3]);
        expect(severRes.severed).toBe(true);
        expect(severRes.severedSlotId).not.toBeNull();
      }

      physicsWorld.step(PHYSICS_FIXED_DT);
      pool.update(PHYSICS_FIXED_DT);

      expect(physicsWorld.bodyCount()).toBe(baselineBodies);
      expect(physicsWorld.colliderCount()).toBe(baselineColliders);
      expect(pool.activeRagdollCount()).toBeLessThanOrEqual(10);
      expect(pool.activeSeveredCount()).toBeLessThanOrEqual(20);
      expect(physicsWorld.jointCount()).toBeLessThanOrEqual(50);
    }

    // Recycling all active ragdoll slots drops active joints back to zero.
    for (const active of pool.getActiveRagdolls()) {
      expect(pool.recycleSlot(active.slotId)).toBe(true);
    }
    expect(pool.activeRagdollCount()).toBe(0);
    expect(physicsWorld.jointCount()).toBe(0);

    pool.dispose();
  });

  it('severs all 5 anatomical joints plus torso_split into the Severed Limb Pool and cleanly recycles', async () => {
    const physicsWorld = await setupArenaWorld();
    const pool = createRagdollPool(physicsWorld);

    const slotId = pool.activateFromEnemy({
      enemyId: 'dismember-victim',
      archetype: 'orc_marauder',
      position: [0, physicsWorld.config.tableY, 0],
      yawRadians: 0.35,
    });

    for (const jointName of SEVERABLE_JOINT_NAMES) {
      const res = pool.severLimb(slotId, jointName, [0.6, 2.0, -0.4]);
      expect(res.severed).toBe(true);
      expect(res.zone).toBe(jointName);
      expect(res.severedSlotId).not.toBeNull();
      expect(res.seamPosition.every((v) => Number.isFinite(v))).toBe(true);
      const normalLen = Math.hypot(...res.seamNormal);
      expect(normalLen).toBeCloseTo(1.0, 5);

      // Re-severing the same joint on the same slot is rejected safely.
      const repeat = pool.severLimb(slotId, jointName, [0.2, 0.2, 0.2]);
      expect(repeat.severed).toBe(false);
      expect(repeat.severedSlotId).toBeNull();
    }

    const dismemberedSnapshot = pool.getRagdollSlot(slotId);
    expect(dismemberedSnapshot).not.toBeNull();
    expect(dismemberedSnapshot?.parts.torso.detached).toBe(false);
    for (const jointName of SEVERABLE_JOINT_NAMES) {
      expect(dismemberedSnapshot?.parts[jointName].detached).toBe(true);
    }
    expect(pool.activeSeveredCount()).toBe(5);
    expect(physicsWorld.jointCount()).toBe(0);

    // Step physics so severed limbs physically fall onto the table and confirm non-NaN movement.
    const initialHeadY = pool.getActiveSeveredParts().find((p) => p.zone === 'head')?.y ?? 0;
    for (let f = 0; f < 30; f += 1) {
      physicsWorld.step(PHYSICS_FIXED_DT);
      pool.update(PHYSICS_FIXED_DT);
    }
    const laterHead = pool.getActiveSeveredParts().find((p) => p.zone === 'head');
    expect(laterHead).toBeDefined();
    expect(Number.isFinite(laterHead?.y ?? Number.NaN)).toBe(true);
    expect(laterHead?.y).not.toBe(initialHeadY);

    // Test torso_split on a fresh Troll Brute ragdoll.
    const splitSlotId = pool.activateFromEnemy({
      enemyId: 'split-troll',
      archetype: 'troll_brute',
      position: [0.3, physicsWorld.config.tableY, 0.1],
      yawRadians: 0,
    });
    const splitRes = pool.severLimb(splitSlotId, 'torso_split', [0, 1.5, 1.0]);
    expect(splitRes.severed).toBe(true);
    expect(splitRes.zone).toBe('torso_split');
    expect(splitRes.severedSlotId).not.toBeNull();
    expect(Math.hypot(...splitRes.seamNormal)).toBeCloseTo(1.0, 5);

    const splitSnap = pool.getRagdollSlot(splitSlotId);
    expect(splitSnap?.parts.left_leg.detached).toBe(true);
    expect(splitSnap?.parts.right_leg.detached).toBe(true);
    expect(splitSnap?.parts.head.detached).toBe(false);

    // Calling torso_split twice returns severed: false.
    expect(pool.severLimb(splitSlotId, 'torso_split', [0, 1, 0]).severed).toBe(false);

    // Recycling the first slot restores all 6 parts attached and 5 fresh joints.
    const recycledId = pool.activateFromEnemy({
      enemyId: 'fresh-goblin',
      archetype: 'goblin_raider',
      position: [-0.2, physicsWorld.config.tableY, -0.2],
      yawRadians: 0,
    });
    const freshSnap = pool.getRagdollSlot(recycledId);
    expect(freshSnap).not.toBeNull();
    for (const part of RAGDOLL_PART_NAMES) {
      expect(freshSnap?.parts[part].detached).toBe(false);
    }

    pool.dispose();
  });

  it('supports grab tracking, edge throws off an elevated 0.78 m table, floor_impact events, and sleep/TTL recycle', async () => {
    const physicsWorld = await setupArenaWorld({
      width: 1.6,
      depth: 1.2,
      tableY: 0.78,
      floorY: 0,
      elevated: true,
    });
    const pool = createRagdollPool(physicsWorld, {
      sleepSpeedThreshold: 0.12,
      sleepDelaySec: 1.0,
      corpseTtlSec: 2.0,
    });

    // Grabbed Goblin tracks handPos while limbs dangle below torso.
    const slotId = pool.activateFromEnemy({
      enemyId: 'thrown-goblin',
      archetype: 'goblin_raider',
      position: [0.55, 0.92, 0],
      yawRadians: 0,
      grabbed: true,
    });

    for (let f = 0; f < 15; f += 1) {
      pool.setGrabAnchor(slotId, [0.68, 0.98, 0], [0, 0, 0, 1]);
      physicsWorld.step(PHYSICS_FIXED_DT);
      pool.update(PHYSICS_FIXED_DT);
    }

    const grabbedSnap = pool.getRagdollSlot(slotId);
    expect(grabbedSnap?.grabbed).toBe(true);
    expect(grabbedSnap?.parts.torso.x).toBeGreaterThan(0.6);
    expect(grabbedSnap?.parts.torso.y).toBeGreaterThan(0.9);
    expect(grabbedSnap?.parts.left_leg.y).toBeLessThan(grabbedSnap?.parts.torso.y ?? 0);

    // Release with horizontal velocity carrying it off the +X edge (width / 2 = 0.80 m).
    expect(pool.releaseGrab(slotId, [3.2, 0.75, 0], [1.5, 0, -2.0])).toBe(true);

    const events: RagdollImpactEvent[] = [];
    for (let f = 0; f < 150; f += 1) {
      physicsWorld.step(PHYSICS_FIXED_DT);
      events.push(...pool.update(PHYSICS_FIXED_DT));
    }

    const fallEvents = events.filter((e) => e.kind === 'fall_off_table');
    const floorEvents = events.filter((e) => e.kind === 'floor_impact');
    expect(fallEvents.length).toBe(1);
    expect(floorEvents.length).toBe(1);
    expect(fallEvents[0].enemyId).toBe('thrown-goblin');
    expect(fallEvents[0].y).toBeLessThan(0.78 - 0.08);
    expect(floorEvents[0].y).toBeLessThanOrEqual(0.08);
    expect(floorEvents[0].impactSpeed).toBeGreaterThan(2.0);

    // Ragdoll stops on the real floor catcher plane near y = 0 rather than falling forever.
    const landedSnap = pool.getRagdollSlot(slotId);
    if (landedSnap) {
      expect(landedSnap.parts.torso.y).toBeGreaterThanOrEqual(-0.05);
      expect(landedSnap.parts.torso.y).toBeLessThan(0.15);
    }

    // Advance enough time for sleepDelaySec (1.0 s) + corpseTtlSec (2.0 s) to recycle settled ragdoll.
    for (let f = 0; f < 240; f += 1) {
      physicsWorld.step(PHYSICS_FIXED_DT);
      pool.update(PHYSICS_FIXED_DT);
    }
    expect(pool.activeRagdollCount()).toBe(0);
    expect(physicsWorld.jointCount()).toBe(0);

    // Verify table_impact on an elevated drop onto the table center.
    const tableDropSlot = pool.activateFromEnemy({
      enemyId: 'table-drop-orc',
      archetype: 'orc_marauder',
      position: [0, 1.15, 0],
      yawRadians: 0,
      grabbed: true,
    });
    pool.releaseGrab(tableDropSlot, [0, -2.5, 0]);
    const tableEvents: RagdollImpactEvent[] = [];
    for (let f = 0; f < 60; f += 1) {
      physicsWorld.step(PHYSICS_FIXED_DT);
      tableEvents.push(...pool.update(PHYSICS_FIXED_DT));
    }
    expect(tableEvents.some((e) => e.kind === 'table_impact')).toBe(true);
    const rested = pool.getRagdollSlot(tableDropSlot);
    expect(rested?.parts.torso.y).toBeGreaterThan(0.75);
    expect(rested?.parts.torso.y).toBeLessThan(0.95);

    pool.dispose();
  });

  it('prevents fast fist/weapon tunneling on 13 cm Goblins via swept sphere casts and raycasts', async () => {
    const physicsWorld = await setupArenaWorld();
    const goblinHeight = getEnemySpec('goblin_raider').heightMeters;
    expect(goblinHeight).toBe(0.13);

    const goblin: EnemyPoseInput = {
      id: 'goblin-1',
      archetype: 'goblin_raider',
      x: 0,
      y: physicsWorld.config.tableY,
      z: 0,
      yawRadians: 0,
    };

    const hitZones = computeEnemyHitZones(goblin);
    expect(hitZones).toHaveLength(6);
    const headZone = hitZones.find((z) => z.zone === 'head');
    expect(headZone).toBeDefined();
    expect(headZone?.y).toBeCloseTo(physicsWorld.config.tableY + 0.89 * goblinHeight, 4);

    // Fast 3.0 m/s fist moving 0.30 m across a 0.13 m Goblin in a single frame must NOT tunnel.
    const fastHits = sweepSphereAgainstEnemies(
      [0, headZone?.y ?? 0, -0.15],
      [0, headZone?.y ?? 0, 0.15],
      0.04,
      [goblin],
    );
    expect(fastHits).toHaveLength(1);
    expect(fastHits[0].enemyId).toBe('goblin-1');
    expect(fastHits[0].zone).toBe('head');
    expect(fastHits[0].t).toBeGreaterThan(0);
    expect(fastHits[0].t).toBeLessThan(1);

    // Multiple enemies sorted ascending by earliest impact parameter t.
    const goblinBehind: EnemyPoseInput = {
      id: 'goblin-2',
      archetype: 'goblin_raider',
      x: 0,
      y: physicsWorld.config.tableY,
      z: 0.1,
      yawRadians: 0,
    };
    const multiHits = sweepSphereAgainstEnemies(
      [0, headZone?.y ?? 0, -0.15],
      [0, headZone?.y ?? 0, 0.25],
      0.04,
      [goblinBehind, goblin],
    );
    expect(multiHits).toHaveLength(2);
    expect(multiHits[0].enemyId).toBe('goblin-1');
    expect(multiHits[1].enemyId).toBe('goblin-2');
    expect(multiHits[0].t).toBeLessThan(multiHits[1].t);

    // Arrow/bullet raycast hits head cleanly when aimed at head height, torso when aimed at chest, null on miss.
    const rayHead = raycastEnemies([0, headZone?.y ?? 0, -0.5], [0, 0, 1], 2.0, [
      goblin,
      goblinBehind,
    ]);
    expect(rayHead).not.toBeNull();
    expect(rayHead?.enemyId).toBe('goblin-1');
    expect(rayHead?.zone).toBe('head');

    const torsoZone = hitZones.find((z) => z.zone === 'torso');
    const rayTorso = raycastEnemies([0, torsoZone?.y ?? 0, -0.5], [0, 0, 1], 2.0, [goblin]);
    expect(rayTorso?.zone).toBe('torso');

    const rayMiss = raycastEnemies([0.4, headZone?.y ?? 0, -0.5], [0, 0, 1], 2.0, [goblin]);
    expect(rayMiss).toBeNull();

    // Kinematic hand rig tracks previous-to-current frames and physically pushes dynamic ragdolls.
    const beforeRigBodies = physicsWorld.bodyCount();
    const rig = createHandColliderRig(physicsWorld);
    expect(physicsWorld.bodyCount()).toBe(beforeRigBodies + 2);

    const pool = createRagdollPool(physicsWorld);
    const pushSlot = pool.activateFromEnemy({
      enemyId: 'hand-push-target',
      archetype: 'goblin_raider',
      position: [0, physicsWorld.config.tableY, 0],
      yawRadians: 0,
      boneTransforms: {
        head: { x: 0.01, y: physicsWorld.config.tableY + 0.12, z: 0.02 },
      },
    });
    const customSnap = pool.getRagdollSlot(pushSlot);
    expect(customSnap?.parts.head.x).toBeCloseTo(0.01, 4);
    expect(customSnap?.parts.head.z).toBeCloseTo(0.02, 4);

    rig.updateHandKinematic(
      'right',
      [0, physicsWorld.config.tableY + 0.08, -0.06],
      [0, 0, 0, 1],
      0.045,
    );
    rig.updateHandKinematic(
      'right',
      [0, physicsWorld.config.tableY + 0.08, 0.08],
      [0, 0, 0, 1],
      0.045,
    );
    physicsWorld.step(PHYSICS_FIXED_DT);
    pool.update(PHYSICS_FIXED_DT);

    const pushedSnap = pool.getRagdollSlot(pushSlot);
    expect(pushedSnap?.parts.torso.z).toBeGreaterThan(0.005);

    const rigHits = rig.sweepHandAgainstEnemies('right', [goblin]);
    expect(rigHits).toHaveLength(1);
    expect(rigHits[0].enemyId).toBe('goblin-1');
    expect(rig.getHandState('right').active).toBe(true);

    rig.disableHand('right');
    expect(rig.getHandState('right').active).toBe(false);
    expect(rig.sweepHandAgainstEnemies('right', [goblin])).toEqual([]);

    pool.dispose();
    rig.dispose();
    expect(physicsWorld.bodyCount()).toBe(beforeRigBodies);
  });
});
