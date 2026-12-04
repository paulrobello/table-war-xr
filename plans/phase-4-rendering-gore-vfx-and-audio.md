# Phase 4 — Stylized Rendering, Gore VFX, VR Hall & Spatial Audio

> **PRD Reference:** [`PRD.md`](../PRD.md) §Model-Tiered Execution Policy, §Settled Design Decisions (`D1`, `D11`, `D13`), §Phases (P4)  
> **Depends On:** [`plans/phase-3-art-direction-and-blender-assets.md`](phase-3-art-direction-and-blender-assets.md) (`P3-T8` owner sign-off)  
> **Goal:** Promote all approved Blender KTX2/ORM GLBs and Higgsfield icons into `public/assets/`, build the stylized dark-fantasy Three.js rendering pipeline (procedural PMREM + dynamic shadows + MR shadow catchers + WebXR depth/portal occlusion + dark-fantasy VR war-room world), author punchy GPU-instanced blood splatter, temporary fading blood pools, dismemberment stump/spray VFX, weapon hit VFX, and dark-fantasy War-Chest radial skinning, eliminate runtime shader hitches via precompilation + `createImageBitmap` streaming, and ship ~32 ElevenLabs spatial SFX cues (`audition.html`) plus the `suno-music-prompt.md` adaptive soundtrack system.

---

## Tasks & Parallel Waves

### Wave 1 (Asset Promotion, Streaming Loader & Audio Generation Prep — Parallel)

#### `P4-T1`: Runtime Asset Promotion, KTX2/GLB Loader, Off-Thread Decode & Shader Precompilation Veil
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-3-art-direction-and-blender-assets.md` (`P3-T8` owner sign-off)
- **Files to Create/Modify:**
  - Promote approved P3 GLB/KTX2/atlas/PWA-icon derivatives into `public/assets/` with `public/assets/manifest.json` (hashes verified in `make checkall-ci`).
  - `src/render/asset-loader.ts` — configures `GLTFLoader` + `KTX2Loader` (bundled local transcoder under `public/basis/`, zero CDN fetches, offline PWA precached), decodes textures via `createImageBitmap`, spreads large GPU buffer uploads across frames (`<= 2` uploads/frame), and shares cloned `SkeletonUtils` rigs cleanly across enemy pool instances.
  - `src/render/precompile.ts` — renders a dark-fantasy translucent loading veil while calling `renderer.compileAsync(scene, camera)` across every enemy, wall damage state, weapon, portal, blood droplet, and blood decal shader variant so **zero runtime shader links** occur during XR combat (`webxr.md`).
  - Update `scripts/build-version.ts` precache manifest so every promoted GLB/KTX2/basis/audio file is verified present for offline PWA launch.
- **Verification:** `make checkall && make checkall-ci` pass; unit/IWER check confirms zero uncompiled materials after load veil clears.

#### `P4-T2`: ElevenLabs Spatial SFX Generation (~32 Cues) & `audition.html` Review Harness
- **Model Tier:** Standard / Smaller Model (plus Owner Creative Review)
- **Dependencies:** `plans/phase-2-combat-ragdoll-and-mvp-loop.md` (`P2-T7`)
- **Workflow Skill:** `$create-game-audio-assets`, `$elevenlabs`
- **Scope:**
  - Generate ~32 dark-fantasy SFX cues via ElevenLabs (`eleven_text_to_sound_v2`) under immutable `assets-source/audio/sfx/`:
    - Bare hands: grab grunt/cloth, throw whoosh, heavy fist smash crunch, enemy splat on table/floor (4)
    - Gore/dismemberment: bone snap/limb sever × 2, wet blood splatter burst × 2 (4)
    - Weapons: spear thrust/impale, spear throw whoosh + recall chime, bow wood creak draw, bowstring twang + arrow impact, handgun dark-powder crack + reload click + shell clink (8)
    - Defenses & Keep: wood fence hit/splinter, wood wall collapse/breach, hammer repair tap, Keep stone impact, Keep low-HP war horn (5)
    - Enemies & Portals: Goblin cackle/death, Orc roar/death, Skeleton rattle + powder-keg fuse/explosion, Troll bellow/heavy stomp, dimensional rift tear + ambient hum (7)
    - UI / Economy: gold coin clink, War-Chest lid open/close, radial tick/confirm, wave horn (4)
  - Master all cues (`-16 LUFS` target, `≤ -1 dBTP` true peak, Opus + MP3 fallback), record provenance/hashes, and build `audition.html` (modeled on `tower-defense-xr` / `portal-xr`) to audition every cue individually and in layered combat stress playback.
- **Verification:** Automated loudness/peak/codec validator passes; Paul approves SFX batch on `audition.html` before promotion to `public/assets/audio/`.

#### `P4-T3`: Suno Dark-Fantasy Music Prompt Pack (`suno-music-prompt.md`) & Adaptive Crossfade Audio Engine
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `plans/phase-2-combat-ragdoll-and-mvp-loop.md` (`P2-T7`)
- **Workflow Skill:** `$create-game-audio-assets` + `~/.claude/guides/suno.md`
- **Files to Create:**
  - `suno-music-prompt.md` — Suno Custom v6 prompts engineered for midrange/transient headroom (so Quest 3 speakers never muddy spatial SFX) covering 6 cues: (1) Launch/Prep Dark Tavern War-Room loop, (2) Early Wave Skirmish loop, (3) Mid Wave Siege loop, (4) Heavy Troll Onslaught loop, (5) Wave Milestone stinger, (6) Keep Fallen defeat stinger. Includes mastering import script (`scripts/import-suno-batch.py` modeled on `audio-probe-xr`) to convert owner-generated Suno WAVs into seamless Opus + MP3 loops.
  - `src/audio/spatial-audio.ts` — Web Audio `AudioContext` + `PannerNode` (HRTF spatialization synced to XR listener pose), per-class voice pool caps (e.g., max 4 simultaneous gore splats, max 3 wood impacts), priority ducking (Keep alarm / Sapper blast > weapon fire > ambient), and smooth 2.0 s crossfader between music intensity layers (falling back gracefully to silence/procedural bed until owner WAVs are dropped in).
  - `tests/spatial-audio.test.ts` — verifies voice-cap enforcement, priority ducking, volume settings wiring, and crossfade state machine.
- **Verification:** `bun run test -- tests/spatial-audio.test.ts` passes; `suno-music-prompt.md` ready for owner Suno generation.

---

### Wave 2 (High-Capability Visual Rendering, Shaders, Gore VFX & VR World — Parallel after `P4-T1`)

#### `P4-T4`: Stylized Dark-Fantasy Renderer, MR Shadow Catchers, Portal Shader & VR War-Room Environment
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P4-T1`
- **Files to Create/Modify:**
  - `src/render/lighting.ts` — procedural PMREM dark-fantasy warm-torch + cool-moonlight IBL, 1 directional key light casting crisp `1024×1024` PCF shadows onto the Keep, walls, enemies, and real-world MR shadow-catcher plane, plus 2 pooled transient point lights (muzzle flash, Sapper keg explosion, portal surge).
  - `src/render/portal-shader.ts` — custom GLSL stylized dark-fantasy dimensional rift shader (swirling violet/crimson arcane vortex with recessed parallax interior, animated edge runes, uniform-driven spawn pulse, integrated cleanly with `PortalOcclusion` and WebXR depth-occlusion aperture bypass so real walls/tables never clip the portal interior).
  - `src/render/vr-war-room.ts` — registered custom world in `@par/xr-workspace` `createEnvironmentController`: atmospheric stylized dark-fantasy stone war-room hall surrounding the Blender dungeon war-table (flickering wall-sconce torch shaders, vaulted arches, banners, subtle dust motes, `setAccent` support, zero runtime shader compiles, strictly within Quest 3 draw/tri budgets).
  - `src/render/entity-renderer.ts` — replaces P2 geometric blockouts with promoted Blender Keep (uniform-driven damage crack progression), instanced 3-state Wooden Fence/Wall segments, skinned/animated enemies transitioning seamlessly frame-for-frame into the 6-body Rapier ragdoll + sealed limb/stump-cap dismemberment visuals, and promoted Spear, Arcane Thumb-Index Bow (with dynamic glowing sinew string & nocked arrow), and Handgun.
- **Verification:** `make checkall` passes; visual inspection renders in `make xr-emu` confirm crisp silhouettes over passthrough MR and inside the VR War-Room with zero shader warnings.

#### `P4-T5`: Stylized Gore, Blood Splatter Particles, Temporary Fading Blood Pools & Weapon/Impact VFX
- **Model Tier:** `[MODEL: Gemini 4 Neon High / Opus 5.5 High]`
- **Dependencies:** `P4-T1`, `P4-T4`
- **Files to Create:**
  - `src/render/gore-vfx.ts` — upgrades P2's `blood-pool.ts` into stylized dark-fantasy gore VFX strictly using zero-allocation `InstancedMesh` pools and uniform/attribute-driven shaders:
    - **Directional Blood Jets & Droplets (`max = 400`):** velocity-stretched stylized crimson droplets bursting from severed limb stumps, fist smashes, arrow impacts, and bullet exits; spawns surface pools on table/floor contact.
    - **Glossy Temporary Surface Blood Pools (`max = 80`):** custom organic multi-lobe stylized splatter decal shader (seeded per-instance noise variation, subtle specular wet sheen reacting to the key light, smooth organic spread-in over `0.25 s`, `8–12 s` hold, and clean edge-dissolve fade-out over `2.0 s` so real tables stay clean). Respects `Settings.goreIntensity` (`full` vs `reduced`).
    - **Wood Splinter & Powder-Keg Explosion Pool (`max = 250`):** GPU-instanced splinter chunks bursting when walls crack/breach + stylized fiery smoke-and-ember burst on Skeleton Sapper keg detonations.
    - **Fist Smash Shockwave & Weapon Impact VFX:** crisp tabletop impact ring on fist smash, handgun muzzle flash + brass shell ejection + smoke puff, glowing arrow flight trail, and spear impale/recall shimmer.
  - `src/xr/war-chest-theme.ts` — applies a custom Dark-Fantasy `RadialMenuTheme` (forged iron/obsidian segments, warm amber/gold selection highlight, promoted Higgsfield RGBA War-Chest icon badges) to `@par/xr-workspace`'s `createXrRadialMenu` while preserving toolkit input semantics (`webxr.md`).
- **Verification:** `make checkall` passes; stress-scene test spawns 10 simultaneous dismemberments + 80 decals with zero allocations and verifies clean TTL fade-out back to 0 active decals.

---

### Wave 3 (Full Visual & Audio Integration Gate)

#### `P4-T6`: Wire Audio/VFX Integration & Full Visual IWER Capture Gate
- **Model Tier:** Standard / Smaller Model
- **Dependencies:** `P4-T2`, `P4-T3`, `P4-T4`, `P4-T5`
- **Scope:**
  - Connect every `SimEvent` (`enemy_grabbed`, `enemy_thrown`, `fist_smash`, `limb_severed`, `blood_splat`, `weapon_fire`, `wall_damaged`, `wall_breached`, `wall_repaired`, `keep_hit`, `sapper_explode`, `wave_start`, `game_over`) to both `src/audio/spatial-audio.ts` and `src/render/gore-vfx.ts`.
  - Add `scripts/xr-emu/p4-visual-and-audio.spec.ts` capturing MR + VR screenshots across key moments (Keep + intact walls, thumb-index bow draw, fist smash + severed limbs + blood pools, wall breach rubble, VR War-Room hall, themed War-Chest radial wheel) and asserting zero shader hitches, draw calls `<= 180`, and zero console/WebGL errors.
- **Verification:** `make checkall && make checkall-ci && make xr-emu` all pass on local Metal GPU; visual captures saved under `output/xr-emu/p4/`.

---

## Phase 4 Exit Criteria

- Every promoted Blender GLB, KTX2 material, Higgsfield icon, stylized gore/portal shader, VR War-Room hall, and ElevenLabs SFX bank runs seamlessly in MR and VR with zero first-frame shader compilation hitches.
- `audition.html` audio validation and owner SFX sign-off complete; `suno-music-prompt.md` ready (and owner Suno tracks mastered when provided).
- `make checkall`, `make checkall-ci`, `make model-check`, and `make xr-emu` all pass cleanly.
