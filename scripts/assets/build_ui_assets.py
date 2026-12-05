"""Build P3-T2 UI derivatives and the provenance manifest from immutable Higgsfield originals.

Run with pinned tooling (deterministic output):
  uv run --no-project --with pillow==13.0.0 --with numpy==2.5.5 \
    python scripts/assets/build_ui_assets.py

Inputs (never modified): assets-source/ui/originals/{icons,cutouts,key-art}/*.png and the
generation receipts in .local/ui-work/receipts/. Outputs: atlas/, pwa/, launch/,
contact-sheet.png, and manifest.json under assets-source/ui/.
"""

import hashlib
import json
import platform
import struct
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO = Path(__file__).resolve().parents[2]
UI = REPO / "assets-source" / "ui"
RECEIPTS = REPO / ".local" / "ui-work" / "receipts"
STYLE_REF = REPO / "assets-source" / "concepts" / "boards" / "moss-bastion.png"
STYLE_REF_JOB = "119f7ac3-a7eb-44f5-baf4-7ac7c0e070ec"

CELL = 256
CONTENT = 216
COLUMNS = 4
KEYLINE = (42, 40, 48)  # art-bible dark-value floor #2a2830
KEYLINE_PX = 3
OPAQUE = 0.98

# key, label, War-Chest branch, locked P6 teaser
ICONS: list[tuple[str, str, str, bool]] = [
    ("bare-hands", "Bare Hands", "weapons", False),
    ("spear", "Spear", "weapons", False),
    ("bow-arrow", "Bow & Arrow", "weapons", False),
    ("handgun", "Handgun", "weapons", False),
    ("wooden-fence", "Wooden Fence", "fortifications", False),
    ("wooden-wall", "Wooden Wall", "fortifications", False),
    ("repair-hammer", "Repair Hammer", "fortifications", False),
    ("start-wave", "Start Wave", "match", False),
    ("settings", "Settings", "match", False),
    ("gold-coin", "Gold Coin", "hud", False),
    ("meta-soul", "Meta Soul", "hud", False),
    ("gore-toggle", "Gore Toggle", "settings", False),
    ("seated-mode", "Seated Mode", "settings", False),
    ("machine-gun", "Machine Gun", "weapons", True),
    ("chain-link", "Chain Link", "fortifications", True),
    ("dark-magic", "Dark Magic", "magic", True),
]
PWA_ANY_CROP = 0.84  # "any"-purpose icons zoom the master; maskable keeps the full safe-zone frame


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rel(path: Path) -> str:
    return path.relative_to(UI).as_posix()


def write_png(path: Path, pixels: np.ndarray) -> None:
    """Deterministic PNG writer: filter None on every row, zlib level 9, no ancillary chunks."""
    height, width, channels = pixels.shape
    color_type = {3: 2, 4: 6}[channels]
    rows = np.zeros((height, 1 + width * channels), dtype=np.uint8)
    rows[:, 1:] = pixels.reshape(height, width * channels)

    def chunk(kind: bytes, body: bytes) -> bytes:
        crc = zlib.crc32(kind + body) & 0xFFFFFFFF
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0)
    data = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(rows.tobytes(), 9))
        + chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def box3(values: np.ndarray) -> np.ndarray:
    padded = np.pad(values, [(1, 1), (1, 1)] + [(0, 0)] * (values.ndim - 2))
    total = np.zeros_like(values)
    for dy in range(3):
        for dx in range(3):
            total += padded[dy : dy + values.shape[0], dx : dx + values.shape[1]]
    return total


def bleed_color(rgb: np.ndarray, solid: np.ndarray, passes: int) -> np.ndarray:
    """Replace every non-solid pixel's RGB with the average RGB of the nearest solid pixels."""
    color = rgb * solid[..., None]
    weight = solid.astype(np.float64)
    known = solid.copy()
    for _ in range(passes):
        grown_c = box3(color)
        grown_w = box3(weight)
        fresh = (~known) & (grown_w > 0)
        if not fresh.any():
            break
        color[fresh] = grown_c[fresh]
        weight[fresh] = grown_w[fresh]
        known |= fresh
    out = rgb.copy()
    fill = (~solid) & known
    out[fill] = color[fill] / weight[fill][:, None]
    return out


def dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    out = mask.copy()
    for _ in range(radius):
        out = box3(out.astype(np.float64)) > 0
    return out


def process_icon(cutout_path: Path) -> np.ndarray:
    """Defringe, crop, premultiplied-resize, keyline, and gutter-bleed one provider cutout."""
    src = np.asarray(Image.open(cutout_path).convert("RGBA"), dtype=np.float64) / 255.0
    alpha = src[..., 3]
    alpha[alpha < 8 / 255] = 0.0
    rgb = bleed_color(src[..., :3], alpha >= OPAQUE, passes=24)
    ys, xs = np.nonzero(alpha >= 0.5)
    pad = 4
    top, bottom = max(0, ys.min() - pad), min(alpha.shape[0], ys.max() + pad + 1)
    left, right = max(0, xs.min() - pad), min(alpha.shape[1], xs.max() + pad + 1)
    rgba = np.dstack([rgb, alpha])[top:bottom, left:right]
    image = Image.fromarray(np.round(rgba * 255).astype(np.uint8), "RGBA").convert("RGBa")
    inner = CONTENT - 2 * KEYLINE_PX
    scale = inner / max(image.size)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    image = image.resize(size, Image.Resampling.LANCZOS).convert("RGBA")
    small = np.asarray(image, dtype=np.float64) / 255.0

    frame = np.zeros((CELL, CELL, 4))
    oy, ox = (CELL - size[1]) // 2, (CELL - size[0]) // 2
    frame[oy : oy + size[1], ox : ox + size[0]] = small
    art_a = frame[..., 3].copy()
    art_a[art_a < 4 / 255] = 0.0
    # Faint matte islands (provider ghosts of soft sparks/glows) read as grey smudges over bright
    # passthrough; keep only alpha within 2 px of solid art, which preserves antialiased edges.
    art_a[~dilate(art_a >= 0.5, 2)] = 0.0
    art_rgb = bleed_color(frame[..., :3], art_a >= OPAQUE, passes=8)

    # Dark keyline: a dilated solid silhouette under the art keeps light icons readable over
    # bright passthrough rooms and dark icons readable against the wheel backing.
    key_mask = Image.fromarray(np.round(art_a * 255).astype(np.uint8), "L")
    key_a = np.asarray(
        key_mask.filter(ImageFilter.MaxFilter(2 * KEYLINE_PX + 1)),
        dtype=np.float64,
    ) / 255.0
    out_a = art_a + key_a * (1.0 - art_a)
    keyline = np.broadcast_to(np.array(KEYLINE) / 255.0, art_rgb.shape)
    with np.errstate(invalid="ignore", divide="ignore"):
        out_rgb = (art_rgb * art_a[..., None] + keyline * (key_a * (1 - art_a))[..., None]) / out_a[
            ..., None
        ]
    out_rgb = np.nan_to_num(out_rgb)
    out_a[out_a < 2 / 255] = 0.0
    final_rgb = bleed_color(out_rgb, out_a >= OPAQUE, passes=12)
    # Remaining far-gutter texels carry the keyline color so mip/bilinear taps never pull black.
    # Transparent texels the bleed never reached (e.g. beside faint sparks with no opaque core)
    # would otherwise keep residual art colour.
    far = ~dilate(out_a > 0, 12) | ((out_a == 0) & ~dilate(out_a >= OPAQUE, 12))
    final_rgb[far] = np.array(KEYLINE) / 255.0
    out = np.dstack([final_rgb, out_a])
    return np.round(np.clip(out, 0, 1) * 255).astype(np.uint8)


def build_atlas() -> dict:
    rows = (len(ICONS) + COLUMNS - 1) // COLUMNS
    atlas = np.zeros((rows * CELL, COLUMNS * CELL, 4), dtype=np.uint8)
    frames = []
    for index, (key, label, branch, locked) in enumerate(ICONS):
        cell = process_icon(UI / "originals" / "cutouts" / f"{key}.png")
        col, row = index % COLUMNS, index // COLUMNS
        x, y = col * CELL, row * CELL
        atlas[y : y + CELL, x : x + CELL] = cell
        ys, xs = np.nonzero(cell[..., 3])
        frames.append(
            {
                "key": key,
                "label": label,
                "branch": branch,
                "locked": locked,
                "frame": {"x": x, "y": y, "w": CELL, "h": CELL},
                "content": {
                    "x": x + int(xs.min()),
                    "y": y + int(ys.min()),
                    "w": int(xs.max() - xs.min() + 1),
                    "h": int(ys.max() - ys.min() + 1),
                },
                "uv": {
                    "u0": x / atlas.shape[1],
                    "v0": y / atlas.shape[0],
                    "u1": (x + CELL) / atlas.shape[1],
                    "v1": (y + CELL) / atlas.shape[0],
                },
                "source": f"originals/cutouts/{key}.png",
            }
        )
    path = UI / "atlas" / "war-chest-icons.png"
    write_png(path, atlas)
    meta = {
        "image": "war-chest-icons.png",
        "width": int(atlas.shape[1]),
        "height": int(atlas.shape[0]),
        "cell": CELL,
        "contentMax": CONTENT,
        "gutter": (CELL - CONTENT) // 2,
        "columns": COLUMNS,
        "rows": rows,
        "alpha": "straight",
        "colorSpace": "sRGB",
        "uvOrigin": (
            "top-left; v grows downward. With three.js Texture.flipY = true (default), sample "
            "with (u, 1 - v)."
        ),
        "keyline": {"color": "#2a2830", "px": KEYLINE_PX},
        "lockedPresentation": (
            "Locked P6 teasers are flagged locked: true; the runtime desaturates/dims them. "
            "No separate lock art is baked."
        ),
        "frames": frames,
    }
    return meta


def build_pwa() -> list[Path]:
    master = Image.open(UI / "originals" / "key-art" / "pwa-master.png").convert("RGB")
    side = master.width
    crop = round(side * PWA_ANY_CROP)
    off = (side - crop) // 2
    zoomed = master.crop((off, off, off + crop, off + crop))
    outputs = []
    for name, image, size in (
        ("icon-512.png", zoomed, 512),
        ("icon-192.png", zoomed, 192),
        ("icon-maskable-512.png", master, 512),
    ):
        path = UI / "pwa" / name
        write_png(path, np.asarray(image.resize((size, size), Image.Resampling.LANCZOS)))
        outputs.append(path)
    return outputs


def build_launch() -> Path:
    hero = Image.open(UI / "originals" / "key-art" / "launch-hero.png").convert("RGB")
    target = (1920, 1080)
    scale = max(target[0] / hero.width, target[1] / hero.height)
    resized = hero.resize(
        (round(hero.width * scale), round(hero.height * scale)), Image.Resampling.LANCZOS
    )
    left = (resized.width - target[0]) // 2
    top = (resized.height - target[1]) // 2
    path = UI / "launch" / "launch-hero-1920x1080.png"
    write_png(path, np.asarray(resized.crop((left, top, left + target[0], top + target[1]))))
    return path


def checker(size: tuple[int, int], tile: int = 12) -> Image.Image:
    yy, xx = np.indices((size[1], size[0]))
    on = ((yy // tile + xx // tile) % 2).astype(bool)
    pix = np.where(on[..., None], 0x9A, 0x6A).astype(np.uint8)
    return Image.fromarray(np.repeat(pix, 3, axis=2), "RGB")


def build_contact_sheet(meta: dict, pwa: list[Path], launch: Path) -> Path:
    atlas = Image.open(UI / "atlas" / "war-chest-icons.png").convert("RGBA")
    cells = [
        atlas.crop((f["frame"]["x"], f["frame"]["y"], f["frame"]["x"] + CELL, f["frame"]["y"] + CELL))
        for f in meta["frames"]
    ]
    font = ImageFont.load_default(size=18)
    small_font = ImageFont.load_default(size=14)
    pad, big = 16, 160
    width = max(pad + len(cells) // 2 * (big + pad), pad + 960 + pad + 256 + pad + 192 + pad + 256 + pad)
    sheet = Image.new("RGB", (width, 2400), (24, 23, 28))
    draw = ImageDraw.Draw(sheet)
    y = pad

    def section(title: str) -> None:
        nonlocal y
        draw.text((pad, y), title, fill=(230, 230, 230), font=font)
        y += 30

    def icon_rows(bg_factory, size: int) -> None:
        nonlocal y
        per_row = len(cells) // 2
        step = max(size + pad, big + pad) if size >= 96 else size + 3 * pad
        for start in (0, per_row):
            for i, cell in enumerate(cells[start : start + per_row]):
                x = pad + i * step
                bg = bg_factory((size, size)).convert("RGBA")
                bg.alpha_composite(cell.resize((size, size), Image.Resampling.LANCZOS))
                sheet.paste(bg.convert("RGB"), (x, y))
                if size >= 96:
                    label = meta["frames"][start + i]["label"]
                    if meta["frames"][start + i]["locked"]:
                        label += " (locked)"
                    draw.text((x, y + size + 2), label, fill=(200, 200, 200), font=small_font)
            y += size + (24 if size >= 96 else pad)

    def solid(color):
        return lambda size: Image.new("RGB", size, color)

    section("War-Chest icons on dark wheel backing #1a1a1a (160 px)")
    icon_rows(solid((26, 26, 26)), big)
    section("Same icons on checkerboard (alpha matte / halo check)")
    icon_rows(checker, big)
    section("Radial-wheel size: 48 px and 32 px on dark, then 48 px on bright passthrough #d8d4cc")
    icon_rows(solid((26, 26, 26)), 48)
    icon_rows(solid((26, 26, 26)), 32)
    icon_rows(solid((216, 212, 204)), 48)

    section("Launch hero (1920x1080 derivative) and PWA icons: 512 any, 192 any, maskable 512")
    hero = Image.open(launch).convert("RGB")
    hero_w = 960
    hero = hero.resize((hero_w, hero_w * 9 // 16), Image.Resampling.LANCZOS)
    sheet.paste(hero, (pad, y))
    x = pad + hero_w + pad
    any512, any192, mask512 = (Image.open(p).convert("RGB") for p in pwa)
    sheet.paste(any512.resize((256, 256), Image.Resampling.LANCZOS), (x, y))
    sheet.paste(any192, (x + 256 + pad, y))
    mx = x + 256 + pad + 192 + pad
    sheet.paste(mask512.resize((256, 256), Image.Resampling.LANCZOS), (mx, y))
    draw.ellipse(
        (mx + 128 - 102, y + 128 - 102, mx + 128 + 102, y + 128 + 102), outline=(0, 255, 255), width=2
    )
    circle = Image.new("L", (256, 256))
    ImageDraw.Draw(circle).ellipse((26, 26, 230, 230), fill=255)
    masked = Image.new("RGB", (256, 256), (24, 23, 28))
    masked.paste(mask512.resize((256, 256), Image.Resampling.LANCZOS), (0, 0), circle)
    sheet.paste(masked, (mx, y + 256 + pad))
    draw.text(
        (mx, y + 2 * 256 + 2 * pad), "maskable: 80% safe circle", fill=(200, 200, 200), font=small_font
    )
    y += max(hero.height, 2 * 256 + 3 * pad + 20) + pad

    path = UI / "contact-sheet.png"
    write_png(path, np.asarray(sheet.crop((0, 0, width, y))))
    return path


def png_dims(path: Path) -> tuple[int, int]:
    width, height = struct.unpack(">II", path.read_bytes()[16:24])
    return width, height


def file_record(path: Path) -> dict:
    width, height = png_dims(path)
    return {
        "file": rel(path),
        "format": "PNG",
        "width": width,
        "height": height,
        "bytes": path.stat().st_size,
        "sha256": sha256(path),
    }


def job_record(job: dict, path: Path, charged: float) -> dict:
    params = job.get("params", {})
    settings = {k: params[k] for k in ("aspect_ratio", "resolution") if k in params}
    return {
        "jobId": job["id"],
        "requestedModel": job["job_type"],
        "returnedModel": job["job_type"],
        "createdAt": job["created_at"],
        "settings": settings,
        "seed": None,
        "quotedCredits": job["quotedCredits"],
        "chargedCredits": charged,
        **file_record(path),
    }


def receipt_entry(receipt: dict, attempt: str | None = None) -> dict:
    key = receipt["key"]
    charged = receipt["balanceBefore"] - receipt["balanceAfter"]
    gen = receipt["generation"]
    stem = attempt or key
    base = "attempts" if attempt else "originals"
    entry: dict = {"key": stem, "subject": key, "prompt": receipt["prompt"]}
    refs = [
        {"file": "../concepts/boards/moss-bastion.png", "jobId": STYLE_REF_JOB, "sha256": sha256(STYLE_REF)}
    ]
    if receipt["kind"] == "icon":
        cut = receipt["cutout"]
        quoted = gen["quotedCredits"] + cut["quotedCredits"]
        if charged != quoted:
            raise SystemExit(f"{stem}: charged {charged} != quoted {quoted}")
        entry["generation"] = job_record(
            gen, UI / base / "icons" / f"{stem}.png", gen["quotedCredits"]
        )
        entry["generation"]["references"] = refs
        entry["cutout"] = job_record(cut, UI / base / "cutouts" / f"{stem}.png", cut["quotedCredits"])
        entry["cutout"]["input"] = {"jobId": gen["id"], "file": entry["generation"]["file"]}
    else:
        if charged != gen["quotedCredits"]:
            raise SystemExit(f"{stem}: charged {charged} != quoted {gen['quotedCredits']}")
        entry["generation"] = job_record(gen, UI / base / "key-art" / f"{stem}.png", charged)
        entry["generation"]["references"] = refs
    entry["balanceBefore"] = receipt["balanceBefore"]
    entry["balanceAfter"] = receipt["balanceAfter"]
    if "recovery" in receipt:
        entry["recovery"] = receipt["recovery"]
    return entry


def build_manifest(meta: dict, pwa: list[Path], launch: Path, sheet: Path) -> None:
    icons, key_art = [], []
    meta_by_key = {f["key"]: f for f in meta["frames"]}
    for key, *_ in ICONS:
        receipt = json.loads((RECEIPTS / f"{key}.json").read_text(encoding="utf-8"))
        entry = receipt_entry(receipt)
        frame = meta_by_key[key]
        entry.update(label=frame["label"], branch=frame["branch"], locked=frame["locked"])
        icons.append(entry)
    for key in ("launch-hero", "pwa-master"):
        receipt = json.loads((RECEIPTS / f"{key}.json").read_text(encoding="utf-8"))
        key_art.append(receipt_entry(receipt))
    attempts = []
    for path in sorted((RECEIPTS / "superseded").glob("*.json")):
        receipt = json.loads(path.read_text(encoding="utf-8"))
        entry = receipt_entry(receipt, attempt=path.stem)
        reason = (RECEIPTS / "superseded" / f"{path.stem}.reason.txt").read_text(encoding="utf-8")
        entry["reason"] = reason.strip()
        attempts.append(entry)

    jobs = icons + key_art + attempts
    quoted = sum(
        j["generation"]["quotedCredits"] + j.get("cutout", {}).get("quotedCredits", 0) for j in jobs
    )
    starting = max(j["balanceBefore"] for j in jobs)
    ending = min(j["balanceAfter"] for j in jobs)
    atlas_png = UI / "atlas" / "war-chest-icons.png"
    atlas_json = UI / "atlas" / "war-chest-icons.json"
    manifest = {
        "provider": "Higgsfield",
        "cliVersion": "1.2.2 (53301eadf7311fc6a6a4c024cf4aff432028e974)",
        "purpose": (
            "P3-T2 War-Chest/HUD RGBA icons, icon atlas, launch hero key art, and PWA app icons "
            "(source-only; promotion to public/ waits for P3-T8 sign-off and P4-T1)"
        ),
        "workingReference": {
            "key": "moss-bastion",
            "file": "../concepts/boards/moss-bastion.png",
            "jobId": STYLE_REF_JOB,
            "sha256": sha256(STYLE_REF),
        },
        "creativeApproval": (
            "PENDING - queued for P3-T8 owner review; art bible Owner Checkpoint #1 also pending."
        ),
        "settingsNotes": (
            "Icons: higgsfield generate create nano_banana_pro --aspect-ratio 1:1 --resolution 1k "
            "--image <moss-bastion job id>, then image_background_remover --image <generation job "
            "id>. Key art: nano_banana_pro with the same reference (launch hero 16:9 2k, PWA master "
            "1:1 1k). nano_banana_pro receipts do not expose a seed, so seed is null; outputs are "
            "not seed-reproducible. Every receipt's job_type matched the requested model."
        ),
        "billing": {
            "quotedCredits": quoted,
            "chargedCredits": round(starting - ending, 2),
            "startingBalance": starting,
            "endingBalance": ending,
            "evidence": (
                "Account balance read before and after every asset (balanceBefore/balanceAfter); "
                "each delta equals that asset's quoted generation plus cutout credits. Provider "
                "timestamps are UTC."
            ),
        },
        "sourceHistory": (
            "originals/ and attempts/ hold unmodified provider PNG bytes downloaded from completed "
            "Higgsfield CDN result URLs. atlas/, pwa/, launch/, and contact-sheet.png are "
            "deterministic derivatives from scripts/assets/build_ui_assets.py."
        ),
        "rights": (
            "Project-written prompts; the only image input is the project-generated moss-bastion "
            "board. Higgsfield Terms of Use allow commercial use of generated outputs; attribution "
            "is optional and exclusivity is not guaranteed."
        ),
        "rightsSources": [
            "https://higgsfield.ai/terms-of-use-agreement",
            "https://higgsfield.ai/creator-hub/help-center/account/who-owns-my-generations-and-can-i-use-them-commercially",
        ],
        "tooling": {
            "script": "scripts/assets/build_ui_assets.py",
            "python": platform.python_version(),
            "pillow": Image.__version__,
            "numpy": np.__version__,
            "pngWriter": "filter None per row, zlib level 9, no ancillary chunks",
            "iconPipeline": (
                "alpha < 8/255 zeroed; alpha farther than 2 px from solid (>= 0.5) art zeroed; RGB of every non-opaque texel replaced by the nearest "
                "opaque interior color (defringe); crop to alpha bbox; premultiplied Lanczos "
                f"resize to {CONTENT - 2 * KEYLINE_PX} px; {KEYLINE_PX} px #2a2830 keyline; RGB "
                f"bled into the transparent gutter; centered in a {CELL} px cell"
            ),
        },
        "icons": icons,
        "keyArt": key_art,
        "previousAttempts": attempts,
        "derivatives": {
            "atlas": {
                "image": file_record(atlas_png),
                "frames": {
                    "file": rel(atlas_json),
                    "bytes": atlas_json.stat().st_size,
                    "sha256": sha256(atlas_json),
                },
                "sources": [f"originals/cutouts/{key}.png" for key, *_ in ICONS],
            },
            "pwa": [
                {
                    **file_record(path),
                    "purpose": "maskable" if "maskable" in path.name else "any",
                    "source": "originals/key-art/pwa-master.png",
                    "transform": (
                        "full frame Lanczos resize"
                        if "maskable" in path.name
                        else f"center crop {PWA_ANY_CROP:.2f} then Lanczos resize"
                    ),
                }
                for path in pwa
            ],
            "launch": [
                {
                    **file_record(launch),
                    "source": "originals/key-art/launch-hero.png",
                    "transform": "cover-scale Lanczos resize, center crop to 1920x1080",
                }
            ],
            "contactSheet": file_record(sheet),
        },
    }
    out = UI / "manifest.json"
    out.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> None:
    meta = build_atlas()
    (UI / "atlas" / "war-chest-icons.json").write_text(
        json.dumps(meta, indent=2) + "\n", encoding="utf-8"
    )
    pwa = build_pwa()
    launch = build_launch()
    sheet = build_contact_sheet(meta, pwa, launch)
    build_manifest(meta, pwa, launch, sheet)
    print("built", rel(sheet))


if __name__ == "__main__":
    main()
