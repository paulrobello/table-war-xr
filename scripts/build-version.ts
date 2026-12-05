import { createHash, type Hash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Strict build id format; must match BUILD_ID_PATTERN in src/ui/version-check.ts. */
export const BUILD_ID_PATTERN = /^[0-9a-f]{6,64}$/;

export const REQUIRED_OFFLINE_ASSETS = [
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'fonts/NotoSans-Regular.ttf',
  'basis/basis_transcoder.js',
  'basis/basis_transcoder.wasm',
  'assets/xr-hands/left.glb',
  'assets/xr-hands/right.glb',
] as const;

const projectRoot = resolve(import.meta.dirname, '..');
const defaultTemplatePath = join(import.meta.dirname, 'sw-template.js');
const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db']);
const EXCLUDED_PRECACHE_FILES = new Set(['version.json', 'sw.js']);

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function normalizeBuildId(raw: string): string {
  const id = raw.trim().toLowerCase();
  if (!BUILD_ID_PATTERN.test(id)) {
    throw new Error(
      `TABLE_WAR_BUILD_ID must be 6-64 lowercase hex characters, received ${JSON.stringify(raw)}`,
    );
  }
  return id;
}

function listFiles(dir: string): string[] {
  if (!dir || !existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (current: string): void => {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      byName(a.name, b.name),
    );
    for (const entry of entries) {
      if (IGNORED_FILES.has(entry.name)) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  walk(dir);
  return out;
}

function listRelativeFiles(dir: string): string[] {
  return listFiles(dir).map((file) => relative(dir, file).split('\\').join('/'));
}

/** Feeds every file under `dir` (relative path + bytes, sorted) into `hash`. */
export function hashDirectory(hash: Hash, dir: string, label: string): void {
  hash.update(`dir:${label}\0`);
  for (const file of listFiles(dir)) {
    hash.update(relative(dir, file).split('\\').join('/')).update('\0');
    hash.update(readFileSync(file)).update('\0');
  }
}

export function packageVersion(root = projectRoot): string {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string };
  return pkg.version ?? '0.0.0';
}

/**
 * Deterministic fingerprint of everything that can change what a user runs: the package version,
 * entry HTML, lockfile, sources, and every file under `public/`.
 */
export function sourceFingerprint(root = projectRoot): string {
  const hash = createHash('sha256');
  hash.update(`version:${packageVersion(root)}\0`);
  for (const file of ['index.html', 'bun.lock']) {
    const path = join(root, file);
    if (existsSync(path)) hash.update(`file:${file}\0`).update(readFileSync(path)).update('\0');
  }
  hashDirectory(hash, join(root, 'src'), 'src');
  hashDirectory(hash, join(root, 'public'), 'public');
  return hash.digest('hex');
}

/**
 * `TABLE_WAR_BUILD_ID` (hex) overrides the id for deterministic A->B upgrade tests; otherwise
 * the id is the first 12 hex chars of the source fingerprint.
 */
export function currentBuildId(root = projectRoot): string {
  const override = process.env.TABLE_WAR_BUILD_ID;
  if (override) return normalizeBuildId(override);
  return sourceFingerprint(root).slice(0, 12);
}

export interface VersionManifest {
  id: string;
  contentHash: string;
}

export interface BundleEntry {
  type: string;
  code?: string;
  source?: string | Uint8Array;
}

/** Fingerprints emitted runtime bundles, the package version, and `publicDir` files. */
export function computeContentHash(
  bundle: Record<string, BundleEntry>,
  version: string,
  publicDir: string,
): string {
  const hash = createHash('sha256');
  hash.update(`version:${version}\0`);
  for (const [name, entry] of Object.entries(bundle).sort(([a], [b]) => byName(a, b))) {
    if (name.endsWith('.map') || name === 'version.json' || name === 'sw.js') continue;
    hash.update(name).update('\0');
    hash.update(entry.type === 'chunk' ? (entry.code ?? '') : (entry.source ?? '')).update('\0');
  }
  hashDirectory(hash, publicDir, 'public');
  return hash.digest('hex');
}

function normalizePrecachePath(raw: string): string {
  return raw.replaceAll('\\', '/').replace(/^(?:\.\/|\/)+/, '');
}

function shouldPrecache(normalizedPath: string): boolean {
  if (!normalizedPath) return false;
  if (EXCLUDED_PRECACHE_FILES.has(normalizedPath)) return false;
  if (normalizedPath.endsWith('.map')) return false;
  const parts = normalizedPath.split('/');
  if (parts.some((part) => IGNORED_FILES.has(part) || part.startsWith('.'))) return false;
  return true;
}

/**
 * Builds the sorted, deduplicated `./...` precache URL list from emitted bundle files and
 * `public/` files, validating that every required offline asset exists.
 */
export function buildPrecacheList(
  bundleFiles: Iterable<string>,
  publicFiles: Iterable<string> = [],
): string[] {
  const entries = new Set<string>();
  for (const raw of [...bundleFiles, ...publicFiles]) {
    const normalized = normalizePrecachePath(raw);
    if (shouldPrecache(normalized)) {
      entries.add(normalized);
    }
  }

  const missing = REQUIRED_OFFLINE_ASSETS.filter((asset) => !entries.has(asset));
  if (missing.length > 0) {
    throw new Error(`Offline build is missing required assets: ${missing.join(', ')}`);
  }

  return [...entries].sort(byName).map((entry) => `./${entry}`);
}

export function renderServiceWorker(
  buildId: string,
  precacheUrls: readonly string[],
  template?: string,
): string {
  const normalizedId = normalizeBuildId(buildId);
  const source = template ?? readFileSync(defaultTemplatePath, 'utf8');
  if (!source.includes('__BUILD_ID__') || !source.includes('__PRECACHE_URLS__')) {
    throw new Error('Service worker template must contain __BUILD_ID__ and __PRECACHE_URLS__');
  }
  return source
    .replaceAll('__BUILD_ID__', normalizedId)
    .replaceAll('__PRECACHE_URLS__', JSON.stringify([...precacheUrls]));
}

export function versionManifestPlugin(buildId?: string): Plugin {
  let resolvedId: string | undefined;
  const getBuildId = (): string => {
    if (!resolvedId) {
      resolvedId = normalizeBuildId(buildId ?? currentBuildId());
    }
    return resolvedId;
  };
  let root = projectRoot;
  let publicDir = join(projectRoot, 'public');
  return {
    name: 'table-war-xr-build-version',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir || '';
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!html.includes('</head>')) {
          throw new Error('Cannot stamp __APP_BUILD: index.html is missing </head>');
        }
        return html.replace(
          '</head>',
          `<script>window.__APP_BUILD=${JSON.stringify(getBuildId())}</script></head>`,
        );
      },
    },
    generateBundle(_options, bundle) {
      const id = getBuildId();
      const manifest: VersionManifest = {
        id,
        contentHash: computeContentHash(
          bundle as unknown as Record<string, BundleEntry>,
          packageVersion(root),
          publicDir,
        ),
      };
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify(manifest),
      });

      const precacheUrls = buildPrecacheList(
        Object.keys(bundle),
        publicDir ? listRelativeFiles(publicDir) : [],
      );
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: renderServiceWorker(id, precacheUrls),
      });
    },
  };
}
