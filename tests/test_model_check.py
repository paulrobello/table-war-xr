"""Positive and negative mutation tests for Table War XR GLB and KTX2 validation."""

from __future__ import annotations

import copy
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))

from assets.ktx2 import (  # noqa: E402
    DEFAULT_KTX,
    build_ktx_create_args,
    checked_ktx,
    decode_ktx2,
    digest,
    infer_role_from_filename,
    read_ktx2,
    resolve_role,
    validate_pixels,
)
from validate_glbs import (  # noqa: E402
    REQUIRED_ENEMY_ANIMATIONS,
    REQUIRED_ENEMY_BONES,
    REQUIRED_ENEMY_LIMB_MESHES,
    REQUIRED_ENEMY_STUMP_CAPS,
    Glb,
    validate_model,
    verify_manifest,
)

Json = dict[str, Any]

COMPONENT_TYPES = {"f": 5126, "H": 5123, "B": 5121}


def _find_ktx_binary() -> Path | None:
    env_path = os.environ.get("TABLE_WAR_MODEL_CHECK_KTX")
    if env_path:
        return Path(env_path)
    if DEFAULT_KTX.is_file():
        return DEFAULT_KTX
    return None


KTX_BINARY = _find_ktx_binary()


class BufferBuilder:
    def __init__(self, doc: Json) -> None:
        self.doc = doc
        self.data = bytearray()

    def accessor(
        self, kind: str, fmt: str, rows: list[tuple], *, normalized: bool = False
    ) -> int:
        self.data.extend(bytes(-len(self.data) % 4))
        start = len(self.data)
        for row in rows:
            self.data.extend(struct.pack("<" + fmt * len(row), *row))
        view = len(self.doc["bufferViews"])
        self.doc["bufferViews"].append(
            {"buffer": 0, "byteLength": len(self.data) - start, "byteOffset": start}
        )
        acc: Json = {
            "bufferView": view,
            "componentType": COMPONENT_TYPES[fmt],
            "count": len(rows),
            "type": kind,
        }
        if normalized:
            acc["normalized"] = True
        index = len(self.doc["accessors"])
        self.doc["accessors"].append(acc)
        return index

    def box_mesh(
        self,
        center: tuple[float, float, float],
        size: tuple[float, float, float],
        *,
        material: int = 0,
        joint_index: int | None = None,
        drop_last_tri: bool = False,
        with_tangents: bool = False,
    ) -> int:
        cx, cy, cz = center
        hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
        # 6 faces, 4 vertices each, outward CCW winding
        faces = [
            # +Z front
            (
                [(cx - hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz + hz), (cx + hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz + hz)],
                (0.0, 0.0, 1.0),
                (1.0, 0.0, 0.0, 1.0),
            ),
            # -Z back
            (
                [(cx + hx, cy - hy, cz - hz), (cx - hx, cy - hy, cz - hz), (cx - hx, cy + hy, cz - hz), (cx + hx, cy + hy, cz - hz)],
                (0.0, 0.0, -1.0),
                (-1.0, 0.0, 0.0, 1.0),
            ),
            # +X right
            (
                [(cx + hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy + hy, cz - hz), (cx + hx, cy + hy, cz + hz)],
                (1.0, 0.0, 0.0),
                (0.0, 0.0, -1.0, 1.0),
            ),
            # -X left
            (
                [(cx - hx, cy - hy, cz - hz), (cx - hx, cy - hy, cz + hz), (cx - hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz - hz)],
                (-1.0, 0.0, 0.0),
                (0.0, 0.0, 1.0, 1.0),
            ),
            # +Y top
            (
                [(cx - hx, cy + hy, cz + hz), (cx + hx, cy + hy, cz + hz), (cx + hx, cy + hy, cz - hz), (cx - hx, cy + hy, cz - hz)],
                (0.0, 1.0, 0.0),
                (1.0, 0.0, 0.0, 1.0),
            ),
            # -Y bottom
            (
                [(cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz + hz), (cx - hx, cy - hy, cz + hz)],
                (0.0, -1.0, 0.0),
                (1.0, 0.0, 0.0, 1.0),
            ),
        ]
        positions: list[tuple[float, float, float]] = []
        normals: list[tuple[float, float, float]] = []
        tangents: list[tuple[float, float, float, float]] = []
        uvs: list[tuple[float, float]] = []
        indices: list[tuple[int]] = []
        for face_idx, (verts, normal, tangent) in enumerate(faces):
            base = face_idx * 4
            positions.extend(verts)
            normals.extend([normal] * 4)
            tangents.extend([tangent] * 4)
            uvs.extend([(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)])
            indices.extend([(base,), (base + 1,), (base + 2,), (base,), (base + 2,), (base + 3,)])
        if drop_last_tri:
            indices = indices[:-3]

        pos_acc = self.accessor("VEC3", "f", positions)
        self.doc["accessors"][pos_acc].update(
            min=[min(p[i] for p in positions) for i in range(3)],
            max=[max(p[i] for p in positions) for i in range(3)],
        )
        attributes: Json = {
            "POSITION": pos_acc,
            "NORMAL": self.accessor("VEC3", "f", normals),
            "TEXCOORD_0": self.accessor("VEC2", "f", uvs),
        }
        if with_tangents:
            attributes["TANGENT"] = self.accessor("VEC4", "f", tangents)
        if joint_index is not None:
            attributes["JOINTS_0"] = self.accessor("VEC4", "B", [(joint_index, 0, 0, 0)] * len(positions))
            attributes["WEIGHTS_0"] = self.accessor("VEC4", "f", [(1.0, 0.0, 0.0, 0.0)] * len(positions))
        mesh_index = len(self.doc["meshes"])
        self.doc["meshes"].append(
            {
                "primitives": [
                    {
                        "attributes": attributes,
                        "indices": self.accessor("SCALAR", "H", indices),
                        "material": material,
                    }
                ]
            }
        )
        return mesh_index


def glb_bytes(doc: Json, payload: bytes) -> bytes:
    doc = copy.deepcopy(doc)
    doc["buffers"][0]["byteLength"] = len(payload)
    json_data = json.dumps(doc, separators=(",", ":")).encode()
    json_data += b" " * (-len(json_data) % 4)
    padded_payload = payload + bytes(-len(payload) % 4)
    return (
        struct.pack("<4s2I", b"glTF", 2, 28 + len(json_data) + len(padded_payload))
        + struct.pack("<I4s", len(json_data), b"JSON")
        + json_data
        + struct.pack("<I4s", len(padded_payload), b"BIN\0")
        + padded_payload
    )


def color_png(rgb: tuple[int, int, int], *, alternate: tuple[int, int, int] | None = None) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    top = (b"\0" + bytes(rgb) * 8) * 4
    bottom = (b"\0" + bytes(alternate or rgb) * 8) * 4
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", 8, 8, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(top + bottom))
        + chunk(b"IEND", b"")
    )


def panel_fixture(
    *, duplicate: bool = False, skew_normals: bool = False, skin: bool = False
) -> tuple[Json, bytes, Json]:
    doc: Json = {
        "asset": {"version": "2.0"},
        "nodes": [
            {"name": "assembly", "children": [1, 2], "translation": [2, 0, 0], "scale": [2, 1, 1]},
            {"name": "panel", "mesh": 0},
            {"name": "muzzle", "translation": [0.25, 0, 0], "extras": {"socket": True}},
        ],
        "scenes": [{"nodes": [0]}],
        "scene": 0,
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
        "materials": [{"name": "DarkIron"}],
        "meshes": [],
    }
    buf = BufferBuilder(doc)
    positions = buf.accessor("VEC3", "f", [(0, 0, 0), (1, 0, 0), (0, 1, 0), (1, 1, 0)])
    doc["accessors"][positions].update(min=[0, 0, 0], max=[1, 1, 0])
    attributes: Json = {
        "POSITION": positions,
        "NORMAL": buf.accessor("VEC3", "f", [(0, 0.6, 0.8) if skew_normals else (0, 0, 1)] * 4),
        "TEXCOORD_0": buf.accessor("VEC2", "f", [(0, 0), (1, 0), (0, 1), (1, 1)]),
    }
    indices = [0, 1, 2, 0, 1, 2] if duplicate else [0, 1, 2, 1, 3, 2]
    doc["meshes"].append(
        {
            "primitives": [
                {
                    "attributes": attributes,
                    "indices": buf.accessor("SCALAR", "H", [(i,) for i in indices]),
                    "material": 0,
                }
            ]
        }
    )
    if skin:
        doc["nodes"][0]["children"].append(3)
        doc["nodes"][1]["skin"] = 0
        doc["nodes"].append({"name": "RootJoint"})
        attributes["JOINTS_0"] = buf.accessor("VEC4", "B", [(0, 0, 0, 0)] * 4)
        attributes["WEIGHTS_0"] = buf.accessor("VEC4", "f", [(1, 0, 0, 0)] * 4)
        doc["skins"] = [{"joints": [3], "skeleton": 3}]
    record: Json = {
        "id": "fixture",
        "lod": 0,
        "file": "fixture.glb",
        "limits": {"triangles": 2, "materials": 1, "bones": 1 if skin else 0, "sockets": 1},
        "sockets": {"muzzle": {"parent": "assembly", "position": [2.5, 0, 0]}},
        "planar_primitives": [{"node": "panel", "primitive": 0, "max_degrees": 2}],
    }
    return doc, bytes(buf.data), record


def enemy_fixture(
    *,
    asset_class: str = "goblin_raider",
    drop_stump: str | None = None,
    stump_parent_override: str | None = None,
    stump_visible_true: bool = False,
    drop_limb: str | None = None,
    open_limb: str | None = None,
    drop_clip: str | None = None,
    rename_clip: tuple[str, str] | None = None,
    zero_duration_clip: str | None = None,
    extra_bones: int = 0,
    include_keg_socket: bool = True,
) -> tuple[Json, bytes, Json]:
    """Build a complete dismemberment-ready enemy GLB matching the P3 contract."""
    doc: Json = {
        "asset": {"version": "2.0"},
        "nodes": [],
        "scenes": [{"nodes": [0]}],
        "scene": 0,
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
        "materials": [{"name": "EnemySkin"}, {"name": "GoreStump"}],
        "meshes": [],
        "skins": [],
        "animations": [],
    }
    buf = BufferBuilder(doc)

    # Node 0: root
    root_children: list[int] = []
    doc["nodes"].append({"name": f"{asset_class}_root", "children": root_children})

    # Bone hierarchy: torso (1) -> head (2), arm_l (3), arm_r (4), leg_l (5), leg_r (6) + optional extra bones
    torso_children: list[int] = []
    torso_idx = len(doc["nodes"])
    doc["nodes"].append({"name": "torso", "children": torso_children})
    root_children.append(torso_idx)

    bone_indices: dict[str, int] = {"torso": torso_idx}
    joint_list: list[int] = [torso_idx]
    for bone_name in REQUIRED_ENEMY_BONES[1:]:
        idx = len(doc["nodes"])
        doc["nodes"].append({"name": bone_name})
        torso_children.append(idx)
        bone_indices[bone_name] = idx
        joint_list.append(idx)

    for i in range(extra_bones):
        idx = len(doc["nodes"])
        doc["nodes"].append({"name": f"extra_bone_{i}"})
        torso_children.append(idx)
        joint_list.append(idx)

    doc["skins"].append({"joints": joint_list, "skeleton": torso_idx})

    # 6 pre-split sealed watertight limb sub-meshes (non-overlapping spatial positions)
    limb_layout = {
        "mesh_torso": ((0.0, 0.08, 0.0), (0.04, 0.04, 0.03), 0),
        "mesh_head": ((0.0, 0.12, 0.0), (0.03, 0.03, 0.03), 1),
        "mesh_arm_l": ((0.04, 0.08, 0.0), (0.02, 0.04, 0.02), 2),
        "mesh_arm_r": ((-0.04, 0.08, 0.0), (0.02, 0.04, 0.02), 3),
        "mesh_leg_l": ((0.02, 0.03, 0.0), (0.02, 0.04, 0.02), 4),
        "mesh_leg_r": ((-0.02, 0.03, 0.0), (0.02, 0.04, 0.02), 5),
    }
    for limb_name in REQUIRED_ENEMY_LIMB_MESHES:
        if limb_name == drop_limb:
            continue
        center, size, j_idx = limb_layout[limb_name]
        mesh_idx = buf.box_mesh(
            center,
            size,
            material=0,
            joint_index=j_idx,
            drop_last_tri=(limb_name == open_limb),
        )
        node_idx = len(doc["nodes"])
        doc["nodes"].append({"name": limb_name, "mesh": mesh_idx, "skin": 0})
        root_children.append(node_idx)

    # 5 hidden bloody stump caps parented directly to torso bone
    stump_layout = {
        "stump_neck": ((0.0, 0.101, 0.0), (0.015, 0.004, 0.015)),
        "stump_shoulder_l": ((0.022, 0.09, 0.0), (0.004, 0.012, 0.012)),
        "stump_shoulder_r": ((-0.022, 0.09, 0.0), (0.004, 0.012, 0.012)),
        "stump_hip_l": ((0.012, 0.056, 0.0), (0.012, 0.004, 0.012)),
        "stump_hip_r": ((-0.012, 0.056, 0.0), (0.012, 0.004, 0.012)),
    }
    for stump_name in REQUIRED_ENEMY_STUMP_CAPS:
        if stump_name == drop_stump:
            continue
        center, size = stump_layout[stump_name]
        mesh_idx = buf.box_mesh(center, size, material=1)
        node_idx = len(doc["nodes"])
        node_def: Json = {
            "name": stump_name,
            "mesh": mesh_idx,
            "extras": {"visible": True if stump_visible_true else False},
        }
        doc["nodes"].append(node_def)
        if stump_parent_override is not None and stump_name == "stump_neck":
            parent_target = root_children if stump_parent_override == "root" else doc["nodes"][bone_indices[stump_parent_override]].setdefault("children", [])
            parent_target.append(node_idx)
        else:
            torso_children.append(node_idx)

    # Optional kegSocket for skeleton_sapper
    if asset_class == "skeleton_sapper" and include_keg_socket:
        keg_idx = len(doc["nodes"])
        doc["nodes"].append(
            {"name": "kegSocket", "translation": [0.0, 0.08, 0.03], "extras": {"socket": True}}
        )
        torso_children.append(keg_idx)

    # 6 required NLA clips
    for clip_name in REQUIRED_ENEMY_ANIMATIONS:
        if clip_name == drop_clip:
            continue
        actual_name = rename_clip[1] if (rename_clip and clip_name == rename_clip[0]) else clip_name
        end_time = 0.0 if clip_name == zero_duration_clip else (0.8 if clip_name == "climb_edge" else 1.0)
        time_acc = buf.accessor("SCALAR", "f", [(0.0,), (end_time,)])
        trans_acc = buf.accessor("VEC3", "f", [(0.0, 0.0, 0.0), (0.0, 0.01, 0.0)])
        doc["animations"].append(
            {
                "name": actual_name,
                "samplers": [{"input": time_acc, "output": trans_acc, "interpolation": "LINEAR"}],
                "channels": [{"sampler": 0, "target": {"node": torso_idx, "path": "translation"}}],
            }
        )

    sockets_count = 1 if (asset_class == "skeleton_sapper" and include_keg_socket) else 0
    record: Json = {
        "id": asset_class,
        "asset_class": asset_class,
        "lod": 0,
        "file": f"{asset_class}.glb",
        "limits": {
            "triangles": 3500,
            "materials": 2,
            "bones": 24,
            "sockets": sockets_count,
            "texture_size": 1024,
        },
    }
    return doc, bytes(buf.data), record


def fortification_state_fixture(
    *,
    family: str = "wooden_fence",
    damage_state: str = "intact",
    pitch: float = 0.22,
    height: float = 0.11,
    thickness: float = 0.035,
    base_y: float = 0.0,
    material_name: str = "WoodenFenceAtlas",
) -> tuple[Json, bytes, Json]:
    doc: Json = {
        "asset": {"version": "2.0"},
        "nodes": [{"name": f"{family}_{damage_state}", "mesh": 0}],
        "scenes": [{"nodes": [0]}],
        "scene": 0,
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
        "materials": [{"name": material_name}],
        "meshes": [],
    }
    buf = BufferBuilder(doc)
    buf.box_mesh((0.0, base_y + height * 0.5, 0.0), (pitch, height, thickness), material=0)
    record: Json = {
        "id": f"{family}_{damage_state}",
        "asset_class": family,
        "fortification_family": family,
        "damage_state": damage_state,
        "lod": 0,
        "file": f"{family}_{damage_state}.glb",
        "limits": {"triangles": 1200, "materials": 1, "bones": 0, "sockets": 0},
    }
    return doc, bytes(buf.data), record


def combined_fortification_fixture(
    *,
    family: str = "wooden_wall",
    pitches: dict[str, float] | None = None,
    drop_state: str | None = None,
) -> tuple[Json, bytes, Json]:
    pitches = pitches or {"intact": 0.22, "splintered": 0.22, "breached": 0.22}
    heights = {"intact": 0.16, "splintered": 0.13, "breached": 0.04}
    doc: Json = {
        "asset": {"version": "2.0"},
        "nodes": [{"name": family, "children": []}],
        "scenes": [{"nodes": [0]}],
        "scene": 0,
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
        "materials": [{"name": "WoodenWallAtlas"}],
        "meshes": [],
    }
    buf = BufferBuilder(doc)
    for state in ("intact", "splintered", "breached"):
        if state == drop_state:
            continue
        h = heights[state]
        mesh_idx = buf.box_mesh((0.0, h * 0.5, 0.0), (pitches[state], h, 0.045), material=0)
        node_idx = len(doc["nodes"])
        doc["nodes"].append({"name": state, "mesh": mesh_idx})
        doc["nodes"][0]["children"].append(node_idx)
    record: Json = {
        "id": family,
        "asset_class": family,
        "lod": 0,
        "file": f"{family}.glb",
        "limits": {"triangles": 1200, "materials": 1, "bones": 0, "sockets": 0},
    }
    return doc, bytes(buf.data), record


class TempAssets(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write_model(self, doc: Json, data: bytes, record: Json) -> Json:
        glb = glb_bytes(doc, data)
        (self.root / record["file"]).write_bytes(glb)
        return {**record, "sha256": digest(glb)}

    def verify_model(self, doc: Json, data: bytes, record: Json) -> dict[str, int]:
        stats, _ = validate_model(self.root, self.write_model(doc, data, record), {})
        return stats


class ModelChecks(TempAssets):
    def test_adjacent_triangles_and_transformed_socket_are_valid(self) -> None:
        doc, data, record = panel_fixture(skin=True)
        stats = self.verify_model(doc, data, record)
        self.assertEqual(
            (stats["triangles"], stats["materials"], stats["bones"], stats["sockets"]),
            (2, 1, 1, 1),
        )

    def test_geometry_mutations(self) -> None:
        doc, data, record = panel_fixture(duplicate=True)
        with self.assertRaisesRegex(ValueError, "positive-area coplanar overlap"):
            self.verify_model(doc, data, record)
        doc, data, record = panel_fixture(skew_normals=True)
        with self.assertRaisesRegex(ValueError, "planar corner normal"):
            self.verify_model(doc, data, record)
        doc, data, record = panel_fixture()
        attributes = doc["meshes"][0]["primitives"][0]["attributes"]
        uv = attributes.pop("TEXCOORD_0")
        with self.assertRaisesRegex(ValueError, "UV0"):
            self.verify_model(doc, data, record)
        attributes["TEXCOORD_0"] = uv
        record["limits"]["triangles"] = 1
        with self.assertRaisesRegex(ValueError, "triangles over budget"):
            self.verify_model(doc, data, record)

        # Normal map without TANGENT attribute must fail
        doc_n, data_n, record_n = panel_fixture()
        doc_n["materials"][0]["normalTexture"] = {"index": 0}
        with self.assertRaisesRegex(ValueError, "normal map requires exported TANGENT"):
            self.verify_model(doc_n, data_n, record_n)

    def test_overlap_across_transformed_instances(self) -> None:
        doc, data, record = panel_fixture()
        doc["nodes"][0]["children"].append(3)
        doc["nodes"].append({"name": "copy", "mesh": 0, "translation": [2, 0, 0]})
        record["limits"]["triangles"] = 4
        self.assertEqual(self.verify_model(doc, data, record)["triangles"], 4)
        doc["nodes"][3]["translation"] = [0.49, 0.49, 0]
        with self.assertRaisesRegex(ValueError, "positive-area coplanar overlap"):
            self.verify_model(doc, data, record)

    def test_range_and_budget_mutations(self) -> None:
        doc, data, record = panel_fixture(skin=True)
        for key in ("materials", "bones", "sockets"):
            with self.subTest(budget=key):
                mutated = copy.deepcopy(record)
                mutated["limits"][key] = 0
                with self.assertRaisesRegex(ValueError, f"{key} over budget"):
                    self.verify_model(doc, data, mutated)
        record["sockets"]["muzzle"]["position"] = [0.25, 0, 0]
        with self.assertRaisesRegex(ValueError, "socket 'muzzle' is at"):
            self.verify_model(doc, data, record)
        with self.assertRaisesRegex(ValueError, "file length"):
            Glb(glb_bytes(doc, data)[:-1])
        doc["accessors"][0]["count"] = 5
        with self.assertRaisesRegex(ValueError, "accessor byte range"):
            Glb(glb_bytes(doc, data))

    def test_lod_uses_measured_triangle_count(self) -> None:
        doc, data, near = panel_fixture()
        doc_near = copy.deepcopy(doc)
        far = {**near, "file": "far.glb", "lod": 1}
        idx = doc["meshes"][0]["primitives"][0]["indices"]
        doc["accessors"][idx]["count"] = 3
        path = self.root / "manifest.json"
        near_entry = self.write_model(doc_near, data, near)
        far_entry = self.write_model(doc, data, far)
        path.write_text(json.dumps({"version": 1, "textures": [], "models": [near_entry, far_entry]}))
        self.assertEqual(verify_manifest(path, None), (2, 0))
        far_same = self.write_model(doc_near, data, far)
        path.write_text(json.dumps({"version": 1, "textures": [], "models": [near_entry, far_same]}))
        with self.assertRaisesRegex(ValueError, "does not reduce triangle count"):
            verify_manifest(path, None)

    def test_asset_class_prd_ceilings_and_required_sockets(self) -> None:
        doc: Json = {
            "asset": {"version": "2.0"},
            "nodes": [
                {"name": "spear_root", "children": [1, 2, 3, 4, 5]},
                {"name": "spear_mesh", "mesh": 0},
                {"name": "gripSocket", "extras": {"socket": True}},
                {"name": "tipSocket", "translation": [0, 0, 0.58], "extras": {"socket": True}},
                {"name": "impaleSocket0", "translation": [0, 0, 0.52], "extras": {"socket": True}},
                {"name": "impaleSocket1", "translation": [0, 0, 0.44], "extras": {"socket": True}},
            ],
            "scenes": [{"nodes": [0]}],
            "scene": 0,
            "buffers": [{}],
            "bufferViews": [],
            "accessors": [],
            "materials": [{"name": "SpearMat"}],
            "meshes": [],
        }
        buf = BufferBuilder(doc)
        buf.box_mesh((0.0, 0.0, 0.29), (0.018, 0.018, 0.58), material=0)
        record: Json = {
            "id": "spear",
            "asset_class": "spear",
            "lod": 0,
            "file": "spear.glb",
            "limits": {"triangles": 3500, "materials": 1, "bones": 0, "sockets": 4, "texture_size": 1024},
        }
        stats = self.verify_model(doc, bytes(buf.data), record)
        self.assertEqual(stats["sockets"], 4)

        # Inflated PRD budget must fail
        inflated = copy.deepcopy(record)
        inflated["limits"]["triangles"] = 4000
        with self.assertRaisesRegex(ValueError, "exceeds PRD cap 3500"):
            self.verify_model(doc, bytes(buf.data), inflated)

        inflated_tex = copy.deepcopy(record)
        inflated_tex["limits"]["texture_size"] = 2048
        with self.assertRaisesRegex(ValueError, "exceeds PRD budget 1024"):
            self.verify_model(doc, bytes(buf.data), inflated_tex)

        # Missing required spear socket must fail
        doc["nodes"][0]["children"].pop()
        with self.assertRaisesRegex(ValueError, "required socket 'impaleSocket1'"):
            self.verify_model(doc, bytes(buf.data), record)


class EnemyDismembermentChecks(TempAssets):
    def test_valid_goblin_and_skeleton_sapper_pass(self) -> None:
        doc, data, record = enemy_fixture(asset_class="goblin_raider")
        stats = self.verify_model(doc, data, record)
        self.assertEqual(stats["bones"], 6)
        self.assertEqual(stats["materials"], 2)

        sapper_doc, sapper_data, sapper_record = enemy_fixture(asset_class="skeleton_sapper")
        sapper_stats = self.verify_model(sapper_doc, sapper_data, sapper_record)
        self.assertEqual(sapper_stats["sockets"], 1)

    def test_rejects_missing_stump_cap_and_wrong_stump_parent(self) -> None:
        doc, data, record = enemy_fixture(drop_stump="stump_neck")
        with self.assertRaisesRegex(ValueError, "stump cap 'stump_neck' appears 0 times"):
            self.verify_model(doc, data, record)

        doc, data, record = enemy_fixture(stump_parent_override="head")
        with self.assertRaisesRegex(ValueError, "stump cap 'stump_neck' must be parented directly to 'torso'"):
            self.verify_model(doc, data, record)

        doc, data, record = enemy_fixture(stump_visible_true=True)
        with self.assertRaisesRegex(ValueError, "must default to visible=false"):
            self.verify_model(doc, data, record)

    def test_rejects_missing_or_non_watertight_limb_mesh(self) -> None:
        doc, data, record = enemy_fixture(drop_limb="mesh_arm_l")
        with self.assertRaisesRegex(ValueError, "limb sub-mesh 'mesh_arm_l' appears 0 times"):
            self.verify_model(doc, data, record)

        doc, data, record = enemy_fixture(open_limb="mesh_head")
        with self.assertRaisesRegex(ValueError, "mesh_head: limb sub-mesh is not watertight"):
            self.verify_model(doc, data, record)

    def test_rejects_missing_climb_edge_or_invalid_animations(self) -> None:
        doc, data, record = enemy_fixture(drop_clip="climb_edge")
        with self.assertRaisesRegex(ValueError, "missing required enemy animation clip.*climb_edge"):
            self.verify_model(doc, data, record)

        doc, data, record = enemy_fixture(rename_clip=("climb_edge", "Climb_Edge"))
        with self.assertRaisesRegex(ValueError, "missing required enemy animation clip.*climb_edge"):
            self.verify_model(doc, data, record)

        doc, data, record = enemy_fixture(zero_duration_clip="climb_edge")
        with self.assertRaisesRegex(ValueError, "animation clip 'climb_edge' must have positive duration"):
            self.verify_model(doc, data, record)

    def test_rejects_bone_budget_and_hierarchy_and_sapper_socket(self) -> None:
        # 6 core bones + 19 extra = 25 > 24 limit
        doc, data, record = enemy_fixture(extra_bones=19)
        with self.assertRaisesRegex(ValueError, "bones over budget: 25 > 24"):
            self.verify_model(doc, data, record)

        # Detach head bone from torso hierarchy (parent directly to root instead)
        doc, data, record = enemy_fixture()
        head_idx = next(i for i, n in enumerate(doc["nodes"]) if n.get("name") == "head")
        torso_idx = next(i for i, n in enumerate(doc["nodes"]) if n.get("name") == "torso")
        doc["nodes"][torso_idx]["children"].remove(head_idx)
        doc["nodes"][0]["children"].append(head_idx)
        with self.assertRaisesRegex(ValueError, "enemy bone 'head' must descend from 'torso'"):
            self.verify_model(doc, data, record)

        # Skeleton sapper missing kegSocket
        doc, data, record = enemy_fixture(asset_class="skeleton_sapper", include_keg_socket=False)
        with self.assertRaisesRegex(ValueError, "required socket 'kegSocket'"):
            self.verify_model(doc, data, record)


class FortificationChecks(TempAssets):
    def test_per_state_fortification_family_valid_and_mutations(self) -> None:
        entries = []
        for state, h in (("intact", 0.11), ("splintered", 0.09), ("breached", 0.03)):
            doc, data, rec = fortification_state_fixture(
                family="wooden_fence", damage_state=state, pitch=0.22, height=h
            )
            entries.append(self.write_model(doc, data, rec))
        manifest = self.root / "manifest.json"
        manifest.write_text(json.dumps({"version": 1, "textures": [], "models": entries}))
        self.assertEqual(verify_manifest(manifest, None), (3, 0))

        # Missing breached state
        manifest.write_text(json.dumps({"version": 1, "textures": [], "models": entries[:2]}))
        with self.assertRaisesRegex(ValueError, "missing state.*breached"):
            verify_manifest(manifest, None)

        # Pitch out of +/- 0.002 m tolerance (0.225 m)
        bad_doc, bad_data, bad_rec = fortification_state_fixture(
            family="wooden_fence", damage_state="splintered", pitch=0.225
        )
        bad_rec["file"] = "wooden_fence_bad_pitch.glb"
        with self.assertRaisesRegex(ValueError, "fortification X pitch 0.2250 m outside 0.22"):
            self.verify_model(bad_doc, bad_data, bad_rec)

        # Base not seated at Y = 0
        float_doc, float_data, float_rec = fortification_state_fixture(
            family="wooden_fence", damage_state="intact", base_y=0.01
        )
        float_rec["file"] = "wooden_fence_floating.glb"
        with self.assertRaisesRegex(ValueError, "fortification base Y 0.0100 m must sit at 0.000"):
            self.verify_model(float_doc, float_data, float_rec)

        # Mismatched material across states (breaks shared atlas instancing)
        mismatch_doc, mismatch_data, mismatch_rec = fortification_state_fixture(
            family="wooden_fence",
            damage_state="breached",
            height=0.03,
            material_name="DifferentAtlas",
        )
        mismatch_rec["file"] = "wooden_fence_breached_mismatch.glb"
        mismatch_entry = self.write_model(mismatch_doc, mismatch_data, mismatch_rec)
        manifest.write_text(
            json.dumps({"version": 1, "textures": [], "models": [entries[0], entries[1], mismatch_entry]})
        )
        with self.assertRaisesRegex(ValueError, "must share one material/texture atlas"):
            verify_manifest(manifest, None)

        # Over-budget fortification triangles (> 1200 cap)
        over_doc, over_data, over_rec = fortification_state_fixture(
            family="wooden_fence", damage_state="intact"
        )
        over_rec["file"] = "wooden_fence_over_budget.glb"
        over_rec["limits"]["triangles"] = 10
        with self.assertRaisesRegex(ValueError, "triangles over budget"):
            self.verify_model(over_doc, over_data, over_rec)

    def test_combined_three_state_fortification_glb(self) -> None:
        doc, data, record = combined_fortification_fixture(family="wooden_wall")
        self.verify_model(doc, data, record)

        bad_doc, bad_data, bad_rec = combined_fortification_fixture(
            family="wooden_wall", pitches={"intact": 0.22, "splintered": 0.215, "breached": 0.22}
        )
        with self.assertRaisesRegex(ValueError, "splintered: fortification X pitch 0.2150 m"):
            self.verify_model(bad_doc, bad_data, bad_rec)

        missing_doc, missing_data, missing_rec = combined_fortification_fixture(
            family="wooden_wall", drop_state="breached"
        )
        with self.assertRaisesRegex(ValueError, "missing damage state node.*breached"):
            self.verify_model(missing_doc, missing_data, missing_rec)


class TextureRoleAndPixelChecks(unittest.TestCase):
    def test_exact_filename_role_inference_avoids_normal_orm_substring_bug(self) -> None:
        self.assertEqual(infer_role_from_filename(Path("oak_baseColor.png")), "basecolor")
        self.assertEqual(infer_role_from_filename(Path("rune_emissive.png")), "emissive")
        self.assertEqual(infer_role_from_filename(Path("stone_normal.png")), "normal")
        self.assertEqual(infer_role_from_filename(Path("stone_orm.png")), "orm")
        self.assertIsNone(infer_role_from_filename(Path("stone_albedo.png")))

        # Explicit conflict between filename suffix and --role must fail
        with self.assertRaisesRegex(ValueError, "role conflict"):
            resolve_role(Path("stone_normal.png"), "orm")
        # Missing suffix without explicit --role must fail
        with self.assertRaisesRegex(ValueError, "cannot infer texture role"):
            resolve_role(Path("stone_diffuse.png"), None)
        # Explicit --role works when filename has no role suffix
        self.assertEqual(resolve_role(Path("swatch.png"), "orm"), "orm")

    def test_ktx_cli_flag_profiles_enforce_srgb_vs_linear_and_uastc_zstd(self) -> None:
        for role in ("basecolor", "emissive"):
            args = build_ktx_create_args(role)
            self.assertIn("R8G8B8A8_SRGB", args)
            self.assertIn("srgb", args)
            self.assertIn("bt709", args)
            self.assertIn("--uastc-rdo", args)
            self.assertIn("--generate-mipmap", args)
            self.assertNotIn("--normalize", args)
            self.assertEqual(args[args.index("--uastc-quality") + 1], "2")
            self.assertEqual(args[args.index("--zstd") + 1], "18")

        orm_args = build_ktx_create_args("orm")
        self.assertIn("R8G8B8_UNORM", orm_args)
        self.assertIn("linear", orm_args)
        self.assertNotIn("--normalize", orm_args)

        normal_args = build_ktx_create_args("normal")
        self.assertIn("R8G8B8_UNORM", normal_args)
        self.assertIn("linear", normal_args)
        self.assertIn("--normalize", normal_args)

    def test_pixel_checks_reject_orm_swap_orm_range_and_bad_normal(self) -> None:
        orm = {
            "role": "orm",
            "samples": [{"x": 0, "y": 0, "rgb": [224, 80, 16]}],
            "orm_ranges": {"ao": [0.3, 1.0], "roughness": [0.2, 0.9], "metallic": [0.0, 0.2]},
        }
        validate_pixels(bytes((224, 80, 16, 255)), 1, 1, orm)
        with self.assertRaisesRegex(ValueError, "ORM R/G/B"):
            validate_pixels(bytes((80, 224, 16, 255)), 1, 1, orm)
        with self.assertRaisesRegex(ValueError, "ORM metallic channel byte range"):
            validate_pixels(bytes((224, 80, 200, 255)), 1, 1, orm)

        normal = {"role": "normal", "flat_normal": True}
        validate_pixels(bytes((128, 128, 255, 255)), 1, 1, normal)
        with self.assertRaisesRegex(ValueError, "non-unit tangent normal"):
            validate_pixels(bytes((128, 128, 160, 255)), 1, 1, normal)
        with self.assertRaisesRegex(ValueError, "flat tangent normal"):
            validate_pixels(bytes((128, 255, 128, 255)), 1, 1, normal)


@unittest.skipUnless(
    KTX_BINARY is not None,
    "pinned KTX 4.4.2 binary not installed on this machine (set TABLE_WAR_MODEL_CHECK_KTX)",
)
class KtxRoundtrip(TempAssets):
    def encode(
        self,
        filename: str,
        rgb: tuple[int, int, int],
        *,
        role: str | None = None,
        alternate: tuple[int, int, int] | None = None,
    ) -> tuple[Path, Path]:
        source = self.root / f"{filename}.png"
        target = self.root / f"{filename}.ktx2"
        source.write_bytes(color_png(rgb, alternate=alternate))
        assert KTX_BINARY is not None
        executable = checked_ktx(KTX_BINARY)
        cmd = [
            sys.executable,
            str(SCRIPTS_DIR / "assets/encode_ktx2.py"),
            "--ktx",
            str(executable),
        ]
        if role is not None:
            cmd.extend(("--role", role))
        cmd.extend((str(source), str(target)))
        subprocess.run(cmd, capture_output=True, check=True, timeout=30)
        return executable, target

    def test_real_ktx_roundtrip_filename_roles_and_mutations(self) -> None:
        ktx, base = self.encode("oak_baseColor", (190, 100, 60), alternate=(110, 40, 100))
        _, emissive = self.encode("rune_emissive", (156, 77, 255))
        _, orm = self.encode("oak_orm", (224, 80, 16), alternate=(192, 120, 48))
        _, neutral = self.encode("oak_normal", (128, 128, 255))
        _, orm_swapped = self.encode("swapped_orm", (80, 224, 16), alternate=(120, 192, 48))
        _, bad_normal = self.encode("badnormal", (128, 128, 160), role="orm")
        _, determinism = self.encode("second_orm", (224, 80, 16), alternate=(192, 120, 48))
        self.assertEqual(orm.read_bytes(), determinism.read_bytes())

        # Refusing to overwrite an existing destination
        assert KTX_BINARY is not None
        overwrite_attempt = subprocess.run(
            [
                sys.executable,
                str(SCRIPTS_DIR / "assets/encode_ktx2.py"),
                "--ktx",
                str(ktx),
                str(self.root / "oak_orm.png"),
                str(orm),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertNotEqual(overwrite_attempt.returncode, 0)
        self.assertIn("refusing to overwrite", overwrite_attempt.stderr)

        # CLI must reject filename vs --role conflict
        conflict_attempt = subprocess.run(
            [
                sys.executable,
                str(SCRIPTS_DIR / "assets/encode_ktx2.py"),
                "--ktx",
                str(ktx),
                "--role",
                "orm",
                str(self.root / "oak_normal.png"),
                str(self.root / "conflict.ktx2"),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertNotEqual(conflict_attempt.returncode, 0)
        self.assertIn("role conflict", conflict_attempt.stderr)

        def manifest_entry(path: Path, role: str, **checks: Any) -> Json:
            return {
                "file": path.name,
                "role": role,
                "sha256": digest(path.read_bytes()),
                "width": 8,
                "height": 8,
                **checks,
            }

        samples = [{"x": 0, "y": 0, "rgb": [224, 80, 16]}, {"x": 0, "y": 7, "rgb": [192, 120, 48]}]
        textures = [
            manifest_entry(base, "basecolor", samples=[{"x": 0, "y": 0, "rgb": [190, 100, 60]}]),
            manifest_entry(emissive, "emissive", samples=[{"x": 0, "y": 0, "rgb": [156, 77, 255]}]),
            manifest_entry(orm, "orm", samples=samples),
            manifest_entry(neutral, "normal", flat_normal=True),
        ]
        doc, data, record = panel_fixture()
        doc["extensionsUsed"] = doc["extensionsRequired"] = ["KHR_texture_basisu"]
        doc["images"] = [{"uri": base.name}, {"uri": orm.name}, {"uri": emissive.name}]
        doc["textures"] = [{"extensions": {"KHR_texture_basisu": {"source": i}}} for i in range(3)]
        doc["materials"][0].update(
            pbrMetallicRoughness={
                "baseColorTexture": {"index": 0},
                "metallicRoughnessTexture": {"index": 1},
            },
            occlusionTexture={"index": 1},
            emissiveTexture={"index": 2},
        )
        record["material_textures"] = {
            "DarkIron": {"basecolor": base.name, "orm": orm.name, "emissive": emissive.name}
        }
        models = [self.write_model(doc, data, record)]
        path = self.root / "manifest.json"

        def validate(entries: list[Json]) -> tuple[int, int]:
            path.write_text(json.dumps({"version": 1, "textures": entries, "models": models}))
            return verify_manifest(path, lambda raw: decode_ktx2(ktx, raw))

        self.assertEqual(validate(textures), (1, 4))

        # Texture resolution over budget (8x8 > limit 4) must fail
        over_tex_record = copy.deepcopy(record)
        over_tex_record["limits"]["texture_size"] = 4
        over_tex_models = [self.write_model(doc, data, over_tex_record)]
        path.write_text(json.dumps({"version": 1, "textures": textures, "models": over_tex_models}))
        with self.assertRaisesRegex(ValueError, "texture size 8x8 over budget 4"):
            verify_manifest(path, lambda raw: decode_ktx2(ktx, raw))

        with self.assertRaisesRegex(ValueError, "ORM R/G/B"):
            validate(
                [textures[0], textures[1], manifest_entry(orm_swapped, "orm", samples=samples), textures[3]]
            )
        with self.assertRaisesRegex(ValueError, "non-unit tangent normal"):
            validate([*textures[:3], manifest_entry(bad_normal, "normal")])

        doc["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]["index"] = 1
        models[0] = self.write_model(doc, data, record)
        with self.assertRaisesRegex(ValueError, "basecolor texture binary/path"):
            validate(textures)

        with self.assertRaisesRegex(ValueError, "wrong KTX2 transfer"):
            read_ktx2(base.read_bytes(), "orm")
        with self.assertRaisesRegex(ValueError, "wrong KTX2 transfer"):
            read_ktx2(orm.read_bytes(), "basecolor")

        mutated_orientation = base.read_bytes().replace(
            b"KTXorientation\0rd", b"KTXorientation\0ru"
        )
        with self.assertRaisesRegex(ValueError, "top-left KTX2 orientation"):
            read_ktx2(mutated_orientation, "basecolor")


if __name__ == "__main__":
    unittest.main()
