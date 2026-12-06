"""Build the combined P3 + P6 War-Chest icon atlas from approved sources (P6-T6).

Run with pinned tooling (deterministic output):
  uv run --no-project --with pillow==13.0.0 --with numpy==2.5.5 \
    python scripts/assets/build_p6_ui_atlas.py

Inputs (never modified): the P3 atlas assets-source/ui/atlas/war-chest-icons.{png,json}, copied
pixel-exact, and the 11 owner-approved P6 cutouts under assets-source/p6-ui/originals/cutouts/.
Outputs: assets-source/p6-ui/atlas/war-chest-icons-p6.{png,json} and a derivatives.atlas record
in assets-source/p6-ui/manifest.json.
"""

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_ui_assets import CELL, COLUMNS, process_icon, write_png  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
P3_UI = REPO / "assets-source" / "ui"
P6_UI = REPO / "assets-source" / "p6-ui"
P3_PNG = P3_UI / "atlas" / "war-chest-icons.png"
P3_JSON = P3_UI / "atlas" / "war-chest-icons.json"
OUT_PNG = P6_UI / "atlas" / "war-chest-icons-p6.png"
OUT_JSON = P6_UI / "atlas" / "war-chest-icons-p6.json"
MIN_GUTTER = 4  # mirrors scripts/assets/validate_ui_assets.py

P6_LABELS: dict[str, str] = {
    "sword": "Sword",
    "battle-axe": "Battle Axe",
    "shotgun": "Blunderbuss",
    "grenade": "Alchemical Grenade",
    "stone-wall": "Stone Wall",
    "spike-trap": "Spike Trap",
    "barbed-wire": "Barbed Wire",
    "ballista-turret": "Ballista Turret",
    "fireball": "Fireball",
    "chain-lightning": "Chain Lightning",
    "frost-nova": "Frost Nova",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"build_p6_ui_atlas: {message}")


def uv_for(x: int, y: int, width: int, height: int) -> dict:
    return {"u0": x / width, "v0": y / height, "u1": (x + CELL) / width, "v1": (y + CELL) / height}


def build() -> tuple[np.ndarray, dict]:
    p3_meta = json.loads(P3_JSON.read_text(encoding="utf-8"))
    p3_pixels = np.asarray(Image.open(P3_PNG).convert("RGBA"), dtype=np.uint8)
    require(p3_meta["cell"] == CELL and p3_meta["columns"] == COLUMNS, "P3 atlas grid drift")
    require(p3_pixels.shape == (p3_meta["height"], p3_meta["width"], 4), "P3 atlas dims")

    p6_manifest = json.loads((P6_UI / "manifest.json").read_text(encoding="utf-8"))
    icons = p6_manifest["icons"]
    require([i["key"] for i in icons] == list(P6_LABELS), "P6 icon keys/order drift")
    p3_keys = {f["key"] for f in p3_meta["frames"]}
    require(not p3_keys & set(P6_LABELS), "P6 icon key collides with a P3 frame key")

    total = len(p3_meta["frames"]) + len(icons)
    used_rows = (total + COLUMNS - 1) // COLUMNS
    rows = 1 << (used_rows - 1).bit_length()  # pad to a power-of-two texture height
    width, height = COLUMNS * CELL, rows * CELL
    atlas = np.zeros((height, width, 4), dtype=np.uint8)  # unused padding cells: all-zero texels

    frames: list[dict] = []
    for index, record in enumerate(p3_meta["frames"]):
        f = record["frame"]
        require(
            (f["x"], f["y"]) == ((index % COLUMNS) * CELL, (index // COLUMNS) * CELL), "P3 order"
        )
        atlas[f["y"] : f["y"] + CELL, f["x"] : f["x"] + CELL] = p3_pixels[
            f["y"] : f["y"] + CELL, f["x"] : f["x"] + CELL
        ]
        frames.append({**record, "uv": uv_for(f["x"], f["y"], width, height)})

    for offset, icon in enumerate(icons):
        index = len(p3_meta["frames"]) + offset
        key = icon["key"]
        cutout = P6_UI / icon["cutoutFile"]
        require(sha256(cutout) == icon["cutoutSha256"], f"{key}: cutout sha256 mismatch")
        cell = process_icon(cutout)
        x, y = (index % COLUMNS) * CELL, (index // COLUMNS) * CELL
        atlas[y : y + CELL, x : x + CELL] = cell
        ys, xs = np.nonzero(cell[..., 3])
        require(len(ys) > 0, f"{key}: processed cell is empty")
        frames.append(
            {
                "key": key,
                "label": P6_LABELS[key],
                "branch": icon["branch"],
                "locked": False,
                "frame": {"x": x, "y": y, "w": CELL, "h": CELL},
                "content": {
                    "x": x + int(xs.min()),
                    "y": y + int(ys.min()),
                    "w": int(xs.max() - xs.min() + 1),
                    "h": int(ys.max() - ys.min() + 1),
                },
                "uv": uv_for(x, y, width, height),
                "source": icon["cutoutFile"],
            }
        )

    meta = {key: value for key, value in p3_meta.items() if key != "frames"}
    meta.update(
        {
            "image": OUT_PNG.name,
            "width": width,
            "height": height,
            "rows": rows,
            "frames": frames,
        }
    )
    return atlas, meta


def validate(atlas: np.ndarray, meta: dict, p3_meta: dict) -> None:
    width, height = meta["width"], meta["height"]
    require(
        meta["rows"] * meta["cell"] == height and meta["columns"] * meta["cell"] == width, "grid"
    )
    require(height & (height - 1) == 0 and width & (width - 1) == 0, "power-of-two dims")
    occupied: set[tuple[int, int]] = set()
    for frame in meta["frames"]:
        key, f, c, uv = frame["key"], frame["frame"], frame["content"], frame["uv"]
        cell = (f["x"] // CELL, f["y"] // CELL)
        require(cell not in occupied and f["w"] == f["h"] == CELL, f"{key}: frame overlap")
        occupied.add(cell)
        require(
            abs(uv["u0"] - f["x"] / width) < 1e-9 and abs(uv["v0"] - f["y"] / height) < 1e-9, key
        )
        require(abs(uv["u1"] - (f["x"] + CELL) / width) < 1e-9, f"{key}: u1")
        require(abs(uv["v1"] - (f["y"] + CELL) / height) < 1e-9, f"{key}: v1")
        require(c["x"] - f["x"] >= MIN_GUTTER and c["y"] - f["y"] >= MIN_GUTTER, f"{key}: gutter")
        require(f["x"] + CELL - (c["x"] + c["w"]) >= MIN_GUTTER, f"{key}: right gutter")
        require(f["y"] + CELL - (c["y"] + c["h"]) >= MIN_GUTTER, f"{key}: bottom gutter")
        alpha = atlas[f["y"] : f["y"] + CELL, f["x"] : f["x"] + CELL, 3]
        require(bool(alpha.any()), f"{key}: empty cell")
    decoded = np.asarray(Image.open(OUT_PNG).convert("RGBA"), dtype=np.uint8)
    require(np.array_equal(decoded, atlas), "written PNG does not round-trip")
    p3_pixels = np.asarray(Image.open(P3_PNG).convert("RGBA"), dtype=np.uint8)
    require(np.array_equal(decoded[: p3_meta["height"]], p3_pixels), "P3 frames not pixel-exact")


def write_manifest_record(meta: dict) -> None:
    manifest_path = P6_UI / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.setdefault("derivatives", {})["atlas"] = {
        "image": {
            "file": OUT_PNG.relative_to(P6_UI).as_posix(),
            "sha256": sha256(OUT_PNG),
            "bytes": OUT_PNG.stat().st_size,
            "width": meta["width"],
            "height": meta["height"],
        },
        "meta": {
            "file": OUT_JSON.relative_to(P6_UI).as_posix(),
            "sha256": sha256(OUT_JSON),
            "bytes": OUT_JSON.stat().st_size,
        },
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    atlas, meta = build()
    write_png(OUT_PNG, atlas)
    OUT_JSON.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    validate(atlas, meta, json.loads(P3_JSON.read_text(encoding="utf-8")))
    write_manifest_record(meta)
    print(
        f"built {OUT_PNG.relative_to(REPO)} ({meta['width']}x{meta['height']}, "
        f"{len(meta['frames'])} frames) sha256={sha256(OUT_PNG)}"
    )


if __name__ == "__main__":
    main()
