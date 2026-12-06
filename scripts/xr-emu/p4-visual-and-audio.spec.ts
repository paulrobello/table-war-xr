#!/usr/bin/env bun
/**
 * P4-T6 Emulated-XR Visual + Audio Capture Gate (`make xr-emu`):
 *
 * Captures MR and VR screenshots under `output/xr-emu/p4/` at six key moments: Keep with intact
 * walls, thumb-index bow draw, fist smash with severed limbs and blood pools, wall breach rubble,
 * the VR War-Room hall, and the themed War-Chest radial wheel with icon badges.
 *
 * Asserts on the real local Metal GPU:
 *  - draw calls <= 180 at every captured moment (PRD §Performance budget),
 *  - zero WebGL program links after the precompile loading veil clears (no runtime shader hitch),
 *  - zero console/page/WebGL/HTTP errors,
 *  - every P4-T6 combat category reached both the spatial-audio bridge and gore-vfx (> 0 each).
 *
 * Emulator evidence only: IWER renders stereo into the page canvas without physical Quest 3 optics.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Browser, chromium, type Page } from 'playwright';
import { assertRealGpu, type GpuInfo, getGpuLaunchOptions, probeGpu } from '../../e2e/gpu-args.ts';
import { COMBAT_FX_CATEGORIES } from '../../src/render/combat-fx-categories.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

const { values: opts } = parseArgs({
  options: {
    dist: { type: 'string', default: join(root, 'dist-iwer') },
    out: { type: 'string', default: join(root, 'output/xr-emu/p4') },
    port: { type: 'string', default: '4275' },
    headed: { type: 'boolean', default: false },
  },
});

const MAX_DRAW_CALLS = 180;
const WEBGL_WARNING_PATTERN = /WebGL|GL_INVALID|WebGLProgram|GL ERROR/i;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm',
};

interface StaticServerHandle {
  readonly port: number;
  readonly baseUrl: string;
  close(): Promise<void>;
}

function listenOnPreferredOrFreePort(server: Server, preferredPort: number): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const tryListen = (port: number, allowFallback: boolean): void => {
      const onError = (err: NodeJS.ErrnoException): void => {
        server.off('listening', onListening);
        if (allowFallback && err?.code === 'EADDRINUSE') {
          tryListen(0, false);
          return;
        }
        reject(err);
      };
      const onListening = (): void => {
        server.off('error', onError);
        const addr = server.address();
        resolvePort(typeof addr === 'object' && addr ? addr.port : port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    };
    tryListen(preferredPort, true);
  });
}

function startStaticServer(directory: string, preferredPort: number): Promise<StaticServerHandle> {
  const resolvedDir = resolve(directory);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = resolve(resolvedDir, relativePath);
    if (filePath !== resolvedDir && !filePath.startsWith(`${resolvedDir}${sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      if (pathname === '/favicon.ico') {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const mime = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-store',
    });
    res.end(readFileSync(filePath));
  });

  return listenOnPreferredOrFreePort(server, preferredPort).then((port) => {
    let closed = false;
    return {
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      close: () =>
        new Promise<void>((resolveClose) => {
          if (closed) {
            resolveClose();
            return;
          }
          closed = true;
          server.closeAllConnections?.();
          server.close(() => resolveClose());
        }),
    };
  });
}

interface CheckResult {
  id: string;
  pass: boolean;
  detail: Record<string, unknown>;
}

type Vec3 = { x: number; y: number; z: number };

function pitchDownQuaternion(degrees: number): { x: number; y: number; z: number; w: number } {
  const halfRad = ((-Math.abs(degrees) * Math.PI) / 180) * 0.5;
  return { x: Math.sin(halfRad), y: 0, z: 0, w: Math.cos(halfRad) };
}

const distIwerDir = resolve(opts.dist);
const outDir = resolve(opts.out);
if (!existsSync(join(distIwerDir, 'index.html'))) {
  throw new Error(`Missing isolated IWER build at ${distIwerDir}. Run "make iwer-build" first.`);
}
mkdirSync(outDir, { recursive: true });
const preferredPort = Number.parseInt(opts.port, 10);
const targetPort = Number.isFinite(preferredPort) ? preferredPort : 4275;

const checks: CheckResult[] = [];
const screenshots: string[] = [];
const consoleErrors: string[] = [];
const webglWarnings: string[] = [];
const pageErrors: string[] = [];
const failedResponses: Array<{ url: string; status: number }> = [];
const drawCalls: Record<string, number> = {};
const programLinks: Record<string, number> = {};
const categorySources: Record<string, 'gesture' | 'sim' | 'injected'> = {};

const record = (id: string, pass: boolean, detail: Record<string, unknown> = {}): void => {
  checks.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail));
  if (!pass) {
    throw new Error(`Check "${id}" failed: ${JSON.stringify(detail)}`);
  }
};

const snap = async (page: Page, filename: string): Promise<string> => {
  const filePath = join(outDir, filename);
  await page.screenshot({ path: filePath, type: 'png' });
  screenshots.push(filePath);
  console.log(`  screenshot ${filePath}`);
  return filePath;
};

/** Max `renderer.info.render.calls` (both eyes + shadow pass) over `frames` live XR frames. */
const sampleDrawCalls = async (page: Page, label: string, frames = 6): Promise<number> => {
  const max = await page.evaluate(async (n) => {
    const app = window.__TABLE_WAR__;
    const api = window.__TABLE_WAR_IWER_API__;
    if (!app || !api) throw new Error('Missing globals');
    let peak = 0;
    for (let i = 0; i < n; i += 1) {
      await api.frames(1);
      peak = Math.max(peak, app.renderer.info.render.calls);
    }
    return peak;
  }, frames);
  drawCalls[label] = max;
  return max;
};

const readLinks = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __P4_LINKS__?: number }).__P4_LINKS__ ?? -1);

const readProgramIds = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const info = window.__TABLE_WAR__?.renderer.info as unknown as
      | { programs?: Array<{ id: number }> }
      | undefined;
    return (info?.programs ?? []).map((p) => p.id);
  });

/** Names the scene objects whose current shader program was linked after `knownIds` were captured. */
const findLateProgramOwners = (page: Page, knownIds: number[]): Promise<string[]> =>
  page.evaluate((known) => {
    const app = window.__TABLE_WAR__;
    if (!app) return [];
    const props = (
      app.renderer as unknown as {
        properties: { get(m: object): { currentProgram?: { id: number } } };
      }
    ).properties;
    const owners: string[] = [];
    app.scene.traverse((obj) => {
      const mat = (obj as unknown as { material?: object | object[] }).material;
      if (!mat) return;
      for (const m of Array.isArray(mat) ? mat : [mat]) {
        const id = props.get(m).currentProgram?.id;
        if (id !== undefined && !known.includes(id)) {
          const path: string[] = [];
          for (let n: typeof obj | null = obj; n && path.length < 5; n = n.parent) {
            path.push(n.name || n.type);
          }
          owners.push(`${(m as { type: string }).type}#${id} ${path.join(' < ')}`);
        }
      }
    });
    return [...new Set(owners)];
  }, knownIds);

const readProgramKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const info = window.__TABLE_WAR__?.renderer.info as unknown as
      | { programs?: Array<{ name: string; cacheKey: string }> }
      | undefined;
    return (info?.programs ?? []).map((p) => `${p.name}|${p.cacheKey.slice(0, 96)}`);
  });

let browser: Browser | null = null;
let server: StaticServerHandle | null = null;
let gpu: GpuInfo | null = null;
let iwerBuildId: string | null = null;
let fatalError: unknown = null;
let fxCountersReport: unknown = null;
let audioStatsReport: unknown = null;
let goreReport: unknown = null;
let lateProgramKeys: string[] = [];

try {
  iwerBuildId = (
    JSON.parse(readFileSync(join(distIwerDir, 'version.json'), 'utf8')) as { id: string }
  ).id;

  browser = await chromium.launch(
    getGpuLaunchOptions({
      headless: !opts.headed,
      extraArgs: ['--autoplay-policy=no-user-gesture-required'],
    }),
  );
  server = await startStaticServer(distIwerDir, targetPort);
  console.log(`P4 visual + audio IWER gate serving dist-iwer at ${server.baseUrl}`);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    const w = window as unknown as { __P4_LINKS__: number; __P4_LINK_LOG__: string[] };
    w.__P4_LINKS__ = 0;
    w.__P4_LINK_LOG__ = [];
    for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      const original = proto.linkProgram;
      proto.linkProgram = function linkProgram(this: WebGLRenderingContext, program) {
        w.__P4_LINKS__ += 1;
        let label = 'unknown';
        try {
          const vertex = (this.getAttachedShaders(program) ?? []).find(
            (sh) => this.getShaderParameter(sh, this.SHADER_TYPE) === this.VERTEX_SHADER,
          );
          const source = vertex ? (this.getShaderSource(vertex) ?? '') : '';
          const name = /#define SHADER_NAME (.*)/.exec(source)?.[1] ?? '';
          const type = /#define SHADER_TYPE (.*)/.exec(source)?.[1] ?? '';
          label = `${type}:${name}`;
        } catch {
          // Diagnostics only.
        }
        w.__P4_LINK_LOG__.push(label);
        return original.call(this, program);
      };
    }
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    else if (msg.type() === 'warning' && WEBGL_WARNING_PATTERN.test(msg.text())) {
      webglWarnings.push(msg.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('response', (res) => {
    if (res.status() >= 400) failedResponses.push({ url: res.url(), status: res.status() });
  });

  try {
    await page.goto(`${server.baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
      undefined,
      { timeout: 15_000 },
    );
    gpu = assertRealGpu(await probeGpu(page));
    record('p4-gpu-guard', true, { ...gpu });

    // Max starting_gold meta-upgrade (160 g) so prep can afford fences + wall via the real economy.
    await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      await app.db.ready();
      const profile = await app.db.getProfile();
      await app.db.saveProfile({
        ...profile,
        metaSouls: 0,
        upgradeLevels: { ...profile.upgradeLevels, starting_gold: 5 },
      });
      await app.db.flushPending();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
      undefined,
      { timeout: 15_000 },
    );

    // Promoted GLBs + icon atlas load, then every shader variant compiles behind the loading veil.
    const precompile = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      const ok = await app.promotedAssetsReady;
      return {
        promotedAssetsReady: ok,
        veilPresent: Boolean(app.camera.getObjectByName('table-war-loading-veil')),
        badgeAtlasBound: app.warChestMenu !== null,
      };
    });
    programLinks.afterVeil = await readLinks(page);
    record(
      'precompile-veil-cleared',
      precompile.promotedAssetsReady && !precompile.veilPresent && programLinks.afterVeil > 0,
      { ...precompile, programsLinkedBehindVeil: programLinks.afterVeil },
    );
    const programKeysAfterVeil = new Set(await readProgramKeys(page));
    const programIdsAfterVeil = await readProgramIds(page);

    // =========================================================================
    // MR — elevated table placement
    // =========================================================================
    await page.evaluate((pitch) => {
      const api = window.__TABLE_WAR_IWER_API__;
      if (!api) throw new Error('Missing IWER API');
      api.clearPersistentAnchors();
      api.setHeadPose({ x: 0, y: 1.6, z: 0 }, pitch);
      api.setMeshes([]);
      api.setPlanes([
        { position: { x: 0, y: 0, z: 0 }, width: 4.5, depth: 4.5, semanticLabel: 'floor' },
        { position: { x: 0, y: 0.78, z: -0.85 }, width: 1.2, depth: 0.8, semanticLabel: 'table' },
      ]);
    }, pitchDownQuaternion(30));

    await page.getByTestId('enter-mr').click();
    await page.waitForFunction(
      () => {
        const app = window.__TABLE_WAR__;
        return (
          app?.sessionManager.presenting === true &&
          app?.arenaManager.mode === 'mr' &&
          app?.arenaManager.state === 'scanning'
        );
      },
      undefined,
      { timeout: 15_000 },
    );

    const mrSetup = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api) throw new Error('Missing globals');
      await api.frames(4);
      const rapier = await app.rapierReady;
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.35, y: 1.38, z: -0.35 } });
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: { x: 0.25, y: 1.28, z: -0.45 },
      });
      await api.frames(2);
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.25, y: 1.28, z: -0.45 },
      });
      await api.frames(2);
      const audioBuffers = app.audioReady ? await app.audioReady : -1;
      return { rapier, audioBuffers };
    });
    await page.waitForFunction(
      () => {
        const app = window.__TABLE_WAR__;
        return (
          app?.arenaManager.state === 'placed' &&
          app?.phase === 'prep' &&
          app?.combatEngine !== null &&
          app?.physicsWorld !== null
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    record(
      'mr-placement-and-audio-preload',
      mrSetup.rapier && mrSetup.audioBuffers === 34,
      mrSetup,
    );

    // =========================================================================
    // Moment 1 — Keep + intact walls (MR)
    // =========================================================================
    const walls = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      app.actionBus.dispatch({
        type: 'place_defense',
        defenseId: 'wooden_fence',
        points: [
          [-0.59, 0, -0.26],
          [0.27, 0, -0.26],
        ],
      });
      app.actionBus.dispatch({
        type: 'place_defense',
        defenseId: 'wooden_wall',
        points: [
          [0.27, 0, -0.26],
          [0.49, 0, -0.26],
        ],
      });
      app.warChestMenu?.selectBranch('weapons');
      app.warChestMenu?.selectItem('bare_hands');
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.38, y: 1.28, z: -0.32 } });
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
      });
      await api.frames(8);
      const segments = app.combatEngine.defenseStore.getAllSegments();
      return {
        segments: segments.length,
        intact: segments.filter((s) => s.state === 'intact').length,
        renderedWalls: app.blockouts.renderedWalls,
        keepVisible: Boolean(
          app.arenaManager.arenaRoot.getObjectByName('table-war-keep-blockout')?.visible,
        ),
        gold: app.combatEngine.getSnapshot().gold,
      };
    });
    drawCalls['01-mr-keep-intact-walls'] = await sampleDrawCalls(page, '01-mr-keep-intact-walls');
    record(
      'moment1-mr-keep-and-intact-walls',
      walls.segments >= 5 && walls.intact === walls.segments && walls.renderedWalls >= 5,
      walls,
    );
    await snap(page, '01-mr-keep-intact-walls.png');

    // =========================================================================
    // Wave 1 start (wave_start), grab + throw (enemy_grabbed / enemy_thrown)
    // =========================================================================
    const wave = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu)
        throw new Error('Missing globals');
      app.warChestMenu.selectBranch('match');
      const started = app.warChestMenu.selectItem('start_wave');
      for (let tick = 0; tick < 60 * 14; tick += 1) {
        const marching = app.combatEngine
          .getSnapshot()
          .activeEnemies.filter((e) => e.state === 'marching');
        if (marching.length >= 1) break;
        app.stepCombat(1 / 60);
      }
      const target = app.combatEngine
        .getSnapshot()
        .activeEnemies.find(
          (e) => e.state !== 'dead' && e.state !== 'climbing_edge' && e.state !== 'grabbed',
        );
      if (!target) {
        const snapNow = app.combatEngine.getSnapshot();
        throw new Error(
          `No marching enemy for grab/throw: ${JSON.stringify({
            started,
            phase: app.phase,
            runState: snapNow.runState,
            enemies: snapNow.activeEnemies.map((e) => `${e.archetype}:${e.state}`),
          })}`,
        );
      }
      app.injectWeaponEvents([{ type: 'grab_start', hand: 'right', enemyId: target.id }]);
      const grabbedState = app.combatEngine.getEnemy(target.id)?.state ?? null;
      await api.frames(2);
      app.injectWeaponEvents([
        {
          type: 'grab_release',
          hand: 'right',
          enemyId: target.id,
          throwVelocity: [0.35, 1.4, -1.6],
          angularVelocity: [2, 0.5, 1],
        },
      ]);
      for (let t = 0; t < 90; t += 1) app.stepCombat(1 / 60);
      await api.frames(2);
      return { started, phase: app.phase, grabbedState, thrownId: target.id };
    });
    categorySources.wave_start = 'sim';
    categorySources.enemy_grabbed = 'injected';
    categorySources.enemy_thrown = 'injected';
    record(
      'wave-start-and-grab-throw',
      wave.started && wave.phase === 'wave' && wave.grabbedState === 'grabbed',
      wave,
    );

    // =========================================================================
    // Moment 3 — fist smash + severed limbs + blood pools (MR)
    // =========================================================================
    const gore = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const arenaRoot = app.arenaManager.arenaRoot;
      arenaRoot.updateMatrixWorld(true);
      const m = arenaRoot.matrixWorld.elements;
      const arenaToWorld = (lx: number, ly: number, lz: number) => ({
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      });
      const liveMarcher = () => {
        for (let tick = 0; tick < 60 * 10; tick += 1) {
          const found = engine
            .getSnapshot()
            .activeEnemies.find(
              (e) =>
                (e.state === 'marching' ||
                  e.state === 'attacking_keep' ||
                  e.state === 'attacking_segment') &&
                e.archetype !== 'skeleton_sapper',
            );
          if (found) return found;
          if (engine.getSnapshot().runState === 'intermission') {
            app.warChestMenu?.selectBranch('match');
            app.warChestMenu?.selectItem('start_wave');
          }
          app.stepCombat(1 / 60);
        }
        throw new Error('No live marching enemy');
      };

      // Real closed-fist downward sweep through a marching goblin (bare-hands smash detector).
      const calPos = { x: 0.2, y: 1.25, z: -0.45 };
      api.setHandPose({
        hand: 'right',
        poseId: 'fist',
        position: calPos,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const fistOffset = {
        x: app.inputRig.state.right.gesture.aimOrigin.x - calPos.x,
        y: app.inputRig.state.right.gesture.aimOrigin.y - calPos.y,
        z: app.inputRig.state.right.gesture.aimOrigin.z - calPos.z,
      };
      const smashBefore = app.fxCounters.fist_smash.vfx;
      for (let pass = 0; pass < 3 && app.fxCounters.fist_smash.vfx === smashBefore; pass += 1) {
        const target = liveMarcher();
        const start = arenaToWorld(target.x, 0.3, target.z);
        api.setHandPose({
          hand: 'right',
          poseId: 'fist',
          position: {
            x: start.x - fistOffset.x,
            y: start.y - fistOffset.y,
            z: start.z - fistOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
        for (const h of [0.24, 0.19, 0.14, 0.09, 0.05, 0.01]) {
          const live = engine.getEnemy(target.id) ?? target;
          const p = arenaToWorld(live.x, h, live.z);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: { x: p.x - fistOffset.x, y: p.y - fistOffset.y, z: p.z - fistOffset.z },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(1);
        }
        for (let c = 0; c < 10; c += 1) app.stepCombat(1 / 60);
      }
      const smashSource = app.fxCounters.fist_smash.vfx > smashBefore ? 'gesture' : 'injected';
      if (smashSource === 'injected') {
        const target = liveMarcher();
        app.injectWeaponEvents([
          {
            type: 'fist_smash_impact',
            hand: 'right',
            position: [target.x, 0.06, target.z],
            speed: 2.4,
          },
          {
            type: 'hit',
            hand: 'right',
            weaponId: 'bare_hands',
            enemyId: target.id,
            zone: 'torso',
            damage: 40,
            impulse: [0, -2.5, 0],
            hitPosition: [target.x, 0.06, target.z],
            isCrit: false,
          },
        ]);
      }

      // Limb severs through the live hit pipeline: arm sever (survives), then fatal head sever.
      let severedKills = 0;
      for (let k = 0; k < 2; k += 1) {
        const target = liveMarcher();
        const at: [number, number, number] = [target.x, 0.07, target.z];
        app.injectWeaponEvents([
          {
            type: 'hit',
            hand: 'right',
            weaponId: 'bare_hands',
            enemyId: target.id,
            zone: k === 0 ? 'left_arm' : 'right_arm',
            damage: 16,
            impulse: [0.4, 1.2, 0.3],
            hitPosition: at,
            isCrit: false,
          },
        ]);
        app.injectWeaponEvents([
          {
            type: 'hit',
            hand: 'right',
            weaponId: 'bare_hands',
            enemyId: target.id,
            zone: 'head',
            damage: 20,
            impulse: [-0.3, 1.4, 0.2],
            hitPosition: [target.x, 0.11, target.z],
            isCrit: false,
          },
        ]);
        if (engine.getEnemy(target.id)?.state === 'dead') severedKills += 1;
      }
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(24);
      const counts = app.goreVfx.getActiveCounts();
      return {
        smashSource,
        severedKills,
        renderedSevered: app.blockouts.renderedSevered,
        renderedRagdolls: app.blockouts.renderedRagdolls,
        droplets: counts.droplets,
        pools: counts.pools,
        glowFx: counts.glowFx,
        dismemberments: engine.getSnapshot().dismemberments,
      };
    });
    categorySources.fist_smash = gore.smashSource as 'gesture' | 'injected';
    categorySources.limb_severed = 'sim';
    categorySources.blood_splat = 'sim';
    drawCalls['03-mr-fist-smash-severed-limbs-blood-pools'] = await sampleDrawCalls(
      page,
      '03-mr-fist-smash-severed-limbs-blood-pools',
    );
    record(
      'moment3-mr-fist-smash-severed-limbs-blood-pools',
      gore.severedKills >= 1 &&
        gore.dismemberments >= 2 &&
        gore.renderedSevered >= 1 &&
        gore.pools > 0,
      gore,
    );
    await snap(page, '03-mr-fist-smash-severed-limbs-blood-pools.png');

    // =========================================================================
    // Moment 2 — thumb-index bow draw (MR), then arrow release (weapon_fire)
    // =========================================================================
    const bowDraw = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu)
        throw new Error('Missing globals');
      const engine = app.combatEngine;
      // Earn Bow gold (75 g) through real kills on the live hit pipeline.
      for (let guard = 0; guard < 40 && engine.getSnapshot().gold < 75; guard += 1) {
        const snapNow = engine.getSnapshot();
        if (snapNow.runState === 'intermission') {
          app.warChestMenu.selectBranch('match');
          app.warChestMenu.selectItem('start_wave');
        }
        const target = snapNow.activeEnemies.find(
          (e) => e.state !== 'dead' && e.state !== 'climbing_edge' && e.state !== 'grabbed',
        );
        if (!target) {
          for (let t = 0; t < 30; t += 1) app.stepCombat(1 / 30);
          continue;
        }
        app.injectWeaponEvents([
          {
            type: 'hit',
            hand: 'right',
            weaponId: 'bare_hands',
            enemyId: target.id,
            zone: 'head',
            damage: 40,
            impulse: [0, 1.2, 0],
            hitPosition: [target.x, 0.11, target.z],
            isCrit: false,
          },
        ]);
      }
      app.warChestMenu.selectBranch('weapons');
      const bought = app.warChestMenu.selectItem('bow_arrow');

      const arenaRoot = app.arenaManager.arenaRoot;
      arenaRoot.updateMatrixWorld(true);
      const m = arenaRoot.matrixWorld.elements;
      const arenaToWorld = (lx: number, ly: number, lz: number) => ({
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      });
      const calPos = { x: 0.2, y: 1.25, z: -0.45 };
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: calPos,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const pinchOffset = {
        x: app.inputRig.state.right.gesture.pinchMidpoint.x - calPos.x,
        y: app.inputRig.state.right.gesture.pinchMidpoint.y - calPos.y,
        z: app.inputRig.state.right.gesture.pinchMidpoint.z - calPos.z,
      };
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
      });
      await api.frames(2);

      const bowCenter = arenaToWorld(0.05, 0.24, 0.22);
      api.setHandPose({
        hand: 'left',
        poseId: 'thumbIndexSpan',
        position: bowCenter,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(3);
      const bow = app.weaponManager.bowArrow.bowState;
      const mid = { x: bow.stringMidpoint.x, y: bow.stringMidpoint.y, z: bow.stringMidpoint.z };
      const nock = arenaToWorld(mid.x, mid.y, mid.z);
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: {
          x: nock.x - pinchOffset.x,
          y: nock.y - pinchOffset.y,
          z: nock.z - pinchOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const nocked = app.weaponManager.bowArrow.bowState.arrowNocked;
      // Aim toward the north wall line and draw the string back toward the player.
      const aim = { x: -mid.x, y: 0.1 - mid.y, z: -0.3 - mid.z };
      const aimLen = Math.hypot(aim.x, aim.y, aim.z) || 1;
      const drawLen = 0.3;
      for (let d = 1; d <= 4; d += 1) {
        const dist = (d / 4) * drawLen;
        const p = arenaToWorld(
          mid.x - (aim.x / aimLen) * dist,
          mid.y - (aim.y / aimLen) * dist,
          mid.z - (aim.z / aimLen) * dist,
        );
        api.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1,
          position: { x: p.x - pinchOffset.x, y: p.y - pinchOffset.y, z: p.z - pinchOffset.z },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(1);
      }
      await api.frames(2);
      const state = app.weaponManager.bowArrow.bowState;
      const releasePoint = arenaToWorld(
        mid.x - (aim.x / aimLen) * drawLen,
        mid.y - (aim.y / aimLen) * drawLen,
        mid.z - (aim.z / aimLen) * drawLen,
      );
      return {
        bought,
        equipped: engine.getSnapshot().equippedWeaponId,
        bowActive: state.active,
        thumbIndexSpanActive: app.inputRig.state.left.gesture.thumbIndexSpanActive,
        nocked,
        drawTension: state.drawTension,
        releasePoint: {
          x: releasePoint.x - pinchOffset.x,
          y: releasePoint.y - pinchOffset.y,
          z: releasePoint.z - pinchOffset.z,
        },
      };
    });
    drawCalls['02-mr-thumb-index-bow-draw'] = await sampleDrawCalls(
      page,
      '02-mr-thumb-index-bow-draw',
      3,
    );
    record(
      'moment2-mr-thumb-index-bow-draw',
      bowDraw.bought &&
        bowDraw.equipped === 'bow_arrow' &&
        bowDraw.bowActive &&
        bowDraw.thumbIndexSpanActive &&
        bowDraw.nocked &&
        bowDraw.drawTension > 0.5,
      bowDraw,
    );
    await snap(page, '02-mr-thumb-index-bow-draw.png');

    const arrow = await page.evaluate(async (release: Vec3) => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api) throw new Error('Missing globals');
      const before = app.fxCounters.weapon_fire.vfx;
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: release,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(3);
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.38, y: 1.28, z: -0.32 } });
      await api.frames(2);
      return { arrowFired: app.fxCounters.weapon_fire.vfx > before };
    }, bowDraw.releasePoint);
    categorySources.weapon_fire = 'gesture';
    record('bow-arrow-release-weapon-fire', arrow.arrowFired, arrow);

    // =========================================================================
    // Moment 4 — wall damage, breach rubble and repair (MR)
    // =========================================================================
    const breach = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const fences = engine.defenseStore
        .getAllSegments()
        .filter((s) => s.defenseId === 'wooden_fence' && s.state !== 'breached');
      if (fences.length < 2) throw new Error('Need two standing fences');
      const breachSeg = fences[1];
      const scratchSeg = fences[2] ?? fences[0];
      const forward = (events: readonly unknown[]) => {
        app.injectSimEvents(
          events.map((event) => ({ type: 'defense_event', event })) as Parameters<
            typeof app.injectSimEvents
          >[0],
        );
      };
      forward(engine.defenseStore.damageSegment(scratchSeg.id, 30).events);
      forward(engine.defenseStore.damageSegment(breachSeg.id, 10_000).events);
      engine.navGrid.setDefenseSegments(engine.defenseStore.toNavSegments());
      await api.frames(10);
      return {
        breachedId: breachSeg.id,
        breachedState: engine.defenseStore.getSegment(breachSeg.id)?.state ?? null,
        scratchId: scratchSeg.id,
        scratchHp: engine.defenseStore.getSegment(scratchSeg.id)?.hp ?? -1,
        debris: app.goreVfx.getActiveCounts().debris,
        splinters: app.goreVfx.getActiveCounts().splinters,
        renderedWalls: app.blockouts.renderedWalls,
      };
    });
    categorySources.wall_damaged = 'injected';
    categorySources.wall_breached = 'injected';
    drawCalls['04-mr-wall-breach-rubble'] = await sampleDrawCalls(
      page,
      '04-mr-wall-breach-rubble',
      3,
    );
    record(
      'moment4-mr-wall-breach-rubble',
      breach.breachedState === 'breached' && breach.splinters > 0,
      breach,
    );
    await snap(page, '04-mr-wall-breach-rubble.png');

    const repair = await page.evaluate(async (segmentId: string) => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      const before = app.fxCounters.wall_repaired.vfx;
      app.actionBus.dispatch({ type: 'repair_defense', segmentId });
      await api.frames(2);
      const seg = app.combatEngine.defenseStore.getSegment(segmentId);
      return {
        repaired: app.fxCounters.wall_repaired.vfx > before,
        hp: seg?.hp ?? -1,
        maxHp: seg?.maxHp ?? -1,
      };
    }, breach.scratchId);
    categorySources.wall_repaired = 'sim';
    record('wall-repair-dispatch', repair.repaired && repair.hp === repair.maxHp, repair);

    // =========================================================================
    // Keep hit (real enemy attack), sapper explosion and game over
    // =========================================================================
    const finale = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu)
        throw new Error('Missing globals');
      const engine = app.combatEngine;
      let keepSource: 'sim' | 'injected' = 'sim';
      for (let tick = 0; tick < 60 * 8 && app.fxCounters.keep_hit.vfx === 0; tick += 1) {
        const snapNow = engine.getSnapshot();
        if (snapNow.runState === 'intermission') {
          app.warChestMenu.selectBranch('match');
          app.warChestMenu.selectItem('start_wave');
        }
        const attacker = snapNow.activeEnemies.find(
          (e) => e.state === 'marching' || e.state === 'attacking_keep',
        );
        if (attacker && attacker.state === 'marching') engine.setEnemyPose(attacker.id, 0, 0, 0.11);
        app.stepCombat(1 / 60);
      }
      if (app.fxCounters.keep_hit.vfx === 0) {
        keepSource = 'injected';
        const snapNow = engine.getSnapshot();
        app.injectSimEvents([
          {
            type: 'keep_damaged',
            damage: 10,
            keepHp: snapNow.keepHp,
            keepMaxHp: snapNow.keepMaxHp,
            sourceEnemyId: 'p4-synthetic-raider',
          },
        ]);
      }
      app.injectSimEvents([
        {
          type: 'sapper_exploded',
          enemyId: 'p4-synthetic-sapper',
          x: -0.32,
          y: 0,
          z: 0.18,
          radiusMeters: 0.28,
          damagedSegmentIds: [],
          damagedEnemyIds: [],
          playerThrown: false,
        },
      ]);
      await api.frames(6);
      const snapEnd = engine.getSnapshot();
      app.injectSimEvents([
        {
          type: 'game_over',
          waveReached: snapEnd.waveNumber,
          score: snapEnd.score,
          kills: snapEnd.kills,
          dismemberments: snapEnd.dismemberments,
          metaSoulsEarned: snapEnd.metaSoulsEarned,
        },
      ]);
      await api.frames(4);
      return { keepSource, phase: app.phase };
    });
    categorySources.keep_hit = finale.keepSource;
    categorySources.sapper_explode = 'injected';
    categorySources.game_over = 'injected';
    record('keep-hit-sapper-and-game-over', finale.phase === 'game_over', finale);
    programLinks.endOfMr = await readLinks(page);
    const lateMrOwners = await findLateProgramOwners(page, programIdsAfterVeil);

    await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
    await page.waitForFunction(() => window.__TABLE_WAR__?.sessionManager.presenting === false);

    // =========================================================================
    // Moment 5 — VR War-Room hall
    // =========================================================================
    await page.evaluate((pitch) => {
      window.__TABLE_WAR_IWER_API__?.setHeadPose({ x: 0, y: 1.55, z: 0 }, pitch);
    }, pitchDownQuaternion(12));
    await page.getByTestId('enter-vr').click();
    await page.waitForFunction(
      () => {
        const app = window.__TABLE_WAR__;
        return (
          app?.sessionManager.presenting === true &&
          app?.arenaManager.mode === 'vr' &&
          app?.arenaManager.state === 'placed'
        );
      },
      undefined,
      { timeout: 15_000 },
    );
    const hall = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api) throw new Error('Missing globals');
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.38, y: 1.2, z: -0.3 } });
      api.setHandPose({ hand: 'right', poseId: 'open', position: { x: 0.38, y: 1.2, z: -0.3 } });
      await api.frames(10);
      const hallRoot = app.arenaManager.vrWorldGroup.getObjectByName('dark-fantasy-hall');
      return {
        hallVisible: Boolean(hallRoot?.visible),
        lightingMode: app.lighting.mode,
        warTable: Boolean(app.arenaManager.arenaRoot.getObjectByName('virtual-war-table')?.visible),
      };
    });
    drawCalls['05-vr-war-room-hall'] = await sampleDrawCalls(page, '05-vr-war-room-hall');
    record(
      'moment5-vr-war-room-hall',
      hall.hallVisible && hall.lightingMode === 'vr' && hall.warTable,
      hall,
    );
    await snap(page, '05-vr-war-room-hall.png');

    // =========================================================================
    // Moment 6 — themed War-Chest radial wheel (VR, controller thumbstick)
    // =========================================================================
    const controller = async (state: Record<string, unknown>, frames = 2): Promise<void> => {
      await page.evaluate(
        async ({ s, f }) => {
          const api = window.__TABLE_WAR_IWER_API__;
          api?.setControllerState({ hand: 'right', ...s } as Parameters<
            NonNullable<typeof api>['setControllerState']
          >[0]);
          await api?.frames(f);
        },
        { s: state, f: frames },
      );
    };
    await controller(
      { buttons: { trigger: 0, squeeze: 0, thumbstick: 0 }, axes: { thumbstick: { x: 0, y: 0 } } },
      3,
    );
    await controller({ buttons: { thumbstick: 1 } });
    await controller({ buttons: { thumbstick: 0 } });
    await page.waitForTimeout(720);
    await controller({ axes: { thumbstick: { x: 0, y: -1 } } }, 4);
    const wheel = await page.evaluate(() => {
      const chest = window.__TABLE_WAR__?.warChestMenu;
      const radialHost = chest?.root.getObjectByName('xr-radial-menu-host');
      let badges = 0;
      radialHost?.traverse((node) => {
        if (node.userData.warChestBadge === true && node.visible) badges += 1;
      });
      return {
        isOpen: chest?.isOpen ?? false,
        radialVisible: radialHost?.children.some((c) => c.visible) ?? false,
        badgeCount: chest?.radialSkin.badgeCount() ?? 0,
        visibleBadges: badges,
      };
    });
    drawCalls['06-vr-war-chest-radial-wheel'] = await sampleDrawCalls(
      page,
      '06-vr-war-chest-radial-wheel',
      3,
    );
    record(
      'moment6-vr-themed-war-chest-radial-wheel',
      wheel.isOpen && wheel.radialVisible && wheel.badgeCount > 0 && wheel.visibleBadges > 0,
      wheel,
    );
    await snap(page, '06-vr-war-chest-radial-wheel.png');
    programLinks.end = await readLinks(page);
    const lateVrOwners = await findLateProgramOwners(page, programIdsAfterVeil);

    // =========================================================================
    // Gate assertions
    // =========================================================================
    const maxDrawCalls = Math.max(...Object.values(drawCalls));
    record('draw-calls-within-budget', maxDrawCalls > 0 && maxDrawCalls <= MAX_DRAW_CALLS, {
      maxDrawCalls,
      budget: MAX_DRAW_CALLS,
      perMoment: drawCalls,
    });

    const finalKeys = await readProgramKeys(page);
    lateProgramKeys = finalKeys.filter((key) => !programKeysAfterVeil.has(key));
    const lateLinks = await page.evaluate(
      (from) =>
        ((window as unknown as { __P4_LINK_LOG__?: string[] }).__P4_LINK_LOG__ ?? []).slice(from),
      programLinks.afterVeil,
    );
    const linksAfterVeil = programLinks.end - programLinks.afterVeil;
    record('zero-shader-links-after-precompile-veil', linksAfterVeil === 0, {
      linksAfterVeil,
      stages: programLinks,
      lateProgramKeys,
      lateLinks,
      lateMrOwners,
      lateVrOwners,
    });

    const sinks = await page.evaluate(() => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      return {
        counters: JSON.parse(JSON.stringify(app.fxCounters)) as Record<
          string,
          { audio: number; vfx: number }
        >,
        audio: app.spatialAudio.getStats(),
        playback: app.spatialAudio.playbackCount(),
        poolsSpawned: app.goreVfx.totalPoolsSpawned(),
      };
    });
    fxCountersReport = sinks.counters;
    audioStatsReport = { ...sinks.audio, playbackCount: sinks.playback };
    goreReport = { poolsSpawned: sinks.poolsSpawned };
    const missing = COMBAT_FX_CATEGORIES.filter(
      (c) => !(sinks.counters[c]?.audio > 0 && sinks.counters[c]?.vfx > 0),
    );
    record('every-combat-category-reaches-audio-and-gore-vfx', missing.length === 0, {
      missing,
      counters: sinks.counters,
      sources: categorySources,
    });
    record(
      'spatial-audio-and-gore-vfx-active',
      sinks.playback > 0 && sinks.audio.droppedMissingBuffer === 0 && sinks.poolsSpawned > 0,
      { audio: audioStatsReport, gore: goreReport },
    );

    record(
      'zero-console-page-webgl-and-http-errors',
      consoleErrors.length === 0 &&
        pageErrors.length === 0 &&
        webglWarnings.length === 0 &&
        failedResponses.length === 0,
      { consoleErrors, pageErrors, webglWarnings, failedResponses },
    );
  } finally {
    await context.close();
  }
} catch (error) {
  fatalError = error;
} finally {
  if (server) await server.close();
  if (browser) await browser.close();
}

const passed = fatalError === null && checks.length > 0 && checks.every((c) => c.pass);
const report = {
  evidenceClass: 'emulator-evidence',
  disclaimer:
    'IWER Quest 3 emulator evidence only. Physical Quest 3 headset acceptance remains separate.',
  timestamp: new Date().toISOString(),
  iwerBuildId,
  gpu,
  passed,
  drawCallBudget: MAX_DRAW_CALLS,
  drawCalls,
  programLinks,
  lateProgramKeys,
  fxCounters: fxCountersReport,
  categorySources,
  audioStats: audioStatsReport,
  gore: goreReport,
  checks,
  screenshots,
  consoleErrors,
  webglWarnings,
  pageErrors,
  failedResponses,
  ...(fatalError !== null
    ? { fatalError: fatalError instanceof Error ? fatalError.message : String(fatalError) }
    : {}),
};
const reportPath = join(outDir, 'report.json');
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Report written to ${reportPath} (passed=${passed})`);

if (fatalError !== null) throw fatalError;
if (!passed) process.exitCode = 1;
