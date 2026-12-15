"""Offline integration coverage for archive and public sync using an in-memory Drive."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import tempfile
import unittest
import base64
from contextlib import closing, redirect_stdout
from io import StringIO
from pathlib import Path
from typing import Any
from unittest.mock import patch

from scripts.dsh_drive import cli
from scripts.dsh_drive.archive import Archive
from scripts.dsh_drive.drive import DriveConflictError, DriveNotFoundError, DriveSafetyError
from scripts.dsh_drive.sync import PublicSync, SyncNetworkError


FOLDER_MIME = "application/vnd.google-apps.folder"
BINARY_MIME = "application/octet-stream"


class MemoryDrive:
    """Drive double that shares one remote tree and can simulate an outage."""

    def __init__(self, *, mode: str = "sync") -> None:
        self.items: dict[str, dict[str, Any]] = {}
        self.content: dict[str, bytes] = {}
        self.roots: dict[str, str] = {}
        self.mode = mode
        self.available = True
        self._next_id = 1
        self._clock = 1

    def _online(self) -> None:
        if not self.available:
            raise ConnectionError("simulated Drive outage")

    def _id(self) -> str:
        value = f"memory-{self._next_id}"
        self._next_id += 1
        return value

    def _metadata(self, item_id: str) -> dict[str, Any]:
        value = dict(self.items[item_id])
        value["parents"] = list(value.get("parents", []))
        value["appProperties"] = dict(value.get("appProperties", {}))
        return value

    def _kind(self, item_id: str) -> str | None:
        if item_id in self.roots.values():
            return next(kind for kind, root_id in self.roots.items() if root_id == item_id)
        pending = list(self.items[item_id].get("parents", []))
        visited: set[str] = set()
        while pending:
            parent_id = pending.pop()
            if parent_id in visited:
                continue
            visited.add(parent_id)
            for kind, root_id in self.roots.items():
                if parent_id == root_id:
                    return kind
            parent = self.items.get(parent_id)
            if parent is not None:
                pending.extend(parent.get("parents", []))
        return None

    def ensure_folder(self, parent: str, name: str) -> str:
        self._online()
        for item_id, item in self.items.items():
            if (
                item.get("name") == name
                and parent in item.get("parents", [])
                and item.get("mimeType") == FOLDER_MIME
                and not item.get("trashed")
            ):
                if self.mode == "backup" and parent == "root":
                    self.roots["archive"] = item_id
                return item_id
        if parent != "root":
            parent_meta = self.items.get(parent)
            if parent_meta is None or parent_meta.get("mimeType") != FOLDER_MIME or parent_meta.get("trashed"):
                raise DriveSafetyError("invalid fake folder parent")
        item_id = self._id()
        self.items[item_id] = {
            "id": item_id,
            "name": name,
            "mimeType": FOLDER_MIME,
            "parents": [parent],
            "trashed": False,
            "modifiedTime": self._modified_time(),
        }
        if self.mode == "backup" and parent == "root":
            self.roots["archive"] = item_id
        return item_id

    def validate_roots(self) -> None:
        self._online()
        if self.mode == "backup":
            if set(self.roots) != {"archive"}:
                raise DriveSafetyError("backup fake may configure only the archive root")
            root = self.items.get(self.roots["archive"])
            if (
                root is None
                or root.get("mimeType") != FOLDER_MIME
                or root.get("trashed")
                or root.get("parents") != ["root"]
            ):
                raise DriveSafetyError("fake archive root is not a direct My Drive child")
            return
        if set(self.roots) != {"public", "archive"} or self.roots["public"] == self.roots["archive"]:
            raise DriveSafetyError("fake roots must be configured and separate")
        for root_id in self.roots.values():
            item = self.items.get(root_id)
            if item is None or item.get("mimeType") != FOLDER_MIME or item.get("trashed"):
                raise DriveSafetyError("fake root is not an active folder")
        for root_id, other_root_id in (
            (self.roots["public"], self.roots["archive"]),
            (self.roots["archive"], self.roots["public"]),
        ):
            pending = list(self.items[root_id].get("parents", []))
            visited: set[str] = set()
            while pending:
                parent_id = pending.pop()
                if parent_id == other_root_id:
                    raise DriveSafetyError("fake roots are nested")
                if parent_id in visited or parent_id == "root":
                    continue
                visited.add(parent_id)
                parent = self.items.get(parent_id)
                if parent is not None:
                    pending.extend(parent.get("parents", []))

    def list_children(self, parent: str) -> list[dict[str, Any]]:
        self._online()
        return [
            self._metadata(item_id)
            for item_id, item in self.items.items()
            if parent in item.get("parents", [])
        ]

    def get_file(self, file_id: str) -> dict[str, Any]:
        self._online()
        if file_id not in self.items:
            raise DriveNotFoundError("The requested Drive item is not API-visible (HTTP 404).", status=404)
        return self._metadata(file_id)

    def upload(
        self,
        parent: str,
        name: str,
        path: Path,
        *,
        file_id: str | None = None,
    ) -> dict[str, Any]:
        self._online()
        data = Path(path).read_bytes()
        if parent not in self.items or self.items[parent].get("mimeType") != FOLDER_MIME:
            raise DriveSafetyError("fake upload parent is not a folder")
        if file_id is None:
            for item in self.items.values():
                if item.get("name") == name and parent in item.get("parents", []) and not item.get("trashed"):
                    raise DriveConflictError("same-name fake Drive file exists")
            file_id = self._id()
            self.items[file_id] = {
                "id": file_id,
                "name": name,
                "mimeType": BINARY_MIME,
                "parents": [parent],
                "trashed": False,
            }
        else:
            current = self.items.get(file_id)
            if current is None or current.get("trashed"):
                raise DriveSafetyError("fake update target is missing or trashed")
            if current.get("name") != name or parent not in current.get("parents", []):
                raise DriveConflictError("fake update target name or parent changed")
        self.content[file_id] = data
        self._clock += 1
        item = self.items[file_id]
        item.update(
            {
                "size": str(len(data)),
                "md5Checksum": hashlib.md5(data, usedforsecurity=False).hexdigest(),
                "modifiedTime": self._modified_time(),
                "trashed": False,
            }
        )
        return self._metadata(file_id)

    def download(self, file_id: str, path: Path) -> None:
        metadata = self.get_file(file_id)
        if Path(path).exists():
            raise DriveConflictError("fake download target already exists")
        kind = self._kind(file_id)
        if metadata.get("trashed") and kind != "archive":
            raise DriveSafetyError("fake only downloads trashed archive items")
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_bytes(self.content[file_id])

    def trash(self, file_id: str) -> None:
        self._online()
        if file_id not in self.items:
            raise DriveNotFoundError("The requested Drive item is not API-visible (HTTP 404).", status=404)
        if self._kind(file_id) != "public" or file_id == self.roots.get("public"):
            raise DriveSafetyError("fake trash is limited to the public tree")
        self.items[file_id]["trashed"] = True
        self.items[file_id]["modifiedTime"] = self._modified_time()

    def _modified_time(self) -> str:
        self._clock += 1
        return f"2026-12-14T00:00:{self._clock % 60:02d}Z"

    def about(self) -> dict[str, Any]:
        self._online()
        return {"user": {"displayName": "offline acceptance"}, "storageQuota": {"limit": "1000000"}}


class DriveArchiveSyncIntegrationTests(unittest.TestCase):
    def test_backup_cli_archive_full_chain_is_offline_and_preserves_original(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary).resolve()
            source_root = base / "private-source"
            source_root.mkdir()
            source_file = source_root / "notes.txt"
            source_file.write_text("private source stays local", encoding="utf-8")
            config_path = base / "drive-config.json"
            config_path.write_text("{}", encoding="utf-8")
            config = {
                "mode": "backup",
                "state_dir": str(base / "archive-state"),
                "drive": {},
                "archive": {
                    "key_env": "DSH_OFFLINE_ARCHIVE_KEY",
                    "developer_roots": [{"name": "offline", "path": str(source_root)}],
                    "folder_name": "DSH offline archive",
                    "retry_limit": 1,
                    "batch_size": 20,
                },
            }
            config_path.write_text(json.dumps(config), encoding="utf-8")
            drive = MemoryDrive(mode="backup")
            key = base64.b64encode(os.urandom(32)).decode("ascii")

            with patch.dict(os.environ, {"DSH_OFFLINE_ARCHIVE_KEY": key}), patch.object(
                cli, "_authorize", return_value=drive
            ), patch.object(cli, "_drive_factory", side_effect=lambda _config: lambda: drive):
                with redirect_stdout(StringIO()):
                    init_result = cli.main(["--config", str(config_path), "init"])
                self.assertEqual(init_result, 0)
                saved_config = json.loads(config_path.read_text(encoding="utf-8"))
                self.assertEqual(saved_config["mode"], "backup")
                self.assertNotIn("public", saved_config)
                archive_root_id = saved_config["archive"]["root_id"]
                self.assertEqual(drive.roots, {"archive": archive_root_id})

                drive.available = False
                offline_output = StringIO()
                with redirect_stdout(offline_output):
                    offline_result = cli.main(["--config", str(config_path), "once"])
                self.assertEqual(offline_result, 2)
                offline_json = json.loads(offline_output.getvalue())
                self.assertIn(
                    "drive_roots_unavailable",
                    {alert["code"] for alert in offline_json["archive"]["alerts"]},
                )
                self.assertGreaterEqual(offline_json["archive"]["pending"], 1)

                drive.available = True
                online_output = StringIO()
                with redirect_stdout(online_output):
                    online_result = cli.main(["--config", str(config_path), "once"])
                self.assertEqual(online_result, 0)
                online_json = json.loads(online_output.getvalue())
                self.assertGreaterEqual(online_json["archive"]["uploaded"], 1)
                self.assertEqual(online_json["archive"]["pending"], 0)
                self.assertEqual(source_file.read_text(encoding="utf-8"), "private source stays local")

                destination = base / "isolated-restore"
                destination.mkdir()
                with redirect_stdout(StringIO()):
                    restore_result = cli.main(
                        ["--config", str(config_path), "restore", "--destination", str(destination)]
                    )
                self.assertEqual(restore_result, 0)
                restored_file = destination / "developer-offline" / "notes.txt"
                self.assertEqual(restored_file.read_text(encoding="utf-8"), "private source stays local")
                self.assertEqual(source_file.read_text(encoding="utf-8"), "private source stays local")

    def test_archive_retry_retention_and_public_withdrawal_are_independent(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary).resolve()
            drive = MemoryDrive()
            public_root_id = drive.ensure_folder("root", "DSH Public")
            archive_root_id = drive.ensure_folder("root", "DSH Archive")
            drive.roots = {"public": public_root_id, "archive": archive_root_id}

            tenant_root = base / "tenant-data"
            tenant_dir = tenant_root / "42"
            attachments = tenant_dir / "attachments"
            attachments.mkdir(parents=True)
            historical_attachment = attachments / "historical.png"
            historical_attachment.write_bytes(b"archived historical attachment")
            database = tenant_dir / "tenant-42.sqlite3"
            with closing(sqlite3.connect(database)) as connection:
                connection.execute("CREATE TABLE entries (id INTEGER PRIMARY KEY, value TEXT NOT NULL)")
                connection.execute("INSERT INTO entries(value) VALUES ('archived row')")
                connection.commit()
            developer_source = base / "developer-data"
            developer_source.mkdir()
            ordinary_file = developer_source / "notes.txt"
            ordinary_file.write_text("ordinary business file", encoding="utf-8")

            archive_config = {
                "state_dir": str(base / "archive-state"),
                "archive": {
                    "root_id": archive_root_id,
                    "key_env": "DSH_TEST_ARCHIVE_KEY",
                    "tenants_root": str(tenant_root),
                    "developer_roots": [{"name": "workspace", "path": str(developer_source)}],
                },
            }
            archive_key = base64.b64encode(os.urandom(32)).decode("ascii")
            with patch.dict(os.environ, {"DSH_TEST_ARCHIVE_KEY": archive_key}):
                archive = Archive(archive_config, drive)
            try:
                self.assertGreaterEqual(archive.scan(), 3)
                drive.available = False
                offline_result = archive.run(limit=50)
                self.assertIn("drive_unavailable", {alert.get("code") for alert in offline_result["alerts"]})
                self.assertGreaterEqual(offline_result["pending"], 3)
                drive.available = True

                first = archive.run(limit=50)
                self.assertEqual(first["failed"], 0)
                self.assertEqual(first["pending"], 0)
                self.assertGreaterEqual(first["uploaded"], 3)
                remote_ids_after_first_run = set(drive.items)
                repeated = archive.run(limit=50)
                self.assertEqual(repeated["uploaded"], 0)
                self.assertEqual(set(drive.items), remote_ids_after_first_run)

                first_restore = base / "restore-before-delete"
                first_restore.mkdir()
                archive.restore(first_restore)
                self.assertEqual(
                    (first_restore / "tenant-42" / "attachments" / "historical.png").read_bytes(),
                    b"archived historical attachment",
                )
                self.assertEqual(
                    (first_restore / "developer-workspace" / "notes.txt").read_text(encoding="utf-8"),
                    "ordinary business file",
                )
                restored_database = first_restore / "tenant-42" / "tenant-42.sqlite3"
                with closing(sqlite3.connect(restored_database)) as connection:
                    self.assertEqual(connection.execute("SELECT value FROM entries").fetchone(), ("archived row",))

                attachment_blob_id = next(
                    item_id
                    for item_id, payload in drive.content.items()
                    if payload == b"archived historical attachment" and drive._kind(item_id) == "archive"
                )
                historical_attachment.unlink()
                archive.scan()
                archive.run(limit=50)
                self.assertFalse(drive.get_file(attachment_blob_id)["trashed"])

                second_restore = base / "restore-after-delete"
                second_restore.mkdir()
                second_result = archive.restore(second_restore)
                self.assertEqual(second_result["omitted_source_missing"], 1)
                self.assertFalse((second_restore / "tenant-42" / "attachments" / "historical.png").exists())
                self.assertTrue((second_restore / "developer-workspace" / "notes.txt").is_file())
                self.assertTrue((second_restore / "tenant-42" / "tenant-42.sqlite3").is_file())
            finally:
                archive.close()

            developer_public = base / "developer-public"
            service_public = base / "service-public"
            developer_public.mkdir()
            service_public.mkdir()
            demo_png = developer_public / "demo.png"
            demo_png.write_bytes(
                base64.b64decode(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yNioAAAAASUVORK5CYII="
                )
            )
            shared_config = {
                "mode": "sync",
                "public": {"role": "developer", "local_root": str(developer_public), "root_id": public_root_id,
                           "content_class": "public"},
                "archive": {"root_id": archive_root_id, "tenants_root": str(tenant_root),
                            "developer_roots": [{"name": "workspace", "path": str(developer_source)}]},
            }
            developer_sync = PublicSync(
                {**shared_config, "state_dir": str(base / "developer-sync-state")}, drive, sleeper=lambda _: None
            )
            service_sync = PublicSync(
                {
                    **shared_config,
                    "state_dir": str(base / "service-sync-state"),
                    "public": {**shared_config["public"], "role": "service", "local_root": str(service_public)},
                },
                drive,
                sleeper=lambda _: None,
            )
            developer_sync.bind_root()
            service_sync.bind_root()
            drive.available = False
            with self.assertRaises(SyncNetworkError):
                developer_sync.once()
            drive.available = True
            developer_sync.once()
            service_sync.once()
            self.assertEqual((service_public / "demo.png").read_bytes(), demo_png.read_bytes())
            published = next(
                item for item in drive.list_children(public_root_id) if item.get("name") == "demo.png"
            )

            demo_png.unlink()
            developer_sync.once()
            service_sync.once()
            self.assertTrue(drive.get_file(published["id"])["trashed"])
            self.assertFalse((service_public / "demo.png").exists())
            self.assertFalse(drive.get_file(attachment_blob_id)["trashed"])


if __name__ == "__main__":
    unittest.main()
