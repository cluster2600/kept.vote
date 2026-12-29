"""The rules that keep wrong or unsupported Wikidata statements out of data/."""
from pathlib import Path
import sys
import unittest

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "scripts")]
import enrich_wikidata as e  # noqa: E402

URL = "https://parliament.example/nowak"


def snak(value):
    return {"datavalue": {"value": value}}


def when(date, precision=11):
    return {"time": f"+{date}T00:00:00Z", "precision": precision}


def claim(target, url=URL, **qualifiers):
    return {
        "rank": "normal", "mainsnak": snak({"id": target}),
        "qualifiers": {p: [snak(v)] for p, v in qualifiers.items()},
        "references": [{"snaks": {"P854": [snak(url)]}}],
    }


REFS = {
    "Q1": {"label": "Minister of Health", "date": None},
    "Q2": {"label": "Member of the Example Parliament", "date": None},
    "Q3": {"label": "2018 Example general election", "date": "2018-10-06"},
    "Q4": {"label": "Order of Example", "date": None},
    "Q5": {"label": "Example Cabinet", "date": None},
    "Q6": {"label": "Boulder Prize", "date": None},
}
CABINET = {"P5054": {"id": "Q5"}}


def checker(text, status=200):
    pages = {URL: {"status": status, "text": e.fold(text)}}
    return e.Checker({"names": ["Jan Nowak"]}, "Jan Nowak", pages)


class Enrichment(unittest.TestCase):
    def minister(self, text, existing=(), status=200, end="2021-03-01", body=CABINET):
        c = claim("Q1", P580=when("2019-02-01"), **(body or {}), **({"P582": when(end)} if end else {}))
        return e.position(c, REFS, checker(text, status), list(existing))

    def test_supported_position_cites_the_page(self):
        record = self.minister("Nowak, Jan: minister 2019-2021")
        self.assertEqual((record["start_date"], record["end_date"], record["source_url"]),
                         ("2019-02-01", "2021-03-01", [URL]))

    def test_page_must_answer_name_the_person_and_support_the_dates(self):
        self.assertIsNone(self.minister("Jan Nowak 2019 2021", status=404))
        self.assertIsNone(self.minister("Anna Nowak 2019 2021"))
        self.assertIsNone(self.minister("Jan Nowak 2021"))
        self.assertIsNone(self.minister("Jan Nowak 2019"))

    def test_old_open_ended_position_is_not_called_current(self):
        self.assertIsNone(self.minister("Jan Nowak 2019", end=None))

    def test_existing_position_is_not_repeated(self):
        known = [{"role": "Health minister", "organization": "Government", "start_date": "2019", "end_date": "2021"}]
        self.assertIsNone(self.minister("Jan Nowak 2019 2021", known))

    def test_organization_is_never_guessed(self):
        self.assertEqual(self.minister("Jan Nowak 2019 2021")["organization"], "Example Cabinet")
        self.assertIsNone(self.minister("Jan Nowak 2019 2021", body={}))

    def test_joke_prizes_are_not_honours(self):
        self.assertIsNone(e.honour(claim("Q6", P585=when("2015-05-03")), REFS, checker("Jan Nowak 2015"), []))

    def test_wiki_references_do_not_count(self):
        self.assertEqual(e.external_refs(claim("Q1", url="https://en.wikipedia.org/wiki/X")), [])
        self.assertEqual(e.external_refs(claim("Q1")), [URL])

    def test_birth_date_needs_day_precision(self):
        item = {"claims": {"P569": [{"rank": "normal", "mainsnak": snak(when("1970-00-00", 9))}]}}
        self.assertEqual(e.birth_dates(item), set())

    def test_votes_must_be_on_the_page_and_no_defeat_is_inferred(self):
        votes = claim("Q3", P1111={"amount": "+4512"})
        item = {"claims": {"P3602": [votes]}}
        self.assertEqual(e.elections(item, REFS, checker("Jan Nowak 4.512"), [])[0]["result"], "4,512 votes received")
        self.assertEqual(e.elections(item, REFS, checker("Jan Nowak 14.512"), []), [])

    def test_seat_won_becomes_one_election_record(self):
        seat = claim("Q2", P2715={"id": "Q3"}, P580=when("2018-11-06"))
        item = {"claims": {"P39": [seat]}}
        found = e.elections(item, REFS, checker("Jan Nowak 2018"), [])
        self.assertEqual([(r["date"], r["result"]) for r in found], [("2018-10-06", "Elected")])
        self.assertEqual(e.elections(item, REFS, checker("Jan Nowak 2018"), [{"date": "2018"}]), [])

    def test_known_honour_is_not_repeated(self):
        c = claim("Q4", P585=when("2015-05-03"))
        self.assertEqual(e.honour(c, REFS, checker("Jan Nowak 2015"), [])["year"], 2015)
        self.assertIsNone(e.honour(c, REFS, checker("Jan Nowak 2015"), [{"honor": "Order of Example, 1st class"}]))


if __name__ == "__main__":
    unittest.main()
