import type {
  Handedness,
  HandGestureSnapshot,
  HapticPreset,
  VelocitySample,
} from '@par/xr-workspace';
import * as THREE from 'three';
import type { DefenseId } from '../content/defenses.ts';
import { type EnemyArchetypeId, getEnemySpec, type HitZone } from '../content/enemies.ts';
import type { P6WeaponId, WeaponId } from '../content/weapons.ts';
import type { Vec2XZ } from '../nav/nav-grid.ts';
import type { EnemyPoseInput } from '../physics/hand-colliders.ts';
import type { DefenseSegment } from '../sim/defense-store.ts';
import type { HandInputFrame, InputRigState, InputSourceKind } from '../xr/input-rig.ts';

export type BuildToolId = 'none' | DefenseId | 'repair_tool';

export interface WeaponEnemyTarget extends EnemyPoseInput {
  readonly state?: string;
}

export interface WeaponStepContext {
  readonly enemies: readonly WeaponEnemyTarget[];
  readonly canGrab?: (enemyId: string) => boolean;
  readonly defenses?: readonly DefenseSegment[];
  readonly availableGold?: number;
  readonly arenaWidth?: number;
  readonly arenaDepth?: number;
  readonly keepCenterX?: number;
  readonly keepCenterZ?: number;
  readonly keepHalfExtent?: number;
  readonly keepClearanceRadius?: number;
  readonly arenaWorldMatrix?: THREE.Matrix4 | null;
}

export interface WeaponHitEvent {
  readonly type: 'hit';
  readonly hand: Handedness;
  readonly weaponId: WeaponId;
  readonly enemyId: string;
  readonly zone: HitZone;
  readonly damage: number;
  readonly impulse: readonly [number, number, number];
  readonly hitPosition: readonly [number, number, number];
  readonly isCrit: boolean;
  readonly critMultiplier?: number;
  readonly shockwave?: boolean;
  readonly pinEnemy?: boolean;
}

export interface GrabStartEvent {
  readonly type: 'grab_start';
  readonly hand: Handedness;
  readonly enemyId: string;
}

export interface GrabHoldEvent {
  readonly type: 'grab_hold';
  readonly hand: Handedness;
  readonly enemyId: string;
  readonly position: readonly [number, number, number];
  readonly quaternion: readonly [number, number, number, number];
}

export interface GrabReleaseEvent {
  readonly type: 'grab_release';
  readonly hand: Handedness;
  readonly enemyId: string;
  readonly throwVelocity: readonly [number, number, number];
  readonly angularVelocity: readonly [number, number, number];
}

export interface FistSmashImpactEvent {
  readonly type: 'fist_smash_impact';
  readonly hand: Handedness;
  readonly position: readonly [number, number, number];
  readonly speed: number;
}

export interface ImpaleStartEvent {
  readonly type: 'impale_start';
  readonly hand: Handedness;
  readonly enemyId: string;
  readonly socketIndex: number;
  readonly position: readonly [number, number, number];
}

export interface ImpaleHoldEvent {
  readonly type: 'impale_hold';
  readonly hand: Handedness;
  readonly enemyId: string;
  readonly socketIndex: number;
  readonly position: readonly [number, number, number];
  readonly quaternion: readonly [number, number, number, number];
}

export interface ImpaleLaunchEvent {
  readonly type: 'impale_launch';
  readonly hand: Handedness;
  readonly enemyId: string;
  readonly velocity: readonly [number, number, number];
}

export interface SpearThrowEvent {
  readonly type: 'spear_throw';
  readonly hand: Handedness;
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
}

export interface SpearRecallEvent {
  readonly type: 'spear_recall';
  readonly hand: Handedness;
  readonly fromPosition: readonly [number, number, number];
}

export interface BowNockEvent {
  readonly type: 'bow_nock';
  readonly bowHand: Handedness;
  readonly drawHand: Handedness;
}

export interface ArrowReleaseEvent {
  readonly type: 'arrow_release';
  readonly arrowId: number;
  readonly bowHand: Handedness;
  readonly drawHand: Handedness;
  readonly origin: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
  readonly drawTension: number;
}

export interface ArrowStickEvent {
  readonly type: 'arrow_stick';
  readonly arrowId: number;
  readonly targetKind: 'enemy' | 'defense' | 'surface';
  readonly targetId?: string;
  readonly position: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly durationSec: number;
}

export interface HandgunFireEvent {
  readonly type: 'handgun_fire';
  readonly hand: Handedness;
  readonly origin: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly remainingAmmo: number;
  readonly magazineSize: number;
}

export interface ShellEjectEvent {
  readonly type: 'shell_eject';
  readonly hand: Handedness;
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
}

export interface HandgunReloadStartEvent {
  readonly type: 'handgun_reload_start';
  readonly hand: Handedness;
  readonly quickReload: boolean;
  readonly durationSec: number;
}

export interface HandgunReloadCompleteEvent {
  readonly type: 'handgun_reload_complete';
  readonly hand: Handedness;
  readonly ammo: number;
}

export interface CommitDefensePolylineEvent {
  readonly type: 'commit_defense_polyline';
  readonly defenseId: DefenseId;
  readonly points: readonly Vec2XZ[];
}

export interface RepairSegmentEvent {
  readonly type: 'repair_segment';
  readonly segmentId: string;
}

export interface RebuildSegmentEvent {
  readonly type: 'rebuild_segment';
  readonly segmentId: string;
}

export interface WeaponHapticEvent {
  readonly type: 'haptic';
  readonly hand: Handedness;
  readonly preset: HapticPreset;
}

export type P6ReloadableWeaponId = Extract<P6WeaponId, 'machine_gun' | 'shotgun'>;
export type MeleeBladeWeaponId = Extract<P6WeaponId, 'sword' | 'battle_axe'>;
export type GrenadeDetonationMode = 'fuse' | 'impact';

export interface MachineGunFireEvent {
  readonly type: 'machine_gun_fire';
  readonly hand: Handedness;
  readonly origin: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly tracerSlot: number;
  readonly remainingAmmo: number;
  readonly magazineSize: number;
  readonly heat: number;
}

export interface MachineGunOverheatEvent {
  readonly type: 'machine_gun_overheat';
  readonly hand: Handedness;
  readonly vented: boolean;
}

export interface P6WeaponReloadStartEvent {
  readonly type: 'p6_reload_start';
  readonly hand: Handedness;
  readonly weaponId: P6ReloadableWeaponId;
  readonly method: 'auto' | 'pump' | 'wrist_snap';
  readonly durationSec: number;
}

export interface P6WeaponReloadCompleteEvent {
  readonly type: 'p6_reload_complete';
  readonly hand: Handedness;
  readonly weaponId: P6ReloadableWeaponId;
  readonly ammo: number;
}

export interface BladeSwingEvent {
  readonly type: 'blade_swing';
  readonly hand: Handedness;
  readonly weaponId: MeleeBladeWeaponId;
  readonly tipPosition: readonly [number, number, number];
  readonly speed: number;
  readonly edgeAligned: boolean;
}

export interface ShotgunBlastEvent {
  readonly type: 'shotgun_blast';
  readonly hand: Handedness;
  readonly origin: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly pelletCount: number;
  readonly remainingAmmo: number;
  readonly magazineSize: number;
}

export interface GrenadeIgniteEvent {
  readonly type: 'grenade_ignite';
  readonly hand: Handedness;
  readonly position: readonly [number, number, number];
  readonly fuseSec: number;
  readonly mode: GrenadeDetonationMode;
}

export interface GrenadeThrowEvent {
  readonly type: 'grenade_throw';
  readonly hand: Handedness;
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
}

export interface GrenadeDetonateEvent {
  readonly type: 'grenade_detonate';
  readonly hand: Handedness;
  readonly position: readonly [number, number, number];
  readonly radiusMeters: number;
  readonly trigger: 'fuse' | 'impact';
  readonly enemiesCaught: number;
}

export type WeaponCombatEvent =
  | WeaponHitEvent
  | GrabStartEvent
  | GrabHoldEvent
  | GrabReleaseEvent
  | FistSmashImpactEvent
  | ImpaleStartEvent
  | ImpaleHoldEvent
  | ImpaleLaunchEvent
  | SpearThrowEvent
  | SpearRecallEvent
  | BowNockEvent
  | ArrowReleaseEvent
  | ArrowStickEvent
  | HandgunFireEvent
  | ShellEjectEvent
  | HandgunReloadStartEvent
  | HandgunReloadCompleteEvent
  | CommitDefensePolylineEvent
  | RepairSegmentEvent
  | RebuildSegmentEvent
  | WeaponHapticEvent
  | MachineGunFireEvent
  | MachineGunOverheatEvent
  | P6WeaponReloadStartEvent
  | P6WeaponReloadCompleteEvent
  | BladeSwingEvent
  | ShotgunBlastEvent
  | GrenadeIgniteEvent
  | GrenadeThrowEvent
  | GrenadeDetonateEvent;

export const EMPTY_WEAPON_EVENTS: readonly WeaponCombatEvent[] = Object.freeze([]);

export function otherHandedness(hand: Handedness): Handedness {
  return hand === 'left' ? 'right' : 'left';
}

export function isEnemyTargetAlive(enemy: WeaponEnemyTarget): boolean {
  return enemy.state !== 'dead';
}

export function getEnemyHeightMeters(archetype: EnemyArchetypeId): number {
  return getEnemySpec(archetype)?.heightMeters ?? 0.15;
}

/**
 * Computes squared distance from a 3D point `(px, py, pz)` to an enemy's vertical
 * torso/spine segment `[enemy.y, enemy.y + heightMeters]`.
 */
export function distanceSqToEnemySpine(
  px: number,
  py: number,
  pz: number,
  enemy: EnemyPoseInput,
): number {
  const height = getEnemyHeightMeters(enemy.archetype);
  const clampedY = Math.min(enemy.y + height, Math.max(enemy.y, py));
  const dx = px - enemy.x;
  const dy = py - clampedY;
  const dz = pz - enemy.z;
  return dx * dx + dy * dy + dz * dz;
}

interface MutableGesture {
  tracked: boolean;
  sourceKind: InputSourceKind;
  handedness: Handedness;
  readonly wristPosition: THREE.Vector3;
  readonly wristQuaternion: THREE.Quaternion;
  readonly palmNormal: THREE.Vector3;
  readonly aimOrigin: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  pinchActive: boolean;
  pinchStrength: number;
  readonly pinchMidpoint: THREE.Vector3;
  fistActive: boolean;
  fistStrength: number;
  pistolPoseActive: boolean;
  triggerCurl: number;
  openPalmUp: boolean;
  thumbIndexSpanActive: boolean;
  readonly thumbTip: THREE.Vector3;
  readonly indexTip: THREE.Vector3;
  thumbIndexSpanMeters: number;
}

interface MutableVelocity {
  readonly linear: THREE.Vector3;
  readonly angular: THREE.Vector3;
  speed: number;
}

interface MutableHandFrame {
  readonly gesture: MutableGesture;
  readonly currentVelocity: MutableVelocity;
  readonly releaseVelocity: MutableVelocity;
  sourceKind: InputSourceKind;
  tracked: boolean;
}

interface MutableInputState {
  readonly left: MutableHandFrame;
  readonly right: MutableHandFrame;
  activeInputKind: InputSourceKind;
  dominantHand: Handedness;
}

function createMutableGesture(handedness: Handedness): MutableGesture {
  return {
    tracked: false,
    sourceKind: 'none',
    handedness,
    wristPosition: new THREE.Vector3(),
    wristQuaternion: new THREE.Quaternion(),
    palmNormal: new THREE.Vector3(),
    aimOrigin: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(),
    pinchActive: false,
    pinchStrength: 0,
    pinchMidpoint: new THREE.Vector3(),
    fistActive: false,
    fistStrength: 0,
    pistolPoseActive: false,
    triggerCurl: 0,
    openPalmUp: false,
    thumbIndexSpanActive: false,
    thumbTip: new THREE.Vector3(),
    indexTip: new THREE.Vector3(),
    thumbIndexSpanMeters: 0,
  };
}

function createMutableVelocity(): MutableVelocity {
  return {
    linear: new THREE.Vector3(),
    angular: new THREE.Vector3(),
    speed: 0,
  };
}

function createMutableHandFrame(handedness: Handedness): MutableHandFrame {
  return {
    gesture: createMutableGesture(handedness),
    currentVelocity: createMutableVelocity(),
    releaseVelocity: createMutableVelocity(),
    sourceKind: 'none',
    tracked: false,
  };
}

function copyVelocityWithRotation(
  src: VelocitySample,
  dst: MutableVelocity,
  invQuat: THREE.Quaternion,
  applyRotation: boolean,
): void {
  dst.linear.copy(src.linear);
  dst.angular.copy(src.angular);
  if (applyRotation) {
    dst.linear.applyQuaternion(invQuat);
    dst.angular.applyQuaternion(invQuat);
  }
  dst.speed = src.speed;
}

function copyDirectionWithRotation(
  src: THREE.Vector3,
  dst: THREE.Vector3,
  invQuat: THREE.Quaternion,
  applyRotation: boolean,
): void {
  dst.copy(src);
  if (applyRotation && dst.lengthSq() > 1e-10) {
    dst.applyQuaternion(invQuat).normalize();
  }
}

function transformHandFrame(
  src: HandInputFrame,
  dst: MutableHandFrame,
  invMatrix: THREE.Matrix4,
  invQuat: THREE.Quaternion,
  applyTransform: boolean,
): void {
  const sg: HandGestureSnapshot = src.gesture;
  const dg = dst.gesture;

  dg.tracked = sg.tracked;
  dg.sourceKind = sg.sourceKind;
  dg.handedness = sg.handedness;
  dg.pinchActive = sg.pinchActive;
  dg.pinchStrength = sg.pinchStrength;
  dg.fistActive = sg.fistActive;
  dg.fistStrength = sg.fistStrength;
  dg.pistolPoseActive = sg.pistolPoseActive;
  dg.triggerCurl = sg.triggerCurl;
  dg.openPalmUp = sg.openPalmUp;
  dg.thumbIndexSpanActive = sg.thumbIndexSpanActive;
  dg.thumbIndexSpanMeters = sg.thumbIndexSpanMeters;

  dg.wristPosition.copy(sg.wristPosition);
  dg.wristQuaternion.copy(sg.wristQuaternion);
  dg.aimOrigin.copy(sg.aimOrigin);
  dg.pinchMidpoint.copy(sg.pinchMidpoint);
  dg.thumbTip.copy(sg.thumbTip);
  dg.indexTip.copy(sg.indexTip);

  if (applyTransform) {
    dg.wristPosition.applyMatrix4(invMatrix);
    dg.aimOrigin.applyMatrix4(invMatrix);
    dg.pinchMidpoint.applyMatrix4(invMatrix);
    dg.thumbTip.applyMatrix4(invMatrix);
    dg.indexTip.applyMatrix4(invMatrix);
    dg.wristQuaternion.premultiply(invQuat).normalize();
  }

  copyDirectionWithRotation(sg.palmNormal, dg.palmNormal, invQuat, applyTransform);
  copyDirectionWithRotation(sg.aimDirection, dg.aimDirection, invQuat, applyTransform);
  copyVelocityWithRotation(src.currentVelocity, dst.currentVelocity, invQuat, applyTransform);
  copyVelocityWithRotation(src.releaseVelocity, dst.releaseVelocity, invQuat, applyTransform);

  dst.sourceKind = src.sourceKind;
  dst.tracked = src.tracked;
}

export interface ArenaInputTransformer {
  transform(worldInput: InputRigState, arenaWorldMatrix?: THREE.Matrix4 | null): InputRigState;
}

/**
 * Creates a zero-allocation transformer that converts world-space {@link InputRigState}
 * frames into arena-local coordinates (tabletop at `Y = 0`).
 */
export function createArenaInputTransformer(): ArenaInputTransformer {
  const output: MutableInputState = {
    left: createMutableHandFrame('left'),
    right: createMutableHandFrame('right'),
    activeInputKind: 'none',
    dominantHand: 'right',
  };
  const invMatrix = new THREE.Matrix4();
  const invQuat = new THREE.Quaternion();
  const scratchPos = new THREE.Vector3();
  const scratchScale = new THREE.Vector3(1, 1, 1);

  return {
    transform(worldInput, arenaWorldMatrix) {
      let applyTransform = false;
      if (arenaWorldMatrix) {
        const det = arenaWorldMatrix.determinant();
        if (Math.abs(det) > 1e-10) {
          invMatrix.copy(arenaWorldMatrix).invert();
          invMatrix.decompose(scratchPos, invQuat, scratchScale);
          if (invQuat.lengthSq() > 1e-10) {
            invQuat.normalize();
          } else {
            invQuat.identity();
          }
          applyTransform = true;
        }
      }

      transformHandFrame(worldInput.left, output.left, invMatrix, invQuat, applyTransform);
      transformHandFrame(worldInput.right, output.right, invMatrix, invQuat, applyTransform);
      output.activeInputKind = worldInput.activeInputKind;
      output.dominantHand = worldInput.dominantHand;
      return output as InputRigState;
    },
  };
}

const _weaponUpScratch = new THREE.Vector3();

/**
 * Computes a held weapon's true local +Y (up) axis orthogonal to `forward` so weapons roll 1:1
 * with the player's controller or optical hand without gimbal-lock twist.
 */
export function resolveWeaponUpVector(
  gesture: HandGestureSnapshot,
  forward: THREE.Vector3,
  outUp: THREE.Vector3,
): THREE.Vector3 {
  _weaponUpScratch.set(0, 1, 0).applyQuaternion(gesture.wristQuaternion);

  _weaponUpScratch.addScaledVector(forward, -_weaponUpScratch.dot(forward));
  if (_weaponUpScratch.lengthSq() < 1e-6) {
    _weaponUpScratch.set(0, 1, 0).addScaledVector(forward, -forward.y);
    if (_weaponUpScratch.lengthSq() < 1e-6) {
      _weaponUpScratch.set(1, 0, 0).addScaledVector(forward, -forward.x);
    }
  }
  return outUp.copy(_weaponUpScratch).normalize();
}
