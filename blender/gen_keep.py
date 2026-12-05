"""Deterministic Blender 5.2.2 LTS generator: Table War XR Keep Fortress (P3-T4).

Crenellated miniature citadel on a 0.28 x 0.28 m stepped stone plinth: four corner turrets
with corbelled crenellations, a crenellated curtain body, a taller central donjon reaching
0.32 m, a recessed arched gate with an iron portcullis over a warm torchlit interior,
glowing amber arrow slits, chunky quoin blocks, and two crimson swallow-tail banners.
Seated on Y = 0 and centered on the origin, front (gate) toward glTF +Z.

The low mesh carries a per-vertex `_DAMAGE` float attribute (0 = sturdy plinth,
1 = crumbles first: merlons, turret crowns) for the Phase 4 damaged / critical HP crumble
and ember-crack shader blend. One 2048 px atlas with emissive.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_keep.py [-- --geometry-only]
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
    ViewSpec,
    arch_points,
    box,
    cylinder,
    deterministic_rng,
    ellipsoid,
    prism,
    ring_prism,
    run_asset,
)

HALF = 0.14  # plinth half footprint
PLINTH_TOP = 0.028
BODY_HALF = 0.1
BODY_TOP = 0.19
TURRET_C = 0.102
TURRET_HALF = 0.034
TURRET_TOP = 0.235
TBAND = (0.228, 0.248, 0.0375)  # z0, z1, half-width (turret crown flush with 0.14 footprint edge)
DONJON_HALF = 0.055
DBAND = (0.278, 0.296, 0.062)
TOP = 0.32
GATE_HALF = 0.034
GATE_SPRING = 0.085
GATE_APEX = 0.118
GATE_FRONT = -0.112
GATE_BACK = -0.086
TURRETS = [(sx * TURRET_C, sy * TURRET_C) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def _rect(cx: float, cy: float, h: float) -> list[tuple[float, float]]:
    return [(cx - h, cy - h), (cx + h, cy - h), (cx + h, cy + h), (cx - h, cy + h)]


def crenellate(
    bm: bmesh.types.BMesh,
    cx: float,
    cy: float,
    half: float,
    z0: float,
    z1: float,
    *,
    merlon: float,
    depth: float,
    middles: int,
    corners: bool = True,
    middle_span: float | None = None,
) -> None:
    """Corner + evenly spaced side merlons around a square, inset 1.5 mm from `half`."""
    h = half - 0.0015
    if corners:
        for sx in (-1, 1):
            for sy in (-1, 1):
                box(bm, (cx + sx * (h - merlon / 2), cy + sy * (h - merlon / 2), (z0 + z1) / 2), (merlon, merlon, z1 - z0))
    span = middle_span if middle_span is not None else h - merlon
    for k in range(middles):
        t = -span + (2 * span) * (k + 1) / (middles + 1)
        for s in (-1, 1):
            box(bm, (cx + t, cy + s * (h - depth / 2), (z0 + z1) / 2), (merlon, depth, z1 - z0))
            box(bm, (cx + s * (h - depth / 2), cy + t, (z0 + z1) / 2), (depth, merlon, z1 - z0))


# ----------------------------------------------------------------------------- masonry


def plinth(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, 0.0, 0.008), (2 * HALF, 2 * HALF, 0.016))
    box(bm, (0.0, 0.0, 0.021), (2 * HALF - 0.01, 2 * HALF - 0.01, 0.014))


def steps(bm: bmesh.types.BMesh, lod: str) -> None:
    # upper step front at -0.131, lower step front at -0.1365 (distinct planes)
    box(bm, (0.0, -0.1115, 0.0245), (0.084, 0.039, 0.009))
    box(bm, (0.0, -0.1255, 0.0185), (0.096, 0.022, 0.006))


def body(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, 0.0, (0.024 + BODY_TOP) / 2), (2 * BODY_HALF, 2 * BODY_HALF, BODY_TOP - 0.024))
    outer = _rect(0.0, 0.0, BODY_HALF + 0.004)
    inner = _rect(0.0, 0.0, BODY_HALF - 0.012)
    ring_prism(bm, outer, inner, "XY", 0.1875, 0.205)


def body_merlons(bm: bmesh.types.BMesh, lod: str) -> None:
    crenellate(bm, 0.0, 0.0, BODY_HALF + 0.004, 0.2035, 0.226, merlon=0.019, depth=0.0115, middles=2, corners=False, middle_span=0.06)


def turrets(bm: bmesh.types.BMesh, lod: str) -> None:
    for cx, cy in TURRETS:
        box(bm, (cx, cy, (0.022 + TURRET_TOP) / 2), (2 * TURRET_HALF, 2 * TURRET_HALF, TURRET_TOP - 0.022))
        box(bm, (cx, cy, (TBAND[0] + TBAND[1]) / 2), (2 * TBAND[2], 2 * TBAND[2], TBAND[1] - TBAND[0]))
        # corbel step under the band
        box(bm, (cx, cy, 0.2235), (2 * TURRET_HALF + 0.0045, 2 * TURRET_HALF + 0.0045, 0.0095))


def turret_merlons(bm: bmesh.types.BMesh, lod: str) -> None:
    for cx, cy in TURRETS:
        crenellate(bm, cx, cy, TBAND[2], TBAND[1] - 0.0015, 0.271, merlon=0.019, depth=0.012, middles=1)


def donjon(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, 0.0, (0.17 + DBAND[0] + 0.006) / 2), (2 * DONJON_HALF, 2 * DONJON_HALF, DBAND[0] + 0.006 - 0.17))
    box(bm, (0.0, 0.0, (DBAND[0] + DBAND[1]) / 2), (2 * DBAND[2], 2 * DBAND[2], DBAND[1] - DBAND[0]))


def donjon_merlons(bm: bmesh.types.BMesh, lod: str) -> None:
    crenellate(bm, 0.0, 0.0, DBAND[2], DBAND[1] - 0.0015, TOP, merlon=0.02, depth=0.013, middles=1)


def quoins(bm: bmesh.types.BMesh, lod: str) -> None:
    """Chunky alternating long/short corner stones proud of turret and donjon corners."""
    rng = deterministic_rng("keep_quoins")
    columns: list[tuple[float, float, float, float, float]] = []
    for cx, cy in TURRETS:
        columns.append((cx, cy, TURRET_HALF, 0.03, 0.222))
    columns.append((0.0, 0.0, DONJON_HALF, BODY_TOP + 0.04, DBAND[0] - 0.002))
    for cx, cy, half, z_start, z_end in columns:
        for sx in (-1, 1):
            for sy in (-1, 1):
                z = z_start
                k = 0
                while z < z_end - 0.012:
                    hgt = min(rng.uniform(0.017, 0.024), z_end - z - 0.001)
                    long_x = k % 2 == 0
                    lx = 0.026 if long_x else 0.015
                    ly = 0.015 if long_x else 0.026
                    proud = 0.0018 + rng.uniform(0.0, 0.0008)
                    x0 = cx + sx * (half + proud)
                    y0 = cy + sy * (half + proud)
                    box(bm, (x0 - sx * lx / 2, y0 - sy * ly / 2, z + hgt / 2), (lx, ly, hgt))
                    z += hgt + 0.0012
                    k += 1


# ----------------------------------------------------------------------------- gate & slits


def gate_loop(bottom: float, grow: float = 0.0) -> list[tuple[float, float]]:
    pts = arch_points(GATE_HALF + grow, GATE_SPRING, GATE_APEX + grow, 10, pointed=0.4)
    return [(GATE_HALF + grow, bottom), *pts, (-(GATE_HALF + grow), bottom)]


def gate_cutter(bm: bmesh.types.BMesh, lod: str) -> None:
    prism(bm, gate_loop(0.0265), "XZ", GATE_FRONT, GATE_BACK)


def gate_frame(bm: bmesh.types.BMesh, lod: str) -> None:
    """Raised voussoir ring framing the gate arch."""
    outer = gate_loop(0.0285, grow=0.009)
    inner = gate_loop(0.0285, grow=0.0005)
    y0, y1 = -BODY_HALF - 0.004, -BODY_HALF + 0.003
    n = len(outer)
    of = [bm.verts.new((x, y0, z)) for x, z in outer]
    ob = [bm.verts.new((x, y1, z)) for x, z in outer]
    inf = [bm.verts.new((x, y0, z)) for x, z in inner]
    ib = [bm.verts.new((x, y1, z)) for x, z in inner]
    faces = []
    for i in range(n - 1):
        j = i + 1
        faces.append(bm.faces.new((inf[i], inf[j], of[j], of[i])))  # front strip quads (convex)
        faces.append(bm.faces.new((ib[j], ib[i], ob[i], ob[j])))  # back
        faces.append(bm.faces.new((of[i], of[j], ob[j], ob[i])))  # outer wall
        faces.append(bm.faces.new((inf[j], inf[i], ib[i], ib[j])))  # intrados
    for k in (0, n - 1):
        faces.append(bm.faces.new((inf[k], of[k], ob[k], ib[k])))  # feet
    bmesh.ops.recalc_face_normals(bm, faces=faces)


def portcullis(bm: bmesh.types.BMesh, lod: str) -> None:
    y = -0.0935
    for k in range(6):
        x = -0.025 + 0.01 * k
        box(bm, (x, y, 0.077), (0.0034, 0.004, 0.1))
        box(bm, (x, y - 0.0005, 0.0262), (0.006, 0.005, 0.004), rot=(0.0, 0.0, math.pi / 4))
    for z in (0.048, 0.072, 0.096):
        box(bm, (0.0, y - 0.0016, z), (2 * GATE_HALF + 0.006, 0.003, 0.0034))


def slit_positions() -> list[tuple[float, float, float, str]]:
    """(x, y, z, axis) for every arrow slit; axis is the face normal axis ('x' or 'y')."""
    out: list[tuple[float, float, float, str]] = []
    for cx, cy in TURRETS:
        sx = 1 if cx > 0 else -1
        sy = 1 if cy > 0 else -1
        for z in (0.085, 0.17):
            if not (cx > 0 > cy and z > 0.12) and not (cx < 0 < cy and z > 0.12):
                out.append((cx, cy + sy * TURRET_HALF, z, "y"))
            out.append((cx + sx * TURRET_HALF, cy, z, "x"))
    for t in (-0.034, 0.034):
        out.append((t, BODY_HALF, 0.12, "y"))
        out.append((BODY_HALF, t, 0.12, "x"))
        out.append((-BODY_HALF, t, 0.12, "x"))
    for s in (-1, 1):
        out.append((0.0, s * DONJON_HALF, 0.248, "y"))
        out.append((s * DONJON_HALF, 0.0, 0.248, "x"))
    return out


def slit_cutters(bm: bmesh.types.BMesh, lod: str) -> None:
    for x, y, z, axis in slit_positions():
        size = (0.0062, 0.009, 0.026) if axis == "y" else (0.009, 0.0062, 0.026)
        box(bm, (x, y, z), size)
        cross = (0.016, 0.009, 0.0048) if axis == "y" else (0.009, 0.016, 0.0048)
        box(bm, (x, y, z + 0.004), cross)


# ----------------------------------------------------------------------------- banners


def banner_shape(width: float, top: float, bottom: float, notch: float) -> list[tuple[float, float]]:
    hw = width / 2
    return [(-hw, top), (hw, top), (hw, bottom), (0.0, bottom + notch), (-hw, bottom)]


def banners(bm: bmesh.types.BMesh, lod: str) -> None:
    shape = banner_shape(0.032, 0.204, 0.128, 0.016)
    cx = TURRET_C
    prism(bm, [(x + cx, z) for x, z in shape], "XZ", -0.1388, -0.1355)
    prism(bm, [(x - cx, z) for x, z in shape], "XZ", 0.1355, 0.1388)


def banner_rods(bm: bmesh.types.BMesh, lod: str) -> None:
    for x, y in ((TURRET_C, -0.1374), (-TURRET_C, 0.1374)):
        cylinder(bm, (x, y, 0.2055), 0.0021, 0.042, 8 if lod == "high" else 6, rot=(0.0, math.pi / 2, 0.0))
        for s in (-1, 1):
            ellipsoid(bm, (x + s * 0.0215, y, 0.2055), (0.0024, 0.0024, 0.0024), u_segments=8 if lod == "high" else 6, v_segments=5 if lod == "high" else 4)


def banner_emblem(bm: bmesh.types.BMesh, lod: str) -> None:
    """Embroidered dark-iron tower emblem cutter on each banner face (high-poly only)."""
    for x, y in ((TURRET_C, -0.1391), (-TURRET_C, 0.1391)):
        box(bm, (x, y, 0.172), (0.012, 0.0012, 0.018))
        for dx in (-0.0045, 0.0, 0.0045):
            box(bm, (x + dx, y, 0.1835), (0.003, 0.0012, 0.005))


# ----------------------------------------------------------------------------- spec


def dimension_check(bounds: dict[str, Any]) -> list[str]:
    lo, hi = bounds["min"], bounds["max"]
    problems: list[str] = []
    width, height, depth = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
    if abs(width - 0.28) > 0.0015:
        problems.append(f"width {width:.4f} != 0.28")
    if abs(depth - 0.28) > 0.0015:
        problems.append(f"depth {depth:.4f} != 0.28")
    if abs(height - TOP) > 0.0015:
        problems.append(f"height {height:.4f} != 0.32")
    if abs(lo[1]) > 1e-5:
        problems.append(f"base Y {lo[1]:.6f} not seated at 0")
    if max(abs(lo[0] + hi[0]), abs(lo[2] + hi[2])) > 0.002:
        problems.append("keep is not centered on the origin")
    flat = [p for p in bounds["points"]["keep"] if abs(p[1]) < 1e-6]
    if not flat or max(p[0] for p in flat) - min(p[0] for p in flat) < 0.279:
        problems.append("plinth underside is not a full flat footprint at Y = 0")
    return problems


STONE, IRON, CLOTH = "mat_mossy_stone", "mat_forged_iron", "mat_cloth_banner"
SLIT, GATE = "slit_glow", "gate_glow"

SPEC = AssetSpec(
    asset_id="keep",
    asset_class="keep",
    display_name="Keep Fortress",
    generator=Path(__file__).resolve(),
    parts=[
        Part("plinth", STONE, plinth, node="keep", bevel=0.002, damage=0.0, uv_tile=0.16),
        Part("steps", STONE, steps, node="keep", bevel=0.0015, damage=0.05, uv_tile=0.16),
        Part(
            "body",
            STONE,
            body,
            node="keep",
            bevel=0.0018,
            cutters=[(gate_cutter, GATE), (slit_cutters, SLIT)],
            low_cutters=[(gate_cutter, GATE)],
            damage=0.35,
            uv_tile=0.16,
        ),
        Part("body_merlons", STONE, body_merlons, node="keep", bevel=0.0015, damage=0.85, uv_tile=0.16),
        Part("turrets", STONE, turrets, node="keep", bevel=0.0018, cutters=[(slit_cutters, SLIT)], damage=0.55, uv_tile=0.16),
        Part("turret_merlons", STONE, turret_merlons, node="keep", bevel=0.0015, damage=0.95, uv_tile=0.16),
        Part("donjon", STONE, donjon, node="keep", bevel=0.0018, cutters=[(slit_cutters, SLIT)], damage=0.6, uv_tile=0.16),
        Part("donjon_merlons", STONE, donjon_merlons, node="keep", bevel=0.0015, damage=1.0, uv_tile=0.16),
        Part("quoins", STONE, quoins, node="keep", bevel=0.0014, damage=0.7, uv_tile=0.16),
        Part("gate_frame", STONE, gate_frame, node="keep", bevel=0.0012, damage=0.3, uv_tile=0.12),
        Part("portcullis", IRON, portcullis, node="keep", bevel=0.0004, damage=0.4),
        Part("banners", CLOTH, banners, node="keep", bevel=0.0006, cutters=[(banner_emblem, IRON)], damage=0.5),
        Part("banner_rods", IRON, banner_rods, node="keep", damage=0.5),
    ],
    nodes=[NodeSpec("keep", "atlas")],
    atlases=[AtlasSpec("atlas", 2048, ("basecolor", "normal", "orm", "emissive"))],
    custom_materials={
        SLIT: {
            "base": "#ffb347",
            "base2": "#ff9f38",
            "rough": (0.8, 0.9),
            "metal": (0.0, 0.0),
            "ao": (0.6, 0.75),
            "emissive": "#ff9f38",
            "emissive2": "#ffc067",
            "noise_scale": 3.0,
            "tile": 0.02,
        },
        GATE: {
            "base": "#3a2618",
            "base2": "#4a301c",
            "rough": (0.82, 0.9),
            "metal": (0.0, 0.02),
            "ao": (0.35, 0.5),
            "emissive": "#5a2a0c",
            "emissive2": "#c2610f",
            "noise_scale": 5.0,
            "tile": 0.06,
        },
    },
    tri_budget=12000,
    material_budget=2,
    cage_extrusion=0.0028,
    max_ray_distance=0.009,
    ao_distance=0.03,
    damage_attribute=True,
    views=[
        ViewSpec("front", 0.0, 8.0),
        ViewSpec("isometric", 35.0, 30.0),
        ViewSpec("detail", -20.0, 14.0, distance_scale=0.45, target=(0.05, -0.12, 0.13)),
        ViewSpec("underside", 30.0, -38.0, ground=False),
        ViewSpec("rear", 205.0, 28.0),
    ],
    dimension_check=dimension_check,
    notes={
        "dimensions_m": "0.28 W x 0.28 D x 0.32 H (src/render/blockouts.ts BLOCKOUT_DIMENSIONS.keep)",
        "front": "glTF +Z (gate, portcullis, front-right banner)",
        "damage_mask": "_DAMAGE per-vertex float attribute (glTF attribute _DAMAGE): 0 plinth .. 1 donjon merlons, plus height and positional hash terms; Phase 4 thresholds it against keepHp for ember cracks / crumble",
        "damage_height_m": TOP,
    },
)
SPEC.notes["damage_height"] = TOP


if __name__ == "__main__":
    run_asset(SPEC)
