# Phase 3 — Dark-Fantasy Art Direction & Blender 5.2.2 LTS Assets

> **PRD Reference:** [`PRD.md`](../PRD.md) §Model-Tiered Execution Policy, §Quest 3 Initial Performance Budgets, §Asset Pipeline & Spend Boundary, §Phases (P3)  
> **Depends On:** [`plans/phase-2-combat-ragdoll-and-mvp-loop.md`](phase-2-combat-ragdoll-and-mvp-loop.md) (`P2-T7` locks exact physical meter dimensions in `src/render/blockouts.ts`)  
> **Goal:** Establish the lighter-stylized dark-fantasy art bible via Higgsfield, author every MVP 3D asset (Keep, Rift Portal, Wooden Fence/Wall × 3 damage states, Spear, Bow/Arrow, Handgun, War-Chest, VR Dungeon War-Table, and 4 dismemberment-ready rigged/animated enemies with pre-split sealed limb & bloody stump caps) in Blender 5.2.2 LTS (`high` + `low` `.blend`, Cycles ORM/normal bakes, KTX2/UASTC), enforce all budgets via `make model-check` and `$validate-generated-assets`, and secure Paul's creative sign-off in `docs/art-review-index.md` before Phase 4 runtime promotion.

---

## Verified Local Toolchain & Mandatory Routing

- **Visual / Modeling Model Requirement:** Every art-direction, Higgsfield concept/icon, Blender 5.2.2 LTS modeling/rigging/animation, and PBR texture task MUST be executed by **`Gemini 4 Neon (high effort)` or `Opus 5.5 (high effort)`**. Validation scripting (`P3-T3b`) and mechanical manifest hashing may run on a Standard / Smaller Model.
- **Blender:** `/Applications/Blender.app/Contents/MacOS/Blender` (**5.2.2 LTS**); live MCP bridge on TCP `9876` via `python3 ~/.claude/guides/blender-bl.py`.
- **KTX2 Encoder:** `~/.local/opt/ktx-software-4.4.2/bin/ktx` (**v4.4.2**) — UASTC q2, RDO, Zstd 18, generated mips, top-left glTF orientation (`rd`), `baseColor`/`emissive` as sRGB, `normal`/`ORM` as linear, normalized tangent normals.
- **Higgsfield CLI:** `/Users/probello/.nvm/versions/node/v24.18.0/bin/higgsfield` (`cinematic_studio_2_5`, `nano_banana_pro`, `image_background_remover`).
- **Meshy is NOT authorized.** Immutable sources stay in `assets-source/`; runtime promotion to `public/assets/` occurs only in `P4-T1` after owner approval.

---

## Dismemberment-Ready Character Authoring Contract (Blender → Three.js / Rapier)

Every enemy GLB (`goblin_raider`, `orc_marauder`, `skeleton_sapper`, `troll_brute`) MUST follow this exact node & mesh naming contract so Phase 2/4 dismemberment works with zero runtime mesh slicing or allocations:

- Armature root bones matching `src/physics/ragdoll-pool.ts` 6-body rig: `torso`, `head`, `arm_l`, `arm_r`, `leg_l`, `leg_r`.
- Pre-split, **watertight sealed sub-meshes** per detachable anatomical zone:
  - `mesh_torso` (skinned to `torso`, always visible while alive/ragdoll)
  - `mesh_head`, `mesh_arm_l`, `mesh_arm_r`, `mesh_leg_l`, `mesh_leg_r` (each watertight at its sever plane with painted bone/flesh cap UV island so detached limbs look solid in close-up VR!)
  - Hidden bloody stump caps parented to `torso` bone: `stump_neck`, `stump_shoulder_l`, `stump_shoulder_r`, `stump_hip_l`, `stump_hip_r` (default `visible = false`; toggled `visible = true` the instant that seam severs).
- Required NLA animation clips (exact lowercase names): `idle`, `run`, `climb_edge` (`0.8 s` loop/one-shot ascending table lip), `attack_wall`, `attack_keep`, `flinch`.

---

## Tasks & Parallel Waves

### Wave 1 (Art Direction Gate — Must Approve Before 3D Production)

#### `P3-T1`: Dark-Fantasy Style-Reference Board, Concept Sheets & Art Bible
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `plans/phase-2-combat-ragdoll-and-mvp-loop.md` (`P2-T7`)
- **Workflow Skill:** `$art`, `$create-game-key-art`
- **Scope:**
  - Generate ~6 master style-reference board explorations via Higgsfield `cinematic_studio_2_5` locking the **lighter-stylized dark-fantasy** miniature palette: readable hand-crafted oak timber, weathered mossy keep stone, forged dark iron with warm torchlight highlights, violet/crimson dimensional rifts, vibrant stylized enemy silhouettes that pop cleanly against real living-room tables in passthrough MR, and bright stylized crimson gore accents.
  - Generate 10 concept sheets locked to the approved style board: Keep Fortress, Dimensional Rift Portal, Wooden Fence & Wooden Wall (showing Intact / Splintered / Breached silhouettes), Spear + Arcane Thumb-Index Bow + Dark-Fantasy Flintlock/Revolver Handgun, and all 4 enemies (Goblin Raider, Orc Marauder, Skeleton Sapper with powder keg, Troll Brute).
  - Author `docs/art-bible.md` locking silhouette language, albedo value ranges (no pitch-black mud in MR), roughness/metallic targets, stylized gore palette, and exact meter dimensions from `src/render/blockouts.ts`.
  - Log full Higgsfield provenance, prompts, seeds, costs, and SHA-256 hashes under `assets-source/concepts/`.
- **Verification:** Provenance manifest & hash check pass; **Owner Checkpoint #1:** Paul approves `docs/art-bible.md` and concept sheets before 3D authoring begins.

---

### Wave 2 (Parallel 2D Art, PBR Material Library & Automated GLB/KTX2 Validator after `P3-T1`)

#### `P3-T2`: War-Chest UI Icons, PWA App Icons & Launch Key Art
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T1` (approved art bible)
- **Workflow Skill:** `$art`, `$create-game-key-art`
- **Scope:**
  - Generate ~16 high-contrast RGBA icons via Higgsfield `nano_banana_pro` + `image_background_remover`: Bare Hands, Spear, Bow & Arrow, Handgun, Wooden Fence, Wooden Wall, Repair Hammer, Start Wave, Settings, Gold Coin, Meta Soul, Gore Toggle, Seated Mode, plus locked P6 teaser icons (Machine Gun, Chain Link, Dark Magic).
  - Generate 2 Launch / PWA key art banners (16:9 launch hero + crisp 512×512 & maskable PWA icon master replacing P0 placeholders).
  - Pack War-Chest UI icons into an atlas + generate 192/512/maskable PWA icons with provenance manifest under `assets-source/ui/`.
- **Verification:** `$validate-generated-assets` passes alpha-matte, resolution, edge-halo, and provenance checks; queued for `P3-T8` owner review.

#### `P3-T3a`: Blender Shared Dark-Fantasy Tileable PBR Material Library
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T1` (approved art bible)
- **Workflow Skill:** `$create-tileable-pbr-materials`
- **Scope:**
  - Create checked-in `blender/materials.py` authoring reusable lighter-stylized dark-fantasy Cycles PBR materials (baked to sRGB `baseColor`/`emissive`, linear tangent `normal`, linear packed `ORM` R=AO / G=Roughness / B=Metallic): weathered oak timber, splintered raw wood, mossy keep stone, forged dark iron, leather grip, arcane bronze/violet runes, goblin/orc/troll stylized skin, aged bone, and glossy stylized crimson stump/gore cap material.
  - Export seamless tileable swatches + preview contact sheet under `assets-source/materials/`.
- **Verification:** Seamless tiling check + ORM channel range check pass; ready for all Wave 3 Blender generators.

#### `P3-T3b`: Automated KTX2 Encoder & Dismemberment-Aware GLB Validator (`make model-check`)
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P3-T1`
- **Files to Create:**
  - `scripts/assets/encode_ktx2.py` — wraps `~/.local/opt/ktx-software-4.4.2/bin/ktx` enforcing UASTC q2, RDO, Zstd 18, mips, `rd` orientation, exact sRGB vs linear color-space flags by texture role filename (`_baseColor`, `_emissive`, `_normal`, `_orm`).
  - `scripts/validate_glbs.py` & `tests/test_model_check.py` (modeled on `tower-defense-xr` and `rogue-xr/scripts/assets/asset-check.py`) — verifies:
    - Exact triangle, bone, material, and texture-resolution budgets per asset class (`PRD.md` table).
    - Positive-area coplanar overlap check, planar normal deviation check, neutral tangent normal `(0.5, 0.5, 1.0)` check, ORM R/G/B channel check, KTX2 header check, UV0 presence.
    - **Character Dismemberment Contract Check:** for enemy GLBs, asserts presence of all 6 sealed limb meshes (`mesh_torso`, `mesh_head`, `mesh_arm_l`, `mesh_arm_r`, `mesh_leg_l`, `mesh_leg_r`), all 5 stump caps (`stump_neck`, `stump_shoulder_l`, `stump_shoulder_r`, `stump_hip_l`, `stump_hip_r`), exact bone names, and all 6 required NLA clips (`idle`, `run`, `climb_edge`, `attack_wall`, `attack_keep`, `flinch`).
    - **Fortification 3-State Check:** asserts `intact`, `splintered`, and `breached` meshes match the `0.22 m` segment pitch within `±0.002 m`.
  - Wire `make model-check` in `Makefile` and `make checkall-ci`.
- **Verification:** `tests/test_model_check.py` passes positive & negative mutation tests (rejects missing stump cap, missing `climb_edge` clip, over-budget tris, wrong ORM encoding); `make checkall` green.

---

### Wave 3 (Blender 5.2.2 LTS 3D Production — Serial/Staged Workers per `blender-mcp.md`)

#### `P3-T4`: Keep Fortress, Dimensional Rift Portal, War-Chest & VR Dungeon Table (Blender)
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T3a`, `P3-T3b`
- **Workflow Skill:** `$create-modular-3d-assets`, `$blender-kit-pieces`
- **Scope:**
  - Author deterministic Blender 5.2.2 LTS Python generators (`blender/gen_keep.py`, `blender/gen_portal.py`, `blender/gen_war_chest.py`, `blender/gen_vr_table.py`) saving `high` + `low` `.blend` sources under `assets-source/` and exporting baked KTX2/ORM GLBs:
    1. **Dark-Fantasy Keep (`≤12,000 tris`, 2048 px KTX2):** crenellated miniature citadel with warm glowing arrow-slit windows, iron portcullis, banners, and damage-crumble vertex/uniform mask matching `0.28×0.28×0.32 m` blockout footprint.
    2. **Dimensional Rift Portal Frame (`≤3,000 tris`, 1024 px KTX2):** jagged runic obsidian archway with flush base & inner UV aperture plane aligned cleanly to `PortalOcclusion` plane (zero oblique passthrough seams).
    3. **War-Chest Prop (`≤2,500 tris`, 1024 px KTX2):** iron-banded wooden chest with hinged lid for menu/shop flourish.
    4. **VR Dungeon War-Table & Torch Sconces (`≤8,000 tris`, 2048 px KTX2):** heavy timber-and-stone tabletop arena (`1.4×1.0 m` play surface matching `createVirtualArenaSurface`) for `immersive-vr` mode.
  - Render fixed high-vs-low comparison sheets (front, isometric, detail, underside).
- **Verification:** `make model-check` + `$validate-generated-assets` pass; renders logged for `P3-T8`.

#### `P3-T5`: Modular Segment-Destructible Defenses — Wooden Fence & Wooden Wall (3 States Each)
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T3a`, `P3-T3b`
- **Workflow Skill:** `$create-modular-3d-assets`, `$blender-kit-pieces`
- **Scope:**
  - Author `blender/gen_defenses.py` producing exact `0.22 m`-pitch snap-linked modular segments sharing one 1024 px KTX2 ORM trim atlas per family for GPU instancing (`≤1,200 tris` per segment):
    1. **Wooden Fence:** `intact` (sharpened lashed stakes & cross-rails), `splintered` (cracked beams, missing stakes, bent bindings), `breached` (low shattered splinter pile + broken stubs that enemies walk cleanly over).
    2. **Wooden Wall:** `intact` (tall timber palisade with iron straps & bracing), `splintered` (heavily gashed timbers, cracked iron band, leaning planks), `breached` (collapsed timber rubble opening a crisp walkable gap).
    3. **Snap Corner Post & Splinter Debris Pieces** (`≤300 tris` each) for clean corners and impact wood-chip particle instancing.
- **Verification:** `make model-check` verifies `0.22 m` pitch alignment, tri budgets, ORM channels, and zero coplanar overlaps; high/low renders logged for `P3-T8`.

#### `P3-T6`: MVP Hand-Held Weapons — Spear, Arcane Thumb-Index Bow & Arrow, Dark-Fantasy Handgun
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T3a`, `P3-T3b`
- **Workflow Skill:** `$create-modular-3d-assets`
- **Scope:**
  - Author `blender/gen_weapons.py` exporting `≤3,500 tris` each, 1024 px KTX2 ORM, with verified grip/muzzle/nock socket empties matching `src/weapons/`:
    1. **Dark-Iron Spear:** rune-etched ashwood shaft, barbed broadhead blade, leather grip wrap (`gripSocket`, `tipSocket`, `impaleSocket0`, `impaleSocket1`).
    2. **Miniature Arcane Bow & Arrow:** stylized curved dark-wood & bronze bow limbs anchored cleanly between thumb tip and index tip (`thumbSocket`, `indexSocket`, `stringMidSocket`), plus matching fletched steel-tipped **Arrow** (`≤600 tris`, instancable).
    3. **Dark-Fantasy Revolver / Flintlock-Revolver Handgun:** sculpted dark iron barrel, brass cylinder, carved grip (`gripSocket`, `muzzleSocket`, `ejectSocket`, animated `hammer`/`cylinder` pivots) plus brass **Shell Casing** (`≤180 tris`, instancable).
- **Verification:** `make model-check` verifies socket transforms, tri/material budgets, and KTX2 headers; high/low + first-person grip renders logged for `P3-T8`.

#### `P3-T7`: Rigged, Animated & Dismemberment-Ready Dark-Fantasy Enemies (`P3-T7a` + `P3-T7b`)
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T3a`, `P3-T3b`
- **Workflow Skill:** `$create-rigged-character-assets`
- **Sub-tasks (run serially against Blender MCP per `blender-mcp.md`):**
  - **`P3-T7a` — Goblin Raider & Skeleton Sapper:**
    - **Goblin Raider** (`≤3,500 tris`, `≤24 bones`, 1024 px KTX2 ORM, `0.13 m` height): hunched silhouette, pointed ears, jagged rusty dagger, loincloth; all 6 sealed limb sub-meshes + 5 bloody stump caps + 6 NLA clips (`idle`, `run`, `climb_edge`, `attack_wall`, `attack_keep`, `flinch`).
    - **Skeleton Sapper** (`≤4,000 tris`, `≤24 bones`, 1024 px KTX2 ORM, `0.15 m` height): stylized grinning skull, ribcage, tattered hood, carrying a sputtering dark-iron powder keg (`kegSocket` detachable on grab/throw!); all 6 sealed limb sub-meshes + 5 bone-shatter stump caps + 6 NLA clips.
  - **`P3-T7b` — Orc Marauder & Troll Brute:**
    - **Orc Marauder** (`≤5,500 tris`, `≤24 bones`, 1024 px KTX2 ORM, `0.17 m` height): heavy horned pauldrons, brutal cleaver, muscular stylized silhouette; all 6 sealed limb sub-meshes + 5 bloody stump caps + 6 NLA clips.
    - **Troll Brute** (`≤9,500 tris`, `≤24 bones`, 1024 px KTX2 ORM, `0.26 m` height): towering mossy stone-skinned mini-boss with iron-spiked tree-trunk club, glowing eyes, tusked jaw; all 6 sealed limb sub-meshes + 5 gore stump caps + 6 NLA clips.
- **Verification:** `make model-check` passes the full Dismemberment Character Contract (6 sealed limbs, 5 stump caps, exact bone hierarchy, 6 clips) + `$validate-generated-assets`; turntable + dismembered-pose + climb-clip preview renders logged for `P3-T8`.

---

### Wave 4 (Batch Audit, Independent Visual Scoring & Owner Sign-Off — Blocks `P4-T1`)

#### `P3-T8`: Hash-Bound Asset Audit, Independent `>=80/100` Visual Scoring & Owner Sign-Off
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P3-T2`, `P3-T4`, `P3-T5`, `P3-T6`, `P3-T7a`, `P3-T7b`
- **Workflow Skill:** `$validate-generated-assets`
- **Scope:**
  - Compile `docs/art-review-index.md` indexing every P3 2D & 3D asset with: fixed high/low renders, turntable & severed-limb renders, measured tri/bone/material/texture-memory budgets, SHA-256 hashes, independent `>=80/100` visual scores (`blender-kit-pieces`), and explicit owner approval checkboxes.
  - Present the complete review pack to Paul and record sign-off before promoting any asset into `public/assets/` in `P4-T1`.
- **Verification:** Every asset scores `>=80/100` and passes `make model-check` + `$validate-generated-assets`; Paul signs off `docs/art-review-index.md`.

---

## Phase 3 Exit Criteria

- `docs/art-bible.md` and `docs/art-review-index.md` hold complete provenance, SHA-256 hashes, budget compliance, renders, and `>=80/100` visual scores for every MVP 2D & 3D asset.
- `make model-check` passes cleanly on all GLBs and enforces the 6-limb / 5-stump dismemberment contract.
- Paul signs off the MVP asset batch authorizing Phase 4 runtime promotion.
