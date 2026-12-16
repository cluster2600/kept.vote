import copy
import json
from pathlib import Path
import tempfile
import unittest

from editorial import check_publication, check_review, fingerprint

ROOT = Path(__file__).resolve().parents[1]


class EditorialTest(unittest.TestCase):
    def setUp(self):
        self.entry = json.loads((ROOT / "data/petr-pavel_promises.json").read_text())[1]

    def test_review_and_source_roles(self):
        self.assertEqual(str(check_review(self.entry)), "2026-12-16")
        for field, value in (("kind", "approved"), ("date", "2099-10-09"), ("date", "2001-04-09"),
                             ("outcome", self.entry["review"]["commitment"]), ("outcome", "https://uncited.org"),
                             ("corrections", [{"date": "2026-12-16", "note": ""}])):
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                check_review(dict(self.entry, review={**self.entry["review"], field: value}))

    def test_date_precision_and_calendar(self):
        for date in ("2024", "2024-02", "2024-02-29"):
            check_review(dict(self.entry, date_made=date))
        for date in ("0000", "2026-13", "2025-02-29", "2025-04-31", "2025-4-1"):
            with self.subTest(date=date), self.assertRaisesRegex(ValueError, "invalid date_made"):
                check_review(dict(self.entry, date_made=date))
            with self.subTest(deadline=date), self.assertRaisesRegex(ValueError, "invalid deadline"):
                check_review(dict(self.entry, review={**self.entry["review"], "deadline": date}))

    def test_non_evidence_is_rejected(self):
        for value in ([], ["S1"], ["[R33]"], ["   "], None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                check_review(dict(self.entry, key_evidence=value))
        for url in ("https://en.wikipedia.org/wiki/Test", self.entry["review"]["commitment"] + "#outcome"):
            entry = copy.deepcopy(self.entry)
            entry["source_url"].append(url)
            entry["review"]["outcome"] = url
            with self.assertRaises(ValueError):
                check_review(entry)

    def test_hold_keeps_id_without_verdict(self):
        held = json.loads((ROOT / "data/petr-pavel_promises.json").read_text())[0]
        check_review(held)
        self.assertEqual(held["id"], 1)
        with self.assertRaises(ValueError):
            check_review(dict(held, status="no_action"))

    def test_baseline_is_content_bound(self):
        entry = dict(self.entry)
        del entry["review"]
        self.assertIsNone(check_review(entry))
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "test_promises.json"
            baseline = {"test_promises:2": fingerprint(entry)}
            path.write_text(json.dumps([entry]))
            check_publication(path, baseline)
            path.write_text(json.dumps([dict(entry, status="kept")]))
            with self.assertRaises(ValueError):
                check_publication(path, baseline)

    def test_all_public_files(self):
        baseline = json.loads((ROOT / "data/legacy-verdicts.json").read_text())
        for path in (ROOT / "data").glob("*_promises.json"):
            check_publication(path, baseline)
