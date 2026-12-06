import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { DarkMagicEvent } from '../src/weapons/dark-magic.ts';
import {
  createWeaponManager,
  type WeaponEnemyTarget,
  type WeaponStepContext,
} from '../src/weapons/weapon-manager.ts';
import type { InputRigState } from '../src/xr/input-rig.ts';

const DT = 1 / 60;

function makeHand(handedness: Handedness) {
  const x = handedness === 'left' ? -0.25 : 0.25;
  return {
    tracked: true,
    sourceKind: 'hand' as const,
    gesture: {
      tracked: true,
      sourceKind: 'hand' as const,
      handedness,
      wristPosition: new THREE.Vector3(x, 0.25, 0.3),
      wristQuaternion: new THREE.Quaternion(),
      palmNormal: new THREE.Vector3(0, -1, 0),
      aimOrigin: new THREE.Vector3(x, 0.25, 0.3),
      aimDirection: new THREE.Vector3(0, 0, -1),
      pinchActive: false,
      pinchStrength: 0,
      pinchMidpoint: new THREE.Vector3(x, 0.25, 0.3),
      fistActive: false,
      fistStrength: 0,
      pistolPoseActive: false,
      triggerCurl: 0,
      openPalmUp: false,
      thumbIndexSpanActive: false,
      thumbTip: new THREE.Vector3(x, 0.25, 0.3),
      indexTip: new THREE.Vector3(x, 0.25, 0.25),
      thumbIndexSpanMeters: 0,
    },
    currentVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
    releaseVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
  };
}

function makeInput() {
  return {
    left: makeHand('left'),
    right: makeHand('right'),
    activeInputKind: 'hand' as const,
    dominantHand: 'right' as Handedness,
  };
}

type TestInput = ReturnType<typeof makeInput>;

function goblin(id: string, x: number, z: number): WeaponEnemyTarget {
  return { id, archetype: 'goblin_raider', x, y: 0, z, yawRadians: 0 };
}

function slamFists(input: TestInput): void {
  for (const side of ['left', 'right'] as const) {
    const g = input[side].gesture;
    const x = side === 'left' ? -0.05 : 0.05;
    g.fistActive = true;
    g.aimOrigin.set(x, 0.02, 0);
    g.wristPosition.set(x, 0.02, 0.05);
    input[side].currentVelocity.linear.set(0, -2, 0);
    input[side].currentVelocity.speed = 2;
  }
}

function liftFists(input: TestInput): void {
  for (const side of ['left', 'right'] as const) {
    const g = input[side].gesture;
    g.fistActive = false;
    g.aimOrigin.y = 0.25;
    g.wristPosition.y = 0.25;
    input[side].currentVelocity.linear.set(0, 0, 0);
    input[side].currentVelocity.speed = 0;
  }
}

function stepAll(
  manager: ReturnType<typeof createWeaponManager>,
  input: TestInput,
  context: WeaponStepContext,
  frames: number,
): DarkMagicEvent[] {
  const out: DarkMagicEvent[] = [];
  for (let i = 0; i < frames; i += 1) {
    manager.step(input as unknown as InputRigState, DT, context);
    out.push(...manager.takeDarkMagicEvents());
  }
  return out;
}

describe('P6-T6 WeaponManager Phase 6 arsenal wiring', () => {
  it('equips every Phase 6 weapon id and resets to bare hands', () => {
    const manager = createWeaponManager();
    for (const id of [
      'machine_gun',
      'sword',
      'battle_axe',
      'shotgun',
      'grenade',
      'dark_magic',
    ] as const) {
      manager.equipWeapon(id);
      expect(manager.activeWeaponId).toBe(id);
      expect(manager.activeBuildTool).toBe('none');
    }
    manager.reset();
    expect(manager.activeWeaponId).toBe('bare_hands');
  });

  it('accepts Phase 6 defenses as build tools', () => {
    const manager = createWeaponManager();
    for (const id of [
      'chain_link',
      'stone_wall',
      'spike_trap',
      'barbed_wire',
      'ballista_turret',
    ] as const) {
      manager.setBuildTool(id);
      expect(manager.activeBuildTool).toBe(id);
    }
  });

  it('casts Frost Nova through the manager and keeps thaw timers ticking after a weapon switch', () => {
    const manager = createWeaponManager();
    manager.equipWeapon('dark_magic');
    const input = makeInput();
    const context: WeaponStepContext = { enemies: [goblin('g1', 0, 0.2)] };
    slamFists(input);
    const events = stepAll(manager, input, context, 1);
    const nova = events.find((e) => e.type === 'frost_nova');
    expect(nova?.type === 'frost_nova' && nova.frozenIds.includes('g1')).toBe(true);
    expect(manager.darkMagic.isFrozen('g1')).toBe(true);
    liftFists(input);

    manager.equipWeapon('sword');
    const later = stepAll(manager, input, context, Math.round(6 / DT));
    expect(later.some((e) => e.type === 'enemy_thaw' && e.enemyId === 'g1')).toBe(true);
    expect(manager.darkMagic.frozenCount()).toBe(0);
  });

  it('blocks casting while the War-Chest is open and reports casting as combat-busy', () => {
    const manager = createWeaponManager();
    manager.equipWeapon('dark_magic');
    const input = makeInput();
    const context: WeaponStepContext = { enemies: [] };
    input.right.gesture.openPalmUp = true;
    input.right.gesture.palmNormal.set(0, 1, 0);
    stepAll(manager, input, context, 3);
    expect(manager.darkMagic.isCasting()).toBe(true);
    expect(manager.isCombatBusy()).toBe(true);

    manager.setMenuOpen(true);
    const events = stepAll(manager, input, context, 2);
    expect(events.some((e) => e.type === 'spell_charge_cancel')).toBe(true);
    expect(manager.darkMagic.isCasting()).toBe(false);
  });

  it('keeps a thrown grenade flying after switching weapons until it detonates', () => {
    const manager = createWeaponManager();
    manager.equipWeapon('grenade');
    const input = makeInput();
    const context: WeaponStepContext = { enemies: [] };
    // Grip with the dominant hand, pull the pin with the off hand, then release to throw.
    input.right.gesture.fistActive = true;
    manager.step(input as unknown as InputRigState, DT, context);
    input.left.gesture.pinchActive = true;
    input.left.gesture.pinchMidpoint.copy(input.right.gesture.wristPosition);
    const lit = manager.step(input as unknown as InputRigState, DT, context);
    expect(lit.some((e) => e.type === 'grenade_ignite')).toBe(true);
    input.right.gesture.fistActive = false;
    input.right.releaseVelocity.linear.set(0, 1, -2);
    const thrown = manager.step(input as unknown as InputRigState, DT, context);
    expect(thrown.some((e) => e.type === 'grenade_throw')).toBe(true);

    manager.equipWeapon('bare_hands');
    let detonated = false;
    for (let i = 0; i < Math.round(8 / DT) && !detonated; i += 1) {
      const evs = manager.step(input as unknown as InputRigState, DT, context);
      detonated = evs.some((e) => e.type === 'grenade_detonate');
    }
    expect(detonated).toBe(true);
  });
});
