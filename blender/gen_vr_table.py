"""Deterministic Blender 5.2.2 LTS generator: VR Dungeon War-Table & Torch Sconces (P3-T4).

Heavy timber-and-stone war table for `immersive-vr` mode. The 1.40 x 1.00 m mossy flagstone
play deck (`play_deck` node, its own 2048 px material) is flush at local Y = 0, matching
`createVirtualArenaSurface(DEFAULT_VR_ARENA_WIDTH, DEFAULT_VR_ARENA_DEPTH, ...)`. A timber
frame sits 3 mm below the deck edge, carved oak aprons and stone-footed legs reach the floor
at Y = -0.82 (`DEFAULT_VR_ARENA_ELEVATION`), and four iron torch sconces rise from the outer
frame corners (outside the play rectangle) with `torch_0..3` light sockets at the flames.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_vr_table.py [-- --geometry-only]
"""

from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bmesh  # noqa: E402

from structures_kit import (  # noqa: E402
    AssetSpec,
    AtlasSpec,
    NodeSpec,
    Part,
    SocketSpec,
    ViewSpec,
    box,
    cylinder,
    deterministic_rng,
    ellipsoid,
    prism,
    ring_prism,
    rock,
    run_asset,
)

DECK_W, DECK_D = 1.40, 1.00
DECK_T = 0.05
ELEVATION = 0.82
RIM = 0.075
RIM_TOP = -0.003
OUT_HW, OUT_HD = DECK_W / 2 + RIM, DECK_D / 2 + RIM
LEG_INSET = 0.116
LEG = 0.13
APRON_BOTTOM = -0.17
TORCH_TOP = 0.205
CORNERS = [(sx, sy) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def seg(lod: str, high: int, low: int) -> int:
    return high if lod == "high" else low


def _rect(hx: float, hy: float) -> list[tuple[float, float]]:
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


def torch_xy(sx: int, sy: int) -> tuple[float, float]:
    return sx * (OUT_HW - 0.038), sy * (OUT_HD - 0.038)


# ----------------------------------------------------------------------------- deck


def deck(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, 0.0, -DECK_T / 2), (DECK_W, DECK_D, DECK_T))


def deck_joints(bm: bmesh.types.BMesh, lod: str) -> None:
    """Irregular flagstone joint cutters across the play surface (high-poly only)."""
    rng = deterministic_rng("vr_table_flagstones")
    rows = 5
    row_h = DECK_D / rows
    for r in range(1, rows):
        y = -DECK_D / 2 + r * row_h + rng.uniform(-0.01, 0.01)
        box(bm, (0.0, y, 0.0), (DECK_W + 0.02, 0.006, 0.006))
    for r in range(rows):
        y0 = -DECK_D / 2 + r * row_h
        x = -DECK_W / 2 + rng.uniform(0.12, 0.26)
        while x < DECK_W / 2 - 0.08:
            box(bm, (x, y0 + row_h / 2, 0.0), (0.006, row_h - 0.004, 0.006))
            x += rng.uniform(0.2, 0.32)


# ----------------------------------------------------------------------------- frame


def rim(bm: bmesh.types.BMesh, lod: str) -> None:
    inner = _rect(DECK_W / 2 - 0.002, DECK_D / 2 - 0.002)
    ring_prism(bm, _rect(OUT_HW, OUT_HD), inner, "XY", -0.075, RIM_TOP)


def rim_planks(bm: bmesh.types.BMesh, lod: str) -> None:
    for sy in (-1, 1):
        for x in (-0.47, -0.16, 0.16, 0.47):
            box(bm, (x, sy * (DECK_D / 2 + RIM / 2), RIM_TOP), (0.004, RIM + 0.02, 0.004))
    for sx in (-1, 1):
        for y in (-0.25, 0.25):
            box(bm, (sx * (DECK_W / 2 + RIM / 2), y, RIM_TOP), (RIM + 0.02, 0.004, 0.004))


def aprons(bm: bmesh.types.BMesh, lod: str) -> None:
    hx, hy = OUT_HW - 0.045, OUT_HD - 0.045
    ring_prism(bm, _rect(hx, hy), _rect(hx - 0.045, hy - 0.045), "XY", APRON_BOTTOM, -0.07)


def apron_carving(bm: bmesh.types.BMesh, lod: str) -> None:
    hx, hy = OUT_HW - 0.045, OUT_HD - 0.045
    for sy in (-1, 1):
        for x in (-0.45, -0.15, 0.15, 0.45):
            box(bm, (x, sy * hy, -0.12), (0.2, 0.008, 0.05))
    for sx in (-1, 1):
        for y in (-0.22, 0.22):
            box(bm, (sx * hx, y, -0.12), (0.008, 0.3, 0.05))


def iron_bands(bm: bmesh.types.BMesh, lod: str) -> None:
    """One L-shaped riveted strap wrapping each outer apron corner."""
    t, arm = 0.009, 0.075
    for sx, sy in CORNERS:
        cx, cy = sx * (OUT_HW - 0.045 + t / 2 - 0.001), sy * (OUT_HD - 0.045 + t / 2 - 0.001)
        pts = [
            (cx + sx * t / 2, cy + sy * t / 2),
            (cx - sx * arm, cy + sy * t / 2),
            (cx - sx * arm, cy - sy * t / 2),
            (cx - sx * t / 2, cy - sy * t / 2),
            (cx - sx * t / 2, cy - sy * arm),
            (cx + sx * t / 2, cy - sy * arm),
        ]
        prism(bm, pts, "XY", -0.168, -0.072)


def legs(bm: bmesh.types.BMesh, lod: str) -> None:
    top, bottom = APRON_BOTTOM + 0.04, -ELEVATION + 0.15
    for sx, sy in CORNERS:
        x, y = sx * (OUT_HW - LEG_INSET), sy * (OUT_HD - LEG_INSET)
        box(bm, (x, y, (top + bottom) / 2), (LEG, LEG, top - bottom))


def leg_grooves(bm: bmesh.types.BMesh, lod: str) -> None:
    outer = _rect(LEG / 2 + 0.01, LEG / 2 + 0.01)
    inner = _rect(LEG / 2 - 0.004, LEG / 2 - 0.004)
    for sx, sy in CORNERS:
        x, y = sx * (OUT_HW - LEG_INSET), sy * (OUT_HD - LEG_INSET)
        for z in (-0.3, -0.52):
            ring_prism(bm, [(px + x, py + y) for px, py in outer], [(px + x, py + y) for px, py in inner], "XY", z - 0.004, z + 0.004)


def leg_feet(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("vr_table_feet")
    for sx, sy in CORNERS:
        x, y = sx * (OUT_HW - LEG_INSET), sy * (OUT_HD - LEG_INSET)
        box(bm, (x, y, -ELEVATION + 0.07), (0.19, 0.19, 0.14), rot=(0.0, 0.0, rng.uniform(-0.04, 0.04)))
        box(bm, (x, y, -ELEVATION + 0.155), (0.16, 0.16, 0.035))


def stretchers(bm: bmesh.types.BMesh, lod: str) -> None:
    lx, ly = OUT_HW - LEG_INSET, OUT_HD - LEG_INSET
    z = -ELEVATION + 0.21
    for sy in (-1, 1):
        box(bm, (0.0, sy * ly, z), (2 * lx - LEG + 0.01, 0.07, 0.06))
    box(bm, (0.0, 0.0, z), (0.075, 2 * ly - LEG + 0.01, 0.055))


# ----------------------------------------------------------------------------- torches


def torch_posts(bm: bmesh.types.BMesh, lod: str) -> None:
    for sx, sy in CORNERS:
        x, y = torch_xy(sx, sy)
        cylinder(bm, (x, y, RIM_TOP + 0.071), 0.014, 0.13, seg(lod, 12, 6), phase=0.3)


def torch_cups(bm: bmesh.types.BMesh, lod: str) -> None:
    for sx, sy in CORNERS:
        x, y = torch_xy(sx, sy)
        z0 = RIM_TOP + 0.135
        cylinder(bm, (x, y, z0 + 0.022), 0.024, 0.044, seg(lod, 12, 8), radius_top=0.036)
        cylinder(bm, (x, y, z0 + 0.0035), 0.02, 0.006, seg(lod, 12, 8))
        cylinder(bm, (x, y, RIM_TOP + 0.005), 0.026, 0.012, seg(lod, 12, 8))
        for k in range(seg(lod, 6, 4)):
            a = math.tau * k / seg(lod, 6, 4)
            box(
                bm,
                (x + 0.034 * math.cos(a), y + 0.034 * math.sin(a), z0 + 0.05),
                (0.006, 0.006, 0.018),
                rot=(0.0, 0.0, a),
            )


def coals(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("vr_table_coals")
    for sx, sy in CORNERS:
        x, y = torch_xy(sx, sy)
        rock(bm, (x, y, RIM_TOP + 0.172), (0.03, 0.03, 0.012), rng, subdivisions=1, jitter=0.18)


def flames(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("vr_table_flames")
    for sx, sy in CORNERS:
        x, y = torch_xy(sx, sy)
        base = RIM_TOP + 0.172
        ellipsoid(bm, (x, y, base + 0.03), (0.022, 0.022, 0.04), u_segments=seg(lod, 12, 7), v_segments=seg(lod, 8, 5))
        for k in range(seg(lod, 3, 2)):
            a = rng.uniform(0, math.tau)
            ellipsoid(
                bm,
                (x + 0.011 * math.cos(a), y + 0.011 * math.sin(a), base + 0.05 + 0.006 * k),
                (0.011, 0.011, 0.028),
                u_segments=seg(lod, 8, 5),
                v_segments=seg(lod, 6, 4),
                rot=(rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25), 0.0),
            )


# ----------------------------------------------------------------------------- spec


def dimension_check(bounds: dict[str, Any]) -> list[str]:
    lo, hi = bounds["min"], bounds["max"]
    problems: list[str] = []
    dlo, dhi = bounds["nodes"]["play_deck"]
    if abs(dhi[1]) > 1e-5:
        problems.append(f"play deck top {dhi[1]:.6f} is not flush at Y = 0")
    if abs(dhi[0] - dlo[0] - DECK_W) > 1e-4 or abs(dhi[2] - dlo[2] - DECK_D) > 1e-4:
        problems.append(f"play deck {dhi[0] - dlo[0]:.4f} x {dhi[2] - dlo[2]:.4f} != 1.40 x 1.00")
    top = [p for p in bounds["points"]["play_deck"] if abs(p[1]) < 1e-6]
    if len(top) < 4:
        problems.append("play deck has no flat top at Y = 0")
    if abs(lo[1] + ELEVATION) > 0.001:
        problems.append(f"table feet at Y {lo[1]:.4f}, expected -{ELEVATION}")
    for p in bounds["points"]["frame"]:
        if p[1] > 1e-6 and abs(p[0]) < DECK_W / 2 and abs(p[2]) < DECK_D / 2:
            problems.append(f"frame geometry {p} rises into the play area")
            break
    return problems


OAK, STONE, IRON, FLAME, EMBER = "mat_oak_timber", "mat_mossy_stone", "mat_forged_iron", "torch_flame", "torch_coal"

SPEC = AssetSpec(
    asset_id="vr_table",
    asset_class="vr_table",
    display_name="VR Dungeon War-Table",
    generator=Path(__file__).resolve(),
    parts=[
        Part("deck", STONE, deck, node="play_deck", bevel=0.002, cutters=[(deck_joints, STONE)], uv_tile=0.35),
        Part("rim", OAK, rim, node="frame", bevel=0.004, cutters=[(rim_planks, OAK)]),
        Part("aprons", OAK, aprons, node="frame", bevel=0.004, cutters=[(apron_carving, OAK)]),
        Part("iron_bands", IRON, iron_bands, node="frame", bevel=0.0015),
        Part("legs", OAK, legs, node="frame", bevel=0.005, cutters=[(leg_grooves, IRON)]),
        Part("leg_feet", STONE, leg_feet, node="frame", bevel=0.006),
        Part("stretchers", OAK, stretchers, node="frame", bevel=0.004),
        Part("torch_posts", IRON, torch_posts, node="frame", bevel=0.001),
        Part("torch_cups", IRON, torch_cups, node="frame", bevel=0.0012),
        Part("coals", EMBER, coals, node="frame"),
        Part("flames", FLAME, flames, node="frame", smooth=True),
    ],
    nodes=[
        NodeSpec("play_deck", "deck"),
        NodeSpec("frame", "frame"),
    ],
    atlases=[
        AtlasSpec("deck", 2048, ("basecolor", "normal", "orm")),
        AtlasSpec("frame", 2048, ("basecolor", "normal", "orm", "emissive")),
    ],
    sockets=[
        SocketSpec(f"torch_{i}", (torch_xy(sx, sy)[0], torch_xy(sx, sy)[1], RIM_TOP + 0.21))
        for i, (sx, sy) in enumerate(CORNERS)
    ],
    custom_materials={
        FLAME: {
            "base": "#ffb347",
            "base2": "#ff7a2a",
            "rough": (0.85, 0.95),
            "metal": (0.0, 0.0),
            "emissive": "#ff9f38",
            "emissive2": "#ffd27a",
            "noise_scale": 4.0,
            "tile": 0.05,
        },
        EMBER: {
            "base": "#4a2a20",
            "base2": "#2e2a2c",
            "rough": (0.8, 0.9),
            "metal": (0.0, 0.0),
            "ao": (0.6, 0.9),
            "emissive": "#c2410c",
            "emissive2": "#ff9f38",
            "noise_scale": 18.0,
            "tile": 0.04,
        },
    },
    tri_budget=8000,
    material_budget=2,
    cage_extrusion=0.004,
    max_ray_distance=0.014,
    ao_distance=0.12,
    planar_nodes=("play_deck",),
    views=[
        ViewSpec("front", 0.0, 10.0),
        ViewSpec("isometric", 35.0, 32.0),
        ViewSpec("detail", -25.0, 15.0, distance_scale=0.28, target=(-0.66, -0.46, 0.08)),
        ViewSpec("underside", 30.0, -35.0, ground=False),
    ],
    dimension_check=dimension_check,
    notes={
        "dimensions_m": "play deck 1.40 W x 1.00 D flush at local Y = 0; feet at Y = -0.82 (src/mr/arena-manager.ts DEFAULT_VR_ARENA_*)",
        "play_deck": "separate flat node with its own material so the arena surface can be swapped or tinted independently",
        "torches": "torch_0..3 sockets at the flame centers for runtime PointLight / flicker attachment; sconces sit outside the play rectangle",
    },
)


if __name__ == "__main__":
    run_asset(SPEC)
