#!/usr/bin/env python3
"""Archive, master, and verify Table War XR Suno music tracks into Opus + MP3 staging."""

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
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
MUSIC = ROOT / "assets-source/audio/music"
RAW = MUSIC / "raw"
STAGING = MUSIC / "staging"
DOWNLOADS_MUSIC = Path.home() / "Downloads/music"
PROMPT_DOC = ROOT / "suno-music-prompt.md"

SR = 48000
CHANNELS = 2
HIGHPASS_HZ = 25
LOOP_CROSSFADE_S = 3.0
STINGER_FADE_IN_S = 0.02
STINGER_FADE_OUT_S = 1.0

TARGET_LUFS = -16.0
LUFS_TOLERANCE_DB = 1.0
MAX_TRUE_PEAK_DBTP = -1.0
MAX_MONO_LOSS_DB = 6.0
MAX_ASSET_BYTES = 2 * 1024 * 1024  # 2 MiB
MAX_PEAK_DELTA_RATIO = 2.5
MAX_LOOP_EDGE_DELTA_DB = 4.5
SILENCE_THRESHOLD_DBFS = -55.0
MAX_LOOP_INTERIOR_SILENCE_MS = 0
MAX_STINGER_LEADING_SILENCE_MS = 120
MIN_LOOP_WINDOW_RMS_DBFS = -38.0

OPUS_BITRATE = "128k"
MP3_BITRATE = "128k"
REVIEW_CODECS = {"ogg": ("opus", "ogg"), "mp3": ("mp3", "mp3")}

TRACKS: list[dict[str, Any]] = [
    {
        "index": 1,
        "id": "tavern-war-room",
        "title": "Tavern War-Room",
        "source_filename": "Tavern War-Room.wav",
        "role": "Launch / Prep / Intermission",
        "loop": True,
        "tempo_bpm": 94,
        "musical_key": "D minor",
    },
    {
        "index": 2,
        "id": "goblin-skirmish",
        "title": "Goblin Skirmish",
        "source_filename": "Goblin Skirmish.wav",
        "role": "Early Waves 1–3",
        "loop": True,
        "tempo_bpm": 116,
        "musical_key": "D minor",
    },
    {
        "index": 3,
        "id": "breach-at-the-palisade",
        "title": "Breach at the Palisade",
        "source_filename": "Breach at the Palisade.wav",
        "role": "Mid Waves 4–7",
        "loop": True,
        "tempo_bpm": 126,
        "musical_key": "D minor",
    },
    {
        "index": 4,
        "id": "troll-onslaught",
        "title": "Troll Onslaught",
        "source_filename": "Troll Onslaught.wav",
        "role": "Heavy Waves & Troll Boss",
        "loop": True,
        "tempo_bpm": 136,
        "musical_key": "D minor",
    },
    {
        "index": 5,
        "id": "keep-holds",
        "title": "Keep Holds",
        "source_filename": "Keep Holds.wav",
        "role": "Wave Milestone Stinger",
        "loop": False,
        "tempo_bpm": 112,
        "musical_key": "D minor → D major",
    },
    {
        "index": 6,
        "id": "the-keep-has-fallen",
        "title": "The Keep Has Fallen",
        "source_filename": "The Keep Has Fallen.wav",
        "role": "Keep Destroyed Defeat Stinger",
        "loop": False,
        "tempo_bpm": 78,
        "musical_key": "D minor",
    },
]

Json = dict[str, Any]


def now_utc() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def run(*args: str, stdin: bytes | None = None) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        args, input=stdin, capture_output=True, check=True, timeout=120
    )


def ffmpeg(
    *args: str, stdin: bytes | None = None
) -> subprocess.CompletedProcess[bytes]:
    return run("ffmpeg", "-nostdin", "-hide_banner", "-xerror", *args, stdin=stdin)


def sha(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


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
            "stream=codec_name,sample_rate,channels,bits_per_sample:format=format_name,duration:format_tags",
            "-of",
            "json",
            str(path),
        ).stdout
    )
    require(
        len(info["streams"]) == 1, f"{path.name}: expected exactly one audio stream"
    )
    stream = info["streams"][0]
    fmt = info["format"]
    return {
        "codec": stream["codec_name"],
        "container": fmt["format_name"],
        "sample_rate_hz": int(stream["sample_rate"]),
        "channels": int(stream["channels"]),
        "bits_per_sample": int(stream.get("bits_per_sample") or 0),
        "tags": fmt.get("tags") or {},
    }


def parse_suno_comment(tags: dict[str, str], filename: str) -> dict[str, str]:
    comment = tags.get("comment", "")
    match = re.search(
        r"created=([^;\s]+)\s*;\s*id=([0-9a-fA-F-]+)", comment
    )
    require(bool(match), f"{filename}: missing Suno id/created comment tag ({comment!r})")
    assert match is not None
    return {
        "comment": comment,
        "created_at_utc": match.group(1),
        "suno_id": match.group(2),
        "suno_url": f"https://suno.com/song/{match.group(2)}",
        "encoder": tags.get("encoder", "unknown"),
    }


def parse_prompt_doc() -> dict[int, dict[str, Any]]:
    if not PROMPT_DOC.is_file():
        return {}
    text = PROMPT_DOC.read_text(encoding="utf-8")
    sections = re.split(r"^## (\d+)\.\s+(.+)$", text, flags=re.MULTILINE)
    parsed: dict[int, dict[str, Any]] = {}
    for idx in range(1, len(sections), 3):
        track_num = int(sections[idx])
        body = sections[idx + 2]
        style_m = re.search(r"\*\*Style\*\*\s+```text\n(.*?)\n```", body, re.S)
        excl_m = re.search(r"\*\*Exclude styles\*\*\s+```text\n(.*?)\n```", body, re.S)
        sett_m = re.search(r"\*\*Settings\*\*\s+```text\n(.*?)\n```", body, re.S)
        settings: dict[str, str] = {}
        if sett_m:
            for line in sett_m.group(1).splitlines():
                parts = re.split(r"\s{2,}", line.strip(), maxsplit=1)
                if len(parts) == 2:
                    settings[parts[0]] = parts[1]
        parsed[track_num] = {
            "style": style_m.group(1).strip() if style_m else "",
            "exclude_styles": excl_m.group(1).strip() if excl_m else "",
            "settings": settings,
        }
    return parsed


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


def validate_mono(stereo: array) -> float:
    loss = mono_loss(stereo)
    require(
        loss <= MAX_MONO_LOSS_DB,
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


def measure_loop(data: array) -> Json:
    left = data[::2]
    right = data[1::2]
    motion_l = [abs(b - a) for a, b in itertools.pairwise(left)]
    motion_r = [abs(b - a) for a, b in itertools.pairwise(right)]
    motion = sorted(motion_l + motion_r)
    p999 = motion[int((len(motion) - 1) * 0.999)]
    seam_jump = max(abs(left[-1] - left[0]), abs(right[-1] - right[0]))
    seam_ratio = seam_jump / max(p999, 1e-9)

    edge_frames = SR // 2
    head_db = db(rms(data[: edge_frames * CHANNELS]))
    tail_db = db(rms(data[-edge_frames * CHANNELS :]))
    edge_delta = abs(head_db - tail_db)

    window_frames = SR // 2  # 0.5s windows for musical dynamic body check
    full_windows = (len(data) // CHANNELS) // window_frames
    windows = steps_stereo(data, window_frames)[:full_windows]
    min_window_db = min(windows)
    interior_drop = max(windows) - min_window_db

    require(
        seam_ratio <= MAX_PEAK_DELTA_RATIO,
        f"loop boundary step ratio {seam_ratio:.2f} exceeds {MAX_PEAK_DELTA_RATIO}",
    )
    require(
        edge_delta <= MAX_LOOP_EDGE_DELTA_DB,
        f"loop head/tail level delta {edge_delta:.2f} dB exceeds {MAX_LOOP_EDGE_DELTA_DB}",
    )
    require(
        min_window_db >= MIN_LOOP_WINDOW_RMS_DBFS,
        f"loop interior dropout {min_window_db:.2f} dBFS below {MIN_LOOP_WINDOW_RMS_DBFS} dBFS",
    )
    return {
        "seam_step_ratio": round(seam_ratio, 3),
        "head_tail_delta_db": round(edge_delta, 2),
        "min_window_05s_dbfs": round(min_window_db, 2),
        "max_interior_drop_db": round(interior_drop, 2),
    }


def archive_sources() -> dict[str, Json]:
    RAW.mkdir(parents=True, exist_ok=True)
    prompts = parse_prompt_doc()
    archived: dict[str, Json] = {}
    for track in TRACKS:
        cue_id = track["id"]
        raw_path = RAW / f"{cue_id}.wav"
        src_path = DOWNLOADS_MUSIC / track["source_filename"]
        if src_path.is_file():
            src_bytes = src_path.stat().st_size
            src_sha = sha(src_path)
            if not raw_path.is_file():
                shutil.copy2(src_path, raw_path)
            dst_bytes = raw_path.stat().st_size
            dst_sha = sha(raw_path)
            require(
                dst_bytes == src_bytes and dst_sha == src_sha,
                f"{cue_id}: archived WAV mismatch vs {src_path}",
            )
        else:
            require(
                raw_path.is_file(),
                f"{cue_id}: missing raw WAV at {raw_path} and source {src_path}",
            )

        media = probe(raw_path)
        require(
            media["container"] == "wav"
            and media["sample_rate_hz"] == SR
            and media["channels"] == CHANNELS,
            f"{cue_id}: unexpected raw WAV format {media}",
        )
        suno_meta = parse_suno_comment(media["tags"], raw_path.name)
        decoded = decode(raw_path)
        loudness, true_peak = levels(raw_path)
        mono_db = validate_mono(decoded)
        prompt_info = prompts.get(track["index"], {})

        archived[cue_id] = {
            **track,
            "raw_file": str(raw_path.relative_to(MUSIC)),
            "bytes": raw_path.stat().st_size,
            "sha256": sha(raw_path),
            "sample_rate_hz": media["sample_rate_hz"],
            "channels": media["channels"],
            "codec": media["codec"],
            "bits_per_sample": media["bits_per_sample"],
            "decoded_frames": len(decoded) // CHANNELS,
            "duration_seconds": round((len(decoded) // CHANNELS) / SR, 5),
            "integrated_lufs": loudness,
            "true_peak_dbtp": true_peak,
            "mono_loss_db": mono_db,
            "suno": {
                **suno_meta,
                "account_plan": "paid (confirmed by owner)",
                "model": "v6 (from suno-music-prompt.md; confirm if different)",
                "style": prompt_info.get("style", ""),
                "exclude_styles": prompt_info.get("exclude_styles", ""),
                "settings": prompt_info.get("settings", {}),
            },
        }
    return archived


def shape_loop(data: array) -> tuple[array, Json]:
    bin_frames = SR // 20  # 50 ms bins
    bins = steps_stereo(data, bin_frames)
    # Skip any isolated encoder start click at bin 0 if followed by quiet audio
    start_scan = 1 if len(bins) > 2 and bins[1] < -42.0 else 0
    active_bins = [
        i for i in range(start_scan, len(bins)) if bins[i] >= -24.0
    ]
    require(len(active_bins) >= 200, "loop body too short above -24 dBFS")
    first_bin = active_bins[0]
    last_bin = active_bins[-1]

    start_frame = first_bin * bin_frames
    end_frame = (last_bin + 1) * bin_frames
    body = data[start_frame * CHANNELS : end_frame * CHANNELS]
    body_frames = len(body) // CHANNELS

    overlap_frames = round(LOOP_CROSSFADE_S * SR)
    require(
        body_frames > overlap_frames * 3,
        f"body too short ({body_frames / SR:.2f}s) for {LOOP_CROSSFADE_S}s crossfade",
    )

    # Retain the post-crossfade body [overlap..body_frames) and place the 3.0s
    # equal-power tail-to-head blend at the end so wrapping end->start flows
    # smoothly from body[overlap-1] directly into body[overlap].
    loop = array("f", body[overlap_frames * CHANNELS : body_frames * CHANNELS])
    out_frames = len(loop) // CHANNELS
    tail_start = out_frames - overlap_frames
    for frame in range(overlap_frames):
        angle = (frame + 0.5) / overlap_frames * (math.pi / 2.0)
        head_gain = math.sin(angle)
        tail_gain = math.cos(angle)
        for ch in range(CHANNELS):
            head_sample = body[frame * CHANNELS + ch]
            tail_sample = body[(body_frames - overlap_frames + frame) * CHANNELS + ch]
            loop[(tail_start + frame) * CHANNELS + ch] = (
                tail_sample * tail_gain + head_sample * head_gain
            )

    return loop, {
        "strategy": "trim_body_3s_equal_power_tail_to_head_retain_post_intro",
        "body_start_seconds": round(start_frame / SR, 3),
        "body_end_seconds": round(end_frame / SR, 3),
        "retained_start_seconds": round((start_frame + overlap_frames) / SR, 3),
        "crossfade_seconds": LOOP_CROSSFADE_S,
        "crossfade_frames": overlap_frames,
    }


def shape_stinger(data: array, track: Json) -> tuple[array, Json]:
    bin50 = SR // 20  # 50 ms bins
    bins50 = steps_stereo(data, bin50)
    # Ignore isolated encoder click in bin 0 if followed by quiet floor
    start_scan = 1 if len(bins50) > 3 and bins50[1] < -45.0 else 0
    onset_bin = next(
        (i for i in range(start_scan, len(bins50)) if bins50[i] >= -42.0),
        None,
    )
    require(onset_bin is not None, f"{track['id']}: could not locate onset")
    assert onset_bin is not None
    start_frame = onset_bin * bin50

    tail_data = data[start_frame * CHANNELS :]
    bin250 = SR // 4  # 0.25 s RMS bins per spec
    bins250 = steps_stereo(tail_data, bin250)

    # Locate the opening climax inside 0..9.0s and any section jump after 7.0s
    climax_end = min(len(bins250), round(9.0 / 0.25))
    peak_bin = max(range(climax_end), key=lambda idx: bins250[idx])
    jump_bin = next(
        (
            i
            for i in range(max(1, round(7.0 / 0.25)), len(bins250))
            if bins250[i] - bins250[i - 1] >= 3.5
        ),
        len(bins250),
    )

    search_low = max(round(7.5 / 0.25), peak_bin + 3)
    search_high = min(round(10.0 / 0.25), jump_bin)
    if search_low >= search_high:
        search_low = round(7.5 / 0.25)
    trough_bin = min(range(search_low, search_high), key=lambda idx: bins250[idx])

    # Align to 1 ms grid so Opus and MP3 decode to identical sample counts
    ms_frames = SR // 1000
    raw_out_frames = (trough_bin + 1) * bin250
    out_frames = (raw_out_frames // ms_frames) * ms_frames
    result = array("f", tail_data[: out_frames * CHANNELS])

    fade_in_frames = min(round(STINGER_FADE_IN_S * SR), out_frames // 16)
    for frame in range(fade_in_frames):
        scale = 0.5 * (1.0 - math.cos(math.pi * frame / fade_in_frames))
        result[frame * 2] *= scale
        result[frame * 2 + 1] *= scale

    fade_out_frames = min(round(STINGER_FADE_OUT_S * SR), out_frames // 4)
    for frame in range(fade_out_frames):
        t = (frame + 1) / fade_out_frames
        scale = math.cos(0.5 * math.pi * t) ** 2
        idx = (out_frames - fade_out_frames + frame) * 2
        result[idx] *= scale
        result[idx + 1] *= scale

    return result, {
        "strategy": "rms_025s_phrase_decay_trim_cosine_fade",
        "source_start_seconds": round(start_frame / SR, 3),
        "source_end_seconds": round((start_frame + out_frames) / SR, 3),
        "peak_bin_seconds": round(peak_bin * 0.25, 2),
        "decay_trough_seconds": round((trough_bin + 1) * 0.25, 2),
        "fade_in_seconds": STINGER_FADE_IN_S,
        "fade_out_seconds": STINGER_FADE_OUT_S,
        "rms_bins_025s_dbfs": [round(v, 2) for v in bins250[: trough_bin + 2]],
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


def encode(master: Path, path: Path) -> None:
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
            OPUS_BITRATE,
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
            MP3_BITRATE,
            "-write_xing",
            "1",
        ]
    ffmpeg(*common, *codec, str(path))


def validate_derivative(
    path: Path,
    is_loop: bool,
    expected_frames: int | None = None,
) -> Json:
    media = probe(path)
    ext = path.suffix[1:]
    codec, container = REVIEW_CODECS[ext]
    require(
        (media["codec"], media["container"]) == (codec, container),
        f"wrong codec/container for {path.name}",
    )
    require(
        media["sample_rate_hz"] == SR and media["channels"] == CHANNELS,
        f"{path.name}: must be {SR} Hz stereo",
    )
    size_bytes = path.stat().st_size
    require(
        size_bytes <= MAX_ASSET_BYTES,
        f"{path.name}: exceeded byte budget ({size_bytes} > {MAX_ASSET_BYTES})",
    )
    if ext == "mp3":
        require(
            b"Lavc" in path.read_bytes()[:1024],
            f"{path.name}: MP3 is missing its Lavc gapless tag",
        )

    data = decode(path)
    decoded_frames = len(data) // CHANNELS
    duration = decoded_frames / SR
    require(
        expected_frames is None or decoded_frames == expected_frames,
        f"{path.name}: decoded {decoded_frames} frames, expected {expected_frames}",
    )
    if is_loop:
        require(90.0 <= duration <= 150.0, f"{path.name}: loop duration {duration:.2f}s out of range")
    else:
        require(6.5 <= duration <= 11.5, f"{path.name}: stinger duration {duration:.2f}s out of range")

    loudness, true_peak = levels(path)
    require(
        true_peak <= MAX_TRUE_PEAK_DBTP,
        f"{path.name}: true peak {true_peak} dBTP exceeds {MAX_TRUE_PEAK_DBTP} dBTP",
    )

    mono_delta = validate_mono(data)
    lead, tail, gap = silence_stereo(data, SILENCE_THRESHOLD_DBFS)
    if is_loop:
        require(lead <= 40, f"{path.name}: leading silence {lead} ms")
        require(tail <= 80, f"{path.name}: trailing silence {tail} ms")
        require(gap <= MAX_LOOP_INTERIOR_SILENCE_MS, f"{path.name}: interior silence {gap} ms")
    else:
        require(lead <= MAX_STINGER_LEADING_SILENCE_MS, f"{path.name}: stinger leading silence {lead} ms")
        require(gap <= 100, f"{path.name}: stinger interior silence {gap} ms")

    require(
        TARGET_LUFS - LUFS_TOLERANCE_DB <= loudness <= TARGET_LUFS + LUFS_TOLERANCE_DB,
        f"{path.name}: loudness {loudness} LUFS outside {TARGET_LUFS - LUFS_TOLERANCE_DB}–{TARGET_LUFS + LUFS_TOLERANCE_DB} LUFS",
    )

    info: Json = {
        "codec": media["codec"],
        "container": media["container"],
        "sample_rate_hz": media["sample_rate_hz"],
        "channels": media["channels"],
        "file": path.name,
        "bytes": size_bytes,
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
    if is_loop:
        info["loop"] = measure_loop(data)
    return info


def master_track(source_info: Json, destination: Path) -> Json:
    cue_id = source_info["id"]
    raw_path = MUSIC / source_info["raw_file"]
    shaped = decode(raw_path, f"highpass=f={HIGHPASS_HZ}", channels=CHANNELS)
    data, edit = (
        shape_loop(shaped) if source_info["loop"] else shape_stinger(shaped, source_info)
    )

    master = destination / "masters" / f"{cue_id}.flac"
    paths = [destination / f"{cue_id}.{ext}" for ext in REVIEW_CODECS]

    analysis_gain = min(0.0, -3.0 - db(max(map(abs, data))))
    write_master(master, data, analysis_gain)
    loudness, true_peak = levels(master)
    require(math.isfinite(true_peak), f"{cue_id}: mastered signal is silent")

    intended_delta = TARGET_LUFS - loudness
    ceiling_delta = (MAX_TRUE_PEAK_DBTP - 0.25) - true_peak
    gain = analysis_gain + min(intended_delta, ceiling_delta)

    for _ in range(5):
        write_master(master, data, gain)
        for path in paths:
            encode(master, path)
        decoded_peak = max(levels(path)[1] for path in paths)
        if decoded_peak <= MAX_TRUE_PEAK_DBTP:
            break
        gain -= decoded_peak - MAX_TRUE_PEAK_DBTP + 0.2

    master_frames = len(data) // CHANNELS
    derivatives = {
        p.suffix[1:]: validate_derivative(
            p, is_loop=source_info["loop"], expected_frames=master_frames
        )
        for p in paths
    }

    return {
        "index": source_info["index"],
        "id": cue_id,
        "title": source_info["title"],
        "role": source_info["role"],
        "loop": source_info["loop"],
        "tempo_bpm": source_info["tempo_bpm"],
        "musical_key": source_info["musical_key"],
        "source": {
            "source_filename": source_info["source_filename"],
            "file": source_info["raw_file"],
            "bytes": source_info["bytes"],
            "sha256": source_info["sha256"],
            "sample_rate_hz": source_info["sample_rate_hz"],
            "channels": source_info["channels"],
            "decoded_frames": source_info["decoded_frames"],
            "duration_seconds": source_info["duration_seconds"],
            "integrated_lufs": source_info["integrated_lufs"],
            "true_peak_dbtp": source_info["true_peak_dbtp"],
            "mono_loss_db": source_info["mono_loss_db"],
            "suno_id": source_info["suno"]["suno_id"],
            "suno_url": source_info["suno"]["suno_url"],
            "created_at_utc": source_info["suno"]["created_at_utc"],
            "account_plan": source_info["suno"]["account_plan"],
            "model": source_info["suno"]["model"],
        },
        "master": {
            "file": str(master.relative_to(destination)),
            "sha256": sha(master),
            "bytes": master.stat().st_size,
            "sample_rate_hz": SR,
            "channels": CHANNELS,
            "decoded_frames": master_frames,
            "highpass_hz": HIGHPASS_HZ,
            "linear_gain_db": round(gain, 4),
            **edit,
        },
        "derivatives": derivatives,
        "_suno_full": source_info["suno"],
    }


def build_provenance(
    entries: list[Json], catalog: Json, catalog_path: Path, generated_at: str
) -> Json:
    return {
        "schema_version": 1,
        "project": "table-war-xr",
        "generated_at_utc": generated_at,
        "approval_status": "approved_by_owner",
        "approved_by": "Paul Robello",
        "approved_at_utc": "2026-12-05T14:22:09+00:00",
        "provider": "Suno",
        "account_plan": "paid (confirmed by owner)",
        "model": "v6 (from suno-music-prompt.md; confirm if different)",
        "toolchain": {
            "ffmpeg": catalog["ffmpeg"],
            "mastering_script": str(Path(__file__).relative_to(ROOT)),
            "mastering_script_sha256": catalog["mastering_script_sha256"],
            "catalog_sha256": sha(catalog_path),
        },
        "delivery": catalog["delivery"],
        "tracks": [
            {
                "index": entry["index"],
                "id": entry["id"],
                "title": entry["title"],
                "role": entry["role"],
                "loop": entry["loop"],
                "tempo_bpm": entry["tempo_bpm"],
                "musical_key": entry["musical_key"],
                "approval_status": "approved_by_owner",
                "approved_by": "Paul Robello",
                "approved_at_utc": "2026-12-05T14:22:09+00:00",
                "suno": entry["_suno_full"],
                "raw": entry["source"],
                "master": entry["master"],
                "derivatives": {
                    ext: {
                        "file": info["file"],
                        "sha256": info["sha256"],
                        "bytes": info["bytes"],
                        "duration_seconds": info["duration_seconds"],
                        "integrated_lufs": info["integrated_lufs"],
                        "true_peak_dbtp": info["true_peak_dbtp"],
                        "mono_loss_db": info["mono_loss_db"],
                        **({"loop": info["loop"]} if "loop" in info else {}),
                    }
                    for ext, info in entry["derivatives"].items()
                },
            }
            for entry in entries
        ],
    }


def master_all(archived: dict[str, Json], destination: Path) -> tuple[Json, Json]:
    (destination / "masters").mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as executor:
        jobs = [
            (track["id"], executor.submit(master_track, archived[track["id"]], destination))
            for track in TRACKS
        ]
        entries: list[Json] = []
        errors: list[str] = []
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
    public_entries = [
        {k: v for k, v in entry.items() if k != "_suno_full"} for entry in entries
    ]
    catalog: Json = {
        "schema_version": 1,
        "generated_at_utc": generated_at,
        "mastering_script_sha256": sha(Path(__file__)),
        "ffmpeg": run("ffmpeg", "-version").stdout.decode().splitlines()[0],
        "approval_status": "approved_by_owner",
        "approved_by": "Paul Robello",
        "approved_at_utc": "2026-12-05T14:22:09+00:00",
        "delivery": {
            "sample_rate_hz": SR,
            "channels": CHANNELS,
            "target_lufs": TARGET_LUFS,
            "lufs_tolerance_db": LUFS_TOLERANCE_DB,
            "max_true_peak_dbtp": MAX_TRUE_PEAK_DBTP,
            "max_mono_cancellation_db": MAX_MONO_LOSS_DB,
            "max_asset_bytes": MAX_ASSET_BYTES,
            "loop_crossfade_seconds": LOOP_CROSSFADE_S,
            "highpass_hz": HIGHPASS_HZ,
            "opus_bitrate": OPUS_BITRATE,
            "mp3_bitrate": MP3_BITRATE,
        },
        "summary": {
            "total_tracks": len(public_entries),
            "loops": sum(1 for e in public_entries if e["loop"]),
            "stingers": sum(1 for e in public_entries if not e["loop"]),
        },
        "tracks": public_entries,
    }
    catalog_path = destination / "catalog.json"
    write_json(catalog_path, catalog)
    provenance = build_provenance(entries, catalog, catalog_path, generated_at)
    return catalog, provenance


def validate_all(archived: dict[str, Json], directory: Path) -> None:
    catalog_path = directory / "catalog.json"
    provenance_path = MUSIC / "provenance.json"
    catalog = read_json(catalog_path)
    provenance = read_json(provenance_path)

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
        len(catalog["tracks"]) == len(TRACKS)
        and len(provenance["tracks"]) == len(TRACKS),
        "track count mismatch",
    )

    for track, record, prov_rec in zip(
        TRACKS, catalog["tracks"], provenance["tracks"], strict=True
    ):
        cue_id = track["id"]
        require(record["id"] == cue_id and prov_rec["id"] == cue_id, "track order mismatch")
        src = archived[cue_id]
        require(record["source"]["sha256"] == src["sha256"], f"{cue_id}: raw SHA-256 changed")
        require(record["source"]["bytes"] == src["bytes"], f"{cue_id}: raw bytes changed")

        master = directory / record["master"]["file"]
        require(sha(master) == record["master"]["sha256"], f"{cue_id}: master hash mismatch")
        frames = len(decode(master)) // CHANNELS
        require(
            frames == record["master"]["decoded_frames"],
            f"{cue_id}: master decoded frames changed",
        )
        for ext in REVIEW_CODECS:
            saved = record["derivatives"][ext]
            path = directory / f"{cue_id}.{ext}"
            require(sha(path) == saved["sha256"], f"{cue_id}: {ext} SHA-256 mismatch")
            measured = validate_derivative(
                path, is_loop=track["loop"], expected_frames=frames
            )
            require(measured == saved, f"{cue_id}: derivative measurements changed for {ext}")


def negative_controls(temp_dir: Path) -> None:
    path = temp_dir / "control.ogg"

    def expect_failure(check, message: str) -> None:
        try:
            check()
        except ValueError as error:
            require(message in str(error), f"wrong mutation rejection: {error}")
        else:
            raise ValueError(f"negative control failed to reject: {message}")
        print(f"Rejected control: {message}")

    def write_opus(signal: array, out_path: Path = path) -> None:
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
            str(out_path),
            stdin=pcm_bytes(signal),
        )

    frames_stinger = SR * 7
    hot = array("f")
    for i in range(frames_stinger):
        val = 0.98 * math.sin(2 * math.pi * 440 * i / SR)
        hot.extend((val, val))
    write_opus(hot)
    expect_failure(lambda: validate_derivative(path, is_loop=False), "true peak")

    write_opus(array("f", [0.0]) * (frames_stinger * CHANNELS))
    expect_failure(lambda: validate_derivative(path, is_loop=False), "silence")

    positive, inverse = array("f"), array("f")
    for i in range(SR):
        val = 0.2 * math.sin(2 * math.pi * 440 * i / SR)
        positive.extend((val, val))
        inverse.extend((val, -val))
    require(abs(validate_mono(positive)) < 0.01, "correlated stereo control failed")
    expect_failure(lambda: validate_mono(inverse), "phase cancellation")

    ramp_loop = array("f")
    for i in range(SR * 2):
        amp = 0.01 + 0.3 * (i / (SR * 2))
        val = amp * math.sin(2 * math.pi * 220 * i / SR)
        ramp_loop.extend((val, val))
    expect_failure(lambda: measure_loop(ramp_loop), "loop")

    dropout_loop = array("f")
    for i in range(SR * 4):
        val = 0.0 if (SR <= i < SR * 2) else 0.2 * math.sin(2 * math.pi * 220 * i / SR)
        dropout_loop.extend((val, val))
    expect_failure(lambda: measure_loop(dropout_loop), "dropout")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", action="store_true", help="Archive and master all 6 tracks.")
    parser.add_argument("--verify", action="store_true", help="Verify archived WAVs and mastered derivatives.")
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
    archived = archive_sources()

    with tempfile.TemporaryDirectory(prefix="table-war-music-") as scratch:
        temp = Path(scratch)
        if args.build:
            built = temp / "stage"
            catalog, provenance = master_all(archived, built)
            directory.mkdir(parents=True, exist_ok=True)
            shutil.copytree(built, directory, dirs_exist_ok=True)
            # Recompute catalog hash from the final file in directory
            provenance["toolchain"]["catalog_sha256"] = sha(directory / "catalog.json")
            write_json(MUSIC / "provenance.json", provenance)
        if args.reproduce:
            rebuilt_catalog, _ = master_all(archived, temp / "repro")
            existing_catalog = read_json(directory / "catalog.json")
            for a, b in zip(
                existing_catalog["tracks"], rebuilt_catalog["tracks"], strict=True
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
            print("Reproduced identical lossless FLAC and Opus SHA-256 hashes across all 6 tracks.")
        if args.verify:
            validate_all(archived, directory)
            negative_controls(temp)

    print(
        f"Verified {len(TRACKS)} Suno WAVs, {len(TRACKS)} lossless masters, and {len(TRACKS) * 2} staged Opus+MP3 derivatives."
    )


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
