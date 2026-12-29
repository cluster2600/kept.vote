#!/usr/bin/env python3
"""Add sourced career, election, honour and education records from Wikidata.

Runs entirely on this machine: no Cloudflare service and no language model.
Wikidata is only the index. A record is written when all of this holds:

* the item is a human whose exact birth date equals the profile's;
* the statement cites a page outside Wikipedia, Wikidata and Commons;
* that page answers now, names the person, and contains the year recorded;
* no existing record already covers the same office, election or award.

The cited page, never Wikidata, becomes ``source_url``. Existing records are
never changed. Profiles written in another language than English are skipped.

    python scripts/enrich_wikidata.py collect   # items and labels
    python scripts/enrich_wikidata.py check     # fetch the cited pages
    python scripts/enrich_wikidata.py write     # add records to data/ (--dry-run)

Working files stay in .research-local/wikidata/ (ignored by git).
"""

from __future__ import annotations

import argparse
import collections
from concurrent.futures import ThreadPoolExecutor
import html
import io
import json
from pathlib import Path
import re
import ssl
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

try:  # Mozilla's roots: the Windows store lacks some that government sites use
    import certifi
    TLS = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    TLS = ssl.create_default_context()

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
WORK = ROOT / ".research-local" / "wikidata"
API = "https://www.wikidata.org/w/api.php"
AGENT = "PublicRecordResearch/1.0"
WIKI = re.compile(r"(^|\.)(wikipedia|wikidata|wikimedia|wikiwand|dbpedia)\.org$")
PROPS = ("P39", "P69", "P166", "P3602")
MAX_BYTES = 12_000_000


def load(path: Path, default=None):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def save(path: Path, value, indent: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + "\n", encoding="utf-8", newline="\n")


def fold(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.casefold())
    text = "".join(c for c in text if not unicodedata.combining(c))
    for a, b in (("ł", "l"), ("ø", "o"), ("đ", "d"), ("ß", "ss"), ("æ", "ae"), ("ı", "i"), ("’", "'")):
        text = text.replace(a, b)
    return text


# ---- Wikidata ---------------------------------------------------------------
def api(**params) -> dict:
    query = urllib.parse.urlencode({**params, "format": "json", "maxlag": "5"})
    request = urllib.request.Request(f"{API}?{query}", headers={"User-Agent": AGENT})
    for attempt in range(7):
        wait = 10 * (attempt + 1)
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                data = json.load(response)
            if data.get("error", {}).get("code") != "maxlag":
                time.sleep(1.2)
                return data
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504):
                raise
            wait = int(exc.headers.get("Retry-After") or wait)
        except (urllib.error.URLError, TimeoutError):
            pass
        time.sleep(min(wait, 120))
    raise RuntimeError("Wikidata keeps refusing requests; try again later")


def value(snak: dict):
    return snak.get("datavalue", {}).get("value")


def birth_dates(item: dict) -> set[str]:
    values = (value(c["mainsnak"]) for c in item["claims"].get("P569", []) if c["rank"] != "deprecated")
    return {v["time"][1:11] for v in values if v and v["precision"] >= 11}


def is_human(item: dict) -> bool:
    return any((value(c["mainsnak"]) or {}).get("id") == "Q5" for c in item["claims"].get("P31", []))


def external_refs(claim: dict) -> list[str]:
    urls = []
    for reference in claim.get("references", []):
        for snak in reference["snaks"].get("P854", []):
            url = value(snak)
            if url and url.startswith(("http://", "https://")):
                if not WIKI.search(urllib.parse.urlsplit(url).hostname or "") and url not in urls:
                    urls.append(url)
    return urls


def usable(item: dict):
    for prop in PROPS:
        for claim in item["claims"].get(prop, []):
            if claim["rank"] != "deprecated" and value(claim["mainsnak"]) and external_refs(claim):
                yield prop, claim


def profiles() -> dict[str, dict]:
    return {p.name[:-9]: load(p) for p in sorted(DATA.glob("*_bio.json"))}


def slim(item: dict) -> dict:
    keep = {k: v for k, v in item["claims"].items() if k in (*PROPS, "P31", "P569")}
    names = {v["value"] for v in item.get("labels", {}).values()}
    names |= {a["value"] for group in item.get("aliases", {}).values() for a in group}
    return {"claims": keep, "names": sorted(names)}


def cmd_collect(_args) -> None:
    people = profiles()
    linked = collections.defaultdict(lambda: collections.defaultdict(set))
    for slug in people:
        for path in DATA.glob(f"{slug}_*.json"):
            text = path.read_text(encoding="utf-8")
            for lang, title in re.findall(r"https://([a-z]{2,3})\.wikipedia\.org/wiki/([^\"\s#?]+)", text):
                linked[f"{lang}wiki"][urllib.parse.unquote(title).replace("_", " ")].add(slug)
    items: dict[str, dict] = {}
    props = "claims|labels|aliases|sitelinks"

    def accept(slug: str, qid: str, item: dict) -> None:
        if is_human(item) and people[slug].get("birth_date") in birth_dates(item):
            items.setdefault(slug, {"qid": qid, **slim(item)})

    for site, titles in linked.items():
        names = sorted(titles)
        for start in range(0, len(names), 40):
            found = api(action="wbgetentities", sites=site, titles="|".join(names[start:start + 40]), props=props)
            for qid, item in found.get("entities", {}).items():
                if "missing" not in item:
                    for slug in titles.get(item.get("sitelinks", {}).get(site, {}).get("title"), ()):
                        accept(slug, qid, item)
    for slug in sorted(set(people) - set(items)):
        name = re.sub(r"\s*\(.*?\)", "", people[slug]["name"])
        found = api(action="wbsearchentities", search=name, language="en", limit=10).get("search", [])
        if found:
            ids = "|".join(f["id"] for f in found)
            for qid, item in api(action="wbgetentities", ids=ids, props=props)["entities"].items():
                accept(slug, qid, item)
    # Labels, dates and types of everything the usable statements point to.
    wanted = set()
    for item in items.values():
        for _prop, claim in usable(item):
            wanted.add(value(claim["mainsnak"])["id"])
            for snaks in claim.get("qualifiers", {}).values():
                wanted |= {value(s)["id"] for s in snaks if isinstance(value(s), dict) and "id" in value(s)}
    refs, ids = {}, sorted(wanted)
    for start in range(0, len(ids), 50):
        found = api(action="wbgetentities", ids="|".join(ids[start:start + 50]), props="labels|claims", languages="en|mul")
        for qid, item in found["entities"].items():
            labels = item.get("labels", {})
            dates = [value(c["mainsnak"]) for c in item.get("claims", {}).get("P585", [])]
            refs[qid] = {
                "label": (labels.get("en") or labels.get("mul") or {}).get("value"),
                "date": next((iso(d) for d in dates if d), None),
            }
    save(WORK / "items.json", items)
    save(WORK / "refs.json", refs)
    print(f"{len(items)}/{len(people)} profiles matched, {len(refs)} related items")
    print("unmatched:", ", ".join(sorted(set(people) - set(items))))


def iso(time_value: dict | None) -> str | None:
    if not time_value or time_value["precision"] < 9:
        return None
    return time_value["time"][1:{9: 5, 10: 8}.get(time_value["precision"], 11)]


# ---- Cited pages ------------------------------------------------------------
def page_text(raw: bytes, content_type: str) -> str:
    if raw[:5] == b"%PDF-":
        from pypdf import PdfReader
        return " ".join((p.extract_text() or "") for p in PdfReader(io.BytesIO(raw)).pages[:80])
    charset = re.search(r"charset=[\"']?([\w-]+)", content_type) or re.search(
        r"charset=[\"']?([\w-]+)", raw[:3000].decode("ascii", "ignore"))
    try:
        text = raw.decode(charset[1] if charset else "utf-8", "replace")
    except LookupError:
        text = raw.decode("utf-8", "replace")
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text)
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", text)).split())


def fetch_host(urls: list[str]) -> dict[str, dict]:
    """Fetch one host's pages in turn, politely; honours robots.txt."""
    out, robots, failures = {}, {}, 0
    for url in urls:
        parts = urllib.parse.urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in robots:
            rules = urllib.robotparser.RobotFileParser()
            try:
                request = urllib.request.Request(f"{origin}/robots.txt", headers={"User-Agent": AGENT})
                with urllib.request.urlopen(request, timeout=20, context=TLS) as response:
                    rules.parse(response.read(500_000).decode("utf-8", "replace").splitlines())
            except urllib.error.HTTPError as exc:
                rules.parse(["User-agent: *", "Disallow: /"] if exc.code in (401, 403, 429) or exc.code >= 500 else [])
            except Exception:
                rules.parse([])
            robots[origin] = rules
        if not robots[origin].can_fetch(AGENT, url):
            out[url] = {"status": "robots"}
            continue
        if failures >= 4:
            out[url] = {"status": "host down"}
            continue
        try:
            safe = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
            request = urllib.request.Request(safe, headers={"User-Agent": AGENT, "Accept": "text/html,application/pdf,*/*"})
            with urllib.request.urlopen(request, timeout=40, context=TLS) as response:
                raw = response.read(MAX_BYTES)
                out[url] = {"status": response.status, "final": response.url,
                            "text": fold(page_text(raw, response.headers.get("Content-Type", "")))}
            failures = 0
        except urllib.error.HTTPError as exc:
            out[url] = {"status": exc.code}
        except Exception as exc:  # timeouts, TLS and parser failures: not a usable source
            out[url] = {"status": type(exc).__name__}
            failures += 1
        time.sleep(max(1.5, min(float(robots[origin].crawl_delay(AGENT) or 0), 15)))
    return out


def cmd_check(args) -> None:
    items = load(WORK / "items.json")
    pages = load(WORK / "pages.json", {})
    if args.retry:  # temporary failures only: robots.txt refusals and 403/404 stand
        pages = {u: p for u, p in pages.items() if p["status"] in ("robots", 200, 401, 403, 404, 410)}
    hosts = collections.defaultdict(list)
    for item in items.values():
        for _prop, claim in usable(item):
            for url in external_refs(claim):
                host = urllib.parse.urlsplit(url).netloc
                if url not in pages and url not in hosts[host]:
                    hosts[host].append(url)
    todo = sorted(hosts.values(), key=len, reverse=True)
    print(f"{sum(map(len, todo))} pages on {len(todo)} hosts", flush=True)
    with ThreadPoolExecutor(24) as pool:
        for done, result in enumerate(pool.map(fetch_host, todo), 1):
            pages.update(result)
            if done % 25 == 0:
                save(WORK / "pages.json", pages)
    save(WORK / "pages.json", pages)
    print(collections.Counter(str(p["status"]) for p in pages.values()).most_common())


# ---- Records ----------------------------------------------------------------
LEGISLATURE = re.compile(
    r"\b(mp|mep|senator|legislat\w*|parliament\w*|saeima|riigikogu|seimas|sabor|knesset|bundestag|"
    r"national assembly|chamber of deputies|house of representatives|dail|teachta dala|folketing|riksdag|"
    r"storting|national council|council of states|cortes|congress of deputies)\b", re.I)
# Satirical "anti-awards", rankings and finisher medals are not honours.
NOT_HONOURS = {"Prix de la Carpette anglaise", "Boulder Prize", "Time 100", "Elfstedentocht Cross"}
STOP = {"the", "of", "and", "for", "in", "de", "la", "member", "minister", "order", "grand", "cross", "knight", "class"}


def words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]{3,}", fold(text)) if w not in STOP}


def year(date) -> int | None:
    found = re.match(r"\d{4}", str(date or ""))
    return int(found[0]) if found else None


class Checker:
    def __init__(self, item: dict, name: str, pages: dict) -> None:
        self.pages = pages
        plain = [re.sub(r"\s*\(.*?\)", "", n) for n in (name, *item["names"])]
        self.names = {fold(n) for n in plain if len(n.split()) > 1}
        self.names |= {" ".join(reversed(n.split())) for n in self.names if len(n.split()) == 2}

    def names_person(self, text: str) -> bool:
        for name in self.names:
            if name in text:
                return True
            parts = name.split()
            # "Surname, Firstname" and middle names: both ends close together.
            first, last = re.escape(parts[0]), re.escape(parts[-1])
            if re.search(rf"\b{last}\b.{{0,40}}\b{first}\b|\b{first}\b.{{0,40}}\b{last}\b", text):
                return True
        return False

    def sources(self, claim: dict, *years) -> list[str]:
        good = []
        for url in external_refs(claim):
            page = self.pages.get(url, {})
            text = page.get("text") or ""
            if page.get("status") != 200 or not self.names_person(text):
                continue
            if all(str(y) in text for y in years if y):
                good.append(url)
        return good


def qualifier(claim: dict, prop: str):
    snaks = claim.get("qualifiers", {}).get(prop, [])
    return next((value(s) for s in snaks if value(s)), None)


def related(claim: dict, prop: str, refs: dict) -> str | None:
    found = qualifier(claim, prop)
    return refs.get(found["id"], {}).get("label") if isinstance(found, dict) and "id" in found else None


def constituency(claim: dict, refs: dict) -> str | None:
    return re.sub(r"^constituency for the Bundestag election\s+|\s+(constituency|electoral division)$", "",
                  related(claim, "P768", refs) or "", flags=re.I) or None


def capital(text: str) -> str:
    return text[:1].upper() + text[1:]


def position(claim, refs, check, existing):
    label = refs[value(claim["mainsnak"])["id"]]["label"]
    start, end = iso(qualifier(claim, "P580")), iso(qualifier(claim, "P582"))
    if not label or not start:
        return None
    legislature = bool(LEGISLATURE.search(fold(label)))
    for record in existing:
        text = f"{record.get('role', '')} {record.get('organization', '')} {record.get('title', '')}"
        since = year(record.get("start_date"))
        until = year(record.get("end_date")) or 9999
        if since is None:
            if words(text) & words(label):
                return None
            continue
        if legislature and LEGISLATURE.search(fold(text)) and since - 1 <= year(start) <= until:
            return None
        if not legislature and abs(since - year(start)) <= 1:
            return None
        if not legislature and since <= year(start) <= until and words(text) & words(label):
            return None
    sources = check.sources(claim, year(start))
    if not sources:
        return None
    if end and not check.sources(claim, year(start), year(end)):
        return None  # the page does not support the end date: leave it for a person
    if not end and year(start) < 2023:
        return None  # an old open-ended statement is more often stale than current
    body = related(claim, "P5054", refs) or related(claim, "P2937", refs)
    if not body and legislature:
        named = re.search(r"\b(?:Member|Deputy) of (?:the )?(.+)", label)
        body = named[1] if named else None
    if not body:
        return None  # Wikidata doesn't say which body: don't guess
    group, district = related(claim, "P4100", refs), constituency(claim, refs)
    details = [f"Parliamentary group: {group}." if group else "", f"Constituency: {district}." if district else ""]
    return {
        "role": capital(label),
        "organization": capital(body),
        "start_date": start,
        "end_date": end,
        **({"description": " ".join(d for d in details if d)} if any(details) else {}),
        "category": "legislature" if legislature else "government",
        "source_url": sources,
    }


def election_record(election_id, refs, sources, result, role, detail, existing):
    election = refs.get(election_id, {})
    date = election.get("date") or (re.search(r"\b(19|20)\d{2}\b", election.get("label") or "") or [None])[0]
    if not election.get("label") or not date or not sources:
        return None
    for record in existing:
        when = record.get("date") or record.get("election_date") or record.get("year") or record.get("election")
        if str(year(date)) in str(when):
            return None
    return {
        "election": capital(election["label"]), "date": date,
        **({"role_sought": role} if role else {}), "result": result,
        **({"detail": detail} if detail else {}), "source_url": sources,
    }


def elections(item, refs, check, existing):
    """Personal results: seats won ("elected in") and published vote counts."""
    seats = {}
    for claim in item["claims"].get("P39", []):
        where = qualifier(claim, "P2715")
        if claim["rank"] != "deprecated" and where and LEGISLATURE.search(fold(refs.get(value(claim["mainsnak"])["id"], {}).get("label") or "")):
            seats[where["id"]] = claim
    done = []
    for claim in item["claims"].get("P3602", []):
        election_id = (value(claim["mainsnak"]) or {}).get("id")
        votes = qualifier(claim, "P1111")
        if claim["rank"] == "deprecated" or not election_id or not votes:
            continue
        count = int(float(votes["amount"]))
        sources = []
        for url in check.sources(claim):
            compact = re.sub(r"(?<=\d)[\s.,'’](?=\d{3}\b)", "", check.pages[url]["text"])
            if re.search(rf"(?<!\d){count}(?!\d)", compact):
                sources.append(url)
        won = election_id in seats
        district = constituency(claim, refs)
        record = election_record(
            election_id, refs, sources, f"{'Elected; ' if won else ''}{count:,} votes received", None,
            f"Constituency: {district}." if district else None, [*existing, *done])
        if record:
            done.append(record)
    for election_id, claim in seats.items():
        label = refs[value(claim["mainsnak"])["id"]]["label"]
        when = refs.get(election_id, {}).get("date") or qualifier(claim, "P580") and iso(qualifier(claim, "P580"))
        district = constituency(claim, refs)
        record = election_record(
            election_id, refs, check.sources(claim, year(when)), "Elected", capital(label),
            f"Constituency: {district}." if district else None, [*existing, *done])
        if record:
            done.append(record)
    return done


def honour(claim, refs, check, existing):
    label = refs[value(claim["mainsnak"])["id"]]["label"]
    when = year(iso(qualifier(claim, "P585")))
    if not label or not when or label in NOT_HONOURS:
        return None
    for record in existing:
        name = f"{record.get('honor') or record.get('title') or ''} {record.get('detail') or ''}"
        known = year(record.get("year") or record.get("date"))
        if len(words(label) & words(name)) >= max(1, len(words(label)) - 1) or (known == when and words(label) & words(name)):
            return None
    sources = check.sources(claim, when)
    if not sources:
        return None
    by = related(claim, "P1027", refs)
    return {"honor": capital(label), **({"awarded_by": by} if by else {}), "year": when, "source_url": sources}


def school(claim, refs, check, existing):
    label = refs[value(claim["mainsnak"])["id"]]["label"]
    if not label:
        return None
    if any(words(label) <= words(json.dumps(r, ensure_ascii=False)) for r in existing):
        return None
    start, end = year(iso(qualifier(claim, "P580"))), year(iso(qualifier(claim, "P582")))
    sources = check.sources(claim, start, end)
    text = " ".join(check.pages[u]["text"] for u in sources)
    if not sources or len(words(label) & words(text)) < max(1, len(words(label)) - 1):
        return None  # the page must name the school too
    degree, subject = related(claim, "P512", refs), related(claim, "P812", refs)
    years = f"{start}–{end}" if start and end else (str(end) if end else None)
    return {"institution": label, **({"qualification": capital(degree)} if degree else {}),
            **({"field": capital(subject)} if subject else {}), **({"years": years} if years else {}),
            "source_url": sources}


def next_id(records: list[dict]) -> int:
    return max([int(r["id"]) for r in records if str(r.get("id", "")).isdigit()] or [0]) + 1


def cmd_write(args) -> None:
    items, refs, pages = (load(WORK / f"{n}.json") for n in ("items", "refs", "pages"))
    totals, touched = collections.Counter(), set()
    for slug, bio in profiles().items():
        if slug not in items or bio.get("content_lang") != "en":
            continue
        item, check = items[slug], Checker(items[slug], bio["name"], pages)
        fresh = collections.defaultdict(list)
        current = {s: load(DATA / f"{slug}_{s}.json", []) or []
                   for s in ("work_history", "education", "electoral_history", "honors")}
        for prop, claim in usable(item):
            section, build = {
                "P39": ("work_history", position),
                "P69": ("education", school), "P166": ("honors", honour), "P3602": (None, None),
            }[prop]
            if section and value(claim["mainsnak"])["id"] in refs:
                record = build(claim, refs, check, [*current[section], *fresh[section]])
                if record:
                    fresh[section].append(record)
        fresh["electoral_history"] = elections(item, refs, check, current["electoral_history"])
        for section, records in fresh.items():
            if not records:
                continue
            totals[section] += len(records)
            touched.add(slug)
            start = next_id(current[section])
            merged = current[section] + [{"id": start + n, **r} for n, r in enumerate(records)]
            if args.show:
                for record in records:
                    print(slug, section, json.dumps(record, ensure_ascii=False))
            if not args.dry_run:
                save(DATA / f"{slug}_{section}.json", merged, indent=2)
    print(f"{sum(totals.values())} records in {len(touched)} profiles: {dict(totals)}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(required=True)
    sub.add_parser("collect").set_defaults(func=cmd_collect)
    check = sub.add_parser("check")
    check.add_argument("--retry", action="store_true", help="try temporary failures again")
    check.set_defaults(func=cmd_check)
    write = sub.add_parser("write")
    write.add_argument("--dry-run", action="store_true")
    write.add_argument("--show", action="store_true", help="print every new record")
    write.set_defaults(func=cmd_write)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
