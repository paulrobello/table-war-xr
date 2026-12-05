# Phase 5 — Quest 3 Load Testing, Budget Tuning & MVP Release

> **PRD Reference:** [`PRD.md`](../PRD.md) §Settled Design Decisions (`D11`, `D12`), §Quest 3 Initial Performance Budgets, §Phases (P5)  
> **Depends On:** [`plans/phase-4-rendering-gore-vfx-and-audio.md`](phase-4-rendering-gore-vfx-and-audio.md) (`P4-T6` green)  
> **Goal:** Empirically measure and tune **Table War XR** on physical Meta Quest 3 hardware using `gogh-xr` / `audio-probe-xr` instrumentation (`?perf`, `scripts/perf-quest.ts`, `VrApi`, `ovrgpuprofiler`, CDP CPU profiling) to lock quality-tier entity/ragdoll/decal budgets that hold **72 Hz target / >30 delivered FPS hard floor**, validate hand-tracking ergonomics (bare-hand grab/throw, fist smash, thumb-index bow, spear, handgun) in both MR and VR (standing and seated), verify Quest Library offline PWA relaunch and build A→B updates, and ship the verified MVP to `https://table-war-xr.pardev.net/`.

---

## Tasks & Parallel Waves

### Wave 1 (Load-Testing Harness & Pre-Hardware Automation)

#### `P5-T1`: Deterministic Quest 3 Load-Test Scenario Runner (`?loadtest=`)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-4-rendering-gore-vfx-and-audio.md` (`P4-T6`)
- **Files to Create:**
  - `src/perf/load-test.ts` — URL-driven deterministic stress harness (`?loadtest=sweep` or `?loadtest=custom&enemies=24&ragdolls=10&limbs=20&decals=80`) that spawns a reproducible worst-case combat benchmark inside active MR or VR sessions (without altering live gameplay paths):
    - Preset `tier_low`: `14` live enemies, `6` active 6-body ragdolls, `12` severed limbs, `200` blood droplets, `40` decals.
    - Preset `tier_mid`: `20` live enemies, `8` active 6-body ragdolls, `16` severed limbs, `300` blood droplets, `60` decals.
    - Preset `tier_high`: `24` live enemies, `10` active 6-body ragdolls, `20` severed limbs, `400` blood droplets, `80` decals.
    - Preset `tier_stress`: `32` live enemies, `14` active 6-body ragdolls, `28` severed limbs, `500` blood droplets, `100` decals (designed to find the exact Quest 3 knee!).
    - Runs 15-second sustained windows per step (dropping the first 5 s warmup per `webxr.md`), emitting structured markers into `src/perf/recorder.ts` so `make quest-perf` outputs a clean side-by-side table of delivered FPS, lowest complete 1 s bin, p95/worst ms, Rapier step ms, JS main-thread ms, draw calls, and `VrApi` GPU%/App ms/Stale frames.
  - `tests/load-test.test.ts` — verifies deterministic preset counts and recorder marker formatting.
- **Verification:** `bun run test -- tests/load-test.test.ts` passes; `make xr-emu` completes a fast 2-second sanity sweep of `tier_mid` with zero errors.

---

### Wave 2 (Physical Quest 3 Measurement & Tuning — Requires Headset Connected via USB)

#### `P5-T2`: Physical Quest 3 Load-Test Matrix (`VrApi` + `ovrgpuprofiler` + CDP) & Budget Lock
- **Model Tier:** Standard / Smaller Model (Visual tuning escalates to `Gemini 4 Neon High / Opus 5.5 High` if shader/LOD edits are needed)
- **Dependencies:** `P5-T1`
- **Scope:**
  - Serve production build over `adb reverse tcp:4275 tcp:4275` (`make preview`) and run the load-test sweep on physical Quest 3 in both **MR (`immersive-ar`, depth occlusion Auto vs Room Mesh vs Off)** and **VR (`immersive-vr` War-Room)**.
  - Capture `make quest-perf` (`window.__TABLE_WAR_PERF__` 1 s buckets + `adb logcat -v time -s VrApi:I`), `ovrgpuprofiler` vertex/fragment breakdown, and CDP JS CPU profiles (`Profiler.start`/`stop` against source maps, saved to `docs/perf/quest3-loadtest-report.md`).
  - Sweep framebuffer scale (`0.85`, `1.0`, `1.1`) and fixed foveation (`0.0`, `0.5`) to lock the exact per-tier constants (`perf`, `balanced`, `high`) in `src/content/quality-tiers.ts` so the default **`balanced`** tier holds **>30 delivered FPS in every complete 1-second active gameplay bin** (zero Stale-hidden drops, aiming as close to 72 Hz as crisp visuals allow) under worst-case Troll + multi-dismemberment combat.
  - Optimize any measured bottleneck exposed by profiles (e.g., Rapier substep tuning, shadow map resolution, skinning/animation throttle >2.5 m, blood decal shader simplification, or instanced draw merging) and re-measure before/after numbers (`R12`).
- **Verification:** `docs/perf/quest3-loadtest-report.md` records measured before/after physical Quest 3 numbers proving the locked default tier passes **>30 delivered FPS in every complete 1-second active bin** in both MR and VR.

#### `P5-T3`: Physical Quest 3 Hand-Tracking Ergonomics, MR/VR Comfort & Seated Playtest
- **Model Tier:** Standard / Smaller Model (owner-in-headset verification)
- **Dependencies:** `P5-T2`
- **Scope:**
  - Execute structured physical Quest 3 playtest checklist (`docs/playtesting.md`):
    1. **MR Table Placement:** Scan real table → place Keep → verify elevated climb edges trigger enemies climbing up over the real table lip → swat/throw an enemy off the edge to splat on the real floor → exit & re-enter to verify persistent spatial anchor restores the Keep pose.
    2. **MR Floor & Full VR Modes:** Verify floor portal placement and VR War-Room seated mode at `tableDistanceCm` min (`35 cm`) and max (`85 cm`) from seated and standing starts (`webxr.md`).
    3. **Hand-Tracking Weapon Tuning:** Tune magnetic grab radius, throw assist multiplier, fist-smash velocity threshold, spear thrust/throw feel, **thumb-index Bow & Arrow string comfort + cheek-occlusion hold**, handgun trigger curl threshold, and War-Chest gesture non-interference based on live Quest 3 feel.
    4. **Touch Controller Secondary Check:** Verify all 4 MVP weapons, War-Chest menu, wall pinch-drag, and `createHaptics` pulses on Quest 3 Touch controllers.
    5. **Audio & Gore Comfort:** Audition Quest 3 speakers at combat load (zero clipping/muddy mix); verify `Gore Intensity: Reduced` toggle and temporary blood pool fade-out cleanliness.
- **Verification:** All tuning tweaks committed with unit/IWER tests green; `docs/playtesting.md` checklist signed off by Paul.

---

### Wave 3 (PWA Offline, Build A→B Update & Live MVP Release)

#### `P5-T4`: Production PWA Offline Gate, Build A→B Update Verification & Live Release Smoke
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P5-T2`, `P5-T3`
- **Scope:**
  - Run full local verification suite: `make checkall && make checkall-ci && make model-check && make xr-emu`.
  - Push release commit to `main` (only after Paul's explicit push approval) and watch GitHub Actions CI + GitHub Pages deploy complete cleanly.
  - Verify live `https://table-war-xr.pardev.net/` in Quest Browser:
    1. Live HTTPS render, valid `manifest.webmanifest`, `sw.js`, and `version.json`.
    2. Install on Quest 3 via Quest Browser **… → Add shortcut to Library**, turn **Quest Wi-Fi OFF**, relaunch from Library, verify full offline boot, XR entry, SDF label fonts, and spatial audio.
    3. Verify live build A→B update transition: launch page auto-reloads when online; active XR session displays the HUD `Update: Reload` control, ends XR cleanly on selection, flushes IndexedDB, and loads the new build.
- **Verification:** Release smoke evidence recorded in `docs/release-mvp.md`; MVP (`P0–P5`) complete and live on `https://table-war-xr.pardev.net/`.

---

## Phase 5 Exit Criteria

- Physical Quest 3 load-test report (`docs/perf/quest3-loadtest-report.md`) proves locked entity/ragdoll/decal caps hold **>30 delivered FPS** in every complete 1-second active bin (targeting 72 Hz) in both MR and VR.
- Physical Quest 3 hand-tracking & controller playtest (`docs/playtesting.md`) passes across MR table, MR floor, VR standing, and VR seated modes.
- Quest 3 Library PWA offline relaunch (Wi-Fi off) and live build A→B Reload flow pass on `https://table-war-xr.pardev.net/`.
