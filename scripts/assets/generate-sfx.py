#!/usr/bin/env python3
"""Archive immutable request, receipt, and audio takes for ElevenLabs SFX cues."""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
SFX = ROOT / "assets-source/audio/sfx"
RAW = SFX / "raw"
USAGE_PATH = SFX / "usage.json"
WORKSPACE = ROOT / ".local/table-war-sfx"
SUBSCRIPTION_URL = "https://api.elevenlabs.io/v1/user/subscription"
HEADER_NAMES = (
    "content-type",
    "character-cost",
    "request-id",
    "xi-request-id",
    "history-item-id",
    "x-history-item-id",
    "generation-id",
    "x-generation-id",
    "x-request-id",
)
REQUEST_SPACING_S = 0.35


def now_utc() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def write_exclusive_json(path: Path, data: dict) -> None:
    with path.open("x", encoding="utf-8") as output:
        json.dump(data, output, ensure_ascii=False, indent=2)
        output.write("\n")


def load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def get_api_key() -> str:
    for candidate in (Path.home() / ".env", Path.home() / ".claude" / ".env"):
        load_env_file(candidate)
    return os.environ.get("ELEVENLABS_API_KEY", "").strip()


def read_meter(key: str) -> dict:
    with urlopen(
        Request(SUBSCRIPTION_URL, headers={"xi-api-key": key}), timeout=20
    ) as response:
        data = json.load(response)
    evidence = {
        "observed_at_utc": now_utc(),
        "tier": data["tier"],
        "status": data["status"],
        "character_count": data["character_count"],
        "character_limit": data["character_limit"],
        "next_character_count_reset_unix": data.get("next_character_count_reset_unix"),
        "max_credit_limit_extension": data.get("max_credit_limit_extension"),
        "can_extend_character_limit": data.get("can_extend_character_limit"),
        "overage": data.get("current_overage"),
    }
    if evidence["tier"] != "starter" or evidence["status"] != "active":
        raise SystemExit(
            f"An active Starter account is required (got tier={evidence['tier']}, status={evidence['status']})."
        )
    extension = evidence["max_credit_limit_extension"]
    if extension != 0 and evidence["can_extend_character_limit"] is not False:
        raise SystemExit("The meter did not confirm that overage is disabled.")
    if evidence["character_count"] >= evidence["character_limit"]:
        raise SystemExit("No included credits remain.")
    return evidence


def persist_response(take: Path, response) -> None:
    content_type = response.headers.get_content_type()
    file = (
        "response.mp3"
        if response.status == 200 and content_type.startswith("audio/")
        else "response.bin"
    )
    path = take / file
    digest = hashlib.sha256()
    with path.open("xb") as output:
        while chunk := response.read(65536):
            output.write(chunk)
            digest.update(chunk)
    write_exclusive_json(
        take / "receipt.json",
        {
            "ended_at_utc": now_utc(),
            "http_status": response.status,
            "file": file,
            "bytes": path.stat().st_size,
            "sha256": digest.hexdigest(),
            "response_headers": {
                name: response.headers[name]
                for name in HEADER_NAMES
                if name in response.headers
            },
        },
    )
    if response.status == 200 and file != "response.mp3":
        raise SystemExit("The provider returned non-audio content. Receipt preserved.")


def generate_cue(
    cue: dict, contract: dict, take: Path, key: str, reason: str | None, before: dict
) -> None:
    payload = {
        name: cue[name]
        for name in ("text", "duration_seconds", "prompt_influence", "loop")
    }
    payload.update(cue.get("retry_parameters", {}).get(take.name, {}))
    if len(payload["text"]) >= 450:
        raise SystemExit(
            f"{cue['id']}: prompt length {len(payload['text'])} must be < 450 chars"
        )
    payload["model_id"] = contract["model_id"]
    url = f"{contract['endpoint']}?output_format={contract['output_format']}"
    write_exclusive_json(
        take / "request.json",
        {
            "cue": cue["id"],
            "started_at_utc": now_utc(),
            "provider": contract["provider"],
            "url": url,
            "request": payload,
            "retry_reason": reason,
            "billing_preflight": before,
            "rights": contract["rights"],
        },
    )
    request = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "xi-api-key": key,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
        },
        method="POST",
    )
    try:
        response = urlopen(request, timeout=120)
    except HTTPError as error:
        with error:
            persist_response(take, error)
        raise SystemExit(
            f"{cue['id']} returned HTTP {error.code}. Receipt preserved. Review before any retry."
        ) from None
    except OSError as error:
        raise SystemExit(
            f"{cue['id']} network failure ({error}). Inspect provider state before retrying."
        ) from None
    with response:
        persist_response(take, response)
    receipt = json.loads((take / "receipt.json").read_text(encoding="utf-8"))
    cost = receipt["response_headers"].get("character-cost", "?")
    print(
        f"{cue['id']} -> {take.name} ({receipt['bytes']} bytes, character-cost={cost})",
        flush=True,
    )


def update_usage(contract: dict, before: dict, after: dict) -> None:
    existing = (
        json.loads(USAGE_PATH.read_text(encoding="utf-8"))
        if USAGE_PATH.is_file()
        else {}
    )
    opening_count = existing.get("opening_character_count", before["character_count"])
    opening_at = existing.get("opening_observed_at_utc", before["observed_at_utc"])
    initial_takes = 0
    initial_cost = 0
    retry_takes = 0
    retry_cost = 0
    for receipt_path in sorted(RAW.glob("*/take-*/receipt.json")):
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if receipt.get("http_status") != 200:
            continue
        cost = int(receipt.get("response_headers", {}).get("character-cost", 0))
        if receipt_path.parent.name == "take-01":
            initial_takes += 1
            initial_cost += cost
        else:
            retry_takes += 1
            retry_cost += cost
    usage = {
        "provider": contract["provider"],
        "tier": after["tier"],
        "status": after["status"],
        "model_id": contract["model_id"],
        "output_format": contract["output_format"],
        "included_credit_limit": after["character_limit"],
        "opening_character_count": opening_count,
        "opening_observed_at_utc": opening_at,
        "final_character_count": after["character_count"],
        "final_observed_at_utc": after["observed_at_utc"],
        "remaining_credits": after["character_limit"] - after["character_count"],
        "max_credit_limit_extension": after["max_credit_limit_extension"],
        "can_extend_character_limit": after["can_extend_character_limit"],
        "overage": after["overage"] or {"amount": "0", "currency": "usd"},
        "initial_takes": initial_takes,
        "initial_character_cost_sum": initial_cost,
        "retry_takes": retry_takes,
        "retry_character_cost_sum": retry_cost,
        "total_character_cost_sum": initial_cost + retry_cost,
        "meter_delta": after["character_count"] - opening_count,
        "reconciliation": "Tracks opening/final subscription meter against sum of HTTP character-cost headers across archived takes.",
    }
    USAGE_PATH.write_text(
        json.dumps(usage, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--only", nargs="+", metavar="CUE")
    mode.add_argument("--remaining", action="store_true")
    mode.add_argument("--retry", metavar="CUE")
    mode.add_argument("--meter", action="store_true")
    parser.add_argument(
        "--reason", help="Document the reviewed reason for an explicit retry."
    )
    args = parser.parse_args()
    if bool(args.retry) != bool(args.reason):
        parser.error("--retry and --reason must be used together")

    contract = json.loads((SFX / "contract.json").read_text(encoding="utf-8"))
    cues = {cue["id"]: cue for cue in contract["cues"]}
    if len(cues) != contract["delivery"]["first_pass_request_limit"]:
        parser.error("contract cue count does not match first_pass_request_limit")
    selected = list(dict.fromkeys(args.only or ([args.retry] if args.retry else cues)))
    if unknown := set(selected) - cues.keys():
        parser.error("unknown cue IDs: " + ", ".join(sorted(unknown)))

    key = get_api_key()
    if not key:
        parser.error("ElevenLabs API key is unavailable")
    if args.meter:
        print(json.dumps(read_meter(key), indent=2))
        return

    WORKSPACE.mkdir(parents=True, exist_ok=True)
    with (WORKSPACE / "generation.lock").open("a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before = read_meter(key)
        remaining_before = before["character_limit"] - before["character_count"]
        print(
            f"Credit meter before batch: {before['character_count']}/{before['character_limit']} used ({remaining_before} available)",
            flush=True,
        )
        generated = 0
        for cue_id in selected:
            cue_dir = RAW / cue_id
            takes = sorted(cue_dir.glob("take-*"))
            if not args.retry and takes:
                continue
            if args.retry and (not takes or not (takes[-1] / "receipt.json").is_file()):
                parser.error("retry requires a prior resolved receipt")
            if len(takes) >= contract["max_attempts_per_cue"]:
                parser.error("the authorized per-cue attempt count is exhausted")
            take = cue_dir / f"take-{len(takes) + 1:02d}"
            take.mkdir(parents=True)
            if generated > 0:
                time.sleep(REQUEST_SPACING_S)
            generate_cue(cues[cue_id], contract, take, key, args.reason, before)
            generated += 1

        after = read_meter(key)
        charged = after["character_count"] - before["character_count"]
        remaining_after = after["character_limit"] - after["character_count"]
        update_usage(contract, before, after)
        print(
            f"Credit meter after batch: {after['character_count']}/{after['character_limit']} used ({charged:+d}, {remaining_after} available)",
            flush=True,
        )


if __name__ == "__main__":
    main()
