"""Local SQLite snapshot and file integrity helper tests."""

from __future__ import annotations

import sqlite3
import hashlib
import tempfile
import unittest
from pathlib import Path

try:
    from .backup import BackupError, is_reparse_point, sha256_file, snapshot_sqlite
except ImportError:
    from backup import BackupError, is_reparse_point, sha256_file, snapshot_sqlite


class BackupTests(unittest.TestCase):
    def test_sqlite_backup_includes_committed_wal_content(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "live.sqlite3"
            snapshot = root / "snapshot.sqlite3"
            connection = sqlite3.connect(source)
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("CREATE TABLE values_table (value TEXT)")
            connection.execute("INSERT INTO values_table VALUES ('committed in WAL')")
            connection.commit()
            self.assertEqual(connection.execute("SELECT value FROM values_table").fetchone()[0],
                             "committed in WAL")

            self.assertEqual(snapshot_sqlite(source, snapshot), snapshot)

            copied = sqlite3.connect(snapshot)
            self.assertEqual(copied.execute("SELECT value FROM values_table").fetchone()[0],
                             "committed in WAL")
            copied.close()
            connection.close()

    def test_hash_rejects_non_regular_files_and_matches_known_content(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            file_path = root / "payload.bin"
            file_path.write_bytes(b"archive bytes")
            self.assertEqual(sha256_file(file_path), hashlib.sha256(b"archive bytes").hexdigest())
            with self.assertRaises(BackupError):
                sha256_file(root)

    def test_snapshot_refuses_existing_destination(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "source.sqlite3"
            sqlite3.connect(source).close()
            destination = root / "existing.sqlite3"
            destination.write_bytes(b"keep")
            with self.assertRaises(BackupError):
                snapshot_sqlite(source, destination)
            self.assertEqual(destination.read_bytes(), b"keep")

    def test_reparse_point_detection_does_not_follow_symlinks(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            target = root / "target.txt"
            target.write_text("target", encoding="utf-8")
            link = root / "link.txt"
            try:
                link.symlink_to(target)
            except (OSError, NotImplementedError):
                self.skipTest("this account cannot create symlinks")
            self.assertTrue(is_reparse_point(link))
            with self.assertRaises(BackupError):
                sha256_file(link)


if __name__ == "__main__":
    unittest.main()
