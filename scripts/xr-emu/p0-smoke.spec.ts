#!/usr/bin/env bun
/**
 * P0 Emulated-XR & PWA Offline Gate (`make xr-emu`):
 *
 * 1. GPU Guard + Launch Shell + Settings persistence + `?perf` trace verification (`dist-iwer` on port 4275)
 * 2. IWER `immersive-ar` and `immersive-vr` session entry + `framebufferScale` & per-frame `fixedFoveation`
 * 3. Real served build A -> B -> C update verification (Launch auto-reload + XR `Update: Reload`)
 * 4. Full `webxr.md` PWA offline gate on production `dist/` (persistent Chromium profile + `serviceWorkers: 'block'` negative control)
 *
 * Emulator evidence only: IWER renders stereo into the page canvas without applying physical Quest 3
 * compositor foveation, framebuffer scaling, or optics. Physical Quest 3 acceptance remains separate.
 */
import { strict as assert } from 'node:assert';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Browser, chromium, type Page } from 'playwright';
import { assertRealGpu, type GpuInfo, getGpuLaunchOptions, probeGpu } from '../../e2e/gpu-args.ts';
import type { PerfTraceExport } from '../../src/perf/recorder.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

const { values: opts } = parseArgs({
  options: {
    dist: { type: 'string', default: join(root, 'dist-iwer') },
    prodDist: { type: 'string', default: join(root, 'dist') },
    out: { type: 'string', default: join(root, 'output/xr-emu/p0') },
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

const EXPECTED_FRAMEBUFFER_SCALE = 1.0;
const EXPECTED_FOVEATION = 0.5;
const BUILD_B_ID = 'bbbbbbbbbbbb';
const BUILD_C_ID = 'cccccccccccc';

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

function collectFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function findIwerLeaksInProdDist(prodDir: string): string[] {
  const leaks: string[] = [];
  const forbiddenPatterns = [
    /XRDevice/,
    /installRuntime/,
    /__TABLE_WAR_IWER_API__/,
    /immersive-web-emulation-runtime/,
    /iwer-entry/,
    /metaQuest3/,
  ];
  for (const file of collectFilesRecursive(prodDir)) {
    const ext = extname(file).toLowerCase();
    if (ext !== '.html' && ext !== '.js' && ext !== '.mjs') continue;
    const content = readFileSync(file, 'utf8');
    for (const pattern of forbiddenPatterns) {
      if (pattern.test(content)) {
        leaks.push(`${file} matched ${pattern.source}`);
      }
    }
  }
  return leaks;
}

function attachErrorListeners(
  page: Page,
  consoleErrors: string[],
  pageErrors: string[],
  failedResponses: Array<{ url: string; status: number }>,
  shouldIgnoreConsoleError?: () => boolean,
): void {
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !shouldIgnoreConsoleError?.()) {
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

interface CheckResult {
  id: string;
  pass: boolean;
  detail: Record<string, unknown>;
}

const distIwerDir = resolve(opts.dist);
const distProdDir = resolve(opts.prodDist);
const outDir = resolve(opts.out);

if (!existsSync(join(distIwerDir, 'index.html'))) {
  throw new Error(`Missing isolated IWER build at ${distIwerDir}. Run "make iwer-build" first.`);
}
if (!existsSync(join(distProdDir, 'index.html'))) {
  throw new Error(`Missing production build at ${distProdDir}. Run "make build" first.`);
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
const tempDirs: string[] = [];

let gpu: GpuInfo | null = null;
let iwerBuildId: string | null = null;
let prodBuildId: string | null = null;
let fatalError: unknown = null;

try {
  // Verify production dist/ contains ZERO iwer bundle code before launching browser checks.
  const prodIwerLeaks = findIwerLeaksInProdDist(distProdDir);
  record('prod-dist-zero-iwer', prodIwerLeaks.length === 0, {
    prodDir: distProdDir,
    leaks: prodIwerLeaks,
  });

  const iwerManifest = JSON.parse(readFileSync(join(distIwerDir, 'version.json'), 'utf8')) as {
    id: string;
  };
  iwerBuildId = iwerManifest.id;
  const prodManifest = JSON.parse(readFileSync(join(distProdDir, 'version.json'), 'utf8')) as {
    id: string;
  };
  prodBuildId = prodManifest.id;

  browser = await chromium.launch(getGpuLaunchOptions({ headless: !opts.headed }));

  // =========================================================================
  // Check 1 — GPU Guard & Launch Shell + Settings + `?perf`
  // =========================================================================
  server = await startStaticServer(distIwerDir, targetPort);
  console.log(`Check 1 serving dist-iwer at ${server.baseUrl}`);

  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    attachErrorListeners(page, consoleErrors, pageErrors, failedResponses);

    try {
      await page.goto(`${server.baseUrl}/?perf`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
        undefined,
        { timeout: 15_000 },
      );

      gpu = assertRealGpu(await probeGpu(page));
      console.log(`UNMASKED_RENDERER_WEBGL: ${gpu.renderer}`);
      record('check1-gpu-guard', true, { ...gpu });

      const enterMrBtn = page.getByTestId('enter-mr');
      const enterVrBtn = page.getByTestId('enter-vr');
      const settingsBtn = page.getByTestId('toggle-settings');
      const installLibrary = page.getByTestId('install-library');
      const buildFooter = page.getByTestId('build-version');

      const shellButtons = {
        enterMrVisible: await enterMrBtn.isVisible(),
        enterMrEnabled: await enterMrBtn.isEnabled(),
        enterVrVisible: await enterVrBtn.isVisible(),
        enterVrEnabled: await enterVrBtn.isEnabled(),
        settingsVisible: await settingsBtn.isVisible(),
        installVisible: await installLibrary.isVisible(),
        buildText: await buildFooter.textContent(),
      };
      record(
        'check1-launch-shell',
        shellButtons.enterMrVisible &&
          shellButtons.enterMrEnabled &&
          shellButtons.enterVrVisible &&
          shellButtons.enterVrEnabled &&
          shellButtons.settingsVisible &&
          shellButtons.installVisible &&
          Boolean(iwerBuildId && shellButtons.buildText?.includes(iwerBuildId)),
        shellButtons,
      );

      await snap(page, '01-launch-shell.png');

      // Open Settings drawer, toggle showFps + tableDistanceCm, and verify IndexedDB persistence.
      await settingsBtn.click();
      const settingsDrawer = page.getByTestId('settings-drawer');
      await settingsDrawer.waitFor({ state: 'visible', timeout: 5_000 });

      const showFpsCheckbox = page.getByTestId('setting-showFps');
      const tableDistanceInput = page.getByTestId('setting-tableDistanceCm');
      await showFpsCheckbox.check();
      await tableDistanceInput.fill('70');

      await page.waitForFunction(
        () => {
          const s = window.__TABLE_WAR__?.settingsStore.getCurrent();
          return s?.showFps === true && s?.tableDistanceCm === 70;
        },
        undefined,
        { timeout: 5_000 },
      );
      await page.evaluate(() => window.__TABLE_WAR__?.settingsStore.flushPending());

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => {
          const s = window.__TABLE_WAR__?.settingsStore.getCurrent();
          return Boolean(window.__TABLE_WAR__) && s?.showFps === true && s?.tableDistanceCm === 70;
        },
        undefined,
        { timeout: 15_000 },
      );

      const persisted = await page.evaluate(() => {
        const s = window.__TABLE_WAR__?.settingsStore.getCurrent();
        const showFpsEl = document.querySelector('[data-testid="setting-showFps"]');
        const distEl = document.querySelector('[data-testid="setting-tableDistanceCm"]');
        const distValueEl = document.querySelector('[data-testid="setting-value-tableDistanceCm"]');
        return {
          showFps: s?.showFps ?? null,
          tableDistanceCm: s?.tableDistanceCm ?? null,
          domChecked: showFpsEl instanceof HTMLInputElement ? showFpsEl.checked : false,
          domDistValue: distEl instanceof HTMLInputElement ? distEl.value : null,
          domDistText: distValueEl?.textContent ?? null,
        };
      });
      record(
        'check1-settings-indexeddb-persist',
        persisted.showFps === true &&
          persisted.tableDistanceCm === 70 &&
          persisted.domChecked === true &&
          persisted.domDistValue === '70' &&
          persisted.domDistText === '70 cm',
        persisted,
      );

      // Verify ?perf recorder emits at least one complete 1-second bucket and valid JSON export.
      await page.waitForFunction(
        () => (window.__TABLE_WAR_PERF__?.snapshot().completeBuckets.length ?? 0) >= 1,
        undefined,
        { timeout: 10_000 },
      );

      const exportedJson = await page.evaluate(() => window.__TABLE_WAR_PERF__?.exportJson() ?? '');
      const parsedTrace = JSON.parse(exportedJson) as PerfTraceExport;
      const perfHudVisible = await page.evaluate(() =>
        Boolean(window.__TABLE_WAR__?.perfHud?.isVisible()),
      );
      record(
        'check1-perf-export',
        parsedTrace.version === 1 &&
          parsedTrace.build === iwerBuildId &&
          parsedTrace.completeBuckets.length >= 1 &&
          perfHudVisible &&
          typeof parsedTrace.evaluation.passed === 'boolean' &&
          Array.isArray(parsedTrace.marks),
        {
          version: parsedTrace.version,
          build: parsedTrace.build,
          completeBuckets: parsedTrace.completeBuckets.length,
          fpsSample: parsedTrace.completeBuckets[0]?.fps ?? null,
          perfHudVisible,
          evaluation: parsedTrace.evaluation,
        },
      );
    } finally {
      await context.close();
    }
  }

  // =========================================================================
  // Check 2 — IWER `immersive-ar` and `immersive-vr` Session Entry + Layer Metrics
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

      // Enter Mixed Reality (immersive-ar)
      await page.getByTestId('enter-mr').click();
      await page.waitForFunction(
        () => {
          const app = window.__TABLE_WAR__;
          return (
            app?.phase === 'place_base' &&
            app?.sessionManager.presenting === true &&
            app?.sessionManager.activeMode === 'mr'
          );
        },
        undefined,
        { timeout: 15_000 },
      );

      const foveationCountBeforeMrFrames = await page.evaluate(
        () => window.__TABLE_WAR_IWER_API__?.layerMetrics.foveationWrites.length ?? 0,
      );
      const mrFramesStepped = await page.evaluate(
        () => window.__TABLE_WAR_IWER_API__?.frames(8) ?? 0,
      );

      const mrState = await page.evaluate(() => {
        const app = window.__TABLE_WAR__;
        const api = window.__TABLE_WAR_IWER_API__;
        if (!app || !api) throw new Error('Missing Table War / IWER globals');
        const xrSession = app.sessionManager.session;
        return {
          phase: app.phase,
          presenting: app.sessionManager.presenting,
          activeMode: app.sessionManager.activeMode,
          requestedMode: api.sessionRequests.at(-1)?.mode ?? null,
          framebufferScales: [...api.layerMetrics.framebufferScales],
          foveationWrites: [...api.layerMetrics.foveationWrites],
          enabledFeatures: Array.from(xrSession?.enabledFeatures ?? []),
          planeCount: api.xrDevice.sem?.trackedPlanes.size ?? 0,
        };
      });

      const mrNewFoveationWrites = mrState.foveationWrites.slice(foveationCountBeforeMrFrames);
      const mrFoveationOk =
        mrNewFoveationWrites.length >= mrFramesStepped &&
        mrNewFoveationWrites.every((v) => Math.abs(v - EXPECTED_FOVEATION) < 1e-6);
      const mrScaleOk =
        mrState.framebufferScales.length >= 1 &&
        Math.abs((mrState.framebufferScales.at(-1) ?? 0) - EXPECTED_FRAMEBUFFER_SCALE) < 1e-6;

      record(
        'check2-mr-session-and-layer-metrics',
        mrFramesStepped === 8 &&
          mrState.phase === 'place_base' &&
          mrState.presenting &&
          mrState.activeMode === 'mr' &&
          mrState.requestedMode === 'immersive-ar' &&
          mrScaleOk &&
          mrFoveationOk &&
          mrState.enabledFeatures.includes('hand-tracking') &&
          mrState.enabledFeatures.includes('plane-detection') &&
          mrState.planeCount >= 3,
        {
          framesStepped: mrFramesStepped,
          phase: mrState.phase,
          activeMode: mrState.activeMode,
          requestedMode: mrState.requestedMode,
          framebufferScales: mrState.framebufferScales,
          newFoveationWritesCount: mrNewFoveationWrites.length,
          foveationSample: mrNewFoveationWrites[0] ?? null,
          enabledFeatures: mrState.enabledFeatures,
          planeCount: mrState.planeCount,
        },
      );

      await snap(page, '02-mr-session.png');

      await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
      await page.waitForFunction(
        () => {
          const app = window.__TABLE_WAR__;
          return (
            app?.phase === 'launch' &&
            app?.sessionManager.presenting === false &&
            app?.sessionManager.activeMode === null
          );
        },
        undefined,
        { timeout: 10_000 },
      );

      // Enter Full VR (immersive-vr)
      const scalesBeforeVr = await page.evaluate(
        () => window.__TABLE_WAR_IWER_API__?.layerMetrics.framebufferScales.length ?? 0,
      );
      const foveationBeforeVr = await page.evaluate(
        () => window.__TABLE_WAR_IWER_API__?.layerMetrics.foveationWrites.length ?? 0,
      );

      await page.getByTestId('enter-vr').click();
      await page.waitForFunction(
        () => {
          const app = window.__TABLE_WAR__;
          return (
            app?.phase === 'place_base' &&
            app?.sessionManager.presenting === true &&
            app?.sessionManager.activeMode === 'vr'
          );
        },
        undefined,
        { timeout: 15_000 },
      );

      const vrFramesStepped = await page.evaluate(
        () => window.__TABLE_WAR_IWER_API__?.frames(8) ?? 0,
      );
      const vrState = await page.evaluate(
        ({ sIdx, fIdx }) => {
          const app = window.__TABLE_WAR__;
          const api = window.__TABLE_WAR_IWER_API__;
          if (!app || !api) throw new Error('Missing Table War / IWER globals');
          return {
            phase: app.phase,
            presenting: app.sessionManager.presenting,
            activeMode: app.sessionManager.activeMode,
            requestedMode: api.sessionRequests.at(-1)?.mode ?? null,
            vrScales: api.layerMetrics.framebufferScales.slice(sIdx),
            vrFoveationWrites: api.layerMetrics.foveationWrites.slice(fIdx),
          };
        },
        { sIdx: scalesBeforeVr, fIdx: foveationBeforeVr },
      );

      const vrScaleOk =
        vrState.vrScales.length >= 1 &&
        Math.abs((vrState.vrScales.at(-1) ?? 0) - EXPECTED_FRAMEBUFFER_SCALE) < 1e-6;
      const vrFoveationOk =
        vrState.vrFoveationWrites.length >= vrFramesStepped &&
        vrState.vrFoveationWrites.every((v) => Math.abs(v - EXPECTED_FOVEATION) < 1e-6);

      record(
        'check2-vr-session-and-layer-metrics',
        vrFramesStepped === 8 &&
          vrState.phase === 'place_base' &&
          vrState.presenting &&
          vrState.activeMode === 'vr' &&
          vrState.requestedMode === 'immersive-vr' &&
          vrScaleOk &&
          vrFoveationOk,
        {
          framesStepped: vrFramesStepped,
          phase: vrState.phase,
          activeMode: vrState.activeMode,
          requestedMode: vrState.requestedMode,
          vrScales: vrState.vrScales,
          vrFoveationCount: vrState.vrFoveationWrites.length,
          vrFoveationSample: vrState.vrFoveationWrites[0] ?? null,
        },
      );

      await snap(page, '03-vr-session.png');

      await page.evaluate(() => window.__TABLE_WAR__?.sessionManager.exit());
      await page.waitForFunction(
        () => {
          const app = window.__TABLE_WAR__;
          return (
            app?.phase === 'launch' &&
            app?.sessionManager.presenting === false &&
            app?.sessionManager.activeMode === null
          );
        },
        undefined,
        { timeout: 10_000 },
      );
      record('check2-clean-exit-to-launch', true, { phase: 'launch', presenting: false });
    } finally {
      await context.close();
    }
  }

  await server.close();
  server = null;

  // =========================================================================
  // Check 3 — Real Served Build A -> B Version Update Verification
  // =========================================================================
  {
    const localTmpRoot = join(root, '.local');
    mkdirSync(localTmpRoot, { recursive: true });
    const copyDir = mkdtempSync(join(localTmpRoot, 'xr-emu-build-copy-'));
    tempDirs.push(copyDir);
    cpSync(distIwerDir, copyDir, { recursive: true });

    server = await startStaticServer(copyDir, targetPort);
    console.log(`Check 3 serving copied dist-iwer at ${server.baseUrl}`);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    attachErrorListeners(page, consoleErrors, pageErrors, failedResponses);

    try {
      await page.goto(`${server.baseUrl}/?version-poll=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
        undefined,
        { timeout: 15_000 },
      );

      // (a) Launch page: swap version.json -> Build B -> automatic reload to ?v=bbbbbbbbbbbb
      writeFileSync(
        join(copyDir, 'version.json'),
        JSON.stringify({ id: BUILD_B_ID, contentHash: 'b'.repeat(64) }),
        'utf8',
      );

      await page.waitForURL((url) => url.searchParams.get('v') === BUILD_B_ID, { timeout: 15_000 });
      await page.waitForFunction(
        () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
        undefined,
        { timeout: 15_000 },
      );

      record('check3a-launch-auto-reload', true, {
        buildA: iwerBuildId,
        reloadedUrl: page.url(),
      });

      // (b) Immersive XR: swap version.json -> Build C -> no auto-reload, updateNoticeId set, explicit reload ends XR & navigates
      await page.getByTestId('enter-mr').click();
      await page.waitForFunction(
        () =>
          window.__TABLE_WAR__?.sessionManager.presenting === true &&
          window.__TABLE_WAR__?.sessionManager.activeMode === 'mr',
        undefined,
        { timeout: 15_000 },
      );

      await page.evaluate(() => {
        window.__TABLE_WAR__?.sessionManager.session?.addEventListener('end', () => {
          sessionStorage.setItem('tw-xr-ended-before-reload', '1');
        });
      });

      writeFileSync(
        join(copyDir, 'version.json'),
        JSON.stringify({ id: BUILD_C_ID, contentHash: 'c'.repeat(64) }),
        'utf8',
      );

      await page.waitForFunction(
        (expectedId) => window.__TABLE_WAR__?.updateNoticeId === expectedId,
        BUILD_C_ID,
        { timeout: 10_000 },
      );

      // Wait >1 poll interval and verify page did NOT auto-reload while presenting.
      await page.waitForTimeout(1500);
      const xrHoldState = await page.evaluate(() => ({
        href: location.href,
        presenting: Boolean(window.__TABLE_WAR__?.sessionManager.presenting),
        updateNoticeId: window.__TABLE_WAR__?.updateNoticeId ?? null,
      }));
      assert.equal(xrHoldState.presenting, true, 'XR session stays active without auto-reload');
      assert.equal(xrHoldState.updateNoticeId, BUILD_C_ID);
      assert.equal(new URL(xrHoldState.href).searchParams.get('v'), BUILD_B_ID);

      await Promise.all([
        page.waitForURL((url) => url.searchParams.get('v') === BUILD_C_ID, { timeout: 15_000 }),
        page.evaluate(() => {
          void window.__TABLE_WAR__?.triggerXrReload();
        }),
      ]);

      await page.waitForFunction(() => Boolean(window.__TABLE_WAR__), undefined, {
        timeout: 15_000,
      });
      const afterXrReload = await page.evaluate(() => ({
        href: location.href,
        presenting: Boolean(window.__TABLE_WAR__?.sessionManager.presenting),
        phase: window.__TABLE_WAR__?.phase ?? null,
        sessionEndedFlag: sessionStorage.getItem('tw-xr-ended-before-reload'),
      }));

      record(
        'check3b-xr-no-auto-reload-and-explicit-reload',
        !afterXrReload.presenting &&
          afterXrReload.phase === 'launch' &&
          afterXrReload.sessionEndedFlag === '1' &&
          new URL(afterXrReload.href).searchParams.get('v') === BUILD_C_ID,
        afterXrReload,
      );
    } finally {
      await context.close();
    }

    await server.close();
    server = null;
  }

  // =========================================================================
  // Check 4 — Full `webxr.md` PWA Offline Gate (Persistent Profile on production `dist/`)
  // =========================================================================
  {
    server = await startStaticServer(distProdDir, targetPort);
    console.log(`Check 4 serving production dist at ${server.baseUrl}`);

    const profileDir = mkdtempSync(join(tmpdir(), 'table-war-pwa-profile-'));
    tempDirs.push(profileDir);

    const persistentContext = await chromium.launchPersistentContext(profileDir, {
      ...getGpuLaunchOptions({ headless: !opts.headed }),
      serviceWorkers: 'allow',
      viewport: { width: 1440, height: 900 },
    });

    const offlineConsoleErrors: string[] = [];
    const offlinePageErrors: string[] = [];
    let recordingOfflineReload = false;
    let runningVersionProbe = false;

    try {
      const page = persistentContext.pages()[0] ?? (await persistentContext.newPage());
      attachErrorListeners(
        page,
        consoleErrors,
        pageErrors,
        failedResponses,
        () => runningVersionProbe,
      );

      const prodUrl = `${server.baseUrl}/`;
      await page.goto(prodUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.__TABLE_WAR__), undefined, {
        timeout: 15_000,
      });

      // Wait for active Service Worker controller.
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
        timeout: 15_000,
      });

      const cacheSnapshot = await page.evaluate(async () => {
        const keys = await caches.keys();
        const entries: Record<string, string[]> = {};
        for (const key of keys) {
          const cache = await caches.open(key);
          const requests = await cache.keys();
          entries[key] = requests.map((r) => new URL(r.url).pathname);
        }
        return { keys, entries };
      });

      const expectedCacheName = `table-war-xr-${prodBuildId}`;
      const cachedPaths = cacheSnapshot.entries[expectedCacheName] ?? [];
      const hasForbiddenCacheEntries = cachedPaths.some(
        (p) => p.endsWith('/version.json') || p.endsWith('/sw.js'),
      );
      const hasRequiredAssets =
        cachedPaths.some((p) => p.endsWith('/index.html')) &&
        cachedPaths.some((p) => p.endsWith('/manifest.webmanifest')) &&
        cachedPaths.some((p) => p.endsWith('/icons/icon-192.png')) &&
        cachedPaths.some((p) => p.endsWith('/icons/icon-512.png')) &&
        cachedPaths.some((p) => p.endsWith('/icons/icon-maskable-512.png')) &&
        cachedPaths.some((p) => p.endsWith('/fonts/NotoSans-Regular.ttf'));

      record(
        'check4-sw-cache-storage',
        cacheSnapshot.keys.length === 1 &&
          cacheSnapshot.keys[0] === expectedCacheName &&
          !hasForbiddenCacheEntries &&
          hasRequiredAssets,
        {
          expectedCacheName,
          keys: cacheSnapshot.keys,
          cachedCount: cachedPaths.length,
          hasForbiddenCacheEntries,
          hasRequiredAssets,
        },
      );

      // CDP PWA Installability & Manifest checks
      const cdp = await persistentContext.newCDPSession(page);
      const installability = (await cdp.send('Page.getInstallabilityErrors')) as {
        installabilityErrors: unknown[];
      };
      const manifestCheck = (await cdp.send('Page.getAppManifest')) as {
        errors: unknown[];
        data?: string;
      };
      record(
        'check4-cdp-installability',
        installability.installabilityErrors.length === 0 && manifestCheck.errors.length === 0,
        {
          installabilityErrors: installability.installabilityErrors,
          manifestErrors: manifestCheck.errors,
        },
      );

      // Clear HTTP cache, stop server, go offline, and reload completely offline.
      await cdp.send('Network.clearBrowserCache');
      await server.close();
      server = null;
      await cdp.send('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });

      recordingOfflineReload = true;
      page.on('console', (msg) => {
        if (recordingOfflineReload && msg.type() === 'error') {
          offlineConsoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        if (recordingOfflineReload) {
          offlinePageErrors.push(String(err));
        }
      });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.__TABLE_WAR__), undefined, {
        timeout: 15_000,
      });
      recordingOfflineReload = false;

      const offlineShell = {
        enterMrVisible: await page.getByTestId('enter-mr').isVisible(),
        enterVrVisible: await page.getByTestId('enter-vr').isVisible(),
        settingsVisible: await page.getByTestId('toggle-settings').isVisible(),
        buildText: await page.getByTestId('build-version').textContent(),
        controllerActive: await page.evaluate(() => navigator.serviceWorker.controller !== null),
        onLine: await page.evaluate(() => navigator.onLine),
      };

      record(
        'check4-offline-relaunch',
        offlineShell.enterMrVisible &&
          offlineShell.enterVrVisible &&
          offlineShell.settingsVisible &&
          offlineShell.controllerActive &&
          offlineShell.onLine === false &&
          Boolean(prodBuildId && offlineShell.buildText?.includes(prodBuildId)) &&
          offlineConsoleErrors.length === 0 &&
          offlinePageErrors.length === 0,
        {
          ...offlineShell,
          offlineConsoleErrors: [...offlineConsoleErrors],
          offlinePageErrors: [...offlinePageErrors],
        },
      );

      // Assert zero console/page errors accumulated prior to the intentional offline fetch probe.
      assert.equal(
        consoleErrors.length,
        0,
        `Unexpected console errors: ${consoleErrors.join('; ')}`,
      );
      assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

      // Verify `version.json` fetch rejects cleanly offline (never served from cache).
      runningVersionProbe = true;
      const versionRejectProbe = await page.evaluate(async () => {
        try {
          const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
          return { rejected: false, status: res.status };
        } catch (err) {
          return { rejected: true, error: err instanceof Error ? err.message : String(err) };
        }
      });
      runningVersionProbe = false;
      record(
        'check4-offline-version-fetch-rejects',
        versionRejectProbe.rejected,
        versionRejectProbe,
      );

      // Negative control: fresh context with serviceWorkers: 'block' against stopped server MUST fail!
      const blockedContext = await browser.newContext({
        serviceWorkers: 'block',
        viewport: { width: 1440, height: 900 },
      });
      try {
        const blockedPage = await blockedContext.newPage();
        let navigationFailed = false;
        let navigationError = '';
        try {
          await blockedPage.goto(prodUrl, { waitUntil: 'domcontentloaded', timeout: 5_000 });
        } catch (err) {
          navigationFailed = true;
          navigationError = err instanceof Error ? err.message : String(err);
        }
        record('check4-negative-control-sw-blocked', navigationFailed, {
          navigationFailed,
          navigationError,
        });
      } finally {
        await blockedContext.close();
      }
    } finally {
      await persistentContext.close();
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
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
}

const passed = fatalError === null && checks.length > 0 && checks.every((c) => c.pass);
const report = {
  evidenceClass: 'emulator-evidence',
  disclaimer:
    'IWER Quest 3 emulator evidence only. IWER renders stereo into the page canvas and does not apply hardware fixed foveation, compositor framebuffer scaling, or Quest Browser Library installation. Physical Quest 3 headset acceptance remains separate.',
  timestamp: new Date().toISOString(),
  iwerBuildId,
  prodBuildId,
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
