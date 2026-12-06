#!/usr/bin/env python3
"""Approval-gated runtime asset promoter and manifest hash verifier for Table War XR.

Standard library only (Python 3.10+). Enforces owner sign-off before copying any
staged derivative from `assets-source/` into `public/assets/` (or `public/icons/`)
and verifies SHA-256 integrity of `public/assets/manifest.json` during `make checkall-ci`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
MANIFEST_SCHEMA_VERSION = 1
APPROVAL_MARKER = "OWNER_SIGN_OFF: APPROVED"

MODEL_MANIFEST_FAMILIES = ("structures", "defenses", "weapons", "enemies")
P6_MODEL_FAMILIES = ("p6-weapons", "p6-defenses")
P6_ART_REVIEW = "docs/art-review-p6.md"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def safe_relative_path(base: Path, rel: str) -> Path:
    require(
        isinstance(rel, str)
        and bool(rel)
        and not rel.startswith("/")
        and "\\" not in rel
        and ".." not in Path(rel).parts,
        f"unsafe relative path: {rel!r}",
    )
    resolved = (base / rel).resolve()
    require(resolved.is_relative_to(base.resolve()), f"path escapes root: {rel!r}")
    return resolved


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def load_or_init_manifest(public_dir: Path) -> dict[str, Any]:
    manifest_path = public_dir / "assets" / "manifest.json"
    if manifest_path.is_file():
        return load_json(manifest_path)
    return {
        "schema_version": MANIFEST_SCHEMA_VERSION,
        "models": {},
        "textures": {},
        "ui": {},
        "audio": {"sfx": {}, "music": {}},
        "files": {},
    }


def record_promoted_file(
    manifest: dict[str, Any],
    source_path: Path,
    public_dir: Path,
    public_rel: str,
    *,
    category: str,
    approval: str,
) -> dict[str, Any]:
    target = safe_relative_path(public_dir, public_rel)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source_path, target)
    digest = sha256_file(target)
    entry = {
        "path": f"./{public_rel}",
        "sha256": digest,
        "bytes": target.stat().st_size,
        "category": category,
        "approval_status": approval,
    }
    manifest.setdefault("files", {})[public_rel] = entry
    return entry


def promote_audio(repo_root: Path, public_dir: Path) -> dict[str, Any]:
    sfx_prov_path = repo_root / "assets-source/audio/sfx/staging/provenance.json"
    music_prov_path = repo_root / "assets-source/audio/music/provenance.json"
    require(sfx_prov_path.is_file(), f"missing SFX provenance: {sfx_prov_path}")
    require(music_prov_path.is_file(), f"missing music provenance: {music_prov_path}")

    sfx_prov = load_json(sfx_prov_path)
    music_prov = load_json(music_prov_path)
    require(
        sfx_prov.get("approval_status") == "approved_by_owner",
        "SFX batch is not approved_by_owner; refusing promotion",
    )
    require(
        music_prov.get("approval_status") == "approved_by_owner",
        "Music batch is not approved_by_owner; refusing promotion",
    )

    manifest = load_or_init_manifest(public_dir)
    audio_section = manifest.setdefault("audio", {"sfx": {}, "music": {}})
    sfx_map: dict[str, Any] = {}
    music_map: dict[str, Any] = {}

    sfx_stage = repo_root / "assets-source/audio/sfx/staging"
    for cue in sfx_prov.get("cues", []):
        cue_id = cue["id"]
        formats: dict[str, str] = {}
        for ext, info in cue.get("derivatives", {}).items():
            src = safe_relative_path(sfx_stage, info["file"])
            require(src.is_file(), f"missing staged SFX derivative: {src}")
            require(
                sha256_file(src) == info["sha256"],
                f"SFX SHA-256 mismatch for {cue_id}.{ext}",
            )
            pub_rel = f"assets/audio/sfx/{cue_id}.{ext}"
            entry = record_promoted_file(
                manifest,
                src,
                public_dir,
                pub_rel,
                category="audio_sfx",
                approval="approved_by_owner",
            )
            formats[ext] = entry["path"]
        sfx_map[cue_id] = formats

    music_stage = repo_root / "assets-source/audio/music/staging"
    for track in music_prov.get("tracks", []):
        track_id = track["id"]
        formats = {}
        for ext, info in track.get("derivatives", {}).items():
            src = safe_relative_path(music_stage, info["file"])
            require(src.is_file(), f"missing staged music derivative: {src}")
            require(
                sha256_file(src) == info["sha256"],
                f"Music SHA-256 mismatch for {track_id}.{ext}",
            )
            pub_rel = f"assets/audio/music/{track_id}.{ext}"
            entry = record_promoted_file(
                manifest,
                src,
                public_dir,
                pub_rel,
                category="audio_music",
                approval="approved_by_owner",
            )
            formats[ext] = entry["path"]
        music_map[track_id] = {"loop": bool(track.get("loop", False)), "formats": formats}

    # Keep sfx cues owned by other batches (P6); replace only P4's own cue entries.
    p4_ids = set(sfx_map)
    foreign = {k: v for k, v in audio_section.get("sfx", {}).items() if k not in p4_ids}
    audio_section["sfx"] = {**foreign, **sfx_map}
    audio_section["music"] = music_map
    write_json(public_dir / "assets" / "manifest.json", manifest)
    return manifest


def check_visual_owner_approval(repo_root: Path) -> None:
    review_index = repo_root / "docs/art-review-index.md"
    require(
        review_index.is_file(),
        "docs/art-review-index.md does not exist yet; refusing visual promotion",
    )
    text = review_index.read_text(encoding="utf-8")
    require(
        APPROVAL_MARKER in text,
        f"docs/art-review-index.md is missing '{APPROVAL_MARKER}'; refusing visual promotion",
    )


def promote_visuals(repo_root: Path, public_dir: Path) -> dict[str, Any]:
    check_visual_owner_approval(repo_root)
    manifest = load_or_init_manifest(public_dir)
    models_map = manifest.setdefault("models", {})
    textures_map = manifest.setdefault("textures", {})
    ui_map = manifest.setdefault("ui", {})

    for family in MODEL_MANIFEST_FAMILIES:
        fam_dir = repo_root / "assets-source" / family
        fam_manifest_path = fam_dir / "manifest.json"
        if not fam_manifest_path.is_file():
            continue
        fam_manifest = load_json(fam_manifest_path)

        for tex in fam_manifest.get("textures", []):
            src = safe_relative_path(fam_dir, tex["file"])
            require(src.is_file(), f"missing staged texture: {src}")
            if "sha256" in tex:
                require(sha256_file(src) == tex["sha256"], f"texture hash mismatch: {src}")
            pub_rel = f"assets/textures/{family}/{Path(tex['file']).name}"
            entry = record_promoted_file(
                manifest,
                src,
                public_dir,
                pub_rel,
                category="texture_ktx2",
                approval="approved_by_owner",
            )
            textures_map[f"{family}/{Path(tex['file']).name}"] = entry["path"]

        for model in fam_manifest.get("models", []):
            src = safe_relative_path(fam_dir, model["file"])
            require(src.is_file(), f"missing staged model: {src}")
            if "sha256" in model:
                require(sha256_file(src) == model["sha256"], f"model hash mismatch: {src}")
            model_id = model["id"]
            lod = int(model.get("lod", 0))
            pub_rel = f"assets/models/{family}/{Path(model['file']).name}"
            entry = record_promoted_file(
                manifest,
                src,
                public_dir,
                pub_rel,
                category="model_glb",
                approval="approved_by_owner",
            )
            key = model_id if lod == 0 else f"{model_id}@lod{lod}"
            models_map[key] = entry["path"]

    ui_dir = repo_root / "assets-source/ui"
    ui_manifest_path = ui_dir / "manifest.json"
    if ui_manifest_path.is_file():
        atlas_png = ui_dir / "atlas/war-chest-icons.png"
        atlas_json = ui_dir / "atlas/war-chest-icons.json"
        if atlas_png.is_file() and atlas_json.is_file():
            ui_map["atlasImage"] = record_promoted_file(
                manifest,
                atlas_png,
                public_dir,
                "assets/ui/war-chest-icons.png",
                category="ui_atlas",
                approval="approved_by_owner",
            )["path"]
            ui_map["atlasMeta"] = record_promoted_file(
                manifest,
                atlas_json,
                public_dir,
                "assets/ui/war-chest-icons.json",
                category="ui_atlas",
                approval="approved_by_owner",
            )["path"]
        for icon_name in ("icon-192.png", "icon-512.png", "icon-maskable-512.png"):
            src = ui_dir / "pwa" / icon_name
            if src.is_file():
                record_promoted_file(
                    manifest,
                    src,
                    public_dir,
                    f"icons/{icon_name}",
                    category="pwa_icon",
                    approval="approved_by_owner",
                )

    write_json(public_dir / "assets" / "manifest.json", manifest)
    return manifest


def check_p6_owner_approval(repo_root: Path) -> None:
    review = repo_root / P6_ART_REVIEW
    require(review.is_file(), f"{P6_ART_REVIEW} does not exist yet; refusing P6 promotion")
    require(
        APPROVAL_MARKER in review.read_text(encoding="utf-8"),
        f"{P6_ART_REVIEW} is missing '{APPROVAL_MARKER}'; refusing P6 promotion",
    )


def require_sha(src: Path, expected: Any, label: str) -> None:
    require(src.is_file(), f"missing staged {label}: {src}")
    require(isinstance(expected, str) and len(expected) == 64, f"{label} has no sha256: {src}")
    require(sha256_file(src) == expected, f"{label} SHA-256 mismatch: {src}")


def copy_planned(
    manifest: dict[str, Any], public_dir: Path, plan: list[tuple[Path, str, str]]
) -> dict[str, str]:
    """Copy (source, public_rel, category) entries only after every check has passed."""
    return {
        public_rel: record_promoted_file(
            manifest, src, public_dir, public_rel, category=category, approval="approved_by_owner"
        )["path"]
        for src, public_rel, category in plan
    }


def promote_p6_visuals(repo_root: Path, public_dir: Path) -> dict[str, Any]:
    check_p6_owner_approval(repo_root)
    manifest = load_or_init_manifest(public_dir)
    models_map = manifest.setdefault("models", {})
    textures_map = manifest.setdefault("textures", {})

    plan: list[tuple[Path, str, str]] = []
    texture_keys: list[tuple[str, str]] = []
    model_keys: list[tuple[str, str]] = []
    for family in P6_MODEL_FAMILIES:
        fam_dir = repo_root / "assets-source" / family
        fam_manifest_path = fam_dir / "manifest.json"
        require(fam_manifest_path.is_file(), f"missing P6 manifest: {fam_manifest_path}")
        fam_manifest = load_json(fam_manifest_path)
        foreign_names = {
            key.split("/", 1)[1]: key
            for key in textures_map
            if "/" in key and key.split("/", 1)[0] != family
        }
        foreign_names.update({name: f"{fam}/{name}" for fam, name in texture_keys if fam != family})

        for tex in fam_manifest.get("textures", []):
            src = safe_relative_path(fam_dir, tex["file"])
            require_sha(src, tex.get("sha256"), "P6 texture")
            name = Path(tex["file"]).name
            clash = foreign_names.get(name)
            require(
                clash is None, f"P6 texture name {name!r} collides with promoted texture {clash!r}"
            )
            plan.append((src, f"assets/textures/{family}/{name}", "texture_ktx2"))
            texture_keys.append((family, name))

        for model in fam_manifest.get("models", []):
            src = safe_relative_path(fam_dir, model["file"])
            require_sha(src, model.get("sha256"), "P6 model")
            model_id = model["id"]
            lod = int(model.get("lod", 0))
            key = model_id if lod == 0 else f"{model_id}@lod{lod}"
            pub_rel = f"assets/models/{family}/{Path(model['file']).name}"
            existing = models_map.get(key)
            require(
                existing is None or existing == f"./{pub_rel}",
                f"P6 model id {key!r} collides with promoted model {existing!r}",
            )
            require(key not in {k for k, _ in model_keys}, f"duplicate P6 model id {key!r}")
            plan.append((src, pub_rel, "model_glb"))
            model_keys.append((key, pub_rel))

    paths = copy_planned(manifest, public_dir, plan)
    for family, name in texture_keys:
        textures_map[f"{family}/{name}"] = paths[f"assets/textures/{family}/{name}"]
    for key, pub_rel in model_keys:
        models_map[key] = paths[pub_rel]
    write_json(public_dir / "assets" / "manifest.json", manifest)
    return manifest


def promote_p6_ui(repo_root: Path, public_dir: Path) -> dict[str, Any]:
    check_p6_owner_approval(repo_root)
    ui_dir = repo_root / "assets-source/p6-ui"
    ui_manifest_path = ui_dir / "manifest.json"
    require(ui_manifest_path.is_file(), f"missing P6 UI manifest: {ui_manifest_path}")
    ui_manifest = load_json(ui_manifest_path)
    require(
        ui_manifest.get("approval_status") == "approved_by_owner",
        "P6 UI icon batch is not approved_by_owner; refusing promotion",
    )
    icons = ui_manifest.get("icons", [])
    require(len(icons) > 0, "P6 UI manifest lists no icons")
    for icon in icons:
        require_sha(
            safe_relative_path(ui_dir, icon["cutoutFile"]), icon.get("cutoutSha256"), "P6 cutout"
        )
    atlas = ui_manifest.get("derivatives", {}).get("atlas", {})
    require(
        "image" in atlas and "meta" in atlas,
        "P6 UI manifest has no derivatives.atlas record; run build_p6_ui_atlas.py",
    )
    image_src = safe_relative_path(ui_dir, atlas["image"]["file"])
    meta_src = safe_relative_path(ui_dir, atlas["meta"]["file"])
    require_sha(image_src, atlas["image"].get("sha256"), "P6 atlas image")
    require_sha(meta_src, atlas["meta"].get("sha256"), "P6 atlas meta")

    manifest = load_or_init_manifest(public_dir)
    ui_map = manifest.setdefault("ui", {})
    paths = copy_planned(
        manifest,
        public_dir,
        [
            (image_src, "assets/ui/war-chest-icons-p6.png", "ui_atlas"),
            (meta_src, "assets/ui/war-chest-icons-p6.json", "ui_atlas"),
        ],
    )
    ui_map["atlasImageP6"] = paths["assets/ui/war-chest-icons-p6.png"]
    ui_map["atlasMetaP6"] = paths["assets/ui/war-chest-icons-p6.json"]
    write_json(public_dir / "assets" / "manifest.json", manifest)
    return manifest


def promote_p6_audio(repo_root: Path, public_dir: Path) -> dict[str, Any]:
    stage = repo_root / "assets-source/audio/p6-sfx/staging"
    prov_path = stage / "provenance.json"
    require(prov_path.is_file(), f"missing P6 SFX provenance: {prov_path}")
    prov = load_json(prov_path)
    require(
        prov.get("approval_status") == "approved_by_owner",
        "P6 SFX batch is not approved_by_owner; refusing promotion",
    )
    cues = prov.get("cues", [])
    require(len(cues) > 0, "P6 SFX provenance lists no cues")

    p4_prov_path = repo_root / "assets-source/audio/sfx/staging/provenance.json"
    p4_ids = (
        {cue["id"] for cue in load_json(p4_prov_path).get("cues", [])}
        if p4_prov_path.is_file()
        else set()
    )
    plan: list[tuple[Path, str, str]] = []
    cue_formats: dict[str, dict[str, str]] = {}
    for cue in cues:
        cue_id = cue["id"]
        require(
            cue.get("approval_status") == "approved_by_owner",
            f"P6 SFX cue {cue_id!r} is not approved_by_owner; refusing promotion",
        )
        require(cue_id not in p4_ids, f"P6 SFX cue id {cue_id!r} collides with a P4 cue id")
        require(cue_id not in cue_formats, f"duplicate P6 SFX cue id {cue_id!r}")
        derivatives = cue.get("derivatives", {})
        require(len(derivatives) > 0, f"P6 SFX cue {cue_id!r} has no derivatives")
        cue_formats[cue_id] = {}
        for ext, info in derivatives.items():
            src = safe_relative_path(stage, info["file"])
            require_sha(src, info.get("sha256"), f"P6 SFX derivative {cue_id}.{ext}")
            pub_rel = f"assets/audio/sfx/{cue_id}.{ext}"
            plan.append((src, pub_rel, "audio_sfx"))
            cue_formats[cue_id][ext] = pub_rel

    manifest = load_or_init_manifest(public_dir)
    audio_section = manifest.setdefault("audio", {"sfx": {}, "music": {}})
    sfx_map = audio_section.setdefault("sfx", {})
    paths = copy_planned(manifest, public_dir, plan)
    for cue_id, formats in cue_formats.items():
        sfx_map[cue_id] = {ext: paths[pub_rel] for ext, pub_rel in formats.items()}
    write_json(public_dir / "assets" / "manifest.json", manifest)
    return manifest


def verify_promoted_manifest(public_dir: Path) -> tuple[bool, int]:
    manifest_path = public_dir / "assets" / "manifest.json"
    if not manifest_path.is_file():
        return False, 0

    manifest = load_json(manifest_path)
    require(
        manifest.get("schema_version") == MANIFEST_SCHEMA_VERSION,
        f"unsupported runtime manifest schema_version: {manifest.get('schema_version')!r}",
    )
    files = manifest.get("files")
    require(isinstance(files, dict) and len(files) > 0, "runtime manifest has no promoted files")

    verified = 0
    for public_rel, entry in files.items():
        require(isinstance(entry, dict), f"invalid entry for {public_rel!r}")
        require(
            entry.get("approval_status") == "approved_by_owner",
            f"unapproved promoted file in manifest: {public_rel!r}",
        )
        target = safe_relative_path(public_dir, public_rel)
        require(target.is_file(), f"missing promoted file on disk: {public_rel!r}")
        actual_bytes = target.stat().st_size
        require(
            actual_bytes == entry.get("bytes"),
            f"byte count mismatch for {public_rel!r}: expected {entry.get('bytes')}, got {actual_bytes}",
        )
        actual_sha = sha256_file(target)
        require(
            actual_sha == entry.get("sha256"),
            f"SHA-256 mismatch for {public_rel!r}",
        )
        verified += 1
    return True, verified


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=ROOT)
    parser.add_argument("--public-dir", type=Path, default=None)
    parser.add_argument("--verify", action="store_true", help="Verify public/assets/manifest.json")
    parser.add_argument("--promote-audio", action="store_true", help="Promote approved audio files")
    parser.add_argument(
        "--promote-visuals", action="store_true", help="Promote approved Phase 3 visual assets"
    )
    parser.add_argument(
        "--promote-p6",
        action="store_true",
        help="Promote approved Phase 6 visuals, UI atlas, and SFX",
    )
    args = parser.parse_args(argv)
    public_dir = args.public_dir or (args.repo_root / "public")
    promoting = args.promote_audio or args.promote_visuals or args.promote_p6

    try:
        if args.promote_audio:
            manifest = promote_audio(args.repo_root, public_dir)
            print(f"Promoted approved audio ({len(manifest['files'])} total files in manifest).")
        if args.promote_visuals:
            manifest = promote_visuals(args.repo_root, public_dir)
            print(f"Promoted approved visuals ({len(manifest['files'])} total files in manifest).")
        if args.promote_p6:
            manifest = promote_p6_visuals(args.repo_root, public_dir)
            manifest = promote_p6_ui(args.repo_root, public_dir)
            manifest = promote_p6_audio(args.repo_root, public_dir)
            p6_models = sum(1 for p in manifest["models"].values() if "/p6-" in p)
            p6_textures = sum(1 for k in manifest["textures"] if k.startswith("p6-"))
            print(
                f"Promoted approved Phase 6 assets: {p6_models} models, {p6_textures} textures, "
                f"2 UI atlas files; manifest now holds {len(manifest['audio']['sfx'])} SFX cues "
                f"and {len(manifest['files'])} total files."
            )
        if args.verify or not promoting:
            present, count = verify_promoted_manifest(public_dir)
            if not present:
                print("No promoted runtime asset manifest yet (public/assets/manifest.json absent).")
            else:
                print(f"Runtime asset manifest OK: {count} promoted files verified (SHA-256 + approval).")
    except (KeyError, TypeError, ValueError, OSError) as exc:
        print(f"promote_assets error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
