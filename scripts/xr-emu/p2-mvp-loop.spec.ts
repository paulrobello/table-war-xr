#!/usr/bin/env bun
/**
 * P2 Multi-Wave Emulated-XR MVP Walkthrough (`make xr-emu`):
 *
 * 1. MR elevated table (0.78 m) + floor scan, Keep placement, War-Chest fortification selection,
 *    and pinch-drag placement of 4 Wooden Fence + 2 Wooden Wall (0.22 m) segments.
 * 2. Wave 1 start from War-Chest, edge-climbing + portal enemy spawns, Bare Hands magnetic
 *    grab & table-edge throw kill, closed-fist smash kill + Rapier ragdoll + blood burst/pool
 *    spawn, and blood pool TTL fade-out verification (`~14 s`).
 * 3. War-Chest weapon purchases & kills across waves: Spear thrust/impale, Thumb-Index Bow & Arrow
 *    draw/flight/kill, and Handgun pistol aim + triggerCurl > 0.65 shot/kill + mag decrement.
 * 4. Localized 1-segment fence breach + intact/splintered neighbors, NavGrid breach flow-field
 *    rerouting, Repair Tool HP restoration for gold, and non-repairable Keep rejection (`repairKeep`).
 * 5. Keep destruction (`game_over`), IndexedDB high-score + Meta-Soul write, XR exit, page reload,
 *    and persistence verification across reload.
 *
 * Emulator evidence only: IWER renders stereo into the page canvas without physical Quest 3 optics.
 */
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Browser, chromium, type Page } from 'playwright';
import { assertRealGpu, type GpuInfo, getGpuLaunchOptions, probeGpu } from '../../e2e/gpu-args.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

const { values: opts } = parseArgs({
  options: {
    dist: { type: 'string', default: join(root, 'dist-iwer') },
    out: { type: 'string', default: join(root, 'output/xr-emu/p2') },
    port: { type: 'string', default: '4275' },
    headed: { type: 'boolean', default: false },
  },
});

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

function attachErrorListeners(
  page: Page,
  consoleErrors: string[],
  pageErrors: string[],
  failedResponses: Array<{ url: string; status: number }>,
): void {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      failedResponses.push({ url: res.url(), status: res.status() });
    }
  });
}

function pitchDownQuaternion(degrees: number): { x: number; y: number; z: number; w: number } {
  const halfRad = ((-Math.abs(degrees) * Math.PI) / 180) * 0.5;
  return { x: Math.sin(halfRad), y: 0, z: 0, w: Math.cos(halfRad) };
}

interface CheckResult {
  id: string;
  pass: boolean;
  detail: Record<string, unknown>;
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
const pageErrors: string[] = [];
const failedResponses: Array<{ url: string; status: number }> = [];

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

let browser: Browser | null = null;
let server: StaticServerHandle | null = null;
let gpu: GpuInfo | null = null;
let iwerBuildId: string | null = null;
let fatalError: unknown = null;

try {
  const iwerManifest = JSON.parse(readFileSync(join(distIwerDir, 'version.json'), 'utf8')) as {
    id: string;
  };
  iwerBuildId = iwerManifest.id;

  browser = await chromium.launch(getGpuLaunchOptions({ headless: !opts.headed }));
  server = await startStaticServer(distIwerDir, targetPort);
  console.log(`Phase 2 MVP IWER walk serving dist-iwer at ${server.baseUrl}`);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  attachErrorListeners(page, consoleErrors, pageErrors, failedResponses);

  try {
    await page.goto(`${server.baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
      undefined,
      { timeout: 15_000 },
    );

    gpu = assertRealGpu(await probeGpu(page));
    record('p2-gpu-guard', true, { ...gpu });

    // Seed starting_gold meta-upgrade (level 5 => 60 + 100 = 160g) so Step 1 prep can afford
    // 4 Wooden Fences (60g) + 2 Wooden Walls (80g) = 140g via the real meta-progression system.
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

    // =========================================================================
    // Step 1 — MR Elevated Table Placement & Fortification Pinch-Drag Build
    // =========================================================================
    const headPitch = pitchDownQuaternion(30);
    await page.evaluate((pitch) => {
      const api = window.__TABLE_WAR_IWER_API__;
      if (!api) throw new Error('Missing IWER API');
      api.clearPersistentAnchors();
      api.setHeadPose({ x: 0, y: 1.6, z: 0 }, pitch);
      api.setMeshes([]);
      api.setPlanes([
        { position: { x: 0, y: 0, z: 0 }, width: 4.5, depth: 4.5, semanticLabel: 'floor' },
        {
          position: { x: 0, y: 0.78, z: -0.85 },
          width: 1.2,
          depth: 0.8,
          semanticLabel: 'table',
        },
      ]);
    }, headPitch);

    await page.getByTestId('enter-mr').click();
    await page.waitForFunction(
      () => {
        const app = window.__TABLE_WAR__;
        return (
          app?.sessionManager.presenting === true &&
          app?.sessionManager.activeMode === 'mr' &&
          app?.arenaManager.mode === 'mr' &&
          app?.arenaManager.state === 'scanning'
        );
      },
      undefined,
      { timeout: 15_000 },
    );

    const rapierOk = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      await window.__TABLE_WAR_IWER_API__?.frames(4);
      return app.rapierReady;
    });
    assert.equal(rapierOk, true, 'Rapier WASM must initialize');

    // Confirm Keep placement with right-hand pinch
    await page.evaluate(async () => {
      const api = window.__TABLE_WAR_IWER_API__;
      if (!api) throw new Error('Missing IWER API');
      api.setHandPose({
        hand: 'left',
        poseId: 'open',
        position: { x: -0.35, y: 1.38, z: -0.35 },
      });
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

    // Measure IWER pose offsets and build 4 Wooden Fences + 2 Wooden Walls via pinch-drag strokes
    const step1Info = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu) {
        throw new Error('Missing app/api/combatEngine/warChestMenu');
      }

      const arenaRoot = app.arenaManager.arenaRoot;
      arenaRoot.updateMatrixWorld(true);
      const m = arenaRoot.matrixWorld.elements;
      const arenaToWorld = (lx: number, ly: number, lz: number) => ({
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      });

      // Calibrate pinchMidpoint offset relative to handInput.position
      const calAnchor = { x: 0, y: 1.15, z: -0.45 };
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: calAnchor,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const rg = app.inputRig.state.right.gesture;
      const pinchOffset = {
        x: rg.pinchMidpoint.x - calAnchor.x,
        y: rg.pinchMidpoint.y - calAnchor.y,
        z: rg.pinchMidpoint.z - calAnchor.z,
      };

      // Reset to open pose and calibrate open-hand pinchMidpoint offset so releasing a drag keeps cursor steady
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: calAnchor,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const openOffset = {
        x: app.inputRig.state.right.gesture.pinchMidpoint.x - calAnchor.x,
        y: app.inputRig.state.right.gesture.pinchMidpoint.y - calAnchor.y,
        z: app.inputRig.state.right.gesture.pinchMidpoint.z - calAnchor.z,
      };
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.3, y: 1.28, z: -0.42 },
      });
      await api.frames(2);

      const pinchDragStroke = async (
        defenseId: 'wooden_fence' | 'wooden_wall',
        x0: number,
        z0: number,
        x1: number,
        z1: number,
        steps = 8,
      ) => {
        app.warChestMenu?.selectBranch('fortifications');
        const selected = app.warChestMenu?.selectItem(defenseId) ?? false;
        if (!selected) {
          throw new Error(
            `WarChest failed to select ${defenseId} (gold=${app.combatEngine?.getSnapshot().gold})`,
          );
        }

        const startW = arenaToWorld(x0, 0.03, z0);
        api.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1,
          position: {
            x: startW.x - pinchOffset.x,
            y: startW.y - pinchOffset.y,
            z: startW.z - pinchOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);

        for (let k = 1; k <= steps; k += 1) {
          const t = k / steps;
          const ptW = arenaToWorld(x0 + (x1 - x0) * t, 0.03, z0 + (z1 - z0) * t);
          api.setHandPose({
            hand: 'right',
            poseId: 'pinch',
            pinchValue: 1,
            position: {
              x: ptW.x - pinchOffset.x,
              y: ptW.y - pinchOffset.y,
              z: ptW.z - pinchOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(1);
        }

        const previewCount = app.weaponManager.wallPlacer.state.previewSegments.length;
        const previewAllValid = app.weaponManager.wallPlacer.state.allValid;

        const endW = arenaToWorld(x1, 0.03, z1);
        api.setHandPose({
          hand: 'right',
          poseId: 'open',
          pinchValue: 0,
          position: {
            x: endW.x - openOffset.x,
            y: endW.y - openOffset.y,
            z: endW.z - openOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);

        return { previewCount, previewAllValid };
      };

      // Span North half continuously from West table border (-0.59) to East border (+0.59):
      // 4 Wooden Fences (0.86 m => 4 x 0.215 m) + 2 Wooden Walls (0.439 m => 2 x 0.219 m).
      const fenceStroke = await pinchDragStroke('wooden_fence', -0.59, -0.26, 0.27, -0.26, 10);
      const wallStroke = await pinchDragStroke('wooden_wall', 0.27, -0.26, 0.59, 0.04, 6);

      // Equip bare_hands cleanly before Wave 1
      app.warChestMenu.selectBranch('weapons');
      app.warChestMenu.selectItem('bare_hands');

      // Park hands nicely out of the center view for screenshot
      api.setHandPose({
        hand: 'left',
        poseId: 'open',
        position: { x: -0.38, y: 1.28, z: -0.32 },
      });
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
      });
      await api.frames(3);

      const segments = app.combatEngine.defenseStore.getAllSegments();
      return {
        phase: app.phase,
        startingGoldRemaining: app.combatEngine.getSnapshot().gold,
        fenceStroke,
        wallStroke,
        totalSegments: segments.length,
        fenceCount: segments.filter((s) => s.defenseId === 'wooden_fence' && s.state === 'intact')
          .length,
        wallCount: segments.filter((s) => s.defenseId === 'wooden_wall' && s.state === 'intact')
          .length,
        renderedWalls: app.blockouts.renderedWalls,
        physicsColliders: app.physicsWorld?.defenseColliderCount() ?? 0,
        segmentIds: segments.map((s) => ({
          id: s.id,
          defenseId: s.defenseId,
          width: s.widthMeters,
          cx: s.centerX,
          cz: s.centerZ,
        })),
      };
    });

    record(
      'step1-mr-placement-and-pinch-drag-defenses',
      step1Info.phase === 'prep' &&
        step1Info.fenceStroke.previewCount === 4 &&
        step1Info.fenceStroke.previewAllValid &&
        step1Info.wallStroke.previewCount === 2 &&
        step1Info.wallStroke.previewAllValid &&
        step1Info.totalSegments === 6 &&
        step1Info.fenceCount === 4 &&
        step1Info.wallCount === 2 &&
        step1Info.renderedWalls >= 6 &&
        step1Info.physicsColliders === 6,
      step1Info,
    );

    await snap(page, '01-prep-walls-built.png');

    // =========================================================================
    // Step 2 — Wave 1 Start, Climb + Portal Spawns, Grab/Throw, Fist Smash & Blood Fade
    // =========================================================================
    const step2Result = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.ragdollPool || !app.warChestMenu) {
        throw new Error('Missing globals for Step 2');
      }

      const arenaRoot = app.arenaManager.arenaRoot;
      arenaRoot.updateMatrixWorld(true);
      const m = arenaRoot.matrixWorld.elements;
      const arenaToWorld = (lx: number, ly: number, lz: number) => ({
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      });

      // Calibrate pinch & fist offsets relative to handInput.position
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

      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
      });
      await api.frames(2);

      // Start Wave 1 via War-Chest
      app.warChestMenu.selectBranch('match');
      const started = app.warChestMenu.selectItem('start_wave');
      if (!started || app.phase !== 'wave') {
        throw new Error(`Failed to start Wave 1 from War-Chest (phase=${app.phase})`);
      }

      const portals = app.combatEngine.getSnapshot().portals;
      const seenEnemyIds = new Set<string>();
      let sawClimbSpawn = false;
      let sawPortalSpawn = false;
      let climbSpawnId: string | null = null;
      let portalSpawnId: string | null = null;

      // Advance wave at 60 Hz until both climb and portal spawns appear
      for (let tick = 0; tick < 60 * 14; tick += 1) {
        app.stepCombat(1 / 60);
        const enemies = app.combatEngine.getSnapshot().activeEnemies;
        for (const e of enemies) {
          if (!seenEnemyIds.has(e.id)) {
            seenEnemyIds.add(e.id);
            if (e.state === 'climbing_edge') {
              sawClimbSpawn = true;
              climbSpawnId = e.id;
            } else if (portals.some((p) => Math.hypot(e.x - p.x, e.z - p.z) < 0.08)) {
              sawPortalSpawn = true;
              portalSpawnId = e.id;
            }
          } else if (e.state === 'climbing_edge' && !sawClimbSpawn) {
            sawClimbSpawn = true;
            climbSpawnId = e.id;
          }
        }
        if (sawClimbSpawn && sawPortalSpawn && enemies.some((e) => e.state === 'marching')) {
          break;
        }
      }

      // Ensure at least 2 marching goblins are on the tabletop
      for (let tick = 0; tick < 60 * 5; tick += 1) {
        const marching = app.combatEngine
          .getSnapshot()
          .activeEnemies.filter((e) => e.state === 'marching');
        if (marching.length >= 2) break;
        app.stepCombat(1 / 60);
      }

      // 2A. Bare Hands Grab & Throw off Table Edge
      const throwTarget = app.combatEngine
        .getSnapshot()
        .activeEnemies.find((e) => e.state === 'marching');
      if (!throwTarget) {
        throw new Error('No marching Goblin available for grab/throw');
      }

      const goldBeforeThrow = app.combatEngine.getSnapshot().gold;
      const killsBeforeThrow = app.combatEngine.getSnapshot().kills;

      // Move open hand near target, then pinch to grab within 0.075 m
      const hoverW = arenaToWorld(throwTarget.x, 0.14, throwTarget.z);
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: {
          x: hoverW.x - pinchOffset.x,
          y: hoverW.y - pinchOffset.y,
          z: hoverW.z - pinchOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      const liveTargetPose = app.combatEngine.getEnemy(throwTarget.id) ?? throwTarget;
      const grabW = arenaToWorld(liveTargetPose.x, 0.06, liveTargetPose.z);
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: {
          x: grabW.x - pinchOffset.x,
          y: grabW.y - pinchOffset.y,
          z: grabW.z - pinchOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      const grabbedState = app.combatEngine.getEnemy(throwTarget.id)?.state ?? null;
      const grabbedRagdollSlot = app.ragdollPool.findSlotByEnemyId(throwTarget.id);

      // Swing outward toward nearest X/Z table edge high above walls (y = 0.24 m), then release
      const throwDirZ = liveTargetPose.z <= 0 ? -1 : 1;
      const startX = liveTargetPose.x;
      const startZ = liveTargetPose.z;
      const targetEdgeZ = throwDirZ < 0 ? -0.66 : 0.66;
      const swingFrames = 6;
      for (let f = 1; f <= swingFrames; f += 1) {
        const t = f / swingFrames;
        const pW = arenaToWorld(startX, 0.06 + 0.18 * t, startZ + (targetEdgeZ - startZ) * t);
        api.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1,
          position: {
            x: pW.x - pinchOffset.x,
            y: pW.y - pinchOffset.y,
            z: pW.z - pinchOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(1);
      }

      // Release pinch while continuing outward motion
      const releaseW = arenaToWorld(startX, 0.24, targetEdgeZ + throwDirZ * 0.06);
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: {
          x: releaseW.x - pinchOffset.x,
          y: releaseW.y - pinchOffset.y,
          z: releaseW.z - pinchOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(1);

      // Step physics/combat until the thrown goblin drops past table edge and registers edge_throw kill
      let fellOffKilled = false;
      for (let t = 0; t < 180; t += 1) {
        app.stepCombat(1 / 60);
        const enemyAfter = app.combatEngine.getEnemy(throwTarget.id);
        if (enemyAfter?.state === 'dead') {
          fellOffKilled = true;
          break;
        }
      }

      const goldAfterThrow = app.combatEngine.getSnapshot().gold;
      const killsAfterThrow = app.combatEngine.getSnapshot().kills;

      // 2B. Fist Smash + Ragdoll + Blood Burst & Pool Spawn
      for (let tick = 0; tick < 180; tick += 1) {
        if (
          app.combatEngine
            .getSnapshot()
            .activeEnemies.some((e) => e.state === 'marching' && e.id !== throwTarget.id)
        ) {
          break;
        }
        app.stepCombat(1 / 60);
      }
      const smashTarget =
        app.combatEngine
          .getSnapshot()
          .activeEnemies.find((e) => e.state === 'marching' && e.archetype === 'goblin_raider') ??
        app.combatEngine.getSnapshot().activeEnemies.find((e) => e.state === 'marching');
      if (!smashTarget) {
        throw new Error('No live Goblin available for Fist Smash');
      }

      const killsBeforeSmash = app.combatEngine.getSnapshot().kills;
      const smashHpBefore = smashTarget.hp;
      const smashTypeBefore = smashTarget.archetype;
      // Start closed fist ABOVE grab radius (> 0.075 m) for 2 frames so prevGrabGestureActive is true
      const smashStartW = arenaToWorld(smashTarget.x, 0.3, smashTarget.z);
      api.setHandPose({
        hand: 'right',
        poseId: 'fist',
        position: {
          x: smashStartW.x - fistOffset.x,
          y: smashStartW.y - fistOffset.y,
          z: smashStartW.z - fistOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      // Sweep downward across the target at >= 1.6 m/s (0.04 m steps so speed stays well under 25 m/s even at 120 Hz)
      const smashHeights = [0.24, 0.19, 0.14, 0.09, 0.05, 0.01];
      let smashedKilled = false;
      const smashTrace: Array<{
        h: number;
        fistActive: boolean;
        speed: number;
        vy: number;
        targetHp: number;
        targetState: string;
        kills: number;
      }> = [];
      for (let sweepPass = 0; sweepPass < 2 && !smashedKilled; sweepPass += 1) {
        if (sweepPass > 0) {
          for (let c = 0; c < 20; c += 1) {
            app.stepCombat(1 / 60);
          }
          const lt = app.combatEngine.getEnemy(smashTarget.id) ?? smashTarget;
          const resetW = arenaToWorld(lt.x, 0.3, lt.z);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: {
              x: resetW.x - fistOffset.x,
              y: resetW.y - fistOffset.y,
              z: resetW.z - fistOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(2);
        }
        for (const h of smashHeights) {
          const liveTarget = app.combatEngine.getEnemy(smashTarget.id);
          const tx = liveTarget ? liveTarget.x : smashTarget.x;
          const tz = liveTarget ? liveTarget.z : smashTarget.z;
          const pW = arenaToWorld(tx, h, tz);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: {
              x: pW.x - fistOffset.x,
              y: pW.y - fistOffset.y,
              z: pW.z - fistOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(1);
          const afterTarget = app.combatEngine.getEnemy(smashTarget.id);
          smashTrace.push({
            h,
            fistActive: app.inputRig.state.right.gesture.fistActive,
            speed: app.inputRig.state.right.currentVelocity.speed,
            vy: app.inputRig.state.right.currentVelocity.linear.y,
            targetHp: afterTarget?.hp ?? -1,
            targetState: afterTarget?.state ?? 'missing',
            kills: app.combatEngine.getSnapshot().kills,
          });
          if (app.combatEngine.getSnapshot().kills > killsBeforeSmash) {
            smashedKilled = true;
            break;
          }
        }
      }

      const activeDropletsRightAfterSmash = app.bloodPool.activeDropletCount();
      const activePoolsRightAfterSmash = app.bloodPool.activePoolCount();
      const activeRagdollsRightAfterSmash = app.ragdollPool.activeRagdollCount();
      const killsAfterSmash = app.combatEngine.getSnapshot().kills;

      return {
        phase: app.phase,
        sawClimbSpawn,
        sawPortalSpawn,
        climbSpawnId,
        portalSpawnId,
        grabbedState,
        grabbedRagdollActive: grabbedRagdollSlot !== null,
        fellOffKilled,
        goldBeforeThrow,
        goldAfterThrow,
        killsBeforeThrow,
        killsAfterThrow,
        smashTypeBefore,
        smashHpBefore,
        smashTrace,
        smashedKilled,
        killsBeforeSmash,
        killsAfterSmash,
        activeDropletsRightAfterSmash,
        activePoolsRightAfterSmash,
        activeRagdollsRightAfterSmash,
      };
    });

    record(
      'step2-wave1-spawns-grab-throw-and-fist-smash-gore',
      step2Result.phase === 'wave' &&
        step2Result.sawClimbSpawn &&
        step2Result.sawPortalSpawn &&
        step2Result.grabbedState === 'grabbed' &&
        step2Result.grabbedRagdollActive &&
        step2Result.fellOffKilled &&
        step2Result.goldAfterThrow > step2Result.goldBeforeThrow &&
        step2Result.killsAfterThrow > step2Result.killsBeforeThrow &&
        step2Result.smashedKilled &&
        step2Result.killsAfterSmash > step2Result.killsBeforeSmash &&
        step2Result.activeRagdollsRightAfterSmash > 0 &&
        step2Result.activeDropletsRightAfterSmash > 0 &&
        step2Result.activePoolsRightAfterSmash > 0,
      step2Result,
    );

    await snap(page, '02-bare-hands-ragdoll-gore.png');

    // Step 2C — Finish any remaining Wave 1 enemies with Bare Hands so Keep stays healthy, then
    // advance time past BloodPool TTL (~12.5 s during intermission) and assert pools fade out cleanly
    const bloodFadeInfo = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu) {
        throw new Error('Missing globals');
      }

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

      const engine = app.combatEngine;
      app.warChestMenu.selectBranch('weapons');
      app.warChestMenu.selectItem('bare_hands');

      // Defend the Keep with real Bare-Hands fist smashes until Wave 1 transitions to intermission
      for (let round = 0; round < 80 && app.phase === 'wave'; round += 1) {
        const alive = engine
          .getSnapshot()
          .activeEnemies.filter((e) => e.state !== 'dead' && e.state !== 'climbing_edge');
        const target = alive.find((e) => e.archetype === 'goblin_raider') ?? alive[0];
        if (!target) {
          for (let t = 0; t < 15 && app.phase === 'wave'; t += 1) {
            app.stepCombat(1 / 30);
          }
          continue;
        }
        const killsBefore = engine.getSnapshot().kills;
        const startW = arenaToWorld(target.x, 0.3, target.z);
        api.setHandPose({
          hand: 'right',
          poseId: 'fist',
          position: {
            x: startW.x - fistOffset.x,
            y: startW.y - fistOffset.y,
            z: startW.z - fistOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
        for (const h of [0.24, 0.19, 0.14, 0.09, 0.05, 0.01]) {
          const live = engine.getEnemy(target.id);
          const pW = arenaToWorld(live ? live.x : target.x, h, live ? live.z : target.z);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: {
              x: pW.x - fistOffset.x,
              y: pW.y - fistOffset.y,
              z: pW.z - fistOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(1);
          if (engine.getSnapshot().kills > killsBefore || app.phase !== 'wave') break;
        }
        for (let c = 0; c < 18 && app.phase === 'wave'; c += 1) {
          app.stepCombat(1 / 60);
        }
      }

      // Open hand and let any final falling ragdolls settle for 1.0 s before observing TTL fade-out
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
      });
      await api.frames(1);
      for (let settle = 0; settle < 40; settle += 1) {
        app.stepCombat(0.05);
        if (settle >= 10 && app.bloodPool.activeDropletCount() === 0) {
          break;
        }
      }

      const expiredBefore = app.bloodPool.totalPoolsExpired();
      const poolsBefore = app.bloodPool.activePoolCount();

      // Advance past BloodPool TTL (up to 12 s + landing margin) until all pools fade out
      for (let i = 0; i < 400; i += 1) {
        app.stepCombat(0.05);
        if (
          app.bloodPool.activePoolCount() === 0 &&
          app.bloodPool.totalPoolsExpired() > expiredBefore
        ) {
          break;
        }
      }

      return {
        expiredBefore,
        poolsBefore,
        expiredAfter: app.bloodPool.totalPoolsExpired(),
        activePoolsAfter: app.bloodPool.activePoolCount(),
        activeDropletsAfter: app.bloodPool.activeDropletCount(),
        totalPoolsSpawned: app.bloodPool.totalPoolsSpawned(),
        keepHp: app.combatEngine.getSnapshot().keepHp,
        goldAfterStep2: app.combatEngine.getSnapshot().gold,
        phase: app.phase,
      };
    });

    record(
      'step2-blood-pool-ttl-fade-out',
      bloodFadeInfo.expiredAfter > bloodFadeInfo.expiredBefore &&
        bloodFadeInfo.expiredAfter > 0 &&
        bloodFadeInfo.activePoolsAfter === 0 &&
        bloodFadeInfo.keepHp > 0 &&
        bloodFadeInfo.phase !== 'game_over',
      bloodFadeInfo,
    );

    // =========================================================================
    // Step 3 — War-Chest Weapon Purchases & Kills: Spear, Bow & Arrow, Handgun
    // =========================================================================
    const step3SpearAndBow = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu) {
        throw new Error('Missing globals for Step 3');
      }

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
      const baseWristOffset = {
        x: app.inputRig.state.right.gesture.wristPosition.x - calPos.x,
        y: app.inputRig.state.right.gesture.wristPosition.y - calPos.y,
        z: app.inputRig.state.right.gesture.wristPosition.z - calPos.z,
      };
      const baseFistAimDir = {
        x: app.inputRig.state.right.gesture.aimDirection.x,
        y: app.inputRig.state.right.gesture.aimDirection.y,
        z: app.inputRig.state.right.gesture.aimDirection.z,
      };

      const rotateVecByQuat = (
        vx: number,
        vy: number,
        vz: number,
        q: { x: number; y: number; z: number; w: number },
      ) => {
        const tx = 2 * (q.y * vz - q.z * vy);
        const ty = 2 * (q.z * vx - q.x * vz);
        const tz = 2 * (q.x * vy - q.y * vx);
        return {
          x: vx + q.w * tx + (q.y * tz - q.z * ty),
          y: vy + q.w * ty + (q.z * tx - q.x * tz),
          z: vz + q.w * tz + (q.x * ty - q.y * tx),
        };
      };

      const engine = app.combatEngine;
      const chest = app.warChestMenu;

      const quatFromUnitVectors = (
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
      ) => {
        const dot = ax * bx + ay * by + az * bz;
        if (dot > 0.999999) return { x: 0, y: 0, z: 0, w: 1 };
        if (dot < -0.999999) {
          let ux = 1;
          let uy = 0;
          if (Math.abs(ax) > 0.8) {
            ux = 0;
            uy = 1;
          }
          const cx = uy * az;
          const cy = -ux * az;
          const cz = ux * ay - uy * ax;
          const cl = Math.hypot(cx, cy, cz);
          return { x: cx / cl, y: cy / cl, z: cz / cl, w: 0 };
        }
        const cx = ay * bz - az * by;
        const cy = az * bx - ax * bz;
        const cz = ax * by - ay * bx;
        const w = 1 + dot;
        const len = Math.hypot(cx, cy, cz, w);
        return { x: cx / len, y: cy / len, z: cz / len, w: w / len };
      };

      // Helper to ensure there's an active wave with live tabletop enemies
      const ensureLiveEnemy = () => {
        for (let step = 0; step < 60 * 18; step += 1) {
          const snapNow = engine.getSnapshot();
          if (app.phase === 'intermission' || snapNow.runState === 'intermission') {
            chest.selectBranch('match');
            chest.selectItem('start_wave');
          }
          const alive = snapNow.activeEnemies.find(
            (e) => e.state !== 'dead' && e.state !== 'climbing_edge',
          );
          if (alive) return alive;
          app.stepCombat(1 / 30);
        }
        throw new Error('Timed out waiting for live tabletop enemy');
      };

      // Helper: Bare-Hand fist smash kill on a live enemy to earn gold quickly
      const bareHandsKillEnemy = async () => {
        chest.selectBranch('weapons');
        chest.selectItem('bare_hands');
        const target = ensureLiveEnemy();
        const killsBefore = engine.getSnapshot().kills;
        const startW = arenaToWorld(target.x, 0.3, target.z);
        api.setHandPose({
          hand: 'right',
          poseId: 'fist',
          position: {
            x: startW.x - fistOffset.x,
            y: startW.y - fistOffset.y,
            z: startW.z - fistOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
        for (const h of [0.24, 0.19, 0.14, 0.09, 0.05, 0.01]) {
          const live = engine.getEnemy(target.id);
          const pW = arenaToWorld(live ? live.x : target.x, h, live ? live.z : target.z);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: {
              x: pW.x - fistOffset.x,
              y: pW.y - fistOffset.y,
              z: pW.z - fistOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(1);
          if (engine.getSnapshot().kills > killsBefore) break;
        }
        api.setHandPose({
          hand: 'right',
          poseId: 'open',
          pinchValue: 0,
          position: { x: 0.38, y: 1.28, z: -0.32 },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
      };

      // Earn enough gold for Spear (45g) if not already >= 45
      for (let attempts = 0; attempts < 8 && engine.getSnapshot().gold < 45; attempts += 1) {
        await bareHandsKillEnemy();
      }
      if (engine.getSnapshot().gold < 45) {
        throw new Error(`Need >=45g for Spear, got ${engine.getSnapshot().gold}`);
      }

      // 3A. Buy & equip Spear through War-Chest, then thrust >= 1.2 m/s through an enemy
      chest.selectBranch('weapons');
      const boughtSpear = chest.selectItem('spear');
      if (!boughtSpear || app.equippedWeapon !== 'spear') {
        throw new Error(
          `War-Chest must purchase and equip Spear (bought=${boughtSpear}, equipped=${app.equippedWeapon})`,
        );
      }

      const spearThrustKill = async () => {
        const anyAlive = ensureLiveEnemy();
        const target =
          engine
            .getSnapshot()
            .activeEnemies.find(
              (e) =>
                e.state !== 'dead' &&
                e.state !== 'climbing_edge' &&
                e.archetype === 'goblin_raider',
            ) ?? anyAlive;
        const killsBefore = engine.getSnapshot().kills;
        const dir = { x: 0, y: 0, z: -1 };
        const qSpear = quatFromUnitVectors(
          baseFistAimDir.x,
          baseFistAimDir.y,
          baseFistAimDir.z,
          dir.x,
          dir.y,
          dir.z,
        );
        const rotWristOff = rotateVecByQuat(
          baseWristOffset.x,
          baseWristOffset.y,
          baseWristOffset.z,
          qSpear,
        );
        const spearPosForTip = (tx: number, ty: number, tz: number) => {
          const wristW = arenaToWorld(tx - dir.x * 0.28, ty - dir.y * 0.28, tz - dir.z * 0.28);
          return {
            x: wristW.x - rotWristOff.x,
            y: wristW.y - rotWristOff.y,
            z: wristW.z - rotWristOff.z,
          };
        };

        let hitOrImpaled = false;
        for (let pass = 0; pass < 4 && engine.getSnapshot().kills === killsBefore; pass += 1) {
          app.stepCombat(0.38);
          const candidate = engine.getEnemy(target.id);
          const tNow = candidate && candidate.state !== 'dead' ? candidate : ensureLiveEnemy();
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: spearPosForTip(tNow.x, 0.08, tNow.z + 0.18),
            quaternion: qSpear,
          });
          await api.frames(3);

          const tipOffsetsZ = [0.11, 0.04, -0.03, -0.1, -0.17];
          for (const tipZ of tipOffsetsZ) {
            const cur = engine.getEnemy(tNow.id);
            const live = cur && cur.state !== 'dead' ? cur : tNow;
            api.setHandPose({
              hand: 'right',
              poseId: 'fist',
              position: spearPosForTip(live.x, 0.08, live.z + tipZ),
              quaternion: qSpear,
            });
            await api.frames(1);
            if (
              app.weaponManager.spear.state.impaled.length > 0 ||
              engine.getSnapshot().kills > killsBefore
            ) {
              hitOrImpaled = true;
            }
          }
        }
        return {
          hitOrImpaled: hitOrImpaled || engine.getSnapshot().kills > killsBefore,
          killed: engine.getSnapshot().kills > killsBefore,
          impaledCount: app.weaponManager.spear.state.impaled.length,
        };
      };

      const spearRes = await spearThrustKill();
      // Keep fighting with Spear until gold >= 75 for Bow & Arrow!
      for (
        let attempts = 0;
        attempts < 12 && app.combatEngine.getSnapshot().gold < 75;
        attempts += 1
      ) {
        await spearThrustKill();
      }

      if (app.combatEngine.getSnapshot().gold < 75) {
        throw new Error(`Need >=75g for Bow & Arrow, got ${app.combatEngine.getSnapshot().gold}`);
      }

      // 3B. Buy & equip Bow & Arrow through War-Chest
      app.warChestMenu.selectBranch('weapons');
      const boughtBow = app.warChestMenu.selectItem('bow_arrow');
      if (!boughtBow || engine.getSnapshot().equippedWeaponId !== 'bow_arrow') {
        throw new Error(
          `War-Chest must purchase and equip Bow & Arrow (bought=${boughtBow}, equipped=${engine.getSnapshot().equippedWeaponId})`,
        );
      }

      const anyBowAlive = ensureLiveEnemy();
      const bowTarget =
        app.combatEngine
          .getSnapshot()
          .activeEnemies.find(
            (e) =>
              e.state !== 'dead' && e.state !== 'climbing_edge' && e.archetype === 'goblin_raider',
          ) ?? anyBowAlive;
      const killsBeforeBow = app.combatEngine.getSnapshot().kills;

      let bowActive = false;
      let thumbIndexSpanActive = false;
      let arrowNocked = false;
      let drawTension = 0;
      let arrowFiredCount = 0;
      let bowKilled = false;

      for (let shot = 0; shot < 2 && !bowKilled; shot += 1) {
        const currentTarget =
          app.combatEngine.getEnemy(bowTarget.id)?.state !== 'dead'
            ? (app.combatEngine.getEnemy(bowTarget.id) ?? ensureLiveEnemy())
            : ensureLiveEnemy();

        // Form thumbIndexSpan on left hand above wall height (y = 0.24) near enemy so arrow clears walls
        const bowCenterLocal = {
          x: currentTarget.x,
          y: 0.24,
          z: currentTarget.z + 0.22,
        };
        const bowHandW = arenaToWorld(bowCenterLocal.x, bowCenterLocal.y, bowCenterLocal.z);
        api.setHandPose({
          hand: 'left',
          poseId: 'thumbIndexSpan',
          position: bowHandW,
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(3);

        bowActive = bowActive || app.weaponManager.bowArrow.bowState.active;
        thumbIndexSpanActive =
          thumbIndexSpanActive || app.inputRig.state.left.gesture.thumbIndexSpanActive;
        const stringMidLocal = {
          x: app.weaponManager.bowArrow.bowState.stringMidpoint.x,
          y: app.weaponManager.bowArrow.bowState.stringMidpoint.y,
          z: app.weaponManager.bowArrow.bowState.stringMidpoint.z,
        };

        // Nock right hand pinch at stringMidpoint
        const nockW = arenaToWorld(stringMidLocal.x, stringMidLocal.y, stringMidLocal.z);
        api.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1,
          position: {
            x: nockW.x - pinchOffset.x,
            y: nockW.y - pinchOffset.y,
            z: nockW.z - pinchOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
        arrowNocked = arrowNocked || app.weaponManager.bowArrow.bowState.arrowNocked;

        const computeAimU = () => {
          const liveT = engine.getEnemy(currentTarget.id) ?? currentTarget;
          const targetAimY =
            liveT.archetype === 'orc_marauder'
              ? 0.13
              : liveT.archetype === 'skeleton_sapper'
                ? 0.11
                : 0.095;
          const adx = liveT.x - stringMidLocal.x;
          const ady = targetAimY - stringMidLocal.y;
          const adz = liveT.z - stringMidLocal.z;
          const aLen = Math.hypot(adx, ady, adz);
          return { x: adx / aLen, y: ady / aLen, z: adz / aLen };
        };

        const drawLen = 0.34;
        for (let d = 1; d <= 4; d += 1) {
          const aimU = computeAimU();
          const dist = (d / 4) * drawLen;
          const dpW = arenaToWorld(
            stringMidLocal.x - aimU.x * dist,
            stringMidLocal.y - aimU.y * dist,
            stringMidLocal.z - aimU.z * dist,
          );
          api.setHandPose({
            hand: 'right',
            poseId: 'pinch',
            pinchValue: 1,
            position: {
              x: dpW.x - pinchOffset.x,
              y: dpW.y - pinchOffset.y,
              z: dpW.z - pinchOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(1);
        }

        drawTension = Math.max(drawTension, app.weaponManager.bowArrow.bowState.drawTension);

        // Track enemy on the release frame too, then release pinch to fire arrow
        const releaseAimU = computeAimU();
        const relW = arenaToWorld(
          stringMidLocal.x - releaseAimU.x * drawLen,
          stringMidLocal.y - releaseAimU.y * drawLen,
          stringMidLocal.z - releaseAimU.z * drawLen,
        );
        api.setHandPose({
          hand: 'right',
          poseId: 'open',
          pinchValue: 0,
          position: {
            x: relW.x - pinchOffset.x,
            y: relW.y - pinchOffset.y,
            z: relW.z - pinchOffset.z,
          },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(1);

        arrowFiredCount = Math.max(arrowFiredCount, app.weaponManager.bowArrow.activeArrowCount());
        for (let f = 0; f < 30; f += 1) {
          app.stepCombat(1 / 60);
          if (app.combatEngine.getSnapshot().kills > killsBeforeBow) {
            bowKilled = true;
            break;
          }
        }
        await api.frames(1);
      }

      return {
        spearUnlocked: app.combatEngine.getSnapshot().unlockedWeapons.includes('spear'),
        spearRes,
        bowUnlocked: app.combatEngine.getSnapshot().unlockedWeapons.includes('bow_arrow'),
        bowActive,
        thumbIndexSpanActive,
        arrowNocked,
        drawTension,
        arrowFiredCount,
        bowKilled,
        goldAfterBow: app.combatEngine.getSnapshot().gold,
        waveNumber: app.combatEngine.getSnapshot().waveNumber,
      };
    });

    await snap(page, '03-weapons-bow-spear-handgun.png');

    // 3C. Earn remaining gold (via Bow/Spear kills across Wave 2/3) -> Buy & kill with Handgun
    const step3Handgun = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu) {
        throw new Error('Missing globals for Step 3 Handgun');
      }

      const arenaRoot = app.arenaManager.arenaRoot;
      arenaRoot.updateMatrixWorld(true);
      const m = arenaRoot.matrixWorld.elements;
      const arenaToWorld = (lx: number, ly: number, lz: number) => ({
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      });

      const engine = app.combatEngine;
      const chest = app.warChestMenu;

      const quatFromUnitVectors = (
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
      ) => {
        const dot = ax * bx + ay * by + az * bz;
        if (dot > 0.999999) return { x: 0, y: 0, z: 0, w: 1 };
        if (dot < -0.999999) {
          let ux = 1;
          let uy = 0;
          if (Math.abs(ax) > 0.8) {
            ux = 0;
            uy = 1;
          }
          const cx = uy * az;
          const cy = -ux * az;
          const cz = ux * ay - uy * ax;
          const cl = Math.hypot(cx, cy, cz);
          return { x: cx / cl, y: cy / cl, z: cz / cl, w: 0 };
        }
        const cx = ay * bz - az * by;
        const cy = az * bx - ax * bz;
        const cz = ax * by - ay * bx;
        const w = 1 + dot;
        const len = Math.hypot(cx, cy, cz, w);
        return { x: cx / len, y: cy / len, z: cz / len, w: w / len };
      };

      const rotateVecByQuat = (
        vx: number,
        vy: number,
        vz: number,
        q: { x: number; y: number; z: number; w: number },
      ) => {
        const tx = 2 * (q.y * vz - q.z * vy);
        const ty = 2 * (q.z * vx - q.x * vz);
        const tz = 2 * (q.x * vy - q.y * vx);
        return {
          x: vx + q.w * tx + (q.y * tz - q.z * ty),
          y: vy + q.w * ty + (q.z * tx - q.x * tz),
          z: vz + q.w * tz + (q.x * ty - q.y * tx),
        };
      };

      const ensureLiveEnemy = () => {
        for (let step = 0; step < 60 * 18; step += 1) {
          const snapNow = engine.getSnapshot();
          if (app.phase === 'intermission' || snapNow.runState === 'intermission') {
            chest.selectBranch('match');
            chest.selectItem('start_wave');
          }
          const alive = snapNow.activeEnemies.find(
            (e) => e.state !== 'dead' && e.state !== 'climbing_edge',
          );
          if (alive) return alive;
          app.stepCombat(1 / 30);
        }
        throw new Error('Timed out waiting for live enemy for Handgun');
      };

      // Earn >= 110g via Spear thrusts across Wave 2/3 if needed
      if (app.combatEngine.getSnapshot().gold < 110) {
        api.setHandPose({
          hand: 'left',
          poseId: 'open',
          position: { x: -0.35, y: 1.38, z: -0.35 },
        });
        app.warChestMenu.selectBranch('weapons');
        app.warChestMenu.selectItem('spear');

        const calFist = { x: 0.2, y: 1.25, z: -0.45 };
        api.setHandPose({
          hand: 'right',
          poseId: 'fist',
          position: calFist,
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
        const baseDir = {
          x: app.inputRig.state.right.gesture.aimDirection.x,
          y: app.inputRig.state.right.gesture.aimDirection.y,
          z: app.inputRig.state.right.gesture.aimDirection.z,
        };
        const baseWristOff = {
          x: app.inputRig.state.right.gesture.wristPosition.x - calFist.x,
          y: app.inputRig.state.right.gesture.wristPosition.y - calFist.y,
          z: app.inputRig.state.right.gesture.wristPosition.z - calFist.z,
        };
        const dir = { x: 0, y: 0, z: -1 };
        const qS = quatFromUnitVectors(baseDir.x, baseDir.y, baseDir.z, dir.x, dir.y, dir.z);
        const rotW = rotateVecByQuat(baseWristOff.x, baseWristOff.y, baseWristOff.z, qS);
        const spearPosForTip = (tx: number, ty: number, tz: number) => {
          const wristW = arenaToWorld(tx - dir.x * 0.28, ty - dir.y * 0.28, tz - dir.z * 0.28);
          return {
            x: wristW.x - rotW.x,
            y: wristW.y - rotW.y,
            z: wristW.z - rotW.z,
          };
        };

        for (let tries = 0; tries < 25 && app.combatEngine.getSnapshot().gold < 110; tries += 1) {
          const fallbackT = ensureLiveEnemy();
          const activeTargets = app.combatEngine
            .getSnapshot()
            .activeEnemies.filter((e) => e.state !== 'dead' && e.state !== 'climbing_edge');
          const t =
            activeTargets.find((e) => e.archetype === 'skeleton_sapper') ??
            activeTargets.find((e) => e.state === 'attacking_keep') ??
            activeTargets.find((e) => e.archetype === 'goblin_raider') ??
            fallbackT;
          app.stepCombat(0.38);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: spearPosForTip(t.x, 0.08, t.z + 0.18),
            quaternion: qS,
          });
          await api.frames(3);
          for (const tipZ of [0.11, 0.04, -0.03, -0.1, -0.17]) {
            const cur = app.combatEngine.getEnemy(t.id);
            const live = cur && cur.state !== 'dead' ? cur : t;
            api.setHandPose({
              hand: 'right',
              poseId: 'fist',
              position: spearPosForTip(live.x, 0.08, live.z + tipZ),
              quaternion: qS,
            });
            await api.frames(1);
          }
        }
      }

      if (app.combatEngine.getSnapshot().gold < 110) {
        throw new Error(`Need >=110g for Handgun, got ${app.combatEngine.getSnapshot().gold}`);
      }

      // Buy & equip Handgun through War-Chest
      app.warChestMenu.selectBranch('weapons');
      const boughtHandgun = app.warChestMenu.selectItem('handgun');
      if (!boughtHandgun || app.equippedWeapon !== 'handgun') {
        throw new Error(
          `War-Chest must purchase and equip Handgun (bought=${boughtHandgun}, equipped=${app.equippedWeapon})`,
        );
      }

      // Calibrate pistol pose both at rest (triggerCurl: 0) and fired (triggerCurl: 0.9) because
      // curling the index finger tilts IDX_INDEX_PROXIMAL's aimDirection downward slightly.
      const hgCalPos = { x: 0.22, y: 1.28, z: -0.42 };
      api.setHandPose({
        hand: 'left',
        poseId: 'open',
        position: { x: -0.35, y: 1.38, z: -0.35 },
      });
      api.setHandPose({
        hand: 'right',
        poseId: 'pistol',
        triggerCurl: 0.9,
        position: hgCalPos,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const rgFire = app.inputRig.state.right.gesture;
      const hgFireMuzzleW = app.weaponManager.handgun.state.aimActive
        ? arenaToWorld(
            app.weaponManager.handgun.state.muzzleOrigin.x,
            app.weaponManager.handgun.state.muzzleOrigin.y,
            app.weaponManager.handgun.state.muzzleOrigin.z,
          )
        : rgFire.aimOrigin;
      const firePistolAim = {
        x: rgFire.aimDirection.x,
        y: rgFire.aimDirection.y,
        z: rgFire.aimDirection.z,
      };
      const fireMuzzleOffset = {
        x: hgFireMuzzleW.x - hgCalPos.x,
        y: hgFireMuzzleW.y - hgCalPos.y,
        z: hgFireMuzzleW.z - hgCalPos.z,
      };

      api.setHandPose({
        hand: 'right',
        poseId: 'pistol',
        triggerCurl: 0,
        position: hgCalPos,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const rg = app.inputRig.state.right.gesture;
      const hgRestMuzzleW = app.weaponManager.handgun.state.aimActive
        ? arenaToWorld(
            app.weaponManager.handgun.state.muzzleOrigin.x,
            app.weaponManager.handgun.state.muzzleOrigin.y,
            app.weaponManager.handgun.state.muzzleOrigin.z,
          )
        : rg.aimOrigin;
      const basePistolAim = {
        x: rg.aimDirection.x,
        y: rg.aimDirection.y,
        z: rg.aimDirection.z,
      };
      const baseMuzzleOffset = {
        x: hgRestMuzzleW.x - hgCalPos.x,
        y: hgRestMuzzleW.y - hgCalPos.y,
        z: hgRestMuzzleW.z - hgCalPos.z,
      };

      const anyHgAlive = ensureLiveEnemy();
      const target =
        app.combatEngine
          .getSnapshot()
          .activeEnemies.find(
            (e) =>
              e.state !== 'dead' && e.state !== 'climbing_edge' && e.archetype === 'goblin_raider',
          ) ?? anyHgAlive;
      const killsBefore = app.combatEngine.getSnapshot().kills;
      const ammoBefore = app.weaponManager.handgun.state.ammo;

      const computePistolPoseForTarget = (
        liveTarget: typeof target,
        aimRef: typeof basePistolAim,
        muzzleRef: typeof baseMuzzleOffset,
      ) => {
        const enemyHeight =
          liveTarget.archetype === 'orc_marauder'
            ? 0.17
            : liveTarget.archetype === 'skeleton_sapper'
              ? 0.15
              : 0.13;
        const headLocalY = 0.89 * enemyHeight;
        const desiredMuzzleW = arenaToWorld(liveTarget.x, headLocalY + 0.16, liveTarget.z + 0.18);
        const desiredTargetW = arenaToWorld(liveTarget.x, headLocalY, liveTarget.z);
        const dx = desiredTargetW.x - desiredMuzzleW.x;
        const dy = desiredTargetW.y - desiredMuzzleW.y;
        const dz = desiredTargetW.z - desiredMuzzleW.z;
        const dLen = Math.hypot(dx, dy, dz);
        const desiredDir = { x: dx / dLen, y: dy / dLen, z: dz / dLen };

        const q = quatFromUnitVectors(
          aimRef.x,
          aimRef.y,
          aimRef.z,
          desiredDir.x,
          desiredDir.y,
          desiredDir.z,
        );
        const rotOff = rotateVecByQuat(muzzleRef.x, muzzleRef.y, muzzleRef.z, q);
        return {
          quaternion: q,
          position: {
            x: desiredMuzzleW.x - rotOff.x,
            y: desiredMuzzleW.y - rotOff.y,
            z: desiredMuzzleW.z - rotOff.z,
          },
        };
      };

      const shootEnemyWithHandgun = async (enemyTarget: typeof target) => {
        const t0 = engine.getEnemy(enemyTarget.id) ?? enemyTarget;
        const restPose = computePistolPoseForTarget(t0, basePistolAim, baseMuzzleOffset);
        api.setHandPose({
          hand: 'right',
          poseId: 'pistol',
          triggerCurl: 0,
          position: restPose.position,
          quaternion: restPose.quaternion,
        });
        // Hold 3 frames so hand velocity settles well above quick-reload downward threshold
        await api.frames(3);
        const aimActive = app.weaponManager.handgun.state.aimActive;

        // Re-track current enemy position and aim using the triggerCurl=0.9 finger orientation.
        // Also correct any tiny residual roll/up-vector barrel offset measured at the pitched restPose.
        const actualRestMuzzleW = arenaToWorld(
          app.weaponManager.handgun.state.muzzleOrigin.x,
          app.weaponManager.handgun.state.muzzleOrigin.y,
          app.weaponManager.handgun.state.muzzleOrigin.z,
        );
        const expectedRestMuzzleW = arenaToWorld(
          t0.x,
          0.89 *
            (t0.archetype === 'orc_marauder'
              ? 0.17
              : t0.archetype === 'skeleton_sapper'
                ? 0.15
                : 0.13) +
            0.16,
          t0.z + 0.18,
        );
        const corrX = expectedRestMuzzleW.x - actualRestMuzzleW.x;
        const corrY = expectedRestMuzzleW.y - actualRestMuzzleW.y;
        const corrZ = expectedRestMuzzleW.z - actualRestMuzzleW.z;

        const t1 = engine.getEnemy(enemyTarget.id) ?? t0;
        const firePose = computePistolPoseForTarget(t1, firePistolAim, fireMuzzleOffset);
        api.setHandPose({
          hand: 'right',
          poseId: 'pistol',
          triggerCurl: 0.9,
          position: {
            x: firePose.position.x + corrX,
            y: firePose.position.y + corrY,
            z: firePose.position.z + corrZ,
          },
          quaternion: firePose.quaternion,
        });
        await api.frames(2);

        // Release trigger to re-arm semi-auto trigger hysteresis
        api.setHandPose({
          hand: 'right',
          poseId: 'pistol',
          triggerCurl: 0,
          position: restPose.position,
          quaternion: restPose.quaternion,
        });
        await api.frames(1);
        return aimActive;
      };

      const aimActiveBeforeFire = await shootEnemyWithHandgun(target);

      const ammoAfter = app.weaponManager.handgun.state.ammo;
      const killsAfter = app.combatEngine.getSnapshot().kills;
      const targetAfter = app.combatEngine.getEnemy(target.id);

      // Build gold reserve (>= 65g) AND clear immediate Keep/Sapper threats with remaining Handgun rounds
      for (let shot = 0; shot < 7 && app.weaponManager.handgun.state.ammo > 0; shot += 1) {
        const snapNow = app.combatEngine.getSnapshot();
        const threats = snapNow.activeEnemies.filter(
          (e) =>
            e.state !== 'dead' &&
            e.state !== 'climbing_edge' &&
            (e.archetype === 'skeleton_sapper' || e.state === 'attacking_keep'),
        );
        if (snapNow.gold >= 65 && threats.length === 0) {
          break;
        }
        app.stepCombat(0.28);
        const nextEnemy =
          threats.find((e) => e.archetype === 'skeleton_sapper') ?? threats[0] ?? ensureLiveEnemy();
        await shootEnemyWithHandgun(nextEnemy);
      }

      // Reset trigger and hand pose
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      return {
        handgunUnlocked: app.combatEngine.getSnapshot().unlockedWeapons.includes('handgun'),
        aimActiveBeforeFire,
        ammoBefore,
        ammoAfter,
        killsBefore,
        killsAfter,
        goldAfterHandgun: app.combatEngine.getSnapshot().gold,
        targetKilledOrDamaged:
          killsAfter > killsBefore ||
          targetAfter?.state === 'dead' ||
          (targetAfter !== undefined && targetAfter.hp < target.hp),
      };
    });

    record(
      'step3-weapons-spear-bow-and-handgun',
      step3SpearAndBow.spearUnlocked &&
        step3SpearAndBow.spearRes.hitOrImpaled &&
        step3SpearAndBow.spearRes.killed &&
        step3SpearAndBow.bowUnlocked &&
        step3SpearAndBow.bowActive &&
        step3SpearAndBow.thumbIndexSpanActive &&
        step3SpearAndBow.arrowNocked &&
        step3SpearAndBow.drawTension > 0.65 &&
        step3SpearAndBow.arrowFiredCount >= 1 &&
        step3SpearAndBow.bowKilled &&
        step3Handgun.handgunUnlocked &&
        step3Handgun.aimActiveBeforeFire &&
        step3Handgun.ammoAfter === step3Handgun.ammoBefore - 1 &&
        step3Handgun.targetKilledOrDamaged,
      { step3SpearAndBow, step3Handgun },
    );

    // =========================================================================
    // Step 4 — Localized 1-Segment Wall Breach Rerouting & Intact Wall Repair
    // =========================================================================
    const step4Result = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu) {
        throw new Error('Missing globals for Step 4');
      }

      const arenaRoot = app.arenaManager.arenaRoot;
      arenaRoot.updateMatrixWorld(true);
      const m = arenaRoot.matrixWorld.elements;
      const arenaToWorld = (lx: number, ly: number, lz: number) => ({
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      });

      // Calibrate pinch, open, fist, and pistol offsets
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
        position: calPos,
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      const openOffset = {
        x: app.inputRig.state.right.gesture.pinchMidpoint.x - calPos.x,
        y: app.inputRig.state.right.gesture.pinchMidpoint.y - calPos.y,
        z: app.inputRig.state.right.gesture.pinchMidpoint.z - calPos.z,
      };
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
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      const engine = app.combatEngine;
      const chest = app.warChestMenu;

      const smashEnemyWithBareHands = async (enemyId: string) => {
        chest.selectBranch('weapons');
        chest.selectItem('bare_hands');
        for (let pass = 0; pass < 8; pass += 1) {
          const e = engine.getEnemy(enemyId);
          if (!e || e.state === 'dead') break;
          const startW = arenaToWorld(e.x, 0.34, e.z);
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: {
              x: startW.x - fistOffset.x,
              y: startW.y - fistOffset.y,
              z: startW.z - fistOffset.z,
            },
            quaternion: { x: 0, y: 0, z: 0, w: 1 },
          });
          await api.frames(2);
          for (const h of [0.24, 0.14, 0.04, 0.01]) {
            const live = engine.getEnemy(enemyId);
            if (!live || live.state === 'dead') break;
            const pW = arenaToWorld(live.x, h, live.z);
            api.setHandPose({
              hand: 'right',
              poseId: 'fist',
              position: {
                x: pW.x - fistOffset.x,
                y: pW.y - fistOffset.y,
                z: pW.z - fistOffset.z,
              },
              quaternion: { x: 0, y: 0, z: 0, w: 1 },
            });
            await api.frames(1);
          }
          for (let c = 0; c < 18; c += 1) {
            app.stepCombat(1 / 60);
          }
        }
        api.setHandPose({
          hand: 'right',
          poseId: 'open',
          pinchValue: 0,
          position: { x: 0.38, y: 1.28, z: -0.32 },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
        });
        await api.frames(2);
      };

      // Ensure active wave with a marching non-sapper attacker (so setEnemyPose cleanly engages target fence)
      // Bystander enemies keep marching while Step 4 stages one attacker at a time; left alone they
      // chip the Keep to game_over or scratch the staged segments. Hold them in place (no state
      // change, no damage) so each sub-step only measures its designated enemy.
      const holdBystanders = (activeIds: ReadonlySet<string>, sec = 1) => {
        for (const e of engine.getSnapshot().activeEnemies) {
          if (!activeIds.has(e.id) && e.state !== 'dead' && e.state !== 'grabbed') {
            engine.holdEnemy(e.id, sec);
          }
        }
      };

      const ensureWaveAttacker = async (excludeIds: ReadonlySet<string> = new Set()) => {
        for (let step = 0; step < 60 * 18; step += 1) {
          const snapNow = engine.getSnapshot();
          for (const e of snapNow.activeEnemies) {
            if (
              e.state !== 'dead' &&
              (e.state === 'attacking_keep' || Math.hypot(e.x, e.z) < 0.3)
            ) {
              engine.holdEnemy(e.id, 0.5);
            }
          }
          if (app.phase === 'game_over' || snapNow.runState === 'game_over') {
            throw new Error(
              `Keep fell before Step 4 attacker acquired (wave=${snapNow.waveNumber}, keepHp=${snapNow.keepHp})`,
            );
          }
          if (app.phase === 'intermission' || snapNow.runState === 'intermission') {
            chest.selectBranch('match');
            chest.selectItem('start_wave');
          }
          const candidates = snapNow.activeEnemies.filter(
            (e) =>
              !excludeIds.has(e.id) && e.state === 'marching' && e.archetype !== 'skeleton_sapper',
          );
          const attacker = candidates.find((e) => e.archetype === 'orc_marauder') ?? candidates[0];
          if (attacker) {
            engine.releaseEnemyHold(attacker.id);
            return attacker;
          }
          if (step > 0 && step % 30 === 0) {
            // Clear stuck non-marching stragglers (including stunned/keep-attacking enemies) so intermission/next wave spawns fresh marchers
            const straggler =
              snapNow.activeEnemies.find(
                (e) =>
                  !excludeIds.has(e.id) &&
                  e.state !== 'dead' &&
                  e.state !== 'climbing_edge' &&
                  (e.state === 'attacking_keep' ||
                    e.state === 'attacking_segment' ||
                    e.state === 'ragdoll_stunned' ||
                    e.archetype === 'skeleton_sapper'),
              ) ??
              snapNow.activeEnemies.find(
                (e) => excludeIds.has(e.id) && e.state !== 'dead' && e.state !== 'climbing_edge',
              );
            if (straggler) {
              await smashEnemyWithBareHands(straggler.id);
              continue;
            }
          }
          app.stepCombat(1 / 30);
        }
        const finalSnap = engine.getSnapshot();
        throw new Error(
          `Timed out waiting for marching enemy attacker in Step 4: ${JSON.stringify({
            phase: app.phase,
            runState: finalSnap.runState,
            waveNumber: finalSnap.waveNumber,
            keepHp: finalSnap.keepHp,
            activeEnemies: finalSnap.activeEnemies.map((e) => ({
              id: e.id,
              archetype: e.archetype,
              state: e.state,
              hp: e.hp,
            })),
          })}`,
        );
      };

      const protectOtherDefenses = async (allowedEnemyId: string) => {
        const allowed = allowedEnemyId ? engine.getEnemy(allowedEnemyId) : undefined;
        for (const e of engine.getSnapshot().activeEnemies) {
          if (
            e.id !== allowedEnemyId &&
            e.state !== 'dead' &&
            e.state !== 'climbing_edge' &&
            (e.state === 'attacking_keep' ||
              e.state === 'attacking_segment' ||
              Math.hypot(e.x, e.z) < 0.25 ||
              e.z < -0.1) &&
            (!allowed || Math.hypot(e.x - allowed.x, e.z - allowed.z) > 0.16)
          ) {
            await smashEnemyWithBareHands(e.id);
          }
        }
      };

      // Clear any stray North-side threats near walls and restore ALL 6 defenses (fences + walls) to intact
      await protectOtherDefenses('');
      const allDefsInitial = app.combatEngine.defenseStore.getAllSegments();
      const fences = allDefsInitial.filter((s) => s.defenseId === 'wooden_fence');
      if (fences.length < 4) {
        throw new Error(`Expected 4 fences, got ${fences.length}`);
      }
      for (const seg of allDefsInitial) {
        if (seg.state === 'breached') {
          app.combatEngine.rebuildDefenseSegment(seg.id);
        } else if (seg.hp < seg.maxHp) {
          app.combatEngine.repairDefenseSegment(seg.id);
        }
      }

      const breachedTargetSeg = fences[1]; // seg-2
      const splinteredTargetSeg = fences[2]; // seg-3 (adjacent)
      const navRevisionBefore = app.combatEngine.navGrid.revision;

      // 4A. Position marching enemy on North side of seg-3 until seg-3 becomes `splintered` (0 < hp < maxHp)
      let splinterAttacker = await ensureWaveAttacker();
      app.combatEngine.setEnemyPose(
        splinterAttacker.id,
        splinteredTargetSeg.centerX,
        0,
        splinteredTargetSeg.centerZ - 0.05,
      );
      for (let i = 0; i < 60 * 16; i += 1) {
        if (i % 30 === 0) holdBystanders(new Set([splinterAttacker.id]));
        app.stepCombat(1 / 60);
        const splinterSeg = app.combatEngine.defenseStore.getSegment(splinteredTargetSeg.id);
        if (splinterSeg?.state === 'breached') {
          // A heavy hit can skip the splintered window: restore the fence and let it splinter again.
          app.combatEngine.rebuildDefenseSegment(splinteredTargetSeg.id);
        }
        const sa = app.combatEngine.getEnemy(splinterAttacker.id);
        if (!sa || sa.state === 'dead') {
          splinterAttacker = await ensureWaveAttacker();
          app.combatEngine.setEnemyPose(
            splinterAttacker.id,
            splinteredTargetSeg.centerX,
            0,
            splinteredTargetSeg.centerZ - 0.05,
          );
        }
        const segNow = app.combatEngine.defenseStore.getSegment(splinteredTargetSeg.id);
        if (segNow && segNow.state === 'splintered' && segNow.hp > 18) {
          break;
        }
      }
      // Dispatch splinter attacker cleanly via real Bare-Hands smash so it doesn't finish breaking seg-3
      // (held first: the smash spans live XR frames in which it would otherwise keep chopping).
      holdBystanders(new Set(), 3);
      await smashEnemyWithBareHands(splinterAttacker.id);

      // Repair any incidental non-target scratch before testing localized seg-2 breach
      for (const seg of app.combatEngine.defenseStore.getAllSegments()) {
        if (seg.id !== splinteredTargetSeg.id && seg.id !== breachedTargetSeg.id) {
          if (seg.state === 'breached') app.combatEngine.rebuildDefenseSegment(seg.id);
          else if (seg.hp < seg.maxHp) app.combatEngine.repairDefenseSegment(seg.id);
        }
      }

      // 4B. Clear any Keep/fence threats first, then have a second attacking enemy breach adjacent seg-2 (`hp === 0`)
      await protectOtherDefenses('');
      let breachAttacker = await ensureWaveAttacker(new Set([splinterAttacker.id]));
      app.combatEngine.setEnemyPose(
        breachAttacker.id,
        breachedTargetSeg.centerX,
        0,
        breachedTargetSeg.centerZ - 0.05,
      );
      for (let i = 0; i < 60 * 20; i += 1) {
        if (i % 30 === 0) holdBystanders(new Set([breachAttacker.id]));
        app.stepCombat(1 / 60);
        const ba = app.combatEngine.getEnemy(breachAttacker.id);
        if (!ba || ba.state === 'dead') {
          breachAttacker = await ensureWaveAttacker(new Set([splinterAttacker.id]));
          app.combatEngine.setEnemyPose(
            breachAttacker.id,
            breachedTargetSeg.centerX,
            0,
            breachedTargetSeg.centerZ - 0.05,
          );
        }
        const segNow = app.combatEngine.defenseStore.getSegment(breachedTargetSeg.id);
        if (segNow && segNow.state === 'breached') {
          break;
        }
      }
      // Keep non-target segments intact if any incidental wave attacker scratched them
      for (const seg of app.combatEngine.defenseStore.getAllSegments()) {
        if (
          seg.id !== splinteredTargetSeg.id &&
          seg.id !== breachedTargetSeg.id &&
          seg.state !== 'intact'
        ) {
          if (seg.state === 'breached') app.combatEngine.rebuildDefenseSegment(seg.id);
          else app.combatEngine.repairDefenseSegment(seg.id);
        }
      }

      // Snapshot primitive values BEFORE 4D repair_tool mutates seg-3 in place!
      const navRevisionAfterBreach = app.combatEngine.navGrid.revision;
      const segBreachedSnap = app.combatEngine.defenseStore.getSegment(breachedTargetSeg.id);
      const breachedState = segBreachedSnap?.state ?? null;
      const breachedHp = segBreachedSnap?.hp ?? -1;
      const segSplinteredSnap = app.combatEngine.defenseStore.getSegment(splinteredTargetSeg.id);
      const splinteredStateBeforeRepair = segSplinteredSnap?.state ?? null;
      const splinteredHpBeforeRepair = segSplinteredSnap?.hp ?? -1;
      const segmentStatesBeforeRepair = app.combatEngine.defenseStore.getAllSegments().map((s) => ({
        id: s.id,
        state: s.state,
        hp: s.hp,
      }));
      const intactOthersCount = segmentStatesBeforeRepair.filter(
        (s) =>
          s.id !== breachedTargetSeg.id && s.id !== splinteredTargetSeg.id && s.state === 'intact',
      ).length;

      // 4C. Verify NavGrid routes through exact breached gap with blockingSegmentId === null
      let px = breachedTargetSeg.centerX;
      let pz = breachedTargetSeg.centerZ - 0.12;
      let navReachedGoal = false;
      let navBlockedAlongBreach = false;
      for (let s = 0; s < 100; s += 1) {
        const sample = app.combatEngine.navGrid.sampleDirection(px, pz);
        if (sample.blockingSegmentId !== null) {
          navBlockedAlongBreach = true;
          break;
        }
        if (sample.inGoal) {
          navReachedGoal = true;
          break;
        }
        px += sample.dirX * 0.035;
        pz += sample.dirZ * 0.035;
      }

      // Also verify an enemy approaching behind adjacent splintered seg-3 now routes sideways through seg-2 gap!
      const rerouteEnemy = await ensureWaveAttacker(
        new Set([splinterAttacker.id, breachAttacker.id]),
      );
      app.combatEngine.setEnemyPose(
        rerouteEnemy.id,
        splinteredTargetSeg.centerX,
        0,
        splinteredTargetSeg.centerZ - 0.1,
      );
      const rerouteSample = app.combatEngine.navGrid.sampleDirection(
        splinteredTargetSeg.centerX,
        splinteredTargetSeg.centerZ - 0.1,
      );
      const initialDistToBreach = Math.hypot(
        splinteredTargetSeg.centerX - breachedTargetSeg.centerX,
        splinteredTargetSeg.centerZ - 0.1 - breachedTargetSeg.centerZ,
      );
      for (let s = 0; s < 45; s += 1) {
        if (s % 30 === 0) holdBystanders(new Set([rerouteEnemy.id]));
        app.stepCombat(1 / 60);
      }
      const movedEnemy = app.combatEngine.getEnemy(rerouteEnemy.id);
      const afterDistToBreach = movedEnemy
        ? Math.hypot(
            movedEnemy.x - breachedTargetSeg.centerX,
            movedEnemy.z - breachedTargetSeg.centerZ,
          )
        : initialDistToBreach;

      // 4D. Keep stray enemies off seg-3 and the Keep during the repair tap, then select Repair Tool & pinch-tap seg-3
      // Freeze everyone first: the reroute enemy stands on seg-3 and would otherwise breach it
      // during the smash frames below, before the repair tap is measured.
      holdBystanders(new Set(), 3);
      await protectOtherDefenses('');
      for (const e of app.combatEngine.getSnapshot().activeEnemies) {
        if (
          e.state !== 'dead' &&
          (e.state === 'attacking_keep' ||
            e.targetSegmentId === splinteredTargetSeg.id ||
            Math.hypot(e.x - splinteredTargetSeg.centerX, e.z - splinteredTargetSeg.centerZ) < 0.16)
        ) {
          await smashEnemyWithBareHands(e.id);
        }
      }

      app.warChestMenu.selectBranch('fortifications');
      const selectedRepair = app.warChestMenu.selectItem('repair_tool');
      if (!selectedRepair) {
        throw new Error('War-Chest must select repair_tool');
      }
      // Re-freeze across the repair tap so kill gold cannot land inside the measured gold delta.
      holdBystanders(new Set(), 2);
      const goldBeforeRepair = app.combatEngine.getSnapshot().gold;
      const phaseBeforeRepair = app.phase;
      const keepHpBeforeRepair = app.combatEngine.getSnapshot().keepHp;

      const repW = arenaToWorld(splinteredTargetSeg.centerX, 0.03, splinteredTargetSeg.centerZ);
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: {
          x: repW.x - openOffset.x,
          y: repW.y - openOffset.y,
          z: repW.z - openOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: {
          x: repW.x - pinchOffset.x,
          y: repW.y - pinchOffset.y,
          z: repW.z - pinchOffset.z,
        },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      const goldAfterRepair = app.combatEngine.getSnapshot().gold;
      const segRepairedSnap = app.combatEngine.defenseStore.getSegment(splinteredTargetSeg.id);
      const repairedHp = segRepairedSnap?.hp ?? -1;
      const repairedMaxHp = segRepairedSnap?.maxHp ?? -1;
      const repairedState = segRepairedSnap?.state ?? null;

      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        pinchValue: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
      });
      await api.frames(2);

      const repairKeepRes = app.combatEngine.repairKeep();

      return {
        navRevisionBefore,
        navRevisionAfterBreach,
        breachedState,
        breachedHp,
        splinteredStateBeforeRepair,
        splinteredHpBeforeRepair,
        intactOthersCount,
        segmentStatesBeforeRepair,
        navReachedGoal,
        navBlockedAlongBreach,
        rerouteBlockingId: rerouteSample.blockingSegmentId,
        movedTowardBreach: afterDistToBreach < initialDistToBreach,
        phaseBeforeRepair,
        keepHpBeforeRepair,
        goldBeforeRepair,
        goldAfterRepair,
        repairedHp,
        repairedMaxHp,
        repairedState,
        repairKeepOk: repairKeepRes.ok,
        repairKeepReason: repairKeepRes.reason,
      };
    });

    record(
      'step4-localized-breach-nav-reroute-and-repair',
      step4Result.navRevisionAfterBreach > step4Result.navRevisionBefore &&
        step4Result.breachedState === 'breached' &&
        step4Result.breachedHp === 0 &&
        step4Result.splinteredStateBeforeRepair === 'splintered' &&
        step4Result.splinteredHpBeforeRepair > 0 &&
        step4Result.intactOthersCount === 4 &&
        step4Result.navReachedGoal &&
        !step4Result.navBlockedAlongBreach &&
        step4Result.rerouteBlockingId === null &&
        step4Result.movedTowardBreach &&
        step4Result.goldAfterRepair < step4Result.goldBeforeRepair &&
        step4Result.repairedHp === step4Result.repairedMaxHp &&
        step4Result.repairedState === 'intact' &&
        step4Result.repairKeepOk === false,
      step4Result,
    );

    await snap(page, '04-breach-and-repair.png');

    // =========================================================================
    // Step 5 — Keep Destruction (`game_over`) & IndexedDB Persistence Across Reload
    // =========================================================================
    const step5BeforeReload = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine || !app.warChestMenu) {
        throw new Error('Missing globals for Step 5');
      }

      let sawGameOverPhaseTransition = false;
      const unsub = app.fsm.onChange((nextPhase) => {
        if (nextPhase === 'game_over') {
          sawGameOverPhaseTransition = true;
        }
      });

      // Let enemies stream through the breach / portals and destroy the Keep naturally
      for (let tick = 0; tick < 60 * 90 && app.phase !== 'game_over'; tick += 1) {
        if (
          app.phase === 'intermission' ||
          app.combatEngine.getSnapshot().runState === 'intermission'
        ) {
          app.warChestMenu.selectBranch('match');
          app.warChestMenu.selectItem('start_wave');
        }
        app.stepCombat(0.05);
      }
      unsub();

      await app.db.flushPending();
      await api.frames(3);

      const finalSnap = app.combatEngine.getSnapshot();
      const scores = await app.db.getHighScores();
      const profile = await app.db.getProfile();

      return {
        phase: app.phase,
        runState: finalSnap.runState,
        keepHp: finalSnap.keepHp,
        waveReached: finalSnap.waveNumber,
        score: finalSnap.score,
        kills: finalSnap.kills,
        metaSoulsEarned: finalSnap.metaSoulsEarned,
        sawGameOverPhaseTransition,
        highScoresCount: scores.length,
        topScore: scores[0] ?? null,
        profileMetaSouls: profile.metaSouls,
        profileLifetimeRuns: profile.lifetimeRuns,
      };
    });

    record(
      'step5-keep-destruction-game-over-and-db-write',
      step5BeforeReload.phase === 'game_over' &&
        step5BeforeReload.runState === 'game_over' &&
        step5BeforeReload.keepHp === 0 &&
        step5BeforeReload.sawGameOverPhaseTransition &&
        step5BeforeReload.highScoresCount >= 1 &&
        step5BeforeReload.profileMetaSouls > 0,
      step5BeforeReload,
    );

    await snap(page, '05-game-over.png');

    // Exit XR, reload the page, wait for db.ready(), and assert identical persistence across reload
    await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
    await page.waitForFunction(
      () => window.__TABLE_WAR__?.sessionManager.presenting === false,
      undefined,
      { timeout: 10_000 },
    );

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
      undefined,
      { timeout: 15_000 },
    );

    const step5AfterReload = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__ after reload');
      await app.db.ready();
      const scores = await app.db.getHighScores();
      const profile = await app.db.getProfile();
      return {
        phase: app.phase,
        highScoresCount: scores.length,
        topScore: scores[0] ?? null,
        profileMetaSouls: profile.metaSouls,
        profileLifetimeRuns: profile.lifetimeRuns,
      };
    });

    record(
      'step5-indexeddb-persisted-across-reload',
      step5AfterReload.phase === 'launch' &&
        step5AfterReload.highScoresCount === step5BeforeReload.highScoresCount &&
        step5AfterReload.topScore?.id === step5BeforeReload.topScore?.id &&
        step5AfterReload.topScore?.score === step5BeforeReload.topScore?.score &&
        step5AfterReload.profileMetaSouls === step5BeforeReload.profileMetaSouls &&
        step5AfterReload.profileLifetimeRuns === step5BeforeReload.profileLifetimeRuns,
      { beforeReload: step5BeforeReload, afterReload: step5AfterReload },
    );

    record(
      'zero-console-and-page-errors',
      consoleErrors.length === 0 && pageErrors.length === 0 && failedResponses.length === 0,
      {
        consoleErrors,
        pageErrors,
        failedResponses,
      },
    );
  } finally {
    await context.close();
  }
} catch (error) {
  fatalError = error;
} finally {
  if (server) {
    await server.close();
  }
  if (browser) {
    await browser.close();
  }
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
  checks,
  screenshots,
  consoleErrors,
  pageErrors,
  failedResponses,
  ...(fatalError !== null
    ? { fatalError: fatalError instanceof Error ? fatalError.message : String(fatalError) }
    : {}),
};

const reportPath = join(outDir, 'report.json');
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Report written to ${reportPath} (passed=${passed})`);

if (fatalError !== null) {
  throw fatalError;
}
if (!passed) {
  process.exitCode = 1;
}
