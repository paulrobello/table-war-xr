export interface PromotedFileRecord {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly category: string;
  readonly approval_status: string;
}

export interface PromotedMusicRecord {
  readonly loop: boolean;
  readonly formats: Readonly<Record<string, string>>;
}

export interface RuntimeAssetManifest {
  readonly schema_version: 1;
  readonly models: Readonly<Record<string, string>>;
  readonly textures: Readonly<Record<string, string>>;
  readonly ui: Readonly<{
    readonly atlasImage?: string;
    readonly atlasMeta?: string;
    /** Phase 6 War-Chest atlas (P3 frames plus P6 items and spells); optional. */
    readonly atlasImageP6?: string;
    readonly atlasMetaP6?: string;
  }>;
  readonly audio: Readonly<{
    readonly sfx: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly music: Readonly<Record<string, PromotedMusicRecord>>;
  }>;
  readonly files: Readonly<Record<string, PromotedFileRecord>>;
}

export const DEFAULT_RUNTIME_MANIFEST_URL = './assets/manifest.json';

export const EMPTY_RUNTIME_MANIFEST: RuntimeAssetManifest = Object.freeze({
  schema_version: 1,
  models: Object.freeze({}),
  textures: Object.freeze({}),
  ui: Object.freeze({}),
  audio: Object.freeze({
    sfx: Object.freeze({}),
    music: Object.freeze({}),
  }),
  files: Object.freeze({}),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' && v.length > 0) {
      out[k] = v;
    }
  }
  return out;
}

export function parseRuntimeAssetManifest(raw: unknown): RuntimeAssetManifest {
  if (!isRecord(raw) || raw.schema_version !== 1) {
    return EMPTY_RUNTIME_MANIFEST;
  }

  const uiRaw = isRecord(raw.ui) ? raw.ui : {};
  const audioRaw = isRecord(raw.audio) ? raw.audio : {};
  const sfxRaw = isRecord(audioRaw.sfx) ? audioRaw.sfx : {};
  const musicRaw = isRecord(audioRaw.music) ? audioRaw.music : {};

  const sfx: Record<string, Readonly<Record<string, string>>> = {};
  for (const [cueId, formats] of Object.entries(sfxRaw)) {
    const parsed = asStringMap(formats);
    if (Object.keys(parsed).length > 0) {
      sfx[cueId] = parsed;
    }
  }

  const music: Record<string, PromotedMusicRecord> = {};
  for (const [trackId, record] of Object.entries(musicRaw)) {
    if (!isRecord(record)) continue;
    const formats = asStringMap(record.formats);
    if (Object.keys(formats).length > 0) {
      music[trackId] = {
        loop: Boolean(record.loop),
        formats,
      };
    }
  }

  const filesRaw = isRecord(raw.files) ? raw.files : {};
  const files: Record<string, PromotedFileRecord> = {};
  for (const [key, entry] of Object.entries(filesRaw)) {
    if (
      isRecord(entry) &&
      typeof entry.path === 'string' &&
      typeof entry.sha256 === 'string' &&
      typeof entry.bytes === 'number' &&
      typeof entry.category === 'string' &&
      typeof entry.approval_status === 'string'
    ) {
      files[key] = {
        path: entry.path,
        sha256: entry.sha256,
        bytes: entry.bytes,
        category: entry.category,
        approval_status: entry.approval_status,
      };
    }
  }

  return {
    schema_version: 1,
    models: asStringMap(raw.models),
    textures: asStringMap(raw.textures),
    ui: {
      ...(typeof uiRaw.atlasImage === 'string' ? { atlasImage: uiRaw.atlasImage } : {}),
      ...(typeof uiRaw.atlasMeta === 'string' ? { atlasMeta: uiRaw.atlasMeta } : {}),
      ...(typeof uiRaw.atlasImageP6 === 'string' ? { atlasImageP6: uiRaw.atlasImageP6 } : {}),
      ...(typeof uiRaw.atlasMetaP6 === 'string' ? { atlasMetaP6: uiRaw.atlasMetaP6 } : {}),
    },
    audio: { sfx, music },
    files,
  };
}

export type ManifestFetch = (input: string) => Promise<Pick<Response, 'ok' | 'json'>>;

/**
 * Fetches and parses `public/assets/manifest.json`, returning an empty manifest cleanly when
 * running pre-promotion (blockouts/silent fallback) or offline before promotion.
 */
export async function fetchRuntimeAssetManifest(
  url = DEFAULT_RUNTIME_MANIFEST_URL,
  fetchImpl: ManifestFetch | undefined = typeof globalThis.fetch === 'function'
    ? (target) => globalThis.fetch(target)
    : undefined,
): Promise<RuntimeAssetManifest> {
  if (typeof fetchImpl !== 'function') {
    return EMPTY_RUNTIME_MANIFEST;
  }
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return EMPTY_RUNTIME_MANIFEST;
    const raw = (await response.json()) as unknown;
    return parseRuntimeAssetManifest(raw);
  } catch {
    return EMPTY_RUNTIME_MANIFEST;
  }
}

export function resolvePromotedModelUrl(
  manifest: RuntimeAssetManifest,
  modelId: string,
  lod = 0,
): string | null {
  if (lod > 0) {
    const lodUrl = manifest.models[`${modelId}@lod${lod}`];
    if (lodUrl) return lodUrl;
  }
  return manifest.models[modelId] ?? null;
}

export function resolvePromotedAudioUrl(
  manifest: RuntimeAssetManifest,
  kind: 'sfx' | 'music',
  id: string,
  preferOpus = true,
): string | null {
  const formats = kind === 'sfx' ? manifest.audio.sfx[id] : manifest.audio.music[id]?.formats;
  if (!formats) return null;
  const order = preferOpus ? (['ogg', 'mp3'] as const) : (['mp3', 'ogg'] as const);
  for (const ext of order) {
    if (formats[ext]) return formats[ext];
  }
  return null;
}

/**
 * Promoted GLBs reference KTX2 maps by relative URIs that do not exist next to the model
 * (`textures/<name>.ktx2`, `../textures/<name>.ktx2`); the manifest owns the real locations.
 * Returns a URL modifier mapping any `*.ktx2` request to the manifest URL with that file name.
 */
export function createPromotedTextureUrlResolver(
  manifest: RuntimeAssetManifest,
): (url: string) => string {
  const byFileName = new Map<string, string>();
  for (const url of Object.values(manifest.textures)) {
    const name = url.slice(url.lastIndexOf('/') + 1);
    if (name) byFileName.set(name, url);
  }
  return (url: string): string => {
    if (!url.endsWith('.ktx2')) return url;
    const name = url.slice(url.lastIndexOf('/') + 1);
    return byFileName.get(name) ?? url;
  };
}
