# Table War XR — Phase 3 Art Review Index (`P3-T8`)

> **Status: OWNER_SIGN_OFF: APPROVED (2026-12-05, 3:57 PM PST).** Paul Robello reviewed all 62 staged Phase 3 assets via the local Art Review gallery and approved the full batch in [§9 Owner Sign-Off](#9-owner-sign-off) for `P4-T1` runtime promotion into `public/assets/`.
>
> Compiled 2026-12-05 on `main` after merging `P3-T7b`. All hashes below are read from the committed manifests and provenance records and were re-verified against the bytes on disk (389 recorded SHA-256 values across 7 asset families: 0 mismatches, 0 missing).

## 1. Gate Evidence

| Gate | Command | Result |
| --- | --- | --- |
| GLB/KTX2 contract + budgets | `make model-check` | Pass: 25 runtime GLBs + 1 material-only manifest, 118 KTX2 textures, all 4 enemies pass the 6-limb / 5-stump / 6-clip Dismemberment Contract |
| Concept provenance | `make concept-check` | Pass: 6 boards, 10 sheets, 15 archived attempts, 62 credits, 11 dimension rows match TypeScript |
| Material library | `make materials-check` | Pass (seamless tiling + ORM channel ranges) |
| UI / PWA / key art | `python3 scripts/assets/validate_ui_assets.py` (`make ui-check`) | Pass: 16 icons, 2 key art, 34 Higgsfield jobs, 52 credits, 14,439 edge texels halo-checked, PWA 512/192/maskable, launch 1920×1080 |
| Fast gate | `make checkall` | Pass |
| CI-parity gate | `make checkall-ci` | Pass (adds `gitleaks dir . --redact`) |
| Hash reconciliation | every `sha256` in `assets-source/{concepts,materials,ui,structures,defenses,weapons,enemies}/**/*.json` vs disk | 389 / 389 match |

**Texture-memory method.** The PRD sets KTX2 *map-size* ceilings, not a memory ceiling. GPU memory below is computed from each KTX2 header (width, height, level count) assuming UASTC transcodes to ASTC 4×4 or BC7 at 1 byte/texel with the full mip chain. The worst-case RGBA8 fallback is 4× that figure.

**Scores.** Scores are an independent, model-assisted visual review (Opus 5.5 high, `$blender-kit-pieces` 80/100 floor) of the committed renders. They are separate from the technical gate and from owner approval. They are not owner approval.

## 2. Concepts & Style Boards (`P3-T1`)

Review sheets: [`boards.jpg`](../assets-source/concepts/previews/boards.jpg) · [`structures.jpg`](../assets-source/concepts/previews/structures.jpg) · [`armory.jpg`](../assets-source/concepts/previews/armory.jpg) · [`horde.jpg`](../assets-source/concepts/previews/horde.jpg). Source of truth: [`docs/art-bible.md`](art-bible.md) (Owner Checkpoint #1 approved 2026-12-05). Full prompts, job IDs and credits: [`provenance.json`](../assets-source/concepts/provenance.json).

| Asset | File | Px | SHA-256 |
| --- | --- | --- | --- |
| `ember-oak` | [`ember-oak.png`](../assets-source/concepts/boards/ember-oak.png) | 2528×1696 | `c2b2a77c05af3ee5af58435a3f037f613cdcace4ecb73671ac4aec1c42d5a7c6` |
| `moss-bastion` | [`moss-bastion.png`](../assets-source/concepts/boards/moss-bastion.png) | 2528×1696 | `ab9345949d358a29039177ff549a81256935f4410f0962a084b1588a4934e9f3` |
| `rift-dusk` | [`rift-dusk.png`](../assets-source/concepts/boards/rift-dusk.png) | 2528×1696 | `dc4363d9d83d544970421b18d8384c21b4d3c9e4b63e3fdf34aa45e52278ec73` |
| `painted-miniature` | [`painted-miniature.png`](../assets-source/concepts/boards/painted-miniature.png) | 2528×1696 | `28c3cbcc40ab9fbb88c7a57bac38a856b844e635c1016a3da3c72d92581eff95` |
| `iron-ember` | [`iron-ember.png`](../assets-source/concepts/boards/iron-ember.png) | 2528×1696 | `469d031109b75b640ab863c11a297b05fb0758916fd1e401304cb70defbb8070` |
| `hearth-table` | [`hearth-table.png`](../assets-source/concepts/boards/hearth-table.png) | 2528×1696 | `95b0f5228da1f17f1aa73636d66b8e73d7921343c15827bcfeff08b92abd458c` |
| `keep` | [`keep.png`](../assets-source/concepts/sheets/keep.png) | 2528×1696 | `c87a87190651baa4b88c53ead86f589cd889bb6f1916de4a3980830a092a80b8` |
| `rift-portal` | [`rift-portal.png`](../assets-source/concepts/sheets/rift-portal.png) | 2528×1696 | `0757fda8a42be490c3fdc9a02685e8458984a2d027714aeb9b131f842b0b7e61` |
| `defenses` | [`defenses.png`](../assets-source/concepts/sheets/defenses.png) | 2528×1696 | `07da01782f3cbba99e885ad7bc64a52f3b5e81ce328de1564e7c8b2ec4c3d9a6` |
| `spear` | [`spear.png`](../assets-source/concepts/sheets/spear.png) | 2528×1696 | `26202ea94740f5cd36b7233dca6e6a7e2d82cd3a5d001b2a5b3a7c78db4ad1b9` |
| `bow-arrow` | [`bow-arrow.png`](../assets-source/concepts/sheets/bow-arrow.png) | 2528×1696 | `e2d55ffca0c7db083199085c8150a08630386f00cc4e76c5a2d8bceade28de0a` |
| `handgun` | [`handgun.png`](../assets-source/concepts/sheets/handgun.png) | 2528×1696 | `bc63e37287f5d822a2f4b0bf6103f0b441a5337ffc31d57508d10e61b5403017` |
| `goblin-raider` | [`goblin-raider.png`](../assets-source/concepts/sheets/goblin-raider.png) | 2528×1696 | `299651f6fe8b4940e1f018f4238625605a1a21c7811ee307e67bd363fc0aeca2` |
| `orc-marauder` | [`orc-marauder.png`](../assets-source/concepts/sheets/orc-marauder.png) | 2528×1696 | `16e3c44f52eacc628d6466ae0295420d6b54cbd8d8b7ba02f1cd71db6ef9dd06` |
| `skeleton-sapper` | [`skeleton-sapper.png`](../assets-source/concepts/sheets/skeleton-sapper.png) | 2528×1696 | `307a5abd1556c6ec88908b096581afb6c6df49c9ff52f4d4444227e6243d1725` |
| `troll-brute` | [`troll-brute.png`](../assets-source/concepts/sheets/troll-brute.png) | 2528×1696 | `c3063b01566ef70f3da878c7c1e47764528e6f65320a744ae6e75061c30ec619` |
| preview | [`boards.jpg`](../assets-source/concepts/previews/boards.jpg) | — | `cc19aab5658ab97e16194130335100660a82a5249ca34ea35abac2ca1747d31b` |
| preview | [`structures.jpg`](../assets-source/concepts/previews/structures.jpg) | — | `4dbf020deae1e68c9eab53604f4dcef8e22c9c6f61df883868e4363eb9282671` |
| preview | [`armory.jpg`](../assets-source/concepts/previews/armory.jpg) | — | `21b5deef5e34c4191f8a17ee638bcb3e4a27705a64101b3576a110b66db3490f` |
| preview | [`horde.jpg`](../assets-source/concepts/previews/horde.jpg) | — | `4d421b45e2d7cf43ed941f734385c09b9367b5deadd5b809d65249d42534c12b` |

**Score: 90/100.** Six coherent boards; `moss-bastion` reads as a clean mid-value miniature reference. All 10 sheets match the locked palette and the 6-part breakdowns. Sapper turnaround still shows the black display base the bible tells Blender to omit.

## 3. Shared PBR Material Library (`P3-T3a`)

Review sheets: [`material-swatches-contact-sheet.png`](../assets-source/materials/previews/material-swatches-contact-sheet.png) · [`tiling-2x2-contact-sheet.png`](../assets-source/materials/previews/tiling-2x2-contact-sheet.png) · [`orm-channels-contact-sheet.png`](../assets-source/materials/previews/orm-channels-contact-sheet.png). Source: [`material_library.blend`](../assets-source/materials/material_library.blend) (`a972766181d5c51398194cebc4a88a3e364426b714f8d0688145892046d98981`), generator `blender/materials.py`.

45 KTX2 swatches (512 px, 14 materials × base/normal/ORM + 3 emissive) — 15.00 MiB GPU total. Per-file hashes: [`manifest.json`](../assets-source/materials/manifest.json).

**Score: 86/100.** 14 swatches tile seamlessly in the 2x2 check. ORM channels sit inside the bible ranges. Gore and brass read correctly. Cloth weave is fine-scale and becomes a visible grid at 1:1.

## 4. UI Icons, Atlas, PWA Icons & Key Art (`P3-T2`)

Review sheet: [`contact-sheet.png`](../assets-source/ui/contact-sheet.png) (`be96455f816573a52177bd9252224abf283134c1752bab0356a4aac76333898d`).

| Asset | Runtime derivative | Px | SHA-256 |
| --- | --- | --- | --- |
| Icon atlas | [`war-chest-icons.png`](../assets-source/ui/atlas/war-chest-icons.png) | 1024×1024 | `30b20f3314084e05b9595ed98d588c0a1bde8fd3a8a7ca578ca75748a2f37577` |
| Atlas frames | [`war-chest-icons.json`](../assets-source/ui/atlas/war-chest-icons.json) | — | `1f99cac44487fcb05ddc99afb61f25313b3c5fdd5f684da5296290b11bb1666d` |
| PWA any | [`icon-512.png`](../assets-source/ui/pwa/icon-512.png) | 512×512 | `425dc509a06c5288d10bc76d712c130dce83bc2e211ae0021a8be3380577eaa8` |
| PWA any | [`icon-192.png`](../assets-source/ui/pwa/icon-192.png) | 192×192 | `1b841b02f38ac6fd9b254f5b14133be280cf88d0f373a8da6b4dba30e8a8c643` |
| PWA maskable | [`icon-maskable-512.png`](../assets-source/ui/pwa/icon-maskable-512.png) | 512×512 | `a4e39e80c3e480810ede1c3f0808d11728640adea3ff0424957bae8be21195c7` |
| Launch hero | [`launch-hero-1920x1080.png`](../assets-source/ui/launch/launch-hero-1920x1080.png) | 1920×1080 | `679ee00d7f02e5f7f6ab24888c8bcd4e73e37bdff727831fe7211d46028a1bf6` |

| Icon | Branch | Locked (P6) | Cutout SHA-256 |
| --- | --- | --- | --- |
| Bare Hands ([`bare-hands.png`](../assets-source/ui/originals/cutouts/bare-hands.png)) | weapons | no | `bf3f70837381b26771d52f4aacf94cf09fd96c0d7305ade3739e3c788e7aa14a` |
| Spear ([`spear.png`](../assets-source/ui/originals/cutouts/spear.png)) | weapons | no | `becfabda3feb00dd7e67f257f299de28fae0d0b1117b859632d18d6fa0bda366` |
| Bow & Arrow ([`bow-arrow.png`](../assets-source/ui/originals/cutouts/bow-arrow.png)) | weapons | no | `939a46f3365a30b26de5cf63367495254652152ea09037dafbda15197d7a36a0` |
| Handgun ([`handgun.png`](../assets-source/ui/originals/cutouts/handgun.png)) | weapons | no | `3ca5215ca6be1bd592e79c66aa84c86a6d81d9c8d1746344cf92f96e6d799b44` |
| Wooden Fence ([`wooden-fence.png`](../assets-source/ui/originals/cutouts/wooden-fence.png)) | fortifications | no | `13c6809b468e05ec3e4b0f5e3343e348173b03a33d51f120a85d3e7affd49494` |
| Wooden Wall ([`wooden-wall.png`](../assets-source/ui/originals/cutouts/wooden-wall.png)) | fortifications | no | `18cdd879e603f510e21940dbca796b6f9b45dac2b3da6107c64a96aa36ebee56` |
| Repair Hammer ([`repair-hammer.png`](../assets-source/ui/originals/cutouts/repair-hammer.png)) | fortifications | no | `d46015937d6fe596f44826461ad85134433e1353ce745bf39c3b4fac020be922` |
| Start Wave ([`start-wave.png`](../assets-source/ui/originals/cutouts/start-wave.png)) | match | no | `989559d57facdd7cdd0ef12f1b9ce6b31e2ba98c9fffab4c1ba2d195fc1e65cc` |
| Settings ([`settings.png`](../assets-source/ui/originals/cutouts/settings.png)) | match | no | `141a3bf6961e343aec530e8d836bd9f25956430e5ec8f07ee7feb73ea67d6d07` |
| Gold Coin ([`gold-coin.png`](../assets-source/ui/originals/cutouts/gold-coin.png)) | hud | no | `96be0d9f61b386dc870d3424d99ea9ba8f583c5ce6db746c2b1fe84626da3659` |
| Meta Soul ([`meta-soul.png`](../assets-source/ui/originals/cutouts/meta-soul.png)) | hud | no | `d58344dcb5488e9bc4a7a53ac258d7286660e85ce03603e2a614b29ad63f6b72` |
| Gore Toggle ([`gore-toggle.png`](../assets-source/ui/originals/cutouts/gore-toggle.png)) | settings | no | `8598c27a358bbaded12bf3eda3feb31ef11f08a5ede138a062daef3677a9026a` |
| Seated Mode ([`seated-mode.png`](../assets-source/ui/originals/cutouts/seated-mode.png)) | settings | no | `afbba784315f4d17456b364ac3cbf7c211261eacf8a8245d3e423565214532b6` |
| Machine Gun ([`machine-gun.png`](../assets-source/ui/originals/cutouts/machine-gun.png)) | weapons | yes | `fb6d0ca943a98939677d5a1cf554a2ed9e80f63a5fd11cd6014e1f9b03c61c00` |
| Chain Link ([`chain-link.png`](../assets-source/ui/originals/cutouts/chain-link.png)) | fortifications | yes | `bb19c9613406216c6e897c465c46272bc7dfdb172c796cbd8bf2c4526f642a73` |
| Dark Magic ([`dark-magic.png`](../assets-source/ui/originals/cutouts/dark-magic.png)) | magic | yes | `526551f46d607e56fd25a097d6b49c03e470d8459d633dc73c9cb396d75e0852` |

**Icons score: 89/100.** 16 icons with bold silhouettes, clean alpha and no halos on the checkerboard. They stay legible at 32 px on both dark and bright passthrough backings. Locked P6 icons are visually distinct.

**Key art & PWA score: 88/100.** Launch hero has a strong focal hand-grab with the portal and horde in frame. The PWA keep icon stays centred inside the 80% maskable circle. The hero shows a horned blue brute that differs from the shipped Troll silhouette (acceptable for key art).

## 5. Structures — Keep, Rift Portal, War-Chest, VR Table (`P3-T4`)

Generators `blender/gen_keep.py`, `gen_portal.py`, `gen_war_chest.py`, `gen_vr_table.py` (shared `structures_kit.py`). Provenance with generator, bake and `.blend` hashes: [`provenance.json`](../assets-source/structures/provenance.json).

| Asset | High tris | LOD0 tris / ceiling | Bones / ceiling | Materials / ceiling | KTX2 map / ceiling | KTX2 GPU memory | GLB SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `keep` | 27,726 | **3,196** / 12,000 | 0 / — | 1 / 2 | 2048 / 2048 px | 4 maps, 21.33 MiB | `3c746ef24bcb125679651341c35d70f342e155845be44cd8d604dc7e48a9cadc` |
| `rift_portal` | 3,963 | **525** / 3,000 | 0 / — | 2 / 2 | 1024 / 1024 px | 6 maps, 6.00 MiB | `7e2e67dd87796a309e1521af2b093d829a1c4ecfcd2444fb3f604f46a3ece0db` |
| `vr_table` | 12,532 | **1,488** / 8,000 | 0 / — | 2 / 2 | 2048 / 2048 px | 7 maps, 37.33 MiB | `5c98654fd58f39d7a738b56e8eed7701c1d5604d55de865aaa95964c37b92358` |
| `war_chest` | 11,072 | **636** / 2,500 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `2257602a22c5f62e4dd9618b0e944d005305eec6da539c7eaaaba73eff15b74e` |

| Asset | Fixed high-vs-low render (front / iso / detail / underside / rear) | Source `.blend` (high / low) | Score |
| --- | --- | --- | --- |
| `keep` | [`keep_high_vs_low.png`](../assets-source/structures/renders/keep_high_vs_low.png) | `61eadaae65109571…` / `f86da2af14f9e49c…` | **82** |
| `rift_portal` | [`rift_portal_high_vs_low.png`](../assets-source/structures/renders/rift_portal_high_vs_low.png) | `f655331657655ffd…` / `9f2085d584f44b8e…` | **84** |
| `war_chest` | [`war_chest_high_vs_low.png`](../assets-source/structures/renders/war_chest_high_vs_low.png) | `e85b17f139c876f7…` / `5e9323148c0a64f1…` | **85** |
| `vr_table` | [`vr_table_high_vs_low.png`](../assets-source/structures/renders/vr_table_high_vs_low.png) | `2b656303d90c2e12…` / `58cdaedde20f96b4…` | **81** |

- **`keep` — 82/100.** Crenellated silhouette, portcullis, banner and amber slits all read. Low matches high closely. Stone albedo is light grey and the moss is thin compared with the concept, so it reads more toy than weathered.
- **`rift_portal` — 84/100.** Jagged obsidian arch with rune slots and a bright violet/crimson vortex. Flush plinth. High and low are near-identical. The vortex is a flat emissive disc, so the swirl motion must come from the Phase 4 shader.
- **`war_chest` — 85/100.** Clean banded chest with a brass lock plate and rivets. Strong silhouette at prop scale. Timber albedo is slightly orange-saturated compared with weathered oak.
- **`vr_table` — 81/100.** Timber frame, stone plinths, flush tiled deck and four torch sconces. Functional and readable. Deck tiling is busy and pale, and the torches are simple capsules (VR hall lighting will carry the mood).

## 6. Segment-Destructible Defenses (`P3-T5`)

Generator `blender/gen_defenses.py`. One shared 1024 px trim atlas for both families: [`defense_trim_atlas.png`](../assets-source/defenses/renders/defense_trim_atlas.png). Sources: [`defenses_high.blend`](../assets-source/defenses/blend/defenses_high.blend) (`abb739956c2123b3c83c9a4bb68ad345d49478877c3812540b5f98accf08ce08`), [`defenses_low.blend`](../assets-source/defenses/blend/defenses_low.blend) (`b252bea42edad98132c0a40bb35df1157e519451d6ab53b8fd17e932b1854722`).

Renders: [`three_state_progression.png`](../assets-source/defenses/renders/three_state_progression.png) (snapped 0.22 m run) · [`wooden_fence_high_vs_low.png`](../assets-source/defenses/renders/wooden_fence_high_vs_low.png) · [`wooden_wall_high_vs_low.png`](../assets-source/defenses/renders/wooden_wall_high_vs_low.png) · [`defense_debris_high_vs_low.png`](../assets-source/defenses/renders/defense_debris_high_vs_low.png)

| Asset | High tris | LOD0 tris / ceiling | Bones / ceiling | Materials / ceiling | KTX2 map / ceiling | KTX2 GPU memory | GLB SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `wooden_fence_intact` | 3,260 | **544** / 1,200 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `8c6af457a9ebfcf30a03792ca67dd4c86a603ee49db6cd3d2395fc2e695707ca` |
| `wooden_fence_splintered` | 3,282 | **532** / 1,200 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `ca1341430170fccefb93ebab18689aa5c16c1c9790dce10f54ea8de4871f9915` |
| `wooden_fence_breached` | 3,470 | **554** / 1,200 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `33841a6f2a710370808bf849d692e490efcb2eb473acdb3363cc2a0870debf1e` |
| `wooden_wall_intact` | 5,282 | **958** / 1,200 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `3bc608800dd2af785205ad5d8cfbc6510e1fcf7648a58dab1ea832bff8178039` |
| `wooden_wall_splintered` | 6,408 | **1,102** / 1,200 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `25606c602cb460cb83fb926048310a33c4679c17f7ee1a36f97b817136411940` |
| `wooden_wall_breached` | 6,386 | **1,094** / 1,200 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `7ed6b309ffd657978d0ffc571f7d194fd168f079395e05a9cf7a5f51e2b57a84` |
| `defense_corner_post` | 534 | **118** / 300 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `08f690004158cf037de35922e84e5a4abecdc0f74579d1897130acd181d262e3` |
| `defense_splinter_chip_a` | 140 | **20** / 300 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `25a8db76f4091c6b943f69c2403ca53ffb5690438fd87479edc861fdc220b520` |
| `defense_splinter_chip_b` | 224 | **32** / 300 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `42c7635803ca28b977eb10eb259bdfd54d16208e2ff97d616bd65f7d0b536f70` |
| `defense_splinter_chip_c` | 224 | **32** / 300 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `5b96c558a30487059e8fbbdf4de7edfe0cb98c85c5f863ebcda7cf61f5f23324` |

The KTX2 memory figure is the **shared** atlas (4.00 MiB), counted once for the family at runtime, not once per segment.

- **`wooden_fence` — 86/100.** All three states are clearly distinct at 0.22 m pitch. Lashings and sharpened stakes read well. The breached pile is low and walkable. High and low hold the same silhouette.
- **`wooden_wall` — 87/100.** Iron-strapped palisade with crisp splintered gashes. The breached state opens a clear walkable gap. Edge chamfers survive into low.
- **`debris` — 82/100.** Corner post with an iron cap matches the families. Splinter chips are deliberately minimal (20-32 tris) for instancing and read as wood chips only in motion.

## 7. Hand-Held Weapons (`P3-T6`)

Generator `blender/gen_weapons.py`. First-person grip check: [`first_person_grips.png`](../assets-source/weapons/renders/first_person_grips.png). Provenance: [`provenance.json`](../assets-source/weapons/provenance.json).

| Asset | High tris | LOD0 tris / ceiling | Bones / ceiling | Materials / ceiling | KTX2 map / ceiling | KTX2 GPU memory | GLB SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `spear` | 42,572 | **1,796** / 3,500 | 0 / — | 1 / 1 | 1024 / 1024 px | 4 maps, 5.33 MiB | `57ec3e5def3b3d8d369c03fd315c6b83e01499dfeb34ca854cae6011e6e7d565` |
| `bow` | 11,584 | **988** / 3,500 | 0 / — | 1 / 1 | 1024 / 1024 px | 4 maps, 5.33 MiB | `eb8d0111733d4a1a1ca6a1dbe26a397d9798e0497ec62bc98d79565b1ffe3871` |
| `arrow` | 17,904 | **572** / 600 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `a5fd5fe8d8a2ba6ca163f665cd93946085b8c215b8310cc7fc5ca86c75fe8696` |
| `handgun` | 48,000 | **1,612** / 3,500 | 0 / — | 1 / 1 | 1024 / 1024 px | 4 maps, 5.33 MiB | `ab9ceb1c0e5db12cec85e362b986128c20068263ad8f2aaf536b1fd6505df2a8` |
| `shell` | 2,016 | **128** / 180 | 0 / — | 1 / 1 | 1024 / 1024 px | 3 maps, 4.00 MiB | `f38559d64295824ef1456ddc8480d5300a78cd3c8997f0f68c661bb7c6378daa` |

| Asset | Fixed high-vs-low render | Source `.blend` (high / low) | Score |
| --- | --- | --- | --- |
| `spear` | [`spear_high_vs_low.png`](../assets-source/weapons/renders/spear_high_vs_low.png) | `2aa269ab6f2aa371…` / `e3d0bec0ef1b0b9e…` | **88** |
| `bow` | [`bow_high_vs_low.png`](../assets-source/weapons/renders/bow_high_vs_low.png) | `dd5b055912bffb6b…` / `ad5b2789ea61b7a5…` | **84** |
| `arrow` | [`arrow_high_vs_low.png`](../assets-source/weapons/renders/arrow_high_vs_low.png) | `2871a04a52769928…` / `d23526ebedc07e93…` | **85** |
| `handgun` | [`handgun_high_vs_low.png`](../assets-source/weapons/renders/handgun_high_vs_low.png) | `3b4d764cffd82ebf…` / `17a769b7888dc7c3…` | **82** |
| `shell` | [`shell_high_vs_low.png`](../assets-source/weapons/renders/shell_high_vs_low.png) | `3894fbba88b07a50…` / `59eb358701b1cdd3…` | **83** |

- **`spear` — 88/100.** Barbed iron head, rune band, spiral leather grip and butt cap. Low (1,796 tris) is near-indistinguishable from high at review distance.
- **`bow` — 84/100.** Recurve limbs with violet rune inlay, a wrapped grip and brass tips. Reads cleanly in the thumb-index grip render. The limb taper is slightly lumpy at the grip transition.
- **`arrow` — 85/100.** Steel head, crimson and ivory fletching, and a brass nock. Low bake keeps the grain. Fletching cloth uses the same fine weave check as the banners.
- **`handgun` — 82/100.** Brass cylinder with runes, dark iron barrel and rune-inlaid walnut grip. Proportions are chunky and toy-like. The frame is fairly blocky next to the concept's sculpted receiver.
- **`shell` — 83/100.** Simple brass casing with a rim. The low octagonal profile is visible only in close-up, which is fine for an instanced ejecta prop.

## 8. Dismemberment-Ready Enemies (`P3-T7a`, `P3-T7b`)

Every enemy passes the Dismemberment Character Contract in `make model-check`: 6 bones (`torso` root → `head`, `arm_l`, `arm_r`, `leg_l`, `leg_r`), 6 sealed skinned sub-meshes, 5 hidden torso-parented stump caps, and 6 clips (`idle`, `run`, `climb_edge` 0.8 s, `attack_wall`, `attack_keep`, `flinch`). Combined manifest: [`manifest.json`](../assets-source/enemies/manifest.json).

| Asset | High tris | LOD0 tris / ceiling | Bones / ceiling | Materials / ceiling | KTX2 map / ceiling | KTX2 GPU memory | GLB SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `goblin_raider` | 53,980 | **3,276** / 3,500 | 6 / 24 | 1 / 2 | 1024 / 1024 px | 4 maps, 5.33 MiB | `d12f03cf20f40f4b1ffaf673ac080bbd5a2224d3ca5edc8f2ba3fc6de506f9d6` |
| `skeleton_sapper` | 68,552 | **3,890** / 4,000 | 6 / 24 | 1 / 2 | 1024 / 1024 px | 4 maps, 5.33 MiB | `a72e2a139212f845921bc1af528a3d35696547d8d13e648a2101c8f6bb919f39` |
| `orc_marauder` | 158,404 | **5,218** / 5,500 | 6 / 24 | 1 / 2 | 1024 / 1024 px | 4 maps, 5.33 MiB | `830cba4a240e82dcd0f00cbb7449008785558bfc5f976d1c698b27728192bd6a` |
| `troll_brute` | 119,048 | **8,628** / 9,500 | 6 / 24 | 1 / 2 | 1024 / 1024 px | 4 maps, 5.33 MiB | `09c424591f237762ddf9626e4c99c1f1a2466d4b0032d78ce7d67c8e433394ba` |

| Enemy | Turntable | Dismembered pose (stumps + sealed caps) | `climb_edge` mid-frame | High vs low | Source `.blend` (high / low) | Score |
| --- | --- | --- | --- | --- | --- | --- |
| `goblin_raider` | [`goblin_raider_turntable.png`](../assets-source/enemies/goblin_raider/renders/goblin_raider_turntable.png) | [`goblin_raider_dismembered.png`](../assets-source/enemies/goblin_raider/renders/goblin_raider_dismembered.png) | [`goblin_raider_clips.png`](../assets-source/enemies/goblin_raider/renders/goblin_raider_clips.png) (row 1, 0.40 s MID) | [`goblin_raider_high_vs_low.png`](../assets-source/enemies/goblin_raider/renders/goblin_raider_high_vs_low.png) | `596c530dcef082e6…` / `295448b96bb2ebef…` | **80** |
| `skeleton_sapper` | [`skeleton_sapper_turntable.png`](../assets-source/enemies/skeleton_sapper/renders/skeleton_sapper_turntable.png) | [`skeleton_sapper_dismembered.png`](../assets-source/enemies/skeleton_sapper/renders/skeleton_sapper_dismembered.png) | [`skeleton_sapper_clips.png`](../assets-source/enemies/skeleton_sapper/renders/skeleton_sapper_clips.png) (row 1, 0.40 s MID) | [`skeleton_sapper_high_vs_low.png`](../assets-source/enemies/skeleton_sapper/renders/skeleton_sapper_high_vs_low.png) | `429d2d823b407170…` / `f1843a34a29a31a6…` | **84** |
| `orc_marauder` | [`orc_marauder_turntable.png`](../assets-source/enemies/orc_marauder/renders/orc_marauder_turntable.png) | [`orc_marauder_dismembered.png`](../assets-source/enemies/orc_marauder/renders/orc_marauder_dismembered.png) | [`orc_marauder_climb_edge.png`](../assets-source/enemies/orc_marauder/renders/orc_marauder_climb_edge.png) | [`orc_marauder_high_vs_low.png`](../assets-source/enemies/orc_marauder/renders/orc_marauder_high_vs_low.png) | `07d64f6a5e314b54…` / `b107560edc72ded8…` | **84** |
| `troll_brute` | [`troll_brute_turntable.png`](../assets-source/enemies/troll_brute/renders/troll_brute_turntable.png) | [`troll_brute_dismembered.png`](../assets-source/enemies/troll_brute/renders/troll_brute_dismembered.png) | [`troll_brute_climb_edge.png`](../assets-source/enemies/troll_brute/renders/troll_brute_climb_edge.png) | [`troll_brute_high_vs_low.png`](../assets-source/enemies/troll_brute/renders/troll_brute_high_vs_low.png) | `87132f5d6bccde06…` / `4645e09998197676…` | **85** |

Additional clip sheets: [`goblin_raider_clips.png`](../assets-source/enemies/goblin_raider/renders/goblin_raider_clips.png) · [`skeleton_sapper_clips.png`](../assets-source/enemies/skeleton_sapper/renders/skeleton_sapper_clips.png) · [`orc_marauder_clips.png`](../assets-source/enemies/orc_marauder/renders/orc_marauder_clips.png) · [`troll_brute_clips.png`](../assets-source/enemies/troll_brute/renders/troll_brute_clips.png).

`orc_marauder_high_vs_low.png` and `troll_brute_high_vs_low.png` were rendered in `P3-T8` (EEVEE, same orthographic camera, high and low `.blend` files opened read-only, stumps hidden) because `P3-T7b` shipped no high/low comparison.

- **`goblin_raider` — 80/100.** Ears, fangs, yellow eyes, cross-strap, loincloth and jagged dagger all read at 0.13 m. Clips are readable. Skin renders pastel (#5b9442 albedo under bright studio light) and the limbs are faceted. **Fixed in T8:** concentric bullseye stump caps replaced with a solid bone core (commit `f109aae`). Borderline, so owner attention is requested.
- **`skeleton_sapper` — 84/100.** Grinning skull with amber sockets, rust hood and scarf, iron-banded keg with a lit fuse, and zero-blood shatter caps. Strong silhouette contrast. The hood cloth carries the fine weave grid at 1:1.
- **`orc_marauder` — 84/100.** Spiked pauldrons, chest plate, cleaver, tusks and boots. Strong armored silhouette. Sealed crimson caps have a bone core. Pauldrons are smooth hemispheres and the cleaver is a flat slab.
- **`troll_brute` — 85/100.** Slate stone-hide with crack lines, sage moss shoulders, horns, tusks, amber eyes and a spiked club. Best mass and readability in the roster. Club head is chunky but reads clearly. Neck seam fixed in the final T7b render.

### Known issues carried into owner review

1. **Goblin Raider is at the 80 floor.** The skin albedo (`#5b9442`) renders pastel under the bright studio rig, and the low-poly limbs are visibly faceted. It is fixable with a skin-value pass and limb smoothing in `blender/gen_goblin.py`. It was not re-authored in `P3-T8`.
2. **Fine cloth weave** (`mat_cloth_banner`) shows as a regular grid on loincloths, the sapper hood and arrow fletching at 1:1. It is invisible at play distance on Quest 3, but noticeable in close-up VR.
3. **Enemy LOD0 uses one material** (budget 2). Gore caps share the atlas, so a runtime gore-intensity tint must use a vertex/UV mask, not a material swap.
4. **Enemy skinning is rigid** (each zone weighted 1.0 to its bone), which suits the 6-body ragdoll contract. Joints crease rather than bend smoothly in `run`/`attack` clips.

## 9. Owner Sign-Off

Paul: check each asset you approve for Phase 4 runtime promotion (`P4-T1` → `public/assets/`). Leave a box unchecked and add a note to send an asset back. Every hash above is bound to this review; any regeneration invalidates the corresponding row.

| # | Asset | Independent score | Owner approval |
| --- | --- | ---: | --- |
| 1 | Concept boards & 10 concept sheets (`P3-T1`) | 90 | - [x] Approved |
| 2 | Shared PBR material library, 14 swatches (`P3-T3a`) | 86 | - [x] Approved |
| 3 | 16 War-Chest/HUD icons + atlas (`P3-T2`) | 89 | - [x] Approved |
| 4 | Launch hero + PWA 192/512/maskable icons (`P3-T2`) | 88 | - [x] Approved |
| 5 | Keep Fortress (`P3-T4`) | 82 | - [x] Approved |
| 6 | Dimensional Rift Portal (`P3-T4`) | 84 | - [x] Approved |
| 7 | War-Chest prop (`P3-T4`) | 85 | - [x] Approved |
| 8 | VR Dungeon War-Table (`P3-T4`) | 81 | - [x] Approved |
| 9 | Wooden Fence intact / splintered / breached (`P3-T5`) | 86 | - [x] Approved |
| 10 | Wooden Wall intact / splintered / breached (`P3-T5`) | 87 | - [x] Approved |
| 11 | Corner post + 3 splinter chips (`P3-T5`) | 82 | - [x] Approved |
| 12 | Dark-Iron Spear (`P3-T6`) | 88 | - [x] Approved |
| 13 | Arcane Bow (`P3-T6`) | 84 | - [x] Approved |
| 14 | Fletched Arrow (`P3-T6`) | 85 | - [x] Approved |
| 15 | Dark-Fantasy Revolver (`P3-T6`) | 82 | - [x] Approved |
| 16 | Brass Shell Casing (`P3-T6`) | 83 | - [x] Approved |
| 17 | Goblin Raider (`P3-T7a`) | 80 | - [x] Approved |
| 18 | Skeleton Sapper (`P3-T7a`) | 84 | - [x] Approved |
| 19 | Orc Marauder (`P3-T7b`) | 84 | - [x] Approved |
| 20 | Troll Brute (`P3-T7b`) | 85 | - [x] Approved |

- [x] **Batch sign-off:** Paul Robello approves the Phase 3 MVP asset batch above for `P4-T1` runtime promotion. Date: 2026-12-05 (`OWNER_SIGN_OFF: APPROVED`)

Reviewer notes from Paul:

> All approved (2026-12-05, 3:57 PM PST).
