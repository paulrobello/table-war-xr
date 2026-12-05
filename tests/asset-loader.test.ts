import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  cloneRiggedAsset,
  createSpreadUploadQueue,
  decodeImageBitmapTexture,
  ENEMY_LIMB_MESH_NAMES,
  ENEMY_STUMP_CAP_NAMES,
} from '../src/render/asset-loader.ts';
import {
  createLoadingVeil,
  type PrecompileRendererLike,
  precompileSceneShaders,
} from '../src/render/precompile.ts';

function buildEnemyTemplateFixture(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'goblin_raider_template';

  const boneTorso = new THREE.Bone();
  boneTorso.name = 'torso';
  const boneHead = new THREE.Bone();
  boneHead.name = 'head';
  boneTorso.add(boneHead);
  root.add(boneTorso);

  const sharedGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
  const sharedMat = new THREE.MeshStandardMaterial({ color: 0x4a6b38 });

  for (const limbName of ENEMY_LIMB_MESH_NAMES) {
    const mesh = new THREE.Mesh(sharedGeo, sharedMat);
    mesh.name = limbName;
    root.add(mesh);
  }

  for (const stumpName of ENEMY_STUMP_CAP_NAMES) {
    const cap = new THREE.Mesh(sharedGeo, sharedMat);
    cap.name = stumpName;
    cap.visible = true; // Extractor must enforce default visible = false.
    boneTorso.add(cap);
  }

  return root;
}

describe('P4-T1 Streaming KTX2/GLB Asset Loader & Shader Precompilation Veil', () => {
  it('enforces <= 2 GPU texture uploads per frame in the spread upload queue', () => {
    const queue = createSpreadUploadQueue(2);
    const uploaded: string[] = [];
    const target = {
      initTexture(tex: THREE.Texture) {
        uploaded.push(tex.uuid);
      },
    };

    const textures = Array.from({ length: 5 }, () => new THREE.Texture());
    for (const tex of textures) {
      queue.enqueue(tex);
    }
    // Duplicate enqueue is ignored.
    const firstTex = textures[0];
    if (firstTex) queue.enqueue(firstTex);

    expect(queue.pendingCount()).toBe(5);
    expect(queue.flushFrame(target)).toBe(2);
    expect(queue.pendingCount()).toBe(3);
    expect(queue.flushFrame(target)).toBe(2);
    expect(queue.pendingCount()).toBe(1);
    expect(queue.flushFrame(target)).toBe(1);
    expect(queue.pendingCount()).toBe(0);
    expect(queue.totalUploaded()).toBe(5);
    expect(uploaded).toHaveLength(5);
  });

  it('decodes textures off-thread via createImageBitmap without flipping Y on GPU', async () => {
    const fakeBitmap = { width: 256, height: 256, close: () => {} } as unknown as ImageBitmap;
    const tex = await decodeImageBitmapTexture(new Blob([new Uint8Array([1, 2, 3])]), {
      colorSpace: THREE.SRGBColorSpace,
      createBitmap: async () => fakeBitmap,
    });
    expect(tex.image).toBe(fakeBitmap);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(tex.flipY).toBe(false);
    tex.dispose();
  });

  it('clones rigged enemy templates sharing GPU geometry/materials and hiding all 5 stump caps', () => {
    const template = buildEnemyTemplateFixture();
    const a = cloneRiggedAsset(template);
    const b = cloneRiggedAsset(template);

    expect(a.root).not.toBe(b.root);
    expect(a.dismemberment.missingLimbs).toHaveLength(0);
    expect(a.dismemberment.missingStumps).toHaveLength(0);

    for (const stumpName of ENEMY_STUMP_CAP_NAMES) {
      expect(a.dismemberment.stumps[stumpName]?.visible).toBe(false);
      expect(b.dismemberment.stumps[stumpName]?.visible).toBe(false);
    }

    // Independent visibility mutation on A does not mutate B, while GPU geometry is shared.
    const limbA = a.dismemberment.limbs.mesh_head as THREE.Mesh;
    const limbB = b.dismemberment.limbs.mesh_head as THREE.Mesh;
    limbA.visible = false;
    expect(limbB.visible).toBe(true);
    expect(limbA.geometry).toBe(limbB.geometry);
    expect(limbA.material).toBe(limbB.material);
  });

  it('precompiles hidden stump/variant shaders behind the loading veil and restores visibility cleanly', async () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 50);
    const veil = createLoadingVeil();
    scene.add(veil.group);

    const enemy = cloneRiggedAsset(buildEnemyTemplateFixture());
    scene.add(enemy.root);

    const detachedBreachedWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.04, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x6b4f35 }),
    );
    detachedBreachedWall.visible = false;

    const observedDuringCompile: boolean[] = [];
    const mockRenderer: PrecompileRendererLike = {
      compile() {},
      async compileAsync(targetScene: THREE.Object3D) {
        expect(veil.group.visible).toBe(true);
        targetScene.traverse((obj) => {
          if (obj.name === 'stump_neck') {
            observedDuringCompile.push(obj.visible);
          }
        });
        expect(detachedBreachedWall.visible).toBe(true);
        return targetScene;
      },
    };

    const result = await precompileSceneShaders(mockRenderer, scene, camera, {
      veil,
      extraVariants: [detachedBreachedWall],
    });

    expect(result.usedAsync).toBe(true);
    expect(result.materialCount).toBeGreaterThanOrEqual(2);
    expect(result.revealedHiddenNodes).toBeGreaterThanOrEqual(6);
    expect(observedDuringCompile).toEqual([true]);

    // Hidden stump caps, detached variant, and loading veil are cleanly restored/hidden.
    expect(enemy.dismemberment.stumps.stump_neck?.visible).toBe(false);
    expect(detachedBreachedWall.visible).toBe(false);
    expect(detachedBreachedWall.parent).toBeNull();
    expect(veil.group.visible).toBe(false);

    veil.dispose();
  });
});
