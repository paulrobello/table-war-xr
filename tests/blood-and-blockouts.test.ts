import 'fake-indexeddb/auto';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFENSE_BY_ID } from '../src/content/defenses.ts';
import { ENEMY_BY_ID } from '../src/content/enemies.ts';
import { BASE_KEEP_MAX_HP } from '../src/content/meta-tree.ts';
import { bootTableWarApp } from '../src/main.ts';
import type { ArenaOcclusion } from '../src/mr/occlusion.ts';
import { createRagdollPool, RAGDOLL_PART_NAMES } from '../src/physics/ragdoll-pool.ts';
import { initRapier, TableWarPhysicsWorld } from '../src/physics/rapier-world.ts';
import { BLOCKOUT_DIMENSIONS, createBlockoutRenderer } from '../src/render/blockouts.ts';
import {
  BLOOD_POOL_FADE_DURATION_SEC,
  BLOOD_POOL_GROW_DURATION_SEC,
  BLOOD_POOL_HOLD_DURATION_FULL_SEC,
  createBloodPoolSystem,
  DEFAULT_MAX_BLOOD_DROPLETS,
  DEFAULT_MAX_BLOOD_POOLS,
  REDUCED_MAX_BLOOD_POOLS,
} from '../src/render/blood-pool.ts';
import { createCombatEngine } from '../src/sim/combat-engine.ts';
import type { DefenseSegment } from '../src/sim/defense-store.ts';
import type { BowState } from '../src/weapons/bow-arrow.ts';
import { createWeaponManager } from '../src/weapons/weapon-manager.ts';

function createMockRenderer() {
  let referenceSpace: XRReferenceSpace | null = null;
  const renderer = {
    xr: {
      enabled: false,
      isPresenting: false,
      setReferenceSpaceType: vi.fn(),
      setFramebufferScaleFactor: vi.fn(),
      setFoveation: vi.fn(),
      setSession: vi.fn(async () => {
        referenceSpace = {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(() => true),
          getOffsetReferenceSpace: vi.fn(),
          onreset: null,
        } as unknown as XRReferenceSpace;
      }),
      getReferenceSpace: vi.fn(() => referenceSpace),
    },
    info: { render: { calls: 0, triangles: 0 } },
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    setAnimationLoop: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    domElement: document.createElement('canvas'),
  };
  return renderer as unknown as THREE.WebGLRenderer;
}

function createFakeXrSession(mode: XRSessionMode) {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const session = {
    mode,
    environmentBlendMode: mode === 'immersive-ar' ? 'alpha-blend' : 'opaque',
    enabledFeatures:
      mode === 'immersive-ar'
        ? ['local-floor', 'hand-tracking', 'plane-detection']
        : ['local-floor', 'hand-tracking'],
    supportedFrameRates: new Float32Array([72, 90]),
    frameRate: 72,
    requestReferenceSpace: vi.fn(async () => ({}) as XRReferenceSpace),
    updateTargetFrameRate: vi.fn(async () => {}),
    addEventListener: vi.fn((type: string, cb: (event?: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (event?: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    }),
    end: vi.fn(async () => {
      for (const cb of [...(listeners.get('end') ?? [])]) cb();
      listeners.get('end')?.clear();
    }),
  } as unknown as XRSession;
  return session;
}

describe('P2-T7 Blockout Dimensions, Blood Pool System, Blockout Renderer & End-to-End Wiring', () => {
  afterEach(() => {
    delete window.__TABLE_WAR__;
    document.body.replaceChildren();
  });

  it('locks authoritative BLOCKOUT_DIMENSIONS matching content specs', () => {
    expect(BLOCKOUT_DIMENSIONS.keep).toEqual({
      width: 0.28,
      depth: 0.28,
      height: 0.32,
    });
    expect(BLOCKOUT_DIMENSIONS.wooden_fence).toEqual({
      width: 0.22,
      height: 0.11,
      thickness: 0.035,
    });
    expect(BLOCKOUT_DIMENSIONS.wooden_wall).toEqual({
      width: 0.22,
      height: 0.16,
      thickness: 0.045,
    });
    expect(BLOCKOUT_DIMENSIONS.wooden_fence.width).toBe(
      DEFENSE_BY_ID.wooden_fence.segmentWidthMeters,
    );
    expect(BLOCKOUT_DIMENSIONS.wooden_wall.height).toBe(DEFENSE_BY_ID.wooden_wall.heightMeters);

    expect(BLOCKOUT_DIMENSIONS.enemies.goblin_raider.height).toBe(0.13);
    expect(BLOCKOUT_DIMENSIONS.enemies.orc_marauder.height).toBe(0.17);
    expect(BLOCKOUT_DIMENSIONS.enemies.skeleton_sapper.height).toBe(0.15);
    expect(BLOCKOUT_DIMENSIONS.enemies.troll_brute.height).toBe(0.26);

    for (const id of ['goblin_raider', 'orc_marauder', 'skeleton_sapper', 'troll_brute'] as const) {
      expect(BLOCKOUT_DIMENSIONS.enemies[id].height).toBe(ENEMY_BY_ID[id].heightMeters);
    }

    expect(BLOCKOUT_DIMENSIONS.weapons.spear.length).toBe(0.58);
    expect(BLOCKOUT_DIMENSIONS.weapons.handgun.length).toBe(0.16);
    expect(BLOCKOUT_DIMENSIONS.portal).toEqual({
      width: 0.26,
      height: 0.34,
      depth: 0.08,
    });
  });

  it('arcs blood droplets under gravity, splats pools that grow/hold/fade to 0, enforces caps, and respects reduced gore', () => {
    const blood = createBloodPoolSystem({
      floorOffsetY: -0.78,
      arenaWidth: 1.6,
      arenaDepth: 1.2,
    });

    expect(blood.maxDroplets).toBe(DEFAULT_MAX_BLOOD_DROPLETS);
    expect(blood.maxPools).toBe(DEFAULT_MAX_BLOOD_POOLS);

    const poolMat = blood.poolMesh.material as THREE.Material;
    expect(poolMat.transparent).toBe(true);
    expect(poolMat.depthWrite).toBe(false);
    expect(poolMat.polygonOffset).toBe(true);
    expect(poolMat.polygonOffsetFactor).toBe(-2);
    expect(blood.poolMesh.geometry.getAttribute('instanceAlpha')).toBeDefined();

    // Burst above tabletop -> droplets arc under -9.81 gravity and splat into pools at y = 0
    const spawned = blood.spawnBurst([0, 0.18, 0], [0, 1, 0], 16, 1.0);
    expect(spawned).toBe(16);
    expect(blood.activeDropletCount()).toBe(16);
    expect(blood.activePoolCount()).toBe(0);

    for (let step = 0; step < 80; step += 1) {
      blood.update(1 / 60);
    }
    expect(blood.activeDropletCount()).toBe(0);
    expect(blood.activePoolCount()).toBeGreaterThan(0);
    expect(blood.totalPoolsSpawned()).toBeGreaterThan(0);

    // Off-table / below-lip burst drops all the way to floorOffsetY (-0.78 m) and splats there
    const floorBurstCount = blood.spawnBurst([1.1, 0.05, 0], [1, 0.2, 0], 8, 1.0);
    expect(floorBurstCount).toBe(8);
    for (let step = 0; step < 90; step += 1) {
      blood.update(1 / 60);
    }
    expect(blood.activeDropletCount()).toBe(0);

    // Clear and verify exact grow -> hold -> fade-out lifecycle of a single pool
    blood.clear();
    expect(blood.activeDropletCount()).toBe(0);
    expect(blood.activePoolCount()).toBe(0);

    const expiredBefore = blood.totalPoolsExpired();
    blood.spawnPool(0.1, 0, -0.1, 0.08);
    expect(blood.activePoolCount()).toBe(1);
    expect(blood.getPoolInstanceAlpha(0)).toBeGreaterThan(0.8);

    // Step across grow (0.25 s) + hold (9.0 s)
    const growSteps = Math.ceil(BLOOD_POOL_GROW_DURATION_SEC / (1 / 60));
    for (let i = 0; i < growSteps; i += 1) blood.update(1 / 60);
    expect(blood.activePoolCount()).toBe(1);

    // Step into mid-fade
    const midFadeTarget = BLOOD_POOL_HOLD_DURATION_FULL_SEC + BLOOD_POOL_FADE_DURATION_SEC * 0.5;
    for (let t = 0; t < midFadeTarget; t += 0.1) {
      blood.update(0.1);
    }
    expect(blood.activePoolCount()).toBe(1);
    const midAlpha = blood.getPoolInstanceAlpha(0);
    expect(midAlpha).toBeGreaterThan(0.1);
    expect(midAlpha).toBeLessThan(0.75);

    // Step past total TTL -> fades cleanly to 0 and returns slot to pool
    for (let t = 0; t < BLOOD_POOL_FADE_DURATION_SEC; t += 0.1) {
      blood.update(0.1);
    }
    expect(blood.activePoolCount()).toBe(0);
    expect(blood.poolMesh.count).toBe(0);
    expect(blood.totalPoolsExpired()).toBeGreaterThan(expiredBefore);

    // Pool caps (400 droplets / 80 pools) never overflow
    blood.spawnBurst([0, 0.5, 0], [0, 1, 0], 500, 1.0);
    expect(blood.activeDropletCount()).toBe(DEFAULT_MAX_BLOOD_DROPLETS);
    for (let i = 0; i < 110; i += 1) {
      blood.spawnPool((i % 10) * 0.1, 0, Math.floor(i / 10) * 0.1, 0.05);
    }
    expect(blood.activePoolCount()).toBe(DEFAULT_MAX_BLOOD_POOLS);

    // Reduced gore dynamically caps active pools at 20, cuts bursts ~65%, and shortens TTL (~4 s)
    blood.setGoreIntensity('reduced');
    expect(blood.goreIntensity).toBe('reduced');
    expect(blood.activePoolCount()).toBe(REDUCED_MAX_BLOOD_POOLS);

    blood.clear();
    const reducedSpawned = blood.spawnBurst([0, 0.2, 0], [0, 1, 0], 20, 1.0);
    expect(reducedSpawned).toBe(7);

    // Clear mid-air droplets before timing a single pool's 4.0 s reduced TTL cleanly
    for (let t = 0; t < 1.2; t += 0.1) blood.update(0.1);
    blood.clear();
    blood.spawnPool(0, 0, 0, 0.06);
    expect(blood.activePoolCount()).toBe(1);
    for (let t = 0; t < 4.3; t += 0.1) {
      blood.update(0.1);
    }
    expect(blood.activePoolCount()).toBe(0);

    blood.dispose();
  });

  it('renders Keep, 3-state walls, ghosts, portals, 6-part dismemberable enemies, and all MVP weapons, then disposes cleanly', async () => {
    const arenaRoot = new THREE.Group();
    const registerPortalOpening = vi.fn(() => vi.fn());
    const blockouts = createBlockoutRenderer(arenaRoot, {
      arenaOcclusion: {
        registerPortalOpening,
        applyMaterial: <T extends THREE.Material>(m: T) => m,
      } as unknown as ArenaOcclusion,
    });

    const keepObj = arenaRoot.getObjectByName('table-war-keep-blockout');
    expect(keepObj).toBeDefined();
    expect(keepObj?.visible).toBe(false);

    const sim = createCombatEngine({ seed: 42 });
    const placed = sim.placeDefensePolyline('wooden_fence', [
      { x: -0.22, z: -0.35 },
      { x: 0.22, z: -0.35 },
    ]);
    expect(placed.ok).toBe(true);

    const defs: DefenseSegment[] = [
      { ...placed.placedSegments[0], state: 'intact' },
      { ...placed.placedSegments[1], state: 'splintered', hp: 30 },
      {
        id: 'seg-breached-demo',
        defenseId: 'wooden_wall',
        startX: -0.22,
        startZ: 0.35,
        endX: 0,
        endZ: 0.35,
        centerX: -0.11,
        centerZ: 0.35,
        yawRadians: 0,
        widthMeters: 0.22,
        heightMeters: 0.16,
        thicknessMeters: 0.045,
        hp: 0,
        maxHp: 240,
        state: 'breached',
      },
    ];

    sim.startWave(true);
    for (let i = 0; i < 60; i += 1) {
      sim.step(1 / 60);
    }
    const snap = sim.getSnapshot();
    expect(snap.activeEnemies.length).toBeGreaterThan(0);

    const targetEnemy = {
      ...snap.activeEnemies[0],
      severedZones: ['left_arm' as const],
    };

    const bowState: BowState = {
      active: true,
      bowHand: 'left',
      drawHand: 'right',
      thumbTip: new THREE.Vector3(-0.1, 0.2, -0.3),
      indexTip: new THREE.Vector3(-0.1, 0.32, -0.3),
      stringMidpoint: new THREE.Vector3(-0.1, 0.26, -0.3),
      stringLength: 0.12,
      nockPoint: new THREE.Vector3(-0.1, 0.26, -0.15),
      aimDirection: new THREE.Vector3(0, 0, -1),
      drawTension: 0.5,
      arrowNocked: true,
      holdingOcclusion: false,
      occlusionElapsedMs: 0,
    };

    blockouts.sync({
      arenaPlaced: true,
      keepHp: 120,
      keepMaxHp: BASE_KEEP_MAX_HP,
      enemies: [targetEnemy],
      defenses: defs,
      portals: snap.portals,
      previewSegments: [
        {
          startX: 0,
          startZ: 0.4,
          endX: 0.22,
          endZ: 0.4,
          centerX: 0.11,
          centerZ: 0.4,
          yawRadians: 0,
          widthMeters: 0.22,
          defenseId: 'wooden_wall',
          valid: true,
          goldCost: 40,
        },
        {
          startX: -0.1,
          startZ: 0,
          endX: 0.12,
          endZ: 0,
          centerX: 0.01,
          centerZ: 0,
          yawRadians: 0,
          widthMeters: 0.22,
          defenseId: 'wooden_wall',
          valid: false,
          goldCost: 40,
          reason: 'Overlaps Keep',
        },
      ],
      activeWeaponId: 'bow_arrow',
      activeBuildTool: 'none',
      bow: bowState,
      timeSec: 1.0,
    });

    expect(keepObj?.visible).toBe(true);
    expect(blockouts.renderedWalls).toBe(3);
    expect(blockouts.renderedEnemies).toBe(1);
    expect(blockouts.renderedPortals).toBe(snap.portals.length);
    expect(registerPortalOpening).toHaveBeenCalledTimes(snap.portals.length);

    // Verify 6 anatomical meshes + stump cap visibility toggle on dismembered enemy
    const enemySlot = arenaRoot.getObjectByName('enemy-blockout-0') as THREE.Group;
    expect(enemySlot.visible).toBe(true);
    for (const part of RAGDOLL_PART_NAMES) {
      expect(enemySlot.getObjectByName(`enemy-part-${part}`)).toBeDefined();
    }
    expect(enemySlot.getObjectByName('enemy-part-left_arm')?.visible).toBe(false);
    expect(enemySlot.getObjectByName('enemy-stump-left_arm')?.visible).toBe(true);
    expect(enemySlot.getObjectByName('enemy-stump-right_arm')?.visible).toBe(false);

    // Verify dynamic bowstring vertex buffer matches thumbTip -> nockPoint -> indexTip
    const bowGroup = arenaRoot.getObjectByName('weapon-blockout-bow');
    expect(bowGroup?.visible).toBe(true);
    const stringPos = blockouts.bowStringLine.geometry.getAttribute(
      'position',
    ) as THREE.BufferAttribute;
    expect(stringPos.getY(0)).toBeCloseTo(0.2, 5);
    expect(stringPos.getZ(1)).toBeCloseTo(-0.15, 5);
    expect(stringPos.getY(2)).toBeCloseTo(0.32, 5);

    // Verify spear and handgun visibility toggles
    const spearCtrl = createWeaponManager().spear;
    blockouts.sync({
      arenaPlaced: true,
      keepHp: 500,
      keepMaxHp: 500,
      enemies: [],
      defenses: [],
      portals: snap.portals,
      activeWeaponId: 'spear',
      activeBuildTool: 'none',
      spear: spearCtrl.state,
    });
    expect(arenaRoot.getObjectByName('weapon-blockout-spear')?.visible).toBe(true);
    expect(arenaRoot.getObjectByName('weapon-blockout-bow')?.visible).toBe(false);

    const handgunMgr = createWeaponManager({ initialWeaponId: 'handgun' });
    const handgunCtrl = handgunMgr.handgun;
    const fakePistolInput = {
      left: {
        tracked: false,
        sourceKind: 'none' as const,
        gesture: {
          tracked: false,
          sourceKind: 'none' as const,
          handedness: 'left' as const,
          wristPosition: new THREE.Vector3(),
          wristQuaternion: new THREE.Quaternion(),
          palmNormal: new THREE.Vector3(0, -1, 0),
          aimOrigin: new THREE.Vector3(),
          aimDirection: new THREE.Vector3(0, 0, -1),
          pinchActive: false,
          pinchStrength: 0,
          pinchMidpoint: new THREE.Vector3(),
          fistActive: false,
          fistStrength: 0,
          pistolPoseActive: false,
          triggerCurl: 0,
          openPalmUp: false,
          thumbIndexSpanActive: false,
          thumbTip: new THREE.Vector3(),
          indexTip: new THREE.Vector3(),
          thumbIndexSpanMeters: 0,
        },
        currentVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
        releaseVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
      },
      right: {
        tracked: true,
        sourceKind: 'hand' as const,
        gesture: {
          tracked: true,
          sourceKind: 'hand' as const,
          handedness: 'right' as const,
          wristPosition: new THREE.Vector3(0.2, 0.3, 0.3),
          wristQuaternion: new THREE.Quaternion(),
          palmNormal: new THREE.Vector3(0, -1, 0),
          aimOrigin: new THREE.Vector3(0.2, 0.3, 0.3),
          aimDirection: new THREE.Vector3(0, 0, -1),
          pinchActive: false,
          pinchStrength: 0,
          pinchMidpoint: new THREE.Vector3(0.2, 0.3, 0.3),
          fistActive: false,
          fistStrength: 0,
          pistolPoseActive: true,
          triggerCurl: 0.9,
          openPalmUp: false,
          thumbIndexSpanActive: false,
          thumbTip: new THREE.Vector3(),
          indexTip: new THREE.Vector3(),
          thumbIndexSpanMeters: 0,
        },
        currentVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
        releaseVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
      },
      activeInputKind: 'hand' as const,
      dominantHand: 'right' as const,
    };
    handgunCtrl.step(fakePistolInput, 1 / 60, { enemies: [] });
    blockouts.sync({
      arenaPlaced: true,
      keepHp: 500,
      keepMaxHp: 500,
      enemies: [],
      defenses: [],
      portals: snap.portals,
      activeWeaponId: 'handgun',
      activeBuildTool: 'none',
      handgun: handgunCtrl.state,
    });
    expect(arenaRoot.getObjectByName('weapon-blockout-handgun')?.visible).toBe(true);
    expect(arenaRoot.getObjectByName('handgun-muzzle-flash')?.visible).toBe(true);

    // Verify 6-body Rapier ragdoll + severed limb rendering and stump visibility on ragdoll
    await initRapier();
    const pWorld = new TableWarPhysicsWorld({
      width: 1.6,
      depth: 1.2,
      tableY: 0,
      floorY: -0.78,
      elevated: true,
    });
    const rPool = createRagdollPool(pWorld);
    const slotId = rPool.activateFromEnemy({
      enemyId: 'rag-render-1',
      archetype: 'orc_marauder',
      position: [0.1, 0, 0.1],
      yawRadians: 0,
    });
    rPool.severLimb(slotId, 'head', [0.5, 2.0, 0]);
    blockouts.sync({
      arenaPlaced: true,
      keepHp: 500,
      keepMaxHp: 500,
      enemies: [],
      ragdolls: rPool.getActiveRagdolls(),
      severedParts: rPool.getActiveSeveredParts(),
      defenses: [],
      portals: [],
    });
    expect(blockouts.renderedRagdolls).toBe(1);
    expect(blockouts.renderedSevered).toBe(1);
    const ragSlot = arenaRoot.getObjectByName('ragdoll-blockout-0') as THREE.Group;
    expect(ragSlot.visible).toBe(true);
    expect(ragSlot.getObjectByName('enemy-part-head')?.visible).toBe(false);
    expect(ragSlot.getObjectByName('enemy-stump-head')?.visible).toBe(true);
    rPool.dispose();
    pWorld.dispose();

    // Clean disposal detaches from arenaRoot and clears resources
    blockouts.dispose();
    expect(arenaRoot.children).toHaveLength(0);
  });

  it('wires main.ts end-to-end combat loop, Rapier ragdolls, blood pools, game_over reward save, and restart_run', async () => {
    const host = document.createElement('main');
    document.body.appendChild(host);

    const renderer = createMockRenderer();
    const fakeXrSession = createFakeXrSession('immersive-ar');
    const xr = {
      isSessionSupported: vi.fn(async () => true),
      requestSession: vi.fn(async () => fakeXrSession),
    } as unknown as XRSystem;

    const app = bootTableWarApp(host, {
      renderer,
      xr,
      enablePerfHud: false,
      enableServiceWorker: false,
      enableVersionCheck: false,
    });

    await expect(app.rapierReady).resolves.toBe(true);
    expect(app.combatEngine).toBeNull();
    expect(app.blockouts).toBeDefined();
    expect(app.bloodPool).toBeDefined();

    await app.sessionManager.enter('mr');
    expect(app.phase).toBe('place_base');

    app.actionBus.dispatch({
      type: 'place_base',
      position: [0, 0.78, -0.85],
      yawRadians: 0,
      surfaceKind: 'table',
    });
    expect(app.phase).toBe('prep');
    expect(app.combatEngine).not.toBeNull();
    expect(app.physicsWorld).not.toBeNull();
    expect(app.ragdollPool).not.toBeNull();
    expect(app.handColliderRig).not.toBeNull();

    // Place 2 fence segments via actionBus and verify physics + blockouts sync
    app.actionBus.dispatch({
      type: 'place_defense',
      defenseId: 'wooden_fence',
      points: [
        [-0.22, 0, -0.35],
        [0.22, 0, -0.35],
      ],
    });
    expect(app.physicsWorld?.defenseColliderCount()).toBe(2);
    expect(app.blockouts.renderedWalls).toBe(2);

    // Start wave and step combat until enemies spawn
    app.actionBus.dispatch({ type: 'start_wave', early: true });
    expect(app.phase).toBe('wave');

    for (let i = 0; i < 60; i += 1) {
      app.stepCombat(1 / 60);
    }
    const waveSnap = app.combatEngine?.getSnapshot();
    expect(waveSnap?.activeEnemies.length ?? 0).toBeGreaterThan(0);
    expect(app.blockouts.renderedEnemies).toBeGreaterThan(0);

    // Step combat until enemy reaches Keep and depletes Keep HP -> game_over persists rewards -> restart_run recovers
    const firstEnemy = waveSnap?.activeEnemies[0];
    expect(firstEnemy).toBeDefined();
    if (firstEnemy && app.combatEngine) {
      app.combatEngine.setEnemyPose(firstEnemy.id, 0, 0, 0.14);
    }

    for (let i = 0; i < 3600 && app.phase !== 'game_over'; i += 1) {
      app.stepCombat(1 / 20);
    }
    expect(app.phase).toBe('game_over');
    await app.db.flushPending();
    const scores = await app.db.getHighScores();
    expect(scores.length).toBeGreaterThanOrEqual(1);
    const profileAfterRun = await app.db.getProfile();
    expect(profileAfterRun.lifetimeRuns).toBeGreaterThanOrEqual(1);

    // Exercise restart_run recovery from game_over
    app.actionBus.dispatch({ type: 'restart_run' });
    expect(app.phase).toBe('prep');
    expect(app.combatEngine?.getSnapshot().waveNumber).toBe(1);
    expect(app.combatEngine?.getSnapshot().keepHp).toBe(BASE_KEEP_MAX_HP);
    expect(app.combatEngine?.getSnapshot().defenses).toHaveLength(0);

    await app.sessionManager.exit();
    expect(app.phase).toBe('launch');
    expect(app.combatEngine).toBeNull();
    expect(app.physicsWorld).toBeNull();
    app.dispose();
  });

  it('resets combatEngine to a fresh active run on game_over -> reposition_base -> place_base', async () => {
    const host = document.createElement('main');
    document.body.appendChild(host);

    const renderer = createMockRenderer();
    const fakeXrSession = createFakeXrSession('immersive-ar');
    const xr = {
      isSessionSupported: vi.fn(async () => true),
      requestSession: vi.fn(async () => fakeXrSession),
    } as unknown as XRSystem;

    const app = bootTableWarApp(host, {
      renderer,
      xr,
      enablePerfHud: false,
      enableServiceWorker: false,
      enableVersionCheck: false,
    });

    await expect(app.rapierReady).resolves.toBe(true);
    await app.sessionManager.enter('mr');
    app.actionBus.dispatch({
      type: 'place_base',
      position: [0, 0.78, -0.85],
      yawRadians: 0,
      surfaceKind: 'table',
    });
    expect(app.phase).toBe('prep');

    // Place a fence during run #1; repositioning during prep preserves the active run & defenses
    app.actionBus.dispatch({
      type: 'place_defense',
      defenseId: 'wooden_fence',
      points: [
        [-0.22, 0, -0.35],
        [0.22, 0, -0.35],
      ],
    });
    expect(app.combatEngine?.getSnapshot().defenses).toHaveLength(2);

    app.actionBus.dispatch({ type: 'reposition_base' });
    expect(app.phase).toBe('place_base');
    app.actionBus.dispatch({
      type: 'place_base',
      position: [0, 0.78, -0.85],
      yawRadians: 0,
      surfaceKind: 'table',
    });
    expect(app.phase).toBe('prep');
    expect(app.combatEngine?.getSnapshot().defenses).toHaveLength(2);

    // Start wave and drive Keep HP to zero -> game_over
    app.actionBus.dispatch({ type: 'start_wave', early: true });
    for (let i = 0; i < 60; i += 1) {
      app.stepCombat(1 / 60);
    }
    const enemy = app.combatEngine?.getSnapshot().activeEnemies[0];
    expect(enemy).toBeDefined();
    if (enemy && app.combatEngine) {
      app.combatEngine.setEnemyPose(enemy.id, 0, 0, 0.14);
    }
    for (let i = 0; i < 3600 && app.phase !== 'game_over'; i += 1) {
      app.stepCombat(1 / 20);
    }
    expect(app.phase).toBe('game_over');
    expect(app.combatEngine?.getSnapshot().runState).toBe('game_over');
    expect(app.combatEngine?.getSnapshot().keepHp).toBe(0);

    // Reposition base after game_over -> place_base at new location must start a fresh active run
    app.actionBus.dispatch({ type: 'reposition_base' });
    await vi.waitFor(() => {
      expect(app.phase).toBe('place_base');
    });

    app.actionBus.dispatch({
      type: 'place_base',
      position: [0.15, 0.75, -0.9],
      yawRadians: 0.25,
      surfaceKind: 'table',
    });
    expect(app.phase).toBe('prep');
    const freshSnap = app.combatEngine?.getSnapshot();
    expect(freshSnap?.runState).toBe('prep');
    expect(freshSnap?.waveNumber).toBe(1);
    expect(freshSnap?.keepHp).toBe(BASE_KEEP_MAX_HP);
    expect(freshSnap?.defenses).toHaveLength(0);

    app.actionBus.dispatch({ type: 'start_wave', early: true });
    expect(app.phase).toBe('wave');
    expect(app.combatEngine?.getSnapshot().runState).toBe('wave');

    await app.sessionManager.exit();
    app.dispose();
  });
});
