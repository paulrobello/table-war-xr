"""Deterministic Blender 5.2.2 LTS generator: Dimensional Rift Portal frame (P3-T4).

Jagged runic obsidian archway (0.26 W x 0.34 H x 0.08 D m) on a flush mossy stone plinth,
with a solid carved masonry rear and an inner UV aperture plane that sits exactly on the
`PortalOcclusion` disk plane (glTF z = 0.005, centered at y = 0.17, radius >= 0.095).
The `mouth` socket (glTF (0, 0.17, 0.02), local +Z toward the viewer) matches
`src/render/blockouts.ts`. Two materials: baked stone atlas + generated rift vortex.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_portal.py [-- --geometry-only]
"""

from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bmesh  # noqa: E402
import numpy as np  # noqa: E402

from structures_kit import (  # noqa: E402
    AssetSpec,
    AtlasSpec,
    NodeSpec,
    Part,
    SocketSpec,
    ViewSpec,
    arch_points,
    box,
    deterministic_rng,
    float_to_u8,
    linear_to_srgb_np,
    prism,
    ring_prism,
    rock,
    run_asset,
    srgb_hex_to_linear,
)

OPEN_HALF = 0.096  # aperture half-width (>= PortalOcclusion radius 0.095)
SPRING = 0.17  # arch spring line = portal center height
OPEN_APEX = 0.284
CORE_HALF = 0.118
CORE_APEX = 0.314
FRONT_Y = -0.034  # Blender -Y is the glTF +Z front
BACK_Y = 0.034
PLINTH_TOP = 0.026
APERTURE_Y = -0.005  # glTF z = +0.005
ARCH_SEGMENTS = 16
POINTED = 0.35


def inner_loop(grow: float = 0.0, bottom: float = 0.02) -> list[tuple[float, float]]:
    pts = arch_points(OPEN_HALF + grow, SPRING, OPEN_APEX + grow, ARCH_SEGMENTS, pointed=POINTED)
    return [(OPEN_HALF + grow, bottom), *pts, (-(OPEN_HALF + grow), bottom)]


def outer_loop() -> list[tuple[float, float]]:
    pts = arch_points(CORE_HALF, SPRING, CORE_APEX, ARCH_SEGMENTS, pointed=POINTED)
    return [(CORE_HALF, 0.008), *pts, (-CORE_HALF, 0.008)]


def frame_core(bm: bmesh.types.BMesh, lod: str) -> None:
    ring_prism(bm, outer_loop(), inner_loop(), "XZ", FRONT_Y, BACK_Y)


def rear_slab(bm: bmesh.types.BMesh, lod: str) -> None:
    prism(bm, inner_loop(grow=0.002, bottom=0.018), "XZ", 0.01, BACK_Y - 0.0022)


def rear_masonry(bm: bmesh.types.BMesh, lod: str) -> None:
    """Mortar-joint cutters on the solid back face (high-poly only)."""
    y = BACK_Y - 0.0022
    for i, z in enumerate((0.07, 0.115, 0.16, 0.205, 0.25)):
        box(bm, (0.0, y, z), (0.18, 0.0036, 0.0022))
        offset = 0.022 if i % 2 else -0.004
        for x in (-0.06 + offset, -0.004 + offset, 0.052 + offset):
            box(bm, (x, y, z - 0.0225), (0.0022, 0.0036, 0.045))
    for i, z in enumerate((0.07, 0.115, 0.16, 0.205, 0.25)):
        for sx in (-1, 1):
            box(bm, (sx * 0.108, BACK_Y, z + 0.01), (0.024, 0.0036, 0.0022))


def arch_stone_frames() -> list[tuple[tuple[float, float], float, float, float]]:
    """(center xz, tangent angle, along length, radial thickness) for every voussoir."""
    frames: list[tuple[tuple[float, float], float, float, float]] = []
    mid_half, mid_apex = (OPEN_HALF + CORE_HALF) * 0.5 + 0.004, (OPEN_APEX + CORE_APEX) * 0.5 + 0.0145
    count = 9
    for k in range(count):
        t = math.pi * (k + 0.5) / count

        def curve(tt: float) -> tuple[float, float]:
            s = math.sin(tt)
            return mid_half * math.cos(tt), SPRING + (mid_apex - SPRING) * (s ** (1.0 - POINTED * 0.5))

        x, z = curve(t)
        x2, z2 = curve(t + 1e-3)
        ang = math.atan2(-(z2 - z), x2 - x)
        thick = 0.05 if k == count // 2 else 0.034
        frames.append(((x, z), ang, 0.043, thick))
    for sx in (-1, 1):
        for z in (0.052, 0.094, 0.136):
            frames.append(((sx * (mid_half + 0.001), z), math.pi / 2, 0.04, 0.034))
    return frames


def voussoirs(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("rift_portal_voussoirs")
    for i, ((x, z), ang, length, thick) in enumerate(arch_stone_frames()):
        front = -0.0365 - 0.0003 * (i % 5) - rng.uniform(0.0, 0.0008)
        back = BACK_Y + 0.0012 + rng.uniform(0.0, 0.0008)
        size = (length * rng.uniform(0.9, 1.0), back - front, thick * rng.uniform(0.92, 1.05))
        center = (x, (front + back) * 0.5, z)
        rot = (rng.uniform(-0.02, 0.02), ang + rng.uniform(-0.07, 0.07), rng.uniform(-0.02, 0.02))
        box(bm, center, size, rot=rot)


def rune_strokes(bm: bmesh.types.BMesh, lod: str) -> None:
    """Angular carved rune glyph cutters on the front of every arch voussoir."""
    rng = deterministic_rng("rift_portal_runes")
    glyphs = (
        ((0.0, 0.0, 1.5708, 0.014), (0.003, 0.003, 0.7854, 0.009)),
        ((0.0, 0.0, 1.5708, 0.014), (0.0, 0.004, -0.6, 0.008), (0.0, -0.002, 0.6, 0.008)),
        ((-0.003, 0.0, 1.5708, 0.013), (0.003, 0.0, 1.5708, 0.013), (0.0, 0.0, 0.0, 0.008)),
        ((0.0, 0.0, 1.1, 0.014), (0.0, 0.0, -1.1, 0.014)),
        ((0.0, 0.002, 0.0, 0.01), (0.004, -0.002, 1.5708, 0.009), (-0.004, -0.002, 1.5708, 0.009)),
    )
    frames = arch_stone_frames()
    for i, ((x, z), ang, _length, _thick) in enumerate(frames):
        glyph = glyphs[(i * 3 + rng.randrange(5)) % len(glyphs)]
        for dx, dz, a, length in glyph:
            box(bm, (x + dx, -0.0405, z + dz), (length, 0.006, 0.0026), rot=(0.0, a, 0.0))


def plinth(bm: bmesh.types.BMesh, lod: str) -> None:
    box(bm, (0.0, 0.0, 0.0065), (0.25, 0.08, 0.013))
    box(bm, (0.0, -0.0005, 0.0185), (0.214, 0.068, 0.015))


def plinth_joints(bm: bmesh.types.BMesh, lod: str) -> None:
    for x in (-0.07, 0.0, 0.07):
        box(bm, (x, -0.034, PLINTH_TOP), (0.0022, 0.03, 0.004))
    box(bm, (0.0, -0.04, 0.0105), (0.25, 0.0036, 0.0022))


def boulders(bm: bmesh.types.BMesh, lod: str) -> None:
    rng = deterministic_rng("rift_portal_boulders")
    for sx in (-1, 1):
        for y, r in ((-0.022, 0.017), (0.02, 0.015)):
            rock(
                bm,
                (sx * 0.111, y, 0.03),
                (r, r * 0.95, r * 1.25),
                rng,
                subdivisions=1,
                jitter=0.14,
                flat_bottom=0.009,
            )


def aperture(bm: bmesh.types.BMesh, lod: str) -> None:
    loop = inner_loop(grow=0.001, bottom=PLINTH_TOP - 0.001)
    verts = [bm.verts.new((x, APERTURE_Y, z)) for x, z in loop]
    face = bm.faces.new(verts)
    face.normal_update()
    if face.normal.y > 0:
        face.normal_flip()


def aperture_uv(co: Any) -> tuple[float, float]:
    span = 0.30
    return 0.5 + co.x / span, 0.5 + (co.z - SPRING) / span


def vortex_maps(size: int) -> dict[str, np.ndarray]:
    """Generated swirling violet -> crimson-amber rift vortex (radially centered on UV 0.5)."""
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float64)
    u = (xs + 0.5) / size - 0.5
    v = (ys + 0.5) / size - 0.5
    r = np.sqrt(u * u + v * v) / 0.3167  # r = 1 at the 0.095 m occlusion radius
    theta = np.arctan2(v, u)
    spiral = np.sin(theta * 3.0 + 7.5 * np.log(r + 0.05))
    fine = np.sin(theta * 7.0 + 13.0 * np.log(r + 0.05) + 1.3)
    band = np.clip(0.55 + 0.35 * spiral + 0.15 * fine, 0.0, 1.0)
    core = np.clip(1.0 - r / 0.55, 0.0, 1.0) ** 1.6
    rim = np.clip((r - 0.75) / 0.45, 0.0, 1.0)

    def lin(hexs: str) -> np.ndarray:
        return np.array(srgb_hex_to_linear(hexs)[:3])

    violet, crimson, amber, deep = lin("#9c4dff"), lin("#ff4d6d"), lin("#ff9f38"), lin("#2a1240")
    glow = violet[None, None] * (1.0 - core[..., None]) + crimson[None, None] * core[..., None]
    glow = glow * (1.0 - 0.6 * core[..., None] ** 3) + amber[None, None] * 0.6 * core[..., None] ** 3
    intensity = (0.35 + 0.65 * band) * (1.0 - 0.75 * rim)
    emissive = np.clip(glow * intensity[..., None] + deep[None, None] * rim[..., None] * 0.4, 0.0, 1.0)
    base = np.clip(0.3 * emissive + lin("#3a1d5c")[None, None] * 0.7, 0.0, 1.0)
    return {
        "basecolor": float_to_u8(linear_to_srgb_np(base)),
        "emissive": float_to_u8(linear_to_srgb_np(emissive)),
    }


def dimension_check(bounds: dict[str, Any]) -> list[str]:
    lo, hi = bounds["min"], bounds["max"]
    problems = []
    width, height, depth = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
    if abs(width - 0.26) > 0.004:
        problems.append(f"width {width:.4f} != 0.26 +/- 0.004")
    if abs(height - 0.34) > 0.003:
        problems.append(f"height {height:.4f} != 0.34 +/- 0.003")
    if not 0.074 <= depth <= 0.0805:
        problems.append(f"depth {depth:.4f} outside [0.074, 0.0805]")
    if abs(lo[1]) > 0.0005:
        problems.append(f"base Y {lo[1]:.5f} not flush at 0")
    if abs((lo[0] + hi[0]) * 0.5) > 0.003:
        problems.append("portal is not centered on X = 0")
    flat = [p for p in bounds["points"]["body"] if p[1] < 1e-5]
    xs = [p[0] for p in flat]
    zs = [p[2] for p in flat]
    if not flat or max(xs) - min(xs) < 0.24 or max(zs) - min(zs) < 0.076:
        problems.append("plinth underside is not a flush full-footprint plane at Y = 0")
    ap = bounds["points"]["aperture"]
    if any(abs(p[2] - 0.005) > 1e-4 for p in ap):
        problems.append("aperture plane is not at glTF z = 0.005")
    ax = [p[0] for p in ap]
    ay = [p[1] for p in ap]
    if min(ax) > -0.095 or max(ax) < 0.095 or min(ay) > 0.075 or max(ay) < 0.265:
        problems.append("aperture plane does not cover the 0.095 m PortalOcclusion disk")
    return problems


OBSIDIAN, MOSS, RUNE = "mat_obsidian_portal", "mat_mossy_stone", "rune_glow"

SPEC = AssetSpec(
    asset_id="rift_portal",
    asset_class="rift_portal",
    display_name="Dimensional Rift Portal",
    generator=Path(__file__).resolve(),
    parts=[
        Part("frame_core", OBSIDIAN, frame_core, bevel=0.0015),
        Part("rear_slab", OBSIDIAN, rear_slab, bevel=0.001, cutters=[(rear_masonry, MOSS)]),
        Part("voussoirs", OBSIDIAN, voussoirs, bevel=0.0022, cutters=[(rune_strokes, RUNE)]),
        Part("plinth", MOSS, plinth, bevel=0.0018, cutters=[(plinth_joints, MOSS)]),
        Part("boulders", MOSS, boulders, smooth=True),
        Part("aperture", "rift_vortex", aperture, node="aperture"),
    ],
    nodes=[
        NodeSpec("body", "stone"),
        NodeSpec("aperture", "vortex", manual_uv=aperture_uv),
    ],
    atlases=[
        AtlasSpec("stone", 1024, ("basecolor", "normal", "orm", "emissive")),
        AtlasSpec("vortex", 512, ("basecolor", "emissive"), baked=False, generated=vortex_maps),
    ],
    sockets=[SocketSpec("mouth", (0.0, -0.02, SPRING))],
    custom_materials={
        RUNE: {
            "base": "#7b43c9",
            "base2": "#9c4dff",
            "rough": (0.4, 0.5),
            "metal": (0.06, 0.1),
            "ao": (0.55, 0.7),
            "emissive": "#ff4d6d",
            "emissive2": "#c44dff",
            "tile": 0.03,
        },
        "rift_vortex": {"base": "#3a1d5c", "rough": (0.9, 1.0), "metal": (0.0, 0.0), "tile": 0.3},
    },
    tri_budget=3000,
    material_budget=2,
    cage_extrusion=0.0025,
    max_ray_distance=0.008,
    ao_distance=0.03,
    planar_nodes=("aperture",),
    views=[
        ViewSpec("front", 0.0, 6.0),
        ViewSpec("isometric", 35.0, 24.0),
        ViewSpec("detail", -18.0, 12.0, distance_scale=0.42, target=(0.05, -0.04, 0.27)),
        ViewSpec("underside", 30.0, -38.0, ground=False),
        ViewSpec("rear", 160.0, 18.0),
    ],
    dimension_check=dimension_check,
    notes={
        "dimensions_m": "0.26 W x 0.34 H x 0.08 D (src/render/blockouts.ts BLOCKOUT_DIMENSIONS.portal)",
        "front": "glTF +Z; arch opening and runes face the arena",
        "aperture": "flat 'aperture' node at glTF z = 0.005 covering the r = 0.095 m PortalOcclusion disk, UV (0.5, 0.5) at (0, 0.17); edges buried 1 mm into the stone reveal",
        "mouth": "socket at glTF (0, 0.17, 0.02), local +Z facing the viewer (blockouts.ts rift-portal-mouth)",
    },
)


if __name__ == "__main__":
    run_asset(SPEC)
