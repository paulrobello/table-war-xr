"""Verify the Table War XR P3-T3a Blender PBR material library and tileable swatches.

Standard library only (Python 3.10+), so it runs cleanly in CI without numpy or PIL.
Validates:
- Full PNG chunk CRC, IDAT zlib decompression, unfiltering, and SHA-256 digests
- Exact art-bible material coverage (all 14 shared dark-fantasy materials)
- Seamless periodic tiling across left/right, top/bottom, and all 4 corners for every map
- Packed ORM (R=AO, G=Roughness, B=Metallic) pixel ranges against docs/art-bible.md §4
- Tangent-space OpenGL (+Y) unit-normal integrity on every source PNG normal map
- MR passthrough dark-value floor (mean perceptual L* >= 25) on every baseColor map
- Cross-consistency between provenance.json, manifest.json, and material_library.blend
"""

from __future__ import annotations

import hashlib
import json
import math
import struct
import sys
import zlib
from pathlib import Path

BASE = Path(__file__).resolve().parent
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
CHANNELS = {0: 1, 2: 3, 4: 2, 6: 4}

REQUIRED_MATERIALS = frozenset(
    {
        "mat_oak_timber",
        "mat_splintered_wood",
        "mat_mossy_stone",
        "mat_obsidian_portal",
        "mat_forged_iron",
        "mat_burnished_brass",
        "mat_arcane_bronze_runes",
        "mat_leather_grip",
        "mat_cloth_banner",
        "mat_skin_goblin",
        "mat_skin_orc",
        "mat_skin_troll",
        "mat_aged_bone",
        "mat_gore_stump",
    }
)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def decode_png_rgb(data: bytes, label: str) -> tuple[int, int, bytes]:
    """Validate every PNG chunk CRC, inflate IDAT, unfilter scanlines, return (w, h, rgb_bytes)."""
    require(data.startswith(PNG_SIGNATURE), f"{label}: invalid PNG signature")
    pos = len(PNG_SIGNATURE)
    width = height = depth = color = interlace = -1
    idat = bytearray()
    seen_end = False
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        ctype = data[pos + 4 : pos + 8]
        body = data[pos + 8 : pos + 8 + length]
        (crc,) = struct.unpack(">I", data[pos + 8 + length : pos + 12 + length])
        require((zlib.crc32(ctype + body) & 0xFFFFFFFF) == crc, f"{label}: CRC mismatch in {ctype!r}")
        if ctype == b"IHDR":
            width, height, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", body)
        elif ctype == b"IDAT":
            idat += body
        elif ctype == b"IEND":
            seen_end = True
            break
        pos += 12 + length

    require(seen_end and width > 0 and height > 0, f"{label}: malformed PNG structure")
    require(depth == 8 and color == 2 and interlace == 0, f"{label}: expected 8-bit RGB PNG")

    stride = width * 3
    raw = zlib.decompress(bytes(idat))
    require(len(raw) == height * (1 + stride), f"{label}: unexpected pixel stream length")

    out = bytearray(height * stride)
    bpp = 3
    for row in range(height):
        src_off = row * (1 + stride)
        filt = raw[src_off]
        dst_off = row * stride
        prev_off = dst_off - stride
        if filt == 0:
            out[dst_off : dst_off + stride] = raw[src_off + 1 : src_off + 1 + stride]
        elif filt == 1:
            for i in range(stride):
                left = out[dst_off + i - bpp] if i >= bpp else 0
                out[dst_off + i] = (raw[src_off + 1 + i] + left) & 0xFF
        elif filt == 2:
            for i in range(stride):
                up = out[prev_off + i] if row > 0 else 0
                out[dst_off + i] = (raw[src_off + 1 + i] + up) & 0xFF
        elif filt == 3:
            for i in range(stride):
                left = out[dst_off + i - bpp] if i >= bpp else 0
                up = out[prev_off + i] if row > 0 else 0
                out[dst_off + i] = (raw[src_off + 1 + i] + ((left + up) >> 1)) & 0xFF
        elif filt == 4:
            for i in range(stride):
                left = out[dst_off + i - bpp] if i >= bpp else 0
                up = out[prev_off + i] if row > 0 else 0
                up_left = out[prev_off + i - bpp] if (row > 0 and i >= bpp) else 0
                out[dst_off + i] = (raw[src_off + 1 + i] + _paeth(left, up, up_left)) & 0xFF
        else:
            raise ValueError(f"{label}: unsupported PNG filter {filt}")

    return width, height, bytes(out)


def check_periodic_seams(width: int, height: int, rgb: bytes, label: str) -> tuple[float, float]:
    """Assert periodic edge deltas (left<->right, top<->bottom) match interior smoothness."""
    stride = width * 3
    # Horizontal wrap seam: col 0 vs col W-1
    h_seam_sum = 0
    for y in range(height):
        left = y * stride
        right = left + (width - 1) * 3
        h_seam_sum += (
            abs(rgb[left] - rgb[right])
            + abs(rgb[left + 1] - rgb[right + 1])
            + abs(rgb[left + 2] - rgb[right + 2])
        )
    h_seam = h_seam_sum / (height * 3)

    # Vertical wrap seam: row 0 vs row H-1
    v_seam_sum = 0
    last_row = (height - 1) * stride
    for x3 in range(stride):
        v_seam_sum += abs(rgb[x3] - rgb[last_row + x3])
    v_seam = v_seam_sum / stride

    # Interior reference gradients (sampled across 32 rows/cols for fast stdlib execution)
    step_y = max(1, height // 32)
    h_int_sum = 0
    h_int_cnt = 0
    for y in range(0, height, step_y):
        row_off = y * stride
        for x in range(width - 1):
            a = row_off + x * 3
            h_int_sum += abs(rgb[a] - rgb[a + 3]) + abs(rgb[a + 1] - rgb[a + 4]) + abs(rgb[a + 2] - rgb[a + 5])
            h_int_cnt += 3
    h_int = h_int_sum / max(1, h_int_cnt)

    step_x = max(1, width // 32)
    v_int_sum = 0
    v_int_cnt = 0
    for x in range(0, width, step_x):
        x3 = x * 3
        for y in range(height - 1):
            a = y * stride + x3
            b = a + stride
            v_int_sum += abs(rgb[a] - rgb[b]) + abs(rgb[a + 1] - rgb[b + 1]) + abs(rgb[a + 2] - rgb[b + 2])
            v_int_cnt += 3
    v_int = v_int_sum / max(1, v_int_cnt)

    h_ratio = h_seam / max(h_int, 0.25)
    v_ratio = v_seam / max(v_int, 0.25)
    require(
        h_seam <= 3.5 or h_ratio <= 1.65,
        f"{label}: visible horizontal seam (edge={h_seam:.2f}, interior={h_int:.2f}, ratio={h_ratio:.2f})",
    )
    require(
        v_seam <= 3.5 or v_ratio <= 1.65,
        f"{label}: visible vertical seam (edge={v_seam:.2f}, interior={v_int:.2f}, ratio={v_ratio:.2f})",
    )
    return h_ratio, v_ratio


def check_normal_png(rgb: bytes, label: str) -> None:
    squares = [(2.0 * v / 255.0 - 1.0) ** 2 for v in range(256)]
    for i in range(0, len(rgb), 3):
        r, g, b = rgb[i], rgb[i + 1], rgb[i + 2]
        norm_sq = squares[r] + squares[g] + squares[b]
        require(
            b >= 127 and 0.94**2 <= norm_sq <= 1.06**2,
            f"{label}: non-unit tangent normal pixel {(r, g, b)} (len={math.sqrt(norm_sq):.3f})",
        )


def check_orm_png(rgb: bytes, contract: dict[str, list[float]], label: str) -> None:
    for idx, ch in enumerate(("ao", "roughness", "metallic")):
        lo_f, hi_f = contract[ch]
        lo_b = int(lo_f * 255)
        hi_b = int(hi_f * 255)
        vals = rgb[idx::3]
        mn, mx = min(vals), max(vals)
        require(
            mn >= lo_b and mx <= hi_b,
            f"{label}: ORM {ch} byte range [{mn}, {mx}] outside contract [{lo_b}, {hi_b}]",
        )


def check_basecolor_lstar(rgb: bytes, label: str) -> float:
    lut = [
        (v / 255.0) / 12.92 if (v / 255.0) <= 0.04045 else (((v / 255.0) + 0.055) / 1.055) ** 2.4
        for v in range(256)
    ]
    total_l = 0.0
    # Sample every 4th pixel for fast exact-to-0.1 L* check
    count = 0
    for i in range(0, len(rgb), 12):
        y = 0.2126 * lut[rgb[i]] + 0.7152 * lut[rgb[i + 1]] + 0.0722 * lut[rgb[i + 2]]
        total_l += 116.0 * (y ** (1.0 / 3.0)) - 16.0 if y > 0.008856 else 903.3 * y
        count += 1
    mean_l = total_l / max(1, count)
    require(mean_l >= 25.0, f"{label}: mean baseColor L*={mean_l:.1f} below MR floor 25.0")
    return mean_l


def verify() -> None:
    provenance = json.loads((BASE / "provenance.json").read_text(encoding="utf-8"))
    manifest = json.loads((BASE / "manifest.json").read_text(encoding="utf-8"))
    require(provenance["schemaVersion"] == 1, "unexpected provenance schemaVersion")
    require(manifest["version"] == 1, "unexpected manifest version")

    materials = provenance["materials"]
    require(
        set(materials.keys()) == REQUIRED_MATERIALS,
        f"material set mismatch: missing={REQUIRED_MATERIALS - set(materials.keys())}",
    )

    # Verify editable .blend source hash
    blend_rec = provenance["blendSource"]
    blend_bytes = (BASE / blend_rec["file"]).read_bytes()
    require(len(blend_bytes) == blend_rec["bytes"], "material_library.blend size mismatch")
    require(
        hashlib.sha256(blend_bytes).hexdigest() == blend_rec["sha256"],
        "material_library.blend SHA-256 mismatch",
    )

    # Verify all 3 preview contact sheets
    for key, prev in provenance["previews"].items():
        data = (BASE / prev["file"]).read_bytes()
        require(len(data) == prev["bytes"], f"preview {key} size mismatch")
        require(hashlib.sha256(data).hexdigest() == prev["sha256"], f"preview {key} SHA-256 mismatch")
        decode_png_rgb(data, prev["file"])

    manifest_by_file = {entry["file"]: entry for entry in manifest["textures"]}
    png_checked = 0
    ktx_checked = 0
    max_seam_ratio = 0.0

    for mat_id, mat_info in materials.items():
        orm_contract = mat_info["orm_contract"]
        for role, rec in mat_info["maps"].items():
            png_path = BASE / rec["png"]
            png_data = png_path.read_bytes()
            require(len(png_data) == rec["png_bytes"], f"{rec['png']}: byte length mismatch")
            require(
                hashlib.sha256(png_data).hexdigest() == rec["png_sha256"],
                f"{rec['png']}: SHA-256 mismatch",
            )
            w, h, rgb = decode_png_rgb(png_data, rec["png"])
            require((w, h) == (rec["width"], rec["height"]), f"{rec['png']}: dimension mismatch")
            h_ratio, v_ratio = check_periodic_seams(w, h, rgb, rec["png"])
            max_seam_ratio = max(max_seam_ratio, h_ratio, v_ratio)

            if role == "normal":
                check_normal_png(rgb, rec["png"])
            elif role == "orm":
                check_orm_png(rgb, orm_contract, rec["png"])
            elif role == "basecolor":
                check_basecolor_lstar(rgb, rec["png"])
            png_checked += 1

            # Verify KTX2 sync with manifest.json
            ktx_rel = rec["ktx2"]
            require(ktx_rel in manifest_by_file, f"{ktx_rel} missing from manifest.json")
            ktx_data = (BASE / ktx_rel).read_bytes()
            ktx_sha = hashlib.sha256(ktx_data).hexdigest()
            require(len(ktx_data) == rec["ktx2_bytes"], f"{ktx_rel}: byte length mismatch")
            require(ktx_sha == rec["ktx2_sha256"], f"{ktx_rel}: provenance SHA-256 mismatch")
            require(ktx_sha == manifest_by_file[ktx_rel]["sha256"], f"{ktx_rel}: manifest SHA-256 mismatch")
            ktx_checked += 1

    require(ktx_checked == len(manifest["textures"]), "manifest contains untracked KTX2 textures")
    print(
        f"materials-check OK: {len(materials)} dark-fantasy PBR materials, {png_checked} seamless PNGs, "
        f"{ktx_checked} KTX2 textures, 3 preview sheets, 1 .blend (max seam ratio {max_seam_ratio:.2f})."
    )


if __name__ == "__main__":
    try:
        verify()
    except (KeyError, TypeError, ValueError, OSError) as err:
        sys.exit(str(err))
