"""Table War XR - Troll Brute (P3-T7b), Blender 5.2.2 LTS headless generator.

Towering 0.26 m hunched mini-boss: slate stone-hide with sage moss shoulder patina, glowing amber
eyes, curved horns, tusked under-bite jaw, colossal forearms, tattered hide loincloth and an
iron-spiked tree-trunk club in the right fist. Everything else (metaball skin, seam split, caps,
bake, rig, clips, export, review sheets, manifest) comes from the shared enemy kit in `gen_orc.py`.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
        --python-exit-code 1 --python blender/gen_troll.py [-- --preview | --skip-renders]
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

from mathutils import Vector

BLENDER_DIR = Path(__file__).resolve().parent
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

import gen_orc as kit
import gen_weapons as wpn
from gen_orc import (
    LIMBS,
    Blob,
    EnemySpec,
    FlatRecipe,
    Pose,
    ShellCtx,
    ShellFn,
    ShellSpec,
    ball,
    band,
    cone,
    flap,
    plate,
)

TROLL_H = 0.26

TROLL_BLOBS: list[Blob] = [
    # torso: huge barrel chest and gut, hunched hump behind the neck, hips narrower than the shoulders
    Blob("ellipsoid", (0.0, 0.645, -0.012), (0.14, 0.12, 0.1)),
    Blob("ellipsoid", (0.0, 0.53, 0.03), (0.118, 0.1, 0.105)),
    Blob("ellipsoid", (0.0, 0.47, 0.0), (0.092, 0.06, 0.078)),
    Blob("ellipsoid", (0.0, 0.7, -0.06), (0.1, 0.06, 0.06), mirror=False),  # hunch hump
    Blob("capsule", (0.05, 0.71, -0.03), (0.14, 0.715, -0.015), 0.045),  # trapezius yoke (top stays under the 0.78 neck seam)
    Blob("ellipsoid", (0.0, 0.67, 0.06), (0.105, 0.055, 0.045), mirror=False),  # pectoral slab
    Blob("capsule", (0.0, 0.72, 0.0), (0.0, 0.81, 0.035), 0.064),  # short thick neck thrust forward
    # head: low, forward, heavy brow and under-bite jaw
    Blob("ellipsoid", (0.0, 0.895, 0.045), (0.074, 0.078, 0.074), mirror=False),
    Blob("ellipsoid", (0.0, 0.845, 0.08), (0.082, 0.048, 0.066), mirror=False),
    Blob("ellipsoid", (0.0, 0.93, 0.1), (0.07, 0.022, 0.03), mirror=False),
    Blob("ball", (0.0, 0.888, 0.122), 0.02, mirror=False),  # broad nose
    Blob("capsule", (0.07, 0.9, 0.01), (0.1, 0.915, -0.01), 0.01),  # small ears
    # arms (left authored, mirrored): massive deltoid, gorilla forearm, huge fist hanging to the knee
    Blob("ball", (0.185, 0.73, 0.0), 0.068),
    Blob("capsule", (0.2, 0.7, 0.0), (0.245, 0.5, 0.015), 0.054),
    Blob("ball", (0.218, 0.61, 0.036), 0.046),
    Blob("capsule", (0.245, 0.5, 0.015), (0.28, 0.3, 0.05), 0.06),
    Blob("ball", (0.27, 0.41, 0.04), 0.07),  # forearm bulk
    Blob("ellipsoid", (0.29, 0.235, 0.062), (0.06, 0.064, 0.066)),
    # legs: short, columnar, broad flat feet
    Blob("capsule", (0.1, 0.4, 0.0), (0.122, 0.225, 0.012), 0.066),
    Blob("capsule", (0.122, 0.225, 0.012), (0.126, 0.07, 0.0), 0.06),
    Blob("ellipsoid", (0.128, 0.036, 0.04), (0.064, 0.036, 0.096)),
]


def _troll_paint(part: str, c: Vector, n: Vector) -> str:
    if part == "head" and abs(c.x) < 0.05 and 0.818 < c.y < 0.84 and c.z > 0.11 and n.z > 0.3:
        return "mouth"
    shoulder = part in ("torso", "arm_l", "arm_r") and c.y > 0.66 and n.y > 0.25 and (abs(c.x) > 0.07 or c.z < -0.03)
    if shoulder and math.sin(c.x * 71.0 + 1.3) * math.sin(c.z * 63.0 + 0.4) + 0.35 * math.sin(c.y * 90.0) > -0.45:
        return "moss"
    return "skin"


def _troll_belt(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    band(g, ctx, (0.0, 0.465, 0.01), (0.0, 1.0, 0.0), 0.045, 0.006, 0.012)


def _troll_loin(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    front = [(-0.075, 0.0), (0.075, 0.0), (0.068, -0.12), (0.045, -0.15), (0.03, -0.13), (0.012, -0.2), (-0.012, -0.16), (-0.035, -0.185), (-0.06, -0.135), (-0.072, -0.14)]
    flap(g, ctx.h, front, (0.0, 0.45, 0.09), (1.0, 0.0, 0.0), (0.0, 0.97, -0.24), 0.006)
    back = [(-0.085, 0.0), (0.085, 0.0), (0.078, -0.13), (0.05, -0.17), (0.02, -0.14), (-0.01, -0.19), (-0.045, -0.15), (-0.08, -0.16)]
    flap(g, ctx.h, back, (0.0, 0.45, -0.082), (1.0, 0.0, 0.0), (0.0, 0.97, 0.24), 0.006)


def _troll_eyes(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    for s in (1.0, -1.0):
        ball(g, ctx.h, (0.03 * s, 0.9, 0.107), 0.012)


def _troll_tusks(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    for s in (1.0, -1.0):
        cone(g, ctx.h, (0.042 * s, 0.84, 0.125), (0.15 * s, 1.0, 0.25), 0.058, 0.014, bend=(0.25 * s, 0.0, -0.3))


def _troll_horns(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    for s in (1.0, -1.0):
        cone(g, ctx.h, (0.055 * s, 0.93, 0.03), (1.0 * s, 0.3, 0.0), 0.14, 0.026, seg=(6, 18), bend=(-0.35 * s, 0.45, 0.2))


def _troll_cuff(side: float) -> ShellFn:
    def build(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
        a = Vector((0.28 - 0.245, 0.3 - 0.5, 0.05 - 0.015)).normalized()
        band(g, ctx, (0.278 * side, 0.315, 0.048), (a.x * side, a.y, a.z), 0.05, 0.005, 0.014, up=(0.0, 0.0, 1.0))

    return build


def _troll_knee(side: float) -> ShellFn:
    def build(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
        plate(g, ctx, [((0, 0.2, 0), (0, 1, 0)), ((0, 0.27, 0), (0, -1, 0)), ((0, 0, 0.035), (0, 0, 1)), ((0.07 * side, 0, 0), (side, 0, 0)), ((0.18 * side, 0, 0), (-side, 0, 0))], 0.004, 0.012, lo_faces=16)

    return build


CLUB_BASE = (-0.296, 0.235, -0.06)  # right fist (units of H); the club leans forward and up out of it
CLUB_AXIS = Vector((0.0, 0.5, 0.866))


def _club_point(t: float) -> tuple[float, float, float]:
    return tuple(Vector(CLUB_BASE) + CLUB_AXIS * t)


def _troll_club_wood(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    h = ctx.h
    r0, r1, length = 0.024, 0.062, 0.46
    prof = [
        (0.0, 0.0),
        (0.0, r0 * 0.9 * h),
        (0.02 * h, r0 * h),
        (0.16 * h, r0 * 1.05 * h),
        (0.24 * h, r0 * 1.45 * h),
        (0.36 * h, r1 * 0.9 * h),
        (length * h, r1 * h),
        (length * h + r1 * 0.45 * h, r1 * 0.7 * h),
        (length * h + r1 * 0.6 * h, 0.0),
    ]

    def gnarl(theta: float, p: Vector, r: float) -> float:
        return 1.0 + 0.07 * math.sin(theta * 5.0 + p.length * 900.0) * math.sin(theta * 3.0 + p.length * 400.0)

    origin = tuple(Vector(CLUB_BASE) * h)
    wpn.lathe(g, origin, tuple(CLUB_AXIS), prof, wpn._hi(g, 8, 24), tile=0.1 * h, up=(1.0, 0.0, 0.0), radial=gnarl if ctx.hi else None)


def _troll_club_iron(g: wpn.PartBuilder, ctx: ShellCtx) -> None:
    h = ctx.h
    for t, r in ((0.27, 0.042), (0.47, 0.066)):
        prof = [(0.0, 0.0), (0.0, r * h), (0.024 * h, r * h), (0.024 * h, 0.0)]
        wpn.lathe(g, tuple(Vector(_club_point(t - 0.012)) * h), tuple(CLUB_AXIS), prof, wpn._hi(g, 8, 24), tile=0.06 * h, up=(1.0, 0.0, 0.0))
    side = Vector((1.0, 0.0, 0.0))
    up = CLUB_AXIS.cross(side).normalized()
    for k in range(7):
        a = 2.0 * math.pi * k / 7.0 + 0.3
        t = 0.34 + 0.06 * (k % 3)
        d = side * math.cos(a) + up * math.sin(a)
        base = Vector(_club_point(t)) + d * 0.052
        cone(g, h, tuple(base), tuple(d + CLUB_AXIS * 0.15), 0.05, 0.014)
    cone(g, h, _club_point(0.5), tuple(CLUB_AXIS), 0.045, 0.016)


TROLL = EnemySpec(
    asset_id="troll_brute",
    title="TROLL BRUTE",
    height=TROLL_H,
    tri_budget=9500,
    materials={
        "skin": wpn.MatRecipe("mat_skin_troll", uv_scale=1.0),
        "moss": wpn.MatRecipe("mat_skin_troll", uv_scale=1.0, mix_hex="#586d46", mix_fac=0.72),
        "hide": wpn.MatRecipe("mat_leather_grip", uv_scale=1.0, mix_hex="#4a4038", mix_fac=0.45),
        "leather": wpn.MatRecipe("mat_leather_grip", uv_scale=1.0),
        "oak": wpn.MatRecipe("mat_oak_timber", uv_scale=1.0),
        "iron": wpn.MatRecipe("mat_forged_iron", uv_scale=1.0),
        "gore": wpn.MatRecipe("mat_gore_stump", uv_scale=1.0),
        "bone": wpn.MatRecipe("mat_aged_bone", uv_scale=1.0),
        "eye": FlatRecipe("#f59e0b", 0.95, 0.3, 0.0, emissive_hex="#f59e0b"),
        "mouth": FlatRecipe("#3a1216", 0.6, 0.62, 0.0),
    },
    orm_ranges={"eye": ((0.85, 1.0), (0.25, 0.35), (0.0, 0.02)), "mouth": ((0.4, 1.0), (0.55, 0.7), (0.0, 0.02))},
    blobs=TROLL_BLOBS,
    paint=_troll_paint,
    shells=[
        ShellSpec("belt", "torso", "leather", _troll_belt),
        ShellSpec("loincloth", "torso", "hide", _troll_loin),
        ShellSpec("eyes", "head", "eye", _troll_eyes),
        ShellSpec("tusks", "head", "bone", _troll_tusks),
        ShellSpec("horns", "head", "bone", _troll_horns),
        ShellSpec("cuff_l", "arm_l", "iron", _troll_cuff(1.0)),
        ShellSpec("cuff_r", "arm_r", "iron", _troll_cuff(-1.0)),
        ShellSpec("knee_l", "leg_l", "hide", _troll_knee(1.0)),
        ShellSpec("knee_r", "leg_r", "hide", _troll_knee(-1.0)),
        ShellSpec("club", "arm_r", "oak", _troll_club_wood),
        ShellSpec("club_iron", "arm_r", "iron", _troll_club_iron),
    ],
    seeds={
        "torso": (0.0, 0.6, 0.13),
        "head": (0.0, 0.96, 0.09),
        "arm_l": (0.3, 0.2, 0.08),
        "arm_r": (-0.3, 0.2, 0.08),
        "leg_l": (0.128, 0.03, 0.13),
        "leg_r": (-0.128, 0.03, 0.13),
    },
    gates={"head": 0.1, "arm_l": 0.11, "arm_r": 0.11, "leg_l": 0.1, "leg_r": 0.1},
    skin_tris=6000,
    stump_bone={limb: True for limb in LIMBS},
    notes={
        "weapon": "iron-spiked tree-trunk club is part of mesh_arm_r (drops with a severed right arm)",
        "moss": "sage moss (#586d46) is a painted region of the stone-hide skin on the shoulders and hump",
    },
)


def _troll_clips() -> dict[str, tuple[float, list[tuple[float, Pose]]]]:
    hunch: Pose = {"torso": (0.12, 0.0, 0.0), "head": (-0.1, 0.0, 0.0), "arm_l": (-0.05, 0.0, 0.08), "arm_r": (-0.15, 0.0, -0.08)}
    return {
        "idle": (
            2.4,
            [
                (0.0, hunch),
                (0.5, {"root": (0.0, -0.01, 0.0), "torso": (0.17, 0.04, 0.0), "head": (-0.16, 0.12, 0.0), "arm_l": (-0.1, 0.0, 0.12), "arm_r": (-0.22, 0.0, -0.12)}),
                (1.0, hunch),
            ],
        ),
        "run": (
            0.8,
            [
                (0.0, {"root": (0.0, -0.012, 0.0), "torso": (0.3, 0.08, 0.0), "head": (-0.2, 0.0, 0.0), "leg_l": (-0.55, 0.0, 0.0), "leg_r": (0.45, 0.0, 0.0), "arm_l": (0.45, 0.0, 0.15), "arm_r": (-0.55, 0.0, -0.15)}),
                (0.25, {"root": (0.0, 0.015, 0.0), "torso": (0.3, 0.0, 0.0), "head": (-0.2, 0.0, 0.0), "leg_l": (-0.05, 0.0, 0.0), "leg_r": (-0.05, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.15), "arm_r": (-0.2, 0.0, -0.15)}),
                (0.5, {"root": (0.0, -0.012, 0.0), "torso": (0.3, -0.08, 0.0), "head": (-0.2, 0.0, 0.0), "leg_l": (0.45, 0.0, 0.0), "leg_r": (-0.55, 0.0, 0.0), "arm_l": (-0.45, 0.0, 0.15), "arm_r": (0.15, 0.0, -0.15)}),
                (0.75, {"root": (0.0, 0.015, 0.0), "torso": (0.3, 0.0, 0.0), "head": (-0.2, 0.0, 0.0), "leg_l": (-0.05, 0.0, 0.0), "leg_r": (-0.05, 0.0, 0.0), "arm_l": (0.0, 0.0, 0.15), "arm_r": (-0.2, 0.0, -0.15)}),
                (1.0, {"root": (0.0, -0.012, 0.0), "torso": (0.3, 0.08, 0.0), "head": (-0.2, 0.0, 0.0), "leg_l": (-0.55, 0.0, 0.0), "leg_r": (0.45, 0.0, 0.0), "arm_l": (0.45, 0.0, 0.15), "arm_r": (-0.55, 0.0, -0.15)}),
            ],
        ),
        "climb_edge": (
            0.8,
            [
                (0.0, {"torso": (0.4, 0.0, 0.0), "head": (-0.4, 0.0, 0.0), "arm_l": (-2.6, 0.0, 0.2), "arm_r": (-2.6, 0.0, -0.2), "leg_l": (0.15, 0.0, 0.0), "leg_r": (0.3, 0.0, 0.0)}),
                (0.3, {"torso": (0.5, 0.0, 0.0), "head": (-0.35, 0.0, 0.0), "arm_l": (-1.85, 0.0, 0.25), "arm_r": (-1.95, 0.0, -0.25), "leg_l": (-0.9, 0.0, 0.0), "leg_r": (0.2, 0.0, 0.0)}),
                (0.55, {"torso": (0.65, 0.0, 0.0), "head": (-0.4, 0.0, 0.0), "arm_l": (-0.7, 0.0, 0.3), "arm_r": (-0.8, 0.0, -0.3), "leg_l": (-0.4, 0.0, 0.0), "leg_r": (-1.1, 0.0, 0.0)}),
                (0.8, {"torso": (0.35, 0.0, 0.0), "head": (-0.2, 0.0, 0.0), "arm_l": (-0.25, 0.0, 0.15), "arm_r": (-0.35, 0.0, -0.15), "leg_l": (0.1, 0.0, 0.0), "leg_r": (-0.45, 0.0, 0.0)}),
                (1.0, hunch),
            ],
        ),
        "attack_wall": (
            1.2,
            [
                (0.0, hunch),
                (0.35, {"root": (0.0, 0.012, 0.0), "torso": (-0.2, -0.25, 0.0), "head": (0.05, 0.15, 0.0), "arm_r": (-2.9, 0.0, -0.15), "arm_l": (-2.4, 0.0, 0.35), "leg_l": (-0.25, 0.0, 0.0), "leg_r": (0.2, 0.0, 0.0)}),
                (0.52, {"root": (0.0, -0.035, 0.0), "torso": (0.55, 0.15, 0.0), "head": (-0.3, -0.05, 0.0), "arm_r": (-0.75, 0.0, 0.05), "arm_l": (-0.7, 0.0, -0.05), "leg_l": (-0.4, 0.0, 0.0), "leg_r": (0.35, 0.0, 0.0)}),
                (0.7, {"root": (0.0, -0.03, 0.0), "torso": (0.5, 0.12, 0.0), "head": (-0.25, -0.05, 0.0), "arm_r": (-0.65, 0.0, 0.05), "arm_l": (-0.55, 0.0, -0.05), "leg_l": (-0.35, 0.0, 0.0), "leg_r": (0.3, 0.0, 0.0)}),
                (1.0, hunch),
            ],
        ),
        "attack_keep": (
            1.3,
            [
                (0.0, hunch),
                (0.32, {"torso": (0.1, -0.7, 0.0), "arm_r": (-0.7, -0.4, -1.4), "arm_l": (-0.5, 0.0, 0.4), "head": (-0.05, 0.4, 0.0), "leg_l": (-0.2, 0.0, 0.0)}),
                (0.52, {"root": (0.0, -0.02, 0.0), "torso": (0.3, 0.6, 0.0), "arm_r": (-1.5, 0.3, -0.85), "arm_l": (0.3, 0.0, 0.3), "head": (-0.1, -0.35, 0.0), "leg_l": (-0.3, 0.0, 0.0), "leg_r": (0.2, 0.0, 0.0)}),
                (0.7, {"root": (0.0, -0.015, 0.0), "torso": (0.25, 0.5, 0.0), "arm_r": (-1.25, 0.2, -0.6), "arm_l": (0.25, 0.0, 0.25), "head": (-0.1, -0.25, 0.0), "leg_l": (-0.25, 0.0, 0.0), "leg_r": (0.15, 0.0, 0.0)}),
                (1.0, hunch),
            ],
        ),
        "flinch": (
            0.5,
            [
                (0.0, hunch),
                (0.3, {"root": (0.0, -0.012, -0.012), "torso": (-0.25, 0.1, 0.04), "head": (-0.35, -0.15, 0.0), "arm_l": (-0.45, 0.0, 0.4), "arm_r": (-0.4, 0.0, -0.4), "leg_l": (0.15, 0.0, 0.0), "leg_r": (-0.1, 0.0, 0.0)}),
                (1.0, hunch),
            ],
        ),
    }


TROLL_CLIPS = _troll_clips()

if __name__ == "__main__":
    kit.run(TROLL, TROLL_CLIPS)
