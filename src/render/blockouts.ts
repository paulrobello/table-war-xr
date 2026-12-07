import * as THREE from 'three';
import { DEFENSE_BY_ID, type P6DefenseId } from '../content/defenses.ts';
import { ENEMY_BY_ID, type EnemyArchetypeId, type SeverZone } from '../content/enemies.ts';
import type { WeaponId } from '../content/weapons.ts';
import type { ArenaOcclusion } from '../mr/occlusion.ts';
import type { PortalAnchor } from '../nav/spawn-points.ts';
import { ENEMY_ANATOMY_PART_SPECS } from '../physics/hand-colliders.ts';
import {
  type ActiveRagdollSnapshot,
  type ActiveSeveredPartSnapshot,
  RAGDOLL_PART_NAMES,
  type RagdollPartName,
} from '../physics/ragdoll-pool.ts';
import type { SimEnemy } from '../sim/combat-engine.ts';
import type { DefenseSegment } from '../sim/defense-store.ts';
import type { BowState, PooledArrowSnapshot } from '../weapons/bow-arrow.ts';
import type { HandgunState } from '../weapons/handgun.ts';
import type { SpearState } from '../weapons/spear.ts';
import type { BuildToolId } from '../weapons/types.ts';
import type { PreviewDefenseSegment } from '../weapons/wall-placer.ts';

export const BLOCKOUT_DIMENSIONS = Object.freeze({
  keep: Object.freeze({
    width: 0.28,
    depth: 0.28,
    height: 0.32,
  }),
  wooden_fence: Object.freeze({
    width: DEFENSE_BY_ID.wooden_fence.segmentWidthMeters,
    height: DEFENSE_BY_ID.wooden_fence.heightMeters,
    thickness: DEFENSE_BY_ID.wooden_fence.thicknessMeters,
  }),
  wooden_wall: Object.freeze({
    width: DEFENSE_BY_ID.wooden_wall.segmentWidthMeters,
    height: DEFENSE_BY_ID.wooden_wall.heightMeters,
    thickness: DEFENSE_BY_ID.wooden_wall.thicknessMeters,
  }),
  enemies: Object.freeze({
    goblin_raider: Object.freeze({
      height: ENEMY_BY_ID.goblin_raider.heightMeters,
      radius: ENEMY_BY_ID.goblin_raider.colliderRadiusMeters,
      primaryColor: 0x4b8f3a,
      accentColor: 0x2a4522,
    }),
    orc_marauder: Object.freeze({
      height: ENEMY_BY_ID.orc_marauder.heightMeters,
      radius: ENEMY_BY_ID.orc_marauder.colliderRadiusMeters,
      primaryColor: 0x6b7f36,
      accentColor: 0x3f2c22,
    }),
    skeleton_sapper: Object.freeze({
      height: ENEMY_BY_ID.skeleton_sapper.heightMeters,
      radius: ENEMY_BY_ID.skeleton_sapper.colliderRadiusMeters,
      primaryColor: 0xd9d2be,
      accentColor: 0x8f341c,
    }),
    troll_brute: Object.freeze({
      height: ENEMY_BY_ID.troll_brute.heightMeters,
      radius: ENEMY_BY_ID.troll_brute.colliderRadiusMeters,
      primaryColor: 0x5c6878,
      accentColor: 0x733a2c,
    }),
  }),
  weapons: Object.freeze({
    spear: Object.freeze({
      length: 0.58,
      shaftRadius: 0.009,
      tipLength: 0.11,
    }),
    bow_arrow: Object.freeze({
      arrowLength: 0.26,
      arrowRadius: 0.0038,
      limbRadius: 0.0065,
    }),
    handgun: Object.freeze({
      length: 0.16,
      height: 0.11,
      thickness: 0.028,
    }),
  }),
  portal: Object.freeze({
    width: 0.26,
    height: 0.34,
    depth: 0.08,
  }),
});

export interface BlockoutRendererOptions {
  readonly maxEnemies?: number;
  readonly maxRagdolls?: number;
  readonly maxSevered?: number;
  readonly maxWalls?: number;
  readonly maxArrows?: number;
  readonly maxPortals?: number;
  readonly arenaOcclusion?: ArenaOcclusion | null;
  readonly applyMaterial?: <T extends THREE.Material>(material: T) => T;
}

export interface WallCursorSyncState {
  readonly active: boolean;
  readonly x: number;
  readonly z: number;
  readonly valid?: boolean;
  readonly mode?: 'build' | 'repair' | 'rebuild';
}

export type P6WeaponModelId = 'machine_gun' | 'sword' | 'battle_axe' | 'shotgun' | 'grenade';

/**
 * Held Phase 6 weapon pose in arena-local space (same space as `handgun.muzzleOrigin`).
 * `position` is the GRIP point: every P6 weapon GLB has its `gripSocket` at the origin with the
 * blade or barrel running along local +Z, which is aligned to `forward`.
 */
export interface P6WeaponPose {
  readonly modelId: P6WeaponModelId;
  readonly position: THREE.Vector3;
  readonly forward: THREE.Vector3;
  readonly up?: THREE.Vector3;
}

export interface BlockoutSyncState {
  readonly arenaPlaced: boolean;
  readonly keepHp: number;
  readonly keepMaxHp: number;
  readonly keepHitFlashSec?: number;
  readonly enemies: readonly SimEnemy[];
  readonly ragdolls?: readonly ActiveRagdollSnapshot[];
  readonly severedParts?: readonly ActiveSeveredPartSnapshot[];
  readonly defenses: readonly DefenseSegment[];
  readonly portals: readonly PortalAnchor[];
  readonly previewSegments?: readonly PreviewDefenseSegment[];
  readonly wallCursor?: WallCursorSyncState | null;
  readonly activeWeaponId?: WeaponId;
  readonly activeBuildTool?: BuildToolId;
  readonly spear?: SpearState | null;
  readonly bow?: BowState | null;
  readonly arrows?: readonly PooledArrowSnapshot[];
  readonly handgun?: HandgunState | null;
  readonly p6WeaponPose?: P6WeaponPose | null;
  readonly timeSec?: number;
}

/**
 * Categories whose promoted Blender GLB visuals are mounted by `entity-renderer.ts`. A promoted
 * category hides only its blockout meshes; transforms, pools, counters, and portal occlusion
 * registration keep running so the GLB visuals parented into these groups stay in sync.
 */
export interface BlockoutPromotedOverrides {
  readonly keep: boolean;
  readonly fences: boolean;
  readonly walls: boolean;
  readonly portals: boolean;
  readonly spear: boolean;
  readonly handgun: boolean;
  readonly bow: boolean;
  readonly arrows: boolean;
  readonly enemyArchetypes: ReadonlySet<EnemyArchetypeId>;
  /** Phase 6 defense families drawn by promoted GLBs; their segments skip the blockout boxes. */
  readonly p6Defenses: ReadonlySet<P6DefenseId>;
}

export interface BlockoutRenderer {
  readonly root: THREE.Group;
  readonly keepGroup: THREE.Group;
  readonly bowStringLine: THREE.Line;
  readonly renderedEnemies: number;
  readonly renderedRagdolls: number;
  readonly renderedSevered: number;
  readonly renderedWalls: number;
  readonly renderedArrows: number;
  readonly renderedPortals: number;
  readonly promotedOverrides: Readonly<BlockoutPromotedOverrides>;
  sync(state: BlockoutSyncState): void;
  setPromotedOverrides(overrides: Partial<BlockoutPromotedOverrides>): void;
  dispose(): void;
}

const ARCHETYPE_IDS: readonly EnemyArchetypeId[] = [
  'goblin_raider',
  'orc_marauder',
  'skeleton_sapper',
  'troll_brute',
];

const SEAM_OFFSETS: Readonly<Record<SeverZone, readonly [number, number, number]>> = {
  head: [0, 0.18, 0],
  left_arm: [0.15, 0.14, 0],
  right_arm: [-0.15, 0.14, 0],
  left_leg: [0.11, -0.18, 0],
  right_leg: [-0.11, -0.18, 0],
  torso_split: [0, -0.18, 0],
};

const PART_RATIO_BY_NAME = {
  head: ENEMY_ANATOMY_PART_SPECS[0],
  torso: ENEMY_ANATOMY_PART_SPECS[1],
  left_arm: ENEMY_ANATOMY_PART_SPECS[2],
  right_arm: ENEMY_ANATOMY_PART_SPECS[3],
  left_leg: ENEMY_ANATOMY_PART_SPECS[4],
  right_leg: ENEMY_ANATOMY_PART_SPECS[5],
} as const;

interface EnemyRigSlot {
  readonly root: THREE.Group;
  readonly parts: Record<RagdollPartName, THREE.Group>;
  readonly partMeshes: Record<RagdollPartName, THREE.Mesh>;
  readonly stumps: Record<SeverZone, THREE.Mesh>;
  readonly archetypeExtras: Record<EnemyArchetypeId, THREE.Group>;
}

interface RagdollRigSlot {
  readonly root: THREE.Group;
  readonly parts: Record<RagdollPartName, THREE.Group>;
  readonly partMeshes: Record<RagdollPartName, THREE.Mesh>;
  readonly stumps: Record<SeverZone, THREE.Mesh>;
}

interface SeveredVisualSlot {
  readonly root: THREE.Group;
  readonly limbMesh: THREE.Mesh;
  readonly stumpCap: THREE.Mesh;
}

interface PortalVisualSlot {
  readonly root: THREE.Group;
  readonly mouth: THREE.Object3D;
  readonly coreMesh: THREE.Mesh;
  readonly bodyMeshes: readonly THREE.Mesh[];
  unregisterOcclusion: (() => void) | null;
  boundPortalId: string;
  boundX: number;
  boundZ: number;
  boundYaw: number;
}

function sanitizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

function hashIdDeterministically(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

/**
 * Creates the Phase 2 high-readability geometric blockout renderer owning the Keep,
 * 3-state destructible walls, live placement ghosts, rift portals, 6-part dismemberable
 * enemies/ragdolls/severed limbs, and active MVP weapon meshes with zero per-frame allocations.
 */
export function createBlockoutRenderer(
  arenaRoot: THREE.Group,
  options: BlockoutRendererOptions = {},
): BlockoutRenderer {
  const maxEnemies = sanitizePositiveInt(options.maxEnemies, 24);
  const maxRagdolls = sanitizePositiveInt(options.maxRagdolls, 10);
  const maxSevered = sanitizePositiveInt(options.maxSevered, 20);
  const maxWalls = sanitizePositiveInt(options.maxWalls, 96);
  const maxArrows = sanitizePositiveInt(options.maxArrows, 24);
  const maxPortals = sanitizePositiveInt(options.maxPortals, 4);
  const arenaOcclusion = options.arenaOcclusion ?? null;

  const ownedMaterials = new Set<THREE.Material>();
  const ownedGeometries = new Set<THREE.BufferGeometry>();
  const promoted: {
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

  const registerMat = <T extends THREE.Material>(raw: T, skipOcclusion = false): T => {
    ownedMaterials.add(raw);
    if (skipOcclusion) return raw;
    const wrapper = options.applyMaterial ?? (arenaOcclusion ? arenaOcclusion.applyMaterial : null);
    if (!wrapper) return raw;
    const wrapped = wrapper(raw);
    ownedMaterials.add(wrapped);
    return wrapped;
  };

  const registerGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    ownedGeometries.add(geo);
    return geo;
  };

  const root = new THREE.Group();
  root.name = 'table-war-blockouts';
  arenaRoot.add(root);

  // =========================================================================
  // 1. Keep Blockout (0.28 x 0.28 x 0.32 m) — preserved name for P1 checks
  // =========================================================================
  const keepGroup = new THREE.Group();
  keepGroup.name = 'table-war-keep-blockout';
  keepGroup.visible = false;
  root.add(keepGroup);

  const keepStoneHealthyMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x525866, roughness: 0.85, metalness: 0.14 }),
  );
  const keepStoneDamagedMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x6b4b3e,
      roughness: 0.88,
      metalness: 0.12,
      emissive: new THREE.Color(0x2e1105),
    }),
  );
  const keepStoneCriticalMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x6e2323,
      roughness: 0.9,
      metalness: 0.1,
      emissive: new THREE.Color(0x4a0b0b),
    }),
  );
  const keepFlashMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xff6247,
      roughness: 0.6,
      metalness: 0.1,
      emissive: new THREE.Color(0x881408),
    }),
  );
  const keepTrimMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x353942, roughness: 0.68, metalness: 0.35 }),
  );
  const keepCrestMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6a832,
      roughness: 0.35,
      metalness: 0.72,
      emissive: new THREE.Color(0x3a2204),
    }),
  );

  const keepPlinth = new THREE.Mesh(
    registerGeo(
      new THREE.BoxGeometry(BLOCKOUT_DIMENSIONS.keep.width, 0.04, BLOCKOUT_DIMENSIONS.keep.depth),
    ),
    keepTrimMat,
  );
  keepPlinth.name = 'keep-plinth';
  keepPlinth.position.set(0, 0.02, 0);
  keepPlinth.castShadow = true;
  keepPlinth.receiveShadow = true;

  const keepTower = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(0.2, 0.2, 0.2)),
    keepStoneHealthyMat,
  );
  keepTower.name = 'keep-tower';
  keepTower.position.set(0, 0.14, 0);
  keepTower.castShadow = true;
  keepTower.receiveShadow = true;

  const keepParapet = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(0.23, 0.04, 0.23)),
    keepTrimMat,
  );
  keepParapet.name = 'keep-parapet';
  keepParapet.position.set(0, 0.26, 0);
  keepParapet.castShadow = true;

  const keepCrest = new THREE.Mesh(
    registerGeo(new THREE.OctahedronGeometry(0.032, 0)),
    keepCrestMat,
  );
  keepCrest.name = 'keep-banner-crest';
  keepCrest.position.set(0, 0.288, 0);
  keepCrest.castShadow = true;

  keepGroup.add(keepPlinth, keepTower, keepParapet, keepCrest);

  // =========================================================================
  // 2. 3-State Destructible Wall / Fence InstancedMeshes + Ghost Previews
  // =========================================================================
  const unitWallGeo = registerGeo(new THREE.BoxGeometry(1, 1, 1));
  unitWallGeo.translate(0, 0.5, 0);

  const fenceIntactMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x8b5a33, roughness: 0.85, metalness: 0.06 }),
  );
  const fenceSplinteredMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x5d391e, roughness: 0.92, metalness: 0.05 }),
  );
  const fenceBreachedMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x33241c, roughness: 0.96, metalness: 0.02 }),
  );

  const wallIntactMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x6b4325, roughness: 0.82, metalness: 0.12 }),
  );
  const wallSplinteredMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x472a18, roughness: 0.9, metalness: 0.08 }),
  );
  const wallBreachedMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x261e1a, roughness: 0.96, metalness: 0.04 }),
  );

  const previewValidMat = registerMat(
    new THREE.MeshBasicMaterial({
      color: 0x34e877,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  );
  const previewInvalidMat = registerMat(
    new THREE.MeshBasicMaterial({
      color: 0xe83b3b,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    }),
  );

  const createWallInstances = (name: string, mat: THREE.Material): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(unitWallGeo, mat, maxWalls);
    mesh.name = name;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = !name.includes('preview') && !name.includes('breached');
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    return mesh;
  };

  const fenceIntactInst = createWallInstances('fence-intact-instanced', fenceIntactMat);
  const fenceSplinteredInst = createWallInstances('fence-splintered-instanced', fenceSplinteredMat);
  const fenceBreachedInst = createWallInstances('fence-breached-instanced', fenceBreachedMat);
  const wallIntactInst = createWallInstances('wall-intact-instanced', wallIntactMat);
  const wallSplinteredInst = createWallInstances('wall-splintered-instanced', wallSplinteredMat);
  const wallBreachedInst = createWallInstances('wall-breached-instanced', wallBreachedMat);
  const previewValidInst = createWallInstances('defense-preview-valid', previewValidMat);
  const previewInvalidInst = createWallInstances('defense-preview-invalid', previewInvalidMat);

  const cursorGeo = registerGeo(new THREE.RingGeometry(0.025, 0.038, 20));
  cursorGeo.rotateX(-Math.PI / 2);
  const cursorBuildMat = registerMat(
    new THREE.MeshBasicMaterial({ color: 0x4cd38a, side: THREE.DoubleSide, depthWrite: false }),
  );
  const cursorRepairMat = registerMat(
    new THREE.MeshBasicMaterial({ color: 0x4cc2ff, side: THREE.DoubleSide, depthWrite: false }),
  );
  const cursorInvalidMat = registerMat(
    new THREE.MeshBasicMaterial({ color: 0xe84848, side: THREE.DoubleSide, depthWrite: false }),
  );
  const wallCursorMesh = new THREE.Mesh(cursorGeo, cursorBuildMat);
  wallCursorMesh.name = 'wall-placer-cursor';
  wallCursorMesh.visible = false;
  root.add(wallCursorMesh);

  // =========================================================================
  // 3. Perimeter Rift Portals (0.26 x 0.34 x 0.08 m)
  // =========================================================================
  const portalStoneMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x2b2836, roughness: 0.78, metalness: 0.25 }),
  );
  const portalCoreMat = registerMat(
    new THREE.MeshBasicMaterial({
      color: 0x9c4dff,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    true,
  );

  const pDim = BLOCKOUT_DIMENSIONS.portal;
  const pillarW = 0.042;
  const pillarH = pDim.height - 0.055;
  const portalPillarGeo = registerGeo(new THREE.BoxGeometry(pillarW, pillarH, pDim.depth));
  const portalLintelGeo = registerGeo(new THREE.BoxGeometry(pDim.width, 0.055, pDim.depth));
  const portalPlinthGeo = registerGeo(new THREE.BoxGeometry(pDim.width, 0.024, pDim.depth));
  const portalCoreGeo = registerGeo(new THREE.CircleGeometry(0.095, 18));

  const portalSlots: PortalVisualSlot[] = [];
  for (let i = 0; i < maxPortals; i += 1) {
    const portalGroup = new THREE.Group();
    portalGroup.name = `rift-portal-${i}`;
    portalGroup.visible = false;

    const leftPillar = new THREE.Mesh(portalPillarGeo, portalStoneMat);
    leftPillar.position.set(-(pDim.width * 0.5 - pillarW * 0.5), pillarH * 0.5 + 0.012, 0);
    leftPillar.castShadow = true;

    const rightPillar = new THREE.Mesh(portalPillarGeo, portalStoneMat);
    rightPillar.position.set(pDim.width * 0.5 - pillarW * 0.5, pillarH * 0.5 + 0.012, 0);
    rightPillar.castShadow = true;

    const lintel = new THREE.Mesh(portalLintelGeo, portalStoneMat);
    lintel.position.set(0, pDim.height - 0.0275, 0);
    lintel.castShadow = true;

    const plinth = new THREE.Mesh(portalPlinthGeo, portalStoneMat);
    plinth.position.set(0, 0.012, 0);

    const coreMesh = new THREE.Mesh(portalCoreGeo, portalCoreMat);
    coreMesh.name = `rift-portal-core-${i}`;
    coreMesh.position.set(0, 0.17, 0.005);
    coreMesh.userData.skipArenaOcclusion = true;

    const mouth = new THREE.Object3D();
    mouth.name = `rift-portal-mouth-${i}`;
    mouth.position.set(0, 0.17, 0.02);

    portalGroup.add(leftPillar, rightPillar, lintel, plinth, coreMesh, mouth);
    root.add(portalGroup);

    portalSlots.push({
      root: portalGroup,
      mouth,
      coreMesh,
      bodyMeshes: [leftPillar, rightPillar, lintel, plinth, coreMesh],
      unregisterOcclusion: null,
      boundPortalId: '',
      boundX: Number.NaN,
      boundZ: Number.NaN,
      boundYaw: Number.NaN,
    });
  }

  // =========================================================================
  // 4. Shared Unit-Scaled Enemy Anatomy Geometries & Materials
  // =========================================================================
  const unitHeadGeo = registerGeo(
    new THREE.SphereGeometry(PART_RATIO_BY_NAME.head.colliderRadiusRatio, 10, 8),
  );
  const unitTorsoGeo = registerGeo(
    new THREE.BoxGeometry(
      PART_RATIO_BY_NAME.torso.colliderRadiusRatio * 2.1,
      0.34,
      PART_RATIO_BY_NAME.torso.colliderRadiusRatio * 1.45,
    ),
  );
  const unitArmGeo = registerGeo(
    new THREE.CapsuleGeometry(
      PART_RATIO_BY_NAME.left_arm.colliderRadiusRatio,
      PART_RATIO_BY_NAME.left_arm.colliderHalfHeightRatio * 2,
      4,
      6,
    ),
  );
  const unitLegGeo = registerGeo(
    new THREE.CapsuleGeometry(
      PART_RATIO_BY_NAME.left_leg.colliderRadiusRatio,
      PART_RATIO_BY_NAME.left_leg.colliderHalfHeightRatio * 2,
      4,
      6,
    ),
  );
  const stumpCapGeo = registerGeo(new THREE.CylinderGeometry(0.085, 0.085, 0.04, 10));
  const torsoSplitCapGeo = registerGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.045, 10));

  // Archetype detail extras (unit-height scaled)
  const goblinEarGeo = registerGeo(new THREE.ConeGeometry(0.045, 0.14, 5));
  const orcPauldronGeo = registerGeo(new THREE.BoxGeometry(0.14, 0.11, 0.14));
  const sapperKegGeo = registerGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.22, 10));
  const trollHornGeo = registerGeo(new THREE.ConeGeometry(0.042, 0.18, 6));

  const bloodyStumpMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xa10f1a,
      emissive: new THREE.Color(0x3b0408),
      roughness: 0.25,
      metalness: 0.05,
    }),
  );
  const hitFlashMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xff5240),
      roughness: 0.4,
    }),
  );

  const archetypeMats: Record<
    EnemyArchetypeId,
    { readonly primary: THREE.MeshStandardMaterial; readonly accent: THREE.MeshStandardMaterial }
  > = {
    goblin_raider: {
      primary: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.goblin_raider.primaryColor,
          roughness: 0.72,
          metalness: 0.08,
        }),
      ),
      accent: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.goblin_raider.accentColor,
          roughness: 0.85,
          metalness: 0.1,
        }),
      ),
    },
    orc_marauder: {
      primary: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.orc_marauder.primaryColor,
          roughness: 0.7,
          metalness: 0.15,
        }),
      ),
      accent: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.orc_marauder.accentColor,
          roughness: 0.6,
          metalness: 0.4,
        }),
      ),
    },
    skeleton_sapper: {
      primary: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.skeleton_sapper.primaryColor,
          roughness: 0.65,
          metalness: 0.05,
        }),
      ),
      accent: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.skeleton_sapper.accentColor,
          emissive: new THREE.Color(0x451104),
          roughness: 0.55,
          metalness: 0.2,
        }),
      ),
    },
    troll_brute: {
      primary: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.troll_brute.primaryColor,
          roughness: 0.82,
          metalness: 0.12,
        }),
      ),
      accent: registerMat(
        new THREE.MeshStandardMaterial({
          color: BLOCKOUT_DIMENSIONS.enemies.troll_brute.accentColor,
          roughness: 0.75,
          metalness: 0.2,
        }),
      ),
    },
  };

  function buildStumpCaps(torsoGroup: THREE.Group): Record<SeverZone, THREE.Mesh> {
    const buildCap = (zone: SeverZone, geo: THREE.BufferGeometry): THREE.Mesh => {
      const cap = new THREE.Mesh(geo, bloodyStumpMat);
      cap.name = `enemy-stump-${zone}`;
      cap.userData.stumpZone = zone;
      const off = SEAM_OFFSETS[zone];
      cap.position.set(off[0], off[1], off[2]);
      if (zone === 'left_arm' || zone === 'right_arm') {
        cap.rotation.z = Math.PI * 0.5;
      }
      cap.visible = false;
      torsoGroup.add(cap);
      return cap;
    };

    return {
      head: buildCap('head', stumpCapGeo),
      left_arm: buildCap('left_arm', stumpCapGeo),
      right_arm: buildCap('right_arm', stumpCapGeo),
      left_leg: buildCap('left_leg', stumpCapGeo),
      right_leg: buildCap('right_leg', stumpCapGeo),
      torso_split: buildCap('torso_split', torsoSplitCapGeo),
    };
  }

  function buildArchetypeExtras(
    headGroup: THREE.Group,
    torsoGroup: THREE.Group,
  ): Record<EnemyArchetypeId, THREE.Group> {
    const goblinExtras = new THREE.Group();
    const earL = new THREE.Mesh(goblinEarGeo, archetypeMats.goblin_raider.primary);
    earL.position.set(0.14, 0.03, 0);
    earL.rotation.z = -1.1;
    const earR = new THREE.Mesh(goblinEarGeo, archetypeMats.goblin_raider.primary);
    earR.position.set(-0.14, 0.03, 0);
    earR.rotation.z = 1.1;
    goblinExtras.add(earL, earR);
    headGroup.add(goblinExtras);

    const orcExtras = new THREE.Group();
    const pL = new THREE.Mesh(orcPauldronGeo, archetypeMats.orc_marauder.accent);
    pL.position.set(0.18, 0.14, 0);
    const pR = new THREE.Mesh(orcPauldronGeo, archetypeMats.orc_marauder.accent);
    pR.position.set(-0.18, 0.14, 0);
    orcExtras.add(pL, pR);
    torsoGroup.add(orcExtras);

    const sapperExtras = new THREE.Group();
    const keg = new THREE.Mesh(sapperKegGeo, archetypeMats.skeleton_sapper.accent);
    keg.position.set(0, 0.02, -0.14);
    keg.rotation.x = 0.25;
    sapperExtras.add(keg);
    torsoGroup.add(sapperExtras);

    const trollExtras = new THREE.Group();
    const hL = new THREE.Mesh(trollHornGeo, archetypeMats.troll_brute.accent);
    hL.position.set(0.09, 0.12, 0.02);
    hL.rotation.z = -0.35;
    const hR = new THREE.Mesh(trollHornGeo, archetypeMats.troll_brute.accent);
    hR.position.set(-0.09, 0.12, 0.02);
    hR.rotation.z = 0.35;
    trollExtras.add(hL, hR);
    headGroup.add(trollExtras);

    return {
      goblin_raider: goblinExtras,
      orc_marauder: orcExtras,
      skeleton_sapper: sapperExtras,
      troll_brute: trollExtras,
    };
  }

  function createAnatomicalPartGroup(
    partName: RagdollPartName,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ): { readonly group: THREE.Group; readonly mesh: THREE.Mesh } {
    const group = new THREE.Group();
    group.name = `enemy-part-${partName}`;
    group.userData.part = partName;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `enemy-mesh-${partName}`;
    mesh.userData.part = partName;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return { group, mesh };
  }

  // Alive Enemy Visual Pool
  const enemyRigPool: EnemyRigSlot[] = [];
  for (let i = 0; i < maxEnemies; i += 1) {
    const slotRoot = new THREE.Group();
    slotRoot.name = `enemy-blockout-${i}`;
    slotRoot.visible = false;

    const baseMat = archetypeMats.goblin_raider.primary;
    const head = createAnatomicalPartGroup('head', unitHeadGeo, baseMat);
    const torso = createAnatomicalPartGroup('torso', unitTorsoGeo, baseMat);
    const leftArm = createAnatomicalPartGroup('left_arm', unitArmGeo, baseMat);
    const rightArm = createAnatomicalPartGroup('right_arm', unitArmGeo, baseMat);
    const leftLeg = createAnatomicalPartGroup('left_leg', unitLegGeo, baseMat);
    const rightLeg = createAnatomicalPartGroup('right_leg', unitLegGeo, baseMat);

    slotRoot.add(
      torso.group,
      head.group,
      leftArm.group,
      rightArm.group,
      leftLeg.group,
      rightLeg.group,
    );

    const stumps = buildStumpCaps(torso.group);
    const archetypeExtras = buildArchetypeExtras(head.group, torso.group);

    root.add(slotRoot);
    enemyRigPool.push({
      root: slotRoot,
      parts: {
        head: head.group,
        torso: torso.group,
        left_arm: leftArm.group,
        right_arm: rightArm.group,
        left_leg: leftLeg.group,
        right_leg: rightLeg.group,
      },
      partMeshes: {
        head: head.mesh,
        torso: torso.mesh,
        left_arm: leftArm.mesh,
        right_arm: rightArm.mesh,
        left_leg: leftLeg.mesh,
        right_leg: rightLeg.mesh,
      },
      stumps,
      archetypeExtras,
    });
  }

  // Ragdoll Visual Pool (6 independent parts positioned from Rapier world transforms)
  const ragdollRigPool: RagdollRigSlot[] = [];
  for (let i = 0; i < maxRagdolls; i += 1) {
    const slotRoot = new THREE.Group();
    slotRoot.name = `ragdoll-blockout-${i}`;
    slotRoot.visible = false;

    const baseMat = archetypeMats.goblin_raider.primary;
    const head = createAnatomicalPartGroup('head', unitHeadGeo, baseMat);
    const torso = createAnatomicalPartGroup('torso', unitTorsoGeo, baseMat);
    const leftArm = createAnatomicalPartGroup('left_arm', unitArmGeo, baseMat);
    const rightArm = createAnatomicalPartGroup('right_arm', unitArmGeo, baseMat);
    const leftLeg = createAnatomicalPartGroup('left_leg', unitLegGeo, baseMat);
    const rightLeg = createAnatomicalPartGroup('right_leg', unitLegGeo, baseMat);

    slotRoot.add(
      torso.group,
      head.group,
      leftArm.group,
      rightArm.group,
      leftLeg.group,
      rightLeg.group,
    );
    const stumps = buildStumpCaps(torso.group);

    root.add(slotRoot);
    ragdollRigPool.push({
      root: slotRoot,
      parts: {
        head: head.group,
        torso: torso.group,
        left_arm: leftArm.group,
        right_arm: rightArm.group,
        left_leg: leftLeg.group,
        right_leg: rightLeg.group,
      },
      partMeshes: {
        head: head.mesh,
        torso: torso.mesh,
        left_arm: leftArm.mesh,
        right_arm: rightArm.mesh,
        left_leg: leftLeg.mesh,
        right_leg: rightLeg.mesh,
      },
      stumps,
    });
  }

  // Severed Limb Visual Pool
  const severedVisualPool: SeveredVisualSlot[] = [];
  for (let i = 0; i < maxSevered; i += 1) {
    const sevRoot = new THREE.Group();
    sevRoot.name = `severed-limb-${i}`;
    sevRoot.visible = false;

    const limbMesh = new THREE.Mesh(unitArmGeo, archetypeMats.goblin_raider.primary);
    limbMesh.castShadow = true;

    const stumpCap = new THREE.Mesh(stumpCapGeo, bloodyStumpMat);
    stumpCap.position.set(0, 0.11, 0);
    sevRoot.add(limbMesh, stumpCap);

    root.add(sevRoot);
    severedVisualPool.push({
      root: sevRoot,
      limbMesh,
      stumpCap,
    });
  }

  // =========================================================================
  // 5. Player Weapon Blockouts (Spear, Thumb-Index Bow + Arrows, Handgun)
  // =========================================================================
  const woodWeaponMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x5c3920, roughness: 0.8, metalness: 0.08 }),
  );
  const ironWeaponMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x8d99a8, roughness: 0.35, metalness: 0.82 }),
  );
  const darkIronMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.42, metalness: 0.78 }),
  );
  const arcaneBowMat = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b264f,
      emissive: new THREE.Color(0x4c1d95),
      roughness: 0.45,
      metalness: 0.45,
    }),
  );
  const bowStringMat = registerMat(
    new THREE.LineBasicMaterial({ color: 0xe6dcff, transparent: true, opacity: 0.95 }),
  );
  const muzzleFlashMat = registerMat(
    new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    }),
    true,
  );
  const fletchingMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.7, metalness: 0.05 }),
  );

  // Spear (0.58 m along +Z)
  const spearGroup = new THREE.Group();
  spearGroup.name = 'weapon-blockout-spear';
  spearGroup.visible = false;
  const sDim = BLOCKOUT_DIMENSIONS.weapons.spear;
  const spearShaftLen = sDim.length - sDim.tipLength;
  const spearShaftGeo = registerGeo(
    new THREE.CylinderGeometry(sDim.shaftRadius, sDim.shaftRadius, spearShaftLen, 8),
  );
  spearShaftGeo.rotateX(Math.PI * 0.5);
  const spearShaftMesh = new THREE.Mesh(spearShaftGeo, woodWeaponMat);
  spearShaftMesh.position.set(0, 0, -0.065);
  spearShaftMesh.castShadow = true;

  const spearTipGeo = registerGeo(new THREE.ConeGeometry(0.02, sDim.tipLength, 6));
  spearTipGeo.rotateX(Math.PI * 0.5);
  const spearTipMesh = new THREE.Mesh(spearTipGeo, ironWeaponMat);
  spearTipMesh.position.set(0, 0, 0.225);
  spearTipMesh.castShadow = true;
  spearGroup.add(spearShaftMesh, spearTipMesh);
  root.add(spearGroup);

  // Handgun (0.16 m along +Z)
  const handgunGroup = new THREE.Group();
  handgunGroup.name = 'weapon-blockout-handgun';
  handgunGroup.visible = false;
  const hgDim = BLOCKOUT_DIMENSIONS.weapons.handgun;
  const hgSlideGeo = registerGeo(new THREE.BoxGeometry(hgDim.thickness, 0.036, hgDim.length));
  const hgSlideMesh = new THREE.Mesh(hgSlideGeo, darkIronMat);
  hgSlideMesh.position.set(0, 0, -hgDim.length * 0.5);
  hgSlideMesh.castShadow = true;

  const hgGripGeo = registerGeo(new THREE.BoxGeometry(0.026, 0.078, 0.034));
  const hgGripMesh = new THREE.Mesh(hgGripGeo, woodWeaponMat);
  hgGripMesh.position.set(0, -0.048, -hgDim.length + 0.03);
  hgGripMesh.rotation.x = 0.22;

  const muzzleFlashGeo = registerGeo(new THREE.ConeGeometry(0.022, 0.065, 6));
  muzzleFlashGeo.rotateX(Math.PI * 0.5);
  const muzzleFlashMesh = new THREE.Mesh(muzzleFlashGeo, muzzleFlashMat);
  muzzleFlashMesh.name = 'handgun-muzzle-flash';
  muzzleFlashMesh.position.set(0, 0, 0.032);
  muzzleFlashMesh.visible = false;

  handgunGroup.add(hgSlideMesh, hgGripMesh, muzzleFlashMesh);
  root.add(handgunGroup);

  // Thumb-Index Bow & Dynamic String
  const bowGroup = new THREE.Group();
  bowGroup.name = 'weapon-blockout-bow';
  bowGroup.visible = false;
  const bDim = BLOCKOUT_DIMENSIONS.weapons.bow_arrow;
  const bowLimbGeo = registerGeo(
    new THREE.CylinderGeometry(bDim.limbRadius, bDim.limbRadius, 1, 8),
  );
  const bowUpperLimb = new THREE.Mesh(bowLimbGeo, arcaneBowMat);
  const bowLowerLimb = new THREE.Mesh(bowLimbGeo, arcaneBowMat);
  const bowRiserMesh = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(0.018, 0.036, 0.02)),
    ironWeaponMat,
  );
  bowGroup.add(bowUpperLimb, bowLowerLimb, bowRiserMesh);

  const bowStringPositions = new Float32Array(9);
  const bowStringGeo = registerGeo(new THREE.BufferGeometry());
  const bowStringAttr = new THREE.BufferAttribute(bowStringPositions, 3);
  bowStringAttr.setUsage(THREE.DynamicDrawUsage);
  bowStringGeo.setAttribute('position', bowStringAttr);
  const bowStringLine = new THREE.Line(bowStringGeo, bowStringMat);
  bowStringLine.name = 'bow-dynamic-string';
  bowStringLine.frustumCulled = false;
  bowGroup.add(bowStringLine);
  root.add(bowGroup);

  // Shared Arrow Builder (Nocked + Pooled Flying/Stuck)
  const arrowShaftGeo = registerGeo(
    new THREE.CylinderGeometry(bDim.arrowRadius, bDim.arrowRadius, bDim.arrowLength, 6),
  );
  arrowShaftGeo.rotateX(Math.PI * 0.5);
  const arrowTipGeo = registerGeo(new THREE.ConeGeometry(0.0085, 0.035, 5));
  arrowTipGeo.rotateX(Math.PI * 0.5);
  const arrowFletchGeo = registerGeo(new THREE.BoxGeometry(0.016, 0.002, 0.036));

  const createArrowGroup = (name: string): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    g.visible = false;
    const shaft = new THREE.Mesh(arrowShaftGeo, woodWeaponMat);
    shaft.position.set(0, 0, bDim.arrowLength * 0.5);
    const tip = new THREE.Mesh(arrowTipGeo, ironWeaponMat);
    tip.position.set(0, 0, bDim.arrowLength + 0.015);
    const fletch = new THREE.Mesh(arrowFletchGeo, fletchingMat);
    fletch.position.set(0, 0, 0.02);
    shaft.userData.blockoutBody = true;
    tip.userData.blockoutBody = true;
    fletch.userData.blockoutBody = true;
    g.add(shaft, tip, fletch);
    return g;
  };

  const nockedArrowGroup = createArrowGroup('bow-nocked-arrow');
  root.add(nockedArrowGroup);

  const arrowPool: THREE.Group[] = [];
  for (let i = 0; i < maxArrows; i += 1) {
    const ag = createArrowGroup(`pooled-arrow-${i}`);
    root.add(ag);
    arrowPool.push(ag);
  }

  // =========================================================================
  // Scratch Math Objects & State Counters (Zero Runtime Allocations)
  // =========================================================================
  const scratchMatrix = new THREE.Matrix4();
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scratchDir = new THREE.Vector3();
  const scratchMid = new THREE.Vector3();
  const scratchRiser = new THREE.Vector3();
  const scratchSpan = new THREE.Vector3();
  const plusZ = new THREE.Vector3(0, 0, 1);
  const plusY = new THREE.Vector3(0, 1, 0);
  const activeRagdollEnemyIds = new Set<string>();

  let renderedEnemies = 0;
  let renderedRagdolls = 0;
  let renderedSevered = 0;
  let renderedWalls = 0;
  let renderedArrows = 0;
  let renderedPortals = 0;
  let disposed = false;

  function applyWallInstance(
    mesh: THREE.InstancedMesh,
    index: number,
    cx: number,
    cz: number,
    yaw: number,
    w: number,
    h: number,
    t: number,
    tiltX = 0,
    tiltZ = 0,
  ): void {
    scratchPos.set(cx, 0, cz);
    scratchEuler.set(tiltX, yaw, tiltZ, 'YXZ');
    scratchQuat.setFromEuler(scratchEuler);
    scratchScale.set(w, h, t);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    mesh.setMatrixAt(index, scratchMatrix);
  }

  function finalizeInstancedMesh(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function hideAll(): void {
    keepGroup.visible = false;
    finalizeInstancedMesh(fenceIntactInst, 0);
    finalizeInstancedMesh(fenceSplinteredInst, 0);
    finalizeInstancedMesh(fenceBreachedInst, 0);
    finalizeInstancedMesh(wallIntactInst, 0);
    finalizeInstancedMesh(wallSplinteredInst, 0);
    finalizeInstancedMesh(wallBreachedInst, 0);
    finalizeInstancedMesh(previewValidInst, 0);
    finalizeInstancedMesh(previewInvalidInst, 0);
    wallCursorMesh.visible = false;
    for (let i = 0; i < portalSlots.length; i += 1) {
      const pSlot = portalSlots[i];
      pSlot.root.visible = false;
      if (pSlot.unregisterOcclusion) {
        pSlot.unregisterOcclusion();
        pSlot.unregisterOcclusion = null;
      }
      pSlot.boundPortalId = '';
      pSlot.boundX = Number.NaN;
      pSlot.boundZ = Number.NaN;
      pSlot.boundYaw = Number.NaN;
    }
    for (let i = 0; i < enemyRigPool.length; i += 1) {
      enemyRigPool[i].root.visible = false;
    }
    for (let i = 0; i < ragdollRigPool.length; i += 1) {
      ragdollRigPool[i].root.visible = false;
    }
    for (let i = 0; i < severedVisualPool.length; i += 1) {
      severedVisualPool[i].root.visible = false;
    }
    spearGroup.visible = false;
    handgunGroup.visible = false;
    bowGroup.visible = false;
    nockedArrowGroup.visible = false;
    for (let i = 0; i < arrowPool.length; i += 1) {
      arrowPool[i].visible = false;
    }
    renderedEnemies = 0;
    renderedRagdolls = 0;
    renderedSevered = 0;
    renderedWalls = 0;
    renderedArrows = 0;
    renderedPortals = 0;
  }

  function syncKeep(state: BlockoutSyncState): void {
    keepGroup.visible = state.arenaPlaced;
    if (!state.arenaPlaced) return;

    const maxHp = Math.max(1, state.keepMaxHp);
    const ratio = Math.max(0, Math.min(1, state.keepHp / maxHp));
    let stoneMat = keepStoneHealthyMat;
    if ((state.keepHitFlashSec ?? 0) > 0) {
      stoneMat = keepFlashMat;
    } else if (ratio <= 0.25) {
      stoneMat = keepStoneCriticalMat;
    } else if (ratio <= 0.55) {
      stoneMat = keepStoneDamagedMat;
    }
    if (keepTower.material !== stoneMat) {
      keepTower.material = stoneMat;
    }
    keepCrest.visible = ratio > 0 && !promoted.keep;
    if (ratio > 0) {
      const bob = Math.sin((state.timeSec ?? 0) * 2.2) * 0.005;
      keepCrest.position.y = 0.288 + bob;
      keepCrest.rotation.y = (state.timeSec ?? 0) * 0.9;
    }
  }

  function syncWallsAndPreview(state: BlockoutSyncState): void {
    let fiCount = 0;
    let fsCount = 0;
    let fbCount = 0;
    let wiCount = 0;
    let wsCount = 0;
    let wbCount = 0;
    let promotedP6Count = 0;

    if (state.arenaPlaced) {
      const defs = state.defenses;
      const p6Promoted = promoted.p6Defenses as ReadonlySet<string>;
      for (let i = 0; i < defs.length; i += 1) {
        const seg = defs[i];
        if (p6Promoted.size > 0 && p6Promoted.has(seg.defenseId)) {
          promotedP6Count += 1;
          continue;
        }
        const isFence = seg.defenseId === 'wooden_fence' || seg.defenseId === 'chain_link';
        const jitter = (hashIdDeterministically(seg.id) - 0.5) * 0.14;

        if (seg.state === 'intact') {
          if (isFence && fiCount < maxWalls) {
            applyWallInstance(
              fenceIntactInst,
              fiCount++,
              seg.centerX,
              seg.centerZ,
              seg.yawRadians,
              seg.widthMeters,
              seg.heightMeters,
              seg.thicknessMeters,
            );
          } else if (!isFence && wiCount < maxWalls) {
            applyWallInstance(
              wallIntactInst,
              wiCount++,
              seg.centerX,
              seg.centerZ,
              seg.yawRadians,
              seg.widthMeters,
              seg.heightMeters,
              seg.thicknessMeters,
            );
          }
        } else if (seg.state === 'splintered') {
          if (isFence && fsCount < maxWalls) {
            applyWallInstance(
              fenceSplinteredInst,
              fsCount++,
              seg.centerX,
              seg.centerZ,
              seg.yawRadians,
              seg.widthMeters * 0.96,
              seg.heightMeters * 0.78,
              seg.thicknessMeters * 0.92,
              jitter * 0.5,
              jitter,
            );
          } else if (!isFence && wsCount < maxWalls) {
            applyWallInstance(
              wallSplinteredInst,
              wsCount++,
              seg.centerX,
              seg.centerZ,
              seg.yawRadians,
              seg.widthMeters * 0.96,
              seg.heightMeters * 0.78,
              seg.thicknessMeters * 0.92,
              jitter * 0.5,
              jitter,
            );
          }
        } else {
          const rubbleH = Math.min(0.024, seg.heightMeters * 0.2);
          if (isFence && fbCount < maxWalls) {
            applyWallInstance(
              fenceBreachedInst,
              fbCount++,
              seg.centerX,
              seg.centerZ,
              seg.yawRadians,
              seg.widthMeters * 0.94,
              rubbleH,
              seg.thicknessMeters * 1.45,
            );
          } else if (!isFence && wbCount < maxWalls) {
            applyWallInstance(
              wallBreachedInst,
              wbCount++,
              seg.centerX,
              seg.centerZ,
              seg.yawRadians,
              seg.widthMeters * 0.94,
              rubbleH,
              seg.thicknessMeters * 1.45,
            );
          }
        }
      }
    }

    finalizeInstancedMesh(fenceIntactInst, fiCount);
    finalizeInstancedMesh(fenceSplinteredInst, fsCount);
    finalizeInstancedMesh(fenceBreachedInst, fbCount);
    finalizeInstancedMesh(wallIntactInst, wiCount);
    finalizeInstancedMesh(wallSplinteredInst, wsCount);
    finalizeInstancedMesh(wallBreachedInst, wbCount);
    renderedWalls = fiCount + fsCount + fbCount + wiCount + wsCount + wbCount + promotedP6Count;
    if (promoted.fences) {
      fenceIntactInst.visible = false;
      fenceSplinteredInst.visible = false;
      fenceBreachedInst.visible = false;
    }
    if (promoted.walls) {
      wallIntactInst.visible = false;
      wallSplinteredInst.visible = false;
      wallBreachedInst.visible = false;
    }

    let pvCount = 0;
    let piCount = 0;
    const previews = state.previewSegments;
    if (state.arenaPlaced && previews && previews.length > 0) {
      for (let i = 0; i < previews.length; i += 1) {
        const seg = previews[i];
        const spec = DEFENSE_BY_ID[seg.defenseId];
        const h = spec?.heightMeters ?? 0.11;
        const t = spec?.thicknessMeters ?? 0.035;
        if (seg.valid && pvCount < maxWalls) {
          applyWallInstance(
            previewValidInst,
            pvCount++,
            seg.centerX,
            seg.centerZ,
            seg.yawRadians,
            seg.widthMeters,
            h,
            t,
          );
        } else if (!seg.valid && piCount < maxWalls) {
          applyWallInstance(
            previewInvalidInst,
            piCount++,
            seg.centerX,
            seg.centerZ,
            seg.yawRadians,
            seg.widthMeters,
            h,
            t,
          );
        }
      }
    }
    finalizeInstancedMesh(previewValidInst, pvCount);
    finalizeInstancedMesh(previewInvalidInst, piCount);

    const cursor = state.wallCursor;
    if (state.arenaPlaced && cursor?.active) {
      wallCursorMesh.visible = true;
      wallCursorMesh.position.set(cursor.x, 0.004, cursor.z);
      if (cursor.mode === 'repair' || cursor.mode === 'rebuild') {
        wallCursorMesh.material = cursorRepairMat;
      } else {
        wallCursorMesh.material = cursor.valid === false ? cursorInvalidMat : cursorBuildMat;
      }
    } else {
      wallCursorMesh.visible = false;
    }
  }

  function syncPortals(state: BlockoutSyncState): void {
    const portals = state.arenaPlaced ? state.portals : [];
    const count = Math.min(portals.length, maxPortals);
    const pulse = 0.94 + Math.sin((state.timeSec ?? 0) * 3.5) * 0.06;

    for (let i = 0; i < maxPortals; i += 1) {
      const slot = portalSlots[i];
      if (i >= count) {
        slot.root.visible = false;
        if (slot.unregisterOcclusion) {
          slot.unregisterOcclusion();
          slot.unregisterOcclusion = null;
        }
        slot.boundPortalId = '';
        slot.boundX = Number.NaN;
        slot.boundZ = Number.NaN;
        slot.boundYaw = Number.NaN;
        continue;
      }
      const p = portals[i];
      slot.root.visible = true;
      slot.root.position.set(p.x, p.y, p.z);
      slot.root.rotation.set(0, p.facingYawRadians, 0);
      slot.coreMesh.scale.set(pulse, pulse * 1.18, 1);

      const poseChanged =
        slot.boundPortalId !== p.id ||
        !(Math.abs(slot.boundX - p.x) <= 1e-4) ||
        !(Math.abs(slot.boundZ - p.z) <= 1e-4) ||
        !(Math.abs(slot.boundYaw - p.facingYawRadians) <= 1e-4);
      if (arenaOcclusion && (!slot.unregisterOcclusion || poseChanged)) {
        if (slot.unregisterOcclusion) {
          slot.unregisterOcclusion();
          slot.unregisterOcclusion = null;
        }
        try {
          slot.unregisterOcclusion = arenaOcclusion.registerPortalOpening(slot.mouth, 0.095);
          slot.boundPortalId = p.id;
          slot.boundX = p.x;
          slot.boundZ = p.z;
          slot.boundYaw = p.facingYawRadians;
        } catch {
          slot.unregisterOcclusion = null;
          slot.boundPortalId = '';
          slot.boundX = Number.NaN;
          slot.boundZ = Number.NaN;
          slot.boundYaw = Number.NaN;
        }
      }
    }
    renderedPortals = count;
  }

  function syncRagdollsAndSevered(state: BlockoutSyncState): void {
    activeRagdollEnemyIds.clear();
    const ragdolls = state.arenaPlaced ? (state.ragdolls ?? []) : [];
    const ragdollCount = Math.min(ragdolls.length, maxRagdolls);

    for (let i = 0; i < maxRagdolls; i += 1) {
      const slot = ragdollRigPool[i];
      if (i >= ragdollCount) {
        slot.root.visible = false;
        continue;
      }
      const rag = ragdolls[i];
      activeRagdollEnemyIds.add(rag.enemyId);
      slot.root.visible = !promoted.enemyArchetypes.has(rag.archetype);

      const arch = BLOCKOUT_DIMENSIONS.enemies[rag.archetype];
      const h = arch.height;
      const mat = archetypeMats[rag.archetype].primary;
      const bothLegsDetached = rag.parts.left_leg.detached && rag.parts.right_leg.detached;

      for (let p = 0; p < RAGDOLL_PART_NAMES.length; p += 1) {
        const partName = RAGDOLL_PART_NAMES[p];
        const partTransform = rag.parts[partName];
        const partGroup = slot.parts[partName];
        const partMesh = slot.partMeshes[partName];
        partGroup.visible = !partTransform.detached;
        if (!partTransform.detached) {
          partGroup.position.set(partTransform.x, partTransform.y, partTransform.z);
          partGroup.quaternion.set(
            partTransform.qx,
            partTransform.qy,
            partTransform.qz,
            partTransform.qw,
          );
          partGroup.scale.setScalar(h);
          if (partMesh.material !== mat) {
            partMesh.material = mat;
          }
        }
      }

      slot.stumps.head.visible = rag.parts.head.detached;
      slot.stumps.left_arm.visible = rag.parts.left_arm.detached;
      slot.stumps.right_arm.visible = rag.parts.right_arm.detached;
      slot.stumps.left_leg.visible = !bothLegsDetached && rag.parts.left_leg.detached;
      slot.stumps.right_leg.visible = !bothLegsDetached && rag.parts.right_leg.detached;
      slot.stumps.torso_split.visible = bothLegsDetached;
    }
    renderedRagdolls = ragdollCount;

    const severed = state.arenaPlaced ? (state.severedParts ?? []) : [];
    const severedCount = Math.min(severed.length, maxSevered);
    for (let i = 0; i < maxSevered; i += 1) {
      const slot = severedVisualPool[i];
      if (i >= severedCount) {
        slot.root.visible = false;
        continue;
      }
      const sev = severed[i];
      slot.root.visible = !promoted.enemyArchetypes.has(sev.archetype);
      slot.root.position.set(sev.x, sev.y, sev.z);
      slot.root.quaternion.set(sev.qx, sev.qy, sev.qz, sev.qw);
      const h = BLOCKOUT_DIMENSIONS.enemies[sev.archetype].height;
      slot.root.scale.setScalar(h);

      const mat = archetypeMats[sev.archetype].primary;
      if (slot.limbMesh.material !== mat) {
        slot.limbMesh.material = mat;
      }

      if (sev.zone === 'head') {
        slot.limbMesh.geometry = unitHeadGeo;
        slot.stumpCap.position.set(0, -0.09, 0);
      } else if (sev.zone === 'left_arm' || sev.zone === 'right_arm') {
        slot.limbMesh.geometry = unitArmGeo;
        slot.stumpCap.position.set(0, 0.12, 0);
      } else {
        slot.limbMesh.geometry = unitLegGeo;
        slot.stumpCap.position.set(0, 0.14, 0);
      }
    }
    renderedSevered = severedCount;
  }

  function syncAliveEnemies(state: BlockoutSyncState): void {
    const enemies = state.arenaPlaced ? state.enemies : [];
    const timeSec = state.timeSec ?? 0;
    let slotIdx = 0;

    for (let i = 0; i < enemies.length && slotIdx < maxEnemies; i += 1) {
      const enemy = enemies[i];
      if (enemy.state === 'dead' || activeRagdollEnemyIds.has(enemy.id)) continue;

      const slot = enemyRigPool[slotIdx];
      slotIdx += 1;
      slot.root.visible = !promoted.enemyArchetypes.has(enemy.archetype);
      slot.root.position.set(enemy.x, enemy.y, enemy.z);
      slot.root.rotation.set(0, enemy.yawRadians, 0);

      const arch = BLOCKOUT_DIMENSIONS.enemies[enemy.archetype];
      const h = arch.height;
      slot.root.scale.setScalar(h);

      const phase = timeSec * 10 + hashIdDeterministically(enemy.id) * Math.PI * 2;
      const isClimbing = enemy.state === 'climbing_edge';
      const isAttacking = enemy.state === 'attacking_segment' || enemy.state === 'attacking_keep';
      const isMarching = enemy.state === 'marching';

      const legSwing = isMarching
        ? Math.sin(phase) * 0.45
        : isClimbing
          ? Math.sin(phase * 1.4) * 0.55
          : 0;
      const armSwing = isAttacking
        ? -1.2 + Math.sin(phase * 1.6) * 0.9
        : isClimbing
          ? -1.4 + Math.cos(phase * 1.4) * 0.65
          : isMarching
            ? -Math.sin(phase) * 0.4
            : 0;
      const bodyBob = isMarching ? Math.abs(Math.sin(phase)) * 0.035 : 0;

      const primaryMat =
        enemy.hitFlashSec > 0 ? hitFlashMat : archetypeMats[enemy.archetype].primary;

      const severedSet = enemy.severedZones;
      const hasTorsoSplit = severedSet.includes('torso_split');
      const headSevered = severedSet.includes('head');
      const lArmSevered = severedSet.includes('left_arm');
      const rArmSevered = severedSet.includes('right_arm');
      const lLegSevered = hasTorsoSplit || severedSet.includes('left_leg');
      const rLegSevered = hasTorsoSplit || severedSet.includes('right_leg');

      slot.parts.torso.visible = true;
      slot.parts.torso.position.set(
        PART_RATIO_BY_NAME.torso.offsetXRatio,
        PART_RATIO_BY_NAME.torso.offsetYRatio + bodyBob,
        PART_RATIO_BY_NAME.torso.offsetZRatio,
      );
      slot.parts.torso.rotation.set(isClimbing ? 0.25 : 0, 0, 0);

      slot.parts.head.visible = !headSevered;
      slot.parts.head.position.set(
        PART_RATIO_BY_NAME.head.offsetXRatio,
        PART_RATIO_BY_NAME.head.offsetYRatio + bodyBob,
        PART_RATIO_BY_NAME.head.offsetZRatio,
      );

      slot.parts.left_arm.visible = !lArmSevered;
      slot.parts.left_arm.position.set(
        PART_RATIO_BY_NAME.left_arm.offsetXRatio,
        PART_RATIO_BY_NAME.left_arm.offsetYRatio + bodyBob,
        PART_RATIO_BY_NAME.left_arm.offsetZRatio,
      );
      slot.parts.left_arm.rotation.set(armSwing, 0, 0);

      slot.parts.right_arm.visible = !rArmSevered;
      slot.parts.right_arm.position.set(
        PART_RATIO_BY_NAME.right_arm.offsetXRatio,
        PART_RATIO_BY_NAME.right_arm.offsetYRatio + bodyBob,
        PART_RATIO_BY_NAME.right_arm.offsetZRatio,
      );
      slot.parts.right_arm.rotation.set(-armSwing, 0, 0);

      slot.parts.left_leg.visible = !lLegSevered;
      slot.parts.left_leg.position.set(
        PART_RATIO_BY_NAME.left_leg.offsetXRatio,
        PART_RATIO_BY_NAME.left_leg.offsetYRatio,
        PART_RATIO_BY_NAME.left_leg.offsetZRatio,
      );
      slot.parts.left_leg.rotation.set(legSwing, 0, 0);

      slot.parts.right_leg.visible = !rLegSevered;
      slot.parts.right_leg.position.set(
        PART_RATIO_BY_NAME.right_leg.offsetXRatio,
        PART_RATIO_BY_NAME.right_leg.offsetYRatio,
        PART_RATIO_BY_NAME.right_leg.offsetZRatio,
      );
      slot.parts.right_leg.rotation.set(-legSwing, 0, 0);

      for (let p = 0; p < RAGDOLL_PART_NAMES.length; p += 1) {
        const partMesh = slot.partMeshes[RAGDOLL_PART_NAMES[p]];
        if (partMesh.material !== primaryMat) {
          partMesh.material = primaryMat;
        }
      }

      slot.stumps.head.visible = headSevered;
      slot.stumps.left_arm.visible = lArmSevered;
      slot.stumps.right_arm.visible = rArmSevered;
      slot.stumps.left_leg.visible = !hasTorsoSplit && lLegSevered;
      slot.stumps.right_leg.visible = !hasTorsoSplit && rLegSevered;
      slot.stumps.torso_split.visible = hasTorsoSplit;

      for (let a = 0; a < ARCHETYPE_IDS.length; a += 1) {
        const archId = ARCHETYPE_IDS[a];
        slot.archetypeExtras[archId].visible = archId === enemy.archetype;
      }
    }

    for (let i = slotIdx; i < maxEnemies; i += 1) {
      enemyRigPool[i].root.visible = false;
    }
    renderedEnemies = slotIdx;
  }

  const scratchUp = new THREE.Vector3();
  const scratchRight = new THREE.Vector3();
  const weaponBasisMat = new THREE.Matrix4();
  const lastWeaponRight = new THREE.Vector3(1, 0, 0);

  function orientWeaponStable(
    target: THREE.Object3D,
    forward: THREE.Vector3,
    refUp?: THREE.Vector3 | null,
  ): void {
    scratchDir.copy(forward);
    if (scratchDir.lengthSq() > 1e-8) {
      scratchDir.normalize();
    } else {
      scratchDir.set(0, 0, -1);
    }
    const desiredUp = refUp && refUp.lengthSq() > 1e-6 ? refUp : plusY;
    scratchRight.crossVectors(desiredUp, scratchDir);
    if (scratchRight.lengthSq() < 0.01) {
      scratchRight
        .copy(lastWeaponRight)
        .addScaledVector(scratchDir, -lastWeaponRight.dot(scratchDir));
      if (scratchRight.lengthSq() < 1e-8) {
        scratchRight.set(1, 0, 0).addScaledVector(scratchDir, -scratchDir.x);
      }
    }
    scratchRight.normalize();
    lastWeaponRight.copy(scratchRight);
    scratchUp.crossVectors(scratchDir, scratchRight);
    weaponBasisMat.makeBasis(scratchRight, scratchUp, scratchDir);
    target.quaternion.setFromRotationMatrix(weaponBasisMat);
  }

  function syncWeapons(state: BlockoutSyncState): void {
    const buildTool = state.activeBuildTool ?? 'none';
    const weaponId = state.activeWeaponId ?? 'bare_hands';

    // 1. Spear
    const spear = state.spear;
    const showSpear =
      state.arenaPlaced &&
      spear !== null &&
      spear !== undefined &&
      ((buildTool === 'none' && weaponId === 'spear') || spear.mode === 'thrown');
    if (showSpear && spear) {
      spearGroup.visible = true;
      spearGroup.position.copy(spear.gripPosition);
      orientWeaponStable(
        spearGroup,
        spear.shaftDirection,
        spear.mode === 'held' ? spear.upDirection : null,
      );
    } else {
      spearGroup.visible = false;
    }

    // 2. Handgun
    const handgun = state.handgun;
    const showHandgun =
      state.arenaPlaced &&
      buildTool === 'none' &&
      weaponId === 'handgun' &&
      handgun !== null &&
      handgun !== undefined;
    if (showHandgun && handgun) {
      handgunGroup.visible = true;
      orientWeaponStable(handgunGroup, handgun.aimDirection, handgun.upDirection);
      if (handgun.recoilKick > 0) {
        scratchQuat.setFromAxisAngle(scratchPos.set(1, 0, 0), -handgun.recoilKick * 0.28);
        handgunGroup.quaternion.multiply(scratchQuat);
      }
      if (handgun.gripOrigin) {
        handgunGroup.position.copy(handgun.gripOrigin);
      } else {
        // Synthetic callers passing only muzzleOrigin: back out the (-gripSocket) offset after
        // recoil so muzzleSocket at local (0, 0.048, 0.141) lands exactly on handgun.muzzleOrigin.
        scratchPos.set(0, 0.048, 0.141).applyQuaternion(handgunGroup.quaternion);
        handgunGroup.position.copy(handgun.muzzleOrigin).sub(scratchPos);
      }
      muzzleFlashMesh.visible = handgun.recoilKick > 0.65;
    } else {
      handgunGroup.visible = false;
      muzzleFlashMesh.visible = false;
    }

    // 3. Thumb-Index Bow & Dynamic String
    const bow = state.bow;
    const showBow =
      state.arenaPlaced && buildTool === 'none' && weaponId === 'bow_arrow' && bow?.active === true;
    if (showBow && bow) {
      bowGroup.visible = true;
      scratchMid.addVectors(bow.thumbTip, bow.indexTip).multiplyScalar(0.5);
      scratchDir.copy(bow.aimDirection);
      if (scratchDir.lengthSq() > 1e-8) {
        scratchDir.normalize();
      } else {
        scratchDir.set(0, 0, -1);
      }
      // Bow riser bows forward along aimDirection from midpoint of thumbTip & indexTip
      scratchRiser.copy(scratchMid).addScaledVector(scratchDir, 0.045);

      bowRiserMesh.position.copy(scratchRiser);
      bowRiserMesh.quaternion.setFromUnitVectors(plusZ, scratchDir);

      // Upper limb: scratchRiser -> indexTip
      scratchSpan.subVectors(bow.indexTip, scratchRiser);
      const upperLen = Math.max(0.01, scratchSpan.length());
      bowUpperLimb.position.addVectors(scratchRiser, bow.indexTip).multiplyScalar(0.5);
      bowUpperLimb.scale.set(1, upperLen, 1);
      if (upperLen > 1e-5) {
        scratchSpan.multiplyScalar(1 / upperLen);
        bowUpperLimb.quaternion.setFromUnitVectors(plusY, scratchSpan);
      }

      // Lower limb: scratchRiser -> thumbTip
      scratchSpan.subVectors(bow.thumbTip, scratchRiser);
      const lowerLen = Math.max(0.01, scratchSpan.length());
      bowLowerLimb.position.addVectors(scratchRiser, bow.thumbTip).multiplyScalar(0.5);
      bowLowerLimb.scale.set(1, lowerLen, 1);
      if (lowerLen > 1e-5) {
        scratchSpan.multiplyScalar(1 / lowerLen);
        bowLowerLimb.quaternion.setFromUnitVectors(plusY, scratchSpan);
      }

      // Dynamic bowstring: thumbTip -> nockPoint -> indexTip
      bowStringPositions[0] = bow.thumbTip.x;
      bowStringPositions[1] = bow.thumbTip.y;
      bowStringPositions[2] = bow.thumbTip.z;
      bowStringPositions[3] = bow.nockPoint.x;
      bowStringPositions[4] = bow.nockPoint.y;
      bowStringPositions[5] = bow.nockPoint.z;
      bowStringPositions[6] = bow.indexTip.x;
      bowStringPositions[7] = bow.indexTip.y;
      bowStringPositions[8] = bow.indexTip.z;
      bowStringAttr.needsUpdate = true;

      if (bow.arrowNocked) {
        nockedArrowGroup.visible = true;
        nockedArrowGroup.position.copy(bow.nockPoint);
        nockedArrowGroup.quaternion.setFromUnitVectors(plusZ, scratchDir);
      } else {
        nockedArrowGroup.visible = false;
      }
    } else {
      bowGroup.visible = false;
      nockedArrowGroup.visible = false;
    }

    // 4. Pooled Flying / Stuck Arrows (always rendered while active, even after weapon switch)
    const arrows = state.arenaPlaced ? (state.arrows ?? []) : [];
    const arrowCount = Math.min(arrows.length, maxArrows);
    let visibleArrows = 0;
    for (let i = 0; i < maxArrows; i += 1) {
      const ag = arrowPool[i];
      if (i >= arrowCount) {
        ag.visible = false;
        continue;
      }
      const arrow = arrows[i];
      if (!arrow.active) {
        ag.visible = false;
        continue;
      }
      visibleArrows += 1;
      ag.visible = true;
      ag.position.copy(arrow.position);
      scratchDir.copy(arrow.direction);
      if (scratchDir.lengthSq() > 1e-8) {
        scratchDir.normalize();
      } else {
        scratchDir.set(0, 0, -1);
      }
      ag.quaternion.setFromUnitVectors(plusZ, scratchDir);
    }
    renderedArrows = visibleArrows;
  }

  function setPromotedOverrides(overrides: Partial<BlockoutPromotedOverrides>): void {
    if (disposed) return;
    if (overrides.keep !== undefined) promoted.keep = overrides.keep;
    if (overrides.fences !== undefined) promoted.fences = overrides.fences;
    if (overrides.walls !== undefined) promoted.walls = overrides.walls;
    if (overrides.portals !== undefined) promoted.portals = overrides.portals;
    if (overrides.spear !== undefined) promoted.spear = overrides.spear;
    if (overrides.handgun !== undefined) promoted.handgun = overrides.handgun;
    if (overrides.bow !== undefined) promoted.bow = overrides.bow;
    if (overrides.arrows !== undefined) promoted.arrows = overrides.arrows;
    if (overrides.enemyArchetypes !== undefined) {
      const target = promoted.enemyArchetypes as Set<EnemyArchetypeId>;
      target.clear();
      for (const id of overrides.enemyArchetypes) target.add(id);
    }
    if (overrides.p6Defenses !== undefined) {
      const target = promoted.p6Defenses as Set<P6DefenseId>;
      target.clear();
      for (const id of overrides.p6Defenses) target.add(id);
    }

    keepPlinth.visible = !promoted.keep;
    keepTower.visible = !promoted.keep;
    keepParapet.visible = !promoted.keep;
    if (promoted.keep) keepCrest.visible = false;
    for (let i = 0; i < portalSlots.length; i += 1) {
      const meshes = portalSlots[i].bodyMeshes;
      for (let m = 0; m < meshes.length; m += 1) meshes[m].visible = !promoted.portals;
    }
    spearShaftMesh.visible = !promoted.spear;
    spearTipMesh.visible = !promoted.spear;
    hgSlideMesh.visible = !promoted.handgun;
    hgGripMesh.visible = !promoted.handgun;
    bowUpperLimb.visible = !promoted.bow;
    bowLowerLimb.visible = !promoted.bow;
    bowRiserMesh.visible = !promoted.bow;
    bowStringLine.visible = !promoted.bow;
    const arrowGroups = [nockedArrowGroup, ...arrowPool];
    for (const group of arrowGroups) {
      for (const child of group.children) {
        if (child.userData.blockoutBody) child.visible = !promoted.arrows;
      }
    }
  }

  function sync(state: BlockoutSyncState): void {
    if (disposed) return;
    if (!state.arenaPlaced) {
      hideAll();
      return;
    }
    syncKeep(state);
    syncWallsAndPreview(state);
    syncPortals(state);
    syncRagdollsAndSevered(state);
    syncAliveEnemies(state);
    syncWeapons(state);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    hideAll();
    fenceIntactInst.dispose();
    fenceSplinteredInst.dispose();
    fenceBreachedInst.dispose();
    wallIntactInst.dispose();
    wallSplinteredInst.dispose();
    wallBreachedInst.dispose();
    previewValidInst.dispose();
    previewInvalidInst.dispose();
    for (const geo of ownedGeometries) {
      geo.dispose();
    }
    ownedGeometries.clear();
    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    ownedMaterials.clear();
    root.clear();
    root.removeFromParent();
  }

  return {
    root,
    keepGroup,
    bowStringLine,
    get renderedEnemies() {
      return renderedEnemies;
    },
    get renderedRagdolls() {
      return renderedRagdolls;
    },
    get renderedSevered() {
      return renderedSevered;
    },
    get renderedWalls() {
      return renderedWalls;
    },
    get renderedArrows() {
      return renderedArrows;
    },
    get renderedPortals() {
      return renderedPortals;
    },
    promotedOverrides: promoted,
    sync,
    setPromotedOverrides,
    dispose,
  };
}
