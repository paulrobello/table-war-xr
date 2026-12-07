import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { DEFENSE_BY_ID, type P6DefenseId } from '../content/defenses.ts';
import { ENEMY_BY_ID, type EnemyArchetypeId, type SeverZone } from '../content/enemies.ts';
import { ENEMY_ANATOMY_PART_SPECS } from '../physics/hand-colliders.ts';
import type { RagdollBoneTransformInput } from '../physics/ragdoll-pool.ts';
import {
  type ActiveRagdollSnapshot,
  type ActiveSeveredPartSnapshot,
  RAGDOLL_PART_NAMES,
  type RagdollPartName,
} from '../physics/ragdoll-pool.ts';
import type { EnemyState, SimEnemy } from '../sim/combat-engine.ts';
import { ENEMY_STUMP_CAP_NAMES, type EnemyStumpCapName } from './asset-loader.ts';
import { type RuntimeAssetManifest, resolvePromotedModelUrl } from './asset-manifest.ts';
import {
  BLOCKOUT_DIMENSIONS,
  type BlockoutPromotedOverrides,
  type BlockoutRenderer,
  type BlockoutRendererOptions,
  type BlockoutSyncState,
  createBlockoutRenderer,
  type P6WeaponModelId,
} from './blockouts.ts';
import {
  bindRiftApertureMesh,
  createRiftPortalMaterial,
  type RiftPortalMaterialHandle,
} from './portal-shader.ts';
import {
  type PrecompileOptions,
  type PrecompileRendererLike,
  type PrecompileResult,
  precompileSceneShaders,
} from './precompile.ts';
import { createVrWarRoomEnvironment, type WarRoomMaterialKit } from './vr-war-room.ts';

export const ENEMY_ARCHETYPE_IDS: readonly EnemyArchetypeId[] = Object.freeze([
  'goblin_raider',
  'orc_marauder',
  'skeleton_sapper',
  'troll_brute',
]);

export const ENEMY_CLIP_NAMES = [
  'idle',
  'run',
  'climb_edge',
  'attack_wall',
  'attack_keep',
  'flinch',
] as const;
export type EnemyClipName = (typeof ENEMY_CLIP_NAMES)[number];

export const DEFENSE_STATE_MODEL_IDS = [
  'wooden_fence_intact',
  'wooden_fence_splintered',
  'wooden_fence_breached',
  'wooden_wall_intact',
  'wooden_wall_splintered',
  'wooden_wall_breached',
] as const;
export type DefenseStateModelId = (typeof DEFENSE_STATE_MODEL_IDS)[number];

export const PROMOTED_ENTITY_MODEL_IDS = [
  'keep',
  'rift_portal',
  ...DEFENSE_STATE_MODEL_IDS,
  'defense_corner_post',
  'spear',
  'bow',
  'arrow',
  'handgun',
  'shell',
  ...ENEMY_ARCHETYPE_IDS,
] as const;
export type PromotedEntityModelId = (typeof PROMOTED_ENTITY_MODEL_IDS)[number];

export type { P6WeaponModelId, P6WeaponPose } from './blockouts.ts';

export const P6_WEAPON_MODEL_IDS: readonly P6WeaponModelId[] = Object.freeze([
  'machine_gun',
  'sword',
  'battle_axe',
  'shotgun',
  'grenade',
]);

export const P6_DEFENSE_MODEL_IDS = [
  'chain_link_intact',
  'chain_link_torn_mesh',
  'chain_link_collapsed_breach',
  'stone_wall_intact',
  'stone_wall_cracked_masonry',
  'stone_wall_rubble_breach',
  'spike_trap',
  'barbed_wire',
  'ballista_turret',
] as const;
export type P6DefenseModelId = (typeof P6_DEFENSE_MODEL_IDS)[number];

/**
 * Phase 6 promoted GLBs, kept separate from `PROMOTED_ENTITY_MODEL_IDS` so the Phase 4 load
 * contract (and its tests) stay unchanged; `loadPromotedAssets` loads both lists.
 */
export const P6_PROMOTED_MODEL_IDS = [
  'machine_gun',
  'sword',
  'battle_axe',
  'shotgun',
  'grenade',
  ...P6_DEFENSE_MODEL_IDS,
] as const;
export type P6PromotedModelId = (typeof P6_PROMOTED_MODEL_IDS)[number];
export type AnyPromotedModelId = PromotedEntityModelId | P6PromotedModelId;

interface P6DefenseVisual {
  readonly intact: P6DefenseModelId;
  readonly splintered: P6DefenseModelId;
  readonly breached: P6DefenseModelId;
  /** Single-model traps/turrets: a breached segment shows its model flattened into wreckage. */
  readonly flattenBreached: boolean;
}

export const P6_DEFENSE_VISUALS: Readonly<Record<P6DefenseId, P6DefenseVisual>> = Object.freeze({
  chain_link: {
    intact: 'chain_link_intact',
    splintered: 'chain_link_torn_mesh',
    breached: 'chain_link_collapsed_breach',
    flattenBreached: false,
  },
  stone_wall: {
    intact: 'stone_wall_intact',
    splintered: 'stone_wall_cracked_masonry',
    breached: 'stone_wall_rubble_breach',
    flattenBreached: false,
  },
  spike_trap: {
    intact: 'spike_trap',
    splintered: 'spike_trap',
    breached: 'spike_trap',
    flattenBreached: true,
  },
  barbed_wire: {
    intact: 'barbed_wire',
    splintered: 'barbed_wire',
    breached: 'barbed_wire',
    flattenBreached: true,
  },
  ballista_turret: {
    intact: 'ballista_turret',
    splintered: 'ballista_turret',
    breached: 'ballista_turret',
    flattenBreached: true,
  },
});
const P6_DEFENSE_IDS = Object.keys(P6_DEFENSE_VISUALS) as P6DefenseId[];
/** Y scale of a breached single-model trap/turret: a flattened wreck marking the rebuild spot. */
export const P6_BREACHED_FLATTEN_Y = 0.3;

export const WEAPON_SOCKET_NAMES = [
  'gripSocket',
  'tipSocket',
  'impaleSocket0',
  'impaleSocket1',
  'thumbSocket',
  'indexSocket',
  'stringMidSocket',
  'muzzleSocket',
  'ejectSocket',
  'nockSocket',
] as const;
export type WeaponSocketName = (typeof WEAPON_SOCKET_NAMES)[number];
export type WeaponSocketOwner = 'spear' | 'bow' | 'handgun' | 'arrow';

/** Glb bone/mesh suffix per ragdoll body (`arm_l` ↔ `left_arm`, …). */
export const PART_BONE_NAMES: Readonly<Record<RagdollPartName, string>> = Object.freeze({
  torso: 'torso',
  head: 'head',
  left_arm: 'arm_l',
  right_arm: 'arm_r',
  left_leg: 'leg_l',
  right_leg: 'leg_r',
});

export const SEVER_ZONE_STUMPS: Readonly<Record<SeverZone, readonly EnemyStumpCapName[]>> =
  Object.freeze({
    head: ['stump_neck'],
    left_arm: ['stump_shoulder_l'],
    right_arm: ['stump_shoulder_r'],
    left_leg: ['stump_hip_l'],
    right_leg: ['stump_hip_r'],
    torso_split: ['stump_hip_l', 'stump_hip_r'],
  });

/** Clip played for each live enemy sim state (`grabbed`/`ragdoll_stunned` run on the ragdoll). */
export const ENEMY_STATE_CLIPS: Readonly<Record<EnemyState, EnemyClipName>> = Object.freeze({
  spawning: 'idle',
  climbing_edge: 'climb_edge',
  marching: 'run',
  attacking_segment: 'attack_wall',
  attacking_keep: 'attack_keep',
  grabbed: 'flinch',
  ragdoll_stunned: 'flinch',
  dead: 'idle',
});

// Covers the p95 per-archetype count in any 24-spawn window of `generateWavePlan` (waves 1-30,
// 200 seeds: goblin 13, orc 10, sapper 8, troll 3); rarer peaks clone rigs at spawn time.
const ENEMY_PREWARM: Readonly<Record<EnemyArchetypeId, number>> = {
  goblin_raider: 16,
  orc_marauder: 10,
  skeleton_sapper: 8,
  troll_brute: 4,
};

const CLIP_FADE_SEC = 0.15;
const COLLAPSED_BONE_SCALE = 1e-4;
const BOW_REST_SPAN = 0.12;

export interface PromotedGltfAsset {
  readonly scene: THREE.Object3D;
  readonly animations: readonly THREE.AnimationClip[];
}

export interface PromotedAssetSource {
  loadGltf(url: string): Promise<PromotedGltfAsset>;
}

export interface PromotedLoadReport {
  readonly loaded: readonly AnyPromotedModelId[];
  readonly failed: readonly AnyPromotedModelId[];
  readonly missing: readonly PromotedEntityModelId[];
  /** Phase 6 ids absent from the manifest (skipped; their blockout fallback stays). */
  readonly missingP6: readonly P6PromotedModelId[];
}

export interface EntityRendererOptions extends BlockoutRendererOptions {
  readonly prewarmEnemyRigs?: boolean;
}

export interface EntityRenderStats {
  readonly promotedDrawCalls: number;
  readonly promotedTriangles: number;
  readonly aliveRigs: number;
  readonly ragdollRigs: number;
  readonly severedRigs: number;
  readonly pooledRigs: number;
}

export interface KeepDamageUniforms {
  readonly uKeepDamage: THREE.IUniform<number>;
  readonly uKeepFlash: THREE.IUniform<number>;
  readonly uKeepTime: THREE.IUniform<number>;
}

export interface EntityPrecompileVariants {
  readonly objects: readonly THREE.Object3D[];
  dispose(): void;
}

export interface EntityRenderer extends BlockoutRenderer {
  readonly blockouts: BlockoutRenderer;
  readonly promotedRoot: THREE.Group;
  readonly portalMaterial: RiftPortalMaterialHandle;
  readonly keepDamageUniforms: KeepDamageUniforms;
  readonly installedModels: ReadonlySet<AnyPromotedModelId>;
  installTemplate(id: AnyPromotedModelId, asset: PromotedGltfAsset): boolean;
  loadPromotedAssets(
    source: PromotedAssetSource,
    manifest: RuntimeAssetManifest,
  ): Promise<PromotedLoadReport>;
  update(dt: number): void;
  triggerPortalSurge(strength?: number): void;
  getSocketWorldPosition(
    owner: WeaponSocketOwner,
    socket: WeaponSocketName,
    target: THREE.Vector3,
  ): boolean;
  getTemplate(id: AnyPromotedModelId): THREE.Object3D | null;
  captureRagdollPose(
    enemyId: string,
  ): Partial<Record<RagdollPartName, RagdollBoneTransformInput>> | null;
  getEnemyRigRoot(enemyId: string): THREE.Object3D | null;
  getSeveredRigRoot(severedSlotId: number): THREE.Object3D | null;
  stats(): EntityRenderStats;
  createPrecompileVariants(warRoomKit?: WarRoomMaterialKit | null): EntityPrecompileVariants;
}

type MaterialWrapper = <T extends THREE.Material>(material: T) => T;

interface EnemyTemplate {
  readonly archetype: EnemyArchetypeId;
  readonly alive: THREE.Object3D;
  readonly severed: THREE.Object3D;
  readonly clips: Readonly<Partial<Record<EnemyClipName, THREE.AnimationClip>>>;
  readonly bodyMaterial: THREE.Material;
  readonly flashMaterial: THREE.Material;
  /** `inverse(ragdollBodyRest_p) * boneRest_p`, model space at yaw 0. */
  readonly offsets: Readonly<Record<RagdollPartName, THREE.Matrix4>>;
  readonly offsetInverses: Readonly<Record<RagdollPartName, THREE.Matrix4>>;
  readonly torsoParentInverse: THREE.Matrix4;
  readonly ownedGeometries: readonly THREE.BufferGeometry[];
  readonly ownedMaterials: readonly THREE.Material[];
}

type RigMode = 'alive' | 'ragdoll' | 'severed';

interface EnemyRig {
  readonly archetype: EnemyArchetypeId;
  readonly kind: 'alive' | 'severed';
  readonly root: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer | null;
  readonly actions: Partial<Record<EnemyClipName, THREE.AnimationAction>>;
  readonly bones: Record<RagdollPartName, THREE.Object3D>;
  readonly stumps: Partial<Record<EnemyStumpCapName, THREE.Object3D>>;
  readonly body: THREE.SkinnedMesh | null;
  readonly limbMeshes: Partial<Record<RagdollPartName, THREE.Mesh>>;
  ownerKey: string;
  ownerSlot: number;
  stamp: number;
  mode: RigMode;
  currentClip: EnemyClipName | null;
}

interface PortalAttachment {
  readonly slotRoot: THREE.Object3D;
  readonly visual: THREE.Object3D;
}

const PART_SPEC_BY_NAME = (() => {
  const out = {} as Record<RagdollPartName, (typeof ENEMY_ANATOMY_PART_SPECS)[number]>;
  for (const spec of ENEMY_ANATOMY_PART_SPECS) out[spec.part] = spec;
  return out;
})();

function isEnemyArchetype(id: string): id is EnemyArchetypeId {
  return (ENEMY_ARCHETYPE_IDS as readonly string[]).includes(id);
}

function isDefenseStateModel(id: string): id is DefenseStateModelId {
  return (DEFENSE_STATE_MODEL_IDS as readonly string[]).includes(id);
}

function isP6DefenseModel(id: string): id is P6DefenseModelId {
  return (P6_DEFENSE_MODEL_IDS as readonly string[]).includes(id);
}

function isP6WeaponModel(id: string): id is P6WeaponModelId {
  return (P6_WEAPON_MODEL_IDS as readonly string[]).includes(id);
}

function isP6Defense(id: string): id is P6DefenseId {
  return Object.hasOwn(P6_DEFENSE_VISUALS, id);
}

function wrapObjectMaterials(root: THREE.Object3D, wrap: MaterialWrapper | null): void {
  if (!wrap) return;
  root.traverse((obj) => {
    if (obj.userData.skipArenaOcclusion) return;
    if (obj instanceof THREE.Mesh) {
      obj.material = Array.isArray(obj.material)
        ? obj.material.map((m) => wrap(m))
        : wrap(obj.material);
    }
  });
}

function setShadowFlags(root: THREE.Object3D, cast: boolean, receive: boolean): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = cast;
      obj.receiveShadow = receive;
    }
  });
}

function firstMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!found && obj instanceof THREE.Mesh) found = obj;
  });
  return found;
}

const _chain = new THREE.Matrix4();

/** Matrix of `node` relative to `root` from current local TRS (no `matrixWorld` dependency). */
function modelMatrixOf(
  node: THREE.Object3D,
  root: THREE.Object3D,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  out.identity();
  for (let n: THREE.Object3D | null = node; n && n !== root; n = n.parent) {
    _chain.compose(n.position, n.quaternion, n.scale);
    out.premultiply(_chain);
  }
  return out;
}

export function createKeepDamageUniforms(): KeepDamageUniforms {
  return {
    uKeepDamage: { value: 0 },
    uKeepFlash: { value: 0 },
    uKeepTime: { value: 0 },
  };
}

/**
 * Adds the Keep's HP-driven ember-crack progression to its promoted PBR material: object-space
 * fractal crack veins spread with `uKeepDamage` (0 = pristine, 1 = destroyed), char the stone
 * and glow torch-amber, while `uKeepFlash` adds a hot hit flash. Must run on the raw material
 * before occlusion wrapping so the wrapped clones inherit the patch and the shared uniforms.
 */
export function patchKeepDamageMaterial(
  material: THREE.MeshStandardMaterial,
  uniforms: KeepDamageUniforms,
): THREE.MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uKeepDamage = uniforms.uKeepDamage;
    shader.uniforms.uKeepFlash = uniforms.uKeepFlash;
    shader.uniforms.uKeepTime = uniforms.uKeepTime;
    shader.vertexShader = `varying vec3 vKeepObjPos;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vKeepObjPos = position;',
    )}`;
    shader.fragmentShader = `uniform float uKeepDamage;
uniform float uKeepFlash;
uniform float uKeepTime;
varying vec3 vKeepObjPos;
float keepHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float keepNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(keepHash(i), keepHash(i + vec3(1, 0, 0)), f.x),
        mix(keepHash(i + vec3(0, 1, 0)), keepHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(keepHash(i + vec3(0, 0, 1)), keepHash(i + vec3(1, 0, 1)), f.x),
        mix(keepHash(i + vec3(0, 1, 1)), keepHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
${shader.fragmentShader.replace(
  '#include <emissivemap_fragment>',
  `#include <emissivemap_fragment>
  {
    vec3 kp = vKeepObjPos * 38.0;
    float veinNoise = keepNoise(kp) * 0.65 + keepNoise(kp * 2.3) * 0.35;
    float vein = 1.0 - smoothstep(0.0, 0.045, abs(veinNoise - 0.5));
    float spread = keepNoise(vKeepObjPos * 9.0 + 3.7);
    float reach = smoothstep(spread - 0.08, spread + 0.08, uKeepDamage * 1.15);
    float crack = vein * reach * step(0.02, uKeepDamage);
    float pulse = 0.65 + 0.35 * sin(uKeepTime * 3.2 + veinNoise * 12.0);
    diffuseColor.rgb *= 1.0 - crack * 0.55 - uKeepDamage * 0.18;
    totalEmissiveRadiance += vec3(1.0, 0.55, 0.16) * crack * pulse * (0.8 + uKeepDamage * 1.6);
    totalEmissiveRadiance += vec3(0.45, 0.09, 0.04) * uKeepFlash * 0.45;
  }`,
)}`;
  };
  material.customProgramCacheKey = () => 'tw-keep-damage-v1';
  return material;
}

/** Strips the enemy emissive map and tints toward a hot crimson-amber for the hit-flash variant. */
function createEnemyFlashMaterial(source: THREE.Material): THREE.Material {
  const flash = source.clone();
  flash.name = `${source.name || 'enemy'}-hit-flash`;
  if (flash instanceof THREE.MeshStandardMaterial) {
    flash.emissiveMap = null;
    flash.emissive.setHex(0xff5a3a);
    flash.emissiveIntensity = 0.85;
  }
  return flash;
}

function computeRestOffsets(
  archetype: EnemyArchetypeId,
  root: THREE.Object3D,
  bones: Record<RagdollPartName, THREE.Object3D>,
): {
  offsets: Record<RagdollPartName, THREE.Matrix4>;
  inverses: Record<RagdollPartName, THREE.Matrix4>;
} {
  const height = ENEMY_BY_ID[archetype].heightMeters;
  const offsets = {} as Record<RagdollPartName, THREE.Matrix4>;
  const inverses = {} as Record<RagdollPartName, THREE.Matrix4>;
  const boneModel = new THREE.Matrix4();
  for (const part of RAGDOLL_PART_NAMES) {
    const spec = PART_SPEC_BY_NAME[part];
    modelMatrixOf(bones[part], root, boneModel);
    const bodyInverse = new THREE.Matrix4().makeTranslation(
      -spec.offsetXRatio * height,
      -spec.offsetYRatio * height,
      -spec.offsetZRatio * height,
    );
    const offset = bodyInverse.multiply(boneModel);
    offsets[part] = offset;
    inverses[part] = offset.clone().invert();
  }
  return { offsets, inverses };
}

function findBones(root: THREE.Object3D): Record<RagdollPartName, THREE.Object3D> | null {
  const bones = {} as Record<RagdollPartName, THREE.Object3D>;
  for (const part of RAGDOLL_PART_NAMES) {
    const bone = root.getObjectByName(PART_BONE_NAMES[part]);
    if (!bone) return null;
    bones[part] = bone;
  }
  return bones;
}

/**
 * Builds an archetype's runtime templates from its promoted GLB: an `alive` template whose six
 * pre-split `mesh_*` skinned parts are merged into one skinned draw (rigid single-bone weights
 * let severed parts collapse by bone scale), and a `severed` template keeping the separate sealed
 * limb meshes for detached-limb physics bodies.
 */
function prepareEnemyTemplate(
  archetype: EnemyArchetypeId,
  asset: PromotedGltfAsset,
  wrap: MaterialWrapper | null,
): EnemyTemplate | null {
  const severed = SkeletonUtils.clone(asset.scene);
  severed.name = `${archetype}-severed-template`;
  severed.updateMatrixWorld(true);
  const bones = findBones(severed);
  if (!bones) return null;

  const limbMeshes: THREE.SkinnedMesh[] = [];
  for (const part of RAGDOLL_PART_NAMES) {
    const mesh = severed.getObjectByName(`mesh_${PART_BONE_NAMES[part]}`);
    if (!(mesh instanceof THREE.SkinnedMesh)) return null;
    limbMeshes.push(mesh);
  }
  const rawMaterial = limbMeshes[0].material as THREE.Material;
  const bodyMaterial = wrap ? wrap(rawMaterial) : rawMaterial;
  const rawFlash = createEnemyFlashMaterial(rawMaterial);
  const flashMaterial = wrap ? wrap(rawFlash) : rawFlash;

  severed.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = false;
      obj.frustumCulled = false;
    }
  });
  wrapObjectMaterials(severed, wrap);
  for (const name of ENEMY_STUMP_CAP_NAMES) {
    const stump = severed.getObjectByName(name);
    if (stump) stump.visible = false;
  }

  const alive = SkeletonUtils.clone(severed);
  alive.name = `${archetype}-alive-template`;
  const aliveLimbs: THREE.SkinnedMesh[] = [];
  for (const part of RAGDOLL_PART_NAMES) {
    const mesh = alive.getObjectByName(`mesh_${PART_BONE_NAMES[part]}`);
    if (mesh instanceof THREE.SkinnedMesh) aliveLimbs.push(mesh);
  }
  const merged = mergeGeometries(
    aliveLimbs.map((m) => m.geometry),
    false,
  );
  if (!merged) return null;
  const body = new THREE.SkinnedMesh(merged, bodyMaterial);
  body.name = `${archetype}-body`;
  body.castShadow = true;
  body.frustumCulled = false;
  const parent = aliveLimbs[0].parent ?? alive;
  parent.add(body);
  body.bind(aliveLimbs[0].skeleton, aliveLimbs[0].bindMatrix);
  for (const limb of aliveLimbs) limb.removeFromParent();

  const clips: Partial<Record<EnemyClipName, THREE.AnimationClip>> = {};
  for (const clip of asset.animations) {
    if ((ENEMY_CLIP_NAMES as readonly string[]).includes(clip.name)) {
      clips[clip.name as EnemyClipName] = clip;
    }
  }

  const { offsets, inverses } = computeRestOffsets(archetype, severed, bones);
  const torsoParentInverse = new THREE.Matrix4();
  if (bones.torso.parent) {
    modelMatrixOf(bones.torso.parent, severed, torsoParentInverse).invert();
  }

  return {
    archetype,
    alive,
    severed,
    clips,
    bodyMaterial,
    flashMaterial,
    offsets,
    offsetInverses: inverses,
    torsoParentInverse,
    ownedGeometries: [merged],
    ownedMaterials: [rawFlash],
  };
}

function createRig(template: EnemyTemplate, kind: 'alive' | 'severed'): EnemyRig {
  const root = SkeletonUtils.clone(kind === 'alive' ? template.alive : template.severed);
  root.name = `${template.archetype}-${kind}-rig`;
  root.visible = false;
  const bones = findBones(root) as Record<RagdollPartName, THREE.Object3D>;
  const stumps: Partial<Record<EnemyStumpCapName, THREE.Object3D>> = {};
  for (const name of ENEMY_STUMP_CAP_NAMES) {
    const stump = root.getObjectByName(name);
    if (stump) {
      stump.visible = false;
      stumps[name] = stump;
    }
  }
  const limbMeshes: Partial<Record<RagdollPartName, THREE.Mesh>> = {};
  let body: THREE.SkinnedMesh | null = null;
  if (kind === 'severed') {
    for (const part of RAGDOLL_PART_NAMES) {
      const mesh = root.getObjectByName(`mesh_${PART_BONE_NAMES[part]}`);
      if (mesh instanceof THREE.Mesh) {
        mesh.visible = false;
        limbMeshes[part] = mesh;
      }
    }
    const keg = root.getObjectByName('kegSocket');
    if (keg) keg.visible = false;
  } else {
    const found = root.getObjectByName(`${template.archetype}-body`);
    body = found instanceof THREE.SkinnedMesh ? found : null;
  }

  let mixer: THREE.AnimationMixer | null = null;
  const actions: Partial<Record<EnemyClipName, THREE.AnimationAction>> = {};
  if (kind === 'alive') {
    mixer = new THREE.AnimationMixer(root);
    for (const name of ENEMY_CLIP_NAMES) {
      const clip = template.clips[name];
      if (!clip) continue;
      const action = mixer.clipAction(clip);
      if (name === 'flinch') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      actions[name] = action;
    }
  }

  return {
    archetype: template.archetype,
    kind,
    root,
    mixer,
    actions,
    bones,
    stumps,
    body,
    limbMeshes,
    ownerKey: '',
    ownerSlot: -1,
    stamp: 0,
    mode: kind === 'alive' ? 'alive' : 'severed',
    currentClip: null,
  };
}

function hashUnit(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

/**
 * Creates the Phase 4 promoted-asset entity renderer. It owns the Phase 2 blockout renderer as a
 * graceful fallback (still loading, failed fetch, headless tests) and swaps in each category of
 * promoted Blender GLB visuals the moment its template is installed: the damage-shaded Keep,
 * instanced 3-state fence/wall segments, rift portals with the arcane vortex shader, skinned
 * NLA-animated enemies handing off into the 6-body ragdoll and sealed severed limbs, and
 * socket-bound spear, thumb-index bow with glowing sinew string, arrows, and handgun.
 */
export function createEntityRenderer(
  arenaRoot: THREE.Group,
  options: EntityRendererOptions = {},
): EntityRenderer {
  const blockouts = createBlockoutRenderer(arenaRoot, options);
  const maxWalls = Math.max(1, Math.floor(options.maxWalls ?? 96));
  const maxEnemies = Math.max(1, Math.floor(options.maxEnemies ?? 24));
  const maxRagdolls = Math.max(1, Math.floor(options.maxRagdolls ?? 10));
  const wrap: MaterialWrapper | null =
    options.applyMaterial ?? options.arenaOcclusion?.applyMaterial ?? null;
  const prewarm = options.prewarmEnemyRigs !== false;

  const promotedRoot = new THREE.Group();
  promotedRoot.name = 'table-war-promoted-entities';
  arenaRoot.add(promotedRoot);

  const installed = new Set<AnyPromotedModelId>();
  const templates = new Map<AnyPromotedModelId, THREE.Object3D>();
  const ownedGeometries = new Set<THREE.BufferGeometry>();
  const ownedMaterials = new Set<THREE.Material>();
  const overrides: {
    -readonly [K in keyof BlockoutPromotedOverrides]: BlockoutPromotedOverrides[K];
  } = {
    keep: false,
    fences: false,
    walls: false,
    portals: false,
    spear: false,
    handgun: false,
    bow: false,
    arrows: false,
    enemyArchetypes: new Set<EnemyArchetypeId>(),
    p6Defenses: new Set<P6DefenseId>(),
  };
  let disposed = false;

  const portalMaterial = createRiftPortalMaterial();
  const keepDamageUniforms = createKeepDamageUniforms();

  // Scratch math (zero per-frame allocations)
  const sM = new THREE.Matrix4();
  const sM2 = new THREE.Matrix4();
  const sTorso = new THREE.Matrix4();
  const sTorsoInv = new THREE.Matrix4();
  const sPos = new THREE.Vector3();
  const sQuat = new THREE.Quaternion();
  const sScale = new THREE.Vector3(1, 1, 1);
  const sEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const sA = new THREE.Vector3();
  const sB = new THREE.Vector3();
  const sC = new THREE.Vector3();
  const plusY = new THREE.Vector3(0, 1, 0);
  const unitScale = new THREE.Vector3(1, 1, 1);

  // =========================================================================
  // Keep
  // =========================================================================
  let keepVisual: THREE.Object3D | null = null;

  function installKeep(asset: PromotedGltfAsset): boolean {
    const visual = asset.scene.clone(true);
    visual.name = 'promoted-keep';
    let patched = false;
    visual.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        const raw = obj.material.clone();
        raw.name = 'keep-damage-atlas';
        patchKeepDamageMaterial(raw, keepDamageUniforms);
        ownedMaterials.add(raw);
        obj.material = wrap ? wrap(raw) : raw;
        patched = true;
      }
    });
    if (!patched) return false;
    blockouts.keepGroup.add(visual);
    keepVisual = visual;
    overrides.keep = true;
    return true;
  }

  function syncKeep(state: BlockoutSyncState): void {
    const maxHp = Math.max(1, state.keepMaxHp);
    const ratio = Math.max(0, Math.min(1, state.keepHp / maxHp));
    keepDamageUniforms.uKeepDamage.value = 1 - ratio;
    keepDamageUniforms.uKeepFlash.value = Math.max(
      0,
      Math.min(1, (state.keepHitFlashSec ?? 0) / 0.2),
    );
    keepDamageUniforms.uKeepTime.value = state.timeSec ?? 0;
  }

  // =========================================================================
  // 3-state fences & walls (instanced) + corner posts
  // =========================================================================
  const defenseInstances: Partial<Record<DefenseStateModelId, THREE.InstancedMesh>> = {};
  const defenseCounts: Record<DefenseStateModelId, number> = {
    wooden_fence_intact: 0,
    wooden_fence_splintered: 0,
    wooden_fence_breached: 0,
    wooden_wall_intact: 0,
    wooden_wall_splintered: 0,
    wooden_wall_breached: 0,
  };
  let cornerPosts: THREE.InstancedMesh | null = null;

  function makeInstanced(
    asset: PromotedGltfAsset,
    name: string,
    capacity: number,
    castShadow: boolean,
  ): THREE.InstancedMesh | null {
    const mesh = firstMesh(asset.scene);
    if (!mesh) return null;
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    ownedGeometries.add(geometry);
    const raw = mesh.material as THREE.Material;
    const inst = new THREE.InstancedMesh(geometry, wrap ? wrap(raw) : raw, capacity);
    inst.name = name;
    inst.count = 0;
    inst.visible = false;
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    promotedRoot.add(inst);
    return inst;
  }

  function installDefense(id: DefenseStateModelId, asset: PromotedGltfAsset): boolean {
    const inst = makeInstanced(asset, `promoted-${id}`, maxWalls, !id.endsWith('breached'));
    if (!inst) return false;
    defenseInstances[id] = inst;
    overrides.fences =
      !!defenseInstances.wooden_fence_intact &&
      !!defenseInstances.wooden_fence_splintered &&
      !!defenseInstances.wooden_fence_breached;
    overrides.walls =
      !!defenseInstances.wooden_wall_intact &&
      !!defenseInstances.wooden_wall_splintered &&
      !!defenseInstances.wooden_wall_breached;
    return true;
  }

  function syncDefenses(state: BlockoutSyncState): void {
    for (let i = 0; i < DEFENSE_STATE_MODEL_IDS.length; i += 1) {
      defenseCounts[DEFENSE_STATE_MODEL_IDS[i]] = 0;
    }
    for (let i = 0; i < P6_DEFENSE_MODEL_IDS.length; i += 1) {
      const family = p6DefenseInstances[P6_DEFENSE_MODEL_IDS[i]];
      if (family) family.count = 0;
    }
    let postCount = 0;
    const defs = state.arenaPlaced ? state.defenses : [];
    const fenceDims = BLOCKOUT_DIMENSIONS.wooden_fence;
    const wallDims = BLOCKOUT_DIMENSIONS.wooden_wall;
    const p6Ready = overrides.p6Defenses as ReadonlySet<string>;
    for (let i = 0; i < defs.length; i += 1) {
      const seg = defs[i];
      if (p6Ready.size > 0 && isP6Defense(seg.defenseId) && p6Ready.has(seg.defenseId)) {
        placeP6Segment(seg.defenseId, seg);
        continue;
      }
      const isFence = seg.defenseId === 'wooden_fence' || seg.defenseId === 'chain_link';
      if (isFence ? !overrides.fences : !overrides.walls) continue;
      let id: DefenseStateModelId;
      if (isFence) {
        id =
          seg.state === 'intact'
            ? 'wooden_fence_intact'
            : seg.state === 'splintered'
              ? 'wooden_fence_splintered'
              : 'wooden_fence_breached';
      } else {
        id =
          seg.state === 'intact'
            ? 'wooden_wall_intact'
            : seg.state === 'splintered'
              ? 'wooden_wall_splintered'
              : 'wooden_wall_breached';
      }
      const inst = defenseInstances[id];
      if (!inst || defenseCounts[id] >= maxWalls) continue;
      const nominal = isFence ? fenceDims : wallDims;
      sPos.set(seg.centerX, 0, seg.centerZ);
      sEuler.set(0, seg.yawRadians, 0, 'YXZ');
      sQuat.setFromEuler(sEuler);
      sScale.set(
        seg.widthMeters / nominal.width,
        seg.heightMeters / nominal.height,
        seg.thicknessMeters / nominal.thickness,
      );
      sM.compose(sPos, sQuat, sScale);
      inst.setMatrixAt(defenseCounts[id], sM);
      defenseCounts[id] += 1;

      if (cornerPosts && seg.state !== 'breached' && postCount + 2 <= maxWalls * 2) {
        sPos.set(seg.startX, 0, seg.startZ);
        sM.compose(sPos, sQuat.identity(), unitScale);
        cornerPosts.setMatrixAt(postCount++, sM);
        sPos.set(seg.endX, 0, seg.endZ);
        sM.compose(sPos, sQuat, unitScale);
        cornerPosts.setMatrixAt(postCount++, sM);
      }
    }
    for (let i = 0; i < DEFENSE_STATE_MODEL_IDS.length; i += 1) {
      const id = DEFENSE_STATE_MODEL_IDS[i];
      const inst = defenseInstances[id];
      if (!inst) continue;
      inst.count = defenseCounts[id];
      inst.visible = defenseCounts[id] > 0;
      if (defenseCounts[id] > 0) inst.instanceMatrix.needsUpdate = true;
    }
    if (cornerPosts) {
      cornerPosts.count = postCount;
      cornerPosts.visible = postCount > 0;
      if (postCount > 0) cornerPosts.instanceMatrix.needsUpdate = true;
    }
    for (let i = 0; i < P6_DEFENSE_MODEL_IDS.length; i += 1) {
      const family = p6DefenseInstances[P6_DEFENSE_MODEL_IDS[i]];
      if (!family) continue;
      for (let m = 0; m < family.meshes.length; m += 1) {
        const inst = family.meshes[m];
        inst.count = family.count;
        inst.visible = family.count > 0;
        if (family.count > 0) inst.instanceMatrix.needsUpdate = true;
      }
    }
  }

  // =========================================================================
  // Phase 6 defenses (instanced per GLB mesh per state model, never cast shadows)
  // =========================================================================
  interface P6DefenseInstances {
    readonly meshes: readonly THREE.InstancedMesh[];
    count: number;
  }
  const p6DefenseInstances: Partial<Record<P6DefenseModelId, P6DefenseInstances>> = {};

  function installP6Defense(id: P6DefenseModelId, asset: PromotedGltfAsset): boolean {
    asset.scene.updateMatrixWorld(true);
    const sources: THREE.Mesh[] = [];
    asset.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) sources.push(obj);
    });
    if (sources.length === 0) return false;
    const meshes: THREE.InstancedMesh[] = [];
    for (let i = 0; i < sources.length; i += 1) {
      const src = sources[i];
      const geometry = src.geometry.clone();
      geometry.applyMatrix4(src.matrixWorld);
      ownedGeometries.add(geometry);
      const raw = src.material as THREE.Material;
      const inst = new THREE.InstancedMesh(geometry, wrap ? wrap(raw) : raw, maxWalls);
      inst.name = sources.length === 1 ? `promoted-${id}` : `promoted-${id}-${i}`;
      inst.count = 0;
      inst.visible = false;
      inst.frustumCulled = false;
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      promotedRoot.add(inst);
      meshes.push(inst);
    }
    p6DefenseInstances[id] = { meshes, count: 0 };
    const ready = overrides.p6Defenses as Set<P6DefenseId>;
    for (const family of P6_DEFENSE_IDS) {
      const v = P6_DEFENSE_VISUALS[family];
      if (
        p6DefenseInstances[v.intact] &&
        p6DefenseInstances[v.splintered] &&
        p6DefenseInstances[v.breached]
      ) {
        ready.add(family);
      }
    }
    return true;
  }

  function placeP6Segment(
    defenseId: P6DefenseId,
    seg: BlockoutSyncState['defenses'][number],
  ): void {
    const visual = P6_DEFENSE_VISUALS[defenseId];
    const modelId = visual[seg.state];
    const family = p6DefenseInstances[modelId];
    if (!family || family.count >= maxWalls) return;
    const spec = DEFENSE_BY_ID[defenseId];
    const flatten = visual.flattenBreached && seg.state === 'breached' ? P6_BREACHED_FLATTEN_Y : 1;
    sPos.set(seg.centerX, 0, seg.centerZ);
    sEuler.set(0, seg.yawRadians, 0, 'YXZ');
    sQuat.setFromEuler(sEuler);
    sScale.set(
      seg.widthMeters / spec.segmentWidthMeters,
      (seg.heightMeters / spec.heightMeters) * flatten,
      seg.thicknessMeters / spec.thicknessMeters,
    );
    sM.compose(sPos, sQuat, sScale);
    for (let m = 0; m < family.meshes.length; m += 1)
      family.meshes[m].setMatrixAt(family.count, sM);
    family.count += 1;
  }

  // =========================================================================
  // Phase 6 held weapons (grip-origin GLBs, blade/barrel along +Z, authored at table scale)
  // =========================================================================
  const p6WeaponHolders: Partial<Record<P6WeaponModelId, THREE.Group>> = {};
  const p6LastRight = new THREE.Vector3(1, 0, 0);

  function installP6Weapon(id: P6WeaponModelId, asset: PromotedGltfAsset): boolean {
    if (!firstMesh(asset.scene)) return false;
    const holder = new THREE.Group();
    holder.name = `promoted-p6-weapon-${id}`;
    holder.visible = false;
    const visual = asset.scene.clone(true);
    visual.name = `promoted-${id}`;
    // Seat each GLB grip cleanly in the hand/controller and orient blades downward for chopping.
    if (id === 'battle_axe') {
      visual.rotation.z = Math.PI;
      visual.position.set(0, 0, 0.04);
    } else if (id === 'sword') {
      visual.position.set(0, 0, 0.05);
    }
    setShadowFlags(visual, false, false);
    wrapObjectMaterials(visual, wrap);
    holder.add(visual);
    promotedRoot.add(holder);
    p6WeaponHolders[id] = holder;
    return true;
  }

  function syncP6Weapons(state: BlockoutSyncState): void {
    const pose = state.arenaPlaced ? (state.p6WeaponPose ?? null) : null;
    for (let i = 0; i < P6_WEAPON_MODEL_IDS.length; i += 1) {
      const id = P6_WEAPON_MODEL_IDS[i];
      const holder = p6WeaponHolders[id];
      if (!holder) continue;
      if (!pose || pose.modelId !== id) {
        holder.visible = false;
        continue;
      }
      holder.visible = true;
      holder.position.copy(pose.position);
      // Basis: +Z along forward, +Y aligned with the hand/controller's rolled up axis (or world +Y
      // when omitted); near-collinear inputs reuse last frame's right axis to avoid singularity spin.
      sC.copy(pose.forward);
      if (sC.lengthSq() < 1e-8) sC.set(0, 0, -1);
      sC.normalize();
      const desiredUp = pose.up && pose.up.lengthSq() > 1e-6 ? pose.up : plusY;
      sA.crossVectors(desiredUp, sC);
      if (sA.lengthSq() < 0.01) {
        sA.copy(p6LastRight).addScaledVector(sC, -p6LastRight.dot(sC));
        if (sA.lengthSq() < 1e-8) sA.set(1, 0, 0).addScaledVector(sC, -sC.x);
      }
      sA.normalize();
      p6LastRight.copy(sA);
      sB.crossVectors(sC, sA);
      sM.makeBasis(sA, sB, sC);
      holder.quaternion.setFromRotationMatrix(sM);
    }
  }

  // =========================================================================
  // Rift portals
  // =========================================================================
  const portalAttachments: PortalAttachment[] = [];
  const portalVoidShape = new THREE.Shape();
  portalVoidShape.moveTo(-0.103, 0.002);
  portalVoidShape.lineTo(0.103, 0.002);
  portalVoidShape.lineTo(0.103, 0.17);
  portalVoidShape.absarc(0, 0.17, 0.103, 0, Math.PI, false);
  portalVoidShape.closePath();
  const portalVoidGeo = new THREE.ExtrudeGeometry(portalVoidShape, {
    depth: 0.036,
    bevelEnabled: false,
    curveSegments: 20,
  });
  portalVoidGeo.translate(0, 0, -0.034);
  ownedGeometries.add(portalVoidGeo);
  const portalVoidMat = new THREE.MeshBasicMaterial({
    name: 'rift-portal-void-liner',
    color: 0x0b0416,
    side: THREE.DoubleSide,
  });
  ownedMaterials.add(portalVoidMat);

  function installPortal(asset: PromotedGltfAsset): boolean {
    let index = 0;
    for (;;) {
      const slotRoot = blockouts.root.getObjectByName(`rift-portal-${index}`);
      if (!slotRoot) break;
      const visual = asset.scene.clone(true);
      visual.name = `promoted-rift-portal-${index}`;
      let apertureMesh: THREE.Mesh | null = null;
      visual.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        if (obj.name.includes('aperture')) {
          bindRiftApertureMesh(obj, portalMaterial);
          apertureMesh = obj;
        } else {
          obj.castShadow = true;
          obj.receiveShadow = true;
          obj.material = wrap ? wrap(obj.material as THREE.Material) : obj.material;
        }
      });
      // Fill the stone arch interior thickness with an opaque obsidian void liner and a rear
      // vortex sheet so oblique side and rear views never reveal empty room geometry through the arch.
      const voidLiner = new THREE.Mesh(portalVoidGeo, portalVoidMat);
      voidLiner.name = 'rift-portal-void-liner';
      voidLiner.userData.skipArenaOcclusion = true;
      voidLiner.castShadow = false;
      voidLiner.receiveShadow = false;
      voidLiner.renderOrder = 1;
      visual.add(voidLiner);

      if (apertureMesh) {
        const frontAperture: THREE.Mesh = apertureMesh;
        const backAperture = new THREE.Mesh(frontAperture.geometry, portalMaterial.material);
        backAperture.name = 'rift-portal-aperture-back';
        backAperture.position.copy(frontAperture.position);
        backAperture.position.z -= 0.04;
        backAperture.quaternion.copy(frontAperture.quaternion);
        backAperture.scale.copy(frontAperture.scale);
        bindRiftApertureMesh(backAperture, portalMaterial);
        visual.add(backAperture);
      }

      // The blockout slot already registers its own `mouth` (same 0.17 / 0.02 m pose) with
      // PortalOcclusion; the GLB `mouth` empty stays an unregistered marker.
      slotRoot.add(visual);
      portalAttachments.push({ slotRoot, visual });
      index += 1;
    }
    if (index === 0) return false;
    overrides.portals = true;
    return true;
  }

  // =========================================================================
  // Weapons
  // =========================================================================
  const sockets: Record<WeaponSocketOwner, Partial<Record<WeaponSocketName, THREE.Object3D>>> = {
    spear: {},
    bow: {},
    handgun: {},
    arrow: {},
  };
  let bowVisual: THREE.Object3D | null = null;
  let hammerNode: THREE.Object3D | null = null;
  let cylinderNode: THREE.Object3D | null = null;
  const weaponVisuals: THREE.Object3D[] = [];

  const sinewMaterialRaw = new THREE.MeshBasicMaterial({
    name: 'bow-sinew-string',
    color: 0xb47bff,
    toneMapped: false,
  });
  ownedMaterials.add(sinewMaterialRaw);
  const sinewMaterial = wrap ? wrap(sinewMaterialRaw) : sinewMaterialRaw;
  const sinewGeo = new THREE.CylinderGeometry(0.0011, 0.0011, 1, 5, 1, true);
  ownedGeometries.add(sinewGeo);
  const sinewUpper = new THREE.Mesh(sinewGeo, sinewMaterial);
  sinewUpper.name = 'bow-sinew-upper';
  const sinewLower = new THREE.Mesh(sinewGeo, sinewMaterial);
  sinewLower.name = 'bow-sinew-lower';
  sinewUpper.visible = false;
  sinewLower.visible = false;
  sinewUpper.frustumCulled = false;
  sinewLower.frustumCulled = false;
  const sinewColorRest = new THREE.Color(0x8b5cf6);
  const sinewColorDrawn = new THREE.Color(0xff9f38);

  function collectSockets(owner: WeaponSocketOwner, root: THREE.Object3D): void {
    for (const name of WEAPON_SOCKET_NAMES) {
      const node = root.getObjectByName(name);
      if (node) sockets[owner][name] = node;
    }
  }

  function prepareWeaponClone(asset: PromotedGltfAsset, name: string): THREE.Object3D {
    const visual = asset.scene.clone(true);
    visual.name = name;
    setShadowFlags(visual, true, false);
    wrapObjectMaterials(visual, wrap);
    return visual;
  }

  function installWeapon(id: 'spear' | 'bow' | 'arrow' | 'handgun', asset: PromotedGltfAsset) {
    if (id === 'spear') {
      const group = blockouts.root.getObjectByName('weapon-blockout-spear');
      if (!group) return false;
      const visual = prepareWeaponClone(asset, 'promoted-spear');
      group.add(visual);
      weaponVisuals.push(visual);
      collectSockets('spear', visual);
      overrides.spear = true;
      return true;
    }
    if (id === 'handgun') {
      const group = blockouts.root.getObjectByName('weapon-blockout-handgun');
      if (!group) return false;
      const visual = prepareWeaponClone(asset, 'promoted-handgun');
      // handgun.glb has muzzleSocket at origin and gripSocket at (0, -0.048, -0.141);
      // offset by -gripSocket so the gun's grip seats cleanly in the player's hand.
      visual.position.set(0, 0.048, 0.141);
      group.add(visual);
      weaponVisuals.push(visual);
      collectSockets('handgun', visual);
      hammerNode = visual.getObjectByName('hammer') ?? null;
      cylinderNode = visual.getObjectByName('cylinder') ?? null;
      overrides.handgun = true;
      return true;
    }
    if (id === 'bow') {
      const group = blockouts.root.getObjectByName('weapon-blockout-bow');
      if (!group) return false;
      const visual = prepareWeaponClone(asset, 'promoted-bow');
      visual.matrixAutoUpdate = false;
      group.add(visual, sinewUpper, sinewLower);
      weaponVisuals.push(visual);
      collectSockets('bow', visual);
      bowVisual = visual;
      overrides.bow = true;
      return true;
    }
    const nocked = blockouts.root.getObjectByName('bow-nocked-arrow');
    if (!nocked) return false;
    const first = prepareWeaponClone(asset, 'promoted-arrow-nocked');
    nocked.add(first);
    weaponVisuals.push(first);
    collectSockets('arrow', first);
    for (let i = 0; ; i += 1) {
      const pooled = blockouts.root.getObjectByName(`pooled-arrow-${i}`);
      if (!pooled) break;
      const clone = first.clone(true);
      clone.name = `promoted-arrow-${i}`;
      pooled.add(clone);
      weaponVisuals.push(clone);
    }
    overrides.arrows = true;
    return true;
  }

  function orientSinew(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
    sC.subVectors(b, a);
    const len = sC.length();
    if (len < 1e-5) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    sC.multiplyScalar(1 / len);
    mesh.quaternion.setFromUnitVectors(plusY, sC);
    mesh.scale.set(1, len, 1);
  }

  function syncWeapons(state: BlockoutSyncState): void {
    const bow = state.bow;
    const bowGroupVisible = bowVisual?.parent?.visible === true;
    if (bowVisual && bow && bowGroupVisible) {
      // Bind thumbSocket/indexSocket exactly to the fingertips: Y spans thumb→index, Z faces aim.
      sA.subVectors(bow.indexTip, bow.thumbTip);
      const span = sA.length();
      if (span > 1e-5) sA.multiplyScalar(1 / span);
      else sA.set(0, 1, 0);
      sB.copy(bow.aimDirection).addScaledVector(sA, -bow.aimDirection.dot(sA));
      if (sB.lengthSq() < 1e-8) sB.set(0, 0, -1).addScaledVector(sA, sA.z);
      sB.normalize();
      sC.crossVectors(sA, sB).normalize();
      const ySpan = Math.max(0.5, Math.min(2.5, span / BOW_REST_SPAN));
      sM.makeBasis(sC, sA.multiplyScalar(ySpan), sB);
      sPos.addVectors(bow.thumbTip, bow.indexTip).multiplyScalar(0.5);
      sM.setPosition(sPos);
      bowVisual.matrix.copy(sM);
      bowVisual.matrixWorldNeedsUpdate = true;

      const mid = sockets.bow.stringMidSocket;
      if (mid) {
        sM2.copy(sM).invert();
        mid.position.copy(bow.nockPoint).applyMatrix4(sM2);
      }
      orientSinew(sinewLower, bow.thumbTip, bow.nockPoint);
      orientSinew(sinewUpper, bow.nockPoint, bow.indexTip);
      const tension = Math.max(0, Math.min(1, bow.drawTension));
      sinewMaterialRaw.color.copy(sinewColorRest).lerp(sinewColorDrawn, tension);
      if (sinewMaterial !== sinewMaterialRaw && 'color' in sinewMaterial) {
        (sinewMaterial as THREE.MeshBasicMaterial).color.copy(sinewMaterialRaw.color);
      }
    } else {
      sinewUpper.visible = false;
      sinewLower.visible = false;
    }

    const handgun = state.handgun;
    if (handgun) {
      if (hammerNode) hammerNode.rotation.x = -Math.min(1, handgun.recoilKick) * 0.9;
      if (cylinderNode) {
        const spent = Math.max(0, handgun.magazineSize - handgun.ammo);
        cylinderNode.rotation.z = spent * ((Math.PI * 2) / 6);
      }
    }
  }

  // =========================================================================
  // Enemies: alive (NLA) → ragdoll → severed limbs
  // =========================================================================
  const enemyTemplates: Partial<Record<EnemyArchetypeId, EnemyTemplate>> = {};
  const alivePools: Record<EnemyArchetypeId, EnemyRig[]> = {
    goblin_raider: [],
    orc_marauder: [],
    skeleton_sapper: [],
    troll_brute: [],
  };
  const severedPools: Record<EnemyArchetypeId, EnemyRig[]> = {
    goblin_raider: [],
    orc_marauder: [],
    skeleton_sapper: [],
    troll_brute: [],
  };
  const rigByEnemy = new Map<string, EnemyRig>();
  const rigBySevered = new Map<number, EnemyRig>();
  let frameStamp = 0;
  let lastTimeSec = Number.NaN;
  let aliveRigCount = 0;
  let ragdollRigCount = 0;
  let severedRigCount = 0;

  function addRig(template: EnemyTemplate, kind: 'alive' | 'severed'): EnemyRig {
    const rig = createRig(template, kind);
    promotedRoot.add(rig.root);
    (kind === 'alive' ? alivePools : severedPools)[template.archetype].push(rig);
    return rig;
  }

  function installEnemy(archetype: EnemyArchetypeId, asset: PromotedGltfAsset): boolean {
    const template = prepareEnemyTemplate(archetype, asset, wrap);
    if (!template) return false;
    enemyTemplates[archetype] = template;
    for (const g of template.ownedGeometries) ownedGeometries.add(g);
    for (const m of template.ownedMaterials) ownedMaterials.add(m);
    if (prewarm) {
      const aliveCount = Math.min(maxEnemies, ENEMY_PREWARM[archetype]);
      for (let i = 0; i < aliveCount; i += 1) addRig(template, 'alive');
      addRig(template, 'severed');
      addRig(template, 'severed');
    }
    (overrides.enemyArchetypes as Set<EnemyArchetypeId>).add(archetype);
    return true;
  }

  function acquireRig(
    pool: EnemyRig[],
    template: EnemyTemplate,
    kind: 'alive' | 'severed',
    cap: number,
  ): EnemyRig | null {
    for (let i = 0; i < pool.length; i += 1) {
      if (pool[i].ownerKey === '' && pool[i].ownerSlot < 0) return pool[i];
    }
    if (pool.length >= cap) return null;
    return addRig(template, kind);
  }

  function resetRigPose(rig: EnemyRig): void {
    for (let i = 0; i < RAGDOLL_PART_NAMES.length; i += 1) {
      rig.bones[RAGDOLL_PART_NAMES[i]].scale.set(1, 1, 1);
    }
  }

  function releaseRig(rig: EnemyRig): void {
    rig.root.visible = false;
    rig.ownerKey = '';
    rig.ownerSlot = -1;
    rig.currentClip = null;
    rig.mixer?.stopAllAction();
    if (rig.kind === 'alive') {
      rig.mode = 'alive';
      resetRigPose(rig);
    }
  }

  function playClip(rig: EnemyRig, clip: EnemyClipName): void {
    if (rig.currentClip === clip) return;
    const next = rig.actions[clip];
    if (!next) return;
    const prev = rig.currentClip ? rig.actions[rig.currentClip] : undefined;
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) next.crossFadeFrom(prev, CLIP_FADE_SEC, false);
    rig.currentClip = clip;
  }

  function setStumps(
    rig: EnemyRig,
    severed: readonly SeverZone[] | null,
    rag: ActiveRagdollSnapshot | null,
  ) {
    for (let i = 0; i < ENEMY_STUMP_CAP_NAMES.length; i += 1) {
      const stump = rig.stumps[ENEMY_STUMP_CAP_NAMES[i]];
      if (stump) stump.visible = false;
    }
    if (severed) {
      for (let i = 0; i < severed.length; i += 1) {
        const names = SEVER_ZONE_STUMPS[severed[i]];
        for (let n = 0; n < names.length; n += 1) {
          const stump = rig.stumps[names[n]];
          if (stump) stump.visible = true;
        }
      }
    }
    if (rag) {
      if (rag.parts.head.detached && rig.stumps.stump_neck) rig.stumps.stump_neck.visible = true;
      if (rag.parts.left_arm.detached && rig.stumps.stump_shoulder_l)
        rig.stumps.stump_shoulder_l.visible = true;
      if (rag.parts.right_arm.detached && rig.stumps.stump_shoulder_r)
        rig.stumps.stump_shoulder_r.visible = true;
      if (rag.parts.left_leg.detached && rig.stumps.stump_hip_l)
        rig.stumps.stump_hip_l.visible = true;
      if (rag.parts.right_leg.detached && rig.stumps.stump_hip_r)
        rig.stumps.stump_hip_r.visible = true;
    }
  }

  function collapseSeveredBones(rig: EnemyRig, severed: readonly SeverZone[]): void {
    for (let i = 0; i < severed.length; i += 1) {
      const zone = severed[i];
      if (zone === 'torso_split') {
        rig.bones.left_leg.scale.setScalar(COLLAPSED_BONE_SCALE);
        rig.bones.right_leg.scale.setScalar(COLLAPSED_BONE_SCALE);
      } else {
        rig.bones[zone].scale.setScalar(COLLAPSED_BONE_SCALE);
      }
    }
  }

  function syncAliveRig(rig: EnemyRig, enemy: SimEnemy, dt: number): void {
    const template = enemyTemplates[rig.archetype] as EnemyTemplate;
    if (rig.mode !== 'alive') {
      rig.mode = 'alive';
      resetRigPose(rig);
      rig.currentClip = null;
    }
    rig.root.visible = true;
    rig.root.position.set(enemy.x, enemy.y, enemy.z);
    rig.root.rotation.set(0, enemy.yawRadians, 0);
    rig.root.scale.set(1, 1, 1);

    const clip: EnemyClipName = enemy.hitFlashSec > 0 ? 'flinch' : ENEMY_STATE_CLIPS[enemy.state];
    const isNew = rig.currentClip === null;
    playClip(rig, clip);
    if (isNew && rig.actions[clip]) {
      // Desynchronize gait phases across the horde.
      const action = rig.actions[clip] as THREE.AnimationAction;
      action.time = hashUnit(enemy.id) * action.getClip().duration;
    }
    if (rig.mixer && dt > 0) rig.mixer.update(dt);
    // Animation tracks rewrite bone scale each tick; re-collapse severed parts afterwards.
    collapseSeveredBones(rig, enemy.severedZones);
    setStumps(rig, enemy.severedZones, null);
    if (rig.body) {
      rig.body.material = enemy.hitFlashSec > 0 ? template.flashMaterial : template.bodyMaterial;
    }
  }

  function setBoneFromModel(
    rig: EnemyRig,
    part: RagdollPartName,
    model: THREE.Matrix4,
    parentInverse: THREE.Matrix4,
    collapsed: boolean,
  ): void {
    const bone = rig.bones[part];
    sM2.multiplyMatrices(parentInverse, model);
    sM2.decompose(bone.position, bone.quaternion, bone.scale);
    if (collapsed) bone.scale.setScalar(COLLAPSED_BONE_SCALE);
  }

  function syncRagdollRig(rig: EnemyRig, rag: ActiveRagdollSnapshot): void {
    const template = enemyTemplates[rig.archetype] as EnemyTemplate;
    if (rig.mode !== 'ragdoll') {
      rig.mode = 'ragdoll';
      rig.mixer?.stopAllAction();
      rig.currentClip = null;
    }
    rig.root.visible = true;
    rig.root.position.set(0, 0, 0);
    rig.root.quaternion.identity();
    rig.root.scale.set(1, 1, 1);

    const torso = rag.parts.torso;
    sPos.set(torso.x, torso.y, torso.z);
    sQuat.set(torso.qx, torso.qy, torso.qz, torso.qw);
    sTorso.compose(sPos, sQuat, unitScale).multiply(template.offsets.torso);
    setBoneFromModel(rig, 'torso', sTorso, template.torsoParentInverse, false);
    sTorsoInv.copy(sTorso).invert();

    for (let i = 1; i < RAGDOLL_PART_NAMES.length; i += 1) {
      const part = RAGDOLL_PART_NAMES[i];
      const t = rag.parts[part];
      if (t.detached) {
        rig.bones[part].scale.setScalar(COLLAPSED_BONE_SCALE);
        continue;
      }
      sPos.set(t.x, t.y, t.z);
      sQuat.set(t.qx, t.qy, t.qz, t.qw);
      sM.compose(sPos, sQuat, unitScale).multiply(template.offsets[part]);
      setBoneFromModel(rig, part, sM, sTorsoInv, false);
    }
    setStumps(rig, null, rag);
    if (rig.body) rig.body.material = template.bodyMaterial;
  }

  function syncSeveredRig(rig: EnemyRig, sev: ActiveSeveredPartSnapshot): void {
    const template = enemyTemplates[rig.archetype] as EnemyTemplate;
    rig.root.visible = true;
    rig.root.position.set(0, 0, 0);
    rig.root.quaternion.identity();
    for (let i = 0; i < RAGDOLL_PART_NAMES.length; i += 1) {
      const mesh = rig.limbMeshes[RAGDOLL_PART_NAMES[i]];
      if (mesh) mesh.visible = false;
    }
    if (sev.zone === 'torso_split') {
      // Render both legs together as the severed lower half tumbling off the waist body.
      const leftMesh = rig.limbMeshes.left_leg;
      const rightMesh = rig.limbMeshes.right_leg;
      if (leftMesh) leftMesh.visible = true;
      if (rightMesh) rightMesh.visible = true;
      const torsoBone = rig.bones.torso;
      template.torsoParentInverse.decompose(
        torsoBone.position,
        torsoBone.quaternion,
        torsoBone.scale,
      );
      const height = ENEMY_BY_ID[sev.archetype].heightMeters;
      sPos.set(sev.x, sev.y, sev.z);
      sQuat.set(sev.qx, sev.qy, sev.qz, sev.qw);
      for (const legPart of ['left_leg', 'right_leg'] as const) {
        const sign = legPart === 'left_leg' ? 1 : -1;
        sA.set(sign * 0.11 * height, -0.08 * height, 0)
          .applyQuaternion(sQuat)
          .add(sPos);
        sM.compose(sA, sQuat, unitScale).multiply(template.offsets[legPart]);
        const bone = rig.bones[legPart];
        sM.decompose(bone.position, bone.quaternion, bone.scale);
      }
      return;
    }
    const part: RagdollPartName = sev.zone;
    const mesh = rig.limbMeshes[part];
    if (mesh) mesh.visible = true;
    // Torso bone sits at the model origin, so the limb bone's local matrix is its arena matrix.
    const torsoBone = rig.bones.torso;
    template.torsoParentInverse.decompose(
      torsoBone.position,
      torsoBone.quaternion,
      torsoBone.scale,
    );
    sPos.set(sev.x, sev.y, sev.z);
    sQuat.set(sev.qx, sev.qy, sev.qz, sev.qw);
    sM.compose(sPos, sQuat, unitScale).multiply(template.offsets[part]);
    const bone = rig.bones[part];
    sM.decompose(bone.position, bone.quaternion, bone.scale);
  }

  function syncEnemies(state: BlockoutSyncState): void {
    frameStamp += 1;
    const t = state.timeSec ?? 0;
    let dt = Number.isFinite(lastTimeSec) ? t - lastTimeSec : 0;
    if (!(dt > 0) || dt > 0.25) dt = dt > 0.25 ? 0.25 : 0;
    lastTimeSec = t;
    aliveRigCount = 0;
    ragdollRigCount = 0;
    severedRigCount = 0;

    if (state.arenaPlaced) {
      const ragdolls = state.ragdolls ?? [];
      for (let i = 0; i < ragdolls.length && i < maxRagdolls; i += 1) {
        const rag = ragdolls[i];
        const template = enemyTemplates[rag.archetype];
        if (!template) continue;
        let rig: EnemyRig | null | undefined = rigByEnemy.get(rag.enemyId);
        if (!rig || rig.archetype !== rag.archetype) {
          rig = acquireRig(alivePools[rag.archetype], template, 'alive', maxEnemies + maxRagdolls);
          if (!rig) continue;
          rig.ownerKey = rag.enemyId;
          rigByEnemy.set(rag.enemyId, rig);
        }
        rig.stamp = frameStamp;
        syncRagdollRig(rig, rag);
        ragdollRigCount += 1;
      }

      const enemies = state.enemies;
      for (let i = 0; i < enemies.length; i += 1) {
        const enemy = enemies[i];
        if (enemy.state === 'dead') continue;
        const template = enemyTemplates[enemy.archetype];
        if (!template) continue;
        let rig: EnemyRig | null | undefined = rigByEnemy.get(enemy.id);
        if (rig && rig.stamp === frameStamp) continue; // already driven by its ragdoll
        if (!rig || rig.archetype !== enemy.archetype) {
          if (aliveRigCount >= maxEnemies) continue;
          rig = acquireRig(
            alivePools[enemy.archetype],
            template,
            'alive',
            maxEnemies + maxRagdolls,
          );
          if (!rig) continue;
          rig.ownerKey = enemy.id;
          rigByEnemy.set(enemy.id, rig);
        }
        rig.stamp = frameStamp;
        syncAliveRig(rig, enemy, dt);
        aliveRigCount += 1;
      }

      const severed = state.severedParts ?? [];
      for (let i = 0; i < severed.length; i += 1) {
        const sev = severed[i];
        const template = enemyTemplates[sev.archetype];
        if (!template) continue;
        let rig: EnemyRig | null | undefined = rigBySevered.get(sev.slotId);
        if (!rig || rig.archetype !== sev.archetype) {
          if (rig) {
            releaseRig(rig);
            rigBySevered.delete(sev.slotId);
          }
          rig = acquireRig(severedPools[sev.archetype], template, 'severed', 64);
          if (!rig) continue;
          rig.ownerSlot = sev.slotId;
          rigBySevered.set(sev.slotId, rig);
        }
        rig.stamp = frameStamp;
        syncSeveredRig(rig, sev);
        severedRigCount += 1;
      }
    }

    for (let a = 0; a < ENEMY_ARCHETYPE_IDS.length; a += 1) {
      const arch = ENEMY_ARCHETYPE_IDS[a];
      const alive = alivePools[arch];
      for (let i = 0; i < alive.length; i += 1) {
        const rig = alive[i];
        if (rig.ownerKey !== '' && rig.stamp !== frameStamp) {
          rigByEnemy.delete(rig.ownerKey);
          releaseRig(rig);
        }
      }
      const sev = severedPools[arch];
      for (let i = 0; i < sev.length; i += 1) {
        const rig = sev[i];
        if (rig.ownerSlot >= 0 && rig.stamp !== frameStamp) {
          rigBySevered.delete(rig.ownerSlot);
          releaseRig(rig);
        }
      }
    }
  }

  // =========================================================================
  // Installation & loading
  // =========================================================================
  function installTemplate(id: AnyPromotedModelId, asset: PromotedGltfAsset): boolean {
    if (disposed || installed.has(id)) return installed.has(id);
    let ok = false;
    if (isP6DefenseModel(id)) ok = installP6Defense(id, asset);
    else if (isP6WeaponModel(id)) ok = installP6Weapon(id, asset);
    else if (id === 'keep') ok = installKeep(asset);
    else if (id === 'rift_portal') ok = installPortal(asset);
    else if (isDefenseStateModel(id)) ok = installDefense(id, asset);
    else if (id === 'defense_corner_post') {
      cornerPosts = makeInstanced(asset, 'promoted-defense-corner-posts', maxWalls * 2, true);
      ok = cornerPosts !== null;
    } else if (id === 'spear' || id === 'bow' || id === 'arrow' || id === 'handgun') {
      ok = installWeapon(id, asset);
    } else if (id === 'shell') {
      ok = true;
    } else if (isEnemyArchetype(id)) {
      ok = installEnemy(id, asset);
    }
    if (ok) {
      installed.add(id);
      templates.set(id, asset.scene);
      blockouts.setPromotedOverrides(overrides);
    }
    return ok;
  }

  async function loadPromotedAssets(
    source: PromotedAssetSource,
    manifest: RuntimeAssetManifest,
  ): Promise<PromotedLoadReport> {
    const loaded: AnyPromotedModelId[] = [];
    const failed: AnyPromotedModelId[] = [];
    const missing: PromotedEntityModelId[] = [];
    const missingP6: P6PromotedModelId[] = [];
    const jobs: Promise<void>[] = [];
    const ids: readonly AnyPromotedModelId[] = [
      ...PROMOTED_ENTITY_MODEL_IDS,
      ...P6_PROMOTED_MODEL_IDS,
    ];
    for (const id of ids) {
      const url = resolvePromotedModelUrl(manifest, id);
      if (!url) {
        if ((P6_PROMOTED_MODEL_IDS as readonly string[]).includes(id)) {
          missingP6.push(id as P6PromotedModelId);
        } else {
          missing.push(id as PromotedEntityModelId);
        }
        continue;
      }
      jobs.push(
        source.loadGltf(url).then(
          (asset) => {
            if (installTemplate(id, asset)) loaded.push(id);
            else failed.push(id);
          },
          () => {
            failed.push(id);
          },
        ),
      );
    }
    await Promise.all(jobs);
    return { loaded, failed, missing, missingP6 };
  }

  // =========================================================================
  // Public surface
  // =========================================================================
  function sync(state: BlockoutSyncState): void {
    if (disposed) return;
    blockouts.sync(state);
    promotedRoot.visible = state.arenaPlaced;
    if (overrides.keep) syncKeep(state);
    if (overrides.fences || overrides.walls || overrides.p6Defenses.size > 0) syncDefenses(state);
    if (overrides.enemyArchetypes.size > 0) syncEnemies(state);
    if (state.arenaPlaced) syncWeapons(state);
    syncP6Weapons(state);
  }

  function update(dt: number): void {
    if (disposed) return;
    portalMaterial.update(dt);
  }

  function getSocketWorldPosition(
    owner: WeaponSocketOwner,
    socket: WeaponSocketName,
    target: THREE.Vector3,
  ): boolean {
    const node = sockets[owner][socket];
    if (!node) return false;
    node.updateWorldMatrix(true, false);
    target.setFromMatrixPosition(node.matrixWorld);
    return true;
  }

  function captureRagdollPose(
    enemyId: string,
  ): Partial<Record<RagdollPartName, RagdollBoneTransformInput>> | null {
    const rig = rigByEnemy.get(enemyId);
    if (rig?.mode !== 'alive' || !rig.root.visible) return null;
    const template = enemyTemplates[rig.archetype];
    if (!template) return null;
    rig.root.updateMatrix();
    const out: Partial<Record<RagdollPartName, RagdollBoneTransformInput>> = {};
    for (const part of RAGDOLL_PART_NAMES) {
      if (rig.bones[part].scale.x < 0.01) continue;
      modelMatrixOf(rig.bones[part], rig.root, sM);
      sM.premultiply(rig.root.matrix).multiply(template.offsetInverses[part]);
      sM.decompose(sPos, sQuat, sScale);
      out[part] = {
        x: sPos.x,
        y: sPos.y,
        z: sPos.z,
        qx: sQuat.x,
        qy: sQuat.y,
        qz: sQuat.z,
        qw: sQuat.w,
      };
    }
    sScale.set(1, 1, 1);
    return out;
  }

  function stats(): EntityRenderStats {
    let draws = 0;
    let tris = 0;
    promotedRoot.updateWorldMatrix(false, false);
    const countMesh = (obj: THREE.Object3D): void => {
      if (!obj.visible) return;
      if (obj instanceof THREE.Mesh) {
        if (obj instanceof THREE.InstancedMesh && obj.count === 0) return;
        draws += 1;
        const index = obj.geometry.getIndex();
        const perInstance = Math.floor(
          (index ? index.count : obj.geometry.getAttribute('position').count) / 3,
        );
        tris += perInstance * (obj instanceof THREE.InstancedMesh ? obj.count : 1);
      }
      for (const child of obj.children) countMesh(child);
    };
    if (promotedRoot.visible) for (const child of promotedRoot.children) countMesh(child);
    let pooled = 0;
    for (const arch of ENEMY_ARCHETYPE_IDS)
      pooled += alivePools[arch].length + severedPools[arch].length;
    return {
      promotedDrawCalls: draws,
      promotedTriangles: tris,
      aliveRigs: aliveRigCount,
      ragdollRigs: ragdollRigCount,
      severedRigs: severedRigCount,
      pooledRigs: pooled,
    };
  }

  function createPrecompileVariants(
    warRoomKit: WarRoomMaterialKit | null = null,
  ): EntityPrecompileVariants {
    const objects: THREE.Object3D[] = [];
    const disposers: Array<() => void> = [];
    for (const arch of ENEMY_ARCHETYPE_IDS) {
      const template = enemyTemplates[arch];
      if (!template) continue;
      const flashRig = createRig(template, 'alive');
      flashRig.root.visible = true;
      if (flashRig.body) flashRig.body.material = template.flashMaterial;
      for (const name of ENEMY_STUMP_CAP_NAMES) {
        const stump = flashRig.stumps[name];
        if (stump) stump.visible = true;
      }
      objects.push(flashRig.root);
      const sevRig = createRig(template, 'severed');
      sevRig.root.visible = true;
      for (const part of RAGDOLL_PART_NAMES) {
        const mesh = sevRig.limbMeshes[part];
        if (mesh) mesh.visible = true;
      }
      objects.push(sevRig.root);
    }
    if (warRoomKit) {
      const room = createVrWarRoomEnvironment(null, warRoomKit);
      objects.push(room.root);
      disposers.push(() => room.dispose());
    }
    return {
      objects,
      dispose(): void {
        for (const obj of objects) obj.removeFromParent();
        for (const fn of disposers) fn();
      },
    };
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const arch of ENEMY_ARCHETYPE_IDS) {
      for (const rig of alivePools[arch]) rig.mixer?.stopAllAction();
      alivePools[arch].length = 0;
      severedPools[arch].length = 0;
    }
    rigByEnemy.clear();
    rigBySevered.clear();
    for (const attachment of portalAttachments) attachment.visual.removeFromParent();
    portalAttachments.length = 0;
    for (const visual of weaponVisuals) visual.removeFromParent();
    keepVisual?.removeFromParent();
    for (const id of DEFENSE_STATE_MODEL_IDS) defenseInstances[id]?.dispose();
    cornerPosts?.dispose();
    for (const id of P6_DEFENSE_MODEL_IDS) {
      for (const inst of p6DefenseInstances[id]?.meshes ?? []) inst.dispose();
    }
    for (const geo of ownedGeometries) geo.dispose();
    ownedGeometries.clear();
    for (const mat of ownedMaterials) mat.dispose();
    ownedMaterials.clear();
    portalMaterial.dispose();
    promotedRoot.clear();
    promotedRoot.removeFromParent();
    templates.clear();
    blockouts.dispose();
  }

  return {
    get root() {
      return blockouts.root;
    },
    get keepGroup() {
      return blockouts.keepGroup;
    },
    get bowStringLine() {
      return blockouts.bowStringLine;
    },
    get renderedEnemies() {
      return blockouts.renderedEnemies;
    },
    get renderedRagdolls() {
      return blockouts.renderedRagdolls;
    },
    get renderedSevered() {
      return blockouts.renderedSevered;
    },
    get renderedWalls() {
      return blockouts.renderedWalls;
    },
    get renderedArrows() {
      return blockouts.renderedArrows;
    },
    get renderedPortals() {
      return blockouts.renderedPortals;
    },
    get promotedOverrides() {
      return blockouts.promotedOverrides;
    },
    blockouts,
    promotedRoot,
    portalMaterial,
    keepDamageUniforms,
    installedModels: installed,
    sync,
    setPromotedOverrides: blockouts.setPromotedOverrides,
    installTemplate,
    loadPromotedAssets,
    update,
    triggerPortalSurge(strength = 1): void {
      portalMaterial.triggerSpawnPulse(strength);
    },
    getSocketWorldPosition,
    getTemplate: (id) => templates.get(id) ?? null,
    captureRagdollPose,
    getEnemyRigRoot: (enemyId) => rigByEnemy.get(enemyId)?.root ?? null,
    getSeveredRigRoot: (slotId) => rigBySevered.get(slotId)?.root ?? null,
    stats,
    createPrecompileVariants,
    dispose,
  };
}

/**
 * Registers every promoted shader/material variant with `precompileSceneShaders` behind the
 * loading veil: live pooled rigs, keep damage, instanced walls, portals and weapons already in the
 * scene (hidden nodes are revealed during compile), plus detached hit-flash rigs, fully visible
 * stump caps and severed limbs, and a throwaway war-room hall sharing the persistent kit.
 */
export async function precompileEntityShaders(
  renderer: PrecompileRendererLike & {
    render?(scene: THREE.Scene, camera: THREE.Camera): void;
    readonly xr?: { readonly isPresenting: boolean };
  },
  scene: THREE.Scene,
  camera: THREE.Camera,
  entities: EntityRenderer,
  warRoomKit: WarRoomMaterialKit | null = null,
  options: PrecompileOptions = {},
): Promise<PrecompileResult> {
  const variants = entities.createPrecompileVariants(warRoomKit);
  // Reveal → compile → warm render → restore runs in one synchronous task (no `compileAsync`
  // yield), so a presenting XR frame can never draw revealed pool variants or have its own
  // visibility changes overwritten by a stale restore. The warm render also links the
  // shadow-pass depth programs that `compile()` skips. A presenting XR session only accepts
  // draws into its layer framebuffer inside the XR frame callback, so the warm render is skipped
  // then and those depth programs link on the first shadowed XR frame instead.
  const render = renderer.render;
  const warmRenderer: PrecompileRendererLike = {
    compile(s, c) {
      renderer.compile(s, c);
      if (renderer.xr?.isPresenting) return;
      if (typeof render === 'function' && s instanceof THREE.Scene) render.call(renderer, s, c);
    },
  };
  try {
    return await precompileSceneShaders(warmRenderer, scene, camera, {
      ...options,
      extraVariants: [...variants.objects, ...(options.extraVariants ?? [])],
    });
  } finally {
    variants.dispose();
  }
}
