"""Unit tests for scripts/assets/promote_assets.py approval gates and SHA-256 verification."""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_ASSETS = ROOT / "scripts" / "assets"
if str(SCRIPTS_ASSETS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ASSETS))

import promote_assets as pa  # noqa: E402


def write_bytes(path: Path, data: bytes) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


class PromoteAssetsTests(unittest.TestCase):
    def _seed_audio_fixture(self, repo: Path, *, sfx_approval: str, music_approval: str) -> None:
        sfx_ogg_sha = write_bytes(repo / "assets-source/audio/sfx/staging/hand-grab.ogg", b"OggS-sfx")
        music_ogg_sha = write_bytes(
            repo / "assets-source/audio/music/staging/tavern-war-room.ogg", b"OggS-music"
        )
        write_json(
            repo / "assets-source/audio/sfx/staging/provenance.json",
            {
                "approval_status": sfx_approval,
                "cues": [
                    {
                        "id": "hand-grab",
                        "derivatives": {"ogg": {"file": "hand-grab.ogg", "sha256": sfx_ogg_sha}},
                    }
                ],
            },
        )
        write_json(
            repo / "assets-source/audio/music/provenance.json",
            {
                "approval_status": music_approval,
                "tracks": [
                    {
                        "id": "tavern-war-room",
                        "loop": True,
                        "derivatives": {
                            "ogg": {"file": "tavern-war-room.ogg", "sha256": music_ogg_sha}
                        },
                    }
                ],
            },
        )

    def test_verify_is_noop_when_manifest_absent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            public_dir = Path(tmp) / "public"
            present, count = pa.verify_promoted_manifest(public_dir)
            self.assertFalse(present)
            self.assertEqual(count, 0)

    def test_audio_promotion_rejects_unapproved_and_succeeds_when_approved(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._seed_audio_fixture(
                repo, sfx_approval="pending_owner_review", music_approval="approved_by_owner"
            )
            with self.assertRaisesRegex(ValueError, "not approved_by_owner"):
                pa.promote_audio(repo, public_dir)

            self._seed_audio_fixture(
                repo, sfx_approval="approved_by_owner", music_approval="approved_by_owner"
            )
            manifest = pa.promote_audio(repo, public_dir)
            self.assertIn("hand-grab", manifest["audio"]["sfx"])
            self.assertIn("tavern-war-room", manifest["audio"]["music"])

            present, count = pa.verify_promoted_manifest(public_dir)
            self.assertTrue(present)
            self.assertEqual(count, 2)

            # Tampering with a promoted file fails verification immediately.
            (public_dir / "assets/audio/sfx/hand-grab.ogg").write_bytes(b"TAMPERED")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch|byte count mismatch"):
                pa.verify_promoted_manifest(public_dir)

    def test_visual_promotion_requires_owner_signoff_marker_and_verifies_hashes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            glb_sha = write_bytes(repo / "assets-source/structures/keep.glb", b"glTF-keep")
            write_json(
                repo / "assets-source/structures/manifest.json",
                {
                    "version": 1,
                    "textures": [],
                    "models": [{"id": "keep", "lod": 0, "file": "keep.glb", "sha256": glb_sha}],
                },
            )

            # Missing art-review-index.md -> rejected.
            with self.assertRaisesRegex(ValueError, "does not exist"):
                pa.promote_visuals(repo, public_dir)

            # Present without OWNER_SIGN_OFF: APPROVED -> rejected.
            review_doc = repo / "docs/art-review-index.md"
            review_doc.parent.mkdir(parents=True, exist_ok=True)
            review_doc.write_text("# Art Review\n- [ ] Owner sign-off\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, pa.APPROVAL_MARKER):
                pa.promote_visuals(repo, public_dir)

            # With explicit sign-off marker -> promotes and verifies cleanly.
            review_doc.write_text(f"# Art Review\n{pa.APPROVAL_MARKER}\n", encoding="utf-8")
            manifest = pa.promote_visuals(repo, public_dir)
            self.assertEqual(manifest["models"]["keep"], "./assets/models/structures/keep.glb")
            present, count = pa.verify_promoted_manifest(public_dir)
            self.assertTrue(present)
            self.assertEqual(count, 1)

    def test_verify_rejects_path_traversal_and_unapproved_manifest_entries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            public_dir = Path(tmp) / "public"
            write_json(
                public_dir / "assets/manifest.json",
                {
                    "schema_version": 1,
                    "files": {
                        "../escape.glb": {
                            "path": "./../escape.glb",
                            "sha256": "0" * 64,
                            "bytes": 1,
                            "approval_status": "approved_by_owner",
                        }
                    },
                },
            )
            with self.assertRaisesRegex(ValueError, "unsafe relative path"):
                pa.verify_promoted_manifest(public_dir)


if __name__ == "__main__":
    unittest.main()
