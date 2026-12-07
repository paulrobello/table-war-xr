import { type DefenseId, getDefenseSpec } from '../content/defenses.ts';
import {
  type EnemyArchetypeId,
  getEnemySpec,
  type HitZone,
  type SeverZone,
} from '../content/enemies.ts';
import { BASE_KEEP_MAX_HP, BASE_STARTING_GOLD, computeMetaBonuses } from '../content/meta-tree.ts';
import {
  DEFAULT_MAX_CONCURRENT_ENEMIES,
  generateWavePlan,
  type WavePlan,
  type WaveSpawnEntry,
} from '../content/waves.ts';
import { getWeaponSpec } from '../content/weapons.ts';
import { createRngStreams } from '../core/rng.ts';
import { type ArenaNavGrid, createArenaNavGrid, type Vec2XZ, type Vec3 } from '../nav/nav-grid.ts';
import {
  type ClimbSpline,
  computeSpawnPoints,
  evaluateClimbSpline,
  type NavArenaInput,
  type PortalAnchor,
  type SpawnPointsResult,
} from '../nav/spawn-points.ts';
import {
  createDefenseStore,
  type DefenseEvent,
  type DefenseSegment,
  type DefenseStore,
  KEEP_FOOTPRINT_HALF_EXTENT_METERS,
  pointToSegmentDistSq,
} from './defense-store.ts';
import {
  computeStructureDamage,
  createTrapSystem,
  createTurretSystem,
  type ExpansionEnemyView,
  type StructureDamageSource,
  TURRET_WEAPON_ID,
} from './expansion-defenses.ts';

export const FIXED_DT = 1 / 60;
export const DEFAULT_INTERMISSION_SEC = 10;
export const DEFAULT_RUN_SEED = 20261204;

export type RunState = 'prep' | 'wave' | 'intermission' | 'game_over';

export type EnemyState =
  | 'spawning'
  | 'climbing_edge'
  | 'marching'
  | 'attacking_segment'
  | 'attacking_keep'
  | 'grabbed'
  | 'ragdoll_stunned'
  | 'dead';

export interface SimEnemy {
  readonly id: string;
  readonly archetype: EnemyArchetypeId;
  state: EnemyState;
  x: number;
  y: number;
  z: number;
  yawRadians: number;
  hp: number;
  maxHp: number;
  climbSplineIndex: number | null;
  climbProgress: number;
  targetSegmentId: string | null;
  attackCooldownSec: number;
  stunnedRemainingSec: number;
  severedZones: SeverZone[];
  thrownByPlayer: boolean;
  hitFlashSec: number;
}

export interface SimHitInput {
  readonly enemyId: string;
  readonly zone: HitZone;
  readonly damage: number;
  readonly impulse: readonly [number, number, number];
  readonly weaponId: string;
  readonly isCrit?: boolean;
  readonly fromPlayerThrow?: boolean;
  /** Scales kill gold (automated turrets award a reduced bounty). */
  readonly goldRewardMultiplier?: number;
}

export type SimEvent =
  | {
      readonly type: 'wave_started';
      readonly waveNumber: number;
      readonly isBossWave: boolean;
      readonly earlyBonusGold: number;
    }
  | {
      readonly type: 'wave_completed';
      readonly waveNumber: number;
      readonly milestoneMetaSouls: number;
    }
  | {
      readonly type: 'enemy_spawned';
      readonly enemyId: string;
      readonly archetype: EnemyArchetypeId;
      readonly channel: 'climb' | 'portal';
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly type: 'enemy_damaged';
      readonly enemyId: string;
      readonly zone: HitZone;
      readonly damage: number;
      readonly hp: number;
      readonly weaponId: string;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly impulse: readonly [number, number, number];
    }
  | {
      readonly type: 'enemy_dismembered';
      readonly enemyId: string;
      readonly zone: SeverZone;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly impulse: readonly [number, number, number];
    }
  | {
      readonly type: 'enemy_killed';
      readonly enemyId: string;
      readonly archetype: EnemyArchetypeId;
      readonly weaponId: string;
      readonly goldAwarded: number;
      readonly scoreAwarded: number;
      readonly metaSoulsAwarded: number;
      readonly severedZones: readonly SeverZone[];
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly impulse: readonly [number, number, number];
    }
  | {
      readonly type: 'sapper_exploded';
      readonly enemyId: string;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly radiusMeters: number;
      readonly damagedSegmentIds: readonly string[];
      readonly damagedEnemyIds: readonly string[];
      readonly playerThrown: boolean;
    }
  | {
      readonly type: 'keep_damaged';
      readonly damage: number;
      readonly keepHp: number;
      readonly keepMaxHp: number;
      readonly sourceEnemyId: string;
    }
  | {
      readonly type: 'defense_event';
      readonly event: DefenseEvent;
    }
  | {
      readonly type: 'weapon_unlocked';
      readonly weaponId: string;
      readonly goldSpent: number;
    }
  | {
      readonly type: 'trap_triggered';
      readonly segmentId: string;
      readonly defenseId: string;
      readonly enemyId: string;
      readonly chargesRemaining: number;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly type: 'turret_fired';
      readonly turretSegmentId: string;
      readonly targetEnemyId: string;
      readonly x: number;
      readonly z: number;
      readonly targetX: number;
      readonly targetZ: number;
      readonly yawRadians: number;
    }
  | {
      readonly type: 'game_over';
      readonly waveReached: number;
      readonly score: number;
      readonly kills: number;
      readonly dismemberments: number;
      readonly metaSoulsEarned: number;
    };

export interface CombatEngineConfig {
  readonly seed?: number;
  readonly arena?: NavArenaInput;
  readonly keepCenterX?: number;
  readonly keepCenterZ?: number;
  readonly keepHalfWidth?: number;
  readonly keepHalfDepth?: number;
  readonly keepClearanceRadius?: number;
  readonly seatedMode?: boolean;
  readonly portalCount?: number;
  readonly climbSamplesPerEdge?: number;
  readonly navCellSizeMeters?: number;
  readonly maxConcurrentEnemies?: number;
  readonly metaUpgradeLevels?: Readonly<Record<string, number>>;
  readonly unlockedMetaContentIds?: readonly string[];
  readonly initialStartingGold?: number;
  readonly prepDurationSec?: number;
  readonly intermissionDurationSec?: number;
  readonly practiceMode?: boolean;
}

export interface ThrowImpactOptions {
  readonly fellOffTable?: boolean;
  readonly hitSegmentId?: string;
  readonly hitEnemyId?: string;
}

export interface ThrowImpactResult {
  readonly ok: boolean;
  readonly fellOffTable: boolean;
  readonly sapperDetonated: boolean;
  readonly events: readonly SimEvent[];
}

export interface ApplyHitResult {
  readonly hit: boolean;
  readonly killed: boolean;
  readonly newlySevered: readonly SeverZone[];
  readonly goldAwarded: number;
  readonly scoreAwarded: number;
  readonly events: readonly SimEvent[];
}

export interface PurchaseWeaponResult {
  readonly ok: boolean;
  readonly goldSpent: number;
  readonly events: readonly SimEvent[];
  readonly reason?: string;
}

export interface PlaceDefenseResult {
  readonly ok: boolean;
  readonly placedSegments: readonly DefenseSegment[];
  readonly goldCost: number;
  readonly events: readonly SimEvent[];
  readonly reason?: string;
}

export interface RepairDefenseResult {
  readonly ok: boolean;
  readonly goldCost: number;
  readonly hpRestored: number;
  readonly events: readonly SimEvent[];
  readonly reason?: string;
}

export interface RebuildDefenseResult {
  readonly ok: boolean;
  readonly goldCost: number;
  readonly events: readonly SimEvent[];
  readonly reason?: string;
}

export interface StartWaveResult {
  readonly ok: boolean;
  readonly waveNumber: number;
  readonly earlyBonusGold: number;
  readonly events: readonly SimEvent[];
  readonly reason?: string;
}

export interface RepairKeepResult {
  readonly ok: false;
  readonly reason: string;
}

export interface SimSnapshot {
  readonly runState: RunState;
  readonly waveNumber: number;
  readonly isBossWave: boolean;
  readonly phaseTimeRemainingSec: number;
  readonly waveElapsedSec: number;
  readonly keepHp: number;
  readonly keepMaxHp: number;
  readonly gold: number;
  readonly score: number;
  readonly kills: number;
  readonly dismemberments: number;
  readonly metaSoulsEarned: number;
  readonly activeEnemies: readonly SimEnemy[];
  readonly totalEnemiesInWave: number;
  readonly remainingToSpawn: number;
  readonly defenses: readonly DefenseSegment[];
  readonly unlockedWeapons: readonly string[];
  readonly equippedWeaponId: string;
  readonly navRevision: number;
  readonly climbSplines: readonly ClimbSpline[];
  readonly portals: readonly PortalAnchor[];
  readonly practiceMode: boolean;
}

export interface CombatEngine {
  readonly navGrid: ArenaNavGrid;
  readonly defenseStore: DefenseStore;
  readonly spawnPoints: SpawnPointsResult;
  step(dt: number): readonly SimEvent[];
  flushEvents(): readonly SimEvent[];
  getSnapshot(): SimSnapshot;
  getEnemy(enemyId: string): SimEnemy | undefined;
  setEnemyPose(enemyId: string, x: number, y: number, z: number, yawRadians?: number): boolean;
  canOneHandGrab(enemyId: string): boolean;
  setEnemyGrabbed(
    enemyId: string,
    grabbed: boolean,
  ): { readonly ok: boolean; readonly reason?: string };
  releaseEnemyThrow(
    enemyId: string,
    vx: number,
    vy: number,
    vz: number,
  ): { readonly ok: boolean; readonly reason?: string };
  reportThrowImpact(
    enemyId: string,
    impactPos: (Vec3 & { readonly fellOffTable?: boolean }) | readonly [number, number, number],
    impactSpeed: number,
    options?: ThrowImpactOptions,
  ): ThrowImpactResult;
  applyHit(input: SimHitInput): ApplyHitResult;
  repairKeep(): RepairKeepResult;
  purchaseWeapon(weaponId: string): PurchaseWeaponResult;
  equipWeapon(weaponId: string): { readonly ok: boolean; readonly reason?: string };
  placeDefensePolyline(
    defenseId: DefenseId | string,
    points: readonly Vec2XZ[],
  ): PlaceDefenseResult;
  repairDefenseSegment(segmentId: string): RepairDefenseResult;
  rebuildDefenseSegment(segmentId: string): RebuildDefenseResult;
  startWave(early?: boolean): StartWaveResult;
  /** Applies structure damage through the shared wall multipliers (sapper/troll/light slash). */
  damageDefenseSegment(
    segmentId: string,
    rawDamage: number,
    source: StructureDamageSource,
  ): readonly SimEvent[];
  /** Freezes or stuns an enemy in place for `seconds` without entering ragdoll. */
  holdEnemy(enemyId: string, seconds: number): boolean;
  releaseEnemyHold(enemyId: string): void;
  isEnemyHeld(enemyId: string): boolean;
}

const DEFAULT_ARENA: NavArenaInput = {
  width: 1.6,
  depth: 1.2,
  elevated: true,
  climbEdges: [
    {
      id: 'edge-north',
      start: { x: -0.8, y: 0, z: -0.6 },
      end: { x: 0.8, y: 0, z: -0.6 },
      outwardNormal: { x: 0, y: 0, z: -1 },
      length: 1.6,
      dropHeight: 0.78,
    },
    {
      id: 'edge-east',
      start: { x: 0.8, y: 0, z: -0.6 },
      end: { x: 0.8, y: 0, z: 0.6 },
      outwardNormal: { x: 1, y: 0, z: 0 },
      length: 1.2,
      dropHeight: 0.78,
    },
    {
      id: 'edge-south',
      start: { x: 0.8, y: 0, z: 0.6 },
      end: { x: -0.8, y: 0, z: 0.6 },
      outwardNormal: { x: 0, y: 0, z: 1 },
      length: 1.6,
      dropHeight: 0.78,
    },
    {
      id: 'edge-west',
      start: { x: -0.8, y: 0, z: 0.6 },
      end: { x: -0.8, y: 0, z: -0.6 },
      outwardNormal: { x: -1, y: 0, z: 0 },
      length: 1.2,
      dropHeight: 0.78,
    },
  ],
};

const STEP_EPSILON = 1e-12;
const HEADSHOT_CRIT_DEFAULT = 1.5;
const STUN_IMPULSE_THRESHOLD = 4.0;
const EDGE_THROW_MIN_BONUS_GOLD = 2;
const TRAP_RNG_SALT = 0x74726170;
const TURRET_GOLD_MULTIPLIER = getDefenseSpec('ballista_turret').goldRewardMultiplier;
/** Trap bleed is applied in chunks so a sub-HP per-tick DoT does not spam blood/hit events. */
const TRAP_BLEED_CHUNK_HP = 5;

function normalizeZero(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value;
}

function cloneEnemy(enemy: SimEnemy): SimEnemy {
  return {
    ...enemy,
    severedZones: [...enemy.severedZones],
  };
}

function resolveImpactCoords(
  impactPos: (Vec3 & { readonly fellOffTable?: boolean }) | readonly [number, number, number],
): { readonly x: number; readonly y: number; readonly z: number; readonly posFellOff?: boolean } {
  if (Array.isArray(impactPos)) {
    const tuple = impactPos as readonly [number, number, number];
    return {
      x: Number.isFinite(tuple[0]) ? tuple[0] : 0,
      y: Number.isFinite(tuple[1]) ? tuple[1] : 0,
      z: Number.isFinite(tuple[2]) ? tuple[2] : 0,
    };
  }
  const vec = impactPos as Vec3 & { readonly fellOffTable?: boolean };
  return {
    x: Number.isFinite(vec.x) ? vec.x : 0,
    y: Number.isFinite(vec.y) ? vec.y : 0,
    z: Number.isFinite(vec.z) ? vec.z : 0,
    posFellOff: vec.fellOffTable,
  };
}

export function createCombatEngine(config: CombatEngineConfig = {}): CombatEngine {
  const seed = Number.isFinite(config.seed) ? (config.seed as number) : DEFAULT_RUN_SEED;
  const rng = createRngStreams(seed);

  const arena: NavArenaInput = config.arena ?? DEFAULT_ARENA;
  const keepCenterX = sanitizeFinite(config.keepCenterX, 0);
  const keepCenterZ = sanitizeFinite(config.keepCenterZ, 0);
  const keepHalfWidth = Math.max(
    0.04,
    sanitizeFinite(config.keepHalfWidth, KEEP_FOOTPRINT_HALF_EXTENT_METERS),
  );
  const keepHalfDepth = Math.max(
    0.04,
    sanitizeFinite(config.keepHalfDepth, KEEP_FOOTPRINT_HALF_EXTENT_METERS),
  );
  const maxConcurrentEnemies = Math.max(
    1,
    Math.floor(sanitizeFinite(config.maxConcurrentEnemies, DEFAULT_MAX_CONCURRENT_ENEMIES)),
  );
  const intermissionDurationSec = Math.max(
    0.1,
    sanitizeFinite(config.intermissionDurationSec, DEFAULT_INTERMISSION_SEC),
  );

  const metaBonuses = computeMetaBonuses(config.metaUpgradeLevels ?? {});
  const unlockedMetaContentIds = new Set<string>(config.unlockedMetaContentIds ?? []);

  const navGrid = createArenaNavGrid({
    width: arena.width,
    depth: arena.depth,
    cellSizeMeters: config.navCellSizeMeters ?? 0.04,
    keepCenterX,
    keepCenterZ,
    keepHalfWidth,
    keepHalfDepth,
  });

  const defenseStore = createDefenseStore({
    arenaWidth: arena.width,
    arenaDepth: arena.depth,
    keepCenterX,
    keepCenterZ,
    keepClearanceRadius: config.keepClearanceRadius,
    wallHpMultiplier: metaBonuses.wallHpMultiplier,
  });

  const spawnPoints = computeSpawnPoints(arena, {
    keepCenterX,
    keepCenterZ,
    seatedMode: config.seatedMode,
    portalCount: config.portalCount,
    climbSamplesPerEdge: config.climbSamplesPerEdge,
  });

  const practiceMode = Boolean(config.practiceMode);
  const PRACTICE_ARCHETYPES: readonly EnemyArchetypeId[] = [
    'goblin_raider',
    'orc_marauder',
    'skeleton_sapper',
    'goblin_raider',
    'orc_marauder',
    'troll_brute',
  ];
  const ALL_PRACTICE_WEAPONS: readonly string[] = [
    'bare_hands',
    'spear',
    'bow_arrow',
    'handgun',
    'machine_gun',
    'sword',
    'battle_axe',
    'shotgun',
    'grenade',
    'dark_magic',
  ];

  const keepMaxHp = BASE_KEEP_MAX_HP + metaBonuses.extraKeepHp;
  let keepHp = keepMaxHp;

  let gold = practiceMode
    ? 9999
    : config.initialStartingGold !== undefined && Number.isFinite(config.initialStartingGold)
      ? Math.max(0, Math.floor(config.initialStartingGold))
      : BASE_STARTING_GOLD + metaBonuses.extraStartingGold;

  let score = 0;
  let kills = 0;
  let dismemberments = 0;
  let metaSoulsEarned = 0;
  let completedWaves = 0;

  const unlockedWeaponIds = new Set<string>(practiceMode ? ALL_PRACTICE_WEAPONS : ['bare_hands']);
  let equippedWeaponId = 'bare_hands';

  let runState: RunState = practiceMode ? 'wave' : 'prep';
  let practiceRespawnTimerSec = 0;
  let practiceSpawnIdx = 0;
  let waveNumber = 1;
  let upcomingPlan: WavePlan = generateWavePlan(1, rng.waves, maxConcurrentEnemies);
  let activePlan: WavePlan | null = null;
  let spawnCursor = 0;
  let waveElapsedSec = 0;
  let phaseTimeRemainingSec =
    config.prepDurationSec !== undefined && Number.isFinite(config.prepDurationSec)
      ? Math.max(0.1, config.prepDurationSec)
      : upcomingPlan.prepDurationSec;

  let accumulatorSec = 0;
  let nextEnemySeq = 1;
  let gameOverEmitted = false;

  const enemies: SimEnemy[] = [];
  const enemyById = new Map<string, SimEnemy>();
  const limbSeverDamageByEnemyId = new Map<string, Record<SeverZone, number>>();
  const pendingEvents: SimEvent[] = [];

  function getLimbSeverDamage(enemyId: string): Record<SeverZone, number> {
    let record = limbSeverDamageByEnemyId.get(enemyId);
    if (!record) {
      record = {
        head: 0,
        left_arm: 0,
        right_arm: 0,
        left_leg: 0,
        right_leg: 0,
        torso_split: 0,
      };
      limbSeverDamageByEnemyId.set(enemyId, record);
    }
    return record;
  }

  // P6 expansion defenses. The trap RNG is a fork so the shared wave/ai/loot streams never shift.
  const trapSystem = createTrapSystem({ store: defenseStore, rng: rng.loot.fork(TRAP_RNG_SALT) });
  const turretSystem = createTurretSystem({ store: defenseStore });
  const trapSpeedById = new Map<string, number>();
  const trapBleedById = new Map<string, number>();
  const holdById = new Map<string, number>();

  function pushEvent(event: SimEvent, localBatch?: SimEvent[]): void {
    pendingEvents.push(event);
    if (localBatch) {
      localBatch.push(event);
    }
  }

  function distToKeepAabb(x: number, z: number): number {
    const dx = Math.max(0, Math.abs(x - keepCenterX) - keepHalfWidth);
    const dz = Math.max(0, Math.abs(z - keepCenterZ) - keepHalfDepth);
    return Math.hypot(dx, dz);
  }

  function syncNavGrid(): void {
    navGrid.setDefenseSegments(defenseStore.toNavSegments());

    for (const enemy of enemies) {
      if (enemy.state !== 'attacking_segment') continue;
      const seg = enemy.targetSegmentId
        ? defenseStore.getSegment(enemy.targetSegmentId)
        : undefined;
      if (!seg || seg.state === 'breached') {
        enemy.state = 'marching';
        enemy.targetSegmentId = null;
        enemy.attackCooldownSec = 0;
        continue;
      }

      // If a nearby breach opened a cheaper route around the wall, redirect immediately.
      const sample = navGrid.sampleDirection(enemy.x, enemy.z);
      if (sample.blockingSegmentId !== enemy.targetSegmentId) {
        enemy.state = 'marching';
        enemy.targetSegmentId = null;
        enemy.attackCooldownSec = 0;
      }
    }
  }

  function triggerGameOver(localBatch?: SimEvent[]): void {
    if (gameOverEmitted) return;
    gameOverEmitted = true;
    runState = 'game_over';

    const endRunBonus = completedWaves * 2 + Math.floor(kills / 3);
    metaSoulsEarned += endRunBonus;

    pushEvent(
      {
        type: 'game_over',
        waveReached: waveNumber,
        score,
        kills,
        dismemberments,
        metaSoulsEarned,
      },
      localBatch,
    );
  }

  function applyKeepDamage(damage: number, sourceEnemyId: string, localBatch?: SimEvent[]): void {
    if (practiceMode || runState === 'game_over' || !Number.isFinite(damage) || damage <= 0) return;

    keepHp = Math.max(0, keepHp - damage);
    pushEvent(
      {
        type: 'keep_damaged',
        damage,
        keepHp,
        keepMaxHp,
        sourceEnemyId,
      },
      localBatch,
    );

    if (keepHp <= 0) {
      triggerGameOver(localBatch);
    }
  }

  function spawnEnemyFromEntry(entry: WaveSpawnEntry, localBatch?: SimEvent[]): void {
    const spec = getEnemySpec(entry.archetype);
    const maxHp = Math.max(1, Math.round(spec.maxHp * entry.hpScale));
    const id = `enemy-${nextEnemySeq}`;
    nextEnemySeq += 1;

    const useClimb = entry.preferredChannel === 'climb' && spawnPoints.climbSplines.length > 0;
    let channel: 'climb' | 'portal' = 'portal';
    let x = 0;
    let y = 0;
    let z = 0;
    let yawRadians = 0;
    let state: EnemyState = 'marching';
    let climbSplineIndex: number | null = null;

    if (useClimb) {
      channel = 'climb';
      const idx = rng.ai.int(0, spawnPoints.climbSplines.length - 1);
      const spline = spawnPoints.climbSplines[idx];
      if (spline) {
        climbSplineIndex = idx;
        state = 'climbing_edge';
        const sample = evaluateClimbSpline(spline, 0);
        x = sample.x;
        y = sample.y;
        z = sample.z;
        yawRadians = sample.yawRadians;
      }
    }

    if (channel === 'portal') {
      const portals = spawnPoints.portals;
      if (portals.length > 0) {
        const portal = portals[rng.ai.int(0, portals.length - 1)];
        if (portal) {
          x = portal.x;
          y = portal.y;
          z = portal.z;
          yawRadians = portal.facingYawRadians;
        }
      }
    }

    const enemy: SimEnemy = {
      id,
      archetype: entry.archetype,
      state,
      x,
      y,
      z,
      yawRadians,
      hp: maxHp,
      maxHp,
      climbSplineIndex,
      climbProgress: 0,
      targetSegmentId: null,
      attackCooldownSec: 0,
      stunnedRemainingSec: 0,
      severedZones: [],
      thrownByPlayer: false,
      hitFlashSec: 0,
    };

    enemies.push(enemy);
    enemyById.set(id, enemy);

    pushEvent(
      {
        type: 'enemy_spawned',
        enemyId: enemy.id,
        archetype: enemy.archetype,
        channel,
        x: enemy.x,
        y: enemy.y,
        z: enemy.z,
      },
      localBatch,
    );
  }

  function applyHitInternal(
    input: SimHitInput,
    localBatch?: SimEvent[],
  ): Omit<ApplyHitResult, 'events'> {
    const enemy = enemyById.get(input.enemyId);
    if (isGameOver() || !enemy || enemy.state === 'dead') {
      return {
        hit: false,
        killed: false,
        newlySevered: [],
        goldAwarded: 0,
        scoreAwarded: 0,
      };
    }

    const rawDamage = Number.isFinite(input.damage) && input.damage > 0 ? input.damage : 0;
    if (rawDamage <= 0) {
      return {
        hit: false,
        killed: false,
        newlySevered: [],
        goldAwarded: 0,
        scoreAwarded: 0,
      };
    }

    const spec = getEnemySpec(enemy.archetype);
    const weapon = getWeaponSpec(input.weaponId);
    const severMultiplier = weapon ? weapon.severMultiplier : 1.0;

    let critMultiplier = 1.0;
    if (input.zone === 'head') {
      critMultiplier =
        weapon && weapon.category === 'bow' ? weapon.headshotCritMultiplier : HEADSHOT_CRIT_DEFAULT;
    } else if (input.isCrit) {
      critMultiplier = HEADSHOT_CRIT_DEFAULT;
    }

    const effectiveDamage = Math.round(rawDamage * critMultiplier * 100) / 100;
    const impulseMag = Math.hypot(input.impulse[0], input.impulse[1], input.impulse[2]);
    const isFirearm =
      input.weaponId === 'handgun' ||
      input.weaponId === 'machine_gun' ||
      input.weaponId === 'shotgun';
    const isLimbZone =
      input.zone === 'left_arm' ||
      input.zone === 'right_arm' ||
      input.zone === 'left_leg' ||
      input.zone === 'right_leg';
    // Firearms hitting only a limb still sever cleanly (full severScore + sever impulse) without
    // flinging the living enemy body across the battlefield.
    const bodyImpulseScale = isFirearm && isLimbZone ? 0.18 : 1;
    const bodyImpulse: readonly [number, number, number] =
      bodyImpulseScale === 1
        ? input.impulse
        : [
            input.impulse[0] * bodyImpulseScale,
            input.impulse[1] * bodyImpulseScale,
            input.impulse[2] * bodyImpulseScale,
          ];
    const bodyImpulseMag = impulseMag * bodyImpulseScale;
    const severScore = effectiveDamage * severMultiplier + impulseMag * 2;

    const limbDamage = getLimbSeverDamage(enemy.id);
    const newlySevered: SeverZone[] = [];
    if (input.zone === 'torso') {
      limbDamage.torso_split += severScore;
      if (
        !enemy.severedZones.includes('torso_split') &&
        enemy.hp - effectiveDamage <= 0 &&
        limbDamage.torso_split >= spec.severThresholds.torso_split
      ) {
        newlySevered.push('torso_split');
      }
    } else {
      const severZone: SeverZone = input.zone;
      limbDamage[severZone] += severScore;
      const fatalHeadshot = severZone === 'head' && enemy.hp - effectiveDamage <= 0;
      if (
        !enemy.severedZones.includes(severZone) &&
        (fatalHeadshot || limbDamage[severZone] >= spec.severThresholds[severZone])
      ) {
        newlySevered.push(severZone);
      }
    }

    const isFatalSever = newlySevered.includes('head') || newlySevered.includes('torso_split');
    enemy.hp = isFatalSever ? 0 : Math.max(0, enemy.hp - effectiveDamage);

    for (const zone of newlySevered) {
      enemy.severedZones.push(zone);
    }
    dismemberments += newlySevered.length;

    pushEvent(
      {
        type: 'enemy_damaged',
        enemyId: enemy.id,
        zone: input.zone,
        damage: effectiveDamage,
        hp: enemy.hp,
        weaponId: input.weaponId,
        x: enemy.x,
        y: enemy.y,
        z: enemy.z,
        impulse: bodyImpulse,
      },
      localBatch,
    );

    for (const zone of newlySevered) {
      pushEvent(
        {
          type: 'enemy_dismembered',
          enemyId: enemy.id,
          zone,
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          impulse: input.impulse,
        },
        localBatch,
      );
    }

    let killed = false;
    let goldAwarded = 0;
    let scoreAwarded = 0;

    if (enemy.hp <= 0) {
      killed = true;
      enemy.state = 'dead';
      enemy.targetSegmentId = null;
      enemy.climbSplineIndex = null;

      const headshotBonus = input.zone === 'head' ? 2 : 0;
      const dismemberBonus = enemy.severedZones.length * 2;
      const throwBonus = input.fromPlayerThrow ? 3 : 0;
      goldAwarded = spec.goldReward + headshotBonus + dismemberBonus + throwBonus;
      if (input.goldRewardMultiplier !== undefined && input.goldRewardMultiplier >= 0) {
        goldAwarded = Math.floor(goldAwarded * input.goldRewardMultiplier);
      }
      scoreAwarded =
        spec.scoreValue +
        (input.zone === 'head' ? 50 : 0) +
        enemy.severedZones.length * 25 +
        (input.fromPlayerThrow ? 40 : 0);

      const metaSoulsAwarded = enemy.archetype === 'troll_brute' ? spec.metaSoulReward : 0;

      gold += goldAwarded;
      score += scoreAwarded;
      kills += 1;
      metaSoulsEarned += metaSoulsAwarded;

      pushEvent(
        {
          type: 'enemy_killed',
          enemyId: enemy.id,
          archetype: enemy.archetype,
          weaponId: input.weaponId,
          goldAwarded,
          scoreAwarded,
          metaSoulsAwarded,
          severedZones: [...enemy.severedZones],
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          impulse: bodyImpulse,
        },
        localBatch,
      );
    } else {
      enemy.hitFlashSec = 0.15;
      if (bodyImpulseMag >= STUN_IMPULSE_THRESHOLD && enemy.state !== 'grabbed') {
        enemy.state = 'ragdoll_stunned';
        enemy.stunnedRemainingSec = Math.max(enemy.stunnedRemainingSec, 0.75);
      }
    }

    return {
      hit: true,
      killed,
      newlySevered,
      goldAwarded,
      scoreAwarded,
    };
  }

  function detonateSapper(
    sapper: SimEnemy,
    playerThrown: boolean,
    primarySegmentId: string | null,
    localBatch?: SimEvent[],
  ): void {
    if (sapper.state === 'dead') return;
    const sapperSpec = getEnemySpec('skeleton_sapper');
    const blast = sapperSpec.sapperBlast;
    if (!blast) return;

    sapper.hp = 0;
    sapper.state = 'dead';
    sapper.targetSegmentId = null;
    sapper.climbSplineIndex = null;

    const damagedSegmentIds: string[] = [];
    const damagedEnemyIds: string[] = [];
    const pendingDefenseEvents: DefenseEvent[] = [];
    let navDirty = false;

    if (!playerThrown) {
      const radiusSq = blast.radiusMeters * blast.radiusMeters;
      for (const seg of defenseStore.getAllSegments()) {
        if (seg.state === 'breached') continue;
        const distSq = pointToSegmentDistSq(
          sapper.x,
          sapper.z,
          seg.startX,
          seg.startZ,
          seg.endX,
          seg.endZ,
        );
        if (seg.id !== primarySegmentId && distSq > radiusSq) continue;

        const segSpec = getDefenseSpec(seg.defenseId);
        const mult = segSpec && segSpec.category === 'wall' ? segSpec.sapperDamageMultiplier : 1.0;
        const dmg = blast.wallDamage * mult;
        const dmgRes = defenseStore.damageSegment(seg.id, dmg, sapper.id);
        if (dmgRes.events.length > 0) {
          damagedSegmentIds.push(seg.id);
          pendingDefenseEvents.push(...dmgRes.events);
          if (dmgRes.navDirty) navDirty = true;
        }
      }

      pushEvent(
        {
          type: 'sapper_exploded',
          enemyId: sapper.id,
          x: sapper.x,
          y: sapper.y,
          z: sapper.z,
          radiusMeters: blast.radiusMeters,
          damagedSegmentIds,
          damagedEnemyIds,
          playerThrown: false,
        },
        localBatch,
      );

      for (const event of pendingDefenseEvents) {
        pushEvent({ type: 'defense_event', event }, localBatch);
      }

      pushEvent(
        {
          type: 'enemy_killed',
          enemyId: sapper.id,
          archetype: sapper.archetype,
          weaponId: 'self_destruct',
          goldAwarded: 0,
          scoreAwarded: 0,
          metaSoulsAwarded: 0,
          severedZones: [...sapper.severedZones],
          x: sapper.x,
          y: sapper.y,
          z: sapper.z,
          impulse: [0, 3, 0],
        },
        localBatch,
      );

      if (navDirty) {
        syncNavGrid();
      }
      return;
    }

    // Player-thrown Sapper detonates against enemy clusters and awards player kill credit.
    const targets: Array<{ readonly enemy: SimEnemy; readonly dx: number; readonly dz: number }> =
      [];
    for (const other of enemies) {
      if (other.id === sapper.id || other.state === 'dead') continue;
      const otherSpec = getEnemySpec(other.archetype);
      const dx = other.x - sapper.x;
      const dz = other.z - sapper.z;
      const effectiveRadius = blast.radiusMeters + otherSpec.colliderRadiusMeters;
      if (dx * dx + dz * dz <= effectiveRadius * effectiveRadius) {
        damagedEnemyIds.push(other.id);
        targets.push({ enemy: other, dx, dz });
      }
    }

    pushEvent(
      {
        type: 'sapper_exploded',
        enemyId: sapper.id,
        x: sapper.x,
        y: sapper.y,
        z: sapper.z,
        radiusMeters: blast.radiusMeters,
        damagedSegmentIds,
        damagedEnemyIds,
        playerThrown: true,
      },
      localBatch,
    );

    const sapperGold = sapperSpec.goldReward + 3;
    const sapperScore = sapperSpec.scoreValue + 40;
    gold += sapperGold;
    score += sapperScore;
    kills += 1;

    pushEvent(
      {
        type: 'enemy_killed',
        enemyId: sapper.id,
        archetype: sapper.archetype,
        weaponId: 'sapper_blast',
        goldAwarded: sapperGold,
        scoreAwarded: sapperScore,
        metaSoulsAwarded: 0,
        severedZones: [...sapper.severedZones],
        x: sapper.x,
        y: sapper.y,
        z: sapper.z,
        impulse: [0, 4, 0],
      },
      localBatch,
    );

    for (const target of targets) {
      const dist = Math.hypot(target.dx, target.dz);
      const nx = dist > 1e-6 ? target.dx / dist : 1;
      const nz = dist > 1e-6 ? target.dz / dist : 0;
      applyHitInternal(
        {
          enemyId: target.enemy.id,
          zone: 'torso',
          damage: blast.enemyDamage,
          impulse: [nx * 8, 2.5, nz * 8],
          weaponId: 'sapper_blast',
          fromPlayerThrow: true,
        },
        localBatch,
      );
    }
  }

  function beginNextWave(early: boolean, localBatch?: SimEvent[]): StartWaveResult {
    if (runState !== 'prep' && runState !== 'intermission') {
      return {
        ok: false,
        waveNumber,
        earlyBonusGold: 0,
        events: [],
        reason: `Cannot start wave in state ${runState}`,
      };
    }

    if (runState === 'intermission') {
      waveNumber += 1;
    }

    // Drop dead enemy records from prior wave so lookup stays bounded.
    for (const [id, e] of enemyById) {
      if (e.state === 'dead') enemyById.delete(id);
    }
    for (let i = enemies.length - 1; i >= 0; i -= 1) {
      const e = enemies[i];
      if (!e || e.state === 'dead') {
        enemies.splice(i, 1);
      }
    }

    const plan =
      upcomingPlan.waveNumber === waveNumber
        ? upcomingPlan
        : generateWavePlan(waveNumber, rng.waves, maxConcurrentEnemies);

    const earlyBonusGold = early && phaseTimeRemainingSec > 0 ? plan.earlyStartBonusGold : 0;
    gold += earlyBonusGold;

    activePlan = plan;
    spawnCursor = 0;
    waveElapsedSec = 0;
    phaseTimeRemainingSec = 0;
    runState = 'wave';

    const batch = localBatch ?? [];
    pushEvent(
      {
        type: 'wave_started',
        waveNumber,
        isBossWave: plan.isBossWave,
        earlyBonusGold,
      },
      batch,
    );

    return {
      ok: true,
      waveNumber,
      earlyBonusGold,
      events: batch,
    };
  }

  function stepEnemy(enemy: SimEnemy, dt: number): void {
    if (enemy.state === 'dead') return;
    if (enemy.hitFlashSec > 0) {
      enemy.hitFlashSec = Math.max(0, enemy.hitFlashSec - dt);
    }

    const spec = getEnemySpec(enemy.archetype);

    const hold = holdById.get(enemy.id);
    if (hold !== undefined) {
      if (enemy.state === 'grabbed' || enemy.state === 'ragdoll_stunned') {
        holdById.delete(enemy.id);
      } else if (hold > dt) {
        holdById.set(enemy.id, hold - dt);
        return;
      } else {
        holdById.delete(enemy.id);
      }
    }

    switch (enemy.state) {
      case 'spawning': {
        enemy.state = 'marching';
        break;
      }
      case 'climbing_edge': {
        const spline =
          enemy.climbSplineIndex !== null
            ? spawnPoints.climbSplines[enemy.climbSplineIndex]
            : undefined;
        if (!spline) {
          enemy.climbSplineIndex = null;
          enemy.y = 0;
          enemy.state = 'marching';
          break;
        }
        enemy.climbProgress = Math.min(1, enemy.climbProgress + dt / spline.durationSec);
        const pose = evaluateClimbSpline(spline, enemy.climbProgress);
        enemy.x = pose.x;
        enemy.y = pose.y;
        enemy.z = pose.z;
        enemy.yawRadians = pose.yawRadians;
        if (enemy.climbProgress >= 1) {
          enemy.climbSplineIndex = null;
          enemy.y = 0;
          enemy.state = 'marching';
        }
        break;
      }
      case 'marching': {
        const sample = navGrid.sampleDirection(enemy.x, enemy.z);
        const keepDist = distToKeepAabb(enemy.x, enemy.z);
        if (
          sample.inGoal ||
          (sample.blockingSegmentId === null && keepDist <= spec.attackRangeMeters * 0.5)
        ) {
          enemy.state = 'attacking_keep';
          enemy.targetSegmentId = null;
          enemy.attackCooldownSec = 0;
          enemy.yawRadians = normalizeZero(
            Math.atan2(keepCenterX - enemy.x, keepCenterZ - enemy.z),
          );
          break;
        }

        if (sample.blockingSegmentId !== null) {
          const seg = defenseStore.getSegment(sample.blockingSegmentId);
          if (seg && seg.state !== 'breached') {
            const centerDist = Math.sqrt(
              pointToSegmentDistSq(enemy.x, enemy.z, seg.startX, seg.startZ, seg.endX, seg.endZ),
            );
            const surfaceDist = Math.max(0, centerDist - seg.thicknessMeters * 0.5);
            if (surfaceDist <= spec.attackRangeMeters) {
              if (enemy.archetype === 'skeleton_sapper') {
                detonateSapper(enemy, false, seg.id);
              } else {
                enemy.state = 'attacking_segment';
                enemy.targetSegmentId = seg.id;
                enemy.attackCooldownSec = 0;
                enemy.yawRadians = normalizeZero(
                  Math.atan2(seg.centerX - enemy.x, seg.centerZ - enemy.z),
                );
              }
              break;
            }
          }
        }

        const dirLen = Math.hypot(sample.dirX, sample.dirZ);
        if (dirLen > 1e-6) {
          const ux = sample.dirX / dirLen;
          const uz = sample.dirZ / dirLen;
          const lostLegs =
            (enemy.severedZones.includes('left_leg') ? 1 : 0) +
            (enemy.severedZones.includes('right_leg') ? 1 : 0);
          const speedMult =
            (lostLegs === 0 ? 1 : lostLegs === 1 ? 0.5 : 0.2) * (trapSpeedById.get(enemy.id) ?? 1);
          enemy.x += ux * spec.moveSpeedMps * speedMult * dt;
          enemy.z += uz * spec.moveSpeedMps * speedMult * dt;
          enemy.yawRadians = normalizeZero(Math.atan2(ux, uz));
        } else if (sample.blockingSegmentId !== null) {
          const seg = defenseStore.getSegment(sample.blockingSegmentId);
          if (seg && seg.state !== 'breached') {
            if (enemy.archetype === 'skeleton_sapper') {
              detonateSapper(enemy, false, seg.id);
            } else {
              enemy.state = 'attacking_segment';
              enemy.targetSegmentId = seg.id;
              enemy.attackCooldownSec = 0;
            }
          }
        }
        break;
      }
      case 'attacking_segment': {
        const seg = enemy.targetSegmentId
          ? defenseStore.getSegment(enemy.targetSegmentId)
          : undefined;
        if (!seg || seg.state === 'breached') {
          enemy.state = 'marching';
          enemy.targetSegmentId = null;
          enemy.attackCooldownSec = 0;
          break;
        }
        if (enemy.archetype === 'skeleton_sapper') {
          detonateSapper(enemy, false, seg.id);
          break;
        }
        enemy.yawRadians = normalizeZero(Math.atan2(seg.centerX - enemy.x, seg.centerZ - enemy.z));
        enemy.attackCooldownSec -= dt;
        while (enemy.attackCooldownSec <= 0) {
          enemy.attackCooldownSec += spec.attackIntervalSec;
          const swingDmg = computeStructureDamage(
            seg.defenseId,
            spec.wallDps * spec.attackIntervalSec,
            { kind: 'enemy_melee', archetype: enemy.archetype },
          );
          const res = defenseStore.damageSegment(seg.id, swingDmg, enemy.id);
          for (const event of res.events) {
            pushEvent({ type: 'defense_event', event });
          }
          if (res.navDirty) {
            syncNavGrid();
            break;
          }
        }
        break;
      }
      case 'attacking_keep': {
        enemy.yawRadians = normalizeZero(Math.atan2(keepCenterX - enemy.x, keepCenterZ - enemy.z));
        enemy.attackCooldownSec -= dt;
        while (enemy.attackCooldownSec <= 0 && runState !== 'game_over') {
          enemy.attackCooldownSec += spec.attackIntervalSec;
          const swingDmg = spec.keepDps * spec.attackIntervalSec;
          applyKeepDamage(swingDmg, enemy.id);
        }
        break;
      }
      case 'grabbed': {
        break;
      }
      case 'ragdoll_stunned': {
        enemy.stunnedRemainingSec -= dt;
        if (enemy.stunnedRemainingSec <= 0) {
          enemy.state = 'marching';
          enemy.y = 0;
          enemy.thrownByPlayer = false;
          enemy.targetSegmentId = null;
          enemy.attackCooldownSec = 0;
        }
        break;
      }
    }
  }

  function severZoneDirect(enemy: SimEnemy, zone: SeverZone): void {
    if (enemy.state === 'dead' || enemy.severedZones.includes(zone)) return;
    enemy.severedZones.push(zone);
    dismemberments += 1;
    pushEvent({
      type: 'enemy_dismembered',
      enemyId: enemy.id,
      zone,
      x: enemy.x,
      y: enemy.y,
      z: enemy.z,
      impulse: [0, 0.6, 0],
    });
  }

  function stepExpansionDefenses(dt: number): void {
    trapSpeedById.clear();
    let hasTraps = false;
    let hasTurrets = false;
    for (const seg of defenseStore.getAllSegments()) {
      const category = getDefenseSpec(seg.defenseId)?.category;
      if (category === 'trap') hasTraps = true;
      else if (category === 'turret') hasTurrets = true;
    }
    if (!hasTraps && !hasTurrets) return;

    let navDirty = false;
    if (hasTraps) {
      const res = trapSystem.step(enemies, dt);
      for (const ev of res.events) {
        if (ev.type === 'defense_event') {
          pushEvent({ type: 'defense_event', event: ev.event });
          if (ev.event.type === 'segment_breached') navDirty = true;
        } else if (ev.type === 'trap_triggered') {
          const seg = defenseStore.getSegment(ev.segmentId);
          pushEvent({
            type: 'trap_triggered',
            segmentId: ev.segmentId,
            defenseId: seg?.defenseId ?? 'spike_trap',
            enemyId: ev.enemyId,
            chargesRemaining: ev.chargesRemaining,
            x: seg?.centerX ?? 0,
            z: seg?.centerZ ?? 0,
          });
        }
      }
      for (const effect of res.effects) {
        const enemy = enemyById.get(effect.enemyId);
        if (!enemy || enemy.state === 'dead') continue;
        if (effect.speedMultiplier < 1) trapSpeedById.set(enemy.id, effect.speedMultiplier);
        for (const zone of effect.severedZones) severZoneDirect(enemy, zone);
        if (effect.bleedDamage > 0) {
          const pending = (trapBleedById.get(enemy.id) ?? 0) + effect.bleedDamage;
          if (pending >= TRAP_BLEED_CHUNK_HP || pending >= enemy.hp) {
            trapBleedById.delete(enemy.id);
            applyHitInternal({
              enemyId: enemy.id,
              zone: 'left_leg',
              damage: pending,
              impulse: [0, 0, 0],
              weaponId: 'spike_trap',
            });
          } else {
            trapBleedById.set(enemy.id, pending);
          }
        }
      }
    }

    if (hasTurrets) {
      const views: ExpansionEnemyView[] = [];
      for (const enemy of enemies) {
        if (enemy.state === 'dead') continue;
        views.push({
          id: enemy.id,
          archetype: enemy.archetype,
          state: enemy.state,
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          hp: enemy.hp,
          severedZones: enemy.severedZones,
        });
      }
      for (const ev of turretSystem.step(views, dt)) {
        if (ev.type === 'turret_fired') {
          const target = enemyById.get(ev.targetEnemyId);
          pushEvent({
            type: 'turret_fired',
            turretSegmentId: ev.turretSegmentId,
            targetEnemyId: ev.targetEnemyId,
            x: ev.x,
            z: ev.z,
            targetX: target?.x ?? ev.x,
            targetZ: target?.z ?? ev.z,
            yawRadians: ev.yawRadians,
          });
        } else if (ev.type === 'turret_projectile_hit') {
          const target = enemyById.get(ev.enemyId);
          const projectile = turretSystem.getProjectiles()[ev.projectileId];
          if (!target) continue;
          const dx = target.x - (projectile?.x ?? 0);
          const dz = target.z - (projectile?.z ?? 0);
          const len = Math.hypot(dx, dz) || 1;
          applyHitInternal({
            enemyId: ev.enemyId,
            zone: 'torso',
            damage: ev.damage,
            impulse: [(dx / len) * 2.2, 0.8, (dz / len) * 2.2],
            weaponId: TURRET_WEAPON_ID,
            goldRewardMultiplier: TURRET_GOLD_MULTIPLIER,
          });
        }
      }
    }
    if (navDirty) syncNavGrid();
  }

  function damageDefenseSegment(
    segmentId: string,
    rawDamage: number,
    source: StructureDamageSource,
  ): readonly SimEvent[] {
    const seg = defenseStore.getSegment(segmentId);
    if (!seg || isGameOver()) return [];
    const damage = computeStructureDamage(seg.defenseId, rawDamage, source);
    const res = defenseStore.damageSegment(segmentId, damage);
    const batch: SimEvent[] = [];
    for (const event of res.events) pushEvent({ type: 'defense_event', event }, batch);
    if (res.navDirty) syncNavGrid();
    return batch;
  }

  function holdEnemy(enemyId: string, seconds: number): boolean {
    const enemy = enemyById.get(enemyId);
    if (!enemy || enemy.state === 'dead' || !(seconds > 0)) return false;
    holdById.set(enemyId, Math.max(holdById.get(enemyId) ?? 0, seconds));
    return true;
  }

  function isGameOver(): boolean {
    return runState === 'game_over';
  }

  function countLiveEnemies(): number {
    let count = 0;
    for (const enemy of enemies) {
      if (enemy.state !== 'dead') count += 1;
    }
    return count;
  }

  function spawnPracticeDummy(): void {
    const archetype: EnemyArchetypeId =
      PRACTICE_ARCHETYPES[practiceSpawnIdx % PRACTICE_ARCHETYPES.length] ?? 'goblin_raider';
    const angle =
      (practiceSpawnIdx % PRACTICE_ARCHETYPES.length) *
        ((Math.PI * 2) / PRACTICE_ARCHETYPES.length) +
      0.35;
    practiceSpawnIdx += 1;
    const spec = getEnemySpec(archetype);
    const radiusX = Math.min(arena.width * 0.38, 0.46);
    const radiusZ = Math.min(arena.depth * 0.36, 0.36);
    const x = keepCenterX + Math.cos(angle) * radiusX;
    const z = keepCenterZ + Math.sin(angle) * radiusZ;
    const yawRadians = Math.atan2(keepCenterX - x, keepCenterZ - z);
    const id = `practice-${nextEnemySeq}`;
    nextEnemySeq += 1;
    const enemy: SimEnemy = {
      id,
      archetype,
      state: 'marching',
      x,
      y: 0,
      z,
      yawRadians,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      climbSplineIndex: null,
      climbProgress: 1,
      targetSegmentId: null,
      attackCooldownSec: 0,
      stunnedRemainingSec: 0,
      severedZones: [],
      thrownByPlayer: false,
      hitFlashSec: 0,
    };
    enemies.push(enemy);
    enemyById.set(id, enemy);
    pushEvent({
      type: 'enemy_spawned',
      enemyId: id,
      archetype,
      channel: 'portal',
      x,
      y: 0,
      z,
    });
  }

  function fixedTick(dt: number): void {
    if (isGameOver()) return;

    if (practiceMode) {
      if (gold < 9999) gold = 9999;
      waveElapsedSec += dt;
      const liveCount = countLiveEnemies();
      if (liveCount < PRACTICE_ARCHETYPES.length) {
        practiceRespawnTimerSec -= dt;
        if (practiceRespawnTimerSec <= 0) {
          spawnPracticeDummy();
          practiceRespawnTimerSec = liveCount + 1 < PRACTICE_ARCHETYPES.length ? 0.15 : 1.2;
        }
      }
      stepExpansionDefenses(dt);
      for (let i = 0; i < enemies.length; i += 1) {
        const enemy = enemies[i];
        if (!enemy || enemy.state === 'dead') continue;
        stepEnemy(enemy, dt);
      }
      for (let i = enemies.length - 1; i >= 0; i -= 1) {
        const e = enemies[i];
        if (e && e.state === 'dead') {
          enemies.splice(i, 1);
        }
      }
      return;
    }

    if (runState === 'prep' || runState === 'intermission') {
      phaseTimeRemainingSec = Math.max(0, phaseTimeRemainingSec - dt);
      if (phaseTimeRemainingSec <= 0) {
        beginNextWave(false);
      }
      return;
    }

    if (runState === 'wave' && activePlan) {
      waveElapsedSec += dt;

      let liveCount = countLiveEnemies();
      while (spawnCursor < activePlan.entries.length && liveCount < activePlan.maxConcurrent) {
        const entry = activePlan.entries[spawnCursor];
        if (!entry || entry.delaySec > waveElapsedSec + 1e-9) break;
        spawnEnemyFromEntry(entry);
        spawnCursor += 1;
        liveCount += 1;
      }

      stepExpansionDefenses(dt);

      for (let i = 0; i < enemies.length; i += 1) {
        if (isGameOver()) break;
        const enemy = enemies[i];
        if (!enemy || enemy.state === 'dead') continue;
        stepEnemy(enemy, dt);
      }

      if (isGameOver()) return;

      // Compact dead enemies from active list at tick end while keeping lookup until next wave.
      for (let i = enemies.length - 1; i >= 0; i -= 1) {
        const e = enemies[i];
        if (e && e.state === 'dead') {
          enemies.splice(i, 1);
        }
      }

      if (spawnCursor >= activePlan.entries.length && enemies.length === 0) {
        completedWaves += 1;
        const milestoneMetaSouls = activePlan.milestoneMetaSouls;
        metaSoulsEarned += milestoneMetaSouls;

        pushEvent({
          type: 'wave_completed',
          waveNumber,
          milestoneMetaSouls,
        });

        runState = 'intermission';
        activePlan = null;
        upcomingPlan = generateWavePlan(waveNumber + 1, rng.waves, maxConcurrentEnemies);
        phaseTimeRemainingSec = intermissionDurationSec;
      }
    }
  }

  function flushEvents(): readonly SimEvent[] {
    if (pendingEvents.length === 0) return [];
    return pendingEvents.splice(0, pendingEvents.length);
  }

  function step(dt: number): readonly SimEvent[] {
    if (!isGameOver() && Number.isFinite(dt) && dt > 0) {
      accumulatorSec += dt;
      while (accumulatorSec >= FIXED_DT - STEP_EPSILON) {
        accumulatorSec = Math.max(0, accumulatorSec - FIXED_DT);
        fixedTick(FIXED_DT);
        if (isGameOver()) {
          accumulatorSec = 0;
          break;
        }
      }
    }
    return flushEvents();
  }

  function getSnapshot(): SimSnapshot {
    const activePlanOrUpcoming = activePlan ?? upcomingPlan;
    const totalEnemiesInWave = activePlan ? activePlan.entries.length : 0;
    const remainingToSpawn = activePlan ? Math.max(0, activePlan.entries.length - spawnCursor) : 0;

    return {
      runState,
      waveNumber,
      isBossWave: activePlanOrUpcoming.isBossWave,
      phaseTimeRemainingSec,
      waveElapsedSec,
      keepHp,
      keepMaxHp,
      gold,
      score,
      kills,
      dismemberments,
      metaSoulsEarned,
      activeEnemies: enemies.filter((e) => e.state !== 'dead').map(cloneEnemy),
      totalEnemiesInWave,
      remainingToSpawn,
      defenses: defenseStore.getAllSegments().map((s) => ({ ...s })),
      unlockedWeapons: [...unlockedWeaponIds],
      equippedWeaponId,
      navRevision: navGrid.revision,
      climbSplines: spawnPoints.climbSplines,
      portals: spawnPoints.portals,
      practiceMode,
    };
  }

  function getEnemy(enemyId: string): SimEnemy | undefined {
    const enemy = enemyById.get(enemyId);
    return enemy ? cloneEnemy(enemy) : undefined;
  }

  function setEnemyPose(
    enemyId: string,
    x: number,
    y: number,
    z: number,
    yawRadians?: number,
  ): boolean {
    const enemy = enemyById.get(enemyId);
    if (!enemy || enemy.state === 'dead') return false;
    if (Number.isFinite(x)) enemy.x = x;
    if (Number.isFinite(y)) enemy.y = y;
    if (Number.isFinite(z)) enemy.z = z;
    if (yawRadians !== undefined && Number.isFinite(yawRadians)) {
      enemy.yawRadians = yawRadians;
    }
    return true;
  }

  function canOneHandGrab(enemyId: string): boolean {
    const enemy = enemyById.get(enemyId);
    if (!enemy || enemy.state === 'dead') return false;
    if (enemy.state === 'ragdoll_stunned') return true;
    const spec = getEnemySpec(enemy.archetype);
    return enemy.hp / enemy.maxHp <= spec.maxOneHandGrabHpRatio + 1e-9;
  }

  function setEnemyGrabbed(
    enemyId: string,
    grabbed: boolean,
  ): { readonly ok: boolean; readonly reason?: string } {
    if (isGameOver()) {
      return { ok: false, reason: 'Run is over' };
    }
    const enemy = enemyById.get(enemyId);
    if (!enemy || enemy.state === 'dead') {
      return { ok: false, reason: 'Enemy not found or dead' };
    }
    if (grabbed) {
      if (!canOneHandGrab(enemyId)) {
        return {
          ok: false,
          reason: `${enemy.archetype} resists one-hand grab above HP ratio threshold`,
        };
      }
      enemy.state = 'grabbed';
      enemy.targetSegmentId = null;
      enemy.climbSplineIndex = null;
      enemy.thrownByPlayer = false;
      return { ok: true };
    }

    if (enemy.state === 'grabbed') {
      enemy.state = 'ragdoll_stunned';
      enemy.stunnedRemainingSec = 0.6;
    }
    return { ok: true };
  }

  function releaseEnemyThrow(
    enemyId: string,
    vx: number,
    vy: number,
    vz: number,
  ): { readonly ok: boolean; readonly reason?: string } {
    if (isGameOver()) {
      return { ok: false, reason: 'Run is over' };
    }
    const enemy = enemyById.get(enemyId);
    if (!enemy || enemy.state === 'dead') {
      return { ok: false, reason: 'Enemy not found or dead' };
    }
    if (enemy.state !== 'grabbed') {
      return { ok: false, reason: 'Enemy must be grabbed before throwing' };
    }
    const speed = Math.hypot(
      Number.isFinite(vx) ? vx : 0,
      Number.isFinite(vy) ? vy : 0,
      Number.isFinite(vz) ? vz : 0,
    );
    enemy.state = 'ragdoll_stunned';
    enemy.thrownByPlayer = true;
    enemy.targetSegmentId = null;
    enemy.climbSplineIndex = null;
    enemy.stunnedRemainingSec = Math.max(0.9, Math.min(2.2, 0.8 + speed * 0.15));
    return { ok: true };
  }

  function reportThrowImpact(
    enemyId: string,
    impactPos: (Vec3 & { readonly fellOffTable?: boolean }) | readonly [number, number, number],
    impactSpeed: number,
    impactOptions: ThrowImpactOptions = {},
  ): ThrowImpactResult {
    if (isGameOver()) {
      return { ok: false, fellOffTable: false, sapperDetonated: false, events: [] };
    }
    const enemy = enemyById.get(enemyId);
    if (!enemy || enemy.state === 'dead') {
      return { ok: false, fellOffTable: false, sapperDetonated: false, events: [] };
    }

    const coords = resolveImpactCoords(impactPos);
    enemy.x = coords.x;
    enemy.y = coords.y;
    enemy.z = coords.z;

    const safeSpeed = Number.isFinite(impactSpeed) ? Math.max(0, impactSpeed) : 0;
    const fellOffTable =
      impactOptions.fellOffTable === true ||
      coords.posFellOff === true ||
      (arena.elevated && coords.y <= -0.15);

    const localBatch: SimEvent[] = [];

    if (fellOffTable) {
      const spec = getEnemySpec(enemy.archetype);
      const edgeBonus = Math.max(EDGE_THROW_MIN_BONUS_GOLD, Math.round(spec.goldReward * 0.5));
      enemy.hp = 0;
      enemy.state = 'dead';
      enemy.targetSegmentId = null;
      enemy.climbSplineIndex = null;

      const goldAwarded = spec.goldReward + edgeBonus;
      const scoreAwarded = spec.scoreValue + 50;
      const metaSoulsAwarded = enemy.archetype === 'troll_brute' ? spec.metaSoulReward : 0;

      gold += goldAwarded;
      score += scoreAwarded;
      kills += 1;
      metaSoulsEarned += metaSoulsAwarded;

      const fallImpulse: readonly [number, number, number] = [0, -Math.max(4, safeSpeed), 0];
      pushEvent(
        {
          type: 'enemy_damaged',
          enemyId: enemy.id,
          zone: 'torso',
          damage: enemy.maxHp,
          hp: 0,
          weaponId: 'edge_throw',
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          impulse: fallImpulse,
        },
        localBatch,
      );
      pushEvent(
        {
          type: 'enemy_killed',
          enemyId: enemy.id,
          archetype: enemy.archetype,
          weaponId: 'edge_throw',
          goldAwarded,
          scoreAwarded,
          metaSoulsAwarded,
          severedZones: [...enemy.severedZones],
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          impulse: fallImpulse,
        },
        localBatch,
      );

      return { ok: true, fellOffTable: true, sapperDetonated: false, events: localBatch };
    }

    if (enemy.archetype === 'skeleton_sapper' && enemy.thrownByPlayer) {
      const sapperSpec = getEnemySpec('skeleton_sapper');
      const radius = sapperSpec.sapperBlast?.radiusMeters ?? 0.28;
      const hasNearbyEnemies = enemies.some((other) => {
        if (other.id === enemy.id || other.state === 'dead') return false;
        const otherSpec = getEnemySpec(other.archetype);
        const effR = radius + otherSpec.colliderRadiusMeters;
        const dx = other.x - enemy.x;
        const dz = other.z - enemy.z;
        return dx * dx + dz * dz <= effR * effR;
      });
      if (hasNearbyEnemies || safeSpeed >= 1.2) {
        detonateSapper(enemy, true, null, localBatch);
        return { ok: true, fellOffTable: false, sapperDetonated: true, events: localBatch };
      }
    }

    // Bowling knockback + wall/surface throw damage for high-speed impacts.
    if (safeSpeed >= 1.5) {
      const spec = getEnemySpec(enemy.archetype);
      const bowlingTargets: SimEnemy[] = [];
      for (const other of enemies) {
        if (other.id === enemy.id || other.state === 'dead') continue;
        if (impactOptions.hitEnemyId === other.id) {
          bowlingTargets.push(other);
          continue;
        }
        const otherSpec = getEnemySpec(other.archetype);
        const collisionRadius = spec.colliderRadiusMeters + otherSpec.colliderRadiusMeters + 0.06;
        const dx = other.x - enemy.x;
        const dz = other.z - enemy.z;
        if (dx * dx + dz * dz <= collisionRadius * collisionRadius) {
          bowlingTargets.push(other);
        }
      }

      const bowlingDamage = Math.round(safeSpeed * 8);
      for (const other of bowlingTargets) {
        const dx = other.x - enemy.x;
        const dz = other.z - enemy.z;
        const dist = Math.hypot(dx, dz);
        const nx = dist > 1e-6 ? dx / dist : 1;
        const nz = dist > 1e-6 ? dz / dist : 0;
        applyHitInternal(
          {
            enemyId: other.id,
            zone: 'torso',
            damage: bowlingDamage,
            impulse: [nx * safeSpeed, 1.5, nz * safeSpeed],
            weaponId: 'bare_hands',
            fromPlayerThrow: true,
          },
          localBatch,
        );
      }

      const selfDamage = Math.round(Math.max(10, safeSpeed * 12));
      applyHitInternal(
        {
          enemyId: enemy.id,
          zone: 'torso',
          damage: selfDamage,
          impulse: [0, safeSpeed, 0],
          weaponId: 'bare_hands',
          fromPlayerThrow: true,
        },
        localBatch,
      );
    }

    return { ok: true, fellOffTable: false, sapperDetonated: false, events: localBatch };
  }

  function applyHit(input: SimHitInput): ApplyHitResult {
    const localBatch: SimEvent[] = [];
    const res = applyHitInternal(input, localBatch);
    return {
      ...res,
      events: localBatch,
    };
  }

  function repairKeep(): RepairKeepResult {
    return { ok: false, reason: 'Keep cannot be repaired mid-run' };
  }

  function purchaseWeapon(weaponId: string): PurchaseWeaponResult {
    if (runState === 'game_over') {
      return { ok: false, goldSpent: 0, events: [], reason: 'Run is over' };
    }
    const spec = getWeaponSpec(weaponId);
    if (!spec) {
      return { ok: false, goldSpent: 0, events: [], reason: `Unknown weapon: ${weaponId}` };
    }
    if (!spec.metaUnlockedByDefault && !unlockedMetaContentIds.has(weaponId)) {
      return { ok: false, goldSpent: 0, events: [], reason: 'Weapon requires meta unlock' };
    }
    if (unlockedWeaponIds.has(weaponId)) {
      return { ok: false, goldSpent: 0, events: [], reason: 'Weapon already unlocked' };
    }
    if (gold < spec.goldCost) {
      return { ok: false, goldSpent: 0, events: [], reason: 'Insufficient gold' };
    }

    gold -= spec.goldCost;
    unlockedWeaponIds.add(weaponId);
    equippedWeaponId = weaponId;

    const localBatch: SimEvent[] = [];
    pushEvent(
      {
        type: 'weapon_unlocked',
        weaponId,
        goldSpent: spec.goldCost,
      },
      localBatch,
    );

    return {
      ok: true,
      goldSpent: spec.goldCost,
      events: localBatch,
    };
  }

  function equipWeapon(weaponId: string): { readonly ok: boolean; readonly reason?: string } {
    if (!unlockedWeaponIds.has(weaponId)) {
      return { ok: false, reason: 'Weapon is not unlocked' };
    }
    equippedWeaponId = weaponId;
    return { ok: true };
  }

  function placeDefensePolyline(
    defenseId: DefenseId | string,
    points: readonly Vec2XZ[],
  ): PlaceDefenseResult {
    if (runState === 'game_over') {
      return {
        ok: false,
        placedSegments: [],
        goldCost: 0,
        events: [],
        reason: 'Run is over',
      };
    }

    const spec = getDefenseSpec(defenseId);
    if (!spec) {
      return {
        ok: false,
        placedSegments: [],
        goldCost: 0,
        events: [],
        reason: `Unknown defenseId: ${defenseId}`,
      };
    }
    if (!spec.metaUnlockedByDefault && !unlockedMetaContentIds.has(defenseId)) {
      return {
        ok: false,
        placedSegments: [],
        goldCost: 0,
        events: [],
        reason: 'Defense requires meta unlock',
      };
    }

    const res = defenseStore.placePolyline(defenseId, points, gold);
    if (!res.ok) {
      return {
        ok: false,
        placedSegments: [],
        goldCost: res.goldCost,
        events: [],
        reason: res.reason,
      };
    }

    gold -= res.goldCost;
    syncNavGrid();

    const localBatch: SimEvent[] = [];
    for (const event of res.events) {
      pushEvent({ type: 'defense_event', event }, localBatch);
    }

    return {
      ok: true,
      placedSegments: res.placedSegments,
      goldCost: res.goldCost,
      events: localBatch,
    };
  }

  function repairDefenseSegment(segmentId: string): RepairDefenseResult {
    if (runState === 'game_over') {
      return { ok: false, goldCost: 0, hpRestored: 0, events: [], reason: 'Run is over' };
    }
    const res = defenseStore.repairSegment(segmentId, gold);
    if (!res.ok) {
      return {
        ok: false,
        goldCost: res.goldCost,
        hpRestored: 0,
        events: [],
        reason: res.reason,
      };
    }

    gold -= res.goldCost;
    const localBatch: SimEvent[] = [];
    for (const event of res.events) {
      pushEvent({ type: 'defense_event', event }, localBatch);
    }

    return {
      ok: true,
      goldCost: res.goldCost,
      hpRestored: res.hpRestored,
      events: localBatch,
    };
  }

  function rebuildDefenseSegment(segmentId: string): RebuildDefenseResult {
    if (runState === 'game_over') {
      return { ok: false, goldCost: 0, events: [], reason: 'Run is over' };
    }
    const res = defenseStore.rebuildBreachedSegment(segmentId, gold);
    if (!res.ok) {
      return {
        ok: false,
        goldCost: res.goldCost,
        events: [],
        reason: res.reason,
      };
    }

    gold -= res.goldCost;
    if (res.navDirty) {
      syncNavGrid();
    }

    const localBatch: SimEvent[] = [];
    for (const event of res.events) {
      pushEvent({ type: 'defense_event', event }, localBatch);
    }

    return {
      ok: true,
      goldCost: res.goldCost,
      events: localBatch,
    };
  }

  function startWave(early = false): StartWaveResult {
    return beginNextWave(early);
  }

  return {
    navGrid,
    defenseStore,
    spawnPoints,
    step,
    flushEvents,
    getSnapshot,
    getEnemy,
    setEnemyPose,
    canOneHandGrab,
    setEnemyGrabbed,
    releaseEnemyThrow,
    reportThrowImpact,
    applyHit,
    repairKeep,
    purchaseWeapon,
    equipWeapon,
    placeDefensePolyline,
    repairDefenseSegment,
    rebuildDefenseSegment,
    startWave,
    damageDefenseSegment,
    holdEnemy,
    releaseEnemyHold: (enemyId: string) => {
      holdById.delete(enemyId);
    },
    isEnemyHeld: (enemyId: string) => (holdById.get(enemyId) ?? 0) > 0,
  };
}
