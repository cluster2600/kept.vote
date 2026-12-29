#!/usr/bin/env python3
"""Evidence gate between research drafts and data/.

A draft never goes straight into data/. It is one file,
``.research-local/desk/<slug>.json``, in which every record carries verbatim
quotes from the pages it cites. This script fetches those pages itself (from
this machine, honouring robots.txt; no Cloudflare service) and refuses any
record whose quote is not on the page. A second reader then rules on each
record in ``<slug>.review.json``; only records passed by both are installed.

    python scripts/research_desk.py fetch URL [--find TEXT | --links A|B] [--offset N]
    python scripts/research_desk.py sheet SLUG          # a draft beside its quotes, for the reviewer
    python scripts/research_desk.py check SLUG [SLUG ...]
    python scripts/research_desk.py install SLUG [SLUG ...] [--dry-run]

Draft format::

    {"slug": "jana-novakova", "mode": "new",            # or "update"
     "bio": {...},                                       # "new" only
     "bio_changes": {"role": "..."},                     # "update" only
     "sections": {"work_history": [{"id": "...", ...}], ...},
     "evidence": {"bio": [{"url": "...", "quote": "..."}],
                  "work_history/<id>": [{"url": "...", "quote": "..."}]}}

A candidate in an election also has ``campaign``: ``status``, ``statement``,
``since``, ``party``, ``source_url`` and ``proposals`` (``id``, ``theme``,
``text``, ``original``, ``date``, ``source_url``), with evidence under
``campaign`` and ``campaign/<id>``. Proposals carry no verdict: nobody can keep
or break a pledge before holding the office. They go to
``frontend/lib/elections/``.

Review format: ``{"verdicts": {"bio": {"ok": true, "note": "..."}, ...}}``.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
import validate_profile  # noqa: E402
from enrich_wikidata import AGENT, MAX_BYTES, TLS, WIKI, fold, load, page_text, save  # noqa: E402
from profile_format import CORE_SECTIONS  # noqa: E402

DATA = ROOT / "data"
DESK = ROOT / ".research-local" / "desk"
PAGES = DESK / "pages"
CLOSED = DESK / "CLOSED.txt"  # when present: no new pages, and its text is shown on every fetch
MIN_QUOTE = 20
# File prefixes whose page has another address (PREFIX_ALIASES in build_d1.py).
SITE_SLUGS = {"macron": "emmanuel-macron", "lepen": "marine-le-pen", "zemmour": "eric-zemmour"}
ELECTION = ROOT / "frontend" / "lib" / "elections" / "france-2027.json"
CAMPAIGN_STATUS = {"declared", "withdrawn", "potential"}
THEMES = {
    "economy_tax", "work_pensions", "health", "education", "immigration", "security_justice",
    "environment_energy", "agriculture", "europe_foreign", "defence", "institutions", "housing", "society",
}


# ---- Pages ------------------------------------------------------------------
def _key(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:24]


class HostTurn:
    """One request at a time per host, spaced out, across processes."""

    def __init__(self, host: str, gap: float = 1.5) -> None:
        self.path = PAGES / f"host-{_key(host)}.lock"
        self.stamp = self.path.with_suffix(".last")
        self.gap = gap

    def __enter__(self):
        PAGES.mkdir(parents=True, exist_ok=True)
        deadline = time.time() + 180
        while True:
            try:
                os.close(os.open(self.path, os.O_CREAT | os.O_EXCL))
                break
            except (FileExistsError, PermissionError):
                try:
                    if time.time() - self.path.stat().st_mtime > 90:  # left by a killed process
                        self.path.unlink(missing_ok=True)
                except OSError:
                    pass
                if time.time() > deadline:
                    raise TimeoutError("host busy")
                time.sleep(0.4)
        try:
            time.sleep(max(0, min(self.gap - (time.time() - self.stamp.stat().st_mtime), self.gap)))
        except OSError:
            pass
        return self

    def __exit__(self, *_exc):
        self.stamp.touch()
        self.path.unlink(missing_ok=True)


def _get(url: str, accept: str = "text/html,application/pdf,*/*", limit: int = MAX_BYTES):
    safe = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
    request = urllib.request.Request(safe, headers={"User-Agent": AGENT, "Accept": accept})
    with urllib.request.urlopen(request, timeout=40, context=TLS) as response:
        return response.status, response.url, response.read(limit), response.headers.get("Content-Type", "")


def _allowed(origin: str, url: str) -> tuple[bool, float]:
    path = PAGES / f"robots-{_key(origin)}.json"
    lines = load(path)
    if lines is None:
        try:
            lines = _get(f"{origin}/robots.txt", "text/plain", 500_000)[2].decode("utf-8", "replace").splitlines()
        except urllib.error.HTTPError as exc:
            lines = ["User-agent: *", "Disallow: /"] if exc.code in (401, 403, 429) or exc.code >= 500 else []
        except Exception:
            lines = []
        save(path, lines)
    rules = urllib.robotparser.RobotFileParser()
    rules.parse(lines)
    return rules.can_fetch(AGENT, url), min(float(rules.crawl_delay(AGENT) or 0), 15)


def page(url: str, with_links: bool = False) -> dict:
    """The page as this script saw it; cached so draft and check agree."""
    path = PAGES / f"{_key(url)}.json"
    cached = load(path)
    if cached and not (with_links and cached["status"] == 200 and "links" not in cached):
        return cached
    if CLOSED.exists():
        return {"url": url, "status": "research closed: only pages already fetched are available", "text": ""}
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return {"url": url, "status": "not a URL", "text": ""}
    result = {"url": url, "status": None, "text": "", "fetched": time.strftime("%Y-%m-%d")}
    try:
        with HostTurn(parts.netloc):
            allowed, delay = _allowed(f"{parts.scheme}://{parts.netloc}", url)
            if not allowed:
                result["status"] = "refused by robots.txt"
            else:
                time.sleep(delay)
                status, final, raw, kind = _get(url)
                result.update(status=status, final=final, text=page_text(raw, kind)[:1_500_000], links=links(raw, final))
    except urllib.error.HTTPError as exc:
        result["status"] = exc.code
    except Exception as exc:
        return {**result, "status": type(exc).__name__}  # temporary: not cached
    save(path, result)
    return result


def links(raw: bytes, base: str) -> list[list[str]]:
    """Text and address of the page's links, to find sources by following them."""
    if raw[:5] == b"%PDF-":
        return []
    found, text = {}, raw.decode("utf-8", "replace")
    for quote_, href, label in re.findall(r"(?is)<a\b[^>]*?\bhref=([\"'])(.*?)\1[^>]*>(.*?)</a>", text):
        url = urllib.parse.urljoin(base, html.unescape(href)).split("#")[0]
        if url.startswith("http") and url not in found:
            found[url] = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", label)).split())[:140]
    return [[label, url] for url, label in found.items()][:4000]


def norm(text: str) -> str:
    text = fold(text)
    text = re.sub(r"[\u2010-\u2015\u2212]", "-", text)
    text = re.sub(r"[\"“”„«»‘’'`´]", "", text)
    return " ".join(text.replace("\u00ad", "").split())


def squeeze(text: str) -> str:
    """Letters and digits only: tags stripped mid-sentence leave stray spaces."""
    return re.sub(r"[\W_]+", "", norm(text))


# ---- Checks -----------------------------------------------------------------
def names(person: str) -> list[str]:
    parts = [p for p in re.split(r"[\s\-]+", norm(re.sub(r"\(.*?\)", "", person))) if len(p) > 2]
    return parts or [norm(person)]


def check_evidence(key: str, evidence: list, person: str, cited: list[str] | None) -> list[str]:
    problems, named = [], False
    if not evidence:
        return ["no evidence"]
    for item in evidence:
        url, quote = item.get("url", ""), item.get("quote", "")
        if len(quote.strip()) < MIN_QUOTE:
            problems.append(f"quote under {MIN_QUOTE} characters for {url}")
            continue
        seen = page(url)
        if seen["status"] != 200:
            problems.append(f"{url}: status {seen['status']}")
            continue
        text = squeeze(seen["text"])
        if squeeze(quote) not in text:
            problems.append(f"quote is not on {url}: {quote[:80]!r}")
        named = named or any(n in text for n in map(squeeze, names(person)))
    if not named and not problems and item.get("native_name"):
        named = any(squeeze(i.get("native_name", "")) in squeeze(page(i["url"])["text"]) for i in evidence if i.get("native_name"))
    if not named and not problems:
        problems.append("no cited page names the person (add native_name for another script)")
    if cited is not None:
        quoted = {i.get("url") for i in evidence}
        problems += [f"source without a quote: {u}" for u in cited if u not in quoted]
        if not cited:
            problems.append("no source_url")
        for url in cited:
            if WIKI.search(urllib.parse.urlsplit(url).hostname or ""):
                problems.append(f"wiki pages are leads, not sources: {url}")
    return problems


def same(a: dict, b: dict) -> bool:
    for field in ("title", "case", "law_name", "honor"):
        if a.get(field) and b.get(field):
            return norm(a[field]) == norm(b[field])
    if a.get("role") and b.get("role"):
        return norm(a["role"]) == norm(b["role"]) and str(a.get("start_date"))[:4] == str(b.get("start_date"))[:4]
    if a.get("election") and b.get("election"):
        return norm(a["election"]) == norm(b["election"]) and str(a.get("date"))[:4] == str(b.get("date"))[:4]
    return bool(a.get("institution")) and norm(a["institution"]) == norm(b.get("institution") or "")


def check_campaign(campaign: dict, evidence: dict, person: str) -> dict[str, list[str]]:
    problems = {}
    found = check_evidence("campaign", evidence.get("campaign", []), person, campaign.get("source_url") or [])
    if campaign.get("status") not in CAMPAIGN_STATUS:
        found.append(f"status not in {sorted(CAMPAIGN_STATUS)}")
    for field in ("statement", "since", "party"):
        if not campaign.get(field):
            found.append(f"missing {field}")
    if found:
        problems["campaign"] = found
    ids = set()
    for proposal in campaign.get("proposals", []):
        key = f"campaign/{proposal.get('id')}"
        found = check_evidence(key, evidence.get(key, []), person, proposal.get("source_url") or [])
        if proposal.get("theme") not in THEMES:
            found.append(f"theme not in {sorted(THEMES)}")
        if not proposal.get("text") or not proposal.get("original"):
            found.append("missing text or original")
        if not validate_profile._PARTIAL_DATE.match(str(proposal.get("date"))):
            found.append("date is not YYYY[-MM[-DD]]")
        if key in ids:
            found.append("duplicate id")
        ids.add(key)
        if found:
            problems[key] = found
    return problems


def examine(slug: str) -> tuple[dict, dict[str, list[str]]]:
    draft = load(DESK / f"{slug}.json")
    if not draft:
        return {}, {"draft": ["missing or empty file"]}
    problems: dict[str, list[str]] = {}
    evidence = draft.get("evidence", {})
    existing_bio = load(DATA / f"{slug}_bio.json")
    new = draft.get("mode") == "new"
    if new == bool(existing_bio):
        return draft, {"draft": [f"mode is {draft.get('mode')!r} but the profile {'exists' if existing_bio else 'does not exist'}"]}
    bio = draft.get("bio") if new else {**existing_bio, **draft.get("bio_changes", {})}
    person = (bio or {}).get("name", "")
    if new or draft.get("bio_changes"):
        found = check_evidence("bio", evidence.get("bio", []), person, None)
        if found:
            problems["bio"] = found
    for section, records in draft.get("sections", {}).items():
        if section not in validate_profile.SECTIONS:
            problems[section] = ["unknown section"]
            continue
        current = [] if new else load(section_file(slug, section), [])
        ids = {str(r.get("id")) for r in current}
        for record in records:
            key = f"{section}/{record.get('id')}"
            found = check_evidence(key, evidence.get(key, []), person, validate_profile._sources(record.get("source_url")))
            if str(record.get("id")) in ids:
                found.append("id already used")
            ids.add(str(record.get("id")))
            if any(same(record, r) for r in current):
                found.append("the profile already has this record")
            if section == "promises" and (record.get("review") or {}).get("kind") != "automated":
                found.append("promises need review.kind 'automated' with commitment and outcome")
            if found:
                problems[key] = found
    if draft.get("campaign"):
        problems.update(check_campaign(draft["campaign"], evidence, person))
    # The site's own strict validation, on a scratch copy.
    with tempfile.TemporaryDirectory() as folder:
        save(Path(folder) / f"{slug}_bio.json", {k: v for k, v in (bio or {}).items() if k != "portrait"})
        for section in CORE_SECTIONS | set(draft.get("sections", {})):
            save(Path(folder) / f"{slug}_{section}.json", draft.get("sections", {}).get(section, []))
        validate_profile.DATA_DIR = folder
        report = validate_profile.validate(slug, True)
    if report.errors:
        problems["format"] = report.errors
    return draft, problems


def cmd_fetch(args) -> None:
    if CLOSED.exists():
        print(CLOSED.read_text(encoding="utf-8").strip() + "\n")
    result = page(args.url, args.links is not None)
    text = result["text"]
    if args.links is not None:
        wanted = [fold(w) for w in args.links.split("|") if w]
        hits = [(a, u) for a, u in result.get("links", []) if not wanted or any(w in fold(a + " " + u) for w in wanted)]
        print(f"status {result['status']} · {len(hits)} of {len(result.get('links', []))} links")
        for label, url in hits[args.offset:args.offset + 60]:
            print(f"{label or '-'}  {url}")
        return
    print(f"status {result['status']} · {len(text)} characters · {result.get('final', args.url)}")
    if args.find:
        hits = [m.start() for m in re.finditer(re.escape(fold(args.find)), fold(text))]
        print(f"{len(hits)} match(es)")
        last = -1000
        for start in [h for h in hits][:30]:
            if start - last > 500:
                print("…", text[max(0, start - 300):start + 500], "…\n")
                last = start
    else:
        print(text[args.offset:args.offset + args.max])


def context(url: str, quote: str, around: int) -> str:
    """The quote as it stands on the page, with the text around it."""
    text = page(url)["text"]
    wanted, letters, where = squeeze(quote), [], []
    # Map each letter kept by squeeze() back to its place in the page.
    for index, char in enumerate(text):
        for kept in squeeze(char):
            letters.append(kept)
            where.append(index)
    at = "".join(letters).find(wanted)
    if at < 0 or not wanted:
        return "QUOTE NOT ON PAGE"
    start, end = where[at], where[at + len(wanted) - 1] + 1
    return f"{text[max(0, start - around):start]}[[{text[start:end]}]]{text[end:end + around]}"


def cmd_sheet(args) -> None:
    """Everything a reviewer needs for one draft, in one read."""
    draft, problems = examine(args.slug)
    if not draft:
        print(f"{args.slug}: no draft")
        return
    rows = []
    if draft.get("bio") or draft.get("bio_changes"):
        rows.append(("bio", draft.get("bio") or draft["bio_changes"]))
    for section, records in draft.get("sections", {}).items():
        rows += [(f"{section}/{r.get('id')}", r) for r in records]
    if draft.get("campaign"):
        rows.append(("campaign", {k: v for k, v in draft["campaign"].items() if k != "proposals"}))
        rows += [(f"campaign/{r.get('id')}", r) for r in draft["campaign"].get("proposals", [])]
    if problems.get("format"):
        print("FORMAT ERRORS:", *problems["format"], sep="\n  ")
    for key, record in rows:
        delicate = key == "bio" or key == "campaign" or key.split("/")[0] in ("promises", "polemics", "justice")
        print(f"\n## {key}" + ("  FAILS CHECK: " + "; ".join(problems[key]) if key in problems else ""))
        shown = {k: v for k, v in record.items() if v not in (None, "", []) and k not in ("id", "source_url", "review")}
        print(json.dumps(shown, ensure_ascii=False))
        for item in draft.get("evidence", {}).get(key, []):
            print(f"  <{item.get('url')}>\n  {context(item.get('url', ''), item.get('quote', ''), 260 if delicate else 90)}")


def cmd_check(args) -> int:
    bad = 0
    for slug in args.slugs:
        draft, problems = examine(slug)
        count = sum(map(len, draft.get("sections", {}).values()))
        print(f"{slug}: {count} records, {len(problems)} with problems")
        for key, found in problems.items():
            bad += 1
            for line in found:
                print(f"  {key}: {line}")
    return 1 if bad else 0


def section_file(slug: str, section: str) -> Path:
    """Return the file the site reads for a section.

    build_d1.py imports the files under the full address last, and they replace
    the whole section, so records added to the short-prefix file would not show.
    """
    full = DATA / f"{SITE_SLUGS.get(slug, slug)}_{section}.json"
    return full if full.exists() else DATA / f"{slug}_{section}.json"


def cmd_install(args) -> int:
    total = 0
    for slug in args.slugs:
        draft, problems = examine(slug)
        verdicts = (load(DESK / f"{slug}.review.json") or {}).get("verdicts", {})
        if "draft" in problems or "format" in problems:
            print(f"{slug}: NOT installed: {problems.get('draft') or problems['format']}")
            continue
        passed = lambda key: key not in problems and verdicts.get(key, {}).get("ok") is True  # noqa: E731
        new = draft["mode"] == "new"
        if new and not passed("bio"):
            print(f"{slug}: NOT installed: bio not passed: {problems.get('bio') or verdicts.get('bio')}")
            continue
        added, held = {}, []
        for section, records in draft.get("sections", {}).items():
            for record in records:
                key = f"{section}/{record['id']}"
                if passed(key):
                    added.setdefault(section, []).append(record)
                else:
                    held.append(key)
        count = sum(map(len, added.values()))
        if new and not added.get("work_history"):
            print(f"{slug}: NOT installed: no career record passed")
            continue
        print(f"{slug}: {count} records" + (f", left out: {', '.join(held)}" if held else ""))
        total += count
        if args.dry_run:
            continue
        if new:
            save(DATA / f"{slug}_bio.json", draft["bio"], 2)
        elif draft.get("bio_changes") and passed("bio"):
            save(DATA / f"{slug}_bio.json", {**load(DATA / f"{slug}_bio.json"), **draft["bio_changes"]}, 2)
        for section in (CORE_SECTIONS if new else set()) | set(added):
            path = section_file(slug, section)
            save(path, load(path, []) + added.get(section, []), 2)
        campaign = draft.get("campaign")
        if campaign and passed("campaign"):
            election = load(ELECTION, {"candidates": {}})
            proposals = [p for p in campaign.get("proposals", []) if passed(f"campaign/{p['id']}")]
            bio = load(DATA / f"{slug}_bio.json")
            election["candidates"][SITE_SLUGS.get(slug, slug)] = {**campaign, "name": bio["name"], "proposals": proposals}
            others = election.get("others", {})
            others["names"] = [o for o in others.get("names", []) if o["name"] != bio["name"]]
            save(ELECTION, election, 2)
            print(f"  campaign: {len(proposals)}/{len(campaign.get('proposals', []))} proposals")
    print(f"{total} records {'would be ' if args.dry_run else ''}installed")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    fetch = commands.add_parser("fetch")
    fetch.add_argument("url")
    fetch.add_argument("--find")
    fetch.add_argument("--links", nargs="?", const="", metavar="A|B", help="list links whose text or address contains A or B")
    fetch.add_argument("--offset", type=int, default=0)
    fetch.add_argument("--max", type=int, default=5000)
    sheet = commands.add_parser("sheet")
    sheet.add_argument("slug")
    for name in ("check", "install"):
        command = commands.add_parser(name)
        command.add_argument("slugs", nargs="+")
        if name == "install":
            command.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    return {"fetch": cmd_fetch, "sheet": cmd_sheet, "check": cmd_check, "install": cmd_install}[args.command](args) or 0


if __name__ == "__main__":
    sys.exit(main())
