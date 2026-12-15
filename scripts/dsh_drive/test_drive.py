"""Simulated contract tests for the DSH Drive client; no Google calls are made."""

from __future__ import annotations

import unittest
import hashlib
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import patch

try:
    from .drive import (
        DRIVE_FILE_SCOPE,
        Drive,
        DriveAPIError,
        DriveConfigurationError,
        DriveConflictError,
        DriveNotFoundError,
        DriveSafetyError,
        _drive_http_transport,
    )
except ImportError:
    from drive import (
        DRIVE_FILE_SCOPE,
        Drive,
        DriveAPIError,
        DriveConfigurationError,
        DriveConflictError,
        DriveNotFoundError,
        DriveSafetyError,
        _drive_http_transport,
    )


class FakeRequest:
    def __init__(self, response: dict[str, Any] | Exception) -> None:
        self.response = response
        self.retry_counts: list[int] = []

    def execute(self, *, num_retries: int) -> dict[str, Any]:
        self.retry_counts.append(num_retries)
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


class FakeFiles:
    def __init__(self, responses: list[dict[str, Any] | Exception]) -> None:
        self.responses = list(responses)
        self.calls: list[dict[str, Any]] = []
        self.generated_id = "generated-folder-id"
        self.create_body: dict[str, Any] | None = None

    def list(self, **params: Any) -> FakeRequest:
        self.calls.append(params)
        return FakeRequest(self.responses.pop(0))

    def generateIds(self, **params: Any) -> FakeRequest:
        self.calls.append({"generateIds": params})
        return FakeRequest({"ids": [self.generated_id]})

    def create(self, **params: Any) -> FakeRequest:
        self.create_body = params["body"]
        return FakeRequest({"id": params["body"]["id"]})


class FakeService:
    def __init__(self, responses: list[dict[str, Any] | Exception]) -> None:
        self._files = FakeFiles(responses)

    def files(self) -> FakeFiles:
        return self._files


class FakeMetadataFiles:
    def __init__(self, metadata: dict[str, dict[str, Any]]) -> None:
        self.metadata = metadata
        self.calls: list[str] = []

    def get(self, *, fileId: str, **_: Any) -> FakeRequest:
        self.calls.append(fileId)
        return FakeRequest(self.metadata[fileId])


class FakeMetadataService:
    def __init__(self, metadata: dict[str, dict[str, Any]]) -> None:
        self._files = FakeMetadataFiles(metadata)

    def files(self) -> FakeMetadataFiles:
        return self._files


class FakeRootFallbackFiles:
    def __init__(
        self,
        archive_metadata: dict[str, Any],
        root_error: Exception,
        matches: list[dict[str, Any]],
    ) -> None:
        self.archive_metadata = archive_metadata
        self.root_error = root_error
        self.matches = matches
        self.get_calls: list[str] = []
        self.list_calls: list[dict[str, Any]] = []

    def get(self, *, fileId: str, **_: Any) -> FakeRequest:
        self.get_calls.append(fileId)
        if fileId == "root":
            return FakeRequest(self.root_error)
        return FakeRequest(self.archive_metadata)

    def list(self, **params: Any) -> FakeRequest:
        self.list_calls.append(params)
        return FakeRequest({"files": self.matches, "incompleteSearch": False})


class FakeRootFallbackService:
    def __init__(self, files: FakeRootFallbackFiles) -> None:
        self._files = files

    def files(self) -> FakeRootFallbackFiles:
        return self._files


class FakeUploadRequest:
    def next_chunk(self, *, num_retries: int) -> tuple[None, dict[str, str]]:
        return None, {"id": "uploaded-id"}


class FakeUploadFiles:
    def __init__(self) -> None:
        self.request = FakeUploadRequest()

    def create(self, **_: Any) -> FakeUploadRequest:
        return self.request


class FakeUploadService:
    def files(self) -> FakeUploadFiles:
        return FakeUploadFiles()


def bare_drive(responses: list[dict[str, Any] | Exception]) -> Drive:
    drive = Drive.__new__(Drive)
    drive.max_retries = 4
    drive.mode = "sync"
    drive._root_ids = {}
    drive._public_root_id = None
    drive._drive_root_id = None
    drive._archive_root_validated = False
    drive._roots = {}
    drive._service = FakeService(responses)
    return drive


class DriveSimulationTests(unittest.TestCase):
    def test_list_children_reads_all_pages_and_retains_drive_fields(self) -> None:
        drive = bare_drive(
            [
                {
                    "files": [
                        {
                            "id": "one",
                            "name": "scene.bin",
                            "mimeType": "application/octet-stream",
                            "md5Checksum": "abc",
                            "size": "3",
                            "modifiedTime": "2026-12-14T00:00:00Z",
                            "trashed": False,
                            "parents": ["folder"],
                        }
                    ],
                    "nextPageToken": "page-2",
                    "incompleteSearch": False,
                },
                {"files": [{"id": "two", "name": "notes.txt"}], "incompleteSearch": False},
            ]
        )

        result = drive.list_children("folder")

        self.assertEqual([item["id"] for item in result], ["one", "two"])
        self.assertEqual(result[0]["md5Checksum"], "abc")
        self.assertEqual(drive._service._files.calls[1]["pageToken"], "page-2")
        self.assertTrue(drive._service._files.calls[0]["supportsAllDrives"])
        self.assertTrue(drive._service._files.calls[0]["includeItemsFromAllDrives"])

    def test_incomplete_search_never_returns_first_page(self) -> None:
        drive = bare_drive(
            [
                {"files": [{"id": "partial"}], "nextPageToken": "next"},
                {"files": [{"id": "more"}], "incompleteSearch": True},
            ]
        )

        with self.assertRaisesRegex(DriveAPIError, "incomplete"):
            drive.list_children("folder")

    def test_page_failure_never_returns_first_page(self) -> None:
        drive = bare_drive(
            [
                {"files": [{"id": "partial"}], "nextPageToken": "next"},
                RuntimeError("simulated page failure"),
            ]
        )

        with self.assertRaisesRegex(RuntimeError, "simulated page failure"):
            drive.list_children("folder")

    def test_only_drive_file_scope_is_accepted(self) -> None:
        base = {"client_secrets_file": "client.json", "token_file": "token.enc"}
        self.assertEqual(Drive._configured_roots({"public": {"root_id": "p"}}), {"public": "p"})
        try:
            from .drive import _drive_settings
        except ImportError:
            from drive import _drive_settings

        self.assertEqual(_drive_settings({"drive": base}).get("scopes", [DRIVE_FILE_SCOPE]), [DRIVE_FILE_SCOPE])
        with self.assertRaises(DriveConfigurationError):
            _drive_settings({"drive": {**base, "scopes": ["https://www.googleapis.com/auth/drive"]}})

    def test_mode_defaults_to_backup_and_sync_requires_explicit_selection(self) -> None:
        self.assertEqual(Drive._configured_mode({}), "backup")
        self.assertEqual(Drive._configured_mode({"mode": "sync"}), "sync")
        with self.assertRaisesRegex(DriveConfigurationError, "config.mode"):
            Drive._configured_mode({"mode": "other"})

    def test_drive_http_transport_leaves_308_for_resumable_upload_handling(self) -> None:
        transport = type("Transport", (), {"redirect_codes": {300, 301, 302, 303, 307, 308}})()

        with patch(f"{Drive.__module__}.httplib2.Http", return_value=transport) as http_factory:
            result = _drive_http_transport(45)

        self.assertIs(result, transport)
        self.assertEqual(transport.redirect_codes, {300, 301, 302, 303, 307})
        http_factory.assert_called_once_with(timeout=45)

    def test_ensure_folder_queries_exact_name_and_parent(self) -> None:
        drive = bare_drive(
            [
                {
                    "files": [
                        {
                            "id": "archive-root",
                            "name": "DSH Archive",
                            "mimeType": "application/vnd.google-apps.folder",
                            "trashed": False,
                        }
                    ],
                    "incompleteSearch": False,
                }
            ]
        )

        folder_id = drive.ensure_folder("root", "DSH Archive")

        self.assertEqual(folder_id, "archive-root")
        self.assertEqual(
            drive._service._files.calls[0]["q"],
            "'root' in parents and name = 'DSH Archive' and trashed = false",
        )

    def test_new_folder_uses_a_pre_generated_id_for_safe_retries(self) -> None:
        drive = bare_drive([{"files": [], "incompleteSearch": False}])

        folder_id = drive.ensure_folder("root", "DSH Public")

        self.assertEqual(folder_id, "generated-folder-id")
        self.assertEqual(drive._service._files.create_body["id"], "generated-folder-id")

    def test_empty_file_fingerprint_is_supported(self) -> None:
        drive = Drive.__new__(Drive)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "empty.bin"
            path.write_bytes(b"")

            size, checksum, _, _ = drive._file_fingerprint(path)

        self.assertEqual(size, 0)
        self.assertEqual(checksum, hashlib.md5(b"", usedforsecurity=False).hexdigest())

    def test_empty_upload_closes_its_stream_after_resumable_transfer(self) -> None:
        drive = Drive.__new__(Drive)
        drive.chunk_size = 256 * 1024
        drive.max_retries = 3
        drive._service = FakeUploadService()
        opened_streams = []

        def capture_stream(stream: Any, **_: Any) -> object:
            opened_streams.append(stream)
            return object()

        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "empty.bin"
            path.write_bytes(b"")
            with patch(f"{Drive.__module__}.MediaIoBaseUpload", side_effect=capture_stream):
                result = drive._upload_media(
                    path,
                    file_id="generated-id",
                    name="empty.bin",
                    parent="root-folder",
                    upload_key="upload-key",
                    update=False,
                )

        self.assertEqual(result["id"], "uploaded-id")
        self.assertTrue(opened_streams[0].closed)

    def test_download_refuses_existing_destination(self) -> None:
        drive = Drive.__new__(Drive)
        drive._roots = {"archive": "archive-root"}
        drive._root_ids = {"archive": "archive-root"}
        drive.get_file = lambda file_id: {
            "id": file_id,
            "name": "copy.bin",
            "mimeType": "application/octet-stream",
            "md5Checksum": "abc",
            "size": "3",
            "parents": ["archive-root"],
            "trashed": False,
        }
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "copy.bin"
            destination.write_bytes(b"old")

            with self.assertRaisesRegex(DriveConflictError, "must not already exist"):
                drive.download("file-id", destination)

    def test_validate_roots_rejects_nested_public_and_archive_folders(self) -> None:
        drive = Drive.__new__(Drive)
        drive.mode = "sync"
        drive._roots = {"public": "public-id", "archive": "archive-id"}
        drive._root_ids = dict(drive._roots)
        drive._public_root_id = "public-id"
        metadata = {
            "public-id": {
                "id": "public-id",
                "mimeType": "application/vnd.google-apps.folder",
                "trashed": False,
                "parents": ["root"],
            },
            "archive-id": {
                "id": "archive-id",
                "mimeType": "application/vnd.google-apps.folder",
                "trashed": False,
                "parents": ["public-id"],
            },
        }
        drive.get_file = lambda file_id: metadata[file_id]

        with self.assertRaisesRegex(DriveSafetyError, "must not be nested"):
            drive.validate_roots()

    def test_validate_roots_accepts_two_active_directories(self) -> None:
        drive = Drive.__new__(Drive)
        drive.mode = "sync"
        drive._roots = {"public": "public-id", "archive": "archive-id"}
        drive._root_ids = dict(drive._roots)
        drive._public_root_id = "public-id"
        metadata = {
            "public-id": {
                "id": "public-id",
                "mimeType": "application/vnd.google-apps.folder",
                "trashed": False,
                "parents": ["root"],
            },
            "archive-id": {
                "id": "archive-id",
                "mimeType": "application/vnd.google-apps.folder",
                "trashed": False,
                "parents": ["root"],
            },
        }
        drive.get_file = lambda file_id: metadata[file_id]

        self.assertIsNone(drive.validate_roots())

    def test_backup_validates_archive_under_actual_drive_root_without_reading_public(self) -> None:
        with self.assertRaisesRegex(DriveConfigurationError, "must be different"):
            Drive._configured_roots(
                {"archive": {"root_id": "same-id"}, "public": {"root_id": "same-id"}}
            )
        drive = bare_drive([])
        drive.mode = "backup"
        drive._root_ids = {"archive": "archive-id", "public": "public-id"}
        drive._roots = {"archive": "archive-id"}
        drive._public_root_id = "public-id"
        drive._service = FakeMetadataService(
            {
                "root": {"id": "actual-drive-root"},
                "archive-id": {
                    "id": "archive-id",
                    "mimeType": "application/vnd.google-apps.folder",
                    "trashed": False,
                    "parents": ["actual-drive-root"],
                },
            }
        )

        drive.validate_roots("backup")

        self.assertEqual(drive._service._files.calls, ["archive-id", "root"])

    def test_backup_resolves_root_alias_404_by_exact_archive_name_and_id(self) -> None:
        drive = bare_drive([])
        drive.mode = "backup"
        drive._root_ids = {"archive": "archive-id"}
        drive._roots = {"archive": "archive-id"}
        drive._public_root_id = None
        archive_metadata = {
            "id": "archive-id",
            "name": "DSH Archive",
            "mimeType": "application/vnd.google-apps.folder",
            "trashed": False,
            "parents": ["actual-drive-root"],
        }
        files = FakeRootFallbackFiles(
            archive_metadata,
            DriveNotFoundError("root alias is not visible", status=404),
            [
                {
                    **archive_metadata,
                    "parents": ["actual-drive-root"],
                }
            ],
        )
        drive._service = FakeRootFallbackService(files)

        drive.validate_roots()
        drive.validate_roots()

        self.assertEqual(drive._drive_root_id, "actual-drive-root")
        self.assertEqual(files.get_calls, ["archive-id", "root", "archive-id"])
        self.assertEqual(len(files.list_calls), 1)
        self.assertEqual(
            files.list_calls[0]["q"],
            "'root' in parents and name = 'DSH Archive' and trashed = false",
        )

    def test_backup_root_alias_fallback_rejects_missing_name_ambiguity_and_non_404(self) -> None:
        cases = (
            ({"id": "archive-id", "parents": ["actual-root"]}, [], DriveNotFoundError("missing", status=404)),
            (
                {
                    "id": "archive-id",
                    "name": "DSH Archive",
                    "mimeType": "application/vnd.google-apps.folder",
                    "trashed": False,
                    "parents": ["actual-root"],
                },
                [
                    {"id": "archive-id", "name": "DSH Archive", "mimeType": "application/vnd.google-apps.folder", "parents": ["actual-root"]},
                    {"id": "other-id", "name": "DSH Archive", "mimeType": "application/vnd.google-apps.folder", "parents": ["actual-root"]},
                ],
                DriveNotFoundError("missing", status=404),
            ),
            (
                {
                    "id": "archive-id",
                    "name": "DSH Archive",
                    "mimeType": "application/vnd.google-apps.folder",
                    "trashed": False,
                    "parents": ["actual-root"],
                },
                [
                    {"id": "other-id", "name": "DSH Archive", "mimeType": "application/vnd.google-apps.folder", "parents": ["actual-root"]}
                ],
                DriveNotFoundError("missing", status=404),
            ),
            (
                {
                    "id": "archive-id",
                    "name": "DSH Archive",
                    "mimeType": "application/vnd.google-apps.folder",
                    "trashed": False,
                    "parents": ["actual-root"],
                },
                [],
                DriveAPIError("forbidden", status=403),
            ),
        )
        for archive_metadata, matches, root_error in cases:
            with self.subTest(root_error=type(root_error).__name__, match_count=len(matches)):
                drive = bare_drive([])
                drive.mode = "backup"
                drive._root_ids = {"archive": "archive-id"}
                drive._roots = {"archive": "archive-id"}
                drive._public_root_id = None
                files = FakeRootFallbackFiles(archive_metadata, root_error, matches)
                drive._service = FakeRootFallbackService(files)

                with self.assertRaises((DriveSafetyError, DriveAPIError)):
                    drive.validate_roots()
                if isinstance(root_error, DriveAPIError) and root_error.status == 403:
                    self.assertEqual(files.list_calls, [])

    def test_backup_can_read_restore_blob_after_process_restart_by_parent_chain(self) -> None:
        drive = bare_drive([])
        drive.mode = "backup"
        drive._root_ids = {"archive": "archive-id"}
        drive._roots = {"archive": "archive-id"}
        drive._public_root_id = None
        drive._service = FakeMetadataService(
            {
                "root": {"id": "actual-drive-root"},
                "archive-id": {
                    "id": "archive-id",
                    "mimeType": "application/vnd.google-apps.folder",
                    "trashed": False,
                    "parents": ["actual-drive-root"],
                },
                "blob-id": {"id": "blob-id", "parents": ["shard-id"], "trashed": True},
                "shard-id": {"id": "shard-id", "parents": ["objects-id"], "trashed": False},
                "objects-id": {"id": "objects-id", "parents": ["archive-id"], "trashed": False},
            }
        )

        blob = drive.get_file("blob-id")

        self.assertTrue(blob["trashed"])
        self.assertEqual(drive._service._files.calls, ["archive-id", "root", "blob-id", "shard-id", "objects-id"])

    def test_backup_rejects_public_file_before_reading_public_root_contents(self) -> None:
        drive = bare_drive([])
        drive.mode = "backup"
        drive._root_ids = {"archive": "archive-id", "public": "public-id"}
        drive._roots = {"archive": "archive-id"}
        drive._public_root_id = "public-id"
        drive._service = FakeMetadataService(
            {
                "root": {"id": "actual-drive-root"},
                "archive-id": {
                    "id": "archive-id",
                    "mimeType": "application/vnd.google-apps.folder",
                    "trashed": False,
                    "parents": ["actual-drive-root"],
                },
                "public-file": {"id": "public-file", "parents": ["public-child"]},
                "public-child": {"id": "public-child", "parents": ["public-id"]},
            }
        )

        with self.assertRaisesRegex(DriveSafetyError, "public tree"):
            drive.get_file("public-file")
        self.assertNotIn("public-id", drive._service._files.calls)

    def test_backup_rejects_trash_and_file_id_overwrite_without_api_calls(self) -> None:
        drive = Drive.__new__(Drive)
        drive.mode = "backup"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "archive.bin"
            path.write_bytes(b"data")

            with self.assertRaisesRegex(DriveSafetyError, "never overwrites"):
                drive.upload("archive-id", "archive.bin", path, file_id="existing-id")
        with self.assertRaisesRegex(DriveSafetyError, "cannot move Drive items to trash"):
            drive.trash("existing-id")

    def test_backup_root_bootstrap_sets_archive_root_for_later_operations(self) -> None:
        drive = bare_drive([{"files": [], "incompleteSearch": False}])
        drive.mode = "backup"
        drive._root_ids = {}
        drive._roots = {}

        archive_root = drive.ensure_folder("root", "DSH Archive")

        self.assertEqual(archive_root, "generated-folder-id")
        self.assertEqual(drive._root_ids["archive"], archive_root)
        self.assertEqual(drive._roots, {"archive": archive_root})

    def test_explicit_update_must_keep_filename_and_parent(self) -> None:
        with self.assertRaises(DriveConflictError):
            Drive._verify_update_target(
                {"id": "file", "name": "other.bin", "parents": ["folder"]},
                file_id="file",
                parent="folder",
                name="wanted.bin",
            )

        with self.assertRaises(DriveConflictError):
            Drive._verify_update_target(
                {"id": "file", "name": "wanted.bin", "parents": ["elsewhere"]},
                file_id="file",
                parent="folder",
                name="wanted.bin",
            )


if __name__ == "__main__":
    unittest.main()
