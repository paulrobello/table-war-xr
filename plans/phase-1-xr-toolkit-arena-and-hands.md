# Phase 1 — Shared `@par/xr-workspace` Extensions, MR/VR Arena & Hand Tracking

> **PRD Reference:** [`PRD.md`](../PRD.md) §Upstream `@par/xr-workspace` Contribution Plan, §Phases (P1)  
> **Depends On:** [`plans/phase-0-foundation-and-deploy.md`](phase-0-foundation-and-deploy.md) (`P0-T5` green)  
> **Goal:** Build reusable WebXR hand-tracking gesture, throw-velocity, and tabletop arena surface helpers upstream in `~/Repos/mux-xr/packages/xr-workspace` (`0.4.1 → 0.5.0`), update `toolkit-release.json`, and wire `table-war-xr`'s MR room-scan table/floor placement (with persistent anchors), full VR dark-fantasy tabletop arena (blockout), seated-mode Table Distance/Height controls, unified Hand-Tracking (primary) + Touch Controller (secondary) input pipeline, and War-Chest radial menu trigger.

---

## Upstream `@par/xr-workspace` Contract (`~/Repos/mux-xr/packages/xr-workspace`)

All three new modules in Wave 1 MUST follow `@par/xr-workspace` engineering rules:
- Zero per-frame heap allocations in `update(...)` hot loops (reuse caller-owned or pre-allocated `THREE.Vector3` / `THREE.Quaternion` / output structs).
- Strictly additive public exports from `packages/xr-workspace/src/index.ts`; zero breaking changes to existing `0.4.1` exports consumed by `mux-xr`, `tower-defense-xr`, `rogue-xr`, and `portal-xr`.
- Pure math helpers separated so Vitest unit tests exercise every threshold, hysteresis band, and edge case without a headset.

---

## Tasks & Parallel Waves

### Wave 1 (Parallel Upstream Additions in `~/Repos/mux-xr/packages/xr-workspace`)

#### `P1-T1`: Upstream `hand-gestures.ts` (`createHandGestureRecognizer`) in `@par/xr-workspace`
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-0-foundation-and-deploy.md` (`P0-T1`)
- **Files to Create/Modify (in `~/Repos/mux-xr/packages/xr-workspace`):**
  - Create `src/hand-gestures.ts`
  - Create `tests/hand-gestures.test.ts` (or matching test directory in `mux-xr`)
  - Export from `src/index.ts`
- **Exact Public Interface to Implement:**
  ```ts
  export type Handedness = 'left' | 'right';
  export interface HandGestureSnapshot {
    readonly tracked: boolean;
    readonly sourceKind: 'hand' | 'controller' | 'none';
    readonly handedness: Handedness;
    readonly wristPosition: THREE.Vector3;
    readonly wristQuaternion: THREE.Quaternion;
    readonly palmNormal: THREE.Vector3;
    readonly aimOrigin: THREE.Vector3;
    readonly aimDirection: THREE.Vector3;
    readonly pinchActive: boolean;
    readonly pinchStrength: number; // 0..1
    readonly pinchMidpoint: THREE.Vector3;
    readonly fistActive: boolean;
    readonly fistStrength: number; // 0..1
    readonly pistolPoseActive: boolean;
    readonly triggerCurl: number; // 0..1 (index curl for hand, trigger value for controller)
    readonly openPalmUp: boolean;
    readonly thumbIndexSpanActive: boolean;
    readonly thumbTip: THREE.Vector3;
    readonly indexTip: THREE.Vector3;
    readonly thumbIndexSpanMeters: number;
  }
  export interface HandGestureOptions {
    pinchEnterMeters?: number; // default 0.026
    pinchExitMeters?: number;  // default 0.042 (hysteresis prevents flicker)
    fistCurlEnter?: number;    // default 0.72
    fistCurlExit?: number;     // default 0.56
    thumbIndexMinSpanMeters?: number; // default 0.055
    thumbIndexMaxSpanMeters?: number; // default 0.19
  }
  export interface HandGestureRecognizer {
    updateFromHand(
      hand: XRHand,
      frame: XRFrame,
      referenceSpace: XRReferenceSpace,
      handedness: Handedness,
    ): HandGestureSnapshot;
    updateFromController(
      source: XRInputSource,
      frame: XRFrame,
      referenceSpace: XRReferenceSpace,
      handedness: Handedness,
    ): HandGestureSnapshot;
    reset(handedness?: Handedness): void;
  }
  export function createHandGestureRecognizer(options?: HandGestureOptions): HandGestureRecognizer;
  ```
- **Implementation Notes:**
  - Read all 25 joints in one call using `XRFrame.fillPoses` when available (falling back to `frame.getJointPose`), matching `webxr.md` §CPU-bound UI scenes.
  - Compute finger curl (`0..1`) from proximal-to-tip dot product against wrist-to-metacarpal direction so gesture detection is invariant to hand size and rotation.
  - `updateFromController` maps `gamepad.buttons[1]` (grip) → `fistActive` & grab, `gamepad.buttons[0]` (trigger) → `pinchActive` & `triggerCurl`, `thumbIndexSpanActive` when holding bow mode (exposed via grip+open-trigger convention), and derives `thumbTip` / `indexTip` synthetic bow-anchor offsets (`±0.06 m` along controller local Y) so Bow & Arrow works identically on Touch controllers.
- **Verification:** Unit tests pass in `mux-xr` verifying hysteresis on pinch/fist, pistol pose vs fist disambiguation, `thumbIndexSpan` bounds, controller adapter mapping, and zero allocations across 1,000 consecutive `updateFromHand` calls.

#### `P1-T2`: Upstream `throw-velocity.ts` (`createVelocityTracker`) in `@par/xr-workspace`
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-0-foundation-and-deploy.md` (`P0-T1`)
- **Files to Create/Modify (in `~/Repos/mux-xr/packages/xr-workspace`):**
  - Create `src/throw-velocity.ts`
  - Create `tests/throw-velocity.test.ts`
  - Export from `src/index.ts`
- **Exact Public Interface to Implement:**
  ```ts
  export interface VelocitySample {
    readonly linear: THREE.Vector3;
    readonly angular: THREE.Vector3;
    readonly speed: number;
  }
  export interface VelocityTrackerOptions {
    windowSize?: number; // default 8 samples
    dropRecentFramesOnRelease?: number; // default 1 (mitigates release-open slowdown)
    maxSampleAgeSeconds?: number; // default 0.14
  }
  export interface VelocityTracker {
    push(position: THREE.Vector3, quaternion: THREE.Quaternion, timeSeconds: number): void;
    current(target?: VelocitySample): VelocitySample;
    releaseVelocity(target?: VelocitySample): VelocitySample; // weighted peak over window excluding final deceleration frames
    reset(): void;
  }
  export function createVelocityTracker(options?: VelocityTrackerOptions): VelocityTracker;
  ```
- **Implementation Notes:**
  - Pre-allocate fixed ring buffer (`windowSize`) of position/quaternion/timestamp entries; zero `new Vector3()` in `push()`, `current()`, or `releaseVelocity()`.
  - Guard against duplicate timestamps (`dt <= 1e-5`) and tracking-loss teleport spikes (`speed > 25 m/s` clamped/rejected).
- **Verification:** Unit tests verify constant velocity, accelerating swing + final deceleration frame filtered out cleanly by `releaseVelocity()`, angular spin extraction, and spike rejection.

#### `P1-T3`: Upstream `surface-arena.ts` (`extractArenaSurface`) in `@par/xr-workspace`
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-0-foundation-and-deploy.md` (`P0-T1`)
- **Files to Create/Modify (in `~/Repos/mux-xr/packages/xr-workspace`):**
  - Create `src/surface-arena.ts`
  - Create `tests/surface-arena.test.ts`
  - Export from `src/index.ts`
- **Exact Public Interface to Implement:**
  ```ts
  export interface ArenaClimbEdge {
    readonly id: string;
    readonly start: THREE.Vector3; // surface-local XZ, Y=0
    readonly end: THREE.Vector3;
    readonly outwardNormal: THREE.Vector3; // points off table edge
    readonly length: number;
    readonly dropHeight: number; // metres to floorY
  }
  export interface ArenaSurfaceSpec {
    readonly surfaceKind: 'table' | 'floor' | 'virtual';
    readonly worldMatrix: THREE.Matrix4;
    readonly width: number;
    readonly depth: number;
    readonly polygonXZ: ReadonlyArray<{ x: number; z: number }>;
    readonly elevated: boolean; // true when elevationAboveFloor > 0.25 m
    readonly elevationAboveFloor: number;
    readonly climbEdges: ReadonlyArray<ArenaClimbEdge>;
  }
  export interface ExtractArenaOptions {
    minWidth?: number; // default 0.65 m
    minDepth?: number; // default 0.55 m
    maxWidth?: number; // default 2.4 m
    maxDepth?: number; // default 2.4 m
    elevatedThresholdMeters?: number; // default 0.25 m
  }
  export function extractArenaSurface(
    surface: RoomSurface,
    floorY: number | null,
    options?: ExtractArenaOptions,
  ): ArenaSurfaceSpec | null;
  export function createVirtualArenaSurface(
    width: number,
    depth: number,
    elevationMeters: number,
    worldOrigin: THREE.Vector3,
    yawRadians: number,
  ): ArenaSurfaceSpec;
  ```
- **Implementation Notes:**
  - Computes oriented bounding footprint from `RoomSurface.polygon` (or mesh XZ hull), checks minimum size, transforms perimeter edges into surface-local coordinates (`Y = 0`), and marks edges with `dropHeight >= 0.25 m` as climbable edges.
- **Verification:** Unit tests verify rectangular table extraction, L-shaped polygon edge normals pointing outward, floor plane (`elevated: false`, `climbEdges: []`), too-small shelf rejection (`returns null`), and virtual arena creation.

---

### Wave 2 (Bump Toolkit Release & Sync `table-war-xr`)

#### `P1-T4`: Bump `@par/xr-workspace` to `0.5.0` in `mux-xr` & Pin `toolkit-release.json`
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P1-T1`, `P1-T2`, `P1-T3`
- **Scope:**
  - Bump `packages/xr-workspace/package.json` version `0.4.1 → 0.5.0` and document the 3 new modules in `packages/xr-workspace/README.md`.
  - Run `mux-xr`'s full gate (`make checkall` / `make checkall-ci` inside `~/Repos/mux-xr`) to prove zero regressions for existing consumers; commit locally in `mux-xr`.
  - Update `table-war-xr/toolkit-release.json` to the new `mux-xr` SHA and `0.5.0`, refresh `bun install`, and run `table-war-xr`'s `make checkall`.
- **Verification:** Both `mux-xr` and `table-war-xr` `make checkall` exit 0; `table-war-xr` cleanly imports `createHandGestureRecognizer`, `createVelocityTracker`, and `extractArenaSurface` from `@par/xr-workspace`.

---

### Wave 3 (Parallel `table-war-xr` MR/VR Arena & Unified Input Integration)

#### `P1-T5`: MR Room-Scan Table/Floor Placement, Persistent Anchor & VR Tabletop Arena
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P1-T4`
- **Files to Create:**
  - `src/mr/arena-manager.ts` — orchestrates both modes:
    - **MR Mode (`immersive-ar`):** runs `createRoomScan` + `createHitTest({ entityTypes: ['plane'] })` + `extractArenaSurface`. Auto-highlights valid real tables and floor zones; user pinches (or pulls trigger) to place Keep & lock the arena footprint. Attaches a persistent spatial anchor via `createAnchors({ storage: indexedDbAnchorStorage })` so returning sessions restore the Keep pose automatically, with an explicit "Reposition Base" action in the War-Chest menu. Gracefully detects unavailable vs empty Quest Room Setup (`webxr.md`) and offers a virtual movable table fallback if no scan exists.
    - **VR Mode (`immersive-vr`):** mounts a dark-fantasy placeholder VR hall (via `createEnvironmentController` custom world registration — upgraded to full Blender/shader art in P4) and calls `createVirtualArenaSurface(1.4, 1.0, 0.82, ...)` placed cleanly in front of the player's initial heading.
    - **Seated Mode & Table Distance/Height (`webxr.md`):** respects `Settings.seatedMode`, `tableDistanceCm` (`35–85 cm` horizontal clearance from initial headset pose to nearest edge), and `tableHeightOffsetCm` (`-25..+25 cm`), translating the entire arena root cleanly without disturbing relative object poses.
  - `src/mr/occlusion.ts` — wires `@par/xr-workspace`'s `createDepthOcclusion(renderer, { mode: 'auto', softness: 0.025 })` (controlled by `Settings.roomOcclusion`: `'auto' | 'mesh' | 'off'`), room-mesh depth-only occluder fallback, `PortalOcclusion` aperture registration, and real-world shadow-catcher plane under the arena surface.
  - `tests/arena-manager.test.ts` — unit tests covering table vs floor classification, climb-edge generation, anchor restore/forget flow, seated Table Distance bounds, and virtual fallback when room scan is empty.
- **Verification:** `bun run test -- tests/arena-manager.test.ts` passes; `make checkall` green.

#### `P1-T6`: Unified Hand-Tracking (Primary) + Controller (Secondary) Input & War-Chest Radial Menu
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P1-T4`
- **Files to Create:**
  - `src/xr/input-rig.ts` — mounts left/right `createStandardHand` (themed with dark-fantasy leather/iron gauntlet tint, `armNearFade: true`) and feeds each XR frame into `createHandGestureRecognizer` + `createVelocityTracker` (one per hand). Automatically prioritizes optical `XRInputSource.hand` when tracked, seamlessly falling back to `XRInputSource.gamepad` (Touch controllers) with `createHaptics` presets (`tick`, `press`, `confirm`, `hit`, `error`).
  - `src/xr/war-chest-menu.ts` — integrates `@par/xr-workspace`'s `createHandMenuGesture` (sustained thumb-to-ring pinch, disabled while grabbing an enemy or drawing the bow), `createWristMenuWatch` (optional non-dominant wrist tap), and `createXrRadialMenu` (controller thumbstick click). Exposes the 3-branch **War-Chest** hierarchy:
    - **Weapons:** Bare Hands, Spear, Bow & Arrow, Handgun (+ locked P6 teasers showing Meta Soul unlock cost)
    - **Fortifications:** Wooden Fence (`0.22 m` segment), Wooden Wall (`0.22 m` segment), Repair Tool
    - **Match / Settings:** Start Wave, Settings Panel (`createMenuPanel`), Reposition Base, Recenter
  - `src/xr/hud-panel.ts` — compact movable dark-fantasy HUD (`createMenuPanel` + `CachedTextBatch` + `keepAbove`) displaying Wave #, In-Run Gold, Keep HP bar, Meta Souls, and the `Update: Reload` button when a newer build is detected.
  - `tests/input-rig.test.ts` — unit tests for hand-over-controller priority, menu gesture suppression during active grab/bow draw, and War-Chest item dispatch onto `src/core/actions.ts`.
- **Verification:** `bun run test -- tests/input-rig.test.ts` passes; `make checkall` green.

---

### Wave 4 (Emulated XR Verification)

#### `P1-T7`: Phase 1 IWER Emulated XR Verification Walk
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P1-T5`, `P1-T6`
- **Files to Create:**
  - `scripts/xr-emu/p1-arena-and-hands.spec.ts` — drives IWER Meta Quest 3 emulation across:
    1. `immersive-ar` room scan with an elevated table plane (`0.78 m` high) → verifies `elevated: true`, 4 outward climb edges extracted, Keep placement, and persistent anchor save.
    2. `immersive-vr` mode entry → verifies virtual arena spawn clearance at seated `tableDistanceCm` min (`35 cm`) and max (`85 cm`).
    3. Hand-tracking gesture sequence (pinch, closed fist, pistol trigger curl, thumb-index span) + Touch controller fallback + War-Chest radial menu open and item selection.
- **Verification:** `make checkall && make checkall-ci && make xr-emu` all pass on local Metal GPU; screenshots archived under `output/xr-emu/p1/`.

---

## Phase 1 Exit Criteria

- `@par/xr-workspace` `0.5.0` ships `createHandGestureRecognizer`, `createVelocityTracker`, and `extractArenaSurface` with passing tests in `mux-xr` and zero regressions.
- `table-war-xr` places a persistent Keep on scanned MR tables/floors or a VR war-table, extracts table climb edges, adapts to seated Table Distance/Height, tracks primary hand gestures + secondary Touch controllers, and opens/selects from the War-Chest radial menu.
- `make checkall`, `make checkall-ci`, and `make xr-emu` are all green.
