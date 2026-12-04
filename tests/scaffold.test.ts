import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createHandGestureRecognizer,
  createVelocityTracker,
  createVirtualArenaSurface,
  extractArenaSurface,
} from '@par/xr-workspace';
import { describe, expect, it } from 'vitest';
import { BOOTSTRAP_TITLE, formatBootstrapStatus } from '../src/main.ts';

const root = resolve(import.meta.dirname, '..');

interface ToolkitRelease {
  repo: string;
  sha: string;
  packageVersion: string;
}

interface PackageManifest {
  name: string;
  packageManager: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
}

describe('P0-T1 repository scaffold & P1-T4 toolkit release', () => {
  it('pins toolkit-release.json to paulrobello/mux-xr 0.5.0', () => {
    const raw = readFileSync(join(root, 'toolkit-release.json'), 'utf8');
    const release = JSON.parse(raw) as ToolkitRelease;

    expect(release.repo).toBe('paulrobello/mux-xr');
    expect(release.sha).toBe('81e76518b1de70943ffd9b16fe246cb61d7f801b');
    expect(release.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(release.packageVersion).toBe('0.5.0');
  });

  it('imports @par/xr-workspace 0.5.0 public helpers cleanly', () => {
    expect(typeof createHandGestureRecognizer).toBe('function');
    expect(typeof createVelocityTracker).toBe('function');
    expect(typeof extractArenaSurface).toBe('function');
    expect(typeof createVirtualArenaSurface).toBe('function');
  });

  it('pins all runtime and tooling dependencies without floating ranges', () => {
    const raw = readFileSync(join(root, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as PackageManifest;

    expect(pkg.name).toBe('table-war-xr');
    expect(pkg.packageManager).toBe('bun@1.4.4');

    expect(pkg.dependencies).toEqual({
      '@dimforge/rapier3d-compat': '0.21.0',
      '@par/xr-workspace': 'file:../mux-xr/packages/xr-workspace',
      three: '0.187.0',
      'troika-three-text': '0.54.0',
    });

    expect(pkg.devDependencies).toEqual({
      '@biomejs/biome': '2.5.15',
      '@types/node': '26.6.4',
      '@types/three': '0.187.0',
      '@types/webxr': '0.5.24',
      'bun-types': '1.4.4',
      'fake-indexeddb': '6.2.8',
      'happy-dom': '21.0.4',
      iwer: '2.8.0',
      playwright: '1.63.0',
      typescript: '7.0.2',
      vite: '8.3.5',
      vitest: '5.0.3',
    });

    expect(pkg.scripts.dev).toContain('--port 4274 --strictPort');
    expect(pkg.scripts.preview).toContain('--port 4275 --strictPort');
  });

  it('exports the bootstrap title helper cleanly', () => {
    expect(BOOTSTRAP_TITLE).toBe('Table War XR');
    expect(formatBootstrapStatus(false)).toBe('Table War XR — Shell Ready');
    expect(formatBootstrapStatus(true)).toBe('Table War XR — IWER Emulation Ready');
  });
});
