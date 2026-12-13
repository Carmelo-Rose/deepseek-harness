"""Import buyer handoffs and scored outcomes into the private trial database.

Run the same date range again to collect late files, corrections and results.
The importer never opens the published picks store or sends deliveries.
"""

import argparse
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


APPLICATION_ID = 0x4254524C  # BTRL
SCHEMA_VERSION = 1
CATEGORIES = ("围巾", "帽子")
HANDOFF = re.compile(r"押注_(?:(帽子)_)?([0-9]{4})(.*?)\.csv\Z", re.I)
CORRECTION = re.compile(r"[_（( -]*更正(?:版)?(?:[_ -]?([1-9][0-9]*))?[）) ]*\Z")
STATUSES = {"pending", "hit", "miss", "unverified", "excluded"}
HEADER_ALIASES = {"商品标题": "标题", "商品": "标题", "款": "标题", "商品链接": "商品页", "链接": "商品页",
                  "类型": "稳或冲", "把握": "把握%", "商品id": "商品ID"}

SCHEMA = (
    """CREATE TABLE trial_submission (
        id INTEGER PRIMARY KEY,
        day TEXT NOT NULL, category TEXT NOT NULL, revision INTEGER NOT NULL,
        source_file TEXT NOT NULL, sha256 TEXT NOT NULL, row_count INTEGER NOT NULL,
        UNIQUE (source_file, sha256, day, category)
    )""",
    """CREATE TABLE trial_day (
        day TEXT NOT NULL, category TEXT NOT NULL,
        submission_id INTEGER REFERENCES trial_submission(id),
        PRIMARY KEY (day, category)
    )""",
    """CREATE TABLE trial_bet (
        submission_id INTEGER NOT NULL REFERENCES trial_submission(id),
        source_row INTEGER NOT NULL, product_id TEXT, title TEXT NOT NULL,
        product_url TEXT NOT NULL, kind TEXT NOT NULL, confidence TEXT NOT NULL,
        reason TEXT NOT NULL, risk TEXT NOT NULL, retract_when TEXT NOT NULL,
        observed TEXT NOT NULL, considered TEXT NOT NULL,
        PRIMARY KEY (submission_id, source_row)
    )""",
    """CREATE TABLE trial_outcome (
        submission_id INTEGER NOT NULL, source_row INTEGER NOT NULL,
        status TEXT NOT NULL, starting_rank INTEGER, result_rank INTEGER,
        checked_at TEXT, note TEXT NOT NULL,
        PRIMARY KEY (submission_id, source_row),
        FOREIGN KEY (submission_id, source_row)
          REFERENCES trial_bet(submission_id, source_row)
    )""",
    """CREATE VIEW current_trial_bet AS
       SELECT d.day, date(d.day, '+3 days') AS due_day, d.category, s.source_file, s.sha256, b.*,
              coalesce(o.status, 'awaiting_result') AS status, o.starting_rank,
              o.result_rank, o.checked_at, o.note
       FROM trial_day d
       JOIN trial_submission s ON s.id = d.submission_id
       JOIN trial_bet b ON b.submission_id = s.id
       LEFT JOIN trial_outcome o USING (submission_id, source_row)""",
)


def prepare_database(db):
    """Claim a new SQLite file or verify ownership before changing existing data."""
    app_id = db.execute("PRAGMA application_id").fetchone()[0]
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if app_id == APPLICATION_ID and version == SCHEMA_VERSION:
        return
    if app_id or version or db.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchone():
        raise ValueError("destination is not a supported private buyer trial database")
    for statement in SCHEMA:
        db.execute(statement)
    db.execute(f"PRAGMA application_id = {APPLICATION_ID}")
    db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


def product_id(url):
    """Read the listing identifier from a Douyin or Compass product URL."""
    parts = urlsplit(url)
    query = parse_qs(parts.query)
    for key in ("product_id", "productId", "id"):
        for value in query.get(key, ()):
            if re.fullmatch(r"[0-9]+", value):
                return value
    match = re.search(r"/(?:product|goods|item)/([0-9]+)(?:/|$)", parts.path)
    return match[1] if match else None


def parse_handoff(raw, mmdd, candidate_days, relative_path):
    """Return the handoff day and source-ordered bets, preserving header-only files."""
    reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    names = [cell.strip().replace("％", "%") for cell in next(reader, [])]
    header = [HEADER_ALIASES.get(name, name) for name in names]
    if len(header) != len(set(header)) or not {"标题", "稳或冲"}.issubset(header):
        raise ValueError(f"{relative_path}: expected unique headers including 标题 and 稳或冲")
    rows = []
    full_days = set()
    for cells in reader:
        if not any(cell.strip() for cell in cells):
            continue
        if len(cells) != len(header):
            raise ValueError(f"{relative_path}: wrong number of columns at line {reader.line_num}")
        fields = dict(zip(header, (cell.strip() for cell in cells)))
        title = fields["标题"]
        kind = fields["稳或冲"]
        if not title or kind not in ("稳", "冲"):
            raise ValueError(f"{relative_path}: missing title or invalid 稳或冲 at line {reader.line_num}")
        if value := fields.get("日期"):
            match = re.fullmatch(r"(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})", value)
            if not match or f"{int(match[2]):02d}{int(match[3]):02d}" != mmdd:
                raise ValueError(f"{relative_path}: 日期 does not match filename at line {reader.line_num}")
            if match[1]:
                full_days.add(date(*map(int, match.groups())))
        url = fields.get("商品页", "")
        explicit_id = fields.get("商品ID", "")
        identifier = explicit_id if re.fullmatch(r"[0-9]{1,32}", explicit_id) else product_id(url)
        rows.append((identifier, title, url, kind, fields.get("把握%", ""),
                     fields.get("凭什么会爆", ""), fields.get("最可能死在哪", ""),
                     fields.get("认错条件", ""), fields.get("我亲眼看到的", ""),
                     fields.get("看了和跳过了什么", "")))
    if len(full_days) > 1:
        raise ValueError(f"{relative_path}: multiple business dates in the same handoff")
    if full_days:
        return full_days.pop(), rows
    if len(candidate_days) != 1:
        raise ValueError(f"{relative_path}: ambiguous year; narrow the import range for this file")
    return candidate_days[0], rows


def store_submission(db, day, category, revision, name, raw, rows):
    digest = hashlib.sha256(raw).hexdigest()
    source = (day, category, name, digest)
    previous = db.execute(
        "SELECT id FROM trial_submission WHERE day=? AND category=? AND source_file=? AND sha256=?",
        source,
    ).fetchone()
    if previous:
        return previous[0]
    identity = db.execute(
        """INSERT INTO trial_submission(day,category,source_file,sha256,revision,row_count)
           VALUES(?,?,?,?,?,?)""",
        (*source, revision, len(rows)),
    ).lastrowid
    db.executemany(
        "INSERT INTO trial_bet VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        ((identity, number, *row) for number, row in enumerate(rows, 1)),
    )
    return identity


def import_handoffs(db, directory, first, last):
    dates = defaultdict(list)
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        dates[day.strftime("%m%d")].append(day)
        db.executemany("INSERT OR IGNORE INTO trial_day(day,category) VALUES(?,?)",
                       ((day.isoformat(), category) for category in CATEGORIES))
    received = {}
    for path in sorted(directory.rglob("押注_*.csv")):
        match = HANDOFF.fullmatch(path.name)
        if not match or match[2] not in dates:
            continue
        name = path.relative_to(directory).as_posix()
        suffix = match[3]
        revision = 0
        if suffix:
            correction = CORRECTION.fullmatch(suffix)
            if not correction:
                raise ValueError(f"{name}: unexpected handoff suffix; check for a duplicate or backup")
            revision = int(correction[1] or 1)
        raw = path.read_bytes()
        day, rows = parse_handoff(raw, match[2], dates[match[2]], name)
        if not first <= day <= last:
            continue
        key = (day.isoformat(), match[1] or "围巾")
        versions = received.setdefault(key, {})
        if revision in versions:
            raise ValueError(f"{name}: duplicate handoff for {key}, revision {revision}")
        versions[revision] = store_submission(db, *key, revision, name, raw, rows)
    for (day, category), versions in received.items():
        latest = max(versions)
        db.execute(
            """UPDATE trial_day SET submission_id=? WHERE day=? AND category=? AND
               (submission_id IS NULL OR
                (SELECT revision FROM trial_submission WHERE id=submission_id) <= ?)""",
            (versions[latest], day, category, latest),
        )


def positive_rank(value):
    if value is not None and (type(value) is not int or value < 1):
        raise ValueError("a rank must be a positive integer or null")
    return value


def import_outcomes(db, payload, first, last):
    """Attach scorer results to the exact revision and logical CSV row they scored."""
    if (not isinstance(payload, dict) or type(payload.get("version")) is not int
            or payload["version"] != 1 or not isinstance(payload.get("rows"), list)):
        raise ValueError("expected outcomes JSON with version 1 and rows")
    seen = set()
    for entry in payload["rows"]:
        if not isinstance(entry, dict):
            raise ValueError("expected an outcome object")
        day = date.fromisoformat(entry["date"])
        if not first <= day <= last:
            continue
        number = entry["row"]
        key = (entry["file"], entry["sha256"], day.isoformat(), entry["category"], number)
        if type(number) is not int or number < 1 or key in seen:
            raise ValueError(f"invalid or repeated source row in outcome: {key}")
        seen.add(key)
        bet = db.execute(
            """SELECT b.submission_id FROM trial_bet b JOIN trial_submission s ON s.id=b.submission_id
               WHERE s.source_file=? AND s.sha256=? AND s.day=? AND s.category=? AND b.source_row=?""",
            key,
        ).fetchone()
        if not bet:
            raise ValueError(f"outcome does not match an imported handoff revision and row: {key}")
        status = entry["status"]
        if status not in STATUSES:
            raise ValueError(f"invalid outcome status: {status}")
        checked = entry.get("checkedAt")
        if checked is not None and datetime.fromisoformat(checked).utcoffset() is None:
            raise ValueError("checkedAt must include its UTC offset")
        rank = positive_rank(entry.get("rank"))
        starting_rank = positive_rank(entry.get("startingRank"))
        note = entry.get("note", "")
        if not isinstance(note, str):
            raise ValueError("outcome note must be a string")
        db.execute(
            """INSERT INTO trial_outcome VALUES(?,?,?,?,?,?,?)
               ON CONFLICT(submission_id,source_row) DO UPDATE SET
                 status=excluded.status,starting_rank=excluded.starting_rank,
                 result_rank=excluded.result_rank,checked_at=excluded.checked_at,note=excluded.note
               WHERE NOT (trial_outcome.status IN ('hit','miss','excluded') AND
                          excluded.status IN ('pending','unverified')) AND
                     (trial_outcome.checked_at IS NULL OR
                      julianday(excluded.checked_at) >= julianday(trial_outcome.checked_at))""",
            (bet[0], number, status, starting_rank, rank, checked, note),
        )


def sync(directory, database, first, last, outcomes):
    if not directory.is_dir() or first > last:
        raise ValueError("expected an existing bets directory and an ordered date range")
    database = database.resolve()
    if database.name.lower() in {"picks.db", "compass.db"} or database.is_relative_to(directory.resolve()):
        raise ValueError("choose a separate private trial database outside the handoff directory")
    database.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        os.close(os.open(database, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    except FileExistsError:
        pass
    with closing(sqlite3.connect(database, timeout=30)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("BEGIN IMMEDIATE")
        prepare_database(db)
        import_handoffs(db, directory, first, last)
        if outcomes:
            import_outcomes(db, json.loads(outcomes.read_text(encoding="utf-8-sig")), first, last)
        span = (first.isoformat(), last.isoformat())
        counts = db.execute(
            """SELECT count(s.id), count(*)-count(s.id), coalesce(sum(s.row_count=0),0)
               FROM trial_day d LEFT JOIN trial_submission s ON s.id=d.submission_id
               WHERE d.day BETWEEN ? AND ?""", span,
        ).fetchone()
        statuses = dict(db.execute(
            "SELECT status,count(*) FROM current_trial_bet WHERE day BETWEEN ? AND ? GROUP BY status", span,
        ))
        return {"received": counts[0], "missing": counts[1], "empty": counts[2],
                "bets": sum(statuses.values()), "statuses": statuses}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bets-dir", type=Path, required=True, help="read-only buyer handoff directory")
    parser.add_argument("--db", type=Path, required=True, help="dedicated internal SQLite file")
    parser.add_argument("--from-date", type=date.fromisoformat, required=True, help="inclusive Beijing business date")
    parser.add_argument("--through-date", type=date.fromisoformat, required=True, help="inclusive Beijing business date")
    parser.add_argument("--outcomes", type=Path, help="revision-bound version 1 scorer export")
    args = parser.parse_args()
    try:
        report = sync(args.bets_dir, args.db, args.from_date, args.through_date, args.outcomes)
    except (OSError, sqlite3.Error, ValueError, TypeError, KeyError, csv.Error) as exc:
        parser.exit(1, f"sync_buyer_trials: {exc}\n")
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
