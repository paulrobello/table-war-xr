import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createActionBus, type GameAction } from '../src/core/actions.ts';
import { createArenaManager } from '../src/mr/arena-manager.ts';
import { createArenaOcclusion } from '../src/mr/occlusion.ts';
import { createCombatEngine } from '../src/sim/combat-engine.ts';
import { createWeaponManager } from '../src/weapons/weapon-manager.ts';
import { createHudPanel } from '../src/xr/hud-panel.ts';
import { createInputRig, type InputRigState } from '../src/xr/input-rig.ts';
import { createWarChestMenu } from '../src/xr/war-chest-menu.ts';

function makeMinimalInput(overrides?: {
  pinchActive?: boolean;
  fistActive?: boolean;
  pos?: THREE.Vector3;
  aimDir?: THREE.Vector3;
  speed?: number;
}): InputRigState {
  const pos = overrides?.pos ?? new THREE.Vector3(0, 0.08, 0.25);
  const aimDir = overrides?.aimDir ?? new THREE.Vector3(0, -0.5, -0.866).normalize();
  const speed = overrides?.speed ?? 0;
  const makeSide = (handedness: 'left' | 'right', active: boolean) => ({
    tracked: active,
    sourceKind: (active ? 'hand' : 'none') as 'hand' | 'none',
    gesture: {
      tracked: active,
      sourceKind: (active ? 'hand' : 'none') as 'hand' | 'none',
      handedness,
      wristPosition: pos.clone(),
      wristQuaternion: new THREE.Quaternion(),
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
});
