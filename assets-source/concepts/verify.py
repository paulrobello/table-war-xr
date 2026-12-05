"""Verify the archived Table War XR P3-T1 concepts and the art bible's meter contract.

Standard library only, so it runs in CI. Every PNG is fully decoded (chunk CRCs plus the
complete IDAT zlib stream length), hashed, and matched against provenance.json. The art
bible's dimension table is cross-checked against the TypeScript sources it cites.
"""

import hashlib
import json
import re
import struct
import sys
import zlib
from pathlib import Path

BASE = Path(__file__).resolve().parent
REPO = BASE.parent.parent
ART_BIBLE = REPO / "docs" / "art-bible.md"
BOARDS = {
    "ember-oak",
    "moss-bastion",
    "rift-dusk",
    "painted-miniature",
    "iron-ember",
    "hearth-table",
}
SHEETS = {
    "keep",
    "rift-portal",
    "defenses",
    "spear",
    "bow-arrow",
    "handgun",
    "goblin-raider",
    "orc-marauder",
    "skeleton-sapper",
    "troll-brute",
}
PREVIEWS = {
    "previews/boards.jpg",
    "previews/structures.jpg",
    "previews/armory.jpg",
    "previews/horde.jpg",
}
MODEL = "cinematic_studio_2_5"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def decode_png(data: bytes, key: str) -> tuple[int, int]:
    """Validate every chunk CRC and inflate the full image stream; return (width, height)."""
    require(data.startswith(PNG_SIGNATURE), key + ": PNG signature")
    pos = len(PNG_SIGNATURE)
    width = height = depth = color = interlace = -1
    idat = bytearray()
    seen_end = False
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        ctype = data[pos + 4 : pos + 8]
        body = data[pos + 8 : pos + 8 + length]
        (crc,) = struct.unpack(">I", data[pos + 8 + length : pos + 12 + length])
        require(zlib.crc32(ctype + body) == crc, f"{key}: CRC {ctype!r}")
        if ctype == b"IHDR":
            width, height, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", body)
        elif ctype == b"IDAT":
            idat += body
        elif ctype == b"IEND":
            seen_end = True
            break
        pos += 12 + length
    require(seen_end and width > 0 and height > 0, key + ": PNG structure")
    require(interlace == 0 and color in CHANNELS, key + ": PNG layout")
    row_bytes = (width * CHANNELS[color] * depth + 7) // 8
    raw = zlib.decompress(bytes(idat))
    require(len(raw) == height * (1 + row_bytes), key + ": pixel stream length")
    require(all(raw[r * (1 + row_bytes)] <= 4 for r in range(height)), key + ": row filters")
    return width, height


def ts_block(text: str, name: str) -> dict[str, str]:
    match = re.search(name + r": Object\.freeze\(\{(.*?)\}\)", text, re.S)
    require(match is not None, "missing source block " + name)
    return dict(re.findall(r"(\w+): ([\d.]+),", match.group(1)))


def expected_dimension_rows() -> dict[str, tuple[list[str], list[str]]]:
    blockouts = (REPO / "src/render/blockouts.ts").read_text(encoding="utf-8")
    defenses = (REPO / "src/content/defenses.ts").read_text(encoding="utf-8")
    enemies = (REPO / "src/content/enemies.ts").read_text(encoding="utf-8")
    rows: dict[str, tuple[list[str], list[str]]] = {}
    for key in ("keep", "spear", "bow_arrow", "handgun", "portal"):
        block = ts_block(blockouts, key)
        rows[key] = (list(block), list(block.values()))
    width = re.search(r"DEFENSE_SEGMENT_WIDTH_METERS = ([\d.]+);", defenses)
    require(width is not None, "missing segment width")
    for key in ("wooden_fence", "wooden_wall"):
        spec = re.search(r"id: '" + key + r"',(.*?)\}\);", defenses, re.S)
        require(spec is not None, "missing defense " + key)
        fields = dict(re.findall(r"(\w+Meters): ([\d.]+),", spec.group(1)))
        rows[key] = (
            ["width", "height", "thickness"],
            [width.group(1), fields["heightMeters"], fields["thicknessMeters"]],
        )
    for key in ("goblin_raider", "orc_marauder", "skeleton_sapper", "troll_brute"):
        spec = re.search(r"id: '" + key + r"',(.*?)severThresholds", enemies, re.S)
        require(spec is not None, "missing enemy " + key)
        fields = dict(re.findall(r"(\w+Meters): ([\d.]+),", spec.group(1)))
        rows[key] = (
            ["height", "radius"],
            [fields["heightMeters"], fields["colliderRadiusMeters"]],
        )
    return rows


def verify_art_bible(sources: list[dict]) -> int:
    text = ART_BIBLE.read_text(encoding="utf-8")
    rows = expected_dimension_rows()
    for key, (fields, values) in rows.items():
        row = f"| `{key}` | {' × '.join(fields)} | {' × '.join(values)} |"
        require(row in text, f"art bible dimension row mismatch for {key}: expected {row}")
    for item in sources:
        link = "../assets-source/concepts/" + item["file"]
        require(link in text, "art bible does not link " + item["file"])
    return len(rows)


def verify() -> None:
    manifest = json.loads((BASE / "provenance.json").read_text(encoding="utf-8"))
    rows = manifest["outputs"]
    by_key = {item["key"]: item for item in rows}
    require(len(rows) == len(by_key) and by_key.keys() == BOARDS | SHEETS, "coverage")
    selected = manifest["workingReference"]
    require(selected in BOARDS, "working reference must be a board")
    ref = {k: by_key[selected][k] for k in ("file", "jobId", "sha256")}
    attempts = manifest["previousAttempts"]
    sources = rows + attempts
    for field in ("key", "sha256", "jobId", "file"):
        require(len({item[field] for item in sources}) == len(sources), f"duplicate {field}")

    for row in sources:
        key = row["key"]
        category = "boards" if key in BOARDS else "sheets"
        if key not in by_key:
            require(row["subject"] in SHEETS | BOARDS and bool(row["reason"]), key + ": attempt")
            require(re.fullmatch(r"[a-z0-9-]+", key) is not None, key + ": invalid key")
            category = "attempts"
        require(row["file"] == f"{category}/{key}.png", key + ": source path")
        data = (BASE / row["file"]).read_bytes()
        require(len(data) == row["bytes"], key + ": source length")
        require(hashlib.sha256(data).hexdigest() == row["sha256"], key + ": SHA-256")
        is_board = key in BOARDS or row.get("subject") in BOARDS
        require(row["references"] == ([] if is_board else [ref]), key + ": reference")
        require(row["requestedModel"] == row["returnedModel"] == MODEL, key + ": model")
        require(row["quotedCredits"] == 2 and row["chargedCredits"] == 2, key + ": cost")
        require(isinstance(row["prompt"], str) and bool(row["prompt"].strip()), key + ": prompt")
        settings = row["settings"]
        require(isinstance(settings["seed"], int), key + ": seed")
        require(settings["resolution"] == "2k", key + ": resolution")
        require(settings["aspect_ratio"] == "3:2", key + ": aspect")
        require(settings["batch_size"] == 1, key + ": batch")
        width, height = decode_png(data, key)
        require(
            ("PNG", width, height) == (row["format"], row["width"], row["height"]),
            key + ": dimensions or format",
        )

    actual = {
        p.relative_to(BASE).as_posix()
        for c in ("boards", "sheets", "attempts")
        if (BASE / c).is_dir()
        for p in (BASE / c).rglob("*")
        if p.is_file()
    }
    require(actual == {r["file"] for r in sources}, "unregistered or missing source")

    previews = manifest["previews"]
    preview_files = {r["file"] for r in previews}
    require(preview_files == PREVIEWS and len(previews) == len(preview_files), "previews")
    preview_sources: list[str] = []
    for preview in previews:
        digest = hashlib.sha256((BASE / preview["file"]).read_bytes()).hexdigest()
        require(digest == preview["sha256"], preview["file"] + ": preview SHA-256")
        preview_sources.extend(preview["sourceKeys"])
    require(sorted(preview_sources) == sorted(by_key), "preview source coverage")

    total = sum(r["chargedCredits"] for r in sources)
    require(total == manifest["billing"]["chargedCredits"], "batch cost")
    dims = verify_art_bible(sources)
    print(
        f"{len(BOARDS)} boards, {len(SHEETS)} sheets and {len(attempts)} archived attempts "
        f"decoded; all source, reference and preview hashes match; {total} credits; "
        f"{dims} art-bible dimension rows match the TypeScript sources."
    )


if __name__ == "__main__":
    try:
        verify()
    except (OSError, ValueError, KeyError, zlib.error, struct.error) as error:
        sys.exit(str(error))
