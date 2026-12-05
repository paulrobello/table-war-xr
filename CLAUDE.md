# Table War XR (`table-war-xr`)

Dark-fantasy WebXR mixed-reality and VR tabletop/floor base defense game with hand-tracking physics, ragdoll combat, blood, and dismemberment for Meta Quest 3.

## Authority & Planning

- Product requirements: `PRD.md`
- Phase plans: `plans/phase-0-foundation-and-deploy.md` through `plans/phase-6-post-mvp-arsenal-defenses-and-magic.md`
- Guides: `~/.claude/guides/webxr.md`, `node-typescript.md`, `game-assets.md`, `blender-mcp.md`, `blender-game-export.md`, `git-ci.md`

## Stack & Ports

- `three` `0.187.0` (WebGL2 + raw `WebXRManager`), `@par/xr-workspace` (`file:../mux-xr/packages/xr-workspace`, pinned SHA in `toolkit-release.json`), `@dimforge/rapier3d-compat` `0.21.0`, `troika-three-text` `0.54.0` (`configureTextBuilder({ useWorker: false })` with staged local fonts).
- `bun` `1.4.4`, `vite` `8.3.5`, `typescript` `7.0.2` (strict; `noUncheckedIndexedAccess: false` because `@par/xr-workspace` exports raw `.ts` sources), `@biomejs/biome` `2.5.15`, `vitest` `5.0.3`, `happy-dom` `21.0.4`, `fake-indexeddb` `6.2.8`, `playwright` `1.63.0`, `iwer` `2.8.0`.
- `../mux-xr` must exist as a sibling checkout: `@par/xr-workspace` is a `file:` dependency. `bun run prepare-assets` stages toolkit fonts and hand models into `public/` (gitignored) and runs automatically before `dev`, `build`, and `iwer-build`.
- Reserved ports (`~/.claude/used_ports.md`): `4274` (Vite dev server + Quest USB/LAN preview) and `4275` (Vite production preview + isolated Playwright/IWER verification).

## Commands

- `make install` — install dependencies (`bun install --frozen-lockfile`)
- `make checkall` — fast gate (`lint` + `typecheck` + `test` + `concept-check` + `ui-check` + `model-check` + `build`)
- `make checkall-ci` — CI-parity gate (`checkall` + `gitleaks dir . --redact --no-banner`)
- `make pre-commit` — run all pre-commit hooks across tracked files (`pre-commit run --all-files`)
- `make dev` / `make dev-start` — start Vite dev server on port `4274` (`0.0.0.0`, strictPort)
- `make dev-stop` — stop the project Vite process listening on port `4274`
- `make dev-restart` — stop any running port `4274` server and restart `make dev`
- `make preview` — serve the production build on port `4275` (`0.0.0.0`, strictPort)
- `make xr-emu` — run local Metal-GPU Playwright + IWER emulated XR suite (wired in `P0-T5`)
- `make quest-perf` — collect `?perf` + `VrApi` telemetry from Quest 3 over USB (`scripts/perf-quest.ts`)
- `make ui-check` — validate P3-T2 UI icons, atlas, PWA icons, launch hero and provenance (`scripts/assets/validate_ui_assets.py`)
- `make model-check` — run GLB/KTX2 mutation tests (`tests/test_model_check.py`) and validate Blender 5.2.2 LTS GLBs against PRD budgets (`scripts/validate_glbs.py`)
- Single test file: `bun run test -- tests/scaffold.test.ts`

## Architecture & Constraints

- **Hard Purity Boundary:** `src/core/`, `src/content/`, `src/sim/`, and `src/nav/` MUST remain 100% pure TypeScript with ZERO `three` or `@dimforge/rapier3d-compat` imports. Render, physics, XR, and UI layers consume them, never the reverse.
- **Public Toolkit Exports Only:** Import `@par/xr-workspace` exclusively via its declared public package exports (`@par/xr-workspace`, `@par/xr-workspace/stage-assets`, etc.) — never `/internal/*`. Keep `three` pinned to the exact toolkit peer version (`0.187.0`).
- **Quest 3 Launch Shell Only:** No desktop gameplay parity mode — desktop browser shows only the minimal Launch/Settings/Install shell; gameplay requires WebXR (`immersive-ar` MR or `immersive-vr`).
- **Model-Tier Policy:** High-capability visual models (`Gemini 4 Neon High / Opus 5.5 High`) exclusively own art direction, Blender 5.2.2 LTS models/rigs/animations, PBR textures, custom shaders, and visual polish. Never generate 3D geometry/models with Meshy or lower-tier models.
- **Asset Pipeline:** Immutable sources live under `assets-source/`; runtime promotion into `public/assets/` happens only after validation (`$validate-generated-assets`) and owner approval.
