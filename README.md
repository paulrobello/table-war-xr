# Table War XR

Dark-fantasy WebXR mixed-reality (`immersive-ar`) and VR (`immersive-vr`) tabletop/floor base defense game for Meta Quest 3, built with Three.js, Rapier3D physics, `@par/xr-workspace`, Blender 5.2.2 LTS KTX2/ORM models, and offline-first PWA packaging.

- **Live deployment:** https://table-war-xr.pardev.net/
- **Product requirements:** [PRD.md](PRD.md)
- **Art direction & sign-off:** [docs/art-bible.md](docs/art-bible.md) · [docs/art-review-index.md](docs/art-review-index.md)

## Quick Start

```bash
make install          # Install dependencies (bun install --frozen-lockfile)
make dev              # Local HTTPS Vite dev server (port 4274)
make preview          # Production build preview (port 4275)
make checkall         # Fast local gate (lint, typecheck, tests, asset checks, build)
make checkall-ci      # Full CI-parity gate (checkall + gitleaks secret scan)
make xr-emu           # Emulated-XR Playwright + IWER Metal/WebGL GPU suite
make quest-perf       # Capture Quest 3 ?perf / ?loadtest= telemetry + VrApi logcat
```

## Verification Gates

| Target | What it verifies |
| --- | --- |
| `make lint` | Biome lint and format check (`--error-on-warnings`) |
| `make typecheck` | `tsc --noEmit` across app (`tsconfig.json`) and pure-TS sim/nav (`tsconfig.pure.json`) |
| `make test` | Vitest suite (combat sim, nav-grid, Rapier ragdolls, weapons, audio, perf, PWA version-check) |
| `make concept-check` | P3-T1 concept provenance, PNG CRC/zlib decode, SHA-256 hashes, art-bible meter dimensions |
| `make materials-check` | P3-T3a 14 procedural Cycles PBR materials, seamless tiling, ORM channel ranges |
| `make ui-check` | P3-T2 16 RGBA War-Chest/HUD icons, atlas, PWA icons, launch hero, halo check |
| `make promote-check` | SHA-256 and owner-approval verification for all 161 promoted assets in `public/assets/manifest.json` |
| `make model-check` | glTF/GLB geometry, sockets, Dismemberment Contract, and KTX2 RGBA8 pixel checks (`ktx` v4.4.2) |
| `make xr-emu` | Headless Chromium + IWER GPU verification (`p0-smoke`, `p1-arena-and-hands`, `p2-mvp-loop`, `p5-load-test-smoke`) |
| `make checkall-ci` | Full CI-parity gate (`checkall` + `gitleaks`) matching `.github/workflows/ci.yml` |

## Architecture & Asset Pipeline

- **`src/content/`** — Declarative pure-TS registries (`weapons.ts`, `defenses.ts`, `enemies.ts`, `waves.ts`, `meta-tree.ts`, `quality-tiers.ts`).
- **`src/nav/` & `src/sim/`** — Pure-TS 2D tabletop breach flow-field (`nav-grid.ts`), authoritative wave/combat simulation (`sim-engine.ts`), and 0.22 m segment-destructible defense store (`defense-store.ts`).
- **`src/physics/` & `src/weapons/`** — 60 Hz Rapier3D 6-body pooled ragdolls with 5-seam dismemberment (`ragdoll-pool.ts`), bare-hand grab/smash, Spear, Thumb-Index Bow & Arrow, and Handgun.
- **`src/render/` & `src/audio/`** — Local Basis KTX2/GLB streaming loader (`asset-loader.ts`, zero CDN fetches), `compileAsync` shader precompilation veil (`precompile.ts`), HRTF Web Audio spatializer (`spatial-audio.ts`), and sim-to-audio bridge (`sim-audio-bridge.ts`).
- **`assets-source/` -> `public/assets/`** — Immutable source `.blend`, concept, icon, and mastered audio provenance live under `assets-source/`. Runtime derivatives are promoted into `public/assets/` only after explicit owner sign-off (`OWNER_SIGN_OFF: APPROVED` in `docs/art-review-index.md`) via `scripts/assets/promote_assets.py`, and precached automatically into `dist/sw.js` for offline Quest 3 Library play.

## Planning & Test Runbooks

- Phase 0 — Foundation, PWA Shell, Perf Harness & Deploy: [plans/phase-0-foundation-and-deploy.md](plans/phase-0-foundation-and-deploy.md)
- Phase 1 — Shared `@par/xr-workspace` Extensions, MR/VR Arena & Hand Tracking: [plans/phase-1-xr-toolkit-arena-and-hands.md](plans/phase-1-xr-toolkit-arena-and-hands.md)
- Phase 2 — Core Combat Sim, Rapier Ragdolls, Dismemberment & MVP Loop: [plans/phase-2-combat-ragdoll-and-mvp-loop.md](plans/phase-2-combat-ragdoll-and-mvp-loop.md)
- Phase 3 — Dark-Fantasy Art Direction & Blender 5.2.2 LTS Assets: [plans/phase-3-art-direction-and-blender-assets.md](plans/phase-3-art-direction-and-blender-assets.md)
- Phase 4 — Stylized Rendering, Gore VFX, VR Hall & Spatial Audio: [plans/phase-4-rendering-gore-vfx-and-audio.md](plans/phase-4-rendering-gore-vfx-and-audio.md)
- Phase 5 — Quest 3 Load Testing, Budget Tuning & MVP Release: [plans/phase-5-quest3-load-testing-and-release.md](plans/phase-5-quest3-load-testing-and-release.md)
- Phase 6 — Post-MVP Expansion (Arsenal, Fortifications, Traps & Dark Magic): [plans/phase-6-post-mvp-arsenal-defenses-and-magic.md](plans/phase-6-post-mvp-arsenal-defenses-and-magic.md)
- Quest 3 Load-Test Report (`P5-T2`): [docs/perf/quest3-loadtest-report.md](docs/perf/quest3-loadtest-report.md)
- Quest 3 Ergonomics & Playtest Log (`P5-T3`): [docs/playtesting.md](docs/playtesting.md)
- MVP Release Verification Log (`P5-T4`): [docs/release-mvp.md](docs/release-mvp.md)
