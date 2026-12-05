import { describe, expect, it } from 'vitest';
import {
  EMPTY_RUNTIME_MANIFEST,
  fetchRuntimeAssetManifest,
  parseRuntimeAssetManifest,
  resolvePromotedAudioUrl,
  resolvePromotedModelUrl,
} from '../src/render/asset-manifest.ts';

describe('P4-T1 Runtime Asset Manifest Resolver', () => {
  it('returns EMPTY_RUNTIME_MANIFEST cleanly on 404 or invalid schema', async () => {
    const missing = await fetchRuntimeAssetManifest(
      './assets/manifest.json',
      async () => new Response(null, { status: 404 }),
    );
    expect(missing).toEqual(EMPTY_RUNTIME_MANIFEST);
    expect(parseRuntimeAssetManifest({ schema_version: 99 })).toEqual(EMPTY_RUNTIME_MANIFEST);
  });

  it('parses promoted models, UI atlas, and audio entries and resolves LOD + codec preferences', async () => {
    const sample = {
      schema_version: 1,
      models: {
        keep: './assets/models/structures/keep_lod0.glb',
        'keep@lod1': './assets/models/structures/keep_lod1.glb',
      },
      textures: {
        'structures/keep_baseColor.ktx2': './assets/textures/structures/keep_baseColor.ktx2',
      },
      ui: {
        atlasImage: './assets/ui/war-chest-icons.png',
        atlasMeta: './assets/ui/war-chest-icons.json',
      },
      audio: {
        sfx: {
          'hand-grab': {
            ogg: './assets/audio/sfx/hand-grab.ogg',
            mp3: './assets/audio/sfx/hand-grab.mp3',
          },
        },
        music: {
          'tavern-war-room': {
            loop: true,
            formats: {
              ogg: './assets/audio/music/tavern-war-room.ogg',
              mp3: './assets/audio/music/tavern-war-room.mp3',
            },
          },
        },
      },
      files: {
        'assets/models/structures/keep_lod0.glb': {
          path: './assets/models/structures/keep_lod0.glb',
          sha256: 'a'.repeat(64),
          bytes: 1024,
          category: 'model_glb',
          approval_status: 'approved_by_owner',
        },
      },
    };

    const manifest = await fetchRuntimeAssetManifest(
      './assets/manifest.json',
      async () =>
        new Response(JSON.stringify(sample), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    expect(resolvePromotedModelUrl(manifest, 'keep', 0)).toBe(
      './assets/models/structures/keep_lod0.glb',
    );
    expect(resolvePromotedModelUrl(manifest, 'keep', 1)).toBe(
      './assets/models/structures/keep_lod1.glb',
    );
    expect(resolvePromotedModelUrl(manifest, 'keep', 2)).toBe(
      './assets/models/structures/keep_lod0.glb',
    );
    expect(resolvePromotedModelUrl(manifest, 'missing')).toBeNull();

    expect(resolvePromotedAudioUrl(manifest, 'sfx', 'hand-grab', true)).toBe(
      './assets/audio/sfx/hand-grab.ogg',
    );
    expect(resolvePromotedAudioUrl(manifest, 'sfx', 'hand-grab', false)).toBe(
      './assets/audio/sfx/hand-grab.mp3',
    );
    expect(resolvePromotedAudioUrl(manifest, 'music', 'tavern-war-room', true)).toBe(
      './assets/audio/music/tavern-war-room.ogg',
    );
    expect(manifest.ui.atlasImage).toBe('./assets/ui/war-chest-icons.png');
  });
});
