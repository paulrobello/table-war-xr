import RAPIER from '@dimforge/rapier3d-compat';
import { getDefenseSpec } from '../content/defenses.ts';
import type { DefenseSegment } from '../sim/defense-store.ts';

export { RAPIER };

export const PHYSICS_FIXED_DT = 1 / 60;
export const PHYSICS_MAX_SUBSTEPS = 2;
export const DEFAULT_GRAVITY_Y = -9.81;
export const TABLE_SLAB_THICKNESS_METERS = 0.04;
export const FLOOR_CATCHER_SIZE_METERS = 12;
export const FLOOR_CATCHER_THICKNESS_METERS = 0.08;

export const PHYSICS_GROUP_ENVIRONMENT = 1 << 0;
export const PHYSICS_GROUP_RAGDOLL = 1 << 1;
export const PHYSICS_GROUP_SEVERED = 1 << 2;
export const PHYSICS_GROUP_HAND = 1 << 3;
export const PHYSICS_GROUP_ENEMY = 1 << 4;

export function makeInteractionGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export const ENVIRONMENT_COLLISION_GROUPS = makeInteractionGroups(
  PHYSICS_GROUP_ENVIRONMENT,
  PHYSICS_GROUP_RAGDOLL | PHYSICS_GROUP_SEVERED | PHYSICS_GROUP_HAND | PHYSICS_GROUP_ENEMY,
);

let rapierInitPromise: Promise<typeof RAPIER> | null = null;
let rapierInitialized = false;

/**
 * Initializes the inlined `@dimforge/rapier3d-compat` WASM module once and caches
 * the resolved promise across browser and Vitest/Node callers.
 */
export async function initRapier(): Promise<typeof RAPIER> {
  if (rapierInitialized) {
    return RAPIER;
  }
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init()
      .then(() => {
        rapierInitialized = true;
        return RAPIER;
      })
      .catch((error) => {
        rapierInitPromise = null;
        throw error;
      });
  }
  return rapierInitPromise;
}

export function isRapierInitialized(): boolean {
  return rapierInitialized;
}

export interface ArenaPhysicsConfig {
  readonly width: number;
  readonly depth: number;
  readonly tableY: number;
  readonly floorY: number;
  readonly elevated: boolean;
  readonly gravityY?: number;
}

export interface ResolvedArenaPhysicsConfig {
  readonly width: number;
  readonly depth: number;
  readonly tableY: number;
  readonly floorY: number;
  readonly elevated: boolean;
  readonly gravityY: number;
}

interface DefenseColliderEntry {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  centerX: number;
  centerZ: number;
  yawRadians: number;
  widthMeters: number;
  heightMeters: number;
  thicknessMeters: number;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value;
}

function sanitizePositive(value: number | undefined, fallback: number, minValue: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minValue) {
    return fallback;
  }
  return value;
}

function resolveArenaConfig(config: ArenaPhysicsConfig): ResolvedArenaPhysicsConfig {
  return {
    width: sanitizePositive(config.width, 1.6, 0.2),
    depth: sanitizePositive(config.depth, 1.2, 0.2),
    tableY: sanitizeFinite(config.tableY, 0.78),
    floorY: sanitizeFinite(config.floorY, 0),
    elevated: Boolean(config.elevated),
    gravityY: sanitizeFinite(config.gravityY, DEFAULT_GRAVITY_Y),
  };
}

function yawToQuatY(yawRadians: number): { x: number; y: number; z: number; w: number } {
  const half = yawRadians * 0.5;
  return {
    x: 0,
    y: Math.sin(half),
    z: 0,
    w: Math.cos(half),
  };
}

/**
 * Owns the deterministic 60 Hz Rapier3D physics world, static table/floor slabs,
 * and synchronized static colliders for intact/splintered defense segments.
 */
export class TableWarPhysicsWorld {
  readonly world: RAPIER.World;
  readonly config: ResolvedArenaPhysicsConfig;
  readonly tableBody: RAPIER.RigidBody;
  readonly tableCollider: RAPIER.Collider;
  readonly floorBody: RAPIER.RigidBody;
  readonly floorCollider: RAPIER.Collider;

  private readonly defenseColliders = new Map<string, DefenseColliderEntry>();
  private accumulatorSec = 0;
  private disposed = false;

  constructor(config: ArenaPhysicsConfig) {
    this.config = resolveArenaConfig(config);
    this.world = new RAPIER.World({ x: 0, y: this.config.gravityY, z: 0 });
    this.world.timestep = PHYSICS_FIXED_DT;
    // Tabletop enemies span 0.13-0.26 m; scaling lengthUnit keeps penetration and sleep tolerances crisp.
    this.world.lengthUnit = 0.2;
    this.world.numSolverIterations = 6;
    this.world.numInternalPgsIterations = 2;

    const tableHalfThickness = TABLE_SLAB_THICKNESS_METERS * 0.5;
    this.tableBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(0, this.config.tableY - tableHalfThickness, 0),
    );
    this.tableCollider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        this.config.width * 0.5,
        tableHalfThickness,
        this.config.depth * 0.5,
      )
        .setFriction(0.7)
        .setRestitution(0.05)
        .setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS),
      this.tableBody,
    );

    const floorHalfThickness = FLOOR_CATCHER_THICKNESS_METERS * 0.5;
    const floorHalfExtent = FLOOR_CATCHER_SIZE_METERS * 0.5;
    this.floorBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(0, this.config.floorY - floorHalfThickness, 0),
    );
    this.floorCollider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(floorHalfExtent, floorHalfThickness, floorHalfExtent)
        .setFriction(0.85)
        .setRestitution(0.05)
        .setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS),
      this.floorBody,
    );
  }

  /**
   * Synchronizes static Rapier box colliders for intact and splintered blocking defense segments,
   * removing breached or floor-trap segments immediately.
   */
  syncDefenseSegments(segments: readonly DefenseSegment[]): void {
    if (this.disposed) return;

    const activeIds = new Set<string>();
    for (const seg of segments) {
      if (seg.state === 'breached') continue;
      const spec = getDefenseSpec(seg.defenseId);
      if (spec && !spec.blocksMovement) continue;
      activeIds.add(seg.id);

      const widthMeters = sanitizePositive(seg.widthMeters, 0.22, 0.02);
      const heightMeters = sanitizePositive(seg.heightMeters, 0.12, 0.02);
      const thicknessMeters = sanitizePositive(seg.thicknessMeters, 0.04, 0.01);
      const centerX = sanitizeFinite(seg.centerX, 0);
      const centerZ = sanitizeFinite(seg.centerZ, 0);
      const yawRadians = sanitizeFinite(seg.yawRadians, 0);
      const centerY = this.config.tableY + heightMeters * 0.5;
      const rot = yawToQuatY(yawRadians);

      const existing = this.defenseColliders.get(seg.id);
      if (!existing) {
        const body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(centerX, centerY, centerZ).setRotation(rot),
        );
        const collider = this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(widthMeters * 0.5, heightMeters * 0.5, thicknessMeters * 0.5)
            .setFriction(0.6)
            .setRestitution(0.08)
            .setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS),
          body,
        );
        this.defenseColliders.set(seg.id, {
          body,
          collider,
          centerX,
          centerZ,
          yawRadians,
          widthMeters,
          heightMeters,
          thicknessMeters,
        });
        continue;
      }

      const poseChanged =
        Math.abs(existing.centerX - centerX) > 1e-6 ||
        Math.abs(existing.centerZ - centerZ) > 1e-6 ||
        Math.abs(existing.yawRadians - yawRadians) > 1e-6;
      const sizeChanged =
        Math.abs(existing.widthMeters - widthMeters) > 1e-6 ||
        Math.abs(existing.heightMeters - heightMeters) > 1e-6 ||
        Math.abs(existing.thicknessMeters - thicknessMeters) > 1e-6;

      if (poseChanged || sizeChanged) {
        existing.body.setTranslation({ x: centerX, y: centerY, z: centerZ }, false);
        existing.body.setRotation(rot, false);
        existing.centerX = centerX;
        existing.centerZ = centerZ;
        existing.yawRadians = yawRadians;
      }
      if (sizeChanged) {
        existing.collider.setHalfExtents({
          x: widthMeters * 0.5,
          y: heightMeters * 0.5,
          z: thicknessMeters * 0.5,
        });
        existing.widthMeters = widthMeters;
        existing.heightMeters = heightMeters;
        existing.thicknessMeters = thicknessMeters;
      }
    }

    for (const [id, entry] of this.defenseColliders) {
      if (activeIds.has(id)) continue;
      if (entry.body.isValid()) {
        this.world.removeRigidBody(entry.body);
      }
      this.defenseColliders.delete(id);
    }
  }

  /**
   * Advances physics with a fixed 60 Hz accumulator, capped at 2 substeps per frame
   * to prevent spiral-of-death under Quest 3 frame hitches.
   */
  step(dt: number): number {
    if (this.disposed || !Number.isFinite(dt) || dt <= 0) {
      return 0;
    }

    this.accumulatorSec += dt;
    let substeps = 0;
    while (this.accumulatorSec >= PHYSICS_FIXED_DT - 1e-9 && substeps < PHYSICS_MAX_SUBSTEPS) {
      this.accumulatorSec = Math.max(0, this.accumulatorSec - PHYSICS_FIXED_DT);
      this.world.step();
      substeps += 1;
    }

    if (substeps >= PHYSICS_MAX_SUBSTEPS && this.accumulatorSec >= PHYSICS_FIXED_DT) {
      this.accumulatorSec %= PHYSICS_FIXED_DT;
    }

    return substeps;
  }

  isOutsideTableBounds(x: number, z: number, margin = 0): boolean {
    const halfW = this.config.width * 0.5 + margin;
    const halfD = this.config.depth * 0.5 + margin;
    return Math.abs(x) > halfW || Math.abs(z) > halfD;
  }

  bodyCount(): number {
    return this.disposed ? 0 : this.world.bodies.len();
  }

  colliderCount(): number {
    return this.disposed ? 0 : this.world.colliders.len();
  }

  jointCount(): number {
    return this.disposed ? 0 : this.world.impulseJoints.len();
  }

  defenseColliderCount(): number {
    return this.defenseColliders.size;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.defenseColliders.clear();
    this.world.free();
  }
}

export async function createTableWarPhysicsWorld(
  config: ArenaPhysicsConfig,
): Promise<TableWarPhysicsWorld> {
  await initRapier();
  return new TableWarPhysicsWorld(config);
}
