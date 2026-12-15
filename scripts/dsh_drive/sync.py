"""Safe synchronization of an explicitly configured public media tree."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import stat
import tempfile
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Callable, Iterator


FOLDER_MIME = "application/vnd.google-apps.folder"
GOOGLE_NATIVE_PREFIX = "application/vnd.google-apps."
STATE_VERSION = 1


class SyncError(RuntimeError):
    """The sync configuration or a safety invariant is invalid."""


class SyncBusy(SyncError):
    """Another sync process owns the state directory lock."""


class SyncNetworkError(SyncError):
    """A Drive operation failed after its automatic retries."""


class _MissingDriveItem(Exception):
    pass


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _is_http_404(error: Exception) -> bool:
    return getattr(error, "status_code", None) == 404 or getattr(error, "status", None) == 404


def _is_network_error(error: Exception) -> bool:
    return isinstance(error, (SyncNetworkError, ConnectionError, TimeoutError)) or getattr(error, "status", None) is not None or getattr(error, "status_code", None) is not None


def _is_transient_drive_error(error: Exception) -> bool:
    status = getattr(error, "status_code", None) or getattr(error, "status", None)
    if status is not None:
        return status in {408, 429, 500, 502, 503, 504}
    if type(error).__name__.startswith("Drive"):
        return False
    return isinstance(error, (ConnectionError, TimeoutError, OSError))


def _digests(path: Path) -> dict[str, Any]:
    sha256 = hashlib.sha256()
    md5 = hashlib.md5(usedforsecurity=False)
    size = 0
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha256.update(chunk)
            md5.update(chunk)
            size += len(chunk)
    return {"sha256": sha256.hexdigest(), "md5": md5.hexdigest(), "size": size}


def _is_reparse(path: Path) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if stat.S_ISLNK(info.st_mode):
        return True
    attributes = getattr(info, "st_file_attributes", 0)
    reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    return bool(attributes & reparse_flag)


def _absolute_path(value: str | os.PathLike[str], label: str) -> Path:
    path = Path(value)
    if not path.is_absolute():
        raise SyncError(f"{label} must be an absolute path: {path}")
    if ".." in path.parts:
        raise SyncError(f"{label} may not contain '..': {path}")
    if path.drive.casefold() == "p:":
        raise SyncError(f"{label} may not use the P: drive")
    return path


def _configured_paths(config: dict[str, Any]) -> tuple[Path, Path, list[Path], list[Path]]:
    """Return public/state/archive/credential paths used for separation checks."""
    public = config.get("public") or {}
    root = _absolute_path(public.get("local_root", ""), "public.local_root")
    state_dir = _absolute_path(config.get("state_dir", ""), "state_dir")
    archive = config.get("archive") or {}
    archive_sources: list[Path] = []
    for key in ("tenants_root", "unified_storage_root"):
        raw = archive.get(key)
        if raw:
            archive_sources.append(_absolute_path(raw, f"archive.{key}"))
    developer_roots = archive.get("developer_roots", [])
    if developer_roots:
        if not isinstance(developer_roots, list):
            raise SyncError("archive.developer_roots must be a list")
        for index, entry in enumerate(developer_roots):
            if not isinstance(entry, dict) or not entry.get("path"):
                raise SyncError(f"archive.developer_roots[{index}].path is required")
            archive_sources.append(_absolute_path(entry["path"], f"archive.developer_roots[{index}].path"))
    drive = config.get("drive") or {}
    credential_paths: list[Path] = []
    for key in ("client_secrets_file", "token_file"):
        raw = drive.get(key)
        if raw:
            credential_paths.append(_absolute_path(raw, f"drive.{key}"))
    for archive_path in archive_sources:
        if _overlaps(root, archive_path):
            raise SyncError(f"public.local_root overlaps archive source {archive_path}")
        if _overlaps(state_dir, archive_path):
            raise SyncError(f"state_dir overlaps archive source {archive_path}")
        for credential_path in credential_paths:
            if _overlaps(archive_path, credential_path):
                raise SyncError(f"archive source overlaps a Drive credential path: {credential_path}")
    for credential_path in credential_paths:
        if _overlaps(root, credential_path) or _overlaps(state_dir, credential_path):
            raise SyncError(f"Drive credentials must be outside public.local_root and state_dir: {credential_path}")
    for source_path in archive_sources:
        _reject_reparse_ancestors(source_path, "archive source")
    for credential_path in credential_paths:
        _reject_reparse_ancestors(credential_path, "Drive credential path")
    return root, state_dir, archive_sources, credential_paths


def _reject_reparse_ancestors(path: Path, label: str) -> None:
    for item in reversed((path, *path.parents)):
        if _is_reparse(item):
            raise SyncError(f"{label} crosses a symbolic link or junction: {item}")


def _overlaps(left: Path, right: Path) -> bool:
    left_norm = os.path.normcase(os.path.abspath(left))
    right_norm = os.path.normcase(os.path.abspath(right))
    try:
        return os.path.commonpath((left_norm, right_norm)) in (left_norm, right_norm)
    except ValueError:
        return False


def _safe_component(name: str) -> str:
    if not name or name in {".", ".."} or "\x00" in name:
        raise SyncError(f"unsafe Drive name: {name!r}")
    if "/" in name or "\\" in name or ":" in name:
        raise SyncError(f"Drive names must be a single path component: {name!r}")
    if any(ord(char) < 32 for char in name):
        raise SyncError(f"Drive names may not contain control characters: {name!r}")
    return name


def _safe_relative(value: str) -> PurePosixPath:
    path = PurePosixPath(value)
    if path.is_absolute() or not path.parts or any(part in {"", ".", ".."} for part in path.parts):
        raise SyncError(f"unsafe relative path: {value!r}")
    for part in path.parts:
        _safe_component(part)
    return path


def _atomic_json(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _reject_reparse_ancestors(path.parent, "state directory")
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        if os.name != "nt":
            os.chmod(temporary, 0o600)
        os.replace(temporary, path)
        if os.name != "nt":
            directory_fd = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


@contextmanager
def process_lock(path: Path) -> Iterator[None]:
    """Hold an OS-backed, non-blocking lock for a complete operation."""
    path.parent.mkdir(parents=True, exist_ok=True)
    _reject_reparse_ancestors(path.parent, "state directory")
    if _is_reparse(path):
        raise SyncError(f"refusing to lock through a symbolic link or junction: {path}")
    stream = path.open("a+b")
    try:
        stream.seek(0)
        if os.name == "nt":
            import msvcrt

            if path.stat().st_size == 0:
                stream.write(b"\0")
                stream.flush()
            stream.seek(0)
            try:
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise SyncBusy("a DSH Drive operation already holds the state lock") from error
        else:
            import fcntl

            try:
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as error:
                raise SyncBusy("a DSH Drive operation already holds the state lock") from error
        yield
    finally:
        try:
            if os.name == "nt":
                import msvcrt

                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        stream.close()


class PublicSync:
    """Synchronize one public local tree with its configured Drive folder.

    ``public.role`` is ``developer`` for two-way publishing or ``service`` for
    a one-way Drive mirror. The service role never uploads or trashes Drive
    files. A Drive list omission or 404 is inconclusive; removal requires
    metadata that explicitly marks an item trashed or outside its tracked
    parent chain.
    """

    def __init__(self, config: dict[str, Any], drive: Any, *, sleeper: Callable[[float], None] = time.sleep):
        public = config.get("public")
        if not isinstance(public, dict):
            raise SyncError("config.public must be an object")
        self.role = public.get("role")
        if self.role not in {"developer", "service"}:
            raise SyncError("public.role must be 'developer' or 'service'")
        self.root, self.state_dir, _, _ = _configured_paths(config)
        if _overlaps(self.root, self.state_dir):
            raise SyncError("state_dir and public.local_root must be separate trees")
        _reject_reparse_ancestors(self.root, "public.local_root")
        _reject_reparse_ancestors(self.state_dir, "state_dir")
        if not self.root.exists() or not self.root.is_dir():
            raise SyncError(f"public.local_root must already exist; refusing to create an empty replacement: {self.root}")
        if _is_reparse(self.root):
            raise SyncError(f"public.local_root may not be a symbolic link or junction: {self.root}")
        self.state_dir.mkdir(parents=True, exist_ok=True)
        _reject_reparse_ancestors(self.root, "public.local_root")
        _reject_reparse_ancestors(self.state_dir, "state_dir")
        self.root_id = str(public.get("root_id", "")).strip()
        if not self.root_id:
            raise SyncError("public.root_id is required; run the CLI init command first")
        if public.get("content_class") != "public":
            raise SyncError("public.content_class must be the explicit value 'public'")
        archive_root_id = str((config.get("archive") or {}).get("root_id", "")).strip()
        if archive_root_id and archive_root_id == self.root_id:
            raise SyncError("public.root_id and archive.root_id must be different Drive folders")
        self.drive = drive
        self.retry_limit = max(1, min(int(public.get("retry_limit", 3)), 8))
        self.retry_backoff = max(0.0, min(float(public.get("retry_backoff_seconds", 1)), 60.0))
        self.interval = max(2.0, min(float(public.get("interval_seconds", 60)), 86400.0))
        self.sleeper = sleeper
        self.state_path = self.state_dir / "public-sync-state.json"
        operation_lock = config.get("_operation_lock_path")
        self.lock_path = _absolute_path(operation_lock, "_operation_lock_path") if operation_lock else self.state_dir / "public-sync.lock"
        if not _overlaps(self.state_dir, self.lock_path) or os.path.normcase(os.path.dirname(self.lock_path)) != os.path.normcase(str(self.state_dir)):
            raise SyncError("_operation_lock_path must be directly inside state_dir")
        self.pause_path = self.state_dir / "public-sync.paused"
        self.quarantine_dir = self.state_dir / "public-sync-quarantine"
        self.marker_path = self.root / ".dsh-public-sync-root.json"

    def _empty_state(self) -> dict[str, Any]:
        return {
            "schema_version": STATE_VERSION,
            "role": self.role,
            "updated_at": _utc_now(),
            "last_attempt_at": None,
            "last_success_at": None,
            "last_result": None,
            "last_network_error": None,
            "pending_local": [],
            "alert_sequence": 0,
            "identity": None,
            "files": {},
            "folders": {},
            "alerts": [],
        }

    def _read_state(self) -> dict[str, Any]:
        if not self.state_path.exists():
            return self._empty_state()
        _reject_reparse_ancestors(self.state_path, "sync state")
        try:
            value = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise SyncError(f"cannot read sync state safely: {error}") from error
        if not isinstance(value, dict) or value.get("schema_version") != STATE_VERSION:
            raise SyncError("sync state has an unsupported or invalid schema")
        value.setdefault("files", {})
        value.setdefault("folders", {})
        value.setdefault("alerts", [])
        return value

    def _write_state(self, state: dict[str, Any]) -> None:
        state["updated_at"] = _utc_now()
        _atomic_json(self.state_path, state)

    def bind_root(self) -> dict[str, Any]:
        """Bind this local path and Drive folder once during explicit CLI init."""
        if _is_reparse(self.marker_path):
            raise SyncError("public root identity marker may not be a symbolic link or junction")
        state = self._read_state()
        root_path = os.path.normcase(os.path.abspath(self.root))
        identity = {
            "role": self.role,
            "local_root": root_path,
            "drive_root_id": self.root_id,
        }
        if state.get("identity"):
            saved = state["identity"]
            if any(saved.get(key) != value for key, value in identity.items()):
                raise SyncError("role, local root, or Drive root changed after initialization; refusing to sync")
            if not self.marker_path.is_file():
                raise SyncError("public root identity marker is missing; refusing to treat this as an empty tree")
            try:
                marker = json.loads(self.marker_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as error:
                raise SyncError(f"public root identity marker is unreadable: {error}") from error
            if marker != saved:
                raise SyncError("public root identity marker does not match persistent sync state")
            return saved
        if state.get("files"):
            raise SyncError("sync state has tracked files but no root identity; refusing to rebind")
        if self.marker_path.exists():
            try:
                marker = json.loads(self.marker_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as error:
                raise SyncError(f"public root identity marker is unreadable: {error}") from error
            if not isinstance(marker, dict) or any(marker.get(key) != value for key, value in identity.items()):
                raise SyncError("existing public root marker belongs to another role, path, or Drive folder")
            if not marker.get("marker_id"):
                raise SyncError("existing public root marker is missing its identity token")
            state["identity"] = marker
        else:
            identity["marker_id"] = uuid.uuid4().hex
            _atomic_json(self.marker_path, identity)
            state["identity"] = identity
        self._write_state(state)
        return state["identity"]

    def _assert_identity(self, state: dict[str, Any]) -> None:
        identity = state.get("identity")
        if not identity:
            raise SyncError("public root is not initialized; run the CLI init command first")
        expected = {
            "role": self.role,
            "local_root": os.path.normcase(os.path.abspath(self.root)),
            "drive_root_id": self.root_id,
        }
        if any(identity.get(key) != value for key, value in expected.items()):
            raise SyncError("role, local root, or Drive root changed after initialization; refusing to sync")
        if not self.marker_path.is_file() or _is_reparse(self.marker_path):
            raise SyncError("public root identity marker is missing; refusing to treat this as an empty tree")
        try:
            marker = json.loads(self.marker_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise SyncError(f"public root identity marker is unreadable: {error}") from error
        if marker != identity:
            raise SyncError("public root identity marker does not match persistent sync state")

    def _alert(self, state: dict[str, Any], category: str, message: str, *, path: str | None = None) -> None:
        alert = {"time": _utc_now(), "category": category, "message": message}
        if path is not None:
            alert["path"] = path
        alerts = state.setdefault("alerts", [])
        alerts.append(alert)
        del alerts[:-200]
        state["alert_sequence"] = int(state.get("alert_sequence", 0)) + 1
        state["last_result"] = category
        if category == "network_failure":
            state["last_network_error"] = {"time": alert["time"], "message": message}
        self._write_state(state)

    def status(self) -> dict[str, Any]:
        state = self._read_state()
        return {
            "role": self.role,
            "root_id": self.root_id,
            "local_root": str(self.root),
            "paused": self.pause_path.exists(),
            "last_attempt_at": state.get("last_attempt_at"),
            "last_success_at": state.get("last_success_at"),
            "last_result": state.get("last_result"),
            "last_network_error": state.get("last_network_error"),
            "pending_local_files": state.get("pending_local", []),
            "pending_local_count": len(state.get("pending_local", [])),
            "tracked_files": len(state.get("files", {})),
            "alerts": state.get("alerts", [])[-50:],
        }

    def pause(self) -> None:
        _reject_reparse_ancestors(self.state_dir, "state_dir")
        _atomic_json(self.pause_path, {"paused_at": _utc_now()})

    def resume(self) -> None:
        _reject_reparse_ancestors(self.state_dir, "state_dir")
        try:
            self.pause_path.unlink()
        except FileNotFoundError:
            pass

    def once(self, *, extra_cycle: Callable[[], Any] | None = None) -> dict[str, Any]:
        errors: list[Exception] = []
        with process_lock(self.lock_path):
            try:
                self._cycle()
            except Exception as error:
                state = self._read_state()
                category = "network_failure" if _is_network_error(error) else "local_failure"
                self._alert(state, category, str(error))
                errors.append(error)
            if extra_cycle is not None:
                try:
                    extra_cycle()
                except Exception as error:
                    state = self._read_state()
                    self._alert(state, "archive_failure", str(error))
                    errors.append(error)
        if errors:
            if len(errors) == 1:
                raise errors[0]
            raise SyncError("; ".join(str(error) for error in errors)) from errors[0]
        return self.status()

    def run_forever(self, *, extra_cycle: Callable[[], Any] | None = None) -> None:
        with process_lock(self.lock_path):
            while True:
                if not self.pause_path.exists():
                    try:
                        self._cycle()
                    except KeyboardInterrupt:
                        raise
                    except Exception as error:
                        state = self._read_state()
                        category = "network_failure" if _is_network_error(error) else "local_failure"
                        self._alert(state, category, str(error))
                if extra_cycle is not None:
                    try:
                        extra_cycle()
                    except KeyboardInterrupt:
                        raise
                    except Exception as error:
                        state = self._read_state()
                        self._alert(state, "archive_failure", str(error))
                self.sleeper(self.interval)

    def _retry(self, callback: Callable[[], Any], stage: str) -> Any:
        for attempt in range(self.retry_limit):
            try:
                return callback()
            except Exception as error:
                if _is_http_404(error) or not _is_transient_drive_error(error):
                    raise
                if attempt + 1 == self.retry_limit:
                    raise SyncNetworkError(f"Drive {stage} failed after {self.retry_limit} attempts: {error}") from error
                delay = self.retry_backoff * (2 ** attempt)
                if delay:
                    self.sleeper(delay)
        raise AssertionError(f"unreachable retry path: {stage}")

    def _scan_local(self, state: dict[str, Any]) -> dict[str, dict[str, Any]]:
        files: dict[str, dict[str, Any]] = {}
        folded: dict[str, str] = {}
        previous_by_path = {
            str(entry.get("local_path")): entry
            for entry in state.get("files", {}).values()
            if entry.get("local_path")
        }
        root_device = self.root.stat().st_dev
        pending = [self.root]
        while pending:
            directory = pending.pop()
            _reject_reparse_ancestors(directory, "public tree")
            try:
                entries = list(os.scandir(directory))
            except OSError as error:
                raise SyncError(f"local scan is incomplete at {directory}: {error}") from error
            for entry in entries:
                path = Path(entry.path)
                if _is_reparse(path):
                    raise SyncError(f"public tree contains a symbolic link or junction: {path}")
                try:
                    # DirEntry.stat() may report st_dev == 0 on Windows even
                    # when Path.stat() identifies the file's actual volume.
                    before = path.stat(follow_symlinks=False)
                    if before.st_dev != root_device:
                        raise SyncError(f"public tree crosses onto another mounted filesystem: {path}")
                    if entry.is_dir(follow_symlinks=False):
                        pending.append(path)
                        continue
                    if not entry.is_file(follow_symlinks=False):
                        raise SyncError(f"public tree contains a non-regular item: {path}")
                    if before.st_nlink > 1:
                        raise SyncError(f"public tree may not contain hard-linked files: {path}")
                    relative = path.relative_to(self.root).as_posix()
                    safe_rel = _safe_relative(relative).as_posix()
                    if safe_rel == ".dsh-public-sync-root.json":
                        continue
                    folded_name = safe_rel.casefold()
                    if folded_name in folded and folded[folded_name] != safe_rel:
                        raise SyncError(f"local paths collide without regard to case: {folded[folded_name]} and {safe_rel}")
                    folded[folded_name] = safe_rel
                    after = path.stat(follow_symlinks=False)
                    if before.st_size != after.st_size or before.st_mtime_ns != after.st_mtime_ns:
                        raise SyncError(f"file changed while it was being scanned: {path}")
                    previous = previous_by_path.get(safe_rel)
                    if (
                        previous
                        and previous.get("local_size") == after.st_size
                        and previous.get("local_mtime_ns") == after.st_mtime_ns
                        and previous.get("local_sha256")
                        and previous.get("local_md5")
                    ):
                        digest = {
                            "sha256": previous["local_sha256"],
                            "md5": previous["local_md5"],
                            "size": after.st_size,
                        }
                    else:
                        digest = _digests(path)
                    files[safe_rel] = {
                        **digest,
                        "mtime_ns": after.st_mtime_ns,
                    }
                except OSError as error:
                    raise SyncError(f"local scan is incomplete at {path}: {error}") from error
        return files

    def _list_remote(self) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
        files: dict[str, dict[str, Any]] = {}
        folders: dict[str, dict[str, Any]] = {
            self.root_id: {"id": self.root_id, "path": "", "parent_id": None, "name": ""}
        }
        path_by_folder = {self.root_id: ""}
        pending = [self.root_id]
        visited = {self.root_id}
        folded_paths: dict[str, str] = {}
        while pending:
            parent_id = pending.pop()
            parent_path = path_by_folder[parent_id]
            children = self._retry(lambda: self.drive.list_children(parent_id), "list children")
            if not isinstance(children, list):
                raise SyncError(f"Drive returned an invalid child list for folder {parent_id}")
            for metadata in children:
                if (
                    not isinstance(metadata, dict)
                    or not isinstance(metadata.get("id"), str)
                    or not isinstance(metadata.get("name"), str)
                    or not isinstance(metadata.get("mimeType"), str)
                    or not isinstance(metadata.get("parents"), list)
                    or parent_id not in metadata.get("parents", [])
                    or not isinstance(metadata.get("trashed"), bool)
                ):
                    raise SyncError(f"Drive returned incomplete metadata in folder {parent_id}")
                if metadata.get("trashed") is True:
                    continue
                name = _safe_component(metadata["name"])
                relative = (PurePosixPath(parent_path) / name).as_posix() if parent_path else name
                relative = _safe_relative(relative).as_posix()
                if not parent_path and relative == ".dsh-public-sync-root.json":
                    raise SyncError("the root identity marker name is reserved in Drive")
                folded = relative.casefold()
                if folded in folded_paths:
                    raise SyncError(f"Drive paths collide by name or case: {folded_paths[folded]} and {relative}")
                folded_paths[folded] = relative
                identifier = metadata["id"]
                if metadata["mimeType"] == FOLDER_MIME:
                    if identifier in visited:
                        raise SyncError(f"Drive folder cycle or duplicate ID detected: {identifier}")
                    visited.add(identifier)
                    path_by_folder[identifier] = relative
                    folders[identifier] = {
                        "id": identifier,
                        "path": relative,
                        "parent_id": parent_id,
                        "name": name,
                    }
                    pending.append(identifier)
                elif str(metadata["mimeType"]).startswith(GOOGLE_NATIVE_PREFIX):
                    continue
                else:
                    files[identifier] = {
                        **metadata,
                        "path": relative,
                        "parent_id": parent_id,
                    }
        return files, folders

    def _target(self, relative: str) -> Path:
        safe = _safe_relative(relative)
        target = self.root.joinpath(*safe.parts)
        try:
            target.relative_to(self.root)
        except ValueError as error:
            raise SyncError(f"path escaped the configured public root: {relative}") from error
        return target

    def _prepare_parent(self, target: Path, *, create: bool) -> None:
        relative_parent = target.parent.relative_to(self.root)
        current = self.root
        for part in relative_parent.parts:
            current = current / part
            if current.exists():
                if _is_reparse(current) or not current.is_dir():
                    raise SyncError(f"public path parent is not a safe directory: {current}")
            elif create:
                current.mkdir()
        _reject_reparse_ancestors(target.parent, "public target")

    def _atomic_copy(self, source: Path, target: Path) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        _reject_reparse_ancestors(target.parent, "copy destination")
        fd, temporary = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
        try:
            with os.fdopen(fd, "wb") as output, source.open("rb") as input_stream:
                shutil.copyfileobj(input_stream, output, length=1024 * 1024)
                output.flush()
                os.fsync(output.fileno())
            if os.name != "nt":
                os.chmod(temporary, 0o600)
            os.replace(temporary, target)
        finally:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass

    def _atomic_download(self, metadata: dict[str, Any], target: Path) -> dict[str, Any]:
        self._prepare_parent(target, create=True)
        if target.exists() and _is_reparse(target):
            raise SyncError(f"refusing to replace a link: {target}")
        temporary = target.parent / f".{target.name}.dsh-{uuid.uuid4().hex}.tmp"
        try:
            self._retry(lambda: self.drive.download(str(metadata["id"]), temporary), "download")
            if not temporary.is_file() or _is_reparse(temporary):
                raise SyncError(f"Drive download did not produce a regular temporary file: {temporary}")
            result = _digests(temporary)
            expected_size = metadata.get("size")
            expected_md5 = metadata.get("md5Checksum")
            if expected_size is None or not expected_md5:
                raise SyncError(f"Drive metadata lacks size or MD5 required to verify {metadata.get('name')}")
            if int(expected_size) != result["size"]:
                raise SyncError(f"download size did not match Drive metadata for {metadata.get('name')}")
            if str(expected_md5).lower() != result["md5"].lower():
                raise SyncError(f"download checksum did not match Drive metadata for {metadata.get('name')}")
            self._prepare_parent(target, create=True)
            os.replace(temporary, target)
            return result
        finally:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass

    def _stage_upload(self, source: Path) -> tuple[Path, dict[str, Any]]:
        stage_dir = self.state_dir / "public-sync-staging"
        stage_dir.mkdir(parents=True, exist_ok=True)
        _reject_reparse_ancestors(stage_dir, "staging directory")
        before = _digests(source)["sha256"]
        fd, temporary = tempfile.mkstemp(prefix="upload-", suffix=".bin", dir=stage_dir)
        try:
            with os.fdopen(fd, "wb") as output, source.open("rb") as input_stream:
                shutil.copyfileobj(input_stream, output, length=1024 * 1024)
                output.flush()
                os.fsync(output.fileno())
            after = _digests(source)["sha256"]
            snapshot_digest = _digests(Path(temporary))
            snapshot = snapshot_digest["sha256"]
            if before != after or before != snapshot:
                raise SyncError(f"file changed while preparing upload: {source}")
            return Path(temporary), snapshot_digest
        except Exception:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass
            raise

    def _upload(self, parent_id: str, name: str, source: Path, *, file_id: str | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
        staged, digest = self._stage_upload(source)
        try:
            metadata = self._retry(
                lambda: self.drive.upload(parent_id, name, staged, file_id=file_id),
                "upload",
            )
            if not isinstance(metadata, dict) or not metadata.get("id"):
                raise SyncError("Drive upload returned no file ID")
            if metadata.get("name") not in (None, name):
                raise SyncError(f"Drive upload returned unexpected name {metadata.get('name')!r}")
            returned_parents = metadata.get("parents")
            if not isinstance(returned_parents, list) or parent_id not in returned_parents:
                raise SyncError(f"Drive upload returned an unexpected parent for {name}")
            if metadata.get("size") is None or not metadata.get("md5Checksum"):
                raise SyncError(f"Drive upload omitted verification metadata for {name}")
            if int(metadata["size"]) != digest["size"]:
                raise SyncError(f"Drive upload size mismatch for {name}")
            if str(metadata["md5Checksum"]).lower() != digest["md5"]:
                raise SyncError(f"Drive upload checksum mismatch for {name}")
            return metadata, digest
        finally:
            try:
                staged.unlink()
            except FileNotFoundError:
                pass

    @staticmethod
    def _remote_signature(metadata: dict[str, Any]) -> str:
        return json.dumps(
            [metadata.get("md5Checksum"), metadata.get("size"), metadata.get("modifiedTime")],
            separators=(",", ":"),
        )

    @staticmethod
    def _same_content(local: dict[str, Any], remote: dict[str, Any]) -> bool:
        return bool(remote.get("md5Checksum")) and local.get("md5", "").lower() == str(remote["md5Checksum"]).lower()

    def _ensure_remote_parent(self, relative: str, folders: dict[str, dict[str, Any]]) -> str:
        parent = PurePosixPath(relative).parent
        if str(parent) == ".":
            return self.root_id
        current_id = self.root_id
        prefix = ""
        for part in parent.parts:
            prefix = f"{prefix}/{part}" if prefix else part
            if prefix not in folders:
                current_id = str(self._retry(lambda: self.drive.ensure_folder(current_id, part), "create folder"))
                folders[prefix] = {"id": current_id, "path": prefix, "parent_id": None, "name": part}
            else:
                current_id = str(folders[prefix]["id"])
        return current_id

    def _conflict_relative(self, relative: str, side: str) -> str:
        path = PurePosixPath(relative)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        suffix = f".conflict-{side}-{stamp}-{uuid.uuid4().hex[:6]}"
        return (path.parent / f"{path.stem}{suffix}{path.suffix}").as_posix()

    def _quarantine_copy(self, source: Path, relative: str) -> Path:
        target = self.quarantine_dir / datetime.now(timezone.utc).strftime("%Y%m%d") / _safe_relative(relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        _reject_reparse_ancestors(target.parent, "quarantine directory")
        self._atomic_copy(source, target)
        return target

    def _put_conflict_copy(
        self,
        state: dict[str, Any],
        local_relative: str,
        local_info: dict[str, Any],
        folders: dict[str, dict[str, Any]],
    ) -> str:
        conflict_relative = self._conflict_relative(local_relative, "local")
        conflict_path = self._target(conflict_relative)
        self._prepare_parent(conflict_path, create=True)
        self._atomic_copy(self._target(local_relative), conflict_path)
        if self.role == "developer":
            parent_id = self._ensure_remote_parent(conflict_relative, folders)
            remote_meta, conflict_info = self._upload(parent_id, PurePosixPath(conflict_relative).name, conflict_path)
            self._record_file(
                state,
                str(remote_meta["id"]),
                conflict_relative,
                conflict_relative,
                parent_id,
                conflict_info,
                remote_meta,
                folders,
            )
        else:
            quarantined = self._quarantine_copy(conflict_path, conflict_relative)
            conflict_path.unlink()
            self._alert(state, "conflict", f"Service mirror had a local edit; preserved it in quarantine at {quarantined}", path=local_relative)
        self._alert(state, "conflict", "Preserved a local version as a conflict copy.", path=local_relative)
        return conflict_relative

    def _explicitly_withdrawn(self, entry: dict[str, Any], *, known_folders: dict[str, dict[str, Any]]) -> bool:
        identifier = str(entry["id"])
        expected_parent = str(entry.get("parent_id", ""))
        try:
            metadata = self._retry(lambda: self.drive.get_file(identifier), "check missing file")
        except Exception as error:
            if _is_http_404(error):
                raise _MissingDriveItem from error
            raise
        if metadata.get("trashed") is True:
            return True
        parents = metadata.get("parents")
        if isinstance(parents, list) and expected_parent and expected_parent not in parents:
            return True
        folder_id = expected_parent
        seen: set[str] = set()
        while folder_id and folder_id != self.root_id and folder_id not in seen:
            seen.add(folder_id)
            prior = entry.get("folder_chain", {}).get(folder_id) or known_folders.get(folder_id)
            if not prior:
                return False
            try:
                folder_meta = self._retry(lambda: self.drive.get_file(folder_id), "check missing parent folder")
            except Exception as error:
                if _is_http_404(error):
                    raise _MissingDriveItem from error
                raise
            if folder_meta.get("trashed") is True:
                return True
            folder_parents = folder_meta.get("parents")
            prior_parent = str(prior.get("parent_id", ""))
            if isinstance(folder_parents, list) and prior_parent and prior_parent not in folder_parents:
                return True
            folder_id = prior_parent
        return False

    def _available_download_path(
        self,
        remote_path: str,
        *,
        current_remote_id: str,
        current_local_path: str,
        local: dict[str, dict[str, Any]],
        state: dict[str, Any],
        folders: dict[str, dict[str, Any]],
        consumed: set[str],
    ) -> str:
        """Choose a non-overwriting local destination for a Drive-owned file."""
        if remote_path not in local or remote_path == current_local_path:
            return remote_path
        owner = next(
            (
                identifier
                for identifier, entry in state["files"].items()
                if identifier != current_remote_id
                and not entry.get("withdrawn")
                and entry.get("local_path") == remote_path
            ),
            None,
        )
        if owner is not None:
            alias = self._conflict_relative(remote_path, "drive")
            while alias in local or self._target(alias).exists():
                alias = self._conflict_relative(remote_path, "drive")
            self._alert(state, "conflict", "A Drive path is already owned by another local item; downloaded the moved file beside it.", path=remote_path)
            return alias
        if self.role == "developer":
            self._put_conflict_copy(state, remote_path, local[remote_path], folders)
            self._alert(state, "conflict", "A Drive file arrived at an untracked local path; preserved the existing local version.", path=remote_path)
        else:
            target = self._target(remote_path)
            quarantined = self._quarantine_copy(target, remote_path)
            target.unlink()
            self._alert(state, "conflict", f"A Drive file arrived at an untracked service path; preserved the local file at {quarantined}.", path=remote_path)
        consumed.add(remote_path)
        return remote_path

    def _record_file(
        self,
        state: dict[str, Any],
        remote_id: str,
        remote_path: str,
        local_path: str,
        parent_id: str,
        local_info: dict[str, Any],
        remote_meta: dict[str, Any],
        folders: dict[str, dict[str, Any]],
    ) -> None:
        chain: dict[str, dict[str, Any]] = {}
        folder_id = parent_id
        while folder_id and folder_id != self.root_id:
            folder = folders.get(folder_id)
            if not folder:
                break
            chain[folder_id] = {"id": folder_id, "parent_id": folder.get("parent_id"), "path": folder.get("path")}
            folder_id = str(folder.get("parent_id") or "")
        state["files"][remote_id] = {
            "id": remote_id,
            "remote_path": remote_path,
            "local_path": local_path,
            "parent_id": parent_id,
            "folder_chain": chain,
            "local_sha256": local_info.get("sha256"),
            "local_md5": local_info.get("md5"),
            "local_size": local_info.get("size"),
            "local_mtime_ns": local_info.get("mtime_ns"),
            "remote_signature": self._remote_signature(remote_meta),
            "withdrawn": False,
        }

    def _cycle(self) -> None:
        if self.pause_path.exists():
            return
        state = self._read_state()
        self._assert_identity(state)
        alert_sequence = int(state.get("alert_sequence", 0))
        state["last_attempt_at"] = _utc_now()
        self._write_state(state)
        local = self._scan_local(state)
        tracked_paths = {
            str(entry.get("local_path")): entry
            for entry in state.get("files", {}).values()
            if entry.get("local_path") and not entry.get("withdrawn")
        }
        state["pending_local"] = sorted(
            relative
            for relative, info in local.items()
            if relative not in tracked_paths or tracked_paths[relative].get("local_sha256") != info.get("sha256")
        )
        self._write_state(state)
        self._retry(self.drive.validate_roots, "validate roots")
        remote, folders = self._list_remote()

        previous_folders = state.get("folders", {})
        local_by_fold = {path.casefold(): path for path in local}
        for metadata in remote.values():
            remote_path = str(metadata["path"])
            local_match = local_by_fold.get(remote_path.casefold())
            if local_match is not None and local_match != remote_path:
                raise SyncError(f"local and Drive paths collide by case: {local_match} and {remote_path}")
        consumed: set[str] = set()
        for remote_id, entry in list(state["files"].items()):
            if entry.get("withdrawn"):
                local_path = entry.get("local_path") or entry.get("remote_path")
                info = local.get(local_path)
                if info is None:
                    del state["files"][remote_id]
                elif info.get("sha256") == entry.get("local_sha256"):
                    consumed.add(local_path)
                else:
                    entry["withdrawn"] = False
                continue

            metadata = remote.get(remote_id)
            local_path = str(entry.get("local_path") or entry.get("remote_path") or "")
            if not metadata:
                try:
                    withdrawn = self._explicitly_withdrawn(
                        {**entry, "id": remote_id},
                        known_folders={**previous_folders, **folders},
                    )
                except _MissingDriveItem:
                    withdrawn = False
                    self._alert(state, "remote_uncertain", "Drive returned 404 while checking an absent item; it was retained in sync state.", path=local_path)
                except Exception as error:
                    withdrawn = False
                    self._alert(state, "network_failure", f"Could not verify an absent Drive item: {error}", path=local_path)
                if not withdrawn:
                    if local_path in local:
                        consumed.add(local_path)
                    continue
                self._withdraw_remote_item(state, remote_id, entry, local, consumed)
                continue

            remote_path = str(metadata["path"])
            local_info = local.get(local_path)
            if local_info is None:
                target_relative = self._available_download_path(
                    remote_path,
                    current_remote_id=remote_id,
                    current_local_path=local_path,
                    local=local,
                    state=state,
                    folders=folders,
                    consumed=consumed,
                )
                if self.role == "service":
                    downloaded = self._atomic_download(metadata, self._target(target_relative))
                    self._record_file(state, remote_id, remote_path, target_relative, metadata["parent_id"], downloaded, metadata, folders)
                    continue
                remote_changed = self._remote_signature(metadata) != entry.get("remote_signature")
                if remote_changed:
                    downloaded = self._atomic_download(metadata, self._target(target_relative))
                    self._record_file(state, remote_id, remote_path, target_relative, metadata["parent_id"], downloaded, metadata, folders)
                    self._alert(state, "conflict", "A local deletion met a newer Drive version; the Drive version was restored.", path=target_relative)
                else:
                    self._retry(lambda: self.drive.trash(remote_id), "trash explicitly deleted file")
                    entry["withdrawn"] = True
                    entry["local_sha256"] = None
                    entry["remote_signature"] = self._remote_signature(metadata)
                continue

            consumed.add(local_path)
            local_changed = local_info.get("sha256") != entry.get("local_sha256")
            remote_changed = self._remote_signature(metadata) != entry.get("remote_signature")
            path_changed = remote_path != entry.get("remote_path")
            if local_changed and (remote_changed or path_changed) and not self._same_content(local_info, metadata):
                self._put_conflict_copy(state, local_path, local_info, folders)
            if local_changed and (remote_changed or path_changed) and self._same_content(local_info, metadata):
                self._alert(state, "conflict", "Both sides changed, but their file contents match; used the Drive path.", path=remote_path)
            if remote_changed or path_changed:
                target_relative = remote_path if path_changed else local_path
                if path_changed:
                    target_relative = self._available_download_path(
                        target_relative,
                        current_remote_id=remote_id,
                        current_local_path=local_path,
                        local=local,
                        state=state,
                        folders=folders,
                        consumed=consumed,
                    )
                downloaded = self._atomic_download(metadata, self._target(target_relative))
                if path_changed and local_path != target_relative:
                    old_target = self._target(local_path)
                    if old_target.exists():
                        old_target.unlink()
                self._record_file(state, remote_id, remote_path, target_relative, metadata["parent_id"], downloaded, metadata, folders)
            elif local_changed:
                if self.role == "developer":
                    parent_id = str(metadata["parent_id"])
                    uploaded, digest = self._upload(parent_id, PurePosixPath(remote_path).name, self._target(local_path), file_id=remote_id)
                    self._record_file(state, remote_id, remote_path, local_path, parent_id, digest, uploaded, folders)
                else:
                    self._quarantine_copy(self._target(local_path), local_path)
                    downloaded = self._atomic_download(metadata, self._target(local_path))
                    self._record_file(state, remote_id, remote_path, local_path, metadata["parent_id"], downloaded, metadata, folders)
                    self._alert(state, "local_change", "A service mirror file changed locally; the edit was quarantined and the Drive copy restored.", path=local_path)
            else:
                self._record_file(state, remote_id, remote_path, local_path, metadata["parent_id"], local_info, metadata, folders)

        tracked_ids = set(state["files"])
        remote_by_path: dict[str, list[tuple[str, dict[str, Any]]]] = {}
        for remote_id, metadata in remote.items():
            if remote_id in tracked_ids:
                continue
            remote_by_path.setdefault(str(metadata["path"]), []).append((remote_id, metadata))
        for remote_path, candidates in remote_by_path.items():
            for remote_id, metadata in candidates:
                owner = next(
                    (
                        identifier
                        for identifier, entry in state["files"].items()
                        if identifier != remote_id
                        and not entry.get("withdrawn")
                        and entry.get("local_path") == remote_path
                    ),
                    None,
                )
                target_relative = remote_path
                if owner is not None:
                    target_relative = self._conflict_relative(remote_path, "drive")
                    while target_relative in local or self._target(target_relative).exists():
                        target_relative = self._conflict_relative(remote_path, "drive")
                    downloaded = self._atomic_download(metadata, self._target(target_relative))
                    self._record_file(
                        state,
                        remote_id,
                        remote_path,
                        target_relative,
                        metadata["parent_id"],
                        downloaded,
                        metadata,
                        folders,
                    )
                    consumed.add(target_relative)
                    self._alert(state, "conflict", "A newly listed Drive item collides with a tracked local path; both files were kept separately.", path=remote_path)
                    continue

                local_info = local.get(target_relative)
                if local_info is None:
                    downloaded = self._atomic_download(metadata, self._target(target_relative))
                    local_info = downloaded
                elif self._same_content(local_info, metadata):
                    pass
                elif self.role == "developer":
                    self._put_conflict_copy(state, target_relative, local_info, folders)
                    downloaded = self._atomic_download(metadata, self._target(target_relative))
                    local_info = downloaded
                    self._alert(state, "conflict", "An untracked local file and a new Drive file use the same path; both versions were kept.", path=remote_path)
                else:
                    quarantined = self._quarantine_copy(self._target(target_relative), target_relative)
                    self._target(target_relative).unlink()
                    downloaded = self._atomic_download(metadata, self._target(target_relative))
                    local_info = downloaded
                    self._alert(state, "conflict", f"An untracked service file was preserved at {quarantined}", path=remote_path)
                self._record_file(state, remote_id, remote_path, target_relative, metadata["parent_id"], local_info, metadata, folders)
                consumed.add(target_relative)

        for relative, info in local.items():
            if relative in consumed:
                continue
            if self.role == "service":
                quarantined = self._quarantine_copy(self._target(relative), relative)
                self._target(relative).unlink()
                consumed.add(relative)
                self._alert(state, "local_only", f"Service role moved a local-only file out of sharedRoots to {quarantined}.", path=relative)
                continue
            parent_id = self._ensure_remote_parent(relative, folders)
            uploaded, digest = self._upload(parent_id, PurePosixPath(relative).name, self._target(relative))
            remote_id = str(uploaded["id"])
            self._record_file(state, remote_id, relative, relative, parent_id, digest, uploaded, folders)

        state["folders"] = folders
        state["last_success_at"] = _utc_now()
        state["last_result"] = "ok_with_alerts" if int(state.get("alert_sequence", 0)) > alert_sequence else "ok"
        state["pending_local"] = []
        self._write_state(state)

    def _withdraw_remote_item(
        self,
        state: dict[str, Any],
        remote_id: str,
        entry: dict[str, Any],
        local: dict[str, dict[str, Any]],
        consumed: set[str],
    ) -> None:
        local_path = str(entry.get("local_path") or entry.get("remote_path") or "")
        info = local.get(local_path)
        if self.role == "service" and info is not None:
            target = self._target(local_path)
            if info.get("sha256") != entry.get("local_sha256"):
                self._quarantine_copy(target, local_path)
                self._alert(state, "conflict", "A withdrawn service mirror file had local edits; a copy was quarantined before removal.", path=local_path)
            try:
                target.unlink()
            except FileNotFoundError:
                pass
            consumed.add(local_path)
        elif info is not None:
            entry["withdrawn"] = True
            entry["local_sha256"] = info.get("sha256")
            consumed.add(local_path)
        else:
            state["files"].pop(remote_id, None)
            self._alert(state, "withdrawn", "Drive explicitly trashed or moved this file outside the public root.", path=local_path)

