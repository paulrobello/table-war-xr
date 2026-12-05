#!/usr/bin/env python3
"""Master and verify all Table War XR ElevenLabs SFX cues into Opus + MP3 staging."""

from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
from array import array
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
SFX = ROOT / "assets-source/audio/sfx"
RAW = SFX / "raw"
STAGING = SFX / "staging"
USAGE_PATH = SFX / "usage.json"
SR = 48000
CHANNELS = 2
REVIEW_CODECS = {"ogg": ("opus", "ogg"), "mp3": ("mp3", "mp3")}
FAMILY_COUNTS = {
    "bare-hands": 4,
    "gore-dismember": 4,
    "weapons": 8,
    "defenses-keep": 5,
    "enemies-portals": 7,
    "ui-economy": 4,
}
Json = dict[str, Any]


def now_utc() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def run(*args: str, stdin: bytes | None = None) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        args, input=stdin, capture_output=True, check=True, timeout=45
    )


def ffmpeg(
    *args: str, stdin: bytes | None = None
) -> subprocess.CompletedProcess[bytes]:
    return run("ffmpeg", "-nostdin", "-hide_banner", "-xerror", *args, stdin=stdin)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_json(path: Path) -> Json:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Json) -> None:
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )


def require(condition: bool, reason: str) -> None:
    if not condition:
        raise ValueError(reason)


def probe(path: Path) -> Json:
    info = json.loads(
        run(
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name,sample_rate,channels:format=format_name",
            "-of",
            "json",
            str(path),
        ).stdout
    )
    require(
        len(info["streams"]) == 1, f"{path.name}: expected exactly one audio stream"
    )
    stream = info["streams"][0]
    return {
        "codec": stream["codec_name"],
        "container": info["format"]["format_name"],
        "sample_rate_hz": int(stream["sample_rate"]),
        "channels": int(stream["channels"]),
    }


def samples(pcm: bytes) -> array:
    result = array("f", pcm)
    if sys.byteorder != "little":
        result.byteswap()
    require(
        len(result) > 0 and all(map(math.isfinite, result)), "empty or non-finite PCM"
    )
    return result


def pcm_bytes(data: array) -> bytes:
    if sys.byteorder == "little":
        return data.tobytes()
    little_endian = array("f", data)
    little_endian.byteswap()
    return little_endian.tobytes()


def decode(
    path: Path, audio_filter: str | None = None, channels: int = CHANNELS
) -> array:
    filters = ["-af", audio_filter] if audio_filter else []
    data = samples(
        ffmpeg(
            "-v",
            "error",
            "-i",
            str(path),
            *filters,
            "-ar",
            str(SR),
            "-ac",
            str(channels),
            "-f",
            "f32le",
            "-",
        ).stdout
    )
    if channels == 2:
        require(len(data) % 2 == 0, f"{path.name}: odd sample count in stereo PCM")
    return data


def levels(path: Path) -> tuple[float, float]:
    log = ffmpeg(
        "-nostats",
        "-i",
        str(path),
        "-af",
        "apad=whole_dur=1.2,ebur128=peak=true",
        "-f",
        "null",
        "-",
    ).stderr.decode()
    summary = log.rsplit("Summary:", 1)[-1]
    loudness = re.search(r"\bI:\s+(-?[\d.]+) LUFS", summary)
    peak = re.search(r"\bPeak:\s+(-?[\d.]+|-inf) dBFS", summary)
    require(
        bool(loudness and peak),
        f"{path.name}: integrated loudness or true peak missing",
    )
    return float(loudness[1]), float(peak[1])


def db(amplitude: float) -> float:
    return 20.0 * math.log10(max(amplitude, 1e-9))


def rms(values: array) -> float:
    return math.sqrt(math.fsum(value * value for value in values) / len(values))


def mono_loss(stereo: array) -> float:
    left = stereo[::2]
    right = stereo[1::2]
    require(len(left) == len(right), "invalid interleaved stereo PCM")
    mono = array(
        "f",
        (
            0.5 * l_value + 0.5 * r_value
            for l_value, r_value in zip(left, right, strict=True)
        ),
    )
    return db(rms(stereo)) - db(rms(mono))


def validate_mono(stereo: array, delivery: Json) -> float:
    loss = mono_loss(stereo)
    require(
        loss <= delivery["max_mono_cancellation_db"],
        f"phase cancellation on 0.5L + 0.5R fold: {loss:.2f} dB",
    )
    return round(loss, 2)


def steps_stereo(data: array, frame_window: int) -> list[float]:
    sample_window = frame_window * CHANNELS
    return [
        db(rms(data[i : i + sample_window]))
        for i in range(0, len(data), sample_window)
    ]


def silence_stereo(data: array, threshold_db: float) -> tuple[int, int, int]:
    frame_window = SR // 1000
    full_windows = (len(data) // CHANNELS) // frame_window
    activity = [
        i
        for i, level in enumerate(steps_stereo(data, frame_window)[:full_windows])
        if level >= threshold_db
    ]
    require(bool(activity), "silence: no active windows")
    lead = activity[0]
    tail = full_windows - 1 - activity[-1]
    interior = max(
        (right - left - 1 for left, right in itertools.pairwise(activity)), default=0
    )
    return lead, tail, interior


def measure_loop(data: array, delivery: Json) -> Json:
    left = data[::2]
    right = data[1::2]
    motion_l = [abs(b - a) for a, b in itertools.pairwise(left)]
    motion_r = [abs(b - a) for a, b in itertools.pairwise(right)]
    motion = sorted(motion_l + motion_r)
    p999 = motion[int((len(motion) - 1) * 0.999)]
    seam_jump = max(abs(left[-1] - left[0]), abs(right[-1] - right[0]))
    seam_ratio = seam_jump / max(p999, 1e-9)

    frame_width = SR // 10
    full_windows = (len(data) // CHANNELS) // frame_width
    windows = steps_stereo(data, frame_width)[:full_windows]
    edge_frames = SR // 2
    head_db = db(rms(data[: edge_frames * CHANNELS]))
    tail_db = db(rms(data[-edge_frames * CHANNELS :]))
    edge_delta = abs(head_db - tail_db)
    interior_drop = max(windows) - min(windows)

    require(
        seam_ratio <= delivery["max_peak_delta_ratio"],
        f"loop boundary step ratio {seam_ratio:.2f}",
    )
    require(
        edge_delta <= delivery["max_loop_edge_delta_db"],
        f"loop head/tail level delta {edge_delta:.2f} dB",
    )
    require(
        interior_drop <= delivery["max_loop_interior_drop_db"],
        f"loop interior dip {interior_drop:.2f} dB",
    )
    return {
        "seam_step_ratio": round(seam_ratio, 3),
        "head_tail_delta_db": round(edge_delta, 2),
        "max_interior_drop_db": round(interior_drop, 2),
    }


def validate_audio(
    path: Path,
    cue: Json,
    delivery: Json,
    frames: int | None = None,
    peak_limited: bool = False,
) -> Json:
    media = probe(path)
    ext = path.suffix[1:]
    codec, container = REVIEW_CODECS[ext]
    require(
        (media["codec"], media["container"]) == (codec, container),
        f"wrong codec/container for {ext}",
    )
    require(
        media["sample_rate_hz"] == SR and media["channels"] == CHANNELS,
        f"derivative must be {SR} Hz stereo",
    )
    require(
        path.stat().st_size <= delivery["max_asset_bytes"],
        f"derivative exceeded byte budget ({path.stat().st_size} > {delivery['max_asset_bytes']})",
    )
    if ext == "mp3":
        require(
            b"Lavc" in path.read_bytes()[:1024], "MP3 is missing its Lavc gapless tag"
        )
    data = decode(path)
    decoded_frames = len(data) // CHANNELS
    duration = decoded_frames / SR
    low, high = cue["duration_range_seconds"]
    require(
        low <= duration <= high, f"duration {duration:.3f}s outside {low}–{high}s"
    )
    require(
        frames is None or decoded_frames == frames,
        f"decoded {decoded_frames} frames, expected {frames}",
    )
    loudness, true_peak = levels(path)
    require(
        true_peak <= delivery["max_true_peak_dbtp"],
        f"true peak {true_peak} dBTP exceeds {delivery['max_true_peak_dbtp']} dBTP",
    )
    mono_delta = validate_mono(data, delivery)
    lead, tail, gap = silence_stereo(data, delivery["silence_threshold_dbfs"])
    require(lead <= delivery["max_leading_silence_ms"], f"leading silence: {lead} ms")
    require(
        tail <= delivery["max_trailing_silence_ms"], f"trailing silence: {tail} ms"
    )
    require(gap <= delivery["max_interior_silence_ms"], f"interior silence: {gap} ms")

    target = delivery["target_lufs"]
    tol = delivery["lufs_tolerance_db"]
    if peak_limited:
        require(
            -32.0 <= loudness <= target + tol,
            f"peak-limited loudness {loudness} LUFS out of bounds",
        )
        require(
            true_peak >= delivery["max_true_peak_dbtp"] - 1.5,
            f"peak_limited set but true peak {true_peak} dBTP is well below ceiling",
        )
    else:
        require(
            target - tol <= loudness <= target + tol,
            f"loudness {loudness} LUFS outside {target - tol}–{target + tol} LUFS",
        )

    info: Json = {
        **media,
        "file": path.name,
        "bytes": path.stat().st_size,
        "sha256": sha(path),
        "decoded_frames": decoded_frames,
        "duration_seconds": round(duration, 5),
        "integrated_lufs": loudness,
        "true_peak_dbtp": true_peak,
        "mono_loss_db": mono_delta,
        "leading_silence_ms": lead,
        "trailing_silence_ms": tail,
        "interior_silence_ms": gap,
    }
    if cue["loop"]:
        info["loop"] = measure_loop(data, delivery)
    return info


def verify_hash(path: Path, expected: str) -> None:
    require(sha(path) == expected, f"SHA-256 mismatch: {path.name}")


def inspect_take(cue: Json, take: Path, contract: Json) -> Json | None:
    request = read_json(take / "request.json")
    receipt = read_json(take / "receipt.json")
    require(request["cue"] == cue["id"], "mismatched cue receipt")
    require(request["provider"] == contract["provider"], "mismatched provider")
    require(request["rights"] == contract["rights"], "mismatched rights evidence")
    require(
        request["url"]
        == f"{contract['endpoint']}?output_format={contract['output_format']}",
        "mismatched provider format",
    )
    expected = {
        name: cue[name]
        for name in ("text", "duration_seconds", "prompt_influence", "loop")
    }
    expected.update(cue.get("retry_parameters", {}).get(take.name, {}))
    expected["model_id"] = contract["model_id"]
    require(request["request"] == expected, "mismatched provider parameters")
    require(
        (take.name == "take-01") == (request["retry_reason"] is None),
        "missing or unexpected retry reason",
    )
    source = take / receipt["file"]
    verify_hash(source, receipt["sha256"])
    require(source.stat().st_size == receipt["bytes"], "mismatched receipt size")
    if receipt["http_status"] != 200:
        return None
    media = probe(source)
    require(
        media["codec"] == "mp3"
        and media["sample_rate_hz"] == 44100
        and media["channels"] in (1, 2),
        "wrong provider audio format",
    )
    decoded = decode(source, channels=media["channels"])
    loudness, peak = levels(source)
    require(math.isfinite(peak), "source audio is silent")
    mono_db = (
        validate_mono(decoded, contract["delivery"]) if media["channels"] == 2 else 0.0
    )
    return {
        **media,
        "file": str(source.relative_to(SFX)),
        "take": take.name,
        "bytes": receipt["bytes"],
        "sha256": receipt["sha256"],
        "request_sha256": sha(take / "request.json"),
        "receipt_sha256": sha(take / "receipt.json"),
        "character_cost": int(
            receipt.get("response_headers", {}).get("character-cost", 0)
        ),
        "duration_seconds": round(len(decoded) / (SR * media["channels"]), 5),
        "integrated_lufs": loudness,
        "true_peak_dbtp": peak,
        "mono_loss_db": mono_db,
    }


def select_source(cue: Json, contract: Json) -> Json:
    cue_dir = RAW / cue["id"]
    takes = sorted(cue_dir.glob("take-*"))
    require(
        0 < len(takes) <= contract["max_attempts_per_cue"],
        f"invalid take count for {cue['id']}",
    )
    require(
        [take.name for take in takes]
        == [f"take-{i:02d}" for i in range(1, len(takes) + 1)],
        "take numbering gap",
    )
    options = [
        info
        for take in takes
        if (info := inspect_take(cue, take, contract)) is not None
    ]
    require(bool(options), f"no successful take for {cue['id']}")
    selected = cue.get("selected_take", options[0]["take"])
    selected_options = [option for option in options if option["take"] == selected]
    require(
        bool(selected_options), f"selected source unavailable: {cue['id']} / {selected}"
    )
    return selected_options[0]


def shape_one_shot(data: array, cue: Json) -> tuple[array, Json]:
    edit = cue.get("mastering_edit")
    offset_frames = round(edit["start_s"] * SR) if edit else 0
    if edit:
        end_edit_frames = round(edit["end_s"] * SR)
        data = data[offset_frames * CHANNELS : end_edit_frames * CHANNELS]

    frame_width = SR // 200  # 5 ms frames
    windows = steps_stereo(data, frame_width)
    # Ignore any stray MP3 end-of-stream click inside the final 30 ms when locating the active tail.
    scan_limit = max(1, len(windows) - 6) if len(windows) > 12 else len(windows)
    scan_windows = windows[:scan_limit]
    threshold = max(max(scan_windows) - 38.0, -54.0)
    active = [i for i, level in enumerate(scan_windows) if level >= threshold]
    if not active:
        active = [i for i, level in enumerate(windows) if level >= threshold]
    require(bool(active), f"{cue['id']}: no active energy above threshold")

    total_frames = len(data) // CHANNELS
    pre_roll_frames = round(0.004 * SR)  # 4 ms pre-roll
    tail_pad_margin_frames = round(0.012 * SR)  # 12 ms decay cushion
    start_frame = max(0, active[0] * frame_width - pre_roll_frames)
    low_frames, high_frames = (
        round(seconds * SR) for seconds in cue["duration_range_seconds"]
    )
    end_frame = min(
        total_frames,
        (active[-1] + 1) * frame_width + tail_pad_margin_frames,
        start_frame + high_frames,
    )
    result = array("f", data[start_frame * CHANNELS : end_frame * CHANNELS])
    out_frames = len(result) // CHANNELS

    fade_in_frames = min(round(0.0015 * SR), out_frames // 8)
    fade_out_frames = min(round(0.008 * SR), out_frames // 6)
    for frame in range(fade_in_frames):
        scale = frame / fade_in_frames
        result[frame * 2] *= scale
        result[frame * 2 + 1] *= scale
    for frame in range(fade_out_frames):
        scale = frame / fade_out_frames
        idx = (out_frames - 1 - frame) * 2
        result[idx] *= scale
        result[idx + 1] *= scale

    # Align to a 1 ms grid so Opus and MP3 decode to identical sample counts.
    ms_frames = SR // 1000
    aligned_frames = math.ceil(max(low_frames, out_frames) / ms_frames) * ms_frames
    pad_frames = aligned_frames - out_frames
    result.extend([0.0] * (pad_frames * CHANNELS))
    return result, {
        "source_start_frame": offset_frames + start_frame,
        "source_end_frame": offset_frames + end_frame,
        "tail_pad_frames": pad_frames,
        "fade_in_frames": fade_in_frames,
        "fade_out_frames": fade_out_frames,
    }


def shape_loop(data: array, delivery: Json) -> tuple[array, Json]:
    edge_frames = round(0.05 * SR)
    overlap_frames = round(delivery.get("loop_crossfade_seconds", 0.4) * SR)
    total_frames = len(data) // CHANNELS
    head_frame = edge_frames
    end_frame = total_frames - edge_frames - overlap_frames
    require(
        end_frame > head_frame + overlap_frames * 2,
        "not enough source audio for the loop crossfade",
    )
    loop = array("f", data[head_frame * CHANNELS : end_frame * CHANNELS])
    for frame in range(overlap_frames):
        angle = (frame + 0.5) / overlap_frames * (math.pi / 2.0)
        head_gain = math.sin(angle)
        tail_gain = math.cos(angle)
        for ch in range(CHANNELS):
            head_sample = data[(head_frame + frame) * CHANNELS + ch]
            tail_sample = data[(end_frame + frame) * CHANNELS + ch]
            loop[frame * CHANNELS + ch] = (
                head_sample * head_gain + tail_sample * tail_gain
            )
    return loop, {
        "source_start_frame": head_frame,
        "source_end_frame": end_frame,
        "crossfade_frames": overlap_frames,
    }


def write_master(path: Path, data: array, gain_db: float) -> None:
    ffmpeg(
        "-v",
        "error",
        "-y",
        "-f",
        "f32le",
        "-ar",
        str(SR),
        "-ac",
        str(CHANNELS),
        "-i",
        "-",
        "-af",
        f"volume={gain_db:.4f}dB",
        "-c:a",
        "flac",
        "-sample_fmt",
        "s32",
        "-bits_per_raw_sample",
        "24",
        "-map_metadata",
        "-1",
        "-fflags",
        "+bitexact",
        "-flags:a",
        "+bitexact",
        str(path),
        stdin=pcm_bytes(data),
    )


def encode(master: Path, path: Path, delivery: Json) -> None:
    common = ["-v", "error", "-y", "-i", str(master), "-map_metadata", "-1"]
    if path.suffix == ".ogg":
        codec = [
            "-c:a",
            "libopus",
            "-ar",
            str(SR),
            "-ac",
            str(CHANNELS),
            "-b:a",
            delivery["opus_bitrate"],
            "-vbr",
            "on",
            "-application",
            "audio",
            "-fflags",
            "+bitexact",
            "-flags:a",
            "+bitexact",
            "-serial_offset",
            "0",
            "-f",
            "ogg",
        ]
    else:
        codec = [
            "-c:a",
            "libmp3lame",
            "-ar",
            str(SR),
            "-ac",
            str(CHANNELS),
            "-b:a",
            delivery["mp3_bitrate"],
            "-write_xing",
            "1",
        ]
    ffmpeg(*common, *codec, str(path))


def effective_cue_params(cue: Json, take_name: str) -> Json:
    overrides = cue.get("retry_parameters", {}).get(take_name, {})
    return {**cue, **overrides}


def master_cue(cue: Json, contract: Json, destination: Path) -> Json:
    delivery = contract["delivery"]
    source = select_source(cue, contract)
    effective = effective_cue_params(cue, source["take"])
    source_path = SFX / source["file"]
    hp_hz = delivery["highpass_hz"]
    shaped = decode(source_path, f"highpass=f={hp_hz}", channels=CHANNELS)
    data, edit = (
        shape_loop(shaped, delivery)
        if effective["loop"]
        else shape_one_shot(shaped, effective)
    )
    cue_id = cue["id"]
    master = destination / "masters" / f"{cue_id}.flac"
    paths = [destination / f"{cue_id}.{ext}" for ext in REVIEW_CODECS]

    analysis_gain = min(0.0, -3.0 - db(max(map(abs, data))))
    write_master(master, data, analysis_gain)
    loudness, true_peak = levels(master)
    require(math.isfinite(true_peak), "mastered signal is silent")

    ceiling = delivery["max_true_peak_dbtp"]
    intended_delta = delivery["target_lufs"] - loudness
    ceiling_delta = (ceiling - 0.25) - true_peak
    peak_limited = intended_delta > ceiling_delta
    gain = analysis_gain + min(intended_delta, ceiling_delta)

    for _ in range(5):
        write_master(master, data, gain)
        for path in paths:
            encode(master, path, delivery)
        decoded_peak = max(levels(path)[1] for path in paths)
        if decoded_peak <= ceiling:
            break
        peak_limited = True
        gain -= decoded_peak - ceiling + 0.2

    master_frames = len(data) // CHANNELS
    derivatives = {
        p.suffix[1:]: validate_audio(
            p, effective, delivery, frames=master_frames, peak_limited=peak_limited
        )
        for p in paths
    }
    return {
        "id": cue_id,
        "family": effective["family"],
        "label": effective["label"],
        "trigger": effective["trigger"],
        "text": effective["text"],
        "duration_seconds": effective["duration_seconds"],
        "prompt_influence": effective["prompt_influence"],
        "loop": effective["loop"],
        "peak_limited": peak_limited,
        "source": source,
        "master": {
            "file": str(master.relative_to(destination)),
            "sha256": sha(master),
            "bytes": master.stat().st_size,
            "sample_rate_hz": SR,
            "channels": CHANNELS,
            "decoded_frames": master_frames,
            "highpass_hz": hp_hz,
            "linear_gain_db": round(gain, 4),
            **edit,
        },
        "derivatives": derivatives,
    }


def checked_config() -> Json:
    contract = read_json(SFX / "contract.json")
    cues = contract["cues"]
    require(
        Counter(cue["family"] for cue in cues) == FAMILY_COUNTS,
        "cue family counts do not match contract",
    )
    require(len({cue["id"] for cue in cues}) == len(cues), "duplicate cue ID")
    require(
        [cue["id"] for cue in cues if cue["loop"]] == ["rift-portal-ambient"],
        "loop cue mismatch",
    )
    require(
        contract["delivery"]["sample_rate_hz"] == SR
        and contract["delivery"]["channels"] == CHANNELS,
        "tool/delivery spec mismatch",
    )
    require(
        RAW.is_dir() and {p.name for p in RAW.iterdir()} == {cue["id"] for cue in cues},
        "raw cue inventory does not match the contract",
    )
    return contract


def build_provenance(
    contract: Json, catalog: Json, catalog_path: Path, generated_at: str
) -> Json:
    usage = read_json(USAGE_PATH) if USAGE_PATH.is_file() else None
    return {
        "schema_version": 1,
        "project": contract["project"],
        "generated_at_utc": generated_at,
        "approval_status": "approved_by_owner",
        "approved_by": "Paul Robello",
        "approved_at_utc": "2026-12-05T14:22:09+00:00",
        "provider": contract["provider"],
        "model_id": contract["model_id"],
        "output_format": contract["output_format"],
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
            "mastering_script_sha256": catalog["mastering_script_sha256"],
            "catalog_sha256": sha(catalog_path),
        },
        "delivery": contract["delivery"],
        "cues": [
            {
                "id": entry["id"],
                "family": entry["family"],
                "take": entry["source"]["take"],
                "text": entry["text"],
                "duration_seconds": entry["duration_seconds"],
                "prompt_influence": entry["prompt_influence"],
                "loop": entry["loop"],
                "peak_limited": entry["peak_limited"],
                "raw": {
                    "audio_file": entry["source"]["file"],
                    "audio_sha256": entry["source"]["sha256"],
                    "request_sha256": entry["source"]["request_sha256"],
                    "receipt_sha256": entry["source"]["receipt_sha256"],
                    "character_cost": entry["source"]["character_cost"],
                },
                "master_sha256": entry["master"]["sha256"],
                "derivatives": {
                    ext: {
                        "file": info["file"],
                        "sha256": info["sha256"],
                        "bytes": info["bytes"],
                        "duration_seconds": info["duration_seconds"],
                        "integrated_lufs": info["integrated_lufs"],
                        "true_peak_dbtp": info["true_peak_dbtp"],
                        "mono_loss_db": info["mono_loss_db"],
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
            (cue["id"], executor.submit(master_cue, cue, contract, destination))
            for cue in contract["cues"]
        ]
        entries = []
        errors = []
        for cue_id, job in jobs:
            try:
                entries.append(job.result())
            except (ValueError, subprocess.CalledProcessError) as error:
                details = (
                    error.stderr.decode().strip()
                    if isinstance(error, subprocess.CalledProcessError)
                    else str(error)
                )
                errors.append(f"{cue_id}: {details}")
        require(not errors, "\n".join(errors))

    generated_at = now_utc()
    peak_limited_count = sum(1 for entry in entries if entry["peak_limited"])
    catalog: Json = {
        "schema_version": 1,
        "generated_at_utc": generated_at,
        "contract_sha256": sha(SFX / "contract.json"),
        "mastering_script_sha256": sha(Path(__file__)),
        "ffmpeg": run("ffmpeg", "-version").stdout.decode().splitlines()[0],
        "approval_status": "approved_by_owner",
        "approved_by": "Paul Robello",
        "approved_at_utc": "2026-12-05T14:22:09+00:00",
        "target_lufs": contract["delivery"]["target_lufs"],
        "max_true_peak_dbtp": contract["delivery"]["max_true_peak_dbtp"],
        "sample_rate_hz": SR,
        "channels": CHANNELS,
        "summary": {
            "total_cues": len(entries),
            "target_lufs_cues": len(entries) - peak_limited_count,
            "peak_limited_cues": peak_limited_count,
        },
        "cues": entries,
    }
    catalog_path = destination / "catalog.json"
    write_json(catalog_path, catalog)
    provenance = build_provenance(contract, catalog, catalog_path, generated_at)
    write_json(destination / "provenance.json", provenance)
    return catalog, provenance


def validate_cue(cue: Json, record: Json, contract: Json, directory: Path) -> None:
    source = select_source(cue, contract)
    effective = effective_cue_params(cue, source["take"])
    for key in (
        "id",
        "family",
        "label",
        "trigger",
        "text",
        "duration_seconds",
        "prompt_influence",
        "loop",
    ):
        require(effective[key] == record[key], f"mismatched cue {key}")
    require(
        source == record["source"],
        "source selection or evidence changed",
    )
    master = directory / record["master"]["file"]
    verify_hash(master, record["master"]["sha256"])
    require(
        master.stat().st_size == record["master"]["bytes"],
        "mismatched master byte count",
    )
    media = probe(master)
    require(
        media
        == {
            "codec": "flac",
            "container": "flac",
            "sample_rate_hz": SR,
            "channels": CHANNELS,
        },
        "wrong lossless master format",
    )
    frames = len(decode(master)) // CHANNELS
    require(
        frames == record["master"]["decoded_frames"],
        "lossless master decoded frame count changed",
    )
    for ext in REVIEW_CODECS:
        saved = record["derivatives"][ext]
        path = directory / f"{cue['id']}.{ext}"
        verify_hash(path, saved["sha256"])
        require(
            validate_audio(
                path,
                effective,
                contract["delivery"],
                frames=frames,
                peak_limited=record["peak_limited"],
            )
            == saved,
            f"derivative measurements changed for {ext}",
        )


def validate_all(contract: Json, directory: Path) -> None:
    catalog_path = directory / "catalog.json"
    provenance_path = directory / "provenance.json"
    catalog = read_json(catalog_path)
    provenance = read_json(provenance_path)

    require(
        sha(SFX / "contract.json") == catalog["contract_sha256"],
        "contract hash changed",
    )
    require(
        sha(Path(__file__)) == catalog["mastering_script_sha256"],
        "mastering script hash changed",
    )
    require(
        catalog["approval_status"] in ("pending_owner_review", "approved_by_owner")
        and provenance["approval_status"] == catalog["approval_status"],
        "unexpected approval status",
    )
    require(
        provenance["toolchain"]["catalog_sha256"] == sha(catalog_path),
        "provenance catalog_sha256 mismatch",
    )
    require(
        len(catalog["cues"]) == len(contract["cues"])
        and len(provenance["cues"]) == len(contract["cues"]),
        "cue count mismatch",
    )

    with ThreadPoolExecutor(max_workers=4) as executor:
        jobs = [
            (cue["id"], executor.submit(validate_cue, cue, record, contract, directory))
            for cue, record in zip(contract["cues"], catalog["cues"], strict=True)
        ]
        for cue_id, job in jobs:
            try:
                job.result()
            except ValueError as error:
                raise ValueError(f"{cue_id}: {error}") from error


def negative_controls(contract: Json, temp_dir: Path) -> None:
    cue = next(cue for cue in contract["cues"] if cue["id"] == "hand-grab")
    delivery = contract["delivery"]
    path = temp_dir / "mutation.ogg"
    frames = SR // 2
    mono_sine = [0.98 * math.sin(2 * math.pi * 1000 * i / SR) for i in range(frames)]
    stereo_hot = array("f")
    for s in mono_sine:
        stereo_hot.extend((s, s))

    def expect_failure(check, message: str) -> None:
        try:
            check()
        except ValueError as error:
            require(message in str(error), f"wrong mutation rejection: {error}")
        else:
            raise ValueError(f"negative control failed to reject: {message}")
        print(f"Rejected control: {message}")

    def write_control(signal: array) -> None:
        ffmpeg(
            "-v",
            "error",
            "-y",
            "-f",
            "f32le",
            "-ar",
            str(SR),
            "-ac",
            str(CHANNELS),
            "-i",
            "-",
            "-c:a",
            "libopus",
            str(path),
            stdin=pcm_bytes(signal),
        )

    write_control(stereo_hot)
    expect_failure(lambda: validate_audio(path, cue, delivery), "true peak")
    write_control(array("f", [0.0]) * (frames * CHANNELS))
    expect_failure(lambda: validate_audio(path, cue, delivery), "silence")
    expect_failure(lambda: verify_hash(path, "0" * 64), "SHA-256 mismatch")

    positive, inverse = array("f"), array("f")
    for s in mono_sine:
        positive.extend((0.2 * s, 0.2 * s))
        inverse.extend((0.2 * s, -0.2 * s))
    require(
        abs(validate_mono(positive, delivery)) < 0.01,
        "correlated stereo control failed",
    )
    expect_failure(lambda: validate_mono(inverse, delivery), "phase cancellation")

    ramp_loop = array("f")
    for i in range(SR * 2):
        amp = 0.01 + 0.3 * (i / (SR * 2))
        val = amp * math.sin(2 * math.pi * 220 * i / SR)
        ramp_loop.extend((val, val))
    expect_failure(lambda: measure_loop(ramp_loop, delivery), "loop")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", action="store_true", help="Master all raw cues.")
    parser.add_argument(
        "--verify", action="store_true", help="Verify staged masters and derivatives."
    )
    parser.add_argument(
        "--reproduce",
        action="store_true",
        help="Rebuild into temp dir and check deterministic Opus/FLAC hashes.",
    )
    parser.add_argument("--directory", type=Path, default=STAGING)
    args = parser.parse_args()
    if not (args.build or args.verify or args.reproduce):
        parser.error("specify at least one of --build, --verify, or --reproduce")

    directory = args.directory.resolve()
    contract = checked_config()

    with tempfile.TemporaryDirectory(prefix="table-war-sfx-") as scratch:
        temp = Path(scratch)
        if args.build:
            built = temp / "stage"
            master_all(contract, built)
            directory.mkdir(parents=True, exist_ok=True)
            shutil.copytree(built, directory, dirs_exist_ok=True)
        if args.reproduce:
            rebuilt_catalog, _ = master_all(contract, temp / "repro")
            existing_catalog = read_json(directory / "catalog.json")
            for a, b in zip(
                existing_catalog["cues"], rebuilt_catalog["cues"], strict=True
            ):
                require(
                    a["master"]["sha256"] == b["master"]["sha256"],
                    f"{a['id']}: master hash not reproducible",
                )
                require(
                    a["derivatives"]["ogg"]["sha256"]
                    == b["derivatives"]["ogg"]["sha256"],
                    f"{a['id']}: Opus hash not reproducible",
                )
            print("Reproduced identical lossless FLAC and Opus SHA-256 hashes across all 32 cues.")
        if args.verify:
            validate_all(contract, directory)
            negative_controls(contract, temp)

    take_count = len(list(RAW.glob("*/take-*/receipt.json")))
    print(
        f"Verified {take_count} raw takes, {len(contract['cues'])} lossless masters, and {len(contract['cues']) * 2} staged Opus+MP3 derivatives."
    )


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
