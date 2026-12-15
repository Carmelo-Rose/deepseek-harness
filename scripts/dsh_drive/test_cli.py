"""Offline tests for the DSH Drive operations CLI orchestration."""

from __future__ import annotations

import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

from scripts.dsh_drive import cli


class _Drive:
    def __init__(self, *, fail_first: bool = False) -> None:
        self.fail_first = fail_first
        self.validations = 0
        self.folders: list[str] = []

    def validate_roots(self) -> None:
        self.validations += 1
        if self.fail_first and self.validations == 1:
            raise ConnectionError("offline")

    def ensure_folder(self, _parent: str, name: str) -> str:
        self.folders.append(name)
        return f"folder-{len(self.folders)}"

    def about(self) -> dict[str, str]:
        return {"user": "test"}


class _Archive:
    def __init__(self, _config: dict, _drive: object) -> None:
        self.scan_calls = 0
        self.run_calls = 0
        self.closed = False

    def scan(self) -> int:
        self.scan_calls += 1
        return 3

    def status(self) -> dict:
        return {"queued": 2, "failed": 1}

    def run(self, limit: int) -> dict:
        self.run_calls += 1
        return {"processed": 3, "uploaded": 3, "failed": 0, "pending": 0, "limit": limit, "alerts": []}

    def close(self) -> None:
        self.closed = True


class DriveCliTests(unittest.TestCase):
    def test_missing_mode_defaults_to_backup(self) -> None:
        self.assertEqual(cli._mode({}), "backup")

    def test_lazy_drive_reloads_client_after_an_initial_failure(self) -> None:
        clients = [_Drive(fail_first=True), _Drive()]
        creates: list[int] = []

        def factory() -> _Drive:
            creates.append(1)
            return clients.pop(0)

        drive = cli._LazyDrive(factory)
        with self.assertRaises(ConnectionError):
            drive.validate_roots()
        drive.validate_roots()

        self.assertEqual(len(creates), 2)

    def test_archive_cycle_scans_offline_when_root_validation_fails(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            config = {"state_dir": temporary, "archive": {"batch_size": 10}}
            archive = _Archive(config, object())
            drive = _Drive(fail_first=True)
            with patch.object(cli, "_archive", return_value=archive):
                result = cli._archive_cycle(config, drive)

        self.assertEqual(archive.scan_calls, 1)
        self.assertEqual(archive.run_calls, 0)
        self.assertEqual(result["pending"], 3)
        self.assertEqual(result["alerts"][0]["code"], "drive_roots_unavailable")

    def test_archive_pause_skips_only_archive_cycle(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            config = {"state_dir": temporary, "archive": {}}
            Path(temporary, "archive.paused").write_text("{}", encoding="utf-8")
            with patch.object(cli, "_archive", side_effect=AssertionError("archive should be paused")):
                result = cli._archive_cycle(config, object())

        self.assertTrue(result["paused"])

    def test_init_recreates_drive_after_persisting_root_ids(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            public_root = base / "public"
            public_root.mkdir()
            config_path = base / "drive-config.json"
            config = {
                "mode": "sync",
                "state_dir": str(base / "state"),
                "drive": {},
                "public": {
                    "role": "developer",
                    "content_class": "public",
                    "local_root": str(public_root),
                    "root_id": "",
                },
                "archive": {"root_id": "", "key_env": "DSH_ARCHIVE_KEY", "developer_roots": [{"name": "private", "path": str(base / "private")} ]},
            }
            config_path.write_text("{}", encoding="utf-8")
            authorize_drive = _Drive()
            validated_drive = _Drive()

            with (
                patch.object(cli, "_authorize", return_value=authorize_drive),
                patch.object(cli, "_drive_factory", return_value=lambda: validated_drive),
            ):
                result = cli._init(config_path, config)

            self.assertEqual(authorize_drive.validations, 0)
            self.assertEqual(validated_drive.validations, 1)
            self.assertEqual(result["public_root_id"], "folder-1")
            self.assertEqual(result["archive_root_id"], "folder-2")
            self.assertTrue((public_root / ".dsh-public-sync-root.json").is_file())

    def test_backup_init_creates_only_the_archive_root(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            config_path = base / "drive-config.json"
            config_path.write_text("{}", encoding="utf-8")
            config = {
                "mode": "backup",
                "state_dir": str(base / "state"),
                "drive": {},
                "archive": {
                    "root_id": "",
                    "key_env": "DSH_ARCHIVE_KEY",
                    "tenants_root": str(base / "tenants"),
                    "unified_storage_root": str(base / "unified-storage"),
                    "developer_roots": [],
                },
            }
            authorize_drive = _Drive()
            validated_drive = _Drive()
            with (
                patch.object(cli, "_authorize", return_value=authorize_drive),
                patch.object(cli, "_drive_factory", return_value=lambda: validated_drive),
                patch.object(cli, "PublicSync", side_effect=AssertionError("backup init must not bind public roots")),
            ):
                result = cli._init(config_path, config)

        self.assertEqual(result["mode"], "backup")
        self.assertEqual(result["archive_root_id"], "folder-1")
        self.assertEqual(authorize_drive.folders, ["DSH archive"])
        self.assertNotIn("public", config)

    def test_backup_mode_rejects_public_configuration(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            config_path = base / "drive-config.json"
            config_path.write_text("{}", encoding="utf-8")
            config = {
                "mode": "backup",
                "state_dir": str(base / "state"),
                "public": {"root_id": "must-not-be-read"},
                "drive": {},
                "archive": {"root_id": "archive-id", "developer_roots": [{"name": "source", "path": str(base / "source")}]},
            }

            with self.assertRaises(cli.SyncError):
                cli._validate_config_file(config_path, config)

    def test_backup_once_does_not_construct_public_sync(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            config = {"mode": "backup", "state_dir": str(Path(temporary) / "state"), "archive": {}}
            args = Namespace(command="once")
            with (
                patch.object(cli, "PublicSync", side_effect=AssertionError("backup mode must not construct PublicSync")),
                patch.object(cli, "_archive_cycle", return_value={"failed": 0, "pending": 2, "alerts": []}),
            ):
                result = cli._main_backup(args, config)

        self.assertEqual(result, 0)

    def test_restore_destination_inside_public_root_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            public_root = base / "public"
            public_root.mkdir()
            destination = public_root / "restore"
            destination.mkdir()
            config = {
                "mode": "sync",
                "state_dir": str(base / "state"),
                "public": {"local_root": str(public_root)},
                "archive": {},
                "drive": {},
            }
            sync = object()

            with self.assertRaises(cli.SyncError):
                cli._restore(config, sync, object(), destination)


if __name__ == "__main__":
    unittest.main()
