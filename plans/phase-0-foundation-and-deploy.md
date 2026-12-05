# Phase 0 — Foundation, PWA Shell, Perf Harness & Deploy Pipeline

> **PRD Reference:** [`PRD.md`](../PRD.md) §Phases (P0)  
> **Goal:** Establish a pinned, verifiable TypeScript + WebXR + Rapier3D repository with `@par/xr-workspace` asset staging, mandatory pre-commit/Gitleaks hygiene, a minimal Quest 3 Launch/Settings/PWA-Install HTML shell (no desktop gameplay mode), `?perf` 1-second monotonic frame recorder + `scripts/perf-quest.ts`, offline-capable build-fingerprinted PWA (`manifest.webmanifest` + `sw.js`) + live `version.json` Reload notice, local Metal-GPU Playwright + IWER emulated XR suite, GitHub Actions CI, and live GitHub Pages deployment at `https://table-war-xr.pardev.net/`.

---

## Pinned Dependency Baseline (Created in `P0-T1` — Do Not Drift)

| Package | Exact Version | Role |
| --- | --- | --- |
| `three` | `0.187.0` | WebGL2 + raw `WebXRManager` renderer (exact peer of `@par/xr-workspace` `0.4.1`) |
| `@par/xr-workspace` | `file:../mux-xr/packages/xr-workspace` | Shared XR session, hands, radial menu, room scan, depth occlusion, perf gauge, SDF labels (`toolkit-release.json` pinned to `paulrobello/mux-xr` SHA `f332d59ae9fa51b141c5c63bb95844ea18a49814`; bumped to `0.5.0` SHA in `P1-T4`) |
| `@dimforge/rapier3d-compat` | `0.21.0` | WASM rigid-body & joint physics for ragdolls, dismemberment, throwing, and projectiles |
| `troika-three-text` | `0.54.0` | Local-font SDF spatial text (`configureTextBuilder({ useWorker: false })`) |
| `bun` | `1.4.4` | Package manager & script runner (`packageManager: "bun@1.4.4"`) |
| `vite` | `8.3.5` | Dev server (`4274`), production bundler, preview (`4275`), `--mode iwer` isolated build |
| `typescript` | `7.0.2` | Strict typechecking (`tsc --noEmit`) |
| `@biomejs/biome` | `2.5.15` | Linting and formatting (`biome check --error-on-warnings .`) |
| `vitest` | `5.0.3` | Pure-TS & integration test runner |
| `happy-dom` | `21.0.4` | DOM test environment |
| `fake-indexeddb` | `6.2.8` | Deterministic IndexedDB persistence tests |
| `playwright` | `1.63.0` | Local Metal-GPU browser, PWA offline & IWER emulated XR verification |
| `iwer` | `2.8.0` | Meta Quest 3 WebXR runtime emulation (dev-only; excluded from production bundle) |
| `@types/three` | `0.187.0` | Three.js types |
| `@types/webxr` | `0.5.24` | WebXR + Hand Tracking + Plane/Mesh/Depth/Anchor types |
| `@types/node` | `26.6.4` | Tooling & script types |

**Reserved Ports (`~/.claude/used_ports.md`):** `4274` (Vite dev + Quest USB/LAN preview) and `4275` (Vite production preview + isolated Playwright/IWER verification).

---

## Tasks & Parallel Waves

### Wave 1 (Independent Bootstrap)

#### `P0-T1`: Repo Scaffold, Pinned Toolchain, Makefile & Pre-Commit Gate
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** None
- **Files to Create:**
  - `package.json`, `tsconfig.json` (strict, `noUncheckedIndexedAccess: true`), `biome.json`, `vite.config.ts`, `vitest.config.ts`
  - `toolkit-release.json` (`{"repo":"paulrobello/mux-xr","sha":"f332d59ae9fa51b141c5c63bb95844ea18a49814","packageVersion":"0.4.1"}`)
  - `CLAUDE.md` (mirroring `tower-defense-xr` / `rogue-xr` discipline: hard purity boundary on `src/core/`, `src/content/`, `src/sim/`, `src/nav/`; commands; ports `4274`/`4275`; model-tier rule)
  - `.gitignore` (ignore `node_modules/`, `dist/`, `dist-iwer/`, `public/fonts/`, `public/assets/xr-hands/`, `output/`, `.env*`)
  - `.pre-commit-config.yaml` (`gitleaks`, `detect-private-key`, local `biome` + `tsc`)
  - `scripts/prepare-assets.ts` (calls `stageWorkspaceAssets('public')` from `@par/xr-workspace/stage-assets`)
  - `scripts/dev-stop.ts`, `scripts/dev-restart.ts` (resolve port `4274` via `lsof`, SIGTERM + bounded 2 s poll + SIGKILL escalation)
  - `Makefile` with targets: `install`, `build`, `iwer-build`, `test`, `lint`, `fmt`, `typecheck`, `checkall`, `checkall-ci`, `pre-commit`, `dev`, `dev-start`, `dev-stop`, `dev-restart`, `preview`, `xr-emu`, `quest-perf`, `model-check` (stubbed cleanly until P3)
- **Implementation Notes:**
  - `package.json` scripts: `dev` binds `--host 0.0.0.0 --port 4274 --strictPort`, `preview` binds `--host 0.0.0.0 --port 4275 --strictPort`, `prepare-assets` runs before both `dev` and `build`.
  - Verify `vite.config.ts` handles `@dimforge/rapier3d-compat` WASM cleanly in both dev and prod builds without breaking CSP.
  - Run `bun install` and install git pre-commit hooks.
- **Verification:** `make checkall && make checkall-ci && make pre-commit` exit 0; `make dev-start && make dev-restart && make dev-stop` cleanly bind and release port `4274`.

---

### Wave 2 (Parallel after `P0-T1`)

#### `P0-T2`: Core State Machine, Seeded PRNG, Action Bus & Minimal Quest Launch Shell
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P0-T1`
- **Files to Create:**
  - `index.html`, `src/main.ts`
  - `src/core/rng.ts` — deterministic Mulberry32/SplitMix32 PRNG factory with named independent streams: `createRngStreams(seed: number)` returning `{ waves, ai, gore, loot }`.
  - `src/core/state.ts` — top-level game phase FSM: `'launch' | 'place_base' | 'prep' | 'wave' | 'intermission' | 'game_over'` with explicit transition validator `canTransition(from, to)`.
  - `src/core/actions.ts` — typed discriminated-union `GameAction` bus (`enter_xr`, `exit_xr`, `place_base`, `start_wave`, `equip_weapon`, `place_defense`, `repair_defense`, `open_war_chest`, `update_setting`, `recenter`, `restart_run`) with subscriber registry.
  - `src/mr/session.ts` — wraps `@par/xr-workspace`'s `createArSession` (`immersive-ar`, optional features `['hand-tracking', 'plane-detection', 'mesh-detection', 'depth-sensing', 'hit-test', 'anchors', 'local-floor']`) and `createXrSession` (`immersive-vr`, optional features `['hand-tracking', 'local-floor']`). Applies `framebufferScale` before session start, requests `targetFrameRate: 72`, re-asserts `fixedFoveation` every frame, calls `installBatchedHandPoses`, and exposes a single shared entry request with duplicate-request guard and clearable error banner (`webxr.md`).
  - `src/ui/launch-shell.ts` — clean, high-contrast minimal dark-fantasy HTML launch page (NO desktop gameplay controls): **Enter Mixed Reality (Quest 3)**, **Enter Full VR**, **Settings**, **Install to Library** (Quest Browser `… → Add shortcut to Library` instruction card + desktop `beforeinstallprompt` button), and build version footer.
  - `tests/core-fsm.test.ts` — unit tests for RNG determinism, FSM transition rules, action bus delivery, and XR entry deduplication/error clearing.
- **Implementation Notes:**
  - Configure `troika-three-text` at startup via `configureTextBuilder({ useWorker: false })` and local staged fonts from `/fonts/`.
  - Keep `src/core/` 100% pure TypeScript (zero `three` or `rapier` imports).
- **Verification:** `bun run test -- tests/core-fsm.test.ts` passes; `make checkall` exits 0; launch shell renders cleanly on `4274`.

#### `P0-T3`: Settings Store, `?perf` 1-Second Frame Recorder & Quest USB Telemetry Script
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P0-T1`
- **Files to Create:**
  - `src/persist/settings.ts` — versioned `SettingsV1` schema (`showFps: false`, `fixedFoveation: 0.5`, `framebufferScale: 1.0`, `seatedMode: false`, `tableDistanceCm: 55`, `tableHeightOffsetCm: 0`, `roomOcclusion: 'auto' | 'mesh' | 'off'`, `goreIntensity: 'full' | 'reduced'`, `qualityTier: 'balanced' | 'high' | 'perf'`, `masterVolume: 0.8`, `musicVolume: 0.5`, `sfxVolume: 0.9`), persisted via IndexedDB with safe defaults and migration guard.
  - `src/perf/recorder.ts` — implements the `webxr.md` §In-build frame monitoring contract:
    - Contiguous 1-second monotonic buckets (`performance.now()`), keeping complete vs partial seconds distinct.
    - Tracks `fps`, `frameTimeP95Ms`, `worstFrameMs`, `drawCalls`, `triangles`, `activeEnemies`, `activeRagdolls`, `activeDecals`, `requestedHz`, `reportedHz`, `fbScale`, `foveation`, `mode` (`'mr' | 'vr' | 'launch'`), `gameplayPhase`, and `marks[]`.
    - Ends timing segment on visibility loss / XR entry-exit; starts fresh segment on resume.
    - Floor checker: `evaluateFloor(minFps = 30)` reporting lowest complete second and count of seconds below floor.
    - Bounded local ring buffer (`300` seconds) persisted outside hot frame loop + JSON export helper (`window.__TABLE_WAR_PERF__`).
  - `src/perf/hud.ts` — integrates `@par/xr-workspace`'s `createPerfGaugeWidget` toggled by `Settings.showFps` or `?perf` URL flag, updated twice per second.
  - `scripts/perf-quest.ts` — modeled directly on `~/Repos/audio-probe-xr/scripts/perf-quest.ts` and `~/Repos/tower-defense-xr/scripts/perf-quest.ts`: connects via `adb forward` CDP to Quest Browser tab matching `table-war`, pulls `window.__TABLE_WAR_PERF__.exportJson()`, captures a synchronized `adb logcat -d -s VrApi:I` window, and writes timestamped JSON/summary reports to `output/quest-perf/`.
  - `tests/perf-recorder.test.ts` — deterministic tests covering known frame cadence, injected 60 ms stall, visibility-loss segment split, floor evaluation (`>30 FPS`), and JSON export/import roundtrip.
- **Verification:** `bun run test -- tests/perf-recorder.test.ts` passes; `make checkall` exits 0.

#### `P0-T4`: Offline PWA (`manifest.webmanifest` + `sw.js`), Icons & Live Version-Check Reload Flow
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P0-T1`
- **Files to Create:**
  - `scripts/make-icons.ts` — generates initial crisp placeholder dark-fantasy shield/keep 192×192, 512×512, and 512×512 `maskable` PNG icons into `public/icons/` (replaced with final Higgsfield key art in P3/P4).
  - `public/manifest.webmanifest` — `id: "./"`, `name: "Table War XR"`, `short_name: "Table War"`, `start_url: "./"`, `scope: "./"`, `display: "standalone"`, `background_color: "#120e16"`, `theme_color: "#1c1522"`, referencing the 192, 512, and maskable 512 icons.
  - `scripts/build-version.ts` — Vite plugin / post-build script computing deterministic SHA-256 build ID over `dist/` runtime bundles + `package.json` version + `public/` assets, stamping `window.__APP_BUILD`, emitting `dist/version.json` (`{"id":"<hex>"}`), and generating build-fingerprinted `dist/sw.js` from `scripts/sw-template.js`.
  - `scripts/sw-template.js` — follows `window-xr` and `webxr.md` §Installable offline apps:
    - Cache named `table-war-xr-${BUILD_ID}`, precached with `{ cache: 'reload' }`.
    - Fails build if any required offline asset (HTML, manifest, icons, fonts, hand models, audio) is missing.
    - `skipWaiting()` on install; deletes prior `table-war-xr-*` caches + `clients.claim()` on activate.
    - Network-first (3 s timeout) for navigations falling back to cached `./index.html`; cache-first for other in-scope GETs.
    - **Never intercepts `version.json` or `sw.js`**; wraps every `fetch` in `try/catch` returning `Response.error()` on offline miss (zero uncaught SW errors).
  - `src/ui/version-check.ts` — immediate poll + 30 s interval (`?version-poll=<sec>`, min 1), 5 s timeout including body read, `cache: "no-store"`, non-overlapping in-flight guard, silent failure retaining existing notice, rollback clear. On launch page: triggers `registration.update()` and reloads automatically; in immersive XR: **never auto-reloads**, shows a compact `Update: Reload` control on the movable XR HUD (`keepAbove`) that awaits `session.end()` (10 s timeout) + pending IndexedDB writes before cache-busting reload.
  - `src/ui/pwa-install.ts` — registers `/sw.js` in production builds only (`import.meta.env.PROD`), captures `beforeinstallprompt` for desktop Chromium Settings button, detects `standalone` display-mode, and exposes Quest Browser Library shortcut guidance.
  - `tests/version-check.test.ts` — Vitest fake-timer + stubbed-fetch tests covering same id, newer id (desktop auto-reload vs XR HUD button), offline rejected fetch, rollback clear, in-flight skip, and dev-mode no-op.
- **Verification:** `bun run test -- tests/version-check.test.ts` passes; `make build` emits `dist/version.json` and `dist/sw.js` with matching build IDs and zero missing precache entries.

---

### Wave 3 (Parallel after Wave 2)

#### `P0-T5`: Local Metal-GPU Playwright + IWER Emulated XR & PWA Offline Gate
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P0-T2`, `P0-T3`, `P0-T4`
- **Files to Create:**
  - `e2e/gpu-args.ts` — exports `GPU_ARGS`, `probeGpu`, `gpuProblems`; enforces native Metal GPU (`UNMASKED_RENDERER_WEBGL`, failing fast on SwiftShader unless `PW_GPU=swiftshader`).
  - `scripts/xr-emu/iwer-entry.ts` & `vite.config.ts` (`--mode iwer` → `dist-iwer`) — installs `iwer@2.8.0` `XRDevice(metaQuest3, { stereoEnabled: true })` with hand-tracking + plane/mesh mocks, wraps `XRWebGLLayer` to record applied `framebufferScale` and per-frame `fixedFoveation`, and exposes deterministic `frames(n)` stepping.
  - `scripts/xr-emu/p0-smoke.spec.ts` — runs on isolated port `4275` covering:
    1. Launch shell boot + Settings toggles + `?perf` readout.
    2. IWER `immersive-ar` and `immersive-vr` session entry + verifying `framebufferScale` and `fixedFoveation` writes.
    3. Real served build A→B version update verification (both Launch page auto-reload and XR HUD `Update: Reload` path).
    4. Full `webxr.md` PWA offline gate in persistent Chromium profile: online load → `navigator.serviceWorker.controller` active → single cache without `version.json` → `Page.getInstallabilityErrors` empty → `Network.clearBrowserCache` + stop server + offline reload succeeds cleanly with zero page errors → negative control (`serviceWorkers: "block"`) fails offline launch.
- **Verification:** `make xr-emu` passes on local Metal GPU with zero console/page errors and saves evidence JSON/screenshots under `output/xr-emu/`.

#### `P0-T6`: GitHub Actions CI & GitHub Pages Deploy (`table-war-xr.pardev.net`)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P0-T1`, `P0-T4`
- **Files to Create:**
  - `.github/workflows/ci.yml` — checks out `paulrobello/mux-xr` at the SHA pinned in `toolkit-release.json` into `../mux-xr`, installs `bun@1.4.4`, runs `make checkall-ci` (Biome, strict `tsc`, Vitest, production build, Gitleaks), and publishes `dist/` to GitHub Pages on `main`.
  - Follow the strict `*.pardev.net` custom-domain deployment order (`reference-projects.md`):
    1. Create DNS-only CNAME `table-war-xr.pardev.net → paulrobello.github.io` in Cloudflare (`pardev.net` zone, token via parvault).
    2. Commit `public/CNAME` containing `table-war-xr.pardev.net` **only after** DNS resolves cleanly.
    3. Register custom domain explicitly via `PUT /repos/paulrobello/table-war-xr/pages`.
    4. Verify live HTTPS render in a browser (not merely HTTP 200) and inspect `https://table-war-xr.pardev.net/version.json` and `manifest.webmanifest`.
- **Verification:** GitHub Actions CI passes on `main`; live browser render of `https://table-war-xr.pardev.net/` loads cleanly over enforced HTTPS with zero console errors.

---

## Phase 0 Exit Criteria

- `make checkall`, `make checkall-ci`, and `make pre-commit` pass locally and in CI.
- `make xr-emu` passes on local Metal GPU proving `immersive-ar` + `immersive-vr` entry, framebuffer scale, fixed foveation, Settings persistence, `?perf` 1 s recorder, build A→B update flow, and PWA offline relaunch gate.
- `https://table-war-xr.pardev.net/` renders cleanly over enforced HTTPS with valid `manifest.webmanifest`, `sw.js`, and `version.json`.
