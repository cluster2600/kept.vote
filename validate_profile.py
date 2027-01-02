#!/usr/bin/env python3
"""Check politician datasets in ``data/`` against the profile format.

Usage::

    python validate_profile.py                 # report on every profile
    python validate_profile.py guy-parmelin    # one or more slugs
    python validate_profile.py --strict SLUG   # new profiles: problems are errors

Every profile is a ``<slug>_bio.json`` object plus one JSON array per section
(``<slug>_<section>.json``). In strict mode — required for new profiles — the
core sections must exist, records may only use the canonical field names below
(the importer still accepts older spellings, but new data must not add more),
and every record must carry at least one source URL (https preferred).

Exit status is 1 if any error was found.
"""

from __future__ import annotations

import argparse
import datetime
import glob
import json
import os
import re
import sys

from editorial import check_review
from profile_format import CORE_SECTIONS, OFFICES, parse_confidence

DATA_DIR = os.getenv("DATA_DIR", "data")

# Countries the site covers: every country on the home page map
# (frontend/lib/map/europe.ts): Europe with its microstates, Turkey, the South
# Caucasus, and Lebanon, Syria, Israel and the Palestinian territories.
COUNTRY_CODES = {
    "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR",
    "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO",
    "SE", "SI", "SK", "CH", "NO", "LB", "SY", "IL", "PS",
    "AD", "AL", "AM", "AZ", "BA", "BY", "GB", "GE", "IS", "LI", "MC", "MD",
    "ME", "MK", "RS", "RU", "SM", "TR", "UA", "VA", "XK",
}

# Languages a profile may be written in: the UI locales.
CONTENT_LANGS = {
    "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr",
    "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv",
    "nb", "rm",
}

BIO_FIELDS = {
    "name", "country", "country_code", "office", "role", "content_lang",
    "party", "birth_date", "bio",
}

# section -> (canonical fields, required fields). ``id`` and ``source_url`` are
# required everywhere and checked separately.
SECTIONS: dict[str, tuple[set[str], set[str]]] = {
    "promises": (
        {"title", "description", "date_made", "category", "status", "review",
         "confidence_score", "reasoning", "key_evidence",
         "feasibility", "feasibility_basis", "feasibility_note",
         "feasibility_source_url"},
        {"title", "date_made", "status", "confidence_score", "reasoning"},
    ),
    "polemics": (
        {"title", "period", "category", "description", "status",
         "confidence_score", "key_facts"},
        {"title", "description", "status"},
    ),
    "justice": (
        {"case", "period", "type", "description", "status", "outcome", "court",
         "presumption_note", "key_facts"},
        {"case", "description", "status", "court", "presumption_note"},
    ),
    "work_history": (
        {"role", "organization", "start_date", "end_date", "description",
         "category"},
        {"role", "organization", "start_date"},
    ),
    "education": (
        {"institution", "qualification", "field", "years", "detail"},
        {"institution"},
    ),
    "electoral_history": (
        {"election", "date", "role_sought", "result", "vote_share", "opponent",
         "detail"},
        {"election", "date", "result"},
    ),
    "key_legislation": (
        {"law_name", "year", "area", "description", "significance"},
        {"law_name", "year", "description"},
    ),
    "honors": ({"honor", "awarded_by", "year", "detail"}, {"honor"}),
    "companies": (
        {"entity", "role", "ownership_stake", "period", "status", "detail"},
        {"entity", "role"},
    ),
    "interests": (
        {"item", "type", "period", "value", "detail", "status"},
        {"item"},
    ),
    "finances": (
        {"year", "type", "label", "amount", "detail"},
        {"year", "type", "label"},
    ),
    "net_worth_timeline": (
        {"year", "declared_net_worth", "note", "status"},
        {"year", "declared_net_worth"},
    ),
    "real_estate": (
        {"property", "location", "transaction_type", "date", "value", "detail",
         "status"},
        {"property"},
    ),
    "stocks_portfolio": (
        {"holding", "type", "value", "as_of", "detail", "status"},
        {"holding"},
    ),
}

PROMISE_STATUSES = {"kept", "in_progress", "compromise", "broken", "no_action"}

# Was the pledge deliverable when it was made? Separate from `status` (what
# happened) and `confidence_score` (how strong the evidence for that is).
FEASIBILITY = {
    "feasible",                  # within the powers and resources available
    "demanding",                 # possible, but needs conditions not assured
    "underfunded",               # the stated or costed funding falls short
    "outside_competence",        # needs powers the officeholder does not hold
    "legally_blocked",           # needs a legal or constitutional change not available
    "arithmetically_impossible", # cannot hold on the numbers
    "unassessed",                # not assessed
}

# Where a feasibility verdict comes from. `assessed` means an external body
# costed or ruled on it and `feasibility_source_url` cites that assessment;
# `analysis` means it follows from the site's own reading of majority
# arithmetic, competence or published budget figures. The UI shows which,
# because the two carry very different weight.
FEASIBILITY_BASIS = {"assessed", "analysis"}

# Controlled vocabularies (the keys the frontend renders as badges). Older data
# uses free text here; new profiles must use these values.
_ASSET_STATUSES = {"declared", "estimated", "historical", "divested", "none"}
ENUMS: dict[tuple[str, str], set[str]] = {
    ("promises", "status"): PROMISE_STATUSES,
    ("promises", "feasibility"): FEASIBILITY,
    ("promises", "feasibility_basis"): FEASIBILITY_BASIS,
    ("polemics", "status"): {"no_charges", "ongoing", "resolved", "judicial", "political"},
    ("justice", "status"): {
        "ongoing", "appeal_pending", "convicted", "acquitted", "dismissed",
        "no_charges", "settled", "other",
    },
    ("real_estate", "status"): _ASSET_STATUSES,
    ("stocks_portfolio", "status"): _ASSET_STATUSES,
    ("net_worth_timeline", "status"): _ASSET_STATUSES,
}

_PARTIAL_DATE = re.compile(r"^\d{4}(-\d{2}(-\d{2})?)?$")


class Report:
    """Collects problems for one profile."""

    def __init__(self, slug: str, strict: bool) -> None:
        self.slug = slug
        self.strict = strict
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def error(self, msg: str) -> None:
        self.errors.append(msg)

    def legacy(self, msg: str) -> None:
        """A problem tolerated in existing data but not in new profiles."""
        (self.errors if self.strict else self.warnings).append(msg)


def _sources(value: object) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    return [v for v in value if isinstance(v, str) and v.strip()]


def check_bio(slug: str, report: Report) -> None:
    path = os.path.join(DATA_DIR, f"{slug}_bio.json")
    if not os.path.exists(path):
        report.legacy("missing bio file")
        return
    with open(path, encoding="utf-8") as fh:
        bio = json.load(fh)
    if not isinstance(bio, dict):
        report.error("bio must be a JSON object")
        return
    for field in sorted(BIO_FIELDS - bio.keys()):
        report.legacy(f"bio: missing '{field}'")
    for field in sorted(bio.keys() - BIO_FIELDS - {"slug", "portrait"}):
        report.legacy(f"bio: unknown field '{field}'")
    if "portrait" in bio:
        check_portrait(slug, bio["portrait"], report)
    if bio.get("country_code") and bio["country_code"] not in COUNTRY_CODES:
        report.error(f"bio: country_code '{bio['country_code']}' not covered")
    if bio.get("office") and bio["office"] not in OFFICES:
        report.error(f"bio: office '{bio['office']}' not in {sorted(OFFICES)}")
    if bio.get("content_lang") and bio["content_lang"] not in CONTENT_LANGS:
        report.error(f"bio: content_lang '{bio['content_lang']}' not a UI locale")
    if bio.get("birth_date"):
        try:
            datetime.date.fromisoformat(bio["birth_date"])
        except (TypeError, ValueError):
            report.legacy(f"bio: birth_date '{bio['birth_date']}' is not YYYY-MM-DD")


PORTRAIT_DIR = os.path.join(os.path.dirname(DATA_DIR), "frontend", "public", "portraits")
PORTRAIT_LICENSE = re.compile(
    r"CC0 1\.0|CC BY(-SA)? \d\.\d|Public domain|Attribution|Licence Ouverte \d\.\d|KOGL Type 1|© European Union"
)


def check_portrait(slug: str, portrait: object, report: Report) -> None:
    """A free-licensed Commons photo, stored as portraits/<slug>.<ext>."""
    if not isinstance(portrait, dict):
        report.error("bio: portrait must be an object")
        return
    for field in ("file", "source_url", "author", "license"):
        if not portrait.get(field):
            report.error(f"bio: portrait missing '{field}'")
    file = portrait.get("file") or ""
    if file and not re.fullmatch(rf"{re.escape(slug)}\.(jpg|png|webp)", file):
        report.error(f"bio: portrait file '{file}' should be {slug}.jpg, .png or .webp")
    elif file and not os.path.exists(os.path.join(PORTRAIT_DIR, file)):
        report.error(f"bio: portrait file frontend/public/portraits/{file} not found")
    if portrait.get("license") and not PORTRAIT_LICENSE.fullmatch(portrait["license"]):
        report.error(f"bio: portrait license '{portrait['license']}' is not one harvest.py accepts")
    if portrait.get("source_url") and not str(portrait["source_url"]).startswith("https://commons.wikimedia.org/wiki/File:"):
        report.error("bio: portrait source_url must be a Wikimedia Commons file page")


def check_section(slug: str, section: str, report: Report) -> None:
    path = os.path.join(DATA_DIR, f"{slug}_{section}.json")
    if not os.path.exists(path):
        if section in CORE_SECTIONS:
            report.legacy(f"{section}: missing file")
        return
    with open(path, encoding="utf-8") as fh:
        records = json.load(fh)
    if not isinstance(records, list):
        report.error(f"{section}: must be a JSON array")
        return
    canonical, required = SECTIONS[section]
    seen: set[str] = set()
    for index, record in enumerate(records):
        where = f"{section}[{index}]"
        if not isinstance(record, dict):
            report.error(f"{where}: not an object")
            continue
        if section == "promises" and set(record) <= {"id", "note", "source_url"}:
            continue  # explanatory note: the importer skips it
        rid = record.get("id")
        if rid is None or not str(rid).strip():
            report.error(f"{where}: missing id")
        elif str(rid) in seen:
            report.error(f"{where}: duplicate id '{rid}'")
        else:
            seen.add(str(rid))
            where = f"{section}[{rid}]"
        for field in sorted(record.keys() - canonical - {"id", "source_url"}):
            report.legacy(f"{where}: non-canonical field '{field}'")
        if section == "promises":
            try:
                check_review(record)
            except ValueError as exc:
                report.error(f"{where}: {exc}")
        held = section == "promises" and isinstance(record.get("review"), dict) and record["review"].get("kind") == "hold"
        # A job whose start no source gives: say so instead of inventing a date.
        undated = section == "work_history" and record.get("category") == "undated"
        optional = {"status", "confidence_score"} if held else {"start_date"} if undated else set()
        for field in sorted(required - optional):
            if record.get(field) in (None, "", []):
                report.legacy(f"{where}: missing '{field}'")
        sources = _sources(record.get("source_url"))
        if not sources:
            report.legacy(f"{where}: no source_url")
        for url in sources:
            if url.startswith("http://"):
                # Some official and archive sites are http-only; prefer https.
                report.warnings.append(f"{where}: http (not https) source: {url[:80]}")
            elif not url.startswith("https://"):
                report.error(f"{where}: source is not a URL: {url[:80]}")
        if "confidence_score" in record and record["confidence_score"] is not None:
            if not isinstance(record["confidence_score"], (int, float)):
                if parse_confidence(record["confidence_score"]) is None:
                    report.error(f"{where}: unreadable confidence_score")
                else:
                    report.legacy(f"{where}: confidence_score is not a number")
        for (enum_section, field), allowed in ENUMS.items():
            value = record.get(field)
            if enum_section == section and value and value not in allowed:
                report.legacy(f"{where}: {field} '{str(value)[:40]}' not in {sorted(allowed)}")
        if section == "promises":
            date = record.get("date_made")
            if date and not _PARTIAL_DATE.match(str(date)):
                report.legacy(f"{where}: date_made '{date}' is not YYYY[-MM[-DD]]")
            _check_feasibility(record, where, report)


def _check_feasibility(record: dict, where: str, report: Report) -> None:
    """Check a promise's feasibility fields hang together.

    A verdict on whether a pledge was ever deliverable is a strong claim about
    a named person, so it may not stand bare: it needs a stated reason, and an
    ``assessed`` verdict needs the assessment it rests on.
    """
    verdict = record.get("feasibility")
    basis = record.get("feasibility_basis")
    note = record.get("feasibility_note")
    cited = _sources(record.get("feasibility_source_url"))

    if not verdict or verdict == "unassessed":
        # Nothing claimed — but don't leave the supporting fields dangling.
        for field in ("feasibility_basis", "feasibility_note", "feasibility_source_url"):
            if record.get(field) not in (None, "", []):
                report.legacy(
                    f"{where}: '{field}' set without a feasibility verdict"
                )
        return

    if not basis:
        report.legacy(f"{where}: feasibility '{verdict}' without feasibility_basis")
    if not note or not str(note).strip():
        report.legacy(f"{where}: feasibility '{verdict}' without feasibility_note")
    if basis == "assessed" and not cited:
        report.legacy(
            f"{where}: feasibility_basis 'assessed' without feasibility_source_url"
        )
    # `analysis` rests on facts too — majority arithmetic, a treaty article, a
    # budget line — so it should show its working, in its own field or the
    # record's sources.
    if basis == "analysis" and not cited and not _sources(record.get("source_url")):
        report.legacy(f"{where}: feasibility analysis cites nothing")
    for url in cited:
        if not url.startswith(("https://", "http://")):
            report.error(f"{where}: feasibility source is not a URL: {url[:80]}")


def validate(slug: str, strict: bool) -> Report:
    report = Report(slug, strict)
    check_bio(slug, report)
    for section in SECTIONS:
        check_section(slug, section, report)
    return report


def all_slugs() -> list[str]:
    pattern = os.path.join(DATA_DIR, "*_*.json")
    sections = "|".join(["bio", *SECTIONS])
    slugs = set()
    for path in glob.glob(pattern):
        m = re.match(rf"(.+)_({sections})\.json$", os.path.basename(path))
        if m:
            slugs.add(m.group(1))
    return sorted(slugs)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("slugs", nargs="*", help="profile slugs (default: all)")
    parser.add_argument(
        "--strict", action="store_true", help="treat legacy problems as errors"
    )
    parser.add_argument(
        "--quiet", action="store_true", help="only print profiles with errors"
    )
    args = parser.parse_args()

    slugs = args.slugs or all_slugs()
    failed = 0
    warned = 0
    for slug in slugs:
        report = validate(slug, args.strict)
        if report.errors:
            failed += 1
        if report.warnings:
            warned += 1
        if report.errors or (report.warnings and not args.quiet):
            print(f"{slug}: {len(report.errors)} error(s), {len(report.warnings)} warning(s)")
            for msg in report.errors:
                print(f"  ERROR   {msg}")
            if not args.quiet:
                for msg in report.warnings:
                    print(f"  warning {msg}")
    print(
        f"\n{len(slugs)} profile(s): {failed} with errors, {warned} with warnings."
    )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
