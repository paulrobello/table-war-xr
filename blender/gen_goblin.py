"""Deterministic Blender 5.2.2 LTS generator for the Table War XR Goblin Raider (P3-T7a).

Also hosts the dismemberment-ready enemy kit reused by `blender/gen_sapper.py`:

- Parts are closed procedural shells authored in glTF space (+Y up, +Z forward, meters) and
  built twice (high-poly Cycles bake source, low-poly runtime receiver) with the P3-T6 weapon
  builders and the shared `blender/materials.py` library.
- Low parts are grouped by anatomical zone into six rigidly skinned, watertight sub-meshes
  (`mesh_torso`, `mesh_head`, `mesh_arm_l`, `mesh_arm_r`, `mesh_leg_l`, `mesh_leg_r`). Every
  limb carries its own sealed gore (or bone-shatter) disc at its sever seam.
- Five hidden stump caps (`stump_neck`, `stump_shoulder_l/r`, `stump_hip_l/r`) are bone-parented
  directly to `torso` and export with `extras.visible = false`.
- The armature has exactly six bones (`torso` root, `head`, `arm_l`, `arm_r`, `leg_l`, `leg_r`),
  matching the six-body Rapier ragdoll in `src/physics/ragdoll-pool.ts`.
- Six in-place NLA clips (`idle`, `run`, `climb_edge` 0.8 s, `attack_wall`, `attack_keep`,
  `flinch`). The simulation owns translation, climb ascent and yaw; clips never translate the
  root beyond a few millimetres of body bob.
- One baked 1024 px texture set (baseColor / normal / ORM / emissive) encoded to UASTC KTX2 via
  `scripts/assets/encode_ktx2.py` and bound through required `KHR_texture_basisu`.

Headless invocation (never attach to a live Blender session):

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_goblin.py -- [--skip-renders]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

import gen_weapons as wk  # noqa: E402
import materials as lib  # noqa: E402
from gen_weapons import (  # noqa: E402
    GLTF_TO_BLENDER,
    TEX_SIZE,
    MatRecipe,
    PartBuilder,
    lathe,
    slab,
    sweep,
    to_blender,
)

REPO_ROOT = BLENDER_DIR.parent
ENEMIES_DIR = REPO_ROOT / "assets-source" / "enemies"
MANIFEST_PATH = ENEMIES_DIR / "manifest.t7a.json"
ASSET_ORDER: tuple[str, ...] = ("goblin_raider", "skeleton_sapper")
CLASS_TRI_BUDGET = {"goblin_raider": 3500, "skeleton_sapper": 4000}
ZONES: tuple[str, ...] = ("torso", "head", "arm_l", "arm_r", "leg_l", "leg_r")
STUMPS: tuple[str, ...] = ("stump_neck", "stump_shoulder_l", "stump_shoulder_r", "stump_hip_l", "stump_hip_r")
CLIP_ORDER: tuple[str, ...] = ("idle", "run", "climb_edge", "attack_wall", "attack_keep", "flinch")
FPS = 30
TAU = math.tau

Vec3 = tuple[float, float, float]
Pose = dict[str, tuple[float, float, float, Vec3]]
RuneFn = Callable[[Vector, Vector], tuple[float, float] | None]


# ---------------------------------------------------------------------------
# Mask strip (cells stacked along V): carved/glowing overlays for caps, eyes, teeth
# ---------------------------------------------------------------------------

MASK_CELLS = ("bone_ring", "pupil", "solid", "teeth", "shatter", "nostril")


def _cell_mask(name: str, px: np.ndarray, py: np.ndarray) -> np.ndarray:
    dx, dy = px - 0.5, py - 0.5
    r = np.hypot(dx, dy)
    if name == "bone_ring":
        ring = np.clip((0.035 - np.abs(r - 0.235)) / 0.012 + 0.5, 0.0, 1.0)
        marrow = np.clip((0.06 - r) / 0.012 + 0.5, 0.0, 1.0) * 0.55
        return np.maximum(ring, marrow)
    if name == "pupil":
        d = np.hypot(dx / 0.11, dy / 0.36)
        return np.clip((1.0 - d) / 0.12 + 0.5, 0.0, 1.0)
    if name == "solid":
        return np.ones_like(px)
    if name == "teeth":
        gap = np.abs(((px * 6.0) % 1.0) - 0.5)
        return np.clip((gap - 0.40) / 0.04 + 0.5, 0.0, 1.0)
    if name == "shatter":
        th = np.arctan2(dy, dx)
        cracks = np.zeros_like(px)
        for k, base in enumerate((0.3, 1.45, 2.5, 3.6, 4.7, 5.6)):
            wob = base + 0.18 * np.sin(r * 31.0 + k * 1.7)
            d_ang = np.abs((th - wob + math.pi) % TAU - math.pi) * np.maximum(r, 1e-3)
            cracks = np.maximum(cracks, np.clip((0.016 - d_ang) / 0.008 + 0.5, 0.0, 1.0) * (r > 0.08) * (r < 0.47))
        core = np.clip((0.13 - r) / 0.03 + 0.5, 0.0, 1.0)
        return np.maximum(cracks, core)
    if name == "nostril":
        a = np.hypot((dx - 0.13) / 0.09, dy / 0.2)
        b = np.hypot((dx + 0.13) / 0.09, dy / 0.2)
        return np.clip((1.0 - np.minimum(a, b)) / 0.15 + 0.5, 0.0, 1.0)
    raise KeyError(name)


def build_mask_image(cell: int = 128) -> bpy.types.Image:
    height = cell * len(MASK_CELLS)
    mask = np.zeros((height, cell), dtype=np.float32)
    ys, xs = np.mgrid[0:cell, 0:cell]
    px, py = (xs + 0.5) / cell, (ys + 0.5) / cell
    for i, name in enumerate(MASK_CELLS):
        mask[i * cell : (i + 1) * cell] = _cell_mask(name, px, py)
    img = bpy.data.images.new("TW_ENM_MaskStrip", width=cell, height=height, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.repeat(mask[:, :, None], 4, axis=2)
    rgba[:, :, 3] = 1.0
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def cell_uv(name: str, u: float, v: float) -> tuple[float, float]:
    idx = MASK_CELLS.index(name)
    u = min(0.98, max(0.02, u))
    v = min(0.98, max(0.02, v))
    return (u, (idx + v) / len(MASK_CELLS))


def _basis(axis: Vector) -> tuple[Vector, Vector]:
    ref = Vector((0.0, 1.0, 0.0)) if abs(axis.y) < 0.9 else Vector((0.0, 0.0, 1.0))
    e1 = axis.cross(ref).normalized()
    return e1, axis.cross(e1).normalized()


def disc_rune(center: Vec3, axis: Vec3, radius: float, cell: str) -> RuneFn:
    c, a = Vector(center), Vector(axis).normalized()
    e1, e2 = _basis(a)

    def fn(co: Vector, fc: Vector) -> tuple[float, float]:
        d = co - c
        return cell_uv(cell, 0.5 + d.dot(e1) / (2.0 * radius), 0.5 + d.dot(e2) / (2.0 * radius))

    return fn


def front_rune(centers: list[Vec3], half_w: float, half_h: float, cell: str) -> RuneFn:
    """Planar +Z projection around the nearest of several centers (eyes, teeth bands)."""
    cs = [Vector(c) for c in centers]

    def fn(co: Vector, fc: Vector) -> tuple[float, float]:
        c = min(cs, key=lambda p: (fc - p).length)
        return cell_uv(cell, 0.5 + (co.x - c.x) / (2 * half_w), 0.5 + (co.y - c.y) / (2 * half_h))

    return fn


def solid_rune(co: Vector, fc: Vector) -> tuple[float, float]:
    return cell_uv("solid", 0.5, 0.5)


# ---------------------------------------------------------------------------
# Shape helpers (glTF space, closed shells)
# ---------------------------------------------------------------------------


def _catmull3(points: list[Vector], per_seg: int) -> list[Vector]:
    pts = [points[0] * 2 - points[1], *points, points[-1] * 2 - points[-2]]
    out: list[Vector] = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        for s in range(per_seg):
            t = s / per_seg
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(points[-1].copy())
    return out


def tube(
    g: PartBuilder,
    pts: list[Vec3],
    radii: list[tuple[float, float]],
    *,
    seg: tuple[int, int] = (8, 24),
    up: Vec3 = (0.0, 0.0, 1.0),
    tile: float = 0.1,
    radial: Callable[[float, Vector, float], float] | None = None,
    radial_lo: Callable[[float, Vector, float], float] | None = None,
    cap: float = 0.0003,
    sub: int = 4,
) -> None:
    """Closed tube: poles pushed `cap` metres past each end along the end tangents."""
    path = [Vector(p) for p in pts]
    rad = [Vector((rx, ry, 0.0)) for rx, ry in radii]
    if g.hi and sub > 1:
        path = _catmull3(path, sub)
        rad = [r for i in range(len(rad) - 1) for r in (rad[i].lerp(rad[i + 1], s / sub) for s in range(sub))] + [rad[-1]]
    start = path[0] - (path[1] - path[0]).normalized() * cap
    end = path[-1] + (path[-1] - path[-2]).normalized() * cap
    full = [start, *path, end]
    rr = [(0.0, 0.0)] + [(r.x, r.y) for r in rad] + [(0.0, 0.0)]
    fn = radial if g.hi else radial_lo
    sweep(g, [tuple(p) for p in full], rr, seg[1] if g.hi else seg[0], tile=tile, up=up, radial=fn)


def ellipsoid(
    g: PartBuilder,
    center: Vec3,
    axis: Vec3,
    length: float,
    r: float,
    *,
    squash: float = 1.0,
    up: Vec3 = (0.0, 1.0, 0.0),
    seg: tuple[int, int] = (10, 28),
    rows: tuple[int, int] = (6, 18),
    front: float = 1.0,
    tile: float = 0.1,
    radial: Callable[[float, Vector, float], float] | None = None,
    radial_lo: Callable[[float, Vector, float], float] | None = None,
) -> None:
    n = rows[1] if g.hi else rows[0]
    prof = []
    for k in range(n + 1):
        a = math.pi * k / n
        t = -0.5 * length * math.cos(a)
        taper = 1.0 + (front - 1.0) * (t / length + 0.5)
        prof.append((t, r * math.sin(a) * taper if 0 < k < n else 0.0))
    lathe(
        g,
        center,
        axis,
        prof,
        seg[1] if g.hi else seg[0],
        tile=tile,
        up=up,
        squash=squash,
        radial=radial if g.hi else radial_lo,
    )


def cap_disc(g: PartBuilder, center: Vec3, axis: Vec3, radius: float, *, depth: float, dome: float) -> None:
    """Sealed cap lens: flat back `depth` inside the body, domed face `dome` outward along `axis`."""
    if g.hi:
        prof = [(-depth, 0.0), (-depth, radius * 0.97), (-depth + 0.0002, radius)]
        prof += [(dome * f, radius * math.cos(0.5 * math.pi * f) ** 0.6) for f in np.linspace(0.0, 0.92, 9)]
        prof += [(dome, 0.0)]
        seg = 36
    else:
        prof = [(-depth, 0.0), (-depth, radius), (dome * 0.35, radius * 0.92), (dome, 0.0)]
        seg = 8
    lathe(g, center, axis, [(float(t), float(r)) for t, r in prof], seg, tile=0.08)


def noise3(p: Vector, f: float, seed: float = 0.0) -> float:
    return (
        math.sin(p.x * f * 1.7 + seed) * math.sin(p.y * f * 1.3 + 2.1 * seed) * math.sin(p.z * f * 1.9 + 0.7)
        + 0.5 * math.sin(p.x * f * 3.1 - p.z * f * 2.3 + seed * 3.0) * math.sin(p.y * f * 2.7 + 1.3)
    )


def bump(x: float, c: float, w: float) -> float:
    d = (x - c) / w
    return math.exp(-d * d)


# ---------------------------------------------------------------------------
# Enemy specification
# ---------------------------------------------------------------------------


@dataclass
class EnemyPart:
    name: str
    zone: str  # one of ZONES, a STUMPS name, or "keg"
    material: str
    build: Callable[[PartBuilder], None]
    rune: RuneFn | None = None
    sharp_deg: float = 55.0


@dataclass
class ClipSpec:
    name: str
    frames: int
    loop: bool
    pose: Callable[[float], Pose]  # u in [0, 1] -> bone -> (pitch, yaw, roll deg, offset m) in glTF axes
    note: str


@dataclass
class EnemySpec:
    asset_id: str
    title: str
    height: float
    materials: dict[str, MatRecipe]
    parts: list[EnemyPart]
    bones: dict[str, tuple[Vec3, Vec3, str | None]]
    seams: dict[str, tuple[Vec3, Vec3]]  # stump -> (center, outward axis from torso)
    clips: list[ClipSpec]
    sockets: dict[str, Vec3] = field(default_factory=dict)
    keg_socket: str | None = None
    cap_style: str = "gore"
    dismember_offsets: Pose = field(default_factory=dict)
    cage: float = 0.0012
    max_ray: float = 0.003
    ao_distance: float = 0.01
    notes: dict[str, str] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Animation helpers
# ---------------------------------------------------------------------------


def smooth_keys(u: float, pts: list[tuple[float, float]]) -> float:
    if u <= pts[0][0]:
        return pts[0][1]
    for (u0, v0), (u1, v1) in zip(pts, pts[1:], strict=False):
        if u <= u1:
            t = (u - u0) / max(u1 - u0, 1e-9)
            t = t * t * (3 - 2 * t)
            return v0 + (v1 - v0) * t
    return pts[-1][1]


def P(pitch: float = 0.0, yaw: float = 0.0, roll: float = 0.0, off: Vec3 = (0.0, 0.0, 0.0)) -> tuple[float, float, float, Vec3]:
    return (pitch, yaw, roll, off)


def gltf_rotation(pitch: float, yaw: float, roll: float) -> Matrix:
    rx = Matrix.Rotation(math.radians(pitch), 3, "X")
    ry = Matrix.Rotation(math.radians(yaw), 3, "Y")
    rz = Matrix.Rotation(math.radians(roll), 3, "Z")
    return ry @ rx @ rz


def apply_pose(arm: bpy.types.Object, pose: Pose, prev: dict[str, Quaternion] | None = None) -> dict[str, Quaternion]:
    c = GLTF_TO_BLENDER.to_3x3()
    out: dict[str, Quaternion] = {}
    for pb in arm.pose.bones:
        pitch, yaw, roll, off = pose.get(pb.name, (0.0, 0.0, 0.0, (0.0, 0.0, 0.0)))
        rest = pb.bone.matrix_local.to_3x3()
        r_bl = c @ gltf_rotation(pitch, yaw, roll) @ c.transposed()
        q = (rest.transposed() @ r_bl @ rest).to_quaternion()
        if prev is not None and pb.name in prev and q.dot(prev[pb.name]) < 0.0:
            q.negate()
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = q
        pb.location = rest.transposed() @ (c @ Vector(off))
        out[pb.name] = q
    return out


def reset_pose(arm: bpy.types.Object) -> None:
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)


def bake_clips(arm: bpy.types.Object, clips: list[ClipSpec]) -> None:
    arm.animation_data_create()
    for clip in clips:
        action = bpy.data.actions.new(clip.name)
        arm.animation_data.action = action
        prev: dict[str, Quaternion] | None = None
        for f in range(clip.frames + 1):
            u = f / clip.frames
            prev = apply_pose(arm, clip.pose(u), prev)
            for pb in arm.pose.bones:
                pb.keyframe_insert("rotation_quaternion", frame=f)
                pb.keyframe_insert("location", frame=f)
        track = arm.animation_data.nla_tracks.new()
        track.name = clip.name
        track.strips.new(clip.name, 0, action)
        arm.animation_data.action = None
    reset_pose(arm)
    bpy.context.scene.frame_set(0)


def solo_clip(arm: bpy.types.Object, name: str | None) -> None:
    """Unmute only track `name`; `None` mutes every track (rest pose), `"*"` unmutes all (export)."""
    for track in arm.animation_data.nla_tracks:
        track.mute = name != "*" and track.name != name


# ---------------------------------------------------------------------------
# Build: high + low parts, atlas, bake (shared weapon pipeline, duck-typed spec)
# ---------------------------------------------------------------------------


def build_parts(spec: EnemySpec, mask_img: bpy.types.Image) -> wk.BuiltAsset:
    aid = spec.asset_id
    coll_high = wk.new_collection(f"{aid}_high")
    coll_low = wk.new_collection(f"{aid}_low_parts")
    coll_export = wk.new_collection(f"{aid}_export")
    infos = {key: wk.make_part_material(f"TW_ENM_{aid}_{key}", rec, mask_img) for key, rec in spec.materials.items()}
    bake_mat = bpy.data.materials.new(f"{aid}_mat")
    highs: list[bpy.types.Object] = []
    lows: list[bpy.types.Object] = []
    for part in spec.parts:
        for hi in (True, False):
            g = PartBuilder(hi)
            part.build(g)
            mesh = wk.finish_mesh(g, f"{aid}__{'hi' if hi else 'lo'}__{part.name}", part.sharp_deg)
            obj = bpy.data.objects.new(mesh.name, mesh)
            (coll_high if hi else coll_low).objects.link(obj)
            if hi:
                mesh.materials.append(infos[part.material].mat)
                if part.rune is not None:
                    wk.apply_rune_uv(mesh, part.rune)
                highs.append(obj)
            else:
                mesh.materials.append(bake_mat)
                lows.append(obj)
    low_tris = wk.tri_count(lows)
    budget = CLASS_TRI_BUDGET[aid]
    if low_tris > budget:
        per_part = {part.name: len(low.data.polygons) for part, low in zip(spec.parts, lows, strict=True)}
        raise ValueError(f"{aid}: low-poly {low_tris} tris exceeds class budget {budget}: {per_part}")
    built = wk.BuiltAsset(spec, coll_high, coll_low, coll_export, highs, lows, infos, bake_mat)
    built.stats["high_triangles"] = wk.tri_count(highs)
    built.stats["low_triangles"] = low_tris
    zone_tris: dict[str, int] = {}
    for part, low in zip(spec.parts, lows, strict=True):
        zone_tris[part.zone] = zone_tris.get(part.zone, 0) + len(low.data.polygons)
    built.stats["zone_triangles"] = zone_tris
    print(f"[{aid}] built {len(lows)} parts: high {built.stats['high_triangles']} tris, low {low_tris} tris {zone_tris}")
    return built


def _inside(tree: BVHTree, point: Vector) -> bool:
    direction = Vector((0.31, 0.23, 0.92)).normalized()
    origin, hits = point.copy(), 0
    while hits < 64:
        loc, _n, _i, _d = tree.ray_cast(origin, direction)
        if loc is None:
            break
        hits += 1
        origin = loc + direction * 1e-7
    return hits % 2 == 1


def check_cap_enclosure(built: wk.BuiltAsset) -> dict[str, int]:
    """Rest pose: every domed vertex of an attached limb's gore cap must lie inside a closed torso-zone shell.

    Gore must not show on a living enemy (art bible section 5); bone-shatter caps match the bone and are exempt.
    """
    spec: EnemySpec = built.spec
    if spec.cap_style != "gore":
        return {}
    shells = []
    for part, low in zip(spec.parts, built.lows, strict=True):
        if part.zone == "torso":
            me = low.data
            shells.append(BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [tuple(p.vertices) for p in me.polygons]))
    report: dict[str, int] = {}
    for part, low in zip(spec.parts, built.lows, strict=True):
        if part.zone not in ZONES or part.zone == "torso" or not part.name.startswith("cap_"):
            continue
        center, axis = part.cap_frame  # type: ignore[attr-defined]
        c, a = to_blender(center), to_blender(axis).normalized()
        exposed = [v.co for v in low.data.vertices if (v.co - c).dot(a) > 1e-5 and not any(_inside(t, v.co) for t in shells)]
        report[part.name] = len(exposed)
        if exposed:
            raise ValueError(f"{spec.asset_id}/{part.name}: {len(exposed)} gore-cap dome vertices are visible at rest, e.g. {tuple(exposed[0])}")
    return report


def assemble_export(built: wk.BuiltAsset) -> bpy.types.Object:
    spec: EnemySpec = built.spec
    coll = built.coll_export
    wk.isolate([coll])
    arm_data = bpy.data.armatures.new(f"{spec.asset_id}_rig")
    arm = bpy.data.objects.new(spec.asset_id, arm_data)
    coll.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for name, (head, tail, parent) in spec.bones.items():
        eb = arm_data.edit_bones.new(name)
        eb.head = to_blender(head)
        eb.tail = to_blender(tail)
        eb.roll = 0.0
        if parent is not None:
            eb.parent = arm_data.edit_bones[parent]
            eb.use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")
    if sorted(b.name for b in arm_data.bones) != sorted(ZONES):
        raise ValueError(f"{spec.asset_id}: armature bones {[b.name for b in arm_data.bones]} differ from contract")

    by_zone: dict[str, list[bpy.types.Object]] = {}
    for part, low in zip(spec.parts, built.lows, strict=True):
        by_zone.setdefault(part.zone, []).append(low)

    for zone in ZONES:
        mesh = wk._join_meshes(by_zone[zone], f"mesh_{zone}", Vector())
        mesh.materials.append(built.bake_mat)
        obj = bpy.data.objects.new(f"mesh_{zone}", mesh)
        coll.objects.link(obj)
        vg = obj.vertex_groups.new(name=zone)
        vg.add(list(range(len(mesh.vertices))), 1.0, "REPLACE")
        obj.parent = arm
        mod = obj.modifiers.new("Armature", "ARMATURE")
        mod.object = arm
    bpy.context.view_layer.update()

    for stump in STUMPS:
        center, _axis = spec.seams[stump]
        mesh = wk._join_meshes(by_zone[stump], stump, to_blender(center))
        mesh.materials.append(built.bake_mat)
        obj = bpy.data.objects.new(stump, mesh)
        coll.objects.link(obj)
        obj["visible"] = False
        obj.parent = arm
        obj.parent_type = "BONE"
        obj.parent_bone = "torso"
        bpy.context.view_layer.update()
        obj.matrix_world = Matrix.Translation(to_blender(center))

    for name, pos in spec.sockets.items():
        empty = bpy.data.objects.new(name, None)
        empty.empty_display_size = 0.01
        empty["socket"] = True
        coll.objects.link(empty)
        empty.parent = arm
        empty.parent_type = "BONE"
        empty.parent_bone = "torso"
        bpy.context.view_layer.update()
        empty.matrix_world = Matrix.Translation(to_blender(pos))
        if name == spec.keg_socket:
            kmesh = wk._join_meshes(by_zone["keg"], "keg", to_blender(pos))
            kmesh.materials.append(built.bake_mat)
            keg = bpy.data.objects.new("keg", kmesh)
            coll.objects.link(keg)
            keg.parent = empty
            bpy.context.view_layer.update()
            keg.matrix_world = Matrix.Translation(to_blender(pos))
    bpy.context.view_layer.update()
    bake_clips(arm, spec.clips)
    built.root = arm
    return arm


def export_glb(built: wk.BuiltAsset, glb_path: Path) -> None:
    wk.isolate([built.coll_export])
    arm = built.root
    solo_clip(arm, "*")
    reset_pose(arm)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in built.coll_export.objects:
        obj.hide_render = False
        obj.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.context.scene.frame_set(0)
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
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_optimize_animation_size=False,
        export_rest_position_armature=True,
        export_apply=False,
    )


def check_glb_contract(glb_path: Path, spec: EnemySpec) -> dict[str, Any]:
    data = glb_path.read_bytes()
    doc, bin_chunk = wk._read_glb(data)
    nodes = doc["nodes"]
    by_name = {n.get("name"): i for i, n in enumerate(nodes)}
    torso = by_name["torso"]
    for stump in STUMPS:
        if by_name[stump] not in nodes[torso].get("children", []):
            raise ValueError(f"{stump} is not a direct child of the torso joint")
        if nodes[by_name[stump]].get("extras", {}).get("visible") is not False:
            raise ValueError(f"{stump} is missing extras.visible = false")
    for sock in spec.sockets:
        if by_name[sock] not in nodes[torso].get("children", []):
            raise ValueError(f"{sock} is not a direct child of the torso joint")
    names = [a["name"] for a in doc.get("animations", [])]
    if sorted(names) != sorted(CLIP_ORDER):
        raise ValueError(f"animations {names} differ from contract {CLIP_ORDER}")
    durations: dict[str, float] = {}
    for anim in doc["animations"]:
        times = [doc["accessors"][s["input"]]["max"][0] for s in anim["samplers"]]
        mins = [doc["accessors"][s["input"]]["min"][0] for s in anim["samplers"]]
        counts = [doc["accessors"][s["input"]]["count"] for s in anim["samplers"]]
        if min(counts) < 2:
            raise ValueError(f"{anim['name']}: channel with fewer than two keys")
        durations[anim["name"]] = round(max(times) - min(mins), 4)
    if abs(durations["climb_edge"] - 0.8) > 1e-3:
        raise ValueError(f"climb_edge lasts {durations['climb_edge']} s, expected 0.8 s")
    joints = doc["skins"][0]["joints"]
    return {"durations": durations, "joint_count": len(joints), "nodes": [n.get("name") for n in nodes]}


def measure_rest_bounds(built: wk.BuiltAsset) -> dict[str, float]:
    objs = [o for o in built.coll_export.objects if o.type == "MESH" and o.name not in STUMPS]
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
    xs, ys, zs = [p.x for p in pts], [p.y for p in pts], [p.z for p in pts]
    bounds = {
        "min_y": round(min(zs), 5),
        "max_y": round(max(zs), 5),
        "width_x": round(max(xs) - min(xs), 5),
        "depth_z": round(max(ys) - min(ys), 5),
    }
    h = built.spec.height
    if not (h * 0.97 <= bounds["max_y"] <= h * 1.02):
        raise ValueError(f"{built.spec.asset_id}: rest height {bounds['max_y']} m outside {h} m +2/-3%")
    if abs(bounds["min_y"]) > 0.001:
        raise ValueError(f"{built.spec.asset_id}: feet are not grounded (min Y {bounds['min_y']} m)")
    return bounds


# ---------------------------------------------------------------------------
# Review renders (EEVEE)
# ---------------------------------------------------------------------------


def _eval_points(objs: list[bpy.types.Object]) -> list[Vector]:
    dg = bpy.context.evaluated_depsgraph_get()
    pts: list[Vector] = []
    for obj in objs:
        if obj.type != "MESH" or obj.hide_render:
            continue
        eo = obj.evaluated_get(dg)
        me = eo.to_mesh()
        pts.extend(eo.matrix_world @ v.co for v in me.vertices)
        eo.to_mesh_clear()
    return pts


def _ortho_cam(
    scene: bpy.types.Scene, view_gltf: Vec3, w: int, h: int, *, center: Vector | None = None, scale: float | None = None, objs: list[bpy.types.Object] | None = None, pad: float = 1.12
) -> bpy.types.Object:
    d = to_blender(view_gltf).normalized()
    rot = (-d).to_track_quat("-Z", "Y")
    right, up = rot @ Vector((1.0, 0.0, 0.0)), rot @ Vector((0.0, 1.0, 0.0))
    if objs is not None:
        pts = _eval_points(objs)
        xs, ys = [p.dot(right) for p in pts], [p.dot(up) for p in pts]
        cx, cy = 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys))
        center = right * cx + up * cy
        span_x, span_y = (max(xs) - min(xs)) * pad, (max(ys) - min(ys)) * pad
        scale = max(span_x, span_y * w / h) if w >= h else max(span_y, span_x * h / w)
    cam_data = bpy.data.cameras.new("TW_ENM_Cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = scale
    cam_data.clip_start = 0.001
    cam_data.clip_end = 10.0
    cam = bpy.data.objects.new("TW_ENM_Cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = center + d * 1.5
    cam.rotation_euler = rot.to_euler()
    scene.camera = cam
    return cam


def _shot(scene: bpy.types.Scene, out_dir: Path, view: Vec3, w: int, h: int, **cam_kw: Any) -> np.ndarray:
    cam = _ortho_cam(scene, view, w, h, **cam_kw)
    rgb = wk._render(scene, out_dir / "renders" / "_tmp_tile.png", w, h)
    wk._remove([cam])
    return rgb


def _sheet(tiles: list[tuple[np.ndarray, str]], cols: int, title: str, footer: str) -> np.ndarray:
    th, tw = tiles[0][0].shape[:2]
    rows = math.ceil(len(tiles) / cols)
    banner = 60
    canvas = np.full((rows * th + banner * 2, cols * tw, 3), (20, 22, 27), dtype=np.uint8)
    for i, (img, label) in enumerate(tiles):
        r, c = divmod(i, cols)
        y0, x0 = banner + r * th, c * tw
        canvas[y0 : y0 + th, x0 : x0 + tw] = img
        canvas[y0 : y0 + th, x0 : x0 + 1] = (48, 52, 60)
        canvas[y0 : y0 + 1, x0 : x0 + tw] = (48, 52, 60)
        lib.draw_text(canvas, label, x0 + 12, y0 + 12, (236, 226, 196), scale=2)
    lib.draw_text(canvas, title, 20, 20, (242, 230, 200), scale=3)
    lib.draw_text(canvas, footer, 20, banner + rows * th + 20, (206, 214, 226), scale=2)
    return canvas


def _show_stumps(built: wk.BuiltAsset, visible: bool) -> None:
    for stump in STUMPS:
        built.coll_export.objects[stump].hide_render = not visible


def render_turntable(built: wk.BuiltAsset, out_dir: Path) -> Path:
    spec: EnemySpec = built.spec
    scene = bpy.context.scene
    arm = built.root
    wk.isolate([built.coll_export])
    solo_clip(arm, None)
    reset_pose(arm)
    _show_stumps(built, False)
    lights = wk._studio(scene)
    h = spec.height
    center = to_blender((0.0, 0.5 * h, 0.0))
    tiles = []
    for k in range(8):
        arm.rotation_euler = (0.0, 0.0, math.radians(45.0 * k))
        bpy.context.view_layer.update()
        tiles.append((_shot(scene, out_dir, (0.0, 0.22, 1.0), 420, 520, center=center, scale=1.22 * h), f"YAW {45 * k}"))
    arm.rotation_euler = (0.0, 0.0, 0.0)
    wk._remove(lights)
    st = built.stats
    sheet = _sheet(
        tiles,
        4,
        f"TABLE WAR XR - {spec.title} - TURNTABLE (LOW {st['low_triangles']} TRIS, BAKED 1024 PX KTX2 SET)",
        f"REST POSE, STUMPS HIDDEN, HEIGHT {st['rest_bounds']['max_y'] * 1000:.1f} MM, 6 BONES, EEVEE ORTHO",
    )
    path = out_dir / "renders" / f"{spec.asset_id}_turntable.png"
    lib.write_png_rgb(path, sheet)
    return path


def render_high_vs_low(built: wk.BuiltAsset, out_dir: Path) -> Path:
    spec: EnemySpec = built.spec
    scene = bpy.context.scene
    arm = built.root
    reset_pose(arm)
    _show_stumps(built, False)
    shift = to_blender((-0.75 * spec.height, 0.0, 0.0))
    for hobj in built.highs:
        hobj.location += shift
    arm.location -= shift
    wk.isolate([built.coll_high, built.coll_export])
    for part, hobj in zip(spec.parts, built.highs, strict=True):
        hobj.hide_render = part.zone in STUMPS
    bpy.context.view_layer.update()
    lights = wk._studio(scene)
    objs = [o for o in built.highs if not o.hide_render] + [o for o in built.coll_export.objects if o.type == "MESH"]
    tiles = [
        (_shot(scene, out_dir, (0.35, 0.18, 1.0), 900, 620, objs=objs), "FRONT 3/4"),
        (_shot(scene, out_dir, (-0.75, 0.3, 0.65), 900, 620, objs=objs), "SIDE 3/4"),
    ]
    wk._remove(lights)
    for hobj in built.highs:
        hobj.location -= shift
        hobj.hide_render = False
    arm.location += shift
    bpy.context.view_layer.update()
    st = built.stats
    sheet = _sheet(
        tiles,
        2,
        f"TABLE WAR XR - {spec.title} - HIGH VS LOW (SAME CAMERA)",
        f"LEFT: HIGH {st['high_triangles']} TRIS (PROCEDURAL CYCLES SOURCE)  |  RIGHT: LOW {st['low_triangles']} TRIS (BAKED KTX2 SET)",
    )
    path = out_dir / "renders" / f"{spec.asset_id}_high_vs_low.png"
    lib.write_png_rgb(path, sheet)
    return path


def render_dismembered(built: wk.BuiltAsset, out_dir: Path) -> Path:
    spec: EnemySpec = built.spec
    scene = bpy.context.scene
    arm = built.root
    wk.isolate([built.coll_export])
    solo_clip(arm, None)
    _show_stumps(built, True)
    apply_pose(arm, spec.dismember_offsets)
    bpy.context.view_layer.update()
    lights = wk._studio(scene)
    objs = [o for o in built.coll_export.objects if o.type == "MESH"]
    tiles = [
        (_shot(scene, out_dir, (0.55, 0.3, 1.0), 900, 720, objs=objs), "FRONT 3/4: STUMPS AND SEALED LIMB CAPS"),
        (_shot(scene, out_dir, (-0.9, 0.55, -0.6), 900, 720, objs=objs), "BACK 3/4"),
    ]
    wk._remove(lights)
    reset_pose(arm)
    _show_stumps(built, False)
    cap = "BONE-SHATTER CAPS (AMBER GLOW, ZERO BLOOD)" if spec.cap_style == "bone" else "GLOSSY CRIMSON GORE CAPS"
    sheet = _sheet(
        tiles,
        2,
        f"TABLE WAR XR - {spec.title} - DISMEMBERED POSE",
        f"5 TORSO STUMPS SHOWN (RUNTIME DEFAULT HIDDEN) + 5 SEVERED WATERTIGHT LIMBS, {cap}",
    )
    path = out_dir / "renders" / f"{spec.asset_id}_dismembered.png"
    lib.write_png_rgb(path, sheet)
    return path


def render_clips(built: wk.BuiltAsset, out_dir: Path) -> Path:
    spec: EnemySpec = built.spec
    scene = bpy.context.scene
    arm = built.root
    wk.isolate([built.coll_export])
    _show_stumps(built, False)
    reset_pose(arm)
    lights = wk._studio(scene)
    h = spec.height
    center = to_blender((0.0, 0.62 * h, 0.03 * h))
    frames = {c.name: c.frames for c in spec.clips}
    shots = [("climb_edge", f) for f in (0, 6, 12, 18, 24)]
    shots += [(name, frames[name] // 2) for name in ("idle", "run", "attack_wall", "attack_keep", "flinch")]
    tiles = []
    for name, f in shots:
        solo_clip(arm, name)
        scene.frame_set(f)
        bpy.context.view_layer.update()
        label = f"{name.upper()} {f / FPS:.2f} S" + (" (MID)" if name == "climb_edge" and f == 12 else "")
        tiles.append((_shot(scene, out_dir, (1.0, 0.15, 0.35), 380, 470, center=center, scale=1.55 * h), label))
    solo_clip(arm, None)
    scene.frame_set(0)
    reset_pose(arm)
    wk._remove(lights)
    sheet = _sheet(
        tiles,
        5,
        f"TABLE WAR XR - {spec.title} - CLIP PREVIEW (SIDE VIEW)",
        "ROW 1: CLIMB_EDGE 0.8 S ASCENDING THE TABLE LIP (IN PLACE, SIM SPLINE OWNS ASCENT). ROW 2: MID-FRAMES OF THE OTHER CLIPS",
    )
    path = out_dir / "renders" / f"{spec.asset_id}_clips.png"
    lib.write_png_rgb(path, sheet)
    return path


# ---------------------------------------------------------------------------
# Manifest + provenance
# ---------------------------------------------------------------------------


def manifest_record(spec: EnemySpec, glb_path: Path, tex_records: list[dict[str, Any]]) -> dict[str, Any]:
    aid = spec.asset_id
    return {
        "id": aid,
        "lod": 0,
        "file": f"{aid}/{glb_path.name}",
        "sha256": hashlib.sha256(glb_path.read_bytes()).hexdigest(),
        "asset_class": aid,
        "dismemberment_contract": True,
        "limits": {
            "triangles": CLASS_TRI_BUDGET[aid],
            "materials": 2,
            "bones": 24,
            "sockets": len(spec.sockets),
            "texture_size": TEX_SIZE,
        },
        "sockets": {
            name: {"parent": "torso", "position": [round(v, 6) for v in pos], "tolerance": 0.0005}
            for name, pos in spec.sockets.items()
        },
        "material_textures": {f"{aid}_mat": {r["role"]: f"{aid}/{r['file']}" for r in tex_records}},
        "animations": list(CLIP_ORDER),
    }


def update_manifest(spec: EnemySpec, record: dict[str, Any], tex_records: list[dict[str, Any]]) -> None:
    aid = spec.asset_id
    old = json.loads(MANIFEST_PATH.read_text()) if MANIFEST_PATH.exists() else {"version": 1, "models": [], "textures": []}
    models = {m["id"]: m for m in old.get("models", [])}
    models[aid] = record
    textures = [t for t in old.get("textures", []) if not t["file"].startswith(f"{aid}/")]
    textures += [{**t, "file": f"{aid}/{t['file']}"} for t in tex_records]
    order = {a: i for i, a in enumerate(ASSET_ORDER)}
    manifest = {
        "version": 1,
        "models": [models[a] for a in sorted(models, key=lambda a: order.get(a, 99))],
        "textures": sorted(textures, key=lambda t: (order.get(t["file"].split("/")[0], 99), t["file"])),
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def condition_normals(nrm_u8: np.ndarray, z_floor: float, blur: int) -> np.ndarray:
    """Soften tiny-scale baked normals so UASTC blocks decode inside the validator's unit band."""
    n = nrm_u8.astype(np.float32) / 255.0 * 2.0 - 1.0
    for _ in range(blur):
        n = wk._binomial(n)
    n[..., 2] = np.maximum(n[..., 2], z_floor)
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
    return lib.float_to_u8(n * 0.5 + 0.5)


def write_textures_conditioned(built: wk.BuiltAsset, maps: dict[str, np.ndarray], out_dir: Path) -> list[dict[str, Any]]:
    mask = built.stats["coverage_mask"]
    raw_normal = maps["normal"].copy()
    for z_floor, blur in ((0.35, 0), (0.5, 1), (0.6, 2), (0.7, 3)):
        built.stats["coverage_mask"] = mask
        maps["normal"] = condition_normals(raw_normal, z_floor, blur)
        try:
            records = wk.write_textures(built, maps, out_dir)
        except ValueError as error:
            if "normal map" not in str(error):
                raise
            print(f"[{built.spec.asset_id}] normal conditioning z>={z_floor} blur={blur} failed: {error}")
            continue
        built.stats["normal_conditioning"] = {"z_floor": z_floor, "binomial_passes": blur}
        return records
    raise ValueError(f"{built.spec.asset_id}: normal map could not be conditioned for UASTC")


def parse_args(argv: list[str], default_dir: Path) -> argparse.Namespace:
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(description="Generate a Table War XR P3-T7a enemy.")
    parser.add_argument("--output", type=Path, default=default_dir)
    parser.add_argument("--skip-renders", action="store_true")
    return parser.parse_args(argv)


def run(spec: EnemySpec, generator: str) -> None:
    args = parse_args(sys.argv, ENEMIES_DIR / spec.asset_id)
    out_dir: Path = args.output.resolve()
    (out_dir / "renders").mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.render.fps = FPS
    mask_img = build_mask_image()

    from ktx2 import VERSION as KTX_VERSION  # type: ignore[import-not-found]
    from validate_glbs import verify_manifest  # type: ignore[import-not-found]

    aid = spec.asset_id
    built = build_parts(spec, mask_img)
    built.stats["cap_enclosure"] = check_cap_enclosure(built)
    wk.pack_atlas(built)
    maps = wk.bake_asset(built)
    wk.check_atlas_orientation(built)
    tex_records = write_textures_conditioned(built, maps, out_dir)
    wk.set_low_preview_material(built, out_dir)
    assemble_export(built)
    built.stats["rest_bounds"] = measure_rest_bounds(built)
    glb_path = out_dir / f"{aid}.glb"
    export_glb(built, glb_path)
    expected = [aid, *ZONES, *(f"mesh_{z}" for z in ZONES), *STUMPS, *spec.sockets] + (["keg"] if spec.keg_socket else [])
    wk.bind_ktx2(glb_path, aid, tex_records, expected)
    contract = check_glb_contract(glb_path, spec)
    blends = wk.save_blends(built, out_dir, mask_img)
    renders: dict[str, str] = {}
    if not args.skip_renders:
        for key, fn in (
            ("turntable", render_turntable),
            ("high_vs_low", render_high_vs_low),
            ("dismembered", render_dismembered),
            ("clips", render_clips),
        ):
            renders[key] = f"renders/{fn(built, out_dir).name}"
    for leftover in (out_dir / "renders").glob("_tmp_tile*.png"):
        leftover.unlink()

    st = built.stats
    prov: dict[str, Any] = {
        "schemaVersion": 1,
        "task": "P3-T7a",
        "generator": generator,
        "kit": "blender/gen_goblin.py",
        "sharedBuilders": "blender/gen_weapons.py",
        "materialLibrary": "blender/materials.py",
        "blenderVersion": bpy.app.version_string,
        "ktxVersion": KTX_VERSION,
        "textureSize": TEX_SIZE,
        "coordinateFrame": "glTF +Y up, +Z forward (character faces +Z, its left is +X), meters, ground at Y = 0",
        "asset": aid,
        "title": spec.title,
        "heightMeters": spec.height,
        "restBounds": st["rest_bounds"],
        "highTriangles": st["high_triangles"],
        "lowTriangles": st["low_triangles"],
        "zoneTriangles": st["zone_triangles"],
        "bones": {name: {"head": [round(v, 5) for v in b[0]], "tail": [round(v, 5) for v in b[1]], "parent": b[2]} for name, b in spec.bones.items()},
        "skinning": "rigid: every vertex of mesh_<zone> weighted 1.0 to bone <zone>; one skin with 6 joints",
        "seams": {k: {"center": [round(v, 5) for v in c], "axisFromTorso": [round(v, 4) for v in a]} for k, (c, a) in spec.seams.items()},
        "capStyle": spec.cap_style,
        "restCapEnclosure": "attached-limb gore cap dome vertices outside torso shells at rest (must be 0): " + json.dumps(st["cap_enclosure"]),
        "rootMotion": "in place: the simulation owns translation, climb ascent along the climb spline and yaw; clips only bob/lean the torso root by a few millimetres",
        "clips": {
            c.name: {"seconds": contract["durations"][c.name], "frames": c.frames, "fps": FPS, "loop": c.loop, "note": c.note}
            for c in spec.clips
        },
        "sockets": {k: [round(v, 6) for v in p] for k, p in spec.sockets.items()},
        "notes": spec.notes,
        "parts": {p.name: {"zone": p.zone, "material": spec.materials[p.material].lib_id} for p in spec.parts},
        "atlasUvFill": st["atlas_uv_fill"],
        "atlasTexelCoverage": st["atlas_texel_coverage"],
        "bakeBackend": st["bake_backend"],
        "bakeSeconds": st["bake_seconds"],
        "bakeCageExtrusionM": spec.cage,
        "bakeMaxRayM": spec.max_ray,
        "aoDistanceM": spec.ao_distance,
        "ktx2DecodeError": st["ktx2_decode_error"],
        "normalBlockRepairs": st["normal_block_repairs"],
        "normalConditioning": st["normal_conditioning"],
        "orientationCheckedFaces": st["orientation_checked_faces"],
        "pbrConformance": st["pbr_conformance"],
        "pngSha256": st["png_sha256"],
        "glbNodes": contract["nodes"],
        "sources": blends,
        "renders": renders,
    }
    wk.finalize_blend_scenes({aid: prov}, out_dir)
    prov["totalSeconds"] = round(time.perf_counter() - t0, 1)
    record = manifest_record(spec, glb_path, tex_records)
    update_manifest(spec, record, tex_records)
    prov_path = out_dir / "provenance.json"
    prov_path.write_text(json.dumps(prov, indent=2) + "\n", encoding="utf-8")
    wk.biome_format([MANIFEST_PATH, prov_path])
    models_n, tex_n = verify_manifest(MANIFEST_PATH, None)
    print(f"[done] {aid} in {prov['totalSeconds']}s; manifest verified (headers): {models_n} GLBs, {tex_n} KTX2 textures")


# ---------------------------------------------------------------------------
# Goblin Raider (0.13 m): hunched leaf-green raider, pointed ears, rusty jagged dagger, loincloth
# ---------------------------------------------------------------------------

GH = 0.13


def gv(x: float, y: float, z: float) -> Vec3:
    return (x * GH, y * GH, z * GH)


GOBLIN_TORSO_ROWS: list[tuple[float, float, float, float]] = [
    # (y, z offset, forward half-depth, half-width) in H units
    (0.40, -0.004, 0.055, 0.075),
    (0.44, 0.000, 0.082, 0.108),
    (0.50, 0.008, 0.092, 0.112),
    (0.57, 0.014, 0.094, 0.118),
    (0.64, 0.020, 0.090, 0.125),
    (0.70, 0.028, 0.082, 0.128),
    (0.745, 0.038, 0.068, 0.110),
    (0.775, 0.045, 0.048, 0.070),
    (0.795, 0.050, 0.030, 0.040),
]


def _torso_shape(th: float, p: Vector, r: float) -> float:
    y = p.y / GH
    back = max(0.0, -math.cos(th)) ** 2
    front = max(0.0, math.cos(th)) ** 2
    side = abs(math.sin(th))
    return 1.0 + 0.20 * back * bump(y, 0.66, 0.08) + 0.10 * front * bump(y, 0.5, 0.06) + 0.05 * side * bump(y, 0.7, 0.04)


def _torso_detail(th: float, p: Vector, r: float) -> float:
    y = p.y / GH
    ribs = 0.012 * max(0.0, math.sin(th * 2.0)) * math.sin(y * 95.0) * bump(y, 0.62, 0.07)
    spine = -0.04 * bump(math.cos(th), -1.0, 0.07) * bump(y, 0.6, 0.15)
    pecs = 0.03 * max(0.0, math.cos(th)) * bump(abs(math.sin(th)), 0.45, 0.25) * bump(y, 0.69, 0.035)
    return _torso_shape(th, p, r) * (1.0 + ribs + spine + pecs + 0.012 * noise3(p, 900.0, 1.0))


def goblin_torso(g: PartBuilder) -> None:
    pts = [gv(0.0, y, z) for y, z, _d, _w in GOBLIN_TORSO_ROWS]
    radii = [(d * GH, w * GH) for _y, _z, d, w in GOBLIN_TORSO_ROWS]
    tube(g, pts, radii, seg=(12, 40), up=(0.0, 0.0, 1.0), tile=0.12, radial=_torso_detail, radial_lo=_torso_shape)


def _torso_at(y: float) -> tuple[float, float, float]:
    rows = GOBLIN_TORSO_ROWS
    for (y0, z0, d0, w0), (y1, z1, d1, w1) in zip(rows, rows[1:], strict=False):
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            return z0 + (z1 - z0) * t, d0 + (d1 - d0) * t, w0 + (w1 - w0) * t
    raise ValueError(y)


def goblin_shoulder_mounds(g: PartBuilder) -> None:
    """Torso-zone deltoid/trapezius mass: hides attached arm caps; its tip stays inside the hidden shoulder stump dome."""
    for s in (1.0, -1.0):
        sx, sy, sz = GOBLIN_SHOULDER[s]
        ellipsoid(g, (sx - s * 0.043 * GH, sy, sz), (s, 0.0, 0.0), 0.1 * GH, 0.08 * GH, squash=0.85, up=(0.0, 1.0, 0.0), seg=(8, 28), rows=(6, 16))


def goblin_hip_wrap(g: PartBuilder) -> None:
    """Ragged cloth hip wrap over each hip joint; its underside stays above the hip sever plane."""
    for s in (1.0, -1.0):
        sx, _sy, sz = GOBLIN_HIP[s]
        ellipsoid(g, (sx + s * 0.005 * GH, 0.468 * GH, sz), (s, 0.0, 0.0), 0.14 * GH, 0.042 * GH, squash=1.75, up=(0.0, 1.0, 0.0), seg=(8, 28), rows=(6, 16), radial=_limb_detail)


def goblin_belt(g: PartBuilder) -> None:
    z, d, w = _torso_at(0.45)
    r = (w + 0.012) * GH
    sq = (d + 0.012) / (w + 0.012)
    h0, h1 = -0.02 * GH, 0.02 * GH
    if g.hi:
        prof = [(h0, 0.0), (h0, r * 0.94), (h0 + 0.0003, r), (h1 - 0.0003, r), (h1, r * 0.94), (h1, 0.0)]
    else:
        prof = [(h0, 0.0), (h0, r), (h1, r), (h1, 0.0)]
    lathe(g, gv(0.0, 0.45, z), (0.0, 1.0, 0.0), prof, 40 if g.hi else 12, tile=0.12, squash=sq)


def _cloth_outline(width: float, length: float, phase: float) -> list[tuple[float, float]]:
    pts = [(-width, 0.0), (width, 0.0)]
    n = 9
    for k in range(n + 1):
        a = width - 2 * width * k / n
        jag = 0.17 if k % 2 == 0 else 0.0
        pts.append((a * (0.86 if 0 < k < n else 0.9), -length * (0.8 + jag + 0.04 * math.sin(k * 2.3 + phase))))
    return pts


def goblin_loincloth(g: PartBuilder) -> None:
    for zsign, phase in ((1.0, 0.0), (-1.0, 1.7)):
        z, d, w = _torso_at(0.45)
        outline = [(x * GH, y * GH) for x, y in _cloth_outline(0.075, 0.21, phase)]
        origin = gv(0.0, 0.455, z + zsign * (d + 0.03))
        axis_b = (0.0, 0.98, -0.2 * zsign)
        slab(
            g,
            outline,
            origin,
            (zsign, 0.0, 0.0),
            axis_b,
            edge_half=0.00022,
            peak_half=0.00055,
            round_dist=0.0014,
            step=0.0005 if g.hi else 0.0065,
            tile=0.1,
        )


def goblin_strap(g: PartBuilder) -> None:
    n = 40 if g.hi else 16
    pts: list[Vec3] = []
    for k in range(n + 1):
        phi = math.pi - 0.25 + (TAU + 0.5) * k / n
        y = 0.605 + 0.105 * math.sin(phi)
        z, d, w = _torso_at(y)
        grow = 1.0 + 0.11 + 0.025 * k / n
        back = max(0.0, -math.cos(phi)) ** 2
        hump = 1.0 + 0.20 * back * bump(y, 0.66, 0.08)
        pts.append(gv(w * grow * math.sin(phi), y, z + d * grow * hump * math.cos(phi)))
    radii = [(0.013 * GH, 0.013 * GH)] * len(pts)
    tube(g, pts, radii, seg=(4, 10), up=(0.0, 0.0, -1.0), tile=0.1, sub=1)


def _head_shape(th: float, p: Vector, r: float) -> float:
    zl = (p.z / GH - 0.085) / 0.115
    up = math.cos(th)
    side = abs(math.sin(th))
    cheek = 0.10 * side * max(0.0, -up) * bump(zl, 0.45, 0.25)
    brow = 0.06 * max(0.0, up) * bump(zl, 0.6, 0.2)
    return 1.0 + cheek + brow - 0.06 * max(0.0, -up) ** 2 * bump(zl, -0.3, 0.4)


def _head_detail(th: float, p: Vector, r: float) -> float:
    return _head_shape(th, p, r) * (1.0 + 0.012 * noise3(p, 1100.0, 2.0) + 0.006 * math.sin(th * 9.0 + p.z * 700))


def goblin_head(g: PartBuilder) -> None:
    ellipsoid(
        g, gv(0.0, 0.873, 0.085), (0.0, 0.0, 1.0), 0.235 * GH, 0.085 * GH, squash=1.15, seg=(14, 44), rows=(8, 26), front=0.78,
        radial=_head_detail, radial_lo=_head_shape,
    )
    tube(g, [gv(0.0, 0.86, 0.075), gv(0.0, 0.815, 0.058), gv(0.0, 0.779, 0.047)], [(0.044 * GH, 0.044 * GH)] * 3, seg=(8, 24), up=(0.0, 0.0, 1.0))


def goblin_jaw(g: PartBuilder) -> None:
    ellipsoid(g, gv(0.0, 0.818, 0.135), (0.0, 0.28, 1.0), 0.13 * GH, 0.04 * GH, squash=1.55, seg=(10, 32), rows=(6, 16), front=0.85)


def goblin_nose(g: PartBuilder) -> None:
    tube(
        g,
        [gv(0.0, 0.886, 0.165), gv(0.0, 0.878, 0.205), gv(0.0, 0.858, 0.24)],
        [(0.026 * GH, 0.024 * GH), (0.019 * GH, 0.017 * GH), (0.008 * GH, 0.007 * GH)],
        seg=(6, 20),
        up=(0.0, 1.0, 0.0),
    )


def goblin_brow(g: PartBuilder) -> None:
    tube(
        g,
        [gv(-0.078, 0.925, 0.13), gv(-0.035, 0.935, 0.17), gv(0.0, 0.925, 0.185), gv(0.035, 0.935, 0.17), gv(0.078, 0.925, 0.13)],
        [(0.014 * GH, 0.018 * GH), (0.017 * GH, 0.02 * GH), (0.013 * GH, 0.016 * GH), (0.017 * GH, 0.02 * GH), (0.014 * GH, 0.018 * GH)],
        seg=(6, 18),
        up=(0.0, 1.0, 0.0),
    )


GOBLIN_EYES = [gv(s * 0.042, 0.898, 0.158) for s in (1.0, -1.0)]


def goblin_eyes(g: PartBuilder) -> None:
    for c in GOBLIN_EYES:
        s = 1.0 if c[0] > 0 else -1.0
        ellipsoid(g, c, (s * 0.35, 0.05, 1.0), 0.05 * GH, 0.026 * GH, squash=1.15, seg=(8, 28), rows=(5, 16))


def goblin_fangs(g: PartBuilder) -> None:
    for s in (1.0, -1.0):
        tube(
            g,
            [gv(s * 0.032, 0.83, 0.175), gv(s * 0.034, 0.852, 0.182), gv(s * 0.036, 0.872, 0.18)],
            [(0.011 * GH, 0.011 * GH), (0.008 * GH, 0.008 * GH), (0.004 * GH, 0.004 * GH)],
            seg=(5, 14),
            up=(0.0, 0.0, 1.0),
        )


def _ear_detail(th: float, p: Vector, r: float) -> float:
    return 1.0 + 0.04 * math.sin(p.x * 2600.0) * max(0.0, math.cos(th)) + 0.015 * noise3(p, 1400.0, 4.0)


def goblin_ears(g: PartBuilder) -> None:
    for s in (1.0, -1.0):
        tube(
            g,
            [gv(s * 0.075, 0.9, 0.07), gv(s * 0.155, 0.935, 0.055), gv(s * 0.235, 0.968, 0.025), gv(s * 0.305, 0.995, -0.012)],
            [(0.05 * GH, 0.015 * GH), (0.048 * GH, 0.012 * GH), (0.03 * GH, 0.009 * GH), (0.006 * GH, 0.004 * GH)],
            seg=(6, 22),
            up=(0.0, 1.0, 0.0),
            radial=_ear_detail,
        )


GOBLIN_SHOULDER = {s: gv(s * 0.12, 0.735, 0.035) for s in (1.0, -1.0)}
GOBLIN_HIP = {s: gv(s * 0.075, 0.43, 0.005) for s in (1.0, -1.0)}
GOBLIN_NECK = gv(0.0, 0.78, 0.047)
LEG_AXIS = {s: (-0.242535625 * s, 0.9701425, 0.0) for s in (1.0, -1.0)}


def _limb_detail(th: float, p: Vector, r: float) -> float:
    return 1.0 + 0.02 * noise3(p, 1300.0, 3.0) + 0.012 * math.sin(th * 3.0 + p.y * 400)


def goblin_arm(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        sh = GOBLIN_SHOULDER[s]
        tube(
            g,
            [sh, gv(s * 0.165, 0.735, 0.035), gv(s * 0.19, 0.69, 0.03), gv(s * 0.205, 0.585, 0.0), gv(s * 0.21, 0.5, 0.03), gv(s * 0.215, 0.43, 0.06)],
            [(0.05 * GH, 0.05 * GH), (0.05 * GH, 0.05 * GH), (0.046 * GH, 0.044 * GH), (0.037 * GH, 0.036 * GH), (0.042 * GH, 0.04 * GH), (0.03 * GH, 0.032 * GH)],
            seg=(8, 28),
            up=(0.0, 0.0, 1.0),
            radial=_limb_detail,
        )
        ellipsoid(g, gv(s * 0.215, 0.405, 0.068), (0.0, -1.0, 0.35), 0.08 * GH, 0.034 * GH, squash=0.72, up=(1.0, 0.0, 0.0), seg=(8, 24), rows=(5, 14))

    return build


def _finger_tips(s: float) -> list[tuple[Vec3, Vec3]]:
    tips = []
    for k in (-1.0, 0.0, 1.0):
        base = gv(s * (0.215 + 0.022 * k), 0.385, 0.082)
        mid = gv(s * (0.215 + 0.026 * k), 0.355, 0.1)
        tip = gv(s * (0.215 + 0.026 * k), 0.338, 0.085)
        tips.append((base, mid, tip))
    return tips  # type: ignore[return-value]


def goblin_fingers(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        for base, mid, tip in _finger_tips(s):  # type: ignore[misc]
            tube(g, [base, mid, tip], [(0.013 * GH, 0.013 * GH), (0.011 * GH, 0.011 * GH), (0.008 * GH, 0.008 * GH)], seg=(5, 14), up=(0.0, 0.0, 1.0))

    return build


def goblin_claws(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        for _base, mid, tip in _finger_tips(s):  # type: ignore[misc]
            d = (Vector(tip) - Vector(mid)).normalized()
            a = Vector(tip) - d * 0.004 * GH
            b = Vector(tip) + d * 0.035 * GH + Vector((0.0, -0.012 * GH, 0.0))
            tube(g, [tuple(a), tuple(b)], [(0.0075 * GH, 0.0075 * GH), (0.002 * GH, 0.002 * GH)], seg=(4, 12), up=(0.0, 0.0, 1.0), sub=1)

    return build


def goblin_leg(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        hp = Vector(GOBLIN_HIP[s])
        a = Vector(LEG_AXIS[s])
        tube(
            g,
            [tuple(hp), tuple(hp - a * 0.035 * GH), gv(s * 0.105, 0.33, 0.035), gv(s * 0.115, 0.245, 0.055), gv(s * 0.112, 0.15, 0.028), gv(s * 0.11, 0.065, -0.005)],
            [(0.07 * GH, 0.068 * GH), (0.068 * GH, 0.066 * GH), (0.06 * GH, 0.057 * GH), (0.045 * GH, 0.045 * GH), (0.043 * GH, 0.04 * GH), (0.03 * GH, 0.03 * GH)],
            seg=(8, 28),
            up=(0.0, 0.0, 1.0),
            radial=_limb_detail,
        )
        ellipsoid(g, gv(s * 0.112, 0.03, 0.035), (s * 0.12, 0.0, 1.0), 0.19 * GH, 0.03 * GH, squash=1.45, seg=(10, 28), rows=(6, 16), front=0.9)

    return build


def goblin_toe_claws(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        for k in (-1.0, 0.0, 1.0):
            x = s * 0.112 + k * 0.024 + s * 0.012
            tube(g, [gv(x, 0.016, 0.105), gv(x + 0.004 * k, 0.012, 0.155)], [(0.011 * GH, 0.011 * GH), (0.002 * GH, 0.002 * GH)], seg=(4, 12), up=(0.0, 1.0, 0.0), sub=1)

    return build


DAGGER_AXIS = Vector((0.0, 0.3, 1.0)).normalized()
DAGGER_GRIP = Vector(gv(-0.215, 0.393, 0.075))


def _dagger_up() -> Vector:
    up = Vector((0.0, 1.0, 0.0))
    return (up - DAGGER_AXIS * up.dot(DAGGER_AXIS)).normalized()


def dagger_grip(g: PartBuilder) -> None:
    c, d = DAGGER_GRIP, DAGGER_AXIS
    r = 0.014 * GH
    zs = list(np.linspace(-0.05, 0.045, 10 if g.hi else 3))
    prof = [(-0.05 * GH, 0.0)] + [(float(z) * GH, r * (1.0 + (0.08 * math.sin(z * 200.0) if g.hi else 0.0))) for z in zs] + [(0.045 * GH, 0.0)]
    lathe(g, tuple(c), tuple(d), prof, 16 if g.hi else 6, tile=0.08)


def dagger_iron(g: PartBuilder) -> None:
    c, d = DAGGER_GRIP, DAGGER_AXIS
    ellipsoid(g, tuple(c - d * 0.062 * GH), tuple(d), 0.035 * GH, 0.019 * GH, seg=(6, 20), rows=(4, 10))
    ellipsoid(g, tuple(c + d * 0.052 * GH), (1.0, 0.0, 0.0), 0.11 * GH, 0.013 * GH, squash=0.8, up=tuple(d), seg=(6, 18), rows=(5, 12))


DAGGER_BLADE: list[tuple[float, float]] = [
    (0.0, 0.026), (0.06, 0.029), (0.085, 0.015), (0.105, 0.028), (0.165, 0.023), (0.185, 0.011), (0.205, 0.019), (0.26, 0.0),
    (0.205, -0.017), (0.15, -0.021), (0.13, -0.011), (0.11, -0.022), (0.05, -0.025), (0.0, -0.024),
]


def dagger_blade(g: PartBuilder) -> None:
    base = DAGGER_GRIP + DAGGER_AXIS * 0.055 * GH
    outline = [(a * GH, b * GH) for a, b in DAGGER_BLADE]
    slab(
        g,
        outline,
        tuple(base),
        tuple(DAGGER_AXIS),
        tuple(_dagger_up()),
        edge_half=0.00012,
        peak_half=0.00055,
        round_dist=0.0016,
        step=0.0004 if g.hi else 0.0045,
        tile=0.1,
        profile="linear",
    )


def goblin_cap(zone: str, center: Vec3, axis: Vec3, radius: float, *, stump: bool) -> EnemyPart:
    depth = 0.004 if stump else 0.003

    def build(g: PartBuilder) -> None:
        cap_disc(g, center, axis, radius, depth=depth, dome=0.0016)

    part = EnemyPart(f"cap_{zone}", zone, "gore", build, rune=disc_rune(center, axis, radius, "bone_ring"), sharp_deg=70.0)
    part.cap_frame = (center, axis)  # type: ignore[attr-defined]
    return part


def goblin_parts() -> list[EnemyPart]:
    parts = [
        EnemyPart("torso", "torso", "skin", goblin_torso),
        EnemyPart("shoulders", "torso", "skin", goblin_shoulder_mounds),
        EnemyPart("hip_wrap", "torso", "cloth", goblin_hip_wrap),
        EnemyPart("belt", "torso", "leather", goblin_belt, sharp_deg=40.0),
        EnemyPart("loincloth", "torso", "cloth", goblin_loincloth, sharp_deg=60.0),
        EnemyPart("strap", "torso", "leather", goblin_strap, sharp_deg=60.0),
        EnemyPart("head", "head", "skin", goblin_head),
        EnemyPart("jaw", "head", "skin", goblin_jaw),
        EnemyPart("nose", "head", "skin", goblin_nose),
        EnemyPart("brow", "head", "skin", goblin_brow),
        EnemyPart("ears", "head", "skin", goblin_ears, sharp_deg=70.0),
        EnemyPart("eyes", "head", "eye", goblin_eyes, rune=front_rune(GOBLIN_EYES, 0.026 * GH, 0.03 * GH, "pupil")),
        EnemyPart("fangs", "head", "bone", goblin_fangs),
        goblin_cap("head", (GOBLIN_NECK[0], GOBLIN_NECK[1], GOBLIN_NECK[2]), (0.0, -1.0, 0.0), 0.037 * GH, stump=False),
    ]
    for s, side in ((1.0, "l"), (-1.0, "r")):
        parts += [
            EnemyPart(f"arm_{side}", f"arm_{side}", "skin", goblin_arm(s)),
            EnemyPart(f"fingers_{side}", f"arm_{side}", "skin", goblin_fingers(s)),
            EnemyPart(f"claws_{side}", f"arm_{side}", "bone", goblin_claws(s)),
            goblin_cap(f"arm_{side}", GOBLIN_SHOULDER[s], (-s, 0.0, 0.0), 0.043 * GH, stump=False),
            EnemyPart(f"leg_{side}", f"leg_{side}", "skin", goblin_leg(s)),
            EnemyPart(f"toe_claws_{side}", f"leg_{side}", "bone", goblin_toe_claws(s)),
            goblin_cap(f"leg_{side}", GOBLIN_HIP[s], LEG_AXIS[s], 0.058 * GH, stump=False),
        ]
    parts += [
        EnemyPart("dagger_grip", "arm_r", "leather", dagger_grip),
        EnemyPart("dagger_iron", "arm_r", "iron", dagger_iron),
        EnemyPart("dagger_blade", "arm_r", "rust", dagger_blade, sharp_deg=70.0),
    ]
    for stump, (center, axis) in goblin_seams().items():
        radius = {"stump_neck": 0.05, "stump_shoulder_l": 0.055, "stump_shoulder_r": 0.055}.get(stump, 0.07) * GH
        part = goblin_cap(stump, center, axis, radius, stump=True)
        part.name = stump
        parts.append(part)
    return parts


def goblin_seams() -> dict[str, tuple[Vec3, Vec3]]:
    return {
        "stump_neck": (GOBLIN_NECK, (0.0, 1.0, 0.0)),
        "stump_shoulder_l": (GOBLIN_SHOULDER[1.0], (1.0, 0.0, 0.0)),
        "stump_shoulder_r": (GOBLIN_SHOULDER[-1.0], (-1.0, 0.0, 0.0)),
        "stump_hip_l": (GOBLIN_HIP[1.0], (0.242535625, -0.9701425, 0.0)),
        "stump_hip_r": (GOBLIN_HIP[-1.0], (-0.242535625, -0.9701425, 0.0)),
    }


# --- Goblin clips (glTF axes: +pitch tips a +Y bone toward +Z, i.e. leans forward; a hanging
#     limb swings forward with -pitch; +roll swings arm_l outward, -roll swings arm_r outward) ---


def _legs_planted(pose: Pose, torso_pitch: float, l: float = 0.0, r: float = 0.0, roll: float = 0.0) -> None:
    pose["leg_l"] = P(l - torso_pitch, 0.0, roll)
    pose["leg_r"] = P(r - torso_pitch, 0.0, -roll)


def goblin_idle(u: float) -> Pose:
    w = TAU * u
    tp = 6.0 + 2.5 * math.sin(w)
    pose: Pose = {
        "torso": P(tp, 3.0 * math.sin(w), 0.0, (0.0, 0.0006 * math.sin(2 * w), 0.0)),
        "head": P(-4.0 * math.sin(w), 16.0 * math.sin(w), 4.0 * math.sin(w + 0.6)),
        "arm_l": P(-8.0 + 5.0 * math.sin(w + 1.0), 0.0, 5.0 + 2.0 * math.sin(w)),
        "arm_r": P(-18.0 + 4.0 * math.sin(w), 0.0, -4.0),
    }
    _legs_planted(pose, tp)
    return pose


def goblin_run(u: float) -> Pose:
    w = TAU * u
    tp = 20.0 + 3.0 * math.sin(2 * w)
    sw = math.sin(w)
    pose: Pose = {
        "torso": P(tp, 6.0 * sw, 0.0, (0.0, 0.0022 * (0.5 - 0.5 * math.cos(2 * w)), 0.0)),
        "head": P(-16.0 + 3.0 * math.sin(2 * w), -4.0 * sw, 0.0),
        "arm_l": P(38.0 * sw, 0.0, 8.0),
        "arm_r": P(-25.0 - 30.0 * sw, 0.0, -6.0),
    }
    _legs_planted(pose, tp, -38.0 * sw, 38.0 * sw)
    return pose


def goblin_climb(u: float) -> Pose:
    tp = smooth_keys(u, [(0.0, -6.0), (0.25, -2.0), (0.6, 42.0), (0.85, 34.0), (1.0, 20.0)])
    al = smooth_keys(u, [(0.0, -150.0), (0.15, -168.0), (0.45, -95.0), (0.7, -20.0), (0.85, 10.0), (1.0, 0.0)])
    ar = smooth_keys(u, [(0.0, -135.0), (0.2, -165.0), (0.5, -100.0), (0.75, -30.0), (0.9, -5.0), (1.0, -25.0)])
    ll = smooth_keys(u, [(0.0, -10.0), (0.3, -70.0), (0.55, 10.0), (0.8, -40.0), (1.0, -10.0)])
    lr = smooth_keys(u, [(0.0, 15.0), (0.25, 20.0), (0.5, -75.0), (0.75, 5.0), (1.0, 10.0)])
    bob = smooth_keys(u, [(0.0, 0.0), (0.6, 0.004), (1.0, 0.0)])
    pose: Pose = {
        "torso": P(tp, 0.0, 0.0, (0.0, bob, 0.0)),
        "head": P(smooth_keys(u, [(0.0, -28.0), (0.5, -18.0), (1.0, -14.0)])),
        "arm_l": P(al, 0.0, smooth_keys(u, [(0.0, 12.0), (0.6, 20.0), (1.0, 8.0)])),
        "arm_r": P(ar, 0.0, smooth_keys(u, [(0.0, -10.0), (0.6, -22.0), (1.0, -6.0)])),
    }
    _legs_planted(pose, tp, ll, lr)
    return pose


def goblin_attack_wall(u: float) -> Pose:
    tp = smooth_keys(u, [(0.0, 8.0), (0.38, -6.0), (0.52, 34.0), (0.7, 28.0), (1.0, 8.0)])
    ar = smooth_keys(u, [(0.0, -18.0), (0.38, -172.0), (0.52, -55.0), (0.7, -45.0), (1.0, -18.0)])
    pose: Pose = {
        "torso": P(tp, smooth_keys(u, [(0.0, 0.0), (0.38, -14.0), (0.52, 10.0), (1.0, 0.0)])),
        "head": P(smooth_keys(u, [(0.0, -4.0), (0.38, -12.0), (0.52, -20.0), (1.0, -4.0)])),
        "arm_r": P(ar, 0.0, smooth_keys(u, [(0.0, -4.0), (0.38, -12.0), (0.52, -2.0), (1.0, -4.0)])),
        "arm_l": P(smooth_keys(u, [(0.0, -8.0), (0.4, 20.0), (0.55, -30.0), (1.0, -8.0)]), 0.0, smooth_keys(u, [(0.0, 5.0), (0.5, 30.0), (1.0, 5.0)])),
    }
    _legs_planted(pose, tp, smooth_keys(u, [(0.0, 0.0), (0.5, -25.0), (1.0, 0.0)]), smooth_keys(u, [(0.0, 0.0), (0.5, 15.0), (1.0, 0.0)]))
    return pose


def goblin_attack_keep(u: float) -> Pose:
    stab_r = smooth_keys(u, [(0.0, -18.0), (0.12, -40.0), (0.25, -98.0), (0.42, -25.0), (1.0, -18.0)])
    stab_l = smooth_keys(u, [(0.0, -8.0), (0.45, -20.0), (0.62, -92.0), (0.8, -15.0), (1.0, -8.0)])
    yaw = smooth_keys(u, [(0.0, 0.0), (0.25, 16.0), (0.62, -16.0), (1.0, 0.0)])
    tp = smooth_keys(u, [(0.0, 10.0), (0.25, 24.0), (0.45, 12.0), (0.62, 24.0), (1.0, 10.0)])
    pose: Pose = {
        "torso": P(tp, yaw),
        "head": P(-14.0, -0.5 * yaw),
        "arm_r": P(stab_r, 0.0, -8.0),
        "arm_l": P(stab_l, 0.0, 8.0),
    }
    _legs_planted(pose, tp, smooth_keys(u, [(0.0, 0.0), (0.25, -18.0), (0.62, 10.0), (1.0, 0.0)]), smooth_keys(u, [(0.0, 0.0), (0.25, 10.0), (0.62, -18.0), (1.0, 0.0)]))
    return pose


def goblin_flinch(u: float) -> Pose:
    k = smooth_keys(u, [(0.0, 0.0), (0.22, 1.0), (0.5, 0.75), (1.0, 0.0)])
    tp = -22.0 * k
    pose: Pose = {
        "torso": P(tp, 6.0 * k, 4.0 * k, (0.0, -0.0025 * k, -0.002 * k)),
        "head": P(-24.0 * k, -10.0 * k, 0.0),
        "arm_l": P(20.0 * k - 8.0 * (1 - k), 0.0, 38.0 * k),
        "arm_r": P(20.0 * k - 18.0 * (1 - k), 0.0, -38.0 * k),
    }
    _legs_planted(pose, tp, -15.0 * k, 8.0 * k)
    return pose


ENEMY_CLIP_NOTES = {
    "idle": "loop; breathing sway, head scan",
    "run": "loop; in-place stride, sim owns translation",
    "climb_edge": "one-shot 0.8 s: reach over the table lip, haul up, mantle into the run lean; sim climb spline owns the ascent",
    "attack_wall": "one-shot; strike against a fortification segment",
    "attack_keep": "one-shot; strike against the Keep",
    "flinch": "one-shot hit reaction, returns to rest",
}


def goblin_spec() -> EnemySpec:
    clips = [
        ClipSpec("idle", 48, True, goblin_idle, ENEMY_CLIP_NOTES["idle"]),
        ClipSpec("run", 18, True, goblin_run, ENEMY_CLIP_NOTES["run"]),
        ClipSpec("climb_edge", 24, False, goblin_climb, ENEMY_CLIP_NOTES["climb_edge"]),
        ClipSpec("attack_wall", 21, False, goblin_attack_wall, "one-shot 0.7 s; overhead dagger stab into a fence/wall segment"),
        ClipSpec("attack_keep", 24, False, goblin_attack_keep, "one-shot 0.8 s; alternating frenzy stabs (dagger, then claws) at the Keep"),
        ClipSpec("flinch", 12, False, goblin_flinch, "one-shot 0.4 s; recoil back, arms flare, returns to rest"),
    ]
    bones: dict[str, tuple[Vec3, Vec3, str | None]] = {
        "torso": (gv(0.0, 0.43, 0.005), gv(0.0, 0.78, 0.047), None),
        "head": (GOBLIN_NECK, gv(0.0, 0.97, 0.09), "torso"),
        "arm_l": (GOBLIN_SHOULDER[1.0], gv(0.215, 0.405, 0.068), "torso"),
        "arm_r": (GOBLIN_SHOULDER[-1.0], gv(-0.215, 0.405, 0.068), "torso"),
        "leg_l": (GOBLIN_HIP[1.0], gv(0.11, 0.06, -0.005), "torso"),
        "leg_r": (GOBLIN_HIP[-1.0], gv(-0.11, 0.06, -0.005), "torso"),
    }
    dismember: Pose = {
        "head": P(-25.0, 20.0, 10.0, (0.0, 0.11, 0.06)),
        "arm_l": P(-40.0, 0.0, 70.0, (0.13, 0.03, 0.03)),
        "arm_r": P(-50.0, 0.0, -65.0, (-0.13, 0.04, 0.04)),
        "leg_l": P(-20.0, 0.0, 35.0, (0.1, -0.02, 0.05)),
        "leg_r": P(15.0, 0.0, -40.0, (-0.1, -0.02, 0.05)),
    }
    dismember = {k: (p, y, r, (o[0] * GH, o[1] * GH, o[2] * GH)) for k, (p, y, r, o) in dismember.items()}
    return EnemySpec(
        asset_id="goblin_raider",
        title="GOBLIN RAIDER",
        height=GH,
        materials={
            "skin": MatRecipe("mat_skin_goblin", uv_scale=1.2, preview_hex="#5b9442"),
            "cloth": MatRecipe("mat_cloth_banner", uv_scale=1.6, mix_hex="#7a4a2a", mix_fac=0.75, preview_hex="#7a4a2a"),
            "leather": MatRecipe("mat_leather_grip", uv_scale=1.4, preview_hex="#6e4327"),
            "iron": MatRecipe("mat_forged_iron", uv_scale=1.6, preview_hex="#3b404a"),
            "rust": MatRecipe("mat_forged_iron", uv_scale=1.8, mix_hex="#8a4a26", mix_fac=0.5, preview_hex="#6a4a36"),
            "eye": MatRecipe("mat_aged_bone", uv_scale=1.0, mix_hex="#f2c230", mix_fac=0.9, rune_carve="#241708", preview_hex="#f2c230"),
            "bone": MatRecipe("mat_aged_bone", uv_scale=1.4, preview_hex="#d9d2be"),
            "gore": MatRecipe("mat_gore_stump", uv_scale=1.0, rune_carve="#e3d6b8", preview_hex="#a10f1a"),
        },
        parts=goblin_parts(),
        bones=bones,
        seams=goblin_seams(),
        clips=clips,
        cap_style="gore",
        dismember_offsets=dismember,
        notes={
            "silhouette": "hunched back hump, oversized pointed ears, hooked nose, yellow slit eyes, underbite fangs",
            "dagger": "jagged rusty dagger is part of mesh_arm_r (detaches with the right arm)",
            "caps": "each limb ends in a sealed glossy crimson gore lens with an ivory bone-ring cross-section; torso stumps match",
        },
    )


if __name__ == "__main__":
    run(goblin_spec(), "blender/gen_goblin.py")
