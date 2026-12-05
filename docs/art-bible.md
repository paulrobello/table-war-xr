# Table War XR — Dark-Fantasy Art Bible

> **Status: Owner Checkpoint #1 — APPROVED BY PAUL ROBELLO (2026-12-05, 11:24 AM PST).**
> `docs/art-bible.md`, the `moss-bastion` working style board, all 10 concept sheets, `P3-T2` UI/PWA/hero assets, `P3-T3a` PBR materials, `P3-T4` structures, `P3-T5` 3-state defenses, and `P3-T6` weapon sneak peeks were reviewed and approved via the local Art Review gallery. Promotion into `public/assets/` remains gated on final `P3-T8` (`docs/art-review-index.md`) sign-off once `P3-T7` enemies complete.
>
> - [x] **Owner Checkpoint #1:** Paul Robello approves `docs/art-bible.md`, the style-reference direction, and the 10 concept sheets (approved 2026-12-05).

This document locks the visual language, color palette, Cycles PBR/ORM material ranges, stylized gore rules, exact physical meter dimensions (sourced from [`src/render/blockouts.ts`](../src/render/blockouts.ts), [`src/content/defenses.ts`](../src/content/defenses.ts), [`src/content/enemies.ts`](../src/content/enemies.ts), and [`src/mr/arena-manager.ts`](../src/mr/arena-manager.ts)), and the Blender 5.2.2 LTS dismemberment contract for **Table War XR** on Meta Quest 3. All PNG files under `assets-source/concepts/` are immutable provider outputs used as art-direction references only; the numeric contracts below govern production geometry, rigs, and sockets.

---

## 1. Working Direction & Style-Reference Board

**Working Selection:** [`moss-bastion`](../assets-source/concepts/boards/moss-bastion.png) locks our **lighter-stylized dark-fantasy** miniature tabletop aesthetic. Hand-sculpted, chunky bevelled stone and timber forms read cleanly at arm's length over bright real living-room tables in Quest 3 passthrough MR (`immersive-ar`) and inside the torch-lit dark-fantasy VR war hall (`immersive-vr`). Every surface stays mid-value with crisp painted edge highlights so nothing collapses into pitch-black mud under passthrough camera exposure.

![Six original style-reference explorations grouped for review](../assets-source/concepts/previews/boards.jpg)

| Style Board | Visual Review |
| --- | --- |
| [`ember-oak`](../assets-source/concepts/boards/ember-oak.png) | Strong warm amber key light and clean material swatches mounted on a walnut plinth. Slate backdrop makes the stone read paler than ideal for dark-fantasy contrast. |
| [`moss-bastion`](../assets-source/concepts/boards/moss-bastion.png) | **Working selection.** Balanced overcast studio lighting reveals true mid-value albedo across mossy keep stone, weathered oak, warm-glinted dark iron, aged bone, and glossy crimson gore. The goblin silhouette pops cleanly without a wargaming plinth, the violet-crimson rift glows unmistakably, and all five swatch tiles are sharp and text-free. |
| [`rift-dusk`](../assets-source/concepts/boards/rift-dusk.png) | Useful lighting mood reference for the `immersive-vr` dungeon hall and perimeter rift spill light. Deep indigo backdrop is too dark to serve as a neutral albedo reference for MR passthrough. |
| [`painted-miniature`](../assets-source/concepts/boards/painted-miniature.png) | High-craft hand-painted resin feel and strong crimson banner focal point. Warm taupe backdrop softens color separation on the dark-iron and bone swatches. |
| [`iron-ember`](../assets-source/concepts/boards/iron-ember.png) | Excellent reference for riveted forged dark-iron straps with warm ember speculars on the Keep and Wooden Wall. The orange-runed portal drifts away from the locked violet/crimson rift identity. |
| [`hearth-table`](../assets-source/concepts/boards/hearth-table.png) | Confirms miniature readability on an everyday sunlit oak living-room table in MR passthrough. Rejected as the working reference because the generator baked text captions under the swatch tiles and placed the goblin on a round gaming base. |

---

## 2. Concept Sheets for Review (Locked to `moss-bastion`)

All 10 concept sheets were generated with `cinematic_studio_2_5` (`3:2`, `2k`) referencing the completed `moss-bastion` job (`119f7ac3-a7eb-44f5-baf4-7ac7c0e070ec`). Every sheet was visually audited for studio cleanliness, silhouette readability, and adherence to the 6-part dismemberment contract.

### Structures & Segment-Destructible Defenses

![Keep, Dimensional Rift Portal, and 3-State Modular Defenses](../assets-source/concepts/previews/structures.jpg)

- **[Keep Fortress](../assets-source/concepts/sheets/keep.png):** Square-footprint crenellated miniature citadel with four chunky corner turrets, warm glowing amber arrow slits, recessed dark-iron portcullis, crimson banner, and stone plinth base. Bottom row locks the two progressive damage visual states (ember-cracked masonry at damaged HP, collapsed turret rubble at critical HP) driven by shader/vertex-mask blending in Phase 4.
- **[Dimensional Rift Portal](../assets-source/concepts/sheets/rift-portal.png):** Standalone jagged runic archway of dark obsidian and mossy grey stone (`0.26 × 0.34 × 0.08 m`) with a flat flush stone plinth, slim profile depth, solid carved masonry rear, and clean recessed inner bevel for `PortalOcclusion` aperture alignment. Swirling violet/crimson rift vortex and bright magenta-violet runes.
- **[Modular Defenses — Wooden Fence & Wooden Wall](../assets-source/concepts/sheets/defenses.png):** 2 × 3 grid at identical `0.22 m` segment pitch. Top row: **Wooden Fence** (`intact` lashed sharpened stakes with twin cross-rails → `splintered` cracked rails, missing stakes, bent bindings → `breached` low shattered splinter pile enemies walk over). Bottom row: **Wooden Wall** (`intact` tall squared oak palisade with riveted iron straps and diagonal rear bracing → `splintered` gashed timbers, cracked iron band, leaning planks → `breached` collapsed timber rubble opening a clear walkable center gap).

### Hand-Held MVP Weapons

![Dark-Iron Spear, Arcane Thumb-Index Bow & Arrow, and Dark-Fantasy Handgun](../assets-source/concepts/previews/armory.jpg)

- **[Dark-Iron Spear](../assets-source/concepts/sheets/spear.png):** Slender `0.58 m` polearm with rune-etched pale ashwood shaft, forged dark-iron collars with warm amber highlights, stitched brown leather grip at the balance point, forged iron butt cap, and a `0.11 m` barbed broadhead blade.
- **[Arcane Thumb-Index Bow & Arrow](../assets-source/concepts/sheets/bow-arrow.png):** Compact recurved dark-wood and burnished-bronze bow with recessed violet arcane runes along both limbs, sized to anchor cleanly between the player's thumb tip and index fingertip (`thumbIndexSpan`). Paired with a `0.26 m` steel-tipped, crimson-and-ivory fletched arrow with notched bronze nock.
- **[Dark-Fantasy Flintlock-Revolver Handgun](../assets-source/concepts/sheets/handgun.png):** Compact `0.16 × 0.11 × 0.028 m` hybrid revolver with octagonal dark-iron barrel, rune-engraved revolving cylinder, flintlock-style hammer pivot, carved walnut grip with glowing amber rune inlay, and matching brass shell casing. *Blender production note:* omit stray green moss patches from the concept sheet on the receiver; keep forged dark iron, warm burnished brass, and oiled walnut.

### Dismemberment-Ready Enemy Roster

![Goblin Raider, Orc Marauder, Skeleton Sapper, and Troll Brute Turnarounds & Dismemberment Breakdowns](../assets-source/concepts/previews/horde.jpg)

- **[Goblin Raider](../assets-source/concepts/sheets/goblin-raider.png):** `0.13 m` hunched swarm raider with vibrant leaf-green skin, oversized pointed ears, wide yellow eyes, ragged rust-brown loincloth, leather cross-strap, and clawed feet. Exploded 6-piece breakdown demonstrates sealed glossy crimson caps on head, torso, arms, legs, plus the torso's 5 hidden stump caps. *Blender production note:* include the jagged rusty dagger in the right hand matching `moss-bastion`.
- **[Orc Marauder](../assets-source/concepts/sheets/orc-marauder.png):** `0.17 m` stocky wall-breaker with broad V-shaped muscular torso, olive-green skin, upturned lower tusks, spiked/horned forged dark-iron shoulder pauldron, riveted leather chest harness, cuffed iron war boots, and heavy notched broad cleaver. Exploded 6-piece breakdown shows sealed glossy crimson cut planes and stump-capped torso.
- **[Skeleton Sapper](../assets-source/concepts/sheets/skeleton-sapper.png):** `0.15 m` breach specialist with chunky aged-ivory bones, grinning skull, glowing amber-orange joints/eye sockets, hugging an iron-banded weathered oak black-powder keg with a sputtering lit fuse. Exploded 6-piece breakdown uses **cracked ivory bone shatter caps with faint amber glow (zero blood)** and a cleanly detached powder keg (`kegSocket`). *Blender production note:* omit the black round display base shown in the turnaround panels and add the tattered rust-red hood and scarf from the `PRD.md` / P3-T7a spec for silhouette contrast.
- **[Troll Brute](../assets-source/concepts/sheets/troll-brute.png):** `0.26 m` towering hunched mini-boss with curved dark horns, heavy tusked underbite jaw, colossal gorilla-like forearms, tattered hide loincloth, and iron-spiked tree-trunk war club. Exploded 6-piece breakdown shows sealed glossy crimson cut caps and torso split. *Blender production note:* lock skin albedo to cool weathered slate-blue-grey (`#5c6878`) with sage-moss shoulder patina (`#586d46`) and glowing amber eyes (`#f59e0b`) so the Troll separates cleanly from both oak living-room tables and green goblins/orcs.

---

## 3. Lighter-Stylized Dark-Fantasy Color Palette

All base colors are authored in **sRGB** with a strict **dark-value floor (`>= #2a2830` / perceptual `L* >= 20`)** so silhouettes and bevel edges remain readable in Quest 3 passthrough MR over dark hardwood tables and bright sunlit rooms alike.

| Role | Name | sRGB Hex | Notes |
| --- | --- | --- | --- |
| Keep Stone (Base) | Weathered Slate Stone | `#6e757a` | Hand-bevelled blocks with lighter edge highlight `#8f9694` |
| Keep Stone (Moss) | Bastion Sage Moss | `#5d7344` | Concentrated on upper ledges, plinth joints, and Troll shoulders |
| Keep Banner / Fletching | Heraldic Crimson | `#9e2a2b` | Matte cloth accents (kept distinct from glossy gore crimson) |
| Timber (Intact) | Weathered Oak | `#855834` | Warm honey-oak midtone (`#9c6b42` edge wear; `#543720` grain crevices) |
| Timber (Splintered Raw) | Fresh Split Ash | `#b89362` | Exposed inner wood grain on `splintered` / `breached` defenses and spear shaft |
| Metal (Primary) | Forged Dark Iron | `#3b404a` | Never pure black; warm ember edge specular `#c97838` |
| Metal (Accent) | Burnished Rune Brass | `#b58942` | Revolver cylinder, bow tips, chest rivets, gold coins (`#e6a832`) |
| Portal Stone | Obsidian Arch Stone | `#3c3a47` | Cool dark basalt with mossy plinth base |
| Portal Emissive (Outer) | Arcane Rift Violet | `#9c4dff` | Swirling outer vortex and bow limb runes (`#8b5cf6`) |
| Portal Emissive (Core) | Rift Crimson-Amber | `#ff4d6d` | Hot swirling inner core and arch rune glow |
| Torch / Window / Ember | Warm Torchlight Amber | `#ff9f38` | Keep arrow slits, VR wall sconces, sapper fuse sparks, handgun grip runes |
| Goblin Skin | Leaf-Green Raider | `#5b9442` | High-value vibrant green for instant readability at `0.13 m` scale |
| Orc Skin | Olive Marauder | `#6b7f36` | Deeper warm olive contrasted by dark-iron armor (`#3b404a`) and crimson cloth |
| Skeleton Bone | Aged Ivory Bone | `#d9d2be` | Warm parchment ivory with `#8c7d66` crevice wash and `#9c3b24` tattered hood |
| Troll Skin | Slate Stone-Hide | `#5c6878` | Cool slate-blue hide with `#586d46` moss shoulder patches and `#f59e0b` eyes |
| Gore (Fresh Cap / Jet) | Stylized Crimson Gore | `#a10f1a` | Bright, punchy toy-figure crimson (`emissive #3b0408`) |
| Gore (Droplets / Pools) | Glossy Blood Pool | `#8f0d16` / `#6f070f` | Droplets `#8f0d16` (`emissive #2a0205`); surface pools `#6f070f` (`emissive #1c0103`) |

---

## 4. Cycles PBR Material & KTX2 Texture Contract

Shared materials live in `blender/materials.py` (authored in `P3-T3a`) and bake cleanly to glTF 2.0 metallic-roughness PBR maps encoded via `~/.local/opt/ktx-software-4.4.2/bin/ktx` (**v4.4.2**):

- **Texture Roles & Color Spaces:**
  - `*_baseColor.ktx2` and `*_emissive.ktx2`: **sRGB** (`--assign-oetf srgb`), UASTC q2, RDO, Zstd 18, generated mipmaps, glTF top-left orientation (`rd`).
  - `*_normal.ktx2`: **Linear** (`--assign-oetf linear`), normalized OpenGL tangent-space normals (`+Y` up, neutral `(0.5, 0.5, 1.0)`).
  - `*_orm.ktx2`: **Linear** (`--assign-oetf linear`), channel-packed **R = Ambient Occlusion**, **G = Roughness**, **B = Metallic**.
- **Bevel & Shading Discipline:** Sculpt crisp `2–4 mm` (at tabletop scale) chamfered edges in high-poly `.blend` sources so Cycles normal + AO bakes give miniature models crisp specular edge catches without inflating runtime triangle counts.

| Material ID (`blender/materials.py`) | Roughness (ORM G) | Metallic (ORM B) | AO Floor (ORM R) | Surface Guidance |
| --- | ---: | ---: | ---: | --- |
| `mat_oak_timber` | `0.72–0.88` | `0.00–0.05` | `0.35` | Bold hand-carved wood grain; slight sheen on rounded stake/rail edges. |
| `mat_splintered_wood` | `0.82–0.94` | `0.00–0.02` | `0.40` | Brighter raw inner fiber along broken faces for instant breach readability. |
| `mat_mossy_stone` | `0.78–0.92` | `0.00–0.06` | `0.30` | Chunky bevelled blocks; soft sage moss sits matte (`0.90`) in upper mortar ledges. |
| `mat_obsidian_portal` | `0.52–0.72` | `0.05–0.18` | `0.28` | Chiseled dark stone catching violet/crimson rift rim light; runes drive emissive mask. |
| `mat_forged_iron` | `0.34–0.52` | `0.78–0.94` | `0.35` | Hammered dark iron with brighter brushed bevels (`0.34`) and matte scale pits (`0.52`). |
| `mat_burnished_brass` | `0.26–0.42` | `0.85–0.98` | `0.40` | Warm satin metallic highlight for revolver cylinder, bow caps, rivets, and gold. |
| `mat_leather_grip` | `0.62–0.78` | `0.00–0.04` | `0.35` | Stitched warm saddle brown (`#6e4327`); higher wear polish along grip centers. |
| `mat_cloth_banner` | `0.84–0.95` | `0.00` | `0.40` | Matte woven crimson/rust cloth for Keep banner, goblin/orc loincloths, sapper hood. |
| `mat_enemy_skin` | `0.58–0.76` | `0.00–0.05` | `0.38` | Stylized painted-miniature satin skin with crisp muscle-ridge value shifts (no photoreal pores). |
| `mat_aged_bone` | `0.56–0.72` | `0.00–0.04` | `0.35` | Semi-matte carved ivory with darkened crack crevices; shatter caps add amber emissive. |
| `mat_gore_stump` | `0.18–0.28` | `0.02–0.06` | `0.55` | Smooth wet glossy painted-toy crimson (`#a10f1a`, subtle emissive `#3b0408`) — never photoreal viscera. |

---

## 5. Stylized Gore & Dismemberment Rules

Gore is intentionally **bright, punchy, and stylized** (painted-miniature aesthetic) to maximize kinetic combat satisfaction while staying readable on real tables and clean in close-up VR:

1. **Pre-Split Sealed Caps (Zero Runtime Slicing):** Every sever plane on organic enemies (`goblin_raider`, `orc_marauder`, `troll_brute`) is capped watertight with `mat_gore_stump` (`#a10f1a`, roughness `0.25`, metallic `0.05`, emissive `#3b0408`). Detached limbs carry their own sealed cap UV island; torsos toggle hidden `stump_*` caps visible on sever.
2. **Skeleton Sapper Exception (Zero Blood):** `skeleton_sapper` uses dry **cracked ivory bone shatter caps** (`#d9d2be`) with a subtle inner **amber ember glow (`#f59e0b`)** and emits bone-dust/spark particles instead of crimson blood pools.
3. **Blood Droplets & Fading Surface Pools (`src/render/blood-pool.ts`):**
   - Instanced droplets: `max 400`, radius `0.0065 m`, `#8f0d16` (`emissive #2a0205`, roughness `0.25`, max lifetime `2.8 s`).
   - Instanced surface pools: `max 80` (`20` in Reduced mode), radius `0.032–0.115 m`, `#6f070f` (`emissive #1c0103`, roughness `0.16`, `depthWrite: false`, `polygonOffset: -2`, `Y` bias `+0.0025 m`).
   - TTL envelope: **`0.25 s` grow** → **`9.0 s` full hold** (`1.75 s` in Reduced mode) → **`2.0 s` alpha fade** (total `11.25 s` full / `4.0 s` reduced) so real passthrough tables stay clean.
4. **Gore Intensity Setting (`Full` / `Reduced`):** `Reduced` scales burst droplet count to `0.35×`, caps pools at `20`, and shortens hold TTL to `1.75 s` while keeping combat hits and dismemberment silhouette feedback crisp.

---

## 6. Exact Physical Meter Dimensions Contract

All Blender exports MUST use **meters** (`1.0 BU = 1.0 m`), `+Y` up, `+Z` forward (exported glTF coordinates), ground-plane origin `Y = 0` for placed arena props and characters, and match the exact values locked in [`src/render/blockouts.ts`](../src/render/blockouts.ts), [`src/content/defenses.ts`](../src/content/defenses.ts), and [`src/content/enemies.ts`](../src/content/enemies.ts). The table below is machine-verified by `assets-source/concepts/verify.py`.

| Asset Key | Dimension Fields | Exact Values (m) |
| --- | --- | --- |
| `keep` | width × depth × height | 0.28 × 0.28 × 0.32 |
| `spear` | length × shaftRadius × tipLength | 0.58 × 0.009 × 0.11 |
| `bow_arrow` | arrowLength × arrowRadius × limbRadius | 0.26 × 0.0038 × 0.0065 |
| `handgun` | length × height × thickness | 0.16 × 0.11 × 0.028 |
| `portal` | width × height × depth | 0.26 × 0.34 × 0.08 |
| `wooden_fence` | width × height × thickness | 0.22 × 0.11 × 0.035 |
| `wooden_wall` | width × height × thickness | 0.22 × 0.16 × 0.045 |
| `goblin_raider` | height × radius | 0.13 × 0.032 |
| `orc_marauder` | height × radius | 0.17 × 0.045 |
| `skeleton_sapper` | height × radius | 0.15 × 0.036 |
| `troll_brute` | height × radius | 0.26 × 0.07 |

### Additional Arena, Prop & Anatomy Dimensions

| Subject | Source | Exact Dimensions / Contract |
| --- | --- | --- |
| VR Dungeon War-Table | [`src/mr/arena-manager.ts`](../src/mr/arena-manager.ts) | Play surface `1.40 m` wide (`DEFAULT_VR_ARENA_WIDTH`) × `1.00 m` deep (`DEFAULT_VR_ARENA_DEPTH`) at `0.82 m` elevation (`DEFAULT_VR_ARENA_ELEVATION`), top play surface flush at local `Y = 0`. |
| War-Chest Prop | `plans/phase-3-...md` (`P3-T4`) | Compact tabletop prop (`0.22 × 0.14 × 0.15 m`) with hinged `lidPivot` empty along rear upper rim. |
| Fortification Pitch Tolerance | `plans/phase-3-...md` (`P3-T3b`) | `wooden_fence` and `wooden_wall` `intact`, `splintered`, and `breached` segments MUST align to exact `0.22 m` pitch within `±0.002 m` along local X, with base seated at `Y = 0`. |
| Portal Occlusion Aperture | [`src/render/blockouts.ts`](../src/render/blockouts.ts) | Arch opening centered at `(0, 0.17, 0.005 m)`, inner vortex radius `~0.095 m`, `mouth` spawn anchor at `(0, 0.17, 0.02 m)` facing `+Z`; flat plinth seated flush on `Y = 0` with zero oblique gaps. |
| Enemy 6-Part Anatomy Ratios | [`src/physics/hand-colliders.ts`](../src/physics/hand-colliders.ts) | Normalized to archetype height `H`: `head` `Y=0.89H` (`r=0.11H`), `torso` `Y=0.60H` (`r=0.12H`), `left_arm`/`right_arm` `X=±0.20H, Y=0.58H` (`r=0.055H`), `left_leg`/`right_leg` `X=±0.11H, Y=0.22H` (`r=0.075H`). |

---

## 7. Blender 5.2.2 LTS Budgets, Sockets & Dismemberment Contract

### Triangle, Bone, Material & Texture Budgets

| Asset Class | Max Triangles | Max Bones | Max Materials | KTX2 Map Size | Required Nodes / Sockets |
| --- | ---: | ---: | ---: | ---: | --- |
| Keep Fortress (`keep.glb`) | `12,000` | — | `2` | `2048 px` | Damage-crumble vertex/uniform mask |
| Dimensional Rift Portal (`rift_portal.glb`) | `3,000` | — | `2` | `1024 px` | Inner aperture plane (`PortalOcclusion`) |
| War-Chest Prop (`war_chest.glb`) | `2,500` | — | `1` | `1024 px` | `lidPivot` |
| VR Dungeon War-Table (`vr_table.glb`) | `8,000` | — | `2` | `2048 px` | `1.40 × 1.00 m` flush play deck + torch sconces |
| Wooden Fence / Wall (each state × 3) | `1,200` | — | `1` shared trim atlas/family | `1024 px` | `intact`, `splintered`, `breached` (`0.22 m ±0.002 m`) |
| Snap Corner Post / Splinter Debris | `300` | — | shared defense atlas | `1024 px` | Ground-seated origin |
| Dark-Iron Spear (`spear.glb`) | `3,500` | — | `1` | `1024 px` | `gripSocket`, `tipSocket`, `impaleSocket0`, `impaleSocket1` |
| Arcane Bow (`bow.glb`) + Arrow (`arrow.glb`) | `3,500` / `600` | — | `1` / `1` | `1024 px` | `thumbSocket`, `indexSocket`, `stringMidSocket` |
| Handgun (`handgun.glb`) + Casing (`shell.glb`) | `3,500` / `180` | — | `1` / `1` | `1024 px` | `gripSocket`, `muzzleSocket`, `ejectSocket`, `hammer`, `cylinder` |
| Goblin Raider (`goblin_raider.glb`) | `3,500` | `24` | `2` | `1024 px` | Full Dismemberment Contract (below) |
| Skeleton Sapper (`skeleton_sapper.glb`) | `4,000` | `24` | `2` | `1024 px` | Full Dismemberment Contract + `kegSocket` |
| Orc Marauder (`orc_marauder.glb`) | `5,500` | `24` | `2` | `1024 px` | Full Dismemberment Contract |
| Troll Brute (`troll_brute.glb`) | `9,500` | `24` | `2` | `1024 px` | Full Dismemberment Contract |

### Enemy Dismemberment Contract (Enforced by `make model-check`)

Every enemy GLB (`goblin_raider`, `orc_marauder`, `skeleton_sapper`, `troll_brute`) MUST export:

1. **Exact Root Bone Hierarchy:** `torso`, `head`, `arm_l`, `arm_r`, `leg_l`, `leg_r` (matching `src/physics/ragdoll-pool.ts` 6-body Rapier ragdoll mapping; total skeleton `<= 24` bones).
2. **Six Pre-Split Watertight Sealed Sub-Meshes:** `mesh_torso`, `mesh_head`, `mesh_arm_l`, `mesh_arm_r`, `mesh_leg_l`, `mesh_leg_r` — each closed and manifold at its sever plane with painted gore/bone cap UVs.
3. **Five Hidden Stump Caps Parented to `torso`:** `stump_neck`, `stump_shoulder_l`, `stump_shoulder_r`, `stump_hip_l`, `stump_hip_r` (exported `visible = false`; toggled `visible = true` when the corresponding seam severs).
4. **Six Exact Lowercase NLA Animation Clips:** `idle`, `run`, `climb_edge` (`0.8 s` ascending table lip), `attack_wall`, `attack_keep`, `flinch`.

---

## 8. Provenance, Archived Attempts & Verification

Full Higgsfield provenance (CLI `1.2.2`, `cinematic_studio_2_5`, prompts, seeds, model receipts, reference links, byte sizes, PNG dimensions, SHA-256 hashes, and exact credit accounting: `62 credits` spent across `31` jobs, balance `435.25 -> 373.25`, within the PRD `96`-credit 3× retry headroom) is recorded in [`assets-source/concepts/provenance.json`](../assets-source/concepts/provenance.json).

### Archived Superseded Attempts (Immutable Audit Trail)

During visual review of the concept sheets, `cinematic_studio_2_5` occasionally composited elements of the `moss-bastion` workbench/diorama onto open margins or drifted silhouettes. Every superseded output is preserved immutably under `assets-source/concepts/attempts/` and hashed in `provenance.json`:

- **Rift Portal retries:** [`rift-portal-v1.png`](../assets-source/concepts/attempts/rift-portal-v1.png) (Keep window bleed in lower-left panel), [`rift-portal-v2.png`](../assets-source/concepts/attempts/rift-portal-v2.png) (twin portals composited onto diorama base).
- **Spear retry:** [`spear-v1.png`](../assets-source/concepts/attempts/spear-v1.png) (workbench/swatch bleed in lower third).
- **Orc Marauder retries:** [`orc-marauder-v1.png`](../assets-source/concepts/attempts/orc-marauder-v1.png), [`orc-marauder-v2.png`](../assets-source/concepts/attempts/orc-marauder-v2.png), [`orc-marauder-v3.png`](../assets-source/concepts/attempts/orc-marauder-v3.png) (diorama bleed / goblin drift), [`orc-marauder-v4.png`](../assets-source/concepts/attempts/orc-marauder-v4.png) (clean 5-panel layout but drifted to goblin ears/dagger instead of armored orc cleaver).
- **Skeleton Sapper retries:** [`skeleton-sapper-v1.png`](../assets-source/concepts/attempts/skeleton-sapper-v1.png), [`skeleton-sapper-v2.png`](../assets-source/concepts/attempts/skeleton-sapper-v2.png), [`skeleton-sapper-v3.png`](../assets-source/concepts/attempts/skeleton-sapper-v3.png) (lower-strip swatch bleed and unprompted mace in v3).
- **Troll Brute retries:** [`troll-brute-v1.png`](../assets-source/concepts/attempts/troll-brute-v1.png), [`troll-brute-v2.png`](../assets-source/concepts/attempts/troll-brute-v2.png), [`troll-brute-v3.png`](../assets-source/concepts/attempts/troll-brute-v3.png), [`troll-brute-v4.png`](../assets-source/concepts/attempts/troll-brute-v4.png), [`troll-brute-v5.png`](../assets-source/concepts/attempts/troll-brute-v5.png) (diorama bleed triggered by stone/moss/oak/sage keywords before switching to the clean 5-panel studio layout in the final sheet).

### Automated Verification

Run `make concept-check` (`python3 assets-source/concepts/verify.py`) to verify every PNG chunk CRC and zlib pixel stream, confirm all SHA-256 hashes (boards, sheets, archived attempts, and preview contact sheets), confirm model receipts and `moss-bastion` reference integrity, reconcile total credits, and cross-check every meter dimension row above against the TypeScript sources.
