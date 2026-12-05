import type RAPIER from '@dimforge/rapier3d-compat';
import { type EnemyArchetypeId, getEnemySpec, type HitZone } from '../content/enemies.ts';
import {
  makeInteractionGroups,
  PHYSICS_GROUP_ENVIRONMENT,
  PHYSICS_GROUP_HAND,
  PHYSICS_GROUP_RAGDOLL,
  PHYSICS_GROUP_SEVERED,
  RAPIER as RAPIER_NS,
  type TableWarPhysicsWorld,
} from './rapier-world.ts';

export type HandSide = 'left' | 'right';

export type Vec3Input =
  | { readonly x: number; readonly y: number; readonly z: number }
  | readonly [number, number, number];

export type QuatInput =
  | { readonly x: number; readonly y: number; readonly z: number; readonly w: number }
  | readonly [number, number, number, number];

export interface EnemyPoseInput {
  readonly id: string;
  readonly archetype: EnemyArchetypeId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRadians: number;
}

export interface EnemyHitZoneSphere {
  readonly enemyId: string;
  readonly zone: HitZone;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
}

export interface SweptHitResult {
  readonly enemyId: string;
  readonly zone: HitZone;
  readonly hitX: number;
  readonly hitY: number;
  readonly hitZ: number;
  readonly t: number;
}

export interface SweepEnemiesOptions {
  readonly allZones?: boolean;
}

export interface HandKinematicState {
  readonly side: HandSide;
  readonly active: boolean;
  readonly prevX: number;
  readonly prevY: number;
  readonly prevZ: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly radius: number;
}

export interface HandColliderRig {
  updateHandKinematic(side: HandSide, pos: Vec3Input, quat: QuatInput, radius: number): void;
  disableHand(side: HandSide): void;
  getHandState(side: HandSide): HandKinematicState;
  sweepHandAgainstEnemies(
    side: HandSide,
    enemies: readonly EnemyPoseInput[],
    radiusOverride?: number,
  ): SweptHitResult[];
  dispose(): void;
}

export interface EnemyAnatomyPartSpec {
  readonly part: HitZone;
  readonly offsetXRatio: number;
  readonly offsetYRatio: number;
  readonly offsetZRatio: number;
  readonly colliderRadiusRatio: number;
  readonly colliderHalfHeightRatio: number;
  readonly hitSphereRadiusRatio: number;
  readonly massFraction: number;
}

export const ENEMY_ANATOMY_PART_SPECS: readonly EnemyAnatomyPartSpec[] = Object.freeze([
  {
    part: 'head',
    offsetXRatio: 0,
    offsetYRatio: 0.89,
    offsetZRatio: 0,
    colliderRadiusRatio: 0.11,
    colliderHalfHeightRatio: 0,
    hitSphereRadiusRatio: 0.125,
    massFraction: 0.12,
  },
  {
    part: 'torso',
    offsetXRatio: 0,
    offsetYRatio: 0.6,
    offsetZRatio: 0,
    colliderRadiusRatio: 0.12,
    colliderHalfHeightRatio: 0.06,
    hitSphereRadiusRatio: 0.165,
    massFraction: 0.44,
  },
  {
    part: 'left_arm',
    offsetXRatio: 0.2,
    offsetYRatio: 0.58,
    offsetZRatio: 0,
    colliderRadiusRatio: 0.055,
    colliderHalfHeightRatio: 0.1,
    hitSphereRadiusRatio: 0.095,
    massFraction: 0.09,
  },
  {
    part: 'right_arm',
    offsetXRatio: -0.2,
    offsetYRatio: 0.58,
    offsetZRatio: 0,
    colliderRadiusRatio: 0.055,
    colliderHalfHeightRatio: 0.1,
    hitSphereRadiusRatio: 0.095,
    massFraction: 0.09,
  },
  {
    part: 'left_leg',
    offsetXRatio: 0.11,
    offsetYRatio: 0.22,
    offsetZRatio: 0,
    colliderRadiusRatio: 0.075,
    colliderHalfHeightRatio: 0.12,
    hitSphereRadiusRatio: 0.11,
    massFraction: 0.13,
  },
  {
    part: 'right_leg',
    offsetXRatio: -0.11,
    offsetYRatio: 0.22,
    offsetZRatio: 0,
    colliderRadiusRatio: 0.075,
    colliderHalfHeightRatio: 0.12,
    hitSphereRadiusRatio: 0.11,
    massFraction: 0.13,
  },
]);

const HIT_ZONE_PRIORITY: Readonly<Record<HitZone, number>> = {
  head: 0,
  torso: 1,
  left_arm: 2,
  right_arm: 3,
  left_leg: 4,
  right_leg: 5,
};

const DEFAULT_HAND_RADIUS_METERS = 0.038;
const PARKED_HAND_POS = { x: 0, y: -150, z: 0 } as const;
const HAND_COLLISION_GROUPS = makeInteractionGroups(
  PHYSICS_GROUP_HAND,
  PHYSICS_GROUP_RAGDOLL | PHYSICS_GROUP_SEVERED | PHYSICS_GROUP_ENVIRONMENT,
);

function readVec3(input: Vec3Input): { x: number; y: number; z: number } {
  if (Array.isArray(input)) {
    return {
      x: Number.isFinite(input[0]) ? input[0] : 0,
      y: Number.isFinite(input[1]) ? input[1] : 0,
      z: Number.isFinite(input[2]) ? input[2] : 0,
    };
  }
  const vec = input as { readonly x: number; readonly y: number; readonly z: number };
  return {
    x: Number.isFinite(vec.x) ? vec.x : 0,
    y: Number.isFinite(vec.y) ? vec.y : 0,
    z: Number.isFinite(vec.z) ? vec.z : 0,
  };
}

function readQuat(input: QuatInput): { x: number; y: number; z: number; w: number } {
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (Array.isArray(input)) {
    x = Number.isFinite(input[0]) ? input[0] : 0;
    y = Number.isFinite(input[1]) ? input[1] : 0;
    z = Number.isFinite(input[2]) ? input[2] : 0;
    w = Number.isFinite(input[3]) ? input[3] : 1;
  } else {
    const q = input as {
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly w: number;
    };
    x = Number.isFinite(q.x) ? q.x : 0;
    y = Number.isFinite(q.y) ? q.y : 0;
    z = Number.isFinite(q.z) ? q.z : 0;
    w = Number.isFinite(q.w) ? q.w : 1;
  }
  const len = Math.hypot(x, y, z, w);
  if (len <= 1e-8) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  const inv = 1 / len;
  return { x: x * inv, y: y * inv, z: z * inv, w: w * inv };
}

/**
 * Computes the 6 anatomical hit-zone spheres (`head`, `torso`, `left_arm`,
 * `right_arm`, `left_leg`, `right_leg`) in world space scaled to the archetype's height.
 */
export function computeEnemyHitZones(enemy: EnemyPoseInput): EnemyHitZoneSphere[] {
  const spec = getEnemySpec(enemy.archetype);
  const height = spec ? spec.heightMeters : 0.15;
  const bodyRadius = spec ? spec.colliderRadiusMeters : 0.036;
  const yaw = Number.isFinite(enemy.yawRadians) ? enemy.yawRadians : 0;
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const rootX = Number.isFinite(enemy.x) ? enemy.x : 0;
  const rootY = Number.isFinite(enemy.y) ? enemy.y : 0;
  const rootZ = Number.isFinite(enemy.z) ? enemy.z : 0;

  const spheres: EnemyHitZoneSphere[] = new Array(ENEMY_ANATOMY_PART_SPECS.length);
  for (let i = 0; i < ENEMY_ANATOMY_PART_SPECS.length; i += 1) {
    const partSpec = ENEMY_ANATOMY_PART_SPECS[i];
    const lx = partSpec.offsetXRatio * height;
    const ly = partSpec.offsetYRatio * height;
    const lz = partSpec.offsetZRatio * height;
    const radius =
      partSpec.part === 'torso'
        ? Math.max(partSpec.hitSphereRadiusRatio * height, bodyRadius * 0.72)
        : partSpec.hitSphereRadiusRatio * height;

    spheres[i] = {
      enemyId: enemy.id,
      zone: partSpec.part,
      x: rootX + lx * cosY + lz * sinY,
      y: rootY + ly,
      z: rootZ - lx * sinY + lz * cosY,
      radius,
    };
  }
  return spheres;
}

function intersectSegmentSphere(
  ax: number,
  ay: number,
  az: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  zoneRadius: number,
  sweepRadius: number,
): {
  readonly t: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly hitZ: number;
} | null {
  const mx = ax - cx;
  const my = ay - cy;
  const mz = az - cz;
  const combinedRadius = zoneRadius + sweepRadius;
  const c = mx * mx + my * my + mz * mz - combinedRadius * combinedRadius;

  if (c <= 0) {
    const dist = Math.hypot(mx, my, mz);
    if (dist <= 1e-9) {
      return { t: 0, hitX: ax, hitY: ay, hitZ: az };
    }
    const clampDist = Math.min(dist, zoneRadius);
    const scale = clampDist / dist;
    return {
      t: 0,
      hitX: cx + mx * scale,
      hitY: cy + my * scale,
      hitZ: cz + mz * scale,
    };
  }

  const a = dx * dx + dy * dy + dz * dz;
  if (a <= 1e-12) {
    return null;
  }

  const b = mx * dx + my * dy + mz * dz;
  if (b > 0) {
    return null;
  }

  const disc = b * b - a * c;
  if (disc < 0) {
    return null;
  }

  const t = (-b - Math.sqrt(disc)) / a;
  if (t < 0 || t > 1) {
    return null;
  }

  const sx = ax + dx * t;
  const sy = ay + dy * t;
  const sz = az + dz * t;
  const nx = sx - cx;
  const ny = sy - cy;
  const nz = sz - cz;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen <= 1e-9 || zoneRadius <= 0) {
    return { t, hitX: sx, hitY: sy, hitZ: sz };
  }

  const ratio = zoneRadius / nLen;
  return {
    t,
    hitX: cx + nx * ratio,
    hitY: cy + ny * ratio,
    hitZ: cz + nz * ratio,
  };
}

function compareHits(a: SweptHitResult, b: SweptHitResult): number {
  const diff = a.t - b.t;
  if (Math.abs(diff) > 1e-6) return diff;
  return HIT_ZONE_PRIORITY[a.zone] - HIT_ZONE_PRIORITY[b.zone];
}

/**
 * Exact continuous segment-vs-sphere sweep across every enemy's 6 anatomical hit-zone spheres,
 * preventing fast fist smashes (>= 1.6 m/s) or spear thrusts (>= 1.2 m/s) from tunneling
 * through tiny 13 cm Goblins in a single frame. Sorted ascending by impact parameter `t ∈ [0, 1]`.
 */
export function sweepSphereAgainstEnemies(
  prevPos: Vec3Input,
  currPos: Vec3Input,
  radius: number,
  enemies: readonly EnemyPoseInput[],
  options: SweepEnemiesOptions = {},
): SweptHitResult[] {
  if (enemies.length === 0) return [];

  const a = readVec3(prevPos);
  const b = readVec3(currPos);
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const allZones = options.allZones === true;

  const hits: SweptHitResult[] = [];
  for (const enemy of enemies) {
    const zones = computeEnemyHitZones(enemy);
    let bestForEnemy: SweptHitResult | null = null;

    for (const zone of zones) {
      const hit = intersectSegmentSphere(
        a.x,
        a.y,
        a.z,
        dx,
        dy,
        dz,
        zone.x,
        zone.y,
        zone.z,
        zone.radius,
        safeRadius,
      );
      if (!hit) continue;

      const candidate: SweptHitResult = {
        enemyId: enemy.id,
        zone: zone.zone,
        hitX: hit.hitX,
        hitY: hit.hitY,
        hitZ: hit.hitZ,
        t: hit.t,
      };

      if (allZones) {
        hits.push(candidate);
      } else if (!bestForEnemy || compareHits(candidate, bestForEnemy) < 0) {
        bestForEnemy = candidate;
      }
    }

    if (!allZones && bestForEnemy) {
      hits.push(bestForEnemy);
    }
  }

  hits.sort(compareHits);
  return hits;
}

/**
 * Continuous ray-vs-hit-zone-spheres intersection for arrows and handgun rounds.
 * Returns the closest hit along the ray (`t ∈ [0, 1]` over `maxDistance`), or `null`.
 */
export function raycastEnemies(
  origin: Vec3Input,
  direction: Vec3Input,
  maxDistance: number,
  enemies: readonly EnemyPoseInput[],
): SweptHitResult | null {
  if (enemies.length === 0 || !Number.isFinite(maxDistance) || maxDistance <= 0) {
    return null;
  }

  const orig = readVec3(origin);
  const dir = readVec3(direction);
  const dirLen = Math.hypot(dir.x, dir.y, dir.z);
  if (dirLen <= 1e-9) {
    return null;
  }

  const ux = (dir.x / dirLen) * maxDistance;
  const uy = (dir.y / dirLen) * maxDistance;
  const uz = (dir.z / dirLen) * maxDistance;

  let best: SweptHitResult | null = null;
  for (const enemy of enemies) {
    const zones = computeEnemyHitZones(enemy);
    for (const zone of zones) {
      const hit = intersectSegmentSphere(
        orig.x,
        orig.y,
        orig.z,
        ux,
        uy,
        uz,
        zone.x,
        zone.y,
        zone.z,
        zone.radius,
        0,
      );
      if (!hit) continue;

      const candidate: SweptHitResult = {
        enemyId: enemy.id,
        zone: zone.zone,
        hitX: hit.hitX,
        hitY: hit.hitY,
        hitZ: hit.hitZ,
        t: hit.t,
      };
      if (!best || compareHits(candidate, best) < 0) {
        best = candidate;
      }
    }
  }

  return best;
}

interface InternalHandBody {
  readonly side: HandSide;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  active: boolean;
  prevX: number;
  prevY: number;
  prevZ: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  radius: number;
}

function createSideBody(physicsWorld: TableWarPhysicsWorld, side: HandSide): InternalHandBody {
  const world = physicsWorld.world;
  const body = world.createRigidBody(
    RAPIER_NS.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(PARKED_HAND_POS.x, PARKED_HAND_POS.y, PARKED_HAND_POS.z)
      .setEnabled(false),
  );
  const collider = world.createCollider(
    RAPIER_NS.ColliderDesc.ball(DEFAULT_HAND_RADIUS_METERS)
      .setFriction(0.6)
      .setRestitution(0.15)
      .setCollisionGroups(HAND_COLLISION_GROUPS),
    body,
  );
  return {
    side,
    body,
    collider,
    active: false,
    prevX: 0,
    prevY: 0,
    prevZ: 0,
    x: 0,
    y: 0,
    z: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    radius: DEFAULT_HAND_RADIUS_METERS,
  };
}

/**
 * Maintains pre-allocated kinematic Rapier bodies for left/right palms, fists, and
 * held weapons plus previous-frame positions for continuous swept hit queries.
 */
export function createHandColliderRig(physicsWorld: TableWarPhysicsWorld): HandColliderRig {
  const hands: Record<HandSide, InternalHandBody> = {
    left: createSideBody(physicsWorld, 'left'),
    right: createSideBody(physicsWorld, 'right'),
  };
  let disposed = false;

  function updateHandKinematic(
    side: HandSide,
    posInput: Vec3Input,
    quatInput: QuatInput,
    radius: number,
  ): void {
    if (disposed || physicsWorld.isDisposed()) return;
    const hand = hands[side];
    const pos = readVec3(posInput);
    const quat = readQuat(quatInput);
    const safeRadius =
      Number.isFinite(radius) && radius > 0.002 ? radius : DEFAULT_HAND_RADIUS_METERS;

    if (Math.abs(hand.radius - safeRadius) > 1e-5) {
      hand.collider.setRadius(safeRadius);
      hand.radius = safeRadius;
    }

    if (!hand.active) {
      hand.active = true;
      hand.prevX = pos.x;
      hand.prevY = pos.y;
      hand.prevZ = pos.z;
      hand.x = pos.x;
      hand.y = pos.y;
      hand.z = pos.z;
      hand.qx = quat.x;
      hand.qy = quat.y;
      hand.qz = quat.z;
      hand.qw = quat.w;
      hand.body.setEnabled(true);
      hand.body.setTranslation(pos, true);
      hand.body.setRotation(quat, true);
      return;
    }

    hand.prevX = hand.x;
    hand.prevY = hand.y;
    hand.prevZ = hand.z;
    hand.x = pos.x;
    hand.y = pos.y;
    hand.z = pos.z;
    hand.qx = quat.x;
    hand.qy = quat.y;
    hand.qz = quat.z;
    hand.qw = quat.w;
    hand.body.setNextKinematicTranslation(pos);
    hand.body.setNextKinematicRotation(quat);
  }

  function disableHand(side: HandSide): void {
    if (disposed || physicsWorld.isDisposed()) return;
    const hand = hands[side];
    if (!hand.active) return;
    hand.active = false;
    hand.body.setEnabled(false);
    hand.body.setTranslation(PARKED_HAND_POS, false);
  }

  function getHandState(side: HandSide): HandKinematicState {
    const hand = hands[side];
    return {
      side: hand.side,
      active: hand.active,
      prevX: hand.prevX,
      prevY: hand.prevY,
      prevZ: hand.prevZ,
      x: hand.x,
      y: hand.y,
      z: hand.z,
      qx: hand.qx,
      qy: hand.qy,
      qz: hand.qz,
      qw: hand.qw,
      radius: hand.radius,
    };
  }

  function sweepHandAgainstEnemies(
    side: HandSide,
    enemies: readonly EnemyPoseInput[],
    radiusOverride?: number,
  ): SweptHitResult[] {
    const hand = hands[side];
    if (!hand.active || enemies.length === 0) return [];
    const radius =
      radiusOverride !== undefined && Number.isFinite(radiusOverride) && radiusOverride > 0
        ? radiusOverride
        : hand.radius;
    return sweepSphereAgainstEnemies(
      [hand.prevX, hand.prevY, hand.prevZ],
      [hand.x, hand.y, hand.z],
      radius,
      enemies,
    );
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (physicsWorld.isDisposed()) return;
    for (const side of ['left', 'right'] as const) {
      const body = hands[side].body;
      if (body.isValid()) {
        physicsWorld.world.removeRigidBody(body);
      }
    }
  }

  return {
    updateHandKinematic,
    disableHand,
    getHandState,
    sweepHandAgainstEnemies,
    dispose,
  };
}
