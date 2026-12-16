"""Build an offline research view from the recovered French Assembly snapshot."""
import collections
import difflib
import hashlib
import html
import json
from pathlib import Path
import unicodedata
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".research-local"
BASE = LOCAL / "data/research/france"
POSITION = {"pours": "For", "contres": "Against", "abstentions": "Abstained",
            "nonVotants": "Non-voter", "nonVotantsVolontaires": "Did not participate",
            None: "No individual record"}
escape = html.escape


def read(name):
    return json.loads((BASE / f"batch-100-{name}.json").read_text())


def walk(value):
    if isinstance(value, dict):
        if "acteurRef" in value:
            yield value
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def require(result, message):
    if not result:
        raise ValueError(message)


def norm(name):
    return "".join(c for c in unicodedata.normalize("NFKD", name.casefold()) if c.isalnum())


def link(url, label):
    require(url.startswith("https://"), "Expected HTTPS source")
    return f'<a href="{escape(url)}" target="_blank" rel="noopener noreferrer">{escape(label)}</a>'


def ballots(people, archive):
    old = read("selected-policy-votes")
    expected = {(r["assembly_id"], r["ballot_id"]): r for r in old["votes"]}
    require(not old["issues"] and len(expected) == 1000, "Invalid original vote ledger")
    rows = collections.defaultdict(list)
    numbers = sorted([b["number"] for b in old["ballots"]] + [6319])
    for n in numbers:
        uid = f"VTANR5L17V{n}"
        vote = json.loads(archive.read(f"json/{uid}.json"))["scrutin"]
        require(vote["uid"] == uid, "Unexpected ballot")
        by_actor = {}
        for group in vote["ventilationVotes"]["organe"]["groupes"]["groupe"]:
            for key, block in (group["vote"].get("decompteNominatif") or {}).items():
                for voter in walk(block):
                    actor = voter["acteurRef"]
                    require(actor not in by_actor, "Duplicate actor on roll call")
                    by_actor[actor] = (key, voter.get("parDelegation"))
        corrections = {v["acteurRef"]: key for key, block in vote["miseAuPoint"].items()
                       for v in walk(block)}
        for actor in people:
            pos, delegated = by_actor.get(actor, (None, None))
            if n != 6319:
                prior = expected[actor, uid]
                require((pos, delegated, actor in corrections) == (
                    prior["recorded_position"], prior["delegated"], prior["person_in_correction_block"]
                ), f"Vote mismatch for {actor} on {n}")
            rows[actor].append(dict(number=n, date=vote["dateScrutin"], title=vote["titre"],
                                    position=pos, delegated=delegated, clarification=corrections.get(actor)))
    return rows


def timeline(row):
    campaign, action = row["campaign_source"], row["followup_action"]
    limits = campaign.get("attribution_limit", "")
    sources = [link(url, "Outcome source") for key, url in action.items()
               if key.endswith("_url") and key != "source_url" and isinstance(url, str) and url.startswith("https://")]
    events = [(action["date"], action["description"], action["source_url"], action["caveat"])]
    for extra in row.get("additional_evidence") or []:
        events.append((extra["date"] or "Undated", extra["description"], extra["url"],
                       extra.get("scope") or extra.get("source_limit") or ""))
    steps = "".join(f'<li>{link(url, date)} · {escape(desc)} <small>{escape(limit)}</small></li>'
                    for date, desc, url, limit in sorted(events))
    return f'''<article><h3>{escape(row["commitment_summary"])}</h3>
    {link(campaign["url"], campaign["document_date"] + " · Campaign document")} · {escape(campaign["locator"])}
    <small>{escape(limits)}</small><ol>{steps}</ol>
    <p>{escape(row["outcome_short"])}</p>{" · ".join(sources)}</article>'''


def main():
    for index in ("archive-sha256", "sources-sha256"):
        for name, digest in json.loads((LOCAL / f"{index}.json").read_text()).items():
            path = (LOCAL / name).resolve()
            require(path.is_relative_to(LOCAL) and hashlib.sha256(path.read_bytes()).hexdigest() == digest,
                    f"Changed archive file {name}")
    people = {r["assembly_id"]: r for r in read("assembly-20261104")["records"]}
    require(len(people) == 100, "Unexpected cohort")
    ids = {r["assembly_id"] for r in read("2024-candidate-identity-audit")["records"]
           if r["identity_status"] == "supported"}
    require(ids == set(people), "Candidate identity mismatch")
    manifest = json.loads((BASE / "downloads.json").read_text())
    for k in ("an-actors-history", "an-votes-17"):
        src = manifest[k]
        require(hashlib.sha256((LOCAL / src["path"]).read_bytes()).hexdigest()
                == read("assembly-20261104")["sources"][k]["sha256"], "Assembly archive changed")
    with zipfile.ZipFile(LOCAL / manifest["an-actors-history"]["path"]) as actors:
        for actor, p in people.items():
            a = json.loads(actors.read(p["actor_source_member"]))["acteur"]
            civil = a["etatCivil"]
            require(a["uid"]["#text"] == actor and civil["infoNaissance"]["dateNais"] == p["birth_date"]
                    and " ".join(civil["ident"][k] for k in ("prenom", "nom")) == p["name"], "Actor mismatch")
    with zipfile.ZipFile(LOCAL / manifest["an-votes-17"]["path"]) as archive:
        votes = ballots(people, archive)
    current = []
    for path in sorted((ROOT / "data").glob("*_bio.json")):
        bio = json.loads(path.read_text())
        current.append(bio[0] if isinstance(bio, list) else bio)
    flags = []
    for p in people.values():
        for b in current:
            if (b.get("birth_date") == p["birth_date"] or
                    difflib.SequenceMatcher(None, norm(p["name"]), norm(b["name"])).ratio() >= .78):
                flags.append([p["name"], b["name"]])
    campaigns, disclosures = collections.defaultdict(list), collections.defaultdict(list)
    for row in read("reviewed-campaign-commitments")["records"]:
        require(people[row["assembly_id"]]["name"] == row["name"], "Campaign identity mismatch")
        campaigns[row["assembly_id"]].append(row)
    for d in read("hatvp-primary-extracted")["records"]:
        require(d["birth_date_matches_assembly"] and d["assembly_id"] in people, "Disclosure mismatch")
        disclosures[d["assembly_id"]].append(d)
    require(set(campaigns) == set(people) and min(map(len, campaigns.values())) >= 2, "Campaign coverage changed")
    summary = dict(people=len(people), statements=sum(map(len, campaigns.values())),
                   disclosed_in_archive=len(disclosures), profiles_compared=len(current),
                   possible_matches_for_review=flags, pairs=sum(map(len, votes.values())),
                   missing=sum(v["position"] is None for rows in votes.values() for v in rows),
                   clarifications=sum(bool(v["clarification"]) for rows in votes.values() for v in rows),
                   ballot6319=collections.Counter(POSITION[v["position"]] for rows in votes.values()
                                                  for v in rows if v["number"] == 6319))
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    page = ['''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>France · Assembly research | kept.vote</title><style>
body{font:16px/1.55 system-ui;color:#17293d;max-width:960px;margin:auto;padding:3vw;background:#f6f8fc}
h1{font-size:clamp(28px,4vw,46px);letter-spacing:-.04em;margin:0}h2{font-size:17px}a{color:#1254aa}
header{border-top:5px solid #1254aa;padding:22px 0}small{display:block;color:#546476;font-size:14px}
summary{padding:14px 0;font-weight:650;cursor:pointer}details{background:white;border:1px solid #d5deeb;border-radius:9px;padding:0 18px;margin:8px 0}
article{background:#f4f8ff;padding:1px 18px 15px;border-radius:6px;margin:12px auto}li{margin:9px 0}
input{font:inherit;padding:12px;width:100%;box-sizing:border-box;border:1px solid #92a5bd;border-radius:7px}
nav{position:sticky;top:0;background:#f6f8fc;padding:10px 0}strong{color:#844000}td{vertical-align:top;padding:9px;border-top:1px solid #e2e8f0}
table{border-collapse:collapse}td:first-child{min-width:80px}td:nth-child(2){min-width:90px}
</style><header><b>kept.vote / RESEARCH · FRANCE</b><h1>Campaign statements and Assembly votes</h1>
<p>100 deputies · 218 statements · 11 selected roll calls · 95 people with archived declarations</p>
<small>Assembly snapshot of 22 October 2026. Selected from ballot 2257, so this group is not representative.
Research notes from November, with ballot 6319 added on 16 December. Shared platforms may have multiple authors.
Votes concern specific texts. They do not prove implementation or individual responsibility.
Missing records establish neither absence nor failure to file. No scores or current office claims.</small></header>
<nav><input type="search" aria-label="Search deputies or topics" placeholder="Search deputies or campaign topics" id="q">
<small id="count" aria-live="polite">100 deputies</small></nav><main>''']
    for actor, p in sorted(people.items(), key=lambda item: norm(item[1]["name"])):
        items = campaigns[actor]
        docs = disclosures.get(actor, [])
        page.append(f'<details id="{actor}"><summary>{escape(p["name"])} · {len(items)} statements</summary>')
        page.append(link(f"https://www.assemblee-nationale.fr/dyn/deputes/{actor}", "Assembly record"))
        for mandate in p["assembly_mandates"]:
            if mandate["legislature"] == "17":
                end = mandate["end_date"] or "open in the October 2026 snapshot"
                page.append(f'<p>17th legislature · {escape(mandate["start_date"])} to {escape(end)}</p>')
        page.append('<h2>Declarations of interests</h2>')
        page.append(" · ".join(link(d["primary_url"], str(d["filing_date_source"]) + " · HATVP")
                               for d in docs) or "No original recovered in this archive.")
        page.append('<small>Self-reported versions may overlap. No financial totals inferred.</small>')
        page.extend(timeline(row) for row in items)
        page.append('<h2>Selected roll calls</h2><div style="overflow:auto"><table><tr><th>Ballot</th><th>Recorded</th><th>Text</th></tr>')
        for v in votes[actor]:
            n = v["number"]
            url = f"https://www.assemblee-nationale.fr/dyn/17/scrutins/{n}"
            note = " · delegated" if v["delegated"] == "true" else ""
            if v["clarification"]:
                note += f'<br><strong>Later stated intention · {POSITION[v["clarification"]]}</strong>'
            page.append(f'<tr><td>{link(url, str(n))}<small>{v["date"]}</small></td><td>{POSITION[v["position"]]}{note}</td><td lang="fr">{escape(v["title"])}</td></tr>')
        page.append('''</table></div><p>Ballot 6319 concerned the joint committee text.
        The Constitutional Council upheld only part of the text before promulgation on 25 June.
        <a href="https://www.senat.fr/dossier-legislatif/pjl25-024.html">Legislative history</a></p></details>''')
    page.append('''</main><script>
const norm=s=>s.toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g,"");
const rows=[...document.querySelectorAll("details")].map(d=>[d,norm(d.textContent)]);
document.querySelector("#q").oninput=e=>{let n=0;for(const [d,t] of rows){
d.hidden=!t.includes(norm(e.target.value.trim()));if(!d.hidden)n++}
document.querySelector("#count").textContent=n+" / 100"};
</script></html>''')
    (LOCAL / "france.html").write_text("\n".join(page), encoding="utf-8")
    (LOCAL / "france-audit.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2)+"\n")


if __name__ == "__main__":
    main()
