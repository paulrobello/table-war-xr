#!/usr/bin/env python3
"""Generate, master, verify, and audition the Phase 6 (P6-T5) ElevenLabs SFX batch.

Reuses the P4-T2 generation and mastering primitives from generate-sfx.py and master-sfx.py,
rebound to assets-source/audio/p6-sfx/ so the approved P4-T2 cues, hashes, and provenance stay
untouched. Mastered Opus/MP3/FLAC derivatives are gitignored and rebuilt deterministically.
"""

from __future__ import annotations

import argparse
import fcntl
import html
import importlib.util
import json
import math
import shutil
import subprocess
import sys
import tempfile
import time
from array import array
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
P4_SFX = ROOT / "assets-source/audio/sfx"
SFX = ROOT / "assets-source/audio/p6-sfx"
RAW = SFX / "raw"
STAGING = SFX / "staging"
USAGE_PATH = SFX / "usage.json"
AUDITION_PATH = SFX / "audition.html"
AUDITION_CSS = ROOT / "scripts/audition/audition.css"
WORKSPACE = ROOT / ".local/table-war-p6-sfx"
MASTER_SFX = ROOT / "scripts/assets/master-sfx.py"
GENERATE_SFX = ROOT / "scripts/assets/generate-sfx.py"
PENDING_OWNER_REVIEW_CUES: frozenset[str] = frozenset(
    {
        "blade-heavy-whoosh",
        "grenade-ignite-hiss",
        "barbed-wire-snare",
        "ballista-crank-fire",
        "chain-lightning-crackle",
    }
)
APPROVAL_STATUS = (
    "pending_owner_review" if PENDING_OWNER_REVIEW_CUES else "approved_by_owner"
)
APPROVED_BY = "Paul Robello"
APPROVED_AT_UTC = "2026-12-08T17:59:20Z"
REVIEW_STORAGE_KEY = "table-war-xr.p6-sfx-audition.v1"
AUDITION_PORT = 4276
Json = dict[str, Any]


def load_module(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ValueError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


m = load_module("table_war_master_sfx", MASTER_SFX)
g = load_module("table_war_generate_sfx", GENERATE_SFX)
m.SFX, m.RAW, m.STAGING, m.USAGE_PATH = SFX, RAW, STAGING, USAGE_PATH
g.SFX, g.RAW, g.USAGE_PATH, g.WORKSPACE = SFX, RAW, USAGE_PATH, WORKSPACE

require = m.require
P4_VALIDATE_AUDIO = m.validate_audio
P4_SHAPE_ONE_SHOT = m.shape_one_shot
PEAK_LIMITED_FLOOR_LUFS = -32.0
sha = m.sha
read_json = m.read_json
write_json = m.write_json


def shape_one_shot_p6(data: array, cue: Json) -> tuple[array, Json]:
    splice = cue.get("composite_tail")
    if not splice:
        return P4_SHAPE_ONE_SHOT(data, cue)

    tail_path = SFX / splice["tail_file"]
    require(tail_path.is_file(), f"{cue['id']}: missing composite_tail {tail_path}")
    tail_raw = m.decode(tail_path, "highpass=f=45", channels=m.CHANNELS)

    head_start = round(splice["head_start_s"] * m.SR)
    head_end = round(splice["head_end_s"] * m.SR)
    tail_start = round(splice["tail_start_s"] * m.SR)
    tail_end = round(splice["tail_end_s"] * m.SR)
    overlap = round(splice["overlap_s"] * m.SR)
    fade_out = round(splice["fade_out_s"] * m.SR)
    head_gain = float(splice.get("head_gain", 1.0))
    tail_gain = float(splice.get("tail_gain", 1.0))

    head = array("f", data[head_start * m.CHANNELS : head_end * m.CHANNELS])
    tail = array("f", tail_raw[tail_start * m.CHANNELS : tail_end * m.CHANNELS])
    head_frames = len(head) // m.CHANNELS
    tail_frames = len(tail) // m.CHANNELS
    require(
        head_frames > overlap > 0 and tail_frames > overlap + fade_out,
        f"{cue['id']}: invalid composite_tail slice bounds",
    )

    fade_in = min(round(0.002 * m.SR), head_frames // 4)
    for frame in range(fade_in):
        s = frame / fade_in
        head[frame * 2] *= s
        head[frame * 2 + 1] *= s

    total_frames = head_frames + tail_frames - overlap
    ms_frames = m.SR // 1000
    low_frames = round(cue["duration_range_seconds"][0] * m.SR)
    aligned_frames = math.ceil(max(low_frames, total_frames) / ms_frames) * ms_frames
    result = array("f", [0.0]) * (aligned_frames * m.CHANNELS)

    for frame in range(head_frames):
        env = head_gain
        if frame >= head_frames - overlap:
            env *= (head_frames - frame) / overlap
        result[frame * 2] += head[frame * 2] * env
        result[frame * 2 + 1] += head[frame * 2 + 1] * env

    tail_offset = head_frames - overlap
    for frame in range(tail_frames):
        env = tail_gain
        if frame < overlap:
            env *= frame / overlap
        if frame >= tail_frames - fade_out:
            env *= (tail_frames - frame) / fade_out
        idx = (tail_offset + frame) * 2
        result[idx] += tail[frame * 2] * env
        result[idx + 1] += tail[frame * 2 + 1] * env

    return result, {
        "source_start_frame": head_start,
        "source_end_frame": head_end,
        "composite_tail_file": splice["tail_file"],
        "composite_tail_sha256": sha(tail_path),
        "composite_tail_start_frame": tail_start,
        "composite_tail_end_frame": tail_end,
        "composite_overlap_frames": overlap,
        "fade_in_frames": fade_in,
        "fade_out_frames": fade_out,
    }


def validate_derivative(
    path: Path,
    cue: Json,
    delivery: Json,
    frames: int | None = None,
    peak_limited: bool = False,
) -> Json:
    """P4 validate_audio, with the peak-limited near-ceiling rule lifted to cue level.

    Opus overshoots and MP3 undershoots the shared FLAC master's true peak by different
    amounts, so a peak-limited cue can only sit near the ceiling on its hottest derivative.
    check_peak_limited() enforces that rule across both derivatives.
    """
    if not peak_limited:
        return P4_VALIDATE_AUDIO(path, cue, delivery, frames)
    high = delivery["target_lufs"] + delivery["lufs_tolerance_db"]
    window = {
        **delivery,
        "target_lufs": (PEAK_LIMITED_FLOOR_LUFS + high) / 2,
        "lufs_tolerance_db": (high - PEAK_LIMITED_FLOOR_LUFS) / 2,
    }
    return P4_VALIDATE_AUDIO(path, cue, window, frames)


def check_peak_limited(record: Json, delivery: Json) -> None:
    if not record["peak_limited"]:
        return
    hottest = max(info["true_peak_dbtp"] for info in record["derivatives"].values())
    require(
        hottest >= delivery["max_true_peak_dbtp"] - 1.5,
        f"peak_limited set but hottest derivative peaks at {hottest} dBTP",
    )


m.validate_audio = validate_derivative
m.shape_one_shot = shape_one_shot_p6


def script_hashes() -> Json:
    return {
        "master_p6_sfx_sha256": sha(Path(__file__)),
        "master_sfx_sha256": sha(MASTER_SFX),
        "generate_sfx_sha256": sha(GENERATE_SFX),
    }


def load_contract() -> Json:
    contract = read_json(SFX / "contract.json")
    cues = contract["cues"]
    ids = [cue["id"] for cue in cues]
    require(len(set(ids)) == len(ids), "duplicate cue ID")
    require(
        len(cues) == contract["delivery"]["first_pass_request_limit"],
        "cue count does not match first_pass_request_limit",
    )
    require(
        set(Counter(cue["family"] for cue in cues)) == set(contract["families"]),
        "every declared family must own at least one cue",
    )
    require(not any(cue["loop"] for cue in cues), "Phase 6 cues are all one-shots")
    p4_ids = {cue["id"] for cue in read_json(P4_SFX / "contract.json")["cues"]}
    require(
        not p4_ids & set(ids),
        f"cue IDs collide with P4-T2: {sorted(p4_ids & set(ids))}",
    )
    for cue in cues:
        low, high = cue["duration_range_seconds"]
        require(
            0.5 <= cue["duration_seconds"] <= 30.0, f"{cue['id']}: API duration range"
        )
        require(low < cue["duration_seconds"] < high, f"{cue['id']}: duration window")
        require(len(cue["text"]) < 450, f"{cue['id']}: prompt length")
    known = set(ids)
    for scenario in contract["stress_scenarios"]:
        for step in scenario["steps"]:
            require(
                step["cueId"] in known,
                f"stress scenario {scenario['id']} references unknown cue",
            )
    require(
        contract["delivery"]["sample_rate_hz"] == m.SR
        and contract["delivery"]["channels"] == m.CHANNELS,
        "tool/delivery spec mismatch",
    )
    return contract


def checked_inventory(contract: Json) -> None:
    require(
        RAW.is_dir()
        and {p.name for p in RAW.iterdir() if p.is_dir()}
        == {cue["id"] for cue in contract["cues"]},
        "raw cue inventory does not match the contract",
    )


def generate(contract: Json, selected: list[str], reason: str | None) -> None:
    cues = {cue["id"]: cue for cue in contract["cues"]}
    key = g.get_api_key()
    require(bool(key), "ElevenLabs API key is unavailable")
    WORKSPACE.mkdir(parents=True, exist_ok=True)
    with (WORKSPACE / "generation.lock").open("a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before = g.read_meter(key)
        print(
            f"Credit meter before batch: {before['character_count']}/{before['character_limit']}",
            flush=True,
        )
        generated = 0
        try:
            for cue_id in selected:
                takes = sorted((RAW / cue_id).glob("take-*"))
                if reason is None and takes:
                    continue
                if reason is not None:
                    require(
                        bool(takes) and (takes[-1] / "receipt.json").is_file(),
                        "retry requires a prior resolved receipt",
                    )
                require(
                    len(takes) < contract["max_attempts_per_cue"],
                    f"{cue_id}: the authorized per-cue attempt count is exhausted",
                )
                take = RAW / cue_id / f"take-{len(takes) + 1:02d}"
                take.mkdir(parents=True)
                if generated:
                    time.sleep(g.REQUEST_SPACING_S)
                g.generate_cue(cues[cue_id], contract, take, key, reason, before)
                generated += 1
        finally:
            after = g.read_meter(key)
            g.update_usage(contract, before, after)
            print(
                f"Credit meter after batch: {after['character_count']}/{after['character_limit']} "
                f"({after['character_count'] - before['character_count']:+d})",
                flush=True,
            )


def build_provenance(contract: Json, catalog: Json, catalog_path: Path) -> Json:
    usage = read_json(USAGE_PATH) if USAGE_PATH.is_file() else None
    return {
        "schema_version": 1,
        "project": contract["project"],
        "phase": contract["phase"],
        "generated_at_utc": catalog["generated_at_utc"],
        "approval_status": APPROVAL_STATUS,
        "approved_by": APPROVED_BY,
        "approved_at_utc": APPROVED_AT_UTC,
        "provider": contract["provider"],
        "model_id": contract["model_id"],
        "output_format": contract["output_format"],
        "spend_authorization": contract["spend_authorization"],
        "rights": contract["rights"],
        "billing": usage
        or {
            "total_character_cost_sum": sum(
                entry["source"]["character_cost"] for entry in catalog["cues"]
            )
        },
        "toolchain": {
            "ffmpeg": catalog["ffmpeg"],
            "contract_sha256": catalog["contract_sha256"],
            "mastering_script": str(Path(__file__).relative_to(ROOT)),
            **catalog["scripts"],
            "catalog_sha256": sha(catalog_path),
        },
        "delivery": contract["delivery"],
        "cues": [
            {
                "id": entry["id"],
                "family": entry["family"],
                "label": entry["label"],
                "take": entry["source"]["take"],
                "model_id": contract["model_id"],
                "text": entry["text"],
                "duration_seconds": entry["duration_seconds"],
                "prompt_influence": entry["prompt_influence"],
                "loop": entry["loop"],
                "peak_limited": entry["peak_limited"],
                "approval_status": (
                    "pending_owner_review"
                    if entry["id"] in PENDING_OWNER_REVIEW_CUES
                    else "approved_by_owner"
                ),
                "raw": {
                    "audio_file": entry["source"]["file"],
                    "audio_sha256": entry["source"]["sha256"],
                    "bytes": entry["source"]["bytes"],
                    "request_sha256": entry["source"]["request_sha256"],
                    "receipt_sha256": entry["source"]["receipt_sha256"],
                    "character_cost": entry["source"]["character_cost"],
                    "integrated_lufs": entry["source"]["integrated_lufs"],
                    "true_peak_dbtp": entry["source"]["true_peak_dbtp"],
                },
                "master": {
                    "file": entry["master"]["file"],
                    "sha256": entry["master"]["sha256"],
                    "bytes": entry["master"]["bytes"],
                },
                "derivatives": {
                    ext: {
                        key: info[key]
                        for key in (
                            "file",
                            "sha256",
                            "bytes",
                            "duration_seconds",
                            "integrated_lufs",
                            "true_peak_dbtp",
                            "mono_loss_db",
                        )
                    }
                    for ext, info in entry["derivatives"].items()
                },
            }
            for entry in catalog["cues"]
        ],
    }


def master_all(contract: Json, destination: Path) -> tuple[Json, Json]:
    (destination / "masters").mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as executor:
        jobs = [
            (cue["id"], executor.submit(m.master_cue, cue, contract, destination))
            for cue in contract["cues"]
        ]
        entries: list[Json] = []
        errors: list[str] = []
        for cue_id, job in jobs:
            try:
                entry = job.result()
                check_peak_limited(entry, contract["delivery"])
                entries.append(entry)
            except (ValueError, subprocess.CalledProcessError) as error:
                details = (
                    error.stderr.decode().strip()
                    if isinstance(error, subprocess.CalledProcessError)
                    else str(error)
                )
                errors.append(f"{cue_id}: {details}")
        require(not errors, "\n".join(errors))

    peak_limited = sum(1 for entry in entries if entry["peak_limited"])
    catalog: Json = {
        "schema_version": 1,
        "phase": contract["phase"],
        "generated_at_utc": m.now_utc(),
        "contract_sha256": sha(SFX / "contract.json"),
        "scripts": script_hashes(),
        "ffmpeg": m.run("ffmpeg", "-version").stdout.decode().splitlines()[0],
        "approval_status": APPROVAL_STATUS,
        "approved_by": APPROVED_BY,
        "approved_at_utc": APPROVED_AT_UTC,
        "target_lufs": contract["delivery"]["target_lufs"],
        "lufs_tolerance_db": contract["delivery"]["lufs_tolerance_db"],
        "max_true_peak_dbtp": contract["delivery"]["max_true_peak_dbtp"],
        "sample_rate_hz": m.SR,
        "channels": m.CHANNELS,
        "summary": {
            "total_cues": len(entries),
            "target_lufs_cues": len(entries) - peak_limited,
            "peak_limited_cues": peak_limited,
            "max_true_peak_dbtp_measured": max(
                info["true_peak_dbtp"]
                for entry in entries
                for info in entry["derivatives"].values()
            ),
        },
        "cues": entries,
    }
    catalog_path = destination / "catalog.json"
    write_json(catalog_path, catalog)
    write_json(
        destination / "provenance.json",
        build_provenance(contract, catalog, catalog_path),
    )
    return catalog, read_json(destination / "provenance.json")


def validate_all(contract: Json, directory: Path) -> Json:
    catalog_path = directory / "catalog.json"
    catalog = read_json(catalog_path)
    provenance = read_json(directory / "provenance.json")
    require(
        sha(SFX / "contract.json") == catalog["contract_sha256"],
        "contract hash changed",
    )
    require(
        script_hashes() == catalog["scripts"],
        "mastering/generation script hash changed",
    )
    require(
        catalog["approval_status"] == APPROVAL_STATUS
        and provenance["approval_status"] == APPROVAL_STATUS
        and all(
            cue["approval_status"]
            == (
                "pending_owner_review"
                if cue["id"] in PENDING_OWNER_REVIEW_CUES
                else "approved_by_owner"
            )
            for cue in provenance["cues"]
        ),
        "unexpected approval status",
    )
    require(
        provenance["toolchain"]["catalog_sha256"] == sha(catalog_path),
        "provenance catalog_sha256 mismatch",
    )
    require(
        provenance == build_provenance(contract, catalog, catalog_path),
        "provenance does not match catalog, contract, and usage evidence",
    )
    require(
        [entry["id"] for entry in catalog["cues"]]
        == [cue["id"] for cue in contract["cues"]],
        "catalog cue order/count mismatch",
    )
    with ThreadPoolExecutor(max_workers=4) as executor:
        jobs = [
            (
                cue["id"],
                executor.submit(m.validate_cue, cue, record, contract, directory),
            )
            for cue, record in zip(contract["cues"], catalog["cues"], strict=True)
        ]
        for cue_id, job in jobs:
            try:
                job.result()
            except ValueError as error:
                raise ValueError(f"{cue_id}: {error}") from error
    for record in catalog["cues"]:
        check_peak_limited(record, contract["delivery"])
    return catalog


def negative_controls(contract: Json, temp_dir: Path) -> None:
    cue = contract["cues"][0]
    delivery = contract["delivery"]
    path = temp_dir / "mutation.ogg"
    frames = m.SR // 2
    sine = [0.98 * math.sin(2 * math.pi * 1000 * i / m.SR) for i in range(frames)]

    def write_control(signal: array) -> None:
        m.ffmpeg(
            "-v",
            "error",
            "-y",
            "-f",
            "f32le",
            "-ar",
            str(m.SR),
            "-ac",
            str(m.CHANNELS),
            "-i",
            "-",
            "-c:a",
            "libopus",
            str(path),
            stdin=m.pcm_bytes(signal),
        )

    def expect_failure(check: Any, message: str) -> None:
        try:
            check()
        except ValueError as error:
            require(message in str(error), f"wrong mutation rejection: {error}")
        else:
            raise ValueError(f"negative control failed to reject: {message}")
        print(f"Rejected control: {message}")

    hot = array("f")
    for sample in sine:
        hot.extend((sample, sample))
    write_control(hot)
    expect_failure(lambda: m.validate_audio(path, cue, delivery), "true peak")
    write_control(array("f", [0.0]) * (frames * m.CHANNELS))
    expect_failure(lambda: m.validate_audio(path, cue, delivery), "silence")
    expect_failure(lambda: m.verify_hash(path, "0" * 64), "SHA-256 mismatch")
    inverse = array("f")
    for sample in sine:
        inverse.extend((0.2 * sample, -0.2 * sample))
    expect_failure(lambda: m.validate_mono(inverse, delivery), "phase cancellation")


def raw_takes(cue_id: str) -> list[str]:
    return sorted(p.name for p in (RAW / cue_id).glob("take-*") if p.is_dir())


def render_audition(contract: Json, catalog: Json) -> str:
    families = contract["families"]
    payload = {
        "storageKey": REVIEW_STORAGE_KEY,
        "families": families,
        "scenarios": contract["stress_scenarios"],
        "targetLufs": catalog["target_lufs"],
        "lufsTolerance": catalog["lufs_tolerance_db"],
        "maxTruePeak": catalog["max_true_peak_dbtp"],
        "summary": catalog["summary"],
        "cues": [
            {
                "id": entry["id"],
                "family": entry["family"],
                "label": entry["label"],
                "trigger": entry["trigger"],
                "text": entry["text"],
                "durationSeconds": entry["duration_seconds"],
                "promptInfluence": entry["prompt_influence"],
                "peakLimited": entry["peak_limited"],
                "selectedTake": entry["source"]["take"],
                "takes": raw_takes(entry["id"]),
                "source": {
                    key: entry["source"][key]
                    for key in (
                        "duration_seconds",
                        "integrated_lufs",
                        "true_peak_dbtp",
                        "mono_loss_db",
                        "bytes",
                    )
                },
                "derivatives": {
                    ext: {
                        key: info[key]
                        for key in (
                            "file",
                            "duration_seconds",
                            "integrated_lufs",
                            "true_peak_dbtp",
                            "mono_loss_db",
                            "bytes",
                        )
                    }
                    for ext, info in entry["derivatives"].items()
                },
            }
            for entry in catalog["cues"]
        ],
    }
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace(
        "</", "<\\/"
    )
    nav = "\n".join(
        f'          <a href="#{fid}">{html.escape(label)} '
        f"({sum(1 for c in catalog['cues'] if c['family'] == fid)})</a>"
        for fid, label in families.items()
    )
    css = AUDITION_CSS.read_text(encoding="utf-8")
    total = catalog["summary"]["total_cues"]
    return AUDITION_TEMPLATE.format(
        css=css,
        nav=nav,
        total=total,
        data=data,
        script=AUDITION_SCRIPT,
        port=AUDITION_PORT,
    )


def write_audition(contract: Json, catalog: Json) -> None:
    AUDITION_PATH.write_text(render_audition(contract, catalog), encoding="utf-8")


AUDITION_TEMPLATE = """<!doctype html>
<!-- Generated by scripts/assets/master-p6-sfx.py; do not edit by hand. -->
<!-- Serve: python3 -m http.server {port} --bind 127.0.0.1 -d assets-source/audio/p6-sfx -->
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#120e16" />
    <meta name="robots" content="noindex, nofollow" />
    <link rel="icon" href="data:," />
    <title>Phase 6 Arsenal SFX Audition · Table War XR</title>
    <style>
{css}
    </style>
  </head>
  <body>
    <header class="masthead">
      <div class="masthead-inner">
        <div class="masthead-brand">
          <p class="project">Table War XR</p>
          <span class="subtitle">Phase 6 Arsenal, Defenses &amp; Dark Magic SFX Audition</span>
        </div>
        <p class="review-status">Pending Owner Review · Private Audition</p>
      </div>
    </header>
    <main>
      <section class="summary-bar" aria-labelledby="title">
        <div class="summary-hero">
          <h1 id="title">Phase 6 Spatial SFX Audition</h1>
          <p class="intro-copy">
            Compare immutable ElevenLabs takes with their 48 kHz stereo Opus and MP3 masters
            (-16 LUFS target, strict -1.0 dBTP ceiling) for the Machine Gun, melee blades,
            Blunderbuss, Alchemical Grenade, fortifications, traps, Ballista, and Dark Magic
            before approving promotion into public/assets/audio/.
          </p>
        </div>
        <dl class="overview" aria-label="Catalog summary">
          <div><dt>SFX Cues</dt><dd id="cue-count">—</dd></div>
          <div><dt>LUFS / Peak Gate</dt><dd id="gate-summary">—</dd></div>
          <div><dt>Owner Review</dt><dd id="review-progress">0 / {total}</dd></div>
        </dl>
      </section>
      <div class="controls-bar">
        <nav aria-label="Cue families">
          <a href="#stress-mix">Stress Mix</a>
{nav}
        </nav>
        <div class="control-actions">
          <button type="button" id="copy-notes" class="btn-secondary">Copy Review Notes</button>
          <button type="button" id="stop-all" class="btn-danger">Stop All</button>
        </div>
      </div>
      <p id="playback-status" role="status" aria-live="polite" hidden></p>
      <section class="stress-panel" id="stress-mix" aria-labelledby="stress-title">
        <header class="section-header">
          <div>
            <h2 id="stress-title">Layered Combat Stress Mix</h2>
            <p>
              Web Audio layering of overlapping Phase 6 cues through a shared limiter to check
              transient headroom, frequency separation, and Quest 3 speaker clarity.
            </p>
          </div>
          <label class="mix-format">
            <span>Mix Codec</span>
            <select id="mix-codec" aria-label="Stress mix codec">
              <option value="ogg">Opus (.ogg)</option>
              <option value="mp3">MP3 (.mp3)</option>
            </select>
          </label>
        </header>
        <div class="stress-grid" id="stress-grid"></div>
      </section>
      <p id="catalog-status" role="status">Loading staged Phase 6 SFX catalog…</p>
      <div id="catalog"></div>
    </main>
    <script type="application/json" id="p6-catalog">{data}</script>
    <script type="module">
{script}
    </script>
  </body>
</html>
"""

AUDITION_SCRIPT = r"""
const data = JSON.parse(document.getElementById('p6-catalog').textContent);
const cuesById = new Map(data.cues.map((cue) => [cue.id, cue]));
const players = new Set();
const decoded = new Map();
const statusNode = document.getElementById('playback-status');
const mixCodec = document.getElementById('mix-codec');
let ctx = null;
let mixNodes = [];
let mixTimer = null;
let activeCard = null;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function announce(message) {
  statusNode.textContent = message;
  statusNode.hidden = !message;
}
function kib(bytes) {
  return `${Math.round(bytes / 1024)} KiB`;
}
function telemetry(clip, size) {
  const parts = [
    `${clip.duration_seconds.toFixed(2)} s`,
    `${clip.integrated_lufs.toFixed(1)} LUFS`,
    `${clip.true_peak_dbtp.toFixed(1)} dBTP`,
    `mono Δ ${clip.mono_loss_db.toFixed(2)} dB`,
  ];
  if (size) parts.push(kib(clip.bytes));
  return parts.join(' · ');
}
function loadStore() {
  try {
    return JSON.parse(localStorage.getItem(data.storageKey) || '{}');
  } catch {
    return {};
  }
}
const store = loadStore();
function saveStore() {
  try {
    localStorage.setItem(data.storageKey, JSON.stringify(store));
  } catch {
    // Storage can be unavailable in private browsing; review state stays in memory.
  }
}
function stopMix() {
  if (mixTimer !== null) clearTimeout(mixTimer);
  mixTimer = null;
  for (const node of mixNodes) {
    try {
      node.stop();
    } catch {
      // Already stopped.
    }
  }
  mixNodes = [];
  if (activeCard) {
    activeCard.classList.remove('is-playing');
    activeCard.querySelector('.stress-play').textContent = 'Play Scenario';
    activeCard = null;
  }
}
function stopAll() {
  stopMix();
  for (const player of players) {
    player.pause();
    if (player.readyState > 0) player.currentTime = 0;
  }
}
function attach(player, name) {
  players.add(player);
  player.controls = true;
  player.preload = 'none';
  player.setAttribute('aria-label', name);
  player.addEventListener('play', () => {
    announce('');
    stopMix();
    for (const other of players) if (other !== player) other.pause();
  });
  player.addEventListener('error', () => announce(`Could not play ${name}.`));
}
function canOpus() {
  return document.createElement('audio').canPlayType('audio/ogg; codecs="opus"') !== '';
}
async function buffer(url) {
  if (decoded.has(url)) return decoded.get(url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  const result = await ctx.decodeAudioData(await response.arrayBuffer());
  decoded.set(url, result);
  return result;
}
async function playScenario(scenario, card) {
  if (activeCard === card) {
    stopMix();
    announce(`Stopped "${scenario.title}".`);
    return;
  }
  stopAll();
  activeCard = card;
  card.classList.add('is-playing');
  const button = card.querySelector('.stress-play');
  button.textContent = 'Loading mix…';
  try {
    ctx ??= new AudioContext({ sampleRate: 48000 });
    if (ctx.state === 'suspended') await ctx.resume();
    const codec = mixCodec.value === 'mp3' ? 'mp3' : 'ogg';
    const buffers = new Map();
    await Promise.all(
      [...new Set(scenario.steps.map((step) => step.cueId))].map(async (id) => {
        const cue = cuesById.get(id);
        buffers.set(id, await buffer(`staging/${cue.derivatives[codec].file}?v=${encodeURIComponent(cue.selectedTake)}`));
      }),
    );
    if (activeCard !== card) return;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.5;
    limiter.knee.value = 4;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    const master = ctx.createGain();
    master.gain.value = 0.85;
    limiter.connect(master).connect(ctx.destination);
    const start = ctx.currentTime + 0.04;
    let end = 0;
    for (const step of scenario.steps) {
      const source = ctx.createBufferSource();
      source.buffer = buffers.get(step.cueId);
      const gain = ctx.createGain();
      gain.gain.value = step.gain;
      source.connect(gain).connect(limiter);
      source.start(start + step.offsetSec);
      end = Math.max(end, step.offsetSec + source.buffer.duration);
      mixNodes.push(source);
    }
    button.textContent = 'Stop Scenario';
    announce(`Playing "${scenario.title}" (${codec.toUpperCase()}).`);
    mixTimer = setTimeout(() => {
      if (activeCard === card) {
        stopMix();
        announce(`Finished "${scenario.title}".`);
      }
    }, Math.ceil((end + 0.2) * 1000));
  } catch (error) {
    stopMix();
    announce(`Stress mix playback error: ${error instanceof Error ? error.message : error}`);
  }
}
function renderStress() {
  if (!canOpus()) mixCodec.value = 'mp3';
  const grid = document.getElementById('stress-grid');
  for (const scenario of data.scenarios) {
    const card = el('article', undefined, 'stress-card');
    const body = el('div');
    const chips = el('div', undefined, 'stress-cues');
    for (const step of scenario.steps) {
      chips.append(el('span', `${step.cueId} @${step.offsetSec.toFixed(1)}s`, 'cue-chip'));
    }
    body.append(el('h3', scenario.title), el('p', scenario.description), chips);
    const play = el('button', 'Play Scenario', 'stress-play');
    play.type = 'button';
    play.addEventListener('click', () => void playScenario(scenario, card));
    card.append(body, play);
    grid.append(card);
  }
}
function sourcePane(cue) {
  const pane = el('div', undefined, 'sample original');
  const header = el('div', undefined, 'sample-header');
  header.append(el('p', 'Original ElevenLabs MP3', 'sample-title'));
  const info = el('p', telemetry(cue.source), 'telemetry');
  const player = el('audio');
  attach(player, `${cue.label}, original MP3`);
  const load = (take) => {
    player.pause();
    player.src = `raw/${cue.id}/${take}/response.mp3`;
    info.textContent =
      take === cue.selectedTake
        ? telemetry(cue.source)
        : `Unselected ${take} raw ElevenLabs MP3 (A/B comparison only)`;
  };
  if (cue.takes.length > 1) {
    const select = el('select');
    select.setAttribute('aria-label', `${cue.label}, take selector`);
    for (const take of cue.takes) {
      const option = el('option', take === cue.selectedTake ? `${take} (Selected)` : take);
      option.value = take;
      select.append(option);
    }
    select.value = cue.selectedTake;
    select.addEventListener('change', () => load(select.value));
    header.append(select);
  }
  load(cue.selectedTake);
  pane.append(header, info, player);
  return pane;
}
function masteredPane(cue) {
  const pane = el('div', undefined, 'sample mastered');
  const player = el('audio');
  attach(player, `${cue.label}, mastered derivative`);
  const select = el('select');
  select.setAttribute('aria-label', `${cue.label}, mastered format`);
  for (const [value, label, type] of [
    ['ogg', 'Opus (.ogg)', 'audio/ogg; codecs="opus"'],
    ['mp3', 'MP3 (.mp3)', 'audio/mpeg'],
  ]) {
    const option = el('option', label);
    option.value = value;
    option.disabled = player.canPlayType(type) === '';
    select.append(option);
  }
  const header = el('div', undefined, 'sample-header');
  header.append(el('p', 'Mastered (48 kHz Stereo)', 'sample-title'), select);
  const info = el('p', undefined, 'telemetry');
  const load = () => {
    const clip = cue.derivatives[select.value === 'mp3' ? 'mp3' : 'ogg'];
    player.pause();
    player.src = `staging/${clip.file}?v=${encodeURIComponent(cue.selectedTake)}`;
    info.textContent = telemetry(clip, true);
  };
  select.value = canOpus() ? 'ogg' : 'mp3';
  select.addEventListener('change', load);
  load();
  pane.append(header, info, player);
  return pane;
}
function updateProgress() {
  let approved = 0;
  let flagged = 0;
  for (const cue of data.cues) {
    const status = store[cue.id]?.status ?? 'pending';
    if (status === 'approved') approved += 1;
    if (status === 'flagged') flagged += 1;
  }
  document.getElementById('review-progress').textContent =
    `${approved} ok · ${flagged} flag / ${data.cues.length}`;
}
function reviewRow(cue, row) {
  const entry = store[cue.id] ?? { status: 'pending', note: '' };
  row.classList.toggle('is-approved', entry.status === 'approved');
  row.classList.toggle('is-flagged', entry.status === 'flagged');
  const wrap = el('div', undefined, 'review-row');
  const checks = el('div', undefined, 'review-checks');
  const approve = el('input');
  approve.type = 'checkbox';
  approve.checked = entry.status === 'approved';
  const flag = el('input');
  flag.type = 'checkbox';
  flag.checked = entry.status === 'flagged';
  const approveLabel = el('label', undefined, 'review-toggle approve');
  approveLabel.append(approve, 'Approve');
  const flagLabel = el('label', undefined, 'review-toggle flag');
  flagLabel.append(flag, 'Flag tweak');
  const note = el('input', undefined, 'review-note');
  note.type = 'text';
  note.placeholder = 'Optional review / tweak note…';
  note.value = entry.note;
  note.setAttribute('aria-label', `${cue.label} review note`);
  const sync = () => {
    const status = flag.checked ? 'flagged' : approve.checked ? 'approved' : 'pending';
    row.classList.toggle('is-approved', status === 'approved');
    row.classList.toggle('is-flagged', status === 'flagged');
    store[cue.id] = { status, note: note.value.trim() };
    saveStore();
    updateProgress();
  };
  approve.addEventListener('change', () => {
    if (approve.checked) flag.checked = false;
    sync();
  });
  flag.addEventListener('change', () => {
    if (flag.checked) approve.checked = false;
    sync();
  });
  note.addEventListener('input', sync);
  checks.append(approveLabel, flagLabel);
  wrap.append(checks, note);
  return wrap;
}
function renderCue(cue) {
  const row = el('article', undefined, 'cue');
  row.id = cue.id;
  const context = el('div', undefined, 'cue-context');
  const title = el('div', undefined, 'cue-title-row');
  title.append(el('h3', cue.label), el('span', cue.id, 'badge badge-id'));
  if (cue.selectedTake !== 'take-01') title.append(el('span', `Retry · ${cue.selectedTake}`, 'badge badge-updated'));
  if (cue.peakLimited) title.append(el('span', 'Peak-limited ≤ -1.0 dBTP', 'badge badge-peak'));
  context.append(
    title,
    el('p', cue.trigger, 'cue-trigger'),
    el('p', `"${cue.text}"`, 'cue-prompt'),
    el(
      'p',
      `Requested ${cue.durationSeconds.toFixed(1)} s · prompt influence ${cue.promptInfluence.toFixed(2)}`,
      'cue-params',
    ),
  );
  const comparison = el('div', undefined, 'comparison');
  comparison.append(sourcePane(cue), masteredPane(cue));
  const right = el('div', undefined, 'cue-right');
  right.append(comparison, reviewRow(cue, row));
  row.append(context, right);
  return row;
}
function renderCatalog() {
  const catalog = document.getElementById('catalog');
  for (const [id, label] of Object.entries(data.families)) {
    const cues = data.cues.filter((cue) => cue.family === id);
    const group = el('section', undefined, 'cue-section');
    group.id = id;
    const header = el('header', undefined, 'section-header');
    const titleWrap = el('div');
    titleWrap.append(el('h2', label), el('p', `${cues.length} cues`));
    header.append(titleWrap);
    group.append(header, ...cues.map(renderCue));
    catalog.append(group);
  }
}
function notesMarkdown() {
  const lines = ['# Table War XR · Phase 6 SFX Audition Review Notes', ''];
  for (const cue of data.cues) {
    const entry = store[cue.id] ?? { status: 'pending', note: '' };
    const mark = `[${entry.status.toUpperCase()}]`;
    lines.push(`- ${mark} \`${cue.id}\` (${cue.label}, ${cue.selectedTake})${entry.note ? ` — ${entry.note}` : ''}`);
  }
  return lines.join('\n');
}

document.getElementById('cue-count').textContent = String(data.summary.total_cues);
document.getElementById('gate-summary').textContent =
  `${data.summary.total_cues}/${data.summary.total_cues} ≤ ${data.maxTruePeak.toFixed(1)} dBTP · ${data.summary.peak_limited_cues} peak-ltd`;
renderStress();
renderCatalog();
updateProgress();
document.getElementById('catalog-status').hidden = true;
document.getElementById('stop-all').addEventListener('click', () => {
  stopAll();
  announce('All audio playback stopped.');
});
document.getElementById('copy-notes').addEventListener('click', async () => {
  const markdown = notesMarkdown();
  try {
    await navigator.clipboard.writeText(markdown);
    announce('Copied Phase 6 SFX review notes to clipboard.');
  } catch {
    window.prompt('Copy Phase 6 SFX review notes:', markdown);
  }
});
""".strip("\n")


def report(catalog: Json) -> None:
    for entry in catalog["cues"]:
        ogg, mp3 = entry["derivatives"]["ogg"], entry["derivatives"]["mp3"]
        print(
            f"  {entry['id']:<28} {entry['source']['take']}  "
            f"ogg {ogg['integrated_lufs']:6.1f} LUFS {ogg['true_peak_dbtp']:5.1f} dBTP  "
            f"mp3 {mp3['integrated_lufs']:6.1f} LUFS {mp3['true_peak_dbtp']:5.1f} dBTP"
            f"{'  peak-limited' if entry['peak_limited'] else ''}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--meter", action="store_true", help="Print the credit meter.")
    parser.add_argument(
        "--generate", nargs="*", metavar="CUE", help="Generate first takes (all if empty)."
    )
    parser.add_argument("--retry", metavar="CUE", help="Generate one documented retry.")
    parser.add_argument("--reason", help="Reviewed reason for --retry.")
    parser.add_argument("--build", action="store_true", help="Master all raw cues.")
    parser.add_argument("--verify", action="store_true", help="Verify staged output.")
    parser.add_argument(
        "--reproduce", action="store_true", help="Rebuild in temp and compare hashes."
    )
    parser.add_argument("--directory", type=Path, default=STAGING)
    args = parser.parse_args()
    if bool(args.retry) != bool(args.reason):
        parser.error("--retry and --reason must be used together")
    if not (
        args.meter
        or args.generate is not None
        or args.retry
        or args.build
        or args.verify
        or args.reproduce
    ):
        parser.error("specify an action")

    contract = load_contract()
    if args.meter:
        print(json.dumps(g.read_meter(g.get_api_key()), indent=2))
    if args.generate is not None:
        ids = [cue["id"] for cue in contract["cues"]]
        selected = args.generate or ids
        unknown = set(selected) - set(ids)
        require(not unknown, f"unknown cue IDs: {sorted(unknown)}")
        generate(contract, selected, None)
    if args.retry:
        generate(contract, [args.retry], args.reason)
    if not (args.build or args.verify or args.reproduce):
        return

    checked_inventory(contract)
    directory = args.directory.resolve()
    with tempfile.TemporaryDirectory(prefix="table-war-p6-sfx-") as scratch:
        temp = Path(scratch)
        if args.build:
            master_all(contract, temp / "stage")
            directory.mkdir(parents=True, exist_ok=True)
            shutil.copytree(temp / "stage", directory, dirs_exist_ok=True)
            if directory == STAGING:
                write_audition(contract, read_json(directory / "catalog.json"))
        if args.reproduce:
            rebuilt, _ = master_all(contract, temp / "repro")
            existing = read_json(directory / "catalog.json")
            for a, b in zip(existing["cues"], rebuilt["cues"], strict=True):
                require(
                    a["master"]["sha256"] == b["master"]["sha256"],
                    f"{a['id']}: master hash not reproducible",
                )
                require(
                    a["derivatives"]["ogg"]["sha256"] == b["derivatives"]["ogg"]["sha256"],
                    f"{a['id']}: Opus hash not reproducible",
                )
            print(
                f"Reproduced identical FLAC and Opus hashes across {len(rebuilt['cues'])} cues."
            )
        if args.verify:
            catalog = validate_all(contract, directory)
            if directory == STAGING:
                require(
                    AUDITION_PATH.is_file()
                    and AUDITION_PATH.read_text(encoding="utf-8")
                    == render_audition(contract, catalog),
                    "audition.html is stale; rerun --build",
                )
            negative_controls(contract, temp)
            report(catalog)
            summary = catalog["summary"]
            print(
                f"Verified {len(list(RAW.glob('*/take-*/receipt.json')))} raw takes, "
                f"{summary['total_cues']} lossless masters, and {summary['total_cues'] * 2} "
                f"Opus+MP3 derivatives ({summary['target_lufs_cues']} at "
                f"{catalog['target_lufs']}±{catalog['lufs_tolerance_db']} LUFS, "
                f"{summary['peak_limited_cues']} peak-limited, max true peak "
                f"{summary['max_true_peak_dbtp_measured']} dBTP ≤ {catalog['max_true_peak_dbtp']})."
            )


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
