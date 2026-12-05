"""Shared headless Blender 5.2.2 LTS pipeline for the Table War XR P3-T4 structure assets.

Each `gen_*.py` generator describes its asset as a list of `Part`s (closed shells built
from bmesh primitives) and calls `run_asset(spec)`, which:

1. builds the high-poly source (bevelled shells, high-only detail, boolean slit cutters)
   shaded with the shared `blender/materials.py` Cycles PBR library;
2. builds the triangulated low-poly runtime mesh with one atlas material per node group,
   smart-projects and packs its UVs;
3. Cycles-bakes base color, ORM (AO/roughness/metallic), tangent normals and emissive from
   high to low (selected-to-active, Metal GPU), dilates gutters, conditions normals and
   encodes every map through `scripts/assets/encode_ktx2.py` (UASTC/Zstd KTX2 v4.4.2);
4. exports a GLB, rebinds every material to its external KTX2 maps through
   `KHR_texture_basisu`, tags socket nodes, and checks dimensions against the blockouts;
5. renders fixed same-camera high-vs-low comparison sheets (front, isometric, detail,
   underside) with EEVEE, saves `<asset>_high.blend` / `<asset>_low.blend`, and upserts
   `assets-source/structures/manifest.json` + `provenance.json`;
6. runs `scripts/validate_glbs.py` on the structures manifest (KTX2 pixel decode included).

Coordinates inside generators are Blender Z-up meters. glTF export maps Blender
(x, y, z) to glTF (x, z, -y), so the glTF front (+Z) is Blender -Y.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import random
import shutil
import subprocess
import sys
import time
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

BLENDER_DIR = Path(__file__).resolve().parent
REPO_ROOT = BLENDER_DIR.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
SCRIPTS_ASSETS_DIR = SCRIPTS_DIR / "assets"
STRUCTURES_DIR = REPO_ROOT / "assets-source" / "structures"
for _path in (BLENDER_DIR, SCRIPTS_DIR, SCRIPTS_ASSETS_DIR):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

import materials as matlib  # noqa: E402
from materials import (  # noqa: E402
    MATERIAL_SPECS,
    _color_ramp,
    _create_empty_material_group,
    _map_range,
    _math,
    _mix_float,
    _mix_rgba,
    _noise_4d,
    _torus_4d,
    _wire_outputs,
    build_material,
    draw_text,
    float_to_u8,
    linear_to_srgb_np,
    sha256_bytes,
    srgb_hex_to_linear,
    write_png_rgb,
)

Vec3 = tuple[float, float, float]
LOD = str  # "high" | "low"
TAU = math.tau

# ---------------------------------------------------------------------------
# Deterministic bmesh primitive builders (append closed shells into an existing bmesh)
# ---------------------------------------------------------------------------


def faces_of(verts: Iterable[bmesh.types.BMVert]) -> list[bmesh.types.BMFace]:
    seen: dict[int, bmesh.types.BMFace] = {}
    for v in verts:
        for f in v.link_faces:
            seen[id(f)] = f
    return list(seen.values())


def box(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    size: Sequence[float],
    *,
    rot: Sequence[float] = (0.0, 0.0, 0.0),
    open_bottom: bool = False,
) -> list[bmesh.types.BMFace]:
    """Axis box (optionally Euler-rotated) with optional removed bottom (-Z) face."""
    matrix = (
        Matrix.Translation(Vector(center))
        @ Euler(rot).to_matrix().to_4x4()
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )
    result = bmesh.ops.create_cube(bm, size=1.0, matrix=matrix)
    faces = faces_of(result["verts"])
    if open_bottom:
        for f in faces:
            f.normal_update()
        bottom = [f for f in faces if f.normal.z < -0.999]
        bmesh.ops.delete(bm, geom=bottom, context="FACES_ONLY")
        faces = [f for f in faces if f.is_valid]
    return faces


def hollow_box(
    bm: bmesh.types.BMesh,
    center_xy: Sequence[float],
    half: Sequence[float],
    z0: float,
    z1: float,
    wall: float,
    floor: float,
) -> list[bmesh.types.BMFace]:
    """Closed open-top tray: outer walls, rim, inner walls and inner floor as one shell."""
    cx, cy = center_xy
    hx, hy = half
    ix, iy = hx - wall, hy - wall
    zf = z0 + floor

    def quad(x: float, y: float, z: float) -> list[bmesh.types.BMVert]:
        return [
            bm.verts.new((cx - x, cy - y, z)),
            bm.verts.new((cx + x, cy - y, z)),
            bm.verts.new((cx + x, cy + y, z)),
            bm.verts.new((cx - x, cy + y, z)),
        ]

    ob, ot, it, ib = quad(hx, hy, z0), quad(hx, hy, z1), quad(ix, iy, z1), quad(ix, iy, zf)
    faces = [bm.faces.new(list(reversed(ob))), bm.faces.new(ib)]
    for i in range(4):
        j = (i + 1) % 4
        faces.append(bm.faces.new((ob[i], ob[j], ot[j], ot[i])))
        faces.append(bm.faces.new((ot[i], ot[j], it[j], it[i])))
        faces.append(bm.faces.new((it[i], it[j], ib[j], ib[i])))
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return faces


def _plane_point(a: float, b: float, d: float, plane: str) -> Vector:
    if plane == "XZ":  # extrude along +Y
        return Vector((a, d, b))
    if plane == "XY":  # extrude along +Z
        return Vector((a, b, d))
    if plane == "YZ":  # extrude along +X
        return Vector((d, a, b))
    raise ValueError(f"unknown plane {plane!r}")


def prism(
    bm: bmesh.types.BMesh,
    polygon: Sequence[tuple[float, float]],
    plane: str,
    d0: float,
    d1: float,
    *,
    open_ends: tuple[bool, bool] = (False, False),
) -> list[bmesh.types.BMFace]:
    """Extrude a simple (possibly concave) polygon between two parallel planes."""
    lo = [bm.verts.new(_plane_point(a, b, d0, plane)) for a, b in polygon]
    hi = [bm.verts.new(_plane_point(a, b, d1, plane)) for a, b in polygon]
    faces: list[bmesh.types.BMFace] = []
    n = len(polygon)
    if not open_ends[0]:
        faces.append(bm.faces.new(list(reversed(lo))))
    if not open_ends[1]:
        faces.append(bm.faces.new(hi))
    for i in range(n):
        j = (i + 1) % n
        faces.append(bm.faces.new((lo[i], lo[j], hi[j], hi[i])))
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return faces


def ring_prism(
    bm: bmesh.types.BMesh,
    outer: Sequence[tuple[float, float]],
    inner: Sequence[tuple[float, float]],
    plane: str,
    d0: float,
    d1: float,
) -> list[bmesh.types.BMFace]:
    """Extrude the region between two equal-count loops (a frame / hollow wall)."""
    assert len(outer) == len(inner)
    n = len(outer)
    o0 = [bm.verts.new(_plane_point(a, b, d0, plane)) for a, b in outer]
    o1 = [bm.verts.new(_plane_point(a, b, d1, plane)) for a, b in outer]
    i0 = [bm.verts.new(_plane_point(a, b, d0, plane)) for a, b in inner]
    i1 = [bm.verts.new(_plane_point(a, b, d1, plane)) for a, b in inner]
    faces: list[bmesh.types.BMFace] = []
    for i in range(n):
        j = (i + 1) % n
        faces.append(bm.faces.new((o0[i], o0[j], o1[j], o1[i])))
        faces.append(bm.faces.new((i0[j], i0[i], i1[i], i1[j])))
        faces.append(bm.faces.new((o0[j], o0[i], i0[i], i0[j])))
        faces.append(bm.faces.new((o1[i], o1[j], i1[j], i1[i])))
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return faces


def cylinder(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    radius: float,
    depth: float,
    segments: int,
    *,
    radius_top: float | None = None,
    rot: Sequence[float] = (0.0, 0.0, 0.0),
    phase: float = 0.0,
) -> list[bmesh.types.BMFace]:
    """Capped cylinder / frustum along local Z, centered on `center`."""
    matrix = (
        Matrix.Translation(Vector(center))
        @ Euler(rot).to_matrix().to_4x4()
        @ Matrix.Rotation(phase, 4, "Z")
    )
    result = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius if radius_top is None else radius_top,
        depth=depth,
        matrix=matrix,
    )
    return faces_of(result["verts"])


def ellipsoid(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    radii: Sequence[float],
    *,
    u_segments: int = 8,
    v_segments: int = 6,
    rot: Sequence[float] = (0.0, 0.0, 0.0),
) -> list[bmesh.types.BMFace]:
    matrix = (
        Matrix.Translation(Vector(center))
        @ Euler(rot).to_matrix().to_4x4()
        @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    )
    result = bmesh.ops.create_uvsphere(
        bm, u_segments=u_segments, v_segments=v_segments, radius=1.0, matrix=matrix
    )
    return faces_of(result["verts"])


def rock(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    radii: Sequence[float],
    rng: random.Random,
    *,
    subdivisions: int = 1,
    jitter: float = 0.22,
    flat_bottom: float | None = None,
) -> list[bmesh.types.BMFace]:
    """Deterministic chunky boulder from a jittered icosphere (optionally flattened base)."""
    result = bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    verts = result["verts"]
    for v in sorted(verts, key=lambda vv: (round(vv.co.x, 6), round(vv.co.y, 6), round(vv.co.z, 6))):
        scale = 1.0 + rng.uniform(-jitter, jitter)
        v.co = Vector(
            (
                center[0] + v.co.x * radii[0] * scale,
                center[1] + v.co.y * radii[1] * scale,
                center[2] + v.co.z * radii[2] * scale,
            )
        )
        if flat_bottom is not None and v.co.z < flat_bottom:
            v.co.z = flat_bottom
    bmesh.ops.remove_doubles(bm, verts=verts, dist=1e-6)
    return faces_of([v for v in verts if v.is_valid])


def torus(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    major: float,
    minor: float,
    *,
    major_segments: int = 10,
    minor_segments: int = 4,
    rot: Sequence[float] = (0.0, 0.0, 0.0),
    arc: float = TAU,
    start: float = 0.0,
) -> list[bmesh.types.BMFace]:
    """Closed torus (or capped torus arc from `start`) in the local XY plane."""
    matrix = Matrix.Translation(Vector(center)) @ Euler(rot).to_matrix().to_4x4()
    closed = abs(arc - TAU) < 1e-9
    rings = major_segments if closed else major_segments + 1
    grid: list[list[bmesh.types.BMVert]] = []
    for i in range(rings):
        a = start + arc * i / major_segments
        ring: list[bmesh.types.BMVert] = []
        for j in range(minor_segments):
            b = TAU * j / minor_segments + math.pi / minor_segments
            r = major + minor * math.cos(b)
            local = Vector((r * math.cos(a), r * math.sin(a), minor * math.sin(b)))
            ring.append(bm.verts.new(matrix @ local))
        grid.append(ring)
    faces: list[bmesh.types.BMFace] = []
    for i in range(major_segments):
        ni = (i + 1) % rings
        for j in range(minor_segments):
            nj = (j + 1) % minor_segments
            faces.append(bm.faces.new((grid[i][j], grid[ni][j], grid[ni][nj], grid[i][nj])))
    if not closed:
        faces.append(bm.faces.new(list(reversed(grid[0]))))
        faces.append(bm.faces.new(grid[-1]))
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return faces


def arch_points(
    half_width: float, spring: float, apex: float, segments: int, *, pointed: float = 0.0
) -> list[tuple[float, float]]:
    """Points along an (optionally pointed) elliptical arch from (+hw, spring) to (-hw, spring)."""
    pts: list[tuple[float, float]] = []
    rise = apex - spring
    for i in range(segments + 1):
        t = math.pi * i / segments
        x = half_width * math.cos(t)
        s = math.sin(t)
        y = spring + rise * (s ** (1.0 - pointed * 0.5)) if s > 0 else spring
        pts.append((x, y))
    return pts


# ---------------------------------------------------------------------------
# Asset description
# ---------------------------------------------------------------------------

Builder = Callable[[bmesh.types.BMesh, LOD], Any]


@dataclass
class Part:
    """One closed shell group with a single high-poly material and LOD-aware geometry."""

    name: str
    material: str
    build: Builder
    node: str = "body"
    bevel: float = 0.0
    bevel_segments: int = 2
    cutters: Sequence[tuple[Builder, str]] = ()
    high: bool = True
    low: bool = True
    smooth: bool = False
    uv_tile: float | None = None
    damage: float | None = None
    low_cutters: Sequence[tuple[Builder, str]] = ()


@dataclass
class NodeSpec:
    """A glTF node holding one low mesh (one primitive per atlas material)."""

    name: str
    atlas: str
    parent: str | None = None
    pivot: Vec3 = (0.0, 0.0, 0.0)
    manual_uv: Callable[[Vector], tuple[float, float]] | None = None


@dataclass
class AtlasSpec:
    name: str
    size: int
    roles: tuple[str, ...]  # subset of basecolor, normal, orm, emissive
    baked: bool = True
    generated: Callable[[int], dict[str, np.ndarray]] | None = None


@dataclass
class SocketSpec:
    name: str
    position: Vec3  # Blender coordinates
    parent: str | None = None
    tolerance: float = 0.001


@dataclass
class ViewSpec:
    name: str
    azimuth_deg: float
    elevation_deg: float
    distance_scale: float = 1.0
    target: Vec3 | None = None
    lens: float = 70.0
    ground: bool = True


@dataclass
class AssetSpec:
    asset_id: str
    asset_class: str
    display_name: str
    generator: Path
    parts: list[Part]
    nodes: list[NodeSpec]
    atlases: list[AtlasSpec]
    sockets: list[SocketSpec] = field(default_factory=list)
    custom_materials: dict[str, dict[str, Any]] = field(default_factory=dict)
    tri_budget: int = 0
    material_budget: int = 1
    cage_extrusion: float = 0.002
    max_ray_distance: float = 0.008
    ao_distance: float = 0.03
    damage_attribute: bool = False
    planar_nodes: tuple[str, ...] = ()
    views: list[ViewSpec] = field(default_factory=list)
    dimension_check: Callable[[dict[str, Any]], list[str]] | None = None
    notes: dict[str, Any] = field(default_factory=dict)
    emission_render_strength: float = 2.0
    bake_pose: dict[str, Vec3] = field(default_factory=dict)
    high_bevel_angle_deg: float = 30.0


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------


def _const_float(nt: bpy.types.NodeTree, value: float) -> Any:
    node = nt.nodes.new("ShaderNodeValue")
    node.outputs[0].default_value = float(value)
    return node.outputs[0]


def build_custom_material(name: str, spec: dict[str, Any]) -> bpy.types.Material:
    """Small procedural material sharing the library's TW_MaterialCore group interface.

    spec keys: base (hex), base2 (hex, optional noise variation), rough, metal, ao,
    emissive (hex, optional), emissive2 (hex, optional), noise_scale, height_amp.
    """
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    ng, gin, gout = _create_empty_material_group(f"TWK_NG_{name}")
    u, v = matlib._split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec, w = _torus_4d(ng, u, v, seed=(len(name) * 1.7, 3.1, 7.9, 2.2))
    noise = _noise_4d(ng, vec, w, scale=spec.get("noise_scale", 6.0), detail=3.0, roughness=0.55)
    base = _color_ramp(ng, noise, [(0.0, spec["base"]), (1.0, spec.get("base2", spec["base"]))])
    rough = _map_range(ng, noise, 0.0, 1.0, spec["rough"][0], spec["rough"][1])
    metal = _map_range(ng, noise, 0.0, 1.0, spec["metal"][0], spec["metal"][1])
    ao = _map_range(ng, noise, 0.0, 1.0, spec.get("ao", (0.9, 1.0))[0], spec.get("ao", (0.9, 1.0))[1])
    height = _math(ng, "MULTIPLY", noise, spec.get("height_amp", 0.2))
    emissive = None
    if "emissive" in spec:
        emissive = _mix_rgba(ng, noise, spec["emissive"], spec.get("emissive2", spec["emissive"]))
    _wire_outputs(
        ng, gout, base_color=base, ao=ao, roughness=rough, metallic=metal, height=height, emissive=emissive
    )

    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    group = nt.nodes.new("ShaderNodeGroup")
    group.name = "TW_MaterialCore"
    group.node_tree = ng
    group.inputs["Scale"].default_value = 1.0
    nt.links.new(tex_coord.outputs["UV"], group.inputs["UV"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.25
    bump.inputs["Distance"].default_value = 0.001
    nt.links.new(group.outputs["Height"], bump.inputs["Height"])
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "Principled BSDF"
    nt.links.new(group.outputs["Base Color"], bsdf.inputs["Base Color"])
    nt.links.new(group.outputs["Roughness"], bsdf.inputs["Roughness"])
    nt.links.new(group.outputs["Metallic"], bsdf.inputs["Metallic"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    if emissive is not None:
        nt.links.new(group.outputs["Emissive"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    else:
        bsdf.inputs["Emission Strength"].default_value = 0.0
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.name = "Material Output"
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def material_tile(key: str, spec: AssetSpec) -> float:
    if key in MATERIAL_SPECS:
        return MATERIAL_SPECS[key].tile_size_meters
    return float(spec.custom_materials.get(key, {}).get("tile", 0.1))


def high_material(key: str, spec: AssetSpec) -> bpy.types.Material:
    name = f"{spec.asset_id}_hi_{key}"
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    if key in MATERIAL_SPECS:
        mat = build_material(key, name_prefix=f"{spec.asset_id}_hi_", reuse=True)
        mat["twk_ao_floor"] = float(MATERIAL_SPECS[key].ao_range[0])
        return mat
    if key in spec.custom_materials:
        custom = spec.custom_materials[key]
        mat = build_custom_material(name, custom)
        mat["twk_ao_floor"] = float(custom.get("ao_floor", DEFAULT_AO_FLOOR))
        return mat
    raise KeyError(f"{spec.asset_id}: unknown material key {key!r}")


def set_high_pass(materials: Iterable[bpy.types.Material], pass_name: str | None) -> None:
    """Rewire every high material output to an emission of one TW_MaterialCore channel."""
    for mat in materials:
        nt = mat.node_tree
        for node in [n for n in nt.nodes if n.name.startswith("TWK_PASS")]:
            nt.nodes.remove(node)
        out = nt.nodes["Material Output"]
        bsdf = nt.nodes["Principled BSDF"]
        for link in list(out.inputs["Surface"].links):
            nt.links.remove(link)
        if pass_name is None:
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
            continue
        if pass_name == "aofloor":
            # Art-bible per-material ORM R floor as a flat emission, so the remap is per texel.
            emit = nt.nodes.new("ShaderNodeEmission")
            emit.name = "TWK_PASS_emit"
            floor = float(mat.get("twk_ao_floor", DEFAULT_AO_FLOOR))
            emit.inputs["Color"].default_value = (floor, floor, floor, 1.0)
            emit.inputs["Strength"].default_value = 1.0
            nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
            continue
        if pass_name in ("ao", "normal"):
            # Geometric bakes use the full shader (bump detail feeds the NORMAL bake).
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
            continue
        core = nt.nodes["TW_MaterialCore"]
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.name = "TWK_PASS_emit"
        emit.inputs["Strength"].default_value = 1.0
        if pass_name == "basecolor":
            nt.links.new(core.outputs["Base Color"], emit.inputs["Color"])
        elif pass_name == "emissive":
            nt.links.new(core.outputs["Emissive"], emit.inputs["Color"])
        elif pass_name == "orm":
            comb = nt.nodes.new("ShaderNodeCombineColor")
            comb.name = "TWK_PASS_comb"
            comb.mode = "RGB"
            nt.links.new(core.outputs["AO"], comb.inputs["Red"])
            nt.links.new(core.outputs["Roughness"], comb.inputs["Green"])
            nt.links.new(core.outputs["Metallic"], comb.inputs["Blue"])
            nt.links.new(comb.outputs["Color"], emit.inputs["Color"])
        else:
            raise ValueError(pass_name)
        nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])


# ---------------------------------------------------------------------------
# Mesh assembly
# ---------------------------------------------------------------------------


def box_project_uv(bm: bmesh.types.BMesh, faces: Iterable[bmesh.types.BMFace], tile: float) -> None:
    uv = bm.loops.layers.uv.verify()
    for f in faces:
        f.normal_update()
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for loop in f.loops:
            co = loop.vert.co
            if ax == 0:
                u, v = co.y * (1 if n.x > 0 else -1), co.z
            elif ax == 1:
                u, v = co.x * (-1 if n.y > 0 else 1), co.z
            else:
                u, v = co.x, co.y * (1 if n.z > 0 else -1)
            loop[uv].uv = (u / tile, v / tile)


def append_bmesh(
    dst: bmesh.types.BMesh,
    src: bmesh.types.BMesh,
    material_index_map: Callable[[int], int],
    *,
    smooth: bool,
    damage: Callable[[Vector], float] | None = None,
) -> None:
    src_uv = src.loops.layers.uv.active
    dst_uv = dst.loops.layers.uv.verify()
    dst_dmg = dst.verts.layers.float.get("_DAMAGE")
    vmap: dict[int, bmesh.types.BMVert] = {}
    src.verts.index_update()
    for v in src.verts:
        nv = dst.verts.new(v.co)
        if dst_dmg is not None and damage is not None:
            nv[dst_dmg] = float(damage(v.co))
        vmap[v.index] = nv
    for f in src.faces:
        try:
            nf = dst.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            continue
        nf.material_index = material_index_map(f.material_index)
        nf.smooth = smooth
        if src_uv is not None:
            for sl, dl in zip(f.loops, nf.loops, strict=True):
                dl[dst_uv].uv = sl[src_uv].uv


def bevel_shell(bm: bmesh.types.BMesh, width: float, segments: int, angle_deg: float) -> None:
    if width <= 0:
        return
    bm.normal_update()
    edges = [
        e
        for e in bm.edges
        if len(e.link_faces) == 2
        and e.link_faces[0].normal.angle(e.link_faces[1].normal, 0.0) > math.radians(angle_deg)
    ]
    if edges:
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=width,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )


def _temp_object(name: str, bm: bmesh.types.BMesh, mats: Sequence[bpy.types.Material]) -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    for m in mats:
        me.materials.append(m)
    bm.to_mesh(me)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def apply_cutters(
    part_bm: bmesh.types.BMesh,
    part_mat: bpy.types.Material,
    cutters: Sequence[tuple[Builder, str]],
    spec: AssetSpec,
) -> tuple[bmesh.types.BMesh, list[str]]:
    """EXACT boolean difference with material transfer; returns new bmesh + slot keys."""
    slot_keys = [part_mat.name]
    if not cutters:
        return part_bm, slot_keys
    base = _temp_object("TWK_tmp_base", part_bm, [part_mat])
    part_bm.free()
    temps: list[bpy.types.Object] = [base]
    for idx, (builder, key) in enumerate(cutters):
        cbm = bmesh.new()
        cbm.loops.layers.uv.verify()
        builder(cbm, "high")
        box_project_uv(cbm, cbm.faces, material_tile(key, spec))
        cut = _temp_object(f"TWK_tmp_cut{idx}", cbm, [high_material(key, spec)])
        cbm.free()
        cut.hide_render = True
        temps.append(cut)
        mod = base.modifiers.new(f"cut{idx}", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        mod.material_mode = "TRANSFER"
        mod.use_self = True
        mod.use_hole_tolerant = True
        mod.object = cut
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = base.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    out = bmesh.new()
    out.from_mesh(mesh)
    slot_keys = [slot.material.name for slot in evaluated.material_slots]
    evaluated.to_mesh_clear()
    # EXACT booleans leave concave n-gons with holes bridged by zero-width cuts; triangulating
    # those directly emits back-facing triangles over the front face (stochastic bake hits).
    ngons = [f for f in out.faces if len(f.verts) > 4]
    if ngons:
        bmesh.ops.connect_verts_concave(out, faces=ngons)
    for ob in temps:
        me = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.meshes.remove(me)
    return out, slot_keys


def damage_function(part: Part, spec: AssetSpec) -> Callable[[Vector], float] | None:
    if not spec.damage_attribute:
        return None
    bias = 0.0 if part.damage is None else part.damage
    height = max(1e-6, spec.notes.get("damage_height", 0.32))

    def fn(co: Vector) -> float:
        h = max(0.0, min(1.0, co.z / height))
        n = math.sin(co.x * 91.7 + co.y * 47.3 + co.z * 63.1) * 0.5 + math.sin(co.x * 37.1 - co.z * 79.9 + 1.3) * 0.5
        return max(0.0, min(1.0, 0.55 * h + 0.45 * bias + 0.12 * n))

    return fn


def build_lod(spec: AssetSpec, lod: LOD, collection: bpy.types.Collection) -> dict[str, bpy.types.Object]:
    """Build one object per node (high: library materials; low: node atlas material)."""
    nodes = {n.name: n for n in spec.nodes}
    node_bms: dict[str, bmesh.types.BMesh] = {}
    node_slots: dict[str, list[str]] = {}
    for node in spec.nodes:
        nbm = bmesh.new()
        nbm.loops.layers.uv.verify()
        if lod == "low" and spec.damage_attribute:
            nbm.verts.layers.float.new("_DAMAGE")
        node_bms[node.name] = nbm
        node_slots[node.name] = []

    for part in spec.parts:
        if (lod == "high" and not part.high) or (lod == "low" and not part.low):
            continue
        if part.node not in nodes:
            raise KeyError(f"{part.name}: unknown node {part.node!r}")
        pbm = bmesh.new()
        pbm.loops.layers.uv.verify()
        part.build(pbm, lod)
        if lod == "high":
            bevel_shell(pbm, part.bevel, part.bevel_segments, spec.high_bevel_angle_deg)
            tile = part.uv_tile or material_tile(part.material, spec)
            box_project_uv(pbm, pbm.faces, tile)
            mat = high_material(part.material, spec)
            before = len(pbm.faces)
            pbm, slot_names = apply_cutters(pbm, mat, part.cutters, spec)
            print(f"    high part {part.name}: {before} -> {len(pbm.faces)} faces")
        else:
            slot_names = [f"{spec.asset_id}_{nodes[part.node].atlas}"]
            if part.low_cutters:
                pbm, _ = apply_cutters(pbm, bpy.data.materials[slot_names[0]], part.low_cutters, spec)
        slots = node_slots[part.node]
        index_map: list[int] = []
        for slot_name in slot_names:
            if slot_name not in slots:
                slots.append(slot_name)
            index_map.append(slots.index(slot_name))
        append_bmesh(
            node_bms[part.node],
            pbm,
            lambda i, m=index_map: m[min(i, len(m) - 1)],
            smooth=True,
            damage=damage_function(part, spec) if lod == "low" else None,
        )
        pbm.free()

    objects: dict[str, bpy.types.Object] = {}
    for node in spec.nodes:
        nbm = node_bms[node.name]
        if not nbm.faces:
            nbm.free()
            continue
        if lod == "low":
            bmesh.ops.dissolve_degenerate(nbm, dist=1e-6, edges=list(nbm.edges))
            bmesh.ops.triangulate(nbm, faces=list(nbm.faces), quad_method="BEAUTY", ngon_method="BEAUTY")
            bmesh.ops.dissolve_degenerate(nbm, dist=1e-6, edges=list(nbm.edges))
            bmesh.ops.triangulate(nbm, faces=[f for f in nbm.faces if len(f.verts) > 3], quad_method="BEAUTY", ngon_method="BEAUTY")
            slivers = [f for f in nbm.faces if f.calc_area() < 1e-11]
            if slivers:
                raise ValueError(f"{spec.asset_id}/{node.name}: {len(slivers)} zero-area low triangles remain")
        else:
            bmesh.ops.triangulate(nbm, faces=[f for f in nbm.faces if len(f.verts) > 4], ngon_method="BEAUTY")
        flipped = flipped_overlaps(nbm)
        if flipped:
            raise ValueError(f"{spec.asset_id}/{lod}/{node.name}: {flipped} back-facing triangles overlap their neighbours")
        me = bpy.data.meshes.new(f"{spec.asset_id}_{lod}_{node.name}")
        for slot_name in node_slots[node.name]:
            if lod == "high":
                me.materials.append(bpy.data.materials[slot_name])
            else:
                me.materials.append(low_material_placeholder(slot_name))
        # Vertices are authored in world space; move them into pivot-local space.
        px, py, pz = node.pivot
        if any(abs(c) > 0 for c in node.pivot):
            for v in nbm.verts:
                v.co -= Vector((px, py, pz))
        nbm.to_mesh(me)
        nbm.free()
        me.set_sharp_from_angle(angle=math.radians(40.0 if lod == "low" else 50.0))
        obj_name = node.name if lod == "low" else f"{spec.asset_id}_high_{node.name}"
        ob = bpy.data.objects.new(obj_name, me)
        collection.objects.link(ob)
        ob.location = node.pivot
        objects[node.name] = ob
    bpy.context.view_layer.update()
    return objects


def flipped_overlaps(bm: bmesh.types.BMesh, area_eps: float = 1e-9) -> int:
    """Count faces sharing an edge with a coplanar, opposite-facing, overlapping neighbour."""
    bm.normal_update()
    count = 0
    for e in bm.edges:
        if len(e.link_faces) != 2:
            continue
        f0, f1 = e.link_faces
        if f0.calc_area() < area_eps or f1.calc_area() < area_eps or f0.normal.dot(f1.normal) > -0.999:
            continue
        a, b = (v.co for v in e.verts)
        axis = (b - a).normalized()
        o0 = next(v.co for v in f0.verts if v not in e.verts) - a
        o1 = next(v.co for v in f1.verts if v not in e.verts) - a
        p0, p1 = o0 - axis * o0.dot(axis), o1 - axis * o1.dot(axis)
        if p0.dot(p1) > 0.0:  # both third vertices on the same side: the faces fold onto each other
            count += 1
    return count


def low_material_placeholder(name: str) -> bpy.types.Material:
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    return bpy.data.materials.new(name)


def tri_count(objects: Iterable[bpy.types.Object]) -> int:
    total = 0
    for ob in objects:
        ob.data.calc_loop_triangles()
        total += len(ob.data.loop_triangles)
    return total


# ---------------------------------------------------------------------------
# UV unwrap & packing
# ---------------------------------------------------------------------------


def _select_only(objs: Sequence[bpy.types.Object]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def unwrap_atlas(objs: Sequence[bpy.types.Object], size: int, margin_px: int) -> None:
    _select_only(objs)
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(60.0),
        margin_method="FRACTION",
        island_margin=0.0,
        area_weight=0.0,
        correct_aspect=True,
        scale_to_bounds=False,
    )
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(
        udim_source="CLOSEST_UDIM",
        rotate=True,
        rotate_method="CARDINAL",
        scale=True,
        merge_overlap=False,
        margin_method="FRACTION",
        margin=(margin_px + 2) / size,
        shape_method="CONCAVE",
    )
    bpy.ops.object.mode_set(mode="OBJECT")


def manual_uv(ob: bpy.types.Object, fn: Callable[[Vector], tuple[float, float]]) -> None:
    me = ob.data
    uv = me.uv_layers.active or me.uv_layers.new(name="UVMap")
    world = ob.matrix_world
    for loop in me.loops:
        co = world @ me.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = fn(co)


# ---------------------------------------------------------------------------
# Cycles baking
# ---------------------------------------------------------------------------


def configure_cycles(samples: int) -> str:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    backend = "CPU"
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        metal = [d for d in prefs.devices if d.type == "METAL"]
        for d in prefs.devices:
            d.use = d.type == "METAL"
        if metal:
            scene.cycles.device = "GPU"
            backend = f"METAL ({metal[0].name})"
    except TypeError:
        scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.seed = 0
    return backend


def _image_np(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf.reshape((h, w, 4))[::-1].copy()  # top-left (glTF 'rd') orientation


def bake_pass(
    spec: AssetSpec,
    atlas: AtlasSpec,
    low_objs: Sequence[bpy.types.Object],
    high_objs: Sequence[bpy.types.Object],
    high_mats: Sequence[bpy.types.Material],
    pass_name: str,
    samples: int,
) -> np.ndarray:
    scene = bpy.context.scene
    scene.cycles.samples = samples
    img = bpy.data.images.new(
        f"TWK_bake_{atlas.name}_{pass_name}", atlas.size, atlas.size, alpha=True, float_buffer=True
    )
    img.colorspace_settings.name = "Non-Color"
    img.generated_color = (0.0, 0.0, 0.0, 0.0)
    low_mat = bpy.data.materials[f"{spec.asset_id}_{atlas.name}"]
    nt = low_mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.name = "TWK_bake_target"
    tex.image = img
    nt.nodes.active = tex
    set_high_pass(high_mats, pass_name)
    bake_type = {"basecolor": "EMIT", "orm": "EMIT", "emissive": "EMIT", "aofloor": "EMIT", "normal": "NORMAL", "ao": "AO"}[
        pass_name
    ]
    # No Cycles gutter: alpha stays a true island mask; dilate_fill() builds the gutter.
    margin = 0
    for idx, low in enumerate(low_objs):
        bpy.ops.object.select_all(action="DESELECT")
        for h in high_objs:
            h.select_set(True)
        low.select_set(True)
        bpy.context.view_layer.objects.active = low
        bpy.ops.object.bake(
            type=bake_type,
            use_selected_to_active=True,
            cage_extrusion=spec.cage_extrusion,
            max_ray_distance=spec.max_ray_distance,
            margin=margin,
            margin_type="EXTEND",
            use_clear=idx == 0,
            normal_space="TANGENT",
            normal_r="POS_X",
            normal_g="POS_Y",
            normal_b="POS_Z",
            target="IMAGE_TEXTURES",
        )
    set_high_pass(high_mats, None)
    data = _image_np(img)
    nt.nodes.remove(tex)
    bpy.data.images.remove(img)
    return data


def uv_island_mask(objs: Sequence[bpy.types.Object], size: int) -> np.ndarray:
    """Rasterize every low triangle's UV0 into a top-left (H, W) coverage mask (texel centers)."""
    mask = np.zeros((size, size), dtype=bool)
    for ob in objs:
        me = ob.data
        me.calc_loop_triangles()
        uv = me.uv_layers.active.data
        for tri in me.loop_triangles:
            pts = np.array([uv[i].uv[:] for i in tri.loops], dtype=np.float64)
            px = pts[:, 0] * size - 0.5
            py = (1.0 - pts[:, 1]) * size - 0.5
            x0, x1 = max(0, int(np.floor(px.min()))), min(size - 1, int(np.ceil(px.max())))
            y0, y1 = max(0, int(np.floor(py.min()))), min(size - 1, int(np.ceil(py.max())))
            if x1 < x0 or y1 < y0:
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            (ax, bx, cx), (ay, by, cy) = px, py
            den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(den) < 1e-12:
                continue
            w0 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / den
            w1 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / den
            inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w0 + w1 <= 1 + 1e-6)
            mask[y0 : y1 + 1, x0 : x1 + 1] |= inside
    return mask


def dilate_fill(rgb: np.ndarray, mask: np.ndarray, iterations: int, fallback: np.ndarray) -> np.ndarray:
    filled = rgb.copy()
    known = mask.copy()
    for _ in range(iterations):
        if known.all():
            break
        acc = np.zeros_like(filled)
        cnt = np.zeros(known.shape, dtype=np.float32)
        for axis, shift in ((0, 1), (0, -1), (1, 1), (1, -1)):
            k = np.roll(known, shift, axis=axis)
            acc += np.roll(filled, shift, axis=axis) * k[..., None]
            cnt += k
        grow = (~known) & (cnt > 0)
        filled[grow] = acc[grow] / cnt[grow][:, None]
        known |= grow
    filled[~known] = fallback
    return filled


def condition_normals(nrm_rgb: np.ndarray, mask: np.ndarray, max_tilt_deg: float = 34.0) -> np.ndarray:
    """Renormalize, smoothly cap tilt, lightly blur and dilate so UASTC keeps unit normals."""
    n = nrm_rgb * 2.0 - 1.0
    n = dilate_fill(n, mask, 24, np.array([0.0, 0.0, 1.0], dtype=np.float32))
    length = np.linalg.norm(n, axis=-1, keepdims=True)
    n = n / np.maximum(length, 1e-6)
    n[..., 2] = np.maximum(n[..., 2], 0.05)
    xy = n[..., :2]
    slope = np.linalg.norm(xy, axis=-1, keepdims=True) / np.maximum(n[..., 2:3], 1e-6)
    max_slope = math.tan(math.radians(max_tilt_deg))
    capped = max_slope * np.tanh(slope / max_slope)
    scale = np.where(slope > 1e-8, capped / np.maximum(slope, 1e-8), 1.0)
    n = np.concatenate([xy * scale / np.maximum(n[..., 2:3], 1e-6), np.ones_like(n[..., 2:3])], axis=-1)
    for _ in range(2):
        for axis in (0, 1):
            n = (np.roll(n, 1, axis=axis) + 2.0 * n + np.roll(n, -1, axis=axis)) * 0.25
    n = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
    return float_to_u8(n * 0.5 + 0.5)


def pick_samples(img: np.ndarray, mask: np.ndarray, count: int = 4, tolerance: int = 16) -> list[dict[str, Any]]:
    """Deterministic low-variance interior sample points for decoded-pixel reference checks."""
    f = img.astype(np.float32)
    var = np.zeros(mask.shape, dtype=np.float32)
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            var += np.abs(np.roll(np.roll(f, dy, 0), dx, 1) - f).sum(-1)
    inner = mask.copy()
    for dy in (-3, 0, 3):
        for dx in (-3, 0, 3):
            inner &= np.roll(np.roll(mask, dy, 0), dx, 1)
    h, w = mask.shape
    samples: list[dict[str, Any]] = []
    for gy, gx in ((1, 1), (1, 3), (3, 1), (3, 3), (2, 2)):
        if len(samples) >= count:
            break
        y0, y1 = (gy - 1) * h // 4, (gy + 1) * h // 4
        x0, x1 = (gx - 1) * w // 4, (gx + 1) * w // 4
        region_mask = inner[y0:y1, x0:x1]
        if not region_mask.any():
            continue
        region_var = np.where(region_mask, var[y0:y1, x0:x1], np.inf)
        idx = int(np.argmin(region_var))
        y, x = divmod(idx, x1 - x0)
        y, x = y + y0, x + x0
        samples.append(
            {"x": int(x), "y": int(y), "rgb": [int(c) for c in img[y, x, :3]], "tolerance": tolerance}
        )
    return samples


# ---------------------------------------------------------------------------
# KTX2 encode + decoded verification
# ---------------------------------------------------------------------------

DEFAULT_AO_FLOOR = 0.35  # custom materials without an explicit art-bible ao_floor
AO_MARGIN = 0.03  # source headroom above each material floor for UASTC block drift
ROLE_SUFFIX = {"basecolor": "_baseColor", "normal": "_normal", "orm": "_orm", "emissive": "_emissive"}


class NormalGateError(ValueError):
    def __init__(self, name: str, coords: np.ndarray, decoded: np.ndarray) -> None:
        y, x = coords[0]
        super().__init__(
            f"{name}: {len(coords)} decoded normals fail the unit/B>=127 gate, first at "
            f"({x}, {y}) = {tuple(int(c) for c in decoded[y, x])}"
        )
        self.coords = coords


def flatten_blocks(arr: np.ndarray, coords: np.ndarray, amount: float = 0.35) -> np.ndarray:
    """Pull the 8x8 texel region around each failing UASTC block toward flat and renormalize."""
    n = arr.astype(np.float32) / 255.0 * 2.0 - 1.0
    h, w = arr.shape[:2]
    for y, x in {(int(cy) // 4 * 4, int(cx) // 4 * 4) for cy, cx in coords}:
        y0, y1, x0, x1 = max(0, y - 2), min(h, y + 6), max(0, x - 2), min(w, x + 6)
        region = n[y0:y1, x0:x1]
        region[..., :2] *= 1.0 - amount
        region /= np.maximum(np.linalg.norm(region, axis=-1, keepdims=True), 1e-6)
    return float_to_u8(n * 0.5 + 0.5)


class AoGateError(NormalGateError):
    def __init__(self, name: str, coords: np.ndarray, decoded: np.ndarray) -> None:
        y, x = coords[0]
        ValueError.__init__(
            self,
            f"{name}: {len(coords)} decoded ORM AO texels below their material floor, first at "
            f"({x}, {y}) = {int(decoded[y, x, 0])}",
        )
        self.coords = coords


def lift_ao_blocks(arr: np.ndarray, coords: np.ndarray, floor_u8: np.ndarray, step: int = 6) -> np.ndarray:
    """Raise ORM red in the 8x8 texel region around each failing UASTC block."""
    out = arr.copy()
    h, w = arr.shape[:2]
    for y, x in {(int(cy) // 4 * 4, int(cx) // 4 * 4) for cy, cx in coords}:
        y0, y1, x0, x1 = max(0, y - 2), min(h, y + 6), max(0, x - 2), min(w, x + 6)
        region = out[y0:y1, x0:x1, 0].astype(np.int32)
        target = floor_u8[y0:y1, x0:x1].astype(np.int32) + int(AO_MARGIN * 255) + step
        out[y0:y1, x0:x1, 0] = np.clip(np.maximum(region + step, target), 0, 255).astype(np.uint8)
    return out


def masked_blur(values: np.ndarray, mask: np.ndarray, passes: int) -> np.ndarray:
    """Binomial blur that only averages texels inside the UV island mask (no gutter bleed)."""
    v = np.where(mask, values, 0.0).astype(np.float32)
    w = mask.astype(np.float32)
    for _ in range(passes):
        for axis in (0, 1):
            v = (np.roll(v, 1, axis=axis) + 2.0 * v + np.roll(v, -1, axis=axis)) * 0.25
            w = (np.roll(w, 1, axis=axis) + 2.0 * w + np.roll(w, -1, axis=axis)) * 0.25
    return np.where(mask, v / np.maximum(w, 1e-6), values)


def encode_and_verify(
    png: Path,
    ktx: Path,
    role: str,
    samples: list[dict[str, Any]],
    source: np.ndarray,
    ao_floor_u8: np.ndarray | None = None,
) -> dict[str, Any]:
    from encode_ktx2 import encode_ktx2  # type: ignore[import-not-found]
    from ktx2 import DEFAULT_KTX, checked_ktx, decode_ktx2  # type: ignore[import-not-found]

    if ktx.exists():
        ktx.unlink()
    info = encode_ktx2(png, ktx, role=role)
    data = ktx.read_bytes()
    decoded = np.frombuffer(decode_ktx2(checked_ktx(DEFAULT_KTX), data), dtype=np.uint8)
    h, w = source.shape[:2]
    decoded = decoded.reshape((h, w, 4))[..., :3]
    report: dict[str, Any] = {"max_abs_error": int(np.abs(decoded.astype(int) - source.astype(int)).max())}
    if role == "normal":
        v = decoded.astype(np.float32) / 255.0 * 2.0 - 1.0
        length = np.sqrt((v * v).sum(-1))
        bad = (decoded[..., 2] < 127) | (length < 0.88) | (length > 1.12)
        report["normal_len_min"] = round(float(length.min()), 4)
        report["normal_len_max"] = round(float(length.max()), 4)
        if bad.any():
            raise NormalGateError(ktx.name, np.argwhere(bad), decoded)
    if role == "orm" and ao_floor_u8 is not None:
        low = decoded[..., 0] < ao_floor_u8
        report["decoded_ao_min"] = int(decoded[..., 0].min())
        if low.any():
            raise AoGateError(ktx.name, np.argwhere(low), decoded)
    for s in samples:
        got = decoded[s["y"], s["x"]]
        if any(abs(int(g) - e) > s["tolerance"] for g, e in zip(got, s["rgb"], strict=True)):
            raise ValueError(f"{ktx.name}: decoded sample {s} -> {tuple(int(c) for c in got)}")
    info["verify"] = report
    return info


# ---------------------------------------------------------------------------
# GLB post-processing
# ---------------------------------------------------------------------------


def read_glb(path: Path) -> tuple[dict[str, Any], bytes]:
    data = path.read_bytes()
    json_len = int.from_bytes(data[12:16], "little")
    doc = json.loads(data[20 : 20 + json_len])
    bin_start = 20 + json_len
    bin_len = int.from_bytes(data[bin_start : bin_start + 4], "little")
    return doc, data[bin_start + 8 : bin_start + 8 + bin_len]


def write_glb(path: Path, doc: dict[str, Any], binary: bytes) -> bytes:
    payload = json.dumps(doc, separators=(",", ":"), sort_keys=False).encode()
    payload += b" " * (-len(payload) % 4)
    binary += b"\0" * (-len(binary) % 4)
    total = 12 + 8 + len(payload) + 8 + len(binary)
    out = (
        b"glTF"
        + (2).to_bytes(4, "little")
        + total.to_bytes(4, "little")
        + len(payload).to_bytes(4, "little")
        + b"JSON"
        + payload
        + len(binary).to_bytes(4, "little")
        + b"BIN\0"
        + binary
    )
    path.write_bytes(out)
    return out


def finalize_glb(
    path: Path,
    material_maps: dict[str, dict[str, str]],
    socket_names: Iterable[str],
    material_factors: dict[str, dict[str, Any]],
) -> bytes:
    doc, binary = read_glb(path)
    images: list[dict[str, Any]] = []
    textures: list[dict[str, Any]] = []
    tex_index: dict[str, int] = {}

    def texture_for(uri: str) -> int:
        if uri not in tex_index:
            images.append({"uri": uri, "mimeType": "image/ktx2"})
            textures.append({"sampler": 0, "extensions": {"KHR_texture_basisu": {"source": len(images) - 1}}})
            tex_index[uri] = len(textures) - 1
        return tex_index[uri]

    for mat in doc.get("materials", []):
        name = mat["name"]
        maps = material_maps.get(name)
        if maps is None:
            raise ValueError(f"{path.name}: exported material {name!r} has no atlas maps")
        factors = material_factors.get(name, {})
        new: dict[str, Any] = {"name": name}
        pbr: dict[str, Any] = {"metallicFactor": 1.0 if "orm" in maps else 0.0, "roughnessFactor": 1.0}
        if "basecolor" in maps:
            pbr["baseColorTexture"] = {"index": texture_for(maps["basecolor"])}
        if "orm" in maps:
            orm = texture_for(maps["orm"])
            pbr["metallicRoughnessTexture"] = {"index": orm}
            new["occlusionTexture"] = {"index": orm}
        new["pbrMetallicRoughness"] = pbr
        if "normal" in maps:
            new["normalTexture"] = {"index": texture_for(maps["normal"])}
        if "emissive" in maps:
            new["emissiveTexture"] = {"index": texture_for(maps["emissive"])}
            new["emissiveFactor"] = [1.0, 1.0, 1.0]
            strength = factors.get("emissive_strength")
            if strength and strength != 1.0:
                new["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": strength}}
        mat.clear()
        mat.update(new)
    doc["images"] = images
    doc["textures"] = textures
    doc["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}]
    used = {"KHR_texture_basisu"}
    if any("extensions" in m for m in doc.get("materials", [])):
        used.add("KHR_materials_emissive_strength")
    doc["extensionsUsed"] = sorted(used)
    doc["extensionsRequired"] = ["KHR_texture_basisu"]
    sockets = set(socket_names)
    for node in doc["nodes"]:
        extras = node.pop("extras", None)
        if node.get("name") in sockets:
            node["extras"] = {"socket": True}
        elif extras:
            node["extras"] = extras
    return write_glb(path, doc, binary)


# ---------------------------------------------------------------------------
# Low-poly textured preview materials (PNG maps) for renders and the low .blend
# ---------------------------------------------------------------------------


def wire_low_material(mat: bpy.types.Material, pngs: dict[str, Path], emission_strength: float) -> None:
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.name = "Material Output"
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "Principled BSDF"
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Emission Strength"].default_value = 0.0

    def image(role: str) -> Any:
        img = bpy.data.images.load(str(pngs[role]), check_existing=True)
        img.colorspace_settings.name = "sRGB" if role in ("basecolor", "emissive") else "Non-Color"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.interpolation = "Linear"
        return node

    if "basecolor" in pngs:
        nt.links.new(image("basecolor").outputs["Color"], bsdf.inputs["Base Color"])
    if "orm" in pngs:
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(image("orm").outputs["Color"], sep.inputs["Color"])
        if "basecolor" in pngs:
            # Preview the runtime AO response by darkening base color with ORM red.
            mul = nt.nodes.new("ShaderNodeMix")
            mul.data_type = "RGBA"
            mul.blend_type = "MULTIPLY"
            mul.inputs[0].default_value = 1.0
            nt.links.new(bsdf.inputs["Base Color"].links[0].from_socket, mul.inputs[6])
            nt.links.new(sep.outputs["Red"], mul.inputs[7])
            nt.links.new(mul.outputs[2], bsdf.inputs["Base Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    else:
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = 1.0
    if "normal" in pngs:
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(image("normal").outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if "emissive" in pngs:
        nt.links.new(image("emissive").outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength


# ---------------------------------------------------------------------------
# Renders
# ---------------------------------------------------------------------------


def _world_bounds(objs: Iterable[bpy.types.Object]) -> tuple[Vector, Vector]:
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for ob in objs:
        for corner in ob.bound_box:
            p = ob.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, p))
            hi = Vector(map(max, hi, p))
    return lo, hi


def setup_studio(scene: bpy.types.Scene, lo: Vector, hi: Vector) -> dict[str, bpy.types.Object]:
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 560
    scene.render.resolution_y = 420
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.use_stamp = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    scene.view_settings.look = "None"
    try:
        scene.eevee.taa_render_samples = 48
    except AttributeError:
        pass
    world = bpy.data.worlds.new("TWK_StudioWorld")
    scene.world = world
    wnt = world.node_tree
    bg = next(n for n in wnt.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = srgb_hex_to_linear("#9a9ca3")
    bg.inputs["Strength"].default_value = 0.35
    world.light_settings.distance = 0.05

    size = max((hi - lo).length, 0.05)
    center = (lo + hi) * 0.5
    rigs: dict[str, bpy.types.Object] = {}

    def area(name: str, loc: Vec3, energy: float, scale: float) -> None:
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy * size * size
        data.size = scale * size
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        ob.location = center + Vector(loc) * size
        direction = center - ob.location
        ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        rigs[name] = ob

    area("TWK_key", (-1.4, -1.8, 2.2), 420.0, 1.2)
    area("TWK_fill", (2.0, -1.0, 0.8), 120.0, 1.6)
    area("TWK_rim", (0.6, 2.2, 1.6), 200.0, 1.0)
    area("TWK_under", (0.0, -0.4, -2.0), 70.0, 1.6)

    ground_me = bpy.data.meshes.new("TWK_ground")
    gbm = bmesh.new()
    s = size * 6
    box(gbm, (center.x, center.y, lo.z - 0.0012 - 0.0005), (s, s, 0.0024))
    gbm.to_mesh(ground_me)
    gbm.free()
    ground = bpy.data.objects.new("TWK_ground", ground_me)
    scene.collection.objects.link(ground)
    gmat = bpy.data.materials.new("TWK_ground_mat")
    gb = gmat.node_tree.nodes["Principled BSDF"]
    gb.inputs["Base Color"].default_value = srgb_hex_to_linear("#b9b6ae")
    gb.inputs["Roughness"].default_value = 0.85
    ground_me.materials.append(gmat)
    rigs["ground"] = ground

    cam_data = bpy.data.cameras.new("TWK_cam")
    cam = bpy.data.objects.new("TWK_cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam_data.clip_start = 0.001
    cam_data.clip_end = 100.0
    rigs["camera"] = cam
    return rigs


def place_camera(cam: bpy.types.Object, view: ViewSpec, lo: Vector, hi: Vector) -> None:
    center = Vector(view.target) if view.target is not None else (lo + hi) * 0.5
    radius = (hi - lo).length * 0.5
    cam.data.lens = view.lens
    fov = 2.0 * math.atan(cam.data.sensor_width / (2.0 * view.lens))
    dist = radius / math.sin(fov * 0.5 * 0.75) * view.distance_scale
    az = math.radians(view.azimuth_deg)
    el = math.radians(view.elevation_deg)
    direction = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = center + direction * dist
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()


def render_view(scene: bpy.types.Scene, path: Path) -> np.ndarray:
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(str(path))
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    arr = buf.reshape((h, w, 4))[::-1, :, :3]
    return float_to_u8(arr)


def compose_sheet(
    title: str,
    rows: list[tuple[str, list[np.ndarray]]],
    col_labels: list[str],
    path: Path,
) -> bytes:
    tile_h, tile_w = rows[0][1][0].shape[:2]
    header = 44
    label_h = 22
    pad = 6
    width = pad + len(col_labels) * (tile_w + pad)
    height = header + len(rows) * (tile_h + label_h + pad) + pad
    canvas = np.full((height, width, 3), 26, dtype=np.uint8)
    draw_text(canvas, title, pad + 4, 12, color=(236, 222, 196), scale=3)
    for r, (row_label, tiles) in enumerate(rows):
        y = header + r * (tile_h + label_h + pad)
        for c, tile in enumerate(tiles):
            x = pad + c * (tile_w + pad)
            draw_text(canvas, f"{row_label} | {col_labels[c]}", x + 2, y + 4, scale=2)
            canvas[y + label_h : y + label_h + tile_h, x : x + tile_w] = tile
    return write_png_rgb(path, canvas)


# ---------------------------------------------------------------------------
# Manifest / provenance helpers
# ---------------------------------------------------------------------------


def file_record(path: Path, base: Path) -> dict[str, Any]:
    data = path.read_bytes()
    return {"file": path.relative_to(base).as_posix(), "bytes": len(data), "sha256": sha256_bytes(data)}


def upsert_json_list(path: Path, key: str, records: list[dict[str, Any]], match: Callable[[dict[str, Any]], bool]) -> None:
    doc = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if key == "manifest":
        doc.setdefault("version", 1)
        models = [m for m in doc.get("models", []) if not match(m)]
        textures = [t for t in doc.get("textures", []) if not match(t)]
        for rec in records:
            (models if rec["file"].endswith(".glb") else textures).append(rec)
        doc["models"] = sorted(models, key=lambda m: m["id"])
        doc["textures"] = sorted(textures, key=lambda t: t["file"])
        ordered = {"version": doc["version"], "models": doc["models"], "textures": doc["textures"]}
        path.write_text(json.dumps(ordered, indent=2) + "\n", encoding="utf-8")
    else:
        raise ValueError(key)


def biome_format(paths: Sequence[Path]) -> None:
    biome = REPO_ROOT / "node_modules" / ".bin" / "biome"
    if not biome.exists():
        print("[warn] biome not installed; skipping JSON format")
        return
    subprocess.run([str(biome), "format", "--write", *map(str, paths)], cwd=REPO_ROOT, check=True, capture_output=True)


def clean_env() -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def run_validator(manifest: Path) -> str:
    python = shutil.which("python3", path="/opt/homebrew/bin:/usr/local/bin:/usr/bin") or "python3"
    proc = subprocess.run(
        [python, str(SCRIPTS_DIR / "validate_glbs.py"), "--manifest", str(manifest)],
        cwd=REPO_ROOT,
        env=clean_env(),
        capture_output=True,
        text=True,
        timeout=1800,
    )
    output = (proc.stdout + proc.stderr).strip()
    if proc.returncode != 0:
        raise RuntimeError(f"validate_glbs.py failed for {manifest}:\n{output}")
    return output


def glb_world_bounds(path: Path) -> dict[str, Any]:
    from validate_glbs import Glb, transform_point  # type: ignore[import-not-found]

    glb = Glb(path.read_bytes())
    poses, _ = glb.scene()
    per_node: dict[str, tuple[list[float], list[float]]] = {}
    points: dict[str, list[tuple[float, float, float]]] = {}
    lo = [1e9] * 3
    hi = [-1e9] * 3
    for index, pose in poses.items():
        node = glb.doc["nodes"][index]
        if "mesh" not in node:
            continue
        nlo = [1e9] * 3
        nhi = [-1e9] * 3
        for prim in glb.doc["meshes"][node["mesh"]]["primitives"]:
            for p in glb.read(prim["attributes"]["POSITION"], "VEC3", (5126,)):
                w = transform_point(pose, p)
                points.setdefault(node.get("name", str(index)), []).append(w)
                for i in range(3):
                    nlo[i] = min(nlo[i], w[i])
                    nhi[i] = max(nhi[i], w[i])
        per_node[node.get("name", str(index))] = (nlo, nhi)
        for i in range(3):
            lo[i] = min(lo[i], nlo[i])
            hi[i] = max(hi[i], nhi[i])
    socket_pos = {
        glb.doc["nodes"][i]["name"]: list(transform_point(p, (0.0, 0.0, 0.0)))
        for i, p in poses.items()
        if glb.doc["nodes"][i].get("extras", {}).get("socket") is True
    }
    return {"min": lo, "max": hi, "nodes": per_node, "points": points, "sockets": socket_pos}


def to_gltf(p: Sequence[float]) -> list[float]:
    return [round(p[0], 6), round(p[2], 6), round(-p[1], 6)]


# ---------------------------------------------------------------------------
# Main pipeline
# ---------------------------------------------------------------------------


def parse_flags() -> dict[str, Any]:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    flags: dict[str, Any] = {"geometry_only": False, "skip_renders": False, "skip_validate": False}
    for arg in argv:
        if arg == "--geometry-only":
            flags["geometry_only"] = True
        elif arg == "--skip-renders":
            flags["skip_renders"] = True
        elif arg == "--skip-validate":
            flags["skip_validate"] = True
        else:
            raise SystemExit(f"unknown flag {arg}")
    return flags


def run_asset(spec: AssetSpec) -> None:
    flags = parse_flags()
    t0 = time.perf_counter()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    scene = bpy.context.scene
    scene.name = spec.asset_id
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "METERS"

    out_dir = STRUCTURES_DIR / spec.asset_id
    tex_dir = out_dir / "textures"
    render_dir = STRUCTURES_DIR / "renders"
    for d in (out_dir, tex_dir, render_dir):
        d.mkdir(parents=True, exist_ok=True)

    high_col = bpy.data.collections.new(f"{spec.asset_id}_high")
    low_col = bpy.data.collections.new(f"{spec.asset_id}_low")
    scene.collection.children.link(high_col)
    scene.collection.children.link(low_col)

    for atlas in spec.atlases:
        low_material_placeholder(f"{spec.asset_id}_{atlas.name}")
    high_objs = build_lod(spec, "high", high_col)
    low_objs = build_lod(spec, "low", low_col)

    # Socket empties + node parenting (low hierarchy is what ships).
    empties: dict[str, bpy.types.Object] = {}
    for sock in spec.sockets:
        empty = bpy.data.objects.new(sock.name, None)
        empty.empty_display_type = "ARROWS"
        empty.empty_display_size = 0.01
        low_col.objects.link(empty)
        empty.location = sock.position
        empties[sock.name] = empty
    for node in spec.nodes:
        if node.parent and node.name in low_objs:
            parent = empties.get(node.parent) or low_objs[node.parent]
            child = low_objs[node.name]
            child.parent = parent
            child.location = Vector(node.pivot) - Vector(parent.location)
    for sock in spec.sockets:
        if sock.parent:
            parent = empties.get(sock.parent) or low_objs[sock.parent]
            empties[sock.name].parent = parent
            empties[sock.name].location = Vector(sock.position) - Vector(parent.location)
    bpy.context.view_layer.update()

    tris = tri_count(low_objs.values())
    high_tris = tri_count(high_objs.values())
    print(f"[{spec.asset_id}] low tris={tris} (budget {spec.tri_budget}), high tris={high_tris}")
    if tris > spec.tri_budget:
        raise ValueError(f"{spec.asset_id}: {tris} low tris exceed budget {spec.tri_budget}")
    if len(spec.atlases) > spec.material_budget:
        raise ValueError(f"{spec.asset_id}: {len(spec.atlases)} materials exceed budget {spec.material_budget}")

    # UVs per atlas.
    atlas_by_name = {a.name: a for a in spec.atlases}
    atlas_objs: dict[str, list[bpy.types.Object]] = {a.name: [] for a in spec.atlases}
    for node in spec.nodes:
        if node.name in low_objs:
            atlas_objs[node.atlas].append(low_objs[node.name])
    for node in spec.nodes:
        if node.manual_uv and node.name in low_objs:
            manual_uv(low_objs[node.name], node.manual_uv)
            if node.name in high_objs:
                manual_uv(high_objs[node.name], node.manual_uv)
    for atlas in spec.atlases:
        objs = [
            o for o in atlas_objs[atlas.name] if not next(n for n in spec.nodes if n.name == o.name).manual_uv
        ]
        if objs:
            unwrap_atlas(objs, atlas.size, max(4, atlas.size // 256))

    if flags["geometry_only"]:
        _quick_export_check(spec, low_objs, empties, out_dir)
        print(f"[{spec.asset_id}] geometry-only pass done in {time.perf_counter() - t0:.1f}s")
        return

    # ---- Bakes ------------------------------------------------------------
    backend = configure_cycles(8)
    world = bpy.data.worlds.new("TWK_BakeWorld")
    scene.world = world
    world.light_settings.distance = spec.ao_distance
    for ob in low_objs.values():
        for attr in ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter", "visible_shadow"):
            setattr(ob, attr, False)
    node_atlas = {n.name: n.atlas for n in spec.nodes}
    unbaked_high = [ob for name, ob in high_objs.items() if not next(a for a in spec.atlases if a.name == node_atlas[name]).baked]
    for ob in unbaked_high:
        for attr in ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter", "visible_shadow"):
            setattr(ob, attr, False)
    for node_name, euler in spec.bake_pose.items():
        for objs in (high_objs, low_objs):
            objs[node_name].rotation_euler = euler
    bpy.context.view_layer.update()
    high_mats = sorted({slot.material for ob in high_objs.values() for slot in ob.material_slots}, key=lambda m: m.name)
    texture_records: list[dict[str, Any]] = []
    material_maps: dict[str, dict[str, str]] = {}
    material_pngs: dict[str, dict[str, Path]] = {}
    bake_report: dict[str, Any] = {"backend": backend, "atlases": {}}
    for atlas in spec.atlases:
        mat_name = f"{spec.asset_id}_{atlas.name}"
        tb = time.perf_counter()
        if atlas.baked:
            objs = atlas_objs[atlas.name]
            sources = [ob for name, ob in high_objs.items() if node_atlas[name] == atlas.name]
            base = bake_pass(spec, atlas, objs, sources, high_mats, "basecolor", 8)
            mask = uv_island_mask(objs, atlas.size)
            orm_lin = bake_pass(spec, atlas, objs, sources, high_mats, "orm", 8)
            nrm = bake_pass(spec, atlas, objs, sources, high_mats, "normal", 8)
            ao_geo = bake_pass(spec, atlas, objs, sources, high_mats, "ao", 256)[..., 0]
            floor_map = bake_pass(spec, atlas, objs, sources, high_mats, "aofloor", 1)[..., 0]
            emis = (
                bake_pass(spec, atlas, objs, sources, high_mats, "emissive", 8)
                if "emissive" in atlas.roles
                else None
            )
            ao_geo = masked_blur(np.clip(ao_geo, 0.0, 1.0), mask, 2)
            # Texels whose bake ray missed every high surface read 0; fill them from hit neighbours.
            floor_hit = mask & (floor_map > 0.2)
            floor_map = dilate_fill(floor_map[..., None], floor_hit, 64, np.array([DEFAULT_AO_FLOOR]))[..., 0]
            # Validator/decode gate per texel: int(floor*255), matching validate_glbs orm_ranges rounding.
            ao_floor_u8 = (floor_map * 255.0 + 1e-4).astype(np.int32)
            mean_rgb = base[mask][:, :3].mean(0) if mask.any() else np.array([0.2, 0.2, 0.2])
            base_rgb = dilate_fill(base[..., :3] * (0.85 + 0.15 * ao_geo[..., None]), mask, 24, mean_rgb)
            orm = orm_lin[..., :3].copy()
            # Library cavity AO x baked geometric AO, remapped onto each material's art-bible floor.
            occlusion = orm[..., 0] * (0.45 + 0.55 * ao_geo)
            src_floor = np.minimum(floor_map + AO_MARGIN, 1.0)
            orm[..., 0] = src_floor + (1.0 - src_floor) * np.clip(occlusion, 0.0, 1.0)
            orm = dilate_fill(np.clip(orm, 0.0, 1.0), mask, 24, np.array([1.0, 0.85, 0.0]))
            maps: dict[str, np.ndarray] = {
                "basecolor": float_to_u8(linear_to_srgb_np(base_rgb)),
                "orm": float_to_u8(orm),
                "normal": condition_normals(nrm[..., :3], mask),
            }
            if emis is not None:
                maps["emissive"] = float_to_u8(linear_to_srgb_np(dilate_fill(emis[..., :3], mask, 24, np.zeros(3))))
            coverage = float(mask.mean())
            ao_stats = {
                "geo_ao_mean": round(float(ao_geo[mask].mean()), 4),
                "geo_ao_p05": round(float(np.percentile(ao_geo[mask], 5)), 4),
                "orm_ao_min": round(float(orm[..., 0].min()), 4),
                "ao_floors": sorted({round(float(f), 2) for f in floor_map[mask]}),
                "orm_ao_mean": round(float(orm[..., 0][mask].mean()), 4),
            }
        else:
            assert atlas.generated is not None
            maps = atlas.generated(atlas.size)
            mask = np.ones((atlas.size, atlas.size), dtype=bool)
            coverage = 1.0
            ao_stats = {}
            ao_floor_u8 = None
        material_maps[mat_name] = {}
        material_pngs[mat_name] = {}
        atlas_report: dict[str, Any] = {"size": atlas.size, "coverage": round(coverage, 4), **ao_stats, "maps": {}}
        for role in atlas.roles:
            arr = maps[role]
            stem = f"{spec.asset_id}_{atlas.name}{ROLE_SUFFIX[role]}"
            png = tex_dir / f"{stem}.png"
            ktx = tex_dir / f"{stem}.ktx2"
            repairs = 0
            while True:
                write_png_rgb(png, arr)
                samples = pick_samples(arr, mask, tolerance=16 if role != "emissive" else 20)
                gate = ao_floor_u8 if role == "orm" and atlas.baked else None
                try:
                    info = encode_and_verify(png, ktx, role, samples, arr, ao_floor_u8=gate)
                    break
                except NormalGateError as error:
                    repairs += 1
                    if repairs > 12:
                        raise
                    if isinstance(error, AoGateError):
                        print(f"[{spec.asset_id}] {error}; lifting AO in {len(error.coords)} texels (pass {repairs})")
                        arr = lift_ao_blocks(arr, error.coords, ao_floor_u8)
                    else:
                        print(f"[{spec.asset_id}] {error}; flattening {len(error.coords)} texel blocks (pass {repairs})")
                        arr = flatten_blocks(arr, error.coords)
            info["verify"]["block_repairs"] = repairs
            rel = ktx.relative_to(STRUCTURES_DIR).as_posix()
            record: dict[str, Any] = {
                "file": rel,
                "role": role,
                "width": atlas.size,
                "height": atlas.size,
                "sha256": info["sha256"],
                "samples": samples,
            }
            if role == "orm" and atlas.baked:
                record["orm_ranges"] = {"ao": [round(float(ao_floor_u8[mask].min()) / 255.0 + 1e-4, 4), 1.0]}
            texture_records.append(record)
            material_maps[mat_name][role] = ktx.relative_to(out_dir).as_posix()
            material_pngs[mat_name][role] = png
            atlas_report["maps"][role] = {
                "png": file_record(png, STRUCTURES_DIR),
                "ktx2": {"file": rel, "bytes": info["bytes"], "sha256": info["sha256"]},
                "decode_check": info["verify"],
            }
        atlas_report["bake_seconds"] = round(time.perf_counter() - tb, 2)
        bake_report["atlases"][atlas.name] = atlas_report
        print(f"[{spec.asset_id}] atlas {atlas.name}: coverage {coverage:.3f} {ao_stats} ({atlas_report['bake_seconds']}s)")

    for node_name in spec.bake_pose:
        for objs in (high_objs, low_objs):
            objs[node_name].rotation_euler = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()

    # ---- Low preview materials (PNG-backed) ---------------------------------
    for atlas in spec.atlases:
        mat_name = f"{spec.asset_id}_{atlas.name}"
        wire_low_material(bpy.data.materials[mat_name], material_pngs[mat_name], spec.emission_render_strength)
        if not atlas.baked:
            for name, ob in high_objs.items():
                if node_atlas[name] == atlas.name:
                    ob.data.materials.clear()
                    ob.data.materials.append(bpy.data.materials[mat_name])
    for ob in [*low_objs.values(), *unbaked_high]:
        for attr in ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter", "visible_shadow"):
            setattr(ob, attr, True)

    # ---- Export -----------------------------------------------------------
    glb_path = out_dir / f"{spec.asset_id}.glb"
    export_glb(spec, low_objs, empties, glb_path)
    factors = {f"{spec.asset_id}_{a.name}": {} for a in spec.atlases}
    glb_bytes = finalize_glb(glb_path, material_maps, [s.name for s in spec.sockets], factors)
    bounds = glb_world_bounds(glb_path)
    problems = spec.dimension_check(bounds) if spec.dimension_check else []
    for sock in spec.sockets:
        want = to_gltf(sock.position)
        got = bounds["sockets"].get(sock.name)
        if got is None or math.dist(got, want) > 1e-5:
            problems.append(f"socket {sock.name}: exported {got}, expected {want}")
    if problems:
        raise ValueError(f"{spec.asset_id}: dimension/socket contract failures:\n  " + "\n  ".join(problems))
    print(f"[{spec.asset_id}] GLB bounds min={[round(v, 4) for v in bounds['min']]} max={[round(v, 4) for v in bounds['max']]}")

    # ---- Renders ----------------------------------------------------------
    render_records: dict[str, Any] = {}
    if not flags["skip_renders"]:
        set_high_pass(high_mats, None)
        for mat in high_mats:
            bsdf = mat.node_tree.nodes["Principled BSDF"]
            if bsdf.inputs["Emission Strength"].default_value > 0:
                bsdf.inputs["Emission Strength"].default_value = spec.emission_render_strength
        render_records = render_sheet(spec, high_objs, low_objs, render_dir)
        for mat in high_mats:
            bsdf = mat.node_tree.nodes["Principled BSDF"]
            if bsdf.inputs["Emission Strength"].default_value > 0:
                bsdf.inputs["Emission Strength"].default_value = 1.0

    # ---- Blend sources (reopens the main file; bpy references are invalid afterwards) ----
    high_blend = out_dir / f"{spec.asset_id}_high.blend"
    low_blend = out_dir / f"{spec.asset_id}_low.blend"
    save_lod_blends(high_col.name, low_col.name, high_blend, low_blend)

    # ---- Manifest + provenance --------------------------------------------
    manifest_path = STRUCTURES_DIR / "manifest.json"
    model_record: dict[str, Any] = {
        "id": spec.asset_id,
        "asset_class": spec.asset_class,
        "lod": 0,
        "file": glb_path.relative_to(STRUCTURES_DIR).as_posix(),
        "sha256": sha256_bytes(glb_bytes),
        "limits": {
            "triangles": spec.tri_budget,
            "materials": spec.material_budget,
            "bones": 0,
            "sockets": len(spec.sockets),
            "texture_size": max(a.size for a in spec.atlases),
        },
        "material_textures": {
            name: {role: f"{spec.asset_id}/{path}" for role, path in roles.items()}
            for name, roles in material_maps.items()
        },
    }
    if spec.sockets:
        model_record["sockets"] = {
            s.name: {
                **({"parent": s.parent} if s.parent else {}),
                "position": to_gltf(s.position),
                "tolerance": s.tolerance,
            }
            for s in spec.sockets
        }
    if spec.planar_nodes:
        model_record["planar_primitives"] = [
            {"node": n, "primitive": 0, "max_degrees": 2} for n in spec.planar_nodes
        ]
    prefix = f"{spec.asset_id}/"
    upsert_json_list(
        manifest_path,
        "manifest",
        [model_record, *texture_records],
        lambda r: r.get("id") == spec.asset_id or str(r.get("file", "")).startswith(prefix),
    )

    provenance_path = STRUCTURES_DIR / "provenance.json"
    prov = json.loads(provenance_path.read_text(encoding="utf-8")) if provenance_path.exists() else {}
    prov.setdefault("schemaVersion", 1)
    prov["blenderVersion"] = bpy.app.version_string
    prov.setdefault("assets", {})
    gen_files = [spec.generator, Path(__file__).resolve(), BLENDER_DIR / "materials.py"]
    prov["assets"][spec.asset_id] = {
        "display_name": spec.display_name,
        "asset_class": spec.asset_class,
        "generator": [file_record(p, REPO_ROOT) for p in gen_files],
        "command": (
            "/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup "
            f"--python-exit-code 1 --python {spec.generator.relative_to(REPO_ROOT).as_posix()}"
        ),
        "measured": {
            "low_triangles": tris,
            "high_triangles": high_tris,
            "materials": len(spec.atlases),
            "nodes": [n.name for n in spec.nodes if n.name in low_objs],
            "sockets": {s.name: to_gltf(s.position) for s in spec.sockets},
            "gltf_bounds_min": [round(v, 5) for v in bounds["min"]],
            "gltf_bounds_max": [round(v, 5) for v in bounds["max"]],
        },
        "budgets": {"triangles": spec.tri_budget, "materials": spec.material_budget, "texture_size": max(a.size for a in spec.atlases)},
        "bake": {
            **bake_report,
            "cage_extrusion": spec.cage_extrusion,
            "max_ray_distance": spec.max_ray_distance,
            "ao_distance": spec.ao_distance,
        },
        "glb": file_record(glb_path, STRUCTURES_DIR),
        "blend_sources": {
            "high": file_record(high_blend, STRUCTURES_DIR),
            "low": file_record(low_blend, STRUCTURES_DIR),
        },
        "renders": render_records,
        "notes": spec.notes,
        "elapsed_seconds": round(time.perf_counter() - t0, 1),
    }
    prov["assets"] = dict(sorted(prov["assets"].items()))
    provenance_path.write_text(json.dumps(prov, indent=2) + "\n", encoding="utf-8")
    biome_format([manifest_path, provenance_path])

    if not flags["skip_validate"]:
        print(run_validator(manifest_path))
    print(f"[{spec.asset_id}] done in {time.perf_counter() - t0:.1f}s")


def export_glb(
    spec: AssetSpec,
    low_objs: dict[str, bpy.types.Object],
    empties: dict[str, bpy.types.Object],
    path: Path,
) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for ob in [*low_objs.values(), *empties.values()]:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = next(iter(low_objs.values()))
    kwargs: dict[str, Any] = {
        "filepath": str(path),
        "export_format": "GLB",
        "use_selection": True,
        "use_active_scene": True,
        "export_image_format": "NONE",
        "export_texcoords": True,
        "export_normals": True,
        "export_tangents": True,
        "export_materials": "EXPORT",
        "export_extras": False,
        "export_yup": True,
        "export_apply": True,
        "export_attributes": spec.damage_attribute,
        "export_animations": False,
        "export_cameras": False,
        "export_lights": False,
        "export_vertex_color": "NONE",
    }
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError:
        kwargs.pop("export_vertex_color")
        bpy.ops.export_scene.gltf(**kwargs)


def _quick_export_check(
    spec: AssetSpec, low_objs: dict[str, bpy.types.Object], empties: dict[str, bpy.types.Object], out_dir: Path
) -> None:
    tmp = Path(bpy.app.tempdir or "/tmp") / f"{spec.asset_id}_geometry_check.glb"
    export_glb(spec, low_objs, empties, tmp)
    doc, _ = read_glb(tmp)
    for node in doc["nodes"]:
        if node.get("name") in {s.name for s in spec.sockets}:
            node["extras"] = {"socket": True}
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            missing = {"POSITION", "NORMAL", "TEXCOORD_0", "TANGENT"} - prim["attributes"].keys()
            if missing:
                raise ValueError(f"{mesh['name']}: missing attributes {missing}")
    binary = read_glb(tmp)[1]
    write_glb(tmp, doc, binary)
    bounds = glb_world_bounds(tmp)
    problems = spec.dimension_check(bounds) if spec.dimension_check else []
    print(f"[{spec.asset_id}] bounds min={[round(v, 4) for v in bounds['min']]} max={[round(v, 4) for v in bounds['max']]}")
    for name, (lo, hi) in sorted(bounds["nodes"].items()):
        print(f"    node {name}: min={[round(v, 4) for v in lo]} max={[round(v, 4) for v in hi]}")
    print(f"    sockets={bounds['sockets']}")
    print(f"    attributes={sorted({k for m in doc['meshes'] for p in m['primitives'] for k in p['attributes']})}")
    from validate_glbs import Glb, check_overlap, cross, subtract, unit  # type: ignore[import-not-found]

    glb = Glb(tmp.read_bytes())
    poses, _ = glb.scene()
    faces = []
    from validate_glbs import transform_point  # type: ignore[import-not-found]

    for index, pose in poses.items():
        node = glb.doc["nodes"][index]
        if "mesh" not in node:
            continue
        for pid, prim in enumerate(glb.doc["meshes"][node["mesh"]]["primitives"]):
            pos = glb.read(prim["attributes"]["POSITION"], "VEC3", (5126,))
            idx = [i for (i,) in glb.read(prim["indices"], "SCALAR", (5121, 5123, 5125))]
            pts = [transform_point(pose, p) for p in pos]
            for t in range(0, len(idx), 3):
                tri = (pts[idx[t]], pts[idx[t + 1]], pts[idx[t + 2]])
                faces.append((tri, unit(cross(subtract(tri[1], tri[0]), subtract(tri[2], tri[0]))), f"{node['name']}/{pid}/{t // 3}"))
    try:
        check_overlap(faces)
        print("    coplanar overlap check: PASS")
    except ValueError as error:
        by_label = {label: tri for tri, _, label in faces}
        detail = [
            f"{label}: {[[round(c, 5) for c in p] for p in by_label[label]]}"
            for label in str(error).split(": ", 1)[1].split(" and ")
            if label in by_label
        ]
        problems.append(f"{error} -> {detail}")
    if problems:
        raise ValueError(f"{spec.asset_id}: geometry contract failures:\n  " + "\n  ".join(problems))


def render_sheet(
    spec: AssetSpec,
    high_objs: dict[str, bpy.types.Object],
    low_objs: dict[str, bpy.types.Object],
    render_dir: Path,
) -> dict[str, Any]:
    scene = bpy.context.scene
    lo, hi = _world_bounds(low_objs.values())
    rigs = setup_studio(scene, lo, hi)
    tmp_dir = Path(bpy.app.tempdir or "/tmp") / f"twk_{spec.asset_id}_renders"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    rows: list[tuple[str, list[np.ndarray]]] = []
    stats: dict[str, Any] = {}
    for lod, objs, other in (("HIGH", high_objs, low_objs), ("LOW", low_objs, high_objs)):
        for ob in objs.values():
            ob.hide_render = False
        for ob in other.values():
            ob.hide_render = True
        tiles = []
        for view in spec.views:
            rigs["ground"].hide_render = not view.ground
            place_camera(rigs["camera"], view, lo, hi)
            tile = render_view(scene, tmp_dir / f"{lod}_{view.name}.png")
            tiles.append(tile)
            stats[f"{lod.lower()}_{view.name}_mean"] = round(float(tile.mean()), 2)
            if tile.mean() < 8:
                raise ValueError(f"{spec.asset_id}: {lod} {view.name} render is black")
        rows.append((lod, tiles))
    sheet = render_dir / f"{spec.asset_id}_high_vs_low.png"
    compose_sheet(
        f"{spec.display_name} - HIGH (CYCLES PROCEDURAL SOURCE) VS LOW (BAKED RUNTIME) - EEVEE",
        rows,
        [v.name.upper() for v in spec.views],
        sheet,
    )
    for name in ("TWK_key", "TWK_fill", "TWK_rim", "TWK_under", "ground", "camera"):
        ob = rigs[name]
        data = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        if data is not None:
            if isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
            elif isinstance(data, bpy.types.Light):
                bpy.data.lights.remove(data)
            elif isinstance(data, bpy.types.Camera):
                bpy.data.cameras.remove(data)
    for ob in [*high_objs.values(), *low_objs.values()]:
        ob.hide_render = False
    return {"sheet": file_record(sheet, STRUCTURES_DIR), "views": [v.name for v in spec.views], "tile_means": stats}


def save_lod_blends(high_col: str, low_col: str, high_path: Path, low_path: Path) -> None:
    """Save `<asset>_high.blend` and `<asset>_low.blend`, each holding only its LOD collection."""
    full = Path(bpy.app.tempdir or "/tmp") / "twk_full_scene.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(full), compress=False, relative_remap=False)
    for keep, drop, path in ((high_col, low_col, high_path), (low_col, high_col, low_path)):
        bpy.ops.wm.open_mainfile(filepath=str(full), load_ui=False)
        collection = bpy.data.collections[drop]
        for ob in list(collection.all_objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.collections.remove(collection)
        bpy.context.scene.name = keep
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
        if path.exists():
            path.unlink()
        bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True, relative_remap=True, copy=True)
    full.unlink()


def deterministic_rng(seed: str) -> random.Random:
    return random.Random(int(hashlib.sha256(seed.encode()).hexdigest()[:16], 16))
