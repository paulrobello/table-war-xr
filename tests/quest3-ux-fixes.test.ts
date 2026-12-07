import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createActionBus, type GameAction } from '../src/core/actions.ts';
import { createArenaManager } from '../src/mr/arena-manager.ts';
import { createArenaOcclusion } from '../src/mr/occlusion.ts';
import { createRagdollPool, SEVERABLE_JOINT_NAMES } from '../src/physics/ragdoll-pool.ts';
import { initRapier, TableWarPhysicsWorld } from '../src/physics/rapier-world.ts';
import { createBlockoutRenderer } from '../src/render/blockouts.ts';
import { createEntityRenderer } from '../src/render/entity-renderer.ts';
import { createRiftPortalMaterial } from '../src/render/portal-shader.ts';
import { createCombatEngine } from '../src/sim/combat-engine.ts';
import { createBareHandsController } from '../src/weapons/bare-hands.ts';
import { resolveWeaponUpVector } from '../src/weapons/types.ts';
import { createWeaponManager } from '../src/weapons/weapon-manager.ts';
import { createHudPanel } from '../src/xr/hud-panel.ts';
import { createInputRig, type InputRigState } from '../src/xr/input-rig.ts';
import { createPlacementGuide } from '../src/xr/placement-guide.ts';
import { createWarChestMenu } from '../src/xr/war-chest-menu.ts';

function makeMinimalInput(overrides?: {
  pinchActive?: boolean;
  fistActive?: boolean;
  pos?: THREE.Vector3;
  aimDir?: THREE.Vector3;
  speed?: number;
  sourceKind?: 'hand' | 'controller';
  wristQuaternion?: THREE.Quaternion;
}): InputRigState {
  const pos = overrides?.pos ?? new THREE.Vector3(0, 0.08, 0.25);
  const aimDir = overrides?.aimDir ?? new THREE.Vector3(0, -0.5, -0.866).normalize();
  const speed = overrides?.speed ?? 0;
  const activeKind = overrides?.sourceKind ?? 'hand';
  const wristQuat = overrides?.wristQuaternion ?? new THREE.Quaternion();
  const makeSide = (handedness: 'left' | 'right', active: boolean) => ({
    tracked: active,
    sourceKind: (active ? activeKind : 'none') as 'hand' | 'controller' | 'none',
    gesture: {
      tracked: active,
      sourceKind: (active ? activeKind : 'none') as 'hand' | 'controller' | 'none',
      handedness,
      wristPosition: pos.clone(),
      wristQuaternion: wristQuat.clone(),
      palmNormal: new THREE.Vector3(0, -1, 0),
      aimOrigin: pos.clone(),
      aimDirection: aimDir.clone(),
      pinchActive: active && Boolean(overrides?.pinchActive),
      pinchStrength: active && overrides?.pinchActive ? 1 : 0,
      pinchMidpoint: pos.clone(),
      fistActive: active && Boolean(overrides?.fistActive),
      fistStrength: active && overrides?.fistActive ? 1 : 0,
      pistolPoseActive: false,
      triggerCurl: 0,
      openPalmUp: false,
      thumbIndexSpanActive: false,
      thumbTip: pos.clone(),
      indexTip: pos.clone(),
      thumbIndexSpanMeters: 0.06,
    },
    currentVelocity: {
      linear: new THREE.Vector3(0, -speed, 0),
      angular: new THREE.Vector3(),
      speed,
    },
    releaseVelocity: {
      linear: new THREE.Vector3(),
      angular: new THREE.Vector3(),
      speed: 0,
    },
  });
  return {
    left: makeSide('left', false),
    right: makeSide('right', true),
    activeInputKind: 'hand',
    dominantHand: 'right',
  };
}

describe('Quest 3 playtest UX fixes (F1-F11)', () => {
  it('F1: setUnlockedWeapons does not churn panel.setRows when the unlocked set is unchanged', () => {
    const bus = createActionBus();
    const chest = createWarChestMenu({ actionBus: bus });
    const spy = vi.spyOn(chest.panel, 'setRows');
    chest.setUnlockedWeapons(['bare_hands']);
    expect(spy).toHaveBeenCalledTimes(0);
    chest.setUnlockedWeapons(['bare_hands', 'spear']);
    expect(spy).toHaveBeenCalledTimes(1);
    chest.setUnlockedWeapons(['spear', 'bare_hands']);
    expect(spy).toHaveBeenCalledTimes(1);
    chest.dispose();
  });

  it('F7 & F11: War-Chest Match branch dispatches restart_run and start_practice_mode, and HUD has Restart Match', () => {
    const bus = createActionBus();
    const dispatched: GameAction[] = [];
    bus.subscribe((a) => dispatched.push(a));

    const hud = createHudPanel({
      onRestartRequested: () => bus.dispatch({ type: 'restart_run' }),
    });
    expect(hud.pressControl('hud-restart_match')).toBe(true);
    expect(dispatched).toContainEqual({ type: 'restart_run' });

    const chest = createWarChestMenu({ actionBus: bus, extraPanels: [hud.panel] });
    expect(chest.selectItem('restart_run')).toBe(true);
    expect(chest.selectItem('practice_mode')).toBe(true);
    expect(dispatched).toContainEqual({ type: 'start_practice_mode', enabled: true });

    chest.dispose();
    hud.dispose();
  });

  it('F4: ArenaOcclusion toggles roomMeshOverlay independently of depth occlusion mode', () => {
    const fakeRenderer = {
      xr: { getDepthSensingMesh: () => null },
      capabilities: { isWebGL2: true },
    } as unknown as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    const occ = createArenaOcclusion(fakeRenderer, {
      mode: 'auto',
      roomMeshOverlay: false,
      occluderParent: scene,
    });
    expect(occ.roomMeshOverlay).toBe(false);
    expect(occ.roomOverlayGroup.visible).toBe(false);
    occ.setRoomMeshOverlay(true);
    expect(occ.roomMeshOverlay).toBe(true);
    occ.setRoomMeshOverlay(false);
    expect(occ.roomMeshOverlay).toBe(false);
    expect(occ.roomOverlayGroup.visible).toBe(false);
    occ.dispose();
  });

  it('F5: InputRig.setMode("mr") is supported without throwing and cleans up cleanly', () => {
    const rig = createInputRig({ mountVisuals: false });
    rig.setMode('mr');
    rig.setMode('vr');
    rig.setMode(null);
    rig.dispose();
  });

  it('F6: Bare Hands supports ranged telekinetic grab and open-hand swat', () => {
    const manager = createWeaponManager({ initialWeaponId: 'bare_hands' });
    const enemies = [
      { id: 'e-far', archetype: 'goblin_raider' as const, x: 0, y: 0, z: -0.7, yawRadians: 0 },
    ];
    // Hand at (0, 0.15, 0) pointing directly toward (0, 0.08, -0.7) -> telekinetic grab on pinch!
    const aimDir = new THREE.Vector3(0, -0.07, -0.7).normalize();
    const grabInput = makeMinimalInput({
      pinchActive: true,
      pos: new THREE.Vector3(0, 0.15, 0),
      aimDir,
    });
    const grabEvents = manager.step(grabInput, 1 / 60, { enemies });
    expect(grabEvents.some((e) => e.type === 'grab_start' && e.enemyId === 'e-far')).toBe(true);
  });

  it('F8: ArenaManager exposes setPlacementPointer for hand/controller-driven map placement', () => {
    const scene = new THREE.Scene();
    const arena = createArenaManager(scene);
    arena.setPlacementPointer(new THREE.Vector3(0, 1.1, 0), new THREE.Vector3(0, -0.5, -0.866));
    arena.setPlacementPointer(null, null);
    arena.dispose();
  });

  it('F10: WallPlacer shows a single-segment ghost before pinching and commits on quick tap', () => {
    const manager = createWeaponManager({ initialBuildTool: 'wooden_wall' });
    const hoverInput = makeMinimalInput({
      pinchActive: false,
      pos: new THREE.Vector3(0.35, 0.05, 0.15),
    });
    manager.step(hoverInput, 1 / 60, { enemies: [], availableGold: 200 });
    expect(manager.wallPlacer.state.previewSegments.length).toBe(1);
    expect(manager.wallPlacer.state.allValid).toBe(true);

    const pinchDown = makeMinimalInput({
      pinchActive: true,
      pos: new THREE.Vector3(0.35, 0.05, 0.15),
    });
    manager.step(pinchDown, 1 / 60, { enemies: [], availableGold: 200 });
    const pinchUp = makeMinimalInput({
      pinchActive: false,
      pos: new THREE.Vector3(0.35, 0.05, 0.15),
    });
    const events = manager.step(pinchUp, 1 / 60, { enemies: [], availableGold: 200 });
    expect(events.some((e) => e.type === 'commit_defense_polyline')).toBe(true);
  });

  it('F11: CombatEngine practiceMode unlocks all weapons, gives 9999g, keeps Keep invincible, and spawns targets', () => {
    const engine = createCombatEngine({ practiceMode: true });
    const snap0 = engine.getSnapshot();
    expect(snap0.practiceMode).toBe(true);
    expect(snap0.gold).toBe(9999);
    expect(snap0.unlockedWeapons).toContain('machine_gun');
    expect(snap0.unlockedWeapons).toContain('dark_magic');
    expect(snap0.unlockedWeapons).toContain('shotgun');

    // Advance 2 seconds -> spawns practice target dummies
    engine.step(2.0);
    const snap1 = engine.getSnapshot();
    expect(snap1.activeEnemies.length).toBeGreaterThanOrEqual(4);
    expect(snap1.keepHp).toBe(snap1.keepMaxHp);
    expect(snap1.runState).not.toBe('game_over');
  });

  it('Round 2: menus disable depthTest, machine gun muzzle aligns with barrel, and grenade throws single-handed', () => {
    const bus = createActionBus();
    const chest = createWarChestMenu({ actionBus: bus });
    let foundMesh = false;
    chest.panel.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        foundMesh = true;
        const mat = (obj as THREE.Mesh).material as THREE.Material;
        expect(mat.depthTest).toBe(false);
      }
    });
    expect(foundMesh).toBe(true);
    chest.dispose();

    const manager = createWeaponManager({ initialWeaponId: 'machine_gun' });
    const aimInput = makeMinimalInput({
      pos: new THREE.Vector3(0, 0.2, 0.3),
      aimDir: new THREE.Vector3(0, 0, -1),
    });
    manager.step(aimInput, 1 / 60, { enemies: [] });
    // Muzzle must be offset (+0.04 Y, +0.214 along aim) from gripOrigin to match machine_gun.glb barrel tip.
    expect(
      manager.machineGun.state.muzzleOrigin.y - manager.machineGun.state.gripOrigin.y,
    ).toBeCloseTo(0.04, 3);
    expect(
      manager.machineGun.state.gripOrigin.z - manager.machineGun.state.muzzleOrigin.z,
    ).toBeCloseTo(0.214, 3);

    // Single-handed grenade prime on pinch + throw on release
    manager.equipWeapon('grenade');
    const primeIn = makeMinimalInput({ pinchActive: true, pos: new THREE.Vector3(0, 0.25, 0.3) });
    const igniteEvents = manager.step(primeIn, 1 / 60, { enemies: [] });
    expect(igniteEvents.some((e) => e.type === 'grenade_ignite')).toBe(true);
    expect(manager.grenade.state.phase).toBe('lit');
    const releaseIn = makeMinimalInput({
      pinchActive: false,
      pos: new THREE.Vector3(0, 0.25, 0.3),
    });
    const throwEvents = manager.step(releaseIn, 1 / 60, { enemies: [] });
    expect(throwEvents.some((e) => e.type === 'grenade_throw')).toBe(true);
    expect(manager.grenade.state.phase).toBe('thrown');
  });

  it('rolls handgun, machine gun, and sword 1:1 with controller wrist roll and aligns muzzle offset', () => {
    const manager = createWeaponManager();
    const rolledQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI / 2,
    );
    const input = makeMinimalInput({
      sourceKind: 'controller',
      pos: new THREE.Vector3(0.2, 0.4, 0.3),
      aimDir: new THREE.Vector3(0, 0, -1),
      wristQuaternion: rolledQuat,
    });

    const outUp = new THREE.Vector3();
    resolveWeaponUpVector(input.right.gesture, new THREE.Vector3(0, 0, -1), outUp);
    expect(outUp.x).toBeCloseTo(-1, 4);
    expect(outUp.y).toBeCloseTo(0, 4);

    manager.equipWeapon('handgun');
    manager.step(input, 1 / 60, { enemies: [] });
    expect(manager.handgun.state.upDirection?.x).toBeCloseTo(-1, 4);
    // Barrel (+0.048 along rolled upDirection = -X) shifts muzzle X by -0.048
    expect(manager.handgun.state.muzzleOrigin.x).toBeCloseTo(0.2 - 0.048, 3);
    expect(manager.handgun.state.muzzleOrigin.y).toBeCloseTo(0.4, 3);

    const root = new THREE.Group();
    const blockouts = createBlockoutRenderer(root);
    blockouts.sync({
      arenaPlaced: true,
      keepHp: 100,
      keepMaxHp: 100,
      enemies: [],
      defenses: [],
      portals: [],
      activeWeaponId: 'handgun',
      handgun: manager.handgun.state,
    });
    const gunObj = root.getObjectByName('weapon-blockout-handgun') as THREE.Object3D;
    const localUpWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(gunObj.quaternion);
    expect(localUpWorld.x).toBeCloseTo(-1, 3);
    expect(localUpWorld.y).toBeCloseTo(0, 3);
    blockouts.dispose();

    manager.equipWeapon('machine_gun');
    manager.step(input, 1 / 60, { enemies: [] });
    expect(manager.machineGun.state.upDirection.x).toBeCloseTo(-1, 4);

    manager.equipWeapon('sword');
    manager.step(input, 1 / 60, { enemies: [] });
    expect(manager.sword.state.upDirection.x).toBeCloseTo(-1, 4);
  });

  it('keeps picked-up ragdoll limbs flush with torso sockets and supports living-enemy detached limbs', async () => {
    await initRapier();
    const physicsWorld = new TableWarPhysicsWorld({
      width: 1.4,
      depth: 1.0,
      tableY: 0,
      elevated: true,
      floorY: -0.78,
    });
    const pool = createRagdollPool(physicsWorld);

    // Living-enemy detached limb spawns tumbling part without converting enemy into a ragdoll
    const detached = pool.spawnDetachedLimb(
      'orc-alive',
      'orc_marauder',
      'left_arm',
      [0.2, 0, -0.2],
      0,
      [1.2, 1.8, -0.5],
    );
    expect(detached.severed).toBe(true);
    expect(pool.activeSeveredCount()).toBe(1);
    expect(pool.activeRagdollCount()).toBe(0);

    // Picked-up goblin ragdoll dragged sharply keeps attached limbs flush to torso sockets
    const slotId = pool.activateFromEnemy({
      enemyId: 'gob-grab',
      archetype: 'goblin_raider',
      position: [0, 0.05, 0],
      yawRadians: 0,
      grabbed: true,
    });
    pool.setGrabAnchor(slotId, [0.25, 0.4, -0.15]);
    physicsWorld.step(1 / 60);
    pool.update(1 / 60);
    pool.setGrabAnchor(slotId, [0.35, 0.55, -0.25]);
    physicsWorld.step(1 / 60);
    pool.update(1 / 60);

    const rag = pool.getRagdollSlot(slotId);
    expect(rag).not.toBeNull();
    if (rag) {
      const torsoPos = new THREE.Vector3(rag.parts.torso.x, rag.parts.torso.y, rag.parts.torso.z);
      for (const part of SEVERABLE_JOINT_NAMES) {
        const p = rag.parts[part];
        const dist = torsoPos.distanceTo(new THREE.Vector3(p.x, p.y, p.z));
        // On a 0.13 m tall goblin, attached limb centers stay tightly bound within ~0.075 m of torso
        expect(dist).toBeLessThan(0.075);
      }
    }

    pool.dispose();
    physicsWorld.dispose();
  });

  it('accumulates limb damage across multiple gunshots to sever limbs on tough enemies', () => {
    const engine = createCombatEngine({
      seed: 101,
      arena: { width: 1.4, depth: 1.0, elevated: true, climbEdges: [] },
      practiceMode: true,
    });
    for (let i = 0; i < 60; i += 1) engine.step(0.05);
    const orc = engine.getSnapshot().activeEnemies.find((e) => e.archetype === 'orc_marauder');
    expect(orc).toBeDefined();
    if (!orc) return;

    // Machine gun does 9 dmg (severScore ~14.7 < Orc left_arm threshold 38) per bullet.
    // Multiple bullets to left_arm must accumulate and pop left_arm off while Orc is still alive!
    let severedArm = false;
    for (let shot = 0; shot < 4; shot += 1) {
      const res = engine.applyHit({
        enemyId: orc.id,
        zone: 'left_arm',
        damage: 9,
        impulse: [0.8, 0.2, -0.8],
        weaponId: 'machine_gun',
      });
      if (res.newlySevered.includes('left_arm')) {
        severedArm = true;
        break;
      }
    }
    expect(severedArm).toBe(true);
    expect(engine.getEnemy(orc.id)?.hp ?? 0).toBeGreaterThan(0);
  });

  it('supports placing the battlefield directly on the floor in MR and VR via snapToFloor and PlacementGuide', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);

    await manager.enterMode('mr', null);
    manager.snapToFloor();
    expect(manager.manualPlaneY).toBeCloseTo(0, 4);
    expect(manager.tableHeightMeters).toBeCloseTo(0, 4);

    await manager.enterMode('vr', null, { position: new THREE.Vector3(0, 1.5, 0), yaw: 0 });
    manager.snapToFloor();
    expect(manager.root.position.y).toBeCloseTo(0, 4);
    const leg0 = manager.arenaRoot.getObjectByName('virtual-table-leg-0');
    expect(leg0?.visible).toBe(false);
    manager.dispose();

    const onFloor = vi.fn();
    const guide = createPlacementGuide({ onSnapToFloor: onFloor });
    guide.setVisible(true);
    expect(guide.pressControl('placement-guide-snap_floor')).toBe(true);
    expect(onFloor).toHaveBeenCalledTimes(1);
    guide.dispose();
  });

  it('keeps promoted VR table free of blockout legs, clears climb edges on floor, and tiers overlay renderOrder', async () => {
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene);
    await manager.enterMode('vr', null, { position: new THREE.Vector3(0, 1.5, 0), yaw: 0 });

    const vt = manager.arenaRoot.getObjectByName('virtual-war-table');
    expect(vt).toBeTruthy();
    const fakePromoted = new THREE.Group();
    fakePromoted.name = 'promoted-vr-table';
    vt?.add(fakePromoted);

    // Nudging height keeps promoted table visible and never re-exposes blockout legs
    manager.nudgeTablePose(0.1, -0.08, 0);
    expect(fakePromoted.visible).toBe(true);
    expect(manager.arenaRoot.getObjectByName('virtual-table-leg-0')?.visible).toBe(false);
    expect(manager.spec?.elevated).toBe(true);
    expect(manager.spec?.climbEdges.length).toBeGreaterThan(0);

    // Snapping to floor hides promoted table legs, clears elevated & climbEdges, and shows flush floor slab
    manager.snapToFloor();
    expect(fakePromoted.visible).toBe(false);
    expect(manager.arenaRoot.getObjectByName('virtual-table-leg-0')?.visible).toBe(false);
    expect(manager.arenaRoot.getObjectByName('virtual-table-slab')?.visible).toBe(true);
    expect(manager.spec?.elevated).toBe(false);
    expect(manager.spec?.elevationAboveFloor).toBeCloseTo(0, 4);
    expect(manager.spec?.climbEdges).toHaveLength(0);
    manager.dispose();

    // Spatial UI panels must strictly tier trim < backdrop < cell backplate < text
    const hud = createHudPanel();
    const hudTrim = hud.root.getObjectByName('hud-trim') as THREE.Mesh;
    const hudBackdrop = hud.root.getObjectByName('hud-backdrop') as THREE.Mesh;
    const hudCell = hud.panel.root.getObjectByName('hud-restart_match') as THREE.Mesh;
    expect(hudTrim.renderOrder).toBeLessThan(hudBackdrop.renderOrder);
    expect(hudBackdrop.renderOrder).toBeLessThan(hudCell.renderOrder);
    expect(hudCell.renderOrder).toBeLessThan(hud.textBatch.renderOrder);
    hud.dispose();

    const guide = createPlacementGuide();
    const gTrim = guide.root.getObjectByName('placement-guide-trim') as THREE.Mesh;
    const gBackdrop = guide.root.getObjectByName('placement-guide-backdrop') as THREE.Mesh;
    const gCell = guide.panel.root.getObjectByName('placement-guide-snap_floor') as THREE.Mesh;
    expect(gTrim.renderOrder).toBeLessThan(gBackdrop.renderOrder);
    expect(gBackdrop.renderOrder).toBeLessThan(gCell.renderOrder);
    expect(gTrim.renderOrder).toBeGreaterThan(hudCell.renderOrder);
    guide.dispose();

    const bus = createActionBus();
    const rig = createInputRig({ mountVisuals: false });
    const chest = createWarChestMenu({ actionBus: bus, inputRig: rig });
    const cBackdrop = chest.root.getObjectByName('war-chest-backdrop') as THREE.Mesh;
    const cCell = chest.root.getObjectByName('war-chest-close') as THREE.Mesh;
    expect(cBackdrop).toBeTruthy();
    expect(cCell).toBeTruthy();
    expect(cBackdrop.renderOrder).toBeGreaterThan(gCell.renderOrder);
    expect(cCell.renderOrder).toBeGreaterThan(cBackdrop.renderOrder);
    chest.dispose();
    rig.dispose();
  });

  it('prevents optical-hand fist windup from grabbing enemies so fist-smash lands cleanly', () => {
    const bareHands = createBareHandsController();
    const enemy = {
      id: 'enemy-1',
      archetype: 'goblin_raider' as const,
      x: 0,
      y: 0,
      z: 0,
      yawRadians: 0,
      hp: 30,
      maxHp: 30,
      state: 'marching' as const,
    };

    // Slow fist windup above enemy must NOT grab them
    const windupInput = makeMinimalInput({
      fistActive: true,
      pinchActive: false,
      pos: new THREE.Vector3(0, 0.12, 0),
      speed: 0.3,
      sourceKind: 'hand',
    });
    const windupEvents = bareHands.step(windupInput, 1 / 60, { enemies: [enemy] });
    expect(windupEvents.some((e) => e.type === 'grab_start')).toBe(false);
    expect(bareHands.isHoldingEnemy('right')).toBe(false);

    // Fast downward fist strike must smash the enemy
    const smashInput = makeMinimalInput({
      fistActive: true,
      pinchActive: false,
      pos: new THREE.Vector3(0, 0.04, 0),
      speed: 3.5,
      sourceKind: 'hand',
    });
    const smashEvents = bareHands.step(smashInput, 1 / 60, { enemies: [enemy] });
    expect(smashEvents.some((e) => e.type === 'hit' && e.enemyId === 'enemy-1')).toBe(true);

    // Moving an open optical hand quickly over an enemy to reach for them must NOT kill them
    const openHover = makeMinimalInput({
      fistActive: false,
      pinchActive: false,
      pos: new THREE.Vector3(0, 0.12, 0),
      speed: 4.0,
      sourceKind: 'hand',
    });
    const hoverEvents = bareHands.step(openHover, 1 / 60, { enemies: [enemy] });
    expect(hoverEvents.some((e) => e.type === 'hit')).toBe(false);

    // Fast pinch reach-down must grab the enemy instead of accidentally fist-smashing them
    const grabHands = createBareHandsController();
    const fastPinch = makeMinimalInput({
      fistActive: false,
      pinchActive: true,
      pos: new THREE.Vector3(0, 0.06, 0),
      speed: 4.0,
      sourceKind: 'hand',
    });
    const grabEvents = grabHands.step(fastPinch, 1 / 60, { enemies: [enemy] });
    expect(grabEvents.some((e) => e.type === 'grab_start' && e.enemyId === 'enemy-1')).toBe(true);
    expect(grabEvents.some((e) => e.type === 'hit')).toBe(false);
  });

  it('seals rift portal sides and rear with a DoubleSide vortex, obsidian void liner, and back aperture', () => {
    const portalMat = createRiftPortalMaterial();
    expect(portalMat.material.side).toBe(THREE.DoubleSide);
    portalMat.dispose();

    const arenaRoot = new THREE.Group();
    const entities = createEntityRenderer(arenaRoot, { maxEnemies: 4, maxRagdolls: 2 });
    const scene = new THREE.Group();
    const aperture = new THREE.Mesh(
      new THREE.PlaneGeometry(0.194, 0.26),
      new THREE.MeshBasicMaterial(),
    );
    aperture.name = 'aperture';
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.34, 0.08),
      new THREE.MeshStandardMaterial(),
    );
    body.name = 'body';
    scene.add(aperture, body);

    expect(entities.installTemplate('rift_portal', { scene, animations: [] })).toBe(true);
    const portalVisual = arenaRoot.getObjectByName('promoted-rift-portal-0');
    expect(portalVisual).toBeTruthy();
    const liner = portalVisual?.getObjectByName('rift-portal-void-liner') as THREE.Mesh;
    const backAperture = portalVisual?.getObjectByName('rift-portal-aperture-back') as THREE.Mesh;
    expect(liner).toBeInstanceOf(THREE.Mesh);
    expect(liner.userData.skipArenaOcclusion).toBe(true);
    expect((liner.material as THREE.MeshBasicMaterial).side).toBe(THREE.DoubleSide);
    expect(backAperture).toBeInstanceOf(THREE.Mesh);
    expect(backAperture.material).toBe(entities.portalMaterial.material);
    expect(backAperture.userData.skipArenaOcclusion).toBe(true);
    entities.dispose();
  });

  it('drops floating floor triangles from Quest 3 room mesh occluders while keeping vertical wall occlusion', () => {
    const mockRenderer = {
      xr: {
        isPresenting: true,
        getCamera: () => ({ cameras: [new THREE.PerspectiveCamera()] }),
        getDepthSensingMesh: () => null,
        getBinding: () => {
          throw new ReferenceError('unavailable');
        },
      },
    } as unknown as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    const occlusion = createArenaOcclusion(mockRenderer, {
      mode: 'mesh',
      occluderParent: scene,
    });

    // Combined global room mesh containing 2 horizontal carpet triangles floating at y=0.04m
    // plus 2 vertical wall triangles spanning y=0..2m at z=-2m.
    const globalSource = {} as XRMesh;
    const floorSource = {} as XRMesh;
    const fakeRoomScan = {
      floorY: () => 0,
      surfaces: new Map([
        [
          floorSource,
          {
            source: floorSource,
            type: 'mesh' as const,
            kind: 'floor' as const,
            tracked: true,
            lastChangedTime: 1,
            matrix: new THREE.Matrix4(),
            vertices: new Float32Array([-2, 0.05, -2, 2, 0.05, -2, 2, 0.05, 2]),
            indices: new Uint32Array([0, 1, 2]),
          },
        ],
        [
          globalSource,
          {
            source: globalSource,
            type: 'mesh' as const,
            kind: 'other' as const,
            tracked: true,
            lastChangedTime: 1,
            matrix: new THREE.Matrix4(),
            vertices: new Float32Array([
              // Floating floor quad (y = 0.04)
              -2, 0.04, -2, 2, 0.04, -2, 2, 0.04, 2, -2, 0.04, 2,
              // Vertical wall quad (z = -2, y = 0..2)
              -2, 0, -2, 2, 0, -2, 2, 2, -2, -2, 2, -2,
            ]),
            indices: new Uint32Array([
              0,
              1,
              2,
              0,
              2,
              3, // floor tris (must be stripped)
              4,
              5,
              6,
              4,
              6,
              7, // wall tris (must be kept)
            ]),
          },
        ],
      ]),
    };

    const source = occlusion.update(null, null, fakeRoomScan as never);
    expect(source).toBe('mesh');
    // Dedicated floor mesh skipped; only the filtered global mesh remains with its 2 wall triangles (6 indices).
    expect(occlusion.meshOccluderGroup.children).toHaveLength(1);
    const mesh = occlusion.meshOccluderGroup.children[0] as THREE.Mesh;
    expect(mesh.name).toBe('room-occluder-other');
    expect(mesh.geometry.index?.count).toBe(6);
    occlusion.dispose();
  });

  it('renders a 3D mesh laser beam when menus are open and blocks all weapons while interacting with UI', () => {
    const bus = createActionBus();
    const rig = createInputRig({ mountVisuals: false });
    const chest = createWarChestMenu({ actionBus: bus, inputRig: rig });
    const rayObj = chest.root.getObjectByName('war-chest-ui-ray');
    expect(rayObj).toBeInstanceOf(THREE.Mesh);

    chest.open();
    const fakeFrame = {
      session: { inputSources: [] },
      getViewerPose: () => ({
        transform: {
          position: { x: 0, y: 1.5, z: 0 },
          orientation: { x: 0, y: 0, z: 0, w: 1 },
        },
      }),
    } as unknown as XRFrame;
    const openInput = makeMinimalInput({
      pos: new THREE.Vector3(0.2, 1.3, -0.3),
      aimDir: new THREE.Vector3(0, 0, -1),
      sourceKind: 'controller',
    });
    chest.update(openInput, fakeFrame, {} as XRReferenceSpace, 1 / 72);
    expect(rayObj?.visible).toBe(true);
    chest.dispose();
    rig.dispose();

    // WeaponManager.setMenuOpen(true) must suppress handgun, machine_gun, and shotgun triggers.
    const manager = createWeaponManager({ initialWeaponId: 'handgun' });
    manager.setMenuOpen(true);
    const enemy = {
      id: 'e-1',
      archetype: 'goblin_raider' as const,
      x: 0,
      y: 0,
      z: -0.35,
      yawRadians: 0,
      hp: 30,
      maxHp: 30,
      state: 'marching' as const,
    };
    const firingInput = makeMinimalInput({
      pinchActive: true,
      pos: new THREE.Vector3(0, 0.1, 0),
      aimDir: new THREE.Vector3(0, 0, -1),
      sourceKind: 'controller',
    });
    const handgunEvents = manager.step(firingInput, 1 / 72, {
      enemies: [enemy],
      defenses: [],
      availableGold: 500,
    });
    expect(handgunEvents).toHaveLength(0);

    manager.equipWeapon('machine_gun');
    const mgEvents = manager.step(firingInput, 1 / 72, {
      enemies: [enemy],
      defenses: [],
      availableGold: 500,
    });
    expect(mgEvents).toHaveLength(0);
  });

  it('reduces firearm limb-only knockback without blocking severing and always decapitates on fatal headshots', async () => {
    const engine = createCombatEngine({
      seed: 42,
      arena: {
        width: 1.2,
        depth: 0.9,
        elevated: false,
        climbEdges: [],
      },
      practiceMode: true,
    });
    engine.startWave(true);
    for (let i = 0; i < 120 && engine.getSnapshot().activeEnemies.length < 2; i += 1) {
      engine.step(1 / 60);
    }
    const enemies = engine.getSnapshot().activeEnemies;
    expect(enemies.length).toBeGreaterThanOrEqual(2);
    const targetLimb = enemies[0];
    const targetHead = enemies[1];

    // Non-fatal handgun limb shot (impulse 8.5) must NOT stun-launch the living enemy body.
    engine.flushEvents();
    engine.applyHit({
      enemyId: targetLimb.id,
      zone: 'left_arm',
      damage: 10,
      impulse: [0, 1, -8.5],
      weaponId: 'handgun',
    });
    const limbEvents = engine.flushEvents();
    const afterLimb = engine.getEnemy(targetLimb.id);
    expect(afterLimb?.state).not.toBe('ragdoll_stunned');
    const dmgEv = limbEvents.find((e) => e.type === 'enemy_damaged');
    expect(
      dmgEv && dmgEv.type === 'enemy_damaged' ? Math.hypot(...dmgEv.impulse) : 99,
    ).toBeLessThan(2.5);

    // Fatal headshot with small damage must STILL pop the head off (`newlySevered` includes 'head').
    // First whittle HP down via torso tap, then finish with a small headshot.
    engine.applyHit({
      enemyId: targetHead.id,
      zone: 'torso',
      damage: Math.max(0, targetHead.hp - 5),
      impulse: [0, 0, -1],
      weaponId: 'machine_gun',
    });
    engine.flushEvents();
    const decapRes = engine.applyHit({
      enemyId: targetHead.id,
      zone: 'head',
      damage: 10,
      impulse: [0, 0, -1],
      weaponId: 'machine_gun',
    });
    expect(decapRes.killed).toBe(true);
    expect(decapRes.newlySevered).toContain('head');

    // RagdollPool must honor detachedZones so headless corpses do not spawn a second head.
    await initRapier();
    const world = new TableWarPhysicsWorld({
      width: 1.2,
      depth: 0.9,
      elevated: false,
      tableY: 0,
      floorY: 0,
    });
    const pool = createRagdollPool(world);
    const slotId = pool.activateFromEnemy({
      enemyId: 'decap-test',
      archetype: 'goblin_raider',
      position: [0, 0, 0],
      detachedZones: ['head', 'left_arm'],
    });
    expect(slotId).toBeGreaterThanOrEqual(0);
    const snap = pool.getActiveRagdolls().find((r) => r.enemyId === 'decap-test');
    expect(snap?.parts.head.detached).toBe(true);
    expect(snap?.parts.left_arm.detached).toBe(true);
    expect(snap?.parts.right_arm.detached).toBe(false);
    pool.dispose();
    world.dispose();
  });
});
