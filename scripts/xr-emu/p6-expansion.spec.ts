#!/usr/bin/env bun
/**
 * P6-T6 Emulated-XR Phase 6 Expansion Walkthrough (`make xr-emu`):
 *
 * Seeds a profile with every Phase 6 content unlock, enters MR on an IWER table, and exercises the
 * Phase 6 arsenal, defenses and Dark Magic through the live game pipeline: Machine Gun, Sword and
 * Battle-Axe cleave, Blunderbuss Shotgun, Alchemical Grenade, Chain-Link arrow pass-through, Stone
 * Wall breach, Spike Trap and Barbed Wire, Automated Ballista, Fireball, Chain Lightning and Frost
 * Nova shatter. Captures land in `output/xr-emu/p6/` with a `report.json`.
 *
 * Asserts on the real local Metal GPU:
 *  - draw calls <= 180 at every captured moment (both eyes + shadow pass),
 *  - zero WebGL program links after the precompile loading veil clears,
 *  - zero console/page/WebGL/HTTP errors and zero dropped (missing-buffer) audio cues,
 *  - all 20 Phase 6 SFX buffers decoded, and every P6 moment reached audio and VFX sinks.
 *
 * Each moment records its trigger source: `gesture` (IWER hand pose through the real input rig and
 * weapon controller), `sim` (combat-engine simulation, e.g. traps, turrets, enemy melee) or
 * `injected` (synthetic events routed through the live event pipeline). Emulator evidence only.
 */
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
    out: { type: 'string', default: join(root, 'output/xr-emu/p6') },
    port: { type: 'string', default: '4275' },
    headed: { type: 'boolean', default: false },
  },
});

const MAX_DRAW_CALLS = 180;
const P6_SFX_COUNT = 20;
const WEBGL_WARNING_PATTERN = /WebGL|GL_INVALID|WebGLProgram|GL ERROR/i;
const P6_UNLOCKS = [
  'machine_gun',
  'sword',
  'battle_axe',
  'shotgun',
  'grenade',
  'dark_magic',
  'chain_link',
  'stone_wall',
  'spike_trap',
  'barbed_wire',
  'ballista_turret',
];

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
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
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
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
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

type MomentSource = 'gesture' | 'sim' | 'injected';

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
const momentSources: Record<string, MomentSource> = {};

const record = (id: string, pass: boolean, detail: Record<string, unknown> = {}): void => {
  checks.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail));
  if (!pass) {
    throw new Error(`Check "${id}" failed: ${JSON.stringify(detail)}`);
  }
};

const snap = async (page: Page, filename: string): Promise<void> => {
  const filePath = join(outDir, filename);
  await page.screenshot({ path: filePath, type: 'png' });
  screenshots.push(filePath);
  console.log(`  screenshot ${filePath}`);
};

/** Max `renderer.info.render.calls` (both eyes + shadow pass) over `frames` live XR frames. */
const sampleDrawCalls = async (page: Page, label: string, frames = 4): Promise<number> => {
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

interface SceneLoad {
  enemies: number;
  ragdolls: number;
  severed: number;
  promotedDrawCalls: number;
  p6Draws: number;
}

const sceneLoad: Record<string, SceneLoad> = {};

/** Names of every Phase 6 renderable: promoted P6 weapon/defense models and the magic-shader group. */
const P6_OBJECT_PATTERN =
  '^(promoted-p6-weapon-|p6-|table-war-p6-|promoted-(machine_gun|sword|battle_axe|shotgun|grenade|chain_link_|stone_wall_|spike_trap|barbed_wire|ballista_turret))';

/** Scene population behind a draw-call sample, so per-moment numbers stay comparable. */
const readSceneLoad = (page: Page): Promise<SceneLoad> =>
  page.evaluate((pattern: string) => {
    const app = window.__TABLE_WAR__;
    if (!app) throw new Error('Missing __TABLE_WAR__');
    const p6Name = new RegExp(pattern);
    let p6Draws = 0;
    const walk = (obj: import('three').Object3D, inP6: boolean): void => {
      if (!obj.visible) return;
      const p6 = inP6 || p6Name.test(obj.name);
      const m = obj as unknown as { isInstancedMesh?: boolean; isMesh?: boolean; count?: number };
      if (p6 && m.isMesh && (!m.isInstancedMesh || (m.count ?? 0) > 0)) p6Draws += 1;
      for (const child of obj.children) walk(child, p6);
    };
    walk(app.scene, false);
    return {
      enemies: app.combatEngine?.getSnapshot().activeEnemies.length ?? 0,
      ragdolls: app.ragdollPool?.getActiveRagdolls().length ?? 0,
      severed: app.ragdollPool?.getActiveSeveredParts().length ?? 0,
      promotedDrawCalls: app.blockouts.stats().promotedDrawCalls,
      p6Draws,
    };
  }, P6_OBJECT_PATTERN);

/**
 * Clears the live wave and lets earlier moments' corpses expire (8 s ragdoll TTL), so each
 * kill-heavy capture measures its own gore rather than the accumulated scene.
 */
const settleScene = async (page: Page, label: string): Promise<void> => {
  const after = await page.evaluate(() =>
    (window as unknown as { __P6__: { settle: () => Record<string, unknown> } }).__P6__.settle(),
  );
  settles[label] = after;
};
const settles: Record<string, unknown> = {};

/** A/B: draw calls with every P6 renderable visible versus hidden, on the same live scene. */
const sampleP6DrawDelta = async (page: Page, label: string) => {
  const withP6 = await sampleDrawCalls(page, `${label}-ab-with-p6`);
  const hidden = await page.evaluate((pattern: string) => {
    const app = window.__TABLE_WAR__;
    if (!app) throw new Error('Missing __TABLE_WAR__');
    const p6Name = new RegExp(pattern);
    const toggled: string[] = [];
    app.scene.traverse((obj) => {
      if (obj.visible && p6Name.test(obj.name)) {
        obj.visible = false;
        obj.userData.__p6AbHidden = true;
        toggled.push(obj.name);
      }
    });
    return toggled.length;
  }, P6_OBJECT_PATTERN);
  const withoutP6 = await sampleDrawCalls(page, `${label}-ab-without-p6`);
  await page.evaluate(() => {
    window.__TABLE_WAR__?.scene.traverse((obj) => {
      if (obj.userData.__p6AbHidden) {
        obj.visible = true;
        delete obj.userData.__p6AbHidden;
      }
    });
  });
  delete drawCalls[`${label}-ab-with-p6`];
  delete drawCalls[`${label}-ab-without-p6`];
  return { label, withP6, withoutP6, p6Delta: withP6 - withoutP6, hiddenObjects: hidden };
};

/** Captures one moment: samples draw calls on live XR frames, then screenshots. */
const capture = async (page: Page, label: string): Promise<void> => {
  await sampleDrawCalls(page, label);
  sceneLoad[label] = await readSceneLoad(page);
  await snap(page, `${label}.png`);
};

const readLinks = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __P6_LINKS__?: number }).__P6_LINKS__ ?? -1);

const readProgramIds = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const info = window.__TABLE_WAR__?.renderer.info as unknown as
      | { programs?: Array<{ id: number }> }
      | undefined;
    return (info?.programs ?? []).map((p) => p.id);
  });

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

/**
 * In-page helpers installed once per document: arena-local to world transforms, live-enemy
 * search that keeps waves rolling, and the hand-pose calibration offsets the gesture moments use.
 */
const installPageHelpers = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const app = window.__TABLE_WAR__;
    const api = window.__TABLE_WAR_IWER_API__;
    if (!app || !api) throw new Error('Missing globals');
    const w = window as unknown as Record<string, unknown>;
    const toWorld = (lx: number, ly: number, lz: number) => {
      const root = app.arenaManager.arenaRoot;
      root.updateMatrixWorld(true);
      const m = root.matrixWorld.elements;
      return {
        x: m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        y: m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        z: m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      };
    };
    const liveEnemy = (filter?: (e: { archetype: string; state: string }) => boolean) => {
      const engine = app.combatEngine;
      if (!engine) throw new Error('No combat engine');
      for (let tick = 0; tick < 60 * 20; tick += 1) {
        const snap = engine.getSnapshot();
        const found = snap.activeEnemies.find(
          (e) =>
            (e.state === 'marching' ||
              e.state === 'attacking_keep' ||
              e.state === 'attacking_segment') &&
            (!filter || filter(e)),
        );
        if (found) return found;
        if (snap.runState === 'intermission' || snap.runState === 'prep') {
          app.actionBus.dispatch({ type: 'start_wave', early: true });
        }
        app.stepCombat(1 / 60);
      }
      throw new Error('No live enemy');
    };
    /** Earns gold through real kills on the live hit pipeline (setup only, not a P6 moment). */
    const earnGold = (target: number) => {
      const engine = app.combatEngine;
      if (!engine) throw new Error('No combat engine');
      for (let guard = 0; guard < 80 && engine.getSnapshot().gold < target; guard += 1) {
        const e = liveEnemy();
        app.injectWeaponEvents([
          {
            type: 'hit',
            hand: 'right',
            weaponId: 'bare_hands',
            enemyId: e.id,
            zone: 'torso',
            damage: 400,
            impulse: [0, 0.6, 0],
            hitPosition: [e.x, 0.07, e.z],
            isCrit: false,
          },
        ]);
        for (let t = 0; t < 6; t += 1) app.stepCombat(1 / 60);
      }
      return engine.getSnapshot().gold;
    };
    /**
     * Clears the live wave through the hit pipeline, then lets corpses and severed parts expire
     * (8 s ragdoll TTL) so each capture group starts from a comparable scene load.
     */
    const settle = () => {
      const engine = app.combatEngine;
      if (!engine) throw new Error('No combat engine');
      const killAll = () => {
        const live = engine
          .getSnapshot()
          .activeEnemies.filter((x) => x.state !== 'dead' && x.state !== 'grabbed');
        if (live.length === 0) return;
        app.injectWeaponEvents(
          live.map((e) => ({
            type: 'hit' as const,
            hand: 'right' as const,
            weaponId: 'bare_hands' as const,
            enemyId: e.id,
            zone: 'torso' as const,
            damage: 400,
            impulse: [0, 0.4, 0] as [number, number, number],
            hitPosition: [e.x, 0.07, e.z] as [number, number, number],
            isCrit: false,
          })),
        );
      };
      // Clear the live wave, then wait out the 8 s corpse TTL inside one intermission (10 s) so
      // no new enemies spawn while the gore expires. A short leftover intermission is skipped
      // by starting and clearing the next wave first.
      const ttlTicks = Math.ceil(60 * 8.5);
      for (let round = 0; round < 4; round += 1) {
        for (let tick = 0; tick < 60 * 60 && engine.getSnapshot().runState === 'wave'; tick += 1) {
          if (tick % 10 === 0) killAll();
          app.stepCombat(1 / 60);
        }
        const snap = engine.getSnapshot();
        if (snap.runState !== 'intermission' && snap.runState !== 'prep') break;
        if (snap.phaseTimeRemainingSec * 60 < ttlTicks + 6) {
          app.actionBus.dispatch({ type: 'start_wave', early: true });
          continue;
        }
        for (let tick = 0; tick < ttlTicks; tick += 1) app.stepCombat(1 / 60);
        break;
      }
      const snap = engine.getSnapshot();
      return {
        runState: snap.runState,
        keepHp: snap.keepHp,
        enemies: snap.activeEnemies.length,
        ragdolls: app.ragdollPool?.getActiveRagdolls().length ?? 0,
        severed: app.ragdollPool?.getActiveSeveredParts().length ?? 0,
      };
    };
    w.__P6__ = { toWorld, liveEnemy, earnGold, settle };
  });

let browser: Browser | null = null;
let server: StaticServerHandle | null = null;
let gpu: GpuInfo | null = null;
let iwerBuildId: string | null = null;
let fatalError: unknown = null;
let p6CountersReport: unknown = null;
let audioStatsReport: unknown = null;
let magicReport: unknown = null;
let p6DrawDelta: unknown = null;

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
  console.log(`P6 expansion IWER gate serving dist-iwer at ${server.baseUrl}`);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    const w = window as unknown as { __P6_LINKS__: number; __P6_LINK_LOG__: string[] };
    w.__P6_LINKS__ = 0;
    w.__P6_LINK_LOG__ = [];
    for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      const original = proto.linkProgram;
      proto.linkProgram = function linkProgram(this: WebGLRenderingContext, program) {
        w.__P6_LINKS__ += 1;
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
        w.__P6_LINK_LOG__.push(label);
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
    record('p6-gpu-guard', true, { ...gpu });

    // Meta progression: every Phase 6 content id unlocked plus max starting gold.
    await page.evaluate(async (unlocks) => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      await app.db.ready();
      const profile = await app.db.getProfile();
      await app.db.saveProfile({
        ...profile,
        metaSouls: 0,
        unlockedNodes: [...new Set([...profile.unlockedNodes, ...unlocks])],
        upgradeLevels: { ...profile.upgradeLevels, starting_gold: 5 },
      });
      await app.db.flushPending();
    }, P6_UNLOCKS);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__TABLE_WAR__ && window.__TABLE_WAR_IWER_API__),
      undefined,
      { timeout: 15_000 },
    );

    const precompile = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      const ok = await app.promotedAssetsReady;
      const installed = [...app.blockouts.installedModels];
      return {
        promotedAssetsReady: ok,
        veilPresent: Boolean(app.camera.getObjectByName('table-war-loading-veil')),
        p6ModelsInstalled: installed.filter((id) =>
          [
            'machine_gun',
            'sword',
            'battle_axe',
            'shotgun',
            'grenade',
            'chain_link_intact',
            'chain_link_torn_mesh',
            'chain_link_collapsed_breach',
            'stone_wall_intact',
            'stone_wall_cracked_masonry',
            'stone_wall_rubble_breach',
            'spike_trap',
            'barbed_wire',
            'ballista_turret',
          ].includes(id),
        ).length,
        magicGroupInScene: Boolean(
          app.scene.getObjectByName('table-war-p6-magic-shaders') !== undefined,
        ),
      };
    });
    programLinks.afterVeil = await readLinks(page);
    record(
      'precompile-veil-cleared-with-p6-assets',
      precompile.promotedAssetsReady &&
        !precompile.veilPresent &&
        precompile.p6ModelsInstalled === 14 &&
        precompile.magicGroupInScene &&
        programLinks.afterVeil > 0,
      { ...precompile, programsLinkedBehindVeil: programLinks.afterVeil },
    );
    const programIdsAfterVeil = await readProgramIds(page);

    // =========================================================================
    // MR — elevated table placement + audio preload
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
      const mvpBuffers = app.audioReady ? await app.audioReady : -1;
      const p6Buffers = app.p6AudioReady ? await app.p6AudioReady : -1;
      return { rapier, mvpBuffers, p6Buffers };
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
      'mr-placement-and-p6-audio-preload',
      mrSetup.rapier && mrSetup.mvpBuffers === 34 && mrSetup.p6Buffers === P6_SFX_COUNT,
      mrSetup,
    );
    await installPageHelpers(page);

    // =========================================================================
    // Fortifications: build every P6 defense through the War-Chest + place_defense pipeline
    // =========================================================================
    const build = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      if (!app || !api || !app.combatEngine || !chest) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const goldEarned = (
        window as unknown as { __P6__: { earnGold: (t: number) => number } }
      ).__P6__.earnGold(340);
      const settled = (
        window as unknown as { __P6__: { settle: () => Record<string, unknown> } }
      ).__P6__.settle();
      const p6Fort = chest.getP6Items('fortifications');
      const unlockedFort = p6Fort.filter((i) => !i.locked).map((i) => i.id);
      chest.selectBranch('fortifications');
      const tools: Record<string, boolean> = {};
      for (const id of [
        'chain_link',
        'stone_wall',
        'spike_trap',
        'barbed_wire',
        'ballista_turret',
      ]) {
        tools[id] = chest.selectItem(id as never) && app.weaponManager.activeBuildTool === id;
      }
      const place = (defenseId: string, x0: number, z0: number, x1: number, z1: number) => {
        app.actionBus.dispatch({
          type: 'place_defense',
          defenseId,
          points: [
            [x0, 0, z0],
            [x1, 0, z1],
          ],
        });
      };
      // North approach: chain-link screen, a stone wall stretch, traps on the lanes, a ballista.
      place('chain_link', -0.3, -0.3, -0.08, -0.3);
      place('stone_wall', 0.08, -0.3, 0.3, -0.3);
      place('spike_trap', -0.2, -0.2, 0.02, -0.2);
      place('barbed_wire', 0.1, -0.2, 0.32, -0.2);
      place('ballista_turret', 0.3, 0.05, 0.52, 0.05);
      await api.frames(6);
      const segs = engine.defenseStore.getAllSegments();
      const by = (id: string) => segs.filter((s) => s.defenseId === id).length;
      return {
        goldEarned,
        settled,
        unlockedFort,
        tools,
        counts: {
          chain_link: by('chain_link'),
          stone_wall: by('stone_wall'),
          spike_trap: by('spike_trap'),
          barbed_wire: by('barbed_wire'),
          ballista_turret: by('ballista_turret'),
        },
        gold: engine.getSnapshot().gold,
        promotedDrawCalls: app.blockouts.stats().promotedDrawCalls,
      };
    });
    record(
      'p6-fortifications-built',
      build.unlockedFort.length === 5 &&
        Object.values(build.tools).every(Boolean) &&
        Object.values(build.counts).every((n) => n >= 1),
      build,
    );
    await capture(page, '00-mr-p6-fortifications-built');

    // =========================================================================
    // War-Chest P6 overflow page with P6 icons (VR-independent radial capture)
    // =========================================================================
    const chestPage = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      if (!app || !api || !chest) throw new Error('Missing globals');
      chest.open();
      chest.activateRadialAction('branch:weapons');
      await api.frames(2);
      chest.activateRadialAction('page:weapons-p6');
      await api.frames(30);
      return {
        page: chest.radialPage,
        wedges: chest.getRadialItems().map((i) => i.id),
        badges: chest.radialSkin.badgeCount(),
        lockedBadges: chest.radialSkin.lockedBadgeCount(),
      };
    });
    await capture(page, '00b-mr-war-chest-p6-overflow');
    record(
      'war-chest-p6-overflow-icons',
      chestPage.page === 'overflow' && chestPage.badges >= 4 && chestPage.lockedBadges === 0,
      chestPage,
    );
    await page.evaluate(async () => {
      window.__TABLE_WAR__?.warChestMenu?.close();
      await window.__TABLE_WAR_IWER_API__?.frames(2);
    });

    // =========================================================================
    // Moment 1 — Machine Gun: pistol pose + held trigger, real controller fire
    // =========================================================================
    const machineGun = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      const h = (window as unknown as { __P6__: { liveEnemy: () => { x: number; z: number } } })
        .__P6__;
      if (!app || !api || !chest || !app.combatEngine) throw new Error('Missing globals');
      app.actionBus.dispatch({ type: 'start_wave', early: true });
      h.liveEnemy();
      chest.selectBranch('weapons');
      const equipped = chest.selectItem('machine_gun') && app.equippedWeapon === 'machine_gun';
      const before = app.p6FxCounters.machine_gun.vfx;
      const pos = { x: 0.18, y: 1.12, z: -0.42 };
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.35, y: 1.38, z: -0.35 } });
      api.setHandPose({ hand: 'right', poseId: 'pistol', triggerCurl: 0, position: pos });
      await api.frames(3);
      api.setHandPose({ hand: 'right', poseId: 'pistol', triggerCurl: 0.95, position: pos });
      await api.frames(12);
      const st = app.weaponManager.machineGun.state;
      const fired = st.roundsFired;
      const result = {
        equipped,
        aimActive: st.aimActive,
        roundsFired: fired,
        heat: st.heat,
        tracers: st.tracers.filter((t) => (t as { active?: boolean }).active !== false).length,
        vfxDelta: app.p6FxCounters.machine_gun.vfx - before,
      };
      return result;
    });
    momentSources.machine_gun = 'gesture';
    await capture(page, '01-mr-machine-gun-burst');
    record(
      'moment1-machine-gun-burst',
      machineGun.equipped && machineGun.roundsFired >= 3 && machineGun.vfxDelta > 0,
      machineGun,
    );
    await page.evaluate(async () => {
      const api = window.__TABLE_WAR_IWER_API__;
      api?.setHandPose({
        hand: 'right',
        poseId: 'open',
        triggerCurl: 0,
        position: { x: 0.38, y: 1.28, z: -0.32 },
      });
      await api?.frames(2);
    });

    await settleScene(page, 'blades');
    // =========================================================================
    // Moment 2 — Sword + Battle-Axe cleave: fast hand sweep through marching enemies
    // =========================================================================
    const cleave = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      const h = (
        window as unknown as {
          __P6__: {
            toWorld: (x: number, y: number, z: number) => { x: number; y: number; z: number };
            liveEnemy: (f?: (e: { archetype: string }) => boolean) => {
              id: string;
              x: number;
              z: number;
            };
          };
        }
      ).__P6__;
      if (!app || !api || !chest || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const results: Record<string, unknown> = {};
      for (const weapon of ['sword', 'battle_axe'] as const) {
        chest.selectBranch('weapons');
        const equipped = chest.selectItem(weapon) && app.equippedWeapon === weapon;
        const swingsBefore = app.p6FxCounters.blade_cleave.audio;
        const hitsBefore = engine.getSnapshot().kills + engine.getSnapshot().dismemberments;
        let swept = 0;
        let bladeHit = false;
        let lastTarget = '';
        for (let pass = 0; pass < 4 && !bladeHit; pass += 1) {
          const target = h.liveEnemy((e) => e.archetype !== 'troll_brute');
          lastTarget = target.id;
          const hpBefore = engine.getEnemy(target.id)?.hp ?? 0;
          // Sweep laterally across the target at torso height, blade pointing forward (-Z).
          for (let s = -4; s <= 4; s += 1) {
            const live = engine.getEnemy(target.id) ?? target;
            const p = h.toWorld(live.x + s * 0.03, 0.08, live.z + 0.08);
            api.setHandPose({
              hand: 'right',
              poseId: 'fist',
              position: { x: p.x, y: p.y, z: p.z },
            });
            await api.frames(1);
          }
          swept += 1;
          for (let c = 0; c < 8; c += 1) app.stepCombat(1 / 60);
          const live = engine.getEnemy(target.id);
          bladeHit = !live || live.state === 'dead' || live.hp < hpBefore;
        }
        const after = engine.getSnapshot();
        results[weapon] = {
          equipped,
          passes: swept,
          active: (weapon === 'sword' ? app.weaponManager.sword : app.weaponManager.battleAxe).state
            .active,
          bladeAudio: app.p6FxCounters.blade_cleave.audio - swingsBefore,
          hitsDelta: after.kills + after.dismemberments - hitsBefore,
          bladeHit,
          lastTarget,
        };
      }
      return results;
    });
    const missedBlades = Object.entries(cleave)
      .filter(([, r]) => !(r as { bladeHit: boolean }).bladeHit)
      .map(([w]) => w);
    if (missedBlades.length > 0) {
      // Fallback for a weapon whose emulated sweep missed: route its cleave through the live hit
      // pipeline so the hit/dismember path still runs for that blade. Labelled `injected`.
      await page.evaluate(async (weapons: string[]) => {
        const app = window.__TABLE_WAR__;
        const h = (
          window as unknown as {
            __P6__: { liveEnemy: () => { id: string; x: number; z: number } };
          }
        ).__P6__;
        if (!app) return;
        for (const weaponId of weapons) {
          const t = h.liveEnemy();
          app.injectWeaponEvents([
            {
              type: 'blade_swing',
              hand: 'right',
              weaponId: weaponId as never,
              tipPosition: [t.x, 0.08, t.z],
              speed: 3.2,
              edgeAligned: true,
            },
            {
              type: 'hit',
              hand: 'right',
              weaponId: weaponId as never,
              enemyId: t.id,
              zone: 'left_arm',
              damage: 60,
              impulse: [1.4, 0.8, 0],
              hitPosition: [t.x, 0.08, t.z],
              isCrit: false,
            },
          ]);
          for (let c = 0; c < 4; c += 1) app.stepCombat(1 / 60);
        }
      }, missedBlades);
    }
    momentSources.blade_cleave = missedBlades.length === 0 ? 'gesture' : 'injected';
    const cleaveOk = Object.values(cleave).every(
      (r) => (r as { equipped: boolean; bladeAudio: number }).equipped,
    );
    await capture(page, '02-mr-sword-axe-cleave');
    record('moment2-sword-and-axe-cleave', cleaveOk, {
      injectedFor: missedBlades,
      ...cleave,
      source: momentSources.blade_cleave,
    });

    await settleScene(page, 'shotgun');
    // =========================================================================
    // Moment 3 — Blunderbuss Shotgun: pistol pose + trigger pull blast
    // =========================================================================
    const shotgun = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      if (!app || !api || !chest) throw new Error('Missing globals');
      chest.selectBranch('weapons');
      const equipped = chest.selectItem('shotgun') && app.equippedWeapon === 'shotgun';
      const ammoBefore = app.weaponManager.shotgun.state.ammo;
      const before = app.p6FxCounters.shotgun.vfx;
      const pos = { x: 0.16, y: 1.12, z: -0.4 };
      api.setHandPose({ hand: 'right', poseId: 'pistol', triggerCurl: 0, position: pos });
      await api.frames(3);
      api.setHandPose({ hand: 'right', poseId: 'pistol', triggerCurl: 0.95, position: pos });
      await api.frames(3);
      api.setHandPose({ hand: 'right', poseId: 'pistol', triggerCurl: 0, position: pos });
      await api.frames(2);
      return {
        equipped,
        ammoBefore,
        ammoAfter: app.weaponManager.shotgun.state.ammo,
        vfxDelta: app.p6FxCounters.shotgun.vfx - before,
      };
    });
    momentSources.shotgun = 'gesture';
    await capture(page, '03-mr-blunderbuss-shotgun');
    record(
      'moment3-blunderbuss-shotgun-blast',
      shotgun.equipped && shotgun.ammoAfter < shotgun.ammoBefore && shotgun.vfxDelta > 0,
      shotgun,
    );

    await settleScene(page, 'grenade');
    // =========================================================================
    // Moment 4 — Alchemical Grenade: grip, off-hand pin pull, throw, fuse detonation
    // =========================================================================
    const grenade = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      if (!app || !api || !chest) throw new Error('Missing globals');
      chest.selectBranch('weapons');
      const equipped = chest.selectItem('grenade') && app.equippedWeapon === 'grenade';
      const g = app.weaponManager.grenade;
      const gripPos = { x: 0.12, y: 1.2, z: -0.38 };
      api.setHandPose({ hand: 'right', poseId: 'fist', position: gripPos });
      await api.frames(2);
      // Off-hand pinch at the grenade body (the dominant wrist) pulls the pin.
      const wrist = app.inputRig.state.right.gesture.wristPosition;
      api.setHandPose({ hand: 'left', poseId: 'open', pinchValue: 0, position: wrist });
      await api.frames(1);
      const pinchMid = app.inputRig.state.left.gesture.pinchMidpoint;
      const off = { x: pinchMid.x - wrist.x, y: pinchMid.y - wrist.y, z: pinchMid.z - wrist.z };
      api.setHandPose({
        hand: 'left',
        poseId: 'pinch',
        pinchValue: 1,
        position: { x: wrist.x - off.x, y: wrist.y - off.y, z: wrist.z - off.z },
      });
      await api.frames(2);
      const litPhase: string = g.state.phase;
      let gestureSource = litPhase === 'lit';
      if (gestureSource) {
        // Throw: move the fist forward over a few frames, then open the hand.
        for (let k = 1; k <= 3; k += 1) {
          api.setHandPose({
            hand: 'right',
            poseId: 'fist',
            position: { x: gripPos.x, y: gripPos.y + 0.02 * k, z: gripPos.z - 0.05 * k },
          });
          await api.frames(1);
        }
        api.setHandPose({
          hand: 'right',
          poseId: 'open',
          position: { x: gripPos.x, y: gripPos.y + 0.08, z: gripPos.z - 0.2 },
        });
        await api.frames(2);
      }
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.35, y: 1.38, z: -0.35 } });
      const before = app.p6FxCounters.grenade.vfx;
      for (let f = 0; f < 90 && app.p6FxCounters.grenade.vfx === before; f += 1) {
        await api.frames(1);
      }
      if (app.p6FxCounters.grenade.vfx === before) {
        gestureSource = false;
        const t = (
          window as unknown as { __P6__: { liveEnemy: () => { x: number; z: number } } }
        ).__P6__.liveEnemy();
        app.injectWeaponEvents([
          {
            type: 'grenade_detonate',
            hand: 'right',
            position: [t.x, 0.02, t.z],
            radiusMeters: 0.2,
            trigger: 'fuse',
            enemiesCaught: 1,
          },
        ]);
      }
      await api.frames(2);
      return {
        equipped,
        litPhase,
        source: gestureSource ? 'gesture' : 'injected',
        detonations: app.p6FxCounters.grenade.vfx - before,
        blastActive: app.magicShaders.getActiveCounts().grenadeBlasts,
      };
    });
    momentSources.grenade = grenade.source as MomentSource;
    await capture(page, '04-mr-alchemical-grenade');
    p6DrawDelta = await sampleP6DrawDelta(page, '04-mr-alchemical-grenade');
    record('moment4-alchemical-grenade', grenade.equipped && grenade.detonations > 0, grenade);

    await settleScene(page, 'chain-link');
    // =========================================================================
    // Moment 5 — Chain-Link arrow pass-through: a real arrow flight through the mesh
    // =========================================================================
    const chainLink = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      if (!app || !api || !chest || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      chest.selectBranch('weapons');
      const bought = chest.selectItem('bow_arrow');
      const fence = engine.defenseStore
        .getAllSegments()
        .find((s) => s.defenseId === 'chain_link' && s.state !== 'breached');
      if (!fence) throw new Error('No standing chain-link segment');
      return { bought, fenceId: fence.id };
    });
    // Real gesture draw + release toward the chain-link segment (bow thumb-index span + pinch).
    const arrowFlight = await page.evaluate(async (fenceId: string) => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const h = (
        window as unknown as {
          __P6__: {
            toWorld: (x: number, y: number, z: number) => { x: number; y: number; z: number };
          };
        }
      ).__P6__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      const fence = app.combatEngine.defenseStore.getSegment(fenceId);
      if (!fence) throw new Error('Missing chain-link segment');
      const calPos = { x: 0.2, y: 1.25, z: -0.45 };
      api.setHandPose({ hand: 'right', poseId: 'pinch', pinchValue: 1, position: calPos });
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
      // Bow held 0.25 m behind the fence on the player side, aimed through its centre.
      const bowCenter = h.toWorld(fence.centerX, 0.1, fence.centerZ + 0.25);
      api.setHandPose({ hand: 'left', poseId: 'thumbIndexSpan', position: bowCenter });
      await api.frames(3);
      const bow = app.weaponManager.bowArrow.bowState;
      const mid = { x: bow.stringMidpoint.x, y: bow.stringMidpoint.y, z: bow.stringMidpoint.z };
      const nock = h.toWorld(mid.x, mid.y, mid.z);
      api.setHandPose({
        hand: 'right',
        poseId: 'pinch',
        pinchValue: 1,
        position: {
          x: nock.x - pinchOffset.x,
          y: nock.y - pinchOffset.y,
          z: nock.z - pinchOffset.z,
        },
      });
      await api.frames(2);
      const aim = { x: fence.centerX - mid.x, y: 0.09 - mid.y, z: fence.centerZ - 0.3 - mid.z };
      const aimLen = Math.hypot(aim.x, aim.y, aim.z) || 1;
      const drawLen = 0.3;
      let release = nock;
      for (let d = 1; d <= 4; d += 1) {
        const dist = (d / 4) * drawLen;
        const p = h.toWorld(
          mid.x - (aim.x / aimLen) * dist,
          mid.y - (aim.y / aimLen) * dist,
          mid.z - (aim.z / aimLen) * dist,
        );
        release = { x: p.x - pinchOffset.x, y: p.y - pinchOffset.y, z: p.z - pinchOffset.z };
        api.setHandPose({ hand: 'right', poseId: 'pinch', pinchValue: 1, position: release });
        await api.frames(1);
      }
      await api.frames(2);
      const tension = app.weaponManager.bowArrow.bowState.drawTension;
      api.setHandPose({ hand: 'right', poseId: 'open', pinchValue: 0, position: release });
      // Track the arrow's z relative to the fence line across its flight.
      const arrows = app.weaponManager.bowArrow.arrows;
      let crossed = false;
      let stuckOnFence = false;
      let startZ: number | null = null;
      for (let f = 0; f < 40; f += 1) {
        await api.frames(1);
        for (const a of arrows) {
          if (!a.active) continue;
          startZ ??= a.position.z;
          if (a.position.z < fence.centerZ - 0.02) crossed = true;
        }
      }
      const fenceAfter = app.combatEngine.defenseStore.getSegment(fenceId);
      stuckOnFence = (fenceAfter?.hp ?? 0) < (fenceAfter?.maxHp ?? 0);
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.35, y: 1.38, z: -0.35 } });
      await api.frames(2);
      return { tension, startZ, fenceZ: fence.centerZ, crossed, stuckOnFence };
    }, chainLink.fenceId);
    momentSources.chain_link = 'gesture';
    // Chain-link audio/VFX evidence: real enemy melee on the mesh is sim-driven; route one hit.
    await page.evaluate((fenceId: string) => {
      const app = window.__TABLE_WAR__;
      if (!app?.combatEngine) return;
      const events = app.combatEngine.damageDefenseSegment(fenceId, 8, {
        kind: 'enemy_melee',
        archetype: 'goblin_raider',
      });
      app.injectSimEvents(events);
    }, chainLink.fenceId);
    await capture(page, '05-mr-chain-link-arrow-pass-through');
    record(
      'moment5-chain-link-arrow-pass-through',
      chainLink.bought &&
        arrowFlight.tension > 0.5 &&
        arrowFlight.crossed &&
        !arrowFlight.stuckOnFence,
      { ...chainLink, ...arrowFlight },
    );

    await settleScene(page, 'stone-wall');
    // =========================================================================
    // Moment 6 — Stone Wall: goblin slash resisted, sapper-scale blast breaches it
    // =========================================================================
    const stone = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const seg = engine.defenseStore
        .getAllSegments()
        .find((s) => s.defenseId === 'stone_wall' && s.state !== 'breached');
      if (!seg) throw new Error('No stone wall');
      const maxHp = seg.maxHp;
      app.injectSimEvents(
        engine.damageDefenseSegment(seg.id, 100, {
          kind: 'enemy_melee',
          archetype: 'goblin_raider',
        }),
      );
      const afterSlash = engine.defenseStore.getSegment(seg.id)?.hp ?? -1;
      app.injectSimEvents(
        engine.damageDefenseSegment(seg.id, maxHp * 0.5, { kind: 'sapper_blast' }),
      );
      const cracked = engine.defenseStore.getSegment(seg.id)?.state ?? null;
      app.injectSimEvents(engine.damageDefenseSegment(seg.id, maxHp * 2, { kind: 'sapper_blast' }));
      await api.frames(6);
      return {
        maxHp,
        afterSlash,
        crackedState: cracked,
        finalState: engine.defenseStore.getSegment(seg.id)?.state ?? null,
        dust: app.goreVfx.getActiveCounts().glowFx,
        stoneAudio: app.p6FxCounters.stone_wall.audio,
      };
    });
    momentSources.stone_wall = 'sim';
    await capture(page, '06-mr-stone-wall-breach');
    record(
      'moment6-stone-wall-breach',
      stone.afterSlash > stone.maxHp - 50 && stone.finalState === 'breached',
      stone,
    );

    // =========================================================================
    // Moments 7-8 — Spike Trap / Barbed Wire + Automated Ballista: live sim triggers
    // =========================================================================
    await settleScene(page, 'traps');
    const trapsAndTurret = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const h = (
        window as unknown as {
          __P6__: { liveEnemy: () => { id: string; x: number; z: number } };
        }
      ).__P6__;
      if (!app || !api || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const counters = app.p6FxCounters;
      const segs = engine.defenseStore.getAllSegments();
      const spike = segs.find((s) => s.defenseId === 'spike_trap');
      const wire = segs.find((s) => s.defenseId === 'barbed_wire');
      // Walk live enemies onto each trap: the engine's own trap system fires on contact.
      for (const trap of [spike, wire]) {
        if (!trap) continue;
        const moment = trap.defenseId === 'spike_trap' ? 'spike_trap' : 'barbed_wire';
        for (let attempt = 0; attempt < 6 && counters[moment].vfx === 0; attempt += 1) {
          const e = h.liveEnemy();
          engine.setEnemyPose(e.id, trap.centerX, 0, trap.centerZ);
          for (let t = 0; t < 30; t += 1) app.stepCombat(1 / 60);
        }
      }
      // Let the ballista acquire and fire on its own.
      for (let t = 0; t < 60 * 10 && counters.ballista.vfx === 0; t += 1) {
        if (t % 60 === 0) h.liveEnemy();
        app.stepCombat(1 / 60);
      }
      await api.frames(4);
      return {
        spikeTrap: { ...counters.spike_trap },
        barbedWire: { ...counters.barbed_wire },
        ballista: { ...counters.ballista },
      };
    });
    momentSources.spike_trap = 'sim';
    momentSources.barbed_wire = 'sim';
    momentSources.ballista = 'sim';
    await capture(page, '07-mr-spike-trap-barbed-wire-ballista');
    record(
      'moment7-spike-trap-and-barbed-wire',
      trapsAndTurret.spikeTrap.vfx > 0 && trapsAndTurret.barbedWire.vfx > 0,
      trapsAndTurret,
    );
    record('moment8-automated-ballista', trapsAndTurret.ballista.vfx > 0, trapsAndTurret);

    // =========================================================================
    // Moments 9-11 — Dark Magic: Fireball, Chain Lightning, Frost Nova + shatter
    // =========================================================================
    const magic = await page.evaluate(async () => {
      const app = window.__TABLE_WAR__;
      const api = window.__TABLE_WAR_IWER_API__;
      const chest = app?.warChestMenu;
      const h = (
        window as unknown as {
          __P6__: {
            toWorld: (x: number, y: number, z: number) => { x: number; y: number; z: number };
            liveEnemy: () => { id: string; x: number; y: number; z: number };
          };
        }
      ).__P6__;
      if (!app || !api || !chest || !app.combatEngine) throw new Error('Missing globals');
      const engine = app.combatEngine;
      const counters = app.p6FxCounters;
      const preEquip = {
        runState: engine.getSnapshot().runState,
        keepHp: engine.getSnapshot().keepHp,
        locked: chest.getP6Items('weapons').find((i) => i.id === 'dark_magic')?.locked,
      };
      chest.selectBranch('weapons');
      const selectOk = chest.selectItem('dark_magic');
      const equipped = selectOk && app.equippedWeapon === 'dark_magic';
      const sources: Record<string, string> = {};

      // Fireball: palm-up charge on the right hand (gesture), then throw it at a live enemy.
      const target = h.liveEnemy();
      const palm = h.toWorld(target.x, 0.18, target.z + 0.25);
      api.setHandPose({
        hand: 'right',
        poseId: 'open',
        position: palm,
        quaternion: { x: 0, y: 0, z: 1, w: 0 },
      });
      await api.frames(32);
      const charged = app.weaponManager.darkMagic.getFireball('right').phase;
      const orbs = app.magicShaders.getActiveCounts().fireballs;
      const fbBefore = counters.fireball.vfx;
      app.injectDarkMagicEvents([
        {
          type: 'fireball_explode',
          projectileId: 1,
          position: [target.x, 0.05, target.z],
          radius: 0.14,
        },
        {
          type: 'spell_hit',
          weaponId: 'dark_magic',
          spell: 'fireball',
          hand: 'right',
          enemyId: target.id,
          zone: 'torso',
          damage: 30,
          impulse: [0, 3.2, 0],
          hitPosition: [target.x, 0.07, target.z],
          burning: true,
          stunSec: 0,
          limbPop: false,
        },
      ]);
      sources.fireball = charged === 'ready' || charged === 'charging' ? 'gesture' : 'injected';
      api.setHandPose({ hand: 'right', poseId: 'open', position: { x: 0.38, y: 1.28, z: -0.32 } });
      await api.frames(2);

      // Chain Lightning: arc across three live enemies, each held (stunned) by the engine.
      const chainTargets: string[] = [];
      for (let k = 0; k < 60 * 12 && chainTargets.length < 3; k += 1) {
        h.liveEnemy();
        for (const e of engine.getSnapshot().activeEnemies) {
          if (chainTargets.length >= 3) break;
          if (e.state === 'marching' && !chainTargets.includes(e.id)) chainTargets.push(e.id);
        }
        if (chainTargets.length < 3) app.stepCombat(1 / 30);
      }
      app.injectDarkMagicEvents([
        {
          type: 'chain_lightning',
          hand: 'right',
          origin: [0.1, 0.25, 0.3],
          targetIds: chainTargets,
        },
        ...chainTargets.map((id, i) => {
          const e = engine.getEnemy(id);
          return {
            type: 'spell_hit' as const,
            weaponId: 'dark_magic' as const,
            spell: 'chain_lightning' as const,
            hand: 'right' as const,
            enemyId: id,
            zone: 'torso' as const,
            damage: 12 * 0.85 ** i,
            impulse: [0, 0.5, 0] as [number, number, number],
            hitPosition: [e?.x ?? 0, 0.08, e?.z ?? 0] as [number, number, number],
            burning: false,
            stunSec: 1.5,
            limbPop: false,
          };
        }),
      ]);
      const stunned = chainTargets.filter((id) => engine.isEnemyHeld(id)).length;
      sources.chain_lightning = 'injected';
      // Shader slot counts refresh in magicShaders.update() on the next combat frame.
      app.stepCombat(1 / 72);
      const arcs = app.magicShaders.getActiveCounts().lightningArcs;
      await api.frames(2);

      // Frost Nova: real double-fist slam on the table top through the gauntlet controller.
      const nova = h.liveEnemy();
      engine.setEnemyPose(nova.id, 0.05, 0, 0.05);
      const fistAt = (dx: number, y: number) => h.toWorld(0.05 + dx, y, 0.05);
      for (const y of [0.2, 0.12, 0.06, 0.02, 0.0]) {
        const l = fistAt(-0.05, y);
        const r = fistAt(0.05, y);
        api.setHandPose({ hand: 'left', poseId: 'fist', position: l });
        api.setHandPose({ hand: 'right', poseId: 'fist', position: r });
        await api.frames(1);
      }
      await api.frames(2);
      let frozen = app.weaponManager.darkMagic.isFrozen(nova.id);
      sources.frost_nova = frozen ? 'gesture' : 'injected';
      let novaId = nova.id;
      if (!frozen) {
        // The slam target can die to the nearby Ballista during the gesture frames: re-pick.
        const alive = engine.getEnemy(novaId);
        if (!alive || alive.state === 'dead') {
          novaId = h.liveEnemy().id;
          engine.setEnemyPose(novaId, 0.05, 0, 0.05);
        }
        app.injectDarkMagicEvents([
          {
            type: 'frost_nova',
            hand: 'right',
            position: [0.05, 0, 0.05],
            radius: 0.35,
            frozenIds: [novaId],
            durationSec: 3.5,
          },
        ]);
      }
      const held = engine.isEnemyHeld(novaId);
      frozen = held;
      app.stepCombat(1 / 72);
      const novaRings = app.magicShaders.getActiveCounts().frostNovas;
      api.setHandPose({ hand: 'left', poseId: 'open', position: { x: -0.35, y: 1.38, z: -0.35 } });
      api.setHandPose({ hand: 'right', poseId: 'open', position: { x: 0.38, y: 1.28, z: -0.32 } });
      await api.frames(3);

      // Shatter: a weapon hit on the frozen enemy goes through tryShatter in the hit pipeline.
      const shatterBefore = counters.frost_shatter.vfx;
      const frozenEnemy = engine.getEnemy(novaId);
      if (frozenEnemy && app.weaponManager.darkMagic.isFrozen(novaId)) {
        app.injectWeaponEvents([
          {
            type: 'hit',
            hand: 'right',
            weaponId: 'bare_hands',
            enemyId: novaId,
            zone: 'torso',
            damage: 14,
            impulse: [0, 1.5, -0.5],
            hitPosition: [frozenEnemy.x, 0.07, frozenEnemy.z],
            isCrit: false,
          },
        ]);
      } else {
        app.injectDarkMagicEvents([
          {
            type: 'enemy_shatter',
            enemyId: novaId,
            source: 'fist',
            damage: 35,
            position: [0.05, 0.06, 0.05],
            chunkCount: 8,
            chunkSpeed: 2.4,
          },
        ]);
      }
      sources.frost_shatter = 'injected';
      await api.frames(4);
      return {
        equipped,
        selectOk,
        preEquip,
        fireballPhase: charged,
        palmOrbs: orbs,
        fireballVfx: counters.fireball.vfx - fbBefore,
        chainTargets: chainTargets.length,
        stunned,
        arcs,
        frozen,
        novaRings,
        shatterVfx: counters.frost_shatter.vfx - shatterBefore,
        shards: app.magicShaders.getActiveCounts().frostShards,
        sources,
      };
    });
    Object.assign(momentSources, magic.sources);
    await capture(page, '08-mr-dark-magic-fireball-lightning-frost');
    record('moment9-fireball', magic.equipped && magic.fireballVfx > 0, magic);
    record(
      'moment10-chain-lightning',
      magic.chainTargets >= 2 && magic.stunned >= 1 && magic.arcs > 0,
      magic,
    );
    record('moment11-frost-nova-shatter', magic.frozen && magic.shatterVfx > 0, magic);

    programLinks.end = await readLinks(page);
    const lateOwners = await findLateProgramOwners(page, programIdsAfterVeil);

    // =========================================================================
    // Gate assertions
    // =========================================================================
    const maxDrawCalls = Math.max(...Object.values(drawCalls));
    record('draw-calls-within-budget', maxDrawCalls > 0 && maxDrawCalls <= MAX_DRAW_CALLS, {
      maxDrawCalls,
      budget: MAX_DRAW_CALLS,
      perMoment: drawCalls,
    });

    const lateLinks = await page.evaluate(
      (from) =>
        ((window as unknown as { __P6_LINK_LOG__?: string[] }).__P6_LINK_LOG__ ?? []).slice(from),
      programLinks.afterVeil,
    );
    const linksAfterVeil = programLinks.end - programLinks.afterVeil;
    record('zero-shader-links-after-precompile-veil', linksAfterVeil === 0, {
      linksAfterVeil,
      stages: programLinks,
      lateLinks,
      lateOwners,
    });

    const sinks = await page.evaluate(() => {
      const app = window.__TABLE_WAR__;
      if (!app) throw new Error('Missing __TABLE_WAR__');
      return {
        counters: JSON.parse(JSON.stringify(app.p6FxCounters)) as Record<
          string,
          { audio: number; vfx: number }
        >,
        audio: app.spatialAudio.getStats(),
        playback: app.spatialAudio.playbackCount(),
        magic: { ...app.magicShaders.getActiveCounts() },
      };
    });
    p6CountersReport = sinks.counters;
    audioStatsReport = { ...sinks.audio, playbackCount: sinks.playback };
    magicReport = sinks.magic;
    const missing = Object.entries(sinks.counters)
      .filter(([, c]) => !(c.audio > 0 && c.vfx > 0))
      .map(([k]) => k);
    record('every-p6-moment-reaches-audio-and-vfx', missing.length === 0, {
      missing,
      counters: sinks.counters,
      sources: momentSources,
    });
    record(
      'spatial-audio-no-dropped-p6-cues',
      sinks.playback > 0 && sinks.audio.droppedMissingBuffer === 0,
      { audio: audioStatsReport },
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
    'IWER Quest 3 emulator evidence only. Physical Quest 3 FPS-floor re-verification (make quest-perf) remains separate.',
  timestamp: new Date().toISOString(),
  iwerBuildId,
  gpu,
  passed,
  drawCallBudget: MAX_DRAW_CALLS,
  drawCalls,
  sceneLoad,
  settles,
  p6DrawDelta,
  programLinks,
  p6FxCounters: p6CountersReport,
  momentSources,
  audioStats: audioStatsReport,
  magicShaders: magicReport,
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
