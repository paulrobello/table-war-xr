#!/usr/bin/env bun
/**
 * P1 Emulated-XR Gate (`make xr-emu`):
 *
 * 1. Walk 1 — MR elevated table (0.78 m) + floor scan, 4 outward climb edges, Keep placement,
 *    persistent spatial anchor save in IndexedDB, and automatic restore across reload.
 * 2. Walk 2 — VR dark_fantasy_hall + virtual tabletop arena & seated `tableDistanceCm` bounds (35 cm / 85 cm).
 * 3. Walk 3 — Unified hand-tracking gestures (pinch, fist, pistol + triggerCurl, thumbIndexSpan),
 *    Touch controller fallback, and War-Chest radial menu weapon/fortification selection.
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
    out: { type: 'string', default: join(root, 'output/xr-emu/p1') },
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
  console.log(`Phase 1 IWER walk serving dist-iwer at ${server.baseUrl}`);

  // =========================================================================
  // Walk 1 — MR Elevated Table Placement, Climb Edges & Persistent Anchor
  // =========================================================================
  {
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
      record('walk1-gpu-guard', true, { ...gpu });

      const headPitch = pitchDownQuaternion(24);
      await page.evaluate((pitch) => {
        const api = window.__TABLE_WAR_IWER_API__;
        if (!api) throw new Error('Missing IWER API');
        api.clearPersistentAnchors();
        api.setHeadPose({ x: 0, y: 1.6, z: 0 }, pitch);
        api.setMeshes([]);
        api.setPlanes([
          {
            position: { x: 0, y: 0, z: 0 },
            width: 4.5,
            depth: 4.5,
            semanticLabel: 'floor',
          },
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
            app?.arenaManager.mode === 'mr'
          );
        },
        undefined,
        { timeout: 15_000 },
      );

      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(6));

      const scanInfo = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        const candidates = app.arenaManager.getCandidateSurfaces();
        const top = candidates[0]?.spec ?? null;
        return {
          phase: app.phase,
          arenaState: app.arenaManager.state,
          roomScanStatus: app.arenaManager.roomScanStatus,
          candidateCount: candidates.length,
          topSurfaceKind: top?.surfaceKind ?? null,
          topElevated: top?.elevated ?? null,
          topElevation: top?.elevationAboveFloor ?? null,
          topWidth: top?.width ?? null,
          topDepth: top?.depth ?? null,
          climbEdges: (top?.climbEdges ?? []).map((edge) => {
            const midX = (edge.start.x + edge.end.x) * 0.5;
            const midZ = (edge.start.z + edge.end.z) * 0.5;
            return {
              id: edge.id,
              length: edge.length,
              dropHeight: edge.dropHeight,
              normalY: edge.outwardNormal.y,
              normalLen: Math.hypot(
                edge.outwardNormal.x,
                edge.outwardNormal.y,
                edge.outwardNormal.z,
              ),
              outwardDot: midX * edge.outwardNormal.x + midZ * edge.outwardNormal.z,
            };
          }),
        };
      });

      const climbEdgesOk =
        scanInfo.climbEdges.length === 4 &&
        scanInfo.climbEdges.every(
          (edge) =>
            edge.normalY === 0 &&
            Math.abs(edge.normalLen - 1) < 1e-4 &&
            edge.outwardDot > 0 &&
            Math.abs(edge.dropHeight - 0.78) < 0.02,
        );

      record(
        'walk1-mr-table-scan-and-climb-edges',
        scanInfo.phase === 'place_base' &&
          scanInfo.arenaState === 'scanning' &&
          scanInfo.roomScanStatus === 'available' &&
          scanInfo.candidateCount >= 2 &&
          scanInfo.topSurfaceKind === 'table' &&
          scanInfo.topElevated === true &&
          Math.abs((scanInfo.topElevation ?? 0) - 0.78) < 0.02 &&
          climbEdgesOk,
        scanInfo,
      );

      // Confirm placement via optical hand pinch -> XR select -> confirmPlacement + persistent anchor
      await page.evaluate(() => {
        const api = window.__TABLE_WAR_IWER_API__;
        if (!api) throw new Error('Missing IWER API');
        api.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1.0,
          position: { x: 0.2, y: 1.28, z: -0.42 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
      await page.evaluate(() => {
        const api = window.__TABLE_WAR_IWER_API__;
        if (!api) throw new Error('Missing IWER API');
        api.setHandPose({
          hand: 'right',
          poseId: 'open',
          pinchValue: 0,
          position: { x: 0.2, y: 1.28, z: -0.42 },
        });
      });

      await page.waitForFunction(
        () => {
          const app = window.__TABLE_WAR__;
          return (
            app?.arenaManager.state === 'placed' &&
            app?.phase === 'prep' &&
            Boolean(app?.arenaManager.anchorUuid)
          );
        },
        undefined,
        { timeout: 10_000 },
      );

      await page.evaluate(async () => {
        await window.__TABLE_WAR__?.db.flushPending();
        await window.__TABLE_WAR_IWER_API__?.frames(4);
      });

      const placedInfo = await page.evaluate(async () => {
        const app = window.__TABLE_WAR__;
        const api = window.__TABLE_WAR_IWER_API__;
        if (!app || !api) throw new Error('Missing globals');
        const storedUuids = await app.db.getAnchorUuids();
        const sessionPersistentAnchors = Array.from(
          app.sessionManager.session?.persistentAnchors ?? [],
        );
        const keepObj = app.scene.getObjectByName('table-war-keep-blockout');
        return {
          phase: app.phase,
          arenaState: app.arenaManager.state,
          anchorUuid: app.arenaManager.anchorUuid,
          storedUuids,
          sessionPersistentAnchors,
          keepVisible: Boolean(keepObj?.visible),
          shadowCatcherVisible: app.arenaOcclusion.shadowCatcher.visible,
          arenaPos: app.arenaManager.root.position.toArray(),
          specKind: app.arenaManager.spec?.surfaceKind ?? null,
        };
      });

      record(
        'walk1-mr-placement-and-persistent-anchor-save',
        placedInfo.phase === 'prep' &&
          placedInfo.arenaState === 'placed' &&
          placedInfo.specKind === 'table' &&
          placedInfo.keepVisible &&
          placedInfo.shadowCatcherVisible &&
          Boolean(placedInfo.anchorUuid) &&
          placedInfo.storedUuids.includes(placedInfo.anchorUuid as string) &&
          placedInfo.sessionPersistentAnchors.includes(placedInfo.anchorUuid as string),
        placedInfo,
      );

      await snap(page, '01-mr-table-placed.png');

      // Exit XR, reload page, re-enter MR, and verify persistent anchor restores automatically from IndexedDB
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

      await page.evaluate((pitch) => {
        const api = window.__TABLE_WAR_IWER_API__;
        if (!api) throw new Error('Missing IWER API');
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
            app?.arenaManager.state === 'placed' &&
            app?.phase === 'prep' &&
            Boolean(app?.arenaManager.anchorUuid)
          );
        },
        undefined,
        { timeout: 15_000 },
      );
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(4));

      const restoredInfo = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        return {
          phase: app.phase,
          arenaState: app.arenaManager.state,
          anchorUuid: app.arenaManager.anchorUuid,
          elevated: app.arenaManager.spec?.elevated ?? null,
          arenaY: app.arenaManager.root.position.y,
        };
      });

      record(
        'walk1-mr-persistent-anchor-restore-after-reload',
        restoredInfo.phase === 'prep' &&
          restoredInfo.arenaState === 'placed' &&
          restoredInfo.anchorUuid === placedInfo.anchorUuid &&
          restoredInfo.elevated === true &&
          Math.abs(restoredInfo.arenaY - 0.78) < 0.03,
        restoredInfo,
      );

      await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
      await page.waitForFunction(
        () => window.__TABLE_WAR__?.sessionManager.presenting === false,
        undefined,
        { timeout: 10_000 },
      );
    } finally {
      await context.close();
    }
  }

  // =========================================================================
  // Walk 2 — VR Mode & Seated `tableDistanceCm` Clearance Bounds (35 cm & 85 cm)
  // =========================================================================
  {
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

      const headPitch = pitchDownQuaternion(20);
      await page.evaluate((pitch) => {
        window.__TABLE_WAR_IWER_API__?.setHeadPose({ x: 0, y: 1.55, z: 0 }, pitch);
      }, headPitch);

      await page.getByTestId('enter-vr').click();
      await page.waitForFunction(
        () => {
          const app = window.__TABLE_WAR__;
          return (
            app?.sessionManager.presenting === true &&
            app?.sessionManager.activeMode === 'vr' &&
            app?.arenaManager.mode === 'vr' &&
            app?.arenaManager.state === 'placed'
          );
        },
        undefined,
        { timeout: 15_000 },
      );

      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(6));

      const vrInitInfo = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        const hall = app.arenaManager.vrWorldGroup.getObjectByName('dark-fantasy-hall');
        const vrTable = app.arenaManager.arenaRoot.getObjectByName('virtual-war-table');
        const mrLights = app.scene.getObjectByName('table-war-mr-lights');
        return {
          mode: app.arenaManager.mode,
          surfaceKind: app.arenaManager.spec?.surfaceKind ?? null,
          elevated: app.arenaManager.spec?.elevated ?? null,
          hallPresent: Boolean(hall),
          hallVisible: Boolean(hall?.visible),
          vrTableVisible: Boolean(vrTable?.visible),
          mrLightsVisible: Boolean(mrLights?.visible),
        };
      });

      record(
        'walk2-vr-dark-fantasy-hall-and-virtual-table',
        vrInitInfo.mode === 'vr' &&
          vrInitInfo.surfaceKind === 'virtual' &&
          vrInitInfo.elevated === true &&
          vrInitInfo.hallPresent &&
          vrInitInfo.hallVisible &&
          vrInitInfo.vrTableVisible &&
          vrInitInfo.mrLightsVisible === false,
        vrInitInfo,
      );

      const measureViewerToNearestArenaEdgeXZ = () =>
        page.evaluate(() => {
          const app = window.__TABLE_WAR__;
          const api = window.__TABLE_WAR_IWER_API__;
          if (!app || !api) throw new Error('Missing globals');
          const spec = app.arenaManager.spec;
          if (!spec || spec.polygonXZ.length < 3) {
            throw new Error('Missing virtual arena polygon');
          }
          app.arenaManager.root.updateMatrixWorld(true);
          const m = app.arenaManager.root.matrixWorld.elements;
          const vx = api.xrDevice.position.x;
          const vz = api.xrDevice.position.z;

          // Transform local polygon vertices into world XZ
          const worldVerts = spec.polygonXZ.map((p) => ({
            x: m[0] * p.x + m[8] * p.z + m[12],
            z: m[2] * p.x + m[10] * p.z + m[14],
          }));

          let minDistSq = Number.POSITIVE_INFINITY;
          for (let i = 0; i < worldVerts.length; i += 1) {
            const a = worldVerts[i];
            const b = worldVerts[(i + 1) % worldVerts.length];
            const ex = b.x - a.x;
            const ez = b.z - a.z;
            const lenSq = ex * ex + ez * ez;
            const t =
              lenSq > 1e-12
                ? Math.min(1, Math.max(0, ((vx - a.x) * ex + (vz - a.z) * ez) / lenSq))
                : 0;
            const cx = a.x + t * ex;
            const cz = a.z + t * ez;
            const dSq = (vx - cx) * (vx - cx) + (vz - cz) * (vz - cz);
            if (dSq < minDistSq) minDistSq = dSq;
          }

          return {
            nearestEdgeDistanceM: Math.sqrt(minDistSq),
            arenaRootZ: app.arenaManager.root.position.z,
            seatedMode: app.arenaManager.seatedSettings.seatedMode,
            tableDistanceCm: app.arenaManager.seatedSettings.tableDistanceCm,
          };
        });

      // Set seatedMode: true and tableDistanceCm: 35
      await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        app.actionBus.dispatch({ type: 'update_setting', key: 'seatedMode', value: true });
        app.actionBus.dispatch({ type: 'update_setting', key: 'tableDistanceCm', value: 35 });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(6));

      const seated35 = await measureViewerToNearestArenaEdgeXZ();
      record(
        'walk2-vr-seated-35cm-clearance',
        seated35.seatedMode === true &&
          seated35.tableDistanceCm === 35 &&
          Math.abs(seated35.nearestEdgeDistanceM - 0.35) <= 0.03,
        seated35,
      );
      await snap(page, '02-vr-seated-35cm.png');

      // Update tableDistanceCm: 85
      await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        app.actionBus.dispatch({ type: 'update_setting', key: 'tableDistanceCm', value: 85 });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(6));

      const seated85 = await measureViewerToNearestArenaEdgeXZ();
      record(
        'walk2-vr-seated-85cm-clearance',
        seated85.seatedMode === true &&
          seated85.tableDistanceCm === 85 &&
          Math.abs(seated85.nearestEdgeDistanceM - 0.85) <= 0.03,
        seated85,
      );
      await snap(page, '03-vr-seated-85cm.png');

      // Pinch select in VR confirms virtual table and transitions place_base -> prep
      const vrPhaseBeforeSelect = await page.evaluate(() => window.__TABLE_WAR__?.phase ?? null);
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1,
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setHandPose({
          hand: 'right',
          poseId: 'open',
          pinchValue: 0,
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const vrConfirmInfo = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        return {
          phase: app?.phase ?? null,
          surfaceKind: app?.arenaManager.spec?.surfaceKind ?? null,
        };
      });
      record(
        'walk2-vr-confirm-place-base-to-prep',
        vrPhaseBeforeSelect === 'place_base' &&
          vrConfirmInfo.phase === 'prep' &&
          vrConfirmInfo.surfaceKind === 'virtual',
        { vrPhaseBeforeSelect, ...vrConfirmInfo },
      );

      await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
      await page.waitForFunction(
        () => window.__TABLE_WAR__?.sessionManager.presenting === false,
        undefined,
        { timeout: 10_000 },
      );
    } finally {
      await context.close();
    }
  }

  // =========================================================================
  // Walk 3 — Hand-Tracking Gestures, Controller Fallback & War-Chest Radial Menu
  // =========================================================================
  {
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

      const headPitch = pitchDownQuaternion(12);
      await page.evaluate((pitch) => {
        window.__TABLE_WAR_IWER_API__?.setHeadPose({ x: 0, y: 1.58, z: 0 }, pitch);
      }, headPitch);

      await page.getByTestId('enter-vr').click();
      await page.waitForFunction(
        () =>
          window.__TABLE_WAR__?.sessionManager.presenting === true &&
          window.__TABLE_WAR__?.sessionManager.activeMode === 'vr',
        undefined,
        { timeout: 15_000 },
      );
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(4));

      const readRightRig = () =>
        page.evaluate(() => {
          const r = window.__TABLE_WAR__?.inputRig.state.right;
          if (!r) throw new Error('Missing right input rig state');
          return {
            tracked: r.tracked,
            sourceKind: r.sourceKind,
            pinchActive: r.gesture.pinchActive,
            pinchStrength: r.gesture.pinchStrength,
            fistActive: r.gesture.fistActive,
            fistStrength: r.gesture.fistStrength,
            pistolPoseActive: r.gesture.pistolPoseActive,
            triggerCurl: r.gesture.triggerCurl,
            thumbIndexSpanActive: r.gesture.thumbIndexSpanActive,
            thumbIndexSpanMeters: r.gesture.thumbIndexSpanMeters,
          };
        });

      // 1. Hand gesture: pinch
      await page.evaluate(() => {
        const api = window.__TABLE_WAR_IWER_API__;
        if (!api) throw new Error('Missing IWER API');
        api.setHandPose({
          hand: 'left',
          poseId: 'open',
          position: { x: -0.22, y: 1.38, z: -0.42 },
        });
        api.setHandPose({
          hand: 'right',
          poseId: 'pinch',
          pinchValue: 1,
          position: { x: 0.22, y: 1.38, z: -0.42 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const pinchSnap = await readRightRig();
      record(
        'walk3-hand-pinch',
        pinchSnap.tracked && pinchSnap.sourceKind === 'hand' && pinchSnap.pinchActive === true,
        pinchSnap,
      );

      // 2. Hand gesture: fist
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setHandPose({
          hand: 'right',
          poseId: 'fist',
          position: { x: 0.22, y: 1.38, z: -0.42 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const fistSnap = await readRightRig();
      record(
        'walk3-hand-fist',
        fistSnap.tracked && fistSnap.sourceKind === 'hand' && fistSnap.fistActive === true,
        fistSnap,
      );

      // 3. Hand gesture: pistol pose -> index trigger curl > 0.65
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setHandPose({
          hand: 'right',
          poseId: 'pistol',
          position: { x: 0.22, y: 1.38, z: -0.42 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const pistolReadySnap = await readRightRig();
      assert.equal(pistolReadySnap.pistolPoseActive, true, 'Pistol pose enters before curl');

      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setHandPose({
          hand: 'right',
          poseId: 'pistol',
          triggerCurl: 0.9,
          position: { x: 0.22, y: 1.38, z: -0.42 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const pistolPullSnap = await readRightRig();
      record(
        'walk3-hand-pistol-trigger-curl',
        pistolPullSnap.tracked &&
          pistolPullSnap.sourceKind === 'hand' &&
          pistolPullSnap.pistolPoseActive === true &&
          pistolPullSnap.triggerCurl > 0.65,
        pistolPullSnap,
      );

      // 4. Hand gesture: thumbIndexSpan in [0.055, 0.19] m
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setHandPose({
          hand: 'right',
          poseId: 'thumbIndexSpan',
          position: { x: 0.22, y: 1.38, z: -0.42 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const spanSnap = await readRightRig();
      record(
        'walk3-hand-thumb-index-span',
        spanSnap.tracked &&
          spanSnap.sourceKind === 'hand' &&
          spanSnap.thumbIndexSpanActive === true &&
          spanSnap.thumbIndexSpanMeters >= 0.055 &&
          spanSnap.thumbIndexSpanMeters <= 0.19,
        spanSnap,
      );

      // 5. Disable optical hand tracking -> seamless Touch controller fallback
      await page.evaluate(() => {
        const api = window.__TABLE_WAR_IWER_API__;
        if (!api) throw new Error('Missing IWER API');
        api.setHandTrackingEnabled(false);
        api.setControllerState({
          hand: 'left',
          position: { x: -0.24, y: 1.32, z: -0.42 },
          buttons: { trigger: 0, squeeze: 0, thumbstick: 0 },
          axes: { thumbstick: { x: 0, y: 0 } },
        });
        api.setControllerState({
          hand: 'right',
          position: { x: 0.24, y: 1.32, z: -0.42 },
          buttons: { trigger: 0, squeeze: 0.9, thumbstick: 0 },
          axes: { thumbstick: { x: 0, y: 0 } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const ctrlGripSnap = await readRightRig();

      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          buttons: { trigger: 0.9, squeeze: 0, thumbstick: 0 },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      const ctrlTriggerSnap = await readRightRig();

      record(
        'walk3-controller-fallback',
        ctrlGripSnap.tracked &&
          ctrlGripSnap.sourceKind === 'controller' &&
          ctrlGripSnap.fistActive === true &&
          ctrlGripSnap.thumbIndexSpanActive === true &&
          ctrlTriggerSnap.sourceKind === 'controller' &&
          ctrlTriggerSnap.pinchActive === true &&
          ctrlTriggerSnap.triggerCurl > 0.65,
        { ctrlGripSnap, ctrlTriggerSnap },
      );

      // Release trigger/grip before opening War-Chest radial menu
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          buttons: { trigger: 0, squeeze: 0, thumbstick: 0 },
          axes: { thumbstick: { x: 0, y: 0 } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));

      const clickThumbstick = async () => {
        await page.evaluate(() => {
          window.__TABLE_WAR_IWER_API__?.setControllerState({
            hand: 'right',
            buttons: { thumbstick: 1 },
          });
        });
        await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
        await page.evaluate(() => {
          window.__TABLE_WAR_IWER_API__?.setControllerState({
            hand: 'right',
            buttons: { thumbstick: 0 },
          });
        });
        await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
      };

      const pullTrigger = async () => {
        await page.evaluate(() => {
          window.__TABLE_WAR_IWER_API__?.setControllerState({
            hand: 'right',
            buttons: { trigger: 1 },
          });
        });
        await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
        await page.evaluate(() => {
          window.__TABLE_WAR_IWER_API__?.setControllerState({
            hand: 'right',
            buttons: { trigger: 0 },
          });
        });
        await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));
      };

      const waitForRadialInteractive = async () => {
        await page.waitForTimeout(720);
        await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(4));
      };

      // Open root radial wheel -> select `weapons` (wedge 0 of 3 -> stick up) -> select `spear` (wedge 1 of 7)
      await clickThumbstick();
      const openedAfterStick = await page.evaluate(
        () => window.__TABLE_WAR__?.warChestMenu?.isOpen ?? false,
      );
      assert.equal(openedAfterStick, true, 'Thumbstick click must open War-Chest');

      await waitForRadialInteractive();
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          axes: { thumbstick: { x: 0, y: -1 } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
      await pullTrigger();

      const branchWeapons = await page.evaluate(
        () => window.__TABLE_WAR__?.warChestMenu?.activeBranch ?? null,
      );
      assert.equal(branchWeapons, 'weapons', 'Radial selection must enter weapons branch');

      await waitForRadialInteractive();
      await page.evaluate(() => {
        const angle = (2 * Math.PI * 1) / 7;
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          axes: { thumbstick: { x: Math.sin(angle), y: -Math.cos(angle) } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
      await pullTrigger();

      const afterSpear = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        const history = app.actionBus.history();
        const equipAction = [...history].reverse().find((a) => a.type === 'equip_weapon');
        return {
          equippedWeapon: app.equippedWeapon,
          selectedWeapon: app.warChestMenu?.selectedWeapon ?? null,
          equipAction: equipAction ?? null,
        };
      });

      record(
        'walk3-war-chest-radial-equip-spear',
        afterSpear.equippedWeapon === 'spear' &&
          afterSpear.selectedWeapon === 'spear' &&
          afterSpear.equipAction?.type === 'equip_weapon' &&
          afterSpear.equipAction.weaponId === 'spear',
        afterSpear,
      );

      // Reopen radial wheel -> navigate to `fortifications` (wedge 1 of 3) -> capture screenshot -> select `wooden_fence` (wedge 0)
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          axes: { thumbstick: { x: 0, y: 0 } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
      await clickThumbstick();
      await waitForRadialInteractive();
      await page.evaluate(() => {
        const angle = (2 * Math.PI * 1) / 3;
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          axes: { thumbstick: { x: Math.sin(angle), y: -Math.cos(angle) } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(2));
      await pullTrigger();

      await waitForRadialInteractive();
      await page.evaluate(() => {
        window.__TABLE_WAR_IWER_API__?.setControllerState({
          hand: 'right',
          axes: { thumbstick: { x: 0, y: -1 } },
        });
      });
      await page.evaluate(() => window.__TABLE_WAR_IWER_API__?.frames(3));

      const beforeSnapMenuState = await page.evaluate(() => {
        const chest = window.__TABLE_WAR__?.warChestMenu;
        const panelGroup = chest?.root.getObjectByName('table-war-chest-panels');
        const radialHost = chest?.root.getObjectByName('xr-radial-menu-host');
        const radialChildrenVisible = radialHost?.children.some((c) => c.visible) ?? false;
        return {
          isOpen: chest?.isOpen ?? false,
          activeBranch: chest?.activeBranch ?? null,
          panelVisible: Boolean(panelGroup?.visible),
          radialChildrenVisible,
        };
      });
      assert.equal(beforeSnapMenuState.isOpen, true, 'War-Chest must be open for screenshot');
      assert.equal(
        beforeSnapMenuState.activeBranch,
        'fortifications',
        'War-Chest must be on fortifications branch before selecting wooden_fence',
      );
      assert.equal(
        beforeSnapMenuState.radialChildrenVisible,
        true,
        'Radial wheel must be visibly open for screenshot',
      );

      await snap(page, '04-war-chest-and-hands.png');

      await pullTrigger();

      const afterFence = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        if (!app) throw new Error('Missing __TABLE_WAR__');
        const history = app.actionBus.history();
        const defenseAction = [...history].reverse().find((a) => a.type === 'place_defense');
        const hudVisible = Boolean(app.hudPanel?.root.visible);
        app.hudPanel?.setUpdateAvailable('p1-test-build');
        const updateReloadVisible = Boolean(
          app.hudPanel?.panel.root.getObjectByName('hud-update_reload')?.visible,
        );
        app.hudPanel?.setUpdateAvailable(null);
        return {
          activeBranch: app.warChestMenu?.activeBranch ?? null,
          activeTool: app.warChestMenu?.activeTool ?? null,
          activeDefense: app.activeDefense,
          defenseAction: defenseAction ?? null,
          hudVisible,
          updateReloadVisible,
        };
      });

      record(
        'walk3-war-chest-radial-fortifications-and-hud',
        afterFence.activeBranch === 'fortifications' &&
          afterFence.activeTool === 'wooden_fence' &&
          afterFence.activeDefense === 'wooden_fence' &&
          afterFence.defenseAction?.type === 'place_defense' &&
          afterFence.defenseAction.defenseId === 'wooden_fence' &&
          afterFence.hudVisible &&
          afterFence.updateReloadVisible,
        afterFence,
      );

      await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
      await page.waitForFunction(
        () => window.__TABLE_WAR__?.sessionManager.presenting === false,
        undefined,
        { timeout: 10_000 },
      );
    } finally {
      await context.close();
    }
  }

  record(
    'zero-console-and-page-errors',
    consoleErrors.length === 0 && pageErrors.length === 0 && failedResponses.length === 0,
    {
      consoleErrors,
      pageErrors,
      failedResponses,
    },
  );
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
