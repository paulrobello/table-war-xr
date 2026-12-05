"""Encode a staged PNG into the pinned Table War XR glTF UASTC KTX2 profile.

Enforces KTX-Software v4.4.2 with UASTC quality 2, RDO, Zstd level 18, generated mipmaps,
top-left glTF orientation (rd), and exact sRGB vs linear transfer functions keyed by
texture role filename suffix (_baseColor, _emissive, _normal, _orm) or explicit --role.
"""

from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path
from typing import Any

# Support running directly (`python3 scripts/assets/encode_ktx2.py`) or importing as a module.
_ASSETS_DIR = Path(__file__).resolve().parent
if str(_ASSETS_DIR) not in sys.path:
    sys.path.insert(0, str(_ASSETS_DIR))

from ktx2 import (  # noqa: E402
    COLOR_ROLES,
    DEFAULT_KTX,
    ROLES,
    build_ktx_create_args,
    checked_ktx,
    digest,
    ktx_run,
    read_ktx2,
    require,
    resolve_role,
)


def encode_ktx2(
    source: Path,
    destination: Path,
    *,
    role: str | None = None,
    ktx_path: Path = DEFAULT_KTX,
) -> dict[str, Any]:
    """Encode a PNG to a verified glTF-compatible KTX2 file without overwriting destination."""
    require(
        source.suffix == ".png" and destination.suffix == ".ktx2",
        "expected INPUT.png OUTPUT.ktx2",
    )
    resolved_role = resolve_role(source, role)
    resolved_source = source.resolve(strict=True)
    resolved_destination = destination.resolve()
    require(not resolved_destination.exists(), f"refusing to overwrite {resolved_destination}")
    ktx = checked_ktx(ktx_path)
    options = build_ktx_create_args(resolved_role)
    resolved_destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix="encode-ktx2-", dir=resolved_destination.parent
    ) as directory:
        temporary = Path(directory) / "texture.ktx2"
        ktx_run(ktx, "create", *options, str(resolved_source), str(temporary), timeout=300)
        ktx_run(ktx, "validate", "--gltf-basisu", str(temporary))
        data = temporary.read_bytes()
        width, height = read_ktx2(data, resolved_role)
        resolved_destination.hardlink_to(temporary)
    return {
        "role": resolved_role,
        "color_space": "srgb" if resolved_role in COLOR_ROLES else "linear",
        "width": width,
        "height": height,
        "bytes": len(data),
        "sha256": digest(data),
        "destination": resolved_destination,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--role",
        choices=ROLES,
        default=None,
        help="Explicit texture role; optional when INPUT ends with _baseColor/_emissive/_normal/_orm.",
    )
    parser.add_argument("--ktx", type=Path, default=DEFAULT_KTX)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()

    result = encode_ktx2(args.source, args.destination, role=args.role, ktx_path=args.ktx)
    print(
        f"{result['role']} ({result['color_space']}) {result['width']}x{result['height']} "
        f"{result['bytes']} bytes SHA-256 {result['sha256']} {result['destination']}"
    )


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError) as error:
        sys.exit(str(error))
