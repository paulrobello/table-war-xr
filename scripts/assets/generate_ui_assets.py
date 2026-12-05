"""Generate P3-T2 War-Chest icons and launch/PWA key art through the Higgsfield CLI.

Each icon is one nano_banana_pro job styled by the completed moss-bastion board job, then one
image_background_remover job chained from the generation job id. Receipts (job objects, quotes,
balances) land in .local/ui-work/receipts/ and are folded into assets-source/ui/manifest.json by
build_ui_assets.py. Paid: run only within the authorized credit bound.

A <key>.partial.json receipt is written after every paid job; a rerun resumes from it instead of
paying again. Usage: python3 scripts/assets/generate_ui_assets.py [--only key ...] [--skip-existing]
"""

import argparse
from typing import Any
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
UI = REPO / "assets-source" / "ui"
RECEIPTS = REPO / ".local" / "ui-work" / "receipts"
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

ICONS: dict[str, str] = {
    "bare-hands": (
        "a single clenched human fist seen from the front, warm tan skin, knuckles forward, the "
        "wrist bound in a crimson cloth wrap with a brown leather strap."
    ),
    "spear": (
        "a slender spear laid diagonally from lower left to upper right, pale ash shaft, a large "
        "barbed leaf-shaped forged dark-iron blade at the upper right, dark-iron collars, and a "
        "stitched brown leather grip at the middle."
    ),
    "bow-arrow": (
        "a compact recurved bow of dark wood with burnished bronze limb tips and small glowing violet "
        "runes along both limbs, with one steel-tipped arrow with crimson and ivory fletching nocked "
        "on its string, bow held vertically."
    ),
    "handgun": (
        "a compact fantasy flintlock revolver pistol in side profile pointing right, octagonal "
        "dark-iron barrel, burnished brass revolving cylinder, curved flintlock hammer, and a carved "
        "walnut grip with a small glowing amber rune inlay."
    ),
    "wooden-fence": (
        "a short section of rustic fence made of five sharpened vertical wooden stakes lashed with "
        "rope to two horizontal cross-rails, honey-brown timber."
    ),
    "wooden-wall": (
        "a short tall section of defensive palisade made of six squared vertical timber planks with "
        "pointed tops, bound by two riveted dark-iron horizontal straps, honey-brown timber."
    ),
    "repair-hammer": (
        "a chunky carpenter's hammer tilted diagonally, heavy dark-iron head with a claw, wrapped "
        "brown leather handle, and a few small golden sparks at the striking face."
    ),
    "start-wave": (
        "a curved war horn of aged ivory with dark-iron bands and a crimson cord, its bell facing "
        "right with three bold amber sound arcs bursting from it."
    ),
    "settings": (
        "a chunky forged dark-iron cog gear with eight broad square teeth and a large round hole in "
        "its center, burnished brass rim highlights, seen face on."
    ),
    "gold-coin": (
        "one large thick shining gold coin standing upright in front of a short stack of three gold "
        "coins, its face embossed with a simple raised castle-tower silhouette, warm metallic shine."
    ),
    "meta-soul": (
        "a floating spectral soul flame in a teardrop shape, glowing arcane violet with a bright "
        "white-violet core and a few small drifting violet sparks."
    ),
    "gore-toggle": (
        "one large glossy stylized crimson blood droplet with a smaller droplet beside it, smooth "
        "toy-like painted gloss with a bright white highlight."
    ),
    "seated-mode": (
        "a sturdy carved wooden armchair in three-quarter view with a plump crimson seat cushion and "
        "dark-iron corner fittings."
    ),
    "machine-gun": (
        "a compact fantasy hand-cranked multi-barrel gatling gun in side profile pointing right, six "
        "dark-iron barrels, a burnished brass drum magazine, and a small side crank handle."
    ),
    "chain-link": (
        "three large interlocked forged dark-iron chain links arranged diagonally, thick oval links "
        "with warm ember edge highlights."
    ),
    "dark-magic": (
        "a crackling sphere of dark arcane violet magic energy with swirling crimson wisps and a "
        "bright white-violet core, small violet lightning tendrils around it."
    ),
}

KEY_ART: dict[str, dict[str, str]] = {
    "launch-hero": {
        "aspect_ratio": "16:9",
        "resolution": "2k",
        "prompt": (
            "Original wide cinematic launch key art for a stylized dark-fantasy miniature tabletop "
            "defense game played in mixed reality. A squat crenellated stone keep fortress with warm "
            "glowing amber arrow slits and a crimson banner stands on the right third of a wooden "
            "tabletop, defended by a short palisade of sharpened timber stakes. From a jagged runic "
            "stone archway portal glowing violet and crimson on the left, a horde of tiny hunched "
            "green goblins, armored olive orcs, an ivory skeleton hugging a powder keg with a lit "
            "fuse, and one slate-blue horned troll surges toward the keep. A huge stylized "
            "player hand reaches in from the top right edge to grab a goblin. Hand-painted miniature "
            "rendering, chunky bevelled forms, mid-value saturated colors with no pitch-black "
            "areas, warm torchlight key with violet rift rim light, shallow tabletop depth of field. "
            "Keep the upper-left third calm, dark and uncluttered as negative space for a title "
            "overlay. No text, no letters, no logo, no watermark, no frame, no interface."
        ),
    },
    "pwa-master": {
        "aspect_ratio": "1:1",
        "resolution": "1k",
        "prompt": (
            "Original square app icon artwork for a stylized dark-fantasy miniature tabletop defense "
            "game. A single squat crenellated stone keep tower with a glowing amber arrow-slit "
            "window and a small crimson pennant, front three-quarter view, centered and contained "
            "entirely within the middle 70 percent of the square, with a faint violet rift glow "
            "behind it. The whole square is filled edge to edge with a smooth plain dark slate-violet "
            "radial gradient background, slightly brighter at the center, with no detail near the "
            "edges and corners. Hand-painted miniature rendering, chunky bevelled forms, bold simple "
            "silhouette readable at 48 pixels, mid-value saturated colors. No text, no letters, no "
            "border, no frame, no rounded corners, no tile edge, no watermark."
        ),
    },
}


def run_json(args: list[str]) -> Any:
    proc = subprocess.run([HIGGSFIELD, *args, "--json"], capture_output=True, text=True)
    if proc.returncode != 0:
        sys.stderr.write(proc.stdout + proc.stderr)
        raise SystemExit(f"higgsfield {' '.join(args[:3])} exited {proc.returncode}")
    return json.loads(proc.stdout)


def balance() -> float:
    proc = subprocess.run([HIGGSFIELD, "account", "status"], capture_output=True, text=True)
    return float(proc.stdout.strip().split(", ")[-1].split()[0])


def submit(model: str, params: list[str]) -> dict:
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
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=120) as response:  # noqa: S310 - provider CDN
        dest.write_bytes(response.read())


def save_partial(key: str, receipt: dict) -> None:
    """Persist a receipt after every paid job so an interrupted run can resume without re-spend."""
    path = RECEIPTS / f"{key}.partial.json"
    path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")


def generate_icon(key: str, receipt: dict) -> dict:
    prompt = ICON_TEMPLATE.format(subject=ICONS[key])
    receipt.update(kind="icon", key=key, prompt=prompt)
    if "generation" not in receipt:
        receipt["generation"] = submit(
            "nano_banana_pro",
            ["--prompt", prompt, "--aspect-ratio", "1:1", "--resolution", "1k", "--image", STYLE_REF_JOB],
        )
        save_partial(key, receipt)
    gen = receipt["generation"]
    download(gen["result_url"], UI / "originals" / "icons" / f"{key}.png")
    if "cutout" not in receipt:
        receipt["cutout"] = submit("image_background_remover", ["--image", gen["id"]])
        save_partial(key, receipt)
    download(receipt["cutout"]["result_url"], UI / "originals" / "cutouts" / f"{key}.png")
    return receipt


def generate_key_art(key: str, receipt: dict) -> dict:
    spec = KEY_ART[key]
    receipt.update(kind="key-art", key=key, prompt=spec["prompt"])
    params = [
        "--prompt",
        spec["prompt"],
        "--aspect-ratio",
        spec["aspect_ratio"],
        "--resolution",
        spec["resolution"],
        "--image",
        STYLE_REF_JOB,
    ]
    if "generation" not in receipt:
        receipt["generation"] = submit("nano_banana_pro", params)
        save_partial(key, receipt)
    download(receipt["generation"]["result_url"], UI / "originals" / "key-art" / f"{key}.png")
    return receipt


def archive_attempt(key: str, receipt_path: Path) -> None:
    """Move a superseded receipt and its unmodified outputs under attempts/ as -vN."""
    archive = RECEIPTS / "superseded"
    archive.mkdir(exist_ok=True)
    version = len(list(archive.glob(f"{key}-v*.json"))) + 1
    tag = f"{key}-v{version}"
    for sub in ("icons", "cutouts", "key-art"):
        src = UI / "originals" / sub / f"{key}.png"
        if src.exists():
            dest = UI / "attempts" / sub / f"{tag}.png"
            dest.parent.mkdir(parents=True, exist_ok=True)
            src.rename(dest)
    receipt_path.rename(archive / f"{tag}.json")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", nargs="*", default=None)
    parser.add_argument("--skip-existing", action="store_true")
    args = parser.parse_args()
    keys = args.only or [*ICONS, *KEY_ART]
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    for key in keys:
        receipt_path = RECEIPTS / f"{key}.json"
        if args.skip_existing and receipt_path.exists():
            continue
        partial_path = RECEIPTS / f"{key}.partial.json"
        if partial_path.exists():
            receipt = json.loads(partial_path.read_text(encoding="utf-8"))
        else:
            if receipt_path.exists():
                archive_attempt(key, receipt_path)
            receipt = {"balanceBefore": balance()}
            save_partial(key, receipt)
        receipt = generate_icon(key, receipt) if key in ICONS else generate_key_art(key, receipt)
        receipt["balanceAfter"] = balance()
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        partial_path.unlink()
        print(f"{key}: {receipt['balanceBefore']} -> {receipt['balanceAfter']}", flush=True)


if __name__ == "__main__":
    main()
