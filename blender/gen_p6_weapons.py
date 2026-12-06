"""Deterministic Blender 5.2.2 LTS generator for Table War XR Phase 6 weapons (P6-T4).

Builds five rigid Phase 6 expansion weapon assets from checked-in procedural geometry
and the shared `blender/materials.py` Cycles PBR library:

- `machine_gun`  Runic dark-fantasy repeating gun (quad-fluted barrel cluster, brass
                 cooling shroud, rotary 45-round drum, side hand-crank, amber vents).
- `sword`        Dark-iron runic broadsword matching `MELEE_BLADE_GEOMETRY.sword`
                 (`edgeStart=0.04 m`, `edgeEnd=0.34 m`, 0.30 m blade length).
- `battle_axe`   Bearded dark-iron battle axe matching `MELEE_BLADE_GEOMETRY.battle_axe`
                 (`edgeStart=0.20 m`, `edgeEnd=0.34 m`, 0.14 m bearded cutting edge).
- `shotgun`      Dark-fantasy Blunderbuss shotgun with flared brass bell muzzle and
                 under-barrel pump fore-end at `SHOTGUN_FORE_END_OFFSET_METERS = 0.15 m`.
- `grenade`      Alchemical fire/shrapnel grenade with scored iron casing, glowing core
                 seams, brass rune band, pull-ring safety pin, and curved alchemical fuse.

Every asset is built in high-poly and low-poly tiers from the same parametric builders,
baked high-to-low in Cycles into one 1024 px texture set (baseColor / normal / ORM /
emissive), encoded to UASTC KTX2 via `scripts/assets/encode_ktx2.py`, exported as an
image-free GLB referencing its sibling KTX2 textures through required `KHR_texture_basisu`,
validated with `scripts/validate_glbs.py`, and rendered into fixed high-vs-low and
first-person grip review sheets.

Headless CLI invocation (never attach to a live Blender session):

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_p6_weapons.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path
from typing import Any

import bpy
import numpy as np
from mathutils import Vector

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

import gen_weapons as gw  # noqa: E402
import materials as lib  # noqa: E402

REPO_ROOT = BLENDER_DIR.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
SCRIPTS_ASSETS_DIR = SCRIPTS_DIR / "assets"
for _path in (SCRIPTS_DIR, SCRIPTS_ASSETS_DIR):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

DEFAULT_OUTPUT_DIR = REPO_ROOT / "assets-source" / "p6-weapons"
TAU = math.tau
TEX_SIZE = gw.TEX_SIZE
ATLAS_MARGIN_PX = gw.ATLAS_MARGIN_PX
ASSET_ORDER: tuple[str, ...] = ("machine_gun", "sword", "battle_axe", "shotgun", "grenade")
CLASS_TRI_BUDGET: dict[str, int] = {
    "machine_gun": 3500,
    "sword": 3500,
    "battle_axe": 3500,
    "shotgun": 3500,
    "grenade": 2000,
}

Vec2 = gw.Vec2
Vec3 = gw.Vec3
PartBuilder = gw.PartBuilder
PartSpec = gw.PartSpec
AssetSpec = gw.AssetSpec
MatRecipe = gw.MatRecipe
BuiltAsset = gw.BuiltAsset


def _hi(g: PartBuilder, low: int, high: int) -> int:
    return high if g.hi else low


# ---------------------------------------------------------------------------
# 1. Machine Gun (Runic Repeating Dark-Fantasy Gatling / Box-Drum Carbine)
# ---------------------------------------------------------------------------


def mg_receiver(g: PartBuilder) -> None:
    outline: list[Vec2] = [
        (-0.022, 0.018),
        (0.095, 0.018),
        (0.098, 0.024),
        (0.098, 0.056),
        (0.088, 0.064),
        (0.002, 0.064),
        (-0.018, 0.058),
        (-0.028, 0.044),
        (-0.028, 0.024),
    ]
    gw.slab(
        g,
        outline,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0135,
        peak_half=0.0175,
        round_dist=0.007,
        step=0.0032 if g.hi else 0.014,
        tile=0.18,
    )
    # Top sighting rib & chamfered heat-vent housing
    rib: list[Vec2] = [
        (-0.008, 0.062),
        (0.086, 0.062),
        (0.082, 0.072),
        (-0.002, 0.072),
    ]
    gw.slab(
        g,
        rib,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0055,
        peak_half=0.0078,
        round_dist=0.003,
        step=0.0025 if g.hi else 0.012,
        tile=0.18,
    )


def mg_barrels(g: PartBuilder) -> None:
    # 3-barrel clustered dark-iron rotary bundle centered at (0, 0.040, z)
    r_orbit = 0.0082
    seg = _hi(g, 8, 24)
    for k in range(3):
        ang = math.pi * 0.5 + TAU * k / 3.0
        ox = r_orbit * math.cos(ang)
        oy = 0.040 + r_orbit * math.sin(ang)
        profile = [
            (0.088, 0.0),
            (0.088, 0.0044),
            (0.205, 0.0042),
            (0.212, 0.0052),
            (0.214, 0.0044),
            (0.214, 0.0026),
            (0.198, 0.0022),
            (0.198, 0.0),
        ]
        gw.lathe(g, (ox, oy, 0.0), (0.0, 0.0, 1.0), profile, seg, tile=0.18)
    # Central iron spindle + muzzle stabilizer collar
    spindle = [(0.086, 0.0), (0.086, 0.0040), (0.206, 0.0040), (0.208, 0.0)]
    gw.lathe(g, (0.0, 0.040, 0.0), (0.0, 0.0, 1.0), spindle, _hi(g, 8, 20), tile=0.18)
    clamp = [
        (0.190, 0.0),
        (0.190, 0.0135),
        (0.192, 0.0158),
        (0.202, 0.0158),
        (0.204, 0.0135),
        (0.204, 0.0),
    ]
    gw.lathe(g, (0.0, 0.040, 0.0), (0.0, 0.0, 1.0), clamp, _hi(g, 12, 36), tile=0.18)


def mg_shroud_and_drum(g: PartBuilder) -> None:
    # Fluted burnished-brass cooling jacket around barrel base
    zs = list(np.linspace(0.095, 0.175, 24)) if g.hi else [0.095, 0.122, 0.148, 0.175]
    shroud = [(0.092, 0.0), (0.092, 0.0170), (0.094, 0.0185)]
    shroud += [(float(z), 0.0182) for z in zs]
    shroud += [(0.177, 0.0185), (0.179, 0.0168), (0.179, 0.0)]

    def cooling_ribs(th: float, p: Vector, _r: float) -> float:
        rib = 0.06 * math.sin((p.z - 0.095) * 260.0)
        flute = 0.035 * math.cos(th * 8.0)
        return 1.0 + rib + flute

    gw.lathe(
        g,
        (0.0, 0.040, 0.0),
        (0.0, 0.0, 1.0),
        shroud,
        _hi(g, 12, 48),
        tile=0.15,
        radial=cooling_ribs if g.hi else None,
    )
    # 45-round rotary brass drum magazine slung beneath receiver at (0, -0.008, 0.048)
    drum_profile = [
        (-0.020, 0.0),
        (-0.020, 0.026),
        (-0.018, 0.031),
        (-0.014, 0.032),
        (0.014, 0.032),
        (0.018, 0.031),
        (0.020, 0.026),
        (0.020, 0.0),
    ]

    def drum_ribs(th: float, p: Vector, _r: float) -> float:
        if abs(p.x) > 0.016:
            return 1.0
        return 1.0 + 0.03 * math.cos(th * 12.0)

    gw.lathe(
        g,
        (0.0, -0.008, 0.048),
        (1.0, 0.0, 0.0),
        drum_profile,
        _hi(g, 14, 48),
        tile=0.15,
        up=(0.0, 1.0, 0.0),
        radial=drum_ribs if g.hi else None,
    )
    # Side hand-crank boss + crank arm on +X right side of receiver (distinct pole points -> zero degenerate tris)
    hub = [(0.015, 0.0), (0.015, 0.009), (0.026, 0.009), (0.028, 0.006), (0.028, 0.0)]
    gw.lathe(g, (0.0, 0.034, 0.018), (1.0, 0.0, 0.0), hub, _hi(g, 8, 24), tile=0.15)
    arm_pts = [
        (0.0235, 0.035, 0.019),
        (0.024, 0.034, 0.018),
        (0.028, 0.022, 0.006),
        (0.030, 0.010, -0.004),
        (0.0305, 0.009, -0.005),
    ]
    gw.sweep(
        g,
        arm_pts,
        [(0.0, 0.0), (0.0042, 0.0032), (0.0038, 0.0028), (0.0040, 0.0030), (0.0, 0.0)],
        _hi(g, 6, 16),
        tile=0.15,
        up=(1.0, 0.0, 0.0),
    )
    # Brass handle peg extending +X from crank tip
    peg = [(0.028, 0.0), (0.028, 0.0042), (0.048, 0.0048), (0.050, 0.0035), (0.050, 0.0)]
    gw.lathe(g, (0.0, 0.010, -0.004), (1.0, 0.0, 0.0), peg, _hi(g, 8, 20), tile=0.15)
    # Brass trigger guard loop (distinct pole caps + up=(1,0,0) for YZ-plane sweep)
    guard_pts = [
        (0.0, 0.021, 0.024),
        (0.0, 0.020, 0.024),
        (0.0, 0.000, 0.024),
        (0.0, -0.004, 0.012),
        (0.0, 0.002, 0.004),
        (0.0, 0.020, 0.002),
        (0.0, 0.021, 0.002),
    ]
    gw.sweep(
        g,
        guard_pts,
        [(0.0, 0.0), (0.0026, 0.0045), (0.0026, 0.0045), (0.0026, 0.0045), (0.0026, 0.0045), (0.0026, 0.0045), (0.0, 0.0)],
        _hi(g, 6, 16),
        tile=0.15,
        up=(1.0, 0.0, 0.0),
    )


def mg_stock_and_grip(g: PartBuilder) -> None:
    # Compact curved walnut rear stock & wrist brace
    stock: list[Vec2] = [
        (-0.024, 0.052),
        (-0.078, 0.048),
        (-0.086, 0.038),
        (-0.086, -0.010),
        (-0.072, -0.014),
        (-0.040, 0.016),
        (-0.020, 0.020),
    ]
    gw.slab(
        g,
        stock,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.009,
        peak_half=0.013,
        round_dist=0.006,
        step=0.0035 if g.hi else 0.015,
        tile=0.22,
    )


def mg_grip_wrap(g: PartBuilder) -> None:
    # Ergonomic pistol grip centered at gripSocket (0, 0, 0)
    path = [
        (0.0, 0.024, 0.004),
        (0.0, 0.012, 0.002),
        (0.0, 0.000, 0.000),
        (0.0, -0.016, -0.004),
        (0.0, -0.034, -0.008),
        (0.0, -0.046, -0.012),
    ]
    radii = [
        (0.0, 0.0),
        (0.0115, 0.0145),
        (0.0122, 0.0152),
        (0.0126, 0.0158),
        (0.0132, 0.0165),
        (0.0120, 0.0145),
        (0.0, 0.0),
    ]
    gw.sweep(g, [path[0], *path[1:], path[-1]], radii, _hi(g, 10, 32), tile=0.12)


def mg_rune_vents(g: PartBuilder) -> None:
    # Glowing runic heat-vent strips along left/right upper receiver shoulders
    for side in (-1.0, 1.0):
        outline: list[Vec2] = [
            (0.008, 0.044),
            (0.082, 0.044),
            (0.082, 0.056),
            (0.008, 0.056),
        ]
        gw.slab(
            g,
            outline,
            (side * 0.0168, 0.0, 0.0),
            (0.0, 0.0, 1.0),
            (0.0, 1.0, 0.0),
            edge_half=0.0014,
            peak_half=0.0024,
            round_dist=0.002,
            step=0.0025 if g.hi else 0.012,
            tile=0.18,
        )


def rune_mg_vent(co: Vector, fc: Vector) -> Vec2 | None:
    if not (0.010 <= fc.z <= 0.080) or abs(fc.x) < 0.016:
        return None
    u = (co.y - 0.045) / 0.010
    v = (co.z - 0.010) / 0.070
    return (u, v * 0.75)


MACHINE_GUN = AssetSpec(
    asset_id="machine_gun",
    title="RUNIC MACHINE GUN",
    materials={
        "iron": MatRecipe("mat_forged_iron", uv_scale=1.8, preview_hex="#3b404a"),
        "brass": MatRecipe("mat_burnished_brass", uv_scale=2.0, preview_hex="#b58942"),
        "oak": MatRecipe("mat_oak_timber", uv_scale=1.6, preview_hex="#855834"),
        "leather": MatRecipe("mat_leather_grip", uv_scale=1.6, preview_hex="#6e4327"),
        "vent_glow": MatRecipe(
            "mat_forged_iron",
            uv_scale=1.8,
            rune_carve="#3a1c08",
            rune_glow="#ff9f38",
            rune_glow_strength=1.0,
            preview_hex="#ff9f38",
        ),
    },
    parts=[
        PartSpec("receiver", "iron", mg_receiver),
        PartSpec("barrels", "iron", mg_barrels),
        PartSpec("shroud_and_drum", "brass", mg_shroud_and_drum),
        PartSpec("stock", "oak", mg_stock_and_grip),
        PartSpec("grip_wrap", "leather", mg_grip_wrap),
        PartSpec("rune_vents", "vent_glow", mg_rune_vents, rune=rune_mg_vent),
    ],
    sockets={
        "gripSocket": (0.0, 0.0, 0.0),
        "muzzleSocket": (0.0, 0.040, 0.214),
        "ejectSocket": (0.022, 0.044, 0.040),
        "drumSocket": (0.0, -0.008, 0.048),
    },
)


# ---------------------------------------------------------------------------
# 2. Sword (Dark-Iron Runic Broadsword, blade 0.04..0.34 m = 0.30 m exact)
# ---------------------------------------------------------------------------


def sword_blade(g: PartBuilder) -> None:
    # Blade lies in YZ plane (width along Y, thin along X) matching hammer-grip palmNormal = +/-X
    half_outline: list[Vec2] = [
        (0.340, 0.0000),
        (0.315, 0.0110),
        (0.280, 0.0168),
        (0.210, 0.0195),
        (0.120, 0.0218),
        (0.055, 0.0235),
        (0.040, 0.0220),
    ]
    outline = half_outline + [(z, -y) for z, y in reversed(half_outline[1:])]
    gw.slab(
        g,
        outline,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0005,
        peak_half=0.0044,
        round_dist=0.014,
        step=0.0014 if g.hi else 0.0085,
        tile=0.18,
        profile="linear",
    )


def sword_fuller_spine(g: PartBuilder) -> None:
    # Runic central bronze/iron fuller band inlaid along z = 0.049..0.252 (proud of blade ridge in LOD0 + clear of z=0.046 collar)
    spine: list[Vec2] = [
        (0.049, -0.0068),
        (0.235, -0.0048),
        (0.252, 0.0000),
        (0.235, 0.0048),
        (0.049, 0.0068),
    ]
    gw.slab(
        g,
        spine,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0046,
        peak_half=0.0058,
        round_dist=0.003,
        step=0.0018 if g.hi else 0.009,
        tile=0.18,
    )


def sword_crossguard(g: PartBuilder) -> None:
    # Swept gothic dark-iron quillons spanning y = -0.058..+0.058 at z = 0.038
    path = [
        (0.0, -0.058, 0.046),
        (0.0, -0.046, 0.040),
        (0.0, -0.022, 0.036),
        (0.0, 0.000, 0.035),
        (0.0, 0.022, 0.036),
        (0.0, 0.046, 0.040),
        (0.0, 0.058, 0.046),
    ]
    radii = [
        (0.0, 0.0),
        (0.0072, 0.0072),
        (0.0054, 0.0062),
        (0.0078, 0.0092),
        (0.0105, 0.0115),
        (0.0078, 0.0092),
        (0.0054, 0.0062),
        (0.0072, 0.0072),
        (0.0, 0.0),
    ]
    gw.sweep(g, [path[0], *path, path[-1]], radii, _hi(g, 8, 28), tile=0.18, up=(0.0, 0.0, 1.0))


def sword_brass_trim(g: PartBuilder) -> None:
    # Central brass guard collar + pommel crown ring
    collar = [
        (0.028, 0.0),
        (0.028, 0.0125),
        (0.030, 0.0145),
        (0.044, 0.0145),
        (0.046, 0.0120),
        (0.046, 0.0),
    ]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), collar, _hi(g, 10, 32), tile=0.15, squash=1.22)
    ring = [
        (-0.054, 0.0),
        (-0.054, 0.0120),
        (-0.052, 0.0138),
        (-0.046, 0.0138),
        (-0.044, 0.0118),
        (-0.044, 0.0),
    ]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), ring, _hi(g, 10, 32), tile=0.15, squash=1.15)


def sword_grip(g: PartBuilder) -> None:
    zs = list(np.linspace(-0.046, 0.030, 48)) if g.hi else [-0.046, -0.020, 0.005, 0.030]
    profile = [(-0.048, 0.0), (-0.048, 0.0096)]
    profile += [(float(z), 0.0108 + 0.0010 * math.cos((z + 0.008) * 40.0)) for z in zs]
    profile += [(0.032, 0.0096), (0.032, 0.0)]

    def wrap(th: float, p: Vector, _r: float) -> float:
        phase = (th / TAU - p.z / 0.0105) % 1.0
        ridge = 0.5 + 0.5 * math.cos(TAU * phase)
        return 1.0 + 0.055 * ridge**3

    gw.lathe(
        g,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        profile,
        _hi(g, 12, 44),
        tile=0.12,
        squash=1.20,
        radial=wrap if g.hi else None,
    )


def sword_pommel(g: PartBuilder) -> None:
    profile = [
        (-0.078, 0.0),
        (-0.074, 0.0068),
        (-0.066, 0.0165),
        (-0.060, 0.0172),
        (-0.054, 0.0140),
        (-0.051, 0.0095),
        (-0.051, 0.0),
    ]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), profile, _hi(g, 8, 16), tile=0.18, phase=math.pi / 8)


def rune_sword_fuller(co: Vector, fc: Vector) -> Vec2 | None:
    if not (0.054 <= fc.z <= 0.226) or abs(fc.x) < 0.0025:
        return None
    u = (co.y / 0.010) + 0.5
    v = (co.z - 0.054) / 0.172 * 0.875
    return (u, v)


SWORD = AssetSpec(
    asset_id="sword",
    title="RUNIC BROADSWORD",
    materials={
        "iron": MatRecipe("mat_forged_iron", uv_scale=1.9, preview_hex="#3b404a"),
        "fuller_glow": MatRecipe(
            "mat_arcane_bronze_runes",
            uv_scale=1.8,
            rune_carve="#2b1642",
            rune_glow="#ff9f38",
            rune_glow_strength=0.95,
            preview_hex="#b58942",
        ),
        "brass": MatRecipe("mat_burnished_brass", uv_scale=2.0, preview_hex="#b58942"),
        "leather": MatRecipe("mat_leather_grip", uv_scale=1.6, preview_hex="#6e4327"),
    },
    parts=[
        PartSpec("blade", "iron", sword_blade, sharp_deg=60.0),
        PartSpec("fuller", "fuller_glow", sword_fuller_spine, rune=rune_sword_fuller),
        PartSpec("crossguard", "iron", sword_crossguard),
        PartSpec("brass_trim", "brass", sword_brass_trim),
        PartSpec("grip_wrap", "leather", sword_grip),
        PartSpec("pommel", "iron", sword_pommel),
    ],
    sockets={
        "gripSocket": (0.0, 0.0, 0.0),
        "bladeStartSocket": (0.0, 0.0, 0.040),
        "bladeTipSocket": (0.0, 0.0, 0.340),
    },
)


# ---------------------------------------------------------------------------
# 3. Battle Axe (Bearded Dark-Iron Battle Axe, edge 0.20..0.34 m = 0.14 m exact)
# ---------------------------------------------------------------------------


def axe_haft(g: PartBuilder) -> None:
    zs = list(np.linspace(-0.095, 0.348, 48)) if g.hi else [-0.095, -0.02, 0.08, 0.18, 0.27, 0.348]
    profile = [(-0.098, 0.0)]
    for z in zs:
        t = (z + 0.095) / 0.443
        r = 0.0094 + 0.0014 * math.sin(math.pi * t)
        profile.append((float(z), r))
    profile.append((0.352, 0.0))
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), profile, _hi(g, 10, 32), tile=0.22, squash=1.22, proc_along_u=True)


def axe_grip_wrap(g: PartBuilder) -> None:
    zs = list(np.linspace(-0.056, 0.056, 48)) if g.hi else [-0.056, -0.018, 0.018, 0.056]
    profile = [(-0.058, 0.0), (-0.058, 0.0096)] + [(float(z), 0.0112) for z in zs] + [(0.058, 0.0096), (0.058, 0.0)]

    def wrap(th: float, p: Vector, _r: float) -> float:
        phase = (th / TAU - p.z / 0.0115) % 1.0
        ridge = 0.5 + 0.5 * math.cos(TAU * phase)
        return 1.0 + 0.055 * ridge**3

    gw.lathe(
        g,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        profile,
        _hi(g, 12, 44),
        tile=0.12,
        squash=1.22,
        radial=wrap if g.hi else None,
    )


def axe_fittings(g: PartBuilder) -> None:
    # Brass grip collars + head reinforcement collar
    for z0, z1, r in ((-0.064, -0.056, 0.0128), (0.056, 0.064, 0.0128), (0.242, 0.254, 0.0138)):
        prof = [(z0, 0.0), (z0, r - 0.001), (z0 + 0.001, r), (z1 - 0.001, r), (z1, r - 0.001), (z1, 0.0)]
        gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), prof, _hi(g, 10, 32), tile=0.15, squash=1.22)
    # Iron butt pommel cap + top spear-point finial
    butt = [(-0.114, 0.0), (-0.106, 0.0085), (-0.096, 0.0132), (-0.090, 0.0115), (-0.090, 0.0)]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), butt, _hi(g, 8, 20), tile=0.18, squash=1.18)
    finial = [(0.340, 0.0), (0.340, 0.0130), (0.348, 0.0110), (0.372, 0.0032), (0.382, 0.0)]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0), finial, _hi(g, 8, 24), tile=0.18)


def axe_head(g: PartBuilder) -> None:
    # Bearded crescent axe blade (z = 0.200..0.340, cutting arc reaching y = +0.102) + rear spike (y = -0.058)
    outline: list[Vec2] = [
        # Top horn at z = 0.340
        (0.340, 0.092),
        (0.326, 0.101),
        (0.296, 0.104),
        (0.262, 0.100),
        (0.228, 0.092),
        (0.200, 0.078),
        # Bearded inner hook curving back into haft socket
        (0.218, 0.044),
        (0.252, 0.032),
        (0.256, 0.012),
        # Rear counterweight spike
        (0.260, -0.022),
        (0.272, -0.058),
        (0.296, -0.034),
        (0.312, -0.012),
        # Upper socket cheek back to top horn
        (0.324, 0.014),
        (0.316, 0.042),
    ]
    gw.slab(
        g,
        outline,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0007,
        peak_half=0.0130,
        round_dist=0.024,
        step=0.0018 if g.hi else 0.0095,
        tile=0.18,
        profile="linear",
    )


def rune_axe_cheek(co: Vector, fc: Vector) -> Vec2 | None:
    if not (0.256 <= fc.z <= 0.316 and 0.032 <= fc.y <= 0.074) or abs(fc.x) < 0.004:
        return None
    u = (co.y - 0.036) / 0.032
    v = (co.z - 0.258) / 0.056 * 0.5
    return (u, v)


BATTLE_AXE = AssetSpec(
    asset_id="battle_axe",
    title="BEARDED BATTLE AXE",
    materials={
        "oak": MatRecipe("mat_oak_timber", uv_scale=1.5, preview_hex="#855834"),
        "leather": MatRecipe("mat_leather_grip", uv_scale=1.6, preview_hex="#6e4327"),
        "brass": MatRecipe("mat_burnished_brass", uv_scale=2.0, preview_hex="#b58942"),
        "iron_rune": MatRecipe(
            "mat_forged_iron",
            uv_scale=1.8,
            rune_carve="#2f1708",
            rune_glow="#ff9f38",
            rune_glow_strength=0.9,
            preview_hex="#3b404a",
        ),
    },
    parts=[
        PartSpec("haft", "oak", axe_haft),
        PartSpec("grip_wrap", "leather", axe_grip_wrap),
        PartSpec("fittings", "brass", axe_fittings),
        PartSpec("axe_head", "iron_rune", axe_head, rune=rune_axe_cheek, sharp_deg=55.0),
    ],
    sockets={
        "gripSocket": (0.0, 0.0, 0.0),
        "bladeStartSocket": (0.0, 0.078, 0.200),
        "bladeTipSocket": (0.0, 0.092, 0.340),
    },
)


# ---------------------------------------------------------------------------
# 4. Shotgun (Dark-Fantasy Blunderbuss Shotgun, pump fore-end at z = 0.15 m)
# ---------------------------------------------------------------------------


def shotgun_barrel(g: PartBuilder) -> None:
    # Octagonal breech tapering into flared blunderbuss bell mouth at z = 0.234
    profile = [
        (0.036, 0.0),
        (0.036, 0.0155),
        (0.068, 0.0150),
        (0.145, 0.0138),
        (0.185, 0.0160),
        (0.212, 0.0215),
        (0.228, 0.0260),
        (0.234, 0.0262),
        (0.234, 0.0215),
        (0.212, 0.0158),
        (0.185, 0.0105),
        (0.175, 0.0),
    ]
    gw.lathe(g, (0.0, 0.042, 0.0), (0.0, 0.0, 1.0), profile, _hi(g, 12, 48), tile=0.18, phase=math.pi / 12)
    # Under-barrel tubular magazine + action guide rail
    mag = [(0.042, 0.0), (0.042, 0.0082), (0.196, 0.0082), (0.200, 0.0060), (0.200, 0.0)]
    gw.lathe(g, (0.0, 0.018, 0.0), (0.0, 0.0, 1.0), mag, _hi(g, 8, 24), tile=0.18)


def shotgun_receiver(g: PartBuilder) -> None:
    outline: list[Vec2] = [
        (-0.022, 0.016),
        (0.056, 0.016),
        (0.056, 0.056),
        (0.002, 0.056),
        (-0.020, 0.046),
        (-0.028, 0.030),
    ]
    gw.slab(
        g,
        outline,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0115,
        peak_half=0.0155,
        round_dist=0.006,
        step=0.0030 if g.hi else 0.014,
        tile=0.18,
    )
    # Cocked flintlock/percussion hammer spur
    hammer: list[Vec2] = [
        (-0.008, 0.052),
        (-0.020, 0.072),
        (-0.030, 0.074),
        (-0.028, 0.064),
        (-0.018, 0.048),
    ]
    gw.slab(
        g,
        hammer,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0025,
        peak_half=0.0040,
        round_dist=0.002,
        step=0.0020 if g.hi else 0.010,
        tile=0.18,
    )


def shotgun_brass_bands(g: PartBuilder) -> None:
    # Bell-mouth reinforcing brass collar (return inner cap at z=0.216 distinct from outer cap at z=0.214)
    bell_band = [
        (0.214, 0.0),
        (0.214, 0.0228),
        (0.228, 0.0276),
        (0.233, 0.0278),
        (0.233, 0.0252),
        (0.216, 0.0202),
        (0.216, 0.0),
    ]
    gw.lathe(g, (0.0, 0.042, 0.0), (0.0, 0.0, 1.0), bell_band, _hi(g, 12, 48), tile=0.15)
    # Breech barrel band & trigger guard (ends tucked inside receiver at y=0.020, distinct pole caps, up=(1,0,0))
    band = [(0.060, 0.0), (0.060, 0.0168), (0.074, 0.0168), (0.074, 0.0)]
    gw.lathe(g, (0.0, 0.042, 0.0), (0.0, 0.0, 1.0), band, _hi(g, 10, 32), tile=0.15)
    guard_pts = [
        (0.0, 0.021, 0.024),
        (0.0, 0.019, 0.024),
        (0.0, -0.002, 0.022),
        (0.0, -0.006, 0.010),
        (0.0, 0.002, 0.002),
        (0.0, 0.019, 0.002),
        (0.0, 0.021, 0.002),
    ]
    gw.sweep(
        g,
        guard_pts,
        [(0.0, 0.0), (0.0024, 0.0042), (0.0024, 0.0042), (0.0024, 0.0042), (0.0024, 0.0042), (0.0024, 0.0042), (0.0, 0.0)],
        _hi(g, 6, 16),
        tile=0.15,
        up=(1.0, 0.0, 0.0),
    )
    # Side lock rune plates
    for side in (-1.0, 1.0):
        plate: list[Vec2] = [(-0.008, 0.024), (0.046, 0.024), (0.046, 0.048), (-0.008, 0.048)]
        gw.slab(
            g,
            plate,
            (side * 0.0148, 0.0, 0.0),
            (0.0, 0.0, 1.0),
            (0.0, 1.0, 0.0),
            edge_half=0.0012,
            peak_half=0.0022,
            round_dist=0.002,
            step=0.0022 if g.hi else 0.012,
            tile=0.15,
        )


def shotgun_pump_and_stock(g: PartBuilder) -> None:
    # Ribbed walnut pump fore-end centered at z = 0.150 (matching SHOTGUN_FORE_END_OFFSET_METERS)
    zs = list(np.linspace(0.106, 0.186, 36)) if g.hi else [0.106, 0.132, 0.160, 0.186]
    pump = [(0.104, 0.0), (0.104, 0.0115)]
    pump += [(float(z), 0.0138) for z in zs]
    pump += [(0.188, 0.0115), (0.188, 0.0)]

    def ribs(_th: float, p: Vector, _r: float) -> float:
        return 1.0 + 0.065 * math.sin((p.z - 0.106) * 320.0)

    gw.lathe(
        g,
        (0.0, 0.014, 0.0),
        (0.0, 0.0, 1.0),
        pump,
        _hi(g, 12, 40),
        tile=0.22,
        radial=ribs if g.hi else None,
        proc_along_u=True,
    )
    # Swept dark-fantasy blunderbuss stock
    stock: list[Vec2] = [
        (-0.018, 0.042),
        (-0.086, 0.024),
        (-0.096, 0.010),
        (-0.088, -0.036),
        (-0.072, -0.040),
        (-0.028, -0.008),
        (-0.010, 0.018),
    ]
    gw.slab(
        g,
        stock,
        (0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        edge_half=0.0095,
        peak_half=0.0135,
        round_dist=0.006,
        step=0.0032 if g.hi else 0.014,
        tile=0.22,
    )


def shotgun_grip_wrap(g: PartBuilder) -> None:
    path = [
        (0.0, 0.018, 0.002),
        (0.0, 0.006, 0.000),
        (0.0, -0.008, -0.005),
        (0.0, -0.024, -0.012),
        (0.0, -0.040, -0.020),
    ]
    radii = [
        (0.0, 0.0),
        (0.0112, 0.0142),
        (0.0120, 0.0150),
        (0.0124, 0.0154),
        (0.0128, 0.0158),
        (0.0116, 0.0140),
        (0.0, 0.0),
    ]
    gw.sweep(g, [path[0], *path, path[-1]], radii, _hi(g, 10, 32), tile=0.12)


def rune_shotgun_plate(co: Vector, fc: Vector) -> Vec2 | None:
    if not (-0.004 <= fc.z <= 0.042 and 0.026 <= fc.y <= 0.046) or abs(fc.x) < 0.014:
        return None
    u = (co.y - 0.028) / 0.016
    v = (co.z + 0.004) / 0.046 * 0.5
    return (u, v)


SHOTGUN = AssetSpec(
    asset_id="shotgun",
    title="BLUNDERBUSS SHOTGUN",
    materials={
        "iron": MatRecipe("mat_forged_iron", uv_scale=1.8, preview_hex="#3b404a"),
        "brass_rune": MatRecipe(
            "mat_burnished_brass",
            uv_scale=2.0,
            rune_carve="#3a1c08",
            rune_glow="#ff9f38",
            rune_glow_strength=0.95,
            preview_hex="#b58942",
        ),
        "oak": MatRecipe("mat_oak_timber", uv_scale=1.6, preview_hex="#855834"),
        "leather": MatRecipe("mat_leather_grip", uv_scale=1.6, preview_hex="#6e4327"),
    },
    parts=[
        PartSpec("barrel", "iron", shotgun_barrel),
        PartSpec("receiver", "iron", shotgun_receiver),
        PartSpec("brass_bands", "brass_rune", shotgun_brass_bands, rune=rune_shotgun_plate),
        PartSpec("pump_and_stock", "oak", shotgun_pump_and_stock),
        PartSpec("grip_wrap", "leather", shotgun_grip_wrap),
    ],
    sockets={
        "gripSocket": (0.0, 0.0, 0.0),
        "muzzleSocket": (0.0, 0.042, 0.234),
        "pumpSocket": (0.0, 0.014, 0.150),
        "ejectSocket": (0.018, 0.044, 0.036),
    },
)


# ---------------------------------------------------------------------------
# 5. Alchemical Grenade (Scored Cast-Iron Orb, Ember Core, Pull Pin & Fuse)
# ---------------------------------------------------------------------------


def grenade_shell(g: PartBuilder) -> None:
    # Scored pineapple/ribbed fragmentation orb (radius 0.026 m)
    r = 0.0265
    steps = 36 if g.hi else 9
    prof = [(-r, 0.0)]
    for i in range(1, steps):
        phi = -0.5 * math.pi + math.pi * i / steps
        prof.append((r * math.sin(phi), r * math.cos(phi)))
    prof.append((r, 0.0))

    def frag_grid(th: float, p: Vector, _r: float) -> float:
        if abs(p.y) > 0.023:
            return 1.0
        lon = abs(math.cos(th * 6.0)) ** 0.45
        lat = abs(math.cos(p.y / r * math.pi * 3.0)) ** 0.45
        return 0.94 + 0.08 * lon * lat

    gw.lathe(
        g,
        (0.0, 0.0, 0.0),
        (0.0, 1.0, 0.0),
        prof,
        _hi(g, 14, 56),
        tile=0.18,
        up=(1.0, 0.0, 0.0),
        radial=frag_grid if g.hi else None,
    )


def grenade_brass_belt(g: PartBuilder) -> None:
    # Equatorial rune collar + tiered top fuse cap + pull-ring pin
    belt = [
        (-0.006, 0.0),
        (-0.006, 0.0265),
        (-0.0045, 0.0286),
        (0.0045, 0.0286),
        (0.006, 0.0265),
        (0.006, 0.0),
    ]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0), belt, _hi(g, 14, 48), tile=0.15, up=(1.0, 0.0, 0.0))
    cap = [
        (0.022, 0.0),
        (0.022, 0.0115),
        (0.025, 0.0138),
        (0.032, 0.0138),
        (0.035, 0.0115),
        (0.038, 0.0085),
        (0.038, 0.0),
    ]
    gw.lathe(g, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0), cap, _hi(g, 12, 36), tile=0.15, up=(1.0, 0.0, 0.0))
    # Pull-ring safety pin at (+0.022, +0.031, 0)
    n_ring = _hi(g, 10, 28)
    rc, rr = 0.0082, 0.0018
    cx, cy = 0.0205, 0.0310
    ring_pts = [
        (cx + rc * math.cos(TAU * i / n_ring), cy + rc * math.sin(TAU * i / n_ring), 0.0)
        for i in range(n_ring + 1)
    ]
    gw.sweep(
        g,
        [ring_pts[0], *ring_pts, ring_pts[-1]],
        [(0.0, 0.0)] + [(rr, rr)] * len(ring_pts) + [(0.0, 0.0)],
        _hi(g, 6, 14),
        tile=0.15,
        up=(0.0, 0.0, 1.0),
    )


def grenade_fuse(g: PartBuilder) -> None:
    # Braided curved alchemical fuse cord rising from top cap to fuseSocket (0, 0.052, 0.012)
    fuse_pts = [
        (0.0, 0.035, 0.000),
        (0.0, 0.042, 0.001),
        (0.0, 0.048, 0.004),
        (0.0, 0.052, 0.008),
        (0.0, 0.052, 0.012),
    ]
    gw.sweep(
        g,
        [fuse_pts[0], *fuse_pts, fuse_pts[-1]],
        [(0.0, 0.0), (0.0024, 0.0024), (0.0022, 0.0022), (0.0022, 0.0022), (0.0024, 0.0024), (0.0026, 0.0026), (0.0, 0.0)],
        _hi(g, 8, 20),
        tile=0.12,
        up=(1.0, 0.0, 0.0),
    )


def rune_grenade_belt(co: Vector, fc: Vector) -> Vec2 | None:
    if abs(fc.y) > 0.0055 or math.hypot(fc.x, fc.z) < 0.025:
        return None
    th = gw.angle_near(co.x, co.z, math.atan2(fc.x, fc.z))
    u = ((th / TAU) * 8.0) % 1.0
    v = ((co.y + 0.0045) / 0.009) * 0.125 + 0.125
    return (u, v)


GRENADE = AssetSpec(
    asset_id="grenade",
    title="ALCHEMICAL GRENADE",
    materials={
        "iron": MatRecipe("mat_forged_iron", uv_scale=2.2, preview_hex="#3b404a"),
        "brass_rune": MatRecipe(
            "mat_burnished_brass",
            uv_scale=2.4,
            rune_carve="#3a1204",
            rune_glow="#ff7a1a",
            rune_glow_strength=1.0,
            preview_hex="#b58942",
        ),
        "fuse": MatRecipe(
            "mat_leather_grip",
            uv_scale=2.4,
            mix_hex="#ff9f38",
            mix_fac=0.35,
            preview_hex="#ff9f38",
        ),
    },
    parts=[
        PartSpec("shell", "iron", grenade_shell),
        PartSpec("brass_belt", "brass_rune", grenade_brass_belt, rune=rune_grenade_belt),
        PartSpec("fuse", "fuse", grenade_fuse),
    ],
    sockets={
        "gripSocket": (0.0, 0.0, 0.0),
        "fuseSocket": (0.0, 0.052, 0.012),
        "pinSocket": (0.022, 0.031, 0.0),
    },
    cage=0.0012,
    max_ray=0.0035,
    ao_distance=0.010,
)

ASSETS: dict[str, AssetSpec] = {a.asset_id: a for a in (MACHINE_GUN, SWORD, BATTLE_AXE, SHOTGUN, GRENADE)}


# ---------------------------------------------------------------------------
# P6 Build / Export / Manifest / First-person Grip Review
# ---------------------------------------------------------------------------


def build_p6_asset(spec: AssetSpec, rune_img: bpy.types.Image) -> BuiltAsset:
    aid = spec.asset_id
    coll_high = gw.new_collection(f"{aid}_high")
    coll_low = gw.new_collection(f"{aid}_low_parts")
    coll_export = gw.new_collection(f"{aid}_export")
    infos = {
        key: gw.make_part_material(f"TW_P6WPN_{aid}_{key}", rec, rune_img)
        for key, rec in spec.materials.items()
    }
    bake_mat = bpy.data.materials.new(f"{aid}_mat")
    highs: list[bpy.types.Object] = []
    lows: list[bpy.types.Object] = []
    for part in spec.parts:
        for hi in (True, False):
            g = PartBuilder(hi)
            part.build(g)
            mesh = gw.finish_mesh(g, f"{aid}__{'hi' if hi else 'lo'}__{part.name}", part.sharp_deg)
            obj = bpy.data.objects.new(mesh.name, mesh)
            (coll_high if hi else coll_low).objects.link(obj)
            if hi:
                mesh.materials.append(infos[part.material].mat)
                if part.rune is not None:
                    gw.apply_rune_uv(mesh, part.rune)
                highs.append(obj)
            else:
                mesh.materials.append(bake_mat)
                lows.append(obj)
    low_tris = gw.tri_count(lows)
    budget = CLASS_TRI_BUDGET[aid]
    if low_tris > budget:
        raise ValueError(f"{aid}: low-poly {low_tris} tris exceeds P6 budget {budget}")
    built = BuiltAsset(spec, coll_high, coll_low, coll_export, highs, lows, infos, bake_mat)
    built.stats["high_triangles"] = gw.tri_count(highs)
    built.stats["low_triangles"] = low_tris
    print(f"[{aid}] built {len(lows)} parts: high {built.stats['high_triangles']} tris, low {low_tris} tris")
    return built


def p6_manifest_record(built: BuiltAsset, glb_path: Path, tex_records: list[dict[str, Any]]) -> dict[str, Any]:
    spec = built.spec
    sockets: dict[str, Any] = {}
    for name, pos in {**spec.sockets, **spec.pivots}.items():
        sockets[name] = {"parent": spec.asset_id, "position": [round(v, 6) for v in pos], "tolerance": 0.0005}
    return {
        "id": spec.asset_id,
        "lod": 0,
        "file": glb_path.name,
        "sha256": hashlib.sha256(glb_path.read_bytes()).hexdigest(),
        "limits": {
            "triangles": CLASS_TRI_BUDGET[spec.asset_id],
            "materials": 1,
            "bones": 0,
            "sockets": len(sockets),
            "texture_size": TEX_SIZE,
        },
        "sockets": sockets,
        "material_textures": {f"{spec.asset_id}_mat": {r["role"]: r["file"] for r in tex_records}},
    }


def render_p6_armory_sheet(built: dict[str, BuiltAsset], out_dir: Path) -> Path:
    scene = bpy.context.scene
    panels = []
    views: dict[str, tuple[Vec3, Vec3, str]] = {
        "machine_gun": ((0.0, 0.025, 0.070), (0.95, 0.32, 0.35), "MACHINE GUN"),
        "sword": ((0.0, 0.000, 0.130), (1.00, 0.25, 0.30), "RUNIC SWORD"),
        "battle_axe": ((0.0, 0.025, 0.140), (1.00, 0.25, 0.32), "BATTLE AXE"),
        "shotgun": ((0.0, 0.025, 0.075), (0.95, 0.32, 0.35), "BLUNDERBUSS SHOTGUN"),
        "grenade": ((0.0, 0.015, 0.000), (0.85, 0.42, 0.55), "ALCHEMICAL GRENADE"),
    }
    for aid in ASSET_ORDER:
        if aid not in built:
            continue
        _, view_dir, label = views[aid]
        gw.isolate([built[aid].coll_export])
        meshes = [o for o in built[aid].coll_export.all_objects if o.type == "MESH"]
        lights = gw._studio(scene)
        cam = gw._fit_ortho_camera(scene, meshes, view_dir, 640, 520, pad=1.18)
        rgb = gw._render(scene, out_dir / "renders" / f"_armory_{aid}_tmp.png", 640, 520)
        gw._remove([cam, *lights])
        canvas = rgb.copy()
        tris = built[aid].stats["low_triangles"]
        lib.draw_text(canvas, f"{label} ({tris} TRIS)", 16, 16, (242, 230, 200), scale=2)
        panels.append(canvas)
    sheet = np.concatenate(panels, axis=1)
    banner = 64
    out = np.full((sheet.shape[0] + banner, sheet.shape[1], 3), (20, 22, 27), dtype=np.uint8)
    out[banner:] = sheet
    lib.draw_text(
        out,
        "TABLE WAR XR - PHASE 6 ARSENAL LINEUP (LOW-POLY LOD0 GLB + 1024 PX KTX2)",
        24,
        20,
        (242, 230, 200),
        scale=3,
    )
    path = out_dir / "renders" / "p6_arsenal_lineup.png"
    lib.write_png_rgb(path, out)
    return path


def parse_args(argv: list[str]) -> argparse.Namespace:
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(description="Generate Table War XR Phase 6 weapon assets (P6-T4).")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--assets", nargs="+", default=list(ASSET_ORDER), choices=ASSET_ORDER)
    parser.add_argument("--skip-renders", action="store_true")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args(sys.argv)
    out_dir: Path = args.output.resolve()
    (out_dir / "renders").mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.render.fps = 30
    rune_img = gw.build_rune_image()

    from ktx2 import VERSION as KTX_VERSION  # type: ignore[import-not-found]
    from validate_glbs import verify_manifest  # type: ignore[import-not-found]

    manifest_path = out_dir / "manifest.json"
    provenance_path = out_dir / "provenance.json"
    old_manifest = (
        json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest_path.exists()
        else {"version": 1, "models": [], "textures": []}
    )
    old_prov = json.loads(provenance_path.read_text(encoding="utf-8")) if provenance_path.exists() else {}
    models: dict[str, Any] = {m["id"]: m for m in old_manifest.get("models", [])}
    textures: dict[str, Any] = {t["file"]: t for t in old_manifest.get("textures", [])}
    prov_assets: dict[str, Any] = dict(old_prov.get("assets", {}))

    built_all: dict[str, BuiltAsset] = {}
    for aid in args.assets:
        spec = ASSETS[aid]
        t0 = time.perf_counter()
        built = build_p6_asset(spec, rune_img)
        gw.pack_atlas(built)
        maps = gw.bake_asset(built)
        gw.check_atlas_orientation(built)
        textures = {k: v for k, v in textures.items() if not k.startswith(f"textures/{aid}_")}
        tex_records = gw.write_textures(built, maps, out_dir)
        for rec in tex_records:
            textures[rec["file"]] = rec
        gw.set_low_preview_material(built, out_dir)
        gw.assemble_export(built)
        glb_path = out_dir / f"{aid}.glb"
        gw.export_glb(built, glb_path)
        doc = gw.bind_ktx2(glb_path, aid, tex_records, [aid, *spec.sockets, *spec.pivots])
        models[aid] = p6_manifest_record(built, glb_path, tex_records)
        blends = gw.save_blends(built, out_dir, rune_img)
        render = None if args.skip_renders else gw.render_high_vs_low(built, out_dir)
        built_all[aid] = built
        for obj in built.coll_export.objects:
            if obj.name in spec.sockets or obj.name in spec.pivots:
                obj.name = f"{obj.name}@{aid}"
        prov_assets[aid] = {
            "title": spec.title,
            "parts": {p.name: {"material": spec.materials[p.material].lib_id, "pivot": p.pivot} for p in spec.parts},
            "high_triangles": built.stats["high_triangles"],
            "low_triangles": built.stats["low_triangles"],
            "atlas_uv_fill": built.stats["atlas_uv_fill"],
            "atlas_texel_coverage": built.stats["atlas_texel_coverage"],
            "bake_backend": built.stats["bake_backend"],
            "bake_seconds": built.stats["bake_seconds"],
            "ktx2_decode_error": built.stats["ktx2_decode_error"],
            "normal_block_repairs": built.stats["normal_block_repairs"],
            "orientation_checked_faces": built.stats["orientation_checked_faces"],
            "pbr_conformance": built.stats["pbr_conformance"],
            "png_sha256": built.stats["png_sha256"],
            "glb_nodes": [n.get("name") for n in doc["nodes"]],
            "sources": blends,
            "render": None if render is None else f"renders/{render.name}",
            "total_seconds": round(time.perf_counter() - t0, 1),
        }
        print(f"[{aid}] done in {prov_assets[aid]['total_seconds']}s")

    lineup_render = None
    if not args.skip_renders and len(built_all) == len(ASSET_ORDER):
        lineup_render = f"renders/{render_p6_armory_sheet(built_all, out_dir).name}"

    gw.finalize_blend_scenes({a: prov_assets[a] for a in args.assets}, out_dir)

    def _tex_sort_key(file_key: str) -> tuple[int, str]:
        stem = file_key.split("/")[1]
        for idx, aid in enumerate(ASSET_ORDER):
            if stem.startswith(f"{aid}_"):
                return (idx, file_key)
        return (len(ASSET_ORDER), file_key)

    manifest = {
        "version": 1,
        "models": [models[a] for a in ASSET_ORDER if a in models],
        "textures": [textures[k] for k in sorted(textures, key=_tex_sort_key)],
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    provenance = {
        "schemaVersion": 1,
        "card": "P6-T4",
        "generator": {
            "file": "blender/gen_p6_weapons.py",
            "sha256": hashlib.sha256(Path(__file__).resolve().read_bytes()).hexdigest(),
        },
        "materialLibrary": {
            "file": "blender/materials.py",
            "sha256": hashlib.sha256(Path(lib.__file__).resolve().read_bytes()).hexdigest(),
        },
        "blenderVersion": bpy.app.version_string,
        "ktxVersion": KTX_VERSION,
        "textureSize": TEX_SIZE,
        "atlasMarginPx": ATLAS_MARGIN_PX,
        "coordinateFrame": "glTF +Y up, +Z forward, meters; sockets are exported node positions",
        "lineupRender": lineup_render or old_prov.get("lineupRender"),
        "assets": {a: prov_assets[a] for a in ASSET_ORDER if a in prov_assets},
    }
    provenance_path.write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    models_n, tex_n = verify_manifest(manifest_path, None)
    gw.biome_format([manifest_path, provenance_path])
    print(f"[done] P6 weapons manifest verified (headers): {models_n} GLBs, {tex_n} KTX2 textures")


if __name__ == "__main__":
    main()
