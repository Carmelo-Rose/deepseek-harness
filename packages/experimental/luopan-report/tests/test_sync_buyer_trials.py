"""Exercise the private history and daily importer through its command-line entry."""

import csv
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path


CLI = Path(__file__).resolve().parents[1] / "scripts" / "sync_buyer_trials.py"
HEADERS = ["日期", "标题", "商品页", "稳或冲", "把握%", "凭什么会爆",
           "最可能死在哪", "认错条件", "我亲眼看到的", "看了和跳过了什么"]


def row(day, product="3850000000000000001"):
    return [day, "同款围巾", f"https://example.test/detail?id={product}", "稳", "32%",
            "可复查的第一条理由，含逗号,\n及换行", "库存不明", "跌出榜单", "样品示例", "两家店"]


class TrialIngestTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.handoffs = self.root / "handoffs"
        self.handoffs.mkdir()
        self.db = self.root / "private" / "buyer-trials.sqlite3"
        self.results = self.root / "outcomes.json"

    def handoff(self, filename, rows):
        path = self.handoffs / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(HEADERS)
            writer.writerows(rows)
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def invoke(self, *, success=True, use_results=False, database=None, through="2026-11-26"):
        argv = [sys.executable, str(CLI), "--bets-dir", str(self.handoffs), "--db", str(database or self.db),
                "--from-date", "2026-11-24", "--through-date", through]
        if use_results:
            argv.extend(["--outcomes", str(self.results)])
        run = subprocess.run(argv, capture_output=True)
        self.assertEqual(success, run.returncode == 0, run.stderr)
        return json.loads(run.stdout) if success else run.stderr

    def query(self, sql):
        with closing(sqlite3.connect(self.db)) as connection:
            return connection.execute(sql).fetchall()

    def write_results(self, rows):
        self.results.write_text(json.dumps({"version": 1, "rows": rows}), encoding="utf-8")

    def test_older_handoff_column_names_keep_the_original_listing_and_confidence(self):
        (self.handoffs / "押注_1124.csv").write_text(
            "日期,商品标题,链接,类型,把握,商品ID\n11-24,围巾样品,,稳,32%,3850000000000000001\n",
            encoding="utf-8-sig",
        )
        self.assertEqual(1, self.invoke()["bets"])
        self.assertEqual([("3850000000000000001", "32%")],
                         self.query("SELECT product_id,confidence FROM current_trial_bet"))

    def test_history_and_later_results_match_separate_bets_across_days(self):
        first = "押注_1124.csv"
        digest = self.handoff(first, [row("11-24"), row("2026-11-24", "3850000000000000002")])
        next_day = self.handoff("sub/押注_1125.csv", [row("2026-11-25")])
        self.handoff("押注_帽子_1124.csv", [])
        self.handoff("自由席_1124.csv", [row("11-24")])
        expected = {"received": 3, "missing": 3, "empty": 1, "bets": 3, "statuses": {"awaiting_result": 3}}
        self.assertEqual(self.invoke(), expected)
        self.assertEqual(self.invoke(), expected)
        self.assertEqual([(3,)], self.query("SELECT count(*) FROM trial_submission"))
        self.assertEqual([(3,)], self.query("SELECT count(*) FROM trial_bet"))
        self.assertEqual([("3850000000000000001", row("")[5], "库存不明")],
                         self.query("SELECT product_id,reason,risk FROM current_trial_bet "
                                    "WHERE day='2026-11-24' AND source_row=1"))
        result = {"file": first, "sha256": digest, "row": 1, "date": "2026-11-24", "category": "围巾",
                  "status": "hit", "startingRank": 3, "rank": 1, "checkedAt": "2026-11-27T16:55:00+08:00"}
        self.write_results([result, {**result, "row": 2, "status": "miss", "rank": None},
                            {"file": "sub/押注_1125.csv", "sha256": next_day, "row": 1, "date": "2026-11-25",
                             "category": "围巾", "status": "pending", "rank": None}])
        expected["statuses"] = {"hit": 1, "miss": 1, "pending": 1}
        self.assertEqual(self.invoke(use_results=True), expected)
        self.assertEqual(self.invoke(use_results=True), expected)
        self.write_results([{**result, "status": "pending", "checkedAt": None, "rank": None}])
        self.assertEqual(self.invoke(use_results=True), expected)
        self.assertEqual([("2026-11-27", "hit", 3, 1), ("2026-11-27", "miss", 3, None),
                          ("2026-11-28", "pending", None, None)],
                         self.query("SELECT due_day,status,starting_rank,result_rank FROM current_trial_bet "
                                    "ORDER BY day,source_row"))

    def test_corrections_keep_original_history_and_retire_superseded_rows(self):
        original = self.handoff("押注_1124.csv", [row("11-24")])
        self.invoke()
        filename = "押注_1124_更正.csv"
        corrected = self.handoff(filename, [row("11-24", "1234567890123456789")])
        self.write_results([
            {"file": "押注_1124.csv", "sha256": original, "row": 1, "date": "2026-11-24", "category": "围巾",
             "status": "hit", "rank": 1},
            {"file": filename, "sha256": corrected, "row": 1, "date": "2026-11-24", "category": "围巾",
             "status": "unverified", "note": "缺数据"},
        ])
        self.assertEqual({"unverified": 1}, self.invoke(use_results=True)["statuses"])
        self.assertEqual([("1234567890123456789", "缺数据")],
                         self.query("SELECT product_id,note FROM current_trial_bet"))
        self.handoff("押注_1124_更正2.csv", [])
        summary = self.invoke(use_results=True)
        self.assertEqual(1, summary["empty"])
        self.assertEqual(0, summary["bets"])
        self.assertEqual([(3,)], self.query("SELECT count(*) FROM trial_submission"))
        (self.handoffs / "押注_1124_更正2.csv").unlink()
        self.assertEqual(summary, self.invoke(use_results=True))

    def test_stale_result_or_ambiguous_correction_rolls_back_the_whole_run(self):
        self.handoff("押注_1124.csv", [row("11-24")])
        self.invoke()
        second = self.handoff("押注_1125.csv", [row("11-25")])
        result = {"file": "押注_1125.csv", "sha256": second, "row": 1, "date": "2026-11-25", "category": "围巾",
                  "status": "excluded", "note": "示例"}
        self.write_results([result, {**result, "sha256": "f" * 64}])
        self.invoke(success=False, use_results=True)
        self.assertEqual([(1,)], self.query("SELECT count(*) FROM trial_bet"))
        self.assertEqual([(0,)], self.query("SELECT count(*) FROM trial_outcome"))
        self.write_results([result])
        self.assertEqual(2, self.invoke(use_results=True)["bets"])
        self.handoff("a/押注_1124_更正.csv", [])
        self.handoff("b/押注_1124_更正.csv", [row("11-24")])
        self.invoke(success=False)
        self.assertEqual([(2,)], self.query("SELECT count(*) FROM trial_submission"))

    def test_refuses_public_or_foreign_database_without_changing_it(self):
        official = self.root / "picks.db"
        self.invoke(success=False, database=official)
        self.assertFalse(official.exists())
        foreign = self.root / "renamed.sqlite3"
        with closing(sqlite3.connect(foreign)) as db:
            db.execute("CREATE TABLE pick_batch(id TEXT PRIMARY KEY)")
            db.commit()
        before = foreign.read_bytes()
        self.invoke(success=False, database=foreign)
        self.assertEqual(before, foreign.read_bytes())
        self.invoke(success=False, database=self.handoffs / "private.sqlite3")
        self.assertFalse((self.handoffs / "private.sqlite3").exists())

    def test_simultaneous_daily_and_history_runs_save_one_effective_bet(self):
        self.handoff("押注_1124.csv", [row("11-24")])
        with ThreadPoolExecutor(max_workers=2) as pool:
            runs = [pool.submit(self.invoke, through=end) for end in ("2026-11-24", "2026-11-26")]
            self.assertEqual([1, 1], [task.result()["bets"] for task in runs])
        self.assertEqual([(1,)], self.query("SELECT count(*) FROM trial_submission"))
        self.assertEqual([(1,)], self.query("SELECT count(*) FROM current_trial_bet"))


if __name__ == "__main__":
    unittest.main()
