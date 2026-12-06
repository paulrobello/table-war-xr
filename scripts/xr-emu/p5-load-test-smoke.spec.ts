#!/usr/bin/env bun
/**
 * P5-T1 Emulated-XR Load-Test Sanity Sweep (`make xr-emu`):
 *
 * Launches `dist-iwer` with `?perf&loadtest=tier_mid&warmup=0.5&duration=2`, enters
 * IWER `immersive-vr`, waits for the 2-second `tier_mid` sweep to emit synchronized
 * markers into `PerfRecorder` and finish, and verifies `summarizeLoadTestTrace()`
 * parses a valid `tier_mid` summary with zero console, page, or HTTP errors.
 */
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Browser, chromium, type Page } from 'playwright';
import { assertRealGpu, type GpuInfo, getGpuLaunchOptions, probeGpu } from '../../e2e/gpu-args.ts';
import { formatLoadTestSummaryTable, summarizeLoadTestTrace } from '../../src/perf/load-test.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

const { values: opts } = parseArgs({
  options: {
    dist: { type: 'string', default: join(root, 'dist-iwer') },
    out: { type: 'string', default: join(root, 'output/xr-emu/p5') },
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
  '.ktx2': 'image/ktx2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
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
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
    res.end(readFileSync(filePath));
  });

  return listenOnPreferredOrFreePort(server, preferredPort).then((port) => {
    let closed = false;
    return {
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      close: () =>
        closed
          ? Promise.resolve()
          : new Promise<void>((done) => {
              closed = true;
              server.close(() => done());
            }),
    };
  });
}

const outDir = resolve(opts.out);
mkdirSync(outDir, { recursive: true });

const distDir = resolve(opts.dist);
assert.ok(existsSync(join(distDir, 'index.html')), `Missing dist-iwer build at ${distDir}`);

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const failedResponses: string[] = [];

function attachErrorListeners(page: Page): void {
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().endsWith('/favicon.ico')) {
      failedResponses.push(`${res.status()} ${res.url()}`);
    }
  });
}

let browser: Browser | null = null;
let server: StaticServerHandle | null = null;
let gpu: GpuInfo | null = null;

try {
  const preferredPort = Number.parseInt(opts.port, 10) || 4275;
  server = await startStaticServer(distDir, preferredPort);
  browser = await chromium.launch(getGpuLaunchOptions({ headless: !opts.headed }));

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  attachErrorListeners(page);

  await page.goto(`${server.baseUrl}/?perf&loadtest=tier_mid&warmup=0.5&duration=2`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(
    () => Boolean(window.__TABLE_WAR__?.perfRecorder && window.__TABLE_WAR_IWER_API__),
    undefined,
    { timeout: 15_000 },
  );

  gpu = assertRealGpu(await probeGpu(page));

  // Enter IWER immersive-vr so the XR frame loop drives the load-test runner.
  await page.getByTestId('enter-vr').click();
  await page.waitForFunction(
    () =>
      window.__TABLE_WAR__?.sessionManager?.presenting === true &&
      window.__TABLE_WAR__?.sessionManager?.activeMode === 'vr',
    undefined,
    { timeout: 10_000 },
  );

  // Wait for the 0.5 s warmup + 2.0 s tier_mid measurement sweep to complete.
  await page.waitForFunction(
    () => {
      const trace = window.__TABLE_WAR__?.perfRecorder?.snapshot();
      return Boolean(trace?.marks.some((m) => m.label === 'loadtest:complete'));
    },
    undefined,
    { timeout: 15_000 },
  );

  const trace = await page.evaluate(() => {
    const exporter = window.__TABLE_WAR__?.perfRecorder;
    if (!exporter) throw new Error('Missing perfRecorder on window.__TABLE_WAR__');
    return exporter.snapshot();
  });

  const summaries = summarizeLoadTestTrace(trace);
  assert.equal(summaries.length, 1, `Expected 1 tier_mid summary, got ${summaries.length}`);
  const summary = summaries[0];
  assert.ok(summary, 'Missing tier_mid summary');
  assert.equal(summary.stepId, 'tier_mid');
  assert.equal(summary.workload.enemies, 20);
  assert.equal(summary.workload.ragdolls, 8);
  assert.ok(
    summary.completeSeconds >= 1,
    `Expected >= 1 complete measurement second, got ${summary.completeSeconds}`,
  );
  assert.ok(
    summary.meanFps !== null && summary.meanFps > 0,
    `Expected positive meanFps, got ${String(summary.meanFps)}`,
  );

  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  assert.equal(failedResponses.length, 0, `HTTP errors: ${failedResponses.join('; ')}`);

  const markdown = formatLoadTestSummaryTable(summaries);
  writeFileSync(
    join(outDir, 'p5-load-test-smoke.json'),
    `${JSON.stringify({ gpu, summaries, consoleErrors, pageErrors, failedResponses }, null, 2)}\n`,
  );
  writeFileSync(join(outDir, 'p5-load-test-smoke.md'), `${markdown}\n`);

  console.log(
    `[p5-load-test-smoke] PASS on ${gpu.renderer}: tier_mid (${summary.completeSeconds}s, meanFps=${summary.meanFps.toFixed(1)}, drawCalls=${summary.maxDrawCalls})`,
  );
  await context.close();
} finally {
  if (browser) await browser.close();
  if (server) await server.close();
}
