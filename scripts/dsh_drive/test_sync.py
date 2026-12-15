"""Offline behavior tests for the standalone public media synchronizer."""

from __future__ import annotations

import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from typing import Any

from scripts.dsh_drive.sync import PublicSync, SyncError, SyncNetworkError


FOLDER_MIME = "application/vnd.google-apps.folder"
BINARY_MIME = "application/octet-stream"


class FakeDrive:
    def __init__(self) -> None:
        self.items: dict[str, dict[str, Any]] = {}
        self.content: dict[str, bytes] = {}
        self.available = True
        self.omit_from_list: set[str] = set()
        self._next_id = 0
        self._tick = 0
        self.public_root = self.ensure_folder("root", "public")
        self.archive_root = self.ensure_folder("root", "archive")
        self.upload_calls = 0
        self.trash_calls: list[str] = []

    def _online(self) -> None:
        if not self.available:
            raise ConnectionError("offline")

    def _new_id(self) -> str:
        self._next_id += 1
        return f"id-{self._next_id}"

    def _time(self) -> str:
        self._tick += 1
        return f"2026-12-14T00:00:{self._tick % 60:02d}Z"

    def _metadata(self, identifier: str) -> dict[str, Any]:
        return {**self.items[identifier], "parents": list(self.items[identifier].get("parents", []))}

    def validate_roots(self) -> None:
        self._online()
        for identifier in (self.public_root, self.archive_root):
            if self.items[identifier].get("mimeType") != FOLDER_MIME or self.items[identifier].get("trashed"):
                raise RuntimeError("invalid root")

    def ensure_folder(self, parent: str, name: str) -> str:
        self._online()
        for identifier, item in self.items.items():
            if item.get("name") == name and parent in item.get("parents", []) and item.get("mimeType") == FOLDER_MIME:
                return identifier
        identifier = self._new_id()
        self.items[identifier] = {
            "id": identifier,
            "name": name,
            "mimeType": FOLDER_MIME,
            "parents": [parent],
            "trashed": False,
            "modifiedTime": self._time(),
        }
        return identifier

    def list_children(self, parent: str) -> list[dict[str, Any]]:
        self._online()
        return [
            self._metadata(identifier)
            for identifier, item in self.items.items()
            if parent in item.get("parents", []) and identifier not in self.omit_from_list
        ]

    def get_file(self, file_id: str) -> dict[str, Any]:
        self._online()
        if file_id not in self.items:
            error = RuntimeError("not found")
            error.status = 404
            raise error
        return self._metadata(file_id)

    def upload(self, parent: str, name: str, path: Path, *, file_id: str | None = None) -> dict[str, Any]:
        self._online()
        self.upload_calls += 1
        data = Path(path).read_bytes()
        if file_id is None:
            if any(item.get("name") == name and parent in item.get("parents", []) and not item.get("trashed") for item in self.items.values()):
                raise RuntimeError("same-name file exists")
            file_id = self._new_id()
            self.items[file_id] = {
                "id": file_id,
                "name": name,
                "mimeType": BINARY_MIME,
                "parents": [parent],
                "trashed": False,
            }
        elif file_id not in self.items or self.items[file_id].get("trashed"):
            raise RuntimeError("invalid update ID")
        self.content[file_id] = data
        self.items[file_id].update(
            {
                "size": str(len(data)),
                "md5Checksum": hashlib.md5(data, usedforsecurity=False).hexdigest(),
                "modifiedTime": self._time(),
                "trashed": False,
            }
        )
        return self._metadata(file_id)

    def download(self, file_id: str, path: Path) -> None:
        self._online()
        if Path(path).exists():
            raise RuntimeError("download target exists")
        Path(path).write_bytes(self.content[file_id])

    def trash(self, file_id: str) -> None:
        self._online()
        self.trash_calls.append(file_id)
        self.items[file_id]["trashed"] = True
        self.items[file_id]["modifiedTime"] = self._time()

    def change_remote(self, file_id: str, content: bytes) -> None:
        self.content[file_id] = content
        self.items[file_id]["size"] = str(len(content))
        self.items[file_id]["md5Checksum"] = hashlib.md5(content, usedforsecurity=False).hexdigest()
        self.items[file_id]["modifiedTime"] = self._time()


class PublicSyncTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.base = Path(self.temporary.name)
        self.local_root = self.base / "public"
        self.local_root.mkdir()
        self.state_dir = self.base / "state"
        self.drive = FakeDrive()

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def make_sync(self, role: str = "developer", root: Path | None = None, state: Path | None = None) -> PublicSync:
        config = {
            "state_dir": str(state or self.state_dir),
            "public": {
                "role": role,
                "content_class": "public",
                "local_root": str(root or self.local_root),
                "root_id": self.drive.public_root,
                "retry_limit": 2,
                "retry_backoff_seconds": 0,
            },
            "archive": {"root_id": self.drive.archive_root},
        }
        sync = PublicSync(config, self.drive, sleeper=lambda _delay: None)
        sync.bind_root()
        return sync

    def test_developer_upload_and_service_read_only_mirror(self) -> None:
        developer = self.make_sync()
        (self.local_root / "photo.png").write_bytes(b"public image")
        developer.once()
        calls_after_publish = self.drive.upload_calls

        service_root = self.base / "service-media"
        service_root.mkdir()
        service = self.make_sync("service", service_root, self.base / "service-state")
        service.once()

        self.assertEqual((service_root / "photo.png").read_bytes(), b"public image")
        self.assertEqual(self.drive.upload_calls, calls_after_publish)
        self.assertEqual(self.drive.trash_calls, [])

    def test_drive_outage_keeps_pending_queue_and_still_runs_archive_callback(self) -> None:
        sync = self.make_sync()
        (self.local_root / "queued.bin").write_bytes(b"queued")
        self.drive.available = False
        archive_calls: list[str] = []

        with self.assertRaises(SyncNetworkError):
            sync.once(extra_cycle=lambda: archive_calls.append("ran"))

        self.assertEqual(archive_calls, ["ran"])
        self.assertEqual(sync.status()["pending_local_files"], ["queued.bin"])
        self.assertEqual(sync.status()["last_result"], "network_failure")
        self.assertEqual(self.drive.trash_calls, [])

    def test_missing_list_item_and_404_do_not_infer_remote_deletion(self) -> None:
        sync = self.make_sync()
        source = self.local_root / "kept.bin"
        source.write_bytes(b"keep")
        sync.once()
        file_id = next(identifier for identifier, item in self.drive.items.items() if item.get("name") == "kept.bin")

        self.drive.omit_from_list.add(file_id)
        sync.once()
        self.assertFalse(self.drive.items[file_id]["trashed"])
        self.assertEqual(source.read_bytes(), b"keep")

        self.drive.omit_from_list.clear()
        self.drive.items.pop(file_id)
        self.drive.content.pop(file_id)
        sync.once()
        self.assertEqual(source.read_bytes(), b"keep")
        self.assertEqual(sync.status()["tracked_files"], 1)
        self.assertNotIn(file_id, self.drive.trash_calls)

    def test_lost_root_marker_stops_before_any_remote_change(self) -> None:
        sync = self.make_sync()
        source = self.local_root / "asset.bin"
        source.write_bytes(b"asset")
        sync.once()
        file_id = next(identifier for identifier, item in self.drive.items.items() if item.get("name") == "asset.bin")
        sync.marker_path.unlink()

        with self.assertRaises(SyncError):
            sync.once()

        self.assertFalse(self.drive.items[file_id]["trashed"])
        with self.assertRaises(SyncError):
            sync.bind_root()

    def test_simultaneous_changes_keep_a_local_conflict_copy(self) -> None:
        sync = self.make_sync()
        source = self.local_root / "asset.png"
        source.write_bytes(b"base")
        sync.once()
        file_id = next(identifier for identifier, item in self.drive.items.items() if item.get("name") == "asset.png")
        source.write_bytes(b"developer edit")
        self.drive.change_remote(file_id, b"remote edit")

        sync.once()

        self.assertEqual(source.read_bytes(), b"remote edit")
        conflict_paths = list(self.local_root.glob("asset.conflict-local-*.png"))
        self.assertEqual(len(conflict_paths), 1)
        self.assertEqual(conflict_paths[0].read_bytes(), b"developer edit")
        remote_conflicts = [item for item in self.drive.items.values() if ".conflict-local-" in str(item.get("name"))]
        self.assertEqual(len(remote_conflicts), 1)
        conflict_id = remote_conflicts[0]["id"]
        self.assertEqual(self.drive.content[conflict_id], b"developer edit")

    def test_service_withdrawal_removes_only_its_mirror_copy(self) -> None:
        developer = self.make_sync()
        (self.local_root / "withdraw.bin").write_bytes(b"public")
        developer.once()
        file_id = next(identifier for identifier, item in self.drive.items.items() if item.get("name") == "withdraw.bin")

        service_root = self.base / "service-media"
        service_root.mkdir()
        service = self.make_sync("service", service_root, self.base / "service-state")
        service.once()
        original = self.base / "service-local-original.bin"
        original.write_bytes(b"retain")
        self.drive.items[file_id]["trashed"] = True
        service.once()

        self.assertFalse((service_root / "withdraw.bin").exists())
        self.assertEqual(original.read_bytes(), b"retain")
        self.assertTrue(self.drive.items[file_id]["trashed"])

    def test_service_moves_local_only_files_out_of_shared_root_without_uploading(self) -> None:
        service_root = self.base / "service-media"
        service_root.mkdir()
        (service_root / "operator-copy.bin").write_bytes(b"local only")
        service = self.make_sync("service", service_root, self.base / "service-state")

        service.once()

        self.assertFalse((service_root / "operator-copy.bin").exists())
        quarantined = list((self.base / "service-state" / "public-sync-quarantine").rglob("operator-copy.bin"))
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(quarantined[0].read_bytes(), b"local only")
        self.assertEqual(self.drive.upload_calls, 0)

    def test_public_and_archive_source_overlap_is_rejected(self) -> None:
        overlapping = self.local_root / "private"
        overlapping.mkdir()
        config = {
            "state_dir": str(self.state_dir),
            "public": {
                "role": "developer",
                "content_class": "public",
                "local_root": str(self.local_root),
                "root_id": self.drive.public_root,
            },
            "archive": {"root_id": self.drive.archive_root, "developer_roots": [{"name": "private", "path": str(overlapping)}]},
        }

        with self.assertRaises(SyncError):
            PublicSync(config, self.drive)

    def test_public_root_rejects_state_and_credential_overlap(self) -> None:
        base_config = {
            "state_dir": str(self.state_dir),
            "public": {
                "role": "developer",
                "content_class": "public",
                "local_root": str(self.local_root),
                "root_id": self.drive.public_root,
            },
            "archive": {"root_id": self.drive.archive_root},
        }
        state_overlap = {**base_config, "state_dir": str(self.local_root / "state")}
        credential_overlap = {
            **base_config,
            "drive": {"client_secrets_file": str(self.local_root / "client-secret.json")},
        }

        with self.assertRaises(SyncError):
            PublicSync(state_overlap, self.drive)
        with self.assertRaises(SyncError):
            PublicSync(credential_overlap, self.drive)

    @unittest.skipUnless(os.name == "nt", "P: is a Windows drive rule")
    def test_p_drive_public_root_is_rejected(self) -> None:
        config = {
            "state_dir": str(self.state_dir),
            "public": {
                "role": "developer",
                "content_class": "public",
                "local_root": "P:\\DSH\\public",
                "root_id": self.drive.public_root,
            },
            "archive": {"root_id": self.drive.archive_root},
        }

        with self.assertRaises(SyncError):
            PublicSync(config, self.drive)

    def test_remote_case_collision_aborts_before_writing_local_files(self) -> None:
        self.drive.upload(self.drive.public_root, "Brand.png", self._source("one"))
        self.drive.upload(self.drive.public_root, "brand.png", self._source("two"))
        sync = self.make_sync()

        with self.assertRaises(SyncError):
            sync.once()

        self.assertEqual({path.name for path in self.local_root.iterdir()}, {sync.marker_path.name})
        self.assertEqual(self.drive.trash_calls, [])

    def test_drive_rename_keeps_an_existing_local_target_as_a_conflict_copy(self) -> None:
        sync = self.make_sync()
        source = self.local_root / "old-name.bin"
        source.write_bytes(b"drive bytes")
        sync.once()
        file_id = next(identifier for identifier, item in self.drive.items.items() if item.get("name") == "old-name.bin")
        self.drive.items[file_id]["name"] = "new-name.bin"
        existing = self.local_root / "new-name.bin"
        existing.write_bytes(b"local bytes")

        sync.once()

        self.assertEqual(existing.read_bytes(), b"drive bytes")
        self.assertFalse(source.exists())
        conflict = list(self.local_root.glob("new-name.conflict-local-*.bin"))
        self.assertEqual(len(conflict), 1)
        self.assertEqual(conflict[0].read_bytes(), b"local bytes")

    def test_missing_public_root_is_not_recreated(self) -> None:
        sync = self.make_sync()
        sync.marker_path.unlink()
        self.local_root.rmdir()
        config = {
            "state_dir": str(self.base / "missing-root-state"),
            "public": {
                "role": "developer",
                "content_class": "public",
                "local_root": str(self.local_root),
                "root_id": self.drive.public_root,
            },
            "archive": {"root_id": self.drive.archive_root},
        }

        with self.assertRaises(SyncError):
            PublicSync(config, self.drive)
        self.assertFalse(self.local_root.exists())

    def test_hard_links_stop_a_complete_local_scan(self) -> None:
        source = self.local_root / "source.bin"
        source.write_bytes(b"linked")
        try:
            os.link(source, self.local_root / "alias.bin")
        except OSError as error:
            self.skipTest(f"hard links are unavailable: {error}")
        sync = self.make_sync()

        with self.assertRaises(SyncError):
            sync.once()

        self.assertEqual(self.drive.upload_calls, 0)
        self.assertEqual(self.drive.trash_calls, [])

    def test_changing_the_cloud_root_after_binding_is_rejected(self) -> None:
        sync = self.make_sync()
        replacement_root = self.drive.ensure_folder("root", "replacement-public")
        config = {
            "state_dir": str(self.state_dir),
            "public": {
                "role": "developer",
                "content_class": "public",
                "local_root": str(self.local_root),
                "root_id": replacement_root,
            },
            "archive": {"root_id": self.drive.archive_root},
        }
        replacement = PublicSync(config, self.drive)

        with self.assertRaises(SyncError):
            replacement.bind_root()
        self.assertTrue(sync.marker_path.is_file())

    def _source(self, contents: str) -> Path:
        path = self.base / f"source-{len(contents)}-{self.drive._next_id}.bin"
        path.write_text(contents, encoding="utf-8")
        return path


if __name__ == "__main__":
    unittest.main()
