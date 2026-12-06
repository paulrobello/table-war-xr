"""Validate Table War XR GLBs and KTX2 maps against PRD budgets and contracts.

Standard library only (Python 3.10+). Full KTX2 pixel decoding uses the pinned
KTX-Software v4.4.2 binary at ~/.local/opt/ktx-software-4.4.2/bin/ktx.

Enforces:
- glTF 2.0 / GLB binary, bufferView, accessor, transform, UV0, normal, tangent, and skin integrity
- Positive-area coplanar triangle overlap and planar corner-normal deviation checks
- KTX2 header, UASTC 4x4 DFD, transfer function (sRGB vs linear), rd orientation, and RGBA8 pixels
- Neutral tangent normal (0.5, 0.5, 1.0) and ORM (R=AO, G=Roughness, B=Metallic) channel checks
- Exact PRD triangle, bone, material, and texture-resolution budgets per asset class
- Enemy Dismemberment Contract: 6 sealed watertight limb meshes, 5 torso-parented stump caps,
  6 exact anatomical bones, and 6 required lowercase NLA animation clips
- Fortification 3-State Contract: intact/splintered/breached 0.22 m (+/-0.002 m) pitch,
  Y = 0 ground seating, and shared single-atlas instancing per family
"""

from __future__ import annotations

import argparse
import functools
import itertools
import json
import math
import struct
import sys
from collections import Counter
from pathlib import Path
from typing import Any

# Support running directly (`python3 scripts/validate_glbs.py`) or importing from tests.
_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from assets.ktx2 import (  # noqa: E402
    DEFAULT_KTX,
    Decoder,
    checked_ktx,
    decode_ktx2,
    digest,
    require,
    unsigned,
    validate_texture,
)

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MANIFESTS = (
    ROOT / "assets-source/materials/manifest.json",
    ROOT / "assets-source/models/manifest.json",
    ROOT / "assets-source/structures/manifest.json",
    ROOT / "assets-source/defenses/manifest.json",
    ROOT / "assets-source/weapons/manifest.json",
    ROOT / "assets-source/enemies/manifest.json",
    ROOT / "assets-source/p6-weapons/manifest.json",
    ROOT / "assets-source/p6-defenses/manifest.json",
)

COMPONENTS = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
COMPONENT_COUNTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
IDENTITY = (
    (1.0, 0.0, 0.0, 0.0),
    (0.0, 1.0, 0.0, 0.0),
    (0.0, 0.0, 1.0, 0.0),
    (0.0, 0.0, 0.0, 1.0),
)
PLANE_TOLERANCE = 1e-6
AREA_TOLERANCE = 1e-10
WELD_SCALE = 100_000  # 0.01 mm spatial weld precision for watertight manifold checks

# Exact Dismemberment Character Contract (plans/phase-3-art-direction-and-blender-assets.md)
REQUIRED_ENEMY_BONES: tuple[str, ...] = (
    "torso",
    "head",
    "arm_l",
    "arm_r",
    "leg_l",
    "leg_r",
)
REQUIRED_ENEMY_LIMB_MESHES: tuple[str, ...] = (
    "mesh_torso",
    "mesh_head",
    "mesh_arm_l",
    "mesh_arm_r",
    "mesh_leg_l",
    "mesh_leg_r",
)
REQUIRED_ENEMY_STUMP_CAPS: tuple[str, ...] = (
    "stump_neck",
    "stump_shoulder_l",
    "stump_shoulder_r",
    "stump_hip_l",
    "stump_hip_r",
)
REQUIRED_ENEMY_ANIMATIONS: tuple[str, ...] = (
    "idle",
    "run",
    "climb_edge",
    "attack_wall",
    "attack_keep",
    "flinch",
)
MAX_ENEMY_BONES = 24

# Exact Fortification 3-State Pitch Contract (src/content/defenses.ts, docs/art-bible.md)
FORTIFICATION_PITCH_METERS = 0.22
FORTIFICATION_PITCH_TOLERANCE = 0.002
FORTIFICATION_BASE_Y_TOLERANCE = 0.002
REQUIRED_FORTIFICATION_STATES: tuple[str, ...] = ("intact", "splintered", "breached")

# Exact PRD & Art-Bible Asset Class Budgets
ASSET_CLASS_BUDGETS: dict[str, dict[str, Any]] = {
    "keep": {"triangles": 12_000, "bones": 0, "materials": 2, "texture_size": 2048},
    "rift_portal": {"triangles": 3_000, "bones": 0, "materials": 2, "texture_size": 1024},
    "war_chest": {
        "triangles": 2_500,
        "bones": 0,
        "materials": 1,
        "texture_size": 1024,
        "required_sockets": ("lidPivot",),
    },
    "vr_table": {"triangles": 8_000, "bones": 0, "materials": 2, "texture_size": 2048},
    "wooden_fence": {
        "triangles": 1_200,
        "bones": 0,
        "materials": 1,
        "texture_size": 1024,
        "fortification": True,
    },
    "wooden_wall": {
        "triangles": 1_200,
        "bones": 0,
        "materials": 1,
        "texture_size": 1024,
        "fortification": True,
    },
    "defense_debris": {"triangles": 300, "bones": 0, "materials": 1, "texture_size": 1024},
    "spear": {
        "triangles": 3_500,
        "bones": 0,
        "materials": 1,
        "texture_size": 1024,
        "required_sockets": ("gripSocket", "tipSocket", "impaleSocket0", "impaleSocket1"),
    },
    "bow": {
        "triangles": 3_500,
        "bones": 0,
        "materials": 1,
        "texture_size": 1024,
        "required_sockets": ("thumbSocket", "indexSocket", "stringMidSocket"),
    },
    "arrow": {"triangles": 600, "bones": 0, "materials": 1, "texture_size": 1024},
    "handgun": {
        "triangles": 3_500,
        "bones": 0,
        "materials": 1,
        "texture_size": 1024,
        "required_sockets": ("gripSocket", "muzzleSocket", "ejectSocket"),
    },
    "shell": {"triangles": 180, "bones": 0, "materials": 1, "texture_size": 1024},
    "goblin_raider": {
        "triangles": 3_500,
        "bones": MAX_ENEMY_BONES,
        "materials": 2,
        "texture_size": 1024,
        "enemy_dismemberment": True,
    },
    "skeleton_sapper": {
        "triangles": 4_000,
        "bones": MAX_ENEMY_BONES,
        "materials": 2,
        "texture_size": 1024,
        "enemy_dismemberment": True,
        "required_sockets": ("kegSocket",),
    },
    "orc_marauder": {
        "triangles": 5_500,
        "bones": MAX_ENEMY_BONES,
        "materials": 2,
        "texture_size": 1024,
        "enemy_dismemberment": True,
    },
    "troll_brute": {
        "triangles": 9_500,
        "bones": MAX_ENEMY_BONES,
        "materials": 2,
        "texture_size": 1024,
        "enemy_dismemberment": True,
    },
}

Json = dict[str, Any]
Vec3 = tuple[float, float, float]
Vec2 = tuple[float, float]
Mat4 = tuple[tuple[float, ...], ...]
Triangle = tuple[Vec3, Vec3, Vec3]
ModelStats = dict[str, int]


def item(items: list, index: Any, label: str) -> Any:
    require(type(index) is int and 0 <= index < len(items), f"invalid {label} index {index!r}")
    return items[index]


def components(values: Any, count: int, label: str) -> tuple[float, ...]:
    require(
        isinstance(values, (list, tuple))
        and len(values) == count
        and all(type(value) in (float, int) and math.isfinite(value) for value in values),
        f"invalid {label}",
    )
    return tuple(values)


def asset_path(root: Path, name: str, suffix: str, *, relative_to: Path | None = None) -> Path:
    require(
        isinstance(name, str)
        and bool(name)
        and "\\" not in name
        and ":" not in name
        and "?" not in name
        and "#" not in name,
        f"expected a local asset path, got {name!r}",
    )
    root = root.resolve()
    relative = Path(name)
    require(
        not relative.is_absolute() and relative.suffix == suffix,
        f"expected a relative {suffix} path",
    )
    resolved = ((relative_to or root) / relative).resolve()
    require(resolved.is_relative_to(root), f"{name!r} escapes the manifest directory")
    return resolved


def subtract(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a: Vec3, b: Vec3) -> Vec3:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def unit(v: Vec3) -> Vec3:
    length = math.sqrt(dot(v, v))
    require(length > 1e-14, "degenerate triangle or singular normal")
    return (v[0] / length, v[1] / length, v[2] / length)


def node_transform(node: Json) -> Mat4:
    if "matrix" in node:
        require(
            not ({"translation", "rotation", "scale"} & node.keys()),
            "node has both matrix and TRS",
        )
        m = components(node["matrix"], 16, "matrix")
        require(m[3:16:4] == (0, 0, 0, 1), "non-affine node matrix")
        return tuple(tuple(m[j * 4 + i] for j in range(4)) for i in range(4))
    x, y, z, w = components(node.get("rotation", [0, 0, 0, 1]), 4, "rotation")
    require(abs(x * x + y * y + z * z + w * w - 1) <= 1e-4, "rotation quaternion is not normalized")
    sx, sy, sz = components(node.get("scale", [1, 1, 1]), 3, "scale")
    tx, ty, tz = components(node.get("translation", [0, 0, 0]), 3, "translation")
    return (
        ((1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, tx),
        (2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz, ty),
        (2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, tz),
        (0, 0, 0, 1),
    )


def compose(left: Mat4, right: Mat4) -> Mat4:
    return tuple(
        tuple(sum(left[i][k] * right[k][j] for k in range(4)) for j in range(4)) for i in range(4)
    )


def transform_point(m: Mat4, p: Vec3) -> Vec3:
    x, y, z = p
    a, b, c = m[:3]
    return (
        a[0] * x + a[1] * y + a[2] * z + a[3],
        b[0] * x + b[1] * y + b[2] * z + b[3],
        c[0] * x + c[1] * y + c[2] * z + c[3],
    )


def normal_matrix(m: Mat4) -> tuple[Vec3, Vec3, Vec3]:
    a, b, c = (m[i][:3] for i in range(3))
    cofactors = (cross(b, c), cross(c, a), cross(a, b))
    determinant = dot(a, cofactors[0])
    require(abs(determinant) > 1e-14, "singular mesh transform")
    return cofactors


def edge(a: Vec2, b: Vec2, p: Vec2) -> float:
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])


def intersection_area(a: Triangle, b: Triangle, drop: int) -> float:
    i, j = tuple(axis for axis in range(3) if axis != drop)
    polygon = [(p[i], p[j]) for p in a]
    clip = [(p[i], p[j]) for p in b]
    sign = 1 if edge(*clip) > 0 else -1
    for left, right in zip(clip, [*clip[1:], clip[0]], strict=True):
        prior = polygon[-1]
        prior_dist = sign * edge(left, right, prior)
        result: list[Vec2] = []
        for point in polygon:
            distance = sign * edge(left, right, point)
            if (prior_dist < 0) != (distance < 0):
                t = prior_dist / (prior_dist - distance)
                result.append(
                    (prior[0] + t * (point[0] - prior[0]), prior[1] + t * (point[1] - prior[1]))
                )
            if distance >= 0:
                result.append(point)
            prior, prior_dist = point, distance
        if len(result) < 3:
            return 0.0
        polygon = result
    anchor = polygon[0]
    return abs(sum(edge(anchor, p, q) for p, q in itertools.pairwise(polygon[1:]))) / 2


def check_overlap(faces: list[tuple[Triangle, Vec3, str]]) -> None:
    if len(faces) < 2:
        return
    bounds = [
        (
            tuple(map(min, zip(*tri, strict=True))),
            tuple(map(max, zip(*tri, strict=True))),
            tri,
            n,
            name,
        )
        for tri, n, name in faces
    ]
    axis = max(range(3), key=lambda i: max(b[1][i] for b in bounds) - min(b[0][i] for b in bounds))
    bounds.sort(key=lambda b: b[0][axis])
    active = []
    for left, right, tri, n, name in bounds:
        active = [b for b in active if b[1][axis] + PLANE_TOLERANCE >= left[axis]]
        drop = max(range(3), key=lambda i: abs(n[i]))
        for low, high, other, on, other_name in active:
            if any(
                right[i] + PLANE_TOLERANCE < low[i] or high[i] + PLANE_TOLERANCE < left[i]
                for i in range(3)
            ):
                continue
            if abs(dot(n, on)) < 1 - 1e-10 or any(
                abs(dot(n, subtract(p, tri[0]))) > PLANE_TOLERANCE for p in other
            ):
                continue
            if intersection_area(tri, other, drop) > AREA_TOLERANCE * abs(n[drop]):
                raise ValueError(f"positive-area coplanar overlap: {other_name} and {name}")
        active.append((left, right, tri, n, name))


def check_watertight(triangles: list[Triangle], label: str) -> None:
    """Assert a triangle mesh is closed with balanced directed edges (zero open boundary seams)."""
    require(bool(triangles), f"{label}: watertight check requires at least one triangle")
    directed_edges: Counter[tuple[tuple[int, int, int], tuple[int, int, int]]] = Counter()
    for tri in triangles:
        q = tuple(
            (round(p[0] * WELD_SCALE), round(p[1] * WELD_SCALE), round(p[2] * WELD_SCALE))
            for p in tri
        )
        for u, v in ((q[0], q[1]), (q[1], q[2]), (q[2], q[0])):
            if u != v:
                directed_edges[(u, v)] += 1
    unmatched = 0
    for (u, v), count in directed_edges.items():
        if directed_edges.get((v, u), 0) != count:
            unmatched += abs(count - directed_edges.get((v, u), 0))
    require(
        unmatched == 0,
        f"{label}: limb sub-mesh is not watertight ({unmatched} unbalanced boundary half-edges)",
    )


class Glb:
    def __init__(self, data: bytes):
        require(len(data) >= 20, "truncated GLB header")
        magic, version, length = struct.unpack_from("<4s2I", data)
        require(
            (magic, version, length) == (b"glTF", 2, len(data)),
            "invalid GLB magic, version or file length",
        )
        json_size, chunk_type = struct.unpack_from("<I4s", data, 12)
        bin_header = 20 + json_size
        require(
            chunk_type == b"JSON" and json_size % 4 == 0 and bin_header + 8 <= len(data),
            "invalid GLB JSON chunk range",
        )
        self.doc: Json = json.loads(data[20:bin_header])
        require(self.doc["asset"]["version"] == "2.0", "expected glTF 2.0")
        bin_size, chunk_type = struct.unpack_from("<I4s", data, bin_header)
        require(
            chunk_type == b"BIN\0" and bin_size % 4 == 0 and bin_header + 8 + bin_size == len(data),
            "invalid GLB BIN chunk range",
        )
        buffers = self.doc["buffers"]
        require(len(buffers) == 1 and "uri" not in buffers[0], "expected one embedded GLB buffer")
        declared = unsigned(buffers[0]["byteLength"], "buffer byteLength", 1)
        require(0 <= bin_size - declared <= 3, "GLB BIN length does not match its buffer")
        self.bin = memoryview(data)[bin_header + 8 : bin_header + 8 + declared]
        self.views: list[Json] = self.doc["bufferViews"]
        self.accessors: list[Json] = self.doc["accessors"]
        for index in range(len(self.views)):
            self.view(index)
        self.layouts = [self.accessor_layout(accessor) for accessor in self.accessors]
        self.values: dict[int, list[tuple]] = {}

    def view(self, index: int) -> tuple[int, int, int | None]:
        view = item(self.views, index, "bufferView")
        require(
            type(view["buffer"]) is int and view["buffer"] == 0 and not view.get("extensions"),
            "non-embedded or compressed GLB bufferView",
        )
        start = unsigned(view.get("byteOffset", 0), "view offset")
        size = unsigned(view["byteLength"], "view length", 1)
        require(
            start % 4 == 0 and start + size <= len(self.bin),
            "bufferView byte range or alignment",
        )
        stride = view.get("byteStride")
        if stride is not None:
            require(
                type(stride) is int and 4 <= stride <= 252 and stride % 4 == 0,
                "invalid bufferView byteStride",
            )
        return start, size, stride

    def accessor_layout(self, accessor: Json) -> tuple[struct.Struct, int, int, int]:
        require(
            "sparse" not in accessor and "bufferView" in accessor,
            "sparse or unbacked accessor unsupported",
        )
        component = accessor["componentType"]
        kind = accessor["type"]
        fmt = COMPONENTS[component]
        component_length = struct.calcsize(fmt)
        count = unsigned(accessor["count"], "accessor count", 1)
        row = fmt * COMPONENT_COUNTS[kind]
        if kind.startswith("MAT"):
            dimension = int(kind[-1])
            row = (fmt * dimension + "x" * (-dimension * component_length % 4)) * dimension
        element = struct.Struct("<" + row)
        view_start, view_size, stride = self.view(accessor["bufferView"])
        offset = unsigned(accessor.get("byteOffset", 0), "accessor byteOffset")
        stride = stride or element.size
        require(
            stride >= element.size
            and stride % component_length == 0
            and offset % component_length == 0
            and offset + (count - 1) * stride + element.size <= view_size,
            "accessor byte range or alignment",
        )
        normal = accessor.get("normalized", False)
        require(
            type(normal) is bool and (not normal or component in (5120, 5121, 5122, 5123)),
            "invalid normalized accessor component",
        )
        return element, view_start + offset, stride, count

    def read(
        self, index: int, kind: str, allowed: tuple[int, ...], *, normalized: bool = False
    ) -> list[tuple]:
        accessor = item(self.accessors, index, "accessor")
        component = accessor["componentType"]
        require(
            accessor["type"] == kind and component in allowed,
            f"expected {kind} accessor, got {accessor['type']}/{component}",
        )
        require(
            accessor.get("normalized", False) == (normalized and component != 5126),
            "accessor normalization mismatch",
        )
        if index not in self.values:
            decoder, start, stride, count = self.layouts[index]
            values = [decoder.unpack_from(self.bin, start + i * stride) for i in range(count)]
            if component == 5126:
                require(
                    all(math.isfinite(x) for row in values for x in row),
                    "non-finite GLB accessor data",
                )
            if normalized and component != 5126:
                full_scale = {5120: 127, 5121: 255, 5122: 32767, 5123: 65535}[component]
                values = [tuple(max(-1.0, x / full_scale) for x in row) for row in values]
            self.values[index] = values
        return self.values[index]

    def scene(self) -> tuple[dict[int, Mat4], dict[int, int | None]]:
        scene = item(self.doc["scenes"], self.doc.get("scene", 0), "scene")
        nodes = self.doc["nodes"]
        poses: dict[int, Mat4] = {}
        parents: dict[int, int | None] = {}
        queue = [(index, None) for index in scene["nodes"]]
        for index, parent in queue:
            node = item(nodes, index, "node")
            require(index not in poses, "scene contains a repeated or cyclic node")
            poses[index] = compose(
                IDENTITY if parent is None else poses[parent], node_transform(node)
            )
            parents[index] = parent
            queue.extend((child, index) for child in node.get("children", []))
        require(bool(poses), "empty GLB scene")
        return poses, parents

    def texture_source(self, root: Path, path: Path, info: Json) -> tuple[bytes, Path | None]:
        tex_transform = info.get("extensions", {}).get("KHR_texture_transform", {})
        require(
            info.get("texCoord", 0) == 0 and tex_transform.get("texCoord", 0) == 0,
            "texture must bind TEXCOORD_0",
        )
        texture = item(self.doc["textures"], info["index"], "texture")
        source = texture.get("extensions", {}).get("KHR_texture_basisu", {}).get("source")
        require(
            source is not None and "KHR_texture_basisu" in self.doc.get("extensionsUsed", []),
            "texture is not bound through KHR_texture_basisu",
        )
        if "source" not in texture:
            require(
                "KHR_texture_basisu" in self.doc.get("extensionsRequired", []),
                "KHR_texture_basisu must be required when there is no fallback",
            )
        image = item(self.doc["images"], source, "texture image")
        if "uri" in image:
            require("bufferView" not in image, "texture has both embedded and external image")
            external = asset_path(root, image["uri"], ".ktx2", relative_to=path.parent)
            return external.read_bytes(), external
        require(image.get("mimeType") == "image/ktx2", "wrong embedded KTX2 MIME type")
        start, size, stride = self.view(image["bufferView"])
        require(stride is None, "image bufferView has a byteStride")
        return bytes(self.bin[start : start + size]), None

    def joints(self, skin_id: Any, active: dict[int, Mat4]) -> list[int]:
        skin = item(self.doc.get("skins", []), skin_id, "skin")
        joints = skin["joints"]
        require(
            bool(joints)
            and all(type(joint) is int and joint in active for joint in joints)
            and len(joints) == len(set(joints)),
            "skin joints are missing, reused, or outside the active scene",
        )
        if "skeleton" in skin:
            require(
                type(skin["skeleton"]) is int and skin["skeleton"] in active,
                "skin skeleton is outside the active scene",
            )
        if "inverseBindMatrices" in skin:
            require(
                len(self.read(skin["inverseBindMatrices"], "MAT4", (5126,))) == len(joints),
                "inverse bind matrix count differs from skin joint count",
            )
        return joints


def resolve_asset_class(record: Json) -> tuple[str | None, dict[str, Any] | None]:
    explicit = record.get("asset_class")
    if explicit is not None:
        require(
            isinstance(explicit, str) and explicit in ASSET_CLASS_BUDGETS,
            f"unknown asset_class {explicit!r}",
        )
        return explicit, ASSET_CLASS_BUDGETS[explicit]
    model_id = record.get("id")
    if isinstance(model_id, str) and model_id in ASSET_CLASS_BUDGETS:
        return model_id, ASSET_CLASS_BUDGETS[model_id]
    return None, None


def is_ancestor(parents: dict[int, int | None], ancestor: int, node: int) -> bool:
    current = parents.get(node)
    while current is not None:
        if current == ancestor:
            return True
        current = parents.get(current)
    return False


def validate_sockets(
    glb: Glb,
    record: Json,
    poses: dict[int, Mat4],
    parents: dict[int, int | None],
    required_sockets: tuple[str, ...] = (),
) -> int:
    nodes = glb.doc["nodes"]
    sockets = record.get("sockets", {})
    tagged = {
        node.get("name")
        for i, node in enumerate(nodes)
        if i in poses and node.get("extras", {}).get("socket") is True
    }
    require(
        tagged <= sockets.keys() | set(required_sockets),
        f"unlisted tagged sockets: {tagged - (sockets.keys() | set(required_sockets))}",
    )
    checked_names: set[str] = set()
    for name, rules in sockets.items():
        matches = [index for index in poses if nodes[index].get("name") == name]
        require(len(matches) == 1, f"required socket {name!r} appears {len(matches)} times")
        index = matches[0]
        require("mesh" not in nodes[index], f"socket {name!r} must be a transform node")
        if "parent" in rules:
            parent_name = None if parents[index] is None else nodes[parents[index]].get("name")
            require(
                parent_name == rules["parent"],
                f"socket {name!r} expected parent {rules['parent']!r}, found {parent_name!r}",
            )
        if "position" in rules:
            desired = components(rules["position"], 3, "socket position")
            tolerance = rules.get("tolerance", 0.001)
            require(
                type(tolerance) in (float, int) and 0 < tolerance <= 0.01,
                "socket tolerance exceeds 1 cm",
            )
            actual = transform_point(poses[index], (0, 0, 0))
            require(
                math.dist(actual, desired) <= tolerance,
                f"socket {name!r} is at {actual}, expected {desired}",
            )
        checked_names.add(name)
    for name in required_sockets:
        if name in checked_names:
            continue
        matches = [index for index in poses if nodes[index].get("name") == name]
        require(
            len(matches) == 1,
            f"asset-class required socket {name!r} appears {len(matches)} times",
        )
        require(
            "mesh" not in nodes[matches[0]],
            f"asset-class required socket {name!r} must be a transform node",
        )
        checked_names.add(name)
    return len(checked_names)


def validate_materials(
    glb: Glb,
    root: Path,
    path: Path,
    used: set[int],
    record: Json,
    textures: dict[str, tuple[Path, Json]],
    class_texture_limit: int | None = None,
) -> tuple[str, ...]:
    expected = record.get("material_textures", {})
    names: set[str] = set()
    signature: list[str] = []
    limit = record["limits"].get("texture_size")
    if limit is not None:
        limit = unsigned(limit, "texture size budget", 1)
        if class_texture_limit is not None:
            require(
                limit <= class_texture_limit,
                f"declared texture_size limit {limit} exceeds PRD budget {class_texture_limit}",
            )
    effective_limit = (
        min(limit, class_texture_limit)
        if limit is not None and class_texture_limit is not None
        else (limit if limit is not None else class_texture_limit)
    )

    for index in sorted(used):
        material = item(glb.doc.get("materials", []), index, "material")
        name = material.get("name")
        require(
            isinstance(name, str) and bool(name) and name not in names,
            "used material requires a unique name",
        )
        names.add(name)
        extensions = material.get("extensions", {})
        require(
            extensions.keys() <= {"KHR_materials_emissive_strength", "KHR_materials_unlit"},
            f"{name}: unsupported material extension",
        )
        pbr = material.get("pbrMetallicRoughness", {})
        orm = pbr.get("metallicRoughnessTexture")
        ao = material.get("occlusionTexture")
        require(
            (ao is None) == (orm is None) and (ao is None or ao["index"] == orm["index"]),
            f"{name}: occlusion and metallic-roughness must bind the same ORM texture",
        )
        bindings = {
            "basecolor": pbr.get("baseColorTexture"),
            "normal": material.get("normalTexture"),
            "orm": orm,
            "emissive": material.get("emissiveTexture"),
        }
        declared = expected.get(name, {})
        require(
            declared.keys() == {role for role, info in bindings.items() if info is not None},
            f"{name}: texture roles differ from manifest",
        )
        role_sigs: list[str] = []
        for role, info in bindings.items():
            if info is None:
                continue
            key = declared[role]
            require(key in textures, f"{name} {role}: undeclared texture file {key}")
            expected_path, texture = textures[key]
            require(
                texture["role"] == role,
                f"{name}: exact role mismatch for {key}, wanted {role}",
            )
            actual, external = glb.texture_source(root, path, info)
            if role == "orm":
                ao_data, ao_path = glb.texture_source(root, path, ao)
                require(
                    ao_data == actual and ao_path == external,
                    f"{name}: shared ORM binding differs",
                )
            require(
                (external is None or external == expected_path)
                and digest(actual) == texture["sha256"],
                f"{name}: {role} texture binary/path does not match {key}",
            )
            if effective_limit is not None:
                require(
                    max(texture["width"], texture["height"]) <= effective_limit,
                    f"{name}: texture size {texture['width']}x{texture['height']} over budget {effective_limit}",
                )
            role_sigs.append(f"{role}={texture['sha256']}")
        signature.append(f"{name}({','.join(sorted(role_sigs))})")
    require(expected.keys() <= names, f"unused material bindings {expected.keys() - names}")
    return tuple(sorted(signature))


def check_skin(glb: Glb, attributes: Json, joint_count: int, vertex_count: int) -> None:
    if joint_count == 0:
        require(
            "JOINTS_0" not in attributes and "WEIGHTS_0" not in attributes,
            "skinning attributes without a skin",
        )
        return
    require(
        not ({"JOINTS_1", "WEIGHTS_1"} & attributes.keys()),
        "more than four skin influences unsupported",
    )
    require(
        {"JOINTS_0", "WEIGHTS_0"} <= attributes.keys(),
        "skinned primitive missing joints or weights",
    )
    joints = glb.read(attributes["JOINTS_0"], "VEC4", (5121, 5123))
    weights = glb.read(attributes["WEIGHTS_0"], "VEC4", (5121, 5123, 5126), normalized=True)
    require(
        len(joints) == len(weights) == vertex_count,
        "skin attribute count differs from POSITION",
    )
    require(
        all(0 <= j < joint_count for row in joints for j in row),
        "vertex joint index outside the skin",
    )
    require(
        all(all(0 <= w <= 1 for w in row) and abs(sum(row) - 1) <= 0.012 for row in weights),
        "skin vertex weights do not sum to one",
    )


def validate_animations(
    glb: Glb,
    poses: dict[int, Mat4],
    required_clips: tuple[str, ...] = (),
    manifest_clips: list[str] | None = None,
) -> None:
    animations = glb.doc.get("animations", [])
    actual: list[str] = []
    clip_by_name: dict[str, Json] = {}
    for idx, clip in enumerate(animations):
        name = clip.get("name")
        require(
            isinstance(name, str) and bool(name),
            f"animation {idx} is missing a non-empty name",
        )
        require(name not in clip_by_name, f"duplicate animation clip name {name!r}")
        actual.append(name)
        clip_by_name[name] = clip

    if manifest_clips is not None:
        require(
            sorted(actual) == sorted(manifest_clips) and len(set(manifest_clips)) == len(manifest_clips),
            f"animation clip names differ from manifest: {actual}",
        )
    if required_clips:
        missing = [name for name in required_clips if name not in clip_by_name]
        require(
            not missing,
            f"missing required enemy animation clip(s): {', '.join(missing)}",
        )
        for name in required_clips:
            clip = clip_by_name[name]
            channels = clip.get("channels", [])
            samplers = clip.get("samplers", [])
            require(
                bool(channels) and bool(samplers),
                f"animation clip {name!r} has no channels or samplers",
            )
            max_duration = 0.0
            for ch in channels:
                sampler = item(samplers, ch.get("sampler"), f"{name} sampler")
                target = ch.get("target", {})
                target_node = target.get("node")
                if target_node is not None:
                    require(
                        type(target_node) is int and target_node in poses,
                        f"animation clip {name!r} targets node outside active scene",
                    )
                times = [t for (t,) in glb.read(sampler["input"], "SCALAR", (5126,))]
                require(
                    len(times) >= 2
                    and times[0] >= 0.0
                    and all(a <= b for a, b in itertools.pairwise(times)),
                    f"animation clip {name!r} has invalid keyframe timestamps",
                )
                max_duration = max(max_duration, times[-1] - times[0])
            require(
                max_duration > 0.0,
                f"animation clip {name!r} must have positive duration",
            )


def validate_enemy_dismemberment(
    glb: Glb,
    poses: dict[int, Mat4],
    parents: dict[int, int | None],
    skin_joints: set[int],
    node_local_triangles: dict[int, list[Triangle]],
) -> None:
    """Enforce the 6-bone / 6-watertight-limb / 5-torso-stump / 6-clip dismemberment contract."""
    nodes = glb.doc["nodes"]

    def unique_node(name: str, kind: str) -> int:
        matches = [idx for idx in poses if nodes[idx].get("name") == name]
        require(len(matches) == 1, f"required {kind} {name!r} appears {len(matches)} times")
        return matches[0]

    # 1. Exact 6 anatomical bones present in active skins, with torso as ancestor
    bone_indices: dict[str, int] = {}
    for bone_name in REQUIRED_ENEMY_BONES:
        idx = unique_node(bone_name, "enemy bone")
        require(idx in skin_joints, f"enemy bone {bone_name!r} is not bound in any skin")
        bone_indices[bone_name] = idx
    torso_idx = bone_indices["torso"]
    for child_bone in REQUIRED_ENEMY_BONES[1:]:
        require(
            is_ancestor(parents, torso_idx, bone_indices[child_bone]),
            f"enemy bone {child_bone!r} must descend from 'torso' bone",
        )
    require(
        len(skin_joints) <= MAX_ENEMY_BONES,
        f"enemy bone count {len(skin_joints)} exceeds maximum {MAX_ENEMY_BONES}",
    )

    # 2. Exact 6 pre-split watertight skinned limb sub-meshes
    for limb_name in REQUIRED_ENEMY_LIMB_MESHES:
        idx = unique_node(limb_name, "limb sub-mesh")
        node = nodes[idx]
        require("mesh" in node, f"limb sub-mesh {limb_name!r} has no mesh")
        require("skin" in node, f"limb sub-mesh {limb_name!r} must be skinned")
        check_watertight(node_local_triangles.get(idx, []), limb_name)

    # 3. Exact 5 hidden stump caps parented directly to torso bone
    for stump_name in REQUIRED_ENEMY_STUMP_CAPS:
        idx = unique_node(stump_name, "stump cap")
        node = nodes[idx]
        require("mesh" in node, f"stump cap {stump_name!r} has no mesh")
        require(
            parents.get(idx) == torso_idx,
            f"stump cap {stump_name!r} must be parented directly to 'torso' bone",
        )
        extras_vis = node.get("extras", {}).get("visible")
        require(
            extras_vis is None or extras_vis is False,
            f"stump cap {stump_name!r} must default to visible=false",
        )
        ext_vis = node.get("extensions", {}).get("KHR_node_visibility", {}).get("visible")
        require(
            ext_vis is None or ext_vis is False,
            f"stump cap {stump_name!r} KHR_node_visibility must default to visible=false",
        )


def check_fortification_bounds(points: list[Vec3], label: str) -> None:
    require(bool(points), f"{label}: fortification mesh has no vertices")
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    pitch = max(xs) - min(xs)
    min_y = min(ys)
    require(
        abs(pitch - FORTIFICATION_PITCH_METERS) <= FORTIFICATION_PITCH_TOLERANCE,
        f"{label}: fortification X pitch {pitch:.4f} m outside "
        f"{FORTIFICATION_PITCH_METERS:.2f} +/- {FORTIFICATION_PITCH_TOLERANCE:.3f} m",
    )
    require(
        abs(min_y) <= FORTIFICATION_BASE_Y_TOLERANCE,
        f"{label}: fortification base Y {min_y:.4f} m must sit at 0.000 +/- "
        f"{FORTIFICATION_BASE_Y_TOLERANCE:.3f} m",
    )


def validate_model(
    root: Path, record: Json, textures: dict[str, tuple[Path, Json]]
) -> tuple[ModelStats, dict[str, Any]]:
    path = asset_path(root, record["file"], ".glb")
    data = path.read_bytes()
    require(digest(data) == record["sha256"], "GLB SHA-256 mismatch")

    asset_class, class_budget = resolve_asset_class(record)
    is_enemy = bool(record.get("dismemberment_contract")) or bool(
        class_budget and class_budget.get("enemy_dismemberment")
    )
    is_fortification = bool(record.get("fortification_family") or record.get("damage_state")) or bool(
        class_budget and class_budget.get("fortification")
    )
    required_sockets: tuple[str, ...] = (
        tuple(class_budget.get("required_sockets", ())) if class_budget else ()
    )

    # Enforce PRD asset-class ceilings on declared limits so manifests cannot inflate budgets
    if class_budget is not None:
        for key in ("triangles", "bones", "materials"):
            if key in record["limits"]:
                declared_limit = unsigned(record["limits"][key], f"{key} budget")
                require(
                    declared_limit <= class_budget[key],
                    f"{asset_class}: declared {key} limit {declared_limit} exceeds PRD cap {class_budget[key]}",
                )

    glb = Glb(data)
    poses, parents = glb.scene()
    nodes = glb.doc["nodes"]
    meshes = glb.doc["meshes"]

    # Detect combined multi-state fortification GLB (all 3 state nodes inside one GLB)
    state_roots: dict[str, int] = {}
    if is_fortification and "damage_state" not in record:
        for state_name in REQUIRED_FORTIFICATION_STATES:
            matches = [idx for idx in poses if nodes[idx].get("name") == state_name]
            require(
                len(matches) <= 1,
                f"fortification GLB has duplicate state node {state_name!r}",
            )
            if len(matches) == 1:
                state_roots[state_name] = matches[0]
        if state_roots:
            missing_states = [s for s in REQUIRED_FORTIFICATION_STATES if s not in state_roots]
            require(
                not missing_states,
                f"fortification GLB missing damage state node(s): {', '.join(missing_states)}",
            )

    def node_state_bucket(node_idx: int) -> str | None:
        for state_name, root_idx in state_roots.items():
            if node_idx == root_idx or is_ancestor(parents, root_idx, node_idx):
                return state_name
        return None

    planars = {
        (p["node"], unsigned(p["primitive"], "planar primitive index")): p.get("max_degrees", 2.0)
        for p in record.get("planar_primitives", [])
    }
    require(
        len(planars) == len(record.get("planar_primitives", [])),
        "duplicate planar primitive checks",
    )
    planar_seen: set[tuple[Any, int]] = set()
    used: set[int] = set()
    uses_default_material = False
    bones: set[int] = set()
    faces: list[tuple[Triangle, Vec3, str]] = []
    stump_faces: list[tuple[Triangle, Vec3, str]] = []
    state_faces: dict[str, list[tuple[Triangle, Vec3, str]]] = {s: [] for s in state_roots}
    state_points: dict[str, list[Vec3]] = {s: [] for s in state_roots}
    state_tris: dict[str, int] = {s: 0 for s in state_roots}
    all_world_points: list[Vec3] = []
    node_local_triangles: dict[int, list[Triangle]] = {}

    stump_names_set = set(REQUIRED_ENEMY_STUMP_CAPS)
    stats: ModelStats = {"triangles": 0, "vertices": 0, "file_bytes": len(data)}

    effective_tri_limit = unsigned(record["limits"]["triangles"], "triangles budget")
    if class_budget is not None:
        effective_tri_limit = min(effective_tri_limit, class_budget["triangles"])

    for index, pose in poses.items():
        node = nodes[index]
        if "mesh" not in node:
            require("skin" not in node, "skin bound to a node with no mesh")
            continue
        mesh = item(meshes, node["mesh"], "mesh")
        joints = glb.joints(node["skin"], poses) if "skin" in node else []
        bones.update(joints)
        cofactors = normal_matrix(pose)
        local_tris: list[Triangle] = []
        state_bucket = node_state_bucket(index)
        is_stump_node = is_enemy and node.get("name") in stump_names_set

        for primitive_id, primitive in enumerate(mesh["primitives"]):
            label = f"{node.get('name', index)}/primitive {primitive_id}"
            try:
                require(
                    primitive.get("mode", 4) == 4 and not primitive.get("extensions"),
                    "expected uncompressed TRIANGLES",
                )
                attributes = primitive["attributes"]
                require(
                    {"POSITION", "NORMAL", "TEXCOORD_0"} <= attributes.keys(),
                    "missing POSITION, NORMAL or UV0 (TEXCOORD_0)",
                )
                position_index = attributes["POSITION"]
                positions = glb.read(position_index, "VEC3", (5126,))
                normals = glb.read(attributes["NORMAL"], "VEC3", (5126,))
                uv = glb.read(attributes["TEXCOORD_0"], "VEC2", (5121, 5123, 5126), normalized=True)
                count = len(positions)
                require(
                    len(normals) == len(uv) == count,
                    "NORMAL or UV0 attribute count differs from POSITION",
                )
                require(
                    all(0.98**2 <= dot(n, n) <= 1.02**2 for n in normals),
                    "non-unit vertex normals",
                )
                accessor = glb.accessors[position_index]
                for name, measure in (("min", min), ("max", max)):
                    declared = components(accessor[name], 3, f"POSITION {name}")
                    require(
                        all(
                            abs(measure(p[i] for p in positions) - declared[i]) <= 1e-5
                            for i in range(3)
                        ),
                        f"POSITION {name} does not match the vertex data",
                    )
                check_skin(glb, attributes, len(joints), count)

                material = primitive.get("material")
                bound = {}
                if material is None:
                    uses_default_material = True
                else:
                    bound = item(glb.doc.get("materials", []), material, "material")
                    used.add(material)
                if "TANGENT" in attributes:
                    tangents = glb.read(attributes["TANGENT"], "VEC4", (5126,))
                    require(
                        len(tangents) == count
                        and all(
                            abs(abs(t[3]) - 1) <= 1e-4
                            and 0.98**2 <= dot(t[:3], t[:3]) <= 1.02**2
                            and abs(dot(n, t[:3])) <= 0.03
                            for n, t in zip(normals, tangents, strict=True)
                        ),
                        "invalid tangent basis",
                    )
                elif bound.get("normalTexture"):
                    raise ValueError("normal map requires exported TANGENT")
                pbr = bound.get("pbrMetallicRoughness", {})
                textured = bool(
                    {"baseColorTexture", "metallicRoughnessTexture"} & pbr.keys()
                    or {"occlusionTexture", "normalTexture", "emissiveTexture"} & bound.keys()
                )

                if "indices" in primitive:
                    indices = [
                        i for (i,) in glb.read(primitive["indices"], "SCALAR", (5121, 5123, 5125))
                    ]
                    require(
                        all(0 <= i < count for i in indices),
                        "triangle index outside the vertices",
                    )
                else:
                    indices = list(range(count))
                require(
                    len(indices) >= 3 and len(indices) % 3 == 0,
                    "incomplete TRIANGLES index data",
                )
                prim_tris = len(indices) // 3
                stats["triangles"] += prim_tris
                stats["vertices"] += count
                if state_bucket is not None:
                    state_tris[state_bucket] += prim_tris
                    require(
                        state_tris[state_bucket] <= effective_tri_limit,
                        f"{state_bucket}: triangles over budget ({state_tris[state_bucket]} > {effective_tri_limit})",
                    )
                else:
                    require(
                        stats["triangles"] <= effective_tri_limit,
                        f"triangles over budget ({stats['triangles']} > {effective_tri_limit})",
                    )

                points = [transform_point(pose, point) for point in positions]
                all_world_points.extend(points)
                if state_bucket is not None:
                    state_points[state_bucket].extend(points)

                planar_key = (node.get("name"), primitive_id)
                threshold = planars.get(planar_key)
                if threshold is not None:
                    require(
                        type(threshold) in (float, int) and 0 < threshold <= 15,
                        "invalid planar normal tolerance",
                    )
                    require(
                        planar_key not in planar_seen,
                        f"duplicate node name for planar check {planar_key}",
                    )
                    planar_seen.add(planar_key)
                cutoff = math.cos(math.radians(threshold)) if threshold is not None else None
                for face_index, (a, b, c) in enumerate(
                    zip(indices[::3], indices[1::3], indices[2::3], strict=True)
                ):
                    if textured:
                        require(
                            abs(edge(uv[a], uv[b], uv[c])) > 1e-12,
                            f"zero-area UV0 triangle {face_index}",
                        )
                    local_tris.append((positions[a], positions[b], positions[c]))
                    tri = (points[a], points[b], points[c])
                    n = unit(cross(subtract(tri[1], tri[0]), subtract(tri[2], tri[0])))
                    if cutoff is not None:
                        for vertex in (a, b, c):
                            corner = unit(tuple(dot(row, normals[vertex]) for row in cofactors))
                            require(
                                dot(n, corner) >= cutoff,
                                f"planar corner normal deviates by >{threshold} deg",
                            )
                    entry = (tri, n, f"{label} triangle {face_index}")
                    if state_bucket is not None:
                        state_faces[state_bucket].append(entry)
                    elif is_stump_node:
                        stump_faces.append(entry)
                    else:
                        faces.append(entry)
            except (KeyError, TypeError, ValueError) as error:
                raise ValueError(f"{label}: {error}") from error

        node_local_triangles[index] = local_tris

    has_any_faces = bool(faces) or bool(stump_faces) or any(state_faces.values())
    require(
        has_any_faces and planar_seen == planars.keys(),
        f"no faces or missing planar primitives: {planars.keys() - planar_seen}",
    )
    stats.update(
        materials=len(used) + int(uses_default_material),
        bones=len(bones),
        sockets=validate_sockets(glb, record, poses, parents, required_sockets),
    )

    for key in ("triangles", "materials", "bones", "sockets", "file_bytes", "vertices"):
        if key not in record["limits"] and key in ("file_bytes", "vertices"):
            continue
        if key == "triangles" and state_roots:
            # Combined 3-state fortification GLB enforces per-state tri budget above.
            continue
        limit = unsigned(record["limits"][key], f"{key} budget")
        if class_budget is not None and key in class_budget:
            limit = min(limit, class_budget[key])
        require(stats[key] <= limit, f"{key} over budget: {stats[key]} > {limit}")

    # Animations & Dismemberment Contract
    required_anims = REQUIRED_ENEMY_ANIMATIONS if is_enemy else ()
    manifest_anims = record.get("animations")
    if required_anims or manifest_anims is not None:
        validate_animations(glb, poses, required_anims, manifest_anims)
    if is_enemy:
        validate_enemy_dismemberment(glb, poses, parents, bones, node_local_triangles)

    # Fortification 3-State & 0.22 m Pitch Contract
    fortification_meta: dict[str, Any] = {}
    if is_fortification:
        if state_roots:
            for state_name in REQUIRED_FORTIFICATION_STATES:
                check_fortification_bounds(state_points[state_name], state_name)
                check_overlap(state_faces[state_name])
            fortification_meta["combined_states"] = True
        else:
            damage_state = record.get("damage_state")
            require(
                damage_state in REQUIRED_FORTIFICATION_STATES,
                f"fortification model must declare damage_state in {REQUIRED_FORTIFICATION_STATES} "
                f"or export named state nodes {REQUIRED_FORTIFICATION_STATES}",
            )
            check_fortification_bounds(all_world_points, damage_state)
            fortification_meta["family"] = record.get("fortification_family") or asset_class or record["id"]
            fortification_meta["damage_state"] = damage_state

    class_tex_limit = class_budget["texture_size"] if class_budget is not None else None
    material_sig = validate_materials(glb, root, path, used, record, textures, class_tex_limit)
    fortification_meta["material_signature"] = material_sig

    if not state_roots:
        check_overlap(faces)
        if stump_faces:
            check_overlap(stump_faces)

    return stats, fortification_meta


def verify_manifest(path: Path, decoder: Decoder | None) -> tuple[int, int]:
    document = json.loads(path.read_text(encoding="utf-8"))
    require(
        type(document["version"]) is int and document["version"] == 1,
        "expected asset manifest version 1",
    )
    textures: dict[str, tuple[Path, Json]] = {}
    root = path.resolve().parent
    seen_paths: set[Path] = set()
    series: dict[str, dict[int, tuple[ModelStats, Json]]] = {}
    fortification_families: dict[tuple[str, int], dict[str, tuple[str, ...]]] = {}

    for record in document["textures"]:
        name = record["file"]
        address = asset_path(root, name, ".ktx2")
        require(address not in seen_paths and name not in textures, f"duplicate texture {name!r}")
        try:
            validate_texture(address.read_bytes(), record, decoder)
        except (KeyError, TypeError, ValueError, OSError) as error:
            raise ValueError(f"{name}: {error}") from error
        textures[name] = (address, record)
        seen_paths.add(address)
        if decoder is not None and record["role"] == "orm" and not record.get("samples"):
            print(f"{name}: decoded ORM without independent channel reference samples")

    for model in document["models"]:
        name = model["id"]
        level = unsigned(model["lod"], "LOD")
        siblings = series.setdefault(name, {})
        address = asset_path(root, model["file"], ".glb")
        require(
            level not in siblings and address not in seen_paths,
            f"duplicate GLB or {name} LOD{level}",
        )
        try:
            stats, fort_meta = validate_model(root, model, textures)
        except (KeyError, TypeError, ValueError, OSError) as error:
            raise ValueError(f"{name} LOD{level}: {error}") from error
        siblings[level] = (stats, model)
        seen_paths.add(address)

        if "family" in fort_meta:
            family_key = (fort_meta["family"], level)
            family_states = fortification_families.setdefault(family_key, {})
            state = fort_meta["damage_state"]
            require(
                state not in family_states,
                f"fortification family {fort_meta['family']!r} LOD{level}: duplicate state {state!r}",
            )
            family_states[state] = fort_meta["material_signature"]

        print(
            f"{name} LOD{level}: {stats['triangles']} tris, {stats['materials']} materials, "
            f"{stats['bones']} bones, {stats['sockets']} sockets"
        )

    for (family_name, level), states in fortification_families.items():
        missing = [s for s in REQUIRED_FORTIFICATION_STATES if s not in states]
        require(
            not missing,
            f"fortification family {family_name!r} LOD{level} missing state(s): {', '.join(missing)}",
        )
        signatures = set(states.values())
        require(
            len(signatures) == 1,
            f"fortification family {family_name!r} LOD{level} states must share one material/texture atlas",
        )

    for name, siblings in series.items():
        levels = sorted(siblings)
        require(
            levels == list(range(len(levels))),
            f"{name}: LOD chain must start at 0 and be contiguous",
        )
        for low, high in itertools.pairwise(levels):
            near, near_record = siblings[low]
            far, far_record = siblings[high]
            require(
                far["triangles"] < near["triangles"],
                f"{name}: LOD{high} does not reduce triangle count",
            )
            require(
                far_record.get("sockets", {}) == near_record.get("sockets", {}),
                f"{name}: LOD{high} changes the socket contract",
            )
    require(bool(seen_paths), "empty asset manifest")
    return len(document["models"]), len(textures)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifest", action="append", type=Path, help="Check this local manifest (repeatable)."
    )
    parser.add_argument(
        "--ktx", type=Path, default=DEFAULT_KTX, help="Path to the pinned 4.4.2 ktx executable."
    )
    parser.add_argument(
        "--headers-only",
        action="store_true",
        help="Check GLB geometry and KTX2 headers without pixel decoding.",
    )
    args = parser.parse_args()
    manifests = args.manifest or [path for path in DEFAULT_MANIFESTS if path.exists()]
    if not manifests:
        print("No staged model or material manifests yet. Use --manifest PATH for an asset.")
        return

    decoder = None
    if not args.headers_only:

        @functools.lru_cache(maxsize=1)
        def executable() -> Path:
            return checked_ktx(args.ktx)

        def decoder(data: bytes) -> bytes:
            return decode_ktx2(executable(), data)

    for path in manifests:
        models, textures = verify_manifest(path, decoder)
        detail = (
            "headers only, pixels unverified"
            if args.headers_only
            else "including KTX2 RGBA8 pixel checks"
        )
        print(f"{path}: {models} GLBs and {textures} KTX2 textures passed ({detail}).")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, ValueError, OSError) as error:
        sys.exit(str(error))
