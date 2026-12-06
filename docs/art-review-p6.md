# Table War XR — Phase 6 Art & Shader Review Index (`P6-T4`)

> **Status: OWNER_SIGN_OFF: APPROVED (2026-12-05, 10:11 PM PST).** Paul Robello approved all 14 Phase 6 GLBs, 27 KTX2 textures, `magic-shaders.ts`, and all 11 new Phase 6 Higgsfield War-Chest RGBA icons in [§6 Owner Sign-Off](#6-owner-sign-off) for `P6-T6` runtime promotion into `public/assets/`.
>
> **Higgsfield P6 War-Chest Icons:** Deferred pending separate paid-credit confirmation (`0` Higgsfield credits spent in this pass; see [§5 Phase 6 War-Chest Icons](#5-phase-6-war-chest-icons-pending-paid-credit-confirmation)).
>
> Compiled 2026-12-05 on branch `feat/p6-t4`. Every GLB, KTX2, `.blend`, and render SHA-256 below was computed directly from disk bytes and reconciled against `assets-source/p6-weapons/manifest.json` (25/25 match) and `assets-source/p6-defenses/manifest.json` (16/16 match).

## 1. Gate Evidence

| Gate | Command | Result |
| --- | --- | --- |
| P6 GLB + KTX2 full pixel validation | `python3 scripts/validate_glbs.py --manifest assets-source/p6-weapons/manifest.json --manifest assets-source/p6-defenses/manifest.json` | Pass: 14 runtime GLBs + 27 KTX2 textures (including full UASTC -> RGBA8 pixel, normal unit-length, ORM range, socket, and `0.22 m` pitch checks) |
| P6 spell shader unit suite | `bun run test -- tests/magic-shaders.test.ts` | Pass: 9/9 tests (program cache keys, GLSL contracts, pool ceilings, lifecycles, frozen tint `onBeforeCompile`, zero-allocation `update(dt)`) |
| MVP model check | `make model-check` | Pass |
| Fast local gate | `make checkall` | Pass |
| CI-parity gate | `make checkall-ci` | Pass (includes `gitleaks dir . --redact --no-banner`) |
| Hash reconciliation | `assets-source/p6-{weapons,defenses}/manifest.json` vs disk | 41 / 41 match (14 GLBs + 27 KTX2) |

**Texture-memory method.** GPU memory assumes UASTC transcodes to ASTC 4x4 / BC7 at 1 byte/texel with the full mip chain (`1024x1024` = `1.33 MiB` per map; 4 maps = `5.33 MiB`, 3 maps = `4.00 MiB`). Defense atlases are shared across families and counted once at runtime, not per placed segment.

**Scores.** Scores below are an independent visual review of the committed high-vs-low and progression renders against [`docs/art-bible.md`](art-bible.md) (`moss-bastion` palette, silhouette readability at Quest 3 passthrough tabletop scale, and `>= 80/100` quality floor). They are not owner approval.

---

## 2. Phase 6 Hand-Held Weapons (`blender/gen_p6_weapons.py`)

Generator: [`blender/gen_p6_weapons.py`](../blender/gen_p6_weapons.py) (importing [`blender/materials.py`](../blender/materials.py)).
Lineup render: [`p6_arsenal_lineup.png`](../assets-source/p6-weapons/renders/p6_arsenal_lineup.png) (`bcfd0274ebd8f85f…`).
Manifest & provenance: [`manifest.json`](../assets-source/p6-weapons/manifest.json) · [`provenance.json`](../assets-source/p6-weapons/provenance.json).

| Asset | High tris | LOD0 tris / ceiling | Materials / ceiling | Sockets | KTX2 map / ceiling | KTX2 GPU memory | GLB SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `machine_gun` | 11,324 | **1,624** / 3,500 | 1 / 1 | 4 (`gripSocket`, `muzzleSocket`, `ejectSocket`, `drumSocket`) | 1024 / 1024 px | 4 maps, 5.33 MiB | `e11b0e8ae92003e2ce1bbc4845d7060f4069af9094bed795a713ece990a0d8f1` |
| `sword` | 32,584 | **1,528** / 3,500 | 1 / 1 | 3 (`gripSocket`, `bladeStartSocket`, `bladeTipSocket`) | 1024 / 1024 px | 4 maps, 5.33 MiB | `82d725859b0d4022915554fae703f33d6ffd491f9da30ace79762dfe59d5f71f` |
| `battle_axe` | 23,508 | **1,256** / 3,500 | 1 / 1 | 3 (`gripSocket`, `bladeStartSocket`, `bladeTipSocket`) | 1024 / 1024 px | 4 maps, 5.33 MiB | `80b050e3a6dabbf0d76f9038cb58dbbfa87c2825981adc5f5dcfc8a8ce3fa20c` |
| `shotgun` | 11,596 | **1,212** / 3,500 | 1 / 1 | 4 (`gripSocket`, `muzzleSocket`, `pumpSocket`, `ejectSocket`) | 1024 / 1024 px | 4 maps, 5.33 MiB | `1a35305a0d74e0fd9e6d332271a28fec6a94c7789378c3ed91a51a700eab9c40` |
| `grenade` | 5,676 | **668** / 2,000 | 1 / 1 | 3 (`gripSocket`, `fuseSocket`, `pinSocket`) | 1024 / 1024 px | 4 maps, 5.33 MiB | `6094b25393b04000c0b31d77c470cc70f8903bebedf06ef9a2cdfc3120906936` |

| Asset | Fixed high-vs-low render | Source `.blend` (high / low) | Score |
| --- | --- | --- | ---: |
| `machine_gun` | [`machine_gun_high_vs_low.png`](../assets-source/p6-weapons/renders/machine_gun_high_vs_low.png) | `864d98d922d68a2d…` / `02babbde713e781e…` | **86** |
| `sword` | [`sword_high_vs_low.png`](../assets-source/p6-weapons/renders/sword_high_vs_low.png) | `4b07ea4877fa588c…` / `4045213ca2ae465d…` | **89** |
| `battle_axe` | [`battle_axe_high_vs_low.png`](../assets-source/p6-weapons/renders/battle_axe_high_vs_low.png) | `2221a2c90d7abd98…` / `7e98f141ba1829a1…` | **87** |
| `shotgun` | [`shotgun_high_vs_low.png`](../assets-source/p6-weapons/renders/shotgun_high_vs_low.png) | `f21fbca66b7d10bf…` / `29da17f0a2278d6a…` | **86** |
| `grenade` | [`grenade_high_vs_low.png`](../assets-source/p6-weapons/renders/grenade_high_vs_low.png) | `00660dbf6241d4d5…` / `f1687420cab1269c…` | **85** |

- **`machine_gun` — 86/100.** Triple-barrel cluster, fluted brass cooling shroud, underslung rotary 45-round drum, side hand-crank, leather pistol grip, oak brace stock, and glowing amber rune vent strip read cleanly as a dark-fantasy repeating gun. Low (1,624 tris) preserves the fluted shroud and drum silhouette closely. The receiver flank is clean and blocky in line with `handgun`.
- **`sword` — 89/100.** Exact `0.30 m` blade (`bladeStartSocket` at `z = 0.04 m` to `bladeTipSocket` at `z = 0.34 m`, matching `MELEE_BLADE_GEOMETRY.sword`), swept gothic crossguard, spiral leather wrap, faceted pommel, and crisp amber-glowing runic fuller running cleanly down both high and low LOD0. Best visual parity in the weapon batch.
- **`battle_axe` — 87/100.** Exact `0.14 m` bearded crescent cutting edge (`z = 0.20..0.34 m`, matching `MELEE_BLADE_GEOMETRY.battle_axe`) with rear armor-piercing spike, top brass finial, glowing cheek runes, and spiral leather grip. High and low match nearly identically at 1,256 tris.
- **`shotgun` — 86/100.** Flared brass-rimmed blunderbuss bell muzzle, ribbed oak pump fore-end centered at `pumpSocket` (`z = 0.15 m`, matching `SHOTGUN_FORE_END_OFFSET_METERS`), cocked hammer, brass rune side plate, and trigger guard. Low-poly barrel silhouette is clean at 1,212 tris.
- **`grenade` — 85/100.** Ribbed cast-iron fragmentation sphere, glowing amber-runed brass equatorial belt, top brass fuse collar, distinct pull-ring safety pin (`pinSocket`), and curved alchemical fuse (`fuseSocket`). High-to-low normal bake retains the fragmentation ribs cleanly at 668 tris.

---

## 3. Phase 6 Fortifications, Traps & Automated Ballista (`blender/gen_p6_defenses.py`)

Generator: [`blender/gen_p6_defenses.py`](../blender/gen_p6_defenses.py) (importing [`blender/materials.py`](../blender/materials.py)).
Shared 1024 px trim atlases (`9.33 MiB` total GPU memory for all 9 defense GLBs): [`p6_defense_atlases.png`](../assets-source/p6-defenses/renders/p6_defense_atlases.png) (`6be66702a691f1e3…`).
Sources: [`p6_defenses_high.blend`](../assets-source/p6-defenses/blend/p6_defenses_high.blend) (`0eb61a41d10b2201…`), [`p6_defenses_low.blend`](../assets-source/p6-defenses/blend/p6_defenses_low.blend) (`d91eb56fd8b1aa8a…`).
Manifest & provenance: [`manifest.json`](../assets-source/p6-defenses/manifest.json) · [`provenance.json`](../assets-source/p6-defenses/provenance.json).

**Quest 3 Chain-Link Overdraw Policy:** `chain_link_{intact,torn_mesh,collapsed_breach}` all bind `TW_P6DEF_ChainLinkMaskAtlas` with `alphaMode: "MASK"`, `alphaCutoff: 0.5`, and `doubleSided: false`. Wire sheets are modeled as two single-sided cutout cards offset `2.8 mm` along Z, eliminating `DoubleSide` and alpha-blended transparent overdraw on Quest 3 while staying visible from both front and back. `barbed_wire` uses pure opaque 3D polygonal coils with zero transparent cards.

Renders: [`p6_three_state_progression.png`](../assets-source/p6-defenses/renders/p6_three_state_progression.png) · [`chain_link_high_vs_low.png`](../assets-source/p6-defenses/renders/chain_link_high_vs_low.png) · [`stone_wall_high_vs_low.png`](../assets-source/p6-defenses/renders/stone_wall_high_vs_low.png) · [`traps_and_turret_high_vs_low.png`](../assets-source/p6-defenses/renders/traps_and_turret_high_vs_low.png)

| Asset | High tris | LOD0 tris / ceiling | X pitch / Base Y (m) | Materials / ceiling | Sockets | Shared Atlas (GPU) | GLB SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `chain_link_intact` | 2,596 | **472** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `chain_link_trim` (4.00 MiB) | `2b31db7537a43ad2fcf13cc37fcefcb1b3dae1ea4d221359180cd4e38872c94e` |
| `chain_link_torn_mesh` | 1,642 | **250** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `chain_link_trim` (shared) | `fa7aa3e29df8bb54d6745782b7f6c648cda720e3eea26d3ff9463972a3196604` |
| `chain_link_collapsed_breach` | 1,476 | **200** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `chain_link_trim` (shared) | `64968e28b5ba037c22971873c65bb21a0ff2523177a7293deaa008dfab0d26f9` |
| `stone_wall_intact` | 4,540 | **640** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `p6_defense_trim` (5.33 MiB) | `b7c46f898048d3486f1659b4fbb33d214a8c32168b6602dd21b53b976da7571f` |
| `stone_wall_cracked_masonry` | 3,872 | **512** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `p6_defense_trim` (shared) | `b1ff6dd0a3bf26796e12b1414beee3c13b7dee73b0dea4266273f6a836d08614` |
| `stone_wall_rubble_breach` | 3,756 | **540** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `p6_defense_trim` (shared) | `fd1b595df2a0735b9a7b1bd52ebcb54f2c62e77055ab0a6290643b03084b609c` |
| `spike_trap` | 1,982 | **360** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `p6_defense_trim` (shared) | `5cb700c6f2c9c9625b0283d77fbeb9b98b5f5405a86e559139763532273cf607` |
| `barbed_wire` | 8,884 | **948** / 1,200 | `0.2200` / `0.0000` | 1 / 1 | 0 | `p6_defense_trim` (shared) | `b02c272e59ec3f144502f7cbcf62995f1f6c2c805a9ac79ea75a50ac4dd5a26a` |
| `ballista_turret` | 4,986 | **662** / 2,500 | `0.2145` / `0.0000` | 1 / 1 | 2 (`turretYaw`, `muzzleSocket`) | `p6_defense_trim` (shared, +emissive) | `9a63afb1700d5b8b572ae50043d877b58440661141488f12f1590ca38381d43a` |

- **`chain_link` (3 states) — 88/100.** Crisp see-through diamond cutout wire mesh with zero `DoubleSide` overdraw, forged-iron posts, brass clamps and top rail, and mossy stone footings. `torn_mesh` opens a dramatic jagged center tear with peeled wire wings and bent post; `collapsed_breach` sits low (`<= 0.032 m`) and walkable while keeping the exact `0.22 m` snap pitch. High and low are visually identical at 200–472 tris.
- **`stone_wall` (3 states) — 86/100.** Chunky bevelled mossy ashlar courses with crenellation merlons and riveted iron tie-straps matching `keep.glb`. `cracked_masonry` carves a clear V-fracture with sprung iron band and spilled stone chunks; `rubble_breach` preserves end pilasters for seamless `0.22 m` snapping while opening a walkable center breach.
- **`spike_trap` — 85/100.** Low-profile (`0.03 m`) riveted iron frame around an oak deck with brass corner bolts and 13 staggered pyramidal dark-iron spikes. Clean top-down silhouette at 360 tris.
- **`barbed_wire` — 86/100.** Bolted dark-oak X-frame sawhorses spanning `0.22 m` with true 3D counter-wound iron concertina coils and protruding barbs (no alpha cards). Reads immediately from overhead tabletop view at 948 tris.
- **`ballista_turret` — 85/100.** Octagonal mossy-stone plinth with iron stabilizer feet, brass swivel bearing, rotating `turretYaw` carriage, swept torsion bow arms with violet arcane-bronze rune drums, loaded bolt in guide rails, rear winch, and `muzzleSocket`. Clean and compact at 662 tris (note: violet emissive rune band reads subtly under bright studio lighting and pops strongly in VR war-room lighting).

---

## 4. Phase 6 Custom Spell & Explosive Shaders (`src/render/magic-shaders.ts`)

Implementation: [`src/render/magic-shaders.ts`](../src/render/magic-shaders.ts) · Unit tests: [`tests/magic-shaders.test.ts`](../tests/magic-shaders.test.ts) (9/9 passing).

| Effect | Geometry / Pool | Ceiling | Program Cache Key | Highlights |
| --- | --- | ---: | --- | --- |
| Fireball Combustion | Instanced `IcosahedronGeometry(1, 2)` | 16 | `table-war-p6-fireball-combustion-v1` | Procedural 3D FBM flame displacement, Fresnel rim, synced palm-charge & flight orbs + expanding detonation dissolve |
| Fireball Ember Trail | Instanced `OctahedronGeometry(1, 0)` | 192 | `table-war-p6-fireball-ember-v1` | Velocity-stretched glowing sparks with thermal buoyancy & cooling falloff |
| Chain Lightning Ribbon | Instanced 16-segment strip (`aArcStart`, `aArcEnd`) | 24 | `table-war-p6-chain-lightning-v1` | Camera-facing jagged bolt + secondary fork filament, quantized temporal step flicker, `#f0f9ff` -> `#7dd3fc` -> `#9c4dff` |
| Frost Nova Ring | Instanced `RingGeometry(0.06, 1, 36, 3)` | 8 | `table-war-p6-frost-nova-v1` | Expanding `0.35 m` hexagonal crystalline ridge crest + specular ice glints |
| Frost Shards / Shatter | Instanced `ConeGeometry(0.42, 1.6, 5)` | 96 | `table-war-p6-frost-shard-v1` | Perimeter frost spikes + ballistic shatter chunks on frozen enemy kills |
| Frozen Enemy Uniform Tint | `patchMaterialWithFrostTint` (`onBeforeCompile`) | shared | `table-war-p6-frozen-enemy-tint-v1` | Zero-allocation `setFrozenTintState` uniform helper (`uFrostAmount`, `uFrostTime`, `uFrostColor`, `uFrostRimColor`, crack Fresnel) |
| Grenade Blast Dome | Instanced `IcosahedronGeometry(1, 2)` | 8 | `table-war-p6-grenade-blast-v1` | Expanding `0.28 m` alchemical flash -> orange blast -> dark smoke shell |
| Grenade Shrapnel Streaks | Instanced `ConeGeometry(0.18, 1, 4)` | 128 | `table-war-p6-grenade-shrapnel-v1` | Radial velocity-aligned incandescent splinters with table bounce |

All 7 instanced pools start at `count = 0`, use `frustumCulled = false`, pre-allocate every typed buffer and scratch transform once at construction, and pass automated zero-allocation checks across 60 consecutive `update(1/72)` frames.

---

## 5. Phase 6 War-Chest Icons (11 New + 3 P3-T2 Teasers)

Generated via `scripts/assets/generate_p6_icons.py` (`nano_banana_pro` styled by `moss-bastion` job `119f7ac3-a7eb-44f5-baf4-7ac7c0e070ec` + `image_background_remover`, `33.00` credits, Higgsfield balance `321.25 -> 288.25`, manifest [`assets-source/p6-ui/manifest.json`](../assets-source/p6-ui/manifest.json)).

- Already approved in `P3-T2` ([`docs/art-review-index.md`](art-review-index.md) §4): `machine-gun.png`, `chain-link.png`, `dark-magic.png`.

| Icon | Branch | Cutout | Cutout SHA-256 | Credits |
| --- | --- | --- | --- | ---: |
| `sword` | weapons | [`sword.png`](../assets-source/p6-ui/originals/cutouts/sword.png) | `ebcfcdaa3e76ec2b30f96f011f3ac16d69f36b36ea905d0accda1f633fbd9f82` | 3.00 |
| `battle-axe` | weapons | [`battle-axe.png`](../assets-source/p6-ui/originals/cutouts/battle-axe.png) | `a28a88a1c1e944056ea17fdebba04cb3d02f4e6b3cd972946a476042347a5b29` | 3.00 |
| `shotgun` | weapons | [`shotgun.png`](../assets-source/p6-ui/originals/cutouts/shotgun.png) | `262016aa83bff23923a2f9c27baaefa95511a484e3d00fc2cef062089019f547` | 3.00 |
| `grenade` | weapons | [`grenade.png`](../assets-source/p6-ui/originals/cutouts/grenade.png) | `f0abae83151d45f467af72401fecff62fb73ddc2c91903fe47ccab0a33626b5c` | 3.00 |
| `stone-wall` | fortifications | [`stone-wall.png`](../assets-source/p6-ui/originals/cutouts/stone-wall.png) | `9164717b3e9cab0662094feea0534dd000e8acc24b47dd2a51710a5e30ae421f` | 3.00 |
| `spike-trap` | fortifications | [`spike-trap.png`](../assets-source/p6-ui/originals/cutouts/spike-trap.png) | `e8df98ec654727c9a5a04185bf85f1866548425ab8c895c30c426dd771e1484d` | 3.00 |
| `barbed-wire` | fortifications | [`barbed-wire.png`](../assets-source/p6-ui/originals/cutouts/barbed-wire.png) | `55fc6d46bd65fa763ff598c2469018c7b0b847c49ae5d060cb55636e9892c4a4` | 3.00 |
| `ballista-turret` | fortifications | [`ballista-turret.png`](../assets-source/p6-ui/originals/cutouts/ballista-turret.png) | `d71423de00d1e03ef3fea1d9075242f91fbf19ea714257666b22bfc335971471` | 3.00 |
| `fireball` | magic | [`fireball.png`](../assets-source/p6-ui/originals/cutouts/fireball.png) | `5d8114f4f99629ff7bc3e3340bb2f25322bd5da4e920d0bdd8fe6a763b62c08e` | 3.00 |
| `chain-lightning` | magic | [`chain-lightning.png`](../assets-source/p6-ui/originals/cutouts/chain-lightning.png) | `95b5020cf6edb50b868d8178c6506d921c23e12c72f2aa8cb63044d0277efef7` | 3.00 |
| `frost-nova` | magic | [`frost-nova.png`](../assets-source/p6-ui/originals/cutouts/frost-nova.png) | `7ea42a44489928e2859209b58242c1d23129c18f0753dc31ce7e9aab17edd93d` | 3.00 |

---

## 6. Owner Sign-Off

Paul: check each item you approve for `P6-T6` runtime promotion into `public/assets/`. Leave any item unchecked and add a note to send it back. Every SHA-256 above is bound to this review; any regeneration invalidates the corresponding row.

| # | Asset / System | Independent score | Owner approval |
| --- | --- | ---: | --- |
| 1 | Runic Machine Gun (`machine_gun.glb`) | 86 | - [x] Approved |
| 2 | Runic Broadsword (`sword.glb`) | 89 | - [x] Approved |
| 3 | Bearded Battle Axe (`battle_axe.glb`) | 87 | - [x] Approved |
| 4 | Blunderbuss Shotgun (`shotgun.glb`) | 86 | - [x] Approved |
| 5 | Alchemical Grenade (`grenade.glb`) | 85 | - [x] Approved |
| 6 | Chain-Link Fence — intact / torn_mesh / collapsed_breach (alpha-MASK, no DoubleSide) | 88 | - [x] Approved |
| 7 | Reinforced Stone Wall — intact / cracked_masonry / rubble_breach | 86 | - [x] Approved |
| 8 | Floor Spike Trap (`spike_trap.glb`) | 85 | - [x] Approved |
| 9 | Barbed Wire Strip (`barbed_wire.glb`) | 86 | - [x] Approved |
| 10 | Automated Ballista / Arcane Turret (`ballista_turret.glb`) | 85 | - [x] Approved |
| 11 | Phase 6 Custom Spell & Grenade Shaders (`src/render/magic-shaders.ts`) | — (9/9 tests) | - [x] Approved |
| 12 | Phase 6 Higgsfield War-Chest Icons (11 new RGBA cutouts) | Staged (33.00 credits) | - [x] Approved |

- [x] **Batch sign-off:** Paul Robello approves the Phase 6 Blender 5.2.2 LTS asset, shader, and icon batch above for `P6-T6` runtime promotion (`OWNER_SIGN_OFF: APPROVED`, 2026-12-05 10:11 PM PST).
