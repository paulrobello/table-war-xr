"""Deterministic Blender 5.2.2 LTS generator: Table War XR War-Chest prop (P3-T4).

Iron-banded oak chest with a barrel lid hinged on the rear upper rim (`lidPivot` socket),
a brass lock plate and hasp, side carry rings, and a gold coin hoard visible when the lid
opens. Footprint 0.22 (W) x 0.14 (D) x 0.15 (H) m, seated on Y = 0. One 1024 px atlas.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_war_chest.py [-- --geometry-only]
"""

from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bmesh  # noqa: E402

from structures_kit import (  # noqa: E402
    AtlasSpec,
    AssetSpec,
    NodeSpec,
    Part,
    SocketSpec,
    ViewSpec,
    box,
    cylinder,
    deterministic_rng,
    ellipsoid,
    hollow_box,
    prism,
    ring_prism,
    run_asset,
    torus,
)

W_HALF = 0.1  # oak body half-width (X)
D_HALF = 0.062  # oak body half-depth (Blender Y, front is -Y)
BASE_TOP = 0.095
LID_BOTTOM = 0.0955
LID_SHOULDER = 0.112
LID_APEX = 0.1465
HINGE = (0.0, D_HALF, LID_BOTTOM)


def lid_profile(half_depth: float, bottom: float, shoulder: float, apex: float, segments: int) -> list[tuple[float, float]]:
    """(y, z) loop of the barrel lid cross-section, counter-clockwise seen from +X."""
    pts = [(-half_depth, bottom), (half_depth, bottom), (half_depth, shoulder)]
    rise = apex - shoulder
    for i in range(1, segments):
        t = math.pi * i / segments
        pts.append((half_depth * math.cos(t), shoulder + rise * math.sin(t)))
    pts.append((-half_depth, shoulder))
    return pts


def seg(lod: str, high: int, low: int) -> int:
    return high if lod == "high" else low


# ----------------------------------------------------------------------------- base


def base_body(bm: bmesh.types.BMesh, lod: str) -> None:
    hollow_box(bm, (0.0, 0.0), (W_HALF, D_HALF), 0.0, BASE_TOP, 0.011, 0.012)


def _rect(hx: float, hy: float) -> list[tuple[float, float]]:
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


def base_bands(bm: bmesh.types.BMesh, lod: str) -> None:
    inner = _rect(W_HALF - 0.004, D_HALF - 0.004)
    outer = _rect(W_HALF + 0.003, D_HALF + 0.003)
    for z0, z1 in ((0.007, 0.021), (0.076, 0.092)):
        ring_prism(bm, outer, inner, "XY", z0, z1)


def base_straps(bm: bmesh.types.BMesh, lod: str) -> None:
    for x in (-0.062, 0.062):
        for sy in (-1, 1):
            box(bm, (x, sy * (D_HALF - 0.0002), 0.0495), (0.016, 0.0094, 0.089))
    # Iron corner guards wrapping the four vertical edges.
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(bm, (sx * (W_HALF - 0.003), sy * (D_HALF - 0.003), 0.0485), (0.0135, 0.0135, 0.089))


def lock_plate(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, -(D_HALF + 0.0027), 0.0735), (0.034, 0.0086, 0.036))


def lock_keyhole(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, -(D_HALF + 0.0068), 0.0705), (0.0036, 0.0012, 0.01))
    cylinder(bm, (0.0, -(D_HALF + 0.0068), 0.0772), 0.0032, 0.0012, 12, rot=(math.pi / 2, 0.0, 0.0))


def rivets(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("war_chest_rivets")
    radius = 0.0022
    for x in (-0.062, 0.062):
        for z in (0.014, 0.084, 0.05):
            for sy in (-1, 1):
                y = sy * (D_HALF + 0.0045)
                ellipsoid(bm, (x + rng.uniform(-0.0004, 0.0004), y, z), (radius, radius, radius), u_segments=8, v_segments=5)
    for x in (-0.0135, 0.0135):
        for z in (0.06, 0.087):
            ellipsoid(bm, (x, -(D_HALF + 0.007), z), (0.0018, 0.0018, 0.0018), u_segments=8, v_segments=5)


def plank_grooves(bm: bmesh.types.BMesh, lod: str) -> None:
    for z in (0.034, 0.0485, 0.063):
        box(bm, (0.0, -D_HALF, z), (2 * W_HALF - 0.03, 0.0024, 0.0016))
        box(bm, (0.0, D_HALF, z), (2 * W_HALF - 0.03, 0.0024, 0.0016))
        box(bm, (-W_HALF, 0.0, z), (0.0024, 2 * D_HALF - 0.03, 0.0016))
        box(bm, (W_HALF, 0.0, z), (0.0024, 2 * D_HALF - 0.03, 0.0016))


def handles(bm: bmesh.types.BMesh, lod: str) -> None:
    for sx in (-1, 1):
        x = sx * (W_HALF + 0.0074)
        torus(
            bm,
            (x, 0.0, 0.066),
            0.017,
            0.0026,
            major_segments=seg(lod, 12, 6),
            minor_segments=seg(lod, 6, 4),
            rot=(0.0, math.pi / 2, 0.0),
            start=-math.pi / 2 + 0.35,
            arc=math.pi - 0.7,
        )
        for y in (-0.0165, 0.0165):
            box(bm, (sx * (W_HALF + 0.0035), y, 0.066), (0.009, 0.008, 0.012))


def coin_hoard(bm: bmesh.types.BMesh, lod: str) -> None:
    ellipsoid(bm, (0.0, 0.0, 0.074), (0.084, 0.045, 0.0185), u_segments=seg(lod, 20, 10), v_segments=seg(lod, 10, 5))


def coins(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("war_chest_coins")
    for _ in range(26):
        a = rng.uniform(0, math.tau)
        r = math.sqrt(rng.uniform(0.0, 0.8))
        x, y = 0.076 * r * math.cos(a), 0.04 * r * math.sin(a)
        dome = 0.074 + 0.0185 * math.sqrt(max(0.0, 1 - (x / 0.084) ** 2 - (y / 0.045) ** 2))
        cylinder(bm, (x, y, dome - 0.0004), 0.0075, 0.0016, 14, rot=(rng.uniform(-0.35, 0.35), rng.uniform(-0.35, 0.35), 0.0))


# ----------------------------------------------------------------------------- lid


def lid_body(bm: bmesh.types.BMesh, lod: str) -> None:
    prof = lid_profile(D_HALF, LID_BOTTOM, LID_SHOULDER, LID_APEX, seg(lod, 16, 7))
    prism(bm, prof, "YZ", -W_HALF, W_HALF)


def lid_straps(bm: bmesh.types.BMesh, lod: str) -> None:
    prof = lid_profile(D_HALF + 0.0035, LID_BOTTOM + 0.0012, LID_SHOULDER, LID_APEX + 0.0035, seg(lod, 16, 7))
    for x in (-0.062, 0.062):
        prism(bm, prof, "YZ", x - 0.008, x + 0.008)
    edge = lid_profile(D_HALF + 0.0025, LID_BOTTOM + 0.0008, LID_SHOULDER, LID_APEX + 0.0025, seg(lod, 16, 7))
    for x in (-W_HALF + 0.004, W_HALF - 0.004):
        prism(bm, edge, "YZ", x - 0.0055, x + 0.0055)


def lid_hasp(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, -(D_HALF + 0.0087), 0.0985), (0.016, 0.0032, 0.03))
    box(bm, (0.0, -(D_HALF + 0.0038), 0.108), (0.022, 0.004, 0.012))


def lid_rivets(bm: bmesh.types.BMesh, lod: str) -> None:
    for x in (-0.062, 0.062):
        for t in (0.2, 0.5, 0.8):
            ang = math.pi * t
            y = (D_HALF + 0.0035) * math.cos(ang)
            z = LID_SHOULDER + (LID_APEX + 0.0035 - LID_SHOULDER) * math.sin(ang)
            ellipsoid(bm, (x, y, z), (0.0021, 0.0021, 0.0021), u_segments=8, v_segments=5)
    ellipsoid(bm, (0.0, -(D_HALF + 0.0103), 0.091), (0.0022, 0.0022, 0.0022), u_segments=8, v_segments=5)


def lid_grooves(bm: bmesh.types.BMesh, lod: str) -> None:
    for t in (0.33, 0.67):
        ang = math.pi * t
        y = D_HALF * math.cos(ang)
        z = LID_SHOULDER + (LID_APEX - LID_SHOULDER) * math.sin(ang)
        box(bm, (0.0, y, z), (2 * W_HALF - 0.03, 0.0024, 0.0024), rot=(ang - math.pi / 2, 0.0, 0.0))


# ----------------------------------------------------------------------------- spec


def dimension_check(bounds: dict[str, Any]) -> list[str]:
    lo, hi = bounds["min"], bounds["max"]
    width, height, depth = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
    problems = []
    if abs(width - 0.22) > 0.004:
        problems.append(f"width {width:.4f} != 0.22 +/- 0.004")
    if not 0.128 <= depth <= 0.1405:
        problems.append(f"depth {depth:.4f} outside [0.128, 0.140]")
    if abs(height - 0.15) > 0.002:
        problems.append(f"height {height:.4f} != 0.15 +/- 0.002")
    if abs(lo[1]) > 0.0005:
        problems.append(f"base Y {lo[1]:.5f} not seated at 0")
    base_hi = bounds["nodes"]["base"][1][1]
    if base_hi > LID_BOTTOM - 0.0004:
        problems.append(f"base top {base_hi:.5f} intrudes into the closed lid")
    return problems


IRON, OAK, BRASS, GOLD = "mat_forged_iron", "mat_oak_timber", "mat_burnished_brass", "gold_coin"

SPEC = AssetSpec(
    asset_id="war_chest",
    asset_class="war_chest",
    display_name="War-Chest Prop",
    generator=Path(__file__).resolve(),
    parts=[
        Part("base_body", OAK, base_body, node="base", bevel=0.0018, cutters=[(plank_grooves, OAK)]),
        Part("base_bands", IRON, base_bands, node="base", bevel=0.0009),
        Part("base_straps", IRON, base_straps, node="base", bevel=0.0009),
        Part("lock_plate", BRASS, lock_plate, node="base", bevel=0.0012),
        Part("lock_keyhole", "keyhole_dark", lock_keyhole, node="base", low=False),
        Part("rivets", BRASS, rivets, node="base", low=False),
        Part("handles", IRON, handles, node="base", bevel=0.0006),
        Part("coin_hoard", GOLD, coin_hoard, node="base"),
        Part("coins", GOLD, coins, node="base", low=False, bevel=0.0004),
        Part("lid_body", OAK, lid_body, node="lid", bevel=0.0018, cutters=[(lid_grooves, OAK)]),
        Part("lid_straps", IRON, lid_straps, node="lid", bevel=0.0008),
        Part("lid_hasp", BRASS, lid_hasp, node="lid", bevel=0.0008),
        Part("lid_rivets", BRASS, lid_rivets, node="lid", low=False),
    ],
    nodes=[
        NodeSpec("base", "atlas"),
        NodeSpec("lid", "atlas", parent="lidPivot", pivot=HINGE),
    ],
    atlases=[AtlasSpec("atlas", 1024, ("basecolor", "normal", "orm"))],
    sockets=[SocketSpec("lidPivot", HINGE)],
    custom_materials={
        "keyhole_dark": {
            "base": "#2c2a30",
            "rough": (0.6, 0.7),
            "metal": (0.7, 0.8),
            "ao": (0.35, 0.45),
            "tile": 0.02,
        },
        GOLD: {
            "base": "#d8a032",
            "base2": "#efc35a",
            "rough": (0.27, 0.40),
            "metal": (0.88, 0.97),
            "ao": (0.55, 1.0),
            "noise_scale": 14.0,
            "tile": 0.05,
        }
    },
    tri_budget=2500,
    material_budget=1,
    cage_extrusion=0.0025,
    max_ray_distance=0.007,
    ao_distance=0.025,
    bake_pose={"lid": (-1.9, 0.0, 0.0)},
    views=[
        ViewSpec("front", 0.0, 8.0),
        ViewSpec("isometric", 35.0, 30.0),
        ViewSpec("detail", -22.0, 18.0, distance_scale=0.45, target=(0.0, -0.066, 0.085)),
        ViewSpec("underside", 30.0, -38.0, ground=False),
    ],
    dimension_check=dimension_check,
    notes={
        "dimensions_m": "0.22 W x 0.14 D x 0.15 H (art-bible War-Chest row, read as width x depth x height)",
        "front": "glTF +Z (lock plate and hasp)",
        "lidPivot": "rear upper rim hinge line; rotate the 'lid' child about local X to open",
    },
)


if __name__ == "__main__":
    run_asset(SPEC)
