import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENEMY_BY_ID, type EnemyArchetypeId } from '../src/content/enemies.ts';
import { createArenaManager } from '../src/mr/arena-manager.ts';
import { ENEMY_ANATOMY_PART_SPECS } from '../src/physics/hand-colliders.ts';
import {
  type ActiveRagdollSnapshot,
  type ActiveSeveredPartSnapshot,
  RAGDOLL_PART_NAMES,
  type RagdollPartName,
  type RagdollPartTransform,
} from '../src/physics/ragdoll-pool.ts';
import {
  createPromotedTextureUrlResolver,
  parseRuntimeAssetManifest,
} from '../src/render/asset-manifest.ts';
import type { BlockoutSyncState } from '../src/render/blockouts.ts';
import {
  createEntityRenderer,
  createKeepDamageUniforms,
  ENEMY_STATE_CLIPS,
  type EntityRenderer,
  PART_BONE_NAMES,
  PROMOTED_ENTITY_MODEL_IDS,
  type PromotedGltfAsset,
  patchKeepDamageMaterial,
  precompileEntityShaders,
} from '../src/render/entity-renderer.ts';
import {
  createDarkFantasyEnvironmentScene,
  createTableWarLighting,
  KEY_SHADOW_MAP_SIZE,
  TRANSIENT_LIGHT_COUNT,
  TRANSIENT_LIGHT_PRESETS,
} from '../src/render/lighting.ts';
import {
  bindRiftApertureMesh,
  createRiftPortalMaterial,
  PORTAL_CRIMSON_HEX,
  PORTAL_SHADER_NAME,
  PORTAL_VIOLET_HEX,
  SPAWN_PULSE_DECAY_PER_SEC,
} from '../src/render/portal-shader.ts';
import {
  attachPromotedWarTable,
  createVrWarRoomEnvironment,
  createVrWarRoomFactory,
  createWarRoomMaterialKit,
  WAR_ROOM_DEFAULT_FLAME_HEX,
  WAR_ROOM_MAX_DRAW_CALLS,
  WAR_ROOM_MAX_TRIANGLES,
  WAR_ROOM_ROOT_NAME,
  WAR_ROOM_WORLD_ID,
} from '../src/render/vr-war-room.ts';
import type { SimEnemy } from '../src/sim/combat-engine.ts';
import type { DefenseSegment } from '../src/sim/defense-store.ts';
import type { BowState } from '../src/weapons/bow-arrow.ts';
import type { HandgunState } from '../src/weapons/handgun.ts';
import type { SpearState } from '../src/weapons/spear.ts';

// ---------------------------------------------------------------------------
// Fake GLB templates built with the exact node names exported by Blender
// ---------------------------------------------------------------------------

function pbr(name: string): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0x777777 });
  mat.name = name;
  return mat;
}

function staticAsset(rootName: string, meshNames: readonly string[]): PromotedGltfAsset {
  const scene = new THREE.Group();
  scene.name = rootName;
  for (const name of meshNames) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), pbr(`${name}_mat`));
    mesh.name = name;
    scene.add(mesh);
  }
  return { scene, animations: [] };
}

function addEmpty(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0): THREE.Object3D {
  const node = new THREE.Object3D();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

/** Bone layout mirrors goblin_raider.glb: torso parents the 5 limbs and 5 hidden stump caps. */
function enemyAsset(archetype: EnemyArchetypeId): PromotedGltfAsset {
  const h = ENEMY_BY_ID[archetype].heightMeters;
  const scene = new THREE.Group();
  scene.name = archetype;
  const torso = new THREE.Bone();
  torso.name = 'torso';
  torso.position.set(0, 0.43 * h, 0);
  const limbs: Record<string, THREE.Bone> = { torso };
  const limbPos: Record<string, [number, number, number]> = {
    arm_l: [0.12 * h, 0.3 * h, 0],
    arm_r: [-0.12 * h, 0.3 * h, 0],
    head: [0, 0.35 * h, 0],
    leg_l: [0.075 * h, 0, 0],
    leg_r: [-0.075 * h, 0, 0],
  };
  for (const [name, [x, y, z]] of Object.entries(limbPos)) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    torso.add(bone);
    limbs[name] = bone;
  }
  const stumpMat = pbr('gore');
  for (const stump of [
    'stump_neck',
    'stump_shoulder_l',
    'stump_shoulder_r',
    'stump_hip_l',
    'stump_hip_r',
  ]) {
    const cap = new THREE.Mesh(new THREE.CircleGeometry(0.005, 6), stumpMat);
    cap.name = stump;
    torso.add(cap);
  }
  const boneOrder = ['torso', 'arm_l', 'arm_r', 'head', 'leg_l', 'leg_r'];
  const bones = boneOrder.map((n) => limbs[n]);
  scene.add(torso);
  scene.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const bodyMat = pbr(`${archetype}_mat`);
  bodyMat.emissive.setHex(0x110000);
  for (let b = 0; b < boneOrder.length; b += 1) {
    const geo = new THREE.BoxGeometry(0.01, 0.01, 0.01);
    const count = geo.getAttribute('position').count;
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    for (let v = 0; v < count; v += 1) {
      skinIndex[v * 4] = b;
      skinWeight[v * 4] = 1;
    }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    const mesh = new THREE.SkinnedMesh(geo, bodyMat);
    mesh.name = `mesh_${boneOrder[b]}`;
    scene.add(mesh);
    mesh.bind(skeleton);
  }

  const clipNames = ['idle', 'run', 'climb_edge', 'attack_wall', 'attack_keep', 'flinch'];
  const animations = clipNames.map((name, i) => {
    const track = new THREE.QuaternionKeyframeTrack(
      'arm_l.quaternion',
      [0, 0.5],
      [0, 0, 0, 1, Math.sin(0.2 + i * 0.1), 0, 0, Math.cos(0.2 + i * 0.1)],
    );
    const scaleTrack = new THREE.VectorKeyframeTrack('leg_l.scale', [0, 0.5], [1, 1, 1, 1, 1, 1]);
    return new THREE.AnimationClip(name, 0.5, [track, scaleTrack]);
  });
  return { scene, animations };
}

function weaponAsset(id: 'spear' | 'bow' | 'arrow' | 'handgun' | 'shell'): PromotedGltfAsset {
  const scene = new THREE.Group();
  scene.name = id;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.05), pbr(`${id}_mat`));
  mesh.name = `${id}_mesh`;
  scene.add(mesh);
  if (id === 'spear') {
    addEmpty(scene, 'gripSocket');
    addEmpty(scene, 'tipSocket', 0, 0, 0.28);
    addEmpty(scene, 'impaleSocket0', 0, 0, 0.28);
    addEmpty(scene, 'impaleSocket1', 0, 0, 0.225);
  } else if (id === 'bow') {
    addEmpty(scene, 'thumbSocket', 0, -0.06, 0);
    addEmpty(scene, 'indexSocket', 0, 0.06, 0);
    addEmpty(scene, 'stringMidSocket');
  } else if (id === 'arrow') {
    addEmpty(scene, 'nockSocket');
    addEmpty(scene, 'tipSocket', 0, 0, 0.26);
  } else if (id === 'handgun') {
    addEmpty(scene, 'muzzleSocket');
    addEmpty(scene, 'gripSocket', 0, -0.048, -0.141);
    addEmpty(scene, 'ejectSocket', 0.015, 0.008, -0.0885);
    addEmpty(scene, 'hammer', 0, 0.002, -0.1225);
    addEmpty(scene, 'cylinder', 0, -0.0005, -0.0885);
  }
  return { scene, animations: [] };
}

function assetFor(id: string): PromotedGltfAsset {
  if (id === 'keep') return staticAsset('keep', ['keep']);
  if (id === 'rift_portal') {
    const asset = staticAsset('rift_portal', ['aperture', 'body']);
    addEmpty(asset.scene, 'mouth', 0, 0.17, 0.02);
    return asset;
  }
  if (id.startsWith('wooden_') || id === 'defense_corner_post') return staticAsset(id, [id]);
  if (id === 'spear' || id === 'bow' || id === 'arrow' || id === 'handgun' || id === 'shell') {
    return weaponAsset(id);
  }
  return enemyAsset(id as EnemyArchetypeId);
}

function installAll(entities: EntityRenderer): void {
  for (const id of PROMOTED_ENTITY_MODEL_IDS) {
    expect(entities.installTemplate(id, assetFor(id))).toBe(true);
  }
}

// ---------------------------------------------------------------------------
// Sync-state fixtures
// ---------------------------------------------------------------------------

function makeEnemy(overrides: Partial<SimEnemy> = {}): SimEnemy {
  return {
    id: 'enemy-1',
    archetype: 'goblin_raider',
    state: 'marching',
    x: 0.1,
    y: 0,
    z: -0.1,
    yawRadians: 0.3,
    hp: 10,
    maxHp: 10,
    climbSplineIndex: null,
    climbProgress: 0,
    targetSegmentId: null,
    attackCooldownSec: 0,
    stunnedRemainingSec: 0,
    severedZones: [],
    thrownByPlayer: false,
    hitFlashSec: 0,
    ...overrides,
  };
}

function makeSegment(
  id: string,
  defenseId: 'wooden_fence' | 'wooden_wall',
  state: DefenseSegment['state'],
  centerX: number,
): DefenseSegment {
  const width = 0.22;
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
    heightMeters: defenseId === 'wooden_fence' ? 0.11 : 0.16,
    thicknessMeters: defenseId === 'wooden_fence' ? 0.035 : 0.045,
    hp: 10,
    maxHp: 10,
    state,
  };
}

function bodyRestPose(
  archetype: EnemyArchetypeId,
  x: number,
  z: number,
  yOffset = 0,
): Record<RagdollPartName, RagdollPartTransform> {
  const h = ENEMY_BY_ID[archetype].heightMeters;
  const out = {} as Record<RagdollPartName, RagdollPartTransform>;
  for (const spec of ENEMY_ANATOMY_PART_SPECS) {
    out[spec.part] = {
      part: spec.part,
      x: x + spec.offsetXRatio * h,
      y: spec.offsetYRatio * h + yOffset,
      z: z + spec.offsetZRatio * h,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      detached: false,
    } as RagdollPartTransform;
  }
  return out;
}

function makeRagdoll(
  enemyId: string,
  archetype: EnemyArchetypeId,
  detached: readonly RagdollPartName[] = [],
): ActiveRagdollSnapshot {
  const parts = bodyRestPose(archetype, 0.1, -0.1, 0.02);
  for (const p of detached) parts[p] = { ...parts[p], detached: true };
  return {
    slotId: 0,
    enemyId,
    archetype,
    grabbed: false,
    sleeping: false,
    fellOffTable: false,
    parts,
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
  const entities = createEntityRenderer(arenaRoot, { maxEnemies: 8, maxRagdolls: 4 });
  disposers.push(() => entities.dispose());
  return { arenaRoot, entities };
}

// ---------------------------------------------------------------------------
// Lighting
// ---------------------------------------------------------------------------

describe('P4-T4 lighting: procedural PMREM IBL, crisp key shadows, pooled transients', () => {
  it('bakes a procedural dark-fantasy environment through PMREM without any network fetch', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const lighting = createTableWarLighting({
      pmremFactory: () => ({
        fromScene(scene: THREE.Scene, sigma?: number) {
          expect(scene.getObjectByName('ibl-moon')).toBeDefined();
          expect(scene.getObjectByName('ibl-torch-0')).toBeDefined();
          expect(sigma).toBeGreaterThan(0);
          return { texture: new THREE.Texture(), dispose: vi.fn() };
        },
        dispose: vi.fn(),
      }),
    });
    const scene = new THREE.Scene();
    const env = lighting.applyEnvironment(scene, {} as THREE.WebGLRenderer);
    expect(env).toBeInstanceOf(THREE.Texture);
    expect(scene.environment).toBe(env);
    // Re-applying reuses the baked texture.
    expect(lighting.applyEnvironment(scene, {} as THREE.WebGLRenderer)).toBe(env);
    expect(fetchSpy).not.toHaveBeenCalled();
    lighting.dispose();
    expect(scene.environment).toBeNull();
  });

  it('builds an IBL source scene of moonlit sky, moon disc, and warm torch ring', () => {
    const envScene = createDarkFantasyEnvironmentScene();
    let torches = 0;
    envScene.traverse((o) => {
      if (o.name.startsWith('ibl-torch-')) torches += 1;
    });
    expect(torches).toBe(6);
  });

  it('configures one 1024x1024 PCF shadow key light plus a shadow-catching MR plane', () => {
    const lighting = createTableWarLighting();
    disposers.push(() => lighting.dispose());
    expect(lighting.keyLight.castShadow).toBe(true);
    expect(lighting.keyLight.shadow.mapSize.x).toBe(KEY_SHADOW_MAP_SIZE);
    expect(lighting.keyLight.shadow.mapSize.y).toBe(1024);
    let directional = 0;
    lighting.root.traverse((o) => {
      if (o instanceof THREE.DirectionalLight) directional += 1;
    });
    expect(directional).toBe(1);

    const renderer = { shadowMap: { enabled: false, type: THREE.BasicShadowMap } };
    lighting.configureRenderer(renderer as unknown as THREE.WebGLRenderer);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(renderer.shadowMap.type).toBe(THREE.PCFShadowMap);

    const catcher = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShadowMaterial());
    catcher.receiveShadow = false;
    catcher.castShadow = true;
    lighting.configureShadowCatcher(catcher);
    expect(catcher.receiveShadow).toBe(true);
    expect(catcher.castShadow).toBe(false);
  });

  it('keeps exactly 2 always-present transient point lights and never changes light topology', () => {
    const lighting = createTableWarLighting();
    disposers.push(() => lighting.dispose());
    expect(TRANSIENT_LIGHT_COUNT).toBe(2);
    expect(lighting.transientLights).toHaveLength(2);
    const countLights = () => {
      let n = 0;
      lighting.root.traverse((o) => {
        if (o instanceof THREE.Light) n += 1;
      });
      return n;
    };
    const before = countLights();
    for (const l of lighting.transientLights) {
      expect(l.castShadow).toBe(false);
      expect(l.intensity).toBe(0);
    }
    lighting.setMode('vr');
    lighting.flash('keg_explosion', 0, 0.1, 0);
    lighting.setMode('mr');
    expect(countLights()).toBe(before);
    for (const l of lighting.transientLights) expect(l.visible).toBe(true);
  });

  it('flashes, recycles the most-decayed slot, and decays cleanly to zero', () => {
    const lighting = createTableWarLighting();
    disposers.push(() => lighting.dispose());
    const a = lighting.flash('muzzle_flash', 0.1, 0.2, 0.3);
    const b = lighting.flash('keg_explosion', -0.1, 0.1, 0);
    expect(a).not.toBe(b);
    expect(lighting.activeTransientCount()).toBe(2);
    expect(lighting.transientLights[b].intensity).toBeCloseTo(
      TRANSIENT_LIGHT_PRESETS.keg_explosion.intensity,
    );
    lighting.update(0.05);
    // Pool full: portal surge steals the slot with the least remaining time (the muzzle flash).
    const c = lighting.flash('portal_surge', 0, 0.17, -0.4);
    expect(c).toBe(a);
    expect(lighting.transientLights[c].color.getHex()).toBe(
      TRANSIENT_LIGHT_PRESETS.portal_surge.color,
    );
    for (let i = 0; i < 60; i += 1) lighting.update(1 / 60);
    expect(lighting.activeTransientCount()).toBe(0);
    for (const l of lighting.transientLights) expect(l.intensity).toBe(0);
  });

  it('allocates nothing per frame while transients decay', () => {
    const lighting = createTableWarLighting();
    disposers.push(() => lighting.dispose());
    lighting.flash('keg_explosion', 0, 0, 0);
    const vecClone = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const colorClone = vi.spyOn(THREE.Color.prototype, 'clone');
    const f32 = vi.spyOn(globalThis, 'Float32Array');
    const f64 = vi.spyOn(globalThis, 'Float64Array');
    for (let i = 0; i < 300; i += 1) {
      lighting.update(1 / 72);
      if (i % 30 === 0) lighting.flash('muzzle_flash', 0, 0.1, 0);
    }
    expect(vecClone).not.toHaveBeenCalled();
    expect(colorClone).not.toHaveBeenCalled();
    expect(f32).not.toHaveBeenCalled();
    expect(f64).not.toHaveBeenCalled();
  });

  it('retunes hemisphere/key color per mode without adding lights', () => {
    const lighting = createTableWarLighting();
    disposers.push(() => lighting.dispose());
    lighting.setMode('mr');
    const mrKey = lighting.keyLight.color.getHex();
    lighting.setMode('vr');
    expect(lighting.mode).toBe('vr');
    expect(lighting.keyLight.color.getHex()).not.toBe(mrKey);
  });
});

// ---------------------------------------------------------------------------
// Portal shader
// ---------------------------------------------------------------------------

describe('P4-T4 portal shader: arcane rift vortex with spawn pulse', () => {
  it('exposes violet/crimson-amber uniforms and a parallax vortex fragment shader', () => {
    const portal = createRiftPortalMaterial();
    disposers.push(() => portal.dispose());
    expect(portal.material.name).toBe(PORTAL_SHADER_NAME);
    expect(portal.uniforms.uViolet.value.getHex()).toBe(PORTAL_VIOLET_HEX);
    expect(portal.uniforms.uCrimson.value.getHex()).toBe(PORTAL_CRIMSON_HEX);
    expect(portal.material.uniforms.uSpawnPulse).toBe(portal.uniforms.uSpawnPulse);
    expect(portal.material.uniforms.uTime).toBe(portal.uniforms.uTime);
    expect(portal.material.fragmentShader).toContain('uniform float uSpawnPulse');
    expect(portal.material.fragmentShader).toContain('parallax');
    expect(portal.material.fragmentShader).toContain('runeGlow');
    expect(portal.material.fragmentShader).toContain('#include <colorspace_fragment>');
    expect(portal.material.transparent).toBe(true);
    expect(portal.material.depthWrite).toBe(false);
  });

  it('advances time and decays the spawn pulse back to zero', () => {
    const portal = createRiftPortalMaterial();
    disposers.push(() => portal.dispose());
    portal.update(0.5);
    expect(portal.uniforms.uTime.value).toBeCloseTo(0.5);
    portal.triggerSpawnPulse(1);
    expect(portal.uniforms.uSpawnPulse.value).toBe(1);
    portal.triggerSpawnPulse(0.3);
    expect(portal.uniforms.uSpawnPulse.value).toBe(1);
    portal.update(0.25);
    expect(portal.uniforms.uSpawnPulse.value).toBeCloseTo(1 - 0.25 * SPAWN_PULSE_DECAY_PER_SEC);
    for (let i = 0; i < 120; i += 1) portal.update(1 / 60);
    expect(portal.uniforms.uSpawnPulse.value).toBe(0);
    portal.setTime(12);
    expect(portal.uniforms.uTime.value).toBe(12);
  });

  it('binds the aperture so portal and depth occlusion never mask the rift interior', () => {
    const portal = createRiftPortalMaterial();
    disposers.push(() => portal.dispose());
    const aperture = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
    bindRiftApertureMesh(aperture, portal);
    expect(aperture.material).toBe(portal.material);
    expect(aperture.userData.skipArenaOcclusion).toBe(true);
    expect(aperture.castShadow).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// VR war room
// ---------------------------------------------------------------------------

describe('P4-T4 VR war-room world', () => {
  it('builds the dark-fantasy hall within Quest 3 draw and triangle budgets, with no lights', () => {
    const room = createVrWarRoomEnvironment(null);
    disposers.push(() => room.dispose());
    expect(room.root.name).toBe(WAR_ROOM_ROOT_NAME);
    expect(WAR_ROOM_WORLD_ID).toBe('dark_fantasy_hall');
    expect(room.floorY).toBe(0);
    let meshes = 0;
    let lights = 0;
    room.root.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes += 1;
      if (o instanceof THREE.Light) lights += 1;
    });
    expect(meshes).toBe(room.stats.drawCalls);
    expect(room.stats.drawCalls).toBeLessThanOrEqual(WAR_ROOM_MAX_DRAW_CALLS);
    expect(room.stats.triangles).toBeLessThanOrEqual(WAR_ROOM_MAX_TRIANGLES);
    expect(lights).toBe(0);
    expect(room.stats.torches).toBeGreaterThanOrEqual(8);
    expect(room.stats.banners).toBeGreaterThanOrEqual(4);
    expect(room.root.getObjectByName('war-room-dust-motes')).toBeDefined();
    expect(room.root.getObjectByName('war-room-banners')).toBeInstanceOf(THREE.InstancedMesh);
    expect(room.root.getObjectByName('war-room-torch-flames')).toBeInstanceOf(THREE.InstancedMesh);
  });

  it('retints the torch flames in place through setAccent and restores the authored amber', () => {
    const room = createVrWarRoomEnvironment(new THREE.Color(0x00ffcc));
    disposers.push(() => room.dispose());
    expect(room.kit.uniforms.uFlameColor.value.getHex()).toBe(0x00ffcc);
    room.setAccent(new THREE.Color(0xff00ff));
    expect(room.kit.uniforms.uFlameColor.value.getHex()).toBe(0xff00ff);
    room.setAccent(null);
    expect(room.kit.uniforms.uFlameColor.value.getHex()).toBe(WAR_ROOM_DEFAULT_FLAME_HEX);
  });

  it('animates torches and dust on the GPU via a shared uTime, skipping when hidden', () => {
    const room = createVrWarRoomEnvironment(null);
    disposers.push(() => room.dispose());
    room.update(0.1);
    expect(room.kit.uniforms.uTime.value).toBeCloseTo(0.1);
    room.root.visible = false;
    room.update(0.1);
    expect(room.kit.uniforms.uTime.value).toBeCloseTo(0.1);
  });

  it('shares one persistent material kit across rebuilt worlds so no shader recompiles', () => {
    const kit = createWarRoomMaterialKit();
    const factory = createVrWarRoomFactory(kit);
    const a = factory(null) as ReturnType<typeof createVrWarRoomEnvironment>;
    const matsA = new Set<THREE.Material>();
    a.root.traverse((o) => {
      if (o instanceof THREE.Mesh) matsA.add(o.material as THREE.Material);
    });
    a.dispose();
    const disposeSpy = vi.spyOn(kit.stone, 'dispose');
    const b = factory(null);
    b.root.traverse((o) => {
      if (o instanceof THREE.Mesh) expect(matsA.has(o.material as THREE.Material)).toBe(true);
    });
    b.dispose();
    expect(disposeSpy).not.toHaveBeenCalled();
    kit.dispose();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('mounts through the arena manager environment controller lifecycle in VR', async () => {
    const kit = createWarRoomMaterialKit();
    const scene = new THREE.Scene();
    const manager = createArenaManager(scene, { vrWorldFactory: createVrWarRoomFactory(kit) });
    await manager.enterMode('vr');
    const hall = manager.vrWorldGroup.getObjectByName(WAR_ROOM_ROOT_NAME);
    expect(hall?.visible).toBe(true);
    expect(hall?.getObjectByName('war-room-stone')).toBeDefined();
    manager.update(null, null, 0.2);
    expect(kit.uniforms.uTime.value).toBeGreaterThan(0);
    await manager.exitMode();
    expect(manager.vrWorldGroup.getObjectByName(WAR_ROOM_ROOT_NAME)).toBeUndefined();
    manager.dispose();
    kit.dispose();
  });

  it('attaches the promoted vr_table with torch flames on its sockets and hides the blockout', () => {
    const kit = createWarRoomMaterialKit();
    const table = new THREE.Group();
    table.add(staticAsset('frame', ['frame']).scene, staticAsset('deck', ['play_deck']).scene);
    for (let i = 0; i < 4; i += 1) addEmpty(table, `torch_${i}`, i % 2 ? 0.7 : -0.7, 0.2, 0.5);
    const virtualTable = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    slab.name = 'virtual-table-slab';
    virtualTable.add(slab);
    let wrapped = 0;
    const wrap = <T extends THREE.Material>(m: T): T => {
      wrapped += 1;
      return m;
    };
    const handle = attachPromotedWarTable(virtualTable, table, kit, wrap);
    expect(slab.visible).toBe(false);
    expect(handle.flames?.count).toBe(4);
    expect(handle.flames?.material).toBe(kit.flame);
    expect(wrapped).toBeGreaterThan(0);
    handle.dispose();
    expect(slab.visible).toBe(true);
    kit.dispose();
  });
});

// ---------------------------------------------------------------------------
// Entity renderer
// ---------------------------------------------------------------------------

describe('P4-T4 entity renderer: promoted GLBs with blockout fallback', () => {
  it('falls back to P2 blockouts until promoted templates are installed', () => {
    const { arenaRoot, entities } = newEntities();
    entities.sync(baseState({ enemies: [makeEnemy()] }));
    expect(entities.installedModels.size).toBe(0);
    expect(entities.renderedEnemies).toBe(1);
    expect(arenaRoot.getObjectByName('enemy-blockout-0')?.visible).toBe(true);
    expect(arenaRoot.getObjectByName('keep-tower')?.visible).toBe(true);
    expect(entities.keepGroup.name).toBe('table-war-keep-blockout');
  });

  it('loads every promoted model from the manifest, reporting failures without throwing', async () => {
    const { entities } = newEntities();
    const models: Record<string, string> = {};
    for (const id of PROMOTED_ENTITY_MODEL_IDS) models[id] = `./assets/models/${id}.glb`;
    delete models.troll_brute;
    const manifest = parseRuntimeAssetManifest({ schema_version: 1, models });
    const source = {
      loadGltf: vi.fn(async (url: string) => {
        const id = url.slice(url.lastIndexOf('/') + 1, -4);
        if (id === 'shell') throw new Error('network');
        return assetFor(id);
      }),
    };
    const report = await entities.loadPromotedAssets(source, manifest);
    expect(report.missing).toEqual(['troll_brute']);
    expect(report.failed).toEqual(['shell']);
    expect(report.loaded).toHaveLength(PROMOTED_ENTITY_MODEL_IDS.length - 2);
    expect(entities.promotedOverrides.enemyArchetypes.has('troll_brute')).toBe(false);
    expect(entities.promotedOverrides.enemyArchetypes.has('goblin_raider')).toBe(true);
  });

  it('maps relative GLB KTX2 URIs onto manifest texture URLs', () => {
    const manifest = parseRuntimeAssetManifest({
      schema_version: 1,
      textures: {
        'enemies/goblin_raider_baseColor.ktx2':
          './assets/textures/enemies/goblin_raider_baseColor.ktx2',
      },
    });
    const resolve = createPromotedTextureUrlResolver(manifest);
    expect(resolve('./assets/models/enemies/textures/goblin_raider_baseColor.ktx2')).toBe(
      './assets/textures/enemies/goblin_raider_baseColor.ktx2',
    );
    expect(resolve('./assets/models/x.glb')).toBe('./assets/models/x.glb');
  });

  it('drives the promoted Keep damage/ember uniforms from the Keep HP ratio', () => {
    const { entities } = newEntities();
    entities.installTemplate('keep', assetFor('keep'));
    expect(entities.keepGroup.getObjectByName('promoted-keep')).toBeDefined();
    expect(entities.keepGroup.getObjectByName('keep-tower')?.visible).toBe(false);
    entities.sync(baseState({ keepHp: 500, keepMaxHp: 500 }));
    expect(entities.keepDamageUniforms.uKeepDamage.value).toBe(0);
    entities.sync(baseState({ keepHp: 125, keepMaxHp: 500, keepHitFlashSec: 0.2, timeSec: 3 }));
    expect(entities.keepDamageUniforms.uKeepDamage.value).toBeCloseTo(0.75);
    expect(entities.keepDamageUniforms.uKeepFlash.value).toBe(1);
    expect(entities.keepDamageUniforms.uKeepTime.value).toBe(3);
    expect(entities.keepGroup.visible).toBe(true);
  });

  it('patches the Keep material shader with shared damage uniforms and a stable cache key', () => {
    const uniforms = createKeepDamageUniforms();
    const mat = patchKeepDamageMaterial(new THREE.MeshStandardMaterial(), uniforms);
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: 'void main() {\n#include <begin_vertex>\n}',
      fragmentShader: 'void main() {\n#include <emissivemap_fragment>\n}',
    };
    mat.onBeforeCompile(
      shader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(shader.uniforms.uKeepDamage).toBe(uniforms.uKeepDamage);
    expect(shader.fragmentShader).toContain('totalEmissiveRadiance');
    expect(shader.vertexShader).toContain('vKeepObjPos = position');
    expect(mat.customProgramCacheKey()).toBe('tw-keep-damage-v1');
  });

  it('swaps instanced 3-state fence and wall segments per damage state', () => {
    const { arenaRoot, entities } = newEntities();
    for (const id of PROMOTED_ENTITY_MODEL_IDS) {
      if (id.startsWith('wooden_') || id === 'defense_corner_post') {
        entities.installTemplate(id, assetFor(id));
      }
    }
    const defenses = [
      makeSegment('f1', 'wooden_fence', 'intact', -0.3),
      makeSegment('f2', 'wooden_fence', 'splintered', -0.08),
      makeSegment('w1', 'wooden_wall', 'intact', 0.14),
      makeSegment('w2', 'wooden_wall', 'breached', 0.36),
      makeSegment('w3', 'wooden_wall', 'breached', 0.58),
    ];
    entities.sync(baseState({ defenses }));
    const count = (name: string) =>
      (arenaRoot.getObjectByName(name) as THREE.InstancedMesh | undefined)?.count;
    expect(count('promoted-wooden_fence_intact')).toBe(1);
    expect(count('promoted-wooden_fence_splintered')).toBe(1);
    expect(count('promoted-wooden_fence_breached')).toBe(0);
    expect(count('promoted-wooden_wall_intact')).toBe(1);
    expect(count('promoted-wooden_wall_breached')).toBe(2);
    expect(count('promoted-defense-corner-posts')).toBe(6);
    expect(arenaRoot.getObjectByName('promoted-wooden_wall_breached')?.castShadow).toBe(false);
    // Blockout counters keep counting logical segments for the e2e gate; blockout meshes hide.
    expect(entities.renderedWalls).toBe(5);
    expect(arenaRoot.getObjectByName('wall-breached-instanced')?.visible).toBe(false);

    // State change moves the segment between instanced meshes.
    defenses[2] = { ...defenses[2], state: 'splintered' };
    entities.sync(baseState({ defenses }));
    expect(count('promoted-wooden_wall_intact')).toBe(0);
    expect(count('promoted-wooden_wall_splintered')).toBe(1);
  });

  it('mounts the promoted rift portal with the vortex shader on its occlusion-bypassing aperture', () => {
    const { arenaRoot, entities } = newEntities();
    entities.installTemplate('rift_portal', assetFor('rift_portal'));
    const visual = arenaRoot.getObjectByName('promoted-rift-portal-0');
    expect(visual).toBeDefined();
    const aperture = visual?.getObjectByName('aperture') as THREE.Mesh;
    expect(aperture.material).toBe(entities.portalMaterial.material);
    expect(aperture.userData.skipArenaOcclusion).toBe(true);
    expect(arenaRoot.getObjectByName('rift-portal-core-0')?.visible).toBe(false);
    entities.triggerPortalSurge(1);
    entities.update(0.1);
    expect(entities.portalMaterial.uniforms.uSpawnPulse.value).toBeLessThan(1);
    expect(entities.portalMaterial.uniforms.uSpawnPulse.value).toBeGreaterThan(0);
  });

  it('plays the NLA clip mapped to each enemy sim state with crossfades', () => {
    const { entities } = newEntities();
    entities.installTemplate('goblin_raider', assetFor('goblin_raider'));
    const states = ['marching', 'climbing_edge', 'attacking_segment', 'attacking_keep'] as const;
    for (let i = 0; i < states.length; i += 1) {
      entities.sync(
        baseState({ enemies: [makeEnemy({ state: states[i] })], timeSec: 0.1 * (i + 1) }),
      );
      const root = entities.getEnemyRigRoot('enemy-1');
      expect(root?.visible).toBe(true);
      expect(ENEMY_STATE_CLIPS[states[i]]).toMatch(/run|climb_edge|attack_wall|attack_keep/);
    }
    const root = entities.getEnemyRigRoot('enemy-1') as THREE.Object3D;
    expect(root.position.x).toBeCloseTo(0.1);
    expect(root.rotation.y).toBeCloseTo(0.3);
    expect(entities.stats().aliveRigs).toBe(1);
  });

  it('collapses severed limbs, shows the matching torso stump caps, and hit-flashes', () => {
    const { arenaRoot, entities } = newEntities();
    entities.installTemplate('goblin_raider', assetFor('goblin_raider'));
    entities.sync(
      baseState({
        enemies: [makeEnemy({ severedZones: ['left_arm', 'head'], hitFlashSec: 0.1 })],
        timeSec: 0.2,
      }),
    );
    const root = entities.getEnemyRigRoot('enemy-1') as THREE.Object3D;
    expect(root.getObjectByName('arm_l')?.scale.x).toBeLessThan(0.01);
    expect(root.getObjectByName('head')?.scale.x).toBeLessThan(0.01);
    expect(root.getObjectByName('arm_r')?.scale.x).toBeCloseTo(1);
    expect(root.getObjectByName('stump_shoulder_l')?.visible).toBe(true);
    expect(root.getObjectByName('stump_neck')?.visible).toBe(true);
    expect(root.getObjectByName('stump_hip_l')?.visible).toBe(false);
    const body = root.getObjectByName('goblin_raider-body') as THREE.SkinnedMesh;
    expect((body.material as THREE.Material).name).toContain('hit-flash');
    // Blockout rig for this archetype is suppressed.
    expect(arenaRoot.getObjectByName('enemy-blockout-0')?.visible).toBe(false);

    entities.sync(baseState({ enemies: [makeEnemy({ severedZones: ['torso_split'] })] }));
    expect(root.getObjectByName('leg_l')?.scale.x).toBeLessThan(0.01);
    expect(root.getObjectByName('stump_hip_r')?.visible).toBe(true);
    expect(root.getObjectByName('stump_neck')?.visible).toBe(false);
  });

  it('hands the animated rig off frame-for-frame into the 6-body ragdoll pose', () => {
    const { entities } = newEntities();
    entities.installTemplate('orc_marauder', assetFor('orc_marauder'));
    const enemy = makeEnemy({ id: 'orc-1', archetype: 'orc_marauder', state: 'spawning' });
    entities.sync(baseState({ enemies: [enemy] }));
    const root = entities.getEnemyRigRoot('orc-1') as THREE.Object3D;
    root.updateMatrixWorld(true);
    const torsoBefore = new THREE.Vector3();
    root.getObjectByName('torso')?.getWorldPosition(torsoBefore);
    const armBefore = new THREE.Vector3();
    root.getObjectByName('arm_l')?.getWorldPosition(armBefore);
    const armQuatBefore = new THREE.Quaternion();
    root.getObjectByName('arm_l')?.getWorldQuaternion(armQuatBefore);

    const pose = entities.captureRagdollPose('orc-1');
    expect(pose).not.toBeNull();
    for (const part of RAGDOLL_PART_NAMES) expect(pose?.[part]).toBeDefined();

    const parts = {} as Record<RagdollPartName, RagdollPartTransform>;
    for (const part of RAGDOLL_PART_NAMES) {
      const t = pose?.[part] as Required<NonNullable<typeof pose>[RagdollPartName]>;
      parts[part] = { part, ...t, detached: false } as unknown as RagdollPartTransform;
    }
    const rag: ActiveRagdollSnapshot = {
      slotId: 0,
      enemyId: 'orc-1',
      archetype: 'orc_marauder',
      grabbed: false,
      sleeping: false,
      fellOffTable: false,
      parts,
    };
    entities.sync(
      baseState({ enemies: [{ ...enemy, state: 'ragdoll_stunned' }], ragdolls: [rag] }),
    );
    expect(entities.getEnemyRigRoot('orc-1')).toBe(root);
    root.updateMatrixWorld(true);
    const torsoAfter = new THREE.Vector3();
    root.getObjectByName('torso')?.getWorldPosition(torsoAfter);
    expect(torsoAfter.distanceTo(torsoBefore)).toBeLessThan(1e-4);
    const armAfter = new THREE.Vector3();
    root.getObjectByName('arm_l')?.getWorldPosition(armAfter);
    expect(armAfter.distanceTo(armBefore)).toBeLessThan(1e-4);
    const armQuatAfter = new THREE.Quaternion();
    root.getObjectByName('arm_l')?.getWorldQuaternion(armQuatAfter);
    expect(Math.abs(armQuatAfter.dot(armQuatBefore))).toBeGreaterThan(0.9999);
    expect(entities.stats().ragdollRigs).toBe(1);
    expect(entities.stats().aliveRigs).toBe(0);
  });

  it('drives ragdoll bones from body transforms and shows stump caps for detached parts', () => {
    const { entities } = newEntities();
    entities.installTemplate('troll_brute', assetFor('troll_brute'));
    const rag = makeRagdoll('troll-1', 'troll_brute', ['head', 'right_leg']);
    entities.sync(baseState({ ragdolls: [rag] }));
    const root = entities.getEnemyRigRoot('troll-1') as THREE.Object3D;
    root.updateMatrixWorld(true);
    const torsoWorld = new THREE.Vector3();
    root.getObjectByName('torso')?.getWorldPosition(torsoWorld);
    // Torso bone rest sits 0.43H; body center sits 0.60H; rest pose lifted 0.02 m.
    const h = ENEMY_BY_ID.troll_brute.heightMeters;
    expect(torsoWorld.y).toBeCloseTo(0.43 * h + 0.02, 4);
    expect(torsoWorld.x).toBeCloseTo(0.1, 4);
    expect(root.getObjectByName('head')?.scale.x).toBeLessThan(0.01);
    expect(root.getObjectByName('stump_neck')?.visible).toBe(true);
    expect(root.getObjectByName('stump_hip_r')?.visible).toBe(true);
    expect(root.getObjectByName('stump_shoulder_l')?.visible).toBe(false);
  });

  it('renders detached sealed limbs from the severed pool at their physics pose', () => {
    const { entities } = newEntities();
    entities.installTemplate('goblin_raider', assetFor('goblin_raider'));
    const sev: ActiveSeveredPartSnapshot = {
      slotId: 7,
      sourceRagdollSlotId: 0,
      enemyId: 'gob-9',
      archetype: 'goblin_raider',
      zone: 'left_arm',
      x: 0.2,
      y: 0.05,
      z: 0.1,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      sleeping: false,
    };
    entities.sync(baseState({ severedParts: [sev] }));
    const root = entities.getSeveredRigRoot(7) as THREE.Object3D;
    expect(root.visible).toBe(true);
    expect(root.getObjectByName('mesh_arm_l')?.visible).toBe(true);
    expect(root.getObjectByName('mesh_torso')?.visible).toBe(false);
    root.updateMatrixWorld(true);
    const armBone = new THREE.Vector3();
    root.getObjectByName('arm_l')?.getWorldPosition(armBone);
    const h = ENEMY_BY_ID.goblin_raider.heightMeters;
    const spec = ENEMY_ANATOMY_PART_SPECS.find((s) => s.part === 'left_arm');
    // Bone rest (model space) minus body rest offset, re-applied at the physics pose.
    expect(armBone.x).toBeCloseTo(0.2 + 0.12 * h - (spec?.offsetXRatio ?? 0) * h, 4);
    expect(armBone.y).toBeCloseTo(0.05 + 0.73 * h - (spec?.offsetYRatio ?? 0) * h, 4);
    expect(entities.stats().severedRigs).toBe(1);

    entities.sync(baseState());
    expect(entities.getSeveredRigRoot(7)).toBeNull();
    expect(root.visible).toBe(false);
  });

  it('recycles pooled rigs without allocating per frame', () => {
    const { entities } = newEntities();
    entities.installTemplate('goblin_raider', assetFor('goblin_raider'));
    const enemies = [makeEnemy({ id: 'a' }), makeEnemy({ id: 'b', x: -0.1 })];
    entities.sync(baseState({ enemies, timeSec: 0.01 }));
    const pooled = entities.stats().pooledRigs;
    const vecClone = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const matClone = vi.spyOn(THREE.Matrix4.prototype, 'clone');
    const quatClone = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const objClone = vi.spyOn(THREE.Object3D.prototype, 'clone');
    for (let i = 0; i < 200; i += 1) {
      enemies[0].x = 0.1 + i * 0.0005;
      entities.sync(baseState({ enemies, timeSec: 0.02 + i / 72 }));
    }
    expect(vecClone).not.toHaveBeenCalled();
    expect(matClone).not.toHaveBeenCalled();
    expect(quatClone).not.toHaveBeenCalled();
    expect(objClone).not.toHaveBeenCalled();
    expect(entities.stats().pooledRigs).toBe(pooled);
  });

  it('stays within the Quest 3 draw budget for a full 24-enemy horde', () => {
    const arenaRoot = new THREE.Group();
    const entities = createEntityRenderer(arenaRoot, { maxEnemies: 24 });
    disposers.push(() => entities.dispose());
    installAll(entities);
    const archetypes: EnemyArchetypeId[] = [
      'goblin_raider',
      'orc_marauder',
      'skeleton_sapper',
      'troll_brute',
    ];
    const enemies = Array.from({ length: 24 }, (_, i) =>
      makeEnemy({ id: `e${i}`, archetype: archetypes[i % 4], x: (i % 6) * 0.1 - 0.3 }),
    );
    entities.sync(baseState({ enemies }));
    const stats = entities.stats();
    expect(stats.aliveRigs).toBe(24);
    // One skinned draw per live enemy (6 limb meshes merged) keeps the horde well under 180.
    expect(stats.promotedDrawCalls).toBeLessThanOrEqual(24 + 6 + 2);
  });

  it('binds weapons to their Blender socket empties with a glowing dynamic sinew string', () => {
    const { arenaRoot, entities } = newEntities();
    for (const id of ['spear', 'bow', 'arrow', 'handgun', 'shell'] as const) {
      expect(entities.installTemplate(id, assetFor(id))).toBe(true);
    }
    const bow: BowState = {
      active: true,
      bowHand: 'left',
      drawHand: 'right',
      thumbTip: new THREE.Vector3(-0.1, 0.2, -0.3),
      indexTip: new THREE.Vector3(-0.1, 0.32, -0.3),
      stringMidpoint: new THREE.Vector3(-0.1, 0.26, -0.3),
      stringLength: 0.12,
      nockPoint: new THREE.Vector3(-0.1, 0.26, -0.18),
      aimDirection: new THREE.Vector3(0, 0, -1),
      drawTension: 1,
      arrowNocked: true,
      holdingOcclusion: false,
      occlusionElapsedMs: 0,
    };
    entities.sync(baseState({ activeWeaponId: 'bow_arrow', activeBuildTool: 'none', bow }));
    arenaRoot.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    expect(entities.getSocketWorldPosition('bow', 'thumbSocket', p)).toBe(true);
    expect(p.distanceTo(bow.thumbTip)).toBeLessThan(1e-5);
    expect(entities.getSocketWorldPosition('bow', 'indexSocket', p)).toBe(true);
    expect(p.distanceTo(bow.indexTip)).toBeLessThan(1e-5);
    expect(entities.getSocketWorldPosition('bow', 'stringMidSocket', p)).toBe(true);
    expect(p.distanceTo(bow.nockPoint)).toBeLessThan(1e-5);
    const upper = arenaRoot.getObjectByName('bow-sinew-upper') as THREE.Mesh;
    expect(upper.visible).toBe(true);
    expect(((upper.material as THREE.MeshBasicMaterial).color.getHex() & 0xff0000) >> 16).toBe(
      0xff,
    );
    expect(arenaRoot.getObjectByName('promoted-arrow-nocked')).toBeDefined();
    expect(arenaRoot.getObjectByName('bow-dynamic-string')?.visible).toBe(false);

    const spear: SpearState = {
      mode: 'held',
      hand: 'right',
      twoHandStabilized: false,
      gripPosition: new THREE.Vector3(0.2, 0.3, -0.2),
      tipPosition: new THREE.Vector3(0.2, 0.3, 0.2),
      shaftDirection: new THREE.Vector3(0, 0, 1),
      velocity: new THREE.Vector3(),
      throwElapsedSec: 0,
      pinned: false,
      impaled: [],
    } as unknown as SpearState;
    entities.sync(baseState({ activeWeaponId: 'spear', activeBuildTool: 'none', spear }));
    arenaRoot.updateMatrixWorld(true);
    expect(entities.getSocketWorldPosition('spear', 'gripSocket', p)).toBe(true);
    expect(p.distanceTo(spear.gripPosition)).toBeLessThan(1e-5);
    expect(entities.getSocketWorldPosition('spear', 'tipSocket', p)).toBe(true);
    expect(p.z).toBeCloseTo(-0.2 + 0.28, 5);
    expect(entities.getSocketWorldPosition('spear', 'impaleSocket1', p)).toBe(true);

    const handgun: HandgunState = {
      hand: 'right',
      aimActive: true,
      muzzleOrigin: new THREE.Vector3(0, 0.3, -0.3),
      aimDirection: new THREE.Vector3(0, 0, -1),
      ammo: 6,
      magazineSize: 8,
      reloading: false,
      reloadProgress: 0,
      recoilKick: 1,
      triggerArmed: true,
    };
    entities.sync(baseState({ activeWeaponId: 'handgun', activeBuildTool: 'none', handgun }));
    arenaRoot.updateMatrixWorld(true);
    expect(entities.getSocketWorldPosition('handgun', 'muzzleSocket', p)).toBe(true);
    expect(p.distanceTo(handgun.muzzleOrigin)).toBeLessThan(1e-5);
    expect(entities.getSocketWorldPosition('handgun', 'ejectSocket', p)).toBe(true);
    const cylinder = arenaRoot.getObjectByName('promoted-handgun')?.getObjectByName('cylinder');
    expect(cylinder?.rotation.z).toBeCloseTo((2 * Math.PI * 2) / 6);
    expect(
      arenaRoot.getObjectByName('promoted-handgun')?.getObjectByName('hammer')?.rotation.x,
    ).toBeLessThan(0);
  });

  it('registers every promoted shader variant behind the veil, then detaches temporary rigs', async () => {
    const { arenaRoot, entities } = newEntities();
    installAll(entities);
    const kit = createWarRoomMaterialKit();
    disposers.push(() => kit.dispose());
    const scene = new THREE.Scene();
    scene.add(arenaRoot);
    const camera = new THREE.PerspectiveCamera();
    const seen = new Set<string>();
    const renderer = {
      compile: vi.fn((s: THREE.Object3D) => {
        s.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) seen.add(m.name);
          }
        });
      }),
      compileAsync: vi.fn(async (s: THREE.Object3D) => s),
    };
    const hiddenStump = arenaRoot.getObjectByName('stump_neck') as THREE.Object3D;
    expect(hiddenStump.visible).toBe(false);
    let revealedDuringRender = false;
    const render = vi.fn(() => {
      revealedDuringRender = hiddenStump.visible;
    });
    const result = await precompileEntityShaders(
      { ...renderer, render },
      scene,
      camera,
      entities,
      kit,
    );
    // Atomic path: synchronous compile + warm render (links shadow depth programs), no yield.
    expect(result.usedAsync).toBe(false);
    expect(renderer.compileAsync).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
    expect(revealedDuringRender).toBe(true);
    expect(hiddenStump.visible).toBe(false);
    expect(seen.has(PORTAL_SHADER_NAME)).toBe(true);
    expect(seen.has('keep-damage-atlas')).toBe(true);
    expect([...seen].some((n) => n.endsWith('-hit-flash'))).toBe(true);
    expect(seen.has('war-room-torch-flame')).toBe(true);
    expect(seen.has('war-room-banner')).toBe(true);
    expect(seen.has('bow-sinew-string')).toBe(true);
    expect(seen.has('gore')).toBe(true);
    expect(scene.getObjectByName('table-war-precompile-staging')).toBeUndefined();
    expect(scene.getObjectByName(WAR_ROOM_ROOT_NAME)).toBeUndefined();

    // A presenting XR session forbids out-of-frame draws: compile only, no warm render.
    const xrRender = vi.fn();
    const xrResult = await precompileEntityShaders(
      { compile: vi.fn(), render: xrRender, xr: { isPresenting: true } },
      scene,
      camera,
      entities,
      kit,
    );
    expect(xrResult.usedAsync).toBe(false);
    expect(xrRender).not.toHaveBeenCalled();
    expect(hiddenStump.visible).toBe(false);
  });

  it('maps every ragdoll body to its Blender bone and disposes cleanly', () => {
    expect(PART_BONE_NAMES.left_arm).toBe('arm_l');
    expect(PART_BONE_NAMES.right_leg).toBe('leg_r');
    const arenaRoot = new THREE.Group();
    const entities = createEntityRenderer(arenaRoot);
    installAll(entities);
    entities.dispose();
    expect(arenaRoot.children).toHaveLength(0);
  });
});
