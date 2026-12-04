import { join, resolve } from 'node:path';
import { stageWorkspaceAssets } from '@par/xr-workspace/stage-assets';

const root = resolve(import.meta.dirname, '..');
await stageWorkspaceAssets(join(root, 'public'));
