import type { Handedness } from '@par/xr-workspace';
import * as THREE from 'three';
import type { HitZone } from '../content/enemies.ts';
import { WEAPON_BY_ID } from '../content/weapons.ts';
import type { HandInputFrame, InputRigState } from '../xr/input-rig.ts';
import {
  distanceSqToEnemySpine,
  EMPTY_WEAPON_EVENTS,
  getEnemyHeightMeters,
  isEnemyTargetAlive,
  otherHandedness,
  type WeaponEnemyTarget,
  type WeaponHapticEvent,
  type WeaponStepContext,
} from './types.ts';

export type SpellId = 'fireball' | 'chain_lightning' | 'frost_nova';
export type ShatterSource = 'fist' | 'throw' | 'weapon' | 'spell';
export type SpellFizzleReason = 'mana' | 'cooldown' | 'no_target';
export type FireballPhase = 'idle' | 'charging' | 'ready';

export const DARK_MAGIC_MAX_MANA = 100;
export const DARK_MAGIC_MANA_REGEN_PER_SEC = 12;
export const DARK_MAGIC_MANA_REGEN_DELAY_SEC = 0.5;

export const FIREBALL_MANA_COST = WEAPON_BY_ID.dark_magic.manaCost;
export const CHAIN_LIGHTNING_MANA_COST = 30;
export const FROST_NOVA_MANA_COST = 40;

export const FIREBALL_COOLDOWN_SEC = WEAPON_BY_ID.dark_magic.cooldownSec;
export const CHAIN_LIGHTNING_COOLDOWN_SEC = 1.2;
export const FROST_NOVA_COOLDOWN_SEC = 4.0;

export const FIREBALL_PALM_OFFSET_METERS = 0.06;
export const FIREBALL_RADIUS_METERS = 0.025;
export const FIREBALL_BLAST_RADIUS_METERS = 0.14;
export const FIREBALL_THROW_MIN_SPEED = 0.8;
export const FIREBALL_THROW_ASSIST = 1.4;
export const FIREBALL_MAX_SPEED = 6;
export const FIREBALL_GRAVITY_Y = -9.81;
export const FIREBALL_MAX_LIFETIME_SEC = 4;
export const FIREBALL_POOL_SIZE = 4;
export const FIREBALL_BLAST_UP_IMPULSE = 3.2;

export const CHAIN_MAX_RANGE_METERS = 2;
export const CHAIN_AIM_TOLERANCE_METERS = 0.08;
export const CHAIN_JUMP_RANGE_METERS = 0.3;
/**
 * Hand-tracking finger-point dwell. Must exceed the toolkit hand-menu thumb-to-ring hold (0.55 s),
 * whose pose can also read as `pistolPoseActive`, so the War-Chest opens first.
 */
export const CHAIN_POINT_HOLD_SEC = 0.6;
export const CHAIN_PULL_METERS = 0.1;
export const CHAIN_DAMAGE_FALLOFF = 0.85;
export const CHAIN_STUN_SEC = 1.5;
export const CHAIN_LIMB_POP_ZONE: HitZone = 'right_arm';

export const FROST_SLAM_MAX_Y_METERS = 0.05;
export const FROST_SLAM_MIN_DOWNWARD_VY = -1.0;
export const FROST_SLAM_WINDOW_SEC = 0.2;
export const FROZEN_POOL_SIZE = 64;

export const FROZEN_SHATTER_MULTIPLIER = 2.5;
export const SHATTER_CHUNK_COUNT = 8;
export const SHATTER_CHUNK_SPEED = 2.4;

/** Dominant point within this distance of the non-dominant wrist is a War-Chest watch tap. */
export const WATCH_TAP_EXCLUSION_METERS = 0.1;

const ENEMY_BODY_RADIUS_METERS = 0.035;
const TIME_EPSILON = 1e-9;
const SIDES: readonly Handedness[] = ['left', 'right'];

type Vec3Tuple = readonly [number, number, number];

export interface SpellChargeStartEvent {
  readonly type: 'spell_charge_start';
  readonly spell: 'fireball';
  readonly hand: Handedness;
}

export interface SpellChargeCancelEvent {
  readonly type: 'spell_charge_cancel';
  readonly spell: 'fireball';
  readonly hand: Handedness;
}

export interface FireballReadyEvent {
  readonly type: 'fireball_ready';
  readonly hand: Handedness;
  readonly position: Vec3Tuple;
}

export interface FireballLaunchEvent {
  readonly type: 'fireball_launch';
  readonly projectileId: number;
  readonly hand: Handedness;
  readonly origin: Vec3Tuple;
  readonly velocity: Vec3Tuple;
}

export interface FireballExplodeEvent {
  readonly type: 'fireball_explode';
  readonly projectileId: number;
  readonly position: Vec3Tuple;
  readonly radius: number;
}

export interface ChainLightningEvent {
  readonly type: 'chain_lightning';
  readonly hand: Handedness;
  readonly origin: Vec3Tuple;
  readonly targetIds: readonly string[];
}

export interface FrostNovaEvent {
  readonly type: 'frost_nova';
  readonly hand: Handedness;
  readonly position: Vec3Tuple;
  readonly radius: number;
  readonly frozenIds: readonly string[];
  readonly durationSec: number;
}

export interface EnemyThawEvent {
  readonly type: 'enemy_thaw';
  readonly enemyId: string;
}

export interface EnemyShatterEvent {
  readonly type: 'enemy_shatter';
  readonly enemyId: string;
  readonly source: ShatterSource;
  readonly damage: number;
  readonly position: Vec3Tuple;
  readonly chunkCount: number;
  readonly chunkSpeed: number;
}

export interface SpellHitEvent {
  readonly type: 'spell_hit';
  readonly weaponId: 'dark_magic';
  readonly spell: SpellId;
  readonly hand: Handedness;
  readonly enemyId: string;
  readonly zone: HitZone;
  readonly damage: number;
  readonly impulse: Vec3Tuple;
  readonly hitPosition: Vec3Tuple;
  readonly burning: boolean;
  readonly stunSec: number;
  readonly limbPop: boolean;
}

export interface SpellFizzleEvent {
  readonly type: 'spell_fizzle';
  readonly spell: SpellId;
  readonly hand: Handedness;
  readonly reason: SpellFizzleReason;
}

export type DarkMagicEvent =
  | SpellChargeStartEvent
  | SpellChargeCancelEvent
  | FireballReadyEvent
  | FireballLaunchEvent
  | FireballExplodeEvent
  | ChainLightningEvent
  | FrostNovaEvent
  | EnemyThawEvent
  | EnemyShatterEvent
  | SpellHitEvent
  | SpellFizzleEvent
  | WeaponHapticEvent;

export interface DarkMagicStepContext extends WeaponStepContext {
  /** True while the War-Chest radial/panel is open: no new casts and charges cancel. */
  readonly menuOpen?: boolean;
}

export interface FireballHoldView {
  readonly phase: FireballPhase;
  readonly chargeProgress: number;
  readonly position: THREE.Vector3;
}

export interface FireballProjectileView {
  readonly id: number;
  readonly active: boolean;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
}

export interface DarkMagicController {
  readonly projectiles: readonly FireballProjectileView[];
  step(input: InputRigState, dt: number, context: DarkMagicStepContext): readonly DarkMagicEvent[];
  getMana(): number;
  getCooldown(spell: SpellId): number;
  getFireball(hand: Handedness): FireballHoldView;
  activeProjectileCount(): number;
  isFrozen(enemyId: string): boolean;
  getFrozenRemaining(enemyId: string): number;
  frozenCount(): number;
  /** Hand closed a pinch/fist next to a grabbable enemy: the bare-hand grab owns it. */
  isGrabIntent(hand: Handedness): boolean;
  /**
   * Feed into the War-Chest `isCombatBusy` so the menu cannot open mid-cast. Excludes the
   * finger-point hold so a dominant-hand menu pose is never suppressed by a pending point.
   */
  isCasting(): boolean;
  /** Fist, thrown-enemy, or weapon hit on a frozen enemy: returns the shatter event or `null`. */
  tryShatter(enemyId: string, source: ShatterSource, baseDamage: number): EnemyShatterEvent | null;
  cancelCasting(): readonly DarkMagicEvent[];
  reset(): void;
}

interface MutableHandState {
  readonly hand: Handedness;
  fireballPhase: FireballPhase;
  chargeElapsed: number;
  readonly fireballPos: THREE.Vector3;
  readonly holdView: { phase: FireballPhase; chargeProgress: number; position: THREE.Vector3 };
  prevPalmUp: boolean;
  grabIntent: boolean;
  prevGrabPose: boolean;
  pointHoldSec: number;
  pointArmed: boolean;
  prevTrigger: boolean;
  prevSlamCond: boolean;
  slamAge: number;
  readonly fistCenter: THREE.Vector3;
}

interface MutableProjectile {
  id: number;
  active: boolean;
  hand: Handedness;
  age: number;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
}

interface FrozenSlot {
  enemyId: string | null;
  remaining: number;
  x: number;
  y: number;
  z: number;
}

const SPELL_COST: Readonly<Record<SpellId, number>> = {
  fireball: FIREBALL_MANA_COST,
  chain_lightning: CHAIN_LIGHTNING_MANA_COST,
  frost_nova: FROST_NOVA_MANA_COST,
};

const SPELL_COOLDOWN: Readonly<Record<SpellId, number>> = {
  fireball: FIREBALL_COOLDOWN_SEC,
  chain_lightning: CHAIN_LIGHTNING_COOLDOWN_SEC,
  frost_nova: FROST_NOVA_COOLDOWN_SEC,
};

function isTracked(frame: HandInputFrame): boolean {
  return frame.tracked && frame.gesture.tracked;
}

function resolveFistCenter(frame: HandInputFrame, out: THREE.Vector3): THREE.Vector3 {
  const g = frame.gesture;
  return out.copy(g.sourceKind === 'controller' ? g.wristPosition : g.aimOrigin);
}

function resolveGrabPoint(frame: HandInputFrame, out: THREE.Vector3): THREE.Vector3 {
  const g = frame.gesture;
  if (g.pinchActive) return out.copy(g.pinchMidpoint);
  return resolveFistCenter(frame, out);
}

function createHandState(hand: Handedness): MutableHandState {
  const fireballPos = new THREE.Vector3();
  return {
    hand,
    fireballPhase: 'idle',
    chargeElapsed: 0,
    fireballPos,
    holdView: { phase: 'idle', chargeProgress: 0, position: fireballPos },
    prevPalmUp: false,
    grabIntent: false,
    prevGrabPose: false,
    pointHoldSec: 0,
    pointArmed: true,
    prevTrigger: false,
    prevSlamCond: false,
    slamAge: Number.POSITIVE_INFINITY,
    fistCenter: new THREE.Vector3(),
  };
}

function resetHandState(slot: MutableHandState): void {
  slot.fireballPhase = 'idle';
  slot.chargeElapsed = 0;
  slot.prevPalmUp = false;
  slot.grabIntent = false;
  slot.prevGrabPose = false;
  slot.pointHoldSec = 0;
  slot.pointArmed = true;
  slot.prevTrigger = false;
  slot.prevSlamCond = false;
  slot.slamAge = Number.POSITIVE_INFINITY;
}

/**
 * Creates the hand-gesture-first Dark Magic controller (Fireball, Chain Lightning, Frost Nova)
 * with Touch controller parity, a shared gauntlet mana pool, per-spell cooldowns, a pooled
 * ballistic fireball simulation, and a frozen-enemy store for shatter bonus damage.
 * Steady-state frames (charging, holding, projectile flight, frozen ticking) allocate nothing
 * and return `EMPTY_WEAPON_EVENTS`.
 */
export function createDarkMagicController(): DarkMagicController {
  const spec = WEAPON_BY_ID.dark_magic;
  const grabRadiusSq = WEAPON_BY_ID.bare_hands.grabRadiusMeters ** 2;
  const fireballContactSq = (FIREBALL_RADIUS_METERS + ENEMY_BODY_RADIUS_METERS) ** 2;
  const fireballBlastSq = FIREBALL_BLAST_RADIUS_METERS ** 2;
  const novaRadiusSq = spec.blastRadiusMeters ** 2;
  const jumpRangeSq = CHAIN_JUMP_RANGE_METERS ** 2;

  const hands: Record<Handedness, MutableHandState> = {
    left: createHandState('left'),
    right: createHandState('right'),
  };

  const projectilePool: MutableProjectile[] = [];
  for (let i = 0; i < FIREBALL_POOL_SIZE; i += 1) {
    projectilePool.push({
      id: 0,
      active: false,
      hand: 'right',
      age: 0,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
    });
  }
  let nextProjectileId = 1;

  const frozenSlots: FrozenSlot[] = [];
  for (let i = 0; i < FROZEN_POOL_SIZE; i += 1) {
    frozenSlots.push({ enemyId: null, remaining: 0, x: 0, y: 0, z: 0 });
  }

  const cooldowns: Record<SpellId, number> = { fireball: 0, chain_lightning: 0, frost_nova: 0 };
  let mana = DARK_MAGIC_MAX_MANA;
  let regenDelay = 0;
  let pullArmed = false;
  let pullStartSep = 0;
  let prevBothPinched = false;

  const aliveEnemies: WeaponEnemyTarget[] = [];
  const chainPicks: WeaponEnemyTarget[] = [];
  const scratchGrab = new THREE.Vector3();
  const scratchPrev = new THREE.Vector3();
  const scratchOrigin = new THREE.Vector3();
  const scratchDir = new THREE.Vector3();
  const scratchCenter = new THREE.Vector3();

  let events: DarkMagicEvent[] | null = null;
  function emit(event: DarkMagicEvent): void {
    if (events === null) events = [];
    events.push(event);
  }

  function findFrozenSlot(enemyId: string): FrozenSlot | null {
    for (let i = 0; i < frozenSlots.length; i += 1) {
      if (frozenSlots[i].enemyId === enemyId) return frozenSlots[i];
    }
    return null;
  }

  function spend(spell: SpellId): void {
    mana = Math.max(0, mana - SPELL_COST[spell]);
    cooldowns[spell] = SPELL_COOLDOWN[spell];
    regenDelay = DARK_MAGIC_MANA_REGEN_DELAY_SEC;
  }

  function blockReason(spell: SpellId): SpellFizzleReason | null {
    if (cooldowns[spell] > TIME_EPSILON) return 'cooldown';
    if (mana + TIME_EPSILON < SPELL_COST[spell]) return 'mana';
    return null;
  }

  function hasGrabbableEnemyNear(
    x: number,
    y: number,
    z: number,
    canGrab?: (enemyId: string) => boolean,
  ): boolean {
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      if (canGrab && !canGrab(enemy.id)) continue;
      if (distanceSqToEnemySpine(x, y, z, enemy) <= grabRadiusSq) return true;
    }
    return false;
  }

  function makeShatter(
    slot: FrozenSlot,
    source: ShatterSource,
    baseDamage: number,
  ): EnemyShatterEvent {
    const event: EnemyShatterEvent = {
      type: 'enemy_shatter',
      enemyId: slot.enemyId as string,
      source,
      damage: Math.max(0, baseDamage) * FROZEN_SHATTER_MULTIPLIER,
      position: [slot.x, slot.y, slot.z],
      chunkCount: SHATTER_CHUNK_COUNT,
      chunkSpeed: SHATTER_CHUNK_SPEED,
    };
    slot.enemyId = null;
    slot.remaining = 0;
    return event;
  }

  function emitSpellDamage(
    spell: SpellId,
    hand: Handedness,
    enemy: WeaponEnemyTarget,
    zone: HitZone,
    damage: number,
    ix: number,
    iy: number,
    iz: number,
    burning: boolean,
    stunSec: number,
    limbPop: boolean,
  ): void {
    const frozen = findFrozenSlot(enemy.id);
    if (frozen) {
      emit(makeShatter(frozen, 'spell', damage));
      return;
    }
    emit({
      type: 'spell_hit',
      weaponId: 'dark_magic',
      spell,
      hand,
      enemyId: enemy.id,
      zone,
      damage,
      impulse: [ix, iy, iz],
      hitPosition: [enemy.x, enemy.y + getEnemyHeightMeters(enemy.archetype) * 0.5, enemy.z],
      burning,
      stunSec,
      limbPop,
    });
  }

  function explodeFireball(p: MutableProjectile): void {
    p.active = false;
    const cx = p.position.x;
    const cy = p.position.y;
    const cz = p.position.z;
    emit({
      type: 'fireball_explode',
      projectileId: p.id,
      position: [cx, cy, cz],
      radius: FIREBALL_BLAST_RADIUS_METERS,
    });
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      const distSq = distanceSqToEnemySpine(cx, cy, cz, enemy);
      if (distSq > fireballBlastSq) continue;
      const falloff = 1 - 0.5 * (Math.sqrt(distSq) / FIREBALL_BLAST_RADIUS_METERS);
      const dx = enemy.x - cx;
      const dz = enemy.z - cz;
      const horiz = Math.hypot(dx, dz);
      const nx = horiz > 1e-5 ? dx / horiz : 1;
      const nz = horiz > 1e-5 ? dz / horiz : 0;
      const mag = spec.impulse * falloff;
      emitSpellDamage(
        'fireball',
        p.hand,
        enemy,
        'torso',
        spec.damage * falloff,
        nx * mag,
        FIREBALL_BLAST_UP_IMPULSE,
        nz * mag,
        true,
        0,
        false,
      );
    }
  }

  function stepProjectiles(dt: number): void {
    if (dt <= 0) return;
    const substeps = Math.max(1, Math.min(4, Math.ceil(dt / (1 / 120))));
    const subDt = dt / substeps;
    for (let i = 0; i < projectilePool.length; i += 1) {
      const p = projectilePool[i];
      if (!p.active) continue;
      for (let s = 0; s < substeps && p.active; s += 1) {
        scratchPrev.copy(p.position);
        p.velocity.y += FIREBALL_GRAVITY_Y * subDt;
        p.position.addScaledVector(p.velocity, subDt);
        p.age += subDt;
        let hitEnemy = false;
        for (let e = 0; e < aliveEnemies.length; e += 1) {
          if (
            distanceSqToEnemySpine(p.position.x, p.position.y, p.position.z, aliveEnemies[e]) <=
            fireballContactSq
          ) {
            hitEnemy = true;
            break;
          }
        }
        if (hitEnemy) {
          explodeFireball(p);
        } else if (p.position.y <= FIREBALL_RADIUS_METERS) {
          p.position.y = 0;
          explodeFireball(p);
        } else if (p.age >= FIREBALL_MAX_LIFETIME_SEC) {
          explodeFireball(p);
        }
      }
    }
  }

  function launchFireball(slot: MutableHandState, frame: HandInputFrame): boolean {
    const rel = frame.releaseVelocity;
    if (rel.speed < FIREBALL_THROW_MIN_SPEED) return false;
    let p: MutableProjectile | null = null;
    for (let i = 0; i < projectilePool.length; i += 1) {
      if (!projectilePool[i].active) {
        p = projectilePool[i];
        break;
      }
    }
    if (p === null) return false;
    p.active = true;
    p.id = nextProjectileId;
    nextProjectileId += 1;
    p.hand = slot.hand;
    p.age = 0;
    p.position.copy(slot.fireballPos);
    p.velocity.copy(rel.linear).multiplyScalar(FIREBALL_THROW_ASSIST);
    const speed = p.velocity.length();
    if (speed > FIREBALL_MAX_SPEED) p.velocity.multiplyScalar(FIREBALL_MAX_SPEED / speed);
    spend('fireball');
    emit({
      type: 'fireball_launch',
      projectileId: p.id,
      hand: slot.hand,
      origin: [p.position.x, p.position.y, p.position.z],
      velocity: [p.velocity.x, p.velocity.y, p.velocity.z],
    });
    emit({ type: 'haptic', hand: slot.hand, preset: 'confirm' });
    return true;
  }

  function cancelFireball(slot: MutableHandState): void {
    if (slot.fireballPhase === 'idle') return;
    slot.fireballPhase = 'idle';
    slot.chargeElapsed = 0;
    emit({ type: 'spell_charge_cancel', spell: 'fireball', hand: slot.hand });
  }

  function updateFireball(slot: MutableHandState, frame: HandInputFrame, dt: number): void {
    const g = frame.gesture;
    const isController = g.sourceKind === 'controller';
    // On optical hands: open palm up charges Fireball.
    // On Touch controllers: holding Grip (fistActive) charges a visible Fireball in front of the
    // controller and releasing Grip launches it straight along your aiming beam!
    const palmUp =
      isTracked(frame) && !slot.grabIntent && (g.openPalmUp || (isController && g.fistActive));
    if (palmUp) {
      if (isController) {
        scratchDir.copy(g.aimDirection);
        if (scratchDir.lengthSq() > 1e-8) scratchDir.normalize();
        else scratchDir.set(0, 0, -1);
        slot.fireballPos
          .copy(g.wristPosition)
          .addScaledVector(scratchDir, 0.08)
          .add(new THREE.Vector3(0, 0.035, 0));
      } else {
        slot.fireballPos
          .copy(g.wristPosition)
          .addScaledVector(g.palmNormal, FIREBALL_PALM_OFFSET_METERS);
      }
    }

    if (slot.fireballPhase === 'idle') {
      if (palmUp && !slot.prevPalmUp) {
        const reason = blockReason('fireball');
        if (reason !== null) {
          emit({ type: 'spell_fizzle', spell: 'fireball', hand: slot.hand, reason });
        } else {
          slot.fireballPhase = 'charging';
          slot.chargeElapsed = 0;
          emit({ type: 'spell_charge_start', spell: 'fireball', hand: slot.hand });
        }
      }
    } else if (!palmUp) {
      if (slot.fireballPhase === 'ready' && isTracked(frame)) {
        let launched = launchFireball(slot, frame);
        // On controller grip release without a fast arm swing, launch cleanly along aimDirection!
        if (!launched && isController) {
          scratchDir.copy(g.aimDirection);
          if (scratchDir.lengthSq() > 1e-8) scratchDir.normalize();
          else scratchDir.set(0, 0, -1);
          let p: MutableProjectile | null = null;
          for (let i = 0; i < projectilePool.length; i += 1) {
            if (!projectilePool[i].active) {
              p = projectilePool[i];
              break;
            }
          }
          if (p !== null) {
            p.active = true;
            p.id = nextProjectileId;
            nextProjectileId += 1;
            p.hand = slot.hand;
            p.age = 0;
            p.position.copy(slot.fireballPos);
            p.velocity.copy(scratchDir).multiplyScalar(4.2);
            p.velocity.y += 1.2;
            spend('fireball');
            emit({
              type: 'fireball_launch',
              projectileId: p.id,
              hand: slot.hand,
              origin: [p.position.x, p.position.y, p.position.z],
              velocity: [p.velocity.x, p.velocity.y, p.velocity.z],
            });
            emit({ type: 'haptic', hand: slot.hand, preset: 'confirm' });
            launched = true;
          }
        }
        if (launched) {
          slot.fireballPhase = 'idle';
          slot.chargeElapsed = 0;
        } else {
          cancelFireball(slot);
        }
      } else {
        cancelFireball(slot);
      }
    } else if (slot.fireballPhase === 'charging') {
      slot.chargeElapsed += dt;
      if (slot.chargeElapsed >= spec.chargeDurationSec - TIME_EPSILON) {
        slot.fireballPhase = 'ready';
        emit({
          type: 'fireball_ready',
          hand: slot.hand,
          position: [slot.fireballPos.x, slot.fireballPos.y, slot.fireballPos.z],
        });
        emit({ type: 'haptic', hand: slot.hand, preset: 'tick' });
      }
    }
    slot.prevPalmUp = palmUp;
    slot.holdView.phase = slot.fireballPhase;
    slot.holdView.chargeProgress =
      slot.fireballPhase === 'ready'
        ? 1
        : slot.fireballPhase === 'charging'
          ? Math.min(1, slot.chargeElapsed / spec.chargeDurationSec)
          : 0;
  }

  function pickFirstChainTarget(): WeaponEnemyTarget | null {
    let best: WeaponEnemyTarget | null = null;
    let bestPerp = CHAIN_AIM_TOLERANCE_METERS * CHAIN_AIM_TOLERANCE_METERS;
    let bestT = Number.POSITIVE_INFINITY;
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      const cy = enemy.y + getEnemyHeightMeters(enemy.archetype) * 0.5;
      const rx = enemy.x - scratchOrigin.x;
      const ry = cy - scratchOrigin.y;
      const rz = enemy.z - scratchOrigin.z;
      const t = rx * scratchDir.x + ry * scratchDir.y + rz * scratchDir.z;
      if (t < 0 || t > CHAIN_MAX_RANGE_METERS) continue;
      const px = rx - scratchDir.x * t;
      const py = ry - scratchDir.y * t;
      const pz = rz - scratchDir.z * t;
      const perpSq = px * px + py * py + pz * pz;
      if (
        perpSq < bestPerp - 1e-12 ||
        (Math.abs(perpSq - bestPerp) <= 1e-12 &&
          (t < bestT || (t === bestT && best !== null && enemy.id < best.id)))
      ) {
        best = enemy;
        bestPerp = perpSq;
        bestT = t;
      }
    }
    return best;
  }

  function isPicked(enemy: WeaponEnemyTarget): boolean {
    for (let i = 0; i < chainPicks.length; i += 1) {
      if (chainPicks[i] === enemy) return true;
    }
    return false;
  }

  function pickNextChainTarget(from: WeaponEnemyTarget): WeaponEnemyTarget | null {
    let best: WeaponEnemyTarget | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      if (isPicked(enemy)) continue;
      const dx = enemy.x - from.x;
      const dy = enemy.y - from.y;
      const dz = enemy.z - from.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > jumpRangeSq) continue;
      if (distSq < bestDistSq || (distSq === bestDistSq && best !== null && enemy.id < best.id)) {
        best = enemy;
        bestDistSq = distSq;
      }
    }
    return best;
  }

  /** Casts along `scratchOrigin`/`scratchDir`. */
  function castChainLightning(hand: Handedness): void {
    const reason = blockReason('chain_lightning');
    if (reason !== null) {
      emit({ type: 'spell_fizzle', spell: 'chain_lightning', hand, reason });
      return;
    }
    chainPicks.length = 0;
    let current = pickFirstChainTarget();
    while (current !== null && chainPicks.length < spec.chainTargets) {
      chainPicks.push(current);
      current = pickNextChainTarget(current);
    }
    if (chainPicks.length === 0) {
      emit({ type: 'spell_fizzle', spell: 'chain_lightning', hand, reason: 'no_target' });
      return;
    }
    spend('chain_lightning');
    const targetIds: string[] = [];
    for (let i = 0; i < chainPicks.length; i += 1) targetIds.push(chainPicks[i].id);
    emit({
      type: 'chain_lightning',
      hand,
      origin: [scratchOrigin.x, scratchOrigin.y, scratchOrigin.z],
      targetIds,
    });
    const last = chainPicks.length - 1;
    for (let i = 0; i < chainPicks.length; i += 1) {
      const limbPop = i === last;
      const base = spec.damage * CHAIN_DAMAGE_FALLOFF ** i;
      emitSpellDamage(
        'chain_lightning',
        hand,
        chainPicks[i],
        limbPop ? CHAIN_LIMB_POP_ZONE : 'torso',
        limbPop ? base * spec.severMultiplier : base,
        0,
        spec.impulse * 0.25,
        0,
        false,
        CHAIN_STUN_SEC,
        limbPop,
      );
    }
    emit({ type: 'haptic', hand, preset: 'hit' });
  }

  function aimFrom(frame: HandInputFrame, useIndexTip: boolean): void {
    const g = frame.gesture;
    scratchOrigin.copy(useIndexTip ? g.indexTip : g.aimOrigin);
    scratchDir.copy(g.aimDirection);
    if (scratchDir.lengthSq() < 1e-10) scratchDir.set(0, 0, -1);
    scratchDir.normalize();
  }

  function updateChainLightning(input: InputRigState, dt: number): void {
    const domSide = input.dominantHand;
    const offSide = otherHandedness(domSide);
    const dom = input[domSide];
    const off = input[offSide];
    const domSlot = hands[domSide];
    const offSlot = hands[offSide];
    const domOk = isTracked(dom) && !domSlot.grabIntent;
    const offOk = isTracked(off) && !offSlot.grabIntent;
    const dg = dom.gesture;

    // Two-hand pinch-pull (hand tracking).
    const bothPinched =
      domOk &&
      offOk &&
      dg.sourceKind === 'hand' &&
      off.gesture.sourceKind === 'hand' &&
      dg.pinchActive &&
      off.gesture.pinchActive;
    if (bothPinched) {
      const sep = dg.pinchMidpoint.distanceTo(off.gesture.pinchMidpoint);
      if (!prevBothPinched) {
        pullArmed = true;
        pullStartSep = sep;
      } else if (pullArmed && sep - pullStartSep >= CHAIN_PULL_METERS - TIME_EPSILON) {
        pullArmed = false;
        aimFrom(dom, false);
        castChainLightning(domSide);
      }
    } else {
      pullArmed = false;
    }
    prevBothPinched = bothPinched;

    if (dg.sourceKind === 'controller') {
      // Toolkit marks controllers pistol-posed on every ray frame, so trigger is the point signal.
      const trigger = domOk && dg.pinchActive && !dg.fistActive;
      if (trigger && !domSlot.prevTrigger) {
        aimFrom(dom, false);
        castChainLightning(domSide);
      }
      domSlot.prevTrigger = trigger;
      domSlot.pointHoldSec = 0;
      domSlot.pointArmed = true;
      return;
    }
    domSlot.prevTrigger = false;

    const nearWatch =
      isTracked(off) &&
      dg.indexTip.distanceToSquared(off.gesture.wristPosition) <=
        WATCH_TAP_EXCLUSION_METERS * WATCH_TAP_EXCLUSION_METERS;
    const pointing = domOk && dg.pistolPoseActive && !bothPinched && !nearWatch;
    if (!pointing) {
      domSlot.pointHoldSec = 0;
      domSlot.pointArmed = true;
      return;
    }
    domSlot.pointHoldSec += dt;
    if (domSlot.pointArmed && domSlot.pointHoldSec >= CHAIN_POINT_HOLD_SEC - TIME_EPSILON) {
      domSlot.pointArmed = false;
      aimFrom(dom, true);
      castChainLightning(domSide);
    }
  }

  function updateFrostNova(input: InputRigState, dt: number): void {
    for (let i = 0; i < SIDES.length; i += 1) {
      const slot = hands[SIDES[i]];
      const frame = input[SIDES[i]];
      const ok = isTracked(frame) && !slot.grabIntent && frame.gesture.fistActive;
      if (ok) resolveFistCenter(frame, slot.fistCenter);
      const slamCond =
        ok &&
        slot.fistCenter.y <= FROST_SLAM_MAX_Y_METERS &&
        frame.currentVelocity.linear.y <= FROST_SLAM_MIN_DOWNWARD_VY;
      slot.slamAge = slamCond && !slot.prevSlamCond ? 0 : slot.slamAge + dt;
      slot.prevSlamCond = slamCond;
    }
    const left = hands.left;
    const right = hands.right;
    if (
      left.slamAge > FROST_SLAM_WINDOW_SEC + TIME_EPSILON ||
      right.slamAge > FROST_SLAM_WINDOW_SEC + TIME_EPSILON
    ) {
      return;
    }
    left.slamAge = Number.POSITIVE_INFINITY;
    right.slamAge = Number.POSITIVE_INFINITY;
    const hand = input.dominantHand;
    const reason = blockReason('frost_nova');
    if (reason !== null) {
      emit({ type: 'spell_fizzle', spell: 'frost_nova', hand, reason });
      return;
    }
    spend('frost_nova');
    scratchCenter.addVectors(left.fistCenter, right.fistCenter).multiplyScalar(0.5);
    scratchCenter.y = 0;
    const frozenIds: string[] = [];
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      const enemy = aliveEnemies[i];
      const dx = enemy.x - scratchCenter.x;
      const dz = enemy.z - scratchCenter.z;
      if (dx * dx + dz * dz > novaRadiusSq) continue;
      let slot = findFrozenSlot(enemy.id);
      if (slot === null) {
        for (let s = 0; s < frozenSlots.length; s += 1) {
          if (frozenSlots[s].enemyId === null) {
            slot = frozenSlots[s];
            break;
          }
        }
      }
      if (slot === null) break;
      slot.enemyId = enemy.id;
      slot.remaining = spec.freezeDurationSec;
      slot.x = enemy.x;
      slot.y = enemy.y;
      slot.z = enemy.z;
      frozenIds.push(enemy.id);
    }
    emit({
      type: 'frost_nova',
      hand,
      position: [scratchCenter.x, 0, scratchCenter.z],
      radius: spec.blastRadiusMeters,
      frozenIds,
      durationSec: spec.freezeDurationSec,
    });
    emit({ type: 'haptic', hand: 'left', preset: 'hit' });
    emit({ type: 'haptic', hand: 'right', preset: 'hit' });
  }

  function isAlive(enemyId: string): boolean {
    for (let i = 0; i < aliveEnemies.length; i += 1) {
      if (aliveEnemies[i].id === enemyId) return true;
    }
    return false;
  }

  function tickFrozen(dt: number): void {
    for (let i = 0; i < frozenSlots.length; i += 1) {
      const slot = frozenSlots[i];
      if (slot.enemyId === null) continue;
      if (!isAlive(slot.enemyId)) {
        slot.enemyId = null;
        continue;
      }
      slot.remaining -= dt;
      if (slot.remaining <= TIME_EPSILON) {
        emit({ type: 'enemy_thaw', enemyId: slot.enemyId });
        slot.enemyId = null;
        slot.remaining = 0;
      }
    }
  }

  function updateGrabIntent(
    slot: MutableHandState,
    frame: HandInputFrame,
    context: DarkMagicStepContext,
  ): void {
    const g = frame.gesture;
    const grabPose = isTracked(frame) && (g.pinchActive || g.fistActive);
    if (!grabPose) {
      slot.grabIntent = false;
    } else if (!slot.prevGrabPose) {
      resolveGrabPoint(frame, scratchGrab);
      slot.grabIntent = hasGrabbableEnemyNear(
        scratchGrab.x,
        scratchGrab.y,
        scratchGrab.z,
        context.canGrab,
      );
    }
    slot.prevGrabPose = grabPose;
  }

  function resetSlam(): void {
    for (let i = 0; i < SIDES.length; i += 1) {
      hands[SIDES[i]].slamAge = Number.POSITIVE_INFINITY;
      hands[SIDES[i]].prevSlamCond = false;
    }
  }

  return {
    projectiles: projectilePool,

    step(input, dt, context) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      events = null;
      aliveEnemies.length = 0;
      for (let i = 0; i < context.enemies.length; i += 1) {
        if (isEnemyTargetAlive(context.enemies[i])) aliveEnemies.push(context.enemies[i]);
      }

      cooldowns.fireball = Math.max(0, cooldowns.fireball - safeDt);
      cooldowns.chain_lightning = Math.max(0, cooldowns.chain_lightning - safeDt);
      cooldowns.frost_nova = Math.max(0, cooldowns.frost_nova - safeDt);
      if (regenDelay > 0) {
        regenDelay = Math.max(0, regenDelay - safeDt);
      } else if (mana < DARK_MAGIC_MAX_MANA) {
        mana = Math.min(DARK_MAGIC_MAX_MANA, mana + DARK_MAGIC_MANA_REGEN_PER_SEC * safeDt);
      }

      tickFrozen(safeDt);
      for (let i = 0; i < SIDES.length; i += 1) {
        updateGrabIntent(hands[SIDES[i]], input[SIDES[i]], context);
      }

      if (context.menuOpen === true) {
        for (let i = 0; i < SIDES.length; i += 1) {
          const slot = hands[SIDES[i]];
          cancelFireball(slot);
          slot.prevPalmUp = input[SIDES[i]].gesture.openPalmUp;
          slot.pointHoldSec = 0;
          slot.pointArmed = false;
          slot.prevTrigger = true;
          slot.holdView.phase = 'idle';
          slot.holdView.chargeProgress = 0;
        }
        pullArmed = false;
        prevBothPinched = true;
        resetSlam();
      } else {
        for (let i = 0; i < SIDES.length; i += 1) {
          updateFireball(hands[SIDES[i]], input[SIDES[i]], safeDt);
        }
        updateChainLightning(input, safeDt);
        updateFrostNova(input, safeDt);
      }

      stepProjectiles(safeDt);

      const out = events;
      events = null;
      return out ?? (EMPTY_WEAPON_EVENTS as readonly DarkMagicEvent[]);
    },

    getMana() {
      return mana;
    },

    getCooldown(spell) {
      return cooldowns[spell];
    },

    getFireball(hand) {
      return hands[hand].holdView;
    },

    activeProjectileCount() {
      let count = 0;
      for (let i = 0; i < projectilePool.length; i += 1) {
        if (projectilePool[i].active) count += 1;
      }
      return count;
    },

    isFrozen(enemyId) {
      return findFrozenSlot(enemyId) !== null;
    },

    getFrozenRemaining(enemyId) {
      return findFrozenSlot(enemyId)?.remaining ?? 0;
    },

    frozenCount() {
      let count = 0;
      for (let i = 0; i < frozenSlots.length; i += 1) {
        if (frozenSlots[i].enemyId !== null) count += 1;
      }
      return count;
    },

    isGrabIntent(hand) {
      return hands[hand].grabIntent;
    },

    isCasting() {
      return (
        hands.left.fireballPhase !== 'idle' || hands.right.fireballPhase !== 'idle' || pullArmed
      );
    },

    tryShatter(enemyId, source, baseDamage) {
      const slot = findFrozenSlot(enemyId);
      return slot ? makeShatter(slot, source, baseDamage) : null;
    },

    cancelCasting() {
      events = null;
      cancelFireball(hands.left);
      cancelFireball(hands.right);
      hands.left.holdView.phase = 'idle';
      hands.right.holdView.phase = 'idle';
      hands.left.pointHoldSec = 0;
      hands.right.pointHoldSec = 0;
      pullArmed = false;
      resetSlam();
      const out = events;
      events = null;
      return out ?? (EMPTY_WEAPON_EVENTS as readonly DarkMagicEvent[]);
    },

    reset() {
      resetHandState(hands.left);
      resetHandState(hands.right);
      hands.left.holdView.phase = 'idle';
      hands.left.holdView.chargeProgress = 0;
      hands.right.holdView.phase = 'idle';
      hands.right.holdView.chargeProgress = 0;
      for (let i = 0; i < projectilePool.length; i += 1) projectilePool[i].active = false;
      for (let i = 0; i < frozenSlots.length; i += 1) frozenSlots[i].enemyId = null;
      cooldowns.fireball = 0;
      cooldowns.chain_lightning = 0;
      cooldowns.frost_nova = 0;
      mana = DARK_MAGIC_MAX_MANA;
      regenDelay = 0;
      pullArmed = false;
      prevBothPinched = false;
      nextProjectileId = 1;
    },
  };
}
