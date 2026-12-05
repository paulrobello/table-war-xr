# Table War XR — Product Requirements

| Field | Value |
| --- | --- |
| Product | **Table War XR** — dark-fantasy WebXR mixed-reality and VR tabletop/floor base defense game with hand-tracking physics, ragdoll combat, blood, and dismemberment for Meta Quest 3 |
| Repo | `~/Repos/table-war-xr` (deploys to `https://table-war-xr.pardev.net/`) |
| Owner | Paul Robello |
| Status | Planned — phased PRD, per-phase implementation plans (P0–P6), and dependency-ordered kanban backlog ready for P0 execution |
| Date | 2026-12-04 |

---

## Overview

**Table War XR** is a single-player, dark-fantasy tabletop and floor-scale base defense game built for **Meta Quest 3 in Quest Browser**, supporting both **passthrough Mixed Reality (`immersive-ar`)** and **full Virtual Reality (`immersive-vr`)**, standing or seated. You start by placing your miniature dark-fantasy Keep onto a real table, onto your floor (via Quest room scan and hit-testing, persisted with a spatial anchor), or onto a conjured war-table inside a dark-fantasy VR hall.

Invading dark-fantasy hordes surge toward your Keep — climbing directly up over the edges of elevated tables and pouring out of dimensional rifts around the arena. You fight with your **tracked bare hands first** (with Touch controllers as a secondary input): snatch tiny invaders off the table and hurl them across the room or over the table edge, smash them flat with a closed fist, or summon weapons and fortifications from a menu-triggered **War-Chest**. Killing invaders awards in-run gold to buy and place **segment-destructible defenses** (which enemies stop to hack apart piece by piece, opening localized breaches) and to unlock and equip escalating weapons — from a **Spear**, a **two-handed Bow & Arrow** whose bowstring spans directly between your thumb and index finger while your other hand loads and draws the arrow, and a **Handgun** in the MVP, expanding later into **Machine Guns, Chain-Link & Stone Fortifications, Melee Blades, Shotguns, Grenades, Traps, Automated Defenses, and hand-cast Dark Magic**.

Combat emphasizes visceral, stylized dark-fantasy physicality: every grab, throw, fist smash, impalement, arrow hit, and bullet impact transitions enemies smoothly into articulated **Rapier3D ragdolls** with **limb/head dismemberment**, **stylized blood splatter**, and **temporary blood pools** that linger briefly on the table/floor before fading cleanly away. The game runs as an **endless wave survival** loop with high scores, a single non-repairable Keep, repairable wall segments, and persistent across-run meta-progression.

---

## Goals

1. **G1 — Tactile Hand-Tracking First Combat (with Controller Parity).** Bare-hand enemy grabbing, weighted-velocity throwing, closed-fist smashing, spear thrusting/throwing, thumb-and-index bow drawing, and pistol firing feel responsive, readable, and forgiving of Quest 3 hand-tracking occlusion, with Touch controllers supported as a clean secondary input path.
2. **G2 — Seamless MR & Full VR Tabletop/Floor Play.** Players place their Keep on any scanned real table or floor in `immersive-ar` (with persistent spatial anchors, shadow catchers, and depth/room-mesh occlusion) or enter a stylized dark-fantasy VR war-room (`immersive-vr`), both standing and seated. Elevated tables support enemies climbing up over the real table edge in addition to portal spawns.
3. **G3 — Modular Upstream Extensions to `@par/xr-workspace`.** Reusable WebXR capabilities needed here — hand-tracking gesture/pose recognition (fist, pinch-grab with smoothed release velocity, two-handed thumb-index anchor), kinematic hand-collider descriptors, and tabletop surface-footprint/edge extraction — are built cleanly upstream in `~/Repos/mux-xr/packages/xr-workspace` (`0.5.0`) so sibling XR projects benefit directly.
4. **G4 — Visceral Ragdoll Physics, Dismemberment & Stylized Gore Within Quest Budgets.** Pooled 6-body Rapier3D articulated ragdolls with 5 anatomical sever seams (head, arms, legs, plus heavy torso split), GPU-instanced blood splatter, and TTL-fading surface blood pools deliver punchy feedback while holding a **72 Hz target** and a **>30 FPS hard floor** verified through physical Quest 3 load testing (`VrApi` + `ovrgpuprofiler` + `perf-quest`).
5. **G5 — Segment-Destructible Defenses & Readable Endless Wave Loop.** Modular Wooden Fence and Wooden Wall segments (MVP) take independent localized damage (Intact → Splintered → Breached) and can be repaired with gold, while the Keep itself cannot be repaired — creating tense breach-management across endless waves of Goblin Raiders, Orc Marauders, Skeleton Sappers, and Troll Brutes.
6. **G6 — Dark-Fantasy Stylized Visuals & Spatial Audio.** Cohesive lighter-stylized dark-fantasy art direction authored via Blender 5.2.2 LTS high-to-low PBR/ORM/KTX2 pipelines (with high-capability visual models assigned to all model, texture, shader, and visual-component work), paired with ElevenLabs spatial SFX (`audition.html`) and an adaptive Suno soundtrack (`suno-music-prompt.md`).
7. **G7 — Installable Offline PWA & Automated Verification.** Deploys to `https://table-war-xr.pardev.net/` on GitHub Pages as a full offline-capable Quest 3 PWA (Library shortcut install flow, build-fingerprinted `sw.js`, live `version.json` update-and-Reload HUD notice) guarded by `make checkall`, `make checkall-ci`, local GPU Playwright + IWER emulated XR walks (`make xr-emu`), and Quest 3 USB telemetry (`make quest-perf`).

---

## Non-Goals (MVP — P0–P5)

- **Desktop browser gameplay mode** — explicitly out of scope. The non-XR HTML view is strictly a compact Launch, Settings, PWA-Install, and `?perf` export shell for Quest Browser and automated IWER testing.
- **Automated traps, turrets, or magic kills in MVP** — in MVP (P0–P5), kills come exclusively from the player's hands and hand-held weapons (Bare Hands, Spear, Bow & Arrow, Handgun). Automated defenses, traps, extra weapons (Machine Gun, Sword/Axe, Shotgun, Grenades), extra fortifications (Chain Link, Stone/Concrete), and Dark Magic spells are explicitly planned in **Phase 6**.
- **Repairing the Keep itself** — wall segments can be repaired with gold, but Keep HP damage is permanent for the run.
- **Multiplayer, cloud leaderboards, or user accounts** — single-player with device-local IndexedDB persistence (plus JSON export/import).
- **Meshy or third-party AI 3D mesh generation** — all 3D models, rigs, animations, and dismemberment seams are authored deterministically in Blender 5.2.2 LTS.
- **Mid-wave crash-resume snapshots** — persistence saves settings, persistent MR anchor UUIDs, run high scores/stats, and across-run meta-progression unlocks/currency, not live mid-wave physics state.

---

## Reference Projects

All repos surveyed directly; each entry records exact reuse:

| Repo | What is reused |
| --- | --- |
| `~/Repos/mux-xr` → `packages/xr-workspace` (`@par/xr-workspace` `0.4.1`, baseline SHA `f332d59ae9fa51b141c5c63bb95844ea18a49814`, extended to `0.5.0` in P1) | `createXrSession`, `createArSession`, `createStandardHand`, `installBatchedHandPoses`, `createHandMenuGesture`, `createWristMenuWatch`, `createXrRadialMenu`, `createRadialMenu`, `createMenuPanel`, `createEnvironmentController`, `createRoomScan`, `createHitTest`, `createAnchors`, `createDepthOcclusion`, `PortalOcclusion`, `createHaptics`, `createPerfGaugeWidget`, `CachedTextBatch`, `keepAbove`, `disposeObjectTree`, `stageWorkspaceAssets`. Public exports only — never `/internal/*`. |
| `~/Repos/rogue-xr` (Clockwork Spire) | Pinned `three@0.187.0` + `@dimforge/rapier3d-compat@0.21.0` + `@par/xr-workspace` + `troika-three-text@0.54.0` stack; `scripts/xr-emu/` IWER Playwright harness; Blender 5.2.2 LTS asset validator (`scripts/assets/asset-check.py`); IndexedDB persistence + JSON export/import; `toolkit-release.json` sibling-toolkit CI pinning. |
| `~/Repos/tower-defense-xr` (Rift Bastion) | Blender 5.2.2 LTS high-to-low PBR/ORM/KTX2 asset pipeline (`make model-check`, `scripts/validate_glbs.py`), ElevenLabs SFX + `audition.html` workflow, `suno-music-prompt.md` music prompt pack, MR room-scan + shadow-catcher + portal aperture layout, `Makefile` CI-parity gate (`checkall` / `checkall-ci`), `scripts/perf-quest.ts`, and build A→B version-check verification. |
| `~/Repos/gogh-xr` & `~/Repos/audio-probe-xr` | Quest 3 instrumentation and performance discipline (`webxr.md`): 1-second monotonic frame-bucket recorder (`?perf`), framebuffer scale at layer creation, fixed foveation re-asserted every frame, shader precompilation behind load veil, `createImageBitmap` off-thread decode, `scripts/perf-quest.ts` USB/CDP collector, `VrApi` + `ovrgpuprofiler` load-testing methodology, and `sw-template.js` / `update-check.ts`. |
| `~/Repos/window-xr` | Verified Quest 3 installable offline PWA pattern (`manifest.webmanifest`, build-fingerprinted `sw.js`, network-first 3 s navigation timeout, offline gate in Playwright with `serviceWorkers: "block"` negative control, Quest Library shortcut install UX). |
| `~/Repos/portal-xr` (Portal Works) | Throw/catch velocity sampling lessons, `PortalOcclusion` aperture cutouts across room planes/meshes, `vite build --mode iwer` isolated emulator build. |
| `~/Repos/the-cube` | Object pooling (`recycleQueue`) discipline for zero-GC combat loops with `@dimforge/rapier3d-compat`. |

---

## Architecture Direction

### Model-Tiered Execution Policy (REQUIRED)

Implementation plans (`plans/phase-0-*.md` through `plans/phase-6-*.md`) and Kanban cards enforce explicit model routing:

- **Standard / Smaller Models:** Execute deterministic TypeScript architecture, pure-TS simulation, nav-grid math, Rapier plumbing, `@par/xr-workspace` TypeScript helpers, unit tests, Playwright/IWER scripts, PWA/CI/build tooling, and perf telemetry — guided by exact file paths, type signatures, constants, and shell verification commands documented in each plan.
- **High-Capability Visual Models (`Gemini 4 Neon (high effort)` or `Opus 5.5 (high effort)`):** Exclusively own all **art direction, Higgsfield style boards/concepts/icons/key art, Blender 5.2.2 LTS 3D models, rigs, animations, dismemberment seams, PBR/ORM textures, custom GLSL/Three.js shaders (blood splatter/pools, dimensional rift portals, damage/dissolve effects), dark-fantasy VR environment authoring, and visual-component polish**. Every such task is tagged `[MODEL: Gemini 4 Neon High / Opus 5.5 High]` in the phase plans and Kanban cards.

### Stack (Pinned in Plans; Manifests Created in P0)

- **Runtime:** `three` **`0.187.0`** (exact peer of `@par/xr-workspace` `0.4.1`/`0.5.0`), WebGL2, raw `WebXRManager` supporting both `immersive-ar` (`optionalFeatures: ['hand-tracking', 'plane-detection', 'mesh-detection', 'depth-sensing', 'hit-test', 'anchors', 'local-floor']`) and `immersive-vr` (`optionalFeatures: ['hand-tracking', 'local-floor']`).
- **XR Toolkit:** `@par/xr-workspace` (`file:../mux-xr/packages/xr-workspace`, baseline SHA `f332d59ae9fa51b141c5c63bb95844ea18a49814` in P0, bumped to `0.5.0` SHA in P1 after upstreaming shared modules) + `troika-three-text` **`0.54.0`** (`configureTextBuilder({ useWorker: false })` with staged local fonts).
- **Physics:** `@dimforge/rapier3d-compat` **`0.21.0`** (WASM) — kinematic hand/weapon colliders, pooled 6-body articulated ragdolls, severed limb rigid bodies, projectile sweeps, table/floor static collision surfaces.
- **Tooling:** `bun` **`1.4.4`**, `vite` **`8.3.5`**, `typescript` **`7.0.2`** (strict), `@biomejs/biome` **`2.5.15`**, `vitest` **`5.0.3`**, `happy-dom` **`21.0.4`**, `fake-indexeddb` **`6.2.8`**, `@types/three` **`0.187.0`**, `@types/webxr` **`0.5.24`**, `@types/node` **`26.6.4`**, `playwright` **`1.63.0`**, `iwer` **`2.8.0`**.
- **Asset Toolchain:** Blender **`5.2.2 LTS`** (`/Applications/Blender.app/Contents/MacOS/Blender`), `ktx` **`v4.4.2`** (`~/.local/opt/ktx-software-4.4.2/bin/ktx`, UASTC q2 + RDO + Zstd 18), Higgsfield CLI (`cinematic_studio_2_5`, `nano_banana_pro`, `image_background_remover`), ElevenLabs (`eleven_text_to_sound_v2`), Suno Custom v6 (`suno-music-prompt.md`).
- **Reserved Ports (`~/.claude/used_ports.md`):** **`4274`** (Vite dev server + LAN/`adb reverse` Quest 3 preview) and **`4275`** (Vite production preview + isolated Playwright/IWER verification).

### Upstream `@par/xr-workspace` Contribution Plan (Phase 1, Wave 1)

Built inside `~/Repos/mux-xr/packages/xr-workspace` (non-breaking minor bump `0.4.1 → 0.5.0`, public exports from `src/index.ts`, full Vitest coverage):

1. **`hand-gestures.ts` (`createHandGestureRecognizer`):** Zero-allocation per-frame joint recognizer using `XRFrame.fillPoses` / `fillJointRadii` (building on `installBatchedHandPoses`) that classifies:
   - `pinch` (thumb-tip to index-tip distance with hysteresis + pinch midpoint pose),
   - `fist` (4-finger curl threshold + knuckle normal),
   - `pistol` (middle/ring/pinky curled, index curl value `0..1` for trigger pull, aim ray along index metacarpal/phalanx),
   - `openPalm` (palm-up normal dot-product check),
   - `thumbIndexSpan` (open C/L-shape returning exact `thumbTip`, `indexTip`, span length, and bow-plane orientation for two-handed bow/slingshot mechanics),
   - Secondary Touch controller adapter (`updateFromGamepad`) outputting the exact same `HandGestureSnapshot` type so consumers write one gameplay path for both hands and controllers.
2. **`throw-velocity.ts` (`createVelocityTracker`):** Ring-buffer linear + angular velocity estimator (6-frame weighted peak window with release-frame deceleration filtering) for accurate, snappy Quest 3 hand/controller throwing and fist-smash impact speeds.
3. **`surface-arena.ts` (`extractArenaSurface`):** Reusable helper over `RoomScan` (`createRoomScan`) that selects a valid table or floor `RoomSurface`, computes its inscribed rectangular/polygonal play footprint, checks overhang clearance, classifies elevated vs floor (`elevationAboveFloor > 0.25 m`), and emits perimeter **climbable edge segments** (`start`, `end`, `outwardNormal`, `dropHeight`) for tabletop MR games.

### Module Layout (`table-war-xr/src/`)

Hard dependency rule: `src/core/`, `src/content/`, `src/sim/`, and `src/nav/` are **pure TypeScript with zero Three.js or WASM imports**, fully unit-tested in Vitest.

| Module | Owns |
| --- | --- |
| `core/` | Seeded PRNG streams (`waves`, `ai`, `gore`, `loot`), top-level state machine (`launch → place_base → prep → wave → intermission → game_over`), typed action bus shared by hand tracking, Touch controllers, and IWER test harnesses. |
| `content/` | Declarative balance & progression tables: MVP & P6 weapon specs, Wooden Fence/Wall (+ P6 fortifications) segment stats, 4 enemy archetypes (HP, speed, wall DPS, gold/soul drop, sever thresholds), endless wave scaling curves, meta-progression unlock tree. |
| `sim/` | Authoritative fixed-timestep (`60 Hz`) simulation: Keep HP (non-repairable), modular wall segment placement/snapping/damage/repair/breach, wave spawner (table-edge climbs + portal spawns), enemy AI state machine (`spawn → climb → march → attack_wall → attack_keep → grabbed → ragdoll → dead`), combat damage & dismemberment rules, in-run gold + meta-soul economy, high-score tracking. |
| `nav/` | Fast 2D tabletop nav-grid (`64×64`, `<0.3 ms` incremental rebuild on wall build/breach), Dijkstra/flow-field routing around intact walls vs funneling through breaches, plus edge-climb entry spline generation. |
| `physics/` | `@dimforge/rapier3d-compat` world wrapper (`60 Hz` step), kinematic hand/fist/weapon colliders, **pre-allocated 6-body Ragdoll Pool**, **Severed Limb Pool**, grab-joint + weighted-velocity throw integration, table-edge fall-to-floor physics, spear impalement constraints, arrow ballistic/sticking physics. |
| `mr/` | WebXR `immersive-ar` & `immersive-vr` session controller (`createArSession` / `createXrSession`), `createRoomScan` + `extractArenaSurface` + `createAnchors` persistent Keep placement, WebXR `createDepthOcclusion` + room-mesh occluder fallback + `PortalOcclusion` aperture masks, floor/table shadow catchers, seated-mode table-distance/height adjustment. |
| `xr/` | Unified Hand-Tracking (primary) + Touch Controller (secondary) gameplay driver consuming `@par/xr-workspace` `createHandGestureRecognizer`, `createVelocityTracker`, `createStandardHand`, `createHaptics`, `createHandMenuGesture`, and `createXrRadialMenu` (War-Chest wheel & wall placement pinch-drag). |
| `weapons/` | First-person / hand-anchored weapon controllers: Bare Hands (magnetic enemy grab/throw + fist smash shockwave), Spear (thrust/impale + spin-stabilized throw/recall), Bow & Arrow (thumb-index string span + off-hand nock/draw with 350 ms cheek-occlusion hold), Handgun (pistol-grip index-curl fire + wrist-flick reload), plus P6 expansion weapons/spells. |
| `render/` | Three.js dark-fantasy presentation: GLB + KTX2 asset loader (`createImageBitmap` off-thread decode, spread-frame uploads), procedural PMREM lighting + shadow budget, dark-fantasy VR war-room environment (`createEnvironmentController` custom world), Keep & 3-state destructible wall meshes, skinned enemy renderer transitioning seamlessly to 6-body ragdoll/severed-limb meshes, **GPU-instanced blood splatter particles & TTL-fading blood pool decals**, dimensional rift portal shader, shader precompilation veil. |
| `ui/` | Minimal HTML Launch/Settings/PWA-Install shell (`index.html`), in-XR War-Chest radial wheel + compact movable HUD (Wave, Gold, Keep HP, Meta Souls, Settings, Update Reload button) built with `@par/xr-workspace` (`createMenuPanel`, `CachedTextBatch`, `keepAbove`), live `version.json` poller, and PWA `sw.js` registration. |
| `audio/` | Web Audio spatialized `PannerNode` SFX bus with voice caps and priority ducking, ElevenLabs SFX bank (~32 cues), Suno adaptive intensity music crossfader (`suno-music-prompt.md`), and `audition.html` review page. |
| `persist/` | Versioned IndexedDB store (`settings`, `highScores`, `runStats`, `metaProgression`, `anchorUuids`) with schema migration and validated JSON export/import. |
| `perf/` | Continuous 1-second monotonic frame-bucket recorder (`?perf`, `webxr.md` contract), `createPerfGaugeWidget` HUD toggle, Quest 3 load-test scenario runner (`?loadtest=`), local ring buffer + JSON export, and `scripts/perf-quest.ts` USB/CDP collector (`VrApi` + trace dump). |

### Settled Design Decisions (D1–D14)

- **D1 — Lighter-Stylized Dark Fantasy Aesthetic.** Readable hand-crafted miniature dark-fantasy models (weathered oak timber, forged dark iron, mossy castle stone, flickering amber torches, violet arcane portals, stylized goblins/orcs/skeletons/trolls) with high-contrast silhouettes that read cleanly over real living-room passthrough tables as well as inside the dark-fantasy VR hall. Blood and dismemberment are bright, punchy, and stylized (crimson splatter droplets + glossy temporary floor/table pools that fade out after `8–12 s` TTL, with a Gore Intensity setting: Full / Reduced).
- **D2 — Hand Tracking Primary, Touch Controllers Secondary, No Desktop Player Mode.** Every combat and War-Chest gesture is engineered for Quest 3 optical hand tracking first (`createHandGestureRecognizer` + `createVelocityTracker`), with Touch controllers mapped cleanly to the same `HandGestureSnapshot` (`grip`, `trigger`, `thumbstick`, controller velocity, `createHaptics`). No desktop gameplay shell is built; browser verification uses Playwright + IWER (`--mode iwer`).
- **D3 — Dual MR & Full VR + Optional Seated Mode.** Launch screen offers **Enter Mixed Reality** (`immersive-ar`) and **Enter Full VR** (`immersive-vr`). In MR, players place the Keep on any scanned table or floor (saved via `createAnchors({ persist: true })` so returning sessions restore the Keep pose). In VR, players stand or sit at a dark-fantasy stone-and-timber war table inside a torch-lit keep hall. Seated mode exposes **Table Distance** (`Closer` / `Farther` in cm) and **Table Height** offset in Settings per `webxr.md` so seated players reach every edge without leaning out of their chair.
- **D4 — Table-Edge Climbing + Dimensional Portal Spawns.** When placed on an elevated surface (`>0.25 m` above `floorY`), `extractArenaSurface` marks perimeter rim segments; enemies spawn beneath the lip and play an edge-climb animation (`0.8 s`) ascending onto the table (and players can swat/throw them right back off the table edge to tumble down to the real floor!). Both tabletop and floor play also spawn enemies from dark-fantasy rift portals (`PortalOcclusion` + depth bypass) anchored around the perimeter (`0.8–2.2 m` from Keep).
- **D5 — Endless Wave Survival, Single Non-Repairable Keep, Repairable Segment-Destructible Walls.**
  - **Keep:** Single destructible fortress with a fixed HP pool (upgradable via meta-progression). **Cannot be repaired mid-run**; reaching 0 HP ends the run and records wave, score, kills, and earned Meta Souls.
  - **Modular Defenses (MVP):** **Wooden Fence** (cheap, quick barricade) and **Wooden Wall** (higher HP, taller palisade). Placed via pinch-drag stroke or snap-to-endpoint in discrete **`0.22 m` segments**. Each segment tracks independent HP, swaps across 3 visual damage states (**Intact → Splintered → Rubble Breach**), and can be **repaired with gold** during prep/intermission (or mid-wave via pinch-repair tool in the War-Chest) as long as it isn't fully destroyed; destroyed segments can be rebuilt in place.
  - Enemies reaching an intact segment stop and attack *that specific segment* until it breaks, creating a localized gap that nearby enemies immediately route through on the `64×64` nav-grid.
- **D6 — Menu-Triggered War-Chest UX.** Opening the War-Chest via `@par/xr-workspace`'s sustained thumb-to-ring hand gesture (`createHandMenuGesture`), wrist watch button (`createWristMenuWatch`), or controller thumbstick click (`createXrRadialMenu`) presents a radial wheel with 3 clean branches: **Weapons** (Bare Hands, Spear, Bow & Arrow, Handgun; plus P6 unlocks), **Fortifications** (Wooden Fence, Wooden Wall, Repair Tool; plus P6 defenses), and **Match/Settings** (Start Wave Early, Settings, Recenter). Selecting a weapon materializes it into your dominant hand immediately; selecting a fence/wall enters ghost-preview pinch-drag placement.
- **D7 — MVP Weapon Mechanics (Hand-Tracking Tuned).**
  1. **Bare Hands (Starting, Free):** Magnetic grab (`6–8 cm` capture radius on `12–22 cm` enemies) lifts an enemy into a flailing live ragdoll; release throws using 6-frame peak velocity (throwing into walls, other enemies, or off the table edge deals collision/fall damage and can dismember). Closed fist swinging `>= 1.6 m/s` triggers a **Fist Smash** shockwave crushing/gibbing small enemies and staggering heavies.
  2. **Spear (Unlock/Buy):** Grip along shaft; forward thrust skews/impales up to 2 enemies onto the tip (flick wrist to launch them off); overhand throw launches spin-stabilized armor-piercing spear that recalls to your hand after `1.2 s` or on pinch-beckon.
  3. **Bow & Arrow (Unlock/Buy — Exact User Spec):** Non-dominant hand opens thumb and index finger (`thumbIndexSpan`); the arcane-limbed miniature bow anchors between thumb tip and index tip with a taut bowstring stretched directly between those two fingertips. Dominant hand pinches near the string (`9 cm` snap zone) to nock an arrow and pulls back; **350 ms tracking-loss hold** preserves draw vector if the hand moves near the cheek/headset. Release fires a high-velocity arrow that pins enemies, severs limbs on headshots/crits, and sticks in wood/bodies.
  4. **Handgun (Unlock/Buy):** Dominant hand pistol pose (middle/ring/pinky curled); curling index finger (`> 0.65`) fires semi-auto rounds with crisp recoil animation, muzzle flash, brass shell ejection, high dismemberment impulse, and quick wrist-flick or `1.0 s` auto-reload.
- **D8 — MVP Enemy Roster (4 Dark-Fantasy Archetypes).**
  1. **Goblin Raider (Swarm):** Fast, nimble (~`13 cm` tall on tabletop), climbs table edges rapidly, low HP, easily grabbed/squashed/dismembered in droves.
  2. **Orc Marauder (Wall-Breaker):** Broad-shouldered (~`17 cm`), cleaver/axe, high wall DPS, resists single light slaps (requires strong throws, fist smashes, spear thrusts, or weapon hits).
  3. **Skeleton Sapper (Breach Specialist):** Fragile (~`15 cm`), carries a volatile black-powder keg that detonates against wall segments for massive localized breach damage — huge reward for snatching and hurling back into enemy packs!
  4. **Troll Brute (Mini-Boss / Wave Milestone):** Towering (~`26 cm`), massive HP and club swings that shatter fences rapidly; cannot be one-hand grabbed until staggered or softened by weapons, drops bonus gold and Meta Souls, and breaks apart dramatically on kill.
- **D9 — Hybrid Two-State Ragdoll & 5-Seam Dismemberment Architecture.**
  - Alive marching/climbing enemies run on **1 kinematic Rapier capsule + 6 lightweight hit-zone spheres** driven by skinned Blender bone transforms (minimal physics cost).
  - Grabbed, violently struck, or killed enemies promote into a **pooled 6-body Rapier ragdoll** (Torso, Head, L-Arm, R-Arm, L-Leg, R-Leg; 5 spherical joints with angular limits and damping).
  - Hits exceeding a limb's **sever threshold** break the Rapier joint, detach the sealed pre-split limb sub-mesh into the **Severed Limb Pool**, toggle the torso's bloody stump cap visible, and trigger a directional blood-jet particle burst + temporary surface blood pool.
  - Settled ragdolls sleep after `1.5 s` and despawn cleanly after `6–10 s` (or oldest-first when the pool cap is reached), returning bodies to the pool with zero per-frame allocations.
- **D10 — Dual Economy (In-Run Gold + Persistent Meta Souls).**
  - **In-Run Gold:** Dropped by every kill (bonus for multi-kills, edge-throws, headshots, dismemberments). Spent in the War-Chest during the run to unlock/equip weapons for that run, build Wooden Fence/Wall segments, and repair damaged segments.
  - **Persistent Meta Souls (Across Runs):** Awarded at wave milestones and run end. Stored in IndexedDB to permanently unlock new arsenal tiers, P6 fortifications/spells, and bounded persistent Keep/Economy upgrades (e.g., +Starting Gold, +Keep Max HP, +Wall Durability), plus tracked high scores and lifetime gore/kill stats.
- **D11 — Quest 3 72 Hz Target / >30 FPS Hard Floor Tuned Empirically.**
  - Target **72 Hz** (`13.9 ms`) with a hard acceptance floor of **>30 delivered FPS** (`<33.3 ms`) in every complete 1-second active gameplay bin on physical Quest 3.
  - Initial starting caps (`24` live enemies, `10` active articulated ragdolls, `20` severed limbs, `400` instanced blood droplets, `80` active fading blood pools) are **data-driven quality-tier constants** calibrated empirically in **Phase 5 Quest 3 Load Testing** using `VrApi`, `ovrgpuprofiler`, and `scripts/perf-quest.ts` (following `gogh-xr` and `audio-probe-xr`).
  - Framebuffer scale (`1.0` default, selectable `0.85`/`1.0`/`1.1` on XR re-entry) applied at layer creation; fixed foveation (`0.5` default) re-asserted every frame; 100% shader precompilation behind load veil; off-thread `createImageBitmap` texture decode.
- **D12 — Installable Offline PWA & Live Version Checks.**
  - Follows `window-xr` and `webxr.md`: `manifest.webmanifest` (`id: "./"`, `display: "standalone"`, 192/512/maskable icons), build-fingerprinted `sw.js` (network-first 3 s timeout for navigations, cache-first for precached assets, never caching `version.json` or `sw.js`, fail-soft offline), Quest Browser **Add shortcut to Library** install guide + desktop `beforeinstallprompt` button in Settings, and live `version.json` update polling (auto-reload on Launch page; explicit `Update: Reload` HUD button in immersive XR that awaits `session.end()` first).
- **D13 — Blender 5.2.2 LTS Deterministic Asset Pipeline + ElevenLabs/Suno Audio.**
  - All 3D models, dismemberment seams, rigs, and animations authored in Blender 5.2.2 LTS via checked-in Python generators → Cycles PBR/ORM bakes → `ktx` v4.4.2 KTX2/UASTC → validated by `scripts/validate_glbs.py` (`make model-check`) and `$validate-generated-assets` before runtime promotion.
  - SFX generated via ElevenLabs (`eleven_text_to_sound_v2`, ~32 cues) and reviewed on `audition.html`; dark-fantasy soundtrack prompts documented in `suno-music-prompt.md` for owner Suno generation + mastering into Opus/MP3.
- **D14 — Post-MVP Expansion Architecture (Phase 6 Ready).**
  - Weapon, fortification, trap, and spell registries in `src/content/` use declarative discriminated unions from Day 1 so Phase 6 (Machine Gun, Chain Link, Stone/Concrete Walls, Sword/Axe, Shotgun, Grenades, Spike Traps, Barbed Wire, Automated Ballista/Arcane Turret, and hand-cast Dark Magic spells) plugs cleanly into the War-Chest, nav-grid, Rapier physics, and meta-progression tree without refactoring MVP systems.

### Quest 3 Initial Performance Budgets (Calibrated via P5 Load Tests)

| Metric / Asset Class | Initial Target / Cap | Notes |
| --- | --- | --- |
| Frame cadence | **72 Hz target (13.9 ms)**; **>30 delivered FPS hard floor (33.3 ms)** in every complete 1-second active bin | Measured on physical Quest 3 via in-app 1 s buckets + `VrApi`. Load tests in P5 lock final per-tier entity/ragdoll caps. |
| Framebuffer scale & foveation | Scale `1.0` default (`0.85`/`1.0`/`1.1` at layer creation); Fixed foveation `0.5` re-asserted every frame | `0.5` yields ~16% GPU savings without edge blockiness (`gogh-xr`). |
| Total draw calls | **≤180 per frame** (both eyes = ≤90 scene draws/eye) | Instanced blood droplets, instanced fading blood pools, instanced fence/wall segments, `CachedTextBatch` UI. |
| Visible triangles | **≤250k per eye** in heavy wave + ragdoll combat | Balanced for Adreno tiler + dual-eye Three.js r187 WebGL2 submission. |
| Live enemies & Physics pools | **24 live enemies**, **10 active 6-body Rapier ragdolls** (60 bodies max), **20 severed limbs** | Exceeding cap sleeps/recycles oldest ragdoll/limb deterministically with zero GC. |
| Blood VFX pools | **400 instanced blood droplets**, **80 instanced surface blood decals/pools** (`8–12 s` fade TTL) | Zero per-hit material clones; alpha/fade driven via per-instance attribute or custom shader uniform buffer. |
| Enemy rigged models (Blender) | Goblin `≤3,500 tris`, Skeleton `≤4,000 tris`, Orc `≤5,500 tris`, Troll `≤9,500 tris`; `≤24` bones; `≤2` materials; 1024 px KTX2 ORM | Authored with clean sealed limb caps + hidden bloody stump caps for zero-allocation dismemberment. |
| Keep, Portals, Walls & Weapons | Keep `≤12,000 tris` (2048 px KTX2); Wall/Fence segment `≤1,200 tris` (shared trim/atlas); Weapons `≤3,500 tris` each; Portal `≤3,000 tris` | 3 damage-state variants share one atlas material per fortification family for instancing. |
| Dynamic lights & shadows | **1 directional key light** (`1024×1024` PCF shadow map onto table/floor shadow catcher) + **1–2 pooled transient point lights** (explosions/muzzle/torch) + procedural PMREM IBL | Keep shader count minimal; 100% precompiled behind load veil. |

### Asset Pipeline & Pre-Approved MVP Spend Boundary

Follows `~/.claude/guides/game-assets.md`, `blender-mcp.md`, `blender-game-export.md`, `suno.md`, `art/SKILL.md`, and `elevenlabs/SKILL.md`. Immutable sources live in `assets-source/`; runtime derivatives promote to `public/assets/` only after `$validate-generated-assets` and Paul's visual/audio sign-off. **Meshy is NOT authorized.**

| Asset Class | Owning Workflow | Model Tier | Execution Tool |
| --- | --- | --- | --- |
| Art bible style board, concept sheets, War-Chest UI icons, launch key art | `$art`, `$create-game-key-art` | **Gemini 4 Neon High / Opus 5.5 High** | Higgsfield CLI (`cinematic_studio_2_5`, `nano_banana_pro`, `image_background_remover`) |
| Keep, Rift Portal, Wooden Fence & Wall (3 states), Spear, Bow/Arrow, Handgun, War-Chest, VR Dungeon Table | `$create-modular-3d-assets` → `$blender-kit-pieces` | **Gemini 4 Neon High / Opus 5.5 High** | Blender 5.2.2 LTS headless scripts (`high` + `low` `.blend`, Cycles ORM/normal bakes, GLB + KTX2) |
| 4 Rigged/Animated Dismemberment-Ready Enemies (Goblin, Orc, Skeleton Sapper, Troll) | `$create-rigged-character-assets` | **Gemini 4 Neon High / Opus 5.5 High** | Blender 5.2.2 LTS (rig, skin, pre-split sealed limb/stump caps, `run`/`climb_edge`/`attack`/`flinch` clips → GLB + KTX2) |
| Stylized dark-fantasy timber, stone, iron, skin, gore PBR materials | `$create-tileable-pbr-materials` | **Gemini 4 Neon High / Opus 5.5 High** | Blender procedural + Cycles bakes |
| Spatial gore, weapon, grab/smash, wall-break, enemy vocal, and UI SFX | `$create-game-audio-assets` → `$elevenlabs` | Standard + Owner Review | ElevenLabs (`eleven_text_to_sound_v2`), mastered & reviewed on `audition.html` |
| Dark-fantasy adaptive combat soundtrack + Game Over/Milestone stingers | `$create-game-audio-assets` + `guides/suno.md` | Standard + Owner Run | Suno Custom v6 — prompts in `suno-music-prompt.md`, owner WAVs mastered to Opus + MP3 |
| Automated validation & budget enforcement | `$validate-generated-assets` | Standard / Smaller Model | `scripts/validate_glbs.py` + `make model-check` |

**Target MVP Generation Counts (with up to 3× retry headroom; explicit owner approval required before exceeding):**
- **Higgsfield:** ~6 style-reference explorations, 10 concept sheets (Keep, Portal, Wooden Fence/Wall, 3 Weapons, 4 Enemies), ~16 War-Chest/HUD RGBA icons, 2 Launch/PWA key art banners.
- **ElevenLabs:** ~32 spatial SFX cues (grab/whoosh/throw, fist smash crunch, bone snap/limb sever, blood splat, spear thrust/impale/throw, bow draw creak/twang/arrow hit, handgun shot/reload/shell, fence/wall wood splinter & collapse, Keep impact & alarm, Goblin/Orc/Skeleton/Troll vocals + sapper blast, portal open/ambient, gold clink, War-Chest UI clicks).
- **Suno (owner-run):** 6 cues in `suno-music-prompt.md` (Title/Prep Tavern War-Room, Early Wave Skirmish, Mid Wave Siege, Heavy Troll Onslaught, Wave Milestone Stinger, Keep Fallen Defeat Stinger).

---

## Phases

Each phase ends with the repo gate green and a demonstrable, testable increment. **P0–P5 deliver the complete MVP on Quest 3 and live PWA; P6 delivers the expanded post-MVP arsenal, fortifications, traps, and dark magic.**

| Phase | Plan File | Demonstrable Result | Key Acceptance Gate |
| --- | --- | --- | --- |
| **P0 — Foundation, PWA Shell, Perf Harness & Deploy** | [`plans/phase-0-foundation-and-deploy.md`](plans/phase-0-foundation-and-deploy.md) | Scaffolded repo, pinned deps (`three@0.187.0`, `@par/xr-workspace`, `@dimforge/rapier3d-compat@0.21.0`), Makefile + pre-commit/Gitleaks, minimal HTML Quest Launch + Settings + PWA Install shell, `?perf` 1 s recorder + `scripts/perf-quest.ts`, build-fingerprinted `sw.js` + `manifest.webmanifest` + live `version.json` Reload notice, Playwright + IWER Metal-GPU harness, CI + live deploy at `table-war-xr.pardev.net`. | `make checkall` & `make checkall-ci` green; `make xr-emu` boots MR & VR in IWER + passes PWA offline gate (`serviceWorkers: "block"` negative control) + build A→B update check; live HTTPS render verified on `table-war-xr.pardev.net`. |
| **P1 — Shared `@par/xr-workspace` Extensions, MR/VR Arena & Hand Tracking** | [`plans/phase-1-xr-toolkit-arena-and-hands.md`](plans/phase-1-xr-toolkit-arena-and-hands.md) | Upstream `createHandGestureRecognizer`, `createVelocityTracker`, and `extractArenaSurface` shipped in `~/Repos/mux-xr/packages/xr-workspace` (`0.5.0`) + `toolkit-release.json` updated; MR room-scan table/floor placement + persistent anchor + full VR arena + seated Table Distance/Height controls; unified Hand-Tracking (primary) & Touch Controller (secondary) input + War-Chest radial menu trigger. | `mux-xr` unit tests & checkall pass; `table-war-xr` `make checkall` & `make xr-emu` prove MR table/floor placement, VR mode entry, hand gestures (pinch, fist, pistol, thumb-index span), controller fallback, and War-Chest menu open/select. |
| **P2 — Core Combat Sim, Rapier Ragdolls, Dismemberment & MVP Loop** | [`plans/phase-2-combat-ragdoll-and-mvp-loop.md`](plans/phase-2-combat-ragdoll-and-mvp-loop.md) | Full playable MVP end-to-end with high-readability blockouts: endless waves (Goblin, Orc, Skeleton Sapper, Troll), 2D nav-grid with table-edge climbing + portal spawns, segment-destructible & repairable Wooden Fence/Wall, non-repairable Keep, pooled 6-body Rapier ragdolls + 5-seam dismemberment + pooled blood droplets/fading pools, Bare Hands (grab/throw/fist-smash), Spear, Bow & Arrow (thumb-index string + nock/draw), Handgun, War-Chest shop, and IndexedDB persistence (settings, high scores, meta-progression). | Pure-TS Vitest suite passes endless wave/nav-breach/economy/meta-progression tests; Rapier integration tests pass ragdoll pool recycling & sever seams; `make xr-emu` plays a multi-wave loop (build wall, breach, repair, kill with all 4 MVP weapons, reach game over & persist high score). |
| **P3 — Dark-Fantasy Art Direction & Blender 5.2.2 LTS Assets** | [`plans/phase-3-art-direction-and-blender-assets.md`](plans/phase-3-art-direction-and-blender-assets.md) | *(High-Capability Visual Model Gate)* Approved Higgsfield art bible, concepts, icons & launch art; Blender 5.2.2 LTS high-to-low modular Keep, Portal, Wooden Fence/Wall (3 damage states), Spear/Bow/Arrow/Handgun, War-Chest, VR dungeon war-table, and 4 dismemberment-ready rigged/animated enemy GLBs baked to KTX2/ORM, passing `make model-check`, `$validate-generated-assets`, independent `>=80/100` visual scores, and Paul's creative sign-off. | Every GLB passes `scripts/validate_glbs.py` (tris, bones, sealed limb/stump caps, ORM/sRGB encoding, KTX2 headers, zero coplanar overlaps) and `>=80/100` visual scoring; Paul signs off `docs/art-review-index.md` before P4 promotion. |
| **P4 — Stylized Rendering, Gore VFX, VR Hall & Spatial Audio** | [`plans/phase-4-rendering-gore-vfx-and-audio.md`](plans/phase-4-rendering-gore-vfx-and-audio.md) | Promoted Blender assets integrated with procedural PMREM lighting, MR shadow catchers + WebXR depth occlusion + portal aperture masks, dark-fantasy VR war-room world, stylized GPU-instanced blood splatter & fading pool decal shaders, weapon hit/impact VFX, dark-fantasy skinned War-Chest radial wheel, 100% shader precompilation behind load veil, `createImageBitmap` streaming, ~32 ElevenLabs spatial SFX (`audition.html`), and `suno-music-prompt.md` + adaptive music crossfader. | Zero first-frame shader hitches in profiling; `audition.html` passes codec/LUFS/peak/seam checks + owner approval; `make xr-emu` visual captures pass across MR & VR modes. |
| **P5 — Quest 3 Load Testing, Budget Tuning & MVP Release** | [`plans/phase-5-quest3-load-testing-and-release.md`](plans/phase-5-quest3-load-testing-and-release.md) | Measured MVP release candidate on physical Quest 3: systematic load-test sweeps (`?loadtest=`) varying live enemies, active ragdoll cap, severed limbs, blood decals, framebuffer scale, and foveation via `VrApi` + `ovrgpuprofiler` + `make quest-perf` to lock budgets holding **>30 FPS hard floor / 72 Hz target**; seated & standing MR + VR playtest verifying hand-tracking ergonomics (grab/throw, fist smash, thumb-index bow); Quest Library offline PWA install + build A→B update verification; live smoke on `https://table-war-xr.pardev.net/`. | Physical Quest 3 telemetry proves >30 FPS floor in every complete 1-second active bin at locked entity/ragdoll caps; offline Quest Library relaunch verified with Wi-Fi off; live HTTPS deploy green. |
| **P6 — Post-MVP Expansion (Arsenal, Fortifications, Traps & Dark Magic)** | [`plans/phase-6-post-mvp-arsenal-defenses-and-magic.md`](plans/phase-6-post-mvp-arsenal-defenses-and-magic.md) | Post-MVP content waves built on the modular MVP registries: **Weapons** (Machine Gun, Sword/Axe melee cleaving, Shotgun, Grenades), **Fortifications & Traps** (Chain-Link segment-destructible fence, Stone/Concrete walls, Spike Traps, Barbed Wire, Automated Ballista / Arcane Turret), and **Dark Magic** (hand-cast Fireball throw, Chain Lightning, Frost Nova), with matching Blender assets, ElevenLabs SFX, and Meta-Soul unlock tree integration. | Every expansion weapon/defense/spell passes unit tests, Blender `model-check`, IWER interaction walks, and Quest 3 FPS floor re-verification. |

---

## Risks

| Risk | Mitigation / Verification Proof |
| --- | --- |
| **Rapier3D ragdoll + dismemberment physics spikes Quest 3 CPU past 33 ms** when many enemies die simultaneously. | Two-state body architecture (1 kinematic collider while alive; pooled 6-body ragdolls only when grabbed/dead), strict pool caps (`10` active ragdolls, `20` severed parts) with oldest-first sleep/recycle, and empirical Phase 5 Quest 3 load testing (`?loadtest=`) to lock final caps per quality tier. |
| **Quest 3 optical hand-tracking loses the bow draw hand near the cheek or when hands overlap during arrow nocking.** | Generous `9 cm` magnetic nock snap zone on the thumb-index bowstring, `350 ms` tracking-loss pose/tension hold during draw, clean auto-release fallback on pinch open, and Touch controller parity as an instant fallback. Verified physically in P1/P5. |
| **Release-frame deceleration makes hand-tracked enemy throws drop lamely.** | `@par/xr-workspace` `createVelocityTracker` uses a 6-frame weighted peak-velocity window discarding the final 1–2 release-open frames, plus a slight ergonomic throw-assist impulse tuned on Quest 3. |
| **WebXR depth-sensing clips recessed rift portals or slows Adreno GPU.** | Apply `PortalOcclusion` aperture bypass masks on portal interiors; expose `Room Occlusion: Auto Depth / Room Mesh / Off` in Settings; benchmark depth-sensing cost in P5 `ovrgpuprofiler` sweeps. |
| **Dismembered meshes show hollow interiors or allocate GPU buffers mid-combat.** | Author every Blender enemy with pre-split sealed limb sub-meshes and hidden bloody stump caps toggled via visibility flags (zero runtime CSG/mesh slicing, zero shader recompiles, zero buffer allocations). Verified in `scripts/validate_glbs.py`. |
| **Persistent blood pools/decals cause transparent overdraw or clutter real tables.** | GPU-instanced `InstancedMesh` decals capped at `80` with `8–12 s` TTL fade-out and `depthWrite: false` + `polygonOffset`; Gore Intensity setting (`Full` / `Reduced`) in Settings. |
| **Upstream `@par/xr-workspace` changes break sibling projects (`mux-xr`, `tower-defense-xr`, `rogue-xr`, `portal-xr`) or CI.** | Strictly additive exports (`0.4.1 → 0.5.0`) with zero breaking changes to existing signatures, full Vitest suite in `mux-xr`, and exact SHA pinning in `toolkit-release.json` checked out by GitHub Actions CI. |
| **Smaller models mis-execute Blender modeling or shader aesthetics.** | Explicit `[MODEL: Gemini 4 Neon High / Opus 5.5 High]` routing tag on every visual/Blender/shader task in plans and Kanban cards, paired with automated `make model-check` and `>=80/100` visual review gates before runtime promotion. |

---

## Open Questions

1. **Final Empirical Quest 3 Pool Caps:** Initial caps (`24` live enemies, `10` active 6-body ragdolls, `20` severed parts, `400` blood droplets, `80` blood decals) will be locked empirically during Phase 5 Quest 3 load testing against the 72 Hz target and >30 FPS hard floor.
2. **Meta-Progression Balancing Curve:** Exact Meta Soul drop rates and unlock costs for P6 weapons/fortifications/magic will be finalized after P2 playtesting establishes average wave survival depth.
3. **Creative Sign-Offs:** Dark-fantasy style-reference board (P3), Blender models/rigs/dismemberment animations (P3), ElevenLabs SFX takes on `audition.html` (P4), and owner-generated Suno music takes (P4) remain explicitly gated on Paul's approval before runtime promotion.
