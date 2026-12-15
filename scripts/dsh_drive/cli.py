"""Operator CLI for public Drive sync and offline-first DSH archives."""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .sync import PublicSync, SyncError, _absolute_path, _configured_paths, _is_reparse, _overlaps, _reject_reparse_ancestors, process_lock


class _LazyDrive:
    """Recreate a Drive client on demand so a long-running process can retry."""

    def __init__(self, factory: Callable[[], Any]):
        self._factory = factory
        self._client: Any | None = None
        self._guard = threading.Lock()

    def _get(self) -> Any:
        with self._guard:
            if self._client is None:
                self._client = self._factory()
            return self._client

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._get(), name)
        if not callable(value):
            return value

        def call(*args: Any, **kwargs: Any) -> Any:
            try:
                return value(*args, **kwargs)
            except Exception:
                with self._guard:
                    self._client = None
                raise

        return call


def _load_config(config_path: Path) -> dict[str, Any]:
    try:
        value = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SyncError(f"cannot load config {config_path}: {error}") from error
    if not isinstance(value, dict):
        raise SyncError("configuration root must be a JSON object")
    return value


def _mode(config: dict[str, Any]) -> str:
    mode = config.get("mode", "backup")
    if not isinstance(mode, str) or mode not in {"backup", "sync"}:
        raise SyncError("mode must be 'backup' or 'sync'")
    return mode


def _archive_paths(config: dict[str, Any]) -> tuple[Path, list[Path], list[Path]]:
    state_dir = _absolute_path(config.get("state_dir", ""), "state_dir")
    archive = config.get("archive")
    if not isinstance(archive, dict):
        raise SyncError("config.archive must be an object")
    sources: list[Path] = []
    for key in ("tenants_root", "unified_storage_root"):
        raw = archive.get(key)
        if raw:
            sources.append(_absolute_path(raw, f"archive.{key}"))
    roots = archive.get("developer_roots", [])
    if not isinstance(roots, list):
        raise SyncError("archive.developer_roots must be a list")
    for index, entry in enumerate(roots):
        if not isinstance(entry, dict) or not entry.get("path"):
            raise SyncError(f"archive.developer_roots[{index}].path is required")
        sources.append(_absolute_path(entry["path"], f"archive.developer_roots[{index}].path"))
    drive = config.get("drive") or {}
    credentials: list[Path] = []
    for key in ("client_secrets_file", "token_file"):
        raw = drive.get(key)
        if raw:
            credentials.append(_absolute_path(raw, f"drive.{key}"))
    for source in sources:
        if _overlaps(state_dir, source):
            raise SyncError(f"state_dir overlaps archive source {source}")
        for credential in credentials:
            if _overlaps(source, credential):
                raise SyncError(f"archive source overlaps a Drive credential path: {credential}")
        _reject_reparse_ancestors(source, "archive source")
    for credential in credentials:
        if _overlaps(state_dir, credential):
            raise SyncError(f"Drive credentials must be outside state_dir: {credential}")
        _reject_reparse_ancestors(credential, "Drive credential path")
    return state_dir, sources, credentials


def _validate_config_file(config_path: Path, config: dict[str, Any]) -> None:
    if _is_reparse(config_path):
        raise SyncError("the config file may not be a symbolic link")
    _reject_reparse_ancestors(config_path.parent, "config directory")
    if _mode(config) == "sync":
        root, state_dir, archive_sources, credential_paths = _configured_paths(config)
        if _overlaps(root, state_dir):
            raise SyncError("state_dir and public.local_root must be separate trees")
        protected = [root, state_dir, *archive_sources, *credential_paths]
    else:
        if "public" in config:
            raise SyncError("backup mode config must omit public; use mode='sync' to enable public synchronization")
        state_dir, archive_sources, credential_paths = _archive_paths(config)
        protected = [state_dir, *archive_sources, *credential_paths]
    if any(_overlaps(config_path, path) for path in protected):
        raise SyncError("the config file must be outside source, state, and credential paths")


def _save_config(config_path: Path, config: dict[str, Any]) -> None:
    config_path.parent.mkdir(parents=True, exist_ok=True)
    _reject_reparse_ancestors(config_path.parent, "config directory")
    if _is_reparse(config_path):
        raise SyncError("the config file may not be a symbolic link or junction")
    fd, temporary = tempfile.mkstemp(prefix=f".{config_path.name}.", suffix=".tmp", dir=config_path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            json.dump(config, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        if os.name != "nt":
            os.chmod(temporary, 0o600)
        os.replace(temporary, config_path)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def _drive_factory(config: dict[str, Any]) -> Callable[[], Any]:
    def create() -> Any:
        from .drive import Drive

        return Drive(config)

    return create


def _authorize(config: dict[str, Any]) -> Any:
    from .drive import authorize

    authorize(config)
    return _drive_factory(config)()


def _archive(config: dict[str, Any], drive: Any) -> Any:
    from .archive import Archive

    return Archive(config, drive)


def _archive_cycle(config: dict[str, Any], drive: Any) -> dict[str, Any]:
    if (Path(config["state_dir"]) / "archive.paused").exists():
        return {"paused": True, "processed": 0, "pending": 0, "alerts": []}
    archive = _archive(config, drive)
    try:
        try:
            drive.validate_roots()
        except Exception as error:
            scanned = archive.scan()
            status = archive.status()
            return {
                "processed": 0,
                "uploaded": 0,
                "failed": 0,
                "pending": int(status.get("queued", 0)) + int(status.get("failed", 0)),
                "scanned": scanned,
                "alerts": [{"code": "drive_roots_unavailable", "message": str(error)}],
            }
        return archive.run(limit=int((config.get("archive") or {}).get("batch_size", 100)))
    finally:
        archive.close()


def _init_backup(config_path: Path, config: dict[str, Any]) -> dict[str, Any]:
    _validate_config_file(config_path, config)
    config.setdefault("mode", "backup")
    archive_config = config.get("archive")
    if not isinstance(archive_config, dict):
        raise SyncError("config.archive must be an object")
    drive = _authorize(config)
    state_dir = _absolute_path(config.get("state_dir", ""), "state_dir")
    with process_lock(state_dir / "drive-ops.lock"):
        if not archive_config.get("root_id"):
            archive_config["root_id"] = drive.ensure_folder(
                "root", str(archive_config.get("folder_name", "DSH archive"))
            )
            _save_config(config_path, config)
        drive = _drive_factory(config)()
        drive.validate_roots()
        return {"mode": "backup", "archive_root_id": archive_config["root_id"], "drive_account": drive.about()}


def _init_sync(config_path: Path, config: dict[str, Any]) -> dict[str, Any]:
    _validate_config_file(config_path, config)
    public = config["public"]
    if public.get("role") not in {"developer", "service"}:
        raise SyncError("public.role must be 'developer' or 'service'")
    local_root = Path(public.get("local_root", ""))
    _reject_reparse_ancestors(local_root, "public.local_root")
    if _is_reparse(local_root):
        raise SyncError("public.local_root may not be a symbolic link or junction")
    if not local_root.exists() or not local_root.is_dir():
        raise SyncError(f"public.local_root must already exist; init will not create an empty replacement: {local_root}")
    drive = _authorize(config)
    if not public.get("root_id"):
        if public["role"] != "developer":
            raise SyncError("service config must contain the developer's existing public.root_id")
        public["root_id"] = drive.ensure_folder("root", str(public.get("folder_name", "DSH public media")))
        _save_config(config_path, config)
    archive_config = config.setdefault("archive", {})
    if not archive_config.get("root_id"):
        machine_name = "developer" if public["role"] == "developer" else "service"
        folder_name = str(archive_config.get("folder_name", f"DSH {machine_name} archive"))
        archive_config["root_id"] = drive.ensure_folder("root", folder_name)
        _save_config(config_path, config)
    if str(public["root_id"]) == str(archive_config["root_id"]):
        raise SyncError("public.root_id and archive.root_id must be different Drive folders")
    drive = _drive_factory(config)()
    drive.validate_roots()
    runtime_config = {**config, "_operation_lock_path": str(Path(config["state_dir"]) / "drive-ops.lock")}
    sync = PublicSync(runtime_config, drive)
    with process_lock(sync.lock_path):
        sync.bind_root()
    _save_config(config_path, config)
    about = drive.about()
    return {"mode": "sync", "public_root_id": public["root_id"], "archive_root_id": archive_config["root_id"], "drive_account": about}


def _init(config_path: Path, config: dict[str, Any]) -> dict[str, Any]:
    if _mode(config) == "backup":
        return _init_backup(config_path, config)
    return _init_sync(config_path, config)


def _make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dsh-drive",
        description="Back up configured DSH data to Google Drive; public sync is an explicit optional mode.",
    )
    parser.add_argument("--config", type=Path, required=True, help="machine-local JSON config path")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", help="authorize Drive and initialize roots for the configured mode")
    commands.add_parser("once", help="run one cycle for the configured mode")
    commands.add_parser("run", help="keep running the configured mode; retry failures later")
    commands.add_parser("pause", help="persistently pause the configured mode")
    commands.add_parser("resume", help="resume the configured mode")
    commands.add_parser("pause-archive", help="alias for pause")
    commands.add_parser("resume-archive", help="alias for resume")
    commands.add_parser("status", help="show local state without contacting Drive")
    commands.add_parser("alerts", help="show persisted failures and alerts")
    restore = commands.add_parser("restore", help="restore an archive snapshot into an isolated empty directory")
    restore.add_argument("--destination", type=Path, required=True)
    return parser


def _print_json(value: Any) -> None:
    print(json.dumps(value, ensure_ascii=False, indent=2, default=str))


def _status(config: dict[str, Any], sync: PublicSync) -> dict[str, Any]:
    result: dict[str, Any] = {"public_sync": sync.status()}
    archive_pause = Path(config["state_dir"]) / "archive.paused"
    result["archive_paused"] = archive_pause.exists()
    try:
        archive = _archive(config, None)
        try:
            result["archive"] = archive.status()
        finally:
            archive.close()
    except Exception as error:
        result["archive"] = {"available": False, "error": str(error)}
    return result


def _status_backup(config: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {
        "mode": "backup",
        "archive_paused": (Path(config["state_dir"]) / "archive.paused").exists(),
    }
    try:
        archive = _archive(config, None)
        try:
            result["archive"] = archive.status()
        finally:
            archive.close()
    except Exception as error:
        result["archive"] = {"available": False, "error": str(error)}
    return result


def _set_archive_paused(config: dict[str, Any], paused: bool) -> None:
    pause_path = Path(config["state_dir"]) / "archive.paused"
    if paused:
        from .sync import _atomic_json

        _atomic_json(pause_path, {"paused_at": datetime.now(timezone.utc).isoformat()})
    else:
        _reject_reparse_ancestors(pause_path.parent, "state directory")
        try:
            pause_path.unlink()
        except FileNotFoundError:
            pass


def _restore_backup(config: dict[str, Any], drive: Any, destination: Path) -> Any:
    state_dir, archive_sources, credentials = _archive_paths(config)
    destination = _absolute_path(destination, "restore destination")
    if any(_overlaps(destination, path) for path in [state_dir, *archive_sources, *credentials]):
        raise SyncError("restore destination must be separate from archive sources, state, and credential paths")
    _reject_reparse_ancestors(destination, "restore destination")
    archive = _archive(config, drive)
    try:
        return archive.restore(destination)
    finally:
        archive.close()


def _backup_once(config: dict[str, Any], drive: Any) -> dict[str, Any]:
    state_dir = _absolute_path(config.get("state_dir", ""), "state_dir")
    with process_lock(state_dir / "drive-ops.lock"):
        return _archive_cycle(config, drive)


def _backup_run_forever(config: dict[str, Any], drive: Any) -> None:
    state_dir = _absolute_path(config.get("state_dir", ""), "state_dir")
    archive_config = config.get("archive") or {}
    interval = max(2, min(int(archive_config.get("interval_seconds", 60)), 86400))
    with process_lock(state_dir / "drive-ops.lock"):
        while True:
            if not (state_dir / "archive.paused").exists():
                try:
                    result = _archive_cycle(config, drive)
                    if result.get("failed") or result.get("alerts"):
                        print(json.dumps({"archive": result}, ensure_ascii=False), file=sys.stderr, flush=True)
                except KeyboardInterrupt:
                    raise
                except Exception as error:
                    print(f"dsh-drive: archive cycle failed: {error}", file=sys.stderr, flush=True)
            time.sleep(interval)


def _main_backup(args: argparse.Namespace, config: dict[str, Any]) -> int:
    drive: Any = _LazyDrive(_drive_factory(config))
    if args.command in {"pause", "pause-archive"}:
        _set_archive_paused(config, True)
        _print_json(_status_backup(config))
        return 0
    if args.command in {"resume", "resume-archive"}:
        _set_archive_paused(config, False)
        _print_json(_status_backup(config))
        return 0
    if args.command in {"status", "alerts"}:
        _print_json(_status_backup(config))
        return 0
    if args.command == "restore":
        state_dir = _absolute_path(config.get("state_dir", ""), "state_dir")
        with process_lock(state_dir / "drive-ops.lock"):
            drive.validate_roots()
            _print_json(_restore_backup(config, drive, args.destination.absolute()))
        return 0
    if args.command == "once":
        result = _backup_once(config, drive)
        _print_json({"mode": "backup", "archive": result})
        alerts = result.get("alerts", [])
        drive_unavailable = any(
            isinstance(alert, dict) and alert.get("code") in {"drive_roots_unavailable", "drive_unavailable"}
            for alert in alerts
        )
        return 2 if drive_unavailable or result.get("failed", 0) else 0
    if args.command == "run":
        _backup_run_forever(config, drive)
        return 0
    raise SyncError(f"unsupported backup-mode command: {args.command}")


def _restore(config: dict[str, Any], sync: PublicSync, drive: Any, destination: Path) -> Any:
    root, state_dir, archive_sources, credential_paths = _configured_paths(config)
    destination = _absolute_path(destination, "restore destination")
    protected = [root, state_dir, *archive_sources, *credential_paths]
    if any(_overlaps(destination, path) for path in protected):
        raise SyncError("restore destination must be separate from public, archive source, state, and credential paths")
    _reject_reparse_ancestors(destination, "restore destination")
    archive = _archive(config, drive)
    try:
        return archive.restore(destination)
    finally:
        archive.close()


def main(argv: list[str] | None = None) -> int:
    args = _make_parser().parse_args(argv)
    config_path = args.config.absolute()
    try:
        config = _load_config(config_path)
        _validate_config_file(config_path, config)
        if args.command == "init":
            _print_json(_init(config_path, config))
            return 0

        if _mode(config) == "backup":
            return _main_backup(args, config)

        public = config["public"]
        drive: Any = _LazyDrive(_drive_factory(config))
        runtime_config = {**config, "_operation_lock_path": str(Path(config["state_dir"]) / "drive-ops.lock")}
        sync = PublicSync(runtime_config, drive)
        if args.command == "pause":
            sync.pause()
            _print_json(sync.status())
            return 0
        if args.command == "resume":
            sync.resume()
            _print_json(sync.status())
            return 0
        if args.command == "pause-archive":
            pause_path = Path(config["state_dir"]) / "archive.paused"
            from .sync import _atomic_json

            _atomic_json(pause_path, {"paused_at": datetime.now(timezone.utc).isoformat()})
            _print_json(_status(config, sync))
            return 0
        if args.command == "resume-archive":
            pause_path = Path(config["state_dir"]) / "archive.paused"
            _reject_reparse_ancestors(pause_path.parent, "state directory")
            try:
                pause_path.unlink()
            except FileNotFoundError:
                pass
            _print_json(_status(config, sync))
            return 0
        if args.command == "status":
            _print_json(_status(config, sync))
            return 0
        if args.command == "alerts":
            _print_json(_status(config, sync))
            return 0
        if args.command == "restore":
            with process_lock(sync.lock_path):
                drive.validate_roots()
                _print_json(_restore(config, sync, drive, args.destination.absolute()))
            return 0
        if args.command == "once":
            archive_result: dict[str, Any] = {}
            error: Exception | None = None
            try:
                public_result = sync.once(extra_cycle=lambda: archive_result.update(_archive_cycle(config, drive)))
            except Exception as caught:
                error = caught
                public_result = sync.status()
            if not archive_result and (Path(config["state_dir"]) / "archive.paused").exists():
                archive_result = {"paused": True}
            _print_json({"public_sync": public_result, "archive": archive_result})
            archive_alerts = archive_result.get("alerts", []) if isinstance(archive_result, dict) else []
            drive_unavailable = any(
                isinstance(alert, dict) and alert.get("code") in {"drive_roots_unavailable", "drive_unavailable"}
                for alert in archive_alerts
            )
            if error is not None or drive_unavailable or (archive_result.get("failed", 0) if archive_result else 0):
                if error is not None:
                    print(f"dsh-drive: {error}", file=sys.stderr)
                return 2
            return 0
        if args.command == "run":
            def archive_cycle() -> None:
                result = _archive_cycle(config, drive)
                if result.get("failed") or result.get("alerts"):
                    print(json.dumps({"archive": result}, ensure_ascii=False), file=sys.stderr, flush=True)

            sync.run_forever(extra_cycle=archive_cycle)
            return 0
        raise SyncError(f"unsupported command: {args.command}")
    except KeyboardInterrupt:
        return 130
    except Exception as error:
        print(f"dsh-drive: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
