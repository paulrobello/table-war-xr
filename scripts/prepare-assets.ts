import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stageWorkspaceAssets } from '@par/xr-workspace/stage-assets';

const root = resolve(import.meta.dirname, '..');
const publicDir = join(root, 'public');

await stageWorkspaceAssets(publicDir);

const basisSourceDir = join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
const basisTargetDir = join(publicDir, 'basis');
mkdirSync(basisTargetDir, { recursive: true });

for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm'] as const) {
  const src = join(basisSourceDir, file);
  if (!existsSync(src)) {
    throw new Error(`Missing local Three.js Basis transcoder asset: ${src}`);
  }
  copyFileSync(src, join(basisTargetDir, file));
}
