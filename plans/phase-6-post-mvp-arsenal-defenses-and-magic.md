# Phase 6 — Post-MVP Expansion (Arsenal, Fortifications, Traps & Dark Magic)

> **PRD Reference:** [`PRD.md`](../PRD.md) §Settled Design Decisions (`D14`), §Phases (P6)  
> **Depends On:** [`plans/phase-5-quest3-load-testing-and-release.md`](phase-5-quest3-load-testing-and-release.md) (`P5-T4` MVP shipped & Quest 3 budgets locked)  
> **Goal:** Expand **Table War XR** beyond the shipped MVP using the declarative content registries (`src/content/`) and Meta-Soul progression tree without refactoring core systems: add **Expanded Weapons** (Machine Gun, Sword/Axe melee cleaving, Shotgun, Grenades), **Expanded Fortifications & Automated Defenses/Traps** (segment-destructible Chain Link fence, Stone/Concrete walls, Spike Traps, Barbed Wire, Automated Ballista / Arcane Turret), and **Hand-Cast Dark Fantasy Magic** (Fireball palm-throw, Chain Lightning, Frost Nova), each with Blender 5.2.2 LTS assets, ElevenLabs SFX, IWER verification, and Quest 3 FPS-floor re-verification.

---

## Expansion Principles

- Every P6 item plugs directly into the existing `WeaponSpec` / `DefenseSpec` / `MetaTree` registries from `P2-T1` and unlocks via earned **Meta Souls** (then bought/equipped with in-run gold from the War-Chest).
- All 3D models, textures, and magic/explosion shaders follow the **Model-Tiered Execution Policy** (`[MODEL: Gemini 4 Neon High / Opus 5.5 High]`) and pass `make model-check` + `$validate-generated-assets` before promotion.
- No expansion feature may breach the physical Quest 3 **>30 FPS hard floor** locked in `P5-T2`.

---

## Tasks & Parallel Waves

### Wave 1 (Parallel Simulation & Mechanics Tracks — Standard / Smaller Model)

#### `P6-T1`: Expanded Weapon Mechanics (Machine Gun, Sword/Axe, Shotgun, Grenades)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-5-quest3-load-testing-and-release.md` (`P5-T4`)
- **Files to Create/Modify:**
  - Extend `src/content/weapons.ts` & `src/content/meta-tree.ts` with unlock entries.
  - `src/weapons/machine-gun.ts` — full-auto rapid-fire hand-cranked/runic dark-fantasy repeating gun (`triggerCurl > 0.60` sustained fire, heat/mag cycle, pooled tracer/shell stream, rapid crowd-shredding ragdoll knockback + multi-limb severing).
  - `src/weapons/melee-blade.ts` — **Sword & Battle Axe**: swept blade-edge collider tracked at `60 Hz`; high-velocity swing (`>= 1.8 m/s`) aligned to blade plane guarantees crisp limb/head cleaving on Goblins/Skeletons/Orcs and heavy stagger on Trolls.
  - `src/weapons/shotgun.ts` — dark-fantasy Blunderbuss/Shotgun: wide pellet cone (`7` swept pellets per blast) with massive close-range knockback + guaranteed torso/limb gibbing; two-hand pump or wrist-snap reload.
  - `src/weapons/grenade.ts` — **Alchemical Fire/Shrapnel Grenade**: pull pin/ignite via off-hand pinch, throw using `@par/xr-workspace` `createVelocityTracker.releaseVelocity()`, fuses for `2.2 s` (or impact mode) and blasts all enemies in `0.28 m` radius into flying dismembered ragdolls.
  - `tests/weapons-p6.test.ts` — deterministic unit & Rapier physics tests for all 4 weapons.
- **Verification:** `bun run test -- tests/weapons-p6.test.ts` passes; `make checkall` green.

#### `P6-T2`: Expanded Fortifications, Traps & Automated Defenses (Chain Link, Stone Wall, Spikes, Barbed Wire, Ballista/Turret)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-5-quest3-load-testing-and-release.md` (`P5-T4`)
- **Files to Create/Modify:**
  - Extend `src/content/defenses.ts` & `src/sim/defense-store.ts`:
    - **Chain-Link Fence (`0.22 m` segment):** high durability, allows arrows/bullets/spears to pass *through* while blocking enemies; 3 damage states (`intact` → `torn_mesh` → `collapsed_breach`).
    - **Reinforced Stone / Concrete Wall (`0.22 m` segment):** top-tier HP resistant to Goblin/Orc slashes (vulnerable mainly to Skeleton Sappers and Trolls); 3 damage states (`intact` → `cracked_masonry` → `rubble_breach`).
    - **Floor Spike Trap & Barbed Wire (`0.22 m` strip):** enemies walk *into* them (low nav-grid detour penalty), taking bleed DoT + `45%` movement slow + leg-sever risk while chewing through trap durability charges.
    - **Automated Ballista / Arcane Turret (capped at 4 active on tabletop to preserve hands-on combat feel & Quest 3 budget):** placed on table or atop reinforced walls, auto-tracks nearest enemy in range and fires pooled bolts/arcane orbs that still award reduced gold and trigger ragdoll kills.
  - `tests/defenses-p6.test.ts` — unit tests covering pass-through projectile rules on Chain Link, trap slow/bleed/charge depletion, Ballista targeting & cap (`<= 4`), and localized breach flow-field updates.
- **Verification:** `bun run test -- tests/defenses-p6.test.ts` passes; `make checkall` green.

#### `P6-T3`: Hand-Cast Dark Fantasy Magic & Spells (Fireball, Chain Lightning, Frost Nova)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-5-quest3-load-testing-and-release.md` (`P5-T4`)
- **Files to Create/Modify:**
  - `src/weapons/dark-magic.ts` — hand-gesture-first spellcasting (with Touch controller parity) using mana/cooldown meter on the hand gauntlet:
    - **Fireball:** open palm held upward (`openPalmUp`) conjures a crackling fireball over the palm (`0.35 s` charge); forward throw (`createVelocityTracker.releaseVelocity()`) hurls a ballistic explosive sphere that blasts packs into burning ragdolls.
    - **Chain Lightning:** two-hand pinch-pull or dominant finger-point channels an arc jumping across up to `4` enemies with electric stun and limb-pop finish.
    - **Frost Nova:** double-fist slam onto the tabletop emits a `0.35 m` freezing ring that encases enemies in brittle ice (`3.5 s`) — hitting frozen enemies with a fist, throw, or weapon shatters them cleanly into flying chunks!
  - `tests/dark-magic.test.ts` — deterministic tests covering mana/cooldowns, gesture disambiguation against War-Chest & bare-hand grab, chain-jump selection, and frozen-shatter bonus damage.
- **Verification:** `bun run test -- tests/dark-magic.test.ts` passes; `make checkall` green.

---

### Wave 2 (High-Capability Visual Assets, Shaders & ElevenLabs SFX — Parallel after Wave 1)

#### `P6-T4`: Phase 6 Blender 5.2.2 LTS Models, Custom Spell Shaders & War-Chest Icons
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P6-T1`, `P6-T2`, `P6-T3`
- **Workflow Skill:** `$art`, `$create-modular-3d-assets`, `$blender-kit-pieces`, `$validate-generated-assets`
- **Scope:**
  - Author Blender 5.2.2 LTS high-to-low KTX2/ORM GLBs for: Machine Gun, Sword, Battle Axe, Blunderbuss Shotgun, Alchemical Grenade, Chain-Link Fence (3 states with clean alpha-hashed/cutout wire mesh — no expensive double-side overdraw on Quest 3!), Stone/Concrete Wall (3 states), Spike Trap, Barbed Wire, and Automated Ballista/Arcane Turret.
  - Author GPU-instanced/uniform-driven VFX shaders for Fireball combustion + ember trail, Chain Lightning jagged ribbon, Frost Nova ice crystal ring + frozen enemy uniform tint, and Grenade shrapnel blast.
  - Generate matching Higgsfield RGBA War-Chest icons and compile `docs/art-review-p6.md` for Paul's sign-off before runtime promotion.
- **Verification:** `make model-check` + `$validate-generated-assets` + `>=80/100` visual scores pass; Paul approves batch before promotion.

#### `P6-T5`: Phase 6 ElevenLabs Spatial SFX Batch (~20 Cues)
- **Model Tier:** Standard / Smaller Model (plus Owner Creative Review)
- **Dependencies:** `P6-T1`, `P6-T2`, `P6-T3`
- **Workflow Skill:** `$create-game-audio-assets`, `$elevenlabs`
- **Scope:**
  - Generate ~20 ElevenLabs SFX cues (machine gun chatter, blade cleave/whoosh, shotgun boom, grenade fuse/blast, chain-link rattle/snap, stone wall crumble, spike impale, ballista crank/fire, fireball conjure/boom, lightning crackle, frost freeze & ice shatter), master to `-16 LUFS` / `≤ -1 dBTP`, and review on `audition.html`.
- **Verification:** Audio loudness/codec checks pass; Paul approves batch on `audition.html`.

---

### Wave 3 (Integration, Emulated XR & Quest 3 Perf Regression Gate)

#### `P6-T6`: Phase 6 Integration, IWER Verification & Quest 3 FPS-Floor Re-Verification
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P6-T4`, `P6-T5`
- **Scope:**
  - Wire promoted P6 assets, VFX, and SFX into `src/render/`, `src/audio/`, and the War-Chest meta-unlock UI.
  - Add `scripts/xr-emu/p6-expansion.spec.ts` exercising Machine Gun, Sword cleave, Shotgun, Grenade, Chain-Link arrow pass-through, Stone Wall breach, Spike Trap, Ballista turret, and all 3 Dark Magic spells in IWER.
  - Re-run physical Quest 3 `make quest-perf` stress run (with active Ballistas + Chain-Link + Fireball/Frost Nova + full ragdoll pool) confirming **>30 delivered FPS** holds in every complete 1-second active bin.
- **Verification:** `make checkall && make checkall-ci && make model-check && make xr-emu` green; Quest 3 telemetry appended to `docs/perf/quest3-loadtest-report.md`.

---

## Phase 6 Exit Criteria

- All post-MVP weapons, fortifications, traps, automated defenses, and Dark Magic spells are unlockable via Meta Souls, usable with hand tracking and Touch controllers, verified in IWER, and confirmed within the physical Quest 3 >30 FPS hard floor.
