import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { getEnemySpec } from '../src/content/enemies.ts';
import { getMetaUpgradeCost, getMetaUpgradeSpec, META_UPGRADES } from '../src/content/meta-tree.ts';
import { getWeaponSpec, WEAPON_BY_ID, WEAPONS } from '../src/content/weapons.ts';
import { type CombatEngine, createCombatEngine, type SimEnemy } from '../src/sim/combat-engine.ts';
import { createGrenadeController, GRENADE_SHRAPNEL_ZONES } from '../src/weapons/grenade.ts';
import {
  createMachineGunController,
  MACHINE_GUN_HEAT_PER_ROUND,
  MACHINE_GUN_SHELL_POOL_SIZE,
  MACHINE_GUN_TRACER_POOL_SIZE,
  MACHINE_GUN_VENT_RESUME_HEAT,
} from '../src/weapons/machine-gun.ts';
import { createMeleeBladeController } from '../src/weapons/melee-blade.ts';
import {
  computeShotgunPelletOffsets,
  createShotgunController,
  SHOTGUN_FORE_END_OFFSET_METERS,
} from '../src/weapons/shotgun.ts';
import type {
  WeaponCombatEvent,
  WeaponEnemyTarget,
  WeaponHitEvent,
  WeaponStepContext,
} from '../src/weapons/types.ts';
import type { InputRigState } from '../src/xr/input-rig.ts';

const DT = 1 / 60;
const STUN_IMPULSE_THRESHOLD = 4.0;

interface MutableTestHand {
  tracked: boolean;
  sourceKind: 'hand' | 'controller' | 'none';
  gesture: {
    tracked: boolean;
    sourceKind: 'hand' | 'controller' | 'none';
    handedness: Handedness;
    wristPosition: THREE.Vector3;
    wristQuaternion: THREE.Quaternion;
    palmNormal: THREE.Vector3;
    aimOrigin: THREE.Vector3;
    aimDirection: THREE.Vector3;
    pinchActive: boolean;
    pinchStrength: number;
    pinchMidpoint: THREE.Vector3;
    fistActive: boolean;
    fistStrength: number;
    pistolPoseActive: boolean;
    triggerCurl: number;
    openPalmUp: boolean;
    thumbIndexSpanActive: boolean;
    thumbTip: THREE.Vector3;
    indexTip: THREE.Vector3;
    thumbIndexSpanMeters: number;
  };
  currentVelocity: { linear: THREE.Vector3; angular: THREE.Vector3; speed: number };
  releaseVelocity: { linear: THREE.Vector3; angular: THREE.Vector3; speed: number };
}

interface MutableTestInput {
  left: MutableTestHand;
  right: MutableTestHand;
  activeInputKind: 'hand' | 'controller' | 'none';
  dominantHand: Handedness;
}

function makeMutableHand(handedness: Handedness): MutableTestHand {
  const x = handedness === 'left' ? -0.25 : 0.25;
  return {
    tracked: true,
    sourceKind: 'hand',
    gesture: {
      tracked: true,
      sourceKind: 'hand',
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
      thumbTip: new THREE.Vector3(),
      indexTip: new THREE.Vector3(),
      thumbIndexSpanMeters: 0,
    },
    currentVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
    releaseVelocity: { linear: new THREE.Vector3(), angular: new THREE.Vector3(), speed: 0 },
  };
}

function makeTestInput(dominantHand: Handedness = 'right'): MutableTestInput {
  return {
    left: makeMutableHand('left'),
    right: makeMutableHand('right'),
    activeInputKind: 'hand',
    dominantHand,
  };
}

function asRig(input: MutableTestInput): InputRigState {
  return input as unknown as InputRigState;
}

function setHandPosition(hand: MutableTestHand, x: number, y: number, z: number): void {
  hand.gesture.wristPosition.set(x, y, z);
  hand.gesture.aimOrigin.set(x, y, z);
  hand.gesture.pinchMidpoint.set(x, y, z);
}

function setHandVelocity(hand: MutableTestHand, vx: number, vy: number, vz: number): void {
  hand.currentVelocity.linear.set(vx, vy, vz);
  hand.currentVelocity.angular.set(0, 0, 0);
  hand.currentVelocity.speed = Math.hypot(vx, vy, vz);
}

function setReleaseVelocity(hand: MutableTestHand, vx: number, vy: number, vz: number): void {
  hand.releaseVelocity.linear.set(vx, vy, vz);
  hand.releaseVelocity.speed = Math.hypot(vx, vy, vz);
}

function hitsOf(events: readonly WeaponCombatEvent[]): WeaponHitEvent[] {
  return events.filter((e): e is WeaponHitEvent => e.type === 'hit');
}

function impulseMagnitude(hit: WeaponHitEvent): number {
  return Math.hypot(hit.impulse[0], hit.impulse[1], hit.impulse[2]);
}

function target(
  id: string,
  archetype: WeaponEnemyTarget['archetype'],
  x: number,
  y: number,
  z: number,
): WeaponEnemyTarget {
  return { id, archetype, x, y, z, yawRadians: 0 };
}

/** Starts wave 1 (Goblins only) and returns `count` live Goblins frozen at the given poses. */
function spawnSimGoblins(
  seed: number,
  poses: readonly (readonly [number, number, number])[],
): { sim: CombatEngine; goblins: SimEnemy[] } {
  const sim = createCombatEngine({ seed, initialStartingGold: 200 });
  sim.startWave(true);
  for (let i = 0; i < 40 && sim.getSnapshot().activeEnemies.length < poses.length; i += 1) {
    sim.step(0.5);
  }
  const goblins = sim
    .getSnapshot()
    .activeEnemies.filter((e) => e.archetype === 'goblin_raider' && e.state !== 'dead')
    .slice(0, poses.length);
  expect(goblins.length).toBe(poses.length);
  goblins.forEach((g, i) => {
    const pose = poses[i];
    sim.setEnemyPose(g.id, pose[0], pose[1], pose[2], 0);
  });
  return { sim, goblins: goblins.map((g) => sim.getEnemy(g.id) as SimEnemy) };
}

function toTargets(goblins: readonly SimEnemy[]): WeaponEnemyTarget[] {
  return goblins.map((g) => ({
    id: g.id,
    archetype: g.archetype,
    x: g.x,
    y: g.y,
    z: g.z,
    yawRadians: g.yawRadians,
    state: g.state,
  }));
}

describe('P6-T1 content: weapon specs & Meta Souls unlock nodes', () => {
  it('registers sword, battle_axe, shotgun & grenade as locked P6 weapons with 1:1 unlock nodes', () => {
    const sword = getWeaponSpec('sword');
    const axe = getWeaponSpec('battle_axe');
    const shotgun = getWeaponSpec('shotgun');
    const grenade = getWeaponSpec('grenade');
    const machineGun = getWeaponSpec('machine_gun');

    expect(sword.category).toBe('melee_blade');
    expect(axe.category).toBe('melee_blade');
    expect(sword.cleaveSpeedThreshold).toBe(1.8);
    expect(axe.cleaveSpeedThreshold).toBe(1.8);
    expect(axe.damage).toBeGreaterThan(sword.damage);
    expect(shotgun.category).toBe('shotgun');
    expect(shotgun.pelletCount).toBe(7);
    expect(grenade.category).toBe('throwable_explosive');
    expect(grenade.fuseSec).toBe(2.2);
    expect(grenade.blastRadiusMeters).toBe(0.28);
    expect(machineGun.triggerHoldThreshold).toBe(0.6);

    for (const id of ['machine_gun', 'sword', 'battle_axe', 'shotgun', 'grenade'] as const) {
      const spec = WEAPON_BY_ID[id];
      expect(spec.phase).toBe('p6');
      expect(spec.metaUnlockedByDefault).toBe(false);
      const node = META_UPGRADES.find((n) => n.unlocksContentId === id);
      expect(node, `unlock node for ${id}`).toBeDefined();
      if (node) {
        expect(getMetaUpgradeSpec(node.id)).toBe(node);
        expect(node.kind).toBe('content_unlock');
        expect(getMetaUpgradeCost(node.id, 0)).toBe(spec.metaUnlockCost);
      }
    }
    expect(new Set(WEAPONS.map((w) => w.id)).size).toBe(WEAPONS.length);
  });

  it('gates P6 weapon purchases on the meta unlock content id in CombatEngine', () => {
    const locked = createCombatEngine({ seed: 3, initialStartingGold: 200 });
    expect(locked.purchaseWeapon('sword').ok).toBe(false);
    const unlocked = createCombatEngine({
      seed: 3,
      initialStartingGold: 200,
      unlockedMetaContentIds: ['sword', 'shotgun', 'grenade', 'battle_axe'],
    });
    for (const id of ['sword', 'battle_axe', 'shotgun', 'grenade']) {
      expect(unlocked.purchaseWeapon(id).ok).toBe(true);
    }
  });
});

describe('P6-T1 Machine Gun: sustained auto-fire, heat/mag cycle, pooled tracers & piercing', () => {
  it('fires at roundsPerSecond only while triggerCurl > 0.60, overheats, vents, empties and auto-reloads', () => {
    const spec = WEAPON_BY_ID.machine_gun;
    const mg = createMachineGunController();
    const input = makeTestInput('right');
    input.right.gesture.pistolPoseActive = true;
    const ctx: WeaponStepContext = { enemies: [] };

    // Below the 0.60 hold threshold: no fire.
    input.right.gesture.triggerCurl = 0.6;
    for (let i = 0; i < 30; i += 1) {
      expect(mg.step(asRig(input), DT, ctx).some((e) => e.type === 'machine_gun_fire')).toBe(false);
    }

    // Sustained hold for exactly 1 s: first round on the rising edge, then fixed cadence.
    input.right.gesture.triggerCurl = 0.61;
    let fired = 0;
    for (let i = 0; i < 60; i += 1) {
      fired += mg.step(asRig(input), DT, ctx).filter((e) => e.type === 'machine_gun_fire').length;
    }
    expect(fired).toBe(spec.roundsPerSecond);
    expect(mg.state.firing).toBe(true);
    expect(mg.state.heat).toBeCloseTo(spec.roundsPerSecond * MACHINE_GUN_HEAT_PER_ROUND, 6);

    // Keep holding until the barrel overheats.
    const roundsToOverheat = Math.ceil(1 / MACHINE_GUN_HEAT_PER_ROUND - 1e-9);
    let sawOverheat = false;
    for (let i = 0; i < 600 && !sawOverheat; i += 1) {
      const events = mg.step(asRig(input), DT, ctx);
      fired += events.filter((e) => e.type === 'machine_gun_fire').length;
      sawOverheat = events.some((e) => e.type === 'machine_gun_overheat' && !e.vented);
    }
    expect(sawOverheat).toBe(true);
    expect(fired).toBe(roundsToOverheat);
    expect(mg.state.overheated).toBe(true);
    expect(mg.state.ammo).toBe(spec.magazineSize - roundsToOverheat);

    // Overheated: holding the trigger fires nothing while the barrel vents to the resume heat.
    let vented = false;
    let ventFrames = 0;
    while (!vented && ventFrames < 600) {
      const events = mg.step(asRig(input), DT, ctx);
      expect(events.some((e) => e.type === 'machine_gun_fire')).toBe(false);
      vented = events.some((e) => e.type === 'machine_gun_overheat' && e.vented);
      ventFrames += 1;
    }
    expect(vented).toBe(true);
    expect(mg.state.heat).toBeLessThanOrEqual(MACHINE_GUN_VENT_RESUME_HEAT);

    // Resume fire until the magazine empties, triggering the auto-reload.
    let sawReloadStart = false;
    for (let i = 0; i < 600 && !sawReloadStart; i += 1) {
      const events = mg.step(asRig(input), DT, ctx);
      fired += events.filter((e) => e.type === 'machine_gun_fire').length;
      sawReloadStart = events.some(
        (e) => e.type === 'p6_reload_start' && e.weaponId === 'machine_gun' && e.method === 'auto',
      );
    }
    expect(sawReloadStart).toBe(true);
    expect(fired).toBe(spec.magazineSize);
    expect(mg.state.ammo).toBe(0);
    expect(mg.state.reloading).toBe(true);

    // Holding the trigger through a reload resumes fire on completion, so release it to inspect the full magazine.
    input.right.gesture.triggerCurl = 0;
    let reloadFrames = 0;
    let reloaded = false;
    while (!reloaded && reloadFrames < 200) {
      const events = mg.step(asRig(input), DT, ctx);
      reloaded = events.some((e) => e.type === 'p6_reload_complete');
      reloadFrames += 1;
    }
    expect(reloaded).toBe(true);
    expect(reloadFrames * DT).toBeCloseTo(spec.reloadDurationSec, 1);
    expect(mg.state.ammo).toBe(spec.magazineSize);

    // Releasing the trigger stops fire immediately; wrist snap tops up a partial magazine.
    input.right.gesture.triggerCurl = 0.2;
    expect(mg.step(asRig(input), DT, ctx).some((e) => e.type === 'machine_gun_fire')).toBe(false);
    input.right.gesture.triggerCurl = 0.9;
    mg.step(asRig(input), DT, ctx);
    expect(mg.state.ammo).toBe(spec.magazineSize - 1);
    input.right.gesture.triggerCurl = 0;
    input.right.currentVelocity.angular.set(-5, 0, 0);
    const snap = mg.step(asRig(input), DT, ctx);
    expect(snap.some((e) => e.type === 'p6_reload_start' && e.method === 'wrist_snap')).toBe(true);
    expect(mg.state.ammo).toBe(spec.magazineSize);
  });

  it('streams pooled tracers/shells, pierces 2 enemies per round, and shreds crowds in CombatEngine', () => {
    const mg = createMachineGunController();
    const tracerRefs = [...mg.state.tracers];
    const shellRefs = [...mg.state.shells];
    expect(tracerRefs.length).toBe(MACHINE_GUN_TRACER_POOL_SIZE);
    expect(shellRefs.length).toBe(MACHINE_GUN_SHELL_POOL_SIZE);

    // Two goblins in a line down the barrel plus one far off-axis.
    const { sim, goblins } = spawnSimGoblins(11, [
      [0.25, 0, -0.1],
      [0.25, 0, -0.35],
      [0.6, 0, -0.35],
    ]);
    const enemies = toTargets(goblins);
    const input = makeTestInput('right');
    setHandPosition(input.right, 0.25, 0.08, 0.3);
    input.right.gesture.pistolPoseActive = true;
    input.right.gesture.triggerCurl = 0.95;

    const first = mg.step(asRig(input), DT, { enemies });
    const firstHits = hitsOf(first);
    expect(firstHits.map((h) => h.enemyId)).toEqual([goblins[0].id, goblins[1].id]);
    expect(impulseMagnitude(firstHits[1])).toBeLessThan(impulseMagnitude(firstHits[0]));
    expect(impulseMagnitude(firstHits[1])).toBeGreaterThanOrEqual(STUN_IMPULSE_THRESHOLD);
    expect(first.some((e) => e.type === 'machine_gun_fire' && e.tracerSlot === 0)).toBe(true);

    for (const hit of firstHits) {
      const res = sim.applyHit(hit);
      expect(res.killed).toBe(true);
    }
    expect(sim.getEnemy(goblins[2].id)?.state).not.toBe('dead');

    // Per-round sever score crosses every non-Troll limb threshold (multi-limb severing).
    const spec = WEAPON_BY_ID.machine_gun;
    const severScore = spec.damage * spec.severMultiplier + spec.impulse * 2;
    for (const archetype of ['goblin_raider', 'skeleton_sapper', 'orc_marauder'] as const) {
      const thresholds = getEnemySpec(archetype).severThresholds;
      for (const limb of ['left_arm', 'right_arm', 'left_leg', 'right_leg'] as const) {
        expect(severScore).toBeGreaterThanOrEqual(thresholds[limb]);
      }
    }

    // 3 s of sustained fire: tracer/shell pools never grow or swap objects.
    for (let i = 0; i < 180; i += 1) mg.step(asRig(input), DT, { enemies: [] });
    expect(mg.state.tracers).toHaveLength(MACHINE_GUN_TRACER_POOL_SIZE);
    expect(mg.state.shells).toHaveLength(MACHINE_GUN_SHELL_POOL_SIZE);
    mg.state.tracers.forEach((t, i) => {
      expect(t).toBe(tracerRefs[i]);
    });
    mg.state.shells.forEach((shell, i) => {
      expect(shell).toBe(shellRefs[i]);
    });
    expect(mg.state.tracers.some((t) => t.active)).toBe(false);
  });
});

describe('P6-T1 Melee Blade: 60 Hz swept edge, >= 1.8 m/s blade-plane cleave & Troll stagger', () => {
  function swingAcross(
    blade: ReturnType<typeof createMeleeBladeController>,
    input: MutableTestInput,
    y: number,
    speed: number,
    enemies: readonly WeaponEnemyTarget[],
  ): readonly WeaponCombatEvent[] {
    setHandPosition(input.right, -0.08, y, 0.2);
    setHandVelocity(input.right, speed, 0, 0);
    blade.step(asRig(input), DT, { enemies });
    setHandPosition(input.right, 0.08, y, 0.2);
    return blade.step(asRig(input), DT, { enemies });
  }

  it('ignores swings below 1.8 m/s and cleaves the head with an edge-aligned swing at >= 1.8 m/s', () => {
    const goblinHeadY = getEnemySpec('goblin_raider').heightMeters * 0.89;
    const enemies = [target('gob', 'goblin_raider', 0, 0, 0)];

    const slow = createMeleeBladeController('sword');
    const slowInput = makeTestInput('right');
    slowInput.right.gesture.palmNormal.set(0, 1, 0);
    expect(hitsOf(swingAcross(slow, slowInput, goblinHeadY, 1.75, enemies))).toHaveLength(0);

    const sword = createMeleeBladeController('sword');
    const input = makeTestInput('right');
    input.right.gesture.palmNormal.set(0, 1, 0);
    const events = swingAcross(sword, input, goblinHeadY, 1.8, enemies);
    const hits = hitsOf(events);
    expect(events.some((e) => e.type === 'blade_swing' && e.edgeAligned)).toBe(true);
    expect(hits).toHaveLength(1);
    expect(hits[0].zone).toBe('head');
    expect(hits[0].weaponId).toBe('sword');
    expect(hits[0].damage).toBe(WEAPON_BY_ID.sword.damage);
  });

  it('cleaves limbs on Goblins/Skeletons/Orcs and staggers Trolls with a torso blow', () => {
    for (const archetype of ['goblin_raider', 'skeleton_sapper', 'orc_marauder'] as const) {
      for (const weaponId of ['sword', 'battle_axe'] as const) {
        const blade = createMeleeBladeController(weaponId);
        const input = makeTestInput('right');
        input.right.gesture.palmNormal.set(0, -1, 0);
        const armY = getEnemySpec(archetype).heightMeters * 0.58;
        const hits = hitsOf(
          swingAcross(blade, input, armY, 2.4, [target('e', archetype, 0, 0, 0)]),
        );
        expect(hits, `${weaponId} vs ${archetype}`).toHaveLength(1);
        expect(['left_arm', 'right_arm']).toContain(hits[0].zone);

        // Content-threshold check: the cleave's sever score beats this archetype's limb seam.
        const spec = WEAPON_BY_ID[weaponId];
        const score = hits[0].damage * spec.severMultiplier + impulseMagnitude(hits[0]) * 2;
        expect(score).toBeGreaterThanOrEqual(
          getEnemySpec(archetype).severThresholds[hits[0].zone as 'left_arm' | 'right_arm'],
        );
      }
    }

    const sword = createMeleeBladeController('sword');
    const input = makeTestInput('right');
    input.right.gesture.palmNormal.set(0, 1, 0);
    const troll = getEnemySpec('troll_brute');
    const trollHits = hitsOf(
      swingAcross(sword, input, troll.heightMeters * 0.58, 2.4, [
        target('troll', 'troll_brute', 0, 0, 0),
      ]),
    );
    expect(trollHits).toHaveLength(1);
    expect(trollHits[0].zone).toBe('torso');
    expect(trollHits[0].damage).toBeLessThan(troll.maxHp);
    expect(impulseMagnitude(trollHits[0])).toBeGreaterThan(STUN_IMPULSE_THRESHOLD * 2);
  });

  it('downgrades off-plane (flat-of-blade) swings and decapitates real Goblins in CombatEngine', () => {
    const goblinHeadY = getEnemySpec('goblin_raider').heightMeters * 0.89;
    const flat = createMeleeBladeController('sword');
    const flatInput = makeTestInput('right');
    flatInput.right.gesture.palmNormal.set(1, 0, 0);
    const flatEvents = swingAcross(flat, flatInput, goblinHeadY, 2.4, [
      target('gob', 'goblin_raider', 0, 0, 0),
    ]);
    expect(flatEvents.some((e) => e.type === 'blade_swing' && !e.edgeAligned)).toBe(true);
    const flatHits = hitsOf(flatEvents);
    expect(flatHits).toHaveLength(1);
    expect(flatHits[0].zone).toBe('torso');
    expect(flatHits[0].damage).toBeLessThan(WEAPON_BY_ID.sword.damage);

    const { sim, goblins } = spawnSimGoblins(21, [[0, 0, 0]]);
    const axe = createMeleeBladeController('battle_axe');
    const input = makeTestInput('right');
    input.right.gesture.palmNormal.set(0, 1, 0);
    const hits = hitsOf(swingAcross(axe, input, goblinHeadY, 2.2, toTargets(goblins)));
    expect(hits).toHaveLength(1);
    const res = sim.applyHit(hits[0]);
    expect(res.killed).toBe(true);
    expect(res.newlySevered).toContain('head');

    // Same swing continuing through the next frame does not double-hit the same enemy.
    setHandPosition(input.right, 0.2, goblinHeadY, 0.2);
    expect(hitsOf(axe.step(asRig(input), DT, { enemies: toTargets(goblins) }))).toHaveLength(0);
  });
});

describe('P6-T1 Blunderbuss: 7-pellet swept cone, close-range gibbing & pump/wrist-snap reload', () => {
  it('lays out exactly 7 deterministic pellets inside the spread cone', () => {
    const spec = WEAPON_BY_ID.shotgun;
    const offsets = computeShotgunPelletOffsets(spec.pelletCount, spec.spreadConeRadians);
    expect(offsets).toHaveLength(7);
    expect(offsets[0]).toEqual([0, 0]);

    const shotgun = createShotgunController();
    const input = makeTestInput('right');
    input.right.gesture.pistolPoseActive = true;
    input.right.gesture.triggerCurl = 0.9;
    const events = shotgun.step(asRig(input), DT, { enemies: [] });
    const blast = events.find((e) => e.type === 'shotgun_blast');
    expect(blast).toMatchObject({ pelletCount: 7, remainingAmmo: spec.magazineSize - 1 });

    const aim = new THREE.Vector3(0, 0, -1);
    const dirs = shotgun.state.pellets.map((p) => p.direction);
    expect(shotgun.state.pellets.every((p) => p.active)).toBe(true);
    for (const dir of dirs) {
      expect(dir.angleTo(aim)).toBeLessThanOrEqual(spec.spreadConeRadians / 2 + 1e-6);
    }
    const unique = new Set(dirs.map((d) => `${d.x.toFixed(4)},${d.y.toFixed(4)}`));
    expect(unique.size).toBe(7);
  });

  it('gibs a point-blank Goblin with multiple stacked pellets and weakens knockback at range', () => {
    const { sim, goblins } = spawnSimGoblins(31, [[0.25, 0, 0.1]]);
    const shotgun = createShotgunController();
    const input = makeTestInput('right');
    const torsoY = getEnemySpec('goblin_raider').heightMeters * 0.6;
    setHandPosition(input.right, 0.25, torsoY, 0.3);
    input.right.gesture.pistolPoseActive = true;
    input.right.gesture.triggerCurl = 0.9;

    const hits = hitsOf(shotgun.step(asRig(input), DT, { enemies: toTargets(goblins) }));
    expect(hits.length).toBeGreaterThanOrEqual(3);
    expect(hits.every((h) => h.weaponId === 'shotgun')).toBe(true);
    const severed = new Set<string>();
    let killed = false;
    for (const hit of hits) {
      const res = sim.applyHit(hit);
      killed ||= res.killed;
      for (const z of res.newlySevered) severed.add(z);
    }
    expect(killed).toBe(true);
    expect(severed.size).toBeGreaterThanOrEqual(1);

    // Same blast from 1.2 m away: weaker per-pellet impulse than point-blank.
    const far = createShotgunController();
    const farInput = makeTestInput('right');
    setHandPosition(farInput.right, 0, torsoY, 1.2);
    farInput.right.gesture.pistolPoseActive = true;
    farInput.right.gesture.triggerCurl = 0.9;
    const farHits = hitsOf(
      far.step(asRig(farInput), DT, { enemies: [target('g', 'goblin_raider', 0, 0, 0)] }),
    );
    expect(farHits.length).toBeGreaterThanOrEqual(1);
    expect(impulseMagnitude(farHits[0])).toBeLessThan(impulseMagnitude(hits[0]));
    expect(farHits[0].damage).toBeLessThan(hits[0].damage);
  });

  it('enforces trigger hysteresis, auto-reloads when empty, and reloads via two-hand pump or wrist snap', () => {
    const spec = WEAPON_BY_ID.shotgun;
    const shotgun = createShotgunController();
    const input = makeTestInput('right');
    input.right.gesture.pistolPoseActive = true;
    const ctx: WeaponStepContext = { enemies: [] };
    const pullTrigger = (): readonly WeaponCombatEvent[] => {
      input.right.gesture.triggerCurl = 0.2;
      for (let i = 0; i < 45; i += 1) shotgun.step(asRig(input), DT, ctx);
      input.right.gesture.triggerCurl = 0.9;
      return shotgun.step(asRig(input), DT, ctx);
    };

    expect(pullTrigger().some((e) => e.type === 'shotgun_blast')).toBe(true);
    // Holding the trigger does not refire.
    for (let i = 0; i < 60; i += 1) {
      expect(shotgun.step(asRig(input), DT, ctx).some((e) => e.type === 'shotgun_blast')).toBe(
        false,
      );
    }
    expect(shotgun.state.ammo).toBe(spec.magazineSize - 1);

    // Two-hand pump: off-hand pinches the fore-end then strokes back toward the stock.
    input.right.gesture.triggerCurl = 0;
    const foreEnd = input.right.gesture.aimOrigin
      .clone()
      .addScaledVector(input.right.gesture.aimDirection, SHOTGUN_FORE_END_OFFSET_METERS);
    input.left.gesture.pinchActive = true;
    input.left.gesture.pinchMidpoint.copy(foreEnd);
    shotgun.step(asRig(input), DT, ctx);
    expect(shotgun.state.pumpGripped).toBe(true);
    input.left.gesture.pinchMidpoint.addScaledVector(input.right.gesture.aimDirection, -0.07);
    const pump = shotgun.step(asRig(input), DT, ctx);
    expect(pump.some((e) => e.type === 'p6_reload_start' && e.method === 'pump')).toBe(true);
    expect(shotgun.state.ammo).toBe(spec.magazineSize);
    input.left.gesture.pinchActive = false;

    // Empty the magazine -> auto-reload over reloadDurationSec.
    for (let i = 0; i < spec.magazineSize; i += 1) {
      expect(pullTrigger().some((e) => e.type === 'shotgun_blast')).toBe(true);
    }
    expect(shotgun.state.ammo).toBe(0);
    expect(shotgun.state.reloading).toBe(true);
    let frames = 0;
    let reloaded = false;
    while (!reloaded && frames < 200) {
      reloaded = shotgun.step(asRig(input), DT, ctx).some((e) => e.type === 'p6_reload_complete');
      frames += 1;
    }
    expect(frames * DT).toBeCloseTo(spec.reloadDurationSec, 1);

    // Wrist snap tops up after a single blast.
    pullTrigger();
    input.right.gesture.triggerCurl = 0;
    input.right.currentVelocity.angular.set(-5, 0, 0);
    const snap = shotgun.step(asRig(input), DT, ctx);
    expect(snap.some((e) => e.type === 'p6_reload_start' && e.method === 'wrist_snap')).toBe(true);
    expect(shotgun.state.ammo).toBe(spec.magazineSize);
  });
});

describe('P6-T1 Alchemical Grenade: off-hand pin pull, ballistic throw, 2.2 s fuse / impact & 0.28 m blast', () => {
  function igniteAndThrow(
    grenade: ReturnType<typeof createGrenadeController>,
    input: MutableTestInput,
    release: readonly [number, number, number],
    enemies: readonly WeaponEnemyTarget[] = [],
  ): number {
    input.right.gesture.fistActive = true;
    setHandPosition(input.right, 0, 0.2, 0.3);
    grenade.step(asRig(input), DT, { enemies });

    // Off-hand pinch too far from the grenade does not pull the pin.
    input.left.gesture.pinchActive = true;
    input.left.gesture.pinchMidpoint.set(-0.3, 0.2, 0.3);
    grenade.step(asRig(input), DT, { enemies });
    expect(grenade.state.phase).toBe('ready');
    input.left.gesture.pinchActive = false;
    grenade.step(asRig(input), DT, { enemies });

    input.left.gesture.pinchActive = true;
    input.left.gesture.pinchMidpoint.set(-0.04, 0.2, 0.3);
    const ignite = grenade.step(asRig(input), DT, { enemies });
    expect(ignite.some((e) => e.type === 'grenade_ignite')).toBe(true);
    expect(grenade.state.phase).toBe('lit');

    input.right.gesture.fistActive = false;
    setReleaseVelocity(input.right, release[0], release[1], release[2]);
    const thrown = grenade.step(asRig(input), DT, { enemies });
    const throwEvent = thrown.find((e) => e.type === 'grenade_throw');
    expect(throwEvent?.velocity[2]).toBeCloseTo(
      release[2] * WEAPON_BY_ID.grenade.throwAssistMultiplier,
      6,
    );
    return 2 * DT;
  }

  it('flies ballistically, rests on the table, and detonates exactly at the 2.2 s fuse', () => {
    const grenade = createGrenadeController();
    const input = makeTestInput('right');
    let elapsed = igniteAndThrow(grenade, input, [0, 1.0, -1.2]);
    expect(grenade.state.phase).toBe('thrown');

    let peakY = 0;
    while (!grenade.state.resting && elapsed < 2) {
      grenade.step(asRig(input), DT, { enemies: [] });
      peakY = Math.max(peakY, grenade.state.position.y);
      elapsed += DT;
    }
    expect(grenade.state.resting).toBe(true);
    expect(peakY).toBeGreaterThan(0.2);
    const rest = grenade.state.position.clone();
    expect(rest.y).toBe(0);
    expect(rest.z).toBeLessThan(0);

    // Place a crowd around the landing point: three inside 0.28 m, one just outside.
    const enemies = [
      target('in-gob', 'goblin_raider', rest.x + 0.05, 0, rest.z),
      target('in-skel', 'skeleton_sapper', rest.x - 0.2, 0, rest.z),
      target('in-orc', 'orc_marauder', rest.x, 0, rest.z + 0.27),
      target('out-orc', 'orc_marauder', rest.x + 0.3, 0, rest.z),
    ];
    let detonation: WeaponCombatEvent | undefined;
    let events: readonly WeaponCombatEvent[] = [];
    while (!detonation && elapsed < 3) {
      events = grenade.step(asRig(input), DT, { enemies });
      elapsed += DT;
      detonation = events.find((e) => e.type === 'grenade_detonate');
    }
    expect(detonation).toMatchObject({ trigger: 'fuse', enemiesCaught: 3, radiusMeters: 0.28 });
    expect(elapsed).toBeGreaterThanOrEqual(WEAPON_BY_ID.grenade.fuseSec - 1e-6);
    expect(elapsed).toBeLessThan(WEAPON_BY_ID.grenade.fuseSec + 2 * DT);

    const hits = hitsOf(events);
    const hitIds = new Set(hits.map((h) => h.enemyId));
    expect(hitIds).toEqual(new Set(['in-gob', 'in-skel', 'in-orc']));
    for (const id of hitIds) {
      const zones = hits.filter((h) => h.enemyId === id).map((h) => h.zone);
      expect(zones).toEqual([...GRENADE_SHRAPNEL_ZONES, 'torso']);
    }
    // Shrapnel sever score crosses every non-Troll limb seam (dismembered ragdolls).
    const spec = WEAPON_BY_ID.grenade;
    const shrapnel = hits.find((h) => h.zone === 'left_leg');
    expect(shrapnel).toBeDefined();
    if (shrapnel) {
      const score = shrapnel.damage * spec.severMultiplier + impulseMagnitude(shrapnel) * 2;
      for (const archetype of ['goblin_raider', 'skeleton_sapper', 'orc_marauder'] as const) {
        const t = getEnemySpec(archetype).severThresholds;
        expect(score).toBeGreaterThanOrEqual(Math.max(t.left_arm, t.left_leg));
      }
    }
    expect(grenade.state.phase).toBe('cooldown');
  });

  it('impact mode detonates on first enemy contact and blasts real Goblins into dismembered ragdolls', () => {
    const { sim, goblins } = spawnSimGoblins(41, [
      [0, 0, -0.2],
      [0.12, 0, -0.25],
      [0.5, 0, -0.2],
    ]);
    const enemies = toTargets(goblins);
    const grenade = createGrenadeController();
    grenade.setMode('impact');
    const input = makeTestInput('right');
    igniteAndThrow(grenade, input, [0, 0, -1.6], enemies);

    let detonation: WeaponCombatEvent | undefined;
    let events: readonly WeaponCombatEvent[] = [];
    let elapsed = 0;
    while (!detonation && elapsed < 1) {
      events = grenade.step(asRig(input), DT, { enemies });
      elapsed += DT;
      detonation = events.find((e) => e.type === 'grenade_detonate');
    }
    expect(detonation).toMatchObject({ trigger: 'impact', enemiesCaught: 2 });
    expect(elapsed).toBeLessThan(WEAPON_BY_ID.grenade.fuseSec);

    for (const hit of hitsOf(events)) sim.applyHit(hit);
    for (const g of goblins.slice(0, 2)) {
      const after = sim.getEnemy(g.id);
      expect(after?.state).toBe('dead');
      expect(after?.severedZones.length).toBeGreaterThanOrEqual(4);
      expect(after?.severedZones).toContain('torso_split');
    }
    expect(sim.getEnemy(goblins[2].id)?.state).not.toBe('dead');
  });

  it('cooks off in hand when the fuse expires before the throw', () => {
    const grenade = createGrenadeController();
    const input = makeTestInput('right');
    input.right.gesture.fistActive = true;
    setHandPosition(input.right, 0, 0.2, 0.3);
    grenade.step(asRig(input), DT, { enemies: [] });
    input.left.gesture.pinchActive = true;
    input.left.gesture.pinchMidpoint.set(0.02, 0.2, 0.3);
    grenade.step(asRig(input), DT, { enemies: [] });
    let frames = 0;
    let detonated = false;
    while (!detonated && frames < 200) {
      detonated = grenade
        .step(asRig(input), DT, { enemies: [] })
        .some((e) => e.type === 'grenade_detonate' && e.trigger === 'fuse');
      frames += 1;
    }
    expect(detonated).toBe(true);
    expect(frames * DT).toBeCloseTo(WEAPON_BY_ID.grenade.fuseSec, 1);
  });
});

describe('P6-T1 zero per-frame Three.js allocations', () => {
  it('runs 300 steady-state frames of each P6 weapon without cloning vectors/quaternions/matrices', () => {
    const mg = createMachineGunController();
    const sword = createMeleeBladeController('sword');
    const shotgun = createShotgunController();
    const grenade = createGrenadeController();
    const enemies = [target('g', 'goblin_raider', 0.25, 0, -0.3)];
    const input = makeTestInput('right');
    input.right.gesture.pistolPoseActive = true;
    input.right.gesture.triggerCurl = 0.9;
    input.right.gesture.fistActive = true;
    setHandVelocity(input.right, 2.4, 0, 0);

    // Warm up once so lazily-built state exists before spying.
    mg.step(asRig(input), DT, { enemies });
    sword.step(asRig(input), DT, { enemies });
    shotgun.step(asRig(input), DT, { enemies });
    grenade.step(asRig(input), DT, { enemies });

    const vecClone = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatClone = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const matClone = vi.spyOn(THREE.Matrix4.prototype, 'clone');
    for (let i = 0; i < 300; i += 1) {
      setHandPosition(input.right, 0.25 + (i % 2 === 0 ? -0.05 : 0.05), 0.08, 0.1);
      mg.step(asRig(input), DT, { enemies });
      sword.step(asRig(input), DT, { enemies });
      shotgun.step(asRig(input), DT, { enemies });
      grenade.step(asRig(input), DT, { enemies });
    }
    expect(vecClone).not.toHaveBeenCalled();
    expect(quatClone).not.toHaveBeenCalled();
    expect(matClone).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
