"""One-way, encrypted archive for explicitly configured DSH data roots."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import shutil
import sqlite3
import stat
import tempfile
import threading
import time
from pathlib import Path, PurePosixPath
from typing import Any, Mapping

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

try:
    from .backup import BackupError, is_reparse_point, sha256_file, snapshot_sqlite
except ImportError:  # Support direct imports when scripts/dsh_drive is on sys.path.
    from backup import BackupError, is_reparse_point, sha256_file, snapshot_sqlite


_SCHEMA_VERSION = 3
_FORMAT_VERSION = 1
_ENC_MAGIC = b"DSH-AESGCM1\0"
_ENC_HEADER_SIZE = len(_ENC_MAGIC) + 12
_ENC_TAG_SIZE = 16
_BLOB_AAD = b"dsh-drive-archive/blob/v1"
_META_AAD = b"dsh-drive-archive/local-metadata/v1"
_MANIFEST_AAD = b"dsh-drive-archive/manifest/v1"
_MANIFEST_PATTERN = re.compile(r"^manifest-v([0-9]{8,})(?:-[0-9a-f]{8})?\.dshenc$")
_SHARD_PATTERN = re.compile(r"^shard-([0-9a-f]{2})-v([0-9]{8,})-[0-9a-f]{8}\.dshenc$")
_LOGGER = logging.getLogger(__name__)
_SQLITE_SIDECAR_SUFFIXES = ("-wal", "-shm", "-journal")
_MEDIA_SUFFIXES = frozenset(
    {
        ".avif",
        ".bmp",
        ".doc",
        ".docx",
        ".gif",
        ".heic",
        ".jpeg",
        ".jpg",
        ".m4a",
        ".m4v",
        ".mov",
        ".mp3",
        ".mp4",
        ".odt",
        ".ogg",
        ".opus",
        ".png",
        ".pdf",
        ".ppt",
        ".pptx",
        ".rtf",
        ".tif",
        ".tiff",
        ".wav",
        ".webm",
        ".webp",
        ".xls",
        ".xlsx",
    }
)
_SENSITIVE_SUFFIXES = frozenset(
    {
        ".conf",
        ".config",
        ".db",
        ".env",
        ".ini",
        ".json",
        ".key",
        ".pem",
        ".sqlite",
        ".sqlite3",
        ".toml",
        ".yaml",
        ".yml",
    }
)


class ArchiveError(RuntimeError):
    """Raised when the archive configuration or stored data is unsafe."""


class ArchiveConflictError(ArchiveError):
    """Raised when an existing Drive object conflicts with local archive content."""


class Archive:
    """Persist and restore an encrypted, content-addressed Drive archive.

    ``drive`` is an injected client implementing ``ensure_folder``,
    ``list_children``, ``upload`` and ``download``. The only local durable state
    is ``state_dir/archive-state.sqlite3``; sensitive row values are encrypted.
    """

    def __init__(self, config: dict, drive: object):
        """Validate configuration, load the environment key, and open local state.

        ``config`` requires an absolute ``state_dir`` and an ``archive`` mapping
        with a Drive ``root_id``, ``key_env`` and explicit data roots. The key is
        read only from that environment variable as 32-byte hex or base64.
        """
        if not isinstance(config, dict):
            raise ArchiveError("config must be a dictionary")
        archive_config = config.get("archive")
        if not isinstance(archive_config, dict):
            raise ArchiveError("config.archive must be a dictionary")
        self._root_id = _required_string(archive_config, "root_id")
        self._key_env = _required_string(archive_config, "key_env")
        self._state_dir = _absolute_path(config.get("state_dir"), "state_dir")
        self._tenant_root = _optional_root(archive_config.get("tenants_root"), "tenants_root")
        self._unified_root = _optional_root(
            archive_config.get("unified_storage_root"), "unified_storage_root"
        )
        self._developer_roots = _developer_roots(archive_config.get("developer_roots", []))
        if self._tenant_root is None and self._unified_root is None and not self._developer_roots:
            raise ArchiveError("at least one explicit archive data root is required")
        self._retry_limit = _bounded_int(archive_config.get("retry_limit", 3), "retry_limit", 1, 10)
        self._chunk_size = _bounded_int(
            archive_config.get("chunk_size", 1024 * 1024), "chunk_size", 64 * 1024, 8 * 1024 * 1024
        )
        self._drive = drive

        master_key = _environment_key(self._key_env)
        derived = HKDF(algorithm=hashes.SHA256(), length=64, salt=None, info=b"dsh-drive-archive/v1").derive(
            master_key
        )
        self._enc_key, self._index_key = derived[:32], derived[32:]
        self._closed = False
        self._mutex = threading.RLock()

        self._validate_local_paths()
        self._state_dir.mkdir(parents=True, exist_ok=True)
        self._db_path = self._state_dir / "archive-state.sqlite3"
        if is_reparse_point(self._db_path):
            raise ArchiveError("archive state database cannot be a link or junction")
        self._db = sqlite3.connect(self._db_path, timeout=30.0, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=DELETE")
        self._db.execute("PRAGMA synchronous=FULL")
        self._db.execute("PRAGMA foreign_keys=ON")
        self._db.execute("PRAGMA trusted_schema=OFF")
        try:
            self._initialize_state()
        except Exception:
            self._db.close()
            raise

    def scan(self) -> int:
        """Find new or changed files without contacting Drive and persist the queue.

        Returns the number of new, changed, or source-presence entries recorded.
        Every normal file beneath discovered tenants is eligible, including files
        in unrecognized directories and directly beneath a tenant root. The
        scanner skips reparse points and SQLite sidecars only when an adjacent
        SQLite database snapshot covers their committed contents.
        """
        with self._mutex:
            self._require_open()
            changed_count = 0
            self._db.execute("DELETE FROM scan_seen")
            complete_roots: set[str] = set()
            scan_alerts = {"reparse": 0, "sidecars": 0, "errors": 0}
            initial_scan = self._get_meta("initial_scan_done") != "1"
            new_priority = 1 if initial_scan else 2
            configured_roots = self._configured_roots()
            expected_roots = {
                "tenants" if root_kind == "tenants" else root_name
                for root_name, _, _, root_kind in configured_roots
            }
            for root_name, category, root_path, root_kind in configured_roots:
                root_key = "tenants" if root_kind == "tenants" else root_name
                before_alerts = dict(scan_alerts)
                if not root_path.exists():
                    scan_alerts["errors"] += 1
                    continue
                if is_reparse_point(root_path) or not root_path.is_dir():
                    scan_alerts["reparse"] += 1
                    continue
                try:
                    if root_kind == "tenants":
                        candidates = self._tenant_files(root_name, root_path, scan_alerts)
                    else:
                        candidates = self._walk_root(root_name, category, root_path, scan_alerts)
                    for source_name, file_path, relative, item_category, sensitive, object_file, item_root_key in candidates:
                        try:
                            info = file_path.stat(follow_symlinks=False)
                            if not stat.S_ISREG(info.st_mode) or is_reparse_point(file_path):
                                scan_alerts["reparse"] += 1
                                continue
                            token = self._path_token(source_name, relative.as_posix())
                            previous = self._get_item(token)
                            self._db.execute("INSERT OR IGNORE INTO scan_seen(token) VALUES(?)", (token,))
                            if previous is not None and _same_stat_signature(
                                previous["metadata"], file_path, info
                            ):
                                old_metadata = previous["metadata"]
                                if not old_metadata.get("source_present", True):
                                    previous["archived_metadata"] = self._get_archived_metadata(token)
                                    old_metadata["source_present"] = True
                                    old_metadata["visible"] = not old_metadata.get("hidden", False)
                                    old_metadata["error"] = None
                                    archived = previous["archived_metadata"]
                                    if archived is not None:
                                        archived["source_present"] = True
                                        archived["visible"] = not archived.get("hidden", False)
                                        self._put_item(token, old_metadata, previous["state"], previous["is_new"],
                                                       previous["blob_id"])
                                        self._put_archived_payload(token, archived)
                                    else:
                                        self._put_item(token, old_metadata, "pending", previous["is_new"], None)
                                    changed_count += 1
                                elif previous["state"] == "failed":
                                    previous["metadata"]["error"] = None
                                    self._put_item(token, previous["metadata"], "pending", False, previous["blob_id"])
                                continue

                            metadata = self._read_item_metadata(
                                source_name, item_category, file_path, relative, sensitive, object_file, item_root_key
                            )
                            is_new = new_priority if previous is None else previous["is_new"]
                            if previous is None:
                                state = "pending"
                                blob_id = None
                                changed_count += 1
                            else:
                                old = previous["metadata"]
                                blob_id = previous["blob_id"]
                                state = "pending"
                                changed_count += 1
                            self._put_item(token, metadata, state, is_new, blob_id)
                        except (OSError, BackupError, ArchiveError, sqlite3.Error):
                            scan_alerts["errors"] += 1

                except OSError:
                    scan_alerts["errors"] += 1

                root_is_complete = all(
                    scan_alerts[key] == before_alerts[key] for key in ("errors", "reparse")
                )
                if root_is_complete:
                    complete_roots.add(root_key)

            for root_key in complete_roots:
                root_token = self._root_token_value(root_key)
                missing = self._db.execute(
                    "SELECT i.token,i.payload,i.archived_payload,i.state,i.is_new,i.blob_id "
                    "FROM items AS i LEFT JOIN scan_seen AS s ON s.token=i.token "
                    "WHERE i.root_token=? AND s.token IS NULL",
                    (root_token,),
                ).fetchall()
                for token, payload, archived_payload, item_state, item_is_new, blob_id in missing:
                    row = {"metadata": self._decrypt_metadata(payload),
                           "archived_metadata": self._decrypt_metadata(archived_payload)
                           if archived_payload is not None else None,
                           "state": item_state, "is_new": int(item_is_new), "blob_id": blob_id}
                    metadata = row["metadata"]
                    if not metadata.get("source_present", True):
                        continue
                    metadata["source_present"] = False
                    metadata["visible"] = False
                    archived = row["archived_metadata"]
                    if archived is None or row["blob_id"] is None:
                        metadata["error"] = "source disappeared before it was archived"
                        state = "failed"
                    else:
                        state = row["state"] if row["state"] == "pending" else "done"
                        archived["source_present"] = False
                        archived["visible"] = False
                        self._put_item(token, metadata, state, row["is_new"], row["blob_id"])
                        self._put_archived_payload(token, archived)
                        changed_count += 1
                        continue
                    self._put_item(token, metadata, state, row["is_new"], row["blob_id"])
                    changed_count += 1

            if expected_roots and expected_roots.issubset(complete_roots):
                self._set_meta("initial_scan_done", "1")

            self._set_meta("scan_reparse", str(scan_alerts["reparse"]))
            self._set_meta("scan_sidecars", str(scan_alerts["sidecars"]))
            self._set_meta("scan_errors", str(scan_alerts["errors"]))
            self._db.commit()
            return changed_count

    def run(self, limit: int) -> dict:
        """Scan locally, then archive a batch when the injected Drive client is available."""
        limit = _bounded_int(limit, "limit", 1, 100_000)
        with self._mutex:
            self._require_open()
            self.scan()
            try:
                self._require_drive()
                result = self._run_batch(limit)
                self._set_meta("last_drive_error", "0")
                self._db.commit()
                self._append_scan_alerts(result)
                return result
            except (ArchiveError, AttributeError, OSError):
                self._set_meta("last_drive_error", "1")
                self._db.commit()
                pending = int(self._db.execute(
                    "SELECT COUNT(*) FROM items WHERE state IN ('pending','failed')"
                ).fetchone()[0])
                result = {"processed": 0, "uploaded": 0, "skipped": 0, "failed": 0,
                          "pending": pending, "manifest_version": int(self._get_meta("manifest_version") or "0"),
                          "alerts": [{"code": "drive_unavailable"}]}
                self._append_scan_alerts(result)
                return result

    def _run_batch(self, limit: int) -> dict:
        """Archive up to ``limit`` queued files, preferring newly discovered files.

        The method refreshes the local queue, retries each failed Drive operation,
        and writes one encrypted full manifest after the batch when state changed.
        The return value reports counts and path-free alerts.
        """
        with self._mutex:
            self._require_open()
            manifests_id = self._retry(
                lambda: self._drive.ensure_folder(self._root_id, "manifests"), "create manifests folder"
            )
            recovered = self._recover_state_from_cloud(manifests_id)
            if recovered:
                self.scan()
            objects_id = self._retry(
                lambda: self._drive.ensure_folder(self._root_id, "objects"), "create objects folder"
            )
            manifest_children = self._list_children(manifests_id)
            remote_version = _highest_manifest_version(manifest_children)
            local_version = int(self._get_meta("manifest_version") or "0")

            rows = self._db.execute(
                "SELECT token, payload, state, is_new, blob_id FROM items "
                "WHERE state IN ('pending','failed') ORDER BY is_new DESC, updated ASC, token ASC LIMIT ?",
                (limit,),
            ).fetchall()
            result = {"processed": 0, "uploaded": 0, "skipped": 0, "failed": 0, "pending": 0,
                      "manifest_version": max(remote_version, local_version), "alerts": []}
            bucket_ids: dict[str, str] = {}
            remote_bucket_index: dict[str, dict[str, dict]] = {}
            for token, payload, state, is_new, blob_id in rows:
                item = self._decrypt_metadata(payload)
                result["processed"] += 1
                staged = None
                encrypted_staging = None
                try:
                    if not item.get("source_present", True):
                        raise ArchiveError("source file is not present")
                    staged, sha256, source_stat, plain_size = self._stage_item(item)
                    item["sha256"] = sha256
                    item["size"] = plain_size
                    item["stat_size"] = source_stat.st_size
                    item["mtime_ns"] = source_stat.st_mtime_ns
                    item["mode"] = stat.S_IMODE(source_stat.st_mode)
                    item["wal_signature"] = _wal_signature(Path(item["path"])) if item.get("sqlite") else None
                    item["hidden"] = _is_hidden(Path(item["path"]), source_stat)
                    item["visible"] = not item["hidden"]
                    content_token = self._content_token(sha256)
                    item["content_token"] = content_token
                    object_name = self._object_name(content_token, item)
                    expected_stored_size = plain_size + (_ENC_HEADER_SIZE + _ENC_TAG_SIZE if item["sensitive"] else 0)
                    blob = self._get_blob(object_name)
                    if blob is not None and blob["sha256"] == content_token and blob["encrypted"] == bool(item["sensitive"]):
                        uploaded_id = blob["drive_file_id"]
                        result["skipped"] += 1
                    else:
                        shard_key = content_token[:2]
                        bucket_id = bucket_ids.get(shard_key)
                        if bucket_id is None:
                            bucket_id = self._retry(
                                lambda: self._drive.ensure_folder(objects_id, shard_key),
                                "create object shard",
                            )
                            bucket_ids[shard_key] = bucket_id
                        if shard_key not in remote_bucket_index:
                            remote_bucket_index[shard_key] = self._children_by_name(bucket_id)
                        remote_rows = remote_bucket_index.get(shard_key, {})
                        remote = remote_rows.get(object_name)
                        uploaded_id = None
                        stored_size = None
                        stored_md5 = None
                        if remote is not None:
                            if not _is_not_trashed(remote):
                                raise ArchiveConflictError("matching Drive object is trashed")
                            if not self._verify_remote_object(remote, item, sha256):
                                raise ArchiveConflictError("matching Drive object failed content validation")
                            uploaded_id = str(remote.get("id") or "") or None
                            stored_size = _integer_or_none(remote.get("size"))
                            stored_md5 = remote.get("md5Checksum")
                            result["skipped"] += 1
                        if uploaded_id is None:
                            upload_path = staged
                            if item["sensitive"]:
                                encrypted_staging = self._temp_path("stage-encrypted-")
                                self._encrypt_file(staged, encrypted_staging, _BLOB_AAD)
                                upload_path = encrypted_staging
                            response = self._upload(bucket_id, object_name, upload_path, None)
                            uploaded_id = str(response.get("id") or "") or None
                            stored_size = _integer_or_none(response.get("size"))
                            stored_md5 = response.get("md5Checksum")
                            self._verify_upload_response(response, upload_path, item, sha256)
                            remote_bucket_index.setdefault(shard_key, {})[object_name] = response
                            result["uploaded"] += 1
                        if not uploaded_id:
                            raise ArchiveError("Drive upload returned no file id")
                        stored_size = stored_size if stored_size is not None else expected_stored_size
                        item["blob_name"] = object_name
                        item["error"] = None
                        item["source_present"] = True
                        item["archived_at"] = int(time.time())
                        self._put_item(token, item, "done", False, uploaded_id, archived=True)
                        self._put_blob(object_name, content_token, uploaded_id, content_token, stored_size,
                                       stored_md5, bool(item["sensitive"]))
                        self._db.execute("DELETE FROM archive_conflicts WHERE token=?", (token,))
                        continue

                    item["blob_name"] = object_name
                    item["error"] = None
                    item["source_present"] = True
                    item["archived_at"] = int(time.time())
                    self._put_item(token, item, "done", False, uploaded_id, archived=True)
                    self._put_blob(object_name, content_token, uploaded_id, content_token,
                                   blob["stored_size"] if blob is not None else (
                                       stored_size if stored_size is not None else expected_stored_size
                                   ),
                                   blob["stored_md5"] if blob is not None else stored_md5,
                                   bool(item["sensitive"]))
                    self._db.execute("DELETE FROM archive_conflicts WHERE token=?", (token,))
                except Exception as exc:
                    if _is_drive_conflict(exc):
                        item["error"] = "cloud_object_conflict"
                        self._put_item(token, item, "pending", False, blob_id)
                        self._db.execute("INSERT OR IGNORE INTO archive_conflicts(token) VALUES(?)", (token,))
                        _LOGGER.error(
                            "Archive cloud-object conflict for item %s; cloud data was left unchanged and the item remains queued.",
                            token[:12],
                        )
                        result["alerts"].append({"code": "cloud_object_conflict"})
                    else:
                        item["error"] = _safe_error(exc)
                        self._put_item(token, item, "failed", False, blob_id)
                        result["alerts"].append({"code": "item_failed"})
                    result["failed"] += 1
                finally:
                    if staged is not None:
                        staged.unlink(missing_ok=True)
                    if encrypted_staging is not None:
                        encrypted_staging.unlink(missing_ok=True)

            self._db.commit()
            pending = int(self._db.execute("SELECT COUNT(*) FROM items WHERE state IN ('pending','failed')").fetchone()[0])
            result["pending"] = pending
            if self._manifest_needs_refresh():
                try:
                    next_version = max(remote_version, local_version) + 1
                    self._write_manifest(manifests_id, next_version)
                    result["manifest_version"] = next_version
                except Exception:
                    result["alerts"].append({"code": "manifest_failed"})
                    result["failed"] += 1
                    self._set_meta("last_manifest_error", "1")
                else:
                    self._set_meta("last_manifest_error", "0")
            if pending:
                result["alerts"].append({"code": "queue_pending", "count": pending})
            self._db.commit()
            return result

    def status(self) -> dict:
        """Return local queue counts and path-free alerts without contacting Drive."""
        with self._mutex:
            self._require_open()
            counts = {state: 0 for state in ("pending", "failed", "done")}
            for state, count in self._db.execute("SELECT state, COUNT(*) FROM items GROUP BY state"):
                if state in counts:
                    counts[state] = int(count)
            archived_count = int(self._db.execute(
                "SELECT COUNT(*) FROM items WHERE archived_payload IS NOT NULL"
            ).fetchone()[0])
            return {
                "schema_version": _SCHEMA_VERSION,
                "manifest_version": int(self._get_meta("manifest_version") or "0"),
                "queued": counts["pending"],
                "failed": counts["failed"],
                "archived": archived_count,
                "alerts": self._status_alerts(counts),
            }

    def restore(self, destination: Path) -> dict:
        """Restore the newest cloud manifest into a new empty quarantine directory.

        Files whose source was deleted before the manifest was written remain in
        archive metadata but are not materialized. No application database is
        imported, so this operation cannot revive deleted DSH records.
        """
        destination = Path(destination)
        if not destination.is_absolute():
            raise ArchiveError("restore destination must be absolute")
        with self._mutex:
            self._require_open()
            self._require_drive()
            self._validate_restore_destination(destination)
            manifests_id = self._existing_folder_id(self._root_id, "manifests")
            children = self._list_children(manifests_id)
            manifest = _latest_manifest(children)
            if manifest is None:
                raise ArchiveError("no versioned archive manifest exists in Drive")
            restored = 0
            omitted = 0
            remote_version: int | None = None
            restore_metadata = []
            try:
                index = self._read_remote_json(str(manifest.get("id") or ""), "manifest")
                remote_version = _validate_index(index, manifest)
                entries = []
                for prefix, shard_ref in index["shards"].items():
                    shard_doc = self._read_remote_json(str(shard_ref["id"]), "manifest shard")
                    entries.extend(_validate_shard(shard_doc, prefix))
                seen_paths = set()
                for entry in entries:
                    path_key = (entry["source"], entry["relative_path"])
                    if path_key in seen_paths:
                        raise ArchiveError("archive contains duplicate paths across manifest shards")
                    seen_paths.add(path_key)
                    restore_metadata.append({key: value for key, value in entry.items() if key != "blob_id"})
                    if not entry["source_present"]:
                        omitted += 1
                        continue
                    blob_path = self._download_object(entry)
                    temp_output: Path | None = None
                    try:
                        output = _safe_restore_path(destination, entry["source"], entry["relative_path"])
                        output.parent.mkdir(parents=True, exist_ok=True)
                        _assert_no_reparse_components(output.parent)
                        if is_reparse_point(output) or output.exists():
                            raise ArchiveError("restore destination contains a link or junction")
                        temp_output = output.with_name(output.name + ".dsh-restore-tmp")
                        shutil.copyfile(blob_path, temp_output)
                        if sha256_file(temp_output, chunk_size=self._chunk_size) != entry["sha256"]:
                            temp_output.unlink(missing_ok=True)
                            raise ArchiveError("restored file failed its SHA-256 check")
                        os.replace(temp_output, output)
                        _restore_file_attributes(output, entry)
                        restored += 1
                    finally:
                        blob_path.unlink(missing_ok=True)
                        if temp_output is not None:
                            temp_output.unlink(missing_ok=True)
                (destination / "ARCHIVE-RESTORE.json").write_text(
                    json.dumps({"status": "complete", "format_version": _FORMAT_VERSION,
                                "manifest_version": remote_version,
                                "entries": restore_metadata}, ensure_ascii=False, sort_keys=True, indent=2),
                    encoding="utf-8",
                )
            except Exception as exc:
                incomplete = {"status": "incomplete", "manifest_version": remote_version,
                              "restored": restored, "omitted_source_missing": omitted,
                              "error": _safe_error(exc)}
                try:
                    (destination / "ARCHIVE-RESTORE-INCOMPLETE.json").write_text(
                        json.dumps(incomplete, ensure_ascii=False, sort_keys=True, indent=2), encoding="utf-8"
                    )
                except OSError:
                    pass
                if isinstance(exc, ArchiveError):
                    raise
                raise ArchiveError("archive restore did not complete; see ARCHIVE-RESTORE-INCOMPLETE.json") from exc
            return {"manifest_version": remote_version, "restored": restored, "omitted_source_missing": omitted,
                    "metadata_file": str(destination / "ARCHIVE-RESTORE.json")}

    def close(self) -> None:
        """Commit and close local state; repeated calls are safe."""
        with self._mutex:
            if self._closed:
                return
            self._db.commit()
            self._db.close()
            self._closed = True

    def _validate_local_paths(self) -> None:
        roots = [path for _, _, path, _ in self._configured_roots()]
        _assert_no_reparse_components(self._state_dir, allow_missing=True)
        _reject_p_drive(self._state_dir)
        for root in roots:
            _assert_no_reparse_components(root, allow_missing=True)
            _reject_p_drive(root)
            if _paths_overlap(self._state_dir, root):
                raise ArchiveError("state_dir must not overlap an archive data root")
        for index, left in enumerate(roots):
            for right in roots[index + 1 :]:
                if _paths_overlap(left, right):
                    raise ArchiveError("configured archive roots must not overlap")

    def _configured_roots(self) -> list[tuple[str, str, Path, str]]:
        roots: list[tuple[str, str, Path, str]] = []
        if self._tenant_root is not None:
            roots.append(("tenants", "tenant", self._tenant_root, "tenants"))
        if self._unified_root is not None:
            roots.append(("unified-storage", "unified_storage", self._unified_root, "tree"))
        roots.extend((name, "developer", path, "tree") for name, path in self._developer_roots)
        return roots

    def _initialize_state(self) -> None:
        version = int(self._db.execute("PRAGMA user_version").fetchone()[0])
        if version not in (0, 1, 2, _SCHEMA_VERSION):
            raise ArchiveError(f"unsupported archive state schema version: {version}")
        self._db.executescript(
            "CREATE TABLE IF NOT EXISTS items ("
            " token TEXT PRIMARY KEY, root_token TEXT, payload BLOB NOT NULL, archived_payload BLOB, state TEXT NOT NULL,"
            " is_new INTEGER NOT NULL, blob_id TEXT, updated INTEGER NOT NULL);"
            "CREATE TABLE IF NOT EXISTS archive_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
            "CREATE TABLE IF NOT EXISTS blobs ("
            " object_name TEXT PRIMARY KEY, content_token TEXT NOT NULL, drive_file_id TEXT NOT NULL,"
            " sha256 TEXT NOT NULL, stored_size INTEGER NOT NULL, stored_md5 TEXT, encrypted INTEGER NOT NULL);"
            "CREATE TABLE IF NOT EXISTS manifest_shards ("
            " prefix TEXT PRIMARY KEY, version INTEGER NOT NULL, drive_file_id TEXT NOT NULL, name TEXT NOT NULL);"
            "CREATE TABLE IF NOT EXISTS dirty_shards (prefix TEXT PRIMARY KEY);"
            "CREATE TABLE IF NOT EXISTS archive_conflicts (token TEXT PRIMARY KEY);"
        )
        columns = {row[1] for row in self._db.execute("PRAGMA table_info(items)")}
        if "archived_payload" not in columns:
            self._db.execute("ALTER TABLE items ADD COLUMN archived_payload BLOB")
            self._db.execute("UPDATE items SET archived_payload=payload WHERE state='done'")
        if "root_token" not in columns:
            self._db.execute("ALTER TABLE items ADD COLUMN root_token TEXT")
            for token, payload in self._db.execute("SELECT token,payload FROM items"):
                metadata = self._decrypt_metadata(payload)
                self._db.execute(
                    "UPDATE items SET root_token=? WHERE token=?",
                    (self._root_token_value(metadata.get("root_key", "")), token),
                )
        self._db.execute("CREATE INDEX IF NOT EXISTS items_root_token_idx ON items(root_token)")
        self._db.execute("CREATE TEMP TABLE IF NOT EXISTS scan_seen(token TEXT PRIMARY KEY)")
        root_fingerprint = hmac.new(self._index_key, f"root\0{self._root_id}".encode(), hashlib.sha256).hexdigest()
        key_fingerprint = hmac.new(self._index_key, b"key-fingerprint", hashlib.sha256).hexdigest()
        stored_root = self._get_meta("root_fingerprint")
        stored_key = self._get_meta("key_fingerprint")
        if stored_key is not None and stored_key != key_fingerprint:
            raise ArchiveError("archive state is bound to a different encryption key")
        if stored_root is not None and stored_root != root_fingerprint:
            raise ArchiveError("archive state is bound to a different Drive root_id")
        self._set_meta("root_fingerprint", root_fingerprint)
        self._set_meta("key_fingerprint", key_fingerprint)
        self._db.execute(f"PRAGMA user_version={_SCHEMA_VERSION}")
        self._db.commit()

    def _tenant_files(self, root_name: str, root: Path, alerts: dict[str, int]):
        for tenant in self._iter_entries(root, alerts):
            tenant_path = Path(tenant.path)
            if is_reparse_point(tenant_path):
                alerts["reparse"] += 1
                continue
            if not tenant.is_dir(follow_symlinks=False):
                continue
            tenant_id = tenant.name
            tenant_source = f"tenant-{tenant_id}"
            for file_path, relative in self._walk_files(tenant_path, alerts):
                first_component = relative.parts[0].casefold() if relative.parts else ""
                category = "attachment" if first_component in {"attachments", "file-objects"} else "tenant_data"
                object_file = _is_attachment_object(tenant_path, file_path)
                media_extension = _media_extension(file_path, object_file=object_file)
                sensitive = _must_encrypt(item_category=category, relative=relative,
                                          filename=file_path.name, object_file=object_file,
                                          media_extension=media_extension)
                yield (tenant_source, file_path, relative, category, sensitive, object_file, "tenants")

    def _walk_root(self, source_name: str, category: str, root: Path, alerts: dict[str, int]):
        for file_path, relative in self._walk_files(root, alerts, archive_category=category):
            object_file = category == "unified_storage" and _is_storage_object(relative)
            media_extension = _media_extension(file_path, object_file=object_file)
            sensitive = _must_encrypt(item_category=category, relative=relative,
                                      filename=file_path.name, object_file=object_file,
                                      media_extension=media_extension)
            yield source_name, file_path, relative, category, sensitive, object_file, source_name

    def _walk_files(self, root: Path, alerts: dict[str, int], *, archive_category: str | None = None):
        stack = [(root, PurePosixPath())]
        while stack:
            directory, relative_dir = stack.pop()
            for entry in self._iter_entries(directory, alerts):
                name = entry.name
                child = Path(entry.path)
                relative = relative_dir / name
                if is_reparse_point(child):
                    alerts["reparse"] += 1
                    continue
                try:
                    if entry.is_dir(follow_symlinks=False):
                        stack.append((child, relative))
                    elif entry.is_file(follow_symlinks=False):
                        if archive_category is None:
                            object_file = _is_attachment_object(root, child)
                        else:
                            object_file = archive_category == "unified_storage" and _is_storage_object(relative)
                        if not object_file and _is_snapshot_covered_sqlite_sidecar(child):
                            alerts["sidecars"] += 1
                            continue
                        yield child, relative
                except OSError:
                    alerts["errors"] += 1

    @staticmethod
    def _iter_entries(directory: Path, alerts: dict[str, int]):
        try:
            with os.scandir(directory) as entries:
                return list(entries)
        except OSError:
            alerts["errors"] += 1
            return []

    def _read_item_metadata(
        self,
        source_name: str,
        category: str,
        path: Path,
        relative: PurePosixPath,
        sensitive: bool,
        object_file: bool,
        root_key: str,
    ) -> dict:
        _assert_no_reparse_components(path)
        info = path.stat(follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode):
            raise ArchiveError("archive item is not a regular file")
        is_sqlite = _has_sqlite_header(path)
        make_sqlite_snapshot = is_sqlite and not object_file
        media_extension = _media_extension(path, object_file=object_file)
        wal_signature = _wal_signature(path) if make_sqlite_snapshot else None
        if make_sqlite_snapshot:
            staged = self._temp_path("sqlite-scan-")
            try:
                snapshot_sqlite(path, staged)
                digest = sha256_file(staged, chunk_size=self._chunk_size)
                size = staged.stat().st_size
            finally:
                staged.unlink(missing_ok=True)
        else:
            digest = sha256_file(path, chunk_size=self._chunk_size)
            size = info.st_size
        return {
            "source": source_name,
            "category": category,
            "path": str(path),
            "root_key": root_key,
            "relative_path": relative.as_posix(),
            "sha256": digest,
            "size": size,
            "stat_size": info.st_size,
            "mtime_ns": info.st_mtime_ns,
            "wal_signature": wal_signature,
            "mode": stat.S_IMODE(info.st_mode),
            "hidden": _is_hidden(path, info),
            "visible": not _is_hidden(path, info),
            "source_present": True,
            "sensitive": sensitive or is_sqlite or _is_sensitive_name(path.name),
            "object_file": object_file,
            "sqlite": make_sqlite_snapshot,
            "media_extension": media_extension,
            "content_token": self._content_token(digest),
        }

    def _stage_item(self, item: dict) -> tuple[Path, str, os.stat_result, int]:
        source = Path(item["path"])
        _assert_no_reparse_components(source)
        source_stat = source.stat(follow_symlinks=False)
        if not stat.S_ISREG(source_stat.st_mode):
            raise ArchiveError("source changed to a non-regular file")
        raw = self._temp_path("stage-raw-")
        try:
            if item.get("sqlite"):
                snapshot_sqlite(source, raw)
            else:
                with source.open("rb") as incoming, raw.open("xb") as outgoing:
                    shutil.copyfileobj(incoming, outgoing, length=self._chunk_size)
                after = source.stat(follow_symlinks=False)
                if (source_stat.st_size, source_stat.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                    raise ArchiveError("source changed while it was staged")
            digest = sha256_file(raw, chunk_size=self._chunk_size)
            return raw, digest, source_stat, raw.stat().st_size
        except Exception:
            raw.unlink(missing_ok=True)
            raise

    def _write_manifest(self, manifests_id: str, version: int) -> None:
        dirty = [row[0] for row in self._db.execute("SELECT prefix FROM dirty_shards ORDER BY prefix")]
        if not dirty:
            return
        shard_folder = self._retry(
            lambda: self._drive.ensure_folder(manifests_id, "shards"), "create manifest shard folder"
        )
        for prefix in dirty:
            previous_shard = self._db.execute(
                "SELECT version FROM manifest_shards WHERE prefix=?", (prefix,)
            ).fetchone()
            shard_version = int(previous_shard[0]) + 1 if previous_shard else 1
            entries = []
            for token, archived_payload, blob_id in self._items_in_shard(prefix):
                if archived_payload is None or not blob_id:
                    continue
                item = self._decrypt_metadata(archived_payload)
                if not item.get("blob_name"):
                    continue
                entries.append(self._manifest_entry(token, item, blob_id))
            shard_doc = {"format_version": _FORMAT_VERSION, "prefix": prefix,
                         "version": shard_version, "entries": entries}
            encrypted = self._temp_path("manifest-shard-upload-")
            name = f"shard-{prefix}-v{shard_version:08d}-{secrets.token_hex(4)}.dshenc"
            try:
                self._encrypt_bytes(
                    json.dumps(shard_doc, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8"),
                    encrypted,
                    _MANIFEST_AAD,
                )
                response = self._retry(
                    lambda: self._drive.upload(shard_folder, name, encrypted, file_id=None),
                    "upload manifest shard",
                )
                shard_id = str(response.get("id") or "") if isinstance(response, dict) else ""
                if not shard_id:
                    raise ArchiveError("Drive shard upload returned no file id")
                self._db.execute(
                    "INSERT INTO manifest_shards(prefix,version,drive_file_id,name) VALUES(?,?,?,?) "
                    "ON CONFLICT(prefix) DO UPDATE SET version=excluded.version,"
                    "drive_file_id=excluded.drive_file_id,name=excluded.name",
                    (prefix, shard_version, shard_id, name),
                )
            finally:
                encrypted.unlink(missing_ok=True)

        shard_index = {
            prefix: {"id": drive_id, "name": name, "version": shard_version}
            for prefix, shard_version, drive_id, name in self._db.execute(
                "SELECT prefix,version,drive_file_id,name FROM manifest_shards ORDER BY prefix"
            )
        }
        index_doc = {"format_version": _FORMAT_VERSION, "version": version, "shards": shard_index}
        encrypted = self._temp_path("manifest-index-upload-")
        index_name = f"manifest-v{version:08d}-{secrets.token_hex(4)}.dshenc"
        try:
            self._encrypt_bytes(
                json.dumps(index_doc, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8"),
                encrypted,
                _MANIFEST_AAD,
            )
            response = self._retry(
                lambda: self._drive.upload(manifests_id, index_name, encrypted, file_id=None),
                "upload versioned manifest index",
            )
            if not isinstance(response, dict) or not response.get("id"):
                raise ArchiveError("Drive manifest upload returned no file id")
            self._db.execute("DELETE FROM dirty_shards")
            self._set_meta("manifest_version", str(version))
            self._db.commit()
        finally:
            encrypted.unlink(missing_ok=True)

    def _manifest_needs_refresh(self) -> bool:
        return bool(self._db.execute("SELECT 1 FROM dirty_shards LIMIT 1").fetchone())

    def _download_object(self, entry: dict) -> Path:
        file_id = entry.get("blob_id")
        if not file_id:
            raise ArchiveError("archive object is missing from Drive")
        downloaded = self._temp_path("object-download-")
        plaintext = self._temp_path("object-plain-") if entry["sensitive"] else downloaded
        try:
            self._retry(lambda: self._drive.download(str(file_id), downloaded), "download object")
            if entry["sensitive"]:
                self._decrypt_file(downloaded, plaintext, _BLOB_AAD)
                downloaded.unlink(missing_ok=True)
            digest = sha256_file(plaintext, chunk_size=self._chunk_size)
            if not hmac.compare_digest(digest, entry["sha256"]):
                raise ArchiveError("archive object failed its SHA-256 check")
            return plaintext
        except Exception:
            downloaded.unlink(missing_ok=True)
            if plaintext != downloaded:
                plaintext.unlink(missing_ok=True)
            raise

    def _items_in_shard(self, prefix: str):
        upper = _next_hex_prefix(prefix)
        return self._db.execute(
            "SELECT token,archived_payload,blob_id FROM items "
            "WHERE token>=? AND token<? AND archived_payload IS NOT NULL ORDER BY token",
            (prefix, upper),
        ).fetchall()

    def _manifest_entry(self, token: str, item: dict, blob_id: str) -> dict:
        blob = self._get_blob(item["blob_name"])
        return {
            "path_token": token,
            "source": item["source"],
            "category": item["category"],
            "relative_path": item["relative_path"],
            "sha256": item["sha256"],
            "size": item["size"],
            "mtime_ns": item["mtime_ns"],
            "mode": item["mode"],
            "hidden": item["hidden"],
            "visible": item["visible"],
            "source_present": item["source_present"],
            "sensitive": item["sensitive"],
            "sqlite": item.get("sqlite", False),
            "media_extension": item.get("media_extension"),
            "stat_size": item.get("stat_size", item["size"]),
            "wal_signature": item.get("wal_signature"),
            "blob_name": item["blob_name"],
            "blob_id": blob_id,
            "stored_size": blob["stored_size"] if blob else 0,
            "stored_md5": blob["stored_md5"] if blob else None,
        }

    def _get_blob(self, object_name: str) -> dict | None:
        row = self._db.execute(
            "SELECT content_token,drive_file_id,sha256,stored_size,stored_md5,encrypted "
            "FROM blobs WHERE object_name=?", (object_name,)
        ).fetchone()
        if row is None:
            return None
        return {"content_token": row[0], "drive_file_id": row[1], "sha256": row[2],
                "stored_size": row[3], "stored_md5": row[4], "encrypted": bool(row[5])}

    def _put_blob(self, object_name: str, content_token: str, drive_file_id: str, sha256: str,
                  stored_size: int, stored_md5: str | None, encrypted: bool) -> None:
        if encrypted:
            stored_size = 0
            stored_md5 = None
        self._db.execute(
            "INSERT INTO blobs(object_name,content_token,drive_file_id,sha256,stored_size,stored_md5,encrypted) "
            "VALUES(?,?,?,?,?,?,?) ON CONFLICT(object_name) DO UPDATE SET content_token=excluded.content_token,"
            "drive_file_id=excluded.drive_file_id,sha256=excluded.sha256,stored_size=excluded.stored_size,"
            "stored_md5=excluded.stored_md5,encrypted=excluded.encrypted",
            (object_name, content_token, drive_file_id, sha256, stored_size, stored_md5, int(encrypted)),
        )

    def _verify_remote_object(self, remote: dict, item: dict, sha256: str) -> bool:
        entry = {"blob_id": remote.get("id"), "sensitive": bool(item["sensitive"]), "sha256": sha256}
        try:
            plaintext = self._download_object(entry)
        except ArchiveError:
            return False
        try:
            return hmac.compare_digest(sha256_file(plaintext, chunk_size=self._chunk_size), sha256)
        finally:
            plaintext.unlink(missing_ok=True)

    def _verify_upload_response(self, response: dict, path: Path, item: dict, sha256: str) -> None:
        expected_size = path.stat().st_size
        remote_size = _integer_or_none(response.get("size"))
        if remote_size is not None and remote_size != expected_size:
            raise ArchiveError("uploaded Drive object size does not match the staged file")
        remote_md5 = response.get("md5Checksum")
        if remote_md5:
            digest = hashlib.md5(usedforsecurity=False)
            with path.open("rb") as staged:
                while chunk := staged.read(self._chunk_size):
                    digest.update(chunk)
            if not hmac.compare_digest(digest.hexdigest(), str(remote_md5).lower()):
                raise ArchiveError("uploaded Drive object checksum does not match the staged file")
        elif not self._verify_remote_object(response, item, sha256):
            raise ArchiveError("uploaded Drive object failed content verification")

    def _read_remote_json(self, file_id: str, subject: str) -> dict:
        if not file_id:
            raise ArchiveError(f"{subject} has no Drive id")
        encrypted = self._temp_path("remote-json-download-")
        try:
            self._retry(lambda: self._drive.download(file_id, encrypted), f"download {subject}")
            document = json.loads(self._decrypt_bytes(encrypted, _MANIFEST_AAD).decode("utf-8"))
            if not isinstance(document, dict):
                raise ArchiveError(f"{subject} is not a JSON object")
            return document
        except (OSError, ValueError) as exc:
            raise ArchiveError(f"{subject} could not be authenticated or parsed") from exc
        finally:
            encrypted.unlink(missing_ok=True)

    def _recover_state_from_cloud(self, manifests_id: str) -> bool:
        latest = _latest_manifest(self._list_children(manifests_id))
        if latest is None:
            return False
        index = self._read_remote_json(str(latest.get("id") or ""), "manifest")
        version = _validate_index(index, latest)
        recovered = False
        self._db.execute("SAVEPOINT archive_cloud_recovery")
        try:
            for prefix, reference in index["shards"].items():
                local_shard = self._db.execute(
                    "SELECT version FROM manifest_shards WHERE prefix=?", (prefix,)
                ).fetchone()
                if local_shard and int(local_shard[0]) >= int(reference["version"]):
                    continue
                recovered = True
                shard = self._read_remote_json(str(reference["id"]), "manifest shard")
                for entry in _validate_shard(shard, prefix):
                    path = self._source_path(entry["source"], entry["relative_path"])
                    if not hmac.compare_digest(
                        entry["path_token"], self._path_token(entry["source"], entry["relative_path"])
                    ):
                        raise ArchiveError("manifest path token failed authentication")
                    metadata = _metadata_from_entry(entry, path)
                    metadata["content_token"] = self._content_token(entry["sha256"])
                    token = entry["path_token"]
                    self._put_recovered_item(token, metadata, entry["blob_id"])
                    self._put_blob(entry["blob_name"], self._content_token(entry["sha256"]), entry["blob_id"],
                                   self._content_token(entry["sha256"]), entry["stored_size"], entry.get("stored_md5"),
                                   bool(entry["sensitive"]))
                self._db.execute(
                    "INSERT INTO manifest_shards(prefix,version,drive_file_id,name) VALUES(?,?,?,?) "
                    "ON CONFLICT(prefix) DO UPDATE SET version=excluded.version,"
                    "drive_file_id=excluded.drive_file_id,name=excluded.name",
                    (prefix, int(reference["version"]), str(reference["id"]), str(reference["name"])),
                )
            self._set_meta("manifest_version", str(version))
            self._db.execute("RELEASE archive_cloud_recovery")
            self._db.commit()
            return recovered
        except Exception:
            self._db.execute("ROLLBACK TO archive_cloud_recovery")
            self._db.execute("RELEASE archive_cloud_recovery")
            raise

    def _put_recovered_item(self, token: str, metadata: dict, blob_id: str) -> None:
        current = self._get_item(token)
        payload = self._encrypt_metadata(metadata)
        archived_payload = payload
        root_token = self._root_token_value(metadata.get("root_key", ""))
        if current is None:
            self._db.execute(
                "INSERT INTO items(token,root_token,payload,archived_payload,state,is_new,blob_id,updated) "
                "VALUES(?,?,?,?,?,?,?,?)",
                (token, root_token, payload, archived_payload, "done", 0, blob_id, int(time.time())),
            )
        else:
            self._db.execute(
                "UPDATE items SET root_token=?,archived_payload=?,blob_id=? WHERE token=?",
                (root_token, archived_payload, blob_id, token),
            )

    def _source_path(self, source: str, relative: str) -> Path:
        if source.startswith("tenant-") and self._tenant_root is not None:
            tenant_id = source.removeprefix("tenant-")
            if not tenant_id or tenant_id in {".", ".."} or "/" in tenant_id or "\\" in tenant_id:
                raise ArchiveError("manifest tenant source name is invalid")
            root = self._tenant_root / tenant_id
        elif source == "unified-storage" and self._unified_root is not None:
            root = self._unified_root
        else:
            root = next((path for name, path in self._developer_roots if name == source), None)
            if root is None:
                raise ArchiveError("manifest source does not match a configured data root")
        return root.joinpath(*PurePosixPath(relative).parts)

    def _encrypt_file(self, source: Path, destination: Path, aad: bytes) -> None:
        nonce = os.urandom(12)
        encryptor = Cipher(algorithms.AES(self._enc_key), modes.GCM(nonce)).encryptor()
        encryptor.authenticate_additional_data(aad)
        with source.open("rb") as incoming, destination.open("xb") as outgoing:
            outgoing.write(_ENC_MAGIC + nonce)
            while chunk := incoming.read(self._chunk_size):
                outgoing.write(encryptor.update(chunk))
            outgoing.write(encryptor.finalize())
            outgoing.write(encryptor.tag)

    def _encrypt_bytes(self, plaintext: bytes, destination: Path, aad: bytes) -> None:
        nonce = os.urandom(12)
        encrypted = AESGCM(self._enc_key).encrypt(nonce, plaintext, aad)
        with destination.open("xb") as output:
            output.write(_ENC_MAGIC + nonce + encrypted)

    def _decrypt_bytes(self, source: Path, aad: bytes) -> bytes:
        if is_reparse_point(source):
            raise ArchiveError("encrypted data paths cannot be links or junctions")
        if source.stat().st_size > 256 * 1024 * 1024:
            raise ArchiveError("encrypted manifest exceeds the maximum supported size")
        encrypted = source.read_bytes()
        if len(encrypted) < _ENC_HEADER_SIZE + _ENC_TAG_SIZE or not encrypted.startswith(_ENC_MAGIC):
            raise ArchiveError("encrypted manifest has an unknown or truncated format")
        nonce = encrypted[len(_ENC_MAGIC) : _ENC_HEADER_SIZE]
        try:
            return AESGCM(self._enc_key).decrypt(nonce, encrypted[_ENC_HEADER_SIZE :], aad)
        except Exception as exc:
            raise ArchiveError("encrypted manifest could not be authenticated") from exc

    def _decrypt_file(self, source: Path, destination: Path, aad: bytes) -> None:
        if is_reparse_point(source) or is_reparse_point(destination):
            raise ArchiveError("encrypted data paths cannot be links or junctions")
        size = source.stat().st_size
        if size < _ENC_HEADER_SIZE + _ENC_TAG_SIZE:
            raise ArchiveError("encrypted file is truncated")
        with source.open("rb") as incoming:
            header = incoming.read(_ENC_HEADER_SIZE)
            if len(header) != _ENC_HEADER_SIZE or not header.startswith(_ENC_MAGIC):
                raise ArchiveError("encrypted file has an unknown format")
            nonce = header[len(_ENC_MAGIC) :]
            incoming.seek(size - _ENC_TAG_SIZE)
            tag = incoming.read(_ENC_TAG_SIZE)
            cipher_size = size - _ENC_HEADER_SIZE - _ENC_TAG_SIZE
            incoming.seek(_ENC_HEADER_SIZE)
            decryptor = Cipher(algorithms.AES(self._enc_key), modes.GCM(nonce, tag)).decryptor()
            decryptor.authenticate_additional_data(aad)
            try:
                with destination.open("xb") as outgoing:
                    remaining = cipher_size
                    while remaining:
                        chunk = incoming.read(min(self._chunk_size, remaining))
                        if not chunk:
                            raise ArchiveError("encrypted file is truncated")
                        remaining -= len(chunk)
                        outgoing.write(decryptor.update(chunk))
                    outgoing.write(decryptor.finalize())
            except Exception:
                destination.unlink(missing_ok=True)
                raise

    def _encrypt_metadata(self, value: dict) -> bytes:
        nonce = os.urandom(12)
        body = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        return b"\x01" + nonce + AESGCM(self._enc_key).encrypt(nonce, body, _META_AAD)

    def _decrypt_metadata(self, payload: bytes) -> dict:
        if len(payload) < 30 or payload[0] != 1:
            raise ArchiveError("local archive metadata has an unknown format")
        nonce = payload[1:13]
        try:
            return json.loads(AESGCM(self._enc_key).decrypt(nonce, payload[13:], _META_AAD).decode("utf-8"))
        except Exception as exc:
            raise ArchiveError("local archive metadata could not be authenticated") from exc

    def _put_item(
        self,
        token: str,
        metadata: dict,
        state: str,
        is_new: int,
        blob_id: str | None,
        *,
        archived: bool = False,
    ) -> None:
        metadata["updated_at"] = int(time.time())
        payload = self._encrypt_metadata(metadata)
        root_token = self._root_token_value(metadata.get("root_key", ""))
        if archived:
            self._db.execute(
                "INSERT INTO items(token,root_token,payload,archived_payload,state,is_new,blob_id,updated) "
                "VALUES(?,?,?,?,?,?,?,?) "
                "ON CONFLICT(token) DO UPDATE SET root_token=excluded.root_token,payload=excluded.payload,"
                "archived_payload=excluded.archived_payload,"
                "state=excluded.state,is_new=excluded.is_new,blob_id=excluded.blob_id,updated=excluded.updated",
                (token, root_token, payload, payload, state, int(is_new), blob_id, int(time.time())),
            )
            self._mark_shard_dirty(token)
        else:
            self._db.execute(
                "INSERT INTO items(token,root_token,payload,archived_payload,state,is_new,blob_id,updated) "
                "VALUES(?,?,?,NULL,?,?,?,?) ON CONFLICT(token) DO UPDATE SET root_token=excluded.root_token,"
                "payload=excluded.payload,"
                "state=excluded.state,is_new=excluded.is_new,blob_id=excluded.blob_id,updated=excluded.updated",
                (token, root_token, payload, state, int(is_new), blob_id, int(time.time())),
            )

    def _put_archived_payload(self, token: str, metadata: dict) -> None:
        self._db.execute(
            "UPDATE items SET archived_payload=? WHERE token=?",
            (self._encrypt_metadata(metadata), token),
        )
        self._mark_shard_dirty(token)

    def _get_item(self, token: str, *, include_archived: bool = False) -> dict | None:
        row = self._db.execute(
            "SELECT payload,archived_payload,state,is_new,blob_id FROM items WHERE token=?", (token,)
        ).fetchone()
        if row is None:
            return None
        return {
            "metadata": self._decrypt_metadata(row[0]),
            "archived_metadata": self._decrypt_metadata(row[1])
            if include_archived and row[1] is not None else None,
            "state": row[2],
            "is_new": int(row[3]),
            "blob_id": row[4],
        }

    def _get_archived_metadata(self, token: str) -> dict | None:
        row = self._db.execute("SELECT archived_payload FROM items WHERE token=?", (token,)).fetchone()
        return self._decrypt_metadata(row[0]) if row is not None and row[0] is not None else None

    def _mark_shard_dirty(self, token: str) -> None:
        self._db.execute("INSERT OR IGNORE INTO dirty_shards(prefix) VALUES(?)", (token[:2],))

    def _path_token(self, source: str, relative: str) -> str:
        return hmac.new(self._index_key, f"path\0{source}\0{relative}".encode("utf-8"), hashlib.sha256).hexdigest()

    def _root_token_value(self, root_key: str) -> str:
        return hmac.new(self._index_key, f"root\0{root_key}".encode("utf-8"), hashlib.sha256).hexdigest()

    def _content_token(self, digest: str) -> str:
        return hmac.new(self._index_key, f"content\0{digest}".encode("ascii"), hashlib.sha256).hexdigest()

    @staticmethod
    def _object_name(content_token: str, item: dict) -> str:
        extension = ".dshenc" if item["sensitive"] else (item.get("media_extension") or ".blob")
        return f"{content_token}{extension}"

    def _retry(self, action, operation: str):
        last_error: Exception | None = None
        for attempt in range(self._retry_limit):
            try:
                return action()
            except Exception as exc:
                last_error = exc
                if attempt + 1 < self._retry_limit:
                    time.sleep(min(0.25 * (2**attempt), 2.0))
        raise ArchiveError(f"Drive operation failed: {operation}") from last_error

    def _upload(self, folder_id: str, name: str, path: Path, file_id: str | None) -> dict:
        result = self._retry(
            lambda: self._drive.upload(folder_id, name, path, file_id=file_id), f"upload {name[:8]}"
        )
        if not isinstance(result, dict):
            raise ArchiveError("Drive upload() returned invalid metadata")
        return result

    def _list_children(self, parent: str) -> list[dict]:
        result = self._retry(lambda: self._drive.list_children(parent), "list archive folder")
        if not isinstance(result, list) or any(not isinstance(row, dict) for row in result):
            raise ArchiveError("Drive list_children() returned invalid metadata")
        return result

    def _children_by_name(self, parent: str) -> dict[str, dict]:
        return {str(row.get("name")): row for row in self._list_children(parent) if row.get("name")}

    def _existing_folder_id(self, parent: str, name: str) -> str:
        folders = [
            row for row in self._list_children(parent)
            if row.get("name") == name
            and row.get("mimeType") == "application/vnd.google-apps.folder"
            and _is_not_trashed(row)
        ]
        if len(folders) != 1 or not folders[0].get("id"):
            raise ArchiveError(f"existing Drive folder {name!r} is missing or ambiguous")
        return str(folders[0]["id"])

    def _temp_path(self, prefix: str) -> Path:
        fd, name = tempfile.mkstemp(prefix=prefix, dir=self._state_dir)
        os.close(fd)
        path = Path(name)
        path.unlink()
        return path

    def _set_meta(self, key: str, value: str) -> None:
        self._db.execute(
            "INSERT INTO archive_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, value),
        )

    def _get_meta(self, key: str) -> str | None:
        row = self._db.execute("SELECT value FROM archive_meta WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    def _status_alerts(self, counts: dict[str, int]) -> list[dict]:
        alerts = []
        if counts["failed"]:
            alerts.append({"code": "items_failed", "count": counts["failed"]})
        if counts["pending"]:
            alerts.append({"code": "queue_pending", "count": counts["pending"]})
        for key, code in (("scan_reparse", "linked_paths_skipped"),
                          ("scan_sidecars", "sqlite_sidecars_snapshot_covered"),
                          ("scan_errors", "scan_errors")):
            count = int(self._get_meta(key) or "0")
            if count:
                alerts.append({"code": code, "count": count})
        if self._get_meta("last_drive_error") == "1":
            alerts.append({"code": "drive_unavailable"})
        if self._get_meta("last_manifest_error") == "1":
            alerts.append({"code": "manifest_write_failed"})
        conflict_count = int(self._db.execute("SELECT COUNT(*) FROM archive_conflicts").fetchone()[0])
        if conflict_count:
            alerts.append({"code": "cloud_object_conflict", "count": conflict_count})
        return alerts

    def _append_scan_alerts(self, result: dict) -> None:
        errors = int(self._get_meta("scan_errors") or "0")
        reparse = int(self._get_meta("scan_reparse") or "0")
        sidecars = int(self._get_meta("scan_sidecars") or "0")
        if errors:
            result["alerts"].append({"code": "scan_errors", "count": errors})
            result["failed"] += errors
        if reparse:
            result["alerts"].append({"code": "linked_paths_skipped", "count": reparse})
        if sidecars:
            result["alerts"].append({"code": "sqlite_sidecars_snapshot_covered", "count": sidecars})

    def _validate_restore_destination(self, destination: Path) -> None:
        _assert_no_reparse_components(destination, allow_missing=True)
        _reject_p_drive(destination)
        if _paths_overlap(destination, self._state_dir):
            raise ArchiveError("restore destination must be isolated from archive state")
        for _, _, root, _ in self._configured_roots():
            if _paths_overlap(destination, root):
                raise ArchiveError("restore destination must be isolated from source data")
        if not destination.exists() or not destination.is_dir():
            raise ArchiveError("restore destination must be an existing directory")
        if any(destination.iterdir()):
            raise ArchiveError("restore destination must be empty")

    def _require_open(self) -> None:
        if self._closed:
            raise ArchiveError("archive is closed")

    def _require_drive(self) -> None:
        if self._drive is None:
            raise ArchiveError("Drive client is not configured")
        for method in ("ensure_folder", "list_children", "upload", "download"):
            if not callable(getattr(self._drive, method, None)):
                raise ArchiveError(f"Drive client must implement {method}()")


def _required_string(mapping: Mapping[str, Any], key: str) -> str:
    value = mapping.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ArchiveError(f"archive.{key} must be a non-empty string")
    return value.strip()


def _absolute_path(value: Any, name: str) -> Path:
    if not isinstance(value, (str, os.PathLike)):
        raise ArchiveError(f"{name} must be an absolute path")
    path = Path(value)
    if not path.is_absolute():
        raise ArchiveError(f"{name} must be an absolute path")
    return Path(os.path.abspath(path))


def _optional_root(value: Any, name: str) -> Path | None:
    if value is None:
        return None
    return _absolute_path(value, f"archive.{name}")


def _developer_roots(value: Any) -> list[tuple[str, Path]]:
    if not isinstance(value, list):
        raise ArchiveError("archive.developer_roots must be a list")
    result = []
    names = set()
    for row in value:
        if not isinstance(row, dict):
            raise ArchiveError("each developer root must be an object")
        name = _required_string(row, "name")
        if name in names or name in {".", ".."} or "/" in name or "\\" in name:
            raise ArchiveError("developer root names must be unique single path components")
        names.add(name)
        result.append((f"developer-{name}", _absolute_path(row.get("path"), "developer root path")))
    return result


def _bounded_int(value: Any, name: str, lower: int, upper: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < lower or value > upper:
        raise ArchiveError(f"{name} must be an integer from {lower} through {upper}")
    return value


def _environment_key(name: str) -> bytes:
    raw = os.environ.get(name)
    if raw is None:
        raise ArchiveError(f"encryption key environment variable {name!r} is not set")
    try:
        if re.fullmatch(r"[0-9a-fA-F]{64}", raw):
            key = bytes.fromhex(raw)
        else:
            encoded = raw.removeprefix("base64:")
            key = base64.b64decode(encoded, validate=True)
    except (ValueError, base64.binascii.Error) as exc:
        raise ArchiveError(f"{name} must contain a 32-byte hex or base64 key") from exc
    if len(key) != 32:
        raise ArchiveError(f"{name} must decode to exactly 32 bytes")
    return key


def _assert_no_reparse_components(path: Path, *, allow_missing: bool = False) -> None:
    absolute = Path(os.path.abspath(path))
    current = Path(absolute.anchor)
    for part in absolute.parts[1:]:
        current /= part
        if not current.exists() and not current.is_symlink():
            if allow_missing:
                continue
            raise ArchiveError(f"path does not exist: {current.name}")
        if is_reparse_point(current):
            raise ArchiveError(f"links and junctions are not allowed: {current.name}")


def _reject_p_drive(path: Path) -> None:
    drive = path.drive
    if drive and drive.rstrip(":\\/").casefold() == "p":
        raise ArchiveError("P: drive paths are not allowed")
    if re.match(r"(?i)^p:[\\/]", str(path)):
        raise ArchiveError("P: drive paths are not allowed")


def _paths_overlap(left: Path, right: Path) -> bool:
    left_norm = os.path.normcase(os.path.abspath(left))
    right_norm = os.path.normcase(os.path.abspath(right))
    try:
        return os.path.commonpath((left_norm, right_norm)) in (left_norm, right_norm)
    except ValueError:
        return False


def _media_extension(path: Path, *, object_file: bool) -> str | None:
    suffix = path.suffix.casefold()
    ordinary_extensions = _MEDIA_SUFFIXES | {".md", ".mdx", ".txt"}
    if suffix in ordinary_extensions:
        return suffix
    if suffix or not object_file:
        return None
    try:
        with path.open("rb") as source:
            header = source.read(32)
    except OSError:
        return None
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if header.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if header.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if header.startswith(b"BM"):
        return ".bmp"
    if header[:4] in (b"II*\x00", b"MM\x00*"):
        return ".tif"
    if header.startswith(b"RIFF") and header[8:12] == b"WEBP":
        return ".webp"
    if len(header) >= 12 and header[4:8] == b"ftyp" and header[8:12] in (b"avif", b"avis"):
        return ".avif"
    if header.startswith(b"%PDF-"):
        return ".pdf"
    return None


def _is_sensitive_name(name: str) -> bool:
    lower = name.casefold()
    sensitive_words = ("credential", "secret", "private-key", "private_key", "token", "oauth")
    return (
        lower in {".env", ".env.local", "credentials", "secrets", "secret", "private.key"}
        or any(word in lower for word in sensitive_words)
        or Path(lower).suffix in _SENSITIVE_SUFFIXES
    )


def _must_encrypt(
    item_category: str,
    relative: PurePosixPath,
    filename: str,
    object_file: bool,
    *,
    media_extension: str | None = None,
) -> bool:
    parts = tuple(part.casefold() for part in relative.parts)
    suffix = Path(filename).suffix.casefold() or (media_extension or "")
    if _is_sensitive_name(filename) or any(
        part in {"config", "configs", "credentials", "secrets", "secret", "sessions", "session",
                 "database", "databases", "db", "metadata"}
        for part in parts
    ):
        return True
    if item_category == "tenant_database" or suffix in _SENSITIVE_SUFFIXES:
        return True
    if object_file:
        if item_category == "attachment" and (
            parts[:1] == ("file-objects",)
            or parts[:3] == ("attachments", "v1", "file-objects")
        ):
            return True
        return suffix not in _MEDIA_SUFFIXES and suffix not in {".md", ".mdx", ".txt"}
    if suffix in _MEDIA_SUFFIXES or suffix in {".md", ".mdx", ".txt"}:
        return False
    return True


def _is_storage_object(relative: PurePosixPath) -> bool:
    return any(part.casefold() in {"objects", "files", "media", "assets"} for part in relative.parts)


def _is_attachment_object(root: Path, file_path: Path) -> bool:
    parts = tuple(part.casefold() for part in file_path.relative_to(root).parts)
    if parts[:1] == ("file-objects",):
        return True
    return len(parts) >= 3 and parts[:2] == ("attachments", "v1") and parts[2] in {
        "files", "objects", "file-objects"
    }


def _is_snapshot_covered_sqlite_sidecar(path: Path) -> bool:
    name = path.name.casefold()
    for suffix in _SQLITE_SIDECAR_SUFFIXES:
        if not name.endswith(suffix):
            continue
        database = path.with_name(path.name[: -len(suffix)])
        if database.is_file() and not is_reparse_point(database) and _has_sqlite_header(database):
            return True
    return False


def _wal_signature(path: Path) -> list[list[int]]:
    signature = []
    for suffix in ("-wal", "-shm"):
        sidecar = Path(str(path) + suffix)
        try:
            info = sidecar.stat(follow_symlinks=False)
            if is_reparse_point(sidecar) or not stat.S_ISREG(info.st_mode):
                return [[-1, -1, -1, -1]]
            signature.append([info.st_size, info.st_mtime_ns, info.st_ctime_ns, getattr(info, "st_ino", 0)])
        except FileNotFoundError:
            signature.append([-1, -1, -1, -1])
    return signature


def _same_stat_signature(metadata: dict, path: Path, info: os.stat_result) -> bool:
    if metadata.get("stat_size") != info.st_size or metadata.get("mtime_ns") != info.st_mtime_ns:
        return False
    if metadata.get("mode") != stat.S_IMODE(info.st_mode) or metadata.get("hidden") != _is_hidden(path, info):
        return False
    if metadata.get("sqlite") and metadata.get("wal_signature") != _wal_signature(path):
        return False
    return True


def _has_sqlite_header(path: Path) -> bool:
    try:
        with path.open("rb") as file:
            return file.read(16) == b"SQLite format 3\0"
    except OSError:
        return False


def _is_hidden(path: Path, info: os.stat_result) -> bool:
    hidden_attribute = getattr(stat, "FILE_ATTRIBUTE_HIDDEN", 0x2)
    return path.name.startswith(".") or bool(getattr(info, "st_file_attributes", 0) & hidden_attribute)


def _metadata_changed(before: dict, after: dict) -> bool:
    fields = ("sha256", "size", "mtime_ns", "mode", "hidden", "source_present", "visible", "sensitive")
    return any(before.get(field) != after.get(field) for field in fields)


def _is_not_trashed(row: Mapping[str, Any]) -> bool:
    return row.get("trashed") not in (True, "true", "True")


def _integer_or_none(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _highest_manifest_version(children: list[dict]) -> int:
    versions = []
    for row in children:
        if not _is_not_trashed(row):
            continue
        match = _MANIFEST_PATTERN.fullmatch(str(row.get("name", "")))
        if match:
            versions.append(int(match.group(1)))
    return max(versions, default=0)


def _latest_manifest(children: list[dict]) -> dict | None:
    manifests = []
    for row in children:
        if not _is_not_trashed(row):
            continue
        match = _MANIFEST_PATTERN.fullmatch(str(row.get("name", "")))
        if match:
            manifests.append((int(match.group(1)), str(row.get("modifiedTime", "")), row))
    return max(manifests, key=lambda item: (item[0], item[1]))[2] if manifests else None


def _safe_restore_path(destination: Path, source: str, relative: str) -> Path:
    if not source or "\0" in source or "/" in source or "\\" in source or source in {".", ".."}:
        raise ArchiveError("manifest source name is invalid")
    if not relative or "\\" in relative or "\0" in relative:
        raise ArchiveError("manifest relative path is invalid")
    pure = PurePosixPath(relative)
    if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
        raise ArchiveError("manifest relative path escapes its source directory")
    output_root = destination / source
    output = output_root.joinpath(*pure.parts)
    if not _paths_overlap(output_root, output) or not _paths_overlap(destination, output):
        raise ArchiveError("manifest path escapes the restore destination")
    return output


def _validate_index(document: Any, remote_file: dict) -> int:
    if not isinstance(document, dict) or document.get("format_version") != _FORMAT_VERSION:
        raise ArchiveError("archive manifest format version is not supported")
    if not isinstance(document.get("version"), int) or not isinstance(document.get("shards"), dict):
        raise ArchiveError("archive manifest index is incomplete")
    match = _MANIFEST_PATTERN.fullmatch(str(remote_file.get("name", "")))
    if match is None or int(match.group(1)) != document["version"]:
        raise ArchiveError("manifest version does not match its Drive filename")
    for prefix, reference in document["shards"].items():
        if not re.fullmatch(r"[0-9a-f]{2}", str(prefix)) or not isinstance(reference, dict):
            raise ArchiveError("manifest shard reference is invalid")
        if not isinstance(reference.get("id"), str) or not reference["id"]:
            raise ArchiveError("manifest shard reference has no Drive id")
        if not isinstance(reference.get("name"), str) or not isinstance(reference.get("version"), int):
            raise ArchiveError("manifest shard reference is incomplete")
        shard_match = _SHARD_PATTERN.fullmatch(reference["name"])
        if shard_match is None or shard_match.group(1) != prefix or int(shard_match.group(2)) != reference["version"]:
            raise ArchiveError("manifest shard filename does not match its index")
    return document["version"]


def _validate_shard(document: Any, prefix: str) -> list[dict]:
    if not isinstance(document, dict) or document.get("format_version") != _FORMAT_VERSION:
        raise ArchiveError("manifest shard format version is not supported")
    if document.get("prefix") != prefix or not isinstance(document.get("version"), int):
        raise ArchiveError("manifest shard version or prefix is invalid")
    if not isinstance(document.get("entries"), list):
        raise ArchiveError("manifest shard entries are missing")
    required = {
        "path_token", "source", "category", "relative_path", "sha256", "size", "stat_size", "mtime_ns",
        "mode", "hidden", "visible", "source_present", "sensitive", "sqlite", "wal_signature", "blob_name",
        "media_extension", "blob_id", "stored_size", "stored_md5",
    }
    entries = []
    paths = set()
    for entry in document["entries"]:
        if not isinstance(entry, dict) or not required.issubset(entry):
            raise ArchiveError("manifest shard entry is incomplete")
        if not re.fullmatch(r"[0-9a-f]{64}", str(entry["path_token"])) or not entry["path_token"].startswith(prefix):
            raise ArchiveError("manifest shard contains an invalid path token")
        if not re.fullmatch(r"[0-9a-f]{64}", str(entry["sha256"])):
            raise ArchiveError("manifest shard contains an invalid file checksum")
        for key in ("size", "stat_size", "mtime_ns", "mode", "stored_size"):
            if isinstance(entry[key], bool) or not isinstance(entry[key], int) or entry[key] < 0:
                raise ArchiveError("manifest shard contains invalid file metadata")
        for key in ("hidden", "visible", "source_present", "sensitive", "sqlite"):
            if not isinstance(entry[key], bool):
                raise ArchiveError("manifest shard contains invalid status metadata")
        if not isinstance(entry["source"], str) or not isinstance(entry["category"], str):
            raise ArchiveError("manifest shard source metadata is invalid")
        _safe_restore_path(Path("."), entry["source"], entry["relative_path"])
        if not isinstance(entry["blob_id"], str) or not entry["blob_id"]:
            raise ArchiveError("manifest shard entry has no Drive object id")
        if not isinstance(entry["blob_name"], str) or not entry["blob_name"]:
            raise ArchiveError("manifest shard entry has no content object name")
        key = (entry["source"], entry["relative_path"])
        if key in paths:
            raise ArchiveError("manifest shard contains duplicate file paths")
        paths.add(key)
        entries.append(entry)
    return entries


def _metadata_from_entry(entry: dict, path: Path) -> dict:
    source = entry["source"]
    return {
        "source": source,
        "root_key": "tenants" if source.startswith("tenant-") else source,
        "category": entry["category"],
        "path": str(path),
        "relative_path": entry["relative_path"],
        "sha256": entry["sha256"],
        "size": entry["size"],
        "stat_size": entry["stat_size"],
        "mtime_ns": entry["mtime_ns"],
        "mode": entry["mode"],
        "hidden": entry["hidden"],
        "visible": entry["visible"],
        "source_present": entry["source_present"],
        "sensitive": entry["sensitive"],
        "sqlite": entry["sqlite"],
        "media_extension": entry["media_extension"],
        "wal_signature": entry["wal_signature"],
        "blob_name": entry["blob_name"],
        "content_token": "",
        "error": None,
    }


def _next_hex_prefix(prefix: str) -> str:
    value = int(prefix, 16) + 1
    if value >= 16 ** len(prefix):
        return "g"
    return format(value, "x").zfill(len(prefix))


def _restore_file_attributes(path: Path, entry: dict) -> None:
    try:
        os.chmod(path, int(entry["mode"]) & 0o777)
        os.utime(path, ns=(int(entry["mtime_ns"]), int(entry["mtime_ns"])))
    except (OSError, TypeError, ValueError):
        pass


def _safe_error(error: Exception) -> str:
    if _is_drive_conflict(error):
        return "cloud_object_conflict"
    if isinstance(error, BackupError):
        return "local_snapshot_failed"
    if isinstance(error, ArchiveError):
        return "archive_operation_failed"
    return "drive_operation_failed"


def _is_drive_conflict(error: Exception) -> bool:
    current: BaseException | None = error
    while current is not None:
        if isinstance(current, ArchiveConflictError) or type(current).__name__ == "DriveConflictError":
            return True
        current = current.__cause__
    return False
