import {
  DEFENSE_SEGMENT_WIDTH_METERS,
  type DefenseId,
  type DefenseSpec,
  getDefenseSpec,
  type TrapDefenseSpec,
  type TurretDefenseSpec,
} from '../content/defenses.ts';
import { type EnemyArchetypeId, getEnemySpec, type SeverZone } from '../content/enemies.ts';
import type { ArenaNavGrid } from '../nav/nav-grid.ts';
import type { EnemyState } from './combat-engine.ts';
import {
  type DamageSegmentResult,
  type DefenseDamageState,
  type DefenseEvent,
  type DefenseSegment,
  type DefenseStore,
  type PlacePolylineResult,
  pointToSegmentDistSq,
} from './defense-store.ts';

/** Visual damage-state names per defense family; render/audio key off these. */
export type ChainLinkDamageState = 'intact' | 'torn_mesh' | 'collapsed_breach';
export type StoneWallDamageState = 'intact' | 'cracked_masonry' | 'rubble_breach';
export type ExpansionDamageState = DefenseDamageState | ChainLinkDamageState | StoneWallDamageState;

const DAMAGE_STATE_NAMES: Readonly<
  Partial<Record<DefenseId, Readonly<Record<DefenseDamageState, ExpansionDamageState>>>>
> = Object.freeze({
  chain_link: Object.freeze({
    intact: 'intact',
    splintered: 'torn_mesh',
    breached: 'collapsed_breach',
  }),
  stone_wall: Object.freeze({
    intact: 'intact',
    splintered: 'cracked_masonry',
    breached: 'rubble_breach',
  }),
});

export function getExpansionDamageState(
  segment: Pick<DefenseSegment, 'defenseId' | 'state'>,
): ExpansionDamageState {
  return DAMAGE_STATE_NAMES[segment.defenseId]?.[segment.state] ?? segment.state;
}

// ---------------------------------------------------------------------------
// Projectile pass-through
// ---------------------------------------------------------------------------

export type DefenseProjectileKind =
  | 'arrow'
  | 'bullet'
  | 'spear'
  | 'ballista_bolt'
  | 'arcane_orb'
  | 'thrown_enemy';

const MESH_PASS_THROUGH_KINDS: ReadonlySet<DefenseProjectileKind> = new Set([
  'arrow',
  'bullet',
  'spear',
  'ballista_bolt',
  'arcane_orb',
]);

/** True when a projectile of `kind` crosses this defense without being stopped. */
export function projectilePassesThroughDefense(
  segment: Pick<DefenseSegment, 'defenseId' | 'state'>,
  kind: DefenseProjectileKind,
): boolean {
  if (segment.state === 'breached') return true;
  const spec = getDefenseSpec(segment.defenseId);
  if (!spec?.blocksMovement) return true;
  if (spec.category === 'barricade' && spec.allowsProjectilePassThrough) {
    return MESH_PASS_THROUGH_KINDS.has(kind);
  }
  return false;
}

function orientation(ax: number, az: number, bx: number, bz: number, cx: number, cz: number) {
  return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

function segmentDistSq(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): number {
  const o1 = orientation(ax, az, bx, bz, cx, cz);
  const o2 = orientation(ax, az, bx, bz, dx, dz);
  const o3 = orientation(cx, cz, dx, dz, ax, az);
  const o4 = orientation(cx, cz, dx, dz, bx, bz);
  if (o1 * o2 < 0 && o3 * o4 < 0) return 0;
  return Math.min(
    pointToSegmentDistSq(ax, az, cx, cz, dx, dz),
    pointToSegmentDistSq(bx, bz, cx, cz, dx, dz),
    pointToSegmentDistSq(cx, cz, ax, az, bx, bz),
    pointToSegmentDistSq(dx, dz, ax, az, bx, bz),
  );
}

/**
 * Returns the first defense segment (nearest to the start point) that stops a projectile
 * travelling from (ax, az) to (bx, bz), or null when the path is clear.
 */
export function findProjectileBlocker(
  segments: readonly DefenseSegment[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  kind: DefenseProjectileKind,
): DefenseSegment | null {
  let best: DefenseSegment | null = null;
  let bestDistSq = Infinity;
  for (const seg of segments) {
    if (projectilePassesThroughDefense(seg, kind)) continue;
    const halfThick = seg.thicknessMeters * 0.5;
    const hitDistSq = segmentDistSq(ax, az, bx, bz, seg.startX, seg.startZ, seg.endX, seg.endZ);
    if (hitDistSq > halfThick * halfThick) continue;
    const fromStartSq = pointToSegmentDistSq(ax, az, seg.startX, seg.startZ, seg.endX, seg.endZ);
    if (fromStartSq < bestDistSq) {
      bestDistSq = fromStartSq;
      best = seg;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Structural damage (stone wall slash resistance / sapper + troll vulnerability)
// ---------------------------------------------------------------------------

export type StructureDamageSource =
  | { readonly kind: 'enemy_melee'; readonly archetype: EnemyArchetypeId }
  | { readonly kind: 'sapper_blast' }
  | { readonly kind: 'generic' };

/** Archetypes whose melee is a light slash that reinforced walls shrug off. */
export const LIGHT_SLASH_ARCHETYPES: ReadonlySet<EnemyArchetypeId> = new Set([
  'goblin_raider',
  'orc_marauder',
]);

/**
 * Converts raw incoming damage into the HP a structure actually loses.
 * Single source of truth for wall multipliers: callers must pass RAW damage
 * (e.g. the unmultiplied sapper `wallDamage`), never pre-multiplied values.
 */
export function computeStructureDamage(
  defenseId: DefenseId | string,
  rawDamage: number,
  source: StructureDamageSource,
): number {
  if (!Number.isFinite(rawDamage) || rawDamage <= 0) return 0;
  const spec = getDefenseSpec(defenseId);
  if (spec?.category !== 'wall') return rawDamage;
  if (source.kind === 'sapper_blast') return rawDamage * spec.sapperDamageMultiplier;
  if (source.kind === 'enemy_melee' && LIGHT_SLASH_ARCHETYPES.has(source.archetype)) {
    return rawDamage * (1 - spec.lightSlashResistance);
  }
  return rawDamage;
}

/**
 * Applies resolved structure damage and, when the segment breaches, re-stamps the
 * nav grid so the flow field reroutes through the new gap.
 */
export function applyStructureDamage(
  store: DefenseStore,
  segmentId: string,
  rawDamage: number,
  source: StructureDamageSource,
  navGrid?: Pick<ArenaNavGrid, 'setDefenseSegments'>,
  sourceEnemyId?: string,
): DamageSegmentResult {
  const seg = store.getSegment(segmentId);
  if (!seg) return { events: [], navDirty: false, segment: null };
  const damage = computeStructureDamage(seg.defenseId, rawDamage, source);
  const result = store.damageSegment(segmentId, damage, sourceEnemyId);
  const navDirty = result.navDirty && getDefenseSpec(seg.defenseId)?.blocksMovement === true;
  if (navDirty && navGrid) {
    navGrid.setDefenseSegments(store.toNavSegments());
  }
  return { ...result, navDirty };
}

// ---------------------------------------------------------------------------
// Shared enemy view (SimEnemy satisfies this structurally)
// ---------------------------------------------------------------------------

export interface ExpansionEnemyView {
  readonly id: string;
  readonly archetype: EnemyArchetypeId;
  readonly state: EnemyState;
  readonly x: number;
  readonly y?: number;
  readonly z: number;
  hp: number;
  readonly severedZones: readonly SeverZone[];
}

export interface ExpansionRng {
  /** Uniform float in [0, 1). */
  next(): number;
}

function isTargetable(enemy: ExpansionEnemyView): boolean {
  return enemy.state !== 'dead' && enemy.state !== 'grabbed' && enemy.hp > 0;
}

/** Places a single 0.22 m segment centred on (x, z) along `yawRadians`. */
export function placeSingleSegment(
  store: DefenseStore,
  defenseId: DefenseId,
  x: number,
  z: number,
  availableGold: number,
  yawRadians = 0,
): PlacePolylineResult {
  const half = DEFENSE_SEGMENT_WIDTH_METERS * 0.5;
  const dx = Math.cos(yawRadians) * half;
  const dz = -Math.sin(yawRadians) * half;
  return store.placePolyline(
    defenseId,
    [
      { x: x - dx, z: z - dz },
      { x: x + dx, z: z + dz },
    ],
    availableGold,
  );
}

// ---------------------------------------------------------------------------
// Traps: spike trap & barbed wire
// ---------------------------------------------------------------------------

/** Movement multiplier applied while standing in a trap (45% slow -> 0.55x speed). */
export function trapSpeedMultiplier(spec: TrapDefenseSpec): number {
  return 1 - spec.slowRatio;
}

/** Seconds a bleed keeps ticking after the enemy steps off the trap. */
export const TRAP_BLEED_LINGER_SEC = 1.0;
const TRAP_CONTACT_RADIUS_METERS = 0.03;
const LEG_ZONES: readonly SeverZone[] = Object.freeze(['left_leg', 'right_leg']);

function getTrapSpec(defenseId: DefenseId): TrapDefenseSpec | undefined {
  const spec: DefenseSpec | undefined = getDefenseSpec(defenseId);
  return spec && spec.category === 'trap' ? spec : undefined;
}

/** Remaining trigger charges, derived from trap HP so repair/rebuild restore them. */
export function getTrapChargesRemaining(segment: DefenseSegment): number {
  const spec = getTrapSpec(segment.defenseId);
  if (!spec || segment.state === 'breached' || segment.maxHp <= 0) return 0;
  return Math.max(0, Math.ceil((segment.hp / segment.maxHp) * spec.maxTriggerCharges - 1e-9));
}

export interface TrapEnemyEffect {
  readonly enemyId: string;
  /** Multiply the enemy's move speed by this for the current tick. */
  readonly speedMultiplier: number;
  /** Bleed HP to subtract this tick (caller owns enemy HP/kill bookkeeping). */
  readonly bleedDamage: number;
  readonly severedZones: readonly SeverZone[];
}

export type TrapEvent =
  | {
      readonly type: 'trap_triggered';
      readonly segmentId: string;
      readonly enemyId: string;
      readonly chargesRemaining: number;
    }
  | {
      readonly type: 'trap_leg_severed';
      readonly segmentId: string;
      readonly enemyId: string;
      readonly zone: SeverZone;
    }
  | { readonly type: 'trap_depleted'; readonly segmentId: string }
  | { readonly type: 'defense_event'; readonly event: DefenseEvent };

export interface TrapStepResult {
  readonly effects: readonly TrapEnemyEffect[];
  readonly events: readonly TrapEvent[];
}

export interface TrapSystem {
  step(enemies: readonly ExpansionEnemyView[], dt: number): TrapStepResult;
  /** Clears contact/bleed tracking (wave boundaries, run reset). */
  reset(): void;
}

export interface TrapSystemOptions {
  readonly store: DefenseStore;
  readonly rng: ExpansionRng;
}

interface BleedState {
  remainingSec: number;
  dps: number;
}

export function createTrapSystem(options: TrapSystemOptions): TrapSystem {
  const { store, rng } = options;
  const contacts = new Set<string>();
  const bleeds = new Map<string, BleedState>();

  function triggerTrap(
    seg: DefenseSegment,
    spec: TrapDefenseSpec,
    enemy: ExpansionEnemyView,
    severedThisTick: SeverZone[],
    events: TrapEvent[],
  ): void {
    const chargesBefore = getTrapChargesRemaining(seg);
    if (chargesBefore <= 0) return;
    const chargeHp = seg.maxHp / spec.maxTriggerCharges;
    const damage = chargesBefore === 1 ? seg.hp : chargeHp;
    const res = store.damageSegment(seg.id, damage, enemy.id);
    for (const event of res.events) events.push({ type: 'defense_event', event });
    const chargesRemaining = getTrapChargesRemaining(seg);
    events.push({ type: 'trap_triggered', segmentId: seg.id, enemyId: enemy.id, chargesRemaining });
    if (chargesRemaining === 0) events.push({ type: 'trap_depleted', segmentId: seg.id });

    const intactLegs = LEG_ZONES.filter(
      (zone) => !enemy.severedZones.includes(zone) && !severedThisTick.includes(zone),
    );
    if (intactLegs.length === 0) return;
    if (rng.next() >= spec.severLegChance) return;
    const pickIdx = Math.min(intactLegs.length - 1, Math.floor(rng.next() * intactLegs.length));
    const zone = intactLegs[pickIdx];
    if (!zone) return;
    severedThisTick.push(zone);
    events.push({ type: 'trap_leg_severed', segmentId: seg.id, enemyId: enemy.id, zone });
  }

  function step(enemies: readonly ExpansionEnemyView[], dt: number): TrapStepResult {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const traps: { seg: DefenseSegment; spec: TrapDefenseSpec }[] = [];
    for (const seg of store.getAllSegments()) {
      const spec = getTrapSpec(seg.defenseId);
      if (spec) traps.push({ seg, spec });
    }

    const liveContacts = new Set<string>();
    const liveEnemies = new Set<string>();
    const effects: TrapEnemyEffect[] = [];
    const events: TrapEvent[] = [];

    for (const enemy of enemies) {
      if (!isTargetable(enemy) || enemy.state === 'climbing_edge') continue;
      liveEnemies.add(enemy.id);
      let speedMultiplier = 1;
      let contactDps = 0;
      const severedThisTick: SeverZone[] = [];

      for (const { seg, spec } of traps) {
        if (seg.state === 'breached') continue;
        const reach = seg.thicknessMeters * 0.5 + TRAP_CONTACT_RADIUS_METERS;
        const distSq = pointToSegmentDistSq(
          enemy.x,
          enemy.z,
          seg.startX,
          seg.startZ,
          seg.endX,
          seg.endZ,
        );
        if (distSq > reach * reach) continue;

        const key = `${enemy.id}|${seg.id}`;
        liveContacts.add(key);
        if (!contacts.has(key)) triggerTrap(seg, spec, enemy, severedThisTick, events);
        speedMultiplier = Math.min(speedMultiplier, trapSpeedMultiplier(spec));
        contactDps = Math.max(contactDps, spec.dps);
      }

      let bleed = bleeds.get(enemy.id);
      if (contactDps > 0) {
        if (!bleed) {
          bleed = { remainingSec: 0, dps: 0 };
          bleeds.set(enemy.id, bleed);
        }
        bleed.remainingSec = TRAP_BLEED_LINGER_SEC + safeDt;
        bleed.dps = Math.max(bleed.dps, contactDps);
      }

      let bleedDamage = 0;
      if (bleed) {
        const tickSec = Math.min(safeDt, bleed.remainingSec);
        bleedDamage = bleed.dps * tickSec;
        bleed.remainingSec -= tickSec;
        if (bleed.remainingSec <= 1e-9) bleeds.delete(enemy.id);
      }

      if (speedMultiplier < 1 || bleedDamage > 0 || severedThisTick.length > 0) {
        effects.push({
          enemyId: enemy.id,
          speedMultiplier,
          bleedDamage,
          severedZones: severedThisTick,
        });
      }
    }

    contacts.clear();
    for (const key of liveContacts) contacts.add(key);
    for (const id of [...bleeds.keys()]) {
      if (!liveEnemies.has(id)) bleeds.delete(id);
    }

    return { effects, events };
  }

  function reset(): void {
    contacts.clear();
    bleeds.clear();
  }

  return { step, reset };
}

// ---------------------------------------------------------------------------
// Automated Ballista / Arcane Turret
// ---------------------------------------------------------------------------

export type TurretProjectileKind = 'ballista_bolt' | 'arcane_orb';
export const TURRET_WEAPON_ID = 'ballista_turret';
export const DEFAULT_TURRET_PROJECTILE_POOL_SIZE = 8;
export const TURRET_PROJECTILE_SPEED_MPS = 2.4;
const TURRET_IMPULSE = 2.2;

/** Gold awarded for a turret kill: the spec's reduced fraction of the enemy bounty. */
export function computeTurretKillGold(
  archetype: EnemyArchetypeId,
  spec: TurretDefenseSpec = getDefenseSpec('ballista_turret'),
): number {
  return Math.floor(getEnemySpec(archetype).goldReward * spec.goldRewardMultiplier);
}

export interface TurretProjectile {
  readonly id: number;
  active: boolean;
  turretSegmentId: string;
  targetEnemyId: string;
  kind: TurretProjectileKind;
  x: number;
  z: number;
  remainingFlightSec: number;
}

export type TurretEvent =
  | {
      readonly type: 'turret_fired';
      readonly turretSegmentId: string;
      readonly projectileId: number;
      readonly targetEnemyId: string;
      readonly kind: TurretProjectileKind;
      readonly x: number;
      readonly z: number;
      readonly yawRadians: number;
    }
  | {
      readonly type: 'turret_projectile_hit';
      readonly projectileId: number;
      readonly enemyId: string;
      readonly damage: number;
      readonly hp: number;
    }
  | {
      readonly type: 'turret_kill';
      readonly projectileId: number;
      readonly turretSegmentId: string;
      readonly enemyId: string;
      readonly archetype: EnemyArchetypeId;
      readonly weaponId: typeof TURRET_WEAPON_ID;
      readonly goldAwarded: number;
      readonly ragdoll: true;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly impulse: readonly [number, number, number];
    }
  | { readonly type: 'turret_projectile_expired'; readonly projectileId: number };

export interface TurretSystem {
  /**
   * Advances cooldowns, targeting and in-flight projectiles. Mutates `hp` on hit
   * enemies; the caller owns removal/kill bookkeeping on `turret_kill` events.
   */
  step(enemies: readonly ExpansionEnemyView[], dt: number): readonly TurretEvent[];
  /** Nearest targetable enemy in range of the turret, ties broken by id. */
  acquireTarget(
    turret: DefenseSegment,
    enemies: readonly ExpansionEnemyView[],
  ): ExpansionEnemyView | null;
  getActiveTurrets(): readonly DefenseSegment[];
  getProjectiles(): readonly TurretProjectile[];
  reset(): void;
}

export interface TurretSystemOptions {
  readonly store: DefenseStore;
  readonly projectileKind?: TurretProjectileKind;
  readonly poolSize?: number;
}

export function createTurretSystem(options: TurretSystemOptions): TurretSystem {
  const { store } = options;
  const kind: TurretProjectileKind = options.projectileKind ?? 'ballista_bolt';
  const poolSize = Math.max(1, Math.floor(options.poolSize ?? DEFAULT_TURRET_PROJECTILE_POOL_SIZE));
  const spec = getDefenseSpec('ballista_turret');

  const pool: TurretProjectile[] = [];
  const freeIds: number[] = [];
  for (let i = 0; i < poolSize; i += 1) {
    pool.push({
      id: i,
      active: false,
      turretSegmentId: '',
      targetEnemyId: '',
      kind,
      x: 0,
      z: 0,
      remainingFlightSec: 0,
    });
  }
  for (let i = poolSize - 1; i >= 0; i -= 1) freeIds.push(i);

  const cooldowns = new Map<string, number>();

  function getActiveTurrets(): DefenseSegment[] {
    return store
      .getAllSegments()
      .filter((s) => s.defenseId === 'ballista_turret' && s.state !== 'breached');
  }

  function acquireTarget(
    turret: DefenseSegment,
    enemies: readonly ExpansionEnemyView[],
  ): ExpansionEnemyView | null {
    const rangeSq = spec.rangeMeters * spec.rangeMeters;
    let best: ExpansionEnemyView | null = null;
    let bestDistSq = Infinity;
    for (const enemy of enemies) {
      if (!isTargetable(enemy)) continue;
      const dx = enemy.x - turret.centerX;
      const dz = enemy.z - turret.centerZ;
      const distSq = dx * dx + dz * dz;
      if (distSq > rangeSq) continue;
      if (distSq < bestDistSq || (distSq === bestDistSq && best !== null && enemy.id < best.id)) {
        best = enemy;
        bestDistSq = distSq;
      }
    }
    return best;
  }

  function release(projectile: TurretProjectile): void {
    projectile.active = false;
    freeIds.push(projectile.id);
  }

  function step(enemies: readonly ExpansionEnemyView[], dt: number): TurretEvent[] {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const events: TurretEvent[] = [];
    const byId = new Map<string, ExpansionEnemyView>();
    for (const enemy of enemies) byId.set(enemy.id, enemy);

    for (const projectile of pool) {
      if (!projectile.active) continue;
      const target = byId.get(projectile.targetEnemyId);
      if (!target || !isTargetable(target)) {
        events.push({ type: 'turret_projectile_expired', projectileId: projectile.id });
        release(projectile);
        continue;
      }
      projectile.remainingFlightSec -= safeDt;
      if (projectile.remainingFlightSec > 1e-9) continue;

      const damage = spec.projectileDamage;
      target.hp = Math.max(0, target.hp - damage);
      events.push({
        type: 'turret_projectile_hit',
        projectileId: projectile.id,
        enemyId: target.id,
        damage,
        hp: target.hp,
      });
      if (target.hp <= 0) {
        const dx = target.x - projectile.x;
        const dz = target.z - projectile.z;
        const len = Math.hypot(dx, dz) || 1;
        events.push({
          type: 'turret_kill',
          projectileId: projectile.id,
          turretSegmentId: projectile.turretSegmentId,
          enemyId: target.id,
          archetype: target.archetype,
          weaponId: TURRET_WEAPON_ID,
          goldAwarded: computeTurretKillGold(target.archetype, spec),
          ragdoll: true,
          x: target.x,
          y: target.y ?? 0,
          z: target.z,
          impulse: [
            (dx / len) * TURRET_IMPULSE,
            TURRET_IMPULSE * 0.35,
            (dz / len) * TURRET_IMPULSE,
          ],
        });
      }
      release(projectile);
    }

    const turrets = getActiveTurrets();
    const liveTurretIds = new Set<string>();
    for (const turret of turrets) {
      liveTurretIds.add(turret.id);
      const cooldown = (cooldowns.get(turret.id) ?? 0) - safeDt;
      if (cooldown > 1e-9) {
        cooldowns.set(turret.id, cooldown);
        continue;
      }
      const target = acquireTarget(turret, enemies);
      const projectileId = target ? freeIds.pop() : undefined;
      const projectile = projectileId === undefined ? undefined : pool[projectileId];
      if (!target || !projectile) {
        cooldowns.set(turret.id, 0);
        continue;
      }

      const dx = target.x - turret.centerX;
      const dz = target.z - turret.centerZ;
      projectile.active = true;
      projectile.turretSegmentId = turret.id;
      projectile.targetEnemyId = target.id;
      projectile.kind = kind;
      projectile.x = turret.centerX;
      projectile.z = turret.centerZ;
      projectile.remainingFlightSec = Math.hypot(dx, dz) / TURRET_PROJECTILE_SPEED_MPS;
      cooldowns.set(turret.id, cooldown + spec.fireIntervalSec);
      events.push({
        type: 'turret_fired',
        turretSegmentId: turret.id,
        projectileId: projectile.id,
        targetEnemyId: target.id,
        kind,
        x: turret.centerX,
        z: turret.centerZ,
        yawRadians: Math.atan2(dx, dz),
      });
    }
    for (const id of [...cooldowns.keys()]) {
      if (!liveTurretIds.has(id)) cooldowns.delete(id);
    }
    return events;
  }

  function reset(): void {
    cooldowns.clear();
    freeIds.length = 0;
    for (const projectile of pool) projectile.active = false;
    for (let i = poolSize - 1; i >= 0; i -= 1) freeIds.push(i);
  }

  return {
    step,
    acquireTarget,
    getActiveTurrets,
    getProjectiles: () => pool,
    reset,
  };
}
