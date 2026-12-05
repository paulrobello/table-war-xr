import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPrecacheList,
  computeContentHash,
  currentBuildId,
  normalizeBuildId,
  REQUIRED_OFFLINE_ASSETS,
  renderServiceWorker,
  sourceFingerprint,
} from '../scripts/build-version.ts';
import {
  createPwaInstallController,
  QUEST_LIBRARY_INSTRUCTIONS,
  registerServiceWorker,
} from '../src/ui/pwa-install.ts';
import {
  buildReloadUrl,
  createUpdateController,
  createVersionWatcher,
  isValidBuildId,
  resolvePollIntervalMs,
  type UpdateController,
  type VersionWatcher,
  type VersionWatcherOptions,
} from '../src/ui/version-check.ts';

const A = 'aaaaaaaaaaaa';
const B = 'bbbbbbbbbbbb';
const C = 'cccccccccccc';

type FakeFetch = ReturnType<typeof vi.fn<typeof fetch>>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('version watcher', () => {
  let target: EventTarget;
  let doc: EventTarget;
  let online: boolean;
  let changes: Array<string | null>;
  let watcher: VersionWatcher | undefined;
  let fetchFn: FakeFetch;

  const make = (extra: Partial<VersionWatcherOptions> = {}): VersionWatcher => {
    watcher = createVersionWatcher({
      currentBuildId: A,
      onChange: (id) => changes.push(id),
      fetch: fetchFn,
      isOnline: () => online,
      isVisible: () => true,
      eventTarget: target,
      documentTarget: doc,
      search: '',
      ...extra,
    });
    return watcher;
  };

  const respond = (id: unknown): void => {
    fetchFn.mockImplementation(async () => jsonResponse({ id }));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    target = new EventTarget();
    doc = new EventTarget();
    online = true;
    changes = [];
    fetchFn = vi.fn<typeof fetch>();
    respond(A);
  });

  afterEach(() => {
    watcher?.dispose();
    watcher = undefined;
    vi.useRealTimers();
  });

  it('stays silent when the manifest id matches the running build', async () => {
    make().start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(changes).toEqual([]);
  });

  it('reports a newer id once without adopting it as baseline', async () => {
    respond(B);
    const w = make();
    w.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toEqual([B]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(changes).toEqual([B]);
    expect(w.noticeId).toBe(B);

    respond(C);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(changes).toEqual([B, C]);
  });

  it('sends a cache-bypassing request with AbortSignal', async () => {
    make().start();
    await vi.advanceTimersByTimeAsync(0);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('version.json?t=1000000');
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('fails silently on offline rejected fetch and malformed responses while preserving existing notice', async () => {
    respond(B);
    make().start();
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toEqual([B]);

    fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));
    await vi.advanceTimersByTimeAsync(30_000);
    fetchFn.mockImplementation(async () => jsonResponse({ id: A }, 500));
    await vi.advanceTimersByTimeAsync(30_000);
    fetchFn.mockImplementation(async () => new Response('<html>oops', { status: 200 }));
    await vi.advanceTimersByTimeAsync(30_000);
    for (const bad of [null, 42, 'zzzzzz', 'DEADBEEF', 'abc', '', 'a'.repeat(65), { x: 1 }]) {
      fetchFn.mockImplementation(async () => jsonResponse(bad));
      await vi.advanceTimersByTimeAsync(30_000);
    }

    expect(fetchFn).toHaveBeenCalledTimes(12);
    expect(changes).toEqual([B]);
    expect(watcher?.noticeId).toBe(B);
  });

  it('skips polling while offline and resumes when online', async () => {
    online = false;
    make().start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchFn).not.toHaveBeenCalled();

    online = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('clears the existing notice on rollback to current build ID', async () => {
    respond(B);
    make().start();
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toEqual([B]);

    respond(A);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(changes).toEqual([B, null]);
    expect(watcher?.noticeId).toBeNull();

    respond(B);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(changes).toEqual([B, null, B]);
  });

  it('guards against overlapping concurrent check() calls while a request is in flight', async () => {
    let release: (() => void) | undefined;
    fetchFn.mockImplementation(
      () =>
        new Promise<Response>((resolveResponse) => {
          release = () => resolveResponse(jsonResponse({ id: B }));
        }),
    );

    const w = make({ intervalMs: 1_000 });
    w.start();
    await vi.advanceTimersByTimeAsync(0);
    const p1 = w.check();
    const p2 = w.check();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    release?.();
    await Promise.all([p1, p2]);
    expect(changes).toEqual([B]);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('aborts a hung fetch or hung body read after 5 s', async () => {
    let signal: AbortSignal | null | undefined;
    fetchFn.mockImplementation(async (_url, init) => {
      signal = init?.signal;
      return {
        ok: true,
        status: 200,
        json: () => new Promise(() => undefined),
      } as unknown as Response;
    });

    make().start();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);

    respond(B);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(changes).toEqual([B]);
  });

  it('throttles focus, visibilitychange, and online checks to 15 s', async () => {
    make().start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    target.dispatchEvent(new Event('focus'));
    doc.dispatchEvent(new Event('visibilitychange'));
    target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(15_000);
    target.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('honours ?version-poll= and clamps to minimum 1 s', async () => {
    expect(resolvePollIntervalMs('')).toBe(30_000);
    expect(resolvePollIntervalMs('?version-poll=5')).toBe(5_000);
    expect(resolvePollIntervalMs('?version-poll=0')).toBe(1_000);
    expect(resolvePollIntervalMs('?version-poll=-3')).toBe(1_000);
    expect(resolvePollIntervalMs('?version-poll=abc')).toBe(30_000);

    make({ search: '?version-poll=0' }).start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each([['dev'], [undefined], [null], [''], ['not-hex']])(
    'disables polling in dev/invalid build mode (%s)',
    async (id) => {
      const w = make({ currentBuildId: id });
      w.start();
      target.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(60_000);
      await w.check();
      expect(w.enabled).toBe(false);
      expect(fetchFn).not.toHaveBeenCalled();
    },
  );

  it('dispose aborts active request and stops timers', async () => {
    let signal: AbortSignal | null | undefined;
    fetchFn.mockImplementation((_url, init) => {
      signal = init?.signal;
      return new Promise<Response>(() => undefined);
    });
    const w = make();
    w.start();
    await vi.advanceTimersByTimeAsync(0);
    w.dispose();
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    target.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('validates build IDs strictly', () => {
    expect(isValidBuildId('deadbeef0123')).toBe(true);
    for (const bad of ['DEADBEEF', 'abc12', 'g'.repeat(12), 'a'.repeat(65), null, 'dev']) {
      expect(isValidBuildId(bad)).toBe(false);
    }
  });
});

describe('update controller', () => {
  let controller: UpdateController | undefined;
  let fetchFn: FakeFetch;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchFn = vi.fn<typeof fetch>();
  });

  afterEach(() => {
    controller?.dispose();
    controller = undefined;
    vi.useRealTimers();
  });

  it('keeps page idle when manifest matches current build ID', async () => {
    fetchFn.mockImplementation(async () => jsonResponse({ id: A }));
    const updateServiceWorker = vi.fn(async () => undefined);
    const reload = vi.fn();
    const onNoticeChange = vi.fn();

    controller = createUpdateController({
      currentBuildId: A,
      isPresenting: () => false,
      updateServiceWorker,
      reload,
      onNoticeChange,
      fetch: fetchFn,
      search: '',
    });
    await controller.check();

    expect(updateServiceWorker).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(onNoticeChange).not.toHaveBeenCalled();
    expect(controller.pendingId).toBeNull();
  });

  it('auto-reloads on launch page after non-fatal SW update with ?v=<newId>', async () => {
    fetchFn.mockImplementation(async () => jsonResponse({ id: B }));
    const updateServiceWorker = vi.fn(async () => {
      throw new Error('SW update failed transiently');
    });
    const reload = vi.fn();
    const onNoticeChange = vi.fn();

    controller = createUpdateController({
      currentBuildId: A,
      isPresenting: () => false,
      updateServiceWorker,
      reload,
      getHref: () => 'https://table-war-xr.pardev.net/?perf=1#lobby',
      onNoticeChange,
      fetch: fetchFn,
      search: '',
    });
    await controller.check();

    expect(updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith(`https://table-war-xr.pardev.net/?perf=1&v=${B}#lobby`);
    expect(onNoticeChange).not.toHaveBeenCalled();
  });

  it('never auto-reloads in immersive XR; notifies HUD and awaits endSession + flushStorage + SW update on triggerXrReload()', async () => {
    fetchFn.mockImplementation(async () => jsonResponse({ id: B }));
    const order: string[] = [];
    let finishEnd: (() => void) | undefined;
    const endSession = vi.fn(
      () =>
        new Promise<void>((resolveEnd) => {
          order.push('endSession:start');
          finishEnd = () => {
            order.push('endSession:done');
            resolveEnd();
          };
        }),
    );
    const flushStorage = vi.fn(async () => {
      order.push('flushStorage');
    });
    const updateServiceWorker = vi.fn(async () => {
      order.push('updateServiceWorker');
    });
    const reload = vi.fn((url: string) => {
      order.push(`reload:${url}`);
    });
    const onNoticeChange = vi.fn();

    controller = createUpdateController({
      currentBuildId: A,
      isPresenting: () => true,
      endSession,
      flushStorage,
      updateServiceWorker,
      reload,
      getHref: () => 'https://table-war-xr.pardev.net/?mode=ar#keep',
      onNoticeChange,
      fetch: fetchFn,
      search: '',
    });

    await controller.check();
    expect(reload).not.toHaveBeenCalled();
    expect(onNoticeChange).toHaveBeenCalledWith(B);
    expect(controller.pendingId).toBe(B);

    const reloadPromise = controller.triggerXrReload();
    await Promise.resolve();
    expect(endSession).toHaveBeenCalledTimes(1);
    expect(flushStorage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    finishEnd?.();
    const ok = await reloadPromise;
    expect(ok).toBe(true);
    expect(order).toEqual([
      'endSession:start',
      'endSession:done',
      'flushStorage',
      'updateServiceWorker',
      `reload:https://table-war-xr.pardev.net/?mode=ar&v=${B}#keep`,
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('enforces the 10 s timeout guard on endSession() and keeps the page without navigating', async () => {
    fetchFn.mockImplementation(async () => jsonResponse({ id: B }));
    const endSession = vi.fn(() => new Promise<void>(() => undefined));
    const flushStorage = vi.fn();
    const reload = vi.fn();
    const onError = vi.fn();

    controller = createUpdateController({
      currentBuildId: A,
      isPresenting: () => true,
      endSession,
      flushStorage,
      reload,
      onError,
      fetch: fetchFn,
      search: '',
    });

    await controller.check();
    const reloadPromise = controller.triggerXrReload();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(reload).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    const ok = await reloadPromise;
    expect(ok).toBe(false);
    expect(flushStorage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(controller.lastError?.message).toMatch(/Timed out after 10000 ms/);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('clears the XR HUD notice when the server rolls back to the current build ID', async () => {
    let served = B;
    fetchFn.mockImplementation(async () => jsonResponse({ id: served }));
    const onNoticeChange = vi.fn();

    controller = createUpdateController({
      currentBuildId: A,
      isPresenting: () => true,
      onNoticeChange,
      fetch: fetchFn,
      search: '',
    });

    await controller.check();
    expect(onNoticeChange).toHaveBeenLastCalledWith(B);

    served = A;
    await controller.check();
    expect(onNoticeChange).toHaveBeenLastCalledWith(null);
    expect(controller.pendingId).toBeNull();
  });

  it('preserves query params and fragment in buildReloadUrl', () => {
    expect(buildReloadUrl('https://table-war-xr.pardev.net/?perf=1&v=old#wave', B)).toBe(
      `https://table-war-xr.pardev.net/?perf=1&v=${B}#wave`,
    );
    expect(buildReloadUrl('/play/#hash', B)).toBe(`/play/?v=${B}#hash`);
  });
});

describe('build-version & service worker generation', () => {
  const repoRoot = resolve(import.meta.dirname, '..');
  let tempRoot: string;

  const writeTemp = (relPath: string, content: string): void => {
    mkdirSync(join(tempRoot, relPath, '..'), { recursive: true });
    writeFileSync(join(tempRoot, relPath), content);
  };

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'table-war-version-'));
    writeTemp('package.json', JSON.stringify({ version: '0.1.0' }));
    writeTemp('index.html', '<html><head></head><body></body></html>');
    writeTemp('src/main.ts', 'export const x = 1;');
    writeTemp('public/asset.bin', 'one');
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it('computes deterministic build IDs and honors TABLE_WAR_BUILD_ID override', () => {
    const base = sourceFingerprint(tempRoot);
    expect(sourceFingerprint(tempRoot)).toBe(base);
    writeTemp('public/asset.bin', 'two');
    expect(sourceFingerprint(tempRoot)).not.toBe(base);
    expect(isValidBuildId(currentBuildId(tempRoot))).toBe(true);

    vi.stubEnv('TABLE_WAR_BUILD_ID', 'ABCDEF123456');
    expect(currentBuildId(tempRoot)).toBe('abcdef123456');
    vi.stubEnv('TABLE_WAR_BUILD_ID', 'not-hex!');
    expect(() => currentBuildId(tempRoot)).toThrow(/hex/);
    expect(normalizeBuildId(' 0123abcd ')).toBe('0123abcd');
  });

  it('computes deterministic contentHash across bundle, version, and public files', () => {
    const bundle = { 'assets/main.js': { type: 'chunk', code: 'console.log(1);' } };
    const hash1 = computeContentHash(bundle, '0.1.0', join(tempRoot, 'public'));
    expect(computeContentHash(bundle, '0.1.0', join(tempRoot, 'public'))).toBe(hash1);
    expect(
      computeContentHash(
        { 'assets/main.js': { type: 'chunk', code: 'console.log(2);' } },
        '0.1.0',
        join(tempRoot, 'public'),
      ),
    ).not.toBe(hash1);
  });

  it('excludes version.json, sw.js, .map, and .DS_Store from precache and enforces required offline assets', () => {
    const valid = [
      ...REQUIRED_OFFLINE_ASSETS,
      'assets/main-123.js',
      'assets/main-123.js.map',
      'version.json',
      'sw.js',
      '.DS_Store',
      'fonts/.DS_Store',
    ];
    const list = buildPrecacheList(valid);
    expect(list).toContain('./index.html');
    expect(list).toContain('./assets/main-123.js');
    expect(list).not.toContain('./version.json');
    expect(list).not.toContain('./sw.js');
    expect(list).not.toContain('./assets/main-123.js.map');
    expect(list).not.toContain('./.DS_Store');
    expect(list).not.toContain('./fonts/.DS_Store');

    const missingHand = REQUIRED_OFFLINE_ASSETS.filter(
      (asset) => asset !== 'assets/xr-hands/left.glb',
    );
    expect(() => buildPrecacheList(missingHand)).toThrow('assets/xr-hands/left.glb');
  });

  it('renders sw-template.js with embedded BUILD_ID, precache list, and soft offline handling', async () => {
    const template = readFileSync(join(repoRoot, 'scripts', 'sw-template.js'), 'utf8');
    const precache = buildPrecacheList([...REQUIRED_OFFLINE_ASSETS, 'assets/main.js']);
    const rendered = renderServiceWorker(A, precache, template);

    expect(rendered).toContain(`const BUILD_ID = '${A}';`);
    expect(rendered).toContain('`table-war-xr-$' + '{BUILD_ID}`');
    expect(rendered).toContain(`const PRECACHE_URLS = ${JSON.stringify(precache)};`);
    expect(rendered).not.toContain('__BUILD_ID__');
    expect(rendered).not.toContain('__PRECACHE_URLS__');
    expect(() => new Function(rendered)).not.toThrow();

    // Execute generated SW handlers to confirm cache naming, version.json/sw.js bypass, and offline miss safety.
    const listeners: Record<string, (event: unknown) => void> = {};
    const openedCaches: string[] = [];
    const scope = 'https://table-war-xr.pardev.net/';
    const selfMock = {
      registration: { scope },
      location: { href: `${scope}sw.js` },
      skipWaiting: vi.fn(async () => undefined),
      clients: { claim: vi.fn(async () => undefined) },
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners[type] = listener;
      },
    };
    const cachesMock = {
      open: async (name: string) => {
        openedCaches.push(name);
        return {
          addAll: async () => undefined,
          match: async () => undefined,
        };
      },
      keys: async () => [],
      delete: async () => true,
    };
    const fetchMock = vi.fn(async () => {
      throw new TypeError('offline');
    });

    new Function('self', 'caches', 'fetch', rendered)(selfMock, cachesMock, fetchMock);

    let installDone: Promise<void> | undefined;
    listeners.install?.({
      waitUntil: (promise: Promise<void>) => {
        installDone = promise;
      },
    });
    await installDone;
    expect(openedCaches).toContain(`table-war-xr-${A}`);

    let versionHandled = false;
    listeners.fetch?.({
      request: new Request(`${scope}version.json?t=123`),
      respondWith: () => {
        versionHandled = true;
      },
    });
    expect(versionHandled).toBe(false);

    let swHandled = false;
    listeners.fetch?.({
      request: new Request(`${scope}sw.js`),
      respondWith: () => {
        swHandled = true;
      },
    });
    expect(swHandled).toBe(false);

    let assetReply: Promise<Response> | undefined;
    listeners.fetch?.({
      request: new Request(`${scope}assets/missing.js`),
      respondWith: (responsePromise: Promise<Response>) => {
        assetReply = responsePromise;
      },
    });
    const assetResponse = await assetReply;
    expect(assetResponse?.type).toBe('error');
  });
});

describe('pwa-install helpers', () => {
  it('registers ./sw.js only in production builds', async () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration);
    expect(await registerServiceWorker({ isProd: false, serviceWorker: { register } })).toBeNull();
    expect(register).not.toHaveBeenCalled();

    const reg = await registerServiceWorker({ isProd: true, serviceWorker: { register } });
    expect(reg).not.toBeNull();
    expect(register).toHaveBeenCalledWith('./sw.js');
  });

  it('tracks beforeinstallprompt, standalone mode, and Quest Library instructions', async () => {
    const target = new EventTarget();
    const standaloneTarget = new EventTarget();
    let standalone = false;
    const matchMedia = (query: string) =>
      ({
        get matches() {
          return query.includes('standalone') ? standalone : false;
        },
        media: query,
        addEventListener: (type: string, listener: EventListener) => {
          if (query.includes('standalone')) standaloneTarget.addEventListener(type, listener);
        },
        removeEventListener: (type: string, listener: EventListener) => {
          if (query.includes('standalone')) standaloneTarget.removeEventListener(type, listener);
        },
      }) as unknown as MediaQueryList;

    const controller = createPwaInstallController({ target, matchMedia });
    const updates: Array<{ canPrompt: boolean; standalone: boolean }> = [];
    const unsubscribe = controller.subscribe((state) =>
      updates.push({ canPrompt: state.canPromptInstall, standalone: state.isStandalone }),
    );

    expect(controller.canPromptInstall).toBe(false);
    expect(controller.isStandalone).toBe(false);
    expect(controller.questLibraryInstructions).toBe(QUEST_LIBRARY_INSTRUCTIONS);
    expect(await controller.promptInstall()).toBe('unavailable');

    const promptEvent = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: vi.fn(async () => ({ outcome: 'accepted' as const })),
    });
    target.dispatchEvent(promptEvent);
    expect(promptEvent.defaultPrevented).toBe(true);
    expect(controller.canPromptInstall).toBe(true);
    expect(await controller.promptInstall()).toBe('accepted');
    expect(controller.canPromptInstall).toBe(false);
    expect(updates).toEqual([
      { canPrompt: true, standalone: false },
      { canPrompt: false, standalone: false },
      { canPrompt: false, standalone: false },
    ]);

    standalone = true;
    standaloneTarget.dispatchEvent(new Event('change'));
    expect(controller.isStandalone).toBe(true);
    expect(updates).toHaveLength(4);
    expect(updates[3]).toEqual({ canPrompt: false, standalone: true });

    unsubscribe();
    controller.dispose();
  });
});
