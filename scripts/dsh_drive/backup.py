"""Safe local file helpers used by the Google Drive archive."""

from __future__ import annotations

import hashlib
import os
import sqlite3
import stat
from pathlib import Path


class BackupError(RuntimeError):
    """Raised when a backup source cannot be read safely."""


def is_reparse_point(path: Path) -> bool:
    """Return whether ``path`` is a symlink, junction, or other reparse point."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if stat.S_ISLNK(info.st_mode):
        return True
    attributes = getattr(info, "st_file_attributes", 0)
    reparse_attribute = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    return bool(attributes & reparse_attribute)


def sha256_file(path: Path, *, chunk_size: int = 1024 * 1024) -> str:
    """Hash a regular file without following links and return its lowercase SHA-256."""
    if is_reparse_point(path):
        raise BackupError(f"Refusing linked file: {path.name}")
    try:
        info = path.stat(follow_symlinks=False)
    except OSError as exc:
        raise BackupError(f"Cannot stat file: {path.name}") from exc
    if not stat.S_ISREG(info.st_mode):
        raise BackupError(f"Not a regular file: {path.name}")
    digest = hashlib.sha256()
    try:
        with path.open("rb") as source:
            while chunk := source.read(chunk_size):
                digest.update(chunk)
    except OSError as exc:
        raise BackupError(f"Cannot read file: {path.name}") from exc
    return digest.hexdigest()


def snapshot_sqlite(source: Path, destination: Path) -> Path:
    """Copy a live SQLite database into a new, transactionally consistent file.

    The source connection is read-only and uses SQLite's backup API, which
    includes committed WAL content without copying transient ``-wal`` files.
    The caller owns the newly created destination and should remove it after use.
    """
    source = Path(source)
    destination = Path(destination)
    if not source.is_absolute() or not destination.is_absolute():
        raise BackupError("SQLite snapshot paths must be absolute")
    if is_reparse_point(source) or is_reparse_point(destination):
        raise BackupError("SQLite snapshot paths cannot be links or junctions")
    try:
        source_info = source.stat(follow_symlinks=False)
    except OSError as exc:
        raise BackupError(f"Cannot stat SQLite source: {source.name}") from exc
    if not stat.S_ISREG(source_info.st_mode):
        raise BackupError(f"SQLite source is not a regular file: {source.name}")
    if destination.exists():
        raise BackupError("SQLite snapshot destination must not already exist")
    if not destination.parent.is_dir() or is_reparse_point(destination.parent):
        raise BackupError("SQLite snapshot destination parent must be a regular directory")
    try:
        if os.path.samefile(source, destination.parent):
            raise BackupError("SQLite snapshot destination cannot be its source directory")
    except FileNotFoundError:
        pass

    source_uri = source.resolve(strict=True).as_uri() + "?mode=ro"
    src: sqlite3.Connection | None = None
    dst: sqlite3.Connection | None = None
    try:
        src = sqlite3.connect(source_uri, uri=True, timeout=30.0)
        src.execute("PRAGMA query_only=ON")
        dst = sqlite3.connect(destination, timeout=30.0)
        src.backup(dst, pages=256, sleep=0.05)
        dst.commit()
    except (OSError, sqlite3.Error) as exc:
        try:
            destination.unlink(missing_ok=True)
        except OSError:
            pass
        raise BackupError(f"Cannot create consistent SQLite snapshot: {source.name}") from exc
    finally:
        if dst is not None:
            dst.close()
        if src is not None:
            src.close()
    return destination
