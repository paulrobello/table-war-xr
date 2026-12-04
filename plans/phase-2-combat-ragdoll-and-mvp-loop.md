# Phase 2 — Core Combat Simulation, Rapier Ragdolls, Dismemberment & MVP Loop

> **PRD Reference:** [`PRD.md`](../PRD.md) §Settled Design Decisions (`D4`–`D10`), §Phases (P2)  
> **Depends On:** [`plans/phase-1-xr-toolkit-arena-and-hands.md`](phase-1-xr-toolkit-arena-and-hands.md) (`P1-T7` green)  
> **Goal:** Deliver the complete, playable endless-wave MVP loop end-to-end using clean, readable geometric blockouts: 2D nav-grid with table-edge climbing and portal spawns, segment-destructible & repairable Wooden Fence/Wall, non-repairable Keep, pooled 6-body Rapier3D ragdolls with 5-seam dismemberment, GPU-instanced blood splatter and TTL-fading pools, all 4 MVP weapons (Bare Hands grab/throw/fist-smash, Spear, Bow & Arrow thumb-index string + nock/draw, Handgun), 4 enemy archetypes (Goblin Raider, Orc Marauder, Skeleton Sapper, Troll Brute), War-Chest shop economy, and full IndexedDB persistence (settings, high scores, meta-progression).

---

## Pure-TS vs Rapier Boundary (Mandatory for Testability & Smaller-Model Clarity)

- `src/content/`, `src/nav/`, and `src/sim/` have **ZERO Three.js and ZERO Rapier WASM imports**. They run at deterministic `60 Hz` fixed steps in Vitest in milliseconds.
- `src/physics/` bridges `src/sim/` events into `@dimforge/rapier3d-compat` (`0.21.0`) for ragdolls, severed limbs, hand grab/throw trajectories, fist-smash impulses, spear impalement, and arrow ballistics, reporting collision/fall/sever impacts back into `src/sim/` via typed commands.

---

## Tasks & Parallel Waves

### Wave 1 (Parallel Pure-TS Content, Nav-Grid & Persistence)

#### `P2-T1`: Declarative Content Registries (Weapons, Fortifications, Enemies, Endless Waves & Meta Tree)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-1-xr-toolkit-arena-and-hands.md` (`P1-T7`)
- **Files to Create:**
  - `src/content/weapons.ts` — discriminated union `WeaponSpec` supporting MVP (`bare_hands`, `spear`, `bow_arrow`, `handgun`) and extensible slot types for P6 (`melee_blade`, `firearm_auto`, `shotgun`, `throwable_explosive`, `spell`). Includes in-run gold unlock cost, meta-unlock requirement (`metaUnlockedByDefault: true` for MVP weapons), damage, sever multiplier, impulse, and fire/reload timings.
  - `src/content/defenses.ts` — `DefenseSpec` for `wooden_fence` (`segmentWidth: 0.22 m`, `maxHp: 90`, `cost: 15`, `repairCostPerHp`) and `wooden_wall` (`segmentWidth: 0.22 m`, `maxHp: 240`, `cost: 40`, `repairCostPerHp`), with extensible tags for P6 (`chain_link`, `stone_wall`, `spike_trap`, `barbed_wire`, `ballista_turret`).
  - `src/content/enemies.ts` — `EnemyArchetypeSpec` for `goblin_raider`, `orc_marauder`, `skeleton_sapper`, and `troll_brute`: physical tabletop height (`0.13 m` – `0.26 m`), collider radius, HP, move speed, climb speed, wall DPS, Keep DPS, gold reward, meta-soul reward, grab resistance (`maxOneHandGrabHpRatio` — Troll requires soften/stagger before one-hand grab), sapper blast radius/wall damage, and 5 anatomical sever thresholds (`head`, `left_arm`, `right_arm`, `left_leg`, `right_leg`, plus `torso_split`).
  - `src/content/waves.ts` — deterministic endless wave generator `generateWavePlan(waveNumber: number, rng: SeededRng)` introducing Goblins on Wave 1, Orcs on Wave 2, Skeleton Sappers on Wave 3, Troll Brute mini-bosses on Wave 5 and every 3 waves thereafter, with smooth asymptotic spawn count capped at the active concurrency limit (`24` default) and escalating HP/mix.
  - `src/content/meta-tree.ts` — persistent Meta-Soul upgrades (`keep_max_hp`, `starting_gold`, `wall_durability`, plus P6 unlock nodes).
  - `tests/content-balance.test.ts` — validates monotonically positive stats, zero duplicate IDs, and deterministic wave schedules for waves 1–50.
- **Verification:** `bun run test -- tests/content-balance.test.ts` passes; `make checkall` green.

#### `P2-T2`: 2D Tabletop Nav-Grid (`64×64`), Breach Flow-Field & Edge-Climb Splines
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-1-xr-toolkit-arena-and-hands.md` (`P1-T7`)
- **Files to Create:**
  - `src/nav/nav-grid.ts` — `ArenaNavGrid` mapped onto `ArenaSurfaceSpec` (`width × depth`, cell resolution `~0.04 m`, max `64×64`):
    - Marks Keep footprint as Goal (`cost = 0`).
    - Rasterizes each intact defense segment (`segmentId`) into cells with high finite traversal weight (`cost = 18` for fence, `cost = 30` for wall) so Dijkstra flow-field naturally routes enemies *around* short barriers or through newly breached gaps, while enemies facing an enclosed perimeter march cleanly to the nearest blocking segment and stop in attack range of *that exact segment*.
    - `rebuildFlowField()` executes in `< 0.3 ms` whenever a segment is placed, repaired from rubble, or destroyed (never per frame).
    - `sampleDirection(x, z)` returns unit XZ heading plus `blockingSegmentId: string | null` when the immediate next cell belongs to an intact wall segment.
  - `src/nav/spawn-points.ts` — computes perimeter spawn anchors from `ArenaSurfaceSpec`:
    - **Climb Spawns:** sampled along `ArenaSurfaceSpec.climbEdges` (start point `0.18 m` below lip + `0.06 m` outward, crest point on lip, landing point `0.08 m` inward; `0.8 s` Hermite ascent spline).
    - **Portal Spawns:** `2–4` dark-fantasy portal locations along valid table/floor perimeter arcs (`>= 0.55 m` from Keep center, honoring seated front-180° preference when `seatedMode` is active).
  - `tests/nav-grid.test.ts` — tests enclosed wall ring (enemies target blocking segments), localized 1-segment breach (flow-field funnels nearby enemies through the exact breach cell while leaving intact segments standing), and climb-edge spline endpoints.
- **Verification:** `bun run test -- tests/nav-grid.test.ts` passes; rebuild benchmark asserts `< 1.0 ms` in Vitest.

#### `P2-T3`: Versioned IndexedDB Persistence (High Scores, Stats, Meta-Progression & Anchor Storage)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-0-foundation-and-deploy.md` (`P0-T3`)
- **Files to Create:**
  - `src/persist/db.ts` — unified versioned IndexedDB database (`table-war-xr-db`, v1) with stores: `settings`, `profile` (`metaSouls`, `unlockedNodes[]`, `upgradeLevels`, `lifetimeKills`, `lifetimeDismemberments`), `highScores` (top 20 endless runs: wave, score, kills, mode MR/VR, timestamp), and `anchors` (persistent MR anchor UUIDs).
  - `src/persist/export-import.ts` — schema-validated JSON backup export and safe import (rejects corrupt/unknown versions without clobbering existing data).
  - `tests/persist-db.test.ts` — Vitest + `fake-indexeddb` tests covering persistence across reloads, top-20 high-score sorting, meta-soul purchase validation (no negative balance), anchor UUID storage, and invalid JSON rejection.
- **Verification:** `bun run test -- tests/persist-db.test.ts` passes; `make checkall` green.

---

### Wave 2 (Core Simulation & Rapier Physics Pool — Parallel after Wave 1)

#### `P2-T4`: Authoritative Combat Simulation Engine (`src/sim/`)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P2-T1`, `P2-T2`
- **Files to Create:**
  - `src/sim/defense-store.ts` — modular defense placement (pinch-drag polyline auto-subdivided into `0.22 m` snapped segments), overlap/Keep-clearance check, per-segment HP, damage-state transitions (`intact` `>55%`, `splintered` `1..55%`, `breached` `0%`), repair action (restores damaged non-breached segments for gold; rebuilding breached slots costs full price), and event emitter (`segment_damaged`, `segment_breached`, `segment_repaired`).
  - `src/sim/combat-engine.ts` — fixed `60 Hz` deterministic simulation:
    - Single destructible **Keep** (`keepHp` initialized from base + meta upgrades; **rejects any repair action** per D5; `keepHp <= 0` triggers `game_over` + high-score & Meta-Soul payout).
    - Enemy lifecycle state machine: `spawning → climbing_edge → marching → attacking_segment → attacking_keep → grabbed → ragdoll_stunned → dead`.
    - Localized damage & dismemberment evaluator: accepts hit events `{ enemyId, zone: 'head' | 'torso' | 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg', damage, impulse, weaponId }`, determines kill/stagger/sever flags (`severedZones[]`), triggers Skeleton Sapper keg explosion (damages adjacent wall segments OR enemy pack if player threw the sapper!), and emits typed `SimEvent[]` for physics, audio, and blood VFX.
    - Endless wave director: wave prep countdown (with "Start Wave Early" bonus gold), active wave spawning across edge climbs + portals, brief intermission repair window, and scaling Meta-Soul milestone bonuses every 5 waves.
  - `tests/sim-engine.test.ts` — deterministic 15-wave automated simulation tests proving: Keep cannot be repaired, enemies stop at intact wall segments and breach only targeted segments without destroying the rest of the wall, breached gaps reroute enemies, Sapper explosions damage walls or enemy clusters when thrown, dismemberment flags trigger above threshold, and Keep destruction ends run cleanly with score/souls.
- **Verification:** `bun run test -- tests/sim-engine.test.ts` passes 100%; `src/sim/` confirmed zero `three` / `rapier` imports via lint rule or test check.

#### `P2-T5`: Rapier3D Physics World, Pooled 6-Body Ragdolls & 5-Seam Dismemberment
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P2-T1`, `P2-T4`
- **Files to Create:**
  - `src/physics/rapier-world.ts` — initializes `@dimforge/rapier3d-compat` (`0.21.0`), builds static table/arena floor colliders (plus lower room `floorY` catcher plane in MR so enemies thrown off a table fall and splatter on the real floor!), and steps deterministically at `60 Hz` (max 2 substeps/frame to prevent spiral-of-death on Quest 3).
  - `src/physics/ragdoll-pool.ts` — **pre-allocated Ragdoll Pool** (default `maxActiveRagdolls = 10`, configurable by Quality Tier / P5 load test):
    - Each ragdoll slot owns 6 Rapier dynamic bodies (`torso`, `head`, `left_arm`, `right_arm`, `left_leg`, `right_leg`) joined by 5 spherical impulse joints with calibrated twist/swing limits and linear/angular damping.
    - `activateFromEnemy(enemyPose, boneTransforms, initialImpulse)`: activates slot in place matching the enemy's current animation pose with zero pop.
    - `severLimb(slotId, zone, severImpulse)`: removes the specific Rapier joint, transfers that body into the **Severed Limb Pool** (`maxSeveredParts = 20`, oldest-first recycling), and returns the world seam position + normal for blood jet emission.
    - `update(dt)`: sleeps ragdolls below velocity threshold for `1.5 s`, fades/recycles settled corpses after `6–10 s` TTL, or immediately recycles the oldest settled/active ragdoll when the pool is full.
  - `src/physics/hand-colliders.ts` — kinematic Rapier colliders for left/right palms, closed fists, and equipped weapon hitboxes with swept collision detection against enemy hit-zones (preventing fast fist smashes or spear thrusts from tunneling through tiny `13 cm` goblins).
  - `tests/ragdoll-pool.test.ts` — Rapier3D WASM integration tests verifying pool exhaustion & oldest-first recycling (zero leak across 200 enemy deaths), 5-seam joint severing, table-edge fall impact detection, and fast-sweep hit registration.
- **Verification:** `bun run test -- tests/ragdoll-pool.test.ts` passes; `make checkall` green.

---

### Wave 3 (MVP Weapons, Gore Blockouts & End-to-End Wiring — Parallel after Wave 2)

#### `P2-T6`: MVP Weapon Controllers (Bare Hands, Spear, Bow & Arrow, Handgun)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P2-T4`, `P2-T5`, `plans/phase-1-xr-toolkit-arena-and-hands.md` (`P1-T6`)
- **Files to Create:**
  - `src/weapons/weapon-manager.ts` — owns active weapon state per hand, War-Chest equip swaps, and dispatches uniform combat hit/impulse events to `src/sim/` + `src/physics/`.
  - `src/weapons/bare-hands.ts`:
    - **Grab & Throw:** When `pinchActive || fistActive` transitions true within `0.075 m` magnetic radius of a grabbable enemy, transitions enemy to `grabbed`, attaches torso ragdoll body to hand anchor via damped spring/kinematic follow (limbs dangle physically!). On release, applies `createVelocityTracker.releaseVelocity()` (`×1.25` ergonomic tabletop assist) so enemies hurl cleanly into walls, into other enemies (bowling knockback!), or off the table edge to plummet to the floor.
    - **Fist Smash:** When `fistActive` and hand speed `>= 1.6 m/s`, enables swept fist impact volume; hitting an enemy or tabletop surface delivers high downward/directional smash impulse + `0.14 m` shockwave stagger/gib + heavy gore/dismemberment chance.
  - `src/weapons/spear.ts`:
    - Gripped in dominant hand (optional two-hand stabilization). Forward thrust (`speed >= 1.2 m/s` along shaft) skewers/impales up to `2` enemies onto tip sockets; sharp lateral wrist flick launches impaled ragdolls off. Overhand release throws spin-stabilized spear (`gravity + tip alignment`) that pins targets and recalls cleanly to hand after `1.2 s` or pinch-beckon.
  - `src/weapons/bow-arrow.ts` **(Exact User Spec):**
    - Bow hand (off-hand by default, or whichever hand forms `thumbIndexSpanActive`) anchors the miniature dark-fantasy bow directly between `thumbTip` and `indexTip`, rendering a taut dynamic bowstring from `thumbTip` → nock point → `indexTip`.
    - Draw hand pinching within `0.09 m` of string midpoint nocks an arrow; pulling back bends the string and scales draw tension (`0..1` over `0.06–0.38 m`).
    - **Occlusion Guard:** If draw hand loses tracking while `drawTension > 0.25`, freezes last valid draw vector for up to `350 ms` so cheek/headset occlusion never misfires; releases arrow on pinch-open or timeout.
    - Arrow flies via Rapier/ballistic sub-stepped ray-sweep, deals high crit/decapitation damage on head hit, pins killed enemies briefly, and sticks into wooden walls/surfaces for `5 s` before pooling.
  - `src/weapons/handgun.ts`:
    - Dominant hand `pistolPoseActive` aligns barrel to `aimDirection`; rising edge of `triggerCurl > 0.65` (hysteresis reset `< 0.35`) fires a high-impulse round (`8` rounds/mag), triggering muzzle kick, shell-casing ejection, high limb-sever impulse, and automatic `1.0 s` chamber reload (or instant quick wrist-flick down reload).
  - `src/weapons/wall-placer.ts` — when Wooden Fence, Wooden Wall, or Repair Tool is selected from the War-Chest, pinch-drag on the arena surface draws a live snapped polyline ghost of `0.22 m` segments (showing total gold cost and green/red validity), committing segments on release; Repair Tool pinch-taps damaged segments to restore HP for gold.
  - `tests/weapons-mvp.test.ts` — deterministic tests covering grab/throw velocity transfer, fist-smash threshold, spear impale limit & recall, bow thumb-index span + 350 ms occlusion hold + arrow release speed, handgun trigger hysteresis + reload, and wall-placer polyline subdivision.
- **Verification:** `bun run test -- tests/weapons-mvp.test.ts` passes; `make checkall` green.

#### `P2-T7`: High-Readability Blockout Renderer, Instanced Blood Pools & End-to-End Composition Root
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P2-T4`, `P2-T5`, `P2-T6`, `P2-T3`
- **Files to Create:**
  - `src/render/blockouts.ts` — locks exact physical meter dimensions (Keep `0.28×0.28×0.32 m`, Wall/Fence `0.22 m` wide × `0.11/0.16 m` tall, 4 enemy archetypes with color-coded 6-part ragdoll blockouts so dismemberment seams are visibly proven before Blender art in P3, 4 MVP weapons, and dark-fantasy rift portals). **These dimensions become the authoritative contract for Phase 3 Blender models.**
  - `src/render/blood-pool.ts` — zero-allocation `InstancedMesh` pools:
    - **Blood Splatter Droplets** (`max = 400`, ballistic gravity + surface splat trigger).
    - **Temporary Surface Blood Pools / Decals** (`max = 80`, flat surface-aligned decals with `polygonOffset`, scaling in over `0.25 s`, holding `8–10 s`, and smoothly fading alpha to `0` over `2 s` before returning to pool; respects `Settings.goreIntensity`).
  - `src/main.ts` — wires complete loop (`launch → place_base → prep → wave → intermission → game_over`), War-Chest shop, persistence save on run end / meta purchase, and `?perf` metrics reporting (`activeEnemies`, `activeRagdolls`, `activeDecals`).
- **Verification:** `make checkall` exits 0.

---

### Wave 4 (End-to-End IWER Playthrough Gate)

#### `P2-T8`: Phase 2 Multi-Wave Emulated XR Playthrough Verification
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P2-T7`
- **Files to Create:**
  - `scripts/xr-emu/p2-mvp-loop.spec.ts` — scripted IWER Quest 3 test walking the complete MVP loop:
    1. Enter MR, place Keep on elevated table, place 4 Wooden Fence + 2 Wooden Wall segments via pinch-drag.
    2. Start Wave 1: verify edge-climbing + portal enemies spawn, grab & throw a Goblin off the table edge, fist-smash an enemy (verify ragdoll activation + blood droplet & temporary pool spawn + pool fade-out after TTL).
    3. Buy/equip Spear, Bow & Arrow (verify thumb-index span + draw + arrow kill), and Handgun from the War-Chest.
    4. Allow an enemy / Skeleton Sapper to breach 1 wall segment while adjacent segments stay intact; verify enemy flow-field funnels through the breach; repair a damaged intact segment with gold.
    5. Let Keep reach 0 HP → verify `game_over` records high score + Meta Souls into IndexedDB and persists across reload.
- **Verification:** `make checkall && make checkall-ci && make xr-emu` all pass on local Metal GPU; screenshots archived under `output/xr-emu/p2/`.

---

## Phase 2 Exit Criteria

- Complete endless-wave MVP plays end-to-end with blockout geometry: Bare Hands (grab/throw/fist-smash), Spear, Bow & Arrow (thumb-index string), Handgun, segment-destructible & repairable Wooden Fence/Wall, non-repairable Keep, 4 enemy archetypes, table-edge climbing + portals, pooled 6-body Rapier ragdolls + 5-seam dismemberment, temporary blood pools, and IndexedDB high-score + meta-progression persistence.
- `make checkall`, `make checkall-ci`, and `make xr-emu` all pass.
