#!/usr/bin/env python3
"""Generate the 11 Phase 6 War-Chest RGBA icons through the Higgsfield CLI.

Each icon uses nano_banana_pro styled by the P3-T1 moss-bastion board job,
followed by image_background_remover for crisp transparent alpha cutouts.
Receipts are persisted after every paid job in .local/p6-ui-work/receipts/
so interrupted runs resume without re-spending credits.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import urllib.request
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "assets-source" / "p6-ui"
RECEIPTS = REPO / ".local" / "p6-ui-work" / "receipts"
HIGGSFIELD = os.environ.get(
    "HIGGSFIELD_BIN", str(Path.home() / ".nvm/versions/node/v24.18.0/bin/higgsfield")
)
STYLE_REF_JOB = "119f7ac3-a7eb-44f5-baf4-7ac7c0e070ec"  # moss-bastion board (P3-T1)

ICON_TEMPLATE = (
    "One original game interface icon for a stylized dark-fantasy miniature tabletop defense game: "
    "{subject} "
    "Rendered as a single bold chunky hand-painted miniature emblem, centered, filling about 68 percent "
    "of a square frame, three-quarter front view, simple readable silhouette with few large shapes, "
    "crisp light edge highlights, mid-value saturated colors with no pitch-black areas, soft even "
    "studio key light from the upper left. The attached reference supplies only the painted "
    "miniature rendering style and color language; omit everything depicted on the reference board. "
    "Isolated on a flat uniform plain light-grey background with wide empty margins on every side. "
    "Exactly one object. No text, no letters, no numerals, no symbols written on it, no frame, no "
    "border, no tile, no badge, no base, no plinth, no cast shadow, no floor, no scenery, no "
    "watermark."
)

P6_ICONS: dict[str, tuple[str, str]] = {
    "sword": (
        "weapons",
        "a chunky broad dark-iron greatsword tilted diagonally from lower left to upper right, "
        "bevelled steel blade with faint glowing amber runes near the fuller, burnished brass "
        "crossguard, and stitched brown leather grip with iron pommel.",
    ),
    "battle-axe": (
        "weapons",
        "a heavy dark-fantasy bearded battle axe tilted diagonally, wide forged dark-iron crescent "
        "blade with bright bevelled cutting edge, brass collar bands, and sturdy weathered oak haft.",
    ),
    "shotgun": (
        "weapons",
        "a compact dark-fantasy blunderbuss shotgun in side profile pointing right, wide flared "
        "dark-iron muzzle bell, burnished brass barrel bands, curved hammer, and carved walnut stock.",
    ),
    "grenade": (
        "weapons",
        "a round alchemical shrapnel flask grenade bound in riveted dark-iron straps, glowing amber "
        "liquid peeking through a small iron grate, brass pull ring pin, and a short sputtering lit fuse.",
    ),
    "stone-wall": (
        "fortifications",
        "a short sturdy section of medieval stone fortification wall made of chunky bevelled grey "
        "masonry blocks with crenellated battlements on top and patches of sage-green moss.",
    ),
    "spike-trap": (
        "fortifications",
        "a compact square dark-iron floor trap plate mounted with nine sharp upward-pointing forged "
        "steel spikes with bright metallic tips and riveted iron corner brackets.",
    ),
    "barbed-wire": (
        "fortifications",
        "a tight coiled roll of thick dark-iron barbed wire with sharp metallic thorns wound around "
        "two short weathered oak stakes, bold readable metallic silhouette.",
    ),
    "ballista-turret": (
        "fortifications",
        "a compact miniature wooden siege ballista turret in three-quarter front view, weathered oak "
        "frame with riveted dark-iron brackets, taut recurved bronze bow arms, and a loaded steel-tipped bolt.",
    ),
    "fireball": (
        "magic",
        "a blazing stylized dark-fantasy fireball orb swirling with bright golden-amber core flames, "
        "deep orange-crimson fire tongues, and a few small drifting glowing embers.",
    ),
    "chain-lightning": (
        "magic",
        "a crackling stylized arcane lightning bolt forked into three jagged electric-blue and "
        "bright violet arcs radiating from a luminous white-cyan energy core.",
    ),
    "frost-nova": (
        "magic",
        "a sharp symmetrical cluster of faceted crystalline ice shards and a glowing pale-cyan "
        "snowflake rune star radiating crisp icy blue highlights.",
    ),
}


def run_json(args: list[str]) -> Any:
    proc = subprocess.run([HIGGSFIELD, *args, "--json"], check=True, capture_output=True, text=True)
    return json.loads(proc.stdout)


def balance() -> float:
    proc = subprocess.run([HIGGSFIELD, "account", "status"], check=True, capture_output=True, text=True)
    return float(proc.stdout.strip().split(", ")[-1].split()[0])


def submit(model: str, params: list[str]) -> dict[str, Any]:
    quote = run_json(["generate", "cost", model, *params])
    jobs = run_json(["generate", "create", model, *params, "--wait", "--wait-timeout", "10m"])
    job = jobs[0] if isinstance(jobs, list) else jobs
    if job.get("status") != "completed":
        raise SystemExit(f"{model} job {job.get('id')} ended {job.get('status')}")
    if job.get("job_type") != model:
        raise SystemExit(f"model substitution: requested {model}, returned {job.get('job_type')}")
    job["quotedCredits"] = quote["credits"]
    return job


def download(url: str, dest: Path) -> None:
    import time

    dest.parent.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=60) as response:  # noqa: S310
                dest.write_bytes(response.read())
            return
        except Exception as err:
            last_err = err
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"failed to download {url}: {last_err}") from last_err


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save_partial(key: str, receipt: dict[str, Any]) -> None:
    path = RECEIPTS / f"{key}.partial.json"
    path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")


def generate_icon(key: str, receipt: dict[str, Any]) -> dict[str, Any]:
    branch, subject = P6_ICONS[key]
    prompt = ICON_TEMPLATE.format(subject=subject)
    receipt.update(kind="icon", key=key, branch=branch, prompt=prompt)
    if "generation" not in receipt:
        receipt["generation"] = submit(
            "nano_banana_pro",
            ["--prompt", prompt, "--aspect-ratio", "1:1", "--resolution", "1k", "--image", STYLE_REF_JOB],
        )
        save_partial(key, receipt)
    gen = receipt["generation"]
    raw_path = OUT / "originals" / "icons" / f"{key}.png"
    if not raw_path.exists():
        download(gen["result_url"], raw_path)
    if "cutout" not in receipt:
        receipt["cutout"] = submit("image_background_remover", ["--image", gen["id"]])
        save_partial(key, receipt)
    cutout_path = OUT / "originals" / "cutouts" / f"{key}.png"
    if not cutout_path.exists():
        download(receipt["cutout"]["result_url"], cutout_path)
    return receipt


def build_manifest_and_contact_sheet() -> None:
    entries = []
    total_credits = 0.0
    for key, (branch, _) in P6_ICONS.items():
        rpath = RECEIPTS / f"{key}.json"
        if not rpath.exists():
            continue
        rec = json.loads(rpath.read_text(encoding="utf-8"))
        cutout = OUT / "originals" / "cutouts" / f"{key}.png"
        raw = OUT / "originals" / "icons" / f"{key}.png"
        gen = rec["generation"]
        cut = rec["cutout"]
        credits = float(gen.get("quotedCredits", 0)) + float(cut.get("quotedCredits", 0))
        total_credits += credits
        entries.append(
            {
                "key": key,
                "branch": branch,
                "rawFile": f"originals/icons/{key}.png",
                "rawSha256": sha256_file(raw),
                "cutoutFile": f"originals/cutouts/{key}.png",
                "cutoutSha256": sha256_file(cutout),
                "cutoutBytes": cutout.stat().st_size,
                "generationJobId": gen["id"],
                "cutoutJobId": cut["id"],
                "quotedCredits": credits,
            }
        )

    manifest = {
        "schema_version": 1,
        "phase": "P6-T4",
        "styleReferenceJobId": STYLE_REF_JOB,
        "approval_status": "pending_owner_review",
        "totalQuotedCredits": round(total_credits, 3),
        "icons": entries,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUT / 'manifest.json'} ({len(entries)} icons, {total_credits:.2f} quoted credits)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", nargs="*", default=None)
    parser.add_argument("--skip-existing", action="store_true")
    parser.add_argument("--manifest-only", action="store_true")
    args = parser.parse_args()

    RECEIPTS.mkdir(parents=True, exist_ok=True)
    if not args.manifest_only:
        from concurrent.futures import ThreadPoolExecutor

        keys = args.only or list(P6_ICONS.keys())
        pending = [k for k in keys if not (args.skip_existing and (RECEIPTS / f"{k}.json").exists())]
        if pending:
            bal_before = balance()
            print(f"Higgsfield balance before {len(pending)} P6 icons: {bal_before}", flush=True)

            def _run_one(key: str) -> str:
                receipt_path = RECEIPTS / f"{key}.json"
                partial_path = RECEIPTS / f"{key}.partial.json"
                receipt = (
                    json.loads(partial_path.read_text(encoding="utf-8"))
                    if partial_path.exists()
                    else {}
                )
                receipt = generate_icon(key, receipt)
                receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
                partial_path.unlink(missing_ok=True)
                print(f"  done: {key}", flush=True)
                return key

            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(_run_one, pending))
            bal_after = balance()
            print(f"Higgsfield balance after: {bal_after} (delta {bal_after - bal_before:+.2f})", flush=True)

    build_manifest_and_contact_sheet()


if __name__ == "__main__":
    main()
