"""Deterministic Blender 5.2.2 LTS generator for the Table War XR Orc Marauder (P3-T7b).

Also hosts the shared dismemberment-ready enemy kit imported by `blender/gen_troll.py`:

- Organic skin is a metaball field authored in archetype-height units (`H`), polygonized at
  high resolution (bake source), decimated once (runtime mesh), then bisected along the exact
  `src/physics/ragdoll-pool.ts` joint seam planes. Torso and limbs therefore share identical
  seam rings; every part is sealed watertight with a domed gore/bone cap island.
- Armour, cloth and weapons are closed shells (skin-conforming plates or `gen_weapons.py`
  sweeps/lathes/slabs) owned by exactly one anatomical part.
- Rig: exactly six bones (`torso` root, `head`, `arm_l`, `arm_r`, `leg_l`, `leg_r`) whose
  heads sit on the ragdoll joint anchors with identity rest rotation. Each `mesh_*` is skinned
  100 % to its own bone. Five `stump_*` caps are rigid children of the `torso` joint and ship
  hidden (`extras.visible = false` + `KHR_node_visibility`).
- Six in-place NLA clips at 30 fps (`idle`, `run`, `climb_edge` = 0.8 s, `attack_wall`,
  `attack_keep`, `flinch`); gameplay code owns root translation and facing.
- One 1024 px Cycles-baked texture set (baseColor / normal / ORM / emissive) per enemy,
  encoded to UASTC KTX2 through `scripts/assets/encode_ktx2.py`, bound through required
  `KHR_texture_basisu`, validated with `scripts/validate_glbs.py`, and reviewed through
  turntable, dismembered-pose and climb_edge sheets rendered from the re-imported GLB.

Headless invocation (never attach to a live Blender session):

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_orc.py -- [--preview] [--skip-renders]
"""

from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import math
import struct
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

import gen_weapons as wpn
import materials as lib

REPO_ROOT = BLENDER_DIR.parent
ENEMIES_DIR = REPO_ROOT / "assets-source" / "enemies"
MANIFEST_PATH = ENEMIES_DIR / "manifest.t7b.json"
MANIFEST_ORDER: tuple[str, ...] = ("orc_marauder", "troll_brute")
TEX_SIZE = wpn.TEX_SIZE
ATLAS_MARGIN_PX = 4  # 1 px gutter survives to mip 2; 8 px halves fill on many small character islands
FPS = 30
MB_THRESHOLD = 0.6
MB_STIFFNESS = 4.0  # tight blending so hanging arms and parted legs never fuse with the torso
MB_SURFACE_K = math.sqrt(1.0 - (MB_THRESHOLD / MB_STIFFNESS) ** (1.0 / 3.0))  # surface / element radius
BONES: tuple[str, ...] = ("torso", "head", "arm_l", "arm_r", "leg_l", "leg_r")
LIMBS: tuple[str, ...] = ("head", "arm_l", "arm_r", "leg_l", "leg_r")
STUMP_FOR: dict[str, str] = {
    "head": "stump_neck",
    "arm_l": "stump_shoulder_l",
    "arm_r": "stump_shoulder_r",
    "leg_l": "stump_hip_l",
    "leg_r": "stump_hip_r",
}
CLIPS: tuple[str, ...] = ("idle", "run", "climb_edge", "attack_wall", "attack_keep", "flinch")
HIP_N = (0.242535625, -0.9701425)

Vec3 = tuple[float, float, float]
to_blender = wpn.to_blender


# ---------------------------------------------------------------------------
# Joint seam planes (glTF space, units of H) — src/physics/ragdoll-pool.ts JOINT_SPECS
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Seam:
    part: str
    anchor: Vec3  # torso joint anchor = torso body centre (0, 0.6 H, 0) + torsoAnchorRatio
    normal: Vec3  # seamNormalLocal, pointing from torso toward the limb


SEAMS: dict[str, Seam] = {
    "head": Seam("head", (0.0, 0.78, 0.0), (0.0, 1.0, 0.0)),
    "arm_l": Seam("arm_l", (0.15, 0.74, 0.0), (1.0, 0.0, 0.0)),
    "arm_r": Seam("arm_r", (-0.15, 0.74, 0.0), (-1.0, 0.0, 0.0)),
    "leg_l": Seam("leg_l", (0.11, 0.42, 0.0), (HIP_N[0], HIP_N[1], 0.0)),
    "leg_r": Seam("leg_r", (-0.11, 0.42, 0.0), (-HIP_N[0], HIP_N[1], 0.0)),
}
BONE_HEAD: dict[str, Vec3] = {"torso": (0.0, 0.60, 0.0), **{p: s.anchor for p, s in SEAMS.items()}}




# ---------------------------------------------------------------------------
# Metaball skin authoring (glTF space, units of H; mirrored across X by default)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Blob:
    kind: str  # "ball" | "capsule" | "ellipsoid"
    a: Vec3
    r: float | Vec3  # surface radius (ball/capsule) or ellipsoid surface radii (x, y, z)
    b: Vec3 | float | None = None  # capsule end (or radius when written Blob("capsule", a, b, r))
    rot: tuple[Vec3, float] | None = None  # ellipsoid rotation (glTF axis, radians)
    mirror: bool = True
    negative: bool = False

    def __post_init__(self) -> None:
        # Capsules read naturally as Blob("capsule", a, b, r): accept that positional order.
        if self.kind == "capsule" and isinstance(self.r, tuple) and not isinstance(self.b, tuple):
            r, b = self.b, self.r
            object.__setattr__(self, "r", r)
            object.__setattr__(self, "b", b)


def _mirror(blob: Blob) -> Blob:
    flip = lambda v: (-v[0], v[1], v[2])
    rot = None if blob.rot is None else ((blob.rot[0][0], -blob.rot[0][1], -blob.rot[0][2]), blob.rot[1])
    return Blob(blob.kind, flip(blob.a), blob.r, None if blob.b is None else flip(blob.b), rot, False, blob.negative)


def expand_blobs(blobs: list[Blob]) -> list[Blob]:
    out: list[Blob] = []
    for blob in blobs:
        out.append(blob)
        if blob.mirror and (abs(blob.a[0]) > 1e-9 or (blob.b is not None and abs(blob.b[0]) > 1e-9)):
            out.append(_mirror(blob))
    return out


def field_mesh(name: str, blobs: list[Blob], h_out: float, resolution: float) -> bmesh.types.BMesh:
    """Polygonize the metaball field in units of H (Blender clamps metaball resolution to >= 5 mm,
    far too coarse at tabletop scale), then scale to `h_out` meters. Returns a glTF-space bmesh."""
    h = 1.0
    mb = bpy.data.metaballs.new(name)
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = MB_THRESHOLD
    for blob in blobs:
        el = mb.elements.new()
        el.stiffness = MB_STIFFNESS
        el.use_negative = blob.negative
        a = to_blender(tuple(c * h for c in blob.a))
        if blob.kind == "ball":
            el.type = "BALL"
            el.radius = float(blob.r) * h / MB_SURFACE_K
            el.co = a
        elif blob.kind == "capsule":
            b = to_blender(tuple(c * h for c in blob.b))
            el.type = "CAPSULE"
            el.radius = float(blob.r) * h / MB_SURFACE_K
            el.size_x = max((b - a).length * 0.5, 1e-5)
            el.co = (a + b) * 0.5
            el.rotation = Vector((1.0, 0.0, 0.0)).rotation_difference((b - a).normalized())
        else:
            rx, ry, rz = (c * h for c in blob.r)
            big = max(rx, ry, rz)
            el.type = "ELLIPSOID"
            el.radius = big / MB_SURFACE_K
            el.size_x, el.size_y, el.size_z = rx / big, rz / big, ry / big  # glTF (x, y, z) -> Blender (x, z, y)
            el.co = a
            if blob.rot is not None:
                el.rotation = Quaternion(to_blender(blob.rot[0]).normalized(), blob.rot[1])
    obj = bpy.data.objects.new(name, mb)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)
    bmesh.ops.transform(bm, matrix=Matrix.Scale(h_out, 4) @ wpn.GLTF_TO_BLENDER.inverted(), verts=list(bm.verts))
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=resolution * h_out * 1e-3)
    bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method="BEAUTY", ngon_method="BEAUTY")
    bm.faces.index_update()
    clean_shell(bm)
    if not all(e.is_manifold for e in bm.edges):
        raise ValueError(f"{name}: metaball field is not a closed manifold")
    return bm


def clean_shell(bm: bmesh.types.BMesh, min_faces: int = 60) -> None:
    """Drop duplicate-vertex-set face pairs ("pillows") and tiny loose components left by polygonization/collapse."""
    bm.verts.index_update()
    seen: dict[frozenset[int], list[bmesh.types.BMFace]] = {}
    for f in bm.faces:
        seen.setdefault(frozenset(v.index for v in f.verts), []).append(f)
    dupes = [f for group in seen.values() if len(group) > 1 for f in group]
    if dupes:
        bmesh.ops.delete(bm, geom=dupes, context="FACES")
    bm.faces.ensure_lookup_table()
    visited: set[int] = set()
    small: list[bmesh.types.BMFace] = []
    for f0 in bm.faces:
        if f0.index in visited:
            continue
        stack, comp = [f0], []
        visited.add(f0.index)
        while stack:
            f = stack.pop()
            comp.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g.index not in visited:
                        visited.add(g.index)
                        stack.append(g)
        if len(comp) < min_faces:
            small.extend(comp)
    if small:
        bmesh.ops.delete(bm, geom=small, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    # A removed pillow leaves a two-edge slit; weld its endpoints shut (merge duplicate verts, then dissolve).
    for _ in range(3):
        holes = [e for e in bm.edges if e.is_boundary]
        if not holes:
            break
        bmesh.ops.remove_doubles(bm, verts=list({v for e in holes for v in e.verts}), dist=1e-5)
        holes = [e for e in bm.edges if e.is_boundary]
        if holes:
            bmesh.ops.holes_fill(bm, edges=holes, sides=8)
            bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context="EDGES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.faces.index_update()


def decimate(bm: bmesh.types.BMesh, target_tris: int, symmetric: bool, closed: bool = True) -> bmesh.types.BMesh:
    """Quadric-collapse a glTF-space bmesh to about `target_tris` triangles (consumes `bm`).

    Collapse occasionally pinches a non-manifold edge; deterministic ratio nudges retry until clean.
    """
    mesh = bpy.data.meshes.new("_dec")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("_dec", mesh)
    bpy.context.scene.collection.objects.link(obj)
    mod = obj.modifiers.new("dec", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.use_collapse_triangulate = True
    mod.use_symmetry = symmetric
    mod.symmetry_axis = "X"
    base = min(1.0, target_tris / max(1, len(mesh.polygons)))
    out = None
    for attempt in range(12):
        mod.ratio = base * (1.0 + 0.013 * attempt)
        bpy.context.view_layer.update()
        out = bmesh.new()
        out.from_object(obj, bpy.context.evaluated_depsgraph_get())
        bmesh.ops.triangulate(out, faces=list(out.faces))
        clean_shell(out, min_faces=60 if closed else 0)
        if not closed or all(e.is_manifold for e in out.edges):
            break
        out.free()
        out = None
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    if out is None:
        raise ValueError("decimation never produced a closed manifold")
    return out


# ---------------------------------------------------------------------------
# Enemy specification
# ---------------------------------------------------------------------------

PaintFn = Callable[[str, Vector, Vector], str]  # (part, glTF centre in H units, normal) -> material key
ShellFn = Callable[[wpn.PartBuilder, "ShellCtx"], None]


@dataclass
class ShellCtx:
    """Context handed to shell builders: archetype height and the skin surface for conforming."""

    h: float
    hi: bool
    skin: bmesh.types.BMesh
    bvh: BVHTree


@dataclass(frozen=True)
class ShellSpec:
    name: str
    part: str
    material: str
    build: ShellFn


@dataclass
class EnemySpec:
    asset_id: str
    title: str
    height: float
    tri_budget: int
    materials: dict[str, wpn.MatRecipe | FlatRecipe]
    orm_ranges: dict[str, tuple[tuple[float, float], tuple[float, float], tuple[float, float]]]
    blobs: list[Blob]
    paint: PaintFn
    shells: list[ShellSpec]
    seeds: dict[str, Vec3]
    gates: dict[str, float]
    skin_tris: int
    stump_bone: dict[str, bool]
    seams: dict[str, Seam] = field(default_factory=dict)
    hi_resolution: float = 0.0065  # metaball grid in units of H
    seal_dome: float = 0.30
    cap_dome: float = 0.22
    proc_tile: float = 0.35  # skin procedural tile in units of H
    cage: float = 0.008  # bake cage extrusion in units of H
    max_ray: float = 0.02
    ao_distance: float = 0.07
    gore_key: str = "gore"
    skin_key: str = "skin"
    bone_key: str = "bone"
    weapon_part: str = "arm_r"
    notes: dict[str, str] = field(default_factory=dict)


def material_keys(spec: EnemySpec) -> list[str]:
    return list(spec.materials)


def orm_range(spec: EnemySpec, key: str) -> tuple[tuple[float, float], tuple[float, float], tuple[float, float]]:
    if key in spec.orm_ranges:
        return spec.orm_ranges[key]
    s = lib.MATERIAL_SPECS[lib.resolve_material_id(spec.materials[key].lib_id)]
    return s.ao_range, s.roughness_range, s.metallic_range


# ---------------------------------------------------------------------------
# Skin-conforming shell primitives
# ---------------------------------------------------------------------------


def plate(
    g: wpn.PartBuilder,
    ctx: ShellCtx,
    planes: list[tuple[Vec3, Vec3]],
    offset: float,
    thick: float,
    *,
    tile: float = 0.05,
    keep: Callable[[Vector], bool] | None = None,
    lo_faces: int = 0,
) -> None:
    """Closed armour/strap shell: skin patch clipped by half-spaces (keep side = +normal), offset and solidified.

    Plane points and all distances are in units of H.
    """
    h = ctx.h
    bm = ctx.skin.copy()
    for co, no in planes:
        c, n = Vector(co) * h, Vector(no).normalized()
        geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=c, plane_no=n, dist=h * 1e-4, clear_inner=True)
    if keep is not None:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f.calc_center_median() / h)], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    if not bm.faces:
        bm.free()
        raise ValueError("plate region is empty")
    if not ctx.hi and lo_faces and len(bm.faces) > lo_faces:
        bm = decimate(bm, lo_faces, symmetric=False, closed=False)
        if not bm.faces:
            raise ValueError("plate vanished during decimation")
    bm.normal_update()
    off_a, off_b = g.new_island(), g.new_island()
    outer: dict[int, bmesh.types.BMVert] = {}
    inner: dict[int, bmesh.types.BMVert] = {}
    uvs: dict[int, tuple[float, float]] = {}
    for v in bm.verts:
        n = v.normal.normalized()
        outer[v.index] = g.vert(v.co + n * (offset + thick) * h)
        inner[v.index] = g.vert(v.co + n * offset * h)
    avg_n = sum((f.normal for f in bm.faces), Vector()).normalized()
    tan = avg_n.cross(Vector((0.0, 1.0, 0.0)))
    if tan.length < 1e-3:
        tan = avg_n.cross(Vector((1.0, 0.0, 0.0)))
    tan.normalize()
    bit = avg_n.cross(tan).normalized()
    for v in bm.verts:
        uvs[v.index] = (v.co.dot(tan), v.co.dot(bit))
    for f in bm.faces:
        ids = [v.index for v in f.verts]
        th = tile * h
        g.face([outer[i] for i in ids], [(off_a + uvs[i][0], uvs[i][1]) for i in ids], [(uvs[i][0] / th, uvs[i][1] / th) for i in ids])
        rev = ids[::-1]
        g.face([inner[i] for i in rev], [(off_b - uvs[i][0], uvs[i][1]) for i in rev], [(-uvs[i][0] / th, uvs[i][1] / th) for i in rev])
    rim = [e for e in bm.edges if e.is_boundary]
    acc = 0.0
    off_r = g.new_island()
    t = thick * h
    for e in rim:
        loop = next(lp for lp in e.link_faces[0].loops if lp.edge == e)
        a, b = loop.vert, loop.link_loop_next.vert
        ln = (b.co - a.co).length
        g.face(
            [outer[b.index], outer[a.index], inner[a.index], inner[b.index]],
            [(off_r + acc + ln, t), (off_r + acc, t), (off_r + acc, 0.0), (off_r + acc + ln, 0.0)],
            [((acc + ln) / (tile * h), t / (tile * h)), (acc / (tile * h), t / (tile * h)), (acc / (tile * h), 0.0), ((acc + ln) / (tile * h), 0.0)],
        )
        acc += ln + 0.002 * h
        if acc > 0.25 * h:
            off_r, acc = g.new_island(), 0.0
    bm.free()


def cast_radius(ctx: ShellCtx, origin: Vector, direction: Vector, fallback: float) -> float:
    hit = ctx.bvh.ray_cast(origin, direction, 2.0 * ctx.h)
    return (hit[0] - origin).length if hit[0] is not None else fallback


def band(
    g: wpn.PartBuilder,
    ctx: ShellCtx,
    center: Vec3,
    axis: Vec3,
    width: float,
    offset: float,
    thick: float,
    *,
    seg_lo: int = 10,
    seg_hi: int = 40,
    up: Vec3 = (0.0, 0.0, 1.0),
    tile: float = 0.05,
) -> None:
    """Closed strap/belt/bracer ring hugging the skin around `axis` (units of H)."""
    h = ctx.h
    c = Vector(center) * h
    a = Vector(axis).normalized()
    up_v = Vector(up)
    n0 = (up_v - a * up_v.dot(a)).normalized()
    b0 = a.cross(n0)
    seg = seg_hi if ctx.hi else seg_lo
    nominal = 0.05 * h
    radii: dict[int, float] = {}

    def radial(th: float, p: Vector, rx: float) -> float:
        key = round(th * 1e6)
        if key not in radii:
            d = n0 * math.cos(th) + b0 * math.sin(th)
            radii[key] = cast_radius(ctx, c, d, nominal)
        layer = (rx / nominal) - 1.0  # 0 = inner wall, 1 = outer wall
        return (radii[key] + (offset + thick * layer) * h) / rx

    w = width * h * 0.5
    prof = [(-w, nominal), (-w, 2 * nominal), (w, 2 * nominal), (w, nominal), (-w, nominal)]
    wpn.lathe(g, tuple(c), tuple(a), prof, seg, tile=tile * h, up=tuple(n0), radial=radial)


# ---------------------------------------------------------------------------
# Seam splitting: gated plane bisects + seeded flood fill + domed watertight caps
# ---------------------------------------------------------------------------


@dataclass
class CapInfo:
    part: str
    limb: str
    center: Vector
    outward: Vector
    radius: float
    ring: list[Vector]
    faces: list[int] = field(default_factory=list)


@dataclass
class SplitResult:
    parts: dict[str, bmesh.types.BMesh]
    caps: dict[str, list[CapInfo]]


def _plane(spec: EnemySpec, limb: str, h: float) -> tuple[Vector, Vector]:
    seam = spec.seams.get(limb, SEAMS[limb])
    return Vector(seam.anchor) * h, Vector(seam.normal).normalized()


def _ordered_loops(bm: bmesh.types.BMesh) -> list[list[bmesh.types.BMVert]]:
    boundary = [e for e in bm.edges if e.is_boundary]
    adj: dict[int, list[bmesh.types.BMVert]] = {}
    for e in boundary:
        a, b = e.verts
        adj.setdefault(a.index, []).append(b)
        adj.setdefault(b.index, []).append(a)
    if any(len(v) != 2 for v in adj.values()):
        raise ValueError("seam boundary is not a set of simple loops")
    verts = {v.index: v for e in boundary for v in e.verts}
    seen: set[int] = set()
    loops: list[list[bmesh.types.BMVert]] = []
    for start in sorted(verts):
        if start in seen:
            continue
        loop = [verts[start]]
        seen.add(start)
        prev, cur = None, verts[start]
        while True:
            nxt = next(v for v in adj[cur.index] if prev is None or v.index != prev.index)
            if nxt.index == start:
                break
            loop.append(nxt)
            seen.add(nxt.index)
            prev, cur = cur, nxt
        loops.append(loop)
    return loops


def _cap(
    bm: bmesh.types.BMesh,
    loop: list[bmesh.types.BMVert],
    outward: Vector,
    dome: float,
    rows: int,
    cap_layer: Any,
) -> list[bmesh.types.BMFace]:
    """Seal a planar loop with a convex dome (`rows` intermediate rings + apex)."""
    pts = [v.co.copy() for v in loop]
    c = sum(pts, Vector()) / len(pts)
    r = sum((p - c).length for p in pts) / len(pts)
    faces: list[bmesh.types.BMFace] = []
    prev = loop
    for k in range(1, rows + 1):
        th = 0.5 * math.pi * k / (rows + 1)
        s, hgt = math.cos(th), math.sin(th)
        ring = [bm.verts.new(c + (p - c) * s + outward * (dome * r * hgt)) for p in pts]
        n = len(ring)
        for i in range(n):
            faces.append(bm.faces.new((prev[i], prev[(i + 1) % n], ring[(i + 1) % n], ring[i])))
        prev = ring
    apex = bm.verts.new(c + outward * (dome * r))
    n = len(prev)
    for i in range(n):
        faces.append(bm.faces.new((prev[i], prev[(i + 1) % n], apex)))
    for f in faces:
        f[cap_layer] = 1
    return faces


def split_skin(bm_src: bmesh.types.BMesh, spec: EnemySpec, h: float, hi: bool) -> SplitResult:
    bm = bm_src.copy()
    cut_edges: dict[str, set[bmesh.types.BMEdge]] = {}
    for limb in LIMBS:
        co, no = _plane(spec, limb, h)
        gate = spec.gates[limb] * h
        faces = [f for f in bm.faces if any((v.co - co).length < gate for v in f.verts)]
        edges = {e for f in faces for e in f.edges}
        verts = {v for f in faces for v in f.verts}
        res = bmesh.ops.bisect_plane(bm, geom=list(verts) + list(edges) + faces, plane_co=co, plane_no=no, dist=h * 2e-3)
        for ele in res["geom_cut"]:
            if isinstance(ele, bmesh.types.BMVert):
                ele.co -= no * (ele.co - co).dot(no)
        cut_edges[limb] = {e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)}
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.faces.ensure_lookup_table()
    bm.faces.index_update()

    # Components across every seam cut; seeds label the main regions, and stray pockets (decimation
    # folds that dip back across a seam plane) join the label they are surrounded by.
    all_cuts = set().union(*cut_edges.values())
    comp = [-1] * len(bm.faces)
    comps: list[list[int]] = []
    for f0 in bm.faces:
        if comp[f0.index] >= 0:
            continue
        cid = len(comps)
        comp[f0.index] = cid
        stack, members = [f0.index], [f0.index]
        while stack:
            f = bm.faces[stack.pop()]
            for e in f.edges:
                if e in all_cuts:
                    continue
                for g in e.link_faces:
                    if comp[g.index] < 0:
                        comp[g.index] = cid
                        stack.append(g.index)
                        members.append(g.index)
        comps.append(members)
    centers = [f.calc_center_median() for f in bm.faces]

    def nearest_face(p: Vector) -> int:
        return min(range(len(centers)), key=lambda i: (centers[i] - p).length)

    label: dict[int, str] = {}
    for part in BONES:
        cid = comp[nearest_face(Vector(spec.seeds[part]) * h)]
        if cid in label:
            raise ValueError(f"{spec.asset_id}: {part} and {label[cid]} seeds share one region ({'hi' if hi else 'lo'}); a seam does not separate them")
        label[cid] = part
    for _ in range(len(comps)):
        changed = False
        for cid, members in enumerate(comps):
            if cid in label:
                continue
            votes: dict[str, int] = {}
            for i in members:
                for e in bm.faces[i].edges:
                    for g in e.link_faces:
                        other = label.get(comp[g.index])
                        if other is not None and comp[g.index] != cid:
                            votes[other] = votes.get(other, 0) + 1
            if votes:
                label[cid] = max(sorted(votes), key=lambda k: votes[k])
                changed = True
        if not changed:
            break
    stray = [len(m) for cid, m in enumerate(comps) if cid not in label]
    if stray:
        raise ValueError(f"{spec.asset_id}: unlabeled skin regions {stray}")
    built_pockets = sum(len(m) for cid, m in enumerate(comps) if label[cid] and cid not in {comp[nearest_face(Vector(spec.seeds[p]) * h)] for p in BONES})
    if built_pockets > 0.01 * len(bm.faces):
        raise ValueError(f"{spec.asset_id}: {built_pockets} faces in stray pockets; seam planes cut through the wrong anatomy")
    owner = [label[comp[i]] for i in range(len(bm.faces))]

    parts: dict[str, bmesh.types.BMesh] = {}
    caps: dict[str, list[CapInfo]] = {}
    for part in BONES:
        pb = bm.copy()
        pb.faces.ensure_lookup_table()
        bmesh.ops.delete(pb, geom=[f for f in pb.faces if owner[f.index] != part], context="FACES")
        cap_layer = pb.faces.layers.int.new("cap")
        pb.verts.index_update()
        infos: list[CapInfo] = []
        for loop in _ordered_loops(pb):
            pts = [v.co.copy() for v in loop]
            c = sum(pts, Vector()) / len(pts)
            if part == "torso":
                limb = min(LIMBS, key=lambda name: (c - _plane(spec, name, h)[0]).length)
                outward = _plane(spec, limb, h)[1]
                dome, rows = spec.seal_dome, (3 if hi else 0)
            else:
                limb = part
                outward = -_plane(spec, limb, h)[1]
                dome, rows = spec.cap_dome, (5 if hi else 1)
            if abs(sum(((p - c).dot(outward)) for p in pts)) > len(pts) * h * 1e-3:
                raise ValueError(f"{spec.asset_id}/{part}: seam loop for {limb} is not planar")
            r = sum((p - c).length for p in pts) / len(pts)
            info = CapInfo(part, limb, c, outward, r, pts)
            info.bm_faces = _cap(pb, loop, outward, dome, rows, cap_layer)  # type: ignore[attr-defined]
            infos.append(info)
        bmesh.ops.recalc_face_normals(pb, faces=list(pb.faces))
        if not all(e.is_manifold for e in pb.edges):
            raise ValueError(f"{spec.asset_id}/{part}: split part is not watertight")
        want = 5 if part == "torso" else 1
        if len(infos) != want or len({i.limb for i in infos}) != want:
            found = [(i.limb, [round(c / h, 3) for c in i.center], round(i.radius / h, 3), len(i.ring)) for i in infos]
            raise ValueError(f"{spec.asset_id}/{part} ({'hi' if hi else 'lo'}): expected {want} seam loops, found {found}")
        pb.faces.index_update()
        for info in infos:
            info.faces = [f.index for f in info.bm_faces]  # type: ignore[attr-defined]
            del info.bm_faces  # type: ignore[attr-defined]
        parts[part] = pb
        caps[part] = infos
    bm.free()
    return SplitResult(parts, caps)


# ---------------------------------------------------------------------------
# Materials: shared library node groups evaluated tri-planar in object space
# (metaball skin has no authored UVs; shells reuse the same seamless projection)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class FlatRecipe:
    """Non-library flat material (eyes, mouth) with explicit ORM targets and optional glow."""

    base_hex: str
    ao: float
    roughness: float
    metallic: float
    emissive_hex: str | None = None


def _triplanar_core(nt: bpy.types.NodeTree, group: bpy.types.NodeTree, tile: float, scale: float) -> dict[str, Any]:
    tc = nt.nodes.new("ShaderNodeTexCoord")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    pos = nt.nodes.new("ShaderNodeVectorMath")
    pos.operation = "SCALE"
    nt.links.new(tc.outputs["Object"], pos.inputs[0])
    pos.inputs["Scale"].default_value = 1.0 / tile
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(pos.outputs["Vector"], sep.inputs["Vector"])
    nsep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Normal"], nsep.inputs["Vector"])
    weights = []
    for axis in ("X", "Y", "Z"):
        weights.append(lib._math(nt, "POWER", lib._math(nt, "ABSOLUTE", nsep.outputs[axis]), 4.0))
    total = lib._math(nt, "ADD", lib._math(nt, "ADD", weights[0], weights[1]), weights[2])
    weights = [lib._math(nt, "DIVIDE", w, total) for w in weights]
    cores = []
    for k, (ua, va) in enumerate((("Y", "Z"), ("X", "Z"), ("X", "Y"))):
        comb = nt.nodes.new("ShaderNodeCombineXYZ")
        nt.links.new(sep.outputs[ua], comb.inputs["X"])
        nt.links.new(sep.outputs[va], comb.inputs["Y"])
        comb.inputs["Z"].default_value = 0.0
        off = nt.nodes.new("ShaderNodeVectorMath")
        off.operation = "ADD"
        nt.links.new(comb.outputs["Vector"], off.inputs[0])
        off.inputs[1].default_value = (0.37 * k, 0.61 * k, 0.0)
        node = nt.nodes.new("ShaderNodeGroup")
        node.node_tree = group
        node.inputs["Scale"].default_value = scale
        nt.links.new(off.outputs["Vector"], node.inputs["UV"])
        cores.append(node)
    out: dict[str, Any] = {}
    for name in ("Base Color", "AO", "Roughness", "Metallic", "Height", "Emissive"):
        acc = None
        for node, w in zip(cores, weights, strict=True):
            sc = nt.nodes.new("ShaderNodeVectorMath")
            sc.operation = "SCALE"
            nt.links.new(node.outputs[name], sc.inputs[0])
            nt.links.new(w, sc.inputs["Scale"])
            if acc is None:
                acc = sc.outputs["Vector"]
            else:
                add = nt.nodes.new("ShaderNodeVectorMath")
                add.operation = "ADD"
                nt.links.new(acc, add.inputs[0])
                nt.links.new(sc.outputs["Vector"], add.inputs[1])
                acc = add.outputs["Vector"]
        if name in ("AO", "Roughness", "Metallic", "Height"):
            s = nt.nodes.new("ShaderNodeSeparateXYZ")
            nt.links.new(acc, s.inputs["Vector"])
            acc = s.outputs["X"]
        out[name] = acc
    return out


def make_enemy_material(name: str, recipe: wpn.MatRecipe | FlatRecipe, h: float) -> wpn.MatInfo:
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    comb = nt.nodes.new("ShaderNodeCombineColor")
    comb.mode = "RGB"
    emit_node = nt.nodes.new("ShaderNodeEmission")
    if isinstance(recipe, FlatRecipe):
        rgb = nt.nodes.new("ShaderNodeRGB")
        rgb.outputs[0].default_value = lib.srgb_hex_to_linear(recipe.base_hex)
        base = rgb.outputs[0]
        comb.inputs["Red"].default_value = recipe.ao
        comb.inputs["Green"].default_value = recipe.roughness
        comb.inputs["Blue"].default_value = recipe.metallic
        bsdf.inputs["Roughness"].default_value = recipe.roughness
        bsdf.inputs["Metallic"].default_value = recipe.metallic
        emis = None
        if recipe.emissive_hex is not None:
            e = nt.nodes.new("ShaderNodeRGB")
            e.outputs[0].default_value = lib.srgb_hex_to_linear(recipe.emissive_hex)
            emis = e.outputs[0]
            nt.links.new(emis, bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = 1.0
        nt.links.new(base, bsdf.inputs["Base Color"])
        return wpn.MatInfo(mat, base, comb.outputs["Color"], emis, bsdf, out, emit_node, emis is not None)
    lib_id = lib.resolve_material_id(recipe.lib_id)
    spec = lib.MATERIAL_SPECS[lib_id]
    group = bpy.data.node_groups.get(f"{lib.PREFIX}NG_{lib_id}")
    if group is None:
        lib.build_material(lib_id)
        group = bpy.data.node_groups[f"{lib.PREFIX}NG_{lib_id}"]
    core = _triplanar_core(nt, group, spec.tile_size_meters * (h / 0.17) * 0.8, recipe.uv_scale)
    base = core["Base Color"]
    if recipe.mix_hex is not None:
        base = lib._mix_rgba(nt, recipe.mix_fac, base, recipe.mix_hex)
    nt.links.new(base, bsdf.inputs["Base Color"])
    nt.links.new(core["Roughness"], bsdf.inputs["Roughness"])
    nt.links.new(core["Metallic"], bsdf.inputs["Metallic"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = min(1.0, spec.normal_strength * 0.35)
    bump.inputs["Distance"].default_value = spec.bump_distance * 0.25 * (h / 0.17)
    nt.links.new(core["Height"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(core["AO"], comb.inputs["Red"])
    nt.links.new(core["Roughness"], comb.inputs["Green"])
    nt.links.new(core["Metallic"], comb.inputs["Blue"])
    emis = core["Emissive"] if spec.has_emissive else None
    if emis is not None:
        nt.links.new(emis, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    if lib_id == "mat_gore_stump":
        bsdf.inputs["Coat Weight"].default_value = 0.45
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    return wpn.MatInfo(mat, base, comb.outputs["Color"], emis, bsdf, out, emit_node, emis is not None)


# ---------------------------------------------------------------------------
# Build: skin field -> split parts + shells + stump caps (high bake source + low runtime)
# ---------------------------------------------------------------------------


@dataclass
class Built:
    spec: EnemySpec
    keys: list[str]
    infos: dict[str, wpn.MatInfo]
    bake_mat: bpy.types.Material
    coll_high: bpy.types.Collection
    coll_low: bpy.types.Collection
    coll_export: bpy.types.Collection
    highs: dict[str, bpy.types.Object]  # piece -> high object (bake source)
    lows: dict[str, bpy.types.Object]  # piece -> low object (bake receiver)
    piece_node: dict[str, str]  # piece -> exported node (mesh_<part> or stump_*)
    seams: dict[str, CapInfo]  # limb -> torso-side seam ring (low mesh)
    stats: dict[str, Any] = field(default_factory=dict)
    rig: bpy.types.Object | None = None
    nodes: dict[str, bpy.types.Object] = field(default_factory=dict)  # exported node name -> joined low object


def _append(dst: bmesh.types.BMesh, src: bmesh.types.BMesh, key_index: Callable[[bmesh.types.BMFace], int], skin: int) -> None:
    """Copy `src` faces into `dst` (glTF space), tagging material key and skin flag; UV 'atlas' carried over."""
    mk = dst.faces.layers.int["mat_key"]
    sk = dst.faces.layers.int["skin"]
    uv_dst = dst.loops.layers.uv["atlas"]
    uv_src = src.loops.layers.uv.get("atlas")
    vmap: dict[int, bmesh.types.BMVert] = {}
    src.verts.index_update()
    for v in src.verts:
        vmap[v.index] = dst.verts.new(v.co)
    for f in src.faces:
        try:
            nf = dst.faces.new([vmap[v.index] for v in f.verts])
        except ValueError as error:
            raise ValueError(f"duplicate face at {f.calc_center_median()} ({len(f.verts)} verts)") from error
        nf[mk] = key_index(f)
        nf[sk] = skin
        nf.smooth = True
        if uv_src is not None:
            for la, lb in zip(f.loops, nf.loops, strict=True):
                lb[uv_dst].uv = la[uv_src].uv


def _new_part_bm() -> bmesh.types.BMesh:
    bm = bmesh.new()
    bm.faces.layers.int.new("mat_key")
    bm.faces.layers.int.new("skin")
    bm.loops.layers.uv.new("atlas")
    return bm


def _to_object(bm: bmesh.types.BMesh, name: str, coll: bpy.types.Collection, sharp_deg: float) -> bpy.types.Object:
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3], quad_method="FIXED", ngon_method="EAR_CLIP")
    for f in list(bm.faces):
        if f.calc_area() < 1e-13:
            raise ValueError(f"{name}: degenerate triangle at {f.calc_center_median()}")
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bmesh.ops.transform(bm, matrix=wpn.GLTF_TO_BLENDER, verts=list(bm.verts))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.set_sharp_from_angle(angle=math.radians(sharp_deg))
    obj = bpy.data.objects.new(name, mesh)
    coll.objects.link(obj)
    return obj


def _face_keys(mesh: bpy.types.Mesh) -> np.ndarray:
    out = np.zeros(len(mesh.polygons), dtype=np.int32)
    mesh.attributes["mat_key"].data.foreach_get("value", out)
    return out


def stump_builder(spec: EnemySpec, limb: str, seam: CapInfo, h: float) -> Callable[[wpn.PartBuilder], None]:
    """Hidden torso stump cap: a glossy domed gore plug a few millimetres proud of the seam ring."""
    n = seam.outward
    ring_r = max((p - seam.center).length for p in seam.ring)

    def build(g: wpn.PartBuilder) -> None:
        r = ring_r * 1.06
        t0, lip = -0.016 * h, 0.006 * h
        dome = 0.30 * r
        prof = [(t0, 0.0), (t0, r * 0.92), (0.0, r), (lip, r * 0.98)]
        rows = wpn._hi(g, 1, 8)
        for k in range(1, rows + 1):
            th = 0.5 * math.pi * k / (rows + 1)
            prof.append((lip + dome * math.sin(th), r * 0.98 * math.cos(th)))
        prof.append((lip + dome, 0.0))
        up = Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        wpn.lathe(g, tuple(seam.center), tuple(n), prof, wpn._hi(g, 10, 48), tile=0.04 * h, up=tuple(up))
        if g.hi and spec.stump_bone.get(limb, True):
            br = r * 0.28
            nub = [(lip + dome * 0.6, 0.0), (lip + dome * 0.6, br)]
            for k in range(1, wpn._hi(g, 3, 7) + 1):
                th = 0.5 * math.pi * k / (wpn._hi(g, 3, 7) + 1)
                nub.append((lip + dome * 0.6 + br * 1.2 * math.sin(th), br * math.cos(th)))
            nub.append((lip + dome * 0.6 + br * 1.2, 0.0))
            wpn.lathe(g, tuple(seam.center), tuple(n), nub, wpn._hi(g, 10, 32), tile=0.04 * h, up=tuple(up))

    return build


def _stump_key(spec: EnemySpec, limb: str, seam: CapInfo, h: float) -> Callable[[bmesh.types.BMFace], str]:
    ring_r = max((p - seam.center).length for p in seam.ring)

    def key(f: bmesh.types.BMFace) -> str:
        c = f.calc_center_median()
        d = c - seam.center
        axial = d.dot(seam.outward)
        radial = (d - seam.outward * axial).length
        if spec.stump_bone.get(limb, True) and radial < ring_r * 0.30 and axial > 0.004 * h:
            return spec.bone_key
        return spec.gore_key

    return key


def _cap_key(spec: EnemySpec, info: CapInfo, h: float, f: bmesh.types.BMFace) -> str:
    d = f.calc_center_median() - info.center
    radial = (d - info.outward * d.dot(info.outward)).length
    if info.part == "torso":
        # pose cracks at a joint would otherwise flash gore; the hidden stump_* caps cover this seal on sever
        return spec.skin_key
    if spec.stump_bone.get(info.limb, True) and radial < info.radius * 0.30:
        return spec.bone_key
    if radial > info.radius * 0.82:
        return spec.skin_key  # skin rim: the dome lip that a posed joint crack can expose stays hide-coloured
    return spec.gore_key


def build_enemy(spec: EnemySpec) -> Built:
    h = spec.height
    aid = spec.asset_id
    keys = material_keys(spec)
    t0 = time.perf_counter()
    coll_high = wpn.new_collection(f"{aid}_high")
    coll_low = wpn.new_collection(f"{aid}_low_parts")
    coll_export = wpn.new_collection(f"{aid}_export")
    infos = {k: make_enemy_material(f"TW_ENM_{aid}_{k}", rec, h) for k, rec in spec.materials.items()}
    bake_mat = bpy.data.materials.new(f"{aid}_mat")

    blobs = expand_blobs(spec.blobs)
    hi_field = field_mesh(f"{aid}_field_hi", blobs, h, spec.hi_resolution)
    lo_field = decimate(hi_field.copy(), spec.skin_tris, symmetric=False)
    built_stats: dict[str, Any] = {"skin_field_high_triangles": len(hi_field.faces), "skin_field_low_triangles": len(lo_field.faces)}
    splits = {True: split_skin(hi_field, spec, h, True), False: split_skin(lo_field, spec, h, False)}

    highs: dict[str, bpy.types.Object] = {}
    lows: dict[str, bpy.types.Object] = {}
    piece_node: dict[str, str] = {}
    for hi in (True, False):
        split = splits[hi]
        skin_all = hi_field if hi else lo_field
        ctx = ShellCtx(h, hi, skin_all, BVHTree.FromBMesh(skin_all))
        for part in BONES:
            pb = split.parts[part]
            cap_faces = {i: info for info in split.caps[part] for i in info.faces}
            dst = _new_part_bm()

            def skin_key(f: bmesh.types.BMFace, part: str = part, cap_faces: dict = cap_faces) -> int:
                info = cap_faces.get(f.index)
                if info is not None:
                    return keys.index(_cap_key(spec, info, h, f))
                return keys.index(spec.paint(part, f.calc_center_median() / h, f.normal))

            pb.faces.index_update()
            pb.normal_update()
            _append(dst, pb, skin_key, 1)
            tier = "hi" if hi else "lo"
            piece = f"{part}__skin"
            piece_node[piece] = f"mesh_{part}"
            (highs if hi else lows)[piece] = _to_object(dst, f"{aid}__{tier}__{piece}", coll_high if hi else coll_low, 50.0)
            for shell in spec.shells:
                if shell.part != part:
                    continue
                g = wpn.PartBuilder(hi)
                shell.build(g, ctx)
                bmesh.ops.remove_doubles(g.bm, verts=list(g.bm.verts), dist=h * 1e-6)
                ki = keys.index(shell.material)
                if not hi:
                    built_stats.setdefault("low_shell_triangles", {})[shell.name] = sum(len(f.verts) - 2 for f in g.bm.faces)
                dst = _new_part_bm()
                try:
                    _append(dst, g.bm, lambda f, ki=ki: ki, 0)
                except ValueError as error:
                    raise ValueError(f"{aid}/{shell.name} ({tier}): {error}") from error
                g.bm.free()
                piece = f"{part}__{shell.name}"
                piece_node[piece] = f"mesh_{part}"
                (highs if hi else lows)[piece] = _to_object(dst, f"{aid}__{tier}__{piece}", coll_high if hi else coll_low, 50.0)
        for limb in LIMBS:
            seam = next(i for i in split.caps["torso"] if i.limb == limb)
            g = wpn.PartBuilder(hi)
            stump_builder(spec, limb, seam, h)(g)
            bmesh.ops.remove_doubles(g.bm, verts=list(g.bm.verts), dist=h * 1e-6)
            dst = _new_part_bm()
            kf = _stump_key(spec, limb, seam, h)
            g.bm.normal_update()
            _append(dst, g.bm, lambda f, kf=kf: keys.index(kf(f)), 0)
            g.bm.free()
            sname = STUMP_FOR[limb]
            piece_node[sname] = sname
            obj = _to_object(dst, f"{aid}__{'hi' if hi else 'lo'}__{sname}", coll_high if hi else coll_low, 50.0)
            (highs if hi else lows)[sname] = obj
        for pbm in split.parts.values():
            pbm.free()
    seams = {i.limb: i for i in splits[False].caps["torso"]}
    hi_field.free()
    lo_field.free()

    for obj in highs.values():
        for k in keys:
            obj.data.materials.append(infos[k].mat)
        obj.data.polygons.foreach_set("material_index", _face_keys(obj.data))
    for obj in lows.values():
        obj.data.materials.append(bake_mat)
    low_tris = sum(len(o.data.polygons) for o in lows.values())
    by_node: dict[str, int] = {}
    for piece, obj in lows.items():
        by_node[piece_node[piece]] = by_node.get(piece_node[piece], 0) + len(obj.data.polygons)
    print(f"[{aid}] low breakdown: skin {built_stats['skin_field_low_triangles']} shells {built_stats.get('low_shell_triangles')} nodes {by_node}")
    if low_tris > spec.tri_budget:
        raise ValueError(f"{aid}: low-poly {low_tris} tris exceeds class budget {spec.tri_budget}")
    built = Built(spec, keys, infos, bake_mat, coll_high, coll_low, coll_export, highs, lows, piece_node, seams)
    built.stats.update(built_stats)
    built.stats["high_triangles"] = sum(len(o.data.polygons) for o in highs.values())
    built.stats["low_triangles"] = low_tris
    built.stats["low_triangles_by_node"] = by_node
    built.stats["build_seconds"] = round(time.perf_counter() - t0, 1)
    print(f"[{aid}] built: high {built.stats['high_triangles']} tris, low {low_tris} tris {built.stats['low_triangles_by_node']}")
    return built


# ---------------------------------------------------------------------------
# Atlas UVs: smart-project the skin faces, keep authored shell islands, pack everything
# ---------------------------------------------------------------------------


def unwrap_and_pack(built: Built) -> None:
    lows = list(built.lows.values())
    wpn.isolate([built.coll_low])
    for obj in lows:
        obj.data.uv_layers.active = obj.data.uv_layers["atlas"]
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.context.scene.tool_settings.use_uv_select_sync = True
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(55.0), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        # smart_project normalizes each object to its own scale; restore metric texel density before packing
        _rescale_selected_uvs(obj, np.ones(len(obj.data.polygons), dtype=bool))
    bpy.ops.object.select_all(action="DESELECT")
    for obj in lows:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = lows[0]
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
    uv = np.concatenate([np.array([d.uv[:] for d in o.data.uv_layers["atlas"].data]) for o in lows])
    if uv.min() < -1e-6 or uv.max() > 1.0 + 1e-6:
        raise ValueError(f"{built.spec.asset_id}: packed atlas UVs outside [0, 1]")
    built.stats["atlas_uv_fill"] = round(float(wpn.atlas_area(lows)), 4)


def _rescale_selected_uvs(obj: bpy.types.Object, sel: np.ndarray) -> None:
    """Scale the smart-projected skin UVs so their area matches the faces' world area (shared texel density)."""
    mesh = obj.data
    data = mesh.uv_layers["atlas"].data
    uv_area = 0.0
    world_area = 0.0
    loops: list[int] = []
    for poly in mesh.polygons:
        if not sel[poly.index]:
            continue
        ids = list(poly.loop_indices)
        loops.extend(ids)
        a, b, c = (data[i].uv for i in ids[:3])
        uv_area += abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5
        world_area += poly.area
    if uv_area <= 0.0:
        return
    s = math.sqrt(world_area / uv_area)
    for i in loops:
        data[i].uv = data[i].uv * s


# ---------------------------------------------------------------------------
# Baking (Cycles, selected-to-active per part) + ORM clamping to art-bible ranges
# ---------------------------------------------------------------------------


def bake_enemy(built: Built) -> dict[str, np.ndarray]:
    spec = built.spec
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = "GPU"
        backend = "CYCLES_METAL"
    except (KeyError, TypeError, AttributeError):
        scene.cycles.device = "CPU"
        backend = "CYCLES_CPU"
    scene.cycles.samples = 1
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("TW_ENM_BakeWorld")
    scene.world.light_settings.distance = spec.ao_distance * spec.height
    wpn.isolate([built.coll_high, built.coll_low])
    nt = built.bake_mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    nt.nodes.active = tex
    channels = ["base", "orm", "normal", "ao", "id"] + (["emis"] if any(i.has_emissive for i in built.infos.values()) else [])
    images = {ch: wpn._new_bake_image(f"TW_ENM_{spec.asset_id}_{ch}") for ch in channels}
    h = spec.height
    t0 = time.perf_counter()
    names = list(built.lows)
    for ch in channels:
        tex.image = images[ch]
        if ch == "ao":
            scene.cycles.samples = 96
            for o in built.highs.values():
                o.hide_render = True
            for name in names:
                low = built.lows[name]
                for other in built.lows.values():
                    other.hide_render = other is not low
                bpy.ops.object.select_all(action="DESELECT")
                low.select_set(True)
                bpy.context.view_layer.objects.active = low
                bpy.ops.object.bake(type="AO", margin=0, use_clear=False, use_selected_to_active=False)
            for o in [*built.highs.values(), *built.lows.values()]:
                o.hide_render = False
            scene.cycles.samples = 1
            continue
        for k, key in enumerate(built.keys):
            wpn.route_material(built.infos[key], f"id:{(k + 1) / 16.0}" if ch == "id" else ("shade" if ch == "normal" else ch))
        for name in names:
            high, low = built.highs[name], built.lows[name]
            bpy.ops.object.select_all(action="DESELECT")
            high.select_set(True)
            low.select_set(True)
            bpy.context.view_layer.objects.active = low
            bpy.ops.object.bake(
                type="NORMAL" if ch == "normal" else "EMIT",
                margin=0,
                use_clear=False,
                use_selected_to_active=True,
                cage_extrusion=spec.cage * h,
                max_ray_distance=spec.max_ray * h,
                normal_space="TANGENT",
            )
    for info in built.infos.values():
        wpn.route_material(info, "shade")
    nt.nodes.remove(tex)
    built.stats["bake_seconds"] = round(time.perf_counter() - t0, 1)
    built.stats["bake_backend"] = backend

    raw = {ch: wpn._image_rgba_topleft(img) for ch, img in images.items()}
    for img in images.values():
        bpy.data.images.remove(img)
    mask = raw["base"][..., 3] > 0.5
    built.stats["atlas_texel_coverage"] = round(float(mask.mean()), 4)
    maps: dict[str, np.ndarray] = {}
    base = wpn.fill_gutters(raw["base"][..., :3], mask)
    maps["basecolor"] = lib.float_to_u8(lib.linear_to_srgb_np(base))
    geo_ao = wpn.fill_gutters(raw["ao"][..., :3], raw["ao"][..., 3] > 0.5)[..., 0]
    orm = wpn.fill_gutters(raw["orm"][..., :3], mask)
    orm[..., 0] = np.clip(orm[..., 0] * (0.45 + 0.55 * np.clip(geo_ao, 0.0, 1.0)), 0.0, 1.0)
    ids = np.clip(np.rint(wpn.fill_gutters(raw["id"][..., :3], mask)[..., 0] * 16.0) - 1, 0, len(built.keys) - 1).astype(int)
    for ch in range(3):
        bounds = np.array([orm_range(spec, k)[ch] for k in built.keys])
        inset = np.minimum(6.0 / 255.0, (bounds[:, 1] - bounds[:, 0]) * 0.25)
        lo = bounds[:, 0] + np.where(bounds[:, 0] > 0.0, inset, 0.0)
        hi = bounds[:, 1] - np.where(bounds[:, 1] < 1.0, inset, 0.0)
        orm[..., ch] = np.clip(orm[..., ch], lo[ids], hi[ids])
    maps["orm"] = lib.float_to_u8(orm)
    built.stats["material_ids"] = ids
    nrm = wpn.fill_gutters(raw["normal"][..., :3] * 2.0 - 1.0, mask)
    nrm = wpn._binomial(nrm)
    nrm[..., 2] = np.maximum(nrm[..., 2], 0.35)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
    maps["normal"] = lib.float_to_u8(nrm * 0.5 + 0.5)
    if "emis" in raw:
        maps["emissive"] = lib.float_to_u8(lib.linear_to_srgb_np(wpn.fill_gutters(raw["emis"][..., :3], mask)))
    built.stats["coverage_mask"] = mask
    return maps


def check_atlas_orientation(built: Built) -> None:
    """UV-area-weighted share of low faces whose centroid (V flipped as glTF does) samples its own baked
    material id must be >= 95 % per piece; sub-texel rim slivers carry negligible area."""
    ids = built.stats["material_ids"]
    checked = 0
    report: dict[str, float] = {}
    for name, low in built.lows.items():
        keys = _face_keys(low.data)
        data = low.data.uv_layers["atlas"].data
        hit_area = total_area = 0.0
        for poly in low.data.polygons:
            a, b, c = (data[i].uv for i in poly.loop_indices)
            area = abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5
            u, v = (a.x + b.x + c.x) / 3.0, (a.y + b.y + c.y) / 3.0
            x = min(TEX_SIZE - 1, int(u * TEX_SIZE))
            y = min(TEX_SIZE - 1, int((1.0 - v) * TEX_SIZE))
            total_area += area
            hit_area += area * int(ids[y, x] == keys[poly.index])
        share = hit_area / max(total_area, 1e-12)
        report[name] = round(share, 4)
        if share < 0.95:
            raise ValueError(f"{built.spec.asset_id}/{name}: only {share:.1%} of UV area samples its own material id")
        checked += len(low.data.polygons)
    built.stats["orientation_checked_faces"] = checked
    built.stats["orientation_area_share_min"] = min(report.values())
    built.stats["orientation_area_share_by_piece"] = report


# ---------------------------------------------------------------------------
# Textures: PNG + KTX2 + decoded verification (shared encoder, per-enemy texture dir)
# ---------------------------------------------------------------------------


def write_textures(built: Built, maps: dict[str, np.ndarray], out_dir: Path) -> list[dict[str, Any]]:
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
    candidates = np.argwhere(interior)
    order = candidates[np.linspace(0, len(candidates) - 1, 96).astype(int)] if len(candidates) else candidates
    ids = built.stats["material_ids"]
    records: list[dict[str, Any]] = []
    for role in ("basecolor", "normal", "orm", "emissive"):
        if role not in maps:
            continue
        stem = f"{aid}_{wpn.ROLE_SUFFIX[role]}"
        png_path, ktx_path = tex_dir / f"{stem}.png", tex_dir / f"{stem}.ktx2"
        repairs = 0
        while True:
            for p in (png_path, ktx_path):
                if p.exists():
                    p.unlink()
            lib.write_png_rgb(png_path, maps[role])
            result = encode_ktx2(png_path, ktx_path, role=role)
            data = ktx_path.read_bytes()
            pixels = np.frombuffer(decode_ktx2(ktx, data), dtype=np.uint8).reshape((TEX_SIZE, TEX_SIZE, 4))
            if role != "normal":
                break
            bad = wpn.bad_normal_blocks(pixels)
            if not bad.any():
                break
            if repairs >= 6:
                raise ValueError(f"{aid}: normal map still has {int(bad.sum())} non-unit decoded texels after repairs")
            nrm = maps[role].astype(np.float32) / 255.0 * 2.0 - 1.0
            smooth = wpn._binomial(wpn._binomial(nrm))
            nrm[bad] = smooth[bad]
            maps[role] = wpn._unit_rgb(nrm)
            repairs += 1
        if role == "normal":
            built.stats["normal_block_repairs"] = repairs
        if role == "orm":
            report: dict[str, Any] = {}
            for k, key in enumerate(built.keys):
                sel = interior & (ids == k)
                if sel.sum() < 16:
                    continue
                entry: dict[str, Any] = {"interior_texels": int(sel.sum())}
                for ch, name in enumerate(("ao", "roughness", "metallic")):
                    lo, hi = orm_range(built.spec, key)[ch]
                    dec = pixels[sel][:, ch].astype(np.float32) / 255.0
                    entry[name] = {"target": [lo, hi], "decoded_ktx2": [round(float(dec.min()), 3), round(float(dec.max()), 3)]}
                report[key] = entry
            built.stats["orm_conformance"] = report
        samples = []
        for y, x in order:
            src = maps[role][y, x].astype(int)
            dec = pixels[y, x, :3].astype(int)
            if int(np.abs(src - dec).max()) <= 8:
                samples.append({"x": int(x), "y": int(y), "rgb": [int(v) for v in src], "tolerance": 16})
            if len(samples) == 5:
                break
        record = {
            "file": f"{aid}/textures/{stem}.ktx2",
            "role": role,
            "width": result["width"],
            "height": result["height"],
            "sha256": result["sha256"],
            "samples": samples,
        }
        validate_texture(data, record, lambda raw: decode_ktx2(ktx, raw))
        err = np.abs(pixels[..., :3].astype(int) - maps[role].astype(int))
        built.stats.setdefault("ktx2_decode_error", {})[role] = {"mean": round(float(err.mean()), 3), "p99": int(np.percentile(err.max(axis=-1), 99))}
        built.stats.setdefault("png_sha256", {})[role] = hashlib.sha256(png_path.read_bytes()).hexdigest()
        records.append(record)
    return records


# ---------------------------------------------------------------------------
# Rig (6 bones, identity rest rotation, heads on ragdoll joint anchors) + clips
# ---------------------------------------------------------------------------

Pose = dict[str, tuple[float, float, float]]  # bone -> glTF XYZ euler (radians); "root" -> torso offset (units of H)


def join_nodes(built: Built) -> None:
    """Merge baked low pieces into the exported node meshes (UVs and face attributes carried by join)."""
    for node in [*(f"mesh_{p}" for p in BONES), *STUMP_FOR.values()]:
        pieces = [built.lows[k] for k in built.lows if built.piece_node[k] == node]
        bpy.ops.object.select_all(action="DESELECT")
        for obj in pieces:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = pieces[0]
        if len(pieces) > 1:
            bpy.ops.object.join()
        obj = bpy.context.view_layer.objects.active
        obj.name = obj.data.name = node
        built.nodes[node] = obj


def build_rig(built: Built) -> bpy.types.Object:
    spec = built.spec
    h = spec.height
    data = bpy.data.armatures.new(f"{spec.asset_id}_rig")
    rig = bpy.data.objects.new(spec.asset_id, data)
    built.coll_export.objects.link(rig)
    wpn.isolate([built.coll_export])
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for name in BONES:
        eb = data.edit_bones.new(name)
        head = to_blender(tuple(c * h for c in BONE_HEAD[name]))
        eb.head = head
        eb.tail = head + Vector((0.0, 0.0, 0.08 * h))  # +Z Blender = glTF +Y: identity joint rotation
        eb.roll = 0.0
        if name != "torso":
            eb.parent = data.edit_bones["torso"]
            eb.use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    built.rig = rig
    return rig


def bind_meshes(built: Built) -> None:
    rig = built.rig
    for part in BONES:
        obj = built.nodes[f"mesh_{part}"]
        for coll in list(obj.users_collection):
            coll.objects.unlink(obj)
        built.coll_export.objects.link(obj)
        obj.parent = rig
        obj.matrix_parent_inverse = Matrix.Identity(4)
        vg = obj.vertex_groups.new(name=part)
        vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
        mod = obj.modifiers.new("Armature", "ARMATURE")
        mod.object = rig
    for limb in LIMBS:
        sname = STUMP_FOR[limb]
        obj = built.nodes[sname]
        for coll in list(obj.users_collection):
            coll.objects.unlink(obj)
        built.coll_export.objects.link(obj)
        obj.parent = rig
        obj.parent_type = "BONE"
        obj.parent_bone = "torso"
        bpy.context.view_layer.update()
        obj.matrix_world = Matrix.Identity(4)
    bpy.context.view_layer.update()


def _quat(e: tuple[float, float, float]) -> Quaternion:
    # Bone-local axes equal glTF axes (identity joint rest rotation), so compose X, then Y, then Z.
    from mathutils import Euler

    return Euler(e, "XYZ").to_quaternion()


def add_clips(built: Built, clips: dict[str, tuple[float, list[tuple[float, Pose]]]]) -> dict[str, float]:
    """Key every bone rotation (and torso location) at every key time; one NLA track per clip."""
    rig = built.rig
    h = built.spec.height
    rig.animation_data_create()
    durations: dict[str, float] = {}
    for name in CLIPS:
        duration, keys = clips[name]
        frames = round(duration * FPS)
        if abs(frames / FPS - duration) > 1e-9:
            raise ValueError(f"{name}: duration {duration}s is not a whole number of {FPS} fps frames")
        action = bpy.data.actions.new(name)
        rig.animation_data.action = action
        for t, pose in keys:
            frame = t * frames
            torso_q = _quat(pose.get("torso", (0.0, 0.0, 0.0)))
            for bone in BONES:
                pb = rig.pose.bones[bone]
                q = _quat(pose.get(bone, (0.0, 0.0, 0.0)))
                if bone in ("leg_l", "leg_r"):
                    q = torso_q.conjugated() @ q
                pb.rotation_quaternion = q
                pb.keyframe_insert("rotation_quaternion", frame=frame)
            root = pose.get("root", (0.0, 0.0, 0.0))
            rig.pose.bones["torso"].location = to_gltf_local(root, h)
            rig.pose.bones["torso"].keyframe_insert("location", frame=frame)
        track = rig.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, action)
        rig.animation_data.action = None
        durations[name] = frames / FPS
    for pb in rig.pose.bones:
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)
    return durations


def to_gltf_local(v: Vec3, h: float) -> Vector:
    return Vector((v[0] * h, v[1] * h, v[2] * h))  # bone-local axes == glTF axes


def sample_pose(keys: list[tuple[float, Pose]], t: float) -> Pose:
    """Linear interpolation used only for review renders / self-checks (export uses Blender's curves)."""
    for (t0, p0), (t1, p1) in itertools.pairwise(keys):
        if t0 <= t <= t1:
            u = 0.0 if t1 == t0 else (t - t0) / (t1 - t0)
            out: Pose = {}
            for k in set(p0) | set(p1):
                a, b = p0.get(k, (0.0, 0.0, 0.0)), p1.get(k, (0.0, 0.0, 0.0))
                out[k] = tuple(x + (y - x) * u for x, y in zip(a, b, strict=True))
            return out
    return keys[-1][1]


# ---------------------------------------------------------------------------
# Export + GLB post-pass (KTX2 binding, hidden stumps, contract self-checks)
# ---------------------------------------------------------------------------


def export_glb(built: Built, glb_path: Path) -> None:
    wpn.isolate([built.coll_export])
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.frame_set(0)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in built.coll_export.objects:
        obj.hide_set(False)
        obj.select_set(True)
    bpy.context.view_layer.objects.active = built.rig
    built.rig.animation_data.action = None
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
        export_skins=True,
        export_influence_nb=4,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_optimize_animation_size=False,
        export_force_sampling=True,
        export_frame_step=1,
        export_apply=False,
        export_yup=True,
    )


def _accessor(doc: dict[str, Any], bin_chunk: bytes, index: int) -> np.ndarray:
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    dtype = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[acc["componentType"]]
    width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride")
    item = np.dtype(dtype).itemsize * width
    if stride and stride != item:
        raw = np.frombuffer(bin_chunk, dtype=np.uint8, count=stride * acc["count"], offset=start).reshape(acc["count"], stride)[:, :item]
        return np.frombuffer(raw.tobytes(), dtype=dtype).reshape(acc["count"], width)
    return np.frombuffer(bin_chunk, dtype=dtype, count=acc["count"] * width, offset=start).reshape(acc["count"], width)


def post_process_glb(built: Built, glb_path: Path, tex_records: list[dict[str, Any]]) -> dict[str, Any]:
    """Bind KTX2, hide stumps, then self-check facts the validator cannot see."""
    spec = built.spec
    aid = spec.asset_id
    local = [{**r, "file": r["file"].split("/", 1)[1]} for r in tex_records]
    doc = wpn.bind_ktx2(glb_path, aid, local, [*BONES, *(f"mesh_{p}" for p in BONES), *STUMP_FOR.values()])
    data = glb_path.read_bytes()
    doc, bin_chunk = wpn._read_glb(data)
    nodes = doc["nodes"]
    by_name = {n.get("name"): i for i, n in enumerate(nodes)}
    for sname in STUMP_FOR.values():
        node = nodes[by_name[sname]]
        node.setdefault("extras", {})["visible"] = False
        node.setdefault("extensions", {})["KHR_node_visibility"] = {"visible": False}
    used = set(doc.get("extensionsUsed", [])) | {"KHR_node_visibility"}
    doc["extensionsUsed"] = sorted(used)
    payload = json.dumps(doc, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(payload) + 8 + len(bin_chunk))
    out += struct.pack("<I4s", len(payload), b"JSON") + payload
    out += struct.pack("<I4s", len(bin_chunk), b"BIN\0") + bin_chunk
    glb_path.write_bytes(out)

    report: dict[str, Any] = {}
    parents = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
    skin = doc["skins"][0]
    joints = [nodes[j]["name"] for j in skin["joints"]]
    if sorted(joints) != sorted(BONES):
        raise ValueError(f"{aid}: skin joints {joints} != {BONES}")
    for bone in BONES:
        n = nodes[by_name[bone]]
        if any(abs(a - b) > 1e-6 for a, b in zip(n.get("rotation", [0, 0, 0, 1]), (0, 0, 0, 1), strict=True)):
            raise ValueError(f"{aid}: joint {bone} has a non-identity rest rotation")
    world_y: list[float] = []
    for part in BONES:
        i = by_name[f"mesh_{part}"]
        prim = doc["meshes"][nodes[i]["mesh"]]["primitives"][0]
        j = _accessor(doc, bin_chunk, prim["attributes"]["JOINTS_0"])
        w = _accessor(doc, bin_chunk, prim["attributes"]["WEIGHTS_0"]).astype(np.float64)
        w /= {5121: 255.0, 5123: 65535.0}.get(doc["accessors"][prim["attributes"]["WEIGHTS_0"]]["componentType"], 1.0)
        used_joints = {joints[int(jj)] for jj, ww in zip(j.ravel(), w.ravel(), strict=True) if ww > 1e-6}
        if used_joints != {part}:
            raise ValueError(f"{aid}: mesh_{part} is weighted to {sorted(used_joints)}, expected only {part}")
        pos = _accessor(doc, bin_chunk, prim["attributes"]["POSITION"])
        world_y.extend([float(pos[:, 1].min()), float(pos[:, 1].max())])
        cx = float(pos[:, 0].mean())
        if part.endswith("_l") and cx <= 0.0 or part.endswith("_r") and cx >= 0.0:
            raise ValueError(f"{aid}: mesh_{part} centroid x={cx:.4f} is on the wrong side (+X is the character's left)")
        report[f"mesh_{part}_centroid_x"] = round(cx, 5)
    torso_t = Vector(nodes[by_name["torso"]].get("translation", (0, 0, 0)))
    for limb, sname in STUMP_FOR.items():
        i = by_name[sname]
        if parents.get(i) != by_name["torso"]:
            raise ValueError(f"{aid}: {sname} is not a direct child of the torso joint")
        if "skin" in nodes[i] or "JOINTS_0" in doc["meshes"][nodes[i]["mesh"]]["primitives"][0]["attributes"]:
            raise ValueError(f"{aid}: {sname} must be an unskinned rigid mesh")
        seam = built.seams[limb]
        expected = Vector(spec.seams.get(limb, SEAMS[limb]).anchor) * spec.height
        report[f"{sname}_seam_center"] = [round(v, 5) for v in seam.center]
        report[f"{sname}_seam_error_m"] = round((seam.center - expected).length, 5)
    report["torso_joint_translation"] = [round(v, 5) for v in torso_t]
    report["bounds_y_m"] = [round(min(world_y), 5), round(max(world_y), 5)]
    clips = {}
    for anim in doc.get("animations", []):
        tmax = max(doc["accessors"][s["input"]]["max"][0] for s in anim["samplers"])
        clips[anim["name"]] = round(tmax, 5)
    if sorted(clips) != sorted(CLIPS):
        raise ValueError(f"{aid}: exported clips {sorted(clips)} != {sorted(CLIPS)}")
    if abs(clips["climb_edge"] - 0.8) > 1e-4:
        raise ValueError(f"{aid}: climb_edge lasts {clips['climb_edge']} s, expected 0.8 s")
    report["clip_durations_s"] = clips
    built.stats["contract_self_check"] = report
    return doc


# ---------------------------------------------------------------------------
# Review renders from the re-imported shipped GLB (KTX2 swapped for the source PNGs)
# ---------------------------------------------------------------------------

SHEET_BG = (20, 22, 27)
TITLE = (242, 230, 200)
SUB = (206, 214, 226)


def reimport(glb_path: Path, out_dir: Path, aid: str) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    """Import the shipped GLB geometry/skin/clips (texture bindings stripped: Blender cannot decode KTX2)."""
    doc, bin_chunk = wpn._read_glb(glb_path.read_bytes())
    for key in ("images", "textures", "samplers", "materials"):
        doc.pop(key, None)
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            prim.pop("material", None)
    doc["extensionsUsed"] = [e for e in doc.get("extensionsUsed", []) if e not in ("KHR_texture_basisu", "KHR_node_visibility")]
    doc.pop("extensionsRequired", None)
    for node in doc["nodes"]:
        node.get("extensions", {}).pop("KHR_node_visibility", None)
    payload = json.dumps(doc, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    tmp = out_dir / "renders" / f"_{aid}_reimport.glb"
    tmp.write_bytes(
        struct.pack("<4sII", b"glTF", 2, 28 + len(payload) + len(bin_chunk))
        + struct.pack("<I4s", len(payload), b"JSON")
        + payload
        + struct.pack("<I4s", len(bin_chunk), b"BIN\0")
        + bin_chunk
    )
    coll = wpn.new_collection(f"{aid}_reimport")
    wpn.isolate([coll])
    before = set(bpy.data.objects)
    layer_coll = bpy.context.view_layer.layer_collection.children[coll.name]
    bpy.context.view_layer.active_layer_collection = layer_coll
    bpy.ops.import_scene.gltf(filepath=str(tmp))
    tmp.unlink()
    objs = [o for o in bpy.data.objects if o not in before]
    rig = next(o for o in objs if o.type == "ARMATURE")
    wanted = {*(f"mesh_{p}" for p in BONES), *STUMP_FOR.values()}
    meshes = [o for o in objs if o.type == "MESH" and o.name in wanted]
    for o in objs:
        if o.type == "MESH" and o.name not in wanted:
            bpy.data.objects.remove(o, do_unlink=True)  # importer bone-shape helpers
    if len(meshes) != len(wanted):
        raise ValueError(f"{aid}: re-imported GLB has nodes {[o.name for o in meshes]}")
    return rig, meshes


def preview_material(aid: str, out_dir: Path) -> bpy.types.Material:
    mat = bpy.data.materials.new(f"{aid}_review")
    holder = type("B", (), {})()
    holder.spec = type("S", (), {"asset_id": aid})()
    holder.bake_mat = mat
    wpn.set_low_preview_material(holder, out_dir)
    for node in mat.node_tree.nodes:
        if node.type in ("UVMAP", "NORMAL_MAP"):
            node.uv_map = ""
    return mat


def pose_rig(rig: bpy.types.Object, clip: str | None, t: float) -> None:
    ad = rig.animation_data
    if ad is None:
        return
    for track in ad.nla_tracks:
        track.mute = True
    ad.action = None if clip is None else bpy.data.actions[clip]
    if clip is not None and hasattr(ad, "action_slot") and ad.action is not None and ad.action.slots:
        ad.action_slot = ad.action.slots[0]
    if clip is None:
        for pb in rig.pose.bones:
            pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            pb.location = (0.0, 0.0, 0.0)
    bpy.context.scene.frame_set(round(t * FPS), subframe=(t * FPS) % 1.0)
    bpy.context.view_layer.update()


def _eval_points(objs: list[bpy.types.Object]) -> list[Vector]:
    dg = bpy.context.evaluated_depsgraph_get()
    pts: list[Vector] = []
    for o in objs:
        if o.type != "MESH" or o.hide_render:
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        pts.extend(ev.matrix_world @ v.co for v in me.vertices)
        ev.to_mesh_clear()
    return pts


def frame_camera(scene: bpy.types.Scene, pts: list[Vector], view_gltf: Vec3, w: int, h: int, pad: float = 1.15) -> bpy.types.Object:
    d = to_blender(view_gltf).normalized()
    rot = (-d).to_track_quat("-Z", "Y")
    right, up = rot @ Vector((1.0, 0.0, 0.0)), rot @ Vector((0.0, 1.0, 0.0))
    xs, ys, zs = [p.dot(right) for p in pts], [p.dot(up) for p in pts], [p.dot(d) for p in pts]
    cx, cy = 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys))
    cam_data = bpy.data.cameras.new("TW_ENM_Cam")
    cam_data.type = "ORTHO"
    span_x, span_y = (max(xs) - min(xs)) * pad, (max(ys) - min(ys)) * pad
    # Blender's AUTO sensor fit applies ortho_scale to the larger render dimension.
    cam_data.ortho_scale = max(span_x, span_y * w / h) if w >= h else max(span_y, span_x * h / w)
    cam_data.clip_start = 0.001
    cam_data.clip_end = 10.0
    cam = bpy.data.objects.new("TW_ENM_Cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = right * cx + up * cy + d * (max(zs) + 1.0)
    cam.rotation_euler = rot.to_euler()
    scene.camera = cam
    return cam


def ground(size: float) -> bpy.types.Object:
    mesh = bpy.data.meshes.new("TW_ENM_Ground")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=size)
    bm.to_mesh(mesh)
    bm.free()
    mat = bpy.data.materials.get("TW_ENM_GroundMat") or bpy.data.materials.new("TW_ENM_GroundMat")
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = lib.srgb_hex_to_linear("#5a4a3c")
    bsdf.inputs["Roughness"].default_value = 0.8
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("TW_ENM_Ground", mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def render_panel(scene: bpy.types.Scene, objs: list[bpy.types.Object], view: Vec3, w: int, h: int, tmp: Path, pts: list[Vector] | None = None) -> np.ndarray:
    lights = wpn._studio(scene)
    cam = frame_camera(scene, pts if pts is not None else _eval_points(objs), view, w, h)
    rgb = wpn._render(scene, tmp, w, h)
    wpn._remove([cam, *lights])
    return rgb


def compose(panels: list[np.ndarray], cols: int, title: str, footer: str, labels: list[str]) -> np.ndarray:
    ph, pw = panels[0].shape[:2]
    rows = math.ceil(len(panels) / cols)
    banner = 64
    out = np.full((rows * ph + banner * 2, cols * pw, 3), SHEET_BG, dtype=np.uint8)
    for i, (panel, label) in enumerate(zip(panels, labels, strict=True)):
        r, c = divmod(i, cols)
        tile = panel.copy()
        lib.draw_text(tile, label, 14, 14, TITLE, scale=2)
        out[banner + r * ph : banner + (r + 1) * ph, c * pw : (c + 1) * pw] = tile
    lib.draw_text(out, title, 24, 20, TITLE, scale=3)
    lib.draw_text(out, footer, 24, banner + rows * ph + 22, SUB, scale=2)
    return out


def render_reviews(built: Built, glb_path: Path, out_dir: Path, clip_keys: dict[str, tuple[float, list[tuple[float, Pose]]]]) -> dict[str, str]:
    spec = built.spec
    aid = spec.asset_id
    h = spec.height
    scene = bpy.context.scene
    for coll in (built.coll_high, built.coll_low, built.coll_export):
        for obj in list(coll.all_objects):
            bpy.data.objects.remove(obj, do_unlink=True)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    rig, meshes = reimport(glb_path, out_dir, aid)
    mat = preview_material(aid, out_dir)
    for o in meshes:
        o.data.materials.clear()
        o.data.materials.append(mat)
    stumps = [o for o in meshes if o.name.startswith("stump_")]
    parts = {o.name[5:]: o for o in meshes if o.name.startswith("mesh_")}
    floor = ground(1.2 * h)
    tmp = out_dir / "renders" / f"_{aid}_tmp.png"
    stats = built.stats
    foot = f"LOW {stats['low_triangles']} TRIS, 6 BONES, 1 MATERIAL, 1024 PX KTX2 SET - RE-IMPORTED FROM {aid}.GLB"
    paths: dict[str, str] = {}

    # 1. Turntable (idle t=0) - 8 views every 45 degrees
    for s in stumps:
        s.hide_render = True
    pose_rig(rig, "idle", 0.0)
    pts = _eval_points(meshes)
    floor.hide_render = False
    panels, labels = [], []
    for k in range(8):
        a = math.radians(45 * k)
        view = (math.sin(a), 0.32, math.cos(a))
        panels.append(render_panel(scene, meshes + [floor], view, 520, 640, tmp, pts))
        labels.append(f"{45 * k} DEG")
    sheet = compose(panels, 4, f"TABLE WAR XR - {spec.title} - TURNTABLE (IDLE FRAME 0, {h:.2f} M)", foot, labels)
    path = out_dir / "renders" / f"{aid}_turntable.png"
    lib.write_png_rgb(path, sheet)
    paths["turntable"] = f"renders/{path.name}"

    # 2. Dismembered pose - stump caps visible, severed limbs offset along their seam normals
    pose_rig(rig, None, 0.0)
    for s in stumps:
        s.hide_render = False
    for limb in LIMBS:
        n = to_blender(spec.seams.get(limb, SEAMS[limb]).normal).normalized()
        parts[limb].location = n * (0.16 * h) + to_blender((0.0, 0.0, 0.0))
    bpy.context.view_layer.update()
    pts = _eval_points(meshes)
    panels, labels = [], []
    for view, label in (((0.55, 0.30, 0.85), "FRONT 3/4"), ((-0.85, 0.35, -0.55), "BACK 3/4"), ((0.0, 0.95, 0.31), "TOP - STUMP CAPS")):
        panels.append(render_panel(scene, meshes, view, 720, 720, tmp, pts))
        labels.append(label)
    # torso-only close-up showing all 5 stump caps
    for limb in LIMBS:
        parts[limb].hide_render = True
    panels.append(render_panel(scene, [parts["torso"], *stumps], (0.45, 0.55, 0.70), 720, 720, tmp))
    labels.append("TORSO + 5 STUMP CAPS")
    for limb in LIMBS:
        parts[limb].hide_render = False
        parts[limb].location = (0.0, 0.0, 0.0)
    sheet = compose(panels, 4, f"TABLE WAR XR - {spec.title} - DISMEMBERED POSE (SEALED LIMBS + VISIBLE STUMP CAPS)", foot, labels)
    path = out_dir / "renders" / f"{aid}_dismembered.png"
    lib.write_png_rgb(path, sheet)
    paths["dismembered"] = f"renders/{path.name}"
    for s in stumps:
        s.hide_render = True

    # 3. climb_edge frames against a table lip (enemy root follows the nav climb spline height)
    lip = bpy.data.meshes.new("TW_ENM_Lip")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(0.5, 0.25, 0.25), verts=list(bm.verts))
    bm.to_mesh(lip)
    bm.free()
    lip.materials.append(floor.data.materials[0])
    lip_obj = bpy.data.objects.new("TW_ENM_Lip", lip)
    scene.collection.objects.link(lip_obj)
    lip_obj.location = to_blender((0.0, -0.125, 0.125))  # table top at y = 0, lip edge at z = 0
    floor.hide_render = True
    duration = clip_keys["climb_edge"][0]
    panels, labels = [], []
    for t in (0.0, 0.25, 0.5, 0.75, 1.0):
        pose_rig(rig, "climb_edge", t * duration)
        rig.location = to_blender(climb_root(t))
        bpy.context.view_layer.update()
        pts = _eval_points(meshes) + [lip_obj.matrix_world @ Vector(c) for c in lip_obj.bound_box]
        pts = [p for p in pts if abs(p.y) < 0.4]
        panels.append(render_panel(scene, meshes + [lip_obj], (1.0, 0.12, -0.05), 560, 700, tmp, pts))
        labels.append(f"T={t * duration:.2f} S" + (" (MID)" if t == 0.5 else ""))
    rig.location = (0.0, 0.0, 0.0)
    sheet = compose(panels, 5, f"TABLE WAR XR - {spec.title} - CLIMB_EDGE (0.8 S) OVER A TABLE LIP, SIDE VIEW", foot + " - ROOT FOLLOWS NAV SPLINE", labels)
    path = out_dir / "renders" / f"{aid}_climb_edge.png"
    lib.write_png_rgb(path, sheet)
    paths["climb_edge"] = f"renders/{path.name}"

    # 4. Clip overview - every clip at quarter, half and three-quarter time
    panels, labels = [], []
    floor.hide_render = False
    lip_obj.hide_render = True
    for clip in CLIPS:
        for t in (0.25, 0.5):
            pose_rig(rig, clip, t * clip_keys[clip][0])
            panels.append(render_panel(scene, meshes + [floor], (0.75, 0.25, 0.65), 400, 480, tmp))
            labels.append(f"{clip} {t:.2f}")
    sheet = compose(panels, 6, f"TABLE WAR XR - {spec.title} - CLIP OVERVIEW (QUARTER + HALF TIME)", foot, [lb.upper() for lb in labels])
    path = out_dir / "renders" / f"{aid}_clips.png"
    lib.write_png_rgb(path, sheet)
    paths["clips"] = f"renders/{path.name}"
    return paths


def climb_root(t: float) -> Vec3:
    """Simplified src/nav/spawn-points.ts climb spline (start 0.18 m below, crest +0.02 m, land 0.08 m inward)."""
    crest_t = 0.55
    if t <= crest_t:
        u = t / crest_t
        return (0.0, -0.18 + 0.20 * (3 * u * u - 2 * u * u * u), -0.06 + 0.06 * u)
    u = (t - crest_t) / (1 - crest_t)
    return (0.0, 0.02 - 0.02 * (3 * u * u - 2 * u * u * u), 0.08 * u)


# ---------------------------------------------------------------------------
# Sources, manifest (manifest.t7b.json), provenance, driver
# ---------------------------------------------------------------------------


def save_blends(built: Built, out_dir: Path) -> dict[str, dict[str, Any]]:
    blend_dir = out_dir / "blend"
    blend_dir.mkdir(parents=True, exist_ok=True)
    result = {}
    for tier, coll in (("high", built.coll_high), ("low", built.coll_export)):
        path = blend_dir / f"{built.spec.asset_id}_{tier}.blend"
        if path.exists():
            path.unlink()
        coll.use_fake_user = True
        datablocks = {coll, *coll.all_objects}
        if tier == "low":
            datablocks |= {a for a in bpy.data.actions if a.name in CLIPS}
        bpy.data.libraries.write(str(path), datablocks, path_remap="RELATIVE_ALL", compress=True, fake_user=True)
        result[tier] = {"file": f"blend/{path.name}"}
    return result


def finalize_blends(sources: dict[str, dict[str, Any]], out_dir: Path) -> None:
    """Re-save each partial blend with its collection linked into a scene (resets bpy state)."""
    for info in sources.values():
        path = out_dir / info["file"]
        bpy.ops.wm.read_factory_settings(use_empty=True)
        with bpy.data.libraries.load(str(path), link=False) as (src, dst):
            dst.collections = list(src.collections)
            dst.actions = list(src.actions)
        for coll in dst.collections:
            coll.use_fake_user = False
            bpy.context.scene.collection.children.link(coll)
        bpy.context.scene.render.fps = FPS
        tmp = path.with_name(f"_{path.name}")
        bpy.ops.wm.save_as_mainfile(filepath=str(tmp), compress=True, relative_remap=True)
        tmp.replace(path)
        data = path.read_bytes()
        info["bytes"] = len(data)
        info["sha256"] = hashlib.sha256(data).hexdigest()
        for backup in path.parent.glob("*.blend1"):
            backup.unlink()
    bpy.ops.wm.read_factory_settings(use_empty=True)


def manifest_record(spec: EnemySpec, glb_path: Path, tex_records: list[dict[str, Any]]) -> dict[str, Any]:
    aid = spec.asset_id
    return {
        "id": aid,
        "lod": 0,
        "file": f"{aid}/{glb_path.name}",
        "sha256": hashlib.sha256(glb_path.read_bytes()).hexdigest(),
        "asset_class": aid,
        "dismemberment_contract": True,
        "limits": {"triangles": spec.tri_budget, "materials": 2, "bones": 24, "sockets": 0, "texture_size": TEX_SIZE},
        "sockets": {},
        "material_textures": {f"{aid}_mat": {r["role"]: r["file"] for r in tex_records}},
        "animations": list(CLIPS),
    }


def update_manifest(aid: str, record: dict[str, Any], tex_records: list[dict[str, Any]]) -> None:
    old = json.loads(MANIFEST_PATH.read_text()) if MANIFEST_PATH.exists() else {"version": 1, "models": [], "textures": []}
    models = {m["id"]: m for m in old["models"]}
    textures = {t["file"]: t for t in old["textures"] if not t["file"].startswith(f"{aid}/")}
    models[aid] = record
    for rec in tex_records:
        textures[rec["file"]] = rec
    manifest = {
        "version": 1,
        "models": [models[a] for a in MANIFEST_ORDER if a in models],
        "textures": [textures[k] for k in sorted(textures, key=lambda f: (MANIFEST_ORDER.index(f.split("/")[0]), f))],
    }
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def parse_args(argv: list[str], aid: str) -> argparse.Namespace:
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(description=f"Generate the Table War XR {aid} enemy asset.")
    parser.add_argument("--output", type=Path, default=ENEMIES_DIR / aid)
    parser.add_argument("--preview", action="store_true", help="Build + flat-shaded silhouette render only (no bake/export).")
    parser.add_argument("--skip-renders", action="store_true")
    return parser.parse_args(argv)


def preview_silhouette(built: Built, out_dir: Path) -> None:
    """Quick review of the high source with flat library-palette colours (iteration aid, not shipped)."""
    scene = bpy.context.scene
    for info in built.infos.values():
        wpn.route_material(info, "shade")
    wpn.isolate([built.coll_high])
    for n, o in built.highs.items():
        o.hide_render = n.startswith("stump_")
    objs = [o for n, o in built.highs.items() if not n.startswith("stump_")]
    pts = _eval_points(objs)
    panels = [render_panel(scene, objs, v, 560, 700, out_dir / "renders" / "_prev.png", pts) for v in ((0, 0.25, 1), (1, 0.25, 0), (0, 0.25, -1), (0.7, 0.35, 0.7))]
    sheet = compose(panels, 4, f"{built.spec.title} - HIGH SOURCE PREVIEW", f"HIGH {built.stats['high_triangles']} / LOW {built.stats['low_triangles']} TRIS", ["FRONT", "LEFT SIDE", "BACK", "3/4"])
    path = Path("/tmp") / f"{built.spec.asset_id}_preview.png"
    lib.write_png_rgb(path, sheet)
    print(f"[preview] {path}")


def run(spec: EnemySpec, clips: dict[str, tuple[float, list[tuple[float, Pose]]]]) -> None:
    args = parse_args(sys.argv, spec.asset_id)
    out_dir: Path = args.output.resolve()
    (out_dir / "renders").mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.render.fps = FPS
    t0 = time.perf_counter()
    built = build_enemy(spec)
    if args.preview:
        preview_silhouette(built, out_dir)
        return

    from ktx2 import VERSION as KTX_VERSION  # type: ignore[import-not-found]
    from validate_glbs import verify_manifest  # type: ignore[import-not-found]

    unwrap_and_pack(built)
    maps = bake_enemy(built)
    check_atlas_orientation(built)
    tex_records = write_textures(built, maps, out_dir)
    wpn.set_low_preview_material(type("B", (), {"spec": type("S", (), {"asset_id": spec.asset_id})(), "bake_mat": built.bake_mat})(), out_dir)
    wpn.isolate([built.coll_low])
    join_nodes(built)
    build_rig(built)
    bind_meshes(built)
    durations = add_clips(built, clips)
    glb_path = out_dir / f"{spec.asset_id}.glb"
    export_glb(built, glb_path)
    doc = post_process_glb(built, glb_path, tex_records)
    record = manifest_record(spec, glb_path, tex_records)
    sources = save_blends(built, out_dir)
    renders = {} if args.skip_renders else render_reviews(built, glb_path, out_dir, clips)
    finalize_blends(sources, out_dir)
    update_manifest(spec.asset_id, record, tex_records)
    stats = built.stats
    stats.pop("material_ids", None)
    provenance = {
        "schemaVersion": 1,
        "generator": f"blender/gen_{'orc' if spec.asset_id == 'orc_marauder' else 'troll'}.py",
        "sharedEnemyKit": "blender/gen_orc.py",
        "materialLibrary": "blender/materials.py",
        "blenderVersion": bpy.app.version_string,
        "ktxVersion": KTX_VERSION,
        "assetId": spec.asset_id,
        "title": spec.title,
        "heightMeters": spec.height,
        "coordinateFrame": "glTF +Y up, +Z forward (character faces +Z, its left is +X), meters, feet on Y = 0",
        "rig": {
            "bones": list(BONES),
            "boneHeadsMeters": {b: [round(c * spec.height, 6) for c in BONE_HEAD[b]] for b in BONES},
            "restRotation": "identity on every joint",
            "skinning": "each mesh_<part> is weighted 100 % to its own bone (rigid 6-body ragdoll mapping)",
            "stumpCaps": "unskinned rigid children of the torso joint, extras.visible = false + KHR_node_visibility visible = false",
        },
        "clips": {name: {"duration_s": durations[name], "fps": FPS, "root_motion": "in place (code owns translation and facing)"} for name in CLIPS},
        "materials": {k: (v.lib_id if isinstance(v, wpn.MatRecipe) else "flat") for k, v in spec.materials.items()},
        "notes": spec.notes,
        "stats": stats,
        "glb": {"file": glb_path.name, "sha256": record["sha256"], "bytes": glb_path.stat().st_size, "nodes": [n.get("name") for n in doc["nodes"]]},
        "textures": tex_records,
        "sources": sources,
        "renders": renders,
        "approval": {"status": "pending_owner_review", "gate": "P3-T8 docs/art-review-index.md; runtime promotion in P4-T1"},
        "total_seconds": round(time.perf_counter() - t0, 1),
    }
    prov_path = out_dir / "provenance.json"
    prov_path.write_text(json.dumps(provenance, indent=2, default=lambda o: round(float(o), 6)) + "\n", encoding="utf-8")
    one = out_dir / "_manifest.single.json"
    single = {"version": 1, "models": [{**record, "file": glb_path.name}], "textures": [{**r, "file": r["file"].split("/", 1)[1]} for r in tex_records]}
    single["models"][0]["material_textures"] = {f"{spec.asset_id}_mat": {r["role"]: r["file"].split("/", 1)[1] for r in tex_records}}
    one.write_text(json.dumps(single))
    try:
        verify_manifest(one, None)
    finally:
        one.unlink()
    wpn.biome_format([MANIFEST_PATH, prov_path])
    print(f"[{spec.asset_id}] done in {provenance['total_seconds']}s: {stats['low_triangles']} tris, clips {stats['contract_self_check']['clip_durations_s']}")


# ---------------------------------------------------------------------------
# Shared shell helpers for archetype specs (all coordinates in units of H)
# ---------------------------------------------------------------------------


def cone(g: wpn.PartBuilder, h: float, base: Vec3, axis: Vec3, length: float, r: float, *, seg: tuple[int, int] = (5, 18), bend: Vec3 | None = None) -> None:
    """Closed tapered spike/tusk/horn; `bend` curves the tip toward a direction (sweep path)."""
    a = Vector(axis).normalized()
    b0 = Vector(base) * h
    n = wpn._hi(g, 3 if bend is not None else 1, 10)
    path, radii = [], []
    for i in range(n + 1):
        t = i / n
        p = b0 + a * (length * h * t)
        if bend is not None:
            p += Vector(bend) * (h * length * 0.35 * t * t)
        path.append(tuple(p))
        rr = r * h * (1.0 - t) ** 0.9 if i < n else 0.0
        radii.append((rr, rr))
    path.insert(0, tuple(b0 - a * (0.002 * h)))
    radii.insert(0, (0.0, 0.0))
    wpn.sweep(g, path, radii, wpn._hi(g, *seg), tile=0.06 * h, axis=None, up=(0.0, 0.0, 1.0) if abs(a.z) < 0.9 else (1.0, 0.0, 0.0))


def ball(g: wpn.PartBuilder, h: float, c: Vec3, r: float, *, squash: float = 1.0, axis: Vec3 = (0.0, 0.0, 1.0)) -> None:
    n = wpn._hi(g, 4, 12)
    prof = [(-r * h, 0.0)] + [(-r * h * math.cos(math.pi * k / n), r * h * math.sin(math.pi * k / n)) for k in range(1, n)] + [(r * h, 0.0)]
    wpn.lathe(g, tuple(Vector(c) * h), axis, prof, wpn._hi(g, 7, 24), tile=0.04 * h, squash=squash, up=(0.0, 1.0, 0.0) if abs(axis[1]) < 0.9 else (1.0, 0.0, 0.0))


def rod(g: wpn.PartBuilder, h: float, a: Vec3, b: Vec3, r: float, *, seg: tuple[int, int] = (7, 20), knob: float = 0.0) -> None:
    pa, pb = Vector(a) * h, Vector(b) * h
    axis = (pb - pa).normalized()
    length = (pb - pa).length
    rr = r * h
    prof = [(0.0, 0.0), (0.0, rr), (length, rr), (length, 0.0)]
    if knob:
        kr = knob * h
        prof = [(0.0, 0.0), (0.0, rr), (length - kr, rr), (length - kr, kr), (length, kr * 0.8), (length + kr * 0.5, 0.0)]
    wpn.lathe(g, tuple(pa), tuple(axis), prof, wpn._hi(g, *seg), tile=0.06 * h, up=(0.0, 0.0, 1.0) if abs(axis.z) < 0.9 else (1.0, 0.0, 0.0))


def flap(g: wpn.PartBuilder, h: float, outline: list[tuple[float, float]], origin: Vec3, axis_a: Vec3, axis_b: Vec3, half: float, *, tile: float = 0.08) -> None:
    """Thin closed cloth/blade slab from an outline (units of H)."""
    wpn.slab(
        g,
        [(u * h, v * h) for u, v in outline],
        tuple(Vector(origin) * h),
        axis_a,
        axis_b,
        edge_half=half * 0.55 * h,
        peak_half=half * h,
        round_dist=0.03 * h,
        step=wpn._hi(g, 0.06, 0.008) * h,
        tile=tile * h,
        profile="linear",
    )


# ---------------------------------------------------------------------------
# Orc Marauder (0.17 m): stocky V-torso, olive hide, horned spiked pauldrons, iron cuirass,
# leather harness, crimson loincloth, iron-cuffed boots, notched broad cleaver in the right fist
# ---------------------------------------------------------------------------

ORC_H = 0.17

ORC_BLOBS: list[Blob] = [
    # torso: broad barrel chest, thick waist, hips narrower than the shoulders
    Blob("ellipsoid", (0.0, 0.65, -0.005), (0.135, 0.12, 0.092)),
    Blob("ellipsoid", (0.0, 0.55, 0.012), (0.112, 0.09, 0.088)),
    Blob("ellipsoid", (0.0, 0.47, 0.0), (0.09, 0.06, 0.074)),
    Blob("capsule", (0.04, 0.745, -0.02), (0.135, 0.73, -0.012), 0.038),  # trapezius / shoulder yoke
    Blob("ellipsoid", (0.0, 0.69, 0.05), (0.1, 0.055, 0.045), mirror=False),  # single slab chest
    Blob("capsule", (0.0, 0.72, 0.0), (0.0, 0.81, 0.03), 0.07),  # short thick neck
    # head: low and forward, heavy under-bite jaw and brow
    Blob("ellipsoid", (0.0, 0.9, 0.035), (0.08, 0.082, 0.08), mirror=False),
    Blob("ellipsoid", (0.0, 0.845, 0.07), (0.084, 0.05, 0.066), mirror=False),
    Blob("ellipsoid", (0.0, 0.925, 0.098), (0.074, 0.022, 0.03), mirror=False),
    Blob("ball", (0.0, 0.885, 0.118), 0.022, mirror=False),  # nose
    Blob("capsule", (0.074, 0.905, 0.0), (0.112, 0.928, -0.022), 0.011),  # small pointed ears
    # arms (left authored, mirrored): heavy deltoid, thick forearm, big fist
    Blob("ball", (0.176, 0.73, 0.0), 0.062),
    Blob("capsule", (0.19, 0.7, 0.0), (0.236, 0.51, 0.012), 0.05),
    Blob("ball", (0.21, 0.615, 0.034), 0.044),
    Blob("capsule", (0.236, 0.51, 0.012), (0.262, 0.34, 0.042), 0.052),
    Blob("ellipsoid", (0.268, 0.285, 0.052), (0.05, 0.054, 0.054)),
    # legs: short, sturdy, slimmer at the hip
    Blob("capsule", (0.1, 0.4, 0.0), (0.12, 0.235, 0.012), 0.062),
    Blob("capsule", (0.12, 0.235, 0.012), (0.122, 0.075, 0.0), 0.056),
    Blob("ellipsoid", (0.124, 0.038, 0.035), (0.058, 0.038, 0.09)),
]


def _orc_paint(part: str, c: Vector, n: Vector) -> str:
    if part == "head" and abs(c.x) < 0.05 and 0.818 < c.y < 0.84 and c.z > 0.1 and n.z > 0.3:
        return "mouth"
    return "skin"


def _orc_cuirass(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    plate(g, ctx, [((0, 0.555, 0), (0, 1, 0)), ((0, 0.742, 0), (0, -1, 0)), ((0.122, 0, 0), (-1, 0, 0)), ((-0.122, 0, 0), (1, 0, 0))], 0.006, 0.014, lo_faces=70)


def _orc_belt(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    band(g, ctx, (0.0, 0.512, 0.015), (0.0, 1.0, 0.0), 0.05, 0.006, 0.012)


def _orc_buckle(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    h = ctx.h
    prof = [(0.0, 0.0), (0.0, 0.034 * h), (0.009 * h, 0.03 * h), (0.012 * h, 0.0)]
    wpn.lathe(g, tuple(Vector((0.0, 0.512, 0.098)) * h), (0.0, 0.0, 1.0), prof, 6, tile=0.04 * h, phase=math.pi / 6, up=(0.0, 1.0, 0.0))


def _orc_strap(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    band(g, ctx, (0.0, 0.655, 0.0), (0.55, -0.83, 0.0), 0.032, 0.022, 0.009)


def _orc_loin(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    front = [(-0.07, 0.0), (0.07, 0.0), (0.06, -0.16), (0.035, -0.205), (0.01, -0.17), (-0.02, -0.215), (-0.045, -0.175), (-0.062, -0.19)]
    flap(g, ctx.h, front, (0.0, 0.49, 0.098), (1.0, 0.0, 0.0), (0.0, 0.97, -0.24), 0.006)
    back = [(-0.075, 0.0), (0.075, 0.0), (0.065, -0.15), (0.03, -0.19), (0.0, -0.16), (-0.035, -0.2), (-0.068, -0.16)]
    flap(g, ctx.h, back, (0.0, 0.49, -0.088), (1.0, 0.0, 0.0), (0.0, 0.97, 0.24), 0.006)


def _orc_eyes(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    for s in (1.0, -1.0):
        ball(g, ctx.h, (0.032 * s, 0.9, 0.103), 0.012)


def _orc_tusks(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    for s in (1.0, -1.0):
        cone(g, ctx.h, (0.04 * s, 0.84, 0.118), (0.2 * s, 1.0, 0.2), 0.05, 0.012, bend=(0.3 * s, 0.0, -0.2))


def _orc_pauldron(side: float) -> ShellFn:
    def build(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
        h = ctx.h
        sx = side
        plate(g, ctx, [((0.152 * sx, 0, 0), (sx, 0, 0)), ((0, 0.655, 0), (0, 1, 0))], 0.012, 0.022, lo_faces=48, keep=lambda c: c.y > 0.66 + 0.25 * (abs(c.x) - 0.15))
        cone(g, h, (0.178 * sx, 0.79, 0.0), (0.35 * sx, 1.0, -0.1), 0.075, 0.022, bend=(0.6 * sx, 0.2, 0.0))
        cone(g, h, (0.205 * sx, 0.75, 0.05), (0.6 * sx, 0.7, 0.45), 0.04, 0.013)
        cone(g, h, (0.205 * sx, 0.75, -0.05), (0.6 * sx, 0.7, -0.45), 0.04, 0.013)

    return build


def _orc_bracer(side: float) -> ShellFn:
    def build(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
        a = Vector((0.266 - 0.238, 0.335 - 0.505, 0.042 - 0.012)).normalized()
        band(g, ctx, (0.252 * side, 0.415, 0.028), (a.x * side, a.y, a.z), 0.085, 0.005, 0.014, up=(0.0, 0.0, 1.0))

    return build


def _orc_boot(side: float) -> ShellFn:
    def build(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
        plate(g, ctx, [((0, 0.155, 0), (0, -1, 0)), ((0, 0.012, 0), (0, 1, 0)), ((0.03 * side, 0, 0), (side, 0, 0))], 0.004, 0.014, lo_faces=32)
        band(g, ctx, (0.122 * side, 0.16, 0.004), (0.0, 1.0, 0.0), 0.03, 0.012, 0.012)

    return build


def _orc_knee(side: float) -> ShellFn:
    def build(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
        plate(g, ctx, [((0, 0.205, 0), (0, 1, 0)), ((0, 0.285, 0), (0, -1, 0)), ((0, 0, 0.03), (0, 0, 1)), ((0.07 * side, 0, 0), (side, 0, 0)), ((0.18 * side, 0, 0), (-side, 0, 0))], 0.004, 0.016, lo_faces=16)
        cone(g, ctx.h, (0.122 * side, 0.245, 0.072), (0.0, 0.1, 1.0), 0.03, 0.012)

    return build


def _orc_cleaver(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    h = ctx.h
    x, y = -0.272, 0.285
    rod(g, h, (x, y, -0.04), (x, y, 0.115), 0.017, knob=0.022)
    blade = [(0.0, 0.035), (0.31, 0.04), (0.33, 0.0), (0.32, -0.15), (0.26, -0.152), (0.245, -0.135), (0.21, -0.15), (0.12, -0.148), (0.1, -0.13), (0.075, -0.146), (0.0, -0.14)]
    flap(g, h, blade, (x, y + 0.01, 0.105), (0.0, 0.0, 1.0), (0.0, 1.0, 0.0), 0.011, tile=0.12)


ORC = EnemySpec(
    asset_id="orc_marauder",
    title="ORC MARAUDER",
    height=ORC_H,
    tri_budget=5500,
    materials={
        "skin": wpn.MatRecipe("mat_skin_orc", uv_scale=1.0),
        "iron": wpn.MatRecipe("mat_forged_iron", uv_scale=1.0),
        "leather": wpn.MatRecipe("mat_leather_grip", uv_scale=1.0),
        "cloth": wpn.MatRecipe("mat_cloth_banner", uv_scale=1.0),
        "gore": wpn.MatRecipe("mat_gore_stump", uv_scale=1.0),
        "bone": wpn.MatRecipe("mat_aged_bone", uv_scale=1.0),
        "eye": FlatRecipe("#f2a33a", 0.95, 0.3, 0.0, emissive_hex="#b8460c"),
        "mouth": FlatRecipe("#4a1418", 0.6, 0.62, 0.0),
    },
    orm_ranges={"eye": ((0.85, 1.0), (0.25, 0.35), (0.0, 0.02)), "mouth": ((0.4, 1.0), (0.55, 0.7), (0.0, 0.02))},
    blobs=ORC_BLOBS,
    paint=_orc_paint,
    shells=[
        ShellSpec("cuirass", "torso", "iron", _orc_cuirass),
        ShellSpec("belt", "torso", "leather", _orc_belt),
        ShellSpec("buckle", "torso", "iron", _orc_buckle),
        ShellSpec("strap", "torso", "leather", _orc_strap),
        ShellSpec("loincloth", "torso", "cloth", _orc_loin),
        ShellSpec("eyes", "head", "eye", _orc_eyes),
        ShellSpec("tusks", "head", "bone", _orc_tusks),
        ShellSpec("pauldron_l", "arm_l", "iron", _orc_pauldron(1.0)),
        ShellSpec("pauldron_r", "arm_r", "iron", _orc_pauldron(-1.0)),
        ShellSpec("bracer_l", "arm_l", "iron", _orc_bracer(1.0)),
        ShellSpec("bracer_r", "arm_r", "iron", _orc_bracer(-1.0)),
        ShellSpec("boot_l", "leg_l", "leather", _orc_boot(1.0)),
        ShellSpec("boot_r", "leg_r", "leather", _orc_boot(-1.0)),
        ShellSpec("knee_l", "leg_l", "iron", _orc_knee(1.0)),
        ShellSpec("knee_r", "leg_r", "iron", _orc_knee(-1.0)),
        ShellSpec("cleaver", "arm_r", "iron", _orc_cleaver),
    ],
    seeds={
        "torso": (0.0, 0.62, 0.12),
        "head": (0.0, 0.96, 0.08),
        "arm_l": (0.28, 0.25, 0.08),
        "arm_r": (-0.28, 0.25, 0.08),
        "leg_l": (0.124, 0.03, 0.12),
        "leg_r": (-0.124, 0.03, 0.12),
    },
    gates={"head": 0.1, "arm_l": 0.11, "arm_r": 0.11, "leg_l": 0.1, "leg_r": 0.1},
    skin_tris=1850,
    stump_bone={limb: True for limb in LIMBS},
    notes={"weapon": "cleaver is part of mesh_arm_r (drops with a severed right arm)"},
)


def _orc_clips() -> dict[str, tuple[float, list[tuple[float, Pose]]]]:
    rest: Pose = {}
    return {
        "idle": (
            2.0,
            [
                (0.0, {"torso": (0.02, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.06), "arm_r": (-0.05, 0.0, -0.06)}),
                (0.5, {"root": (0.0, -0.008, 0.0), "torso": (0.06, 0.0, 0.0), "head": (-0.06, 0.08, 0.0), "arm_l": (-0.05, 0.0, 0.1), "arm_r": (-0.1, 0.0, -0.1)}),
                (1.0, {"torso": (0.02, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.06), "arm_r": (-0.05, 0.0, -0.06)}),
            ],
        ),
        "run": (
            0.6,
            [
                (0.0, {"root": (0.0, -0.01, 0.0), "torso": (0.2, 0.06, 0.0), "leg_l": (-0.6, 0.0, 0.0), "leg_r": (0.5, 0.0, 0.0), "arm_l": (0.5, 0.0, 0.12), "arm_r": (-0.45, 0.0, -0.12)}),
                (0.25, {"root": (0.0, 0.02, 0.0), "torso": (0.2, 0.0, 0.0), "leg_l": (-0.05, 0.0, 0.0), "leg_r": (-0.05, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.12), "arm_r": (0.0, 0.0, -0.12)}),
                (0.5, {"root": (0.0, -0.01, 0.0), "torso": (0.2, -0.06, 0.0), "leg_l": (0.5, 0.0, 0.0), "leg_r": (-0.6, 0.0, 0.0), "arm_l": (-0.45, 0.0, 0.12), "arm_r": (0.5, 0.0, -0.12)}),
                (0.75, {"root": (0.0, 0.02, 0.0), "torso": (0.2, 0.0, 0.0), "leg_l": (-0.05, 0.0, 0.0), "leg_r": (-0.05, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.12), "arm_r": (0.0, 0.0, -0.12)}),
                (1.0, {"root": (0.0, -0.01, 0.0), "torso": (0.2, 0.06, 0.0), "leg_l": (-0.6, 0.0, 0.0), "leg_r": (0.5, 0.0, 0.0), "arm_l": (0.5, 0.0, 0.12), "arm_r": (-0.45, 0.0, -0.12)}),
            ],
        ),
        "climb_edge": (
            0.8,
            [
                (0.0, {"torso": (0.35, 0.0, 0.0), "head": (-0.35, 0.0, 0.0), "arm_l": (-2.7, 0.0, 0.15), "arm_r": (-2.7, 0.0, -0.15), "leg_l": (0.15, 0.0, 0.0), "leg_r": (0.3, 0.0, 0.0)}),
                (0.3, {"torso": (0.45, 0.0, 0.0), "head": (-0.3, 0.0, 0.0), "arm_l": (-1.9, 0.0, 0.2), "arm_r": (-2.0, 0.0, -0.2), "leg_l": (-0.9, 0.0, 0.0), "leg_r": (0.2, 0.0, 0.0)}),
                (0.55, {"torso": (0.6, 0.0, 0.0), "head": (-0.35, 0.0, 0.0), "arm_l": (-0.7, 0.0, 0.25), "arm_r": (-0.8, 0.0, -0.25), "leg_l": (-0.4, 0.0, 0.0), "leg_r": (-1.1, 0.0, 0.0)}),
                (0.8, {"torso": (0.3, 0.0, 0.0), "head": (-0.15, 0.0, 0.0), "arm_l": (-0.25, 0.0, 0.15), "arm_r": (-0.3, 0.0, -0.15), "leg_l": (0.1, 0.0, 0.0), "leg_r": (-0.45, 0.0, 0.0)}),
                (1.0, {"torso": (0.15, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.1), "arm_r": (-0.1, 0.0, -0.1)}),
            ],
        ),
        "attack_wall": (
            1.0,
            [
                (0.0, {"torso": (0.05, 0.0, 0.0), "arm_r": (-0.05, 0.0, -0.06), "arm_l": (0.0, 0.0, 0.06)}),
                (0.3, {"root": (0.0, 0.01, 0.0), "torso": (-0.15, -0.35, 0.0), "head": (0.1, 0.2, 0.0), "arm_r": (-2.75, 0.0, -0.25), "arm_l": (-0.6, 0.0, 0.3), "leg_l": (-0.25, 0.0, 0.0), "leg_r": (0.2, 0.0, 0.0)}),
                (0.48, {"root": (0.0, -0.025, 0.0), "torso": (0.45, 0.25, 0.0), "head": (-0.25, -0.1, 0.0), "arm_r": (-0.7, 0.0, 0.1), "arm_l": (0.2, 0.0, 0.2), "leg_l": (-0.35, 0.0, 0.0), "leg_r": (0.3, 0.0, 0.0)}),
                (0.65, {"root": (0.0, -0.02, 0.0), "torso": (0.4, 0.2, 0.0), "head": (-0.2, -0.1, 0.0), "arm_r": (-0.6, 0.0, 0.1), "arm_l": (0.15, 0.0, 0.2), "leg_l": (-0.3, 0.0, 0.0), "leg_r": (0.25, 0.0, 0.0)}),
                (1.0, {"torso": (0.05, 0.0, 0.0), "arm_r": (-0.05, 0.0, -0.06), "arm_l": (0.0, 0.0, 0.06)}),
            ],
        ),
        "attack_keep": (
            1.0,
            [
                (0.0, {"torso": (0.05, 0.0, 0.0), "arm_r": (-0.05, 0.0, -0.06), "arm_l": (0.0, 0.0, 0.06)}),
                (0.3, {"torso": (0.1, -0.6, 0.0), "arm_r": (-0.6, -0.4, -1.35), "arm_l": (-0.4, 0.0, 0.35), "head": (0.0, 0.35, 0.0), "leg_l": (-0.2, 0.0, 0.0)}),
                (0.5, {"root": (0.0, -0.015, 0.0), "torso": (0.25, 0.55, 0.0), "arm_r": (-1.45, 0.3, -0.9), "arm_l": (0.3, 0.0, 0.25), "head": (0.0, -0.3, 0.0), "leg_l": (-0.3, 0.0, 0.0), "leg_r": (0.2, 0.0, 0.0)}),
                (0.68, {"root": (0.0, -0.01, 0.0), "torso": (0.2, 0.45, 0.0), "arm_r": (-1.2, 0.2, -0.6), "arm_l": (0.25, 0.0, 0.2), "head": (0.0, -0.2, 0.0), "leg_l": (-0.25, 0.0, 0.0), "leg_r": (0.15, 0.0, 0.0)}),
                (1.0, {"torso": (0.05, 0.0, 0.0), "arm_r": (-0.05, 0.0, -0.06), "arm_l": (0.0, 0.0, 0.06)}),
            ],
        ),
        "flinch": (
            0.4,
            [
                (0.0, {"torso": (0.02, 0.0, 0.0), **rest}),
                (0.25, {"root": (0.0, -0.01, -0.01), "torso": (-0.38, 0.12, 0.05), "head": (-0.4, -0.15, 0.0), "arm_l": (-0.5, 0.0, 0.45), "arm_r": (-0.4, 0.0, -0.45), "leg_l": (0.2, 0.0, 0.0), "leg_r": (-0.1, 0.0, 0.0)}),
                (1.0, {"torso": (0.02, 0.0, 0.0)}),
            ],
        ),
    }


ORC_CLIPS = _orc_clips()

if __name__ == "__main__":
    run(ORC, ORC_CLIPS)
