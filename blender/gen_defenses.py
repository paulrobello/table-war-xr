"""Deterministic Blender 5.2.2 LTS generator for Table War XR segment-destructible defenses (P3-T5).

Builds the Wooden Fence and Wooden Wall families (`intact`, `splintered`, `breached`) at the exact
0.22 m segment pitch from `src/content/defenses.ts`, plus the snap corner post and three splinter
debris chips. Every piece samples ONE shared 1024 px trim atlas baked in Cycles from the approved
P3-T3a procedural materials (`blender/materials.py`):

    rows    0..511  mat_oak_timber       (weathered oak sides, 0.22 m tile)
    rows  512..767  mat_splintered_wood  (fresh split ash: break faces and end grain)
    rows  768..895  mat_forged_iron      (straps, rivets, caps)
    rows  896..1023 mat_leather_grip     (lashings)

Each band is a horizontally repeated periodic tile, so U wraps freely while V stays inside its band.

Outputs (under `assets-source/defenses/` by default):
    textures/defense_trim_{baseColor,normal,orm}.{png,ktx2}
    glb/<piece>.glb          image-free LOD0 GLBs binding the KTX2 atlas via KHR_texture_basisu
    blend/defenses_{high,low}.blend
    renders/*.png            fixed high-vs-low sheets and the 3-state progression strip
    manifest.json            scripts/validate_glbs.py schema v1
    provenance.json

Headless invocation:

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_defenses.py -- [--output DIR] [--skip-renders]

Coordinates: Blender Z-up, X = segment run axis, -Y = outward/enemy-facing front (exported glTF +Z).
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
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))

import materials as twm  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT_DIR = REPO_ROOT / "assets-source" / "defenses"
PREFIX = "TW_DEF_"
ATLAS_SIZE = 1024
ATLAS_MATERIAL_NAME = "TW_DEF_DefenseTrimAtlas"
SEGMENT_PITCH = 0.22
FORTIFICATION_TRI_LIMIT = 1200
DEBRIS_TRI_LIMIT = 300
UV_BAND_MARGIN_PX = 8

# band -> (material id, first atlas row, band height px)
BANDS: dict[str, tuple[str, int, int]] = {
    "oak": ("mat_oak_timber", 0, 512),
    "split": ("mat_splintered_wood", 512, 256),
    "iron": ("mat_forged_iron", 768, 128),
    "leather": ("mat_leather_grip", 896, 128),
}

Vec3 = tuple[float, float, float]


def band_uv_per_meter(band: str) -> float:
    mat_id, _, size = BANDS[band]
    return (size / ATLAS_SIZE) / twm.MATERIAL_SPECS[mat_id].tile_size_meters


def band_v_range(band: str) -> tuple[float, float]:
    _, row0, size = BANDS[band]
    return 1.0 - (row0 + size) / ATLAS_SIZE, 1.0 - row0 / ATLAS_SIZE


# ---------------------------------------------------------------------------
# Member geometry (welded prisms with cap / point / jagged ends)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class End:
    kind: str = "cap"  # cap | none | point | jagged
    length: float = 0.0
    band: str | None = None


@dataclass
class Member:
    p0: Vec3
    p1: Vec3
    section: tuple[Any, ...]
    band: str
    end0: End = field(default_factory=lambda: End("none"))
    end1: End = field(default_factory=lambda: End("cap"))
    hint: Vec3 = (1.0, 0.0, 0.0)
    roll: float = 0.0
    segments: int = 1
    bow: Vec3 = (0.0, 0.0, 0.0)
    taper: float = 1.0
    seat: bool = False


def rect(w: float, d: float, chamfer: float = 0.0015) -> tuple[Any, ...]:
    return ("rect", w, d, chamfer)


def ngon(r: float, n: int, phase: float = 0.0, ry: float | None = None) -> tuple[Any, ...]:
    return ("ngon", r, r if ry is None else ry, n, phase)


def section_points(spec: tuple[Any, ...], detail: str) -> list[tuple[float, float]]:
    if spec[0] == "rect":
        _, w, d, chamfer = spec
        hw, hd = w * 0.5, d * 0.5
        c = min(chamfer, 0.42 * min(w, d))
        if detail == "low":
            return [
                (hw, -hd + c), (hw, hd - c), (hw - c, hd), (-hw + c, hd),
                (-hw, hd - c), (-hw, -hd + c), (-hw + c, -hd), (hw - c, -hd),
            ]  # fmt: skip
        pts: list[tuple[float, float]] = []
        corners = ((hw - c, hd - c, 0.0), (-hw + c, hd - c, 90.0), (-hw + c, -hd + c, 180.0), (hw - c, -hd + c, 270.0))
        for cx, cy, start in corners:
            for k in range(4):
                a = math.radians(start + 30.0 * k)
                pts.append((cx + c * math.cos(a), cy + c * math.sin(a)))
        return pts
    _, rx, ry, n, phase = spec
    count = n if detail == "low" else max(10, n * 2)
    return [
        (rx * math.cos(phase + math.tau * i / count), ry * math.sin(phase + math.tau * i / count))
        for i in range(count)
    ]


@dataclass
class FaceMeta:
    member: int
    band: str
    kind: str  # side | end
    key: tuple[Any, ...]


@dataclass
class MemberFrame:
    origin: Vector
    axis: Vector
    x0: Vector


@dataclass
class MeshBuffer:
    verts: list[Vector] = field(default_factory=list)
    faces: list[tuple[int, ...]] = field(default_factory=list)
    meta: list[FaceMeta] = field(default_factory=list)
    frames: list[MemberFrame] = field(default_factory=list)
    uvs: list[list[tuple[float, float]]] = field(default_factory=list)


def _perp_frame(axis: Vector, hint: Vec3, roll: float) -> tuple[Vector, Vector]:
    h = Vector(hint)
    x0 = h - axis * axis.dot(h)
    if x0.length < 1e-6:
        x0 = Vector((0.0, 0.0, 1.0)) - axis * axis.z
    x0.normalize()
    y0 = axis.cross(x0).normalized()
    if roll:
        x0, y0 = (x0 * math.cos(roll) + y0 * math.sin(roll)), (y0 * math.cos(roll) - x0 * math.sin(roll))
    return x0, y0


def build_member(buf: MeshBuffer, m: Member, detail: str, seed: str) -> None:
    rng = random.Random(f"{seed}|{detail}")
    p0, p1 = Vector(m.p0), Vector(m.p1)
    axis = p1 - p0
    length = axis.length
    if length < 1e-5:
        raise ValueError(f"{seed}: degenerate member")
    axis.normalize()
    x0, y0 = _perp_frame(axis, m.hint, m.roll)
    section = section_points(m.section, detail)
    n = len(section)
    segs = m.segments if detail == "low" else max(6, m.segments * 4)
    if length < 0.012:
        segs = m.segments if detail == "low" else 2
    is_metal = m.band == "iron"
    jitter = 0.0 if detail == "low" else (0.008 if is_metal else 0.035)
    bow = Vector(m.bow)

    member_index = len(buf.frames)
    base = len(buf.verts)
    rings: list[list[int]] = []
    for k in range(segs + 1):
        t = k / segs
        center = p0 + axis * (length * t) + bow * math.sin(math.pi * t)
        scale = 1.0 + (m.taper - 1.0) * t
        ring: list[int] = []
        for sx, sy in section:
            j = 1.0 + (rng.uniform(-jitter, jitter) if 0 < k < segs or detail == "high" else 0.0)
            pos = center + (x0 * sx + y0 * sy) * (scale * j)
            ring.append(len(buf.verts))
            buf.verts.append(pos)
        rings.append(ring)

    seg_len = length / segs
    for end, ring_idx, sign in ((m.end0, 0, -1.0), (m.end1, segs, 1.0)):
        if end.kind == "jagged":
            depth = min(end.length, 0.42 * seg_len)
            for vi in rings[ring_idx]:
                buf.verts[vi] = buf.verts[vi] + axis * (sign * rng.uniform(-depth, depth * 0.35))

    # Slide below-ground ring-0 vertices up their own side line so grounded members cut cleanly at Z=0.
    if p0.z <= 5e-4 and axis.z > 0.05:
        for vi in rings[0]:
            z = buf.verts[vi].z
            if z < 0.0:
                buf.verts[vi] = buf.verts[vi] + axis * (-z / axis.z)

    def add_face(idx: tuple[int, ...], band: str, kind: str, key: tuple[Any, ...]) -> None:
        buf.faces.append(idx)
        buf.meta.append(FaceMeta(member_index, band, kind, key))

    for k in range(segs):
        a_ring, b_ring = rings[k], rings[k + 1]
        for i in range(n):
            i2 = (i + 1) % n
            add_face((a_ring[i], a_ring[i2], b_ring[i2], b_ring[i]), m.band, "side", (member_index, i))

    for end, ring_idx, sign in ((m.end0, 0, -1.0), (m.end1, segs, 1.0)):
        ring = rings[ring_idx]
        ordered = list(ring) if sign > 0 else list(reversed(ring))
        center = sum((buf.verts[v] for v in ring), Vector()) / n
        if end.kind == "none":
            continue
        if end.kind == "cap":
            band = end.band or ("split" if m.band == "oak" else m.band)
            add_face(tuple(ordered), band, "end", (member_index, "cap", ring_idx))
            continue
        if end.kind == "point":
            apex_pos = center + axis * (sign * end.length)
            band = end.band or m.band
        elif end.kind == "jagged":
            depth = min(end.length, 0.42 * seg_len)
            lateral = (x0 * rng.uniform(-1, 1) + y0 * rng.uniform(-1, 1)) * (0.25 * depth)
            apex_pos = center + axis * (sign * depth * rng.uniform(0.3, 0.9)) + lateral
            band = end.band or ("split" if m.band in ("oak", "leather") else m.band)
        else:
            raise ValueError(f"unknown end kind {end.kind!r}")
        apex = len(buf.verts)
        buf.verts.append(apex_pos)
        for i in range(n):
            add_face((ordered[i], ordered[(i + 1) % n], apex), band, "end", (member_index, ring_idx, i))

    if m.seat:
        member_verts = range(base, len(buf.verts))
        dz = -min(buf.verts[v].z for v in member_verts)
        for v in member_verts:
            buf.verts[v] = buf.verts[v] + Vector((0.0, 0.0, dz))
        p0 = p0 + Vector((0.0, 0.0, dz))
    buf.frames.append(MemberFrame(p0, axis, x0))


def assign_uvs(buf: MeshBuffer, seed: str) -> None:
    rng = random.Random(f"{seed}|uv")
    cache: dict[tuple[Any, ...], tuple[float, float]] = {}
    buf.uvs = []
    for face, meta in zip(buf.faces, buf.meta, strict=True):
        pts = [buf.verts[i] for i in face]
        normal = Vector((0.0, 0.0, 0.0))
        for a, b in zip(pts, pts[1:] + pts[:1], strict=True):
            normal += Vector(((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y)))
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
        if meta.key not in cache:
            lo, hi = band_v_range(meta.band)
            span = hi - lo
            if meta.band == "oak":
                v_center = lo + span * rng.choice((0.25, 0.5, 0.75))
            else:
                v_center = lo + span * (0.5 + rng.uniform(-0.22, 0.22))
            cache[meta.key] = (rng.random(), v_center)
        u_off, v_center = cache[meta.key]
        k = band_uv_per_meter(meta.band)
        centroid = sum(pts, Vector()) / len(pts)
        face_uv = [
            ((p - frame.origin).dot(u_dir) * k + u_off, (p - centroid).dot(v_dir) * k + v_center)
            for p in pts
        ]
        lo, hi = band_v_range(meta.band)
        margin = UV_BAND_MARGIN_PX / ATLAS_SIZE
        for _, v in face_uv:
            if not lo + margin <= v <= hi - margin:
                raise ValueError(f"{seed}: UV v {v:.4f} escapes {meta.band} band [{lo:.4f}, {hi:.4f}]")
        buf.uvs.append(face_uv)


def transform_buffer(buf: MeshBuffer, scale_x: float, shift: Vector) -> None:
    for i, v in enumerate(buf.verts):
        buf.verts[i] = Vector((v.x * scale_x + shift.x, v.y + shift.y, v.z + shift.z))
    for f in buf.frames:
        f.origin = Vector((f.origin.x * scale_x + shift.x, f.origin.y + shift.y, f.origin.z + shift.z))


# ---------------------------------------------------------------------------
# Piece designs
# ---------------------------------------------------------------------------

FENCE_STAKE_R = 0.0062
FENCE_STAKES = 7
FENCE_STAKE_X = [-SEGMENT_PITCH / 2 + SEGMENT_PITCH / (2 * FENCE_STAKES) + i * SEGMENT_PITCH / FENCE_STAKES for i in range(FENCE_STAKES)]
FENCE_RAIL_Z = (0.032, 0.072)
FENCE_RAIL_Y = FENCE_STAKE_R + 0.0030
WALL_PLANKS = 9
WALL_PLANK_X = [-SEGMENT_PITCH / 2 + SEGMENT_PITCH / (2 * WALL_PLANKS) + i * SEGMENT_PITCH / WALL_PLANKS for i in range(WALL_PLANKS)]
WALL_PLANK_W = 0.0234
WALL_PLANK_D = 0.0135
WALL_STRAP_Z = (0.035, 0.110)
WALL_STRAP_Y = -(WALL_PLANK_D / 2) - 0.0010
WALL_BATTEN_Y = WALL_PLANK_D / 2 + 0.0035
WALL_BATTEN_Z = (0.030, 0.112)
WALL_POST = 4


def _stake(x: float, top: float, rng: random.Random, *, lean: Vec3 = (0.0, 0.0, 0.0), end1: End | None = None) -> Member:
    return Member(
        (x, 0.0, 0.0),
        (x + lean[0], lean[1], top),
        ngon(FENCE_STAKE_R, 6, math.pi / 6 + rng.uniform(-0.2, 0.2)),
        "oak",
        end1=end1 or End("point", 0.013 + rng.uniform(-0.001, 0.001)),
        segments=2,
        bow=(rng.uniform(-0.0006, 0.0006), rng.uniform(-0.0006, 0.0006), 0.0),
        taper=0.94,
    )


def _point_on(m: Member, z: float) -> Vector:
    p0, p1 = Vector(m.p0), Vector(m.p1)
    t = (z - p0.z) / (p1.z - p0.z)
    return p0.lerp(p1, t)


def _lashing(stake: Member, z: float, *, tilt: float = 0.0) -> Member:
    c = _point_on(stake, z)
    axis = (Vector(stake.p1) - Vector(stake.p0)).normalized()
    if tilt:
        axis = (axis * math.cos(tilt) + Vector((1.0, 0.0, 0.0)) * math.sin(tilt)).normalized()
    half = axis * 0.0024
    return Member(tuple(c - half), tuple(c + half), ngon(FENCE_STAKE_R * 1.2, 6, math.pi / 6), "leather", End("none"), End("none"))


def _rail(x0: float, x1: float, z: float, *, end0: End | None = None, end1: End | None = None, z1: float | None = None, y: float = FENCE_RAIL_Y) -> Member:
    return Member(
        (x0, y, z),
        (x1, y, z if z1 is None else z1),
        rect(0.0085, 0.0062, 0.0016),
        "oak",
        end0=end0 or End("cap"),
        end1=end1 or End("cap"),
        hint=(0.0, 0.0, 1.0),
        segments=3,
        bow=(0.0, 0.0, -0.0007),
    )


def _fence_brace(x: float, *, top_end: End | None = None, top_z: float = FENCE_RAIL_Z[1] + 0.004) -> Member:
    return Member((x, 0.026, 0.0), (x, FENCE_RAIL_Y + 0.004, top_z), ngon(0.0040, 5, 0.3), "oak", End("none"), top_end or End("cap"), segments=2)


def _lying(center: Vec3, length: float, yaw: float, section: tuple[Any, ...], band: str, *, pitch: float = 0.0, roll: float = 0.0, end0: End, end1: End) -> Member:
    d = Vector((math.cos(yaw) * math.cos(pitch), math.sin(yaw) * math.cos(pitch), math.sin(pitch)))
    c = Vector(center)
    return Member(
        tuple(c - d * (length / 2)),
        tuple(c + d * (length / 2)),
        section,
        band,
        end0=end0,
        end1=end1,
        hint=(-d.y, d.x, 0.0),
        roll=roll,
        segments=2,
        seat=center[2] <= 0.0,
    )


def fence_members(state: str) -> list[Member]:
    rng = random.Random(f"wooden_fence|{state}")
    members: list[Member] = []
    if state == "intact":
        stakes = [_stake(x, 0.094 + rng.uniform(0.0, 0.004), rng, lean=(rng.uniform(-0.0012, 0.0012), rng.uniform(-0.0015, 0.0015), 0.0)) for x in FENCE_STAKE_X]
        members += stakes
        members += [_rail(-0.11, 0.11, z) for z in FENCE_RAIL_Z]
        members += [_fence_brace(-0.072), _fence_brace(0.072)]
        members += [_lashing(s, z) for s in stakes for z in FENCE_RAIL_Z]
        return members
    if state == "splintered":
        s0 = _stake(FENCE_STAKE_X[0], 0.095, rng, lean=(0.001, -0.001, 0.0))
        s1 = _stake(FENCE_STAKE_X[1], 0.093, rng, lean=(-0.004, -0.006, 0.0))
        s3 = _stake(FENCE_STAKE_X[3], 0.057, rng, end1=End("jagged", 0.007))
        s4 = _stake(FENCE_STAKE_X[4], 0.096, rng, lean=(0.002, 0.003, 0.0))
        s5 = _stake(FENCE_STAKE_X[5], 0.019, rng, end1=End("jagged", 0.006))
        s6 = _stake(FENCE_STAKE_X[6], 0.090, rng, lean=(0.006, -0.013, 0.0))
        members += [s0, s1, s3, s4, s5, s6]
        members.append(_rail(-0.11, 0.006, FENCE_RAIL_Z[1], end1=End("jagged", 0.008)))
        members.append(_rail(0.013, 0.11, FENCE_RAIL_Z[1] - 0.011, end0=End("jagged", 0.008), z1=FENCE_RAIL_Z[1] - 0.002))
        members.append(_rail(-0.11, 0.11, FENCE_RAIL_Z[0]))
        members += [_fence_brace(-0.072), _fence_brace(0.072, top_end=End("jagged", 0.006), top_z=0.045)]
        for s in (s0, s1, s4):
            members += [_lashing(s, z) for z in FENCE_RAIL_Z]
        members += [_lashing(s3, FENCE_RAIL_Z[0]), _lashing(s6, FENCE_RAIL_Z[0], tilt=0.35)]
        # Bent bindings left dangling on the rails where stakes were torn out.
        for x, z, tilt in ((FENCE_STAKE_X[2], FENCE_RAIL_Z[0], 0.6), (FENCE_STAKE_X[5], FENCE_RAIL_Z[0] + 0.0, -0.5)):
            c = Vector((x, FENCE_RAIL_Y, z))
            axis = Vector((math.cos(tilt), 0.0, math.sin(tilt)))
            members.append(Member(tuple(c - axis * 0.0024), tuple(c + axis * 0.0024), ngon(0.0068, 6, 0.0), "leather", End("none"), End("none"), hint=(0.0, 0.0, 1.0)))
        return members
    if state == "breached":
        for i, h in ((0, 0.028), (2, 0.016), (4, 0.022), (6, 0.030)):
            members.append(_stake(FENCE_STAKE_X[i], h, rng, end1=End("jagged", 0.006)))
        stake_sec = ngon(FENCE_STAKE_R, 6, math.pi / 6)
        rail_sec = rect(0.0085, 0.0062, 0.0016)
        # Rail stubs still lashed at both segment ends keep the snap pitch.
        members.append(_lying((-0.0855, 0.006, 0.0), 0.049, 0.05, rail_sec, "oak", roll=0.15, end0=End("cap"), end1=End("jagged", 0.008)))
        members.append(_lying((0.0855, -0.004, 0.0), 0.049, -0.06, rail_sec, "oak", roll=-0.2, end0=End("jagged", 0.008), end1=End("cap")))
        pile = [
            ((-0.040, -0.012, 0.0), 0.058, 0.35, stake_sec, End("jagged", 0.007), End("point", 0.013)),
            ((-0.006, 0.010, 0.0), 0.050, -0.55, stake_sec, End("jagged", 0.006), End("point", 0.012)),
            ((0.034, -0.016, 0.0), 0.044, 2.70, stake_sec, End("jagged", 0.006), End("point", 0.012)),
            ((0.050, 0.014, 0.0), 0.036, 1.30, stake_sec, End("jagged", 0.007), End("jagged", 0.006)),
            ((-0.018, -0.020, 0.0), 0.064, 0.08, rail_sec, End("jagged", 0.008), End("jagged", 0.008)),
            ((0.012, 0.022, 0.0), 0.052, 0.20, rail_sec, End("jagged", 0.008), End("cap")),
        ]
        for idx, (center, length, yaw, sec, e0, e1) in enumerate(pile):
            members.append(_lying(center, length, yaw, sec, "oak", roll=0.37 * (idx + 1), end0=e0, end1=e1))
        # Two splinters resting on the pile, propped at a low pitch.
        members.append(_lying((-0.024, 0.000, 0.0100), 0.046, -0.25, stake_sec, "oak", pitch=0.13, roll=0.9, end0=End("jagged", 0.006), end1=End("point", 0.012)))
        members.append(_lying((0.024, -0.002, 0.0100), 0.040, 2.95, stake_sec, "oak", pitch=-0.12, roll=0.4, end0=End("jagged", 0.006), end1=End("jagged", 0.006)))
        members.append(_lying((0.000, 0.016, 0.0), 0.012, 0.9, ngon(FENCE_STAKE_R * 1.2, 6, 0.0), "leather", roll=0.3, end0=End("cap"), end1=End("cap")))
        return members
    raise ValueError(state)


def _plank(i: int, top: float, rng: random.Random, *, z0: float = 0.0, end0: End | None = None, end1: End | None = None, offset: Vec3 = (0.0, 0.0, 0.0), lean: Vec3 = (0.0, 0.0, 0.0)) -> Member:
    x = WALL_PLANK_X[i]
    return Member(
        (x + offset[0], offset[1], z0 + offset[2]),
        (x + offset[0] + lean[0], offset[1] + lean[1], top + offset[2]),
        rect(WALL_PLANK_W, WALL_PLANK_D, 0.0018),
        "oak",
        end0=end0 or End("none"),
        end1=end1 or End("point", 0.012 + rng.uniform(-0.001, 0.001)),
        segments=2,
        bow=(0.0, rng.uniform(-0.0005, 0.0005), 0.0),
    )


def _wall_post(members: list[Member]) -> None:
    x = WALL_PLANK_X[WALL_POST]
    members.append(Member((x, -0.0012, 0.0), (x, -0.0012, 0.146), rect(0.0236, 0.0185, 0.0022), "oak", End("none"), End("none"), segments=2))
    members.append(Member((x, -0.0012, 0.1435), (x, -0.0012, 0.1475), rect(0.0262, 0.0210, 0.0018), "iron", End("cap"), End("point", 0.0125)))


def _strap(x0: float, x1: float, z: float, *, end0: End | None = None, end1: End | None = None, z0: float | None = None, y0: float | None = None) -> Member:
    return Member(
        (x0, WALL_STRAP_Y if y0 is None else y0, z if z0 is None else z0),
        (x1, WALL_STRAP_Y, z),
        rect(0.0085, 0.0026, 0.0007),
        "iron",
        end0=end0 or End("cap"),
        end1=end1 or End("cap"),
        hint=(0.0, 0.0, 1.0),
        segments=2,
    )


def _rivet(x: float, z: float) -> Member:
    return Member((x, WALL_STRAP_Y + 0.0006, z), (x, WALL_STRAP_Y - 0.0016, z), ngon(0.0017, 6, 0.0), "iron", End("none"), End("point", 0.0011), hint=(1.0, 0.0, 0.0))


def _batten(x0: float, x1: float, z: float, *, end0: End | None = None, end1: End | None = None) -> Member:
    return Member((x0, WALL_BATTEN_Y, z), (x1, WALL_BATTEN_Y, z), rect(0.0120, 0.0072, 0.0016), "oak", end0=end0 or End("cap"), end1=end1 or End("cap"), hint=(0.0, 0.0, 1.0), segments=2)


def _strut(x: float, *, top_end: End | None = None, top_z: float = WALL_BATTEN_Z[1]) -> Member:
    return Member((x, 0.0305, 0.0), (x, WALL_BATTEN_Y + 0.003, top_z), rect(0.0090, 0.0080, 0.0015), "oak", End("none"), top_end or End("cap"), hint=(1.0, 0.0, 0.0), segments=2)


def wall_members(state: str) -> list[Member]:
    rng = random.Random(f"wooden_wall|{state}")
    members: list[Member] = []
    if state == "intact":
        for i in range(WALL_PLANKS):
            if i == WALL_POST:
                continue
            members.append(_plank(i, 0.134 + rng.uniform(0.0, 0.006), rng))
        _wall_post(members)
        members += [_strap(-0.11, 0.11, z) for z in WALL_STRAP_Z]
        members += [_rivet(x, z) for x in WALL_PLANK_X for z in WALL_STRAP_Z]
        members += [_batten(-0.108, 0.108, z) for z in WALL_BATTEN_Z]
        members += [_strut(-0.062), _strut(0.062)]
        return members
    if state == "splintered":
        for i in (0, 2, 5, 8):
            members.append(_plank(i, 0.134 + rng.uniform(0.0, 0.006), rng))
        # Gashed planks: split into two pieces with a raw crack between them.
        members.append(_plank(1, 0.074, rng, end1=End("jagged", 0.008)))
        members.append(_plank(1, 0.137, rng, z0=0.081, end0=End("jagged", 0.008), offset=(0.0, -0.0022, 0.0), lean=(0.003, -0.004, 0.0)))
        members.append(_plank(3, 0.104, rng, end1=End("jagged", 0.010)))
        members.append(_plank(7, 0.050, rng, end1=End("jagged", 0.008)))
        members.append(_plank(7, 0.136, rng, z0=0.057, end0=End("jagged", 0.008), offset=(0.0, -0.0028, 0.0), lean=(-0.002, -0.006, 0.0)))
        members.append(_plank(6, 0.030, rng, end1=End("jagged", 0.008)))
        _wall_post(members)
        # Torn-out plank leaning against the front face.
        members.append(Member((0.050, -0.034, 0.0), (0.057, -0.0135, 0.118), rect(WALL_PLANK_W, WALL_PLANK_D, 0.0018), "oak", End("none"), End("jagged", 0.009), hint=(1.0, 0.0, 0.0), roll=0.08, segments=2))
        members.append(_strap(-0.11, 0.11, WALL_STRAP_Z[0]))
        # Cracked upper iron band: left half intact, right half sprung and bent down.
        members.append(_strap(-0.11, -0.006, WALL_STRAP_Z[1], end1=End("jagged", 0.004)))
        members.append(_strap(0.003, 0.11, WALL_STRAP_Z[1], end0=End("jagged", 0.004), z0=WALL_STRAP_Z[1] - 0.010, y0=WALL_STRAP_Y - 0.0035))
        members += [_rivet(WALL_PLANK_X[i], WALL_STRAP_Z[0]) for i in (0, 1, 2, 3, 4, 5, 6, 7, 8)]
        members += [_rivet(WALL_PLANK_X[i], WALL_STRAP_Z[1]) for i in (0, 1, 2, 3)]
        members += [_batten(-0.108, 0.108, WALL_BATTEN_Z[0])]
        members += [_batten(-0.108, 0.020, WALL_BATTEN_Z[1], end1=End("jagged", 0.008)), _batten(0.030, 0.108, WALL_BATTEN_Z[1] - 0.004, end0=End("jagged", 0.008))]
        members += [_strut(-0.062), _strut(0.062, top_end=End("jagged", 0.008), top_z=0.07)]
        return members
    if state == "breached":
        members.append(_plank(0, 0.138, rng))
        members.append(_plank(1, 0.112, rng, end1=End("jagged", 0.010)))
        members.append(_plank(2, 0.026, rng, end1=End("jagged", 0.008)))
        members.append(_plank(7, 0.030, rng, end1=End("jagged", 0.008)))
        members.append(_plank(8, 0.136, rng))
        members += [
            _strap(-0.11, -0.056, WALL_STRAP_Z[0], end1=End("jagged", 0.004)),
            _strap(-0.11, -0.058, WALL_STRAP_Z[1], end1=End("jagged", 0.004)),
            _strap(0.085, 0.11, WALL_STRAP_Z[0], end0=End("jagged", 0.004)),
            _strap(0.086, 0.11, WALL_STRAP_Z[1], end0=End("jagged", 0.004)),
        ]
        members += [_rivet(WALL_PLANK_X[i], z) for i in (0, 1) for z in WALL_STRAP_Z]
        members += [_rivet(WALL_PLANK_X[8], z) for z in WALL_STRAP_Z]
        members += [_batten(-0.108, -0.050, WALL_BATTEN_Z[0], end1=End("jagged", 0.008)), _batten(-0.108, -0.056, WALL_BATTEN_Z[1], end1=End("jagged", 0.008))]
        members += [_batten(0.084, 0.108, WALL_BATTEN_Z[0], end0=End("jagged", 0.008))]
        members.append(_strut(-0.072))
        plank_sec = rect(WALL_PLANK_W, WALL_PLANK_D, 0.0018)
        rubble = [
            ((-0.030, -0.006, 0.0), 0.085, 0.22, End("jagged", 0.009), End("point", 0.012)),
            ((0.028, 0.010, 0.0), 0.078, -0.30, End("jagged", 0.009), End("jagged", 0.009)),
            ((0.004, -0.024, 0.0), 0.070, 0.05, End("jagged", 0.009), End("point", 0.012)),
            ((0.050, -0.018, 0.0), 0.046, 1.45, End("jagged", 0.008), End("jagged", 0.008)),
            ((-0.006, 0.026, 0.0), 0.060, 2.95, End("jagged", 0.008), End("jagged", 0.008)),
        ]
        for idx, (center, length, yaw, e0, e1) in enumerate(rubble):
            members.append(_lying(center, length, yaw, plank_sec, "oak", roll=0.08 + 0.07 * idx, end0=e0, end1=e1))
        members.append(_lying((-0.008, 0.002, 0.0135), 0.064, -0.12, plank_sec, "oak", pitch=0.10, roll=0.5, end0=End("jagged", 0.008), end1=End("jagged", 0.009)))
        # Toppled iron-capped post and a sprung strap fragment in the rubble.
        members.append(_lying((0.030, -0.040, 0.0), 0.090, 0.12, rect(0.0236, 0.0185, 0.0022), "oak", roll=0.06, end0=End("jagged", 0.010), end1=End("cap")))
        members.append(_lying((0.0755, -0.0345, 0.0), 0.0045, 0.12, rect(0.0262, 0.0210, 0.0018), "iron", roll=0.06, end0=End("cap"), end1=End("point", 0.0125)))
        members.append(_lying((-0.034, 0.020, 0.0), 0.052, 0.55, rect(0.0085, 0.0026, 0.0007), "iron", roll=1.35, end0=End("jagged", 0.004), end1=End("cap")))
        return members
    raise ValueError(state)


def debris_members(piece: str) -> list[Member]:
    if piece == "defense_corner_post":
        return [
            Member((0.0, 0.0, 0.0), (0.0, 0.0, 0.150), rect(0.026, 0.026, 0.0026), "oak", End("none"), End("none"), segments=2),
            Member((0.0, 0.0, 0.1475), (0.0, 0.0, 0.1515), rect(0.0292, 0.0292, 0.0020), "iron", End("cap"), End("point", 0.0135)),
            Member((0.0, 0.0, 0.032), (0.0, 0.0, 0.039), rect(0.0284, 0.0284, 0.0024), "iron", End("cap"), End("cap")),
            Member((0.0, 0.0, 0.112), (0.0, 0.0, 0.119), rect(0.0284, 0.0284, 0.0024), "iron", End("cap"), End("cap")),
        ]
    if piece == "defense_splinter_chip_a":
        return [Member((-0.011, 0.0, 0.0), (0.011, 0.0, 0.0), ngon(0.0024, 5, 0.2, ry=0.0014), "split", End("point", 0.004), End("jagged", 0.003), hint=(0.0, 0.0, 1.0), taper=0.6, seat=True)]
    if piece == "defense_splinter_chip_b":
        return [Member((-0.006, 0.0, 0.0), (0.006, 0.0, 0.0), rect(0.0075, 0.0038, 0.0008), "split", End("jagged", 0.0025), End("jagged", 0.0025), hint=(0.0, 0.0, 1.0), roll=0.12, seat=True)]
    if piece == "defense_splinter_chip_c":
        return [Member((-0.015, 0.0, 0.0), (0.015, 0.0, 0.0), rect(0.0110, 0.0055, 0.0012), "oak", End("jagged", 0.004), End("jagged", 0.004), hint=(0.0, 0.0, 1.0), roll=0.05, seat=True)]
    raise ValueError(piece)


@dataclass(frozen=True)
class PieceSpec:
    piece_id: str
    asset_class: str
    family: str | None
    state: str | None
    tri_limit: int


PIECES: tuple[PieceSpec, ...] = (
    *(PieceSpec(f"wooden_fence_{s}", "wooden_fence", "wooden_fence", s, FORTIFICATION_TRI_LIMIT) for s in ("intact", "splintered", "breached")),
    *(PieceSpec(f"wooden_wall_{s}", "wooden_wall", "wooden_wall", s, FORTIFICATION_TRI_LIMIT) for s in ("intact", "splintered", "breached")),
    *(PieceSpec(p, "defense_debris", None, None, DEBRIS_TRI_LIMIT) for p in ("defense_corner_post", "defense_splinter_chip_a", "defense_splinter_chip_b", "defense_splinter_chip_c")),
)


def piece_members(spec: PieceSpec) -> list[Member]:
    if spec.family == "wooden_fence":
        return fence_members(spec.state or "")
    if spec.family == "wooden_wall":
        return wall_members(spec.state or "")
    return debris_members(spec.piece_id)


def build_piece_buffers(spec: PieceSpec) -> tuple[MeshBuffer, MeshBuffer, dict[str, float]]:
    buffers: dict[str, MeshBuffer] = {}
    for detail in ("low", "high"):
        buf = MeshBuffer()
        for idx, member in enumerate(piece_members(spec)):
            build_member(buf, member, detail, f"{spec.piece_id}|{idx}")
        buffers[detail] = buf
    low, high = buffers["low"], buffers["high"]
    xs = [v.x for v in low.verts]
    ys = [v.y for v in low.verts]
    zmin = min(v.z for v in low.verts)
    if spec.family is not None:
        span = max(xs) - min(xs)
        scale_x = SEGMENT_PITCH / span
        if not 0.93 <= scale_x <= 1.07:
            raise ValueError(f"{spec.piece_id}: raw X span {span:.4f} m too far from the 0.22 m pitch")
        shift = Vector((-(max(xs) + min(xs)) * 0.5 * scale_x, 0.0, -zmin))
    else:
        scale_x = 1.0
        shift = Vector((-(max(xs) + min(xs)) * 0.5, -(max(ys) + min(ys)) * 0.5, -zmin))
    if abs(zmin) > 0.003:
        raise ValueError(f"{spec.piece_id}: raw base Z {zmin:.4f} m is not ground-seated")
    for buf in (low, high):
        transform_buffer(buf, scale_x, shift)
        assign_uvs(buf, spec.piece_id)
    return low, high, {"raw_scale_x": scale_x}


# ---------------------------------------------------------------------------
# Blender mesh objects
# ---------------------------------------------------------------------------


def make_object(buf: MeshBuffer, name: str, material: bpy.types.Material, collection: bpy.types.Collection) -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in buf.verts], [], buf.faces)
    uv_layer = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for j, li in enumerate(poly.loop_indices):
            uv_layer.data[li].uv = buf.uvs[poly.index][j]
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method="FIXED", ngon_method="BEAUTY")
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(34.0))
    me.materials.append(material)
    obj = bpy.data.objects.new(name, me)
    collection.objects.link(obj)
    return obj


def purge_collection(col: bpy.types.Collection) -> None:
    for obj in list(col.objects):
        mesh = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)
    bpy.data.collections.remove(col)


def build_atlas_material(textures_dir: Path) -> bpy.types.Material:
    mat = bpy.data.materials.new(ATLAS_MATERIAL_NAME)
    nt = mat.node_tree
    nt.nodes.clear()
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"

    def image_node(role: str, colorspace: str) -> Any:
        img = bpy.data.images.load(str(textures_dir / f"defense_trim_{role}.png"), check_existing=False)
        img.name = f"{PREFIX}{role}"
        img.colorspace_settings.name = colorspace
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.extension = "REPEAT"
        nt.links.new(uv.outputs["UV"], node.inputs["Vector"])
        return node

    base = image_node("baseColor", "sRGB")
    normal = image_node("normal", "Non-Color")
    orm = image_node("orm", "Non-Color")
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(orm.outputs["Color"], sep.inputs["Color"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.uv_map = "UVMap"
    nt.links.new(normal.outputs["Color"], nmap.inputs["Color"])
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(base.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


# ---------------------------------------------------------------------------
# Trim atlas bake
# ---------------------------------------------------------------------------


def bake_trim_atlas(textures_dir: Path) -> tuple[dict[str, np.ndarray], dict[str, Any]]:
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

    atlas = {
        "baseColor": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
        "normal": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
        "orm": np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.uint8),
    }
    report: dict[str, Any] = {}
    for band, (mat_id, row0, size) in BANDS.items():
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
        nt.nodes.remove(comb)

        base_u8 = twm.float_to_u8(twm.linear_to_srgb_np(base_lin))
        orm_u8 = twm.float_to_u8(np.clip(orm_lin, 0.0, 1.0))
        normal_u8 = twm.height_to_periodic_opengl_normal(height, spec.normal_strength)
        measured: dict[str, list[float]] = {}
        for ch, name, bounds in ((0, "ao", spec.ao_range), (1, "roughness", spec.roughness_range), (2, "metallic", spec.metallic_range)):
            lo, hi = float(orm_u8[:, :, ch].min()) / 255.0, float(orm_u8[:, :, ch].max()) / 255.0
            if not (bounds[0] <= lo and hi <= bounds[1]):
                raise ValueError(f"{mat_id}: baked {name} [{lo:.3f}, {hi:.3f}] outside {bounds}")
            measured[name] = [round(lo, 4), round(hi, 4)]
        repeats = ATLAS_SIZE // size
        for key, tile in (("baseColor", base_u8), ("normal", normal_u8), ("orm", orm_u8)):
            atlas[key][row0 : row0 + size, :, :] = np.tile(tile, (1, repeats, 1))
        report[band] = {
            "material": mat_id,
            "rows": [row0, row0 + size - 1],
            "tile_px": size,
            "tile_meters": spec.tile_size_meters,
            "texel_density_px_per_m": round(size / spec.tile_size_meters, 1),
            "measured_orm": measured,
        }
        print(f"[bake] {band:8s} {mat_id:20s} rows {row0}-{row0 + size - 1} ORM {measured}")
    bpy.data.objects.remove(plane, do_unlink=True)
    textures_dir.mkdir(parents=True, exist_ok=True)
    for key, arr in atlas.items():
        twm.write_png_rgb(textures_dir / f"defense_trim_{key}.png", arr)
    return atlas, report


# ---------------------------------------------------------------------------
# GLB writer (image-free, KHR_texture_basisu external KTX2 atlas)
# ---------------------------------------------------------------------------


def write_glb(obj: bpy.types.Object, path: Path, texture_uris: dict[str, str]) -> dict[str, Any]:
    me = obj.data
    me.calc_tangents(uvmap="UVMap")
    uv = me.uv_layers["UVMap"].data
    corner_normals = me.corner_normals
    vertex_rows: list[bytes] = []
    lookup: dict[bytes, int] = {}
    indices: list[int] = []
    for poly in me.polygons:
        if poly.loop_total != 3:
            raise ValueError(f"{obj.name}: non-triangle polygon {poly.index}")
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
    index_type, index_fmt = (5123, "H") if count < 65536 else (5125, "I")
    index_bytes = struct.pack(f"<{len(indices)}{index_fmt}", *indices)

    blob = bytearray()
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    attributes: dict[str, int] = {}
    for name, (data, kind) in streams.items():
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": 34962})
        accessor: dict[str, Any] = {"bufferView": len(views) - 1, "componentType": 5126, "count": count, "type": kind}
        if name == "POSITION":
            accessor["min"] = [min(r[i] for r in unpacked) for i in range(3)]
            accessor["max"] = [max(r[i] for r in unpacked) for i in range(3)]
        attributes[name] = len(accessors)
        accessors.append(accessor)
        blob += data
    views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(index_bytes), "target": 34963})
    accessors.append({"bufferView": len(views) - 1, "componentType": index_type, "count": len(indices), "type": "SCALAR"})
    blob += index_bytes
    while len(blob) % 4:
        blob += b"\0"

    roles = ("basecolor", "normal", "orm")
    doc = {
        "asset": {"version": "2.0", "generator": "Table War XR blender/gen_defenses.py"},
        "extensionsUsed": ["KHR_texture_basisu"],
        "extensionsRequired": ["KHR_texture_basisu"],
        "scene": 0,
        "scenes": [{"name": obj.name, "nodes": [0]}],
        "nodes": [{"name": obj.name, "mesh": 0}],
        "meshes": [{"name": obj.name, "primitives": [{"attributes": attributes, "indices": len(accessors) - 1, "material": 0, "mode": 4}]}],
        "materials": [
            {
                "name": ATLAS_MATERIAL_NAME,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicRoughnessTexture": {"index": 2},
                    "metallicFactor": 1.0,
                    "roughnessFactor": 1.0,
                },
                "normalTexture": {"index": 1},
                "occlusionTexture": {"index": 2},
            }
        ],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "textures": [{"sampler": 0, "extensions": {"KHR_texture_basisu": {"source": i}}} for i in range(3)],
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
    positions = [r[0:3] for r in unpacked]
    return {
        "triangles": len(indices) // 3,
        "vertices": count,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "bounds_min": [round(min(p[i] for p in positions), 5) for i in range(3)],
        "bounds_max": [round(max(p[i] for p in positions), 5) for i in range(3)],
    }


# ---------------------------------------------------------------------------
# Review renders
# ---------------------------------------------------------------------------


def setup_render_scene(samples: int) -> tuple[bpy.types.Scene, bpy.types.Object]:
    scene = bpy.context.scene
    world = bpy.data.worlds.new(f"{PREFIX}StudioWorld")
    scene.world = world
    wnt = world.node_tree
    wnt.nodes.clear()
    bg = wnt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.28, 0.30, 0.34, 1.0)
    bg.inputs["Strength"].default_value = 0.30
    wout = wnt.nodes.new("ShaderNodeOutputWorld")
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    col = bpy.data.collections.new(f"{PREFIX}Studio")
    scene.collection.children.link(col)
    floor_me = bpy.data.meshes.new(f"{PREFIX}StudioFloor")
    floor_me.from_pydata([(-3, -3, -0.0002), (3, -3, -0.0002), (3, 3, -0.0002), (-3, 3, -0.0002)], [], [(0, 1, 2, 3)])
    floor_mat = bpy.data.materials.new(f"{PREFIX}StudioFloorMat")
    fb = next(n for n in floor_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    fb.inputs["Base Color"].default_value = twm.srgb_hex_to_linear("#3a3d44")
    fb.inputs["Roughness"].default_value = 0.9
    floor_me.materials.append(floor_mat)
    col.objects.link(bpy.data.objects.new(f"{PREFIX}StudioFloor", floor_me))

    for name, loc, energy, size, color in (
        ("Key", (-0.9, -1.1, 1.4), 60.0, 1.0, (1.0, 0.95, 0.88)),
        ("Fill", (1.2, -0.6, 0.8), 22.0, 1.2, (0.86, 0.92, 1.0)),
        ("Rim", (0.2, 1.2, 1.0), 30.0, 1.2, (0.95, 0.91, 1.0)),
    ):
        light = bpy.data.lights.new(f"{PREFIX}{name}", type="AREA")
        light.energy = energy
        light.size = size
        light.color = color
        lobj = bpy.data.objects.new(f"{PREFIX}{name}", light)
        lobj.location = loc
        lobj.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        col.objects.link(lobj)

    cam_data = bpy.data.cameras.new(f"{PREFIX}Camera")
    cam_data.type = "ORTHO"
    cam = bpy.data.objects.new(f"{PREFIX}Camera", cam_data)
    col.objects.link(cam)
    scene.camera = cam

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = True
    scene.cycles.seed = 7
    scene.render.resolution_percentage = 100
    scene.render.use_stamp = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = -0.2
    return scene, cam


def fit_camera(cam: bpy.types.Object, fit_objects: list[bpy.types.Object], res: tuple[int, int], margin: float = 1.12) -> None:
    """Aim the fixed oblique ortho camera at the projected bounds of every fit object."""
    bpy.context.view_layer.update()
    direction = Vector((-0.42, -1.0, 0.62)).normalized()
    rot = (-direction).to_track_quat("-Z", "Y")
    right, up = rot @ Vector((1.0, 0.0, 0.0)), rot @ Vector((0.0, 1.0, 0.0))
    corners = [o.matrix_world @ Vector(c) for o in fit_objects for c in o.bound_box]
    rs, us = [c.dot(right) for c in corners], [c.dot(up) for c in corners]
    centroid = sum(corners, Vector()) / len(corners)
    center = centroid + right * ((max(rs) + min(rs)) * 0.5 - centroid.dot(right)) + up * ((max(us) + min(us)) * 0.5 - centroid.dot(up))
    aspect = res[0] / res[1]
    span_w, span_h = max(rs) - min(rs), max(us) - min(us)
    cam.location = center + direction * 2.0
    cam.rotation_euler = rot.to_euler()
    cam.data.sensor_fit = "AUTO"
    cam.data.ortho_scale = margin * (max(span_w, span_h * aspect) if aspect >= 1.0 else max(span_h, span_w / aspect))


def render_cell(scene: bpy.types.Scene, cam: bpy.types.Object, objects: list[bpy.types.Object], fit_objects: list[bpy.types.Object], res: tuple[int, int], scratch: Path) -> np.ndarray:
    visible = {o.name for o in objects}
    for o in scene.objects:
        if o.type == "MESH" and not o.name.startswith(f"{PREFIX}Studio"):
            o.hide_render = o.name not in visible
    fit_camera(cam, fit_objects, res)
    cam.data.clip_end = 10.0
    scene.render.resolution_x, scene.render.resolution_y = res
    out = scratch / "cell.png"
    scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(str(out), check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    rgb = twm.float_to_u8(buf.reshape((h, w, 4))[::-1, :, :3])
    if float(rgb.mean()) < 8.0:
        raise ValueError("render came back black")
    return rgb


def compose_sheet(title: str, rows: list[tuple[str, list[tuple[str, np.ndarray]]]]) -> np.ndarray:
    cell_h, cell_w = rows[0][1][0][1].shape[:2]
    label_w, title_h, caption_h, pad = 150, 56, 30, 10
    cols = max(len(cells) for _, cells in rows)
    width = label_w + cols * (cell_w + pad) + pad
    height = title_h + len(rows) * (cell_h + caption_h + pad) + pad
    canvas = np.full((height, width, 3), (20, 22, 27), dtype=np.uint8)
    twm.draw_text(canvas, title, 18, 18, (242, 230, 200), scale=3)
    for r, (row_label, cells) in enumerate(rows):
        y0 = title_h + r * (cell_h + caption_h + pad)
        twm.draw_text(canvas, row_label, 16, y0 + cell_h // 2, (206, 214, 226), scale=3)
        for c, (caption, img) in enumerate(cells):
            x0 = label_w + c * (cell_w + pad)
            canvas[y0 : y0 + img.shape[0], x0 : x0 + img.shape[1]] = img
            twm.draw_text(canvas, caption, x0 + 6, y0 + cell_h + 8, (206, 214, 226), scale=2)
    return canvas


def render_reviews(objects: dict[str, dict[str, bpy.types.Object]], stats: dict[str, dict[str, Any]], renders_dir: Path, samples: int) -> dict[str, Any]:
    scene, cam = setup_render_scene(samples)
    renders_dir.mkdir(parents=True, exist_ok=True)
    out: dict[str, Any] = {}
    with tempfile.TemporaryDirectory(prefix="tw-defenses-") as tmp:
        scratch = Path(tmp)
        for family, height, title in (
            ("wooden_fence", 0.11, "WOODEN FENCE - HIGH VS LOW (SAME CAMERA, 0.22 M PITCH)"),
            ("wooden_wall", 0.16, "WOODEN WALL - HIGH VS LOW (SAME CAMERA, 0.22 M PITCH)"),
        ):
            rows = []
            for detail in ("high", "low"):
                cells = []
                for state in ("intact", "splintered", "breached"):
                    pid = f"{family}_{state}"
                    family_objs = [objects[f"{family}_{st}"][d] for st in ("intact", "splintered", "breached") for d in ("high", "low")]
                    img = render_cell(scene, cam, [objects[pid][detail]], family_objs, (640, 440), scratch)
                    tris = stats[pid][f"{detail}_triangles"]
                    cells.append((f"{state} {tris} tris", img))
                rows.append((detail, cells))
            sheet = compose_sheet(title, rows)
            path = renders_dir / f"{family}_high_vs_low.png"
            out[path.name] = twm.write_png_rgb(path, sheet)
        rows = []
        for detail in ("high", "low"):
            cells = []
            for spec in PIECES:
                if spec.family is not None:
                    continue
                obj = objects[spec.piece_id][detail]
                pair = [objects[spec.piece_id]["high"], objects[spec.piece_id]["low"]]
                img = render_cell(scene, cam, [obj], pair, (440, 440), scratch)
                cells.append((f"{spec.piece_id.removeprefix('defense_')} {stats[spec.piece_id][f'{detail}_triangles']}", img))
            rows.append((detail, cells))
        sheet = compose_sheet("DEFENSE DEBRIS - CORNER POST AND SPLINTER CHIPS (EACH FRAMED TO FIT)", rows)
        path = renders_dir / "defense_debris_high_vs_low.png"
        out[path.name] = twm.write_png_rgb(path, sheet)

        # 3-state progression: the three states snapped edge-to-edge at the 0.22 m pitch, corner posts at both ends.
        rows = []
        for family in ("wooden_fence", "wooden_wall"):
            temp: list[bpy.types.Object] = []
            for i, state in enumerate(("intact", "splintered", "breached")):
                src = objects[f"{family}_{state}"]["low"]
                dup = src.copy()
                dup.location = ((i - 1) * SEGMENT_PITCH, 0.0, 0.0)
                scene.collection.objects.link(dup)
                temp.append(dup)
            for x in (-1.5 * SEGMENT_PITCH, 1.5 * SEGMENT_PITCH):
                dup = objects["defense_corner_post"]["low"].copy()
                dup.location = (x, 0.0, 0.0)
                scene.collection.objects.link(dup)
                temp.append(dup)
            img = render_cell(scene, cam, temp, temp, (1500, 560), scratch)
            rows.append((family.removeprefix("wooden_"), [("intact | splintered | breached  (low lod0, snapped run)", img)]))
            for dup in temp:
                bpy.data.objects.remove(dup, do_unlink=True)
        sheet = compose_sheet("3-STATE PROGRESSION STRIP - 0.22 M SNAP PITCH", rows)
        path = renders_dir / "three_state_progression.png"
        out[path.name] = twm.write_png_rgb(path, sheet)
    return {name: {"file": f"renders/{name}", "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in out.items()}


def atlas_sheet(atlas: dict[str, np.ndarray], path: Path) -> bytes:
    size = 512
    title_h, pad = 56, 12
    canvas = np.full((title_h + size + 40, 3 * size + 4 * pad, 3), (20, 22, 27), dtype=np.uint8)
    twm.draw_text(canvas, "DEFENSE TRIM ATLAS 1024 - OAK | SPLIT ASH | FORGED IRON | LEATHER", 18, 18, (242, 230, 200), scale=3)
    for i, key in enumerate(("baseColor", "normal", "orm")):
        x0 = pad + i * (size + pad)
        canvas[title_h : title_h + size, x0 : x0 + size] = atlas[key].reshape(size, 2, size, 2, 3).mean(axis=(1, 3)).round().astype(np.uint8)
        twm.draw_text(canvas, key, x0 + 4, title_h + size + 12, (206, 214, 226), scale=2)
    return twm.write_png_rgb(path, canvas)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def parse_args(argv: list[str]) -> argparse.Namespace:
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(description="Generate Table War XR modular defenses (P3-T5).")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--samples", type=int, default=64, help="Cycles samples for review renders.")
    parser.add_argument("--skip-renders", action="store_true")
    parser.add_argument("--skip-ktx2", action="store_true")
    return parser.parse_args(argv)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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

    atlas, bake_report = bake_trim_atlas(textures_dir)
    ktx_records: dict[str, dict[str, Any]] = {}
    ktx_version = "skipped"
    if not args.skip_ktx2:
        sys.path.insert(0, str(twm.SCRIPTS_ASSETS_DIR))
        from encode_ktx2 import encode_ktx2  # type: ignore[import-not-found]
        from ktx2 import VERSION as ktx_version  # type: ignore[import-not-found]

        for key, role in (("baseColor", "basecolor"), ("normal", "normal"), ("orm", "orm")):
            info = encode_ktx2(textures_dir / f"defense_trim_{key}.png", textures_dir / f"defense_trim_{key}.ktx2", role=role)
            ktx_records[role] = {"file": f"textures/defense_trim_{key}.ktx2", **{k: info[k] for k in ("width", "height", "bytes", "sha256", "color_space")}}
            print(f"[ktx2] {role:9s} {info['width']}x{info['height']} {info['bytes']} bytes {info['sha256'][:16]}")

    material = build_atlas_material(textures_dir)
    low_col = bpy.data.collections.new(f"{PREFIX}Low_LOD0")
    high_col = bpy.data.collections.new(f"{PREFIX}High")
    scene.collection.children.link(low_col)
    scene.collection.children.link(high_col)

    objects: dict[str, dict[str, bpy.types.Object]] = {}
    buffers: dict[str, tuple[MeshBuffer, MeshBuffer]] = {}
    stats: dict[str, dict[str, Any]] = {}
    texture_uris = {"basecolor": "../textures/defense_trim_baseColor.ktx2", "normal": "../textures/defense_trim_normal.ktx2", "orm": "../textures/defense_trim_orm.ktx2"}
    for spec in PIECES:
        low_buf, high_buf, meta = build_piece_buffers(spec)
        buffers[spec.piece_id] = (low_buf, high_buf)
        low = make_object(low_buf, spec.piece_id, material, low_col)
        high = make_object(high_buf, f"{spec.piece_id}_high", material, high_col)
        objects[spec.piece_id] = {"low": low, "high": high}
        glb_info = write_glb(low, glb_dir / f"{spec.piece_id}.glb", texture_uris)
        pitch = glb_info["bounds_max"][0] - glb_info["bounds_min"][0]
        if glb_info["triangles"] > spec.tri_limit:
            raise ValueError(f"{spec.piece_id}: {glb_info['triangles']} tris over {spec.tri_limit}")
        if spec.family is not None and abs(pitch - SEGMENT_PITCH) > 0.0005:
            raise ValueError(f"{spec.piece_id}: exported pitch {pitch:.5f} m")
        if abs(glb_info["bounds_min"][1]) > 1e-4:
            raise ValueError(f"{spec.piece_id}: exported base Y {glb_info['bounds_min'][1]:.5f} m")
        stats[spec.piece_id] = {
            "asset_class": spec.asset_class,
            "low_triangles": glb_info["triangles"],
            "low_vertices": glb_info["vertices"],
            "high_triangles": sum(len(p.vertices) - 2 for p in high.data.polygons),
            "pitch_x_m": round(pitch, 5),
            "base_y_m": glb_info["bounds_min"][1],
            "bounds_min_m": glb_info["bounds_min"],
            "bounds_max_m": glb_info["bounds_max"],
            "raw_x_normalization": round(meta["raw_scale_x"], 5),
            "glb": {"file": f"glb/{spec.piece_id}.glb", "bytes": glb_info["bytes"], "sha256": glb_info["sha256"]},
        }
        print(
            f"[piece] {spec.piece_id:26s} low {glb_info['triangles']:5d} tris  high {stats[spec.piece_id]['high_triangles']:6d} tris  "
            f"X {pitch:.4f} m  minY {glb_info['bounds_min'][1]:+.4f} m  scaleX {meta['raw_scale_x']:.4f}"
        )

    render_records: dict[str, Any] = {}
    renders_dir.mkdir(parents=True, exist_ok=True)
    atlas_bytes = atlas_sheet(atlas, renders_dir / "defense_trim_atlas.png")
    render_records["defense_trim_atlas.png"] = {"file": "renders/defense_trim_atlas.png", "bytes": len(atlas_bytes), "sha256": hashlib.sha256(atlas_bytes).hexdigest()}
    if not args.skip_renders:
        render_records.update(render_reviews(objects, stats, renders_dir, args.samples))

    # Unlinked datablocks are still written by save_as_mainfile, so each .blend is saved after the other
    # detail set is deleted outright; the deleted set is rebuilt from its deterministic buffers.
    blend_dir.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    purge_collection(high_col)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_dir / "defenses_low.blend"), copy=True, compress=True, relative_remap=True)
    purge_collection(low_col)
    high_col = bpy.data.collections.new(f"{PREFIX}High")
    scene.collection.children.link(high_col)
    for spec in PIECES:
        objects[spec.piece_id]["high"] = make_object(buffers[spec.piece_id][1], f"{spec.piece_id}_high", material, high_col)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_dir / "defenses_high.blend"), copy=True, compress=True, relative_remap=True)

    material_textures = {ATLAS_MATERIAL_NAME: {role: rec["file"] for role, rec in ktx_records.items()}}
    textures_manifest: list[dict[str, Any]] = []
    for role, key, tol in (("basecolor", "baseColor", 16), ("normal", "normal", 16), ("orm", "orm", 14)):
        if role not in ktx_records:
            continue
        entry: dict[str, Any] = {
            "file": ktx_records[role]["file"],
            "role": role,
            "width": ATLAS_SIZE,
            "height": ATLAS_SIZE,
            "sha256": ktx_records[role]["sha256"],
            "samples": twm.sample_reference_points(atlas[key], tolerance=tol),
        }
        if role == "orm":
            specs = [twm.MATERIAL_SPECS[m] for m, _, _ in BANDS.values()]
            entry["orm_ranges"] = {
                "ao": [min(s.ao_range[0] for s in specs), max(s.ao_range[1] for s in specs)],
                "roughness": [min(s.roughness_range[0] for s in specs), max(s.roughness_range[1] for s in specs)],
                "metallic": [min(s.metallic_range[0] for s in specs), max(s.metallic_range[1] for s in specs)],
            }
        textures_manifest.append(entry)
    models_manifest: list[dict[str, Any]] = []
    for spec in PIECES:
        record: dict[str, Any] = {"id": spec.piece_id, "asset_class": spec.asset_class}
        if spec.family is not None:
            record["fortification_family"] = spec.family
            record["damage_state"] = spec.state
        record.update(
            {
                "lod": 0,
                "file": stats[spec.piece_id]["glb"]["file"],
                "sha256": stats[spec.piece_id]["glb"]["sha256"],
                "limits": {"triangles": spec.tri_limit, "materials": 1, "bones": 0, "sockets": 0, "texture_size": ATLAS_SIZE},
                "material_textures": material_textures,
            }
        )
        models_manifest.append(record)

    json_files: list[Path] = []
    if ktx_records:
        manifest_path = out_dir / "manifest.json"
        manifest_path.write_text(json.dumps({"version": 1, "models": models_manifest, "textures": textures_manifest}, indent=2) + "\n", encoding="utf-8")
        json_files.append(manifest_path)

    provenance = {
        "schemaVersion": 1,
        "card": "P3-T5",
        "generator": {"file": "blender/gen_defenses.py", "sha256": sha256_file(Path(__file__).resolve())},
        "materialLibrary": {"file": "blender/materials.py", "sha256": sha256_file(Path(twm.__file__).resolve())},
        "blenderVersion": bpy.app.version_string,
        "bakeBackend": "CYCLES_CPU_EMIT (1 sample, periodic P3-T3a node groups)",
        "renderBackend": f"CYCLES_CPU {args.samples} samples, OIDN denoise, AgX",
        "ktxVersion": ktx_version,
        "coordinateFrame": "glTF +Y up, X = 0.22 m segment run axis, +Z = outward front (iron straps); rear bracing on -Z",
        "atlas": {"size": ATLAS_SIZE, "material": ATLAS_MATERIAL_NAME, "bands": bake_report, "ktx2": ktx_records},
        "pieces": stats,
        "blendSources": {
            name: {"file": f"blend/{name}", "bytes": (blend_dir / name).stat().st_size, "sha256": sha256_file(blend_dir / name)}
            for name in ("defenses_high.blend", "defenses_low.blend")
        },
        "renders": render_records,
        "texturePngs": {
            key: {"file": f"textures/defense_trim_{key}.png", "sha256": sha256_file(textures_dir / f"defense_trim_{key}.png")}
            for key in ("baseColor", "normal", "orm")
        },
    }
    provenance_path = out_dir / "provenance.json"
    provenance_path.write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    json_files.append(provenance_path)

    biome = REPO_ROOT / "node_modules" / ".bin" / "biome"
    if biome.exists() and out_dir.is_relative_to(REPO_ROOT):
        subprocess.run([str(biome), "format", "--write", *map(str, json_files)], cwd=REPO_ROOT, check=True)
    print(f"[done] {len(PIECES)} defense pieces written to {out_dir}")


if __name__ == "__main__":
    main()
