"""Deterministic Blender 5.2.2 LTS generator for Table War XR Phase 6 defenses (P6-T4).

Builds all five Phase 6 expansion defense families at the exact `0.22 m` segment pitch
and dimensions locked in `src/content/defenses.ts`:

1. `chain_link` (3 states: `chain_link_intact`, `chain_link_torn_mesh`,
   `chain_link_collapsed_breach`) — forged-iron posts, rails, and clean alpha-cutout
   (`alphaMode: "MASK"`, `alphaCutoff: 0.5`, `doubleSided: false`) single-sided wire mesh
   cards spaced 2.8 mm apart with ZERO expensive `DoubleSide` transparent overdraw on Quest 3.
2. `stone_wall` (3 states: `stone_wall_intact`, `stone_wall_cracked_masonry`,
   `stone_wall_rubble_breach`) — reinforced bevelled ashlar masonry with forged-iron
   tie-straps and merlons (`0.22 x 0.18 x 0.055 m`).
3. `spike_trap` — low-profile riveted iron/oak floor plate with 13 staggered floor spikes
   (`0.22 x 0.03 x 0.09 m`).
4. `barbed_wire` — oak X-frame stakes spanned by 3D polygonal concertina wire coils and
   barbs (`0.22 x 0.05 x 0.08 m`, zero transparent quads).
5. `ballista_turret` — stone/timber plinth with rotating `turretYaw` pivot, arcane-bronze
   torsion bow arms (violet rune emissive), bolt rail, winch, and `muzzleSocket`
   (`<= 0.22 x 0.14 x 0.18 m`).

Uses two compact 1024 px Cycles-baked trim atlases built from `blender/materials.py`:
- `chain_link_trim_{baseColor,normal,orm}.{png,ktx2}` (RGBA cutout atlas for `chain_link`)
- `p6_defense_trim_{baseColor,normal,orm,emissive}.{png,ktx2}` (opaque + arcane emissive atlas)

Headless CLI invocation (never attach to a live Blender session):

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_p6_defenses.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Vector

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

import gen_defenses as gd  # noqa: E402
import materials as twm  # noqa: E402

REPO_ROOT = BLENDER_DIR.parent
DEFAULT_OUTPUT_DIR = REPO_ROOT / "assets-source" / "p6-defenses"
PREFIX = "TW_P6DEF_"
ATLAS_SIZE = 1024
SEGMENT_PITCH = 0.22
UV_BAND_MARGIN_PX = 6

CHAIN_LINK_MAT_NAME = "TW_P6DEF_ChainLinkMaskAtlas"
OPAQUE_DEFENSE_MAT_NAME = "TW_P6DEF_OpaqueAtlas"
ARCANE_TURRET_MAT_NAME = "TW_P6DEF_ArcaneTurretAtlas"

# Opaque P6 defense atlas bands: (material_id, row0, height_px)
OPAQUE_BANDS: dict[str, tuple[str, int, int]] = {
    "stone": ("mat_mossy_stone", 0, 256),
    "oak": ("mat_oak_timber", 256, 256),
    "iron": ("mat_forged_iron", 512, 256),
    "brass": ("mat_burnished_brass", 768, 128),
    "arcane": ("mat_arcane_bronze_runes", 896, 128),
}

# Chain-link cutout atlas bands: (material_id, row0, height_px)
CHAIN_BANDS: dict[str, tuple[str, int, int]] = {
    "wire": ("mat_forged_iron", 0, 512),
    "iron": ("mat_forged_iron", 512, 256),
    "stone": ("mat_mossy_stone", 768, 128),
    "brass": ("mat_burnished_brass", 896, 128),
}

Vec3 = gd.Vec3
End = gd.End
Member = gd.Member
MeshBuffer = gd.MeshBuffer
rect = gd.rect
ngon = gd.ngon


# ---------------------------------------------------------------------------
# Deterministic RGBA PNG writer + Band UV helpers
# ---------------------------------------------------------------------------


def write_png_rgba(path: Path, rgba_u8: np.ndarray) -> bytes:
    """Write a deterministic 8-bit RGBA PNG (no timestamp/metadata chunks)."""
    if rgba_u8.ndim != 3 or rgba_u8.shape[2] != 4 or rgba_u8.dtype != np.uint8:
        raise ValueError(f"Expected (H, W, 4) uint8 array, got {rgba_u8.shape} {rgba_u8.dtype}")
    height, width, _ = rgba_u8.shape
    rows = np.concatenate(
        [np.zeros((height, 1), dtype=np.uint8), rgba_u8.reshape(height, width * 4)],
        axis=1,
    )
    compressed = zlib.compress(rows.tobytes(), level=9)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    data = (
        b"\x89PNG\r\n\x1a\n"
        + twm._png_chunk(b"IHDR", ihdr)
        + twm._png_chunk(b"IDAT", compressed)
        + twm._png_chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return data


def _band_uv_per_meter(bands: dict[str, tuple[str, int, int]], band: str) -> float:
    mat_id, _, size = bands[band]
    return (size / ATLAS_SIZE) / twm.MATERIAL_SPECS[mat_id].tile_size_meters


def _band_v_range(bands: dict[str, tuple[str, int, int]], band: str) -> tuple[float, float]:
    _, row0, size = bands[band]
    return 1.0 - (row0 + size) / ATLAS_SIZE, 1.0 - row0 / ATLAS_SIZE


def assign_band_uvs(buf: MeshBuffer, bands: dict[str, tuple[str, int, int]], seed: str) -> None:
    """Assign periodic band UVs while preserving any explicit wire-panel UVs already attached."""
    rng = random.Random(f"{seed}|uv")
    cache: dict[tuple[Any, ...], tuple[float, float]] = {}
    existing = list(buf.uvs)
    buf.uvs = []
    for idx, (face, meta) in enumerate(zip(buf.faces, buf.meta, strict=True)):
        if idx < len(existing) and existing[idx]:
            buf.uvs.append(existing[idx])
            continue
        pts = [buf.verts[i] for i in face]
        normal = Vector((0.0, 0.0, 0.0))
        for a, b in zip(pts, pts[1:] + pts[:1], strict=True):
            normal += Vector(
                ((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y))
            )
        if normal.length < 1e-14:
            raise ValueError(f"{seed}: zero-area face {face}")
        normal.normalize()
        frame = buf.frames[meta.member]
        ref = frame.axis if meta.kind == "side" or abs(frame.axis.dot(normal)) < 0.9 else frame.x0
        u_dir = ref - normal * ref.dot(normal)
        if u_dir.length < 1e-6:
            u_dir = frame.x0 - normal * frame.x0.dot(normal)
        u_dir.normalize()
        v_dir = normal.cross(u_dir)
        band_key = meta.band if meta.band in bands else "oak"
        lo, hi = _band_v_range(bands, band_key)
        span = hi - lo
        margin = UV_BAND_MARGIN_PX / ATLAS_SIZE
        if meta.key not in cache:
            v_center = lo + span * (0.5 + rng.uniform(-0.18, 0.18))
            cache[meta.key] = (rng.random(), v_center)
        u_off, v_center = cache[meta.key]
        k = _band_uv_per_meter(bands, band_key)
        centroid = sum(pts, Vector()) / len(pts)
        # Keep v strictly inside [lo + margin, hi - margin] even for tall masonry blocks.
        v_offsets = [(p - centroid).dot(v_dir) * k for p in pts]
        max_dv = max(abs(d) for d in v_offsets)
        avail = max(1e-4, 0.5 * (hi - lo - 2.0 * margin))
        v_scale = min(1.0, (avail * 0.92) / max_dv) if max_dv > avail * 0.92 else 1.0
        vc = min(hi - margin - avail * 0.05, max(lo + margin + avail * 0.05, v_center))
        if max_dv * v_scale > min(hi - margin - vc, vc - lo - margin):
            vc = 0.5 * (lo + hi)
        face_uv = [
            ((p - frame.origin).dot(u_dir) * k + u_off, dv * v_scale + vc)
            for p, dv in zip(pts, v_offsets, strict=True)
        ]
        buf.uvs.append(face_uv)


# ---------------------------------------------------------------------------
# Atlas Baking (Opaque P6 Atlas + Chain-Link RGBA Cutout Atlas)
# ---------------------------------------------------------------------------


def _bake_material_tile(
    scene: bpy.types.Scene, plane: bpy.types.Object, mat_id: str, size: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray | None, dict[str, list[float]]]:
    spec = twm.MATERIAL_SPECS[mat_id]
    mat = twm.build_material(mat_id, uv_scale=1.0, name_prefix=PREFIX, reuse=False)
    plane.data.materials.clear()
    plane.data.materials.append(mat)
    nt = mat.node_tree
    core = nt.nodes["TW_MaterialCore"]
    comb = nt.nodes.new("ShaderNodeCombineColor")
    comb.mode = "RGB"
    nt.links.new(core.outputs["AO"], comb.inputs["Red"])
    nt.links.new(core.outputs["Roughness"], comb.inputs["Green"])
    nt.links.new(core.outputs["Metallic"], comb.inputs["Blue"])
    base_lin = twm._bake_socket_linear_float(scene, plane, mat, core.outputs["Base Color"], size)
    orm_lin = twm._bake_socket_linear_float(scene, plane, mat, comb.outputs["Color"], size)
    height = twm._bake_socket_linear_float(scene, plane, mat, core.outputs["Height"], size)[:, :, 0]
    emis_u8: np.ndarray | None = None
    if spec.has_emissive:
        emis_lin = twm._bake_socket_linear_float(scene, plane, mat, core.outputs["Emissive"], size)
        emis_u8 = twm.float_to_u8(twm.linear_to_srgb_np(emis_lin))
    nt.nodes.remove(comb)

    base_u8 = twm.float_to_u8(twm.linear_to_srgb_np(base_lin))
    orm_u8 = twm.float_to_u8(np.clip(orm_lin, 0.0, 1.0))
    normal_u8 = twm.height_to_periodic_opengl_normal(height, spec.normal_strength)
    measured: dict[str, list[float]] = {}
    for ch, name, bounds in (
        (0, "ao", spec.ao_range),
        (1, "roughness", spec.roughness_range),
        (2, "metallic", spec.metallic_range),
    ):
        lo, hi = float(orm_u8[:, :, ch].min()) / 255.0, float(orm_u8[:, :, ch].max()) / 255.0
        if not (bounds[0] <= lo and hi <= bounds[1]):
            raise ValueError(f"{mat_id}: baked {name} [{lo:.3f}, {hi:.3f}] outside {bounds}")
        measured[name] = [round(lo, 4), round(hi, 4)]
    return base_u8, normal_u8, orm_u8, emis_u8, measured


def _synthesize_chain_link_wire_tile(
    iron_base: np.ndarray, iron_orm: np.ndarray, size: int = 512
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build a crisp periodic diamond chain-link wire cutout tile (RGBA baseColor, normal, ORM).

    Uses non-black RGB dilation into alpha=0 gaps so mipmaps stay halo-free, and valid
    unit tangent normals + art-bible iron ORM across all texels for UASTC KTX2 validation.
    """
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    u = (xs + 0.5) / size * 6.0
    v = (ys + 0.5) / size * 6.0
    # Slight chain-link zig-zag crimp along each wire strand
    d1 = np.abs(((u + v) % 1.0) - 0.5)
    d2 = np.abs(((u - v) % 1.0) - 0.5)
    dist = np.minimum(d1, d2)
    half_w = 0.092
    # Crisp cutout alpha for alphaMode=MASK (alphaCutoff=0.5) with smooth 2-texel anti-aliasing
    alpha_f = np.clip((half_w - dist) / 0.014 + 0.5, 0.0, 1.0)
    alpha_u8 = twm.float_to_u8(alpha_f)

    # Rounded wire cross-section height with knuckle highlight at diamond intersections
    strand_profile = np.sqrt(np.clip(1.0 - (dist / half_w) ** 2, 0.0, 1.0))
    knuckle = np.clip(1.0 - (np.maximum(d1, d2) / (half_w * 1.45)) ** 2, 0.0, 1.0)
    height = np.clip(strand_profile * 0.78 + knuckle * 0.22, 0.0, 1.0)

    # Tile iron texture to `size` so wire carries authentic hammered dark-iron micro-variation
    rep = size // iron_base.shape[0]
    iron_b = np.tile(iron_base, (rep, rep, 1)).astype(np.float32) / 255.0
    iron_o = np.tile(iron_orm, (rep, rep, 1)).astype(np.float32) / 255.0

    # Lighter-stylized metallic bevel catch so wire reads over both dark and sunlit tables
    highlight = np.array([0.58, 0.62, 0.69], dtype=np.float32)
    mid_wire = np.clip(iron_b * 1.38 + 0.05, 0.0, 1.0)
    wire_rgb = mid_wire * (1.0 - 0.55 * height[..., None]) + highlight * (0.55 * height[..., None])
    # Fill transparent interior gaps with mid-wire iron color so mip filtering never bleeds black
    gap_fill = np.array([0.36, 0.39, 0.45], dtype=np.float32)
    rgb_f = np.where(alpha_f[..., None] > 0.05, wire_rgb, gap_fill)
    rgba_u8 = np.concatenate([twm.float_to_u8(rgb_f), alpha_u8[..., None]], axis=2)

    normal_u8 = twm.height_to_periodic_opengl_normal(height, 2.0)
    # Neutral flat tangent normal inside open diamond gaps
    gap_mask = dist > half_w * 1.3
    normal_u8[gap_mask] = np.array([128, 128, 255], dtype=np.uint8)

    # Keep ORM strictly within mat_forged_iron bounds across every pixel
    orm_f = iron_o.copy()
    orm_f[..., 0] = np.clip(0.55 + 0.42 * height, 0.38, 0.98)
    orm_f[..., 1] = np.clip(0.48 - 0.12 * height, 0.36, 0.50)
    orm_f[..., 2] = np.clip(0.82 + 0.10 * height, 0.80, 0.92)
    orm_u8 = twm.float_to_u8(orm_f)
    return rgba_u8, normal_u8, orm_u8


def bake_p6_atlases(
    textures_dir: Path,
) -> tuple[dict[str, np.ndarray], dict[str, np.ndarray], dict[str, Any]]:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 0
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, 0.0))
    plane = bpy.context.active_object
    plane.name = f"{PREFIX}BakePlane"

    opaque = {
        "baseColor": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
        "normal": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
        "orm": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
        "emissive": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
    }
    chain = {
        "baseColor": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 4), dtype=np.uint8),
        "normal": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
        "orm": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
    }
    report: dict[str, Any] = {"opaque": {}, "chain_link": {}}

    cached_tiles: dict[tuple[str, int], tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray | None, dict[str, list[float]]]] = {}
    for band, (mat_id, row0, size) in OPAQUE_BANDS.items():
        base_u8, normal_u8, orm_u8, emis_u8, measured = _bake_material_tile(scene, plane, mat_id, size)
        cached_tiles[(mat_id, size)] = (base_u8, normal_u8, orm_u8, emis_u8, measured)
        repeats = ATLAS_SIZE // size
        opaque["baseColor"][row0 : row0 + size, :, :] = np.tile(base_u8, (1, repeats, 1))
        opaque["normal"][row0 : row0 + size, :, :] = np.tile(normal_u8, (1, repeats, 1))
        opaque["orm"][row0 : row0 + size, :, :] = np.tile(orm_u8, (1, repeats, 1))
        if emis_u8 is not None:
            opaque["emissive"][row0 : row0 + size, :, :] = np.tile(emis_u8, (1, repeats, 1))
        report["opaque"][band] = {"material": mat_id, "rows": [row0, row0 + size - 1], "measured_orm": measured}
        print(f"[bake opaque] {band:8s} {mat_id:24s} rows {row0:4d}-{row0 + size - 1:4d} ORM {measured}")

    # Chain-link RGBA cutout atlas
    iron_base, _, iron_orm, _, _ = cached_tiles[("mat_forged_iron", 256)]
    wire_rgba, wire_nrm, wire_orm = _synthesize_chain_link_wire_tile(iron_base, iron_orm, size=512)
    chain["baseColor"][0:512, :, :] = np.tile(wire_rgba, (1, 2, 1))
    chain["normal"][0:512, :, :] = np.tile(wire_nrm, (1, 2, 1))
    chain["orm"][0:512, :, :] = np.tile(wire_orm, (1, 2, 1))
    report["chain_link"]["wire"] = {
        "material": "mat_forged_iron (alpha-cutout diamond lattice)",
        "rows": [0, 511],
        "alpha_mode": "MASK",
        "alpha_cutoff": 0.5,
        "double_sided": False,
    }
    for band in ("iron", "stone", "brass"):
        mat_id, row0, size = CHAIN_BANDS[band]
        if (mat_id, size) in cached_tiles:
            base_u8, normal_u8, orm_u8, _, measured = cached_tiles[(mat_id, size)]
        else:
            base_u8, normal_u8, orm_u8, _, measured = _bake_material_tile(scene, plane, mat_id, size)
        repeats = ATLAS_SIZE // size
        rgba = np.concatenate([base_u8, np.full((size, size, 1), 255, dtype=np.uint8)], axis=2)
        chain["baseColor"][row0 : row0 + size, :, :] = np.tile(rgba, (1, repeats, 1))
        chain["normal"][row0 : row0 + size, :, :] = np.tile(normal_u8, (1, repeats, 1))
        chain["orm"][row0 : row0 + size, :, :] = np.tile(orm_u8, (1, repeats, 1))
        report["chain_link"][band] = {"material": mat_id, "rows": [row0, row0 + size - 1], "measured_orm": measured}
        print(f"[bake chain ] {band:8s} {mat_id:24s} rows {row0:4d}-{row0 + size - 1:4d} ORM {measured}")

    bpy.data.objects.remove(plane, do_unlink=True)
    textures_dir.mkdir(parents=True, exist_ok=True)
    for key, arr in opaque.items():
        twm.write_png_rgb(textures_dir / f"p6_defense_trim_{key}.png", arr)
    write_png_rgba(textures_dir / "chain_link_trim_baseColor.png", chain["baseColor"])
    twm.write_png_rgb(textures_dir / "chain_link_trim_normal.png", chain["normal"])
    twm.write_png_rgb(textures_dir / "chain_link_trim_orm.png", chain["orm"])
    return opaque, chain, report


# ---------------------------------------------------------------------------
# Geometry Builders (Blender Z-up, X = 0.22 m pitch, -Y = glTF +Z front)
# ---------------------------------------------------------------------------


def _add_cutout_wire_panel(
    buf: MeshBuffer,
    corners: tuple[Vec3, Vec3, Vec3, Vec3],
    u_span: float,
    v_span: float,
    *,
    offset_y: float = 0.0014,
) -> None:
    """Emit TWO single-sided offset wire cards (front + back) with ZERO coplanar overlap.

    Avoids `doubleSided: true` and transparent blending on Quest 3 while remaining visible
    from both front and back with `alphaMode: "MASK"` (`alphaCutoff: 0.5`).
    """
    p0, p1, p2, p3 = [Vector(c) for c in corners]
    normal = (p1 - p0).cross(p3 - p0).normalized()
    v_lo, v_hi = _band_v_range(CHAIN_BANDS, "wire")
    pad = (UV_BAND_MARGIN_PX + 2) / ATLAS_SIZE
    v0 = v_lo + pad
    v1 = min(v_hi - pad, v0 + (v_hi - v_lo - 2.0 * pad) * min(1.0, v_span))
    member_id = len(buf.frames)
    buf.frames.append(gd.MemberFrame(p0, (p1 - p0).normalized(), (p3 - p0).normalized()))

    # Front single-sided quad (+normal)
    f_idx = len(buf.verts)
    for pt in (p0, p1, p2, p3):
        buf.verts.append(pt + normal * offset_y)
    while len(buf.uvs) < len(buf.faces):
        buf.uvs.append([])
    buf.faces.append((f_idx, f_idx + 1, f_idx + 2, f_idx + 3))
    buf.meta.append(gd.FaceMeta(member_id, "wire", "side", (member_id, "wire_front")))
    buf.uvs.append([(0.0, v0), (u_span, v0), (u_span, v1), (0.0, v1)])

    # Back single-sided quad (-normal, reversed winding)
    b_idx = len(buf.verts)
    for pt in (p0, p1, p2, p3):
        buf.verts.append(pt - normal * offset_y)
    buf.faces.append((b_idx, b_idx + 3, b_idx + 2, b_idx + 1))
    buf.meta.append(gd.FaceMeta(member_id, "wire", "side", (member_id, "wire_back")))
    buf.uvs.append([(0.0, v0), (0.0, v1), (u_span, v1), (u_span, v0)])


def build_chain_link_buffer(state: str, detail: str) -> MeshBuffer:
    buf = MeshBuffer()
    members: list[Member] = []
    post_r = 0.0068
    rail_r = 0.0040
    h = 0.146
    x_l, x_r = -0.1032, 0.1032  # outer post edges reach +/-0.110 -> exact 0.22 m pitch

    if state == "intact":
        # Concrete/stone post footings
        for x in (x_l, x_r):
            members.append(Member((x, 0.0, 0.0), (x, 0.0, 0.016), rect(0.014, 0.022, 0.002), "stone", End("none"), End("cap")))
            members.append(Member((x, 0.0, 0.014), (x, 0.0, h), ngon(post_r, 8), "iron", End("none"), End("cap"), segments=2))
            # Brass cap + angled top security arm
            members.append(Member((x, 0.0, h - 0.002), (x, 0.0, h + 0.004), ngon(post_r * 1.15, 8), "brass", End("cap"), End("point", 0.004)))
            members.append(Member((x, 0.0, h - 0.010), (x, -0.014, h + 0.004), ngon(0.0024, 6), "iron", End("none"), End("point", 0.003)))
        # Top, mid-tension, and bottom rails + tension clips
        members.append(Member((x_l, 0.0, h - 0.006), (x_r, 0.0, h - 0.006), ngon(rail_r, 6), "iron", End("cap"), End("cap"), hint=(0, 0, 1), segments=2))
        members.append(Member((x_l, 0.0, 0.016), (x_r, 0.0, 0.016), ngon(rail_r * 0.9, 6), "iron", End("cap"), End("cap"), hint=(0, 0, 1), segments=2))
        members.append(Member((x_l, -0.013, h + 0.003), (x_r, -0.013, h + 0.003), ngon(0.0018, 6), "brass", End("cap"), End("cap"), hint=(0, 0, 1)))
        for z in (0.036, 0.078, 0.118):
            for x in (x_l, x_r):
                members.append(Member((x, 0.0, z - 0.003), (x, 0.0, z + 0.003), ngon(post_r * 1.18, 8), "brass", End("cap"), End("cap")))
        for idx, m in enumerate(members):
            gd.build_member(buf, m, detail, f"chain_link_intact|{idx}")
        # Single-sided front + back alpha-cutout diamond mesh panel (zero DoubleSide!)
        _add_cutout_wire_panel(
            buf,
            ((-0.097, 0.0, 0.018), (0.097, 0.0, 0.018), (0.097, 0.0, h - 0.008), (-0.097, 0.0, h - 0.008)),
            u_span=1.75,
            v_span=0.95,
        )
    elif state == "torn_mesh":
        # Left post standing, right post bent outward, snapped upper rail
        members.append(Member((x_l, 0.0, 0.0), (x_l, 0.0, 0.016), rect(0.014, 0.022, 0.002), "stone", End("none"), End("cap")))
        members.append(Member((x_r, 0.0, 0.0), (x_r, 0.0, 0.015), rect(0.014, 0.022, 0.002), "stone", End("none"), End("cap")))
        members.append(Member((x_l, 0.0, 0.014), (x_l, 0.0, h), ngon(post_r, 8), "iron", End("none"), End("cap"), segments=2))
        members.append(Member((x_r, 0.0, 0.014), (x_r - 0.004, -0.020, 0.128), ngon(post_r, 8), "iron", End("none"), End("jagged", 0.006), segments=2))
        # Snapped upper rail dangling into gap + intact lower rail
        members.append(Member((x_l, 0.0, h - 0.006), (-0.012, -0.006, 0.118), ngon(rail_r, 6), "iron", End("cap"), End("jagged", 0.006), hint=(0, 0, 1)))
        members.append(Member((0.024, -0.010, 0.098), (x_r - 0.004, -0.018, 0.122), ngon(rail_r, 6), "iron", End("jagged", 0.006), End("cap"), hint=(0, 0, 1)))
        members.append(Member((x_l, 0.0, 0.016), (x_r, 0.0, 0.016), ngon(rail_r * 0.9, 6), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
        for z in (0.042, 0.102):
            members.append(Member((x_l, 0.0, z - 0.003), (x_l, 0.0, z + 0.003), ngon(post_r * 1.18, 8), "brass", End("cap"), End("cap")))
        for idx, m in enumerate(members):
            gd.build_member(buf, m, detail, f"chain_link_torn|{idx}")
        # Two peeled/curled cutout wire wings framing a jagged center breach
        _add_cutout_wire_panel(
            buf,
            ((-0.097, 0.0, 0.018), (-0.022, -0.016, 0.020), (-0.036, -0.022, 0.128), (-0.097, 0.0, h - 0.008)),
            u_span=0.72,
            v_span=0.88,
        )
        _add_cutout_wire_panel(
            buf,
            ((0.030, 0.012, 0.020), (0.096, -0.004, 0.018), (0.092, -0.018, 0.118), (0.038, 0.016, 0.096)),
            u_span=0.65,
            v_span=0.78,
        )
    elif state == "collapsed_breach":
        # Grounded stone footings + short snapped post stubs at exact 0.22 m pitch, collapsed rail & flat crushed wire
        for x, sh in ((x_l, 0.030), (x_r, 0.026)):
            members.append(Member((x, 0.0, 0.0), (x, 0.0, 0.014), rect(0.014, 0.022, 0.002), "stone", End("none"), End("cap")))
            members.append(Member((x, 0.0, 0.012), (x, 0.0, sh), ngon(post_r, 8), "iron", End("none"), End("jagged", 0.005)))
        # Toppled post & bent rails resting flat (<= 0.028 m walkable)
        members.append(gd._lying((-0.022, -0.012, 0.0), 0.135, 0.12, ngon(rail_r, 6), "iron", end0=End("jagged", 0.005), end1=End("cap")))
        members.append(gd._lying((0.030, 0.014, 0.0), 0.118, -0.18, ngon(post_r * 0.88, 6), "iron", end0=End("jagged", 0.006), end1=End("cap")))
        members.append(gd._lying((0.0, -0.002, 0.0), 0.090, 0.05, ngon(rail_r * 0.85, 6), "brass", end0=End("jagged", 0.004), end1=End("jagged", 0.004)))
        for idx, m in enumerate(members):
            gd.build_member(buf, m, detail, f"chain_link_breach|{idx}")
        # Crushed diamond wire mesh draped flat over the low rubble
        _add_cutout_wire_panel(
            buf,
            ((-0.088, -0.026, 0.016), (0.082, -0.022, 0.013), (0.086, 0.026, 0.018), (-0.084, 0.024, 0.014)),
            u_span=1.45,
            v_span=0.55,
            offset_y=0.0014,
        )
    else:
        raise ValueError(state)

    return buf


def stone_wall_members(state: str) -> list[Member]:
    rng = random.Random(f"stone_wall|{state}")
    members: list[Member] = []
    # 0.22 m wide x 0.18 m tall x 0.055 m thick bevelled ashlar masonry wall with iron straps
    w_tot = 0.220
    thick = 0.050

    def block(x0: float, x1: float, z0: float, z1: float, y: float = 0.0, d: float = thick, *, roll: float = 0.0) -> Member:
        return Member(
            (x0, y, 0.5 * (z0 + z1)),
            (x1, y, 0.5 * (z0 + z1)),
            rect(z1 - z0 - 0.0012, d, 0.0026),
            "stone",
            End("cap", band="stone"),
            End("cap", band="stone"),
            hint=(0.0, 0.0, 1.0),
            roll=roll,
            segments=1,
        )

    if state == "intact":
        # Heavy lower plinth course (z = 0..0.036)
        members.append(block(-0.110, 0.110, 0.000, 0.036, d=0.055))
        # Three staggered ashlar masonry courses (z = 0.036..0.144)
        courses = [
            (0.036, 0.072, (-0.110, -0.036, 0.038, 0.110)),
            (0.072, 0.108, (-0.110, -0.072, 0.000, 0.072, 0.110)),
            (0.108, 0.144, (-0.110, -0.036, 0.038, 0.110)),
        ]
        for z0, z1, xs in courses:
            for a, b in zip(xs[:-1], xs[1:], strict=True):
                members.append(block(a + 0.0008, b - 0.0008, z0, z1, y=rng.uniform(-0.0008, 0.0008), d=thick))
        # Chamfered parapet ledge + 3 crenellation merlons reaching z = 0.180
        members.append(block(-0.110, 0.110, 0.144, 0.156, d=0.054))
        for a, b in ((-0.108, -0.056), (-0.026, 0.026), (0.056, 0.108)):
            members.append(block(a, b, 0.156, 0.180, d=0.044))
        # Forged-iron horizontal reinforcement straps (inset from both +/-0.110 and +/-0.1092 block ends) + brass rivets
        for z in (0.054, 0.126):
            members.append(Member((-0.1082, -0.027, z), (0.1082, -0.027, z), rect(0.008, 0.003, 0.0008), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
            members.append(Member((-0.1082, 0.027, z), (0.1082, 0.027, z), rect(0.008, 0.003, 0.0008), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
        for x in (-0.078, 0.0, 0.078):
            for z in (0.054, 0.126):
                members.append(Member((x, -0.027, z), (x, -0.030, z), ngon(0.0024, 6), "brass", End("none"), End("point", 0.0014), hint=(1, 0, 0)))
        return members

    if state == "cracked_masonry":
        # Intact plinth + fractured upper courses with center V-notch & displaced blocks
        members.append(block(-0.110, 0.110, 0.000, 0.036, d=0.055))
        # Course 1 intact with slight shift
        for a, b in ((-0.110, -0.036), (-0.034, 0.036), (0.038, 0.110)):
            members.append(block(a, b, 0.036, 0.072, y=rng.uniform(-0.0015, 0.0015), d=thick))
        # Course 2 cracked open at center
        members.append(block(-0.110, -0.068, 0.072, 0.108, d=thick))
        members.append(block(-0.064, -0.010, 0.072, 0.104, y=-0.003, d=thick, roll=0.06))
        members.append(block(0.018, 0.072, 0.072, 0.108, y=0.002, d=thick, roll=-0.05))
        members.append(block(0.074, 0.110, 0.072, 0.108, d=thick))
        # Course 3 & merlons missing center section
        members.append(block(-0.110, -0.042, 0.108, 0.144, d=thick))
        members.append(block(0.044, 0.110, 0.108, 0.144, d=thick))
        members.append(block(-0.108, -0.054, 0.144, 0.176, d=0.046))
        members.append(block(0.056, 0.108, 0.144, 0.172, d=0.046))
        # Bent snapped upper iron strap + intact lower strap (inset from +/-0.110 block ends)
        members.append(Member((-0.1092, -0.027, 0.054), (0.1092, -0.027, 0.054), rect(0.008, 0.003, 0.0008), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
        members.append(Member((-0.1092, -0.027, 0.126), (-0.032, -0.032, 0.118), rect(0.008, 0.003, 0.0008), "iron", End("cap"), End("jagged", 0.004), hint=(0, 0, 1)))
        members.append(Member((0.038, -0.031, 0.120), (0.1092, -0.027, 0.126), rect(0.008, 0.003, 0.0008), "iron", End("jagged", 0.004), End("cap"), hint=(0, 0, 1)))
        # Loose fallen stone chunks at front base (rolled slightly so bottom faces never share Z=0)
        members.append(gd._lying((-0.022, -0.044, 0.0), 0.036, 0.25, rect(0.024, 0.022, 0.003), "stone", roll=0.14, end0=End("cap", band="stone"), end1=End("cap", band="stone")))
        members.append(gd._lying((0.032, -0.042, 0.0), 0.030, -0.40, rect(0.020, 0.018, 0.003), "stone", roll=-0.18, end0=End("cap", band="stone"), end1=End("cap", band="stone")))
        return members

    if state == "rubble_breach":
        # End pilaster remnants preserve exact 0.22 m snap pitch; walkable low rubble gap in center
        members.append(block(-0.110, -0.072, 0.000, 0.036, d=0.055))
        members.append(block(-0.110, -0.078, 0.036, 0.072, d=0.050))
        members.append(block(-0.110, -0.084, 0.072, 0.106, d=0.046))
        members.append(block(0.072, 0.110, 0.000, 0.036, d=0.055))
        members.append(block(0.078, 0.110, 0.036, 0.070, d=0.050))
        members.append(block(0.084, 0.110, 0.070, 0.098, d=0.046))
        # Snapped iron tie stubs
        members.append(Member((-0.1092, -0.027, 0.054), (-0.068, -0.031, 0.050), rect(0.008, 0.003, 0.0008), "iron", End("cap"), End("jagged", 0.004), hint=(0, 0, 1)))
        members.append(Member((0.070, -0.030, 0.052), (0.1092, -0.027, 0.054), rect(0.008, 0.003, 0.0008), "iron", End("jagged", 0.004), End("cap"), hint=(0, 0, 1)))
        # Low walkable tumbled masonry rubble (height <= 0.034 m; distinct rolls keep bottom faces off shared Z=0)
        rubble_blocks = [
            ((-0.042, -0.012, 0.0), 0.040, 0.22, 0.024, 0.022, 0.15),
            ((0.016, 0.014, 0.0), 0.044, -0.35, 0.026, 0.020, -0.18),
            ((0.044, -0.018, 0.0), 0.034, 0.65, 0.022, 0.018, 0.22),
            ((-0.004, -0.028, 0.0), 0.036, -0.15, 0.020, 0.018, -0.14),
            ((-0.044, 0.024, 0.0), 0.030, 0.80, 0.018, 0.016, 0.19),
            ((0.004, -0.002, 0.016), 0.032, 0.45, 0.018, 0.016, 0.25),
        ]
        for center, length, yaw, bw, bd, roll in rubble_blocks:
            members.append(gd._lying(center, length, yaw, rect(bw, bd, 0.003), "stone", roll=roll, end0=End("cap", band="stone"), end1=End("cap", band="stone")))
        # Twisted iron rebar strip across rubble
        members.append(gd._lying((0.0, 0.004, 0.024), 0.095, 0.14, rect(0.007, 0.003, 0.0007), "iron", end0=End("jagged", 0.004), end1=End("jagged", 0.004)))
        return members

    raise ValueError(state)


def spike_trap_members() -> list[Member]:
    # 0.22 m wide x 0.09 m deep x 0.030 m tall floor spike trap (disjoint base planes -> zero coplanar overlap)
    members: list[Member] = []
    # Oak under-bed seated slightly above ground (z = 0.0012..0.0082) inside perimeter iron frame
    members.append(Member((-0.100, 0.0, 0.0047), (0.100, 0.0, 0.0047), rect(0.007, 0.072, 0.0012), "oak", End("cap"), End("cap"), hint=(0, 0, 1)))
    # Perimeter forged-iron rails: side end-caps span full Y (+/-0.045) at X +/-0.106; front/back rails span between them
    for x in (-0.106, 0.106):
        members.append(Member((x, -0.045, 0.0045), (x, 0.045, 0.0045), rect(0.009, 0.008, 0.0014), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
    for y in (-0.041, 0.041):
        members.append(Member((-0.1015, y, 0.0048), (0.1015, y, 0.0048), rect(0.0086, 0.0076, 0.0014), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
    # Brass corner tension bolts
    for x in (-0.098, 0.098):
        for y in (-0.036, 0.036):
            members.append(Member((x, y, 0.007), (x, y, 0.0115), ngon(0.0036, 6), "brass", End("none"), End("cap")))
    # 13 staggered pyramidal forged-iron floor spikes rising cleanly to z = 0.030 m
    for i in range(7):
        x = -0.084 + i * 0.028
        members.append(Member((x, -0.020, 0.006), (x, -0.020, 0.010), ngon(0.0052, 4, math.pi / 4), "iron", End("none"), End("point", 0.020)))
    for i in range(6):
        x = -0.070 + i * 0.028
        members.append(Member((x, 0.020, 0.006), (x, 0.020, 0.010), ngon(0.0052, 4, math.pi / 4), "iron", End("none"), End("point", 0.020)))
    return members


def barbed_wire_members(detail: str) -> list[Member]:
    # 0.22 m wide x 0.08 m deep x 0.050 m tall concertina barbed wire strip (pure 3D, zero alpha quads)
    members: list[Member] = []
    # Pair of bolted dark-oak X-frame sawhorse end brackets (offset 4 mm along X like real lapped stakes)
    for sx in (-0.096, 0.096):
        members.append(Member((sx - 0.0022, -0.036, 0.0), (sx - 0.0022, 0.028, 0.048), rect(0.0072, 0.0072, 0.0014), "oak", End("none"), End("point", 0.005)))
        members.append(Member((sx + 0.0022, 0.036, 0.0), (sx + 0.0022, -0.028, 0.048), rect(0.0072, 0.0072, 0.0014), "oak", End("none"), End("point", 0.005)))
        members.append(Member((sx - 0.0075, 0.0, 0.022), (sx + 0.0075, 0.0, 0.022), ngon(0.0068, 6), "brass", End("cap"), End("cap"), hint=(0, 0, 1)))
    # Horizontal timber tension bar spanning exact 0.22 m pitch
    members.append(Member((-0.110, 0.0, 0.022), (0.110, 0.0, 0.022), ngon(0.0036, 6), "oak", End("cap"), End("cap"), hint=(0, 0, 1)))

    # Helical 3D forged-iron concertina wire coils (2 counter-wound spirals across x = -0.096..+0.096)
    n_pts = 36 if detail == "low" else 72
    r_coil = 0.021
    z_center = 0.025
    wire_r = 0.0016
    for phase, turns, y_off in ((0.0, 3.5, -0.006), (math.pi, 3.5, 0.006)):
        pts: list[Vec3] = []
        for i in range(n_pts + 1):
            t = i / n_pts
            x = -0.096 + 0.192 * t
            ang = phase + math.tau * turns * t
            y = y_off + r_coil * 1.15 * math.cos(ang)
            z = max(0.002, z_center + r_coil * math.sin(ang))
            pts.append((x, y, z))
        for i in range(n_pts):
            members.append(Member(pts[i], pts[i + 1], ngon(wire_r, 4), "iron", End("none"), End("none")))
            # Add sharp protruding iron barb every 4th segment
            if i % 4 == 1:
                p = Vector(pts[i])
                out = Vector((0.0, p.y - y_off, p.z - z_center))
                if out.length > 1e-5:
                    out.normalize()
                    members.append(
                        Member(
                            tuple(p - out * 0.002),
                            tuple(p + out * 0.003),
                            ngon(0.0012, 4),
                            "iron",
                            End("none"),
                            End("point", 0.006),
                        )
                    )
    return members


def ballista_base_members() -> list[Member]:
    # Ground-seated octagonal mossy-stone & oak turret plinth (z = 0..0.046 m)
    members: list[Member] = [
        Member((0.0, 0.0, 0.000), (0.0, 0.0, 0.026), ngon(0.068, 8, math.pi / 8), "stone", End("none"), End("cap", band="stone")),
        Member((0.0, 0.0, 0.024), (0.0, 0.0, 0.040), ngon(0.052, 8, math.pi / 8), "oak", End("none"), End("cap")),
        Member((0.0, 0.0, 0.038), (0.0, 0.0, 0.046), ngon(0.036, 10), "brass", End("none"), End("cap")),
    ]
    # Four iron anchor stabilizer feet extending outward (footprint ~0.16 m)
    for k in range(4):
        ang = math.pi * 0.25 + math.tau * k / 4.0
        dx, dy = math.cos(ang), math.sin(ang)
        members.append(
            Member(
                (dx * 0.048, dy * 0.048, 0.024),
                (dx * 0.078, dy * 0.078, 0.0065),
                rect(0.012, 0.012, 0.0018),
                "iron",
                End("cap"),
                End("cap"),
                hint=(0, 0, 1),
            )
        )
    return members


def ballista_carriage_members() -> list[Member]:
    # Local to `turretYaw` pivot at Blender (0, 0, 0.046); front points toward -Y (glTF +Z)
    members: list[Member] = []
    # Swivel cradle & vertical fork (starts 2 mm inside brass bearing collar -> zero coplanar face at Y=0.046)
    members.append(Member((0.0, 0.0, -0.002), (0.0, 0.0, 0.034), ngon(0.022, 8), "iron", End("none"), End("cap")))
    # Main heavy oak ballista stock & bolt rail (y = +0.072 rear .. -0.092 front)
    members.append(Member((0.0, 0.072, 0.042), (0.0, -0.090, 0.042), rect(0.024, 0.018, 0.0022), "oak", End("cap"), End("cap"), hint=(1, 0, 0)))
    # Twin iron bolt-guide cheek rails atop the stock
    for x in (-0.0085, 0.0085):
        members.append(Member((x, 0.056, 0.053), (x, -0.088, 0.053), rect(0.0045, 0.006, 0.0008), "iron", End("cap"), End("cap"), hint=(1, 0, 0)))
    # Front iron crossbar & arcane torsion drum housings
    members.append(Member((-0.058, -0.068, 0.044), (0.058, -0.068, 0.044), rect(0.016, 0.016, 0.002), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
    for sx in (-1.0, 1.0):
        # Glowing violet arcane-bronze torsion cylinder on each shoulder
        members.append(Member((sx * 0.046, -0.068, 0.024), (sx * 0.046, -0.068, 0.072), ngon(0.013, 8), "arcane", End("cap"), End("cap")))
        members.append(Member((sx * 0.046, -0.068, 0.070), (sx * 0.046, -0.068, 0.078), ngon(0.015, 8), "brass", End("cap"), End("cap")))
        # Swept laminated oak & arcane-tipped torsion bow arm
        members.append(Member((sx * 0.048, -0.068, 0.048), (sx * 0.086, -0.044, 0.052), rect(0.010, 0.012, 0.0018), "oak", End("cap"), End("cap"), hint=(0, 0, 1), taper=0.72))
        members.append(Member((sx * 0.086, -0.044, 0.052), (sx * 0.104, -0.016, 0.054), rect(0.008, 0.009, 0.0014), "arcane", End("cap"), End("point", 0.006), hint=(0, 0, 1), taper=0.75))
        # Taut brass/iron bowstring chords back to bolt nock at (0, 0.040, 0.053)
        members.append(Member((sx * 0.100, -0.020, 0.054), (0.0, 0.036, 0.053), ngon(0.0016, 5), "brass", End("none"), End("none")))
    # Loaded iron siege bolt with arcane glowing tip resting in rail
    members.append(Member((0.0, 0.036, 0.054), (0.0, -0.092, 0.054), ngon(0.0032, 6), "iron", End("cap"), End("point", 0.016, band="arcane")))
    # Rear brass crank winch drum + side crank wheel (offset inner cap to x=0.020 -> zero coplanar face at x=0.022)
    members.append(Member((-0.022, 0.062, 0.044), (0.022, 0.062, 0.044), ngon(0.010, 8), "brass", End("cap"), End("cap"), hint=(0, 0, 1)))
    members.append(Member((0.020, 0.062, 0.044), (0.032, 0.062, 0.044), ngon(0.016, 8), "iron", End("cap"), End("cap"), hint=(0, 0, 1)))
    # Top arcane focusing crystal arch
    members.append(Member((0.0, -0.068, 0.052), (0.0, -0.068, 0.088), ngon(0.0085, 6), "arcane", End("none"), End("point", 0.010)))
    return members


# ---------------------------------------------------------------------------
# Piece Catalog & Build
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class P6PieceSpec:
    piece_id: str
    atlas: str  # "chain_link" | "opaque" | "arcane"
    family: str | None
    damage_state: str | None  # "intact" | "splintered" | "breached" (matches validate_glbs.py)
    tri_limit: int
    enforce_pitch: bool


PIECES: tuple[P6PieceSpec, ...] = (
    P6PieceSpec("chain_link_intact", "chain_link", "chain_link", "intact", 1200, True),
    P6PieceSpec("chain_link_torn_mesh", "chain_link", "chain_link", "splintered", 1200, True),
    P6PieceSpec("chain_link_collapsed_breach", "chain_link", "chain_link", "breached", 1200, True),
    P6PieceSpec("stone_wall_intact", "opaque", "stone_wall", "intact", 1200, True),
    P6PieceSpec("stone_wall_cracked_masonry", "opaque", "stone_wall", "splintered", 1200, True),
    P6PieceSpec("stone_wall_rubble_breach", "opaque", "stone_wall", "breached", 1200, True),
    P6PieceSpec("spike_trap", "opaque", None, None, 1200, True),
    P6PieceSpec("barbed_wire", "opaque", None, None, 1200, True),
    P6PieceSpec("ballista_turret", "arcane", None, None, 2500, False),
)


def build_piece_buffers(spec: P6PieceSpec) -> tuple[dict[str, MeshBuffer], dict[str, MeshBuffer]]:
    """Return `(low_parts, high_parts)` where static pieces have `{'root': buf}` and turret has `{'root', 'turretYaw'}`."""
    bands = CHAIN_BANDS if spec.atlas == "chain_link" else OPAQUE_BANDS
    if spec.piece_id == "ballista_turret":
        low_parts: dict[str, MeshBuffer] = {}
        high_parts: dict[str, MeshBuffer] = {}
        for part_name, fn in (("root", ballista_base_members), ("turretYaw", ballista_carriage_members)):
            for detail, store in (("low", low_parts), ("high", high_parts)):
                buf = MeshBuffer()
                for idx, m in enumerate(fn()):
                    gd.build_member(buf, m, detail, f"ballista|{part_name}|{idx}")
                assign_band_uvs(buf, bands, f"ballista|{part_name}")
                store[part_name] = buf
        return low_parts, high_parts

    low_buf = MeshBuffer()
    high_buf = MeshBuffer()
    for detail, buf in (("low", low_buf), ("high", high_buf)):
        if spec.family == "chain_link":
            state_name = spec.piece_id.removeprefix("chain_link_")
            built = build_chain_link_buffer(state_name, detail)
            buf.verts, buf.faces, buf.meta, buf.frames, buf.uvs = (
                built.verts,
                built.faces,
                built.meta,
                built.frames,
                built.uvs,
            )
        elif spec.family == "stone_wall":
            state_name = spec.piece_id.removeprefix("stone_wall_")
            for idx, m in enumerate(stone_wall_members(state_name)):
                gd.build_member(buf, m, detail, f"{spec.piece_id}|{idx}")
        elif spec.piece_id == "spike_trap":
            for idx, m in enumerate(spike_trap_members()):
                gd.build_member(buf, m, detail, f"spike_trap|{idx}")
        elif spec.piece_id == "barbed_wire":
            for idx, m in enumerate(barbed_wire_members(detail)):
                gd.build_member(buf, m, detail, f"barbed_wire|{idx}")
        else:
            raise ValueError(spec.piece_id)

    xs = [v.x for v in low_buf.verts]
    zmin = min(v.z for v in low_buf.verts)
    if spec.enforce_pitch:
        span = max(xs) - min(xs)
        scale_x = SEGMENT_PITCH / span
        if not 0.90 <= scale_x <= 1.10:
            raise ValueError(f"{spec.piece_id}: raw X span {span:.4f} m too far from 0.22 m pitch")
        shift = Vector((-(max(xs) + min(xs)) * 0.5 * scale_x, 0.0, -zmin))
    else:
        scale_x = 1.0
        shift = Vector((-(max(xs) + min(xs)) * 0.5, 0.0, -zmin))
    for buf in (low_buf, high_buf):
        gd.transform_buffer(buf, scale_x, shift)
        assign_band_uvs(buf, bands, spec.piece_id)
    return {"root": low_buf}, {"root": high_buf}


# ---------------------------------------------------------------------------
# Blender Materials & Multi-Node GLB Writer
# ---------------------------------------------------------------------------


def build_preview_materials(textures_dir: Path) -> dict[str, bpy.types.Material]:
    mats: dict[str, bpy.types.Material] = {}
    for key, mat_name, prefix, alpha_mask, has_emis in (
        ("chain_link", CHAIN_LINK_MAT_NAME, "chain_link_trim", True, False),
        ("opaque", OPAQUE_DEFENSE_MAT_NAME, "p6_defense_trim", False, False),
        ("arcane", ARCANE_TURRET_MAT_NAME, "p6_defense_trim", False, True),
    ):
        mat = bpy.data.materials.new(mat_name)
        if alpha_mask:
            mat.use_backface_culling = True
        nt = mat.node_tree
        nt.nodes.clear()
        uv = nt.nodes.new("ShaderNodeUVMap")
        uv.uv_map = "UVMap"

        def load_img(role: str, cs: str) -> Any:
            img = bpy.data.images.load(str(textures_dir / f"{prefix}_{role}.png"), check_existing=False)
            img.colorspace_settings.name = cs
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            node.extension = "REPEAT"
            nt.links.new(uv.outputs["UV"], node.inputs["Vector"])
            return node

        base = load_img("baseColor", "sRGB")
        nrm = load_img("normal", "Non-Color")
        orm = load_img("orm", "Non-Color")
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(orm.outputs["Color"], sep.inputs["Color"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.uv_map = "UVMap"
        nt.links.new(nrm.outputs["Color"], nmap.inputs["Color"])
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(base.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
        if alpha_mask:
            # Crisp alpha-cutout > 0.5 matching glTF alphaMode=MASK (zero blended overdraw)
            gt = nt.nodes.new("ShaderNodeMath")
            gt.operation = "GREATER_THAN"
            gt.inputs[1].default_value = 0.5
            nt.links.new(base.outputs["Alpha"], gt.inputs[0])
            nt.links.new(gt.outputs["Value"], bsdf.inputs["Alpha"])
        if has_emis:
            emis = load_img("emissive", "sRGB")
            nt.links.new(emis.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = 1.6
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        mats[key] = mat
    return mats


def _pack_mesh_primitive(
    me: bpy.types.Mesh,
    blob: bytearray,
    views: list[dict[str, Any]],
    accessors: list[dict[str, Any]],
) -> tuple[dict[str, Any], int, int, list[tuple[float, float, float]]]:
    me.calc_tangents(uvmap="UVMap")
    uv = me.uv_layers["UVMap"].data
    corner_normals = me.corner_normals
    vertex_rows: list[bytes] = []
    lookup: dict[bytes, int] = {}
    indices: list[int] = []
    for poly in me.polygons:
        if poly.loop_total != 3:
            raise ValueError(f"{me.name}: non-triangle polygon {poly.index}")
        for li in poly.loop_indices:
            loop = me.loops[li]
            co = me.vertices[loop.vertex_index].co
            n = Vector(corner_normals[li].vector).normalized()
            t = Vector(loop.tangent)
            t = (t - n * n.dot(t)).normalized()
            u, v = uv[li].uv
            row = struct.pack(
                "<12f",
                co.x, co.z, -co.y,
                n.x, n.z, -n.y,
                u, 1.0 - v,
                t.x, t.z, -t.y, 1.0 if loop.bitangent_sign >= 0 else -1.0,
            )  # fmt: skip
            if row not in lookup:
                lookup[row] = len(vertex_rows)
                vertex_rows.append(row)
            indices.append(lookup[row])
    me.free_tangents()
    count = len(vertex_rows)
    unpacked = [struct.unpack("<12f", r) for r in vertex_rows]
    streams = {
        "POSITION": (b"".join(struct.pack("<3f", *r[0:3]) for r in unpacked), "VEC3"),
        "NORMAL": (b"".join(struct.pack("<3f", *r[3:6]) for r in unpacked), "VEC3"),
        "TEXCOORD_0": (b"".join(struct.pack("<2f", *r[6:8]) for r in unpacked), "VEC2"),
        "TANGENT": (b"".join(struct.pack("<4f", *r[8:12]) for r in unpacked), "VEC4"),
    }
    attributes: dict[str, int] = {}
    for name, (data, kind) in streams.items():
        while len(blob) % 4:
            blob += b"\0"
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": 34962})
        acc: dict[str, Any] = {"bufferView": len(views) - 1, "componentType": 5126, "count": count, "type": kind}
        if name == "POSITION":
            acc["min"] = [min(r[i] for r in unpacked) for i in range(3)]
            acc["max"] = [max(r[i] for r in unpacked) for i in range(3)]
        attributes[name] = len(accessors)
        accessors.append(acc)
        blob += data
    while len(blob) % 4:
        blob += b"\0"
    index_type, index_fmt = (5123, "H") if count < 65536 else (5125, "I")
    index_bytes = struct.pack(f"<{len(indices)}{index_fmt}", *indices)
    views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(index_bytes), "target": 34963})
    idx_acc = len(accessors)
    accessors.append({"bufferView": len(views) - 1, "componentType": index_type, "count": len(indices), "type": "SCALAR"})
    blob += index_bytes
    while len(blob) % 4:
        blob += b"\0"
    prim = {"attributes": attributes, "indices": idx_acc, "material": 0, "mode": 4}
    return prim, len(indices) // 3, count, [r[0:3] for r in unpacked]


def write_p6_glb(
    spec: P6PieceSpec,
    objs: dict[str, bpy.types.Object],
    path: Path,
    texture_uris: dict[str, str],
) -> dict[str, Any]:
    blob = bytearray()
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    meshes_doc: list[dict[str, Any]] = []
    nodes_doc: list[dict[str, Any]] = []
    total_tris = 0
    total_verts = 0
    all_positions: list[tuple[float, float, float]] = []

    if spec.piece_id == "ballista_turret":
        base_prim, bt, bv, bpos = _pack_mesh_primitive(objs["root"].data, blob, views, accessors)
        carr_prim, ct, cv, cpos = _pack_mesh_primitive(objs["turretYaw"].data, blob, views, accessors)
        total_tris = bt + ct
        total_verts = bv + cv
        pivot_y = 0.046
        all_positions = bpos + [(x, y + pivot_y, z) for x, y, z in cpos]
        meshes_doc = [
            {"name": "ballista_base_mesh", "primitives": [base_prim]},
            {"name": "ballista_carriage_mesh", "primitives": [carr_prim]},
        ]
        nodes_doc = [
            {"name": "ballista_turret", "children": [1, 2]},
            {"name": "ballista_base", "mesh": 0},
            {"name": "turretYaw", "translation": [0.0, pivot_y, 0.0], "extras": {"socket": True}, "children": [3, 4]},
            {"name": "ballista_carriage", "mesh": 1},
            {"name": "muzzleSocket", "translation": [0.0, 0.054, 0.092], "extras": {"socket": True}},
        ]
    else:
        prim, total_tris, total_verts, all_positions = _pack_mesh_primitive(objs["root"].data, blob, views, accessors)
        meshes_doc = [{"name": spec.piece_id, "primitives": [prim]}]
        nodes_doc = [{"name": spec.piece_id, "mesh": 0}]

    if spec.atlas == "chain_link":
        roles = ("basecolor", "normal", "orm")
        mat_name = CHAIN_LINK_MAT_NAME
        mat_doc: dict[str, Any] = {
            "name": mat_name,
            "alphaMode": "MASK",
            "alphaCutoff": 0.5,
            "doubleSided": False,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0},
                "metallicRoughnessTexture": {"index": 2},
                "metallicFactor": 1.0,
                "roughnessFactor": 1.0,
            },
            "normalTexture": {"index": 1},
            "occlusionTexture": {"index": 2},
        }
    elif spec.atlas == "arcane":
        roles = ("basecolor", "normal", "orm", "emissive")
        mat_name = ARCANE_TURRET_MAT_NAME
        mat_doc = {
            "name": mat_name,
            "doubleSided": False,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0},
                "metallicRoughnessTexture": {"index": 2},
                "metallicFactor": 1.0,
                "roughnessFactor": 1.0,
            },
            "normalTexture": {"index": 1},
            "occlusionTexture": {"index": 2},
            "emissiveTexture": {"index": 3},
            "emissiveFactor": [1.0, 1.0, 1.0],
        }
    else:
        roles = ("basecolor", "normal", "orm")
        mat_name = OPAQUE_DEFENSE_MAT_NAME
        mat_doc = {
            "name": mat_name,
            "doubleSided": False,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0},
                "metallicRoughnessTexture": {"index": 2},
                "metallicFactor": 1.0,
                "roughnessFactor": 1.0,
            },
            "normalTexture": {"index": 1},
            "occlusionTexture": {"index": 2},
        }

    doc = {
        "asset": {"version": "2.0", "generator": "Table War XR blender/gen_p6_defenses.py"},
        "extensionsUsed": ["KHR_texture_basisu"],
        "extensionsRequired": ["KHR_texture_basisu"],
        "scene": 0,
        "scenes": [{"name": spec.piece_id, "nodes": [0]}],
        "nodes": nodes_doc,
        "meshes": meshes_doc,
        "materials": [mat_doc],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "textures": [{"sampler": 0, "extensions": {"KHR_texture_basisu": {"source": i}}} for i in range(len(roles))],
        "images": [{"uri": texture_uris[role], "mimeType": "image/ktx2"} for role in roles],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    json_bytes = json.dumps(doc, separators=(",", ":")).encode()
    json_bytes += b" " * (-len(json_bytes) % 4)
    total = 12 + 8 + len(json_bytes) + 8 + len(blob)
    data = (
        struct.pack("<4sII", b"glTF", 2, total)
        + struct.pack("<I4s", len(json_bytes), b"JSON")
        + json_bytes
        + struct.pack("<I4s", len(blob), b"BIN\0")
        + bytes(blob)
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return {
        "triangles": total_tris,
        "vertices": total_verts,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "material_name": mat_name,
        "roles": list(roles),
        "bounds_min": [round(min(p[i] for p in all_positions), 5) for i in range(3)],
        "bounds_max": [round(max(p[i] for p in all_positions), 5) for i in range(3)],
    }


# ---------------------------------------------------------------------------
# Review Renders
# ---------------------------------------------------------------------------


def _piece_mesh_list(objects: dict[str, dict[str, dict[str, bpy.types.Object]]], pid: str, detail: str) -> list[bpy.types.Object]:
    return list(objects[pid][detail].values())


def render_p6_reviews(
    objects: dict[str, dict[str, dict[str, bpy.types.Object]]],
    stats: dict[str, dict[str, Any]],
    renders_dir: Path,
    samples: int,
) -> dict[str, Any]:
    scene, cam = gd.setup_render_scene(samples)
    renders_dir.mkdir(parents=True, exist_ok=True)
    out: dict[str, bytes] = {}
    with tempfile.TemporaryDirectory(prefix="tw-p6def-") as tmp:
        scratch = Path(tmp)
        for family, states, title in (
            (
                "chain_link",
                ("intact", "torn_mesh", "collapsed_breach"),
                "CHAIN-LINK FENCE (ALPHA-MASK CUTOUT, NO DOUBLESIDE) - HIGH VS LOW",
            ),
            (
                "stone_wall",
                ("intact", "cracked_masonry", "rubble_breach"),
                "REINFORCED STONE WALL (0.22 M PITCH) - HIGH VS LOW",
            ),
        ):
            family_all = [
                o
                for st in states
                for d in ("high", "low")
                for o in _piece_mesh_list(objects, f"{family}_{st}", d)
            ]
            rows = []
            for detail in ("high", "low"):
                cells = []
                for st in states:
                    pid = f"{family}_{st}"
                    img = gd.render_cell(scene, cam, _piece_mesh_list(objects, pid, detail), family_all, (640, 440), scratch)
                    tris = stats[pid][f"{detail}_triangles"]
                    cells.append((f"{st} {tris} tris", img))
                rows.append((detail, cells))
            sheet = gd.compose_sheet(title, rows)
            path = renders_dir / f"{family}_high_vs_low.png"
            out[path.name] = twm.write_png_rgb(path, sheet)

        # Traps & Ballista Turret high vs low
        rows = []
        for detail in ("high", "low"):
            cells = []
            for pid in ("spike_trap", "barbed_wire", "ballista_turret"):
                pair = _piece_mesh_list(objects, pid, "high") + _piece_mesh_list(objects, pid, "low")
                img = gd.render_cell(scene, cam, _piece_mesh_list(objects, pid, detail), pair, (540, 440), scratch)
                tris = stats[pid][f"{detail}_triangles"]
                cells.append((f"{pid} {tris} tris", img))
            rows.append((detail, cells))
        sheet = gd.compose_sheet("PHASE 6 TRAPS AND AUTOMATED BALLISTA TURRET - HIGH VS LOW", rows)
        path = renders_dir / "traps_and_turret_high_vs_low.png"
        out[path.name] = twm.write_png_rgb(path, sheet)

        # 3-State Progression Strip (snapped edge-to-edge at 0.22 m pitch)
        rows = []
        for family, states, label in (
            ("chain_link", ("intact", "torn_mesh", "collapsed_breach"), "chain"),
            ("stone_wall", ("intact", "cracked_masonry", "rubble_breach"), "stone"),
        ):
            temp: list[bpy.types.Object] = []
            for i, st in enumerate(states):
                for src in _piece_mesh_list(objects, f"{family}_{st}", "low"):
                    dup = src.copy()
                    dup.location = Vector(src.location) + Vector(((i - 1) * SEGMENT_PITCH, 0.0, 0.0))
                    scene.collection.objects.link(dup)
                    temp.append(dup)
            img = gd.render_cell(scene, cam, temp, temp, (1400, 520), scratch)
            rows.append((label, [(" | ".join(states) + "  (low lod0, 0.22 m snap)", img)]))
            for dup in temp:
                bpy.data.objects.remove(dup, do_unlink=True)
        sheet = gd.compose_sheet("PHASE 6 3-STATE FORTIFICATION PROGRESSION - 0.22 M PITCH", rows)
        path = renders_dir / "p6_three_state_progression.png"
        out[path.name] = twm.write_png_rgb(path, sheet)
    return {
        name: {"file": f"renders/{name}", "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        for name, data in out.items()
    }


def render_atlas_preview(opaque: dict[str, np.ndarray], chain: dict[str, np.ndarray], path: Path) -> bytes:
    size = 384
    pad = 12
    title_h = 56
    cols = 4
    rows = 2
    canvas = np.full((title_h + rows * (size + 36) + pad, cols * (size + pad) + pad, 3), (20, 22, 27), dtype=np.uint8)
    twm.draw_text(canvas, "PHASE 6 DEFENSE ATLASES (1024 PX) - OPAQUE + CHAIN-LINK ALPHA-MASK", 18, 18, (242, 230, 200), scale=2)

    def down(arr: np.ndarray) -> np.ndarray:
        idx = np.linspace(0, arr.shape[0] - 1, size).astype(int)
        return arr[np.ix_(idx, idx)]

    # Row 0: opaque atlas (baseColor, normal, orm, emissive)
    for c, key in enumerate(("baseColor", "normal", "orm", "emissive")):
        x0 = pad + c * (size + pad)
        y0 = title_h
        canvas[y0 : y0 + size, x0 : x0 + size] = down(opaque[key])
        twm.draw_text(canvas, f"opaque {key}", x0 + 4, y0 + size + 10, (206, 214, 226), scale=2)

    # Row 1: chain-link atlas (baseColor over checker, alpha mask, normal, orm)
    checker = (((np.arange(size)[:, None] // 16) + (np.arange(size)[None, :] // 16)) % 2).astype(np.float32)
    bg = (42 + checker * 36)[..., None]
    cb = down(chain["baseColor"]).astype(np.float32)
    a = cb[..., 3:4] / 255.0
    comp = np.clip(cb[..., :3] * a + bg * (1.0 - a), 0, 255).astype(np.uint8)
    alpha_vis = np.repeat(cb[..., 3:4].astype(np.uint8), 3, axis=2)
    for c, (label, img) in enumerate(
        (
            ("chain baseColor", comp),
            ("chain alpha mask", alpha_vis),
            ("chain normal", down(chain["normal"])),
            ("chain orm", down(chain["orm"])),
        )
    ):
        x0 = pad + c * (size + pad)
        y0 = title_h + size + 36
        canvas[y0 : y0 + size, x0 : x0 + size] = img
        twm.draw_text(canvas, label, x0 + 4, y0 + size + 10, (206, 214, 226), scale=2)
    return twm.write_png_rgb(path, canvas)


def _sample_opaque_points(rgb: np.ndarray, alpha: np.ndarray | None, tolerance: int) -> list[dict[str, Any]]:
    """Sample 5 interior pixels (with alpha == 255 when RGBA) for KTX2 manifest validation."""
    h, w = rgb.shape[:2]
    pts: list[dict[str, Any]] = []
    # Pick well-spaced opaque points across bands (avoiding band borders)
    candidates = [
        (int(w * 0.25), int(h * 0.62)),
        (int(w * 0.50), int(h * 0.62)),
        (int(w * 0.75), int(h * 0.62)),
        (int(w * 0.35), int(h * 0.81)),
        (int(w * 0.65), int(h * 0.93)),
    ]
    for x, y in candidates:
        if alpha is not None and alpha[y, x] < 250:
            continue
        pts.append({"x": x, "y": y, "rgb": [int(v) for v in rgb[y, x, :3]], "tolerance": tolerance})
    return pts


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def parse_args(argv: list[str]) -> argparse.Namespace:
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(description="Generate Table War XR Phase 6 defenses (P6-T4).")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--samples", type=int, default=48, help="Cycles samples for review renders.")
    parser.add_argument("--skip-renders", action="store_true")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args(sys.argv)
    out_dir: Path = args.output.resolve()
    textures_dir, glb_dir, blend_dir, renders_dir = (out_dir / d for d in ("textures", "glb", "blend", "renders"))
    for d in (textures_dir, glb_dir, blend_dir):
        if d.exists():
            shutil.rmtree(d)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    opaque, chain, bake_report = bake_p6_atlases(textures_dir)
    sys.path.insert(0, str(twm.SCRIPTS_ASSETS_DIR))
    sys.path.insert(0, str(REPO_ROOT / "scripts"))
    from encode_ktx2 import encode_ktx2  # type: ignore[import-not-found]
    from ktx2 import VERSION as ktx_version  # type: ignore[import-not-found]
    from validate_glbs import verify_manifest  # type: ignore[import-not-found]

    ktx_opaque: dict[str, dict[str, Any]] = {}
    for key, role in (("baseColor", "basecolor"), ("normal", "normal"), ("orm", "orm"), ("emissive", "emissive")):
        info = encode_ktx2(textures_dir / f"p6_defense_trim_{key}.png", textures_dir / f"p6_defense_trim_{key}.ktx2", role=role)
        ktx_opaque[role] = {"file": f"textures/p6_defense_trim_{key}.ktx2", **{k: info[k] for k in ("width", "height", "bytes", "sha256", "color_space")}}
        print(f"[ktx2 opaque] {role:9s} {info['width']}x{info['height']} {info['bytes']} bytes {info['sha256'][:16]}")

    ktx_chain: dict[str, dict[str, Any]] = {}
    for key, role in (("baseColor", "basecolor"), ("normal", "normal"), ("orm", "orm")):
        info = encode_ktx2(textures_dir / f"chain_link_trim_{key}.png", textures_dir / f"chain_link_trim_{key}.ktx2", role=role)
        ktx_chain[role] = {"file": f"textures/chain_link_trim_{key}.ktx2", **{k: info[k] for k in ("width", "height", "bytes", "sha256", "color_space")}}
        print(f"[ktx2 chain ] {role:9s} {info['width']}x{info['height']} {info['bytes']} bytes {info['sha256'][:16]}")

    mats = build_preview_materials(textures_dir)
    low_col = bpy.data.collections.new(f"{PREFIX}Low_LOD0")
    high_col = bpy.data.collections.new(f"{PREFIX}High")
    scene.collection.children.link(low_col)
    scene.collection.children.link(high_col)

    objects: dict[str, dict[str, dict[str, bpy.types.Object]]] = {}
    buffers: dict[str, tuple[dict[str, MeshBuffer], dict[str, MeshBuffer]]] = {}
    stats: dict[str, dict[str, Any]] = {}

    opaque_uris = {r: f"../{rec['file']}" for r, rec in ktx_opaque.items()}
    chain_uris = {r: f"../{rec['file']}" for r, rec in ktx_chain.items()}

    for spec in PIECES:
        low_parts, high_parts = build_piece_buffers(spec)
        buffers[spec.piece_id] = (low_parts, high_parts)
        mat = mats[spec.atlas]
        low_objs: dict[str, bpy.types.Object] = {}
        high_objs: dict[str, bpy.types.Object] = {}
        for part_key, buf in low_parts.items():
            o = gd.make_object(buf, spec.piece_id if part_key == "root" else f"{spec.piece_id}_{part_key}", mat, low_col)
            if part_key == "turretYaw":
                o.location = (0.0, 0.0, 0.046)
            low_objs[part_key] = o
        for part_key, buf in high_parts.items():
            o = gd.make_object(buf, f"{spec.piece_id}_{part_key}_high", mat, high_col)
            if part_key == "turretYaw":
                o.location = (0.0, 0.0, 0.046)
            high_objs[part_key] = o
        objects[spec.piece_id] = {"low": low_objs, "high": high_objs}

        uris = chain_uris if spec.atlas == "chain_link" else opaque_uris
        glb_info = write_p6_glb(spec, low_objs, glb_dir / f"{spec.piece_id}.glb", uris)
        pitch = glb_info["bounds_max"][0] - glb_info["bounds_min"][0]
        if glb_info["triangles"] > spec.tri_limit:
            raise ValueError(f"{spec.piece_id}: {glb_info['triangles']} tris exceeds limit {spec.tri_limit}")
        if spec.enforce_pitch and abs(pitch - SEGMENT_PITCH) > 0.0005:
            raise ValueError(f"{spec.piece_id}: exported X pitch {pitch:.5f} m != 0.22 m")
        if abs(glb_info["bounds_min"][1]) > 0.001:
            raise ValueError(f"{spec.piece_id}: exported base Y {glb_info['bounds_min'][1]:.5f} m != 0")

        high_tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in high_objs.values())
        stats[spec.piece_id] = {
            "low_triangles": glb_info["triangles"],
            "low_vertices": glb_info["vertices"],
            "high_triangles": high_tris,
            "pitch_x_m": round(pitch, 5),
            "base_y_m": glb_info["bounds_min"][1],
            "bounds_min_m": glb_info["bounds_min"],
            "bounds_max_m": glb_info["bounds_max"],
            "material_name": glb_info["material_name"],
            "roles": glb_info["roles"],
            "glb": {"file": f"glb/{spec.piece_id}.glb", "bytes": glb_info["bytes"], "sha256": glb_info["sha256"]},
        }
        print(
            f"[piece] {spec.piece_id:28s} low {glb_info['triangles']:5d} tris  high {high_tris:6d} tris  "
            f"X {pitch:.4f} m  minY {glb_info['bounds_min'][1]:+.4f} m"
        )

    render_records: dict[str, Any] = {}
    renders_dir.mkdir(parents=True, exist_ok=True)
    atlas_bytes = render_atlas_preview(opaque, chain, renders_dir / "p6_defense_atlases.png")
    render_records["p6_defense_atlases.png"] = {
        "file": "renders/p6_defense_atlases.png",
        "bytes": len(atlas_bytes),
        "sha256": hashlib.sha256(atlas_bytes).hexdigest(),
    }
    if not args.skip_renders:
        render_records.update(render_p6_reviews(objects, stats, renders_dir, args.samples))

    # Save low and high .blend sources cleanly
    blend_dir.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    gd.purge_collection(high_col)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_dir / "p6_defenses_low.blend"), copy=True, compress=True, relative_remap=True)
    gd.purge_collection(low_col)
    high_col = bpy.data.collections.new(f"{PREFIX}High")
    scene.collection.children.link(high_col)
    for spec in PIECES:
        mat = mats[spec.atlas]
        for part_key, buf in buffers[spec.piece_id][1].items():
            o = gd.make_object(buf, f"{spec.piece_id}_{part_key}_high", mat, high_col)
            if part_key == "turretYaw":
                o.location = (0.0, 0.0, 0.046)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_dir / "p6_defenses_high.blend"), copy=True, compress=True, relative_remap=True)

    # Build manifest.json (schema v1)
    textures_manifest: list[dict[str, Any]] = []
    for role, key, tol in (("basecolor", "baseColor", 16), ("normal", "normal", 16), ("orm", "orm", 14), ("emissive", "emissive", 16)):
        entry: dict[str, Any] = {
            "file": ktx_opaque[role]["file"],
            "role": role,
            "width": ATLAS_SIZE,
            "height": ATLAS_SIZE,
            "sha256": ktx_opaque[role]["sha256"],
            "samples": _sample_opaque_points(opaque[key], None, tol),
        }
        if role == "orm":
            specs = [twm.MATERIAL_SPECS[m] for m, _, _ in OPAQUE_BANDS.values()]
            entry["orm_ranges"] = {
                "ao": [min(s.ao_range[0] for s in specs), max(s.ao_range[1] for s in specs)],
                "roughness": [min(s.roughness_range[0] for s in specs), max(s.roughness_range[1] for s in specs)],
                "metallic": [min(s.metallic_range[0] for s in specs), max(s.metallic_range[1] for s in specs)],
            }
        textures_manifest.append(entry)

    for role, key, tol in (("basecolor", "baseColor", 16), ("normal", "normal", 16), ("orm", "orm", 14)):
        arr = chain[key]
        alpha_ch = arr[..., 3] if arr.shape[2] == 4 else None
        entry = {
            "file": ktx_chain[role]["file"],
            "role": role,
            "width": ATLAS_SIZE,
            "height": ATLAS_SIZE,
            "sha256": ktx_chain[role]["sha256"],
            "samples": _sample_opaque_points(arr[..., :3], alpha_ch, tol),
        }
        if role == "orm":
            specs = [twm.MATERIAL_SPECS[m] for m, _, _ in CHAIN_BANDS.values()]
            entry["orm_ranges"] = {
                "ao": [min(s.ao_range[0] for s in specs), max(s.ao_range[1] for s in specs)],
                "roughness": [min(s.roughness_range[0] for s in specs), max(s.roughness_range[1] for s in specs)],
                "metallic": [min(s.metallic_range[0] for s in specs), max(s.metallic_range[1] for s in specs)],
            }
        textures_manifest.append(entry)

    models_manifest: list[dict[str, Any]] = []
    for spec in PIECES:
        ktx_map = ktx_chain if spec.atlas == "chain_link" else ktx_opaque
        mat_name = stats[spec.piece_id]["material_name"]
        roles = stats[spec.piece_id]["roles"]
        sockets: dict[str, Any] = {}
        if spec.piece_id == "ballista_turret":
            sockets = {
                "turretYaw": {"parent": "ballista_turret", "position": [0.0, 0.046, 0.0], "tolerance": 0.0005},
                "muzzleSocket": {"parent": "turretYaw", "position": [0.0, 0.100, 0.092], "tolerance": 0.0005},
            }
        rec: dict[str, Any] = {"id": spec.piece_id, "lod": 0}
        if spec.family is not None:
            rec["fortification_family"] = spec.family
            rec["damage_state"] = spec.damage_state
        rec.update(
            {
                "file": stats[spec.piece_id]["glb"]["file"],
                "sha256": stats[spec.piece_id]["glb"]["sha256"],
                "limits": {
                    "triangles": spec.tri_limit,
                    "materials": 1,
                    "bones": 0,
                    "sockets": len(sockets),
                    "texture_size": ATLAS_SIZE,
                },
                "material_textures": {mat_name: {r: ktx_map[r]["file"] for r in roles}},
            }
        )
        if sockets:
            rec["sockets"] = sockets
        models_manifest.append(rec)

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(
        json.dumps({"version": 1, "models": models_manifest, "textures": textures_manifest}, indent=2) + "\n",
        encoding="utf-8",
    )
    provenance = {
        "schemaVersion": 1,
        "card": "P6-T4",
        "generator": {"file": "blender/gen_p6_defenses.py", "sha256": gd.sha256_file(Path(__file__).resolve())},
        "materialLibrary": {"file": "blender/materials.py", "sha256": gd.sha256_file(Path(twm.__file__).resolve())},
        "blenderVersion": bpy.app.version_string,
        "ktxVersion": ktx_version,
        "coordinateFrame": "glTF +Y up, X = 0.22 m segment run axis, +Z = outward front",
        "chainLinkAlphaPolicy": {
            "alphaMode": "MASK",
            "alphaCutoff": 0.5,
            "doubleSided": False,
            "geometry": "Two single-sided wire cards offset 2.8 mm along Z — zero transparent blend or DoubleSide overdraw on Quest 3",
        },
        "atlases": {
            "opaque": {"size": ATLAS_SIZE, "bands": bake_report["opaque"], "ktx2": ktx_opaque},
            "chain_link": {"size": ATLAS_SIZE, "bands": bake_report["chain_link"], "ktx2": ktx_chain},
        },
        "pieces": stats,
        "blendSources": {
            name: {"file": f"blend/{name}", "bytes": (blend_dir / name).stat().st_size, "sha256": gd.sha256_file(blend_dir / name)}
            for name in ("p6_defenses_high.blend", "p6_defenses_low.blend")
        },
        "renders": render_records,
    }
    provenance_path = out_dir / "provenance.json"
    provenance_path.write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")

    models_n, tex_n = verify_manifest(manifest_path, None)
    biome = REPO_ROOT / "node_modules" / ".bin" / "biome"
    if biome.exists() and out_dir.is_relative_to(REPO_ROOT):
        subprocess.run([str(biome), "format", "--write", str(manifest_path), str(provenance_path)], cwd=REPO_ROOT, check=True)
    print(f"[done] P6 defenses manifest verified (headers): {models_n} GLBs, {tex_n} KTX2 textures")


if __name__ == "__main__":
    main()
