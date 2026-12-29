#!/usr/bin/env python3
"""Portraits for profiles that have none, straight from the Commons API.

The no-Cloudflare counterpart of ``harvest.py portrait``, with the same license
rules. It needs ``scripts/enrich_wikidata.py collect`` first: the person is the
Wikidata item whose birth date equals the profile's, and the photo is that
item's image. The file must carry the person's surname, or be tagged on Commons
as depicting that item, and must not announce other people.

    python scripts/portraits_commons.py [--dry-run] [slug ...]
"""

from __future__ import annotations

import argparse
import datetime
import html
import json
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parents[1])]
from enrich_wikidata import AGENT, DATA, WORK, api, load, save, value  # noqa: E402
from harvest import (  # noqa: E402
    FREE_LICENSES, IMAGE_MAGIC, NOT_ALONE, NOT_PHOTO, PORTRAIT_DIR, PORTRAIT_WIDTH, _fold,
)

COMMONS = "https://commons.wikimedia.org/w/api.php"


def get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": AGENT})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                data = response.read()
            time.sleep(1.5)
            return data
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 503):
                raise
            time.sleep(min(int(exc.headers.get("Retry-After") or 20 * (attempt + 1)), 120))
    raise RuntimeError(f"still refused: {url}")


def commons(**params) -> dict:
    return json.loads(get(f"{COMMONS}?{urllib.parse.urlencode({**params, 'format': 'json', 'formatversion': '2'})}"))


def license_of(meta: dict) -> tuple[str, str | None] | None:
    """Same accepted licenses as harvest.py's _commons_credit."""
    name = meta.get("LicenseShortName", {}).get("value", "")
    url = meta.get("LicenseUrl", {}).get("value", "")
    if meta.get("NonFree", {}).get("value"):
        return None
    match = FREE_LICENSES.search(url.replace("/deed.en", "") + ("" if url.endswith("/") else "/"))
    if match:
        kind, version, public = match.groups()
        if public:
            zero = public == "zero"
            return ("CC0 1.0" if zero else "Public domain"), f"https://creativecommons.org/publicdomain/{public}/1.0/"
        return f"CC {kind.upper()} {version}", f"https://creativecommons.org/licenses/{kind}/{version}/"
    if name == "Public domain":
        return "Public domain", None
    if name == "Attribution":
        return "Attribution", None
    return None


def author_of(meta: dict) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", " ", meta.get("Artist", {}).get("value", "")))
    text = re.sub(r"\s+", " ", text).strip(" .,;")
    half = len(text) // 2
    if len(text) % 2 and text[half] == " " and text[:half] == text[half + 1:]:
        text = text[:half]
    return "" if re.fullmatch(r"unknown( author)?( unknown author)?", text, re.I) else text[:200]


def portrait(slug: str, qid: str, file_name: str, dry_run: bool) -> str:
    path = DATA / f"{slug}_bio.json"
    bio = load(path)
    if NOT_PHOTO.search(file_name) or NOT_ALONE.search(file_name):
        return f"SKIP may show something or someone else: {file_name}"
    page = commons(action="query", titles=f"File:{file_name}", prop="imageinfo",
                   iiprop="url|extmetadata|mime|size", iiurlwidth=PORTRAIT_WIDTH)["query"]["pages"][0]
    if not page.get("imageinfo"):
        return f"SKIP not on Commons: {file_name}"
    info = page["imageinfo"][0]
    surnames = [s for s in (_fold(w) for w in bio["name"].split()[1:]) if len(s) >= 3]
    if not any(s in _fold(file_name) for s in surnames):
        media = commons(action="wbgetentities", ids=f"M{page['pageid']}")["entities"].get(f"M{page['pageid']}", {})
        claims = media.get("statements") or {}
        depicted = {(value(c["mainsnak"]) or {}).get("id") for c in claims.get("P180", [])} if claims else set()
        if depicted != {qid}:
            return f"SKIP neither named nor tagged as this person alone: {file_name}"
    meta = info["extmetadata"]
    credit, author = license_of(meta), author_of(meta)
    if not credit:
        return f"SKIP license {meta.get('LicenseShortName', {}).get('value')!r}: {file_name}"
    if not author:
        return f"SKIP no author: {file_name}"
    if dry_run:
        return f"ok   {file_name} | {author} | {credit[0]}"
    small = info["width"] <= PORTRAIT_WIDTH
    data = get((info["url"] if small else info["thumburl"]).split("?")[0])
    ext = next((e for magic, e in IMAGE_MAGIC.items() if data.startswith(magic)), None)
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = "webp"
    if not ext:
        return f"SKIP not a JPEG, PNG or WebP: {file_name}"
    (PORTRAIT_DIR / f"{slug}.{ext}").write_bytes(data)
    bio["portrait"] = {
        "file": f"{slug}.{ext}",
        "source_url": f"https://commons.wikimedia.org/wiki/File:{urllib.parse.quote(file_name.replace(' ', '_'))}",
        "author": author, "license": credit[0], "license_url": credit[1],
        "retrieved": datetime.date.today().isoformat(),
    }
    save(path, bio, indent=2)
    return f"ok   {file_name} | {author} | {credit[0]} | {len(data) // 1024} KB"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("slugs", nargs="*")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    items = load(WORK / "items.json")
    todo = {s: i["qid"] for s, i in items.items()
            if (not args.slugs or s in args.slugs) and "portrait" not in load(DATA / f"{s}_bio.json")}
    images, qids = {}, sorted(set(todo.values()))
    for start in range(0, len(qids), 50):
        found = api(action="wbgetentities", ids="|".join(qids[start:start + 50]), props="claims")
        for qid, item in found["entities"].items():
            claims = [c for c in item["claims"].get("P18", []) if c["rank"] != "deprecated" and value(c["mainsnak"])]
            claims.sort(key=lambda c: c["rank"] != "preferred")
            if claims:
                images[qid] = value(claims[0]["mainsnak"])
    print(f"{len(todo)} profiles without a portrait, {sum(q in images for q in todo.values())} with an image on Wikidata")
    for slug, qid in sorted(todo.items()):
        if qid in images:
            try:
                print(f"{slug}: {portrait(slug, qid, images[qid], args.dry_run)}", flush=True)
            except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
                print(f"{slug}: SKIP network: {exc}", flush=True)


if __name__ == "__main__":
    main()
