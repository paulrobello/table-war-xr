"""Deterministic Blender 5.2.2 LTS generator for Table War XR MVP hand-held weapons (P3-T6).

Builds five rigid weapon assets from checked-in procedural geometry and the shared
`blender/materials.py` Cycles PBR library:

- `spear`   Dark-Iron Spear: rune-etched ashwood shaft, barbed broadhead, leather grip wrap.
- `bow`     Miniature Arcane Bow: recurved arcane-bronze limbs spanning thumb tip to index tip.
- `arrow`   Fletched steel-tipped arrow (instancable).
- `handgun` Dark-Fantasy Revolver: octagonal dark-iron barrel, brass cylinder, carved walnut
            grip, animated `hammer` / `cylinder` pivots (`hammer_fire`, `cylinder_advance`).
- `shell`   Brass shell casing (instancable, ejected from `ejectSocket`).

Every asset is authored twice from the same parametric builders (high-poly bake source and
low-poly runtime receiver), baked high-to-low in Cycles into one 1024 px texture set
(baseColor / normal / ORM / optional emissive), encoded to UASTC KTX2 through
`scripts/assets/encode_ktx2.py`, exported as a GLB that references its KTX2 maps through a
required `KHR_texture_basisu` extension, re-validated with `scripts/validate_glbs.py`, and
rendered into fixed high-vs-low and first-person grip review sheets.

Coordinates: geometry is authored in glTF space (+Y up, +Z forward, meters) and converted to
Blender Z-up only when meshes are created, so every socket position below is the exported
glTF position verified by `make model-check`.

Headless invocation (never attach to a live Blender session):

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_weapons.py -- [--assets spear bow ...]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, geometry

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

import materials as lib  # noqa: E402

REPO_ROOT = BLENDER_DIR.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
SCRIPTS_ASSETS_DIR = SCRIPTS_DIR / "assets"
for _path in (SCRIPTS_DIR, SCRIPTS_ASSETS_DIR):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

DEFAULT_OUTPUT_DIR = REPO_ROOT / "assets-source" / "weapons"
TAU = math.tau
TEX_SIZE = 1024
ATLAS_MARGIN_PX = 8
ASSET_ORDER: tuple[str, ...] = ("spear", "bow", "arrow", "handgun", "shell")
CLASS_TRI_BUDGET = {"spear": 3500, "bow": 3500, "arrow": 600, "handgun": 3500, "shell": 180}
GLTF_TO_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
ROLE_SUFFIX = {"basecolor": "baseColor", "normal": "normal", "orm": "orm", "emissive": "emissive"}

Vec2 = tuple[float, float]
Vec3 = tuple[float, float, float]


def to_blender(p: Vec3 | Vector) -> Vector:
    return Vector((p[0], -p[2], p[1]))


# ---------------------------------------------------------------------------
# Part geometry builder (glTF space, closed shells, per-loop atlas/proc/rune UVs)
# ---------------------------------------------------------------------------


class PartBuilder:
    """Accumulates closed shells for one part into a bmesh with explicit UV islands."""

    def __init__(self, hi: bool) -> None:
        self.hi = hi
        self.bm = bmesh.new()
        # Create every custom-data layer before the first vertex (held BMVerts are invalidated otherwise).
        self.uv_atlas = self.bm.loops.layers.uv.new("atlas")
        self.uv_proc = self.bm.loops.layers.uv.new("proc") if hi else None
        self.uv_rune = self.bm.loops.layers.uv.new("rune") if hi else None
        self.island = 0

    def new_island(self) -> float:
        self.island += 1
        return self.island * 4.0

    def vert(self, p: Vector) -> bmesh.types.BMVert:
        return self.bm.verts.new((p.x, p.y, p.z))

    def face(
        self,
        verts: list[bmesh.types.BMVert],
        atlas: list[Vec2],
        proc: list[Vec2],
    ) -> None:
        f = self.bm.faces.new(verts)
        for loop, uv_a, uv_p in zip(f.loops, atlas, proc, strict=True):
            loop[self.uv_atlas].uv = uv_a
            if self.uv_proc is not None:
                loop[self.uv_proc].uv = uv_p


def _frames(
    path: list[Vector], up: Vector, axis: Vector | None
) -> tuple[list[Vector], list[Vector]]:
    n = len(path)
    if axis is not None:
        t = axis.normalized()
        n0 = up - t * up.dot(t)
        if n0.length < 1e-6:
            n0 = Vector((1.0, 0.0, 0.0)) - t * t.x
        return [t] * n, [n0.normalized()] * n
    tangents = [(path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized() for i in range(n)]
    normals: list[Vector] = []
    prev: Vector | None = None
    for t in tangents:
        if prev is None:
            n0 = up - t * up.dot(t)
            if n0.length < 1e-6:
                n0 = Vector((1.0, 0.0, 0.0)) - t * t.x
            prev = n0.normalized()
        else:
            prev = (prev - t * prev.dot(t)).normalized()
        normals.append(prev)
    return tangents, normals


def sweep(
    g: PartBuilder,
    path: list[Vec3],
    radii: list[tuple[float, float]],
    seg: int,
    *,
    tile: float,
    up: Vec3 = (0.0, 1.0, 0.0),
    axis: Vec3 | None = None,
    phase: float = 0.0,
    radial: Callable[[float, Vector, float], float] | None = None,
    chunk: float = 0.12,
    proc_along_u: bool = False,
) -> None:
    """Sweep an elliptical ring along a path. Rows with radius (0, 0) collapse to a pole vertex."""
    pts = [Vector(p) for p in path]
    tangents, normals = _frames(pts, Vector(up), Vector(axis) if axis is not None else None)
    rows: list[list[bmesh.types.BMVert]] = []
    circ: list[float] = []
    along: list[float] = []
    acc = 0.0
    prev_r = 0.0
    for i, (p, (rx, ry)) in enumerate(zip(pts, radii, strict=True)):
        r_mean = math.sqrt(0.5 * (rx * rx + ry * ry))
        if i > 0:
            acc += (p - pts[i - 1]).length + abs(r_mean - prev_r)
        prev_r = r_mean
        along.append(acc)
        circ.append(TAU * r_mean)
        if rx <= 0.0 and ry <= 0.0:
            rows.append([g.vert(p)])
            continue
        binormal = tangents[i].cross(normals[i])
        ring = []
        for k in range(seg):
            th = phase + TAU * k / seg
            s = radial(th, p, rx) if radial is not None else 1.0
            ring.append(
                g.vert(p + normals[i] * (rx * s * math.cos(th)) + binormal * (ry * s * math.sin(th)))
            )
        rows.append(ring)

    for i, row in enumerate(rows):
        if len(row) == 1:
            neighbor = i + 1 if i + 1 < len(rows) and len(rows[i + 1]) > 1 else i - 1
            # Pole loops need distinct UVs per fan triangle, or their tangents cancel to zero.
            circ[i] = 0.5 * circ[neighbor]
    mean_circ = max(c for c in circ) if circ else 0.0
    wraps = max(1, round(mean_circ / tile))
    chunk_start = 0.0
    chunk_id = -1
    offset = 0.0

    def atlas_uv(i: int, f: float) -> Vec2:
        return (offset + (f - 0.5) * circ[i], along[i] - chunk_start)

    def proc_uv(i: int, f: float) -> Vec2:
        a, b = f * wraps, along[i] / tile
        return (b, a) if proc_along_u else (a, b)

    for i in range(len(rows) - 1):
        cid = int(along[i] / chunk + 1e-9)
        if cid != chunk_id:
            chunk_id = cid
            chunk_start = along[i]
            offset = g.new_island()
        a_row, b_row = rows[i], rows[i + 1]
        if len(a_row) == 1 and len(b_row) == 1:
            continue
        for k in range(seg):
            f0, f1, fc = k / seg, (k + 1) / seg, (k + 0.5) / seg
            k1 = (k + 1) % seg
            if len(a_row) == 1:
                g.face(
                    [a_row[0], b_row[k], b_row[k1]],
                    [atlas_uv(i, fc), atlas_uv(i + 1, f0), atlas_uv(i + 1, f1)],
                    [proc_uv(i, fc), proc_uv(i + 1, f0), proc_uv(i + 1, f1)],
                )
            elif len(b_row) == 1:
                g.face(
                    [a_row[k], b_row[0], a_row[k1]],
                    [atlas_uv(i, f0), atlas_uv(i + 1, fc), atlas_uv(i, f1)],
                    [proc_uv(i, f0), proc_uv(i + 1, fc), proc_uv(i, f1)],
                )
            else:
                g.face(
                    [a_row[k], b_row[k], b_row[k1], a_row[k1]],
                    [atlas_uv(i, f0), atlas_uv(i + 1, f0), atlas_uv(i + 1, f1), atlas_uv(i, f1)],
                    [proc_uv(i, f0), proc_uv(i + 1, f0), proc_uv(i + 1, f1), proc_uv(i, f1)],
                )


def lathe(
    g: PartBuilder,
    origin: Vec3,
    axis: Vec3,
    profile: list[tuple[float, float]],
    seg: int,
    *,
    tile: float,
    up: Vec3 = (0.0, 1.0, 0.0),
    phase: float = 0.0,
    radial: Callable[[float, Vector, float], float] | None = None,
    squash: float = 1.0,
    proc_along_u: bool = False,
) -> None:
    """Revolve a (t, r) profile about a fixed axis; t may revisit earlier stations (bores, lips)."""
    o, a = Vector(origin), Vector(axis).normalized()
    sweep(
        g,
        [tuple(o + a * t) for t, _ in profile],
        [(r, r * squash) for _, r in profile],
        seg,
        tile=tile,
        up=up,
        axis=tuple(a),
        phase=phase,
        radial=radial,
        proc_along_u=proc_along_u,
    )


def _resample(outline: list[Vec2], max_edge: float) -> list[Vec2]:
    out: list[Vec2] = []
    n = len(outline)
    for i in range(n):
        a, b = np.array(outline[i]), np.array(outline[(i + 1) % n])
        steps = max(1, math.ceil(float(np.linalg.norm(b - a)) / max_edge))
        for s in range(steps):
            p = a + (b - a) * (s / steps)
            out.append((float(p[0]), float(p[1])))
    return out


def _signed_area(poly: list[Vec2]) -> float:
    return 0.5 * sum(
        poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
        for i in range(len(poly))
    )


def _dist_to_polyline(points: np.ndarray, poly: np.ndarray) -> np.ndarray:
    a = poly
    b = np.roll(poly, -1, axis=0)
    ab = b - a
    ap = points[:, None, :] - a[None, :, :]
    t = np.clip((ap * ab[None]).sum(-1) / np.maximum((ab * ab).sum(-1)[None], 1e-18), 0.0, 1.0)
    closest = a[None] + t[..., None] * ab[None]
    return np.sqrt(((points[:, None, :] - closest) ** 2).sum(-1)).min(axis=1)


def _inside(points: np.ndarray, poly: np.ndarray) -> np.ndarray:
    x, y = points[:, 0:1], points[:, 1:2]
    x0, y0 = poly[None, :, 0], poly[None, :, 1]
    x1, y1 = np.roll(poly, -1, axis=0)[None, :, 0], np.roll(poly, -1, axis=0)[None, :, 1]
    crosses = ((y0 > y) != (y1 > y)) & (x < (x1 - x0) * (y - y0) / np.where(y1 == y0, 1e-18, y1 - y0) + x0)
    return (crosses.sum(axis=1) % 2) == 1


def slab(
    g: PartBuilder,
    outline: list[Vec2],
    origin: Vec3,
    axis_a: Vec3,
    axis_b: Vec3,
    *,
    edge_half: float,
    peak_half: float,
    round_dist: float,
    step: float,
    tile: float,
    profile: str = "round",
    chunk: float = 0.10,
) -> None:
    """Closed puffed slab: CDT-triangulated outline with thickness rising from edge to interior."""
    poly = _resample(outline if _signed_area(outline) > 0 else outline[::-1], step)
    poly_np = np.array(poly)
    lo, hi = poly_np.min(axis=0), poly_np.max(axis=0)
    ga = np.arange(lo[0] + step * 0.5, hi[0], step)
    gb = np.arange(lo[1] + step * 0.5, hi[1], step)
    if len(ga) and len(gb):
        grid = np.array([(a, b) for b in gb for a in ga])
        keep = _inside(grid, poly_np)
        grid = grid[keep]
        if len(grid):
            grid = grid[_dist_to_polyline(grid, poly_np) > step * 0.45]
    else:
        grid = np.zeros((0, 2))
    coords = [Vector(p) for p in poly] + [Vector((float(p[0]), float(p[1]))) for p in grid]
    n_out = len(poly)
    edges = [(i, (i + 1) % n_out) for i in range(n_out)]
    verts2d, _, faces, orig_ids, _, _ = geometry.delaunay_2d_cdt(coords, edges, [], 2, 1e-10, True)
    on_outline = [any(o < n_out for o in ids) for ids in orig_ids]
    outline_index: dict[int, int] = {}
    for vi, ids in enumerate(orig_ids):
        for o in ids:
            if o < n_out:
                outline_index[o] = vi
    v2 = np.array([(v.x, v.y) for v in verts2d])
    dist = _dist_to_polyline(v2, poly_np)
    dist[np.array(on_outline)] = 0.0
    x = np.clip(dist / round_dist, 0.0, 1.0)
    shape = np.sqrt(1.0 - (1.0 - x) ** 2) if profile == "round" else x
    heights = edge_half + (peak_half - edge_half) * shape

    o, ua, ub = Vector(origin), Vector(axis_a).normalized(), Vector(axis_b).normalized()
    un = ua.cross(ub).normalized()
    top = [g.vert(o + ua * v2[i, 0] + ub * v2[i, 1] + un * heights[i]) for i in range(len(v2))]
    bot = [g.vert(o + ua * v2[i, 0] + ub * v2[i, 1] - un * heights[i]) for i in range(len(v2))]

    off_top, off_bot = g.new_island(), g.new_island()
    for tri in faces:
        i, j, k = tri
        pa, pb, pc = v2[i], v2[j], v2[k]
        if (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]) < 0:
            j, k = k, j
        ids = [i, j, k]
        g.face(
            [top[q] for q in ids],
            [(off_top + v2[q, 0], v2[q, 1]) for q in ids],
            [(v2[q, 0] / tile, v2[q, 1] / tile) for q in ids],
        )
        rev = ids[::-1]
        g.face(
            [bot[q] for q in rev],
            [(off_bot - v2[q, 0], v2[q, 1]) for q in rev],
            [(-v2[q, 0] / tile, v2[q, 1] / tile) for q in rev],
        )

    ring = [outline_index[i] for i in range(n_out)]
    s_acc = 0.0
    chunk_id = -1
    off = 0.0
    s0 = 0.0
    for i in range(n_out):
        a_i, b_i = ring[i], ring[(i + 1) % n_out]
        seg_len = float(np.linalg.norm(v2[b_i] - v2[a_i]))
        cid = int(s_acc / chunk + 1e-9)
        if cid != chunk_id:
            chunk_id, off, s0 = cid, g.new_island(), s_acc
        s1 = s_acc + seg_len
        ha, hb = heights[a_i], heights[b_i]
        g.face(
            [top[a_i], bot[a_i], bot[b_i], top[b_i]],
            [(off + s_acc - s0, ha), (off + s_acc - s0, -ha), (off + s1 - s0, -hb), (off + s1 - s0, hb)],
            [(s_acc / tile, ha / tile), (s_acc / tile, -ha / tile), (s1 / tile, -hb / tile), (s1 / tile, hb / tile)],
        )
        s_acc = s1


def finish_mesh(g: PartBuilder, name: str, sharp_deg: float) -> bpy.types.Mesh:
    bm = g.bm
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method="FIXED", ngon_method="EAR_CLIP")
    for f in bm.faces:
        f.smooth = True
    bmesh.ops.transform(bm, matrix=GLTF_TO_BLENDER, verts=list(bm.verts))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.set_sharp_from_angle(angle=math.radians(sharp_deg))
    if g.uv_proc is not None:
        mesh.uv_layers["proc"].active_render = True
        mesh.uv_layers.active = mesh.uv_layers["proc"]
    return mesh


# ---------------------------------------------------------------------------
# Rune glyph mask (procedural original glyph strip, 8 cells stacked along V)
# ---------------------------------------------------------------------------

RUNE_GLYPHS: tuple[tuple[tuple[float, float, float, float], ...], ...] = (
    ((0.5, 0.08, 0.5, 0.92), (0.5, 0.68, 0.84, 0.9), (0.5, 0.44, 0.84, 0.66)),
    ((0.42, 0.08, 0.42, 0.92), (0.42, 0.92, 0.8, 0.66), (0.8, 0.66, 0.42, 0.42)),
    ((0.18, 0.1, 0.82, 0.9), (0.82, 0.1, 0.18, 0.9)),
    ((0.5, 0.08, 0.5, 0.92), (0.5, 0.8, 0.8, 0.5), (0.8, 0.5, 0.5, 0.2), (0.5, 0.2, 0.2, 0.5), (0.2, 0.5, 0.5, 0.8)),
    ((0.25, 0.08, 0.25, 0.92), (0.75, 0.08, 0.75, 0.92), (0.25, 0.7, 0.75, 0.38)),
    ((0.5, 0.08, 0.5, 0.92), (0.5, 0.92, 0.16, 0.66), (0.5, 0.92, 0.84, 0.66)),
    ((0.24, 0.1, 0.24, 0.9), (0.24, 0.9, 0.8, 0.5), (0.8, 0.5, 0.24, 0.1)),
    ((0.5, 0.08, 0.5, 0.92), (0.5, 0.58, 0.84, 0.84), (0.5, 0.58, 0.16, 0.84), (0.3, 0.2, 0.7, 0.2)),
)


def build_rune_image(cell: int = 96) -> bpy.types.Image:
    """Rasterize the glyph strip (Blender bottom-up rows, v = 0 at the bottom cell)."""
    width, height = cell, cell * len(RUNE_GLYPHS)
    mask = np.zeros((height, width), dtype=np.float32)
    ys, xs = np.mgrid[0:cell, 0:cell]
    px = (xs + 0.5) / cell
    py = (ys + 0.5) / cell
    thick, aa = 0.075, 1.2 / cell
    for gi, strokes in enumerate(RUNE_GLYPHS):
        d = np.full((cell, cell), 9.0)
        for x0, y0, x1, y1 in strokes:
            ax, ay, bx, by = 0.12 + 0.76 * x0, 0.12 + 0.76 * y0, 0.12 + 0.76 * x1, 0.12 + 0.76 * y1
            dx, dy = bx - ax, by - ay
            t = np.clip(((px - ax) * dx + (py - ay) * dy) / max(dx * dx + dy * dy, 1e-12), 0.0, 1.0)
            d = np.minimum(d, np.hypot(px - (ax + t * dx), py - (ay + t * dy)))
        mask[gi * cell : (gi + 1) * cell] = np.clip((thick - d) / aa + 0.5, 0.0, 1.0)
    img = bpy.data.images.new("TW_WPN_RuneStrip", width=width, height=height, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.repeat(mask[:, :, None], 4, axis=2)
    rgba[:, :, 3] = 1.0
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def apply_rune_uv(
    mesh: bpy.types.Mesh, fn: Callable[[Vector, Vector], Vec2 | None]
) -> None:
    """Fill the `rune` UV layer from glTF-space loop positions; unmapped loops sit off-image."""
    layer = mesh.uv_layers["rune"].data
    inv = GLTF_TO_BLENDER.to_3x3().inverted()
    verts = mesh.vertices
    for poly in mesh.polygons:
        center = inv @ poly.center
        uvs = [fn(inv @ verts[mesh.loops[li].vertex_index].co, center) for li in poly.loop_indices]
        for li, uv in zip(poly.loop_indices, uvs, strict=True):
            layer[li].uv = (-5.0, -5.0) if any(u is None for u in uvs) else uv


def angle_near(x: float, y: float, ref: float) -> float:
    th = math.atan2(x, y)
    while th - ref > math.pi:
        th -= TAU
    while th - ref < -math.pi:
        th += TAU
    return th


# ---------------------------------------------------------------------------
# High-poly materials: shared library + weapon overlays (tint, carved/glowing runes)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class MatRecipe:
    lib_id: str
    uv_scale: float = 1.6
    mix_hex: str | None = None
    mix_fac: float = 0.0
    rune_carve: str | None = None
    rune_glow: str | None = None
    rune_glow_strength: float = 0.9
    preview_hex: str = "#808080"


@dataclass
class MatInfo:
    mat: bpy.types.Material
    base: Any
    orm: Any
    emis: Any
    bsdf: Any
    out: Any
    emit_node: Any
    has_emissive: bool


def make_part_material(name: str, recipe: MatRecipe, rune_img: bpy.types.Image) -> MatInfo:
    base_mat = lib.build_material(recipe.lib_id)
    mat = base_mat.copy()
    mat.name = name
    nt = mat.node_tree
    core = nt.nodes["TW_MaterialCore"]
    core.inputs["Scale"].default_value = recipe.uv_scale
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    bump = next(n for n in nt.nodes if n.type == "BUMP")
    bump.inputs["Distance"].default_value *= 0.3
    spec = lib.MATERIAL_SPECS[lib.resolve_material_id(recipe.lib_id)]

    base = core.outputs["Base Color"]
    if recipe.mix_hex is not None:
        base = lib._mix_rgba(nt, recipe.mix_fac, base, recipe.mix_hex)
    ao = core.outputs["AO"]
    height = core.outputs["Height"]
    emis = core.outputs["Emissive"]
    has_emissive = spec.has_emissive
    if recipe.rune_carve is not None:
        uvmap = nt.nodes.new("ShaderNodeUVMap")
        uvmap.uv_map = "rune"
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = rune_img
        tex.extension = "CLIP"
        tex.interpolation = "Linear"
        nt.links.new(uvmap.outputs["UV"], tex.inputs["Vector"])
        mask = lib._math(nt, "MULTIPLY", tex.outputs["Color"], 1.0, clamp=True)
        base = lib._mix_rgba(nt, mask, base, recipe.rune_carve)
        ao = lib._math(nt, "MULTIPLY", ao, lib._math(nt, "SUBTRACT", 1.0, lib._math(nt, "MULTIPLY", mask, 0.25)))
        height = lib._math(nt, "SUBTRACT", height, lib._math(nt, "MULTIPLY", mask, 0.9))
        if recipe.rune_glow is not None:
            glow = lib._math(nt, "MULTIPLY", mask, recipe.rune_glow_strength)
            black = (0.0, 0.0, 0.0, 1.0)
            emis = lib._mix_rgba(nt, glow, emis if spec.has_emissive else black, recipe.rune_glow)
            has_emissive = True
    nt.links.new(base, bsdf.inputs["Base Color"])
    nt.links.new(height, bump.inputs["Height"])
    if has_emissive:
        nt.links.new(emis, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    comb = nt.nodes.new("ShaderNodeCombineColor")
    comb.mode = "RGB"
    nt.links.new(ao, comb.inputs["Red"])
    nt.links.new(core.outputs["Roughness"], comb.inputs["Green"])
    nt.links.new(core.outputs["Metallic"], comb.inputs["Blue"])
    emit_node = nt.nodes.new("ShaderNodeEmission")
    emit_node.inputs["Strength"].default_value = 1.0
    if not has_emissive:
        emis = None
    return MatInfo(mat, base, comb.outputs["Color"], emis, bsdf, out, emit_node, has_emissive)


def route_material(info: MatInfo, channel: str) -> None:
    nt = info.mat.node_tree
    for link in list(info.out.inputs["Surface"].links):
        nt.links.remove(link)
    for link in list(info.emit_node.inputs["Color"].links):
        nt.links.remove(link)
    if channel == "shade":
        nt.links.new(info.bsdf.outputs["BSDF"], info.out.inputs["Surface"])
        return
    if channel.startswith("id:"):
        value = float(channel[3:])
        info.emit_node.inputs["Color"].default_value = (value, value, value, 1.0)
        nt.links.new(info.emit_node.outputs["Emission"], info.out.inputs["Surface"])
        return
    source = {"base": info.base, "orm": info.orm, "emis": info.emis}[channel]
    if source is None:
        info.emit_node.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    else:
        nt.links.new(source, info.emit_node.inputs["Color"])
    nt.links.new(info.emit_node.outputs["Emission"], info.out.inputs["Surface"])


# ---------------------------------------------------------------------------
# Asset definitions
# ---------------------------------------------------------------------------

RuneFn = Callable[[Vector, Vector], Vec2 | None]


@dataclass
class PartSpec:
    name: str
    material: str
    build: Callable[[PartBuilder], None]
    pivot: str | None = None
    rune: RuneFn | None = None
    sharp_deg: float = 40.0


@dataclass
class AssetSpec:
    asset_id: str
    title: str
    materials: dict[str, MatRecipe]
    parts: list[PartSpec]
    sockets: dict[str, Vec3]
    pivots: dict[str, Vec3] = field(default_factory=dict)
    cage: float = 0.0015
    max_ray: float = 0.004
    ao_distance: float = 0.012


def _hi(g: PartBuilder, low: int, high: int) -> int:
    return high if g.hi else low


# Spear -------------------------------------------------------------------------------

SPEAR_TIP_Z = 0.28
SPEAR_BUTT_Z = -0.30
SPEAR_SHAFT_R = 0.009
SPEAR_BLADE_HALF: list[Vec2] = [
    (0.2800, 0.0000),
    (0.2690, 0.0045),
    (0.2540, 0.0105),
    (0.2370, 0.0160),
    (0.2220, 0.0192),
    (0.2120, 0.0196),
    (0.2050, 0.0150),
    (0.2000, 0.0108),
    (0.1935, 0.0175),
    (0.1840, 0.0232),
    (0.1890, 0.0120),
    (0.1830, 0.0062),
    (0.1660, 0.0055),
]


def spear_shaft(g: PartBuilder) -> None:
    if g.hi:
        zs = list(np.linspace(-0.270, 0.160, 90))
    else:
        zs = [-0.270, -0.165, -0.060, 0.045, 0.150, 0.160]
    wobble = (lambda z: 1.0 + 0.025 * math.sin(z * 173.0) + 0.012 * math.sin(z * 461.0)) if g.hi else (lambda z: 1.0)
    profile = [(-0.272, 0.0)] + [(float(z), SPEAR_SHAFT_R * wobble(float(z))) for z in zs] + [(0.162, 0.0)]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 10, 32), tile=0.22, proc_along_u=True)


def spear_grip(g: PartBuilder) -> None:
    r = 0.0104
    zs = list(np.linspace(-0.052, 0.052, 64)) if g.hi else [-0.052, -0.017, 0.017, 0.052]
    profile = [(-0.0540, 0.0), (-0.0540, 0.0087), (-0.0532, 0.0098)]
    profile += [(float(z), r) for z in zs]
    profile += [(0.0532, 0.0098), (0.0540, 0.0087), (0.0540, 0.0)]

    def wrap(th: float, p: Vector, r: float) -> float:
        if abs(p.z) > 0.0482:
            return 1.0
        phase = (th / TAU - p.z / 0.0115) % 1.0
        ridge = 0.5 + 0.5 * math.cos(TAU * phase)
        return 1.0 + 0.055 * ridge**3 - 0.03 * max(0.0, 1.0 - abs(phase - 0.5) * 12.0)

    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 12, 48), tile=0.12, radial=wrap if g.hi else None)


def _collar(g: PartBuilder, z0: float, z1: float, r: float, seg_lo: int, *, rivets: int = 0) -> None:
    ch = 0.0012
    profile = [(z0, 0.0), (z0, SPEAR_SHAFT_R - 0.0004), (z0, r - ch), (z0 + ch, r), (z1 - ch, r), (z1, r - ch), (z1, SPEAR_SHAFT_R - 0.0004), (z1, 0.0)]
    if g.hi:
        mid = [(z0 + ch + (z1 - z0 - 2 * ch) * t, r) for t in np.linspace(0.0, 1.0, 9)[1:-1]]
        profile = profile[:4] + [(float(a), b) for a, b in mid] + profile[4:]

    def bumps(th: float, p: Vector, r_row: float) -> float:
        zc = 0.5 * (z0 + z1)
        cell = (th * rivets / TAU) % 1.0
        d = math.hypot((cell - 0.5) * TAU * r / rivets, p.z - zc)
        return 1.0 + 0.08 * max(0.0, 1.0 - d / 0.0016) ** 2

    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, seg_lo, 64), tile=0.18, radial=bumps if g.hi and rivets else None)


def spear_collars(g: PartBuilder) -> None:
    _collar(g, -0.0585, -0.0505, 0.0118, 12, rivets=6)
    _collar(g, 0.0505, 0.0585, 0.0118, 12, rivets=6)
    _collar(g, 0.1300, 0.1360, 0.0112, 12, rivets=0)


def spear_ferrule(g: PartBuilder) -> None:
    profile = [(0.1460, 0.0), (0.1460, 0.0086), (0.1460, 0.0104), (0.1475, 0.0118), (0.1505, 0.0118), (0.1520, 0.0106)]
    stations = np.linspace(0.1540, 0.1800, 12 if g.hi else 3)
    profile += [(float(z), 0.0106 - (z - 0.154) / 0.026 * 0.0034) for z in stations]
    profile += [(0.1815, 0.0064), (0.1815, 0.0)]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 12, 56), tile=0.18)


def spear_butt(g: PartBuilder) -> None:
    profile = [
        (SPEAR_BUTT_Z, 0.0),
        (SPEAR_BUTT_Z + 0.0060, 0.0040),
        (SPEAR_BUTT_Z + 0.0170, 0.0090),
        (SPEAR_BUTT_Z + 0.0235, 0.0118),
        (SPEAR_BUTT_Z + 0.0265, 0.0122),
        (SPEAR_BUTT_Z + 0.0335, 0.0114),
        (SPEAR_BUTT_Z + 0.0350, 0.0096),
        (SPEAR_BUTT_Z + 0.0352, 0.0084),
        (SPEAR_BUTT_Z + 0.0352, 0.0),
    ]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 8, 8), tile=0.18, phase=math.pi / 8)


def spear_blade(g: PartBuilder) -> None:
    outline = SPEAR_BLADE_HALF + [(z, -x) for z, x in reversed(SPEAR_BLADE_HALF)]
    outline = [p for i, p in enumerate(outline) if i == 0 or p != outline[i - 1]]
    if outline[0] == outline[-1]:
        outline.pop()
    slab(
        g,
        outline,
        (0, 0, 0),
        (0, 0, 1),
        (1, 0, 0),
        edge_half=0.00055,
        peak_half=0.0033,
        round_dist=0.011,
        step=0.0007 if g.hi else 0.0046,
        tile=0.18,
        profile="linear",
    )


def _side_angle(co: Vector, fc: Vector) -> tuple[float, float]:
    """Angle of `co` around +Z measured from +Y toward +X, unwrapped near its face, plus the face's side (+/-pi/2)."""
    th = angle_near(co.x, co.y, math.atan2(fc.x, fc.y))
    return th, (math.pi / 2 if fc.x >= 0.0 else -math.pi / 2)


def rune_spear_shaft(co: Vector, fc: Vector) -> Vec2 | None:
    z0, z1 = 0.064, 0.124
    if not (z0 - 0.003 <= fc.z <= z1 + 0.003) or math.hypot(fc.x, fc.y) < 0.006:
        return None
    th, side = _side_angle(co, fc)
    glyph = (z1 - z0) / 6.0
    return ((th - side) * SPEAR_SHAFT_R / (glyph * 0.85) + 0.5, (co.z - z0) / (z1 - z0) * 0.75)


def rune_spear_ferrule(co: Vector, fc: Vector) -> Vec2 | None:
    if not (0.1545 <= fc.z <= 0.1805) or math.hypot(fc.x, fc.y) < 0.005:
        return None
    th, side = _side_angle(co, fc)
    return ((th - side) * 0.0092 / 0.0095 + 0.5, ((co.z - 0.1555) / 0.0120 + 3.0) / 8.0)


SPEAR = AssetSpec(
    asset_id="spear",
    title="DARK-IRON SPEAR",
    materials={
        "ash": MatRecipe("mat_splintered_wood", uv_scale=1.4, rune_carve="#2c1f15", preview_hex="#b89362"),
        "leather": MatRecipe("mat_leather_grip", uv_scale=1.5, preview_hex="#6e4327"),
        "iron": MatRecipe("mat_forged_iron", uv_scale=1.8, preview_hex="#3b404a"),
        "iron_glow": MatRecipe(
            "mat_forged_iron", uv_scale=1.8, rune_carve="#3a1c08", rune_glow="#ff9f38", preview_hex="#3b404a"
        ),
    },
    parts=[
        PartSpec("shaft", "ash", spear_shaft, rune=rune_spear_shaft),
        PartSpec("grip_wrap", "leather", spear_grip),
        PartSpec("collars", "iron", spear_collars),
        PartSpec("ferrule", "iron_glow", spear_ferrule, rune=rune_spear_ferrule),
        PartSpec("butt_cap", "iron", spear_butt),
        PartSpec("blade", "iron", spear_blade, sharp_deg=60.0),
    ],
    sockets={
        "gripSocket": (0.0, 0.0, 0.0),
        "tipSocket": (0.0, 0.0, SPEAR_TIP_Z),
        "impaleSocket0": (0.0, 0.0, SPEAR_TIP_Z),
        "impaleSocket1": (0.0, 0.0, SPEAR_TIP_Z - 0.055),
    },
)


# Bow ----------------------------------------------------------------------------------

BOW_HALF_SPAN = 0.06
BOW_RISER_Z = 0.045
BOW_CONTROL: list[Vec2] = [
    (0.0000, 0.0450),
    (0.0160, 0.0438),
    (0.0320, 0.0356),
    (0.0450, 0.0225),
    (0.0545, 0.0100),
    (0.0598, 0.0012),
    (0.0632, -0.0002),
    (0.0662, 0.0040),
    (0.0676, 0.0098),
]


def _catmull(points: list[Vec2], per_seg: int) -> list[Vec2]:
    pts = [np.array(points[0]) * 2 - np.array(points[1])] + [np.array(p) for p in points]
    pts.append(np.array(points[-1]) * 2 - np.array(points[-2]))
    out: list[Vec2] = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        for s in range(per_seg):
            t = s / per_seg
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t**3)
            out.append((float(q[0]), float(q[1])))
    out.append(points[-1])
    return out


def bow_limb_path(g: PartBuilder) -> tuple[list[Vec3], list[float]]:
    half = _catmull(BOW_CONTROL, 6 if g.hi else 2)
    full = [(-y, z) for y, z in reversed(half[1:])] + half
    path = [(0.0, y, z) for y, z in full]
    span = [abs(y) / 0.0676 for y, _ in full]
    return path, span


def bow_limbs(g: PartBuilder) -> None:
    path, span = bow_limb_path(g)
    radii = []
    for s in span:
        grip = max(0.0, 1.0 - s / 0.28)
        rx = 0.0062 - 0.0020 * s + 0.0009 * grip
        ry = 0.0040 - 0.0016 * s + 0.0042 * grip**1.5
        radii.append((rx, ry))
    radii[0] = radii[-1] = (0.0, 0.0)
    p0, p1 = Vector(path[0]), Vector(path[1])
    pn, pm = Vector(path[-1]), Vector(path[-2])
    path[0] = tuple(p0 + (p0 - p1).normalized() * 0.0012)
    path[-1] = tuple(pn + (pn - pm).normalized() * 0.0012)
    sweep(g, path, radii, _hi(g, 8, 32), tile=0.18, up=(1.0, 0.0, 0.0), chunk=0.06, proc_along_u=True)


def bow_grip(g: PartBuilder) -> None:
    ys = list(np.linspace(-0.0145, 0.0145, 28)) if g.hi else [-0.0145, 0.0, 0.0145]
    profile = [(-0.0158, 0.0), (-0.0158, 0.0058), (-0.0150, 0.0074)]
    profile += [(float(y), 0.0080) for y in ys]
    profile += [(0.0150, 0.0074), (0.0158, 0.0058), (0.0158, 0.0)]

    def wrap(th: float, p: Vector, r: float) -> float:
        if abs(p.y) > 0.0146:
            return 1.0
        phase = (th / TAU - p.y / 0.0085) % 1.0
        return 1.0 + 0.06 * (0.5 + 0.5 * math.cos(TAU * phase)) ** 3

    lathe(g, (0, 0, BOW_RISER_Z), (0, 1, 0), profile, _hi(g, 10, 40), tile=0.12, up=(1, 0, 0), squash=1.18, radial=wrap if g.hi else None)


def _bow_ring_center(y: float) -> float:
    half = _catmull(BOW_CONTROL, 12)
    best = min(half, key=lambda p: abs(p[0] - abs(y)))
    return best[1]


def bow_rings_fix(g: PartBuilder) -> None:
    """Bronze collars where the limbs leave the leather riser."""
    for sign in (1.0, -1.0):
        y = sign * 0.0175
        zc = _bow_ring_center(y)
        lathe(
            g,
            (0.0, y, zc),
            (0, sign, 0),
            [(-0.0018, 0.0), (-0.0018, 0.0060), (-0.0012, 0.0085), (0.0012, 0.0085), (0.0018, 0.0060), (0.0018, 0.0)],
            _hi(g, 10, 40),
            tile=0.15,
            up=(1, 0, 0),
            squash=1.15,
        )


def bow_tip_caps(g: PartBuilder) -> None:
    path, _ = bow_limb_path(g)
    for sign in (1.0, -1.0):
        tail = [Vector(p) for p in path if sign * p[1] >= 0.0598]
        if sign < 0:
            tail.reverse()
        tail[-1] = tail[-1] + (tail[-1] - tail[-2]).normalized() * 0.0020
        start = Vector((0.0, sign * 0.0590, 0.0020))
        pts = [start] + tail
        n = len(pts)
        radii = [(0.0, 0.0)]
        for i in range(1, n - 1):
            t = i / (n - 1)
            radii.append((0.0047 - 0.0012 * t, 0.0031 - 0.0005 * t))
        radii.append((0.0, 0.0))
        sweep(g, [tuple(p) for p in pts], radii, _hi(g, 8, 32), tile=0.15, up=(1.0, 0.0, 0.0))


def _bow_centerline() -> tuple[np.ndarray, np.ndarray]:
    half = _catmull(BOW_CONTROL, 40)
    full = [(-y, z) for y, z in reversed(half[1:])] + half
    pts = np.array(full)
    along = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    return pts, along


BOW_CENTER, BOW_ALONG = _bow_centerline()


def rune_bow_limb(co: Vector, fc: Vector) -> Vec2 | None:
    if not (0.022 <= abs(fc.y) <= 0.050):
        return None
    i = int(np.argmin((BOW_CENTER[:, 0] - fc.y) ** 2 + (BOW_CENTER[:, 1] - fc.z) ** 2))
    i0, i1 = max(i - 1, 0), min(i + 1, len(BOW_CENTER) - 1)
    t = BOW_CENTER[i1] - BOW_CENTER[i0]
    t = t / np.linalg.norm(t)
    perp = np.array((-t[1], t[0]))
    d = np.array((fc.y, fc.z)) - BOW_CENTER[i]
    if abs(fc.x) < 1.1 * abs(float(d @ perp)) or abs(fc.x) < 0.002:
        return None
    glyph = 0.0078
    rel = np.array((co.y, co.z)) - BOW_CENTER[i]
    s_center = BOW_ALONG[i] + float(d @ t)
    s_vert = BOW_ALONG[i] + float(rel @ t)
    k = math.floor(s_center / glyph)
    v = (s_vert / glyph - k + (k % 8)) / 8.0
    u = float(rel @ perp) / 0.0062 + 0.5
    return (u if fc.x > 0 else 1.0 - u, v)


BOW = AssetSpec(
    asset_id="bow",
    title="MINIATURE ARCANE BOW",
    materials={
        "darkwood": MatRecipe(
            "mat_oak_timber",
            uv_scale=1.6,
            mix_hex="#3a2618",
            mix_fac=0.45,
            rune_carve="#2a1530",
            rune_glow="#9c4dff",
            rune_glow_strength=1.0,
            preview_hex="#5a3a24",
        ),
        "bronze": MatRecipe("mat_arcane_bronze_runes", uv_scale=2.4, preview_hex="#b58942"),
        "leather": MatRecipe("mat_leather_grip", uv_scale=1.8, preview_hex="#8a5232"),
    },
    parts=[
        PartSpec("limbs", "darkwood", bow_limbs, rune=rune_bow_limb),
        PartSpec("riser_wrap", "leather", bow_grip),
        PartSpec("riser_collars", "bronze", bow_rings_fix),
        PartSpec("tip_caps", "bronze", bow_tip_caps),
    ],
    sockets={
        "thumbSocket": (0.0, -BOW_HALF_SPAN, 0.0),
        "indexSocket": (0.0, BOW_HALF_SPAN, 0.0),
        "stringMidSocket": (0.0, 0.0, 0.0),
    },
)


# Arrow --------------------------------------------------------------------------------

ARROW_LENGTH = 0.26
ARROW_R = 0.0038


def arrow_shaft(g: PartBuilder) -> None:
    zs = list(np.linspace(0.010, 0.232, 40)) if g.hi else [0.010, 0.120, 0.232]
    profile = [(0.009, 0.0)] + [(float(z), ARROW_R) for z in zs] + [(0.233, 0.0)]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 6, 24), tile=0.22, proc_along_u=True)


def arrow_nock(g: PartBuilder) -> None:
    profile = [(0.0018, 0.0), (0.0, 0.0030), (0.0006, 0.0040), (0.0040, 0.0044), (0.0090, 0.0041), (0.0125, 0.0036), (0.0125, 0.0)]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 8, 32), tile=0.15)


def arrow_ferrule(g: PartBuilder) -> None:
    profile = [(0.2255, 0.0), (0.2255, 0.0036), (0.2265, 0.0042), (0.2350, 0.0038), (0.2395, 0.0026), (0.2400, 0.0)]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 8, 32), tile=0.18)


def arrow_head(g: PartBuilder) -> None:
    half = [(0.2600, 0.0), (0.2535, 0.0040), (0.2455, 0.0071), (0.2385, 0.0076), (0.2350, 0.0046), (0.2320, 0.0022)]
    outline = half + [(z, -x) for z, x in reversed(half[1:])]
    slab(g, outline, (0, 0, 0), (0, 0, 1), (1, 0, 0), edge_half=0.0003, peak_half=0.0016, round_dist=0.0045, step=0.0005 if g.hi else 0.0040, tile=0.18, profile="linear")


def _vane(g: PartBuilder, angle: float) -> None:
    outline = [(0.0200, 0.0030), (0.0225, 0.0068), (0.0280, 0.0108), (0.0370, 0.0118), (0.0540, 0.0086), (0.0640, 0.0046), (0.0660, 0.0030)]
    radial_dir = (math.sin(angle), math.cos(angle), 0.0)
    slab(g, outline, (0, 0, 0), (0, 0, 1), radial_dir, edge_half=0.00022, peak_half=0.00055, round_dist=0.002, step=0.0006 if g.hi else 0.0060, tile=0.12)


def arrow_vanes_red(g: PartBuilder) -> None:
    _vane(g, TAU / 3.0)
    _vane(g, 2.0 * TAU / 3.0)


def arrow_vane_ivory(g: PartBuilder) -> None:
    _vane(g, 0.0)


ARROW = AssetSpec(
    asset_id="arrow",
    title="FLETCHED STEEL-TIPPED ARROW",
    materials={
        "shaft": MatRecipe("mat_oak_timber", uv_scale=2.0, mix_hex="#4a2f1d", mix_fac=0.35, preview_hex="#5c3920"),
        "steel": MatRecipe("mat_forged_iron", uv_scale=2.4, mix_hex="#8d99a8", mix_fac=0.45, preview_hex="#6c7684"),
        "red": MatRecipe("mat_cloth_banner", uv_scale=2.0, preview_hex="#9e2a2b"),
        "ivory": MatRecipe("mat_aged_bone", uv_scale=2.0, preview_hex="#d9d2be"),
        "brass": MatRecipe("mat_burnished_brass", uv_scale=2.0, preview_hex="#b58942"),
    },
    parts=[
        PartSpec("shaft", "shaft", arrow_shaft),
        PartSpec("nock", "brass", arrow_nock),
        PartSpec("ferrule", "steel", arrow_ferrule),
        PartSpec("head", "steel", arrow_head, sharp_deg=60.0),
        PartSpec("vanes_red", "red", arrow_vanes_red, sharp_deg=70.0),
        PartSpec("vane_ivory", "ivory", arrow_vane_ivory, sharp_deg=70.0),
    ],
    sockets={"nockSocket": (0.0, 0.0, 0.0), "tipSocket": (0.0, 0.0, ARROW_LENGTH)},
    cage=0.0006,
    max_ray=0.0015,
    ao_distance=0.006,
)


# Handgun ------------------------------------------------------------------------------

HG_CYL_PIVOT: Vec3 = (0.0, -0.0005, -0.0885)
HG_HAMMER_PIVOT: Vec3 = (0.0, 0.0020, -0.1225)


def hg_barrel(g: PartBuilder) -> None:
    apothem = 0.0074
    stations = list(np.linspace(-0.0100, -0.0700, 16)) if g.hi else [-0.0100, -0.0400, -0.0700]
    profile = [(-0.0060, 0.0), (-0.0005, 0.0030), (0.0, 0.0030), (0.0, 0.0072), (-0.0035, 0.0079), (-0.0070, 0.0076)]
    profile += [(float(t), apothem) for t in stations] + [(-0.0720, 0.0)]

    def octagon(th: float, p: Vector, r: float) -> float:
        if abs(r - apothem) > 1e-7:
            return 1.0
        local = (th - math.pi / 8) % (TAU / 8) - TAU / 16
        return min(1.0 / math.cos(local), 1.055)

    if g.hi:
        lathe(g, (0, 0, 0), (0, 0, 1), profile, 64, tile=0.18, radial=octagon, proc_along_u=True)
    else:
        corner = 1.0 / math.cos(TAU / 16)
        lathe(g, (0, 0, 0), (0, 0, 1), [(t, r * (corner if r >= 0.0071 else 1.0)) for t, r in profile], 8, tile=0.18, phase=math.pi / 8, proc_along_u=True)


def hg_ejector(g: PartBuilder) -> None:
    profile = [(-0.0060, 0.0), (-0.0060, 0.0018), (-0.0070, 0.0027)]
    profile += [(float(t), 0.0027) for t in (np.linspace(-0.012, -0.064, 10) if g.hi else [-0.012, -0.064])]
    profile += [(-0.0680, 0.0)]
    lathe(g, (0.0, -0.0098, 0.0), (0, 0, 1), profile, _hi(g, 8, 28), tile=0.18)


HG_FRAME: list[Vec2] = [
    (-0.0640, 0.0100),
    (-0.1040, 0.0128),
    (-0.1120, 0.0112),
    (-0.1200, 0.0082),
    (-0.1350, 0.0058),
    (-0.1470, 0.0002),
    (-0.1520, -0.0080),
    (-0.1480, -0.0150),
    (-0.1380, -0.0185),
    (-0.1180, -0.0200),
    (-0.1040, -0.0186),
    (-0.0740, -0.0170),
    (-0.0660, -0.0125),
    (-0.0620, -0.0040),
]
HG_GRIP: list[Vec2] = [
    (-0.1120, -0.0150),
    (-0.1500, -0.0070),
    (-0.1580, -0.0170),
    (-0.1590, -0.0340),
    (-0.1600, -0.0550),
    (-0.1570, -0.0740),
    (-0.1500, -0.0865),
    (-0.1380, -0.0882),
    (-0.1300, -0.0800),
    (-0.1260, -0.0620),
    (-0.1220, -0.0420),
    (-0.1170, -0.0260),
]


def _zy_slab(g: PartBuilder, outline: list[Vec2], **kw: Any) -> None:
    slab(g, [(y, z) for z, y in outline], (0, 0, 0), (0, 1, 0), (0, 0, 1), **kw)


def hg_frame(g: PartBuilder) -> None:
    _zy_slab(g, HG_FRAME, edge_half=0.0064, peak_half=0.0091, round_dist=0.0040, step=0.0008 if g.hi else 0.0056, tile=0.18)


def hg_grip(g: PartBuilder) -> None:
    _zy_slab(g, HG_GRIP, edge_half=0.00585, peak_half=0.0122, round_dist=0.0085, step=0.0008 if g.hi else 0.0058, tile=0.18)


def hg_front_sight(g: PartBuilder) -> None:
    _zy_slab(g, [(-0.0030, 0.0068), (-0.0042, 0.0110), (-0.0078, 0.0112), (-0.0105, 0.0068)], edge_half=0.0009, peak_half=0.0013, round_dist=0.0008, step=0.0004 if g.hi else 0.004, tile=0.18)


def hg_trigger(g: PartBuilder) -> None:
    _zy_slab(
        g,
        [(-0.0985, -0.0172), (-0.0965, -0.0230), (-0.0975, -0.0290), (-0.1010, -0.0330), (-0.1036, -0.0324), (-0.1016, -0.0290), (-0.1010, -0.0235), (-0.1026, -0.0172)],
        edge_half=0.0016,
        peak_half=0.0021,
        round_dist=0.0008,
        step=0.0004 if g.hi else 0.004,
        tile=0.15,
    )


def hg_guard(g: PartBuilder) -> None:
    ctrl = [(-0.0790, -0.0140), (-0.0800, -0.0255), (-0.0860, -0.0345), (-0.0960, -0.0386), (-0.1060, -0.0372), (-0.1125, -0.0300), (-0.1140, -0.0215), (-0.1142, -0.0170)]
    pts = _catmull(ctrl, 5 if g.hi else 1)
    path = [(0.0, y, z) for z, y in pts]
    radii = [(0.0030, 0.0017)] * len(path)
    radii[0] = radii[-1] = (0.0, 0.0)
    sweep(g, path, radii, _hi(g, 8, 24), tile=0.15, up=(1.0, 0.0, 0.0))


def hg_cylinder(g: PartBuilder) -> None:
    profile = [(-0.0155, 0.0), (-0.0155, 0.0030), (-0.0155, 0.0116), (-0.0147, 0.0134), (-0.0137, 0.0140)]
    profile += [(float(t), 0.0140) for t in (np.linspace(-0.0120, 0.0120, 14) if g.hi else [-0.0040, 0.0040])]
    profile += [(0.0137, 0.0140), (0.0147, 0.0134), (0.0155, 0.0114), (0.0155, 0.0030), (0.0155, 0.0)]

    def flutes(th: float, p: Vector, r: float) -> float:
        dz = p.z - HG_CYL_PIVOT[2]
        if r < 0.0137 or abs(dz) > 0.0128:
            return 1.0
        fade = min(1.0, (0.0128 - abs(dz)) / 0.003)
        return 1.0 - 0.085 * fade * max(0.0, math.cos(6.0 * th)) ** 3

    lathe(g, HG_CYL_PIVOT, (0, 0, 1), profile, _hi(g, 18, 96), tile=0.15, radial=flutes)


def hg_hammer(g: PartBuilder) -> None:
    _zy_slab(
        g,
        [(-0.1135, 0.0040), (-0.1165, 0.0125), (-0.1225, 0.0185), (-0.1310, 0.0218), (-0.1372, 0.0214), (-0.1378, 0.0176), (-0.1305, 0.0158), (-0.1265, 0.0125), (-0.1250, 0.0040), (-0.1190, -0.0010)],
        edge_half=0.0024,
        peak_half=0.0032,
        round_dist=0.0012,
        step=0.0005 if g.hi else 0.005,
        tile=0.15,
    )


def rune_hg_cylinder(co: Vector, fc: Vector) -> Vec2 | None:
    cx, cy, cz = HG_CYL_PIVOT
    if abs(fc.z - cz) > 0.0125 or math.hypot(fc.x - cx, fc.y - cy) < 0.0125:
        return None
    th = angle_near(co.x - cx, co.y - cy, math.atan2(fc.x - cx, fc.y - cy))
    return ((co.z - cz) / 0.0085 + 0.5, th / TAU * 1.0 + 0.5)


def rune_hg_grip(co: Vector, fc: Vector) -> Vec2 | None:
    if abs(fc.x) < 0.0080:
        return None
    u = (co.z + 0.1415) / 0.0120
    return (u + 0.5 if fc.x > 0 else 0.5 - u, (co.y + 0.0760) / 0.0450 * 0.375)


HANDGUN = AssetSpec(
    asset_id="handgun",
    title="DARK-FANTASY REVOLVER",
    materials={
        "iron": MatRecipe("mat_forged_iron", uv_scale=2.0, preview_hex="#3b404a"),
        "brass": MatRecipe("mat_burnished_brass", uv_scale=2.2, rune_carve="#4a3412", preview_hex="#b58942"),
        "brass_plain": MatRecipe("mat_burnished_brass", uv_scale=2.2, preview_hex="#b58942"),
        "walnut": MatRecipe(
            "mat_oak_timber", uv_scale=2.0, mix_hex="#3e2516", mix_fac=0.40, rune_carve="#2a1a10", rune_glow="#ff9f38", preview_hex="#5a3a24"
        ),
    },
    parts=[
        PartSpec("barrel", "iron", hg_barrel),
        PartSpec("ejector", "iron", hg_ejector),
        PartSpec("frame", "iron", hg_frame, sharp_deg=50.0),
        PartSpec("front_sight", "iron", hg_front_sight),
        PartSpec("grip", "walnut", hg_grip, rune=rune_hg_grip, sharp_deg=50.0),
        PartSpec("trigger", "brass_plain", hg_trigger),
        PartSpec("trigger_guard", "brass_plain", hg_guard),
        PartSpec("cylinder", "brass", hg_cylinder, pivot="cylinder", rune=rune_hg_cylinder),
        PartSpec("hammer", "iron", hg_hammer, pivot="hammer"),
    ],
    sockets={
        "gripSocket": (0.0, -0.0480, -0.1410),
        "muzzleSocket": (0.0, 0.0, 0.0),
        "ejectSocket": (0.0150, 0.0080, -0.0885),
    },
    pivots={"cylinder": HG_CYL_PIVOT, "hammer": HG_HAMMER_PIVOT},
    cage=0.0010,
    max_ray=0.0030,
    ao_distance=0.008,
)


# Shell --------------------------------------------------------------------------------


def shell_body(g: PartBuilder) -> None:
    h = 0.00575
    body = list(np.linspace(-0.0036, 0.0048, 14)) if g.hi else [-0.0036, 0.0048]
    profile = [(-h, 0.0)] + ([(-h, 0.0018)] if g.hi else [])
    profile += [(-h, 0.0032), (-0.0049, 0.0032), (-0.0045, 0.0025), (-0.0040, 0.0028)]
    profile += [(float(z), 0.0028 - 0.00012 * (z + 0.0036) / 0.0084) for z in body]
    profile += [(h, 0.0025), (h - 0.0004, 0.0021), (0.0030, 0.0)]
    lathe(g, (0, 0, 0), (0, 0, 1), profile, _hi(g, 8, 48), tile=0.15)


SHELL = AssetSpec(
    asset_id="shell",
    title="BRASS SHELL CASING",
    materials={"brass": MatRecipe("mat_burnished_brass", uv_scale=3.0, preview_hex="#b58942")},
    parts=[PartSpec("casing", "brass", shell_body)],
    sockets={},
    cage=0.0003,
    max_ray=0.0008,
    ao_distance=0.002,
)

ASSETS: dict[str, AssetSpec] = {a.asset_id: a for a in (SPEAR, BOW, ARROW, HANDGUN, SHELL)}


# ---------------------------------------------------------------------------
# Scene assembly
# ---------------------------------------------------------------------------


@dataclass
class BuiltAsset:
    spec: AssetSpec
    coll_high: bpy.types.Collection
    coll_low: bpy.types.Collection
    coll_export: bpy.types.Collection
    highs: list[bpy.types.Object]
    lows: list[bpy.types.Object]
    mat_infos: dict[str, MatInfo]
    bake_mat: bpy.types.Material
    stats: dict[str, Any] = field(default_factory=dict)
    root: bpy.types.Object | None = None


def new_collection(name: str) -> bpy.types.Collection:
    coll = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(coll)
    return coll


def isolate(collections: list[bpy.types.Collection]) -> None:
    keep = {c.name for c in collections}
    for lc in bpy.context.view_layer.layer_collection.children:
        lc.exclude = lc.name not in keep
    bpy.context.view_layer.update()


def tri_count(objs: list[bpy.types.Object]) -> int:
    return sum(len(o.data.polygons) for o in objs)


def build_asset(spec: AssetSpec, rune_img: bpy.types.Image) -> BuiltAsset:
    aid = spec.asset_id
    coll_high = new_collection(f"{aid}_high")
    coll_low = new_collection(f"{aid}_low_parts")
    coll_export = new_collection(f"{aid}_export")
    infos = {key: make_part_material(f"TW_WPN_{aid}_{key}", rec, rune_img) for key, rec in spec.materials.items()}
    bake_mat = bpy.data.materials.new(f"{aid}_mat")
    highs: list[bpy.types.Object] = []
    lows: list[bpy.types.Object] = []
    for part in spec.parts:
        for hi in (True, False):
            g = PartBuilder(hi)
            part.build(g)
            mesh = finish_mesh(g, f"{aid}__{'hi' if hi else 'lo'}__{part.name}", part.sharp_deg)
            obj = bpy.data.objects.new(mesh.name, mesh)
            (coll_high if hi else coll_low).objects.link(obj)
            if hi:
                mesh.materials.append(infos[part.material].mat)
                if part.rune is not None:
                    apply_rune_uv(mesh, part.rune)
                highs.append(obj)
            else:
                mesh.materials.append(bake_mat)
                lows.append(obj)
    low_tris = tri_count(lows)
    budget = CLASS_TRI_BUDGET[aid]
    if low_tris > budget:
        raise ValueError(f"{aid}: low-poly {low_tris} tris exceeds class budget {budget}")
    built = BuiltAsset(spec, coll_high, coll_low, coll_export, highs, lows, infos, bake_mat)
    built.stats["high_triangles"] = tri_count(highs)
    built.stats["low_triangles"] = low_tris
    print(f"[{aid}] built {len(lows)} parts: high {built.stats['high_triangles']} tris, low {low_tris} tris")
    return built


def pack_atlas(built: BuiltAsset) -> None:
    isolate([built.coll_low])
    bpy.ops.object.select_all(action="DESELECT")
    for obj in built.lows:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = built.lows[0]
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(
        udim_source="CLOSEST_UDIM",
        rotate=True,
        rotate_method="CARDINAL",
        scale=True,
        merge_overlap=False,
        margin_method="FRACTION",
        margin=ATLAS_MARGIN_PX / TEX_SIZE,
        shape_method="CONCAVE",
    )
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.concatenate(
        [np.array([d.uv[:] for d in o.data.uv_layers["atlas"].data]) for o in built.lows]
    )
    if uv.min() < -1e-6 or uv.max() > 1.0 + 1e-6:
        raise ValueError(f"{built.spec.asset_id}: packed atlas UVs outside [0, 1]: {uv.min()} {uv.max()}")
    built.stats["atlas_uv_fill"] = round(float(atlas_area(built.lows)), 4)


def atlas_area(objs: list[bpy.types.Object]) -> float:
    total = 0.0
    for obj in objs:
        data = obj.data.uv_layers["atlas"].data
        for poly in obj.data.polygons:
            uvs = [data[i].uv for i in poly.loop_indices]
            a, b, c = uvs[0], uvs[1], uvs[2]
            total += abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5
    return total


# ---------------------------------------------------------------------------
# Baking
# ---------------------------------------------------------------------------


def _new_bake_image(name: str) -> bpy.types.Image:
    img = bpy.data.images.new(name, width=TEX_SIZE, height=TEX_SIZE, alpha=True, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.zeros(TEX_SIZE * TEX_SIZE * 4, dtype=np.float32))
    return img


def _image_rgba_topleft(img: bpy.types.Image) -> np.ndarray:
    buf = np.empty(TEX_SIZE * TEX_SIZE * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf.reshape((TEX_SIZE, TEX_SIZE, 4))[::-1].copy()


def fill_gutters(rgb: np.ndarray, mask: np.ndarray, dilate_iters: int = 24) -> np.ndarray:
    """Extend island texels outward (nearest-neighbor dilation) then push-pull fill the rest."""
    acc = rgb * mask[..., None]
    filled = mask.copy()
    shifts = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
    for _ in range(dilate_iters):
        if filled.all():
            break
        s = np.zeros_like(acc)
        c = np.zeros(filled.shape, dtype=np.float32)
        fv = acc * filled[..., None]
        for dy, dx in shifts:
            s += np.roll(np.roll(fv, dy, 0), dx, 1)
            c += np.roll(np.roll(filled, dy, 0), dx, 1)
        new = (~filled) & (c > 0)
        acc[new] = s[new] / c[new][:, None]
        filled |= new
    if filled.all():
        return acc
    levels = [(acc * filled[..., None], filled.astype(np.float32))]
    while levels[-1][1].shape[0] > 1:
        v, w = levels[-1]
        h = v.shape[0] // 2
        v2 = v.reshape(h, 2, h, 2, -1).sum(axis=(1, 3))
        w2 = w.reshape(h, 2, h, 2).sum(axis=(1, 3))
        levels.append((v2, w2))
    coarse = levels[-1][0] / np.maximum(levels[-1][1], 1e-9)[..., None]
    for v, w in reversed(levels[:-1]):
        up = np.repeat(np.repeat(coarse, 2, axis=0), 2, axis=1)
        avg = v / np.maximum(w, 1e-9)[..., None]
        coarse = np.where((w > 0)[..., None], avg, up)
    return np.where(filled[..., None], acc, coarse)


def _binomial(img: np.ndarray) -> np.ndarray:
    out = img
    for axis in (0, 1):
        out = 0.25 * np.roll(out, 1, axis) + 0.5 * out + 0.25 * np.roll(out, -1, axis)
    return out


def _unit_rgb(nrm: np.ndarray) -> np.ndarray:
    nrm = nrm.copy()
    nrm[..., 2] = np.maximum(nrm[..., 2], 0.35)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
    return lib.float_to_u8(nrm * 0.5 + 0.5)


def bad_normal_blocks(pixels: np.ndarray) -> np.ndarray:
    """Boolean per-texel mask of 4x4 UASTC blocks whose decoded normals break the validator's unit band."""
    n = pixels[..., :3].astype(np.float32) / 255.0 * 2.0 - 1.0
    length2 = (n * n).sum(-1)
    bad = (pixels[..., 2] < 127) | (length2 < 0.88**2 + 0.004) | (length2 > 1.12**2 - 0.004)
    blocks = bad.reshape(TEX_SIZE // 4, 4, TEX_SIZE // 4, 4).any(axis=(1, 3))
    grown = blocks | np.roll(blocks, 1, 0) | np.roll(blocks, -1, 0) | np.roll(blocks, 1, 1) | np.roll(blocks, -1, 1)
    return np.repeat(np.repeat(grown, 4, axis=0), 4, axis=1)


def bake_asset(built: BuiltAsset) -> dict[str, np.ndarray]:
    spec = built.spec
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("TW_WPN_BakeWorld")
    scene.world.light_settings.distance = spec.ao_distance
    isolate([built.coll_high, built.coll_low])

    nt = built.bake_mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    nt.nodes.active = tex
    channels = ["base", "orm", "normal", "ao", "id"] + (["emis"] if any(i.has_emissive for i in built.mat_infos.values()) else [])
    images = {ch: _new_bake_image(f"TW_WPN_{spec.asset_id}_{ch}") for ch in channels}
    t0 = time.perf_counter()
    for ch in channels:
        tex.image = images[ch]
        if ch == "ao":
            scene.cycles.samples = 128
            for h in built.highs:
                h.hide_render = True
            for low in built.lows:
                bpy.ops.object.select_all(action="DESELECT")
                low.select_set(True)
                bpy.context.view_layer.objects.active = low
                bpy.ops.object.bake(type="AO", margin=0, use_clear=False, use_selected_to_active=False)
            for h in built.highs:
                h.hide_render = False
            scene.cycles.samples = 1
            continue
        for k, info in enumerate(built.mat_infos.values()):
            route_material(info, f"id:{(k + 1) / 16.0}" if ch == "id" else ("shade" if ch == "normal" else ch))
        for high, low in zip(built.highs, built.lows, strict=True):
            bpy.ops.object.select_all(action="DESELECT")
            high.select_set(True)
            low.select_set(True)
            bpy.context.view_layer.objects.active = low
            bpy.ops.object.bake(
                type="NORMAL" if ch == "normal" else "EMIT",
                margin=0,
                use_clear=False,
                use_selected_to_active=True,
                cage_extrusion=spec.cage,
                max_ray_distance=spec.max_ray,
                normal_space="TANGENT",
            )
    for info in built.mat_infos.values():
        route_material(info, "shade")
    nt.nodes.remove(tex)
    built.stats["bake_seconds"] = round(time.perf_counter() - t0, 1)
    built.stats["bake_backend"] = "CYCLES_CPU"

    raw = {ch: _image_rgba_topleft(img) for ch, img in images.items()}
    for img in images.values():
        bpy.data.images.remove(img)
    mask = raw["base"][..., 3] > 0.5
    built.stats["atlas_texel_coverage"] = round(float(mask.mean()), 4)
    maps: dict[str, np.ndarray] = {}
    base = fill_gutters(raw["base"][..., :3], mask)
    maps["basecolor"] = lib.float_to_u8(lib.linear_to_srgb_np(base))
    geo_ao = fill_gutters(raw["ao"][..., :3], raw["ao"][..., 3] > 0.5)[..., 0]
    orm = fill_gutters(raw["orm"][..., :3], mask)
    orm[..., 0] = np.clip(orm[..., 0] * (0.5 + 0.5 * np.clip(geo_ao, 0.0, 1.0)), 0.0, 1.0)
    # Per-texel material id (nearest-filled into gutters) keeps every ORM channel inside its art-bible range after AO/rune darkening.
    keys = list(built.mat_infos)
    ids = np.clip(np.rint(fill_gutters(raw["id"][..., :3], mask)[..., 0] * 16.0) - 1, 0, len(keys) - 1).astype(int)
    for ch, attr in ((0, "ao_range"), (1, "roughness_range"), (2, "metallic_range")):
        bounds = np.array([getattr(lib.MATERIAL_SPECS[lib.resolve_material_id(built.spec.materials[k].lib_id)], attr) for k in keys])
        inset = np.minimum(6.0 / 255.0, (bounds[:, 1] - bounds[:, 0]) * 0.25)
        lo = bounds[:, 0] + np.where(bounds[:, 0] > 0.0, inset, 0.0)
        hi = bounds[:, 1] - np.where(bounds[:, 1] < 1.0, inset, 0.0)
        orm[..., ch] = np.clip(orm[..., ch], lo[ids], hi[ids])
    maps["orm"] = lib.float_to_u8(orm)
    built.stats["material_ids"] = ids
    nrm = fill_gutters(raw["normal"][..., :3] * 2.0 - 1.0, mask)
    nrm = _binomial(nrm)
    nrm[..., 2] = np.maximum(nrm[..., 2], 0.35)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
    maps["normal"] = lib.float_to_u8(nrm * 0.5 + 0.5)
    if "emis" in raw:
        emis = fill_gutters(raw["emis"][..., :3], mask)
        maps["emissive"] = lib.float_to_u8(lib.linear_to_srgb_np(emis))
    built.stats["coverage_mask"] = mask
    return maps


# ---------------------------------------------------------------------------
# Textures: PNG + KTX2 + decoded verification
# ---------------------------------------------------------------------------


def write_textures(built: BuiltAsset, maps: dict[str, np.ndarray], out_dir: Path) -> list[dict[str, Any]]:
    from encode_ktx2 import encode_ktx2  # type: ignore[import-not-found]
    from ktx2 import DEFAULT_KTX, checked_ktx, decode_ktx2, validate_texture  # type: ignore[import-not-found]

    ktx = checked_ktx(DEFAULT_KTX)
    tex_dir = out_dir / "textures"
    tex_dir.mkdir(parents=True, exist_ok=True)
    aid = built.spec.asset_id
    mask = built.stats.pop("coverage_mask")
    interior = mask.copy()
    for _ in range(6):
        interior = interior & np.roll(interior, 1, 0) & np.roll(interior, -1, 0) & np.roll(interior, 1, 1) & np.roll(interior, -1, 1)
    built.stats["interior_mask"] = interior
    candidates = np.argwhere(interior)
    order = candidates[np.linspace(0, len(candidates) - 1, 64).astype(int)] if len(candidates) else candidates
    records: list[dict[str, Any]] = []
    for role in ("basecolor", "normal", "orm", "emissive"):
        if role not in maps:
            continue
        stem = f"{aid}_{ROLE_SUFFIX[role]}"
        png_path = tex_dir / f"{stem}.png"
        ktx_path = tex_dir / f"{stem}.ktx2"
        for p in (png_path, ktx_path):
            if p.exists():
                p.unlink()
        repairs = 0
        while True:
            lib.write_png_rgb(png_path, maps[role])
            result = encode_ktx2(png_path, ktx_path, role=role)
            data = ktx_path.read_bytes()
            pixels = np.frombuffer(decode_ktx2(ktx, data), dtype=np.uint8).reshape((TEX_SIZE, TEX_SIZE, 4))
            if role != "normal":
                break
            bad = bad_normal_blocks(pixels)
            if not bad.any():
                break
            if repairs >= 6:
                raise ValueError(f"{aid}: normal map still has {int(bad.sum())} non-unit decoded texels after repairs")
            nrm = maps[role].astype(np.float32) / 255.0 * 2.0 - 1.0
            smooth = _binomial(_binomial(nrm))
            nrm[bad] = smooth[bad]
            maps[role] = _unit_rgb(nrm)
            repairs += 1
            png_path.unlink()
            ktx_path.unlink()
        if role == "normal":
            built.stats["normal_block_repairs"] = repairs
        if role in ("orm", "basecolor"):
            measure_conformance(built, role, pixels, maps[role])
        samples = []
        for y, x in order:
            src = maps[role][y, x].astype(int)
            dec = pixels[y, x, :3].astype(int)
            if int(np.abs(src - dec).max()) <= 8:
                samples.append({"x": int(x), "y": int(y), "rgb": [int(v) for v in src], "tolerance": 16})
            if len(samples) == 5:
                break
        record = {
            "file": f"textures/{stem}.ktx2",
            "role": role,
            "width": result["width"],
            "height": result["height"],
            "sha256": result["sha256"],
            "samples": samples,
        }
        validate_texture(data, record, lambda raw: decode_ktx2(ktx, raw))
        err = np.abs(pixels[..., :3].astype(int) - maps[role].astype(int))
        built.stats.setdefault("ktx2_decode_error", {})[role] = {
            "mean": round(float(err.mean()), 3),
            "p99": int(np.percentile(err.max(axis=-1), 99)),
        }
        built.stats.setdefault("png_sha256", {})[role] = hashlib.sha256(png_path.read_bytes()).hexdigest()
        records.append(record)
    return records


def measure_conformance(built: BuiltAsset, role: str, pixels: np.ndarray, source: np.ndarray) -> None:
    """Decoded per-material ORM ranges vs the art-bible table and mean baseColor L* on island interiors."""
    ids = built.stats["material_ids"]
    mask = built.stats["interior_mask"]
    report = built.stats.setdefault("pbr_conformance", {})
    for k, key in enumerate(built.mat_infos):
        sel = mask & (ids == k)
        if sel.sum() < 16:
            continue
        lib_id = lib.resolve_material_id(built.spec.materials[key].lib_id)
        entry = report.setdefault(key, {"library_material": lib_id, "interior_texels": int(sel.sum())})
        if role == "orm":
            spec = lib.MATERIAL_SPECS[lib_id]
            src = source[sel].astype(np.float32) / 255.0
            px = pixels[sel][:, :3].astype(np.float32) / 255.0
            for ch, name, (lo, hi) in ((0, "ao", spec.ao_range), (1, "roughness", spec.roughness_range), (2, "metallic", spec.metallic_range)):
                smin, smax = float(src[:, ch].min()), float(src[:, ch].max())
                if smin < lo - 0.5 / 255 or smax > hi + 0.5 / 255:
                    raise ValueError(f"{built.spec.asset_id}/{key}: source ORM {name} [{smin:.3f}, {smax:.3f}] outside art-bible [{lo}, {hi}]")
                dec = px[:, ch]
                outliers = int(((dec < lo - 1 / 255) | (dec > hi + 1 / 255)).sum())
                entry[name] = {
                    "art_bible": [lo, hi],
                    "source_png": [round(smin, 3), round(smax, 3)],
                    "decoded_ktx2": [round(float(dec.min()), 3), round(float(dec.max()), 3)],
                    "decoded_uastc_outlier_texels": outliers,
                    "within_codec_tolerance": bool(dec.min() >= lo - 10 / 255 and dec.max() <= hi + 10 / 255),
                }
        else:
            rgb = pixels[sel][:, :3].astype(np.uint8)[None]
            entry["mean_basecolor_lstar"] = round(float(lib.compute_mean_lightness_lstar(rgb)), 2)


def check_atlas_orientation(built: BuiltAsset) -> None:
    """Sample the top-left material-id map at each part's face-centroid UVs (v flipped as glTF does).

    Every sample must land on the part's own material id, proving the bake -> PNG -> glTF V chain.
    """
    ids = built.stats["material_ids"]
    keys = list(built.mat_infos)
    checked = 0
    for part, low in zip(built.spec.parts, built.lows, strict=True):
        want = keys.index(part.material)
        data = low.data.uv_layers["atlas"].data
        hits = total = 0
        for poly in low.data.polygons:
            u = sum(data[i].uv.x for i in poly.loop_indices) / 3.0
            v = sum(data[i].uv.y for i in poly.loop_indices) / 3.0
            x = min(TEX_SIZE - 1, int(u * TEX_SIZE))
            y = min(TEX_SIZE - 1, int((1.0 - v) * TEX_SIZE))
            total += 1
            hits += int(ids[y, x] == want)
        if hits < 0.97 * total:
            raise ValueError(f"{built.spec.asset_id}/{part.name}: only {hits}/{total} face centroids sample their own material id")
        checked += total
    built.stats["orientation_checked_faces"] = checked


# ---------------------------------------------------------------------------
# Export assembly + GLB KTX2 binding
# ---------------------------------------------------------------------------


def _join_meshes(objs: list[bpy.types.Object], name: str, offset: Vector) -> bpy.types.Mesh:
    bm = bmesh.new()
    for obj in objs:
        bm.from_mesh(obj.data)
    if offset.length > 0.0:
        bmesh.ops.translate(bm, vec=-offset, verts=list(bm.verts))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def assemble_export(built: BuiltAsset) -> bpy.types.Object:
    spec = built.spec
    aid = spec.asset_id
    coll = built.coll_export
    root = bpy.data.objects.new(aid, None)
    coll.objects.link(root)
    static = [lo for p, lo in zip(spec.parts, built.lows, strict=True) if p.pivot is None]
    mesh = _join_meshes(static, f"{aid}_mesh", Vector())
    mesh.materials.append(built.bake_mat)
    mesh_obj = bpy.data.objects.new(f"{aid}_mesh", mesh)
    coll.objects.link(mesh_obj)
    mesh_obj.parent = root
    for name, pos in spec.sockets.items():
        empty = bpy.data.objects.new(name, None)
        empty.empty_display_size = 0.01
        empty.location = to_blender(pos)
        empty["socket"] = True
        coll.objects.link(empty)
        empty.parent = root
    for pivot_name, pos in spec.pivots.items():
        pivot = bpy.data.objects.new(pivot_name, None)
        pivot.empty_display_size = 0.01
        pivot.location = to_blender(pos)
        pivot["socket"] = True
        pivot.rotation_mode = "XYZ"
        coll.objects.link(pivot)
        pivot.parent = root
        parts = [lo for p, lo in zip(spec.parts, built.lows, strict=True) if p.pivot == pivot_name]
        pmesh = _join_meshes(parts, f"{pivot_name}_mesh", to_blender(pos))
        pmesh.materials.append(built.bake_mat)
        pobj = bpy.data.objects.new(f"{pivot_name}_mesh", pmesh)
        coll.objects.link(pobj)
        pobj.parent = pivot
    if aid == "handgun":
        _handgun_animations(coll)
    built.root = root
    return root


def _clip(obj: bpy.types.Object, clip_name: str, keys: list[tuple[int, int, float]]) -> None:
    obj.animation_data_create()
    action = bpy.data.actions.new(clip_name)
    obj.animation_data.action = action
    for frame, axis, value in keys:
        obj.rotation_euler[axis] = value
        obj.keyframe_insert("rotation_euler", index=axis, frame=frame)
    track = obj.animation_data.nla_tracks.new()
    track.name = clip_name
    track.strips.new(clip_name, 0, action)
    obj.animation_data.action = None
    obj.rotation_euler = (0.0, 0.0, 0.0)


def _handgun_animations(coll: bpy.types.Collection) -> None:
    hammer = coll.objects["hammer"]
    cylinder = coll.objects["cylinder"]
    # 30 fps: hammer cocks back 0.55 rad over 0.1 s then snaps forward at 0.133 s.
    _clip(hammer, "hammer_fire", [(0, 0, 0.0), (3, 0, -0.55), (4, 0, 0.0), (6, 0, 0.0)])
    # glTF +Z (Blender -Y) is the cylinder axis; advance one chamber (60 degrees) over 0.2 s.
    _clip(cylinder, "cylinder_advance", [(0, 1, 0.0), (6, 1, -math.pi / 3.0)])
    bpy.context.scene.frame_set(0)


def export_glb(built: BuiltAsset, glb_path: Path) -> None:
    isolate([built.coll_export])
    bpy.ops.object.select_all(action="DESELECT")
    for obj in built.coll_export.objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = built.root
    bpy.context.scene.frame_set(0)
    has_anim = bool(built.spec.pivots)
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        use_selection=True,
        use_active_scene=True,
        export_extras=True,
        export_tangents=True,
        export_normals=True,
        export_texcoords=True,
        export_image_format="NONE",
        export_vertex_color="NONE",
        export_animations=has_anim,
        export_animation_mode="NLA_TRACKS",
        export_apply=False,
    )


def _read_glb(data: bytes) -> tuple[dict[str, Any], bytes]:
    json_len = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20 : 20 + json_len])
    bin_len = struct.unpack_from("<I", data, 20 + json_len)[0]
    return doc, data[28 + json_len : 28 + json_len + bin_len]


def bind_ktx2(glb_path: Path, aid: str, tex_records: list[dict[str, Any]], expected_nodes: list[str]) -> dict[str, Any]:
    doc, bin_chunk = _read_glb(glb_path.read_bytes())
    roles = {r["role"]: r["file"] for r in tex_records}
    order = [role for role in ("basecolor", "normal", "orm", "emissive") if role in roles]
    doc["images"] = [{"uri": roles[role], "mimeType": "image/ktx2"} for role in order]
    doc["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}]
    doc["textures"] = [{"sampler": 0, "extensions": {"KHR_texture_basisu": {"source": i}}} for i in range(len(order))]
    idx = {role: i for i, role in enumerate(order)}
    material: dict[str, Any] = {
        "name": f"{aid}_mat",
        "pbrMetallicRoughness": {
            "baseColorTexture": {"index": idx["basecolor"]},
            "metallicRoughnessTexture": {"index": idx["orm"]},
            "metallicFactor": 1.0,
            "roughnessFactor": 1.0,
        },
        "normalTexture": {"index": idx["normal"]},
        "occlusionTexture": {"index": idx["orm"]},
    }
    if "emissive" in idx:
        material["emissiveTexture"] = {"index": idx["emissive"]}
        material["emissiveFactor"] = [1.0, 1.0, 1.0]
    doc["materials"] = [material]
    node_names = {n.get("name") for n in doc["nodes"]}
    missing = [n for n in expected_nodes if n not in node_names]
    if missing:
        raise ValueError(f"{aid}: exported GLB is missing exact node names {missing}; found {sorted(node_names)}")
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            if "TANGENT" not in prim["attributes"]:
                raise ValueError(f"{aid}: primitive in {mesh.get('name')} exported without TANGENT")
            prim["material"] = 0
    for key in ("extensionsUsed", "extensionsRequired"):
        used = [e for e in doc.get(key, []) if not e.startswith("KHR_materials_")]
        if "KHR_texture_basisu" not in used:
            used.append("KHR_texture_basisu")
        doc[key] = sorted(used)
    payload = json.dumps(doc, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(payload) + 8 + len(bin_chunk))
    out += struct.pack("<I4s", len(payload), b"JSON") + payload
    out += struct.pack("<I4s", len(bin_chunk), b"BIN\0") + bin_chunk
    glb_path.write_bytes(out)
    return doc


# ---------------------------------------------------------------------------
# Review renders (EEVEE): fixed high-vs-low sheet per asset + first-person grip sheet
# ---------------------------------------------------------------------------


def set_low_preview_material(built: BuiltAsset, out_dir: Path) -> None:
    aid = built.spec.asset_id
    mat = built.bake_mat
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    uvmap = nt.nodes.new("ShaderNodeUVMap")
    uvmap.uv_map = "atlas"

    def image_node(role: str, colorspace: str) -> Any | None:
        path = out_dir / "textures" / f"{aid}_{ROLE_SUFFIX[role]}.png"
        if not path.exists():
            return None
        img = bpy.data.images.load(str(path), check_existing=True)
        img.colorspace_settings.name = colorspace
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.extension = "EXTEND"
        nt.links.new(uvmap.outputs["UV"], node.inputs["Vector"])
        return node

    base = image_node("basecolor", "sRGB")
    nt.links.new(base.outputs["Color"], bsdf.inputs["Base Color"])
    orm = image_node("orm", "Non-Color")
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nrm = image_node("normal", "Non-Color")
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.uv_map = "atlas"
    nt.links.new(nrm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    emis = image_node("emissive", "sRGB")
    if emis is not None:
        nt.links.new(emis.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0


def _studio(scene: bpy.types.Scene) -> list[bpy.types.Object]:
    world = bpy.data.worlds.get("TW_WPN_StudioWorld") or bpy.data.worlds.new("TW_WPN_StudioWorld")
    scene.world = world
    wnt = world.node_tree
    wnt.nodes.clear()
    bg = wnt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.20, 0.21, 0.24, 1.0)
    bg.inputs["Strength"].default_value = 0.85
    wout = wnt.nodes.new("ShaderNodeOutputWorld")
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])
    objs = []
    for name, loc, rot, energy, size in (
        ("Key", (0.6, -0.8, 0.9), (math.radians(50), 0.0, math.radians(35)), 60.0, 0.6),
        ("Fill", (-0.9, -0.5, 0.4), (math.radians(70), 0.0, math.radians(-60)), 18.0, 0.8),
        ("Rim", (0.0, 0.9, 0.7), (math.radians(-55), 0.0, math.radians(180)), 30.0, 0.5),
    ):
        light = bpy.data.lights.new(f"TW_WPN_{name}", type="AREA")
        light.energy = energy
        light.size = size
        obj = bpy.data.objects.new(f"TW_WPN_{name}", light)
        obj.location = loc
        obj.rotation_euler = rot
        scene.collection.objects.link(obj)
        objs.append(obj)
    return objs


def _bounds(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    pts = [o.matrix_world @ Vector(c) for o in objs if o.type == "MESH" for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def _render(scene: bpy.types.Scene, path: Path, width: int, height: int) -> np.ndarray:
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 48
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.use_stamp_date = False
    scene.render.use_stamp_render_time = False
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(str(path), check_existing=False)
    buf = np.empty(width * height * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    path.unlink()
    return lib.float_to_u8(buf.reshape((height, width, 4))[::-1, :, :3])


def _camera(scene: bpy.types.Scene, target: Vector, direction: Vector, distance: float, lens: float) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new("TW_WPN_Cam")
    cam_data.lens = lens
    cam_data.clip_start = 0.005
    cam = bpy.data.objects.new("TW_WPN_Cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = target + direction.normalized() * distance
    cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    return cam


def _remove(objs: list[bpy.types.Object]) -> None:
    for obj in objs:
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if isinstance(data, bpy.types.Camera):
            bpy.data.cameras.remove(data)
        elif isinstance(data, bpy.types.Light):
            bpy.data.lights.remove(data)


def _fit_ortho_camera(
    scene: bpy.types.Scene, objs: list[bpy.types.Object], view_gltf: Vec3, width: int, height: int, pad: float = 1.12
) -> bpy.types.Object:
    """Orthographic camera along `view_gltf` whose frame fits every evaluated vertex of `objs`."""
    d = to_blender(view_gltf).normalized()
    rot = (-d).to_track_quat("-Z", "Y")
    right, up = rot @ Vector((1.0, 0.0, 0.0)), rot @ Vector((0.0, 1.0, 0.0))
    pts = [o.matrix_world @ v.co for o in objs if o.type == "MESH" for v in o.data.vertices]
    xs, ys, zs = [p.dot(right) for p in pts], [p.dot(up) for p in pts], [p.dot(d) for p in pts]
    cx, cy = 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys))
    span_x, span_y = (max(xs) - min(xs)) * pad, (max(ys) - min(ys)) * pad
    cam_data = bpy.data.cameras.new("TW_WPN_Cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = max(span_x, span_y * width / height)
    cam_data.clip_start = 0.001
    cam_data.clip_end = 10.0
    cam = bpy.data.objects.new("TW_WPN_Cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = right * cx + up * cy + d * (max(zs) + 1.0)
    cam.rotation_euler = rot.to_euler()
    scene.camera = cam
    return cam


def render_high_vs_low(built: BuiltAsset, out_dir: Path) -> Path:
    spec = built.spec
    scene = bpy.context.scene
    isolate([built.coll_high, built.coll_export])
    bpy.context.view_layer.update()
    lo_b, hi_b = _bounds(built.highs)
    size_gltf_y, size_gltf_z = hi_b.z - lo_b.z, hi_b.y - lo_b.y
    # Lay high above / beside low along whichever glTF axis (Y or Z) the asset is thinner in.
    if size_gltf_y <= size_gltf_z:
        shift = to_blender((0.0, size_gltf_y * 0.75 + 0.008, 0.0))
    else:
        shift = to_blender((0.0, 0.0, -(size_gltf_z * 0.75 + 0.008)))
    for h in built.highs:
        h.location += shift
    built.root.location -= shift
    bpy.context.view_layer.update()
    meshes = built.highs + [o for o in built.coll_export.all_objects if o.type == "MESH"]
    lights = _studio(scene)
    cam = _fit_ortho_camera(scene, meshes, (1.0, 0.32, 0.38), 1600, 1000)
    rgb = _render(scene, out_dir / "renders" / f"_{spec.asset_id}_tmp.png", 1600, 1000)
    _remove([cam, *lights])
    for h in built.highs:
        h.location -= shift
    built.root.location += shift
    bpy.context.view_layer.update()

    banner = 64
    canvas = np.full((rgb.shape[0] + banner * 2, rgb.shape[1], 3), (20, 22, 27), dtype=np.uint8)
    canvas[banner : banner + rgb.shape[0]] = rgb
    stats = built.stats
    lib.draw_text(canvas, f"TABLE WAR XR - {spec.title} - HIGH VS LOW (EEVEE ORTHO, SAME CAMERA)", 24, 20, (242, 230, 200), scale=3)
    lib.draw_text(
        canvas,
        f"UPPER/LEFT: HIGH {stats['high_triangles']} TRIS (PROCEDURAL CYCLES SOURCE)  |  LOWER/RIGHT: LOW {stats['low_triangles']} TRIS (BAKED 1024 PX KTX2 SET)",
        24,
        banner + rgb.shape[0] + 22,
        (206, 214, 226),
        scale=2,
    )
    path = out_dir / "renders" / f"{spec.asset_id}_high_vs_low.png"
    lib.write_png_rgb(path, canvas)
    return path


def _capsule_chain(g: PartBuilder, pts: list[Vec3], r: float) -> None:
    path = [Vector(p) for p in pts]
    start = path[0] - (path[1] - path[0]).normalized() * r * 0.8
    end = path[-1] + (path[-1] - path[-2]).normalized() * r * 0.8
    full = [start] + path + [end]
    radii = [(0.0, 0.0)] + [(r, r)] * len(path) + [(0.0, 0.0)]
    sweep(g, [tuple(p) for p in full], radii, 16, tile=0.2)


def _ellipsoid(g: PartBuilder, c: Vec3, axis: Vec3, length: float, r: float, squash: float = 1.0) -> None:
    a = Vector(axis).normalized()
    prof = [(-length * 0.5, 0.0)] + [(length * 0.5 * math.cos(math.pi * (1 - t)), r * math.sin(math.pi * t)) for t in np.linspace(0.08, 0.92, 9)] + [(length * 0.5, 0.0)]
    lathe(g, c, tuple(a), [(float(t), float(rr)) for t, rr in prof], 20, tile=0.2, squash=squash)


def build_hand(kind: str) -> bpy.types.Object:
    g = PartBuilder(False)
    if kind == "spear":
        for i, z in enumerate((-0.027, -0.009, 0.009, 0.027)):
            arc = [(0.0182 * math.sin(a), 0.0182 * math.cos(a), z) for a in np.linspace(math.radians(70), math.radians(330), 9)]
            _capsule_chain(g, arc, 0.0082 - 0.0006 * abs(i - 1.5))
        _ellipsoid(g, (0.024, 0.006, 0.0), (0, 0, 1), 0.085, 0.020, squash=0.75)
        _capsule_chain(g, [(0.020, 0.018, -0.030), (0.006, 0.020, -0.012), (-0.008, 0.016, 0.002)], 0.0085)
        _capsule_chain(g, [(0.034, 0.0, -0.035), (0.05, -0.01, -0.09), (0.06, -0.02, -0.15)], 0.024)
    elif kind == "bow":
        _ellipsoid(g, (0.0, -0.002, -0.058), (0, 1, 0), 0.08, 0.024, squash=0.6)
        _capsule_chain(g, [(0.0, 0.028, -0.052), (0.0, 0.047, -0.030), (0.0, 0.057, -0.012), (0.0, 0.0605, 0.0)], 0.0072)
        _capsule_chain(g, [(0.006, -0.026, -0.060), (0.004, -0.044, -0.036), (0.001, -0.056, -0.014), (0.0, -0.0605, 0.0)], 0.0085)
        for j, y in enumerate((0.012, -0.002, -0.015)):
            _capsule_chain(g, [(0.0, y + 0.012, -0.050), (-0.006, y + 0.018, -0.032), (-0.014, y + 0.012, -0.040)], 0.0075 - 0.0005 * j)
        _capsule_chain(g, [(0.0, -0.004, -0.085), (0.01, -0.02, -0.14), (0.02, -0.03, -0.2)], 0.024)
    else:
        gz, gy = -0.140, -0.050
        _ellipsoid(g, (0.012, gy + 0.002, gz - 0.016), (0, -0.97, -0.24), 0.08, 0.022, squash=0.7)
        for i, y in enumerate((-0.040, -0.056, -0.072)):
            arc = [(0.016 * math.sin(a), y + 0.004 * math.cos(a), gz + 0.012 - 0.024 * (0.5 - 0.5 * math.cos(a))) for a in np.linspace(math.radians(40), math.radians(310), 8)]
            arc = [(x, yy, z - 0.004 * i) for x, yy, z in arc]
            _capsule_chain(g, arc, 0.0074 - 0.0004 * i)
        _capsule_chain(g, [(0.012, -0.012, -0.135), (0.009, -0.018, -0.115), (0.004, -0.024, -0.101)], 0.0072)
        _capsule_chain(g, [(-0.012, 0.002, -0.150), (-0.013, 0.004, -0.120), (-0.012, 0.004, -0.100)], 0.0082)
        _capsule_chain(g, [(0.0, gy - 0.02, gz - 0.04), (0.01, gy - 0.05, gz - 0.09), (0.02, gy - 0.08, gz - 0.15)], 0.024)
    mesh = finish_mesh(g, f"TW_WPN_hand_{kind}", 80.0)
    mat = bpy.data.materials.get("TW_WPN_HandProxy") or bpy.data.materials.new("TW_WPN_HandProxy")
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = lib.srgb_hex_to_linear("#8f6f5a")
    bsdf.inputs["Roughness"].default_value = 0.7
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def render_first_person(built: dict[str, BuiltAsset], out_dir: Path) -> Path:
    scene = bpy.context.scene
    panels = []
    arrow_root = built["arrow"].root
    views = {
        "spear": (Vector((0.0, 0.0, 0.10)), Vector((-0.30, -0.80, 0.42)), 0.62, 35.0, "SPEAR - GRIP SOCKET IN FIST"),
        "bow": (Vector((0.0, 0.0, 0.03)), Vector((-0.45, -0.85, 0.55)), 0.30, 35.0, "BOW - THUMB/INDEX SOCKETS + NOCKED ARROW"),
        "handgun": (Vector((0.0, -0.03, -0.08)), Vector((-0.55, -0.70, 0.62)), 0.32, 35.0, "REVOLVER - GRIP SOCKET, INDEX ON TRIGGER"),
    }
    for kind, (target_gltf, view_gltf, dist, lens, label) in views.items():
        colls = [built[kind].coll_export] + ([built["arrow"].coll_export] if kind == "bow" else [])
        isolate(colls)
        if kind == "bow":
            arrow_root.location = (0.0, 0.0, 0.0)
        hand = build_hand(kind)
        lights = _studio(scene)
        cam = _camera(scene, to_blender(target_gltf), to_blender(view_gltf), dist, lens)
        rgb = _render(scene, out_dir / "renders" / f"_fp_{kind}_tmp.png", 960, 760)
        _remove([cam, *lights, hand])
        canvas = rgb.copy()
        lib.draw_text(canvas, label, 18, 18, (242, 230, 200), scale=2)
        panels.append(canvas)
    sheet = np.concatenate(panels, axis=1)
    banner = 64
    out = np.full((sheet.shape[0] + banner, sheet.shape[1], 3), (20, 22, 27), dtype=np.uint8)
    out[banner:] = sheet
    lib.draw_text(out, "TABLE WAR XR - FIRST-PERSON GRIP CHECK (LOW-POLY RUNTIME GLB GEOMETRY + HAND PROXY)", 24, 20, (242, 230, 200), scale=3)
    path = out_dir / "renders" / "first_person_grips.png"
    lib.write_png_rgb(path, out)
    return path


# ---------------------------------------------------------------------------
# Sources, manifest, provenance
# ---------------------------------------------------------------------------


def save_blends(built: BuiltAsset, out_dir: Path, rune_img: bpy.types.Image) -> dict[str, dict[str, Any]]:
    blend_dir = out_dir / "blend"
    blend_dir.mkdir(parents=True, exist_ok=True)
    result = {}
    for tier, coll, extra in (
        ("high", built.coll_high, [rune_img] if any(p.rune for p in built.spec.parts) else []),
        ("low", built.coll_export, []),
    ):
        path = blend_dir / f"{built.spec.asset_id}_{tier}.blend"
        if path.exists():
            path.unlink()
        coll.use_fake_user = True
        datablocks = {coll, *coll.all_objects, *extra}
        bpy.data.libraries.write(str(path), datablocks, path_remap="RELATIVE_ALL", compress=True, fake_user=True)
        data = path.read_bytes()
        result[tier] = {"file": f"blend/{path.name}", "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    return result


def manifest_record(built: BuiltAsset, glb_path: Path, tex_records: list[dict[str, Any]]) -> dict[str, Any]:
    spec = built.spec
    sockets: dict[str, Any] = {}
    for name, pos in {**spec.sockets, **spec.pivots}.items():
        sockets[name] = {"parent": spec.asset_id, "position": [round(v, 6) for v in pos], "tolerance": 0.0005}
    record: dict[str, Any] = {
        "id": spec.asset_id,
        "lod": 0,
        "file": glb_path.name,
        "sha256": hashlib.sha256(glb_path.read_bytes()).hexdigest(),
        "asset_class": spec.asset_id,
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
    if spec.pivots:
        record["animations"] = ["cylinder_advance", "hammer_fire"]
    return record


def biome_format(paths: list[Path]) -> None:
    biome = REPO_ROOT / "node_modules" / ".bin" / "biome"
    if not biome.exists() or not all(p.resolve().is_relative_to(REPO_ROOT) for p in paths):
        print("[warn] Biome formatting skipped (binary missing or output outside the repo)")
        return
    subprocess.run([str(biome), "format", "--write", *map(str, paths)], cwd=REPO_ROOT, check=True, capture_output=True)


def parse_args(argv: list[str]) -> argparse.Namespace:
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(description="Generate Table War XR P3-T6 weapon assets.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--assets", nargs="+", default=list(ASSET_ORDER), choices=ASSET_ORDER)
    parser.add_argument("--skip-renders", action="store_true")
    return parser.parse_args(argv)


def finalize_blend_scenes(prov_assets: dict[str, Any], out_dir: Path) -> None:
    """Re-save each partial-write blend with its collection linked into a scene (libraries.write cannot
    include a Scene in Blender 5.2.2). Resets bpy state, so it must run after every export and render."""
    for record in prov_assets.values():
        for info in record["sources"].values():
            path = out_dir / info["file"]
            bpy.ops.wm.read_factory_settings(use_empty=True)
            with bpy.data.libraries.load(str(path), link=False) as (src, dst):
                dst.collections = list(src.collections)
            for coll in dst.collections:
                coll.use_fake_user = False
                bpy.context.scene.collection.children.link(coll)
            tmp = path.with_name(f"_{path.name}")
            bpy.ops.wm.save_as_mainfile(filepath=str(tmp), compress=True, relative_remap=True)
            bpy.ops.wm.read_factory_settings(use_empty=True)
            tmp.replace(path)
            data = path.read_bytes()
            info["bytes"] = len(data)
            info["sha256"] = hashlib.sha256(data).hexdigest()
            for backup in path.parent.glob("*.blend1"):
                backup.unlink()


def main() -> None:
    args = parse_args(sys.argv)
    out_dir: Path = args.output.resolve()
    (out_dir / "renders").mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.render.fps = 30
    rune_img = build_rune_image()

    from ktx2 import VERSION as KTX_VERSION  # type: ignore[import-not-found]
    from validate_glbs import verify_manifest  # type: ignore[import-not-found]

    manifest_path = out_dir / "manifest.json"
    provenance_path = out_dir / "provenance.json"
    old_manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"version": 1, "models": [], "textures": []}
    old_prov = json.loads(provenance_path.read_text()) if provenance_path.exists() else {}
    models = {m["id"]: m for m in old_manifest.get("models", [])}
    textures = {t["file"]: t for t in old_manifest.get("textures", [])}
    prov_assets: dict[str, Any] = dict(old_prov.get("assets", {}))

    built_all: dict[str, BuiltAsset] = {}
    for aid in args.assets:
        spec = ASSETS[aid]
        t0 = time.perf_counter()
        built = build_asset(spec, rune_img)
        pack_atlas(built)
        maps = bake_asset(built)
        check_atlas_orientation(built)
        textures = {k: v for k, v in textures.items() if not k.startswith(f"textures/{aid}_")}
        tex_records = write_textures(built, maps, out_dir)
        for rec in tex_records:
            textures[rec["file"]] = rec
        set_low_preview_material(built, out_dir)
        assemble_export(built)
        glb_path = out_dir / f"{aid}.glb"
        export_glb(built, glb_path)
        doc = bind_ktx2(glb_path, aid, tex_records, [aid, *spec.sockets, *spec.pivots])
        models[aid] = manifest_record(built, glb_path, tex_records)
        blends = save_blends(built, out_dir, rune_img)
        render = None if args.skip_renders else render_high_vs_low(built, out_dir)
        built_all[aid] = built
        # Free exact socket names (e.g. gripSocket, tipSocket) for the next asset in this session.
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
            "bake_cage_extrusion_m": spec.cage,
            "bake_max_ray_m": spec.max_ray,
            "ao_distance_m": spec.ao_distance,
            "ktx2_decode_error": built.stats["ktx2_decode_error"],
            "normal_block_repairs": built.stats["normal_block_repairs"],
            "orientation_checked_faces": built.stats["orientation_checked_faces"],
            "pbr_conformance": built.stats["pbr_conformance"],
            "png_sha256": built.stats["png_sha256"],
            "glb_nodes": [n.get("name") for n in doc["nodes"]],
            "glb_animations": [a["name"] for a in doc.get("animations", [])],
            "sources": blends,
            "render": None if render is None else f"renders/{render.name}",
            "total_seconds": round(time.perf_counter() - t0, 1),
        }
        print(f"[{aid}] done in {prov_assets[aid]['total_seconds']}s")

    fp_render = None
    if not args.skip_renders and all(k in built_all for k in ("spear", "bow", "arrow", "handgun")):
        fp_render = f"renders/{render_first_person(built_all, out_dir).name}"

    finalize_blend_scenes({a: prov_assets[a] for a in args.assets}, out_dir)

    manifest = {
        "version": 1,
        "models": [models[a] for a in ASSET_ORDER if a in models],
        "textures": [textures[k] for k in sorted(textures, key=lambda f: (ASSET_ORDER.index(f.split("/")[1].split("_")[0]), f))],
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    provenance = {
        "schemaVersion": 1,
        "generator": "blender/gen_weapons.py",
        "materialLibrary": "blender/materials.py",
        "blenderVersion": bpy.app.version_string,
        "ktxVersion": KTX_VERSION,
        "textureSize": TEX_SIZE,
        "atlasMarginPx": ATLAS_MARGIN_PX,
        "coordinateFrame": "glTF +Y up, +Z forward, meters; sockets are exported node positions",
        "runtimeNotes": {
            "bow": "Modeled at a nominal 0.12 m thumb-index span; scale local Y by measured span / 0.12. The bowstring stays the dynamic runtime line.",
            "handgun": (
                "hammer and cylinder are pivot nodes with child meshes; clips hammer_fire (cock back about -X then snap to rest) "
                "and cylinder_advance (0 -> +60 deg about +Z) at 30 fps. The rune band is not 6-fold symmetric, so the runtime "
                "must accumulate cylinder rotation per shot instead of replaying the clip from rest."
            ),
            "textures": "GLBs reference sibling KTX2 maps through required KHR_texture_basisu (no PNG fallback).",
        },
        "firstPersonRender": fp_render or old_prov.get("firstPersonRender"),
        "assets": {a: prov_assets[a] for a in ASSET_ORDER if a in prov_assets},
    }
    provenance_path.write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    models_n, tex_n = verify_manifest(manifest_path, None)
    biome_format([manifest_path, provenance_path])
    print(f"[done] manifest verified (headers): {models_n} GLBs, {tex_n} KTX2 textures")


if __name__ == "__main__":
    main()
