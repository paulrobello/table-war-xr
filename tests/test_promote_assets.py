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

    # --- Phase 6 fixtures -------------------------------------------------------------------

    @staticmethod
    def _p6_signoff(repo: Path, approved: bool) -> None:
        doc = repo / "docs/art-review-p6.md"
        doc.parent.mkdir(parents=True, exist_ok=True)
        marker = pa.APPROVAL_MARKER if approved else "- [ ] Owner sign-off"
        doc.write_text(f"# Phase 6 Art Review\n{marker}\n", encoding="utf-8")

    @staticmethod
    def _seed_p6_visuals(repo: Path) -> None:
        for family, model_id, glb, tex in (
            ("p6-weapons", "sword", "sword.glb", "textures/sword_baseColor.ktx2"),
            ("p6-defenses", "spike_trap", "glb/spike_trap.glb", "textures/p6_trim_orm.ktx2"),
        ):
            fam = repo / "assets-source" / family
            glb_sha = write_bytes(fam / glb, f"glTF-{model_id}".encode())
            tex_sha = write_bytes(fam / tex, f"KTX2-{model_id}".encode())
            write_bytes(fam / tex.replace(".ktx2", ".png"), b"PNG-not-listed")
            write_json(
                fam / "manifest.json",
                {
                    "version": 1,
                    "textures": [{"file": tex, "sha256": tex_sha}],
                    "models": [{"id": model_id, "lod": 0, "file": glb, "sha256": glb_sha}],
                },
            )

    @staticmethod
    def _seed_p6_ui(repo: Path, *, approval: str) -> None:
        ui = repo / "assets-source/p6-ui"
        cut_sha = write_bytes(ui / "originals/cutouts/sword.png", b"PNG-cutout-sword")
        png_sha = write_bytes(ui / "atlas/war-chest-icons-p6.png", b"PNG-atlas")
        meta_sha = write_bytes(ui / "atlas/war-chest-icons-p6.json", b'{"frames": []}')
        write_json(
            ui / "manifest.json",
            {
                "approval_status": approval,
                "icons": [
                    {
                        "key": "sword",
                        "branch": "weapons",
                        "cutoutFile": "originals/cutouts/sword.png",
                        "cutoutSha256": cut_sha,
                    }
                ],
                "derivatives": {
                    "atlas": {
                        "image": {"file": "atlas/war-chest-icons-p6.png", "sha256": png_sha},
                        "meta": {"file": "atlas/war-chest-icons-p6.json", "sha256": meta_sha},
                    }
                },
            },
        )

    @staticmethod
    def _seed_p6_audio(
        repo: Path, *, batch: str = "approved_by_owner", cue: str = "approved_by_owner"
    ) -> None:
        stage = repo / "assets-source/audio/p6-sfx/staging"
        ogg_sha = write_bytes(stage / "blunderbuss-boom.ogg", b"OggS-boom")
        mp3_sha = write_bytes(stage / "blunderbuss-boom.mp3", b"ID3-boom")
        write_json(
            stage / "provenance.json",
            {
                "approval_status": batch,
                "cues": [
                    {
                        "id": "blunderbuss-boom",
                        "approval_status": cue,
                        "derivatives": {
                            "ogg": {"file": "blunderbuss-boom.ogg", "sha256": ogg_sha},
                            "mp3": {"file": "blunderbuss-boom.mp3", "sha256": mp3_sha},
                        },
                    }
                ],
            },
        )

    def _assert_nothing_promoted(self, public_dir: Path) -> None:
        promoted = [p for p in public_dir.rglob("*") if p.is_file()] if public_dir.exists() else []
        self.assertEqual(promoted, [])

    def test_p6_visual_promotion_gates_on_p6_signoff_and_verifies_hashes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._seed_p6_visuals(repo)

            with self.assertRaisesRegex(ValueError, "art-review-p6.md does not exist"):
                pa.promote_p6_visuals(repo, public_dir)
            self._p6_signoff(repo, approved=False)
            with self.assertRaisesRegex(ValueError, pa.APPROVAL_MARKER):
                pa.promote_p6_visuals(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

            self._p6_signoff(repo, approved=True)
            manifest = pa.promote_p6_visuals(repo, public_dir)
            self.assertEqual(manifest["models"]["sword"], "./assets/models/p6-weapons/sword.glb")
            self.assertEqual(
                manifest["models"]["spike_trap"], "./assets/models/p6-defenses/spike_trap.glb"
            )
            self.assertEqual(
                manifest["textures"]["p6-weapons/sword_baseColor.ktx2"],
                "./assets/textures/p6-weapons/sword_baseColor.ktx2",
            )
            unlisted_png = public_dir / "assets/textures/p6-weapons/sword_baseColor.png"
            self.assertFalse(unlisted_png.exists())
            self.assertEqual(pa.verify_promoted_manifest(public_dir), (True, 4))
            # Re-running is idempotent (own keys are not collisions).
            pa.promote_p6_visuals(repo, public_dir)
            self.assertEqual(pa.verify_promoted_manifest(public_dir), (True, 4))

    def test_p6_visual_promotion_rejects_tampered_missing_sha_and_name_collision(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._p6_signoff(repo, approved=True)
            self._seed_p6_visuals(repo)
            (repo / "assets-source/p6-defenses/glb/spike_trap.glb").write_bytes(b"TAMPERED")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                pa.promote_p6_visuals(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

            self._seed_p6_visuals(repo)
            fam_manifest = repo / "assets-source/p6-weapons/manifest.json"
            payload = json.loads(fam_manifest.read_text(encoding="utf-8"))
            del payload["textures"][0]["sha256"]
            write_json(fam_manifest, payload)
            with self.assertRaisesRegex(ValueError, "has no sha256"):
                pa.promote_p6_visuals(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

            self._seed_p6_visuals(repo)
            write_json(
                public_dir / "assets/manifest.json",
                {
                    "schema_version": 1,
                    "textures": {"weapons/sword_baseColor.ktx2": "./assets/x.ktx2"},
                    "files": {},
                },
            )
            with self.assertRaisesRegex(ValueError, "collides with promoted texture"):
                pa.promote_p6_visuals(repo, public_dir)

    def test_p6_ui_promotion_gates_on_signoff_and_batch_approval(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._seed_p6_ui(repo, approval="approved_by_owner")
            self._p6_signoff(repo, approved=False)
            with self.assertRaisesRegex(ValueError, pa.APPROVAL_MARKER):
                pa.promote_p6_ui(repo, public_dir)

            self._p6_signoff(repo, approved=True)
            self._seed_p6_ui(repo, approval="pending_owner_review")
            with self.assertRaisesRegex(ValueError, "not approved_by_owner"):
                pa.promote_p6_ui(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

            self._seed_p6_ui(repo, approval="approved_by_owner")
            manifest = pa.promote_p6_ui(repo, public_dir)
            self.assertEqual(manifest["ui"]["atlasImageP6"], "./assets/ui/war-chest-icons-p6.png")
            self.assertEqual(manifest["ui"]["atlasMetaP6"], "./assets/ui/war-chest-icons-p6.json")
            self.assertNotIn("atlasImage", manifest["ui"])
            self.assertEqual(pa.verify_promoted_manifest(public_dir), (True, 2))

    def test_p6_ui_promotion_rejects_tampered_cutout_or_atlas(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._p6_signoff(repo, approved=True)
            self._seed_p6_ui(repo, approval="approved_by_owner")
            (repo / "assets-source/p6-ui/originals/cutouts/sword.png").write_bytes(b"TAMPERED")
            with self.assertRaisesRegex(ValueError, "P6 cutout SHA-256 mismatch"):
                pa.promote_p6_ui(repo, public_dir)

            self._seed_p6_ui(repo, approval="approved_by_owner")
            (repo / "assets-source/p6-ui/atlas/war-chest-icons-p6.png").write_bytes(b"TAMPERED")
            with self.assertRaisesRegex(ValueError, "P6 atlas image SHA-256 mismatch"):
                pa.promote_p6_ui(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

    def test_p6_audio_promotion_gates_on_batch_and_cue_approval(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._seed_p6_audio(repo, batch="pending_owner_review")
            with self.assertRaisesRegex(ValueError, "batch is not approved_by_owner"):
                pa.promote_p6_audio(repo, public_dir)
            self._seed_p6_audio(repo, cue="pending_owner_review")
            with self.assertRaisesRegex(ValueError, "cue 'blunderbuss-boom' is not approved"):
                pa.promote_p6_audio(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

            self._seed_p6_audio(repo)
            manifest = pa.promote_p6_audio(repo, public_dir)
            self.assertEqual(
                manifest["audio"]["sfx"]["blunderbuss-boom"],
                {
                    "ogg": "./assets/audio/sfx/blunderbuss-boom.ogg",
                    "mp3": "./assets/audio/sfx/blunderbuss-boom.mp3",
                },
            )
            self.assertEqual(pa.verify_promoted_manifest(public_dir), (True, 2))

    def test_p6_audio_promotion_rejects_tampered_derivative_and_p4_id_collision(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._seed_p6_audio(repo)
            (repo / "assets-source/audio/p6-sfx/staging/blunderbuss-boom.mp3").write_bytes(b"X")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                pa.promote_p6_audio(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

            self._seed_p6_audio(repo)
            write_json(
                repo / "assets-source/audio/sfx/staging/provenance.json",
                {"approval_status": "approved_by_owner", "cues": [{"id": "blunderbuss-boom"}]},
            )
            with self.assertRaisesRegex(ValueError, "collides with a P4 cue id"):
                pa.promote_p6_audio(repo, public_dir)
            self._assert_nothing_promoted(public_dir)

    def test_p4_audio_rerun_preserves_p6_sfx_cues(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            public_dir = repo / "public"
            self._seed_audio_fixture(
                repo, sfx_approval="approved_by_owner", music_approval="approved_by_owner"
            )
            self._seed_p6_audio(repo)
            pa.promote_audio(repo, public_dir)
            pa.promote_p6_audio(repo, public_dir)
            manifest = pa.promote_audio(repo, public_dir)
            self.assertEqual(set(manifest["audio"]["sfx"]), {"hand-grab", "blunderbuss-boom"})
            self.assertIn("tavern-war-room", manifest["audio"]["music"])
            self.assertEqual(pa.verify_promoted_manifest(public_dir), (True, 4))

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
