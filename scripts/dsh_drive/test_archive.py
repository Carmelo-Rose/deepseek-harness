"""Archive behavior tests use only local files and a fake Drive client."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    from .archive import Archive, ArchiveError
except ImportError:
    from archive import Archive, ArchiveError


class FakeDrive:
    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.directory.mkdir(parents=True, exist_ok=True)
        self.folders = {
            "archive-root": {"id": "archive-root", "name": "root", "mimeType": "application/vnd.google-apps.folder",
                             "parents": [], "trashed": False}
        }
        self.files: dict[str, dict] = {}
        self.next_id = 0

    def ensure_folder(self, parent: str, name: str) -> str:
        for folder in self.folders.values():
            if folder.get("parents") == [parent] and folder["name"] == name:
                return folder["id"]
        self.next_id += 1
        file_id = f"folder-{self.next_id}"
        self.folders[file_id] = {"id": file_id, "name": name,
                                 "mimeType": "application/vnd.google-apps.folder",
                                 "parents": [parent], "trashed": False}
        return file_id

    def list_children(self, parent: str) -> list[dict]:
        return [dict(row) for row in (*self.folders.values(), *self.files.values())
                if parent in row.get("parents", [])]

    def upload(self, parent: str, name: str, path: Path, *, file_id: str | None = None) -> dict:
        target_id = file_id
        if target_id is None:
            self.next_id += 1
            target_id = f"file-{self.next_id}"
        destination = self.directory / target_id
        shutil.copyfile(path, destination)
        digest = hashlib.md5(usedforsecurity=False)
        with destination.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
        metadata = {"id": target_id, "name": name, "mimeType": "application/octet-stream",
                    "md5Checksum": digest.hexdigest(), "size": str(destination.stat().st_size),
                    "modifiedTime": "2026-12-14T00:00:00Z", "trashed": False, "parents": [parent]}
        self.files[target_id] = metadata
        return dict(metadata)

    def download(self, file_id: str, path: Path) -> None:
        if path.exists():
            raise FileExistsError(path)
        shutil.copyfile(self.directory / file_id, path)


class ArchiveTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.tenant_root = self.base / "tenants"
        self.tenant_root.mkdir()
        self.drive = FakeDrive(self.base / "fake-drive")
        self.key = "47" * 32
        self.environment = patch.dict(os.environ, {"DSH_TEST_ARCHIVE_KEY": self.key})
        self.environment.start()
        self.addCleanup(self.environment.stop)

    def config(self, *, state_dir: Path | None = None) -> dict:
        return {
            "state_dir": str(state_dir or self.base / "archive-state"),
            "archive": {
                "root_id": "archive-root",
                "key_env": "DSH_TEST_ARCHIVE_KEY",
                "tenants_root": str(self.tenant_root),
                "unified_storage_root": None,
                "developer_roots": [],
                "retry_limit": 1,
            },
        }

    def tenant(self, *parts: str) -> Path:
        result = self.tenant_root / "tenant-a" / Path(*parts)
        result.parent.mkdir(parents=True, exist_ok=True)
        return result

    def test_offline_scan_persists_encrypted_queue_without_drive_calls(self) -> None:
        source = self.tenant("workspaces", "w1", "notes.md")
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text("local note", encoding="utf-8")
        archive = Archive(self.config(), None)
        self.addCleanup(archive.close)

        self.assertEqual(archive.scan(), 1)
        status = archive.status()
        self.assertEqual(status["queued"], 1)
        self.assertEqual(archive.run(limit=1)["alerts"][0]["code"], "drive_unavailable")
        state = (self.base / "archive-state" / "archive-state.sqlite3").read_bytes()
        self.assertNotIn(source.name.encode(), state)
        self.assertNotIn(str(source).encode(), state)

    def test_sensitive_sqlite_and_attachment_restore_from_versioned_manifest(self) -> None:
        database = self.tenant("sessions", "session.sqlite3")
        database.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(database)
        connection.execute("CREATE TABLE private_values (value TEXT)")
        connection.execute("INSERT INTO private_values VALUES ('known-sensitive-value')")
        connection.commit()
        connection.close()
        attachment = self.tenant("attachments", "v1", "files", "aa", "b" * 64, "photo.png")
        attachment.parent.mkdir(parents=True, exist_ok=True)
        attachment.write_bytes(b"\x89PNG\r\n\x1a\noriginal media bytes")
        generated_image = self.tenant("attachments", "v1", "objects", "bb", "d" * 64)
        generated_image.parent.mkdir(parents=True, exist_ok=True)
        generated_image.write_bytes(b"\x89PNG\r\n\x1a\ngenerated image bytes")
        file_object = self.tenant("file-objects", "aa", "c" * 64)
        file_object.parent.mkdir(parents=True, exist_ok=True)
        file_object.write_bytes(b"opaque hash-addressed object")
        nested_file_object = self.tenant("attachments", "v1", "file-objects", "ab", "e" * 64)
        nested_file_object.parent.mkdir(parents=True, exist_ok=True)
        nested_file_object.write_bytes(b"%PDF-1.4 test data")

        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        self.assertEqual(archive.scan(), 5)
        result = archive.run(limit=10)
        self.assertEqual(result["uploaded"], 5)
        self.assertEqual(result["manifest_version"], 1)

        object_rows = [row for row in self.drive.files.values()
                       if re.fullmatch(r"[0-9a-f]{64}\.(?:blob|dshenc|png|jpg|webp|gif|bmp|tif|avif)",
                                       row["name"])]
        self.assertEqual(len(object_rows), 5)
        raw_objects = [row for row in object_rows if row["name"].endswith(".png")]
        encrypted_objects = [row for row in object_rows if row["name"].endswith(".dshenc")]
        self.assertEqual(len(raw_objects), 2)
        self.assertEqual(len(encrypted_objects), 3)
        self.assertEqual({(self.drive.directory / row["id"]).read_bytes() for row in raw_objects},
                         {attachment.read_bytes(), generated_image.read_bytes()})
        self.assertTrue(all(b"known-sensitive-value" not in (self.drive.directory / row["id"]).read_bytes()
                            for row in encrypted_objects))
        self.assertTrue(all(file_object.read_bytes() not in (self.drive.directory / row["id"]).read_bytes()
                            for row in encrypted_objects))
        self.assertTrue(all(nested_file_object.read_bytes() not in (self.drive.directory / row["id"]).read_bytes()
                            for row in encrypted_objects))

        destination = self.base / "restore"
        destination.mkdir()
        restored = archive.restore(destination)
        self.assertEqual(restored["restored"], 5)
        restored_attachment = destination / "tenant-tenant-a" / "attachments" / "v1" / "files" / "aa" / ("b" * 64) / "photo.png"
        self.assertEqual(restored_attachment.read_bytes(), attachment.read_bytes())
        restored_generated_image = destination / "tenant-tenant-a" / "attachments" / "v1" / "objects" / "bb" / ("d" * 64)
        self.assertEqual(restored_generated_image.read_bytes(), generated_image.read_bytes())
        restored_file_object = destination / "tenant-tenant-a" / "file-objects" / "aa" / ("c" * 64)
        self.assertEqual(restored_file_object.read_bytes(), file_object.read_bytes())
        restored_nested_object = destination / "tenant-tenant-a" / "attachments" / "v1" / "file-objects" / "ab" / ("e" * 64)
        self.assertEqual(restored_nested_object.read_bytes(), nested_file_object.read_bytes())
        restored_database = destination / "tenant-tenant-a" / "sessions" / "session.sqlite3"
        connection = sqlite3.connect(restored_database)
        value = connection.execute("SELECT value FROM private_values").fetchone()[0]
        connection.close()
        self.assertEqual(value, "known-sensitive-value")

    def test_pending_change_does_not_replace_last_archived_version(self) -> None:
        original = self.tenant("workspaces", "w1", "notes.pdf")
        original.parent.mkdir(parents=True, exist_ok=True)
        original.write_bytes(b"version one")
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        archive.scan()
        archive.run(limit=10)

        original.write_bytes(b"version two")
        new_file = self.tenant("workspaces", "w1", "new.pdf")
        new_file.write_bytes(b"new file")
        archive.scan()
        batch = archive.run(limit=1)
        self.assertEqual(batch["processed"], 1)
        destination = self.base / "restore-old-version"
        destination.mkdir()
        archive.restore(destination)
        restored_original = destination / "tenant-tenant-a" / "workspaces" / "w1" / "notes.pdf"
        self.assertEqual(restored_original.read_bytes(), b"version one")
        restored_new = destination / "tenant-tenant-a" / "workspaces" / "w1" / "new.pdf"
        self.assertEqual(restored_new.read_bytes(), b"new file")
        self.assertEqual(archive.status()["queued"], 1)

    def test_equal_priority_items_use_stable_token_order(self) -> None:
        first = self.tenant("workspaces", "w1", "a.pdf")
        first.parent.mkdir(parents=True, exist_ok=True)
        first.write_bytes(b"first")
        second = self.tenant("workspaces", "w1", "b.pdf")
        second.write_bytes(b"second")
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        archive.scan()

        state = sqlite3.connect(self.base / "archive-state" / "archive-state.sqlite3")
        try:
            state.execute("UPDATE items SET updated=1 WHERE state='pending'")
            state.commit()
        finally:
            state.close()
        expected_first = min(
            ((archive._path_token("tenant-tenant-a", "workspaces/w1/a.pdf"), first),
             (archive._path_token("tenant-tenant-a", "workspaces/w1/b.pdf"), second)),
            key=lambda item: item[0],
        )[1]

        archive.run(limit=1)
        destination = self.base / "restore-stable-order"
        destination.mkdir()
        archive.restore(destination)

        restored_first = destination / "tenant-tenant-a" / "workspaces" / "w1" / expected_first.name
        self.assertTrue(restored_first.exists())
        self.assertEqual(archive.status()["queued"], 1)

    def test_deleted_source_is_retained_but_omitted_from_quarantine_restore(self) -> None:
        source = self.tenant("workspaces", "w1", "deleted.pdf")
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_bytes(b"archive retained")
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        archive.scan()
        archive.run(limit=10)
        source.unlink()
        archive.run(limit=10)

        destination = self.base / "restore-deleted"
        destination.mkdir()
        result = archive.restore(destination)
        self.assertEqual(result["omitted_source_missing"], 1)
        self.assertFalse((destination / "tenant-tenant-a" / "workspaces" / "w1" / "deleted.pdf").exists())
        restored_metadata = (destination / "ARCHIVE-RESTORE.json").read_text(encoding="utf-8")
        self.assertIn('"source_present": false', restored_metadata)

    def test_conflicting_cloud_object_is_not_overwritten_and_remains_queued(self) -> None:
        source = self.tenant("workspaces", "w1", "record.txt")
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_bytes(b"version 1")
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        archive.scan()
        archive.run(limit=10)

        source.write_bytes(b"version 2")
        archive.run(limit=10)
        target_name = archive._content_token(hashlib.sha256(b"version 2").hexdigest()) + ".txt"
        target = next(row for row in self.drive.files.values() if row["name"] == target_name)
        target_path = self.drive.directory / target["id"]
        target_path.write_bytes(b"tampered!")
        state = sqlite3.connect(self.base / "archive-state" / "archive-state.sqlite3")
        try:
            state.execute("DELETE FROM blobs WHERE object_name=?", (target_name,))
            state.commit()
        finally:
            state.close()

        source.write_bytes(b"version 1")
        archive.run(limit=10)
        source.write_bytes(b"version 2")
        result = archive.run(limit=10)

        self.assertEqual(target_path.read_bytes(), b"tampered!")
        self.assertGreaterEqual(result["pending"], 1)
        self.assertIn("cloud_object_conflict", {alert["code"] for alert in result["alerts"]})
        self.assertIn("cloud_object_conflict", {alert["code"] for alert in archive.status()["alerts"]})

    def test_restore_does_not_create_a_missing_cloud_manifest_folder(self) -> None:
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        destination = self.base / "restore-without-manifest-folder"
        destination.mkdir()
        folder_count = len(self.drive.folders)

        with self.assertRaises(ArchiveError):
            archive.restore(destination)

        self.assertEqual(len(self.drive.folders), folder_count)

    def test_missing_tenant_root_is_reported_as_run_failure(self) -> None:
        config = self.config()
        config["archive"]["tenants_root"] = str(self.base / "missing-tenants")
        archive = Archive(config, self.drive)
        self.addCleanup(archive.close)

        result = archive.run(limit=100)

        self.assertGreater(result["failed"], 0)
        self.assertIn("scan_errors", {alert["code"] for alert in result["alerts"]})
        self.assertNotIn("sqlite_sidecars_snapshot_covered", {alert["code"] for alert in result["alerts"]})

    def test_unknown_root_files_and_runtime_named_business_paths_are_archived(self) -> None:
        paths = [
            self.tenant("legacy-root.json"),
            self.tenant("custom-business", "history.tmp"),
            self.tenant("workspaces", "w1", "cache", "cached-user-data.bin"),
            self.tenant("workspaces", "w1", "dist", "delivered-output.bin"),
            self.tenant("workspaces", "w1", "build", "saved-build.bin"),
            self.tenant("workspaces", "w1", "logs", "historical.log"),
            self.tenant("workspaces", "w1", ".git", "config"),
        ]
        for index, path in enumerate(paths):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(f"data-{index}".encode())
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)

        result = archive.run(limit=100)

        self.assertGreater(result["uploaded"], 0)
        destination = self.base / "restore-history"
        destination.mkdir()
        archive.restore(destination)
        for path in paths:
            relative = path.relative_to(self.tenant_root / "tenant-a")
            self.assertEqual(
                (destination / "tenant-tenant-a" / Path(*relative.parts)).read_bytes(),
                path.read_bytes(),
            )

    def test_sqlite_companions_are_snapshot_covered_but_orphan_suffix_files_are_kept(self) -> None:
        database = self.tenant("sessions", "live.sqlite3")
        database.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(database)
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("CREATE TABLE saved_values (value TEXT)")
        connection.execute("INSERT INTO saved_values VALUES ('committed wal row')")
        connection.commit()
        orphan = self.tenant("sessions", "orphan.wal")
        orphan.write_bytes(b"user data ending in .wal")

        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        try:
            result = archive.run(limit=10)
        finally:
            connection.close()

        self.assertEqual(result["uploaded"], 2)
        destination = self.base / "restore-wal"
        destination.mkdir()
        archive.restore(destination)
        restored_database = destination / "tenant-tenant-a" / "sessions" / "live.sqlite3"
        restored = sqlite3.connect(restored_database)
        try:
            self.assertEqual(
                restored.execute("SELECT value FROM saved_values").fetchone()[0],
                "committed wal row",
            )
        finally:
            restored.close()
        self.assertEqual(
            (destination / "tenant-tenant-a" / "sessions" / "orphan.wal").read_bytes(),
            orphan.read_bytes(),
        )

    def test_developer_sqlite_is_snapshotted_while_attachment_object_sidecar_is_preserved(self) -> None:
        developer_root = self.base / "developer"
        developer_database = developer_root / "attachments" / "v1" / "files" / "workspace.sqlite3"
        developer_database.parent.mkdir(parents=True, exist_ok=True)
        developer_connection = sqlite3.connect(developer_database)
        developer_connection.execute("PRAGMA journal_mode=WAL")
        developer_connection.execute("CREATE TABLE saved_values (value TEXT)")
        developer_connection.execute("INSERT INTO saved_values VALUES ('developer wal row')")
        developer_connection.commit()

        object_database = self.tenant("file-objects", "cc", "f" * 64)
        object_database.parent.mkdir(parents=True, exist_ok=True)
        object_connection = sqlite3.connect(object_database)
        object_connection.execute("PRAGMA journal_mode=WAL")
        object_connection.execute("CREATE TABLE saved_values (value TEXT)")
        object_connection.execute("INSERT INTO saved_values VALUES ('object wal row')")
        object_connection.commit()
        object_wal = Path(str(object_database) + "-wal")
        object_wal_bytes = object_wal.read_bytes()

        config = self.config()
        config["archive"]["developer_roots"] = [{"name": "code", "path": str(developer_root)}]
        archive = Archive(config, self.drive)
        self.addCleanup(archive.close)
        try:
            archive.run(limit=20)
        finally:
            developer_connection.close()
            object_connection.close()

        destination = self.base / "restore-sqlite-source-kinds"
        destination.mkdir()
        archive.restore(destination)
        restored_developer = destination / "developer-code" / "attachments" / "v1" / "files" / "workspace.sqlite3"
        developer_copy = sqlite3.connect(restored_developer)
        try:
            self.assertEqual(
                developer_copy.execute("SELECT value FROM saved_values").fetchone()[0],
                "developer wal row",
            )
        finally:
            developer_copy.close()

        restored_object = destination / "tenant-tenant-a" / "file-objects" / "cc" / ("f" * 64)
        restored_object_wal = Path(str(restored_object) + "-wal")
        self.assertEqual(restored_object_wal.read_bytes(), object_wal_bytes)
        object_copy = sqlite3.connect(restored_object)
        try:
            self.assertEqual(
                object_copy.execute("SELECT value FROM saved_values").fetchone()[0],
                "object wal row",
            )
        finally:
            object_copy.close()

    def test_state_cannot_be_reused_with_another_root_id(self) -> None:
        archive = Archive(self.config(), None)
        archive.close()
        changed = self.config()
        changed["archive"]["root_id"] = "another-root"
        with self.assertRaises(ArchiveError):
            Archive(changed, None)

    def test_restore_rejects_nonempty_destination(self) -> None:
        archive = Archive(self.config(), self.drive)
        self.addCleanup(archive.close)
        destination = self.base / "not-empty"
        destination.mkdir()
        (destination / "keep.txt").write_text("keep", encoding="utf-8")
        with self.assertRaises(ArchiveError):
            archive.restore(destination)


if __name__ == "__main__":
    unittest.main()
