import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WEAPON_BY_ID } from '../src/content/weapons.ts';
import {
  CHAIN_LIGHTNING_COOLDOWN_SEC,
  CHAIN_LIGHTNING_MANA_COST,
  CHAIN_STUN_SEC,
  createDarkMagicController,
  DARK_MAGIC_MANA_REGEN_PER_SEC,
  DARK_MAGIC_MAX_MANA,
  type DarkMagicController,
  type DarkMagicEvent,
  type DarkMagicStepContext,
  FIREBALL_COOLDOWN_SEC,
  FIREBALL_GRAVITY_Y,
  FIREBALL_MANA_COST,
  FROST_NOVA_COOLDOWN_SEC,
  FROST_NOVA_MANA_COST,
  FROZEN_SHATTER_MULTIPLIER,
  type SpellHitEvent,
} from '../src/weapons/dark-magic.ts';
import { EMPTY_WEAPON_EVENTS, type WeaponEnemyTarget } from '../src/weapons/types.ts';
import type { InputRigState } from '../src/xr/input-rig.ts';

const SPEC = WEAPON_BY_ID.dark_magic;
const DT = 1 / 60;

type SourceKind = 'hand' | 'controller' | 'none';

interface TestGesture {
  tracked: boolean;
  sourceKind: SourceKind;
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
}

interface TestVelocity {
  linear: THREE.Vector3;
  angular: THREE.Vector3;
  speed: number;
}

interface TestHand {
  tracked: boolean;
  sourceKind: SourceKind;
  gesture: TestGesture;
  currentVelocity: TestVelocity;
  releaseVelocity: TestVelocity;
}

interface TestInput {
  left: TestHand;
  right: TestHand;
  activeInputKind: SourceKind;
  dominantHand: Handedness;
}

function makeHand(handedness: Handedness, sourceKind: SourceKind = 'hand'): TestHand {
  const x = handedness === 'left' ? -0.25 : 0.25;
  return {
    tracked: true,
    sourceKind,
    gesture: {
      tracked: true,
      sourceKind,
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

function makeInput(sourceKind: SourceKind = 'hand'): TestInput {
  return {
    left: makeHand('left', sourceKind),
    right: makeHand('right', sourceKind),
    activeInputKind: sourceKind,
    dominantHand: 'right',
  };
}

/** Mirrors the toolkit's `updateFromController`: pistol pose is set on every non-palm-up ray frame. */
function syncControllerPose(hand: TestHand): void {
  const g = hand.gesture;
  g.openPalmUp = g.palmNormal.y > 0.5 && !g.fistActive && !g.pinchActive;
  g.pistolPoseActive = !g.openPalmUp;
  g.pinchMidpoint.copy(g.wristPosition);
  g.aimOrigin.copy(g.wristPosition);
}

function goblin(id: string, x: number, z: number): WeaponEnemyTarget {
  return { id, archetype: 'goblin_raider', x, y: 0, z, yawRadians: 0 };
}

function step(
  magic: DarkMagicController,
  input: TestInput,
  context: DarkMagicStepContext,
  dt = DT,
): readonly DarkMagicEvent[] {
  return magic.step(input as unknown as InputRigState, dt, context);
}

function stepFor(
  magic: DarkMagicController,
  input: TestInput,
  context: DarkMagicStepContext,
  seconds: number,
): DarkMagicEvent[] {
  const all: DarkMagicEvent[] = [];
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i += 1) all.push(...step(magic, input, context));
  return all;
}

function ofType<T extends DarkMagicEvent['type']>(
  events: readonly DarkMagicEvent[],
  type: T,
): Extract<DarkMagicEvent, { type: T }>[] {
  return events.filter((e): e is Extract<DarkMagicEvent, { type: T }> => e.type === type);
}

function raisePalm(hand: TestHand): void {
  hand.gesture.openPalmUp = true;
  hand.gesture.palmNormal.set(0, 1, 0);
}

function throwForward(hand: TestHand, vx = 0, vy = 1, vz = -3): void {
  hand.gesture.openPalmUp = false;
  hand.gesture.palmNormal.set(0, -1, 0);
  hand.releaseVelocity.linear.set(vx, vy, vz);
  hand.releaseVelocity.speed = hand.releaseVelocity.linear.length();
}

function castFireball(
  magic: DarkMagicController,
  input: TestInput,
  context: DarkMagicStepContext,
): DarkMagicEvent[] {
  raisePalm(input.right);
  const events = stepFor(magic, input, context, 0.37);
  throwForward(input.right);
  events.push(...step(magic, input, context));
  input.right.releaseVelocity.linear.set(0, 0, 0);
  input.right.releaseVelocity.speed = 0;
  return events;
}

function slamFists(input: TestInput, cx = 0, cz = 0): void {
  for (const side of ['left', 'right'] as const) {
    const g = input[side].gesture;
    const x = cx + (side === 'left' ? -0.05 : 0.05);
    g.fistActive = true;
    g.aimOrigin.set(x, 0.02, cz);
    g.wristPosition.set(x, 0.02, cz + 0.05);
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

/** Dominant right index points down -Z at goblin chest height from z = 0.5. */
function pointAt(input: TestInput): void {
  const g = input.right.gesture;
  g.pistolPoseActive = true;
  g.indexTip.set(0, 0.065, 0.5);
  g.aimOrigin.set(0, 0.065, 0.55);
  g.aimDirection.set(0, 0, -1);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dark magic: mana pool and per-spell cooldowns', () => {
  it('spends mana per spell, delays then regenerates, and gates casts on cooldown and mana', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: [goblin('a', 0, 0)] };
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);

    // Frost Nova (40) away from the goblin.
    slamFists(input, 0, -1);
    const nova = step(magic, input, ctx);
    expect(ofType(nova, 'frost_nova')).toHaveLength(1);
    expect(magic.getMana()).toBeCloseTo(DARK_MAGIC_MAX_MANA - FROST_NOVA_MANA_COST, 6);
    expect(magic.getCooldown('frost_nova')).toBeCloseTo(FROST_NOVA_COOLDOWN_SEC, 6);
    liftFists(input);
    step(magic, input, ctx);

    // Chain Lightning (30) via dominant finger-point.
    // Mana regenerates during the point dwell once the 0.5 s delay ends; spend is exact.
    pointAt(input);
    let manaBeforeCast = magic.getMana();
    let chainCount = 0;
    for (let i = 0; i < 60 && chainCount === 0; i += 1) {
      manaBeforeCast = magic.getMana();
      chainCount = ofType(step(magic, input, ctx), 'chain_lightning').length;
    }
    expect(chainCount).toBe(1);
    expect(manaBeforeCast).toBeLessThan(DARK_MAGIC_MAX_MANA - FROST_NOVA_MANA_COST + 2);
    expect(magic.getCooldown('chain_lightning')).toBeCloseTo(CHAIN_LIGHTNING_COOLDOWN_SEC, 6);
    input.right.gesture.pistolPoseActive = false;
    const expectedAfterChain =
      manaBeforeCast + DARK_MAGIC_MANA_REGEN_PER_SEC * DT - CHAIN_LIGHTNING_MANA_COST;
    expect(magic.getMana()).toBeCloseTo(expectedAfterChain, 6);

    // Fireball (spec.manaCost) still affordable, cast before the regen delay elapses.
    const fb = castFireball(magic, input, ctx);
    expect(ofType(fb, 'fireball_launch')).toHaveLength(1);
    expect(magic.getMana()).toBeCloseTo(expectedAfterChain - FIREBALL_MANA_COST, 6);
    expect(magic.getCooldown('fireball')).toBeCloseTo(FIREBALL_COOLDOWN_SEC, 6);

    // Re-raising the palm immediately fizzles on cooldown.
    raisePalm(input.right);
    const onCooldown = step(magic, input, ctx);
    expect(ofType(onCooldown, 'spell_fizzle')[0]).toMatchObject({
      spell: 'fireball',
      reason: 'cooldown',
    });
    throwForward(input.right, 0, 0, 0);
    step(magic, input, ctx);

    // After the cooldown, 5 mana is not enough for a 25-mana fireball.
    stepFor(magic, input, ctx, 0.47);
    expect(magic.getCooldown('fireball')).toBe(0);
    raisePalm(input.right);
    const noMana = step(magic, input, ctx);
    expect(ofType(noMana, 'spell_fizzle')[0]).toMatchObject({ spell: 'fireball', reason: 'mana' });
    expect(ofType(noMana, 'spell_charge_start')).toHaveLength(0);
    throwForward(input.right, 0, 0, 0);
    step(magic, input, ctx);

    // Regen: 12 mana/s once the 0.5 s post-spend delay is over.
    const before = magic.getMana();
    stepFor(magic, input, ctx, 1);
    expect(magic.getMana()).toBeCloseTo(before + DARK_MAGIC_MANA_REGEN_PER_SEC, 4);
    stepFor(magic, input, ctx, 20);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
  });

  it('holds regeneration for the post-spend delay', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: [] };
    castFireball(magic, input, ctx);
    const afterCast = magic.getMana();
    stepFor(magic, input, ctx, 0.45);
    expect(magic.getMana()).toBeCloseTo(afterCast, 6);
    stepFor(magic, input, ctx, 0.55);
    expect(magic.getMana()).toBeGreaterThan(afterCast);
  });
});

describe('dark magic: Fireball', () => {
  it('needs the full 0.35 s charge; dropping the palm early cancels without spending mana', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: [] };

    raisePalm(input.right);
    const start = step(magic, input, ctx);
    expect(ofType(start, 'spell_charge_start')).toHaveLength(1);
    expect(magic.isCasting()).toBe(true);
    stepFor(magic, input, ctx, 0.32);
    expect(magic.getFireball('right').phase).toBe('charging');
    expect(SPEC.chargeDurationSec).toBe(0.35);

    throwForward(input.right);
    const early = step(magic, input, ctx);
    expect(ofType(early, 'spell_charge_cancel')).toHaveLength(1);
    expect(ofType(early, 'fireball_launch')).toHaveLength(0);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
    expect(magic.isCasting()).toBe(false);
  });

  it('becomes ready between 0.34 s and 0.36 s of palm-up hold', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: [] };
    raisePalm(input.right);
    step(magic, input, ctx, 0); // rising edge, no elapsed time
    let ready: DarkMagicEvent[] = [];
    for (let i = 0; i < 34; i += 1) ready = ready.concat(step(magic, input, ctx, 0.01));
    expect(magic.getFireball('right').phase).toBe('charging');
    expect(ofType(ready, 'fireball_ready')).toHaveLength(0);
    step(magic, input, ctx, 0.01);
    step(magic, input, ctx, 0.01);
    expect(magic.getFireball('right').phase).toBe('ready');
    expect(magic.getFireball('right').chargeProgress).toBe(1);
    expect(magic.getFireball('right').position.y).toBeCloseTo(0.31, 6);
  });

  it('a slow palm drop after charging fizzles out instead of throwing', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: [] };
    raisePalm(input.right);
    stepFor(magic, input, ctx, 0.4);
    throwForward(input.right, 0, 0, -0.2);
    const events = step(magic, input, ctx);
    expect(ofType(events, 'fireball_launch')).toHaveLength(0);
    expect(ofType(events, 'spell_charge_cancel')).toHaveLength(1);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
  });

  it('flies ballistically from the release velocity and blasts the pack into burning ragdolls', () => {
    const findLanding = (): THREE.Vector3 => {
      const probe = createDarkMagicController();
      const input = makeInput();
      castFireball(probe, input, { enemies: [] });
      for (let i = 0; i < 120; i += 1) {
        const explode = ofType(step(probe, input, { enemies: [] }), 'fireball_explode');
        if (explode.length > 0) return new THREE.Vector3(...explode[0].position);
      }
      throw new Error('fireball never landed');
    };
    const landing = findLanding();
    expect(landing.y).toBe(0);
    expect(landing.z).toBeLessThan(-1);

    const magic = createDarkMagicController();
    const input = makeInput();
    const pack = [
      goblin('p1', landing.x + 0.03, landing.z),
      goblin('p2', landing.x - 0.06, landing.z + 0.02),
      goblin('p3', landing.x, landing.z - 0.08),
      goblin('far', landing.x + 0.6, landing.z),
    ];
    const ctx: DarkMagicStepContext = { enemies: pack };
    const launch = ofType(castFireball(magic, input, ctx), 'fireball_launch');
    expect(launch).toHaveLength(1);
    expect(launch[0].velocity[2]).toBeLessThan(0);
    expect(magic.activeProjectileCount()).toBe(1);

    const projectile = magic.projectiles.find((p) => p.active);
    expect(projectile).toBeDefined();
    const vy0 = projectile?.velocity.y ?? 0;
    const vz0 = projectile?.velocity.z ?? 0;
    step(magic, input, ctx);
    expect(projectile?.velocity.y).toBeCloseTo(vy0 + FIREBALL_GRAVITY_Y * DT, 6);
    expect(projectile?.velocity.z).toBeCloseTo(vz0, 9);

    let all: DarkMagicEvent[] = [];
    for (let i = 0; i < 120 && magic.activeProjectileCount() > 0; i += 1) {
      all = all.concat(step(magic, input, ctx));
    }
    expect(ofType(all, 'fireball_explode')).toHaveLength(1);
    const hits = ofType(all, 'spell_hit');
    expect(hits.map((h) => h.enemyId).sort()).toEqual(['p1', 'p2', 'p3']);
    for (const hit of hits) {
      expect(hit.spell).toBe('fireball');
      expect(hit.weaponId).toBe('dark_magic');
      expect(hit.burning).toBe(true);
      expect(hit.damage).toBeGreaterThan(SPEC.damage * 0.5 - 1e-9);
      expect(hit.damage).toBeLessThanOrEqual(SPEC.damage);
      expect(hit.impulse[1]).toBeGreaterThan(0);
    }
  });
});

describe('dark magic: Chain Lightning', () => {
  const line = (): WeaponEnemyTarget[] => [
    goblin('e', 0.6, 0),
    goblin('f', 0.8, 0),
    goblin('a', 0, 0),
    goblin('c', -0.2, 0),
    goblin('b', 0.2, 0),
    goblin('d', 0.4, 0),
    goblin('z', 0, -1),
  ];

  it('dominant finger-point jumps deterministically across at most 4 enemies with stun and limb-pop', () => {
    const run = (): DarkMagicEvent[] => {
      const magic = createDarkMagicController();
      const input = makeInput();
      pointAt(input);
      return stepFor(magic, input, { enemies: line() }, 0.7);
    };
    const events = run();
    const chain = ofType(events, 'chain_lightning');
    expect(chain).toHaveLength(1);
    expect(SPEC.chainTargets).toBe(4);
    // a is aimed; b and c tie at 0.2 m so the lower id wins; f is in range but past the 4-target cap.
    expect(chain[0].targetIds).toEqual(['a', 'b', 'd', 'e']);
    expect(run().filter((e) => e.type === 'chain_lightning')).toEqual(chain);

    const hits = ofType(events, 'spell_hit');
    expect(hits.map((h) => h.enemyId)).toEqual(['a', 'b', 'd', 'e']);
    for (const hit of hits) expect(hit.stunSec).toBe(CHAIN_STUN_SEC);
    expect(hits.slice(0, 3).every((h) => !h.limbPop)).toBe(true);
    const finish = hits[3] as SpellHitEvent;
    expect(finish.limbPop).toBe(true);
    expect(finish.zone).toBe('right_arm');
    expect(hits[1].damage).toBeLessThan(hits[0].damage);
  });

  it('stops jumping when the next enemy is out of jump range', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    pointAt(input);
    const events = stepFor(
      magic,
      input,
      { enemies: [goblin('a', 0, 0), goblin('b', 0.25, 0), goblin('far', 0.65, 0)] },
      0.7,
    );
    expect(ofType(events, 'chain_lightning')[0].targetIds).toEqual(['a', 'b']);
  });

  it('fizzles without spending mana when nothing is under the aim', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    pointAt(input);
    const events = stepFor(magic, input, { enemies: [goblin('a', 0.5, 0)] }, 0.7);
    expect(ofType(events, 'spell_fizzle')[0]).toMatchObject({ reason: 'no_target' });
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
  });

  it('two-hand pinch-pull channels the arc', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: line() };
    input.right.gesture.aimOrigin.set(0, 0.065, 0.55);
    input.left.gesture.pinchActive = true;
    input.right.gesture.pinchActive = true;
    input.left.gesture.pinchMidpoint.set(-0.05, 0.3, 0.4);
    input.right.gesture.pinchMidpoint.set(0.05, 0.3, 0.4);
    expect(ofType(step(magic, input, ctx), 'chain_lightning')).toHaveLength(0);
    expect(magic.isCasting()).toBe(true);
    input.left.gesture.pinchMidpoint.x = -0.11;
    input.right.gesture.pinchMidpoint.x = 0.11;
    const cast = ofType(step(magic, input, ctx), 'chain_lightning');
    expect(cast).toHaveLength(1);
    expect(cast[0].targetIds).toEqual(['a', 'b', 'd', 'e']);
  });
});

describe('dark magic: Frost Nova', () => {
  it('double-fist slam freezes enemies within the 0.35 m ring for 3.5 s', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = {
      enemies: [goblin('in', 0, 0.34), goblin('edge', -0.34, 0), goblin('out', 0, -0.36)],
    };
    expect(SPEC.blastRadiusMeters).toBe(0.35);
    expect(SPEC.freezeDurationSec).toBe(3.5);
    slamFists(input);
    const nova = ofType(step(magic, input, ctx), 'frost_nova');
    expect(nova).toHaveLength(1);
    expect(nova[0].radius).toBe(0.35);
    expect(nova[0].frozenIds).toEqual(['in', 'edge']);
    expect(magic.isFrozen('in')).toBe(true);
    expect(magic.isFrozen('out')).toBe(false);
    liftFists(input);

    stepFor(magic, input, ctx, 3.45);
    expect(magic.isFrozen('in')).toBe(true);
    expect(magic.getFrozenRemaining('in')).toBeCloseTo(0.05, 6);
    const thaw = stepFor(magic, input, ctx, 0.1);
    expect(ofType(thaw, 'enemy_thaw').map((e) => e.enemyId)).toEqual(['in', 'edge']);
    expect(magic.frozenCount()).toBe(0);
  });

  it('a single-fist slam does not cast', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    slamFists(input);
    input.left.gesture.fistActive = false;
    const events = stepFor(magic, input, { enemies: [goblin('a', 0, 0.2)] }, 0.3);
    expect(ofType(events, 'frost_nova')).toHaveLength(0);
  });

  it('shatters frozen enemies for bonus damage from fist, throw, weapon and spells', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const enemies = [
      goblin('f', 0, 0.3),
      goblin('t', 0.3, 0),
      goblin('w', -0.3, 0),
      goblin('s', 0, -0.3),
    ];
    slamFists(input);
    step(magic, input, { enemies });
    liftFists(input);
    expect(magic.frozenCount()).toBe(4);

    expect(magic.tryShatter('nobody', 'fist', 40)).toBeNull();
    const fist = magic.tryShatter('f', 'fist', 40);
    expect(fist).toMatchObject({
      type: 'enemy_shatter',
      source: 'fist',
      damage: 40 * FROZEN_SHATTER_MULTIPLIER,
    });
    expect(fist?.chunkCount).toBeGreaterThan(0);
    expect(fist?.position).toEqual([0, 0, 0.3]);
    expect(magic.isFrozen('f')).toBe(false);
    expect(magic.tryShatter('f', 'fist', 40)).toBeNull();
    expect(magic.tryShatter('t', 'throw', 30)?.damage).toBe(30 * FROZEN_SHATTER_MULTIPLIER);
    expect(magic.tryShatter('w', 'weapon', 55)?.source).toBe('weapon');

    // A chain lightning arc into a frozen enemy shatters it instead of a plain hit.
    stepFor(magic, input, { enemies }, 0.6);
    input.right.gesture.pistolPoseActive = true;
    input.right.gesture.indexTip.set(0, 0.065, 0.2);
    input.right.gesture.aimDirection.set(0, 0, -1);
    const arc = stepFor(magic, input, { enemies: [goblin('s', 0, -0.3)] }, 0.7);
    const shatter = ofType(arc, 'enemy_shatter');
    expect(shatter).toHaveLength(1);
    expect(shatter[0]).toMatchObject({ enemyId: 's', source: 'spell' });
    expect(ofType(arc, 'spell_hit')).toHaveLength(0);
  });
});

describe('dark magic: gesture disambiguation', () => {
  it('War-Chest open cancels a charge without mana and re-requires a fresh palm raise', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    raisePalm(input.right);
    stepFor(magic, input, { enemies: [] }, 0.2);
    expect(magic.isCasting()).toBe(true);

    const menu = step(magic, input, { enemies: [], menuOpen: true });
    expect(ofType(menu, 'spell_charge_cancel')).toHaveLength(1);
    expect(magic.isCasting()).toBe(false);
    expect(stepFor(magic, input, { enemies: [], menuOpen: true }, 0.5)).toHaveLength(0);

    // Menu closes while the palm is still up: no surprise charge.
    const closed = stepFor(magic, input, { enemies: [] }, 0.5);
    expect(ofType(closed, 'spell_charge_start')).toHaveLength(0);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
  });

  it('War-Chest open blocks frost slams and finger-point', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const ctx: DarkMagicStepContext = { enemies: [goblin('a', 0, 0)], menuOpen: true };
    pointAt(input);
    expect(stepFor(magic, input, ctx, 0.7)).toHaveLength(0);
    input.right.gesture.pistolPoseActive = false;
    slamFists(input, 0, -1);
    expect(stepFor(magic, input, ctx, 0.1)).toHaveLength(0);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
  });

  it('isCasting() covers charges and armed pinch-pulls but not finger-point holds', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    expect(magic.isCasting()).toBe(false);
    raisePalm(input.right);
    step(magic, input, { enemies: [] });
    expect(magic.isCasting()).toBe(true);
    magic.cancelCasting();
    expect(magic.isCasting()).toBe(false);
    input.right.gesture.openPalmUp = false;
    step(magic, input, { enemies: [] });

    pointAt(input);
    const cast = stepFor(magic, input, { enemies: [goblin('a', 0, 0)] }, 0.7);
    expect(ofType(cast, 'chain_lightning')).toHaveLength(1);
    expect(magic.isCasting()).toBe(false);
  });

  it('a War-Chest open within the point dwell (thumb-to-ring overlap) aborts the cast silently', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const enemies = [goblin('a', 0, 0)];
    pointAt(input);
    const pending = stepFor(magic, input, { enemies }, 0.5);
    expect(pending).toHaveLength(0);
    expect(magic.isCasting()).toBe(false);
    const menu = stepFor(magic, input, { enemies, menuOpen: true }, 0.2);
    const after = stepFor(magic, input, { enemies }, 1);
    for (const events of [menu, after]) {
      expect(ofType(events, 'chain_lightning')).toHaveLength(0);
      expect(ofType(events, 'spell_fizzle')).toHaveLength(0);
    }
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);
  });

  it('pointing at the non-dominant wrist watch is a War-Chest tap, not a cast', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    pointAt(input);
    input.left.gesture.wristPosition.set(0.02, 0.065, 0.52);
    const events = stepFor(magic, input, { enemies: [goblin('a', 0, 0)] }, 0.7);
    expect(ofType(events, 'chain_lightning')).toHaveLength(0);
    expect(magic.isCasting()).toBe(false);
  });

  it('a pinch that closes on a grabbable enemy is a bare-hand grab, not a pinch-pull', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const enemies = [goblin('held', 0.05, 0.4), goblin('a', 0, 0), goblin('b', 0.2, 0)];
    input.left.gesture.pinchMidpoint.set(-0.05, 0.3, 0.4);
    input.right.gesture.pinchMidpoint.set(0.05, 0.05, 0.4);
    input.left.gesture.pinchActive = true;
    input.right.gesture.pinchActive = true;
    step(magic, input, { enemies });
    expect(magic.isGrabIntent('right')).toBe(true);
    expect(magic.isGrabIntent('left')).toBe(false);
    input.left.gesture.pinchMidpoint.x = -0.3;
    input.right.gesture.pinchMidpoint.x = 0.3;
    const events = stepFor(magic, input, { enemies }, 0.2);
    expect(ofType(events, 'chain_lightning')).toHaveLength(0);

    // canGrab=false (e.g. already held elsewhere) frees the pinch for spellcasting.
    const magic2 = createDarkMagicController();
    const input2 = makeInput();
    input2.right.gesture.aimOrigin.set(0, 0.065, 0.55);
    input2.left.gesture.pinchMidpoint.set(-0.05, 0.3, 0.4);
    input2.right.gesture.pinchMidpoint.set(0.05, 0.05, 0.4);
    input2.left.gesture.pinchActive = true;
    input2.right.gesture.pinchActive = true;
    const ctx2: DarkMagicStepContext = { enemies, canGrab: (id) => id !== 'held' };
    step(magic2, input2, ctx2);
    expect(magic2.isGrabIntent('right')).toBe(false);
    input2.left.gesture.pinchMidpoint.x = -0.3;
    input2.right.gesture.pinchMidpoint.x = 0.3;
    expect(ofType(step(magic2, input2, ctx2), 'chain_lightning')).toHaveLength(1);
  });

  it('a fist that closes on a grabbable enemy is a grab, so a double-fist slam there is no nova', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    slamFists(input);
    const events = step(magic, input, { enemies: [goblin('grabbed', 0.06, 0)] });
    expect(magic.isGrabIntent('right')).toBe(true);
    expect(ofType(events, 'frost_nova')).toHaveLength(0);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);

    liftFists(input);
    step(magic, input, { enemies: [goblin('grabbed', 0.06, 0)] });
    expect(magic.isGrabIntent('right')).toBe(false);
  });

  it('a palm-up hand that is grab-intent does not conjure', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    input.right.gesture.fistActive = true;
    input.right.gesture.aimOrigin.set(0.03, 0.05, 0);
    step(magic, input, { enemies: [goblin('g', 0, 0)] });
    expect(magic.isGrabIntent('right')).toBe(true);
    raisePalm(input.right);
    const events = step(magic, input, { enemies: [goblin('g', 0, 0)] });
    expect(ofType(events, 'spell_charge_start')).toHaveLength(0);
  });
});

describe('dark magic: Touch controller parity', () => {
  it('controller palm-up conjures and a forward throw launches the fireball', () => {
    const magic = createDarkMagicController();
    const input = makeInput('controller');
    syncControllerPose(input.right);
    expect(input.right.gesture.pistolPoseActive).toBe(true);
    stepFor(magic, input, { enemies: [] }, 0.2);
    expect(magic.getMana()).toBe(DARK_MAGIC_MAX_MANA);

    input.right.gesture.palmNormal.set(0, 1, 0);
    syncControllerPose(input.right);
    expect(input.right.gesture.openPalmUp).toBe(true);
    stepFor(magic, input, { enemies: [] }, 0.37);
    expect(magic.getFireball('right').phase).toBe('ready');
    throwForward(input.right);
    syncControllerPose(input.right);
    const launch = ofType(step(magic, input, { enemies: [] }), 'fireball_launch');
    expect(launch).toHaveLength(1);
  });

  it('controller rays are always pistol-posed, so Chain Lightning waits for the trigger', () => {
    const magic = createDarkMagicController();
    const input = makeInput('controller');
    const ctx: DarkMagicStepContext = {
      enemies: [goblin('a', 0, 0), goblin('b', 0.2, 0), goblin('c', 0.4, 0)],
    };
    input.right.gesture.wristPosition.set(0, 0.065, 0.55);
    input.right.gesture.aimDirection.set(0, 0, -1);
    syncControllerPose(input.right);
    syncControllerPose(input.left);
    const idle = stepFor(magic, input, ctx, 1);
    expect(ofType(idle, 'chain_lightning')).toHaveLength(0);
    expect(magic.isCasting()).toBe(false);

    input.right.gesture.pinchActive = true;
    input.right.gesture.triggerCurl = 1;
    syncControllerPose(input.right);
    const cast = ofType(step(magic, input, ctx), 'chain_lightning');
    expect(cast).toHaveLength(1);
    expect(cast[0].targetIds).toEqual(['a', 'b', 'c']);

    // Holding the trigger does not re-fire; release and re-pull after cooldown does.
    expect(ofType(stepFor(magic, input, ctx, 1.5), 'chain_lightning')).toHaveLength(0);
    input.right.gesture.pinchActive = false;
    syncControllerPose(input.right);
    step(magic, input, ctx);
    input.right.gesture.pinchActive = true;
    syncControllerPose(input.right);
    expect(ofType(step(magic, input, ctx), 'chain_lightning')).toHaveLength(1);
  });

  it('controller trigger on a grabbable enemy is a grab, not a cast', () => {
    const magic = createDarkMagicController();
    const input = makeInput('controller');
    input.right.gesture.wristPosition.set(0.03, 0.05, 0);
    input.right.gesture.pinchActive = true;
    syncControllerPose(input.right);
    const events = step(magic, input, { enemies: [goblin('g', 0, 0), goblin('h', 0, -0.2)] });
    expect(magic.isGrabIntent('right')).toBe(true);
    expect(ofType(events, 'chain_lightning')).toHaveLength(0);
  });

  it('double-grip slam on the tabletop casts Frost Nova', () => {
    const magic = createDarkMagicController();
    const input = makeInput('controller');
    slamFists(input);
    syncControllerPose(input.left);
    syncControllerPose(input.right);
    const nova = ofType(step(magic, input, { enemies: [goblin('a', 0.2, 0.1)] }), 'frost_nova');
    expect(nova).toHaveLength(1);
    expect(nova[0].frozenIds).toEqual(['a']);
  });
});

describe('dark magic: zero per-frame allocation', () => {
  it('steady-state charge, hold, flight and frozen ticks return the shared empty array', () => {
    const magic = createDarkMagicController();
    const input = makeInput();
    const enemies = [goblin('a', 0, 0.2), goblin('b', 0.2, 0)];
    const ctx: DarkMagicStepContext = { enemies };

    slamFists(input);
    step(magic, input, ctx);
    liftFists(input);
    step(magic, input, ctx);
    expect(magic.frozenCount()).toBe(2);

    const vecClone = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatClone = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const matClone = vi.spyOn(THREE.Matrix4.prototype, 'clone');

    raisePalm(input.right);
    step(magic, input, ctx);
    for (let i = 0; i < 18; i += 1) expect(step(magic, input, ctx)).toBe(EMPTY_WEAPON_EVENTS);
    stepFor(magic, input, ctx, 0.1);
    expect(magic.getFireball('right').phase).toBe('ready');
    for (let i = 0; i < 60; i += 1) expect(step(magic, input, ctx)).toBe(EMPTY_WEAPON_EVENTS);

    throwForward(input.right, 0, 3, -1);
    step(magic, input, ctx);
    input.right.releaseVelocity.speed = 0;
    expect(magic.activeProjectileCount()).toBe(1);
    for (let i = 0; i < 20; i += 1) expect(step(magic, input, ctx)).toBe(EMPTY_WEAPON_EVENTS);
    expect(magic.activeProjectileCount()).toBe(1);

    expect(vecClone).not.toHaveBeenCalled();
    expect(quatClone).not.toHaveBeenCalled();
    expect(matClone).not.toHaveBeenCalled();
  });
});
