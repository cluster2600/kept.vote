"""The evidence gate: nothing enters data/ without a quote on the cited page and a reviewer's pass."""
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
import research_desk as desk  # noqa: E402

URL = "https://parliament.example/novakova"
OUTCOME = "https://gazette.example/law-12"
TEXT = {
    URL: "Jana Nováková was elected to the Chamber on 9 October 2021 with 52.1 % of votes. She promised a free bus pass for pupils.",
    OUTCOME: "Law 12/2023 gives every pupil a free bus pass from 1 September 2023.",
}


def draft(**changes):
    base = {
        "slug": "jana-novakova", "mode": "new",
        "bio": {"name": "Jana Nováková", "country": "Czechia", "country_code": "CZ", "office": "legislator",
                "role": "Member of the Chamber", "content_lang": "en", "party": "Example (EX)",
                "birth_date": "1970-01-31", "bio": "Member of the Chamber since 2021."},
        "sections": {"work_history": [{"id": "work-1", "role": "Deputy", "organization": "Chamber",
                                       "start_date": "2021-10-09", "source_url": [URL]}]},
        "evidence": {"bio": [{"url": URL, "quote": "Jana Nováková was elected to the Chamber"}],
                     "work_history/work-1": [{"url": URL, "quote": "was elected to the Chamber on 9 October 2021"}]},
    }
    base.update(changes)
    return base


class Desk(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "data").mkdir()
        page = lambda url: {"status": 200 if url in TEXT else 404, "text": TEXT.get(url, "")}  # noqa: E731
        for name, value in (("DATA", self.root / "data"), ("DESK", self.root / "desk"),
                            ("ELECTION", self.root / "election.json"), ("page", page)):
            patch = mock.patch.object(desk, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def problems(self, value):
        desk.save(desk.DESK / "jana-novakova.json", value)
        return desk.examine("jana-novakova")[1]

    def install(self, value, verdicts):
        desk.save(desk.DESK / "jana-novakova.json", value)
        desk.save(desk.DESK / "jana-novakova.review.json", {"verdicts": verdicts})
        with mock.patch("builtins.print"):
            desk.cmd_install(types.SimpleNamespace(slugs=["jana-novakova"], dry_run=False))
        return sorted(p.name for p in desk.DATA.iterdir())

    def test_a_sourced_draft_passes(self):
        self.assertEqual(self.problems(draft()), {})

    def test_invented_or_paraphrased_quotes_fail(self):
        value = draft()
        value["evidence"]["work_history/work-1"][0]["quote"] = "won her seat in the Chamber in October 2021"
        self.assertIn("work_history/work-1", self.problems(value))

    def test_quotes_survive_typography(self):
        value = draft()
        value["evidence"]["work_history/work-1"][0]["quote"] = "9 October 2021 with 52.1% of votes"
        self.assertEqual(self.problems(value), {})

    def test_dead_pages_and_wikis_are_not_sources(self):
        for url in ("https://parliament.example/gone", "https://en.wikipedia.org/wiki/Jana"):
            value = draft()
            value["sections"]["work_history"][0]["source_url"] = [url]
            value["evidence"]["work_history/work-1"][0]["url"] = url
            self.assertIn("work_history/work-1", self.problems(value))

    def test_every_source_needs_its_own_quote(self):
        value = draft()
        value["sections"]["work_history"][0]["source_url"].append(OUTCOME)
        self.assertIn("source without a quote", " ".join(self.problems(value)["work_history/work-1"]))

    def test_the_page_must_name_the_person(self):
        value = draft()
        value["sections"]["work_history"][0]["source_url"] = [OUTCOME]
        value["evidence"]["work_history/work-1"] = [{"url": OUTCOME, "quote": "gives every pupil a free bus pass"}]
        self.assertIn("names the person", " ".join(self.problems(value)["work_history/work-1"]))

    def test_new_verdicts_need_separate_commitment_and_outcome(self):
        promise = {"id": "prom-1", "title": "Free bus pass", "date_made": "2021-09", "status": "kept",
                   "confidence_score": 0.9, "reasoning": "The law took effect.", "key_evidence": ["Law 12/2023"],
                   "source_url": [URL, OUTCOME],
                   "review": {"kind": "automated", "date": "2026-01-01", "commitment": URL, "outcome": OUTCOME}}
        value = draft()
        value["sections"]["promises"] = [promise]
        value["evidence"]["promises/prom-1"] = [
            {"url": URL, "quote": "promised a free bus pass for pupils"},
            {"url": OUTCOME, "quote": "gives every pupil a free bus pass"}]
        self.assertEqual(self.problems(value), {})
        promise["review"]["outcome"] = URL
        self.assertIn("format", self.problems(value))

    def test_only_reviewed_records_are_installed(self):
        self.assertEqual(self.install(draft(), {"bio": {"ok": True}}), [])
        self.assertEqual(self.install(draft(), {"work_history/work-1": {"ok": True}}), [])
        files = self.install(draft(), {"bio": {"ok": True}, "work_history/work-1": {"ok": True}})
        self.assertIn("jana-novakova_bio.json", files)
        self.assertIn("jana-novakova_justice.json", files)

    def test_updates_add_and_never_replace(self):
        old = [{"id": "work-0", "role": "Mayor", "organization": "Brno", "start_date": "2014"}]
        desk.save(desk.DATA / "jana-novakova_bio.json", draft()["bio"])
        desk.save(desk.DATA / "jana-novakova_work_history.json", old)
        value = draft(mode="update")
        del value["bio"]
        self.install(value, {"work_history/work-1": {"ok": True}})
        now = json.loads((desk.DATA / "jana-novakova_work_history.json").read_text(encoding="utf-8"))
        self.assertEqual(now, old + value["sections"]["work_history"])
        self.assertIn("already has this record", " ".join(self.problems(value)["work_history/work-1"]))

    def test_campaign_proposals_carry_no_verdict_and_need_review(self):
        value = draft()
        value["campaign"] = {
            "status": "declared", "statement": "Declared in 2026.", "since": "2026-10-01", "party": "EX", "source_url": [URL],
            "proposals": [{"id": "prop-1", "theme": "education", "text": "Free pass", "original": "Pass", "date": "2026-10", "source_url": [URL]},
                          {"id": "prop-2", "theme": "bus passes", "text": "x", "original": "x", "date": "2026-10", "source_url": [URL]}]}
        quote = [{"url": URL, "quote": "promised a free bus pass for pupils"}]
        value["evidence"].update({"campaign": quote, "campaign/prop-1": quote, "campaign/prop-2": quote})
        self.assertEqual(list(self.problems(value)), ["campaign/prop-2"])
        ok = {"ok": True}
        self.install(value, {"bio": ok, "work_history/work-1": ok, "campaign": ok, "campaign/prop-1": ok, "campaign/prop-2": ok})
        candidate = json.loads(desk.ELECTION.read_text(encoding="utf-8"))["candidates"]["jana-novakova"]
        self.assertEqual([p["id"] for p in candidate["proposals"]], ["prop-1"])


if __name__ == "__main__":
    unittest.main()
