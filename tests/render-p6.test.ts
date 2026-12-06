import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFENSE_BY_ID, type DefenseId } from '../src/content/defenses.ts';
import { parseRuntimeAssetManifest } from '../src/render/asset-manifest.ts';
import type { BlockoutSyncState } from '../src/render/blockouts.ts';
import {
  createEntityRenderer,
  type EntityRenderer,
  P6_BREACHED_FLATTEN_Y,
  P6_PROMOTED_MODEL_IDS,
  type P6PromotedModelId,
  PROMOTED_ENTITY_MODEL_IDS,
  type PromotedGltfAsset,
  precompileEntityShaders,
} from '../src/render/entity-renderer.ts';
import type { DefenseSegment } from '../src/sim/defense-store.ts';

function p6Asset(id: string): PromotedGltfAsset {
  const scene = new THREE.Group();
  scene.name = id;
  const mat = new THREE.MeshStandardMaterial({ color: 0x777777 });
  mat.name = `${id}_mat`;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.03), mat);
  mesh.name = `${id}_mesh`;
  scene.add(mesh);
  if (id === 'ballista_turret') {
    // Two primitives (base + carriage) like the shipped GLB.
    const yaw = new THREE.Group();
    yaw.name = 'turretYaw';
    yaw.position.y = 0.046;
    const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.1), mat);
    carriage.name = 'ballista_carriage';
    yaw.add(carriage);
    scene.add(yaw);
  }
  return { scene, animations: [] };
}

function makeSegment(
  id: string,
  defenseId: DefenseId,
  state: DefenseSegment['state'],
  centerX: number,
): DefenseSegment {
  const spec = DEFENSE_BY_ID[defenseId];
  const width = spec.segmentWidthMeters;
  return {
    id,
    defenseId,
    startX: centerX - width / 2,
    startZ: 0.2,
    endX: centerX + width / 2,
    endZ: 0.2,
    centerX,
    centerZ: 0.2,
    yawRadians: 0,
    widthMeters: width,
    heightMeters: spec.heightMeters,
    thicknessMeters: spec.thicknessMeters,
    hp: 10,
    maxHp: 10,
    state,
  };
}

function baseState(overrides: Partial<BlockoutSyncState> = {}): BlockoutSyncState {
  return {
    arenaPlaced: true,
    keepHp: 500,
    keepMaxHp: 500,
    enemies: [],
    defenses: [],
    portals: [],
    timeSec: 0,
    ...overrides,
  };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  vi.restoreAllMocks();
});

function newEntities(): { arenaRoot: THREE.Group; entities: EntityRenderer } {
  const arenaRoot = new THREE.Group();
  const entities = createEntityRenderer(arenaRoot, { maxEnemies: 4, maxRagdolls: 2 });
  disposers.push(() => entities.dispose());
  return { arenaRoot, entities };
}

function installP6(entities: EntityRenderer, ids: readonly P6PromotedModelId[]): void {
  for (const id of ids) expect(entities.installTemplate(id, p6Asset(id))).toBe(true);
}

const count = (root: THREE.Object3D, name: string): number | undefined =>
  (root.getObjectByName(name) as THREE.InstancedMesh | undefined)?.count;

const SEGMENTS = (): DefenseSegment[] => [
  makeSegment('c1', 'chain_link', 'intact', -0.6),
  makeSegment('c2', 'chain_link', 'splintered', -0.38),
  makeSegment('c3', 'chain_link', 'breached', -0.16),
  makeSegment('s1', 'stone_wall', 'intact', 0.06),
  makeSegment('t1', 'spike_trap', 'intact', 0.28),
  makeSegment('t2', 'spike_trap', 'breached', 0.5),
  makeSegment('b1', 'ballista_turret', 'splintered', 0.72),
];

describe('P6-T6 entity renderer: Phase 6 defenses and held weapons', () => {
  it('keeps P6 ids separate from the Phase 4 promoted list', () => {
    expect(P6_PROMOTED_MODEL_IDS).toHaveLength(14);
    for (const id of P6_PROMOTED_MODEL_IDS) {
      expect((PROMOTED_ENTITY_MODEL_IDS as readonly string[]).includes(id)).toBe(false);
    }
  });

  it('falls back to blockout boxes for P6 segments until their models are installed', () => {
    const { arenaRoot, entities } = newEntities();
    entities.sync(baseState({ defenses: SEGMENTS() }));
    expect(entities.renderedWalls).toBe(7);
    // chain_link → fence blockout; stone/trap/turret → wall blockout.
    expect(count(arenaRoot, 'fence-intact-instanced')).toBe(1);
    expect(count(arenaRoot, 'fence-splintered-instanced')).toBe(1);
    expect(count(arenaRoot, 'fence-breached-instanced')).toBe(1);
    expect(count(arenaRoot, 'wall-intact-instanced')).toBe(2);
    expect(count(arenaRoot, 'wall-breached-instanced')).toBe(1);
    expect(arenaRoot.getObjectByName('promoted-chain_link_intact')).toBeUndefined();
  });

  it('instances each P6 family per damage state and hides their blockout boxes', () => {
    const { arenaRoot, entities } = newEntities();
    installP6(entities, [
      'chain_link_intact',
      'chain_link_torn_mesh',
      'chain_link_collapsed_breach',
      'stone_wall_intact',
      'stone_wall_cracked_masonry',
      'stone_wall_rubble_breach',
      'spike_trap',
      'ballista_turret',
    ]);
    expect(entities.promotedOverrides.p6Defenses.has('chain_link')).toBe(true);
    expect(entities.promotedOverrides.p6Defenses.has('barbed_wire')).toBe(false);

    const defenses = [...SEGMENTS(), makeSegment('w1', 'barbed_wire', 'intact', 0.94)];
    entities.sync(baseState({ defenses }));
    expect(count(arenaRoot, 'promoted-chain_link_intact')).toBe(1);
    expect(count(arenaRoot, 'promoted-chain_link_torn_mesh')).toBe(1);
    expect(count(arenaRoot, 'promoted-chain_link_collapsed_breach')).toBe(1);
    expect(count(arenaRoot, 'promoted-stone_wall_intact')).toBe(1);
    expect(count(arenaRoot, 'promoted-stone_wall_cracked_masonry')).toBe(0);
    expect(arenaRoot.getObjectByName('promoted-stone_wall_cracked_masonry')?.visible).toBe(false);
    expect(count(arenaRoot, 'promoted-spike_trap')).toBe(2);
    // Multi-primitive GLB: one InstancedMesh per primitive, all sharing the state's count.
    expect(count(arenaRoot, 'promoted-ballista_turret-0')).toBe(1);
    expect(count(arenaRoot, 'promoted-ballista_turret-1')).toBe(1);

    // Promoted P6 segments skip the blockout boxes; barbed wire (not installed) keeps its box.
    expect(count(arenaRoot, 'fence-intact-instanced')).toBe(0);
    expect(count(arenaRoot, 'fence-breached-instanced')).toBe(0);
    expect(count(arenaRoot, 'wall-intact-instanced')).toBe(1);
    expect(count(arenaRoot, 'wall-breached-instanced')).toBe(0);
    expect(entities.renderedWalls).toBe(8);

    // Breached single-model trap renders flattened at the rebuild spot.
    const trap = arenaRoot.getObjectByName('promoted-spike_trap') as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    trap.getMatrixAt(0, m);
    m.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    expect(scale.y).toBeCloseTo(1);
    trap.getMatrixAt(1, m);
    m.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    expect(scale.y).toBeCloseTo(P6_BREACHED_FLATTEN_Y);

    // No wooden corner posts or shadows for P6 instanced meshes.
    for (const id of P6_PROMOTED_MODEL_IDS) {
      arenaRoot.getObjectByName(`promoted-${id}`)?.traverse((o) => {
        if (o instanceof THREE.Mesh) expect(o.castShadow).toBe(false);
      });
    }
    expect(arenaRoot.getObjectByName('promoted-ballista_turret-1')?.castShadow).toBe(false);

    // State change moves the segment between state models.
    defenses[0] = { ...defenses[0], state: 'breached' };
    entities.sync(baseState({ defenses }));
    expect(count(arenaRoot, 'promoted-chain_link_intact')).toBe(0);
    expect(count(arenaRoot, 'promoted-chain_link_collapsed_breach')).toBe(2);

    const stats = entities.stats();
    expect(stats.promotedDrawCalls).toBe(6);
  });

  it('shows exactly one P6 weapon along its forward axis and hides all when the pose clears', () => {
    const { arenaRoot, entities } = newEntities();
    installP6(entities, ['sword', 'machine_gun', 'grenade']);
    const holder = (id: string) =>
      arenaRoot.getObjectByName(`promoted-p6-weapon-${id}`) as THREE.Object3D;
    entities.sync(baseState());
    expect(holder('sword').visible).toBe(false);

    const position = new THREE.Vector3(0.1, 0.2, 0.3);
    const forward = new THREE.Vector3(1, 0, 0);
    entities.sync(baseState({ p6WeaponPose: { modelId: 'sword', position, forward } }));
    expect(holder('sword').visible).toBe(true);
    expect(holder('machine_gun').visible).toBe(false);
    expect(holder('grenade').visible).toBe(false);
    expect(holder('sword').position.toArray()).toEqual([0.1, 0.2, 0.3]);
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(holder('sword').quaternion);
    expect(axis.x).toBeCloseTo(1);

    // Straight-up blade: stable basis, no NaN.
    forward.set(0, 1, 0);
    entities.sync(baseState({ p6WeaponPose: { modelId: 'sword', position, forward } }));
    axis.set(0, 0, 1).applyQuaternion(holder('sword').quaternion);
    expect(axis.y).toBeCloseTo(1);
    expect(Number.isNaN(holder('sword').quaternion.w)).toBe(false);

    entities.sync(
      baseState({
        p6WeaponPose: { modelId: 'machine_gun', position, forward: forward.set(0, 0, -1) },
      }),
    );
    expect(holder('sword').visible).toBe(false);
    expect(holder('machine_gun').visible).toBe(true);
    holder('machine_gun').traverse((o) => {
      if (o instanceof THREE.Mesh) expect(o.castShadow).toBe(false);
    });

    entities.sync(baseState({ p6WeaponPose: null }));
    expect(holder('machine_gun').visible).toBe(false);
  });

  it('loads P6 models from the manifest and reports missing ones separately without throwing', async () => {
    const { entities } = newEntities();
    const models: Record<string, string> = {};
    for (const id of P6_PROMOTED_MODEL_IDS) models[id] = `./assets/models/p6/${id}.glb`;
    delete models.grenade;
    const manifest = parseRuntimeAssetManifest({ schema_version: 1, models });
    const source = {
      loadGltf: vi.fn(async (url: string) => {
        const id = url.slice(url.lastIndexOf('/') + 1, -4);
        if (id === 'barbed_wire') throw new Error('network');
        return p6Asset(id);
      }),
    };
    const report = await entities.loadPromotedAssets(source, manifest);
    expect(report.missingP6).toEqual(['grenade']);
    expect(report.failed).toEqual(['barbed_wire']);
    expect(report.loaded).toHaveLength(12);
    expect(report.missing).toHaveLength(PROMOTED_ENTITY_MODEL_IDS.length);
    expect(entities.promotedOverrides.p6Defenses.has('stone_wall')).toBe(true);
    expect(entities.promotedOverrides.p6Defenses.has('barbed_wire')).toBe(false);
  });

  it('links every P6 material behind the precompile veil before gameplay', async () => {
    const { arenaRoot, entities } = newEntities();
    installP6(entities, [...P6_PROMOTED_MODEL_IDS]);
    const scene = new THREE.Scene();
    scene.add(arenaRoot);
    const seen = new Set<string>();
    const compile = vi.fn((s: THREE.Object3D) => {
      s.traverseVisible((o) => {
        if (o instanceof THREE.Mesh) seen.add((o.material as THREE.Material).name);
      });
    });
    await precompileEntityShaders(
      { compile, render: vi.fn() },
      scene,
      new THREE.PerspectiveCamera(),
      entities,
    );
    for (const id of P6_PROMOTED_MODEL_IDS) expect(seen.has(`${id}_mat`)).toBe(true);
    // Visibility restored after the veil.
    expect(arenaRoot.getObjectByName('promoted-p6-weapon-sword')?.visible).toBe(false);
    expect(arenaRoot.getObjectByName('promoted-spike_trap')?.visible).toBe(false);
  });

  it('disposes P6 instanced meshes and leaves the arena root empty', () => {
    const arenaRoot = new THREE.Group();
    const entities = createEntityRenderer(arenaRoot);
    installP6(entities, [...P6_PROMOTED_MODEL_IDS]);
    entities.dispose();
    expect(arenaRoot.children).toHaveLength(0);
  });
});
