"""Deterministic Blender 5.2.2 LTS generator for the Table War XR Skeleton Sapper (P3-T7a).

A 0.15 m aged-ivory skeleton with a grinning skull, glowing amber eye sockets, open ribcage,
tattered rust-red hood, cape and scarf, hugging a sputtering iron-banded oak powder keg. The keg
is a separate unskinned `keg` mesh under the `kegSocket` empty (a direct child of the `torso`
joint), so the runtime can reparent it on grab or throw.

Shares the dismemberment kit in `blender/gen_goblin.py`: six rigid bones, six watertight limb
sub-meshes, five hidden torso stumps, six in-place NLA clips and one baked 1024 px KTX2 set.
Severed seams use dry cracked-ivory bone-shatter caps with an amber ember glow (zero blood).

Headless invocation (never attach to a live Blender session):

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python-exit-code 1 --python blender/gen_sapper.py -- [--skip-renders]
"""

from __future__ import annotations

import math
import sys
from collections.abc import Callable
from pathlib import Path

from mathutils import Vector

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

from gen_goblin import (  # noqa: E402
    ENEMY_CLIP_NOTES,
    TAU,
    ClipSpec,
    EnemyPart,
    EnemySpec,
    P,
    Pose,
    Vec3,
    bump,
    cap_disc,
    disc_rune,
    ellipsoid,
    front_rune,
    noise3,
    run,
    smooth_keys,
    solid_rune,
    tube,
)
from gen_weapons import MatRecipe, PartBuilder, lathe, slab  # noqa: E402

SH = 0.15


def sv(x: float, y: float, z: float) -> Vec3:
    return (x * SH, y * SH, z * SH)


def r2(a: float, b: float | None = None) -> tuple[float, float]:
    return (a * SH, (a if b is None else b) * SH)


NECK = sv(0.0, 0.785, 0.0)
SHOULDER = {s: sv(s * 0.12, 0.735, 0.0) for s in (1.0, -1.0)}
HIP = {s: sv(s * 0.075, 0.43, 0.005) for s in (1.0, -1.0)}
LEG_AXIS = {s: (-0.242535625 * s, 0.9701425, 0.0) for s in (1.0, -1.0)}
KEG_CENTER = sv(0.0, 0.56, 0.175)
KEG_R = 0.068 * SH
KEG_HALF = 0.085 * SH


def _bone_detail(th: float, p: Vector, r: float) -> float:
    return 1.0 + 0.03 * noise3(p, 1500.0, 5.0)


# ---------------------------------------------------------------------------
# Torso zone: spine, ribcage, sternum, clavicles, pelvis, scarf, cape
# ---------------------------------------------------------------------------


def _spine_detail(th: float, p: Vector, r: float) -> float:
    y = p.y / SH
    return 1.0 + 0.28 * max(0.0, math.cos(y * TAU / 0.045)) ** 3 + 0.02 * noise3(p, 1500.0, 6.0)


def sapper_spine(g: PartBuilder) -> None:
    tube(
        g,
        [sv(0.0, 0.45, -0.02), sv(0.0, 0.56, -0.035), sv(0.0, 0.67, -0.03), sv(0.0, 0.79, 0.0)],
        [r2(0.024), r2(0.026), r2(0.026), r2(0.022)],
        seg=(6, 20),
        up=(0.0, 0.0, 1.0),
        radial=_spine_detail,
    )


RIB_LEVELS = ((0.705, 0.095), (0.65, 0.112), (0.595, 0.11), (0.54, 0.095))


def _rib_path(s: float, y: float, w: float) -> list[Vec3]:
    pts = []
    for k in range(7):
        a = math.radians(10.0 + 150.0 * k / 6)
        pts.append(sv(s * w * math.sin(a), y - 0.035 * (k / 6) ** 1.5, 0.025 - 0.06 * math.cos(a)))
    return pts


def sapper_ribs(g: PartBuilder) -> None:
    for y, w in RIB_LEVELS:
        for s in (1.0, -1.0):
            tube(g, _rib_path(s, y, w), [r2(0.013, 0.017)] * 7, seg=(3, 14), up=(0.0, 1.0, 0.0), radial=_bone_detail, sub=3)


def sapper_sternum(g: PartBuilder) -> None:
    tube(g, [sv(0.0, 0.72, 0.075), sv(0.0, 0.63, 0.088), sv(0.0, 0.53, 0.082)], [r2(0.02, 0.012), r2(0.022, 0.012), r2(0.016, 0.01)], seg=(6, 16), up=(0.0, 0.0, 1.0))


def sapper_clavicles(g: PartBuilder) -> None:
    for s in (1.0, -1.0):
        tube(g, [sv(s * 0.02, 0.73, 0.07), sv(s * 0.06, 0.745, 0.04), sv(s * 0.1, 0.738, 0.005)], [r2(0.014)] * 3, seg=(5, 14), up=(0.0, 1.0, 0.0), radial=_bone_detail)
        ellipsoid(g, sv(s * 0.098, 0.735, 0.0), (1.0, 0.0, 0.0), 0.046 * SH, 0.03 * SH, seg=(6, 22), rows=(4, 14))


def sapper_pelvis(g: PartBuilder) -> None:
    ellipsoid(g, sv(0.0, 0.475, -0.005), (1.0, 0.0, 0.0), 0.17 * SH, 0.05 * SH, squash=0.7, up=(0.0, 1.0, 0.0), seg=(8, 30), rows=(5, 18), radial=_bone_detail)
    for s in (1.0, -1.0):
        ellipsoid(g, sv(s * 0.062, 0.445, 0.004), LEG_AXIS[s], 0.05 * SH, 0.034 * SH, seg=(8, 20), rows=(5, 12))


def _scarf_detail(th: float, p: Vector, r: float) -> float:
    return 1.0 + 0.1 * math.sin(th * 3.0 + p.x * 900.0) * 0.5 + 0.03 * noise3(p, 1200.0, 7.0)


def sapper_scarf(g: PartBuilder) -> None:
    pts = []
    for k in range(10):
        a = math.radians(-160.0 + 320.0 * k / 9)
        pts.append(sv(0.065 * math.sin(a), 0.765 - 0.01 * math.cos(a), 0.005 + 0.06 * math.cos(a)))
    tube(g, pts, [r2(0.024, 0.02)] * len(pts), seg=(5, 16), up=(0.0, 1.0, 0.0), radial=_scarf_detail, sub=2)
    tail = [(x * SH, y * SH) for x, y in ((-0.028, 0.0), (0.028, 0.0), (0.03, -0.14), (0.012, -0.12), (0.0, -0.17), (-0.016, -0.125), (-0.03, -0.15))]
    slab(g, tail, sv(0.038, 0.75, 0.06), (0.94, 0.0, 0.34), (0.0, 0.97, 0.24), edge_half=0.00025, peak_half=0.0006, round_dist=0.0015, step=0.0005 if g.hi else 0.006, tile=0.1)


def _jag_hem(width: float, top: float, length: float, n: int, seed: float) -> list[tuple[float, float]]:
    pts = [(-width, top), (width, top)]
    for k in range(n + 1):
        x = width - 2 * width * k / n
        depth = length * (0.78 + (0.22 if k % 2 == 0 else 0.0) + 0.06 * math.sin(k * 2.7 + seed))
        pts.append((x * (0.92 if 0 < k < n else 1.0), -depth))
    return [(a * SH, b * SH) for a, b in pts]


def sapper_cape(g: PartBuilder) -> None:
    slab(
        g,
        _jag_hem(0.105, 0.0, 0.3, 8, 0.4),
        sv(0.0, 0.76, -0.075),
        (-1.0, 0.0, 0.0),
        (0.0, 0.97, 0.24),
        edge_half=0.0003,
        peak_half=0.0007,
        round_dist=0.0018,
        step=0.0005 if g.hi else 0.0075,
        tile=0.1,
    )


def sapper_belt(g: PartBuilder) -> None:
    r = 0.09 * SH
    h0, h1 = -0.014 * SH, 0.014 * SH
    prof = [(h0, 0.0), (h0, r), (h1, r), (h1, 0.0)] if not g.hi else [(h0, 0.0), (h0, r * 0.95), (h0 + 0.0002, r), (h1 - 0.0002, r), (h1, r * 0.95), (h1, 0.0)]
    lathe(g, sv(0.0, 0.5, -0.005), (0.0, 1.0, 0.0), prof, 30 if g.hi else 10, tile=0.1, squash=0.62)


# ---------------------------------------------------------------------------
# Head zone: skull, jaw, teeth, sockets, eyes, hood
# ---------------------------------------------------------------------------


def _skull_shape(th: float, p: Vector, r: float) -> float:
    zl = (p.z / SH - 0.06) / 0.1
    up = math.cos(th)
    side = abs(math.sin(th))
    cheek = 0.12 * side * max(0.0, -up) * bump(zl, 0.55, 0.25)
    temple = -0.06 * side * max(0.0, up) * bump(zl, 0.5, 0.25)
    return 1.0 + cheek + temple


def _skull_detail(th: float, p: Vector, r: float) -> float:
    return _skull_shape(th, p, r) * (1.0 + 0.015 * noise3(p, 1300.0, 8.0))


def sapper_skull(g: PartBuilder) -> None:
    ellipsoid(g, sv(0.0, 0.875, 0.06), (0.0, 0.0, 1.0), 0.2 * SH, 0.085 * SH, squash=1.08, seg=(14, 44), rows=(8, 24), front=0.85, radial=_skull_detail, radial_lo=_skull_shape)
    tube(g, [sv(0.0, 0.86, 0.04), sv(0.0, 0.82, 0.02), sv(0.0, 0.788, 0.0)], [r2(0.03)] * 3, seg=(6, 18), up=(0.0, 0.0, 1.0))


def sapper_jaw(g: PartBuilder) -> None:
    ellipsoid(g, sv(0.0, 0.8, 0.085), (0.0, 0.22, 1.0), 0.13 * SH, 0.042 * SH, squash=1.6, seg=(10, 30), rows=(6, 16), front=0.9)


TEETH_CENTERS = [sv(0.0, 0.822, 0.142)]


def sapper_teeth(g: PartBuilder) -> None:
    pts = []
    for k in range(7):
        a = math.radians(-62.0 + 124.0 * k / 6)
        pts.append(sv(0.075 * math.sin(a), 0.822, 0.068 + 0.075 * math.cos(a)))
    tube(g, pts, [r2(0.012, 0.024)] * len(pts), seg=(5, 16), up=(0.0, 1.0, 0.0), sub=3)


EYES = [sv(s * 0.036, 0.888, 0.136) for s in (1.0, -1.0)]


def sapper_sockets(g: PartBuilder) -> None:
    for c in EYES:
        s = 1.0 if c[0] > 0 else -1.0
        ellipsoid(g, (c[0], c[1], c[2] - 0.004 * SH), (s * 0.3, 0.0, 1.0), 0.035 * SH, 0.03 * SH, squash=0.9, seg=(6, 24), rows=(4, 14))
    ellipsoid(g, sv(0.0, 0.852, 0.148), (0.0, 0.0, 1.0), 0.02 * SH, 0.012 * SH, squash=1.2, seg=(6, 16), rows=(4, 10))


def sapper_eyes(g: PartBuilder) -> None:
    for c in EYES:
        ellipsoid(g, (c[0], c[1], c[2] + 0.012 * SH), (0.0, 0.0, 1.0), 0.03 * SH, 0.017 * SH, seg=(6, 20), rows=(4, 12))


HOOD_CENTER = sv(0.0, 0.88, 0.035)
HOOD_PROFILE: list[tuple[float, float]] = [
    # (t along +Z, radius) in H units: outer surface back->front, rim, inner surface front->back
    (-0.095, 0.0), (-0.09, 0.05), (-0.072, 0.088), (-0.045, 0.11), (0.0, 0.12), (0.04, 0.12), (0.07, 0.114),
    (0.086, 0.108), (0.092, 0.102), (0.084, 0.098), (0.04, 0.102), (0.0, 0.102), (-0.04, 0.094), (-0.065, 0.07),
    (-0.08, 0.04), (-0.085, 0.0),
]


def _hood_shape(th: float, p: Vector, r: float) -> float:
    return 1.0 + 0.16 * max(0.0, math.cos(th)) ** 4


def _hood_detail(th: float, p: Vector, r: float) -> float:
    return _hood_shape(th, p, r) * (1.0 + 0.035 * math.sin(th * 7.0 + p.z * 500.0) + 0.02 * noise3(p, 900.0, 9.0))


def sapper_hood(g: PartBuilder) -> None:
    prof = [(t * SH, r * SH) for t, r in HOOD_PROFILE]
    lathe(g, HOOD_CENTER, (0.0, 0.0, 1.0), prof, 40 if g.hi else 10, tile=0.1, squash=1.1, radial=_hood_detail if g.hi else _hood_shape)


def sapper_hood_tail(g: PartBuilder) -> None:
    slab(
        g,
        _jag_hem(0.075, 0.0, 0.14, 6, 1.9),
        sv(0.0, 0.86, -0.068),
        (-1.0, 0.0, 0.0),
        (0.0, 0.85, 0.53),
        edge_half=0.00028,
        peak_half=0.0007,
        round_dist=0.0016,
        step=0.0005 if g.hi else 0.0075,
        tile=0.1,
    )


# ---------------------------------------------------------------------------
# Limbs
# ---------------------------------------------------------------------------


def sapper_arm(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        sh, elbow, wrist = SHOULDER[s], sv(s * 0.17, 0.585, 0.035), sv(s * 0.105, 0.53, 0.155)
        mid_h = tuple((Vector(sh) + Vector(elbow)) * 0.5)
        tube(g, [sh, mid_h, elbow], [r2(0.03), r2(0.02), r2(0.025)], seg=(6, 20), up=(0.0, 0.0, 1.0), radial=_bone_detail)
        ellipsoid(g, elbow, (0.0, 0.0, 1.0), 0.05 * SH, 0.03 * SH, seg=(6, 18), rows=(4, 12))
        mid_f = tuple((Vector(elbow) + Vector(wrist)) * 0.5)
        tube(g, [elbow, mid_f, wrist], [r2(0.02), r2(0.016), r2(0.02)], seg=(6, 18), up=(0.0, 1.0, 0.0), radial=_bone_detail)
        ellipsoid(g, sv(s * 0.096, 0.52, 0.178), (s * -0.4, -0.3, 1.0), 0.06 * SH, 0.026 * SH, squash=0.6, up=(1.0, 0.0, 0.0), seg=(6, 16), rows=(4, 10))
        for k in (-1.0, 0.0, 1.0):
            base = sv(s * 0.085, 0.52 + 0.022 * k, 0.2)
            tip = sv(s * 0.064, 0.515 + 0.026 * k, 0.232)
            hook = sv(s * 0.045, 0.51 + 0.026 * k, 0.236)
            tube(g, [base, tip, hook], [r2(0.011), r2(0.009), r2(0.006)], seg=(4, 12), up=(0.0, 1.0, 0.0))

    return build


def sapper_leg(s: float) -> Callable[[PartBuilder], None]:
    def build(g: PartBuilder) -> None:
        hp = Vector(HIP[s])
        a = Vector(LEG_AXIS[s])
        knee, ankle = sv(s * 0.092, 0.25, 0.03), sv(s * 0.095, 0.075, 0.0)
        tube(g, [tuple(hp), tuple(hp - a * 0.03 * SH), tuple((hp + Vector(knee)) * 0.5), knee], [r2(0.036), r2(0.03), r2(0.022), r2(0.027)], seg=(6, 20), up=(0.0, 0.0, 1.0), radial=_bone_detail)
        ellipsoid(g, sv(s * 0.092, 0.25, 0.038), (1.0, 0.0, 0.0), 0.07 * SH, 0.03 * SH, seg=(6, 18), rows=(4, 12))
        tube(g, [knee, tuple((Vector(knee) + Vector(ankle)) * 0.5), ankle], [r2(0.022), r2(0.018), r2(0.022)], seg=(6, 18), up=(0.0, 0.0, 1.0), radial=_bone_detail)
        ellipsoid(g, sv(s * 0.095, 0.03, 0.035), (s * 0.1, 0.0, 1.0), 0.17 * SH, 0.03 * SH, squash=1.35, seg=(8, 24), rows=(5, 14), front=0.8)
        for k in (-1.0, 0.0, 1.0):
            x = s * 0.095 + k * 0.022
            tube(g, [sv(x, 0.022, 0.09), sv(x + 0.004 * k, 0.016, 0.135)], [r2(0.011), r2(0.008)], seg=(4, 12), up=(0.0, 1.0, 0.0), sub=1)

    return build


# ---------------------------------------------------------------------------
# Keg (unskinned, under kegSocket)
# ---------------------------------------------------------------------------


def keg_body(g: PartBuilder) -> None:
    n = 14 if g.hi else 6
    prof = [(-KEG_HALF, 0.0), (-KEG_HALF, KEG_R * 0.8)]
    for k in range(n + 1):
        t = -KEG_HALF + 2 * KEG_HALF * k / n
        prof.append((t, KEG_R * (0.86 + 0.14 * math.cos(math.pi * t / (2 * KEG_HALF)))))
    prof += [(KEG_HALF, KEG_R * 0.8), (KEG_HALF, 0.0)]
    staves = (lambda th, p, r: 1.0 + 0.025 * abs(math.sin(th * 6.0)) ** 0.5 - 0.0125) if g.hi else None
    lathe(g, KEG_CENTER, (0.0, 1.0, 0.0), prof, 40 if g.hi else 12, tile=0.08, up=(0.0, 0.0, 1.0), radial=staves)


def keg_bands(g: PartBuilder) -> None:
    for t in (-0.68, 0.0, 0.68):
        y = t * KEG_HALF
        r = KEG_R * (0.86 + 0.14 * math.cos(math.pi * y / (2 * KEG_HALF))) * 1.045
        h = 0.012 * SH
        if g.hi:
            prof = [(y - h, 0.0), (y - h, r * 0.9), (y - h + 0.0002, r), (y + h - 0.0002, r), (y + h, r * 0.9), (y + h, 0.0)]
        else:
            prof = [(y - h, 0.0), (y - h, r), (y + h, r), (y + h, 0.0)]
        rivets = (lambda th, p, rr: 1.0 + 0.05 * max(0.0, math.cos(th * 8.0)) ** 30) if g.hi else None
        lathe(g, KEG_CENTER, (0.0, 1.0, 0.0), prof, 48 if g.hi else 12, tile=0.08, up=(0.0, 0.0, 1.0), radial=rivets)


def keg_lid(g: PartBuilder) -> None:
    c = Vector(KEG_CENTER)
    for sign in (1.0, -1.0):
        r = KEG_R * 0.86
        y0 = sign * (KEG_HALF + 0.0002)
        y1 = sign * (KEG_HALF + 0.006 * SH)
        prof = [(min(y0, y1), 0.0), (min(y0, y1), r), (max(y0, y1), r), (max(y0, y1), 0.0)]
        lathe(g, tuple(c), (0.0, 1.0, 0.0), prof, 40 if g.hi else 12, tile=0.08, up=(0.0, 0.0, 1.0))


FUSE_TIP = sv(-0.02, 0.775, 0.205)


def keg_fuse(g: PartBuilder) -> None:
    c = Vector(KEG_CENTER)
    base = c + Vector((0.025 * SH, KEG_HALF, 0.01 * SH))
    pts = [tuple(base - Vector((0.0, 0.004, 0.0))), tuple(base + Vector((0.0, 0.03, 0.0)) * SH / 0.15 * 0.15), sv(0.015, 0.735, 0.2), FUSE_TIP]
    tube(g, pts, [r2(0.012), r2(0.011), r2(0.01), r2(0.009)], seg=(5, 14), up=(0.0, 0.0, 1.0), radial=lambda th, p, r: 1.0 + 0.12 * math.sin(p.y * 4000.0 + th))


def keg_spark(g: PartBuilder) -> None:
    tip = Vector(FUSE_TIP)
    ellipsoid(g, tuple(tip), (0.0, 1.0, 0.0), 0.034 * SH, 0.016 * SH, seg=(6, 16), rows=(4, 10))
    for k in range(5):
        a = TAU * k / 5 + 0.3
        d = Vector((math.cos(a), 0.9, math.sin(a))).normalized()
        tube(g, [tuple(tip + d * 0.008 * SH), tuple(tip + d * 0.05 * SH)], [r2(0.006), r2(0.0015)], seg=(3, 8), up=(0.0, 0.0, 1.0), sub=1)


# ---------------------------------------------------------------------------
# Caps, parts, clips, spec
# ---------------------------------------------------------------------------


def bone_cap(name: str, zone: str, center: Vec3, axis: Vec3, radius: float, *, stump: bool) -> EnemyPart:
    depth = 0.0035 if stump else 0.0028

    def build(g: PartBuilder) -> None:
        cap_disc(g, center, axis, radius, depth=depth, dome=0.0013)

    return EnemyPart(name, zone, "cap", build, rune=disc_rune(center, axis, radius, "shatter"), sharp_deg=70.0)


def seams() -> dict[str, tuple[Vec3, Vec3]]:
    return {
        "stump_neck": (NECK, (0.0, 1.0, 0.0)),
        "stump_shoulder_l": (SHOULDER[1.0], (1.0, 0.0, 0.0)),
        "stump_shoulder_r": (SHOULDER[-1.0], (-1.0, 0.0, 0.0)),
        "stump_hip_l": (HIP[1.0], (0.242535625, -0.9701425, 0.0)),
        "stump_hip_r": (HIP[-1.0], (-0.242535625, -0.9701425, 0.0)),
    }


def parts() -> list[EnemyPart]:
    out = [
        EnemyPart("spine", "torso", "bone", sapper_spine),
        EnemyPart("ribs", "torso", "bone", sapper_ribs),
        EnemyPart("sternum", "torso", "bone", sapper_sternum),
        EnemyPart("clavicles", "torso", "bone", sapper_clavicles),
        EnemyPart("pelvis", "torso", "bone", sapper_pelvis),
        EnemyPart("belt", "torso", "leather", sapper_belt, sharp_deg=40.0),
        EnemyPart("scarf", "torso", "cloth", sapper_scarf, sharp_deg=60.0),
        EnemyPart("cape", "torso", "cloth", sapper_cape, sharp_deg=60.0),
        EnemyPart("skull", "head", "bone", sapper_skull),
        EnemyPart("jaw", "head", "bone", sapper_jaw),
        EnemyPart("teeth", "head", "teeth", sapper_teeth, rune=front_rune(TEETH_CENTERS, 0.075 * SH, 0.013 * SH, "teeth")),
        EnemyPart("sockets", "head", "socket", sapper_sockets),
        EnemyPart("eyes", "head", "glow", sapper_eyes, rune=solid_rune),
        EnemyPart("hood", "head", "cloth", sapper_hood, sharp_deg=60.0),
        EnemyPart("hood_tail", "head", "cloth", sapper_hood_tail, sharp_deg=60.0),
        bone_cap("cap_head", "head", NECK, (0.0, -1.0, 0.0), 0.024 * SH, stump=False),
    ]
    for s, side in ((1.0, "l"), (-1.0, "r")):
        out += [
            EnemyPart(f"arm_{side}", f"arm_{side}", "bone", sapper_arm(s)),
            bone_cap(f"cap_arm_{side}", f"arm_{side}", SHOULDER[s], (-s, 0.0, 0.0), 0.025 * SH, stump=False),
            EnemyPart(f"leg_{side}", f"leg_{side}", "bone", sapper_leg(s)),
            bone_cap(f"cap_leg_{side}", f"leg_{side}", HIP[s], LEG_AXIS[s], 0.03 * SH, stump=False),
        ]
    radii = {"stump_neck": 0.03, "stump_shoulder_l": 0.032, "stump_shoulder_r": 0.032, "stump_hip_l": 0.036, "stump_hip_r": 0.036}
    for stump, (center, axis) in seams().items():
        out.append(bone_cap(stump, stump, center, axis, radii[stump] * SH, stump=True))
    out += [
        EnemyPart("keg_body", "keg", "oak", keg_body),
        EnemyPart("keg_bands", "keg", "iron", keg_bands, sharp_deg=40.0),
        EnemyPart("keg_lids", "keg", "oak_end", keg_lid, sharp_deg=40.0),
        EnemyPart("keg_fuse", "keg", "fuse", keg_fuse),
        EnemyPart("keg_spark", "keg", "spark", keg_spark, rune=solid_rune),
    ]
    return out


def _legs(pose: Pose, tp: float, left: float = 0.0, right: float = 0.0) -> None:
    pose["leg_l"] = P(left - tp)
    pose["leg_r"] = P(right - tp)


def idle(u: float) -> Pose:
    w = TAU * u
    tp = 4.0 + 2.0 * math.sin(w)
    pose: Pose = {
        "torso": P(tp, 4.0 * math.sin(w), 2.0 * math.sin(2 * w)),
        "head": P(-3.0 + 6.0 * math.sin(2 * w), -14.0 * math.sin(w), 8.0 * math.sin(w + 1.0)),
        "arm_l": P(3.0 * math.sin(w + 0.5), 0.0, -2.0 * math.sin(w)),
        "arm_r": P(3.0 * math.sin(w + 0.5), 0.0, 2.0 * math.sin(w)),
    }
    _legs(pose, tp)
    return pose


def run_clip(u: float) -> Pose:
    w = TAU * u
    sw = math.sin(w)
    tp = 14.0 + 3.0 * math.sin(2 * w)
    pose: Pose = {
        "torso": P(tp, 7.0 * sw, 3.0 * sw, (0.0, 0.0024 * (0.5 - 0.5 * math.cos(2 * w)), 0.0)),
        "head": P(-10.0 + 5.0 * math.sin(2 * w + 0.7), -6.0 * sw, -6.0 * sw),
        "arm_l": P(-4.0 * sw, 0.0, 3.0),
        "arm_r": P(4.0 * sw, 0.0, -3.0),
    }
    _legs(pose, tp, -36.0 * sw, 36.0 * sw)
    return pose


def climb(u: float) -> Pose:
    tp = smooth_keys(u, [(0.0, -10.0), (0.3, -4.0), (0.62, 38.0), (0.85, 28.0), (1.0, 14.0)])
    al = smooth_keys(u, [(0.0, -95.0), (0.18, -120.0), (0.48, -55.0), (0.75, -5.0), (1.0, 0.0)])
    ar = smooth_keys(u, [(0.0, -70.0), (0.25, -125.0), (0.52, -60.0), (0.8, -8.0), (1.0, 0.0)])
    pose: Pose = {
        "torso": P(tp, 0.0, 0.0, (0.0, smooth_keys(u, [(0.0, 0.0), (0.6, 0.004), (1.0, 0.0)]), 0.0)),
        "head": P(smooth_keys(u, [(0.0, -26.0), (0.5, -16.0), (1.0, -10.0)])),
        "arm_l": P(al, 0.0, smooth_keys(u, [(0.0, 18.0), (0.5, 26.0), (1.0, 0.0)])),
        "arm_r": P(ar, 0.0, smooth_keys(u, [(0.0, -18.0), (0.5, -26.0), (1.0, 0.0)])),
    }
    _legs(
        pose,
        tp,
        smooth_keys(u, [(0.0, -15.0), (0.3, -70.0), (0.55, 5.0), (0.8, -35.0), (1.0, -10.0)]),
        smooth_keys(u, [(0.0, 10.0), (0.25, 18.0), (0.5, -72.0), (0.75, 5.0), (1.0, 8.0)]),
    )
    return pose


def attack_wall(u: float) -> Pose:
    tp = smooth_keys(u, [(0.0, 6.0), (0.35, -16.0), (0.52, 38.0), (0.7, 30.0), (1.0, 6.0)])
    pose: Pose = {
        "torso": P(tp, smooth_keys(u, [(0.0, 0.0), (0.35, -8.0), (0.52, 6.0), (1.0, 0.0)]), 0.0, (0.0, 0.0, smooth_keys(u, [(0.0, 0.0), (0.35, -0.002), (0.52, 0.004), (1.0, 0.0)]))),
        "head": P(smooth_keys(u, [(0.0, -4.0), (0.35, 10.0), (0.52, -22.0), (1.0, -4.0)])),
        "arm_l": P(smooth_keys(u, [(0.0, 0.0), (0.35, -12.0), (0.52, 8.0), (1.0, 0.0)])),
        "arm_r": P(smooth_keys(u, [(0.0, 0.0), (0.35, -12.0), (0.52, 8.0), (1.0, 0.0)])),
    }
    _legs(pose, tp, smooth_keys(u, [(0.0, 0.0), (0.45, -28.0), (1.0, 0.0)]), smooth_keys(u, [(0.0, 0.0), (0.45, 18.0), (1.0, 0.0)]))
    return pose


def attack_keep(u: float) -> Pose:
    yaw = smooth_keys(u, [(0.0, 0.0), (0.3, -20.0), (0.55, 16.0), (1.0, 0.0)])
    tp = smooth_keys(u, [(0.0, 6.0), (0.3, 0.0), (0.55, 30.0), (0.75, 22.0), (1.0, 6.0)])
    pose: Pose = {
        "torso": P(tp, yaw),
        "head": P(smooth_keys(u, [(0.0, -6.0), (0.3, 12.0), (0.55, -24.0), (1.0, -6.0)]), -0.4 * yaw, smooth_keys(u, [(0.0, 0.0), (0.55, 14.0), (1.0, 0.0)])),
        "arm_l": P(smooth_keys(u, [(0.0, 0.0), (0.3, -10.0), (0.55, 6.0), (1.0, 0.0)])),
        "arm_r": P(smooth_keys(u, [(0.0, 0.0), (0.3, -10.0), (0.55, 6.0), (1.0, 0.0)])),
    }
    _legs(pose, tp, smooth_keys(u, [(0.0, 0.0), (0.5, -20.0), (1.0, 0.0)]), smooth_keys(u, [(0.0, 0.0), (0.5, 14.0), (1.0, 0.0)]))
    return pose


def flinch(u: float) -> Pose:
    k = smooth_keys(u, [(0.0, 0.0), (0.22, 1.0), (0.5, 0.7), (1.0, 0.0)])
    tp = -20.0 * k
    pose: Pose = {
        "torso": P(tp, -8.0 * k, -5.0 * k, (0.0, -0.002 * k, -0.002 * k)),
        "head": P(-30.0 * k, 14.0 * k, 12.0 * k),
        "arm_l": P(0.0, 0.0, 22.0 * k),
        "arm_r": P(0.0, 0.0, -22.0 * k),
    }
    _legs(pose, tp, -12.0 * k, 8.0 * k)
    return pose


def sapper_spec() -> EnemySpec:
    clips = [
        ClipSpec("idle", 54, True, idle, "loop; jittery skull tilt, keg hugged to the ribcage"),
        ClipSpec("run", 20, True, run_clip, ENEMY_CLIP_NOTES["run"]),
        ClipSpec("climb_edge", 24, False, climb, ENEMY_CLIP_NOTES["climb_edge"]),
        ClipSpec("attack_wall", 24, False, attack_wall, "one-shot 0.8 s; rear back and ram the hugged keg into a fence/wall segment"),
        ClipSpec("attack_keep", 24, False, attack_keep, "one-shot 0.8 s; twisting keg slam with a cackling skull tilt against the Keep"),
        ClipSpec("flinch", 12, False, flinch, "one-shot 0.4 s; recoil and skull rattle, returns to rest"),
    ]
    bones: dict[str, tuple[Vec3, Vec3, str | None]] = {
        "torso": (sv(0.0, 0.43, 0.005), NECK, None),
        "head": (NECK, sv(0.0, 0.97, 0.06), "torso"),
        "arm_l": (SHOULDER[1.0], sv(0.105, 0.53, 0.155), "torso"),
        "arm_r": (SHOULDER[-1.0], sv(-0.105, 0.53, 0.155), "torso"),
        "leg_l": (HIP[1.0], sv(0.095, 0.075, 0.0), "torso"),
        "leg_r": (HIP[-1.0], sv(-0.095, 0.075, 0.0), "torso"),
    }
    dismember: Pose = {
        "head": P(-30.0, -25.0, -12.0, (0.0, 0.1 * SH, 0.06 * SH)),
        "arm_l": P(-20.0, 0.0, 70.0, (0.13 * SH, 0.03 * SH, 0.0)),
        "arm_r": P(-30.0, 0.0, -75.0, (-0.13 * SH, 0.03 * SH, 0.0)),
        "leg_l": P(-25.0, 0.0, 35.0, (0.1 * SH, -0.02 * SH, 0.06 * SH)),
        "leg_r": P(15.0, 0.0, -40.0, (-0.1 * SH, -0.02 * SH, 0.06 * SH)),
    }
    return EnemySpec(
        asset_id="skeleton_sapper",
        title="SKELETON SAPPER",
        height=SH,
        materials={
            "bone": MatRecipe("mat_aged_bone", uv_scale=1.3, preview_hex="#d9d2be"),
            "teeth": MatRecipe("mat_aged_bone", uv_scale=1.6, mix_hex="#ece6d5", mix_fac=0.5, rune_carve="#3a2c1c", preview_hex="#ece6d5"),
            "socket": MatRecipe("mat_aged_bone", uv_scale=1.0, mix_hex="#2e2620", mix_fac=0.92, preview_hex="#2e2620"),
            "glow": MatRecipe("mat_aged_bone", uv_scale=1.0, rune_carve="#f5a524", rune_glow="#ff9f38", rune_glow_strength=1.0, preview_hex="#f59e0b"),
            "cap": MatRecipe("mat_aged_bone", uv_scale=1.2, rune_carve="#6a3a12", rune_glow="#f59e0b", rune_glow_strength=0.85, preview_hex="#d9d2be"),
            "cloth": MatRecipe("mat_cloth_banner", uv_scale=1.4, mix_hex="#9c3b24", mix_fac=0.8, preview_hex="#9c3b24"),
            "leather": MatRecipe("mat_leather_grip", uv_scale=1.4, preview_hex="#6e4327"),
            "oak": MatRecipe("mat_oak_timber", uv_scale=1.4, preview_hex="#855834"),
            "oak_end": MatRecipe("mat_oak_timber", uv_scale=1.0, mix_hex="#6e4a2c", mix_fac=0.4, preview_hex="#6e4a2c"),
            "iron": MatRecipe("mat_forged_iron", uv_scale=1.6, preview_hex="#3b404a"),
            "fuse": MatRecipe("mat_cloth_banner", uv_scale=2.0, mix_hex="#4a3a2a", mix_fac=0.85, preview_hex="#4a3a2a"),
            "spark": MatRecipe("mat_aged_bone", uv_scale=1.0, rune_carve="#ffd27a", rune_glow="#ffb347", rune_glow_strength=1.0, preview_hex="#ffd27a"),
        },
        parts=parts(),
        bones=bones,
        seams=seams(),
        clips=clips,
        sockets={"kegSocket": KEG_CENTER},
        keg_socket="kegSocket",
        cap_style="bone",
        dismember_offsets=dismember,
        notes={
            "silhouette": "grinning skull with glowing amber sockets, open ribcage, tattered rust-red hood, cape and scarf, hugged iron-banded keg",
            "keg": "unskinned `keg` node is the only child of `kegSocket` (direct child of the torso joint); reparent kegSocket's child to detach on grab or throw",
            "caps": "dry cracked-ivory bone-shatter caps with an amber ember-glow crack pattern, zero blood",
        },
    )


if __name__ == "__main__":
    run(sapper_spec(), "blender/gen_sapper.py")
