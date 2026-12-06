# Table War XR — Physical Meta Quest 3 Load-Test Report (`P5-T2`)

> **Status:** Pending physical Meta Quest 3 USB measurement after `P4-T6` merges.
> **Hard Acceptance Floor:** **> 30 delivered FPS** in every complete 1-second active gameplay bin (targeting 72 Hz, zero `Stale`-hidden drops) in both MR (`immersive-ar`) and VR (`immersive-vr`) on the default `balanced` tier (`src/content/quality-tiers.ts`).

## 1. Test Harness & Capture Procedure

1. Connect Meta Quest 3 over USB and verify `adb devices` reports the headset.
2. Forward the local preview port and start the production preview server:
   ```bash
   adb reverse tcp:4275 tcp:4275
   make build && make preview
   ```
3. Open on Quest Browser:
   - Full sweep: `http://127.0.0.1:4275/?perf&loadtest=sweep&warmup=5&duration=15`
   - Single tier: `http://127.0.0.1:4275/?perf&loadtest=tier_high&warmup=5&duration=15`
4. Enter MR (`immersive-ar`) or VR (`immersive-vr`) and capture synchronized telemetry + `VrApi`:
   ```bash
   make quest-perf
   ```
5. Record CDP JS CPU profile and `ovrgpuprofiler` breakdown whenever any bin drops below target, tune `src/content/quality-tiers.ts` or bottleneck systems, and re-run at identical production parameters (before/after).

## 2. Preset Matrix (`src/perf/load-test.ts`)

| Preset | Live Enemies | 6-Body Ragdolls | Severed Limbs | Blood Droplets | Blood Decals | Window |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `tier_low` | 14 | 6 | 12 | 200 | 40 | 5 s warmup + 15 s measure |
| `tier_mid` | 20 | 8 | 16 | 300 | 60 | 5 s warmup + 15 s measure |
| `tier_high` | 24 | 10 | 20 | 400 | 80 | 5 s warmup + 15 s measure |
| `tier_stress` | 32 | 14 | 28 | 500 | 100 | 5 s warmup + 15 s measure |

## 3. Baseline Measurements (Before Tuning)

- **Commit SHA:** _(pending)_
- **Headset OS / Quest Browser build:** _(pending)_

### MR (`immersive-ar`) — Depth Occlusion Matrix (`Auto` vs `Room Mesh` vs `Off`)

| Mode / Depth | Preset | fbScale | Foveation | Mean FPS | Lowest 1s FPS | p95 ms | Worst ms | Max Draw Calls | VrApi GPU% | Stale Frames | Floor (>30 FPS) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| MR / Auto | `tier_low` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |
| MR / Auto | `tier_mid` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |
| MR / Auto | `tier_high` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |
| MR / Auto | `tier_stress` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |

### VR (`immersive-vr` War-Room)

| Mode | Preset | fbScale | Foveation | Mean FPS | Lowest 1s FPS | p95 ms | Worst ms | Max Draw Calls | VrApi GPU% | Stale Frames | Floor (>30 FPS) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| VR War-Room | `tier_low` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |
| VR War-Room | `tier_mid` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |
| VR War-Room | `tier_high` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |
| VR War-Room | `tier_stress` | 1.0 | 0.5 | — | — | — | — | — | — | — | PENDING |

## 4. Framebuffer Scale & Foveation Sweep + Post-Tuning Verification

- **Locked `src/content/quality-tiers.ts` values (`perf`, `balanced`, `high`):** _(pending)_
- **Post-tuning before/after delta:** _(pending)_
- **Phase 6 expansion regression appendix (`P6-T6`):** _(pending)_
