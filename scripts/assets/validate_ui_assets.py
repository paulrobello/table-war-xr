"""Validate the P3-T2 UI assets under assets-source/ui/ (stdlib only, runs in CI).

Checks:
  * provenance: 16 icons + 2 key-art entries, model receipts, moss-bastion reference, cutout
    chaining, billing reconciliation, and SHA-256/byte/dimension integrity of every recorded file;
  * structure: every PNG's chunk CRCs and full zlib pixel-stream length;
  * resolutions: originals, atlas, PWA (512/192/maskable 512), launch hero 1920x1080;
  * atlas: frame bounds, non-overlap, UVs, gutter, per-cell alpha coverage and empty borders;
  * alpha matte / edge halo: semi-transparent silhouette texels (touching alpha = 0) may not be
    brighter than the mean of the opaque texels beside them, and fully transparent texels must carry dark or locally bled RGB that is
    never brighter than nearby opaque art (no white/grey provider matte);
  * PWA: opaque icons, maskable outer ring outside the 80% safe circle is quiet background.

Pixel checks run only on derivatives written by build_ui_assets.py, whose PNGs use filter type
None on every row; any other filter fails loudly instead of being silently skipped.
"""

import hashlib
import json
import struct
import sys
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
UI = REPO / "assets-source" / "ui"
STYLE_REF_JOB = "119f7ac3-a7eb-44f5-baf4-7ac7c0e070ec"
STYLE_REF = REPO / "assets-source" / "concepts" / "boards" / "moss-bastion.png"
ICON_KEYS = [
    "bare-hands",
    "spear",
    "bow-arrow",
    "handgun",
    "wooden-fence",
    "wooden-wall",
    "repair-hammer",
    "start-wave",
    "settings",
    "gold-coin",
    "meta-soul",
    "gore-toggle",
    "seated-mode",
    "machine-gun",
    "chain-link",
    "dark-magic",
]
LOCKED = {"machine-gun", "chain-link", "dark-magic"}
KEY_ART = {"launch-hero": (16, 9), "pwa-master": (1, 1)}
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
CHANNELS = {0: 1, 2: 3, 4: 2, 6: 4}

MIN_GUTTER = 4  # px of empty border around every atlas cell's content
COVERAGE = (0.08, 0.85)  # fraction of a cell with alpha > 0
HALO_RADIUS = 2
HALO_TOLERANCE = 0.10  # max luma excess (0..1) of an edge texel over its opaque neighbours (mean)
TRANSPARENT_RGB_MAX_LUMA = 0.30  # brighter alpha = 0 texels must sit near brighter opaque art
BLEED_SOURCE_ALPHA = 250  # build_ui_assets.py bleeds from texels with alpha >= 0.98
BLEED_RADIUS = 12  # px build_ui_assets.py bleeds opaque colour into the transparent gutter
MASK_SAFE_RADIUS = 0.40  # maskable safe circle radius as a fraction of width
MASK_RING_MAX_STD = 0.06  # luma std-dev allowed outside the safe circle (quiet background)


class Png:
    def __init__(self, width: int, height: int, channels: int, rows: list[bytes]):
        self.width, self.height, self.channels, self.rows = width, height, channels, rows

    def pixel(self, x: int, y: int) -> tuple[int, ...]:
        start = x * self.channels
        return tuple(self.rows[y][start : start + self.channels])


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def decode_png(path: Path, need_pixels: bool = False) -> Png:
    data = path.read_bytes()
    name = path.relative_to(REPO).as_posix()
    require(data.startswith(PNG_SIGNATURE), name + ": PNG signature")
    pos = len(PNG_SIGNATURE)
    header = None
    idat = bytearray()
    seen_end = False
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        kind = data[pos + 4 : pos + 8]
        body = data[pos + 8 : pos + 8 + length]
        (crc,) = struct.unpack(">I", data[pos + 8 + length : pos + 12 + length])
        require(zlib.crc32(kind + body) & 0xFFFFFFFF == crc, f"{name}: CRC {kind!r}")
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            idat += body
        elif kind == b"IEND":
            seen_end = True
            break
        pos += 12 + length
    require(header is not None and seen_end, name + ": PNG structure")
    assert header is not None
    width, height, depth, color, _, _, interlace = header
    require(depth == 8 and interlace == 0 and color in CHANNELS, name + ": PNG layout")
    channels = CHANNELS[color]
    stride = width * channels
    raw = zlib.decompress(bytes(idat))
    require(len(raw) == height * (stride + 1), name + ": pixel stream length")
    rows: list[bytes] = []
    if need_pixels:
        for y in range(height):
            start = y * (stride + 1)
            require(raw[start] == 0, f"{name}: row {y} filter {raw[start]} (expected None)")
            rows.append(raw[start + 1 : start + 1 + stride])
    return Png(width, height, channels, rows)


def check_file(record: dict, base: Path = UI) -> Png:
    path = (base / record["file"]).resolve()
    name = record["file"]
    require(path.is_file(), "missing " + name)
    require(path.stat().st_size == record["bytes"], name + ": byte size drift")
    require(sha256(path) == record["sha256"], name + ": sha256 mismatch")
    png = decode_png(path)
    require((png.width, png.height) == (record["width"], record["height"]), name + ": dims")
    return png


def luma(rgb: tuple[int, ...]) -> float:
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255.0


def check_job(job: dict, model: str, label: str) -> None:
    require(job["requestedModel"] == job["returnedModel"] == model, label + ": model receipt")
    require(job["quotedCredits"] == job["chargedCredits"], label + ": quoted != charged")


def check_provenance(manifest: dict) -> tuple[float, int]:
    ref = manifest["workingReference"]
    require(ref["jobId"] == STYLE_REF_JOB, "working reference job id")
    require(ref["sha256"] == sha256(STYLE_REF), "moss-bastion reference hash")
    icons = manifest["icons"]
    require([i["key"] for i in icons] == ICON_KEYS, "icon coverage/order")
    require({i["key"] for i in icons if i["locked"]} == LOCKED, "locked P6 teaser set")
    key_art = {k["key"]: k for k in manifest["keyArt"]}
    require(set(key_art) == set(KEY_ART), "key art coverage")
    entries = icons + manifest["keyArt"] + manifest["previousAttempts"]
    job_ids: list[str] = []
    hashes: list[str] = []
    quoted = 0.0
    for entry in entries:
        key = entry["key"]
        gen = entry["generation"]
        check_job(gen, "nano_banana_pro", key)
        require(gen["references"][0]["jobId"] == STYLE_REF_JOB, key + ": style reference")
        require(gen["references"][0]["sha256"] == ref["sha256"], key + ": reference hash")
        png = check_file(gen)
        job_ids.append(gen["jobId"])
        hashes.append(gen["sha256"])
        quoted += gen["quotedCredits"]
        if entry["subject"] in KEY_ART:
            aspect = KEY_ART[entry["subject"]]
            # Provider snaps to its own size grid (16:9 2k returns 2752x1536), so the requested
            # ratio is checked exactly and the pixel ratio within 1%.
            require(gen["settings"].get("aspect_ratio") == f"{aspect[0]}:{aspect[1]}", key + ": aspect")
            ratio = (png.width / png.height) / (aspect[0] / aspect[1])
            require(abs(ratio - 1) <= 0.01, f"{key}: aspect ratio {png.width}x{png.height}")
        else:
            require((png.width, png.height) == (1024, 1024), key + ": icon source 1024x1024")
            cut = entry["cutout"]
            check_job(cut, "image_background_remover", key + " cutout")
            require(cut["input"]["jobId"] == gen["jobId"], key + ": cutout not chained")
            cut_png = check_file(cut)
            require(cut_png.channels == 4, key + ": cutout must be RGBA")
            require((cut_png.width, cut_png.height) == (1024, 1024), key + ": cutout dims")
            job_ids.append(cut["jobId"])
            hashes.append(cut["sha256"])
            quoted += cut["quotedCredits"]
        delta = round(entry["balanceBefore"] - entry["balanceAfter"], 2)
        own = gen["quotedCredits"] + entry.get("cutout", {}).get("quotedCredits", 0)
        require(delta == own, key + ": balance delta != quoted credits")
        if key in [a["key"] for a in manifest["previousAttempts"]]:
            require(bool(entry.get("reason")), key + ": attempt needs a reason")
    require(len(set(job_ids)) == len(job_ids), "duplicate job id")
    require(len(set(hashes)) == len(hashes), "duplicate source hash")
    billing = manifest["billing"]
    require(billing["quotedCredits"] == quoted == billing["chargedCredits"], "billing totals")
    spent = round(billing["startingBalance"] - billing["endingBalance"], 2)
    require(spent == billing["chargedCredits"], "billing balance reconciliation")
    return quoted, len(job_ids)


def check_atlas(manifest: dict) -> int:
    record = manifest["derivatives"]["atlas"]
    check_file(record["image"])
    frames_path = UI / record["frames"]["file"]
    require(sha256(frames_path) == record["frames"]["sha256"], "atlas JSON sha256 mismatch")
    meta = json.loads(frames_path.read_text(encoding="utf-8"))
    atlas = decode_png(UI / record["image"]["file"], need_pixels=True)
    require(atlas.channels == 4, "atlas must be RGBA")
    require((atlas.width, atlas.height) == (meta["width"], meta["height"]), "atlas JSON dims")
    require([f["key"] for f in meta["frames"]] == ICON_KEYS, "atlas frame coverage")
    require(meta["alpha"] == "straight", "atlas alpha convention")
    occupied: set[tuple[int, int]] = set()
    halo_checked = 0
    for frame in meta["frames"]:
        key = frame["key"]
        require(frame["locked"] == (key in LOCKED), key + ": locked flag")
        f, c, uv = frame["frame"], frame["content"], frame["uv"]
        require(f["x"] >= 0 and f["y"] >= 0, key + ": frame origin")
        require(f["x"] + f["w"] <= atlas.width and f["y"] + f["h"] <= atlas.height, key + ": bounds")
        cell = (f["x"] // meta["cell"], f["y"] // meta["cell"])
        require(cell not in occupied and f["w"] == f["h"] == meta["cell"], key + ": frame overlap")
        occupied.add(cell)
        expect = (f["x"] / atlas.width, f["y"] / atlas.height)
        require(abs(uv["u0"] - expect[0]) < 1e-9 and abs(uv["v0"] - expect[1]) < 1e-9, key + ": uv0")
        require(abs(uv["u1"] - (f["x"] + f["w"]) / atlas.width) < 1e-9, key + ": u1")
        require(abs(uv["v1"] - (f["y"] + f["h"]) / atlas.height) < 1e-9, key + ": v1")
        require(c["x"] - f["x"] >= MIN_GUTTER and c["y"] - f["y"] >= MIN_GUTTER, key + ": gutter")
        require(f["x"] + f["w"] - (c["x"] + c["w"]) >= MIN_GUTTER, key + ": right gutter")
        require(f["y"] + f["h"] - (c["y"] + c["h"]) >= MIN_GUTTER, key + ": bottom gutter")
        halo_checked += check_cell(atlas, f, c, key)
    return halo_checked


def check_cell(atlas: Png, f: dict, c: dict, key: str) -> int:
    size = f["w"]
    alpha = [[atlas.rows[f["y"] + y][(f["x"] + x) * 4 + 3] for x in range(size)] for y in range(size)]
    covered = sum(1 for row in alpha for a in row if a > 0)
    coverage = covered / (size * size)
    require(COVERAGE[0] <= coverage <= COVERAGE[1], f"{key}: alpha coverage {coverage:.3f}")
    require(sum(1 for row in alpha for a in row if a == 255) > 0, key + ": no opaque texels")
    ys = [y for y in range(size) if any(alpha[y])]
    xs = [x for x in range(size) if any(alpha[y][x] for y in range(size))]
    bbox = (min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1)
    recorded = (c["x"] - f["x"], c["y"] - f["y"], c["w"], c["h"])
    require(bbox == recorded, f"{key}: content bbox {bbox} != recorded {recorded}")
    for y in range(size):
        for x in range(size):
            a = alpha[y][x]
            if a == 255:
                continue
            rgb = atlas.pixel(f["x"] + x, f["y"] + y)[:3]
            if a == 0 and luma(rgb) > TRANSPARENT_RGB_MAX_LUMA:
                # Bled art colour is expected; a white/grey provider matte is brighter than the
                # opaque art it surrounds.
                r = BLEED_RADIUS
                nearby = [
                    luma(atlas.pixel(f["x"] + nx, f["y"] + ny)[:3])
                    for ny in range(max(0, y - r), min(size, y + r + 1))
                    for nx in range(max(0, x - r), min(size, x + r + 1))
                    if alpha[ny][nx] >= BLEED_SOURCE_ALPHA
                ]
                require(
                    bool(nearby) and luma(rgb) <= max(nearby) + HALO_TOLERANCE,
                    f"{key}: transparent texel ({x},{y}) carries bright RGB {rgb} (matte bleed)",
                )
    edge = 0
    for y in range(size):
        for x in range(size):
            a = alpha[y][x]
            if a == 0 or a >= BLEED_SOURCE_ALPHA:
                continue
            on_silhouette = any(
                alpha[ny][nx] == 0
                for ny in range(max(0, y - 1), min(size, y + 2))
                for nx in range(max(0, x - 1), min(size, x + 2))
            )
            if not on_silhouette:
                continue  # semi-transparent interior art (glows, spark bodies), not a matte edge
            neighbours = [
                luma(atlas.pixel(f["x"] + nx, f["y"] + ny)[:3])
                for ny in range(max(0, y - HALO_RADIUS), min(size, y + HALO_RADIUS + 1))
                for nx in range(max(0, x - HALO_RADIUS), min(size, x + HALO_RADIUS + 1))
                if alpha[ny][nx] >= BLEED_SOURCE_ALPHA
            ]
            if not neighbours:
                continue
            own = luma(atlas.pixel(f["x"] + x, f["y"] + y)[:3])
            mean = sum(neighbours) / len(neighbours)
            require(
                own <= mean + HALO_TOLERANCE,
                f"{key}: edge halo at ({x},{y}) luma {own:.3f} > opaque neighbours {mean:.3f}",
            )
            edge += 1
    require(edge > 0, key + ": no antialiased edge texels (hard matte)")
    return edge


def check_pwa(manifest: dict) -> None:
    by_name = {Path(r["file"]).name: r for r in manifest["derivatives"]["pwa"]}
    expected = {"icon-512.png": 512, "icon-192.png": 192, "icon-maskable-512.png": 512}
    require(set(by_name) == set(expected), "PWA icon coverage")
    for name, size in expected.items():
        record = by_name[name]
        require(record["file"] == "pwa/" + name, name + ": location")
        check_file(record)
        png = decode_png(UI / record["file"], need_pixels=True)
        require((png.width, png.height) == (size, size), name + ": exact resolution")
        require(png.channels in (3, 4), name + ": colour type")
        if png.channels == 4:
            require(all(r[3::4] == b"\xff" * size for r in png.rows), name + ": must be opaque")
        purpose = "maskable" if "maskable" in name else "any"
        require(record["purpose"] == purpose, name + ": purpose")
    mask = decode_png(UI / "pwa" / "icon-maskable-512.png", need_pixels=True)
    centre = mask.width / 2
    radius = MASK_SAFE_RADIUS * mask.width
    ring = [
        luma(mask.pixel(x, y)[:3])
        for y in range(0, mask.height, 2)
        for x in range(0, mask.width, 2)
        if (x - centre) ** 2 + (y - centre) ** 2 > (radius + 0.05 * mask.width) ** 2
    ]
    mean = sum(ring) / len(ring)
    std = (sum((v - mean) ** 2 for v in ring) / len(ring)) ** 0.5
    require(std <= MASK_RING_MAX_STD, f"maskable outer ring busy: luma std {std:.3f}")


def check_launch(manifest: dict) -> None:
    records = manifest["derivatives"]["launch"]
    require(len(records) == 1, "launch hero derivative count")
    png = check_file(records[0])
    require((png.width, png.height) == (1920, 1080), "launch hero must be 1920x1080")
    sheet = check_file(manifest["derivatives"]["contactSheet"])
    require(sheet.width >= 1024, "contact sheet width")


def main() -> int:
    manifest = json.loads((UI / "manifest.json").read_text(encoding="utf-8"))
    try:
        credits, jobs = check_provenance(manifest)
        edges = check_atlas(manifest)
        check_pwa(manifest)
        check_launch(manifest)
    except ValueError as error:
        print("UI asset validation FAILED:", error, file=sys.stderr)
        return 1
    print(
        f"UI assets OK: {len(ICON_KEYS)} icons, {len(KEY_ART)} key art, "
        f"{len(manifest['previousAttempts'])} archived attempts, {jobs} Higgsfield jobs, "
        f"{credits:g} credits reconciled, {edges} edge texels halo-checked, PWA 512/192/maskable, "
        "launch 1920x1080"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
