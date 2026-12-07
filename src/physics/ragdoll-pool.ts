import type RAPIER from '@dimforge/rapier3d-compat';
import { type EnemyArchetypeId, getEnemySpec, type SeverZone } from '../content/enemies.ts';
import {
  ENEMY_ANATOMY_PART_SPECS,
  type EnemyAnatomyPartSpec,
  type QuatInput,
  type Vec3Input,
} from './hand-colliders.ts';
import {
  makeInteractionGroups,
  PHYSICS_GROUP_ENVIRONMENT,
  PHYSICS_GROUP_HAND,
  PHYSICS_GROUP_RAGDOLL,
  PHYSICS_GROUP_SEVERED,
  RAPIER as RAPIER_NS,
  type TableWarPhysicsWorld,
} from './rapier-world.ts';

export type RagdollPartName =
  | 'torso'
  | 'head'
  | 'left_arm'
  | 'right_arm'
  | 'left_leg'
  | 'right_leg';

export type SeverableJointName = 'head' | 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg';

export const RAGDOLL_PART_NAMES: readonly RagdollPartName[] = Object.freeze([
  'torso',
  'head',
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
]);

export const SEVERABLE_JOINT_NAMES: readonly SeverableJointName[] = Object.freeze([
  'head',
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
]);

export interface RagdollPartTransform {
  readonly part: RagdollPartName;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly detached: boolean;
}

export interface SeverResult {
  readonly severed: boolean;
  readonly zone: SeverZone;
  readonly seamPosition: readonly [number, number, number];
  readonly seamNormal: readonly [number, number, number];
  readonly severedSlotId: number | null;
}

export interface RagdollImpactEvent {
  readonly enemyId: string;
  readonly slotId: number;
  readonly kind: 'table_impact' | 'floor_impact' | 'fall_off_table';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly impactSpeed: number;
}

export interface RagdollBoneTransformInput {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly qx?: number;
  readonly qy?: number;
  readonly qz?: number;
  readonly qw?: number;
}

export interface ActivateRagdollInput {
  readonly enemyId: string;
  readonly archetype: EnemyArchetypeId;
  readonly position: Vec3Input;
  readonly yawRadians?: number;
  readonly initialImpulse?: Vec3Input;
  readonly grabbed?: boolean;
  readonly boneTransforms?: Partial<Record<RagdollPartName, RagdollBoneTransformInput>>;
  readonly detachedZones?: readonly SeverZone[];
}

export interface RagdollPoolOptions {
  readonly maxActiveRagdolls?: number;
  readonly maxSeveredParts?: number;
  readonly sleepSpeedThreshold?: number;
  readonly sleepDelaySec?: number;
  readonly corpseTtlSec?: number;
}

export interface ActiveRagdollSnapshot {
  readonly slotId: number;
  readonly enemyId: string;
  readonly archetype: EnemyArchetypeId;
  readonly grabbed: boolean;
  readonly sleeping: boolean;
  readonly fellOffTable: boolean;
  readonly parts: Readonly<Record<RagdollPartName, RagdollPartTransform>>;
}

export interface ActiveSeveredPartSnapshot {
  readonly slotId: number;
  readonly sourceRagdollSlotId: number;
  readonly enemyId: string;
  readonly archetype: EnemyArchetypeId;
  readonly zone: SeverZone;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly sleeping: boolean;
}

export interface RagdollPool {
  readonly maxActiveRagdolls: number;
  readonly maxSeveredParts: number;
  activateFromEnemy(input: ActivateRagdollInput): number;
  setGrabAnchor(slotId: number, handPos: Vec3Input, handQuat?: QuatInput): boolean;
  releaseGrab(slotId: number, throwVelocity: Vec3Input, angularVelocity?: Vec3Input): boolean;
  severLimb(slotId: number, zone: SeverZone, severImpulse: Vec3Input): SeverResult;
  spawnDetachedLimb(
    enemyId: string,
    archetype: EnemyArchetypeId,
    zone: SeverZone,
    enemyPosition: Vec3Input,
    enemyYawRadians: number,
    severImpulse: Vec3Input,
  ): SeverResult;
  update(dt: number): readonly RagdollImpactEvent[];
  getActiveRagdolls(): readonly ActiveRagdollSnapshot[];
  getActiveSeveredParts(): readonly ActiveSeveredPartSnapshot[];
  getRagdollSlot(slotId: number): ActiveRagdollSnapshot | null;
  findSlotByEnemyId(enemyId: string): number | null;
  activeRagdollCount(): number;
  activeSeveredCount(): number;
  recycleSlot(slotId: number): boolean;
  recycleSeveredSlot(slotId: number): boolean;
  dispose(): void;
}

interface JointSpec {
  readonly part: SeverableJointName;
  readonly torsoAnchorRatio: readonly [number, number, number];
  readonly limbAnchorRatio: readonly [number, number, number];
  readonly seamNormalLocal: readonly [number, number, number];
}

const JOINT_SPECS: readonly JointSpec[] = Object.freeze([
  {
    part: 'head',
    torsoAnchorRatio: [0, 0.18, 0],
    limbAnchorRatio: [0, -0.11, 0],
    seamNormalLocal: [0, 1, 0],
  },
  {
    part: 'left_arm',
    torsoAnchorRatio: [0.15, 0.14, 0],
    limbAnchorRatio: [-0.05, 0.16, 0],
    seamNormalLocal: [1, 0, 0],
  },
  {
    part: 'right_arm',
    torsoAnchorRatio: [-0.15, 0.14, 0],
    limbAnchorRatio: [0.05, 0.16, 0],
    seamNormalLocal: [-1, 0, 0],
  },
  {
    part: 'left_leg',
    torsoAnchorRatio: [0.11, -0.18, 0],
    limbAnchorRatio: [0, 0.2, 0],
    seamNormalLocal: [0.242535625, -0.9701425, 0],
  },
  {
    part: 'right_leg',
    torsoAnchorRatio: [-0.11, -0.18, 0],
    limbAnchorRatio: [0, 0.2, 0],
    seamNormalLocal: [-0.242535625, -0.9701425, 0],
  },
]);

const PART_SPEC_BY_NAME: Readonly<Record<RagdollPartName, EnemyAnatomyPartSpec>> = {
  head: ENEMY_ANATOMY_PART_SPECS[0],
  torso: ENEMY_ANATOMY_PART_SPECS[1],
  left_arm: ENEMY_ANATOMY_PART_SPECS[2],
  right_arm: ENEMY_ANATOMY_PART_SPECS[3],
  left_leg: ENEMY_ANATOMY_PART_SPECS[4],
  right_leg: ENEMY_ANATOMY_PART_SPECS[5],
};

const ARCHETYPE_MASS_KG: Readonly<Record<EnemyArchetypeId, number>> = {
  goblin_raider: 0.8,
  skeleton_sapper: 0.85,
  orc_marauder: 1.3,
  troll_brute: 2.4,
};

const DEFAULT_MAX_RAGDOLLS = 10;
const DEFAULT_MAX_SEVERED = 20;
const DEFAULT_SLEEP_SPEED_THRESHOLD = 0.12;
const DEFAULT_SLEEP_DELAY_SEC = 1.5;
const DEFAULT_CORPSE_TTL_SEC = 8.0;
const MAX_IMPULSE_DELTA_V = 14.0;
const MAX_GRAB_TRACK_SPEED = 12.0;
const MAX_GRAB_ANGULAR_SPEED = 20.0;
const GRAB_POS_GAIN = 30.0;
const GRAB_ROT_GAIN = 16.0;
const RAGDOLL_LINEAR_DAMPING = 1.1;
const RAGDOLL_ANGULAR_DAMPING = 3.2;

const TORSO_COLLISION_GROUPS = makeInteractionGroups(
  PHYSICS_GROUP_RAGDOLL,
  PHYSICS_GROUP_ENVIRONMENT | PHYSICS_GROUP_HAND | PHYSICS_GROUP_RAGDOLL | PHYSICS_GROUP_SEVERED,
);

const LIMB_COLLISION_GROUPS = makeInteractionGroups(
  PHYSICS_GROUP_RAGDOLL,
  PHYSICS_GROUP_ENVIRONMENT | PHYSICS_GROUP_HAND,
);

const SEVERED_COLLISION_GROUPS = makeInteractionGroups(
  PHYSICS_GROUP_SEVERED,
  PHYSICS_GROUP_ENVIRONMENT | PHYSICS_GROUP_HAND | PHYSICS_GROUP_RAGDOLL | PHYSICS_GROUP_SEVERED,
);

interface Vec3Mutable {
  x: number;
  y: number;
  z: number;
}

interface QuatMutable {
  x: number;
  y: number;
  z: number;
  w: number;
}

interface RagdollSlotState {
  readonly slotId: number;
  readonly bodies: Record<RagdollPartName, RAPIER.RigidBody>;
  readonly colliders: Record<RagdollPartName, RAPIER.Collider>;
  readonly joints: Record<SeverableJointName, RAPIER.ImpulseJoint | null>;
  readonly detached: Record<RagdollPartName, boolean>;
  active: boolean;
  activationSeq: number;
  enemyId: string;
  archetype: EnemyArchetypeId;
  heightMeters: number;
  torsoSplit: boolean;
  grabbed: boolean;
  hasGrabTargetQuat: boolean;
  readonly grabTargetPos: Vec3Mutable;
  readonly grabTargetQuat: QuatMutable;
  sleeping: boolean;
  lowSpeedElapsedSec: number;
  settledElapsedSec: number;
  fellOffTable: boolean;
  tableImpactEmitted: boolean;
  floorImpactEmitted: boolean;
  peakY: number;
  prevVelX: number;
  prevVelY: number;
  prevVelZ: number;
}

interface SeveredPartSlotState {
  readonly slotId: number;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  active: boolean;
  activationSeq: number;
  sourceRagdollSlotId: number;
  enemyId: string;
  archetype: EnemyArchetypeId;
  zone: SeverZone;
  sleeping: boolean;
  lowSpeedElapsedSec: number;
  settledElapsedSec: number;
}

function readVec3(input: Vec3Input | undefined): { x: number; y: number; z: number } {
  if (!input) return { x: 0, y: 0, z: 0 };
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

function rotateVecByQuat(
  vx: number,
  vy: number,
  vz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
): { x: number; y: number; z: number } {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return {
    x: vx + qw * tx + (qy * tz - qz * ty),
    y: vy + qw * ty + (qz * tx - qx * tz),
    z: vz + qw * tz + (qx * ty - qy * tx),
  };
}

function normalizeVec3Tuple(x: number, y: number, z: number): readonly [number, number, number] {
  const len = Math.hypot(x, y, z);
  if (len <= 1e-8) return [0, 1, 0];
  const inv = 1 / len;
  return [x * inv, y * inv, z * inv];
}

function configureSphericalJointMotors(
  joint: RAPIER.ImpulseJoint,
  stiffness: number,
  damping: number,
  maxForce: number,
): void {
  const sphericalProto = RAPIER_NS.SphericalImpulseJoint
    ?.prototype as unknown as Partial<RAPIER.SphericalImpulseJoint>;
  const target = joint as unknown as Partial<RAPIER.SphericalImpulseJoint>;
  const axes = [
    RAPIER_NS.JointAxis.AngX,
    RAPIER_NS.JointAxis.AngY,
    RAPIER_NS.JointAxis.AngZ,
  ] as const;

  for (const axis of axes) {
    if (typeof target.configureMotorModel === 'function') {
      target.configureMotorModel(axis, RAPIER_NS.MotorModel.AccelerationBased);
      target.configureMotorPosition?.(axis, 0, stiffness, damping);
      target.setMotorMaxForce?.(axis, maxForce);
    } else if (typeof sphericalProto?.configureMotorModel === 'function') {
      sphericalProto.configureMotorModel.call(joint, axis, RAPIER_NS.MotorModel.AccelerationBased);
      sphericalProto.configureMotorPosition?.call(joint, axis, 0, stiffness, damping);
      sphericalProto.setMotorMaxForce?.call(joint, axis, maxForce);
    }
  }
}

function parkBody(body: RAPIER.RigidBody, parkY: number): void {
  body.setLinvel({ x: 0, y: 0, z: 0 }, false);
  body.setAngvel({ x: 0, y: 0, z: 0 }, false);
  body.resetForces(false);
  body.resetTorques(false);
  body.setGravityScale(1, false);
  body.setEnabled(false);
  body.setTranslation({ x: 0, y: parkY, z: 0 }, false);
}

function clampSpeedVector(
  vx: number,
  vy: number,
  vz: number,
  maxSpeed: number,
): { x: number; y: number; z: number } {
  const mag = Math.hypot(vx, vy, vz);
  if (mag <= maxSpeed || mag <= 1e-8) {
    return { x: vx, y: vy, z: vz };
  }
  const scale = maxSpeed / mag;
  return { x: vx * scale, y: vy * scale, z: vz * scale };
}

function sanitizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

function sanitizePositiveNum(value: number | undefined, fallback: number, minVal: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minVal) return fallback;
  return value;
}

/**
 * Pre-allocates a bounded pool of 6-body articulated Rapier ragdolls and a bounded
 * Severed Limb Pool so hundreds of deaths and dismemberments cause zero body leaks.
 */
export function createRagdollPool(
  physicsWorld: TableWarPhysicsWorld,
  options: RagdollPoolOptions = {},
): RagdollPool {
  const maxActiveRagdolls = sanitizePositiveInt(options.maxActiveRagdolls, DEFAULT_MAX_RAGDOLLS);
  const maxSeveredParts = sanitizePositiveInt(options.maxSeveredParts, DEFAULT_MAX_SEVERED);
  const sleepSpeedThreshold = sanitizePositiveNum(
    options.sleepSpeedThreshold,
    DEFAULT_SLEEP_SPEED_THRESHOLD,
    0.005,
  );
  const sleepDelaySec = sanitizePositiveNum(options.sleepDelaySec, DEFAULT_SLEEP_DELAY_SEC, 0.05);
  const corpseTtlSec = sanitizePositiveNum(options.corpseTtlSec, DEFAULT_CORPSE_TTL_SEC, 0.1);

  const world = physicsWorld.world;
  const scratchVec = new RAPIER_NS.Vector3(0, 0, 0);
  const scratchQuat = new RAPIER_NS.Quaternion(0, 0, 0, 1);

  let nextActivationSeq = 1;
  let disposed = false;

  const ragdollSlots: RagdollSlotState[] = [];
  for (let slotId = 0; slotId < maxActiveRagdolls; slotId += 1) {
    const parkY = -100 - slotId * 2;
    const bodies = {} as Record<RagdollPartName, RAPIER.RigidBody>;
    const colliders = {} as Record<RagdollPartName, RAPIER.Collider>;

    for (const partSpec of ENEMY_ANATOMY_PART_SPECS) {
      const partName = partSpec.part;
      const isTorso = partName === 'torso';
      const body = world.createRigidBody(
        RAPIER_NS.RigidBodyDesc.dynamic()
          .setTranslation(0, parkY, 0)
          .setLinearDamping(RAGDOLL_LINEAR_DAMPING)
          .setAngularDamping(RAGDOLL_ANGULAR_DAMPING)
          .setCcdEnabled(isTorso)
          .setEnabled(false),
      );

      const defaultHeight = 0.15;
      const radius = partSpec.colliderRadiusRatio * defaultHeight;
      const halfHeight = partSpec.colliderHalfHeightRatio * defaultHeight;
      const colliderDesc =
        partName === 'head'
          ? RAPIER_NS.ColliderDesc.ball(radius)
          : RAPIER_NS.ColliderDesc.capsule(halfHeight, radius);
      colliderDesc
        .setFriction(0.65)
        .setRestitution(0.08)
        .setMass(0.1)
        .setCollisionGroups(isTorso ? TORSO_COLLISION_GROUPS : LIMB_COLLISION_GROUPS);

      const collider = world.createCollider(colliderDesc, body);
      bodies[partName] = body;
      colliders[partName] = collider;
    }

    ragdollSlots.push({
      slotId,
      bodies,
      colliders,
      joints: {
        head: null,
        left_arm: null,
        right_arm: null,
        left_leg: null,
        right_leg: null,
      },
      detached: {
        torso: false,
        head: false,
        left_arm: false,
        right_arm: false,
        left_leg: false,
        right_leg: false,
      },
      active: false,
      activationSeq: 0,
      enemyId: '',
      archetype: 'goblin_raider',
      heightMeters: 0.13,
      torsoSplit: false,
      grabbed: false,
      hasGrabTargetQuat: false,
      grabTargetPos: { x: 0, y: 0, z: 0 },
      grabTargetQuat: { x: 0, y: 0, z: 0, w: 1 },
      sleeping: false,
      lowSpeedElapsedSec: 0,
      settledElapsedSec: 0,
      fellOffTable: false,
      tableImpactEmitted: false,
      floorImpactEmitted: false,
      peakY: 0,
      prevVelX: 0,
      prevVelY: 0,
      prevVelZ: 0,
    });
  }

  const severedSlots: SeveredPartSlotState[] = [];
  for (let slotId = 0; slotId < maxSeveredParts; slotId += 1) {
    const parkY = -220 - slotId * 2;
    const body = world.createRigidBody(
      RAPIER_NS.RigidBodyDesc.dynamic()
        .setTranslation(0, parkY, 0)
        .setLinearDamping(0.9)
        .setAngularDamping(2.0)
        .setCcdEnabled(true)
        .setEnabled(false),
    );
    const collider = world.createCollider(
      RAPIER_NS.ColliderDesc.capsule(0.015, 0.012)
        .setFriction(0.6)
        .setRestitution(0.12)
        .setMass(0.15)
        .setCollisionGroups(SEVERED_COLLISION_GROUPS),
      body,
    );

    severedSlots.push({
      slotId,
      body,
      collider,
      active: false,
      activationSeq: 0,
      sourceRagdollSlotId: -1,
      enemyId: '',
      archetype: 'goblin_raider',
      zone: 'head',
      sleeping: false,
      lowSpeedElapsedSec: 0,
      settledElapsedSec: 0,
    });
  }

  function removeSlotJoints(slot: RagdollSlotState): void {
    for (const jointName of SEVERABLE_JOINT_NAMES) {
      const joint = slot.joints[jointName];
      if (joint) {
        if (!physicsWorld.isDisposed() && joint.isValid()) {
          world.removeImpulseJoint(joint, false);
        }
        slot.joints[jointName] = null;
      }
    }
  }

  function releaseRagdollSlot(slot: RagdollSlotState): void {
    removeSlotJoints(slot);
    const parkY = -100 - slot.slotId * 2;
    for (const partName of RAGDOLL_PART_NAMES) {
      parkBody(slot.bodies[partName], parkY);
      slot.detached[partName] = false;
    }
    slot.active = false;
    slot.grabbed = false;
    slot.hasGrabTargetQuat = false;
    slot.torsoSplit = false;
    slot.sleeping = false;
    slot.lowSpeedElapsedSec = 0;
    slot.settledElapsedSec = 0;
    slot.fellOffTable = false;
    slot.tableImpactEmitted = false;
    slot.floorImpactEmitted = false;
    slot.enemyId = '';
  }

  function releaseSeveredSlotInternal(slot: SeveredPartSlotState): void {
    const parkY = -220 - slot.slotId * 2;
    parkBody(slot.body, parkY);
    slot.active = false;
    slot.sourceRagdollSlotId = -1;
    slot.enemyId = '';
    slot.sleeping = false;
    slot.lowSpeedElapsedSec = 0;
    slot.settledElapsedSec = 0;
  }

  function claimRagdollSlot(): RagdollSlotState {
    for (const slot of ragdollSlots) {
      if (!slot.active) return slot;
    }

    let oldestSleeping: RagdollSlotState | null = null;
    let oldestNonGrabbed: RagdollSlotState | null = null;
    let oldestAny = ragdollSlots[0];

    for (const slot of ragdollSlots) {
      if (slot.activationSeq < oldestAny.activationSeq) {
        oldestAny = slot;
      }
      if (
        !slot.grabbed &&
        (!oldestNonGrabbed || slot.activationSeq < oldestNonGrabbed.activationSeq)
      ) {
        oldestNonGrabbed = slot;
      }
      if (slot.sleeping && (!oldestSleeping || slot.activationSeq < oldestSleeping.activationSeq)) {
        oldestSleeping = slot;
      }
    }

    const victim = oldestSleeping ?? oldestNonGrabbed ?? oldestAny;
    releaseRagdollSlot(victim);
    return victim;
  }

  function claimSeveredSlot(): SeveredPartSlotState {
    for (const slot of severedSlots) {
      if (!slot.active) return slot;
    }

    let oldestSleeping: SeveredPartSlotState | null = null;
    let oldestAny = severedSlots[0];

    for (const slot of severedSlots) {
      if (slot.activationSeq < oldestAny.activationSeq) {
        oldestAny = slot;
      }
      if (slot.sleeping && (!oldestSleeping || slot.activationSeq < oldestSleeping.activationSeq)) {
        oldestSleeping = slot;
      }
    }

    const victim = oldestSleeping ?? oldestAny;
    releaseSeveredSlotInternal(victim);
    return victim;
  }

  /**
   * Projects every attached limb rigid body directly onto its spherical joint socket on the torso
   * while preserving rotational freedom, eliminating Rapier solver gap/stretch when grabbed or flung.
   */
  function enforceAttachedLimbSockets(slot: RagdollSlotState, forceAll: boolean): void {
    const spec = getEnemySpec(slot.archetype);
    const height = spec ? spec.heightMeters : 0.15;
    const torso = slot.bodies.torso;
    const torsoPos = torso.translation();
    const torsoRot = torso.rotation();
    for (let i = 0; i < JOINT_SPECS.length; i += 1) {
      const jSpec = JOINT_SPECS[i];
      if (slot.detached[jSpec.part]) continue;
      const limbBody = slot.bodies[jSpec.part];
      const limbPos = limbBody.translation();
      const limbRot = limbBody.rotation();
      const torsoOff = rotateVecByQuat(
        jSpec.torsoAnchorRatio[0] * height,
        jSpec.torsoAnchorRatio[1] * height,
        jSpec.torsoAnchorRatio[2] * height,
        torsoRot.x,
        torsoRot.y,
        torsoRot.z,
        torsoRot.w,
      );
      const limbOff = rotateVecByQuat(
        jSpec.limbAnchorRatio[0] * height,
        jSpec.limbAnchorRatio[1] * height,
        jSpec.limbAnchorRatio[2] * height,
        limbRot.x,
        limbRot.y,
        limbRot.z,
        limbRot.w,
      );
      const targetX = torsoPos.x + torsoOff.x - limbOff.x;
      const targetY = torsoPos.y + torsoOff.y - limbOff.y;
      const targetZ = torsoPos.z + torsoOff.z - limbOff.z;
      const errSq =
        (targetX - limbPos.x) * (targetX - limbPos.x) +
        (targetY - limbPos.y) * (targetY - limbPos.y) +
        (targetZ - limbPos.z) * (targetZ - limbPos.z);
      if (forceAll || errSq > 0.002 * 0.002) {
        limbBody.setTranslation({ x: targetX, y: targetY, z: targetZ }, false);
      }
    }
  }

  function applyGrabTrackingToSlot(slot: RagdollSlotState): void {
    const torso = slot.bodies.torso;
    torso.translation(scratchVec);
    const dx = slot.grabTargetPos.x - scratchVec.x;
    const dy = slot.grabTargetPos.y - scratchVec.y;
    const dz = slot.grabTargetPos.z - scratchVec.z;
    const vel = clampSpeedVector(
      dx * GRAB_POS_GAIN,
      dy * GRAB_POS_GAIN,
      dz * GRAB_POS_GAIN,
      MAX_GRAB_TRACK_SPEED,
    );
    torso.setLinvel(vel, true);

    if (slot.hasGrabTargetQuat) {
      torso.rotation(scratchQuat);
      // qDelta = target * conj(current)
      const cx = -scratchQuat.x;
      const cy = -scratchQuat.y;
      const cz = -scratchQuat.z;
      const cw = scratchQuat.w;
      const tx = slot.grabTargetQuat.x;
      const ty = slot.grabTargetQuat.y;
      const tz = slot.grabTargetQuat.z;
      const tw = slot.grabTargetQuat.w;

      let qx = tw * cx + tx * cw + ty * cz - tz * cy;
      let qy = tw * cy - tx * cz + ty * cw + tz * cx;
      let qz = tw * cz + tx * cy - ty * cx + tz * cw;
      let qw = tw * cw - tx * cx - ty * cy - tz * cz;

      if (qw < 0) {
        qx = -qx;
        qy = -qy;
        qz = -qz;
        qw = -qw;
      }

      const sinHalf = Math.hypot(qx, qy, qz);
      if (sinHalf > 1e-6) {
        const clampedW = Math.min(1, Math.max(-1, qw));
        const angle = 2 * Math.atan2(sinHalf, clampedW);
        const invSin = 1 / sinHalf;
        const angVel = clampSpeedVector(
          qx * invSin * angle * GRAB_ROT_GAIN,
          qy * invSin * angle * GRAB_ROT_GAIN,
          qz * invSin * angle * GRAB_ROT_GAIN,
          MAX_GRAB_ANGULAR_SPEED,
        );
        torso.setAngvel(angVel, true);
      } else {
        torso.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    }

    // Carry attached limbs smoothly with the torso velocity and keep sockets flush while held.
    for (const partName of RAGDOLL_PART_NAMES) {
      if (slot.detached[partName]) continue;
      const body = slot.bodies[partName];
      if (partName !== 'torso') {
        body.setGravityScale(0.35, false);
        const curV = body.linvel();
        body.setLinvel(
          {
            x: vel.x * 0.8 + curV.x * 0.2,
            y: vel.y * 0.8 + curV.y * 0.2,
            z: vel.z * 0.8 + curV.z * 0.2,
          },
          false,
        );
      }
      body.wakeUp();
    }
    enforceAttachedLimbSockets(slot, true);
  }

  function spawnSeveredPartFromPose(
    sourceSlot: RagdollSlotState,
    zone: SeverZone,
    pos: { readonly x: number; readonly y: number; readonly z: number },
    rot: { readonly x: number; readonly y: number; readonly z: number; readonly w: number },
    baseLinvel: { readonly x: number; readonly y: number; readonly z: number },
    baseAngvel: { readonly x: number; readonly y: number; readonly z: number },
    severImpulse: { readonly x: number; readonly y: number; readonly z: number },
    heightMeters: number,
    totalMassKg: number,
  ): number {
    const sevSlot = claimSeveredSlot();
    const isWaistChunk = zone === 'torso_split';
    const partSpec = isWaistChunk ? PART_SPEC_BY_NAME.left_leg : PART_SPEC_BY_NAME[zone];
    const radius = isWaistChunk ? 0.11 * heightMeters : partSpec.colliderRadiusRatio * heightMeters;
    const halfHeight =
      zone === 'head'
        ? 0.001
        : isWaistChunk
          ? 0.06 * heightMeters
          : partSpec.colliderHalfHeightRatio * heightMeters;
    const partMass = Math.max(0.06, totalMassKg * (isWaistChunk ? 0.24 : partSpec.massFraction));

    sevSlot.collider.setRadius(radius);
    sevSlot.collider.setHalfHeight(halfHeight);
    sevSlot.collider.setMass(partMass);
    sevSlot.body.recomputeMassPropertiesFromColliders();

    sevSlot.body.setTranslation(pos, true);
    sevSlot.body.setRotation(rot, true);
    sevSlot.body.resetForces(true);
    sevSlot.body.resetTorques(true);
    sevSlot.body.setGravityScale(1, true);
    sevSlot.body.setEnabled(true);

    const dv = clampSpeedVector(
      severImpulse.x / totalMassKg,
      severImpulse.y / totalMassKg,
      severImpulse.z / totalMassKg,
      12.0,
    );
    sevSlot.body.setLinvel(
      {
        x: baseLinvel.x + dv.x,
        y: baseLinvel.y + dv.y,
        z: baseLinvel.z + dv.z,
      },
      true,
    );
    sevSlot.body.setAngvel(
      {
        x: baseAngvel.x + dv.z * 8,
        y: baseAngvel.y + 4,
        z: baseAngvel.z - dv.x * 8,
      },
      true,
    );
    sevSlot.body.wakeUp();

    sevSlot.active = true;
    sevSlot.activationSeq = nextActivationSeq;
    nextActivationSeq += 1;
    sevSlot.sourceRagdollSlotId = sourceSlot.slotId;
    sevSlot.enemyId = sourceSlot.enemyId;
    sevSlot.archetype = sourceSlot.archetype;
    sevSlot.zone = zone;
    sevSlot.sleeping = false;
    sevSlot.lowSpeedElapsedSec = 0;
    sevSlot.settledElapsedSec = 0;

    return sevSlot.slotId;
  }

  function activateFromEnemy(input: ActivateRagdollInput): number {
    if (disposed || physicsWorld.isDisposed()) return -1;

    // Recycle any pre-existing ragdoll slot already bound to the same enemyId to avoid duplicates.
    for (const existing of ragdollSlots) {
      if (existing.active && existing.enemyId === input.enemyId) {
        releaseRagdollSlot(existing);
      }
    }

    const slot = claimRagdollSlot();
    const spec = getEnemySpec(input.archetype);
    const height = spec ? spec.heightMeters : 0.15;
    const totalMass = ARCHETYPE_MASS_KG[input.archetype] ?? 0.9;
    const rootPos = readVec3(input.position);
    const yaw = Number.isFinite(input.yawRadians) ? (input.yawRadians as number) : 0;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const defaultRot = {
      x: 0,
      y: Math.sin(yaw * 0.5),
      z: 0,
      w: Math.cos(yaw * 0.5),
    };
    const impulse = readVec3(input.initialImpulse);
    const deltaV = clampSpeedVector(
      impulse.x / totalMass,
      impulse.y / totalMass,
      impulse.z / totalMass,
      MAX_IMPULSE_DELTA_V,
    );
    const grabbed = input.grabbed === true;

    slot.active = true;
    slot.activationSeq = nextActivationSeq;
    nextActivationSeq += 1;
    slot.enemyId = input.enemyId;
    slot.archetype = input.archetype;
    slot.heightMeters = height;
    slot.torsoSplit = false;
    slot.grabbed = grabbed;
    slot.hasGrabTargetQuat = false;
    slot.sleeping = false;
    slot.lowSpeedElapsedSec = 0;
    slot.settledElapsedSec = 0;
    slot.fellOffTable = false;
    slot.tableImpactEmitted = false;
    slot.floorImpactEmitted = false;

    const preDetached: Record<RagdollPartName, boolean> = {
      torso: false,
      head: false,
      left_arm: false,
      right_arm: false,
      left_leg: false,
      right_leg: false,
    };
    if (input.detachedZones) {
      for (let i = 0; i < input.detachedZones.length; i += 1) {
        const z = input.detachedZones[i];
        if (z === 'torso_split') {
          preDetached.left_leg = true;
          preDetached.right_leg = true;
          slot.torsoSplit = true;
        } else {
          preDetached[z] = true;
        }
      }
    }
    const parkY = -100 - slot.slotId * 2;

    for (const partSpec of ENEMY_ANATOMY_PART_SPECS) {
      const partName = partSpec.part;
      const isDetached = preDetached[partName];
      slot.detached[partName] = isDetached;
      const body = slot.bodies[partName];
      const collider = slot.colliders[partName];

      const colRadius = partSpec.colliderRadiusRatio * height;
      const colHalfHeight = partSpec.colliderHalfHeightRatio * height;
      collider.setRadius(colRadius);
      if (partName !== 'head') {
        collider.setHalfHeight(colHalfHeight);
      }
      collider.setMass(Math.max(0.04, totalMass * partSpec.massFraction));
      body.recomputeMassPropertiesFromColliders();

      if (isDetached) {
        parkBody(body, parkY);
        continue;
      }

      const customPose = input.boneTransforms?.[partName];
      const lx = partSpec.offsetXRatio * height;
      const ly = partSpec.offsetYRatio * height;
      const lz = partSpec.offsetZRatio * height;
      const partPos = customPose
        ? {
            x: Number.isFinite(customPose.x) ? customPose.x : rootPos.x,
            y: Number.isFinite(customPose.y) ? customPose.y : rootPos.y + ly,
            z: Number.isFinite(customPose.z) ? customPose.z : rootPos.z,
          }
        : {
            x: rootPos.x + lx * cosY + lz * sinY,
            y: rootPos.y + ly,
            z: rootPos.z - lx * sinY + lz * cosY,
          };
      const partRot =
        customPose &&
        customPose.qx !== undefined &&
        customPose.qy !== undefined &&
        customPose.qz !== undefined &&
        customPose.qw !== undefined
          ? readQuat([customPose.qx, customPose.qy, customPose.qz, customPose.qw])
          : defaultRot;

      body.setTranslation(partPos, true);
      body.setRotation(partRot, true);
      body.resetForces(true);
      body.resetTorques(true);
      body.setGravityScale(grabbed && partName === 'torso' ? 0 : 1, true);
      body.setLinvel(grabbed ? { x: 0, y: 0, z: 0 } : deltaV, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      body.setEnabled(true);
      body.wakeUp();
    }

    const torsoBody = slot.bodies.torso;
    torsoBody.translation(scratchVec);
    slot.peakY = scratchVec.y;
    slot.prevVelX = grabbed ? 0 : deltaV.x;
    slot.prevVelY = grabbed ? 0 : deltaV.y;
    slot.prevVelZ = grabbed ? 0 : deltaV.z;
    if (grabbed) {
      slot.grabTargetPos.x = scratchVec.x;
      slot.grabTargetPos.y = scratchVec.y;
      slot.grabTargetPos.z = scratchVec.z;
    }

    const motorStiffness = 6.0;
    const motorDamping = 2.5;
    const motorMaxForce = 0.35 * totalMass;

    for (const jSpec of JOINT_SPECS) {
      if (slot.detached[jSpec.part]) {
        slot.joints[jSpec.part] = null;
        continue;
      }
      const jointData = RAPIER_NS.JointData.spherical(
        {
          x: jSpec.torsoAnchorRatio[0] * height,
          y: jSpec.torsoAnchorRatio[1] * height,
          z: jSpec.torsoAnchorRatio[2] * height,
        },
        {
          x: jSpec.limbAnchorRatio[0] * height,
          y: jSpec.limbAnchorRatio[1] * height,
          z: jSpec.limbAnchorRatio[2] * height,
        },
      );
      const joint = world.createImpulseJoint(jointData, torsoBody, slot.bodies[jSpec.part], true);
      joint.setContactsEnabled(false);
      configureSphericalJointMotors(joint, motorStiffness, motorDamping, motorMaxForce);
      slot.joints[jSpec.part] = joint;
    }

    return slot.slotId;
  }

  function setGrabAnchor(slotId: number, handPos: Vec3Input, handQuat?: QuatInput): boolean {
    if (disposed || physicsWorld.isDisposed()) return false;
    const slot = ragdollSlots[slotId];
    if (!slot?.active) return false;

    const target = readVec3(handPos);
    slot.grabbed = true;
    slot.sleeping = false;
    slot.lowSpeedElapsedSec = 0;
    slot.settledElapsedSec = 0;
    if (target.y >= physicsWorld.config.tableY - 0.02) {
      slot.fellOffTable = false;
      slot.tableImpactEmitted = false;
      slot.floorImpactEmitted = false;
    }
    slot.grabTargetPos.x = target.x;
    slot.grabTargetPos.y = target.y;
    slot.grabTargetPos.z = target.z;
    if (handQuat !== undefined) {
      const q = readQuat(handQuat);
      slot.hasGrabTargetQuat = true;
      slot.grabTargetQuat.x = q.x;
      slot.grabTargetQuat.y = q.y;
      slot.grabTargetQuat.z = q.z;
      slot.grabTargetQuat.w = q.w;
    } else {
      slot.hasGrabTargetQuat = false;
    }

    slot.bodies.torso.setGravityScale(0, true);
    applyGrabTrackingToSlot(slot);
    return true;
  }

  function releaseGrab(
    slotId: number,
    throwVelocity: Vec3Input,
    angularVelocity?: Vec3Input,
  ): boolean {
    if (disposed || physicsWorld.isDisposed()) return false;
    const slot = ragdollSlots[slotId];
    if (!slot?.active) return false;

    const rawVel = readVec3(throwVelocity);
    const vel = clampSpeedVector(rawVel.x, rawVel.y, rawVel.z, MAX_IMPULSE_DELTA_V);
    const ang = angularVelocity ? readVec3(angularVelocity) : { x: 0, y: 0, z: 0 };

    slot.grabbed = false;
    slot.hasGrabTargetQuat = false;
    slot.sleeping = false;
    slot.lowSpeedElapsedSec = 0;
    slot.settledElapsedSec = 0;
    slot.tableImpactEmitted = false;
    slot.floorImpactEmitted = false;
    slot.bodies.torso.setGravityScale(1, true);
    slot.bodies.torso.translation(scratchVec);
    if (scratchVec.y >= physicsWorld.config.tableY - 0.02) {
      slot.fellOffTable = false;
    }
    slot.peakY = Math.max(slot.peakY, scratchVec.y);
    slot.prevVelX = vel.x;
    slot.prevVelY = vel.y;
    slot.prevVelZ = vel.z;

    for (const partName of RAGDOLL_PART_NAMES) {
      if (slot.detached[partName]) continue;
      const body = slot.bodies[partName];
      body.setGravityScale(1, false);
      body.setLinvel(vel, true);
      if (partName === 'torso') {
        body.setAngvel(ang, true);
      }
      body.wakeUp();
    }

    return true;
  }

  function severLimb(slotId: number, zone: SeverZone, severImpulse: Vec3Input): SeverResult {
    const emptyResult: SeverResult = {
      severed: false,
      zone,
      seamPosition: [0, 0, 0],
      seamNormal: [0, 1, 0],
      severedSlotId: null,
    };
    if (disposed || physicsWorld.isDisposed()) return emptyResult;
    const slot = ragdollSlots[slotId];
    if (!slot?.active) return emptyResult;

    const impulse = readVec3(severImpulse);
    const totalMass = ARCHETYPE_MASS_KG[slot.archetype] ?? 0.9;
    const height = slot.heightMeters;
    const torsoBody = slot.bodies.torso;
    torsoBody.translation(scratchVec);
    torsoBody.rotation(scratchQuat);
    const torsoPos = { x: scratchVec.x, y: scratchVec.y, z: scratchVec.z };
    const torsoRot = { x: scratchQuat.x, y: scratchQuat.y, z: scratchQuat.z, w: scratchQuat.w };

    if (zone === 'torso_split') {
      if (slot.torsoSplit) return emptyResult;
      slot.torsoSplit = true;

      const localOffset = rotateVecByQuat(
        0,
        -0.18 * height,
        0,
        torsoRot.x,
        torsoRot.y,
        torsoRot.z,
        torsoRot.w,
      );
      const seamPosition: readonly [number, number, number] = [
        torsoPos.x + localOffset.x,
        torsoPos.y + localOffset.y,
        torsoPos.z + localOffset.z,
      ];
      const worldNormal = rotateVecByQuat(0, -1, 0, torsoRot.x, torsoRot.y, torsoRot.z, torsoRot.w);
      const seamNormal = normalizeVec3Tuple(worldNormal.x, worldNormal.y, worldNormal.z);

      let firstSeveredId: number | null = null;
      const legSides: readonly ('left_leg' | 'right_leg')[] = ['left_leg', 'right_leg'];
      for (const legPart of legSides) {
        if (slot.detached[legPart]) continue;
        const joint = slot.joints[legPart];
        if (joint) {
          if (joint.isValid()) {
            world.removeImpulseJoint(joint, true);
          }
          slot.joints[legPart] = null;
        }

        const legBody = slot.bodies[legPart];
        const legPos = legBody.translation();
        const legRot = legBody.rotation();
        const legLinvel = legBody.linvel();
        const legAngvel = legBody.angvel();

        slot.detached[legPart] = true;
        parkBody(legBody, -100 - slot.slotId * 2);

        const lateralSign = legPart === 'left_leg' ? 0.35 : -0.35;
        const sevId = spawnSeveredPartFromPose(
          slot,
          legPart,
          legPos,
          legRot,
          legLinvel,
          legAngvel,
          {
            x: impulse.x + lateralSign,
            y: impulse.y + 0.2,
            z: impulse.z,
          },
          height,
          totalMass,
        );
        if (firstSeveredId === null) {
          firstSeveredId = sevId;
        }
      }

      if (firstSeveredId === null) {
        const torsoVel = torsoBody.linvel();
        const torsoAng = torsoBody.angvel();
        firstSeveredId = spawnSeveredPartFromPose(
          slot,
          'torso_split',
          { x: seamPosition[0], y: seamPosition[1], z: seamPosition[2] },
          torsoRot,
          torsoVel,
          torsoAng,
          impulse,
          height,
          totalMass,
        );
      }

      torsoBody.wakeUp();
      return {
        severed: true,
        zone: 'torso_split',
        seamPosition,
        seamNormal,
        severedSlotId: firstSeveredId,
      };
    }

    if (slot.detached[zone]) return emptyResult;
    const jointSpec = JOINT_SPECS.find((j) => j.part === zone);
    if (!jointSpec) return emptyResult;

    const joint = slot.joints[zone];
    if (joint) {
      if (joint.isValid()) {
        world.removeImpulseJoint(joint, true);
      }
      slot.joints[zone] = null;
    }

    const localSeam = rotateVecByQuat(
      jointSpec.torsoAnchorRatio[0] * height,
      jointSpec.torsoAnchorRatio[1] * height,
      jointSpec.torsoAnchorRatio[2] * height,
      torsoRot.x,
      torsoRot.y,
      torsoRot.z,
      torsoRot.w,
    );
    const seamPosition: readonly [number, number, number] = [
      torsoPos.x + localSeam.x,
      torsoPos.y + localSeam.y,
      torsoPos.z + localSeam.z,
    ];
    const worldNormal = rotateVecByQuat(
      jointSpec.seamNormalLocal[0],
      jointSpec.seamNormalLocal[1],
      jointSpec.seamNormalLocal[2],
      torsoRot.x,
      torsoRot.y,
      torsoRot.z,
      torsoRot.w,
    );
    const seamNormal = normalizeVec3Tuple(worldNormal.x, worldNormal.y, worldNormal.z);

    const limbBody = slot.bodies[zone];
    const limbPos = limbBody.translation();
    const limbRot = limbBody.rotation();
    const limbLinvel = limbBody.linvel();
    const limbAngvel = limbBody.angvel();

    slot.detached[zone] = true;
    parkBody(limbBody, -100 - slot.slotId * 2);

    const severedSlotId = spawnSeveredPartFromPose(
      slot,
      zone,
      limbPos,
      limbRot,
      limbLinvel,
      limbAngvel,
      impulse,
      height,
      totalMass,
    );

    torsoBody.wakeUp();
    return {
      severed: true,
      zone,
      seamPosition,
      seamNormal,
      severedSlotId,
    };
  }

  function spawnDetachedLimb(
    enemyId: string,
    archetype: EnemyArchetypeId,
    zone: SeverZone,
    enemyPosition: Vec3Input,
    enemyYawRadians: number,
    severImpulse: Vec3Input,
  ): SeverResult {
    const emptyResult: SeverResult = {
      severed: false,
      zone,
      seamPosition: [0, 0, 0],
      seamNormal: [0, 1, 0],
      severedSlotId: null,
    };
    if (disposed || physicsWorld.isDisposed()) return emptyResult;

    const spec = getEnemySpec(archetype);
    const height = spec ? spec.heightMeters : 0.15;
    const totalMass = ARCHETYPE_MASS_KG[archetype] ?? 0.9;
    const rootPos = readVec3(enemyPosition);
    const impulse = readVec3(severImpulse);
    const yaw = Number.isFinite(enemyYawRadians) ? enemyYawRadians : 0;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const partRot = {
      x: 0,
      y: Math.sin(yaw * 0.5),
      z: 0,
      w: Math.cos(yaw * 0.5),
    };

    const partKey: RagdollPartName = zone === 'torso_split' ? 'left_leg' : zone;
    const partSpec = PART_SPEC_BY_NAME[partKey];
    const lx = (zone === 'torso_split' ? 0 : partSpec.offsetXRatio) * height;
    const ly = (zone === 'torso_split' ? 0.3 : partSpec.offsetYRatio) * height;
    const lz = partSpec.offsetZRatio * height;
    const worldPos = {
      x: rootPos.x + lx * cosY + lz * sinY,
      y: rootPos.y + ly,
      z: rootPos.z - lx * sinY + lz * cosY,
    };

    const sevSlot = claimSeveredSlot();
    const isWaistChunk = zone === 'torso_split';
    const radius = isWaistChunk ? 0.11 * height : partSpec.colliderRadiusRatio * height;
    const halfHeight =
      zone === 'head'
        ? 0.001
        : isWaistChunk
          ? 0.06 * height
          : partSpec.colliderHalfHeightRatio * height;
    const partMass = Math.max(0.06, totalMass * (isWaistChunk ? 0.24 : partSpec.massFraction));

    sevSlot.collider.setRadius(radius);
    sevSlot.collider.setHalfHeight(halfHeight);
    sevSlot.collider.setMass(partMass);
    sevSlot.body.recomputeMassPropertiesFromColliders();

    sevSlot.body.setTranslation(worldPos, true);
    sevSlot.body.setRotation(partRot, true);
    sevSlot.body.resetForces(true);
    sevSlot.body.resetTorques(true);
    sevSlot.body.setGravityScale(1, true);
    sevSlot.body.setEnabled(true);

    const dv = clampSpeedVector(
      impulse.x / totalMass,
      Math.max(1.2, impulse.y / totalMass + 0.9),
      impulse.z / totalMass,
      12.0,
    );
    sevSlot.body.setLinvel(dv, true);
    sevSlot.body.setAngvel({ x: dv.z * 9, y: 5, z: -dv.x * 9 }, true);
    sevSlot.body.wakeUp();

    sevSlot.active = true;
    sevSlot.activationSeq = nextActivationSeq;
    nextActivationSeq += 1;
    sevSlot.sourceRagdollSlotId = -1;
    sevSlot.enemyId = enemyId;
    sevSlot.archetype = archetype;
    sevSlot.zone = zone;
    sevSlot.sleeping = false;
    sevSlot.lowSpeedElapsedSec = 0;
    sevSlot.settledElapsedSec = 0;

    return {
      severed: true,
      zone,
      seamPosition: [worldPos.x, worldPos.y, worldPos.z],
      seamNormal: normalizeVec3Tuple(dv.x, dv.y, dv.z),
      severedSlotId: sevSlot.slotId,
    };
  }

  function update(dt: number): readonly RagdollImpactEvent[] {
    if (disposed || physicsWorld.isDisposed() || !Number.isFinite(dt) || dt <= 0) {
      return [];
    }

    const events: RagdollImpactEvent[] = [];
    const { tableY, floorY, elevated } = physicsWorld.config;

    for (const slot of ragdollSlots) {
      if (!slot.active) continue;

      if (slot.grabbed) {
        applyGrabTrackingToSlot(slot);
        slot.bodies.torso.translation(scratchVec);
        slot.peakY = Math.max(slot.peakY, scratchVec.y);
        continue;
      }

      if (!slot.sleeping) {
        enforceAttachedLimbSockets(slot, false);
      }

      const torso = slot.bodies.torso;
      torso.translation(scratchVec);
      const torsoPos = { x: scratchVec.x, y: scratchVec.y, z: scratchVec.z };
      const torsoVel = torso.linvel();
      const currSpeed = Math.hypot(torsoVel.x, torsoVel.y, torsoVel.z);
      const prevSpeed = Math.hypot(slot.prevVelX, slot.prevVelY, slot.prevVelZ);
      const impactSpeed = Math.max(currSpeed, prevSpeed);

      slot.peakY = Math.max(slot.peakY, torsoPos.y);

      if (elevated && !slot.fellOffTable && torsoPos.y < tableY - 0.08) {
        slot.fellOffTable = true;
        events.push({
          enemyId: slot.enemyId,
          slotId: slot.slotId,
          kind: 'fall_off_table',
          x: torsoPos.x,
          y: torsoPos.y,
          z: torsoPos.z,
          impactSpeed,
        });
      }

      if (
        !slot.floorImpactEmitted &&
        (slot.fellOffTable || (!elevated && slot.peakY > floorY + 0.14)) &&
        torsoPos.y <= floorY + 0.08
      ) {
        slot.floorImpactEmitted = true;
        events.push({
          enemyId: slot.enemyId,
          slotId: slot.slotId,
          kind: 'floor_impact',
          x: torsoPos.x,
          y: torsoPos.y,
          z: torsoPos.z,
          impactSpeed,
        });
      } else if (
        !slot.tableImpactEmitted &&
        !slot.fellOffTable &&
        !physicsWorld.isOutsideTableBounds(torsoPos.x, torsoPos.z, 0.05) &&
        slot.peakY > tableY + 0.08 &&
        torsoPos.y <= tableY + 0.08 &&
        (slot.prevVelY < -0.5 || currSpeed < prevSpeed * 0.7)
      ) {
        slot.tableImpactEmitted = true;
        events.push({
          enemyId: slot.enemyId,
          slotId: slot.slotId,
          kind: 'table_impact',
          x: torsoPos.x,
          y: torsoPos.y,
          z: torsoPos.z,
          impactSpeed,
        });
      }

      slot.prevVelX = torsoVel.x;
      slot.prevVelY = torsoVel.y;
      slot.prevVelZ = torsoVel.z;

      let maxPartSpeed = 0;
      for (const partName of RAGDOLL_PART_NAMES) {
        if (slot.detached[partName]) continue;
        const v = slot.bodies[partName].linvel();
        const s = Math.hypot(v.x, v.y, v.z);
        if (s > maxPartSpeed) maxPartSpeed = s;
      }

      if (maxPartSpeed < sleepSpeedThreshold) {
        slot.lowSpeedElapsedSec += dt;
        if (!slot.sleeping && slot.lowSpeedElapsedSec >= sleepDelaySec) {
          slot.sleeping = true;
          for (const partName of RAGDOLL_PART_NAMES) {
            if (!slot.detached[partName]) {
              slot.bodies[partName].sleep();
            }
          }
        }
      } else {
        slot.lowSpeedElapsedSec = 0;
        if (slot.sleeping) {
          slot.sleeping = false;
          slot.settledElapsedSec = 0;
        }
      }

      if (slot.sleeping) {
        slot.settledElapsedSec += dt;
        if (slot.settledElapsedSec >= corpseTtlSec) {
          releaseRagdollSlot(slot);
        }
      }
    }

    for (const sev of severedSlots) {
      if (!sev.active) continue;
      const v = sev.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);

      if (speed < sleepSpeedThreshold) {
        sev.lowSpeedElapsedSec += dt;
        if (!sev.sleeping && sev.lowSpeedElapsedSec >= sleepDelaySec) {
          sev.sleeping = true;
          sev.body.sleep();
        }
      } else {
        sev.lowSpeedElapsedSec = 0;
        if (sev.sleeping) {
          sev.sleeping = false;
          sev.settledElapsedSec = 0;
        }
      }

      if (sev.sleeping) {
        sev.settledElapsedSec += dt;
        if (sev.settledElapsedSec >= corpseTtlSec) {
          releaseSeveredSlotInternal(sev);
        }
      }
    }

    return events;
  }

  function snapshotSlot(slot: RagdollSlotState): ActiveRagdollSnapshot {
    const parts = {} as Record<RagdollPartName, RagdollPartTransform>;
    for (const partName of RAGDOLL_PART_NAMES) {
      const body = slot.bodies[partName];
      body.translation(scratchVec);
      body.rotation(scratchQuat);
      parts[partName] = {
        part: partName,
        x: scratchVec.x,
        y: scratchVec.y,
        z: scratchVec.z,
        qx: scratchQuat.x,
        qy: scratchQuat.y,
        qz: scratchQuat.z,
        qw: scratchQuat.w,
        detached: slot.detached[partName],
      };
    }

    return {
      slotId: slot.slotId,
      enemyId: slot.enemyId,
      archetype: slot.archetype,
      grabbed: slot.grabbed,
      sleeping: slot.sleeping,
      fellOffTable: slot.fellOffTable,
      parts,
    };
  }

  function getActiveRagdolls(): readonly ActiveRagdollSnapshot[] {
    if (disposed || physicsWorld.isDisposed()) return [];
    const result: ActiveRagdollSnapshot[] = [];
    for (const slot of ragdollSlots) {
      if (slot.active) {
        result.push(snapshotSlot(slot));
      }
    }
    return result;
  }

  function getActiveSeveredParts(): readonly ActiveSeveredPartSnapshot[] {
    if (disposed || physicsWorld.isDisposed()) return [];
    const result: ActiveSeveredPartSnapshot[] = [];
    for (const sev of severedSlots) {
      if (!sev.active) continue;
      sev.body.translation(scratchVec);
      sev.body.rotation(scratchQuat);
      result.push({
        slotId: sev.slotId,
        sourceRagdollSlotId: sev.sourceRagdollSlotId,
        enemyId: sev.enemyId,
        archetype: sev.archetype,
        zone: sev.zone,
        x: scratchVec.x,
        y: scratchVec.y,
        z: scratchVec.z,
        qx: scratchQuat.x,
        qy: scratchQuat.y,
        qz: scratchQuat.z,
        qw: scratchQuat.w,
        sleeping: sev.sleeping,
      });
    }
    return result;
  }

  function getRagdollSlot(slotId: number): ActiveRagdollSnapshot | null {
    if (disposed || physicsWorld.isDisposed()) return null;
    const slot = ragdollSlots[slotId];
    if (!slot?.active) return null;
    return snapshotSlot(slot);
  }

  function findSlotByEnemyId(enemyId: string): number | null {
    for (const slot of ragdollSlots) {
      if (slot.active && slot.enemyId === enemyId) return slot.slotId;
    }
    return null;
  }

  function activeRagdollCount(): number {
    let count = 0;
    for (const slot of ragdollSlots) {
      if (slot.active) count += 1;
    }
    return count;
  }

  function activeSeveredCount(): number {
    let count = 0;
    for (const sev of severedSlots) {
      if (sev.active) count += 1;
    }
    return count;
  }

  function recycleSlot(slotId: number): boolean {
    if (disposed || physicsWorld.isDisposed()) return false;
    const slot = ragdollSlots[slotId];
    if (!slot?.active) return false;
    releaseRagdollSlot(slot);
    return true;
  }

  function recycleSeveredSlot(slotId: number): boolean {
    if (disposed || physicsWorld.isDisposed()) return false;
    const sev = severedSlots[slotId];
    if (!sev?.active) return false;
    releaseSeveredSlotInternal(sev);
    return true;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (physicsWorld.isDisposed()) return;

    for (const slot of ragdollSlots) {
      removeSlotJoints(slot);
      for (const partName of RAGDOLL_PART_NAMES) {
        const body = slot.bodies[partName];
        if (body.isValid()) {
          world.removeRigidBody(body);
        }
      }
      slot.active = false;
    }

    for (const sev of severedSlots) {
      if (sev.body.isValid()) {
        world.removeRigidBody(sev.body);
      }
      sev.active = false;
    }
  }

  return {
    maxActiveRagdolls,
    maxSeveredParts,
    activateFromEnemy,
    setGrabAnchor,
    releaseGrab,
    severLimb,
    spawnDetachedLimb,
    update,
    getActiveRagdolls,
    getActiveSeveredParts,
    getRagdollSlot,
    findSlotByEnemyId,
    activeRagdollCount,
    activeSeveredCount,
    recycleSlot,
    recycleSeveredSlot,
    dispose,
  };
}
