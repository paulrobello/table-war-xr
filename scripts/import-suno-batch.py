#!/usr/bin/env python3
"""Import and master owner-generated Suno WAV exports into seamless Opus + MP3 loops.

Thin CLI entrypoint specified by Phase 4 (P4-T3) that delegates to the deterministic
mastering & provenance pipeline in scripts/assets/master-music.py.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MASTER_SCRIPT = ROOT / "scripts" / "assets" / "master-music.py"


def main(argv: list[str]) -> int:
    if not MASTER_SCRIPT.is_file():
        print(f"Missing mastering pipeline: {MASTER_SCRIPT}", file=sys.stderr)
        return 1
    args = argv if argv else ["--build", "--verify"]
    completed = subprocess.run([sys.executable, str(MASTER_SCRIPT), *args], check=False)
    return completed.returncode


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
