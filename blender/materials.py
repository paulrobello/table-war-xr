"""Deterministic Blender 5.2.2 LTS dark-fantasy tileable PBR material library.

Authors and exports the shared lighter-stylized dark-fantasy Cycles PBR material
library defined in `docs/art-bible.md` §3-4 for Table War XR. Every procedural
shader evaluates on 4D torus-mapped periodic coordinates `(cos 2pi u, sin 2pi u,
cos 2pi v, sin 2pi v)` and integer-periodic math so every baked map is seamless
across all four edges and corners.

Wave 3 Blender generators (`gen_keep.py`, `gen_portal.py`, `gen_defenses.py`,
`gen_weapons.py`, `gen_enemies.py`) can import this module directly:

    from materials import MATERIAL_SPECS, build_material, build_all_materials

Headless CLI invocation (Blender 5.2.2 LTS):

    /Applications/Blender.app/Contents/MacOS/Blender --background \\
        --factory-startup --python-exit-code 1 --python blender/materials.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import sys
import time
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import bpy
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_ASSETS_DIR = REPO_ROOT / "scripts" / "assets"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "assets-source" / "materials"
PREFIX = "TW_MAT_"
TAU = math.tau


@dataclass(frozen=True)
class MaterialSpec:
    """Contract and ORM target bounds for one shared dark-fantasy material."""

    material_id: str
    display_name: str
    category: str
    tile_size_meters: float
    palette_hex: tuple[str, ...]
    ao_range: tuple[float, float]
    roughness_range: tuple[float, float]
    metallic_range: tuple[float, float]
    normal_strength: float
    bump_distance: float
    has_emissive: bool
    surface_notes: str


# Authoritative material catalog matching docs/art-bible.md §3-4 and P3-T3a.
MATERIAL_SPECS: dict[str, MaterialSpec] = {
    "mat_oak_timber": MaterialSpec(
        material_id="mat_oak_timber",
        display_name="Weathered Oak Timber",
        category="structures_defenses",
        tile_size_meters=0.22,
        palette_hex=("#855834", "#9c6b42", "#543720"),
        ao_range=(0.35, 1.00),
        roughness_range=(0.72, 0.88),
        metallic_range=(0.00, 0.05),
        normal_strength=2.2,
        bump_distance=0.004,
        has_emissive=False,
        surface_notes="Bold hand-carved oak planks with slight sheen on worn bevel edges.",
    ),
    "mat_splintered_wood": MaterialSpec(
        material_id="mat_splintered_wood",
        display_name="Splintered Raw Wood",
        category="structures_defenses",
        tile_size_meters=0.22,
        palette_hex=("#b89362", "#d1b182", "#6e4c2a"),
        ao_range=(0.40, 1.00),
        roughness_range=(0.82, 0.94),
        metallic_range=(0.00, 0.02),
        normal_strength=2.4,
        bump_distance=0.004,
        has_emissive=False,
        surface_notes="Bright exposed fresh-split ash fiber for damaged defenses and spear shaft.",
    ),
    "mat_mossy_stone": MaterialSpec(
        material_id="mat_mossy_stone",
        display_name="Mossy Keep Stone",
        category="structures_defenses",
        tile_size_meters=0.28,
        palette_hex=("#6e757a", "#8f9694", "#5d7344", "#454b50"),
        ao_range=(0.30, 1.00),
        roughness_range=(0.78, 0.92),
        metallic_range=(0.00, 0.06),
        normal_strength=2.6,
        bump_distance=0.006,
        has_emissive=False,
        surface_notes="Chunky hand-bevelled ashlar blocks with matte sage moss in mortar ledges.",
    ),
    "mat_obsidian_portal": MaterialSpec(
        material_id="mat_obsidian_portal",
        display_name="Obsidian Portal Stone",
        category="structures_defenses",
        tile_size_meters=0.26,
        palette_hex=("#3c3a47", "#565468", "#9c4dff", "#ff4d6d"),
        ao_range=(0.28, 1.00),
        roughness_range=(0.52, 0.72),
        metallic_range=(0.05, 0.18),
        normal_strength=2.5,
        bump_distance=0.005,
        has_emissive=True,
        surface_notes="Chiseled dark basalt slabs with glowing arcane violet and crimson rift runes.",
    ),
    "mat_forged_iron": MaterialSpec(
        material_id="mat_forged_iron",
        display_name="Forged Dark Iron",
        category="metals_weapons",
        tile_size_meters=0.18,
        palette_hex=("#3b404a", "#636c7d", "#c97838"),
        ao_range=(0.35, 1.00),
        roughness_range=(0.34, 0.52),
        metallic_range=(0.78, 0.94),
        normal_strength=1.9,
        bump_distance=0.003,
        has_emissive=False,
        surface_notes="Hammered dark iron with brushed peen bevels and warm ember forge patina.",
    ),
    "mat_burnished_brass": MaterialSpec(
        material_id="mat_burnished_brass",
        display_name="Burnished Rune Brass",
        category="metals_weapons",
        tile_size_meters=0.15,
        palette_hex=("#b58942", "#d9b263", "#6e4e20"),
        ao_range=(0.40, 1.00),
        roughness_range=(0.26, 0.42),
        metallic_range=(0.85, 0.98),
        normal_strength=1.4,
        bump_distance=0.0025,
        has_emissive=False,
        surface_notes="Warm satin hammered brass for revolver cylinder, bow caps, rivets, and gold.",
    ),
    "mat_arcane_bronze_runes": MaterialSpec(
        material_id="mat_arcane_bronze_runes",
        display_name="Arcane Bronze Violet Runes",
        category="metals_weapons",
        tile_size_meters=0.18,
        palette_hex=("#946a36", "#bd904c", "#9c4dff", "#c48aff"),
        ao_range=(0.36, 1.00),
        roughness_range=(0.28, 0.48),
        metallic_range=(0.72, 0.94),
        normal_strength=2.1,
        bump_distance=0.0035,
        has_emissive=True,
        surface_notes="Burnished dark-fantasy bronze engraved with glowing arcane violet rune bands.",
    ),
    "mat_leather_grip": MaterialSpec(
        material_id="mat_leather_grip",
        display_name="Leather Grip",
        category="metals_weapons",
        tile_size_meters=0.12,
        palette_hex=("#6e4327", "#8c5b39", "#3d2415"),
        ao_range=(0.35, 1.00),
        roughness_range=(0.62, 0.78),
        metallic_range=(0.00, 0.04),
        normal_strength=2.0,
        bump_distance=0.003,
        has_emissive=False,
        surface_notes="Stitched wrapped saddle-brown leather with worn center grip polish.",
    ),
    "mat_cloth_banner": MaterialSpec(
        material_id="mat_cloth_banner",
        display_name="Heraldic Cloth Banner",
        category="characters_gore",
        tile_size_meters=0.16,
        palette_hex=("#9e2a2b", "#ba3e3c", "#611b1d"),
        ao_range=(0.40, 1.00),
        roughness_range=(0.84, 0.95),
        metallic_range=(0.00, 0.00),
        normal_strength=1.3,
        bump_distance=0.002,
        has_emissive=False,
        surface_notes="Matte woven heraldic crimson cloth kept clearly distinct from glossy gore.",
    ),
    "mat_skin_goblin": MaterialSpec(
        material_id="mat_skin_goblin",
        display_name="Goblin Stylized Skin",
        category="characters_gore",
        tile_size_meters=0.14,
        palette_hex=("#5b9442", "#7cb85c", "#3b6429"),
        ao_range=(0.38, 1.00),
        roughness_range=(0.58, 0.76),
        metallic_range=(0.00, 0.05),
        normal_strength=1.4,
        bump_distance=0.0025,
        has_emissive=False,
        surface_notes="Vibrant leaf-green painted-miniature satin skin for 0.13 m Goblin Raider.",
    ),
    "mat_skin_orc": MaterialSpec(
        material_id="mat_skin_orc",
        display_name="Orc Stylized Skin",
        category="characters_gore",
        tile_size_meters=0.14,
        palette_hex=("#6b7f36", "#8ca34c", "#445320"),
        ao_range=(0.38, 1.00),
        roughness_range=(0.58, 0.76),
        metallic_range=(0.00, 0.05),
        normal_strength=1.6,
        bump_distance=0.003,
        has_emissive=False,
        surface_notes="Rugged warm olive painted-miniature hide for 0.17 m Orc Marauder.",
    ),
    "mat_skin_troll": MaterialSpec(
        material_id="mat_skin_troll",
        display_name="Troll Stone-Hide Skin",
        category="characters_gore",
        tile_size_meters=0.16,
        palette_hex=("#5c6878", "#7b8898", "#586d46", "#3b4452"),
        ao_range=(0.38, 1.00),
        roughness_range=(0.58, 0.76),
        metallic_range=(0.00, 0.05),
        normal_strength=2.1,
        bump_distance=0.004,
        has_emissive=False,
        surface_notes="Craggy weathered slate-blue hide with sage moss patina for 0.26 m Troll Brute.",
    ),
    "mat_aged_bone": MaterialSpec(
        material_id="mat_aged_bone",
        display_name="Aged Ivory Bone",
        category="characters_gore",
        tile_size_meters=0.14,
        palette_hex=("#d9d2be", "#ece6d5", "#8c7d66", "#5c5040"),
        ao_range=(0.35, 1.00),
        roughness_range=(0.56, 0.72),
        metallic_range=(0.00, 0.04),
        normal_strength=2.2,
        bump_distance=0.0035,
        has_emissive=False,
        surface_notes="Semi-matte carved parchment ivory with darkened hairline fracture crevices.",
    ),
    "mat_gore_stump": MaterialSpec(
        material_id="mat_gore_stump",
        display_name="Stylized Crimson Gore Cap",
        category="characters_gore",
        tile_size_meters=0.10,
        palette_hex=("#a10f1a", "#c91e2b", "#6e0911", "#3b0408"),
        ao_range=(0.55, 1.00),
        roughness_range=(0.18, 0.28),
        metallic_range=(0.02, 0.06),
        normal_strength=1.5,
        bump_distance=0.003,
        has_emissive=True,
        surface_notes="Smooth wet glossy painted-toy crimson gore cap with subtle inner crimson glow.",
    ),
}

MATERIAL_ALIASES: dict[str, str] = {
    "mat_enemy_skin": "mat_skin_goblin",
    "mat_arcane_bronze": "mat_arcane_bronze_runes",
}

MATERIAL_ORDER: tuple[str, ...] = tuple(MATERIAL_SPECS.keys())


# ---------------------------------------------------------------------------
# Color-Space & Deterministic PNG Helpers
# ---------------------------------------------------------------------------


def srgb_channel_to_linear(value: float) -> float:
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def srgb_hex_to_linear(hex_color: str) -> tuple[float, float, float, float]:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        raise ValueError(f"Expected 6-digit hex color, got {hex_color!r}")
    r = srgb_channel_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_channel_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_channel_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, 1.0)


def linear_to_srgb_np(linear: np.ndarray) -> np.ndarray:
    clamped = np.clip(linear, 0.0, 1.0)
    return np.where(
        clamped <= 0.0031308,
        clamped * 12.92,
        1.055 * np.power(clamped, 1.0 / 2.4) - 0.055,
    )


def float_to_u8(values: np.ndarray) -> np.ndarray:
    return np.clip(np.floor(values * 255.0 + 0.5), 0.0, 255.0).astype(np.uint8)


def _png_chunk(chunk_type: bytes, payload: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + payload) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + chunk_type + payload + struct.pack(">I", crc)


def write_png_rgb(path: Path, rgb_u8: np.ndarray) -> bytes:
    """Write a deterministic 8-bit RGB PNG (no timestamp/metadata chunks)."""
    if rgb_u8.ndim != 3 or rgb_u8.shape[2] != 3 or rgb_u8.dtype != np.uint8:
        raise ValueError(f"Expected (H, W, 3) uint8 array, got {rgb_u8.shape} {rgb_u8.dtype}")
    height, width, _ = rgb_u8.shape
    rows = np.concatenate(
        [np.zeros((height, 1), dtype=np.uint8), rgb_u8.reshape(height, width * 3)],
        axis=1,
    )
    compressed = zlib.compress(rows.tobytes(), level=9)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    data = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", compressed)
        + _png_chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return data


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# ---------------------------------------------------------------------------
# Crisp 5x7 Pixel Font for Diagnostic & Preview Contact Sheets (No PIL Needed)
# ---------------------------------------------------------------------------

_FONT_5X7: dict[str, tuple[str, ...]] = {
    "A": ("01110", "10001", "10001", "11111", "10001", "10001", "10001"),
    "B": ("11110", "10001", "10001", "11110", "10001", "10001", "11110"),
    "C": ("01110", "10001", "10000", "10000", "10000", "10001", "01110"),
    "D": ("11110", "10001", "10001", "10001", "10001", "10001", "11110"),
    "E": ("11111", "10000", "10000", "11110", "10000", "10000", "11111"),
    "F": ("11111", "10000", "10000", "11110", "10000", "10000", "10000"),
    "G": ("01110", "10001", "10000", "10111", "10001", "10001", "01111"),
    "H": ("10001", "10001", "10001", "11111", "10001", "10001", "10001"),
    "I": ("01110", "00100", "00100", "00100", "00100", "00100", "01110"),
    "J": ("00111", "00010", "00010", "00010", "10010", "10010", "01100"),
    "K": ("10001", "10010", "10100", "11000", "10100", "10010", "10001"),
    "L": ("10000", "10000", "10000", "10000", "10000", "10000", "11111"),
    "M": ("10001", "11011", "10101", "10101", "10001", "10001", "10001"),
    "N": ("10001", "11001", "10101", "10011", "10001", "10001", "10001"),
    "O": ("01110", "10001", "10001", "10001", "10001", "10001", "01110"),
    "P": ("11110", "10001", "10001", "11110", "10000", "10000", "10000"),
    "Q": ("01110", "10001", "10001", "10001", "10101", "10010", "01101"),
    "R": ("11110", "10001", "10001", "11110", "10100", "10010", "10001"),
    "S": ("01111", "10000", "10000", "01110", "00001", "00001", "11110"),
    "T": ("11111", "00100", "00100", "00100", "00100", "00100", "00100"),
    "U": ("10001", "10001", "10001", "10001", "10001", "10001", "01110"),
    "V": ("10001", "10001", "10001", "10001", "10001", "01010", "00100"),
    "W": ("10001", "10001", "10001", "10101", "10101", "11011", "10001"),
    "X": ("10001", "10001", "01010", "00100", "01010", "10001", "10001"),
    "Y": ("10001", "10001", "01010", "00100", "00100", "00100", "00100"),
    "Z": ("11111", "00001", "00010", "00100", "01000", "10000", "11111"),
    "0": ("01110", "10011", "10101", "10101", "11001", "10001", "01110"),
    "1": ("00100", "01100", "00100", "00100", "00100", "00100", "01110"),
    "2": ("01110", "10001", "00001", "00110", "01000", "10000", "11111"),
    "3": ("11110", "00001", "00001", "01110", "00001", "00001", "11110"),
    "4": ("00010", "00110", "01010", "10010", "11111", "00010", "00010"),
    "5": ("11111", "10000", "11110", "00001", "00001", "10001", "01110"),
    "6": ("01110", "10000", "11110", "10001", "10001", "10001", "01110"),
    "7": ("11111", "00001", "00010", "00100", "01000", "01000", "01000"),
    "8": ("01110", "10001", "10001", "01110", "10001", "10001", "01110"),
    "9": ("01110", "10001", "10001", "01111", "00001", "00010", "01100"),
    ".": ("00000", "00000", "00000", "00000", "00000", "01100", "01100"),
    "-": ("00000", "00000", "00000", "11111", "00000", "00000", "00000"),
    "_": ("00000", "00000", "00000", "00000", "00000", "00000", "11111"),
    ":": ("00000", "01100", "01100", "00000", "01100", "01100", "00000"),
    "/": ("00001", "00010", "00010", "00100", "01000", "01000", "10000"),
    "(": ("00010", "00100", "01000", "01000", "01000", "00100", "00010"),
    ")": ("01000", "00100", "00010", "00010", "00010", "00100", "01000"),
    "|": ("00100", "00100", "00100", "00100", "00100", "00100", "00100"),
    "=": ("00000", "00000", "11111", "00000", "11111", "00000", "00000"),
    ",": ("00000", "00000", "00000", "00000", "00100", "00100", "01000"),
    " ": ("00000", "00000", "00000", "00000", "00000", "00000", "00000"),
}


def draw_text(
    canvas: np.ndarray,
    text: str,
    x: int,
    y: int,
    color: tuple[int, int, int] = (232, 234, 238),
    scale: int = 2,
) -> None:
    """Blit crisp uppercase bitmap text onto an RGB uint8 numpy canvas."""
    h, w, _ = canvas.shape
    cx = x
    for ch in text.upper():
        glyph = _FONT_5X7.get(ch, _FONT_5X7[" "])
        for gy, row in enumerate(glyph):
            for gx, bit in enumerate(row):
                if bit == "1":
                    y0 = y + gy * scale
                    x0 = cx + gx * scale
                    y1 = min(h, y0 + scale)
                    x1 = min(w, x0 + scale)
                    if y0 >= 0 and x0 >= 0 and y0 < h and x0 < w:
                        canvas[y0:y1, x0:x1] = color
        cx += 6 * scale


# ---------------------------------------------------------------------------
# Shader Node Graph Building Primitives (100% Periodic on [0, 1]^2)
# ---------------------------------------------------------------------------


def _math(nt: bpy.types.NodeTree, op: str, a: Any, b: Any = None, *, clamp: bool = False):
    node = nt.nodes.new("ShaderNodeMath")
    node.operation = op
    node.use_clamp = clamp
    if isinstance(a, (int, float)):
        node.inputs[0].default_value = float(a)
    else:
        nt.links.new(a, node.inputs[0])
    if b is not None:
        if isinstance(b, (int, float)):
            node.inputs[1].default_value = float(b)
        else:
            nt.links.new(b, node.inputs[1])
    return node.outputs[0]


def _map_range(
    nt: bpy.types.NodeTree,
    val: Any,
    from_min: float,
    from_max: float,
    to_min: float,
    to_max: float,
    *,
    clamp: bool = True,
    interp: str = "LINEAR",
):
    node = nt.nodes.new("ShaderNodeMapRange")
    node.clamp = clamp
    node.interpolation_type = interp
    nt.links.new(val, node.inputs["Value"])
    node.inputs["From Min"].default_value = from_min
    node.inputs["From Max"].default_value = from_max
    node.inputs["To Min"].default_value = to_min
    node.inputs["To Max"].default_value = to_max
    return node.outputs["Result"]


def _mix_float(nt: bpy.types.NodeTree, fac: Any, a: Any, b: Any, *, clamp: bool = True):
    node = nt.nodes.new("ShaderNodeMix")
    node.data_type = "FLOAT"
    node.clamp_factor = clamp
    node.clamp_result = False
    if isinstance(fac, (int, float)):
        node.inputs[0].default_value = float(fac)
    else:
        nt.links.new(fac, node.inputs[0])
    if isinstance(a, (int, float)):
        node.inputs[2].default_value = float(a)
    else:
        nt.links.new(a, node.inputs[2])
    if isinstance(b, (int, float)):
        node.inputs[3].default_value = float(b)
    else:
        nt.links.new(b, node.inputs[3])
    return node.outputs[0]


def _mix_rgba(
    nt: bpy.types.NodeTree,
    fac: Any,
    color_a: Any,
    color_b: Any,
    *,
    blend_type: str = "MIX",
    clamp: bool = True,
):
    node = nt.nodes.new("ShaderNodeMix")
    node.data_type = "RGBA"
    node.blend_type = blend_type
    node.clamp_factor = clamp
    if isinstance(fac, (int, float)):
        node.inputs[0].default_value = float(fac)
    else:
        nt.links.new(fac, node.inputs[0])
    if isinstance(color_a, str):
        node.inputs[6].default_value = srgb_hex_to_linear(color_a)
    elif isinstance(color_a, tuple):
        node.inputs[6].default_value = color_a
    else:
        nt.links.new(color_a, node.inputs[6])
    if isinstance(color_b, str):
        node.inputs[7].default_value = srgb_hex_to_linear(color_b)
    elif isinstance(color_b, tuple):
        node.inputs[7].default_value = color_b
    else:
        nt.links.new(color_b, node.inputs[7])
    return node.outputs[2]


def _color_ramp(
    nt: bpy.types.NodeTree,
    fac: Any,
    stops: list[tuple[float, str]],
    *,
    interp: str = "LINEAR",
):
    node = nt.nodes.new("ShaderNodeValToRGB")
    ramp = node.color_ramp
    ramp.interpolation = interp
    while len(ramp.elements) > 2:
        ramp.elements.remove(ramp.elements[-1])
    ramp.elements[0].position = stops[0][0]
    ramp.elements[0].color = srgb_hex_to_linear(stops[0][1])
    ramp.elements[1].position = stops[-1][0]
    ramp.elements[1].color = srgb_hex_to_linear(stops[-1][1])
    for pos, hex_col in stops[1:-1]:
        el = ramp.elements.new(pos)
        el.color = srgb_hex_to_linear(hex_col)
    nt.links.new(fac, node.inputs["Fac"])
    return node.outputs["Color"]


def _torus_4d(
    nt: bpy.types.NodeTree,
    u_sock: Any,
    v_sock: Any,
    *,
    ru: float = 1.0 / TAU,
    rv: float = 1.0 / TAU,
    seed: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0),
) -> tuple[Any, Any]:
    """Embed periodic (u, v) in [0, 1)^2 onto a smooth 4D torus for seamless noise."""
    ang_u = _math(nt, "MULTIPLY", u_sock, TAU)
    ang_v = _math(nt, "MULTIPLY", v_sock, TAU)
    x = _math(nt, "ADD", _math(nt, "MULTIPLY", _math(nt, "COSINE", ang_u), ru), seed[0])
    y = _math(nt, "ADD", _math(nt, "MULTIPLY", _math(nt, "SINE", ang_u), ru), seed[1])
    z = _math(nt, "ADD", _math(nt, "MULTIPLY", _math(nt, "COSINE", ang_v), rv), seed[2])
    w = _math(nt, "ADD", _math(nt, "MULTIPLY", _math(nt, "SINE", ang_v), rv), seed[3])
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(x, comb.inputs["X"])
    nt.links.new(y, comb.inputs["Y"])
    nt.links.new(z, comb.inputs["Z"])
    return comb.outputs["Vector"], w


def _noise_4d(
    nt: bpy.types.NodeTree,
    vec3: Any,
    w: Any,
    *,
    scale: float = 4.0,
    detail: float = 4.0,
    roughness: float = 0.55,
    distortion: float = 0.0,
):
    node = nt.nodes.new("ShaderNodeTexNoise")
    node.noise_dimensions = "4D"
    node.normalize = True
    nt.links.new(vec3, node.inputs["Vector"])
    nt.links.new(w, node.inputs["W"])
    node.inputs["Scale"].default_value = scale
    node.inputs["Detail"].default_value = detail
    node.inputs["Roughness"].default_value = roughness
    node.inputs["Distortion"].default_value = distortion
    return node.outputs["Factor"]


def _voronoi_4d(
    nt: bpy.types.NodeTree,
    vec3: Any,
    w: Any,
    *,
    feature: str = "F1",
    scale: float = 6.0,
    randomness: float = 0.85,
    smoothness: float = 0.2,
    output: str = "Distance",
):
    node = nt.nodes.new("ShaderNodeTexVoronoi")
    node.voronoi_dimensions = "4D"
    node.feature = feature
    nt.links.new(vec3, node.inputs["Vector"])
    nt.links.new(w, node.inputs["W"])
    node.inputs["Scale"].default_value = scale
    node.inputs["Randomness"].default_value = randomness
    if feature == "SMOOTH_F1":
        node.inputs["Smoothness"].default_value = smoothness
    return node.outputs[output]


def _split_uv(nt: bpy.types.NodeTree, uv_sock: Any, scale_sock: Any) -> tuple[Any, Any]:
    vmath = nt.nodes.new("ShaderNodeVectorMath")
    vmath.operation = "SCALE"
    nt.links.new(uv_sock, vmath.inputs[0])
    nt.links.new(scale_sock, vmath.inputs["Scale"])
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(vmath.outputs["Vector"], sep.inputs["Vector"])
    return sep.outputs["X"], sep.outputs["Y"]


def _create_empty_material_group(name: str) -> tuple[bpy.types.NodeTree, Any, Any]:
    existing = bpy.data.node_groups.get(name)
    if existing is not None:
        bpy.data.node_groups.remove(existing)
    ng = bpy.data.node_groups.new(name, "ShaderNodeTree")
    ng.interface.new_socket("UV", in_out="INPUT", socket_type="NodeSocketVector")
    s_in = ng.interface.new_socket("Scale", in_out="INPUT", socket_type="NodeSocketFloat")
    s_in.default_value = 1.0
    ng.interface.new_socket("Base Color", in_out="OUTPUT", socket_type="NodeSocketColor")
    ng.interface.new_socket("AO", in_out="OUTPUT", socket_type="NodeSocketFloat")
    ng.interface.new_socket("Roughness", in_out="OUTPUT", socket_type="NodeSocketFloat")
    ng.interface.new_socket("Metallic", in_out="OUTPUT", socket_type="NodeSocketFloat")
    ng.interface.new_socket("Height", in_out="OUTPUT", socket_type="NodeSocketFloat")
    ng.interface.new_socket("Emissive", in_out="OUTPUT", socket_type="NodeSocketColor")
    gin = ng.nodes.new("NodeGroupInput")
    gout = ng.nodes.new("NodeGroupOutput")
    return ng, gin, gout


def _wire_outputs(
    ng: bpy.types.NodeTree,
    gout: Any,
    *,
    base_color: Any,
    ao: Any,
    roughness: Any,
    metallic: Any,
    height: Any,
    emissive: Any = None,
) -> None:
    ng.links.new(base_color, gout.inputs["Base Color"])
    ng.links.new(ao, gout.inputs["AO"])
    ng.links.new(roughness, gout.inputs["Roughness"])
    ng.links.new(metallic, gout.inputs["Metallic"])
    ng.links.new(height, gout.inputs["Height"])
    if emissive is None:
        gout.inputs["Emissive"].default_value = (0.0, 0.0, 0.0, 1.0)
    else:
        ng.links.new(emissive, gout.inputs["Emissive"])


# ---------------------------------------------------------------------------
# Procedural Material Recipes (14 Lighter-Stylized Dark-Fantasy Materials)
# ---------------------------------------------------------------------------


def _build_ng_oak_timber(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(1.1, 2.3, 0.7, 3.5))
    vec_grain, w_grain = _torus_4d(
        ng, u, v, ru=0.22 / TAU, rv=1.85 / TAU, seed=(4.2, 1.9, 5.1, 0.8)
    )
    vec_fine, w_fine = _torus_4d(
        ng, u, v, ru=0.30 / TAU, rv=3.40 / TAU, seed=(7.3, 2.6, 1.4, 6.2)
    )

    # 4 horizontal carved planks along V with gentle periodic seam wobble
    # Offset by +0.125 so carved plank grooves sit in the tile interior rather than on v=0/1.
    wobble = _map_range(ng, _noise_4d(ng, vec_iso, w_iso, scale=3.0, detail=2.0), 0.0, 1.0, -0.018, 0.018)
    v_warped = _math(ng, "ADD", _math(ng, "ADD", v, 0.125), wobble)
    plank_v = _math(ng, "FRACT", _math(ng, "MULTIPLY", v_warped, 4.0))
    # Distance from nearest plank seam in [0, 0.5]
    dist_seam = _math(ng, "MINIMUM", plank_v, _math(ng, "SUBTRACT", 1.0, plank_v))
    # Carved plank groove (0 at seam, 1 on plank body) and bevel shoulder highlight
    plank_mask = _map_range(ng, dist_seam, 0.015, 0.085, 0.0, 1.0, interp="SMOOTHSTEP")
    bevel_edge = _math(
        ng,
        "MULTIPLY",
        _map_range(ng, dist_seam, 0.04, 0.09, 0.0, 1.0, interp="SMOOTHSTEP"),
        _map_range(ng, dist_seam, 0.09, 0.19, 1.0, 0.0, interp="SMOOTHSTEP"),
    )

    # Per-plank discrete tonal tint (4 periodic planks)
    plank_idx = _math(ng, "FLOOR", _math(ng, "MULTIPLY", _math(ng, "FRACT", v_warped), 4.0))
    plank_tone = _map_range(
        ng, _math(ng, "SINE", _math(ng, "ADD", _math(ng, "MULTIPLY", plank_idx, 1.9), 0.6)), -1.0, 1.0, 0.0, 1.0
    )

    # Bold stylized wood grain & fine fibers
    grain_broad = _noise_4d(ng, vec_grain, w_grain, scale=5.5, detail=5.0, roughness=0.58, distortion=0.45)
    grain_rings = _map_range(
        ng,
        _math(ng, "SINE", _math(ng, "MULTIPLY", grain_broad, 18.0)),
        -1.0,
        1.0,
        0.0,
        1.0,
    )
    grain_fine = _noise_4d(ng, vec_fine, w_fine, scale=8.0, detail=4.0, roughness=0.6)
    grain = _mix_float(ng, 0.35, grain_rings, grain_fine)

    # Macro wear mottling
    macro = _noise_4d(ng, vec_iso, w_iso, scale=2.5, detail=3.0, roughness=0.5)

    # Base color: rich honey-oak midtone with plank shifts, dark crevices, warm bevel catch
    oak_body = _color_ramp(
        ng,
        grain,
        [(0.0, "#5e3d24"), (0.38, "#7c512e"), (0.72, "#8e5f39"), (1.0, "#a06f45")],
    )
    oak_tinted = _mix_rgba(ng, _math(ng, "MULTIPLY", plank_tone, 0.22), oak_body, "#6e4628")
    oak_weathered = _mix_rgba(ng, _math(ng, "MULTIPLY", macro, 0.25), oak_tinted, "#9c6b42")
    oak_beveled = _mix_rgba(ng, _math(ng, "MULTIPLY", bevel_edge, 0.42), oak_weathered, "#a8764a")
    base_color = _mix_rgba(ng, plank_mask, "#4c311c", oak_beveled)

    # Height: plank relief + carved wood grain
    height = _math(
        ng,
        "ADD",
        _math(ng, "MULTIPLY", plank_mask, 0.70),
        _math(ng, "MULTIPLY", grain, 0.30),
        clamp=True,
    )

    # ORM strictly inside art-bible bounds: AO [0.35..1.0], R [0.72..0.88], M [0.00..0.05]
    ao = _map_range(ng, _mix_float(ng, 0.28, plank_mask, grain), 0.0, 1.0, 0.40, 0.98)
    rough_raw = _mix_float(ng, 0.50, _math(ng, "SUBTRACT", 1.0, grain), _math(ng, "SUBTRACT", 1.0, bevel_edge))
    roughness = _map_range(ng, rough_raw, 0.0, 1.0, 0.74, 0.86)
    metallic = _map_range(ng, bevel_edge, 0.0, 1.0, 0.00, 0.03)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_splintered_wood(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_splinter, w_splinter = _torus_4d(
        ng, u, v, ru=0.16 / TAU, rv=2.40 / TAU, seed=(9.1, 3.4, 2.2, 8.7)
    )
    vec_fib, w_fib = _torus_4d(
        ng, u, v, ru=0.25 / TAU, rv=4.20 / TAU, seed=(2.5, 8.1, 6.4, 1.3)
    )
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(5.5, 4.4, 3.3, 2.2))

    # Sharp fibrous wood splinters
    vor_edge = _voronoi_4d(ng, vec_splinter, w_splinter, feature="DISTANCE_TO_EDGE", scale=6.0, randomness=0.92)
    splinter_ridges = _map_range(ng, vor_edge, 0.0, 0.35, 0.0, 1.0, interp="SMOOTHSTEP")
    fibers = _noise_4d(ng, vec_fib, w_fib, scale=7.0, detail=6.0, roughness=0.65, distortion=0.35)
    tear_macro = _noise_4d(ng, vec_iso, w_iso, scale=3.5, detail=3.0, roughness=0.55)

    combined = _mix_float(ng, 0.45, splinter_ridges, fibers)
    base_color = _color_ramp(
        ng,
        _mix_float(ng, 0.25, combined, tear_macro),
        [(0.0, "#6e4c2a"), (0.28, "#9c7648"), (0.62, "#b89362"), (0.88, "#cba776"), (1.0, "#d7b98c")],
    )
    height = _mix_float(ng, 0.42, splinter_ridges, fibers)

    # ORM: AO [0.40..1.0], R [0.82..0.94], M [0.00..0.02]
    ao = _map_range(ng, combined, 0.0, 1.0, 0.44, 0.98)
    roughness = _map_range(ng, _math(ng, "SUBTRACT", 1.0, combined), 0.0, 1.0, 0.835, 0.925)
    metallic = _map_range(ng, fibers, 0.0, 1.0, 0.00, 0.012)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_mossy_stone(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(11.2, 3.7, 8.4, 5.1))
    vec_chip, w_chip = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(2.9, 14.1, 6.2, 9.8))
    vec_moss, w_moss = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(16.3, 7.5, 1.9, 12.4))

    # Hand-sculpted organic jitter on ashlar block grid (4 courses V x 2 blocks U, staggered)
    # Phase-shift U/V so mortar seams sit cleanly inside the tile instead of bisecting u=0/v=0.
    warp_u = _map_range(ng, _noise_4d(ng, vec_iso, w_iso, scale=4.0, detail=3.0), 0.0, 1.0, -0.028, 0.028)
    warp_v = _map_range(ng, _noise_4d(ng, vec_chip, w_chip, scale=4.0, detail=3.0), 0.0, 1.0, -0.022, 0.022)
    uw = _math(ng, "ADD", _math(ng, "ADD", u, 0.25), warp_u)
    vw = _math(ng, "ADD", _math(ng, "ADD", v, 0.125), warp_v)

    # 4 courses along V; odd courses shift U by 0.5 blocks (= 0.25 in UV since 2 blocks per tile)
    row_f = _math(ng, "MULTIPLY", _math(ng, "FRACT", vw), 4.0)
    row_idx = _math(ng, "FLOOR", row_f)
    row_frac = _math(ng, "FRACT", row_f)
    row_odd = _math(ng, "MODULO", row_idx, 2.0)
    u_staggered = _math(ng, "ADD", uw, _math(ng, "MULTIPLY", row_odd, 0.25))
    col_f = _math(ng, "MULTIPLY", _math(ng, "FRACT", u_staggered), 2.0)
    col_idx = _math(ng, "FLOOR", col_f)
    col_frac = _math(ng, "FRACT", col_f)

    # Distance to mortar joint along U and V (normalized to comparable physical widths)
    dist_v = _math(ng, "MINIMUM", row_frac, _math(ng, "SUBTRACT", 1.0, row_frac))
    dist_u = _math(
        ng, "MULTIPLY", _math(ng, "MINIMUM", col_frac, _math(ng, "SUBTRACT", 1.0, col_frac)), 2.0
    )
    dist_joint = _math(ng, "MINIMUM", dist_v, dist_u)

    # Chunky hand-bevelled stone face (0 in mortar, 1 on stone face)
    stone_face = _map_range(ng, dist_joint, 0.035, 0.145, 0.0, 1.0, interp="SMOOTHSTEP")
    # Crisp painted bevel edge highlight along block perimeter
    bevel_rim = _math(
        ng,
        "MULTIPLY",
        _map_range(ng, dist_joint, 0.06, 0.14, 0.0, 1.0, interp="SMOOTHSTEP"),
        _map_range(ng, dist_joint, 0.14, 0.27, 1.0, 0.0, interp="SMOOTHSTEP"),
    )

    # Per-block stone value shift (deterministic hash of row_idx & col_idx)
    block_hash = _math(
        ng,
        "FRACT",
        _math(
            ng,
            "MULTIPLY",
            _math(ng, "SINE", _math(ng, "ADD", _math(ng, "MULTIPLY", row_idx, 12.9898), _math(ng, "MULTIPLY", col_idx, 78.233))),
            43758.5453,
        ),
    )

    # Chiseled rock grain + pits
    rock_detail = _noise_4d(ng, vec_iso, w_iso, scale=8.0, detail=6.0, roughness=0.62)
    rock_pits = _voronoi_4d(ng, vec_chip, w_chip, feature="F1", scale=11.0, randomness=0.9)
    rock_tex = _mix_float(ng, 0.35, rock_detail, rock_pits)

    stone_col = _color_ramp(
        ng,
        _mix_float(ng, 0.35, rock_tex, block_hash),
        [(0.0, "#555c61"), (0.45, "#6e757a"), (0.82, "#7f8689"), (1.0, "#8f9694")],
    )
    stone_lit = _mix_rgba(ng, _math(ng, "MULTIPLY", bevel_rim, 0.55), stone_col, "#979e9b")
    stone_with_mortar = _mix_rgba(ng, stone_face, "#414842", stone_lit)

    # Bastion sage moss: patchy organic moss concentrated in select mortar ledges & corners
    moss_macro = _noise_4d(ng, vec_moss, w_moss, scale=2.2, detail=3.0, roughness=0.55)
    moss_noise = _noise_4d(ng, vec_moss, w_moss, scale=6.5, detail=5.0, roughness=0.65)
    upper_ledge = _map_range(ng, row_frac, 0.66, 0.96, 0.0, 1.0, interp="SMOOTHSTEP")
    mortar_moss = _math(ng, "SUBTRACT", 1.0, stone_face)
    moss_driver = _math(
        ng,
        "ADD",
        _math(ng, "MULTIPLY", mortar_moss, 0.78),
        _math(ng, "MULTIPLY", upper_ledge, 0.42),
        clamp=True,
    )
    moss_patch_gate = _map_range(ng, moss_macro, 0.36, 0.72, 0.12, 1.15, interp="SMOOTHSTEP")
    moss_mask = _map_range(
        ng,
        _math(
            ng,
            "MULTIPLY",
            _math(ng, "MULTIPLY", moss_driver, moss_patch_gate),
            _map_range(ng, moss_noise, 0.22, 0.82, 0.35, 1.25),
        ),
        0.34,
        0.72,
        0.0,
        1.0,
        interp="SMOOTHSTEP",
    )
    moss_col = _color_ramp(ng, moss_noise, [(0.0, "#465934"), (0.55, "#5d7344"), (1.0, "#758c56")])
    base_color = _mix_rgba(ng, moss_mask, stone_with_mortar, moss_col)

    # Height: strong stone block relief + rock surface chisel + soft moss pillowing
    height = _math(
        ng,
        "ADD",
        _math(ng, "MULTIPLY", stone_face, 0.68),
        _math(ng, "MULTIPLY", _mix_float(ng, moss_mask, rock_tex, _math(ng, "MULTIPLY", moss_noise, 0.6)), 0.32),
        clamp=True,
    )

    # ORM: AO [0.30..1.0], R [0.78..0.92], M [0.00..0.06]
    ao = _map_range(ng, _mix_float(ng, 0.25, stone_face, rock_tex), 0.0, 1.0, 0.34, 0.98)
    stone_rough = _map_range(ng, rock_tex, 0.0, 1.0, 0.80, 0.86)
    roughness = _mix_float(ng, moss_mask, stone_rough, 0.885)
    metallic = _map_range(ng, _math(ng, "MULTIPLY", bevel_rim, _math(ng, "SUBTRACT", 1.0, moss_mask)), 0.0, 1.0, 0.00, 0.04)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_obsidian_portal(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_a, w_a = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(21.4, 4.1, 13.7, 8.2))
    vec_b, w_b = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(6.8, 19.2, 3.3, 15.6))

    # Angular fractured obsidian slabs (broad chiseled monolith facets)
    vor_edge = _voronoi_4d(ng, vec_a, w_a, feature="DISTANCE_TO_EDGE", scale=3.4, randomness=0.78)
    vor_f1 = _voronoi_4d(ng, vec_a, w_a, feature="F1", scale=3.4, randomness=0.78)
    chisel = _noise_4d(ng, vec_b, w_b, scale=7.5, detail=5.0, roughness=0.58)
    facet_mask = _map_range(ng, vor_edge, 0.025, 0.12, 0.0, 1.0, interp="SMOOTHSTEP")
    rim_highlight = _math(
        ng,
        "MULTIPLY",
        _map_range(ng, vor_edge, 0.05, 0.11, 0.0, 1.0, interp="SMOOTHSTEP"),
        _map_range(ng, vor_edge, 0.11, 0.22, 1.0, 0.0, interp="SMOOTHSTEP"),
    )

    # Glowing carved rift cracks / runic energy veins concentrated in selective dramatic fissures
    rune_gate = _noise_4d(ng, vec_b, w_b, scale=2.6, detail=3.0, roughness=0.5)
    vein_line = _map_range(ng, vor_edge, 0.0, 0.048, 1.0, 0.0, interp="SMOOTHSTEP")
    rune_mask = _map_range(
        ng, _math(ng, "MULTIPLY", vein_line, _map_range(ng, rune_gate, 0.46, 0.76, 0.0, 1.0)), 0.26, 0.74, 0.0, 1.0, interp="SMOOTHSTEP"
    )
    hot_core = _map_range(ng, rune_mask, 0.55, 0.98, 0.0, 1.0, interp="SMOOTHSTEP")

    # Base color stays above #2a2830 readability floor
    obsidian = _color_ramp(
        ng,
        _mix_float(ng, 0.45, chisel, vor_f1),
        [(0.0, "#33313d"), (0.5, "#3c3a47"), (0.85, "#4c4a5c"), (1.0, "#5c596e")],
    )
    obsidian_rimmed = _mix_rgba(ng, _math(ng, "MULTIPLY", rim_highlight, 0.50), obsidian, "#67647a")
    base_color = _mix_rgba(ng, rune_mask, obsidian_rimmed, "#7b43c9")

    # Emissive: Arcane Rift Violet outer glow -> Rift Crimson-Amber core
    emissive_col = _mix_rgba(ng, hot_core, "#9c4dff", "#ff4d6d")
    emissive = _mix_rgba(ng, rune_mask, (0.0, 0.0, 0.0, 1.0), emissive_col)

    height = _math(
        ng,
        "ADD",
        _math(ng, "MULTIPLY", facet_mask, 0.72),
        _math(ng, "MULTIPLY", chisel, 0.28),
        clamp=True,
    )

    # ORM: AO [0.28..1.0], R [0.52..0.72], M [0.05..0.18]
    ao = _map_range(ng, _mix_float(ng, 0.25, facet_mask, chisel), 0.0, 1.0, 0.32, 0.97)
    roughness = _map_range(ng, _math(ng, "SUBTRACT", 1.0, _mix_float(ng, 0.5, chisel, rim_highlight)), 0.0, 1.0, 0.54, 0.70)
    metallic = _map_range(ng, _mix_float(ng, 0.4, rim_highlight, facet_mask), 0.0, 1.0, 0.065, 0.165)
    _wire_outputs(
        ng,
        gout,
        base_color=base_color,
        ao=ao,
        roughness=roughness,
        metallic=metallic,
        height=height,
        emissive=emissive,
    )


def _build_ng_forged_iron(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_peen, w_peen = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(31.0, 12.5, 4.7, 19.3))
    vec_brush, w_brush = _torus_4d(
        ng, u, v, ru=0.35 / TAU, rv=1.80 / TAU, seed=(8.4, 22.1, 15.0, 3.2)
    )
    vec_pit, w_pit = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(14.7, 6.2, 27.9, 11.4))

    # Hammered blacksmith peen facets + brushed sheen + subtle warm ember forge patina
    peen = _voronoi_4d(ng, vec_peen, w_peen, feature="SMOOTH_F1", scale=6.0, randomness=0.88, smoothness=0.36)
    peen_ridge = _map_range(ng, peen, 0.22, 0.78, 0.25, 1.0, interp="SMOOTHSTEP")
    brush = _noise_4d(ng, vec_brush, w_brush, scale=8.5, detail=5.0, roughness=0.6)
    pits_raw = _noise_4d(ng, vec_pit, w_pit, scale=4.2, detail=4.0, roughness=0.62)
    ember_patina = _map_range(ng, pits_raw, 0.58, 0.84, 0.0, 1.0, interp="SMOOTHSTEP")

    iron_base = _color_ramp(
        ng,
        _mix_float(ng, 0.52, peen_ridge, brush),
        [(0.0, "#323741"), (0.42, "#3b404a"), (0.76, "#505866"), (1.0, "#687282")],
    )
    # Warm ember forge sheen nestled organically across hammered pockets (moss-bastion swatch #3)
    base_color = _mix_rgba(ng, _math(ng, "MULTIPLY", ember_patina, 0.55), iron_base, "#c97838")

    height = _mix_float(ng, 0.38, peen_ridge, brush)

    # ORM: AO [0.35..1.0], R [0.34..0.52], M [0.78..0.94]
    ao = _map_range(ng, _mix_float(ng, 0.45, peen_ridge, brush), 0.0, 1.0, 0.44, 0.98)
    rough_driver = _mix_float(ng, 0.42, _math(ng, "SUBTRACT", 1.0, peen_ridge), ember_patina)
    roughness = _map_range(ng, rough_driver, 0.0, 1.0, 0.36, 0.50)
    metallic = _map_range(ng, _math(ng, "SUBTRACT", 1.0, ember_patina), 0.0, 1.0, 0.80, 0.925)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_burnished_brass(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(41.2, 8.8, 17.5, 2.9))
    vec_spin, w_spin = _torus_4d(
        ng, u, v, ru=0.32 / TAU, rv=1.90 / TAU, seed=(5.6, 33.1, 11.2, 24.4)
    )

    peen = _voronoi_4d(ng, vec_iso, w_iso, feature="SMOOTH_F1", scale=7.0, randomness=0.85, smoothness=0.28)
    brushed = _noise_4d(ng, vec_spin, w_spin, scale=11.0, detail=5.0, roughness=0.58)
    tarnish = _noise_4d(ng, vec_iso, w_iso, scale=4.2, detail=4.0, roughness=0.6)
    tarnish_mask = _map_range(ng, tarnish, 0.58, 0.88, 0.0, 1.0, interp="SMOOTHSTEP")

    surface = _mix_float(ng, 0.45, peen, brushed)
    brass_clean = _color_ramp(
        ng,
        surface,
        [(0.0, "#8f672d"), (0.45, "#b58942"), (0.80, "#cfa253"), (1.0, "#e0b96b")],
    )
    base_color = _mix_rgba(ng, _math(ng, "MULTIPLY", tarnish_mask, 0.45), brass_clean, "#6e4e20")
    height = _mix_float(ng, 0.35, peen, brushed)

    # ORM: AO [0.40..1.0], R [0.26..0.42], M [0.85..0.98]
    ao = _map_range(ng, _mix_float(ng, 0.3, surface, _math(ng, "SUBTRACT", 1.0, tarnish_mask)), 0.0, 1.0, 0.44, 0.99)
    roughness = _map_range(ng, _mix_float(ng, 0.55, _math(ng, "SUBTRACT", 1.0, surface), tarnish_mask), 0.0, 1.0, 0.28, 0.40)
    metallic = _map_range(ng, _math(ng, "SUBTRACT", 1.0, tarnish_mask), 0.0, 1.0, 0.87, 0.965)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_arcane_bronze_runes(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(52.3, 14.9, 9.1, 31.7))
    vec_glyph, w_glyph = _torus_4d(
        ng, u, v, ru=1.50 / TAU, rv=1.50 / TAU, seed=(19.8, 44.2, 7.6, 26.3)
    )

    # Hammered dark-fantasy arcane bronze body
    peen = _voronoi_4d(ng, vec_iso, w_iso, feature="SMOOTH_F1", scale=7.5, randomness=0.88, smoothness=0.25)
    micro = _noise_4d(ng, vec_iso, w_iso, scale=12.0, detail=5.0, roughness=0.58)
    bronze_tex = _mix_float(ng, 0.40, peen, micro)

    # Two horizontal periodic engraved rune channels (at v=0.25 and v=0.75) + angular glyph cutouts
    band_v = _math(ng, "FRACT", _math(ng, "MULTIPLY", v, 2.0))
    band_dist = _math(ng, "ABSOLUTE", _math(ng, "SUBTRACT", band_v, 0.5))
    # Border rail grooves flanking each rune band
    rail_groove = _map_range(
        ng, _math(ng, "ABSOLUTE", _math(ng, "SUBTRACT", band_dist, 0.16)), 0.0, 0.025, 1.0, 0.0, interp="SMOOTHSTEP"
    )
    band_interior = _map_range(ng, band_dist, 0.13, 0.095, 0.0, 1.0, interp="SMOOTHSTEP")

    # Angular runic glyph strokes inside the band via crisp Voronoi edges
    glyph_edges = _voronoi_4d(ng, vec_glyph, w_glyph, feature="DISTANCE_TO_EDGE", scale=7.2, randomness=0.62)
    glyph_stroke = _map_range(ng, glyph_edges, 0.0, 0.115, 1.0, 0.0, interp="SMOOTHSTEP")
    # Modulate glyph density periodically along U so distinct rune clusters appear
    cluster_u = _map_range(ng, _math(ng, "SINE", _math(ng, "MULTIPLY", u, TAU * 4.0)), -1.0, 1.0, 0.35, 1.0)
    rune_mask = _map_range(
        ng,
        _math(ng, "MULTIPLY", _math(ng, "MULTIPLY", band_interior, glyph_stroke), cluster_u),
        0.22,
        0.58,
        0.0,
        1.0,
        interp="SMOOTHSTEP",
    )
    rune_core = _map_range(ng, rune_mask, 0.48, 0.96, 0.0, 1.0, interp="SMOOTHSTEP")

    bronze_col = _color_ramp(
        ng,
        bronze_tex,
        [(0.0, "#664622"), (0.45, "#946a36"), (0.80, "#b58942"), (1.0, "#cfa257")],
    )
    bronze_rail = _mix_rgba(ng, _math(ng, "MULTIPLY", rail_groove, 0.72), bronze_col, "#462e16")
    base_color = _mix_rgba(ng, rune_mask, bronze_rail, "#9c5cff")

    emissive_col = _mix_rgba(ng, rune_core, "#9c4dff", "#d4a8ff")
    emissive = _mix_rgba(ng, rune_mask, (0.0, 0.0, 0.0, 1.0), emissive_col)

    carved = _math(ng, "MAXIMUM", rail_groove, rune_mask)
    height = _math(
        ng,
        "SUBTRACT",
        _mix_float(ng, 0.35, 0.82, bronze_tex),
        _math(ng, "MULTIPLY", carved, 0.58),
        clamp=True,
    )

    # ORM: AO [0.36..1.0], R [0.28..0.48], M [0.72..0.94]
    ao = _map_range(ng, _math(ng, "SUBTRACT", 1.0, _math(ng, "MULTIPLY", carved, 0.85)), 0.0, 1.0, 0.39, 0.98)
    roughness = _map_range(ng, _mix_float(ng, 0.45, _math(ng, "SUBTRACT", 1.0, bronze_tex), carved), 0.0, 1.0, 0.30, 0.46)
    metallic = _map_range(ng, _math(ng, "SUBTRACT", 1.0, carved), 0.0, 1.0, 0.74, 0.92)
    _wire_outputs(
        ng,
        gout,
        base_color=base_color,
        ao=ao,
        roughness=roughness,
        metallic=metallic,
        height=height,
        emissive=emissive,
    )


def _build_ng_leather_grip(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(61.2, 23.4, 8.9, 17.1))
    vec_peb, w_peb = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(12.7, 54.3, 31.8, 5.4))

    # Diagonal wrapped leather grip strips (periodic along u + v: 4 wraps per tile)
    diag = _math(ng, "FRACT", _math(ng, "MULTIPLY", _math(ng, "ADD", u, v), 4.0))
    dist_wrap = _math(ng, "MINIMUM", diag, _math(ng, "SUBTRACT", 1.0, diag))
    strip_body = _map_range(ng, dist_wrap, 0.02, 0.11, 0.0, 1.0, interp="SMOOTHSTEP")
    # Center wear crown along each strip
    wear_crown = _map_range(ng, dist_wrap, 0.12, 0.48, 0.0, 1.0, interp="SMOOTHSTEP")

    # Subtle stitched indentation near strip borders (periodic along u - v)
    stitch_along = _math(ng, "SINE", _math(ng, "MULTIPLY", _math(ng, "SUBTRACT", u, v), TAU * 20.0))
    stitch_dots = _map_range(ng, stitch_along, 0.35, 0.75, 0.0, 1.0, interp="SMOOTHSTEP")
    stitch_rail = _map_range(
        ng, _math(ng, "ABSOLUTE", _math(ng, "SUBTRACT", dist_wrap, 0.12)), 0.0, 0.032, 1.0, 0.0, interp="SMOOTHSTEP"
    )
    stitch_mask = _math(ng, "MULTIPLY", stitch_dots, stitch_rail)

    # Organic leather pebble grain + crease mottling
    pebble = _voronoi_4d(ng, vec_peb, w_peb, feature="F1", scale=26.0, randomness=0.9)
    mottle = _noise_4d(ng, vec_iso, w_iso, scale=5.0, detail=4.0, roughness=0.58)
    grain = _mix_float(ng, 0.45, pebble, mottle)

    leather_body = _color_ramp(
        ng,
        _mix_float(ng, 0.40, grain, wear_crown),
        [(0.0, "#4f2f1b"), (0.42, "#6e4327"), (0.78, "#825132"), (1.0, "#94613f")],
    )
    leather_stitched = _mix_rgba(ng, _math(ng, "MULTIPLY", stitch_mask, 0.55), leather_body, "#a67b56")
    base_color = _mix_rgba(ng, strip_body, "#3b2214", leather_stitched)

    height = _math(
        ng,
        "ADD",
        _math(ng, "MULTIPLY", strip_body, 0.65),
        _math(ng, "ADD", _math(ng, "MULTIPLY", grain, 0.25), _math(ng, "MULTIPLY", stitch_mask, 0.10)),
        clamp=True,
    )

    # ORM: AO [0.35..1.0], R [0.62..0.78], M [0.00..0.04]
    ao = _map_range(ng, _mix_float(ng, 0.25, strip_body, grain), 0.0, 1.0, 0.39, 0.98)
    roughness = _map_range(ng, _math(ng, "SUBTRACT", 1.0, wear_crown), 0.0, 1.0, 0.64, 0.76)
    metallic = _map_range(ng, wear_crown, 0.0, 1.0, 0.00, 0.028)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_cloth_banner(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_iso, w_iso = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(71.3, 19.6, 4.2, 38.5))

    # Crisp periodic woven linen warp & weft (28 threads per tile)
    warp = _map_range(ng, _math(ng, "SINE", _math(ng, "MULTIPLY", u, TAU * 28.0)), -1.0, 1.0, 0.0, 1.0)
    weft = _map_range(ng, _math(ng, "SINE", _math(ng, "MULTIPLY", v, TAU * 28.0)), -1.0, 1.0, 0.0, 1.0)
    checker = _math(
        ng,
        "SINE",
        _math(ng, "MULTIPLY", _math(ng, "ADD", _math(ng, "FLOOR", _math(ng, "MULTIPLY", u, 28.0)), _math(ng, "FLOOR", _math(ng, "MULTIPLY", v, 28.0))), math.pi),
    )
    weave = _mix_float(ng, _map_range(ng, checker, -1.0, 1.0, 0.25, 0.75), warp, weft)
    slub = _noise_4d(ng, vec_iso, w_iso, scale=6.0, detail=4.0, roughness=0.6)
    folds = _noise_4d(ng, vec_iso, w_iso, scale=2.5, detail=2.0, roughness=0.45)

    cloth_val = _mix_float(ng, 0.45, weave, _mix_float(ng, 0.5, slub, folds))
    base_color = _color_ramp(
        ng,
        cloth_val,
        [(0.0, "#681d20"), (0.38, "#8e2527"), (0.72, "#a32d2e"), (1.0, "#ba3e3c")],
    )
    height = _mix_float(ng, 0.35, weave, folds)

    # ORM: AO [0.40..1.0], R [0.84..0.95], M strictly 0.00
    ao = _map_range(ng, _mix_float(ng, 0.4, weave, folds), 0.0, 1.0, 0.44, 0.98)
    roughness = _map_range(ng, _math(ng, "SUBTRACT", 1.0, cloth_val), 0.0, 1.0, 0.855, 0.935)
    metallic = _math(ng, "MULTIPLY", weave, 0.0)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_stylized_skin(
    ng: bpy.types.NodeTree,
    gin: Any,
    gout: Any,
    *,
    seed_base: float,
    stops: list[tuple[float, str]],
    ridge_scale: float,
    moss_hex: str | None = None,
) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_a, w_a = _torus_4d(
        ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(seed_base, seed_base * 0.7, 13.1, 4.9)
    )
    vec_b, w_b = _torus_4d(
        ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(seed_base + 11.4, 3.2, seed_base * 0.4, 21.7)
    )

    # Painted-miniature broad sculpted skin ridges & subtle leathery micro-cells (no photoreal pores)
    broad = _noise_4d(ng, vec_a, w_a, scale=3.5, detail=3.0, roughness=0.52)
    muscle_cell = _voronoi_4d(ng, vec_b, w_b, feature="SMOOTH_F1", scale=ridge_scale, randomness=0.85, smoothness=0.35)
    fine = _noise_4d(ng, vec_b, w_b, scale=11.0, detail=4.0, roughness=0.55)

    sculpted = _mix_float(ng, 0.45, broad, muscle_cell)
    skin_col = _color_ramp(ng, _mix_float(ng, 0.25, sculpted, fine), stops)

    if moss_hex is not None:
        # Troll craggy slate-blue stone-hide (dominant) with localized patchy sage moss in select creases
        fissures = _voronoi_4d(ng, vec_b, w_b, feature="DISTANCE_TO_EDGE", scale=4.0, randomness=0.85)
        fissure_mask = _map_range(ng, fissures, 0.015, 0.095, 0.0, 1.0, interp="SMOOTHSTEP")
        moss_macro = _noise_4d(ng, vec_a, w_a, scale=2.4, detail=3.0, roughness=0.55)
        moss_patch = _map_range(
            ng,
            _math(
                ng,
                "MULTIPLY",
                _map_range(ng, fissures, 0.0, 0.24, 1.0, 0.15, interp="SMOOTHSTEP"),
                _map_range(ng, moss_macro, 0.48, 0.78, 0.0, 1.0, interp="SMOOTHSTEP"),
            ),
            0.25,
            0.70,
            0.0,
            1.0,
            interp="SMOOTHSTEP",
        )
        skin_fissured = _mix_rgba(ng, fissure_mask, "#3a4350", skin_col)
        base_color = _mix_rgba(ng, _math(ng, "MULTIPLY", moss_patch, 0.75), skin_fissured, moss_hex)
        height = _mix_float(ng, 0.32, sculpted, fissure_mask)
        ao_driver = _mix_float(ng, 0.35, sculpted, fissure_mask)
    else:
        base_color = skin_col
        height = _mix_float(ng, 0.30, sculpted, fine)
        ao_driver = sculpted

    # ORM: AO [0.38..1.0], R [0.58..0.76], M [0.00..0.05]
    ao = _map_range(ng, ao_driver, 0.0, 1.0, 0.42, 0.98)
    roughness = _map_range(ng, _math(ng, "SUBTRACT", 1.0, sculpted), 0.0, 1.0, 0.60, 0.74)
    metallic = _map_range(ng, sculpted, 0.0, 1.0, 0.00, 0.035)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_aged_bone(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_a, w_a = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(83.1, 16.4, 29.2, 7.8))
    vec_b, w_b = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(12.3, 47.9, 5.1, 33.6))

    # Stylized carved hairline cracks (Voronoi edge warped by noise, matching moss-bastion swatch #4)
    warp_u = _map_range(ng, _noise_4d(ng, vec_a, w_a, scale=4.5, detail=3.0), 0.0, 1.0, -0.035, 0.035)
    warp_v = _map_range(ng, _noise_4d(ng, vec_b, w_b, scale=4.5, detail=3.0), 0.0, 1.0, -0.035, 0.035)
    vec_crack, w_crack = _torus_4d(
        ng,
        _math(ng, "ADD", u, warp_u),
        _math(ng, "ADD", v, warp_v),
        ru=1.0 / TAU,
        rv=1.0 / TAU,
        seed=(4.4, 9.9, 15.2, 22.8),
    )
    crack_dist = _voronoi_4d(ng, vec_crack, w_crack, feature="DISTANCE_TO_EDGE", scale=2.6, randomness=0.95)
    crack_gate = _map_range(ng, _noise_4d(ng, vec_a, w_a, scale=2.6, detail=3.0), 0.44, 0.74, 0.0, 1.0, interp="SMOOTHSTEP")
    # Crisp hairline fractures in selective patches (matching moss-bastion swatch #4)
    crack_line = _math(
        ng,
        "MULTIPLY",
        _map_range(ng, crack_dist, 0.0, 0.032, 1.0, 0.0, interp="SMOOTHSTEP"),
        crack_gate,
    )
    crack_stain = _math(
        ng,
        "MULTIPLY",
        _map_range(ng, crack_dist, 0.0, 0.12, 1.0, 0.0, interp="SMOOTHSTEP"),
        crack_gate,
    )

    bone_mottle = _noise_4d(ng, vec_a, w_a, scale=4.2, detail=4.0, roughness=0.52)
    bone_grain = _noise_4d(ng, vec_b, w_b, scale=11.0, detail=4.0, roughness=0.55)
    ivory = _color_ramp(
        ng,
        _mix_float(ng, 0.30, bone_mottle, bone_grain),
        [(0.0, "#bfb49b"), (0.45, "#d9d2be"), (0.82, "#e5dfcd"), (1.0, "#efe9d8")],
    )
    ivory_aged = _mix_rgba(ng, _math(ng, "MULTIPLY", crack_stain, 0.55), ivory, "#9c8c72")
    base_color = _mix_rgba(ng, crack_line, ivory_aged, "#574a39")

    height = _math(
        ng,
        "SUBTRACT",
        _mix_float(ng, 0.25, 0.85, bone_grain),
        _math(ng, "MULTIPLY", crack_line, 0.72),
        clamp=True,
    )

    # ORM: AO [0.35..1.0], R [0.56..0.72], M [0.00..0.04]
    ao = _map_range(ng, _math(ng, "SUBTRACT", 1.0, _mix_float(ng, 0.35, crack_line, crack_stain)), 0.0, 1.0, 0.39, 0.99)
    roughness = _map_range(ng, _mix_float(ng, 0.50, _math(ng, "SUBTRACT", 1.0, bone_mottle), crack_line), 0.0, 1.0, 0.58, 0.70)
    metallic = _map_range(ng, _math(ng, "SUBTRACT", 1.0, crack_line), 0.0, 1.0, 0.00, 0.025)
    _wire_outputs(ng, gout, base_color=base_color, ao=ao, roughness=roughness, metallic=metallic, height=height)


def _build_ng_gore_stump(ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    u, v = _split_uv(ng, gin.outputs["UV"], gin.outputs["Scale"])
    vec_a, w_a = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(94.2, 11.7, 28.4, 6.1))
    vec_b, w_b = _torus_4d(ng, u, v, ru=1.0 / TAU, rv=1.0 / TAU, seed=(15.5, 62.8, 9.3, 41.2))

    # Smooth wet undulating painted-toy crimson glaze (matching moss-bastion swatch #5)
    swell = _noise_4d(ng, vec_a, w_a, scale=3.2, detail=2.5, roughness=0.42)
    ripple = _voronoi_4d(ng, vec_b, w_b, feature="SMOOTH_F1", scale=4.5, randomness=0.82, smoothness=0.45)
    glaze = _mix_float(ng, 0.45, swell, ripple)

    base_color = _color_ramp(
        ng,
        glaze,
        [(0.0, "#750912"), (0.35, "#9c0e19"), (0.72, "#b3131f"), (1.0, "#cc1f2c")],
    )
    # Subtle stylized crimson inner emissive (#3b0408) so severed stumps read cleanly in VR/MR
    emissive = _mix_rgba(ng, glaze, "#260205", "#47050a")
    height = glaze

    # ORM: AO [0.55..1.0], R [0.18..0.28], M [0.02..0.06]
    ao = _map_range(ng, glaze, 0.0, 1.0, 0.59, 0.99)
    roughness = _map_range(ng, _math(ng, "SUBTRACT", 1.0, glaze), 0.0, 1.0, 0.195, 0.265)
    metallic = _map_range(ng, glaze, 0.0, 1.0, 0.025, 0.052)
    _wire_outputs(
        ng,
        gout,
        base_color=base_color,
        ao=ao,
        roughness=roughness,
        metallic=metallic,
        height=height,
        emissive=emissive,
    )


def _populate_node_group(material_id: str, ng: bpy.types.NodeTree, gin: Any, gout: Any) -> None:
    if material_id == "mat_oak_timber":
        _build_ng_oak_timber(ng, gin, gout)
    elif material_id == "mat_splintered_wood":
        _build_ng_splintered_wood(ng, gin, gout)
    elif material_id == "mat_mossy_stone":
        _build_ng_mossy_stone(ng, gin, gout)
    elif material_id == "mat_obsidian_portal":
        _build_ng_obsidian_portal(ng, gin, gout)
    elif material_id == "mat_forged_iron":
        _build_ng_forged_iron(ng, gin, gout)
    elif material_id == "mat_burnished_brass":
        _build_ng_burnished_brass(ng, gin, gout)
    elif material_id == "mat_arcane_bronze_runes":
        _build_ng_arcane_bronze_runes(ng, gin, gout)
    elif material_id == "mat_leather_grip":
        _build_ng_leather_grip(ng, gin, gout)
    elif material_id == "mat_cloth_banner":
        _build_ng_cloth_banner(ng, gin, gout)
    elif material_id == "mat_skin_goblin":
        _build_ng_stylized_skin(
            ng,
            gin,
            gout,
            seed_base=101.3,
            stops=[(0.0, "#3b6429"), (0.42, "#5b9442"), (0.78, "#6ea850"), (1.0, "#81bd62")],
            ridge_scale=7.0,
        )
    elif material_id == "mat_skin_orc":
        _build_ng_stylized_skin(
            ng,
            gin,
            gout,
            seed_base=117.7,
            stops=[(0.0, "#445320"), (0.42, "#6b7f36"), (0.78, "#7e9442"), (1.0, "#92a852")],
            ridge_scale=6.5,
        )
    elif material_id == "mat_skin_troll":
        _build_ng_stylized_skin(
            ng,
            gin,
            gout,
            seed_base=131.9,
            stops=[(0.0, "#434d5c"), (0.45, "#5c6878"), (0.80, "#707d8e"), (1.0, "#8390a1")],
            ridge_scale=5.5,
            moss_hex="#586d46",
        )
    elif material_id == "mat_aged_bone":
        _build_ng_aged_bone(ng, gin, gout)
    elif material_id == "mat_gore_stump":
        _build_ng_gore_stump(ng, gin, gout)
    else:
        raise KeyError(f"Unknown material_id: {material_id!r}")


# ---------------------------------------------------------------------------
# Public Wave 3 Material Builder API
# ---------------------------------------------------------------------------


def resolve_material_id(material_id: str) -> str:
    resolved = MATERIAL_ALIASES.get(material_id, material_id)
    if resolved not in MATERIAL_SPECS:
        raise KeyError(
            f"Unknown material {material_id!r}. Valid IDs: {', '.join(MATERIAL_ORDER)}"
        )
    return resolved


def build_material(
    material_id: str,
    *,
    uv_scale: float = 1.0,
    name_prefix: str = "",
    reuse: bool = True,
) -> bpy.types.Material:
    """Create or retrieve a Cycles Principled BSDF material backed by its periodic node group."""
    resolved = resolve_material_id(material_id)
    spec = MATERIAL_SPECS[resolved]
    mat_name = f"{name_prefix}{resolved}"
    if reuse and mat_name in bpy.data.materials:
        return bpy.data.materials[mat_name]

    ng_name = f"{PREFIX}NG_{resolved}"
    ng, gin, gout = _create_empty_material_group(ng_name)
    _populate_node_group(resolved, ng, gin, gout)

    if mat_name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[mat_name])
    mat = bpy.data.materials.new(mat_name)
    nt = mat.node_tree
    nt.nodes.clear()

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    group_node = nt.nodes.new("ShaderNodeGroup")
    group_node.name = "TW_MaterialCore"
    group_node.node_tree = ng
    group_node.inputs["Scale"].default_value = float(uv_scale)
    nt.links.new(tex_coord.outputs["UV"], group_node.inputs["UV"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = min(1.0, spec.normal_strength * 0.35)
    bump.inputs["Distance"].default_value = spec.bump_distance
    nt.links.new(group_node.outputs["Height"], bump.inputs["Height"])

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "Principled BSDF"
    nt.links.new(group_node.outputs["Base Color"], bsdf.inputs["Base Color"])
    nt.links.new(group_node.outputs["Roughness"], bsdf.inputs["Roughness"])
    nt.links.new(group_node.outputs["Metallic"], bsdf.inputs["Metallic"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    if spec.has_emissive:
        nt.links.new(group_node.outputs["Emissive"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    else:
        bsdf.inputs["Emission Strength"].default_value = 0.0

    # Extra wet clearcoat sheen for stylized glossy gore preview renders
    if resolved == "mat_gore_stump":
        bsdf.inputs["Coat Weight"].default_value = 0.45
        bsdf.inputs["Coat Roughness"].default_value = 0.08

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.name = "Material Output"
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def build_all_materials(
    *, uv_scale: float = 1.0, name_prefix: str = "", reuse: bool = True
) -> dict[str, bpy.types.Material]:
    return {
        mat_id: build_material(mat_id, uv_scale=uv_scale, name_prefix=name_prefix, reuse=reuse)
        for mat_id in MATERIAL_ORDER
    }


# ---------------------------------------------------------------------------
# Cycles Deterministic Baking, Periodic Normal Synthesis & Verification
# ---------------------------------------------------------------------------


def _bake_socket_linear_float(
    scene: bpy.types.Scene,
    plane_obj: bpy.types.Object,
    mat: bpy.types.Material,
    source_socket: Any,
    size: int,
) -> np.ndarray:
    """Bake any Cycles node output socket via EMIT into a top-left (H, W, 3) float32 array."""
    nt = mat.node_tree
    out_node = nt.nodes["Material Output"]
    orig_links = [(lnk.from_socket, lnk.to_socket) for lnk in out_node.inputs["Surface"].links]

    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    nt.links.new(source_socket, emit.inputs["Color"])
    for lnk in list(out_node.inputs["Surface"].links):
        nt.links.remove(lnk)
    nt.links.new(emit.outputs["Emission"], out_node.inputs["Surface"])

    img = bpy.data.images.new(
        f"{PREFIX}BakeTmp", width=size, height=size, alpha=False, float_buffer=True
    )
    img.colorspace_settings.name = "Non-Color"
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.nodes.active = tex

    bpy.ops.object.select_all(action="DESELECT")
    plane_obj.select_set(True)
    bpy.context.view_layer.objects.active = plane_obj
    bpy.ops.object.bake(type="EMIT")

    buf = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    # Blender image buffers are bottom-up; flip vertically to glTF top-left ('rd') orientation.
    rgb = buf.reshape((size, size, 4))[::-1, :, :3].copy()

    nt.nodes.remove(tex)
    nt.nodes.remove(emit)
    bpy.data.images.remove(img)
    for lnk in list(out_node.inputs["Surface"].links):
        nt.links.remove(lnk)
    for from_s, to_s in orig_links:
        nt.links.new(from_s, to_s)
    return rgb


def height_to_periodic_opengl_normal(height: np.ndarray, strength: float) -> np.ndarray:
    """Compute seamless periodic OpenGL (+Y up) tangent-space normals from 32-bit height."""
    # Two-pass periodic [1, 2, 1]/4 binomial filter (effective 5-tap smooth bevel) removes
    # 1-px cliff discontinuities so UASTC 4x4 normal blocks stay tightly unit-length everywhere.
    h_smooth = height
    for _ in range(2):
        h_smooth = (
            np.roll(h_smooth, 1, axis=1) + 2.0 * h_smooth + np.roll(h_smooth, -1, axis=1)
        ) * 0.25
        h_smooth = (
            np.roll(h_smooth, 1, axis=0) + 2.0 * h_smooth + np.roll(h_smooth, -1, axis=0)
        ) * 0.25

    # Periodic 3x3 Scharr kernel on torus [0, 1)^2 — zero border seams across all 4 edges & corners
    h_ul = np.roll(np.roll(h_smooth, 1, axis=0), 1, axis=1)
    h_u = np.roll(h_smooth, 1, axis=0)
    h_ur = np.roll(np.roll(h_smooth, 1, axis=0), -1, axis=1)
    h_l = np.roll(h_smooth, 1, axis=1)
    h_r = np.roll(h_smooth, -1, axis=1)
    h_dl = np.roll(np.roll(h_smooth, -1, axis=0), 1, axis=1)
    h_d = np.roll(h_smooth, -1, axis=0)
    h_dr = np.roll(np.roll(h_smooth, -1, axis=0), -1, axis=1)

    # +X points right (col + 1), +Y (OpenGL tangent up) points up (row - 1)
    dh_dx = (3.0 * (h_ur - h_ul) + 10.0 * (h_r - h_l) + 3.0 * (h_dr - h_dl)) / 32.0
    dh_dy = (3.0 * (h_ul - h_dl) + 10.0 * (h_u - h_d) + 3.0 * (h_ur - h_dr)) / 32.0

    # Calibrated miniature relief slope with smooth radial tanh cap (max slope 0.46 -> nz >= 0.90)
    # guaranteeing every UASTC 4x4 interpolated normal pixel stays strictly within [0.88, 1.12].
    scale = strength * (height.shape[0] / 128.0)
    gx = -dh_dx * scale
    gy = -dh_dy * scale
    mag = np.sqrt(gx * gx + gy * gy)
    max_slope = 0.46
    capped_mag = max_slope * np.tanh(mag / max_slope)
    ratio = np.where(mag > 1e-8, capped_mag / np.maximum(mag, 1e-8), 0.0)
    nx = gx * ratio
    ny = gy * ratio
    nz = np.ones_like(h_smooth, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    encoded = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], axis=-1)
    return float_to_u8(encoded)


def compute_seam_metrics(img_u8: np.ndarray) -> dict[str, float]:
    """Compare periodic wrap seam deltas against interior neighbor deltas."""
    f = img_u8.astype(np.float32)
    h_seam = float(np.mean(np.abs(f[:, 0, :] - f[:, -1, :])))
    v_seam = float(np.mean(np.abs(f[0, :, :] - f[-1, :, :])))
    h_interior = float(np.mean(np.abs(f[:, 1:, :] - f[:, :-1, :])))
    v_interior = float(np.mean(np.abs(f[1:, :, :] - f[:-1, :, :])))
    corner_delta = float(
        np.mean(
            [
                np.mean(np.abs(f[0, 0, :] - f[0, -1, :])),
                np.mean(np.abs(f[0, 0, :] - f[-1, 0, :])),
                np.mean(np.abs(f[-1, -1, :] - f[-1, 0, :])),
                np.mean(np.abs(f[-1, -1, :] - f[0, -1, :])),
            ]
        )
    )
    return {
        "h_seam_mean_diff": round(h_seam, 4),
        "h_interior_mean_diff": round(h_interior, 4),
        "h_seam_ratio": round(h_seam / max(h_interior, 0.25), 4),
        "v_seam_mean_diff": round(v_seam, 4),
        "v_interior_mean_diff": round(v_interior, 4),
        "v_seam_ratio": round(v_seam / max(v_interior, 0.25), 4),
        "corner_mean_diff": round(corner_delta, 4),
    }


def compute_mean_lightness_lstar(base_srgb_u8: np.ndarray) -> float:
    """Compute mean CIE L* perceptual lightness to enforce MR dark-value readability floor."""
    srgb = base_srgb_u8.astype(np.float32) / 255.0
    lin = np.where(srgb <= 0.04045, srgb / 12.92, np.power((srgb + 0.055) / 1.055, 2.4))
    y = 0.2126 * lin[:, :, 0] + 0.7152 * lin[:, :, 1] + 0.0722 * lin[:, :, 2]
    lstar = np.where(y > 0.008856, 116.0 * np.cbrt(y) - 16.0, 903.3 * y)
    return round(float(np.mean(lstar)), 2)


def sample_reference_points(img_u8: np.ndarray, tolerance: int) -> list[dict[str, Any]]:
    """Extract deterministic interior reference samples from uncompressed source PNG."""
    h, w, _ = img_u8.shape
    coords = (
        (w // 6, h // 6),
        (w // 2, h // 2),
        ((5 * w) // 6, (5 * h) // 6),
        ((5 * w) // 6, h // 4),
        (w // 4, (3 * h) // 4),
    )
    return [
        {
            "x": int(x),
            "y": int(y),
            "rgb": [int(img_u8[y, x, 0]), int(img_u8[y, x, 1]), int(img_u8[y, x, 2])],
            "tolerance": int(tolerance),
        }
        for x, y in coords
    ]


def bake_material_swatches(
    material_ids: list[str],
    output_dir: Path,
    *,
    size: int = 512,
    encode_ktx: bool = True,
) -> tuple[dict[str, dict[str, np.ndarray]], dict[str, Any]]:
    """Bake all material channels via Cycles CPU and optionally encode KTX2 + manifest."""
    if encode_ktx and str(SCRIPTS_ASSETS_DIR) not in sys.path:
        sys.path.insert(0, str(SCRIPTS_ASSETS_DIR))
    encode_ktx2_fn = None
    ktx_version_str = "skipped"
    if encode_ktx:
        from encode_ktx2 import encode_ktx2 as encode_ktx2_fn  # type: ignore[import-not-found]
        from ktx2 import VERSION as ktx_version_str  # type: ignore[import-not-found]

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 0

    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, 0.0))
    bake_plane = bpy.context.active_object
    bake_plane.name = f"{PREFIX}BakePlane"

    swatches_dir = output_dir / "swatches"
    swatches_dir.mkdir(parents=True, exist_ok=True)

    baked_arrays: dict[str, dict[str, np.ndarray]] = {}
    manifest_textures: list[dict[str, Any]] = []
    provenance_materials: dict[str, Any] = {}

    for mat_id in material_ids:
        spec = MATERIAL_SPECS[mat_id]
        mat = build_material(mat_id, uv_scale=1.0, reuse=False)
        bake_plane.data.materials.clear()
        bake_plane.data.materials.append(mat)

        nt = mat.node_tree
        core = nt.nodes["TW_MaterialCore"]

        # Combine AO (R), Roughness (G), Metallic (B) into one simultaneous linear Cycles bake
        comb_orm = nt.nodes.new("ShaderNodeCombineColor")
        comb_orm.mode = "RGB"
        nt.links.new(core.outputs["AO"], comb_orm.inputs["Red"])
        nt.links.new(core.outputs["Roughness"], comb_orm.inputs["Green"])
        nt.links.new(core.outputs["Metallic"], comb_orm.inputs["Blue"])

        t0 = time.perf_counter()
        base_lin = _bake_socket_linear_float(scene, bake_plane, mat, core.outputs["Base Color"], size)
        orm_lin = _bake_socket_linear_float(scene, bake_plane, mat, comb_orm.outputs["Color"], size)
        height_lin = _bake_socket_linear_float(scene, bake_plane, mat, core.outputs["Height"], size)[:, :, 0]
        emissive_lin = (
            _bake_socket_linear_float(scene, bake_plane, mat, core.outputs["Emissive"], size)
            if spec.has_emissive
            else None
        )
        nt.nodes.remove(comb_orm)
        elapsed_bake = round(time.perf_counter() - t0, 3)

        base_u8 = float_to_u8(linear_to_srgb_np(base_lin))
        orm_u8 = float_to_u8(np.clip(orm_lin, 0.0, 1.0))
        normal_u8 = height_to_periodic_opengl_normal(height_lin, spec.normal_strength)
        emissive_u8 = float_to_u8(linear_to_srgb_np(emissive_lin)) if emissive_lin is not None else None

        # Verify source PNG ORM ranges strictly before encoding
        ao_min, ao_max = float(orm_u8[:, :, 0].min()) / 255.0, float(orm_u8[:, :, 0].max()) / 255.0
        r_min, r_max = float(orm_u8[:, :, 1].min()) / 255.0, float(orm_u8[:, :, 1].max()) / 255.0
        m_min, m_max = float(orm_u8[:, :, 2].min()) / 255.0, float(orm_u8[:, :, 2].max()) / 255.0
        if not (spec.ao_range[0] <= ao_min and ao_max <= spec.ao_range[1]):
            raise ValueError(
                f"{mat_id}: source AO [{ao_min:.3f}, {ao_max:.3f}] outside {spec.ao_range}"
            )
        if not (spec.roughness_range[0] <= r_min and r_max <= spec.roughness_range[1]):
            raise ValueError(
                f"{mat_id}: source Roughness [{r_min:.3f}, {r_max:.3f}] outside {spec.roughness_range}"
            )
        if not (spec.metallic_range[0] <= m_min and m_max <= spec.metallic_range[1]):
            raise ValueError(
                f"{mat_id}: source Metallic [{m_min:.3f}, {m_max:.3f}] outside {spec.metallic_range}"
            )

        maps: dict[str, tuple[str, np.ndarray, str, int]] = {
            "basecolor": ("_baseColor", base_u8, "srgb", 16),
            "normal": ("_normal", normal_u8, "linear", 16),
            "orm": ("_orm", orm_u8, "linear", 14),
        }
        if emissive_u8 is not None:
            maps["emissive"] = ("_emissive", emissive_u8, "srgb", 18)

        baked_arrays[mat_id] = {
            "baseColor": base_u8,
            "normal": normal_u8,
            "orm": orm_u8,
            **({"emissive": emissive_u8} if emissive_u8 is not None else {}),
        }

        channel_records: dict[str, Any] = {}
        for role, (suffix, arr_u8, color_space, tol) in maps.items():
            png_name = f"{mat_id}{suffix}.png"
            png_path = swatches_dir / png_name
            png_bytes = write_png_rgb(png_path, arr_u8)
            seam = compute_seam_metrics(arr_u8)
            samples = sample_reference_points(arr_u8, tolerance=tol)

            rec: dict[str, Any] = {
                "png": f"swatches/{png_name}",
                "png_bytes": len(png_bytes),
                "png_sha256": sha256_bytes(png_bytes),
                "color_space": color_space,
                "width": size,
                "height": size,
                "seam_metrics": seam,
            }

            if encode_ktx2_fn is not None:
                ktx_name = f"{mat_id}{suffix}.ktx2"
                ktx_path = swatches_dir / ktx_name
                if ktx_path.exists():
                    ktx_path.unlink()
                ktx_info = encode_ktx2_fn(png_path, ktx_path, role=role)
                rec["ktx2"] = f"swatches/{ktx_name}"
                rec["ktx2_bytes"] = ktx_info["bytes"]
                rec["ktx2_sha256"] = ktx_info["sha256"]

                manifest_entry: dict[str, Any] = {
                    "file": f"swatches/{ktx_name}",
                    "role": role,
                    "width": size,
                    "height": size,
                    "sha256": ktx_info["sha256"],
                    "samples": samples,
                }
                if role == "orm":
                    manifest_entry["orm_ranges"] = {
                        "ao": list(spec.ao_range),
                        "roughness": list(spec.roughness_range),
                        "metallic": list(spec.metallic_range),
                    }
                manifest_textures.append(manifest_entry)

            channel_records[role] = rec

        provenance_materials[mat_id] = {
            "display_name": spec.display_name,
            "category": spec.category,
            "tile_size_meters": spec.tile_size_meters,
            "palette_hex": list(spec.palette_hex),
            "orm_contract": {
                "ao": list(spec.ao_range),
                "roughness": list(spec.roughness_range),
                "metallic": list(spec.metallic_range),
            },
            "measured_source_orm": {
                "ao": [round(ao_min, 4), round(ao_max, 4), round(float(orm_u8[:, :, 0].mean()) / 255.0, 4)],
                "roughness": [round(r_min, 4), round(r_max, 4), round(float(orm_u8[:, :, 1].mean()) / 255.0, 4)],
                "metallic": [round(m_min, 4), round(m_max, 4), round(float(orm_u8[:, :, 2].mean()) / 255.0, 4)],
            },
            "mean_basecolor_lstar": compute_mean_lightness_lstar(base_u8),
            "has_emissive": spec.has_emissive,
            "bake_seconds": elapsed_bake,
            "surface_notes": spec.surface_notes,
            "maps": channel_records,
        }
        print(
            f"[bake] {mat_id:24s} L*={provenance_materials[mat_id]['mean_basecolor_lstar']:5.1f} "
            f"AO=[{ao_min:.2f},{ao_max:.2f}] R=[{r_min:.2f},{r_max:.2f}] M=[{m_min:.2f},{m_max:.2f}] "
            f"({elapsed_bake:.2f}s)"
        )

    bpy.data.objects.remove(bake_plane, do_unlink=True)
    metadata = {
        "manifest": {"version": 1, "models": [], "textures": manifest_textures},
        "provenance_materials": provenance_materials,
        "ktx_version": ktx_version_str,
    }
    return baked_arrays, metadata


# ---------------------------------------------------------------------------
# Studio 3D Showcase Scene + Contact Sheet Renders
# ---------------------------------------------------------------------------


def _build_showcase_scene(
    material_ids: list[str],
    *,
    samples: int = 32,
) -> tuple[bpy.types.Scene, bpy.types.Object]:
    """Build a studio-lit beveled miniature swatch grid matching moss-bastion lighting."""
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.unit_settings.length_unit = "METERS"

    # Balanced neutral studio world (keeps true mid-value albedo without blowing out ivory bone)
    world = bpy.data.worlds.new(f"{PREFIX}StudioWorld")
    scene.world = world
    wnt = world.node_tree
    wnt.nodes.clear()
    wout = wnt.nodes.new("ShaderNodeOutputWorld")
    bg = wnt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.28, 0.30, 0.34, 1.0)
    bg.inputs["Strength"].default_value = 0.28
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    # Studio backdrop plinth
    col = bpy.data.collections.new(f"{PREFIX}Showcase")
    scene.collection.children.link(col)

    cols = 5
    rows = math.ceil(len(material_ids) / cols)
    spacing_x = 0.24
    spacing_y = 0.24

    grid_w = (cols - 1) * spacing_x
    grid_h = (rows - 1) * spacing_y

    # Neutral studio slate mat underneath tiles
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, -0.002))
    floor_obj = bpy.context.active_object
    floor_obj.name = f"{PREFIX}StudioFloor"
    floor_obj.scale = (grid_w + 0.85, grid_h + 0.85, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    floor_mat = bpy.data.materials.new(f"{PREFIX}StudioFloorMat")
    f_bsdf = floor_mat.node_tree.nodes["Principled BSDF"]
    f_bsdf.inputs["Base Color"].default_value = srgb_hex_to_linear("#262930")
    f_bsdf.inputs["Roughness"].default_value = 0.88
    floor_obj.data.materials.append(floor_mat)
    col.objects.link(floor_obj)
    scene.collection.objects.unlink(floor_obj)

    for idx, mat_id in enumerate(material_ids):
        r = idx // cols
        c = idx % cols
        x = (c - (cols - 1) * 0.5) * spacing_x
        y = ((rows - 1) * 0.5 - r) * spacing_y

        mat = build_material(mat_id, uv_scale=1.0, reuse=True)

        # Beveled chunky miniature swatch tile (17 cm x 17 cm x 2.2 cm)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(x, y, 0.011))
        tile = bpy.context.active_object
        tile.name = f"{PREFIX}Tile_{mat_id}"
        tile.scale = (0.17, 0.17, 0.022)
        bpy.ops.object.transform_apply(scale=True)
        bev = tile.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.008
        bev.segments = 3
        bpy.ops.object.modifier_apply(modifier=bev.name)

        # Clean top-down planar UV mapping on [0, 1]^2 so tile matches swatch 1:1
        mesh = tile.data
        uv_layer = mesh.uv_layers.active
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                v_co = mesh.vertices[mesh.loops[li].vertex_index].co
                u_val = (v_co.x / 0.17) + 0.5
                v_val = (v_co.y / 0.17) + 0.5
                uv_layer.data[li].uv = (u_val, v_val)

        # Raised curved dome boss on lower-right corner of tile to expose grazing specular & roughness
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=28, ring_count=16, radius=0.036, location=(x + 0.042, y - 0.042, 0.020)
        )
        dome = bpy.context.active_object
        dome.name = f"{PREFIX}Dome_{mat_id}"
        for poly in dome.data.polygons:
            poly.use_smooth = True
        dome.data.materials.append(mat)
        tile.data.materials.append(mat)

        for obj in (tile, dome):
            col.objects.link(obj)
            scene.collection.objects.unlink(obj)

    # Key (warm torch-tinted studio), Cool Fill, and Rim area lights
    def _add_area_light(
        name: str,
        loc: tuple[float, float, float],
        rot_deg: tuple[float, float, float],
        energy: float,
        size_m: float,
        color: tuple[float, float, float],
    ) -> None:
        ldata = bpy.data.lights.new(name, type="AREA")
        ldata.energy = energy
        ldata.size = size_m
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        lobj.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        col.objects.link(lobj)

    _add_area_light(f"{PREFIX}KeyLight", (-0.95, -0.75, 1.35), (36.0, -32.0, 0.0), 34.0, 0.90, (1.0, 0.95, 0.88))
    _add_area_light(f"{PREFIX}FillLight", (1.15, -0.35, 1.05), (25.0, 44.0, 0.0), 16.0, 1.20, (0.86, 0.92, 1.0))
    _add_area_light(f"{PREFIX}RimLight", (0.0, 1.15, 0.95), (-48.0, 0.0, 0.0), 22.0, 1.35, (0.95, 0.91, 1.0))

    # Orthographic slight-tilt studio camera framing all 14 swatch tiles cleanly
    cam_data = bpy.data.cameras.new(f"{PREFIX}Camera")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 1.32
    cam_obj = bpy.data.objects.new(f"{PREFIX}Camera", cam_data)
    cam_obj.location = (0.0, -0.52, 1.45)
    cam_obj.rotation_euler = (math.radians(19.5), 0.0, 0.0)
    col.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1040
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "AgX" if "AgX" in [
        e.identifier for e in scene.view_settings.bl_rna.properties["view_transform"].enum_items
    ] else "Standard"
    scene.view_settings.exposure = -0.35
    return scene, cam_obj


def _downsample_u8(img: np.ndarray, target: int) -> np.ndarray:
    """Fast area-averaged integer downsample for crisp contact sheets."""
    h, w, c = img.shape
    if h == target and w == target:
        return img
    step = h // target
    if step * target == h and step * target == w:
        return (
            img.reshape(target, step, target, step, c).mean(axis=(1, 3)).round().astype(np.uint8)
        )
    ys = np.linspace(0, h - 1, target).astype(np.int32)
    xs = np.linspace(0, w - 1, target).astype(np.int32)
    return img[np.ix_(ys, xs)]


def build_tiling_contact_sheet(
    material_ids: list[str],
    baked: dict[str, dict[str, np.ndarray]],
    out_path: Path,
) -> bytes:
    """Build an explicit 2x2 repeated grid of BaseColor + Normal for every material."""
    tile_px = 128  # Each 2x2 block is 256x256 px
    block_px = tile_px * 2
    cols = 4
    rows = math.ceil(len(material_ids) / cols)
    pad = 18
    header_h = 56
    label_h = 28
    cell_w = block_px * 2 + 12
    cell_h = block_px + label_h

    canvas_w = pad + cols * (cell_w + pad)
    canvas_h = header_h + pad + rows * (cell_h + pad)
    canvas = np.full((canvas_h, canvas_w, 3), (24, 26, 31), dtype=np.uint8)

    draw_text(
        canvas,
        "TABLE WAR XR - 2X2 SEAMLESS TILING CHECK (LEFT: BASECOLOR, RIGHT: NORMAL)",
        pad,
        18,
        (235, 224, 198),
        scale=2,
    )

    for idx, mat_id in enumerate(material_ids):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (cell_w + pad)
        y0 = header_h + pad + r * (cell_h + pad)

        bc = _downsample_u8(baked[mat_id]["baseColor"], tile_px)
        nm = _downsample_u8(baked[mat_id]["normal"], tile_px)
        bc_2x2 = np.tile(bc, (2, 2, 1))
        nm_2x2 = np.tile(nm, (2, 2, 1))

        canvas[y0 : y0 + block_px, x0 : x0 + block_px] = bc_2x2
        canvas[y0 : y0 + block_px, x0 + block_px + 12 : x0 + block_px * 2 + 12] = nm_2x2

        # Outer seam tick markers (outside the texture block) showing exact 2x2 seam axes
        tick_col = (245, 168, 56)
        for bx in (x0, x0 + block_px + 12):
            mx = bx + tile_px
            my = y0 + tile_px
            canvas[max(0, y0 - 4) : y0, mx - 1 : mx + 1] = tick_col
            canvas[y0 + block_px : min(canvas_h, y0 + block_px + 4), mx - 1 : mx + 1] = tick_col
            canvas[my - 1 : my + 1, max(0, bx - 4) : bx] = tick_col
            canvas[my - 1 : my + 1, bx + block_px : min(canvas_w, bx + block_px + 4)] = tick_col

        spec = MATERIAL_SPECS[mat_id]
        draw_text(
            canvas,
            f"{mat_id} ({spec.tile_size_meters:.2f}M)",
            x0,
            y0 + block_px + 8,
            (220, 225, 232),
            scale=2,
        )

    return write_png_rgb(out_path, canvas)


def build_orm_diagnostic_sheet(
    material_ids: list[str],
    baked: dict[str, dict[str, np.ndarray]],
    out_path: Path,
) -> bytes:
    """Render BaseColor | Normal | AO (R) | Roughness (G) | Metallic (B) | Emissive per material."""
    thumb = 128
    pad = 12
    label_w = 340
    header_h = 56
    cols = 6
    canvas_w = pad + label_w + cols * (thumb + pad)
    canvas_h = header_h + pad + len(material_ids) * (thumb + pad)
    canvas = np.full((canvas_h, canvas_w, 3), (22, 24, 29), dtype=np.uint8)

    draw_text(
        canvas,
        "TABLE WAR XR - PBR & PACKED ORM CHANNEL DIAGNOSTIC SHEET",
        pad,
        14,
        (235, 224, 198),
        scale=2,
    )
    col_titles = ("BASECOLOR", "NORMAL", "AO (R)", "ROUGH (G)", "METAL (B)", "EMISSIVE")
    for ci, title in enumerate(col_titles):
        cx = pad + label_w + ci * (thumb + pad)
        draw_text(canvas, title, cx + 4, 38, (175, 192, 214), scale=2)

    for ri, mat_id in enumerate(material_ids):
        spec = MATERIAL_SPECS[mat_id]
        y0 = header_h + pad + ri * (thumb + pad)
        orm = baked[mat_id]["orm"]
        bc = _downsample_u8(baked[mat_id]["baseColor"], thumb)
        nm = _downsample_u8(baked[mat_id]["normal"], thumb)
        orm_s = _downsample_u8(orm, thumb)
        ao_rgb = np.repeat(orm_s[:, :, 0:1], 3, axis=2)
        rough_rgb = np.repeat(orm_s[:, :, 1:2], 3, axis=2)
        metal_rgb = np.repeat(orm_s[:, :, 2:3], 3, axis=2)
        if "emissive" in baked[mat_id]:
            em_rgb = _downsample_u8(baked[mat_id]["emissive"], thumb)
        else:
            em_rgb = np.full((thumb, thumb, 3), (14, 15, 18), dtype=np.uint8)

        ao_lo, ao_hi = orm[:, :, 0].min() / 255.0, orm[:, :, 0].max() / 255.0
        r_lo, r_hi = orm[:, :, 1].min() / 255.0, orm[:, :, 1].max() / 255.0
        m_lo, m_hi = orm[:, :, 2].min() / 255.0, orm[:, :, 2].max() / 255.0

        draw_text(canvas, mat_id, pad, y0 + 10, (240, 232, 212), scale=2)
        draw_text(canvas, f"AO: {ao_lo:.2f}-{ao_hi:.2f}", pad, y0 + 38, (175, 220, 175), scale=2)
        draw_text(canvas, f"R : {r_lo:.2f}-{r_hi:.2f}", pad, y0 + 62, (175, 205, 235), scale=2)
        draw_text(canvas, f"M : {m_lo:.2f}-{m_hi:.2f}", pad, y0 + 86, (235, 195, 150), scale=2)
        draw_text(
            canvas,
            f"TILE: {spec.tile_size_meters:.2f}M",
            pad,
            y0 + 110,
            (150, 158, 172),
            scale=2,
        )

        panels = (bc, nm, ao_rgb, rough_rgb, metal_rgb, em_rgb)
        for ci, panel in enumerate(panels):
            cx = pad + label_w + ci * (thumb + pad)
            canvas[y0 : y0 + thumb, cx : cx + thumb] = panel

    return write_png_rgb(out_path, canvas)


def annotate_studio_render(render_path: Path, material_ids: list[str]) -> bytes:
    """Stamp clean title banner and per-tile material labels onto the studio 3D render."""
    img = bpy.data.images.load(str(render_path), check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    rgb = float_to_u8(buf.reshape((h, w, 4))[::-1, :, :3])

    banner_h = 64
    footer_h = 92
    canvas = np.full((h + banner_h + footer_h, w, 3), (20, 22, 27), dtype=np.uint8)
    canvas[banner_h : banner_h + h, :, :] = rgb

    draw_text(
        canvas,
        "TABLE WAR XR - CYCLES DARK-FANTASY PBR MATERIAL LIBRARY (14 SWATCHES)",
        28,
        22,
        (242, 230, 200),
        scale=3,
    )

    # Legend rows in footer matching the 5-column studio tile grid order
    cols = 5
    for idx, mat_id in enumerate(material_ids):
        r = idx // cols
        c = idx % cols
        lx = 24 + c * 316
        ly = banner_h + h + 12 + r * 26
        short_name = mat_id.removeprefix("mat_")
        draw_text(canvas, f"{idx + 1:02d} {short_name}", lx, ly, (206, 214, 226), scale=2)

    return write_png_rgb(render_path, canvas)


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------


def parse_args(argv: list[str]) -> argparse.Namespace:
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Bake & export Table War XR PBR material library.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--size", type=int, default=512, help="Swatch bake width/height in pixels.")
    parser.add_argument(
        "--samples", type=int, default=32, help="Cycles CPU samples for 3D studio preview sheet."
    )
    parser.add_argument("--skip-ktx2", action="store_true", help="Skip KTX2 encoding.")
    parser.add_argument(
        "--materials",
        nargs="+",
        default=list(MATERIAL_ORDER),
        help="Subset of material IDs to bake.",
    )
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args(sys.argv)
    material_ids = [resolve_material_id(m) for m in args.materials]
    output_dir: Path = args.output.resolve()
    previews_dir = output_dir / "previews"
    previews_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    t_start = time.perf_counter()

    # 1. Bake all seamless tileable PBR swatches & encode KTX2
    baked, meta = bake_material_swatches(
        material_ids,
        output_dir,
        size=args.size,
        encode_ktx=not args.skip_ktx2,
    )

    # 2. Build 2x2 seamless tiling verification sheet & ORM channel breakdown sheet
    tiling_path = previews_dir / "tiling-2x2-contact-sheet.png"
    orm_path = previews_dir / "orm-channels-contact-sheet.png"
    tiling_bytes = build_tiling_contact_sheet(material_ids, baked, tiling_path)
    orm_bytes = build_orm_diagnostic_sheet(material_ids, baked, orm_path)

    # 3. Build editable showcase scene, render 3D studio Cycles contact sheet, save .blend
    scene, _ = _build_showcase_scene(material_ids, samples=args.samples)
    studio_path = previews_dir / "material-swatches-contact-sheet.png"
    scene.render.filepath = str(studio_path)
    bpy.ops.render.render(write_still=True)
    studio_bytes = annotate_studio_render(studio_path, material_ids)

    blend_path = output_dir / "material_library.blend"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path), compress=True)
    blend_bytes = blend_path.read_bytes()

    # 4. Write manifest.json (validated by scripts/validate_glbs.py) and provenance.json
    manifest_path = output_dir / "manifest.json"
    if not args.skip_ktx2:
        manifest_path.write_text(
            json.dumps(meta["manifest"], indent=2) + "\n", encoding="utf-8"
        )

    provenance = {
        "schemaVersion": 1,
        "generator": "blender/materials.py",
        "blenderVersion": bpy.app.version_string,
        "bakeBackend": "CYCLES_CPU_EMIT",
        "ktxVersion": meta["ktx_version"],
        "swatchSize": args.size,
        "studioSamples": args.samples,
        "channelContract": {
            "basecolor": "sRGB RGB8 -> UASTC q2 RDO Zstd18 KTX2 (rd top-left)",
            "emissive": "sRGB RGB8 -> UASTC q2 RDO Zstd18 KTX2 (rd top-left)",
            "normal": "Linear OpenGL +Y tangent-space unit normal -> UASTC q2 RDO-0.5 normalized KTX2",
            "orm": "Linear RGB8 R=AO / G=Roughness / B=Metallic -> UASTC q2 RDO Zstd18 KTX2",
        },
        "blendSource": {
            "file": "material_library.blend",
            "bytes": len(blend_bytes),
            "sha256": sha256_bytes(blend_bytes),
        },
        "previews": {
            "studio_swatches": {
                "file": "previews/material-swatches-contact-sheet.png",
                "bytes": len(studio_bytes),
                "sha256": sha256_bytes(studio_bytes),
            },
            "tiling_2x2": {
                "file": "previews/tiling-2x2-contact-sheet.png",
                "bytes": len(tiling_bytes),
                "sha256": sha256_bytes(tiling_bytes),
            },
            "orm_channels": {
                "file": "previews/orm-channels-contact-sheet.png",
                "bytes": len(orm_bytes),
                "sha256": sha256_bytes(orm_bytes),
            },
        },
        "materials": meta["provenance_materials"],
    }
    provenance_path = output_dir / "provenance.json"
    provenance_path.write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")

    total_sec = time.perf_counter() - t_start
    print(
        f"[done] Generated {len(material_ids)} PBR materials, KTX2 swatches, previews, "
        f"and {blend_path.name} in {total_sec:.1f}s."
    )


if __name__ == "__main__":
    main()
