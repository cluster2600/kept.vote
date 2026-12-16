"""Audit the generated D1 site and produce a local, prioritised review queue."""
import collections
from html import escape
import json
from pathlib import Path
import sqlite3
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def require(ok, key):
    if not ok:
        raise ValueError(f"Review data mismatch for {key}")


def audit(db):
    def doc(path):
        rows = db.execute("SELECT body FROM docs WHERE path=? AND lang='src' AND "
                          "version=(SELECT value FROM meta WHERE key='version') ORDER BY seq", (path,))
        return json.loads("".join(row[0] for row in rows))

    people = doc("/api/politicians")
    stats = doc("/api/status")
    counts = collections.Counter()
    queue = []
    for person in people:
        slug = person["id"]
        items = doc(f"/api/politicians/{slug}/promises")
        active = [row for row in items if (row.get("review") or {}).get("kind") != "hold"]
        require(len(active) == person["promise_count"], slug)
        profile = dict(profile=slug, name=person["name"], country=person["country_code"])
        if not active:
            counts["profiles_without_promises"] += 1
            queue.append(dict(**profile, priority=2, reason="Check for attributable public commitments",
                              office=person.get("office"), sources=[]))
        for row in items:
            pid = row["id"]
            review = row.get("review") or {}
            kind = review.get("kind", "unknown")
            counts[kind] += 1
            date_made = row.get("date_made") or row.get("date_made_partial")
            require(date_made, f"{pid} missing date")
            if row.get("date_made_partial"):
                counts["partial_dates"] += 1
            verdict = row["verification"]
            require(doc(f"/api/promises/{pid}/verification") == verdict, pid)
            require(doc(f"/api/promises/{pid}").get("review") == row.get("review"), pid)
            if kind == "hold":
                require(verdict is None, pid)
                priority, reason = 0, "Establish original pledge before scoring"
            else:
                require(verdict, pid)
                expected = {"human": "approved", "automated": "pending", "unknown": "not_reviewed"}
                require(verdict["human_review_status"] == expected[kind], pid)
                require((verdict.get("verified_date") or "")[:10] == review.get("date", ""), pid)
                counts["verdicts"] += 1
                if verdict["status"] == "in_progress":
                    counts["in_progress"] += 1
                    priority, reason = 1, "Recheck implementation and deadline"
                    if len(set(verdict.get("source_urls") or [])) < 2:
                        counts["open_with_fewer_than_two_sources"] += 1
                        reason = "Find independent outcome evidence and check deadline"
                elif kind == "automated":
                    priority, reason = 1, "Verify automated assessment"
                elif kind == "unknown":
                    priority, reason = 3, "Separate pledge and outcome evidence"
                else:
                    continue
            queue.append(dict(**profile, priority=priority, reason=reason, title=row["title"],
                              review_kind=kind,
                              date_made=date_made, deadline=review.get("deadline"),
                              id=pid, status=(verdict or {}).get("status"),
                              sources=(verdict or {}).get("source_urls") or [row.get("source_url")]))
    counts["profiles"] = len(people)
    counts["countries"] = len({p["country_code"] for p in people if p.get("country_code")})
    counts["profiles_with_promises"] = len(people) - counts["profiles_without_promises"]
    require(stats["politicians"] == len(people) and stats["verifications"] == counts["verdicts"]
            and stats["promises"] == sum(p["promise_count"] for p in people), "site totals")
    return dict(summary=dict(counts), queue=sorted(queue, key=lambda r: (
        r["priority"], r.get("deadline") or "9999", r.get("date_made") or "", r["profile"])))


def render_queue(result):
    """A local HTML file. No connection to the production site or edit controls."""
    queue = result["queue"]
    reasons = collections.Counter(row["reason"] for row in queue)
    page = ['''<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Editorial review · kept.vote</title><style>
body{font:16px/1.5 system-ui;color:#17293d;max-width:940px;margin:auto;background:#f6f8fc;padding:3vw}
h1{border-top:5px solid #1254aa;padding-top:18px;letter-spacing:-.04em;margin:0}
nav{position:sticky;top:0;padding:12px 0;background:#f6f8fc;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
input,select{flex:auto;min-width:0;max-width:100%;padding:10px;font:inherit;border:1px solid #92a5bd;border-radius:7px}
article{background:white;border:1px solid #d5deeb;border-radius:9px;padding:16px;margin:8px 0;overflow-wrap:anywhere}
small{color:#546476}h2{margin:4px 0;font-size:18px}a{color:#1254aa;margin-right:14px}
</style><h1>kept.vote · Editorial review</h1>
Local snapshot. Open the cited records to check the evidence. Source counts alone cannot establish a verdict.
<nav><input type="search" id="q" aria-label="Search" placeholder="Person, country code, topic or source">
<select id="reason" aria-label="Reason for review"><option value="">All reasons</option>''']
    for reason, count in reasons.items():
        page.append(f'<option value="{escape(reason)}">{escape(reason)} ({count})</option>')
    page.append(f'</select><output>{len(queue)} items</output></nav><main>')
    for row in queue:
        reason = escape(row["reason"])
        info = [row["name"], row["country"], row.get("date_made"), row.get("status"),
                row.get("review_kind"), row.get("office")]
        if row.get("deadline"):
            info.append("Due " + row["deadline"])
        label = " · ".join(escape(s.replace("_", " ")) for s in info if s)
        title = escape(row.get("title") or row["name"])
        key = escape(row.get("id") or row["profile"])
        page.append(f'<article data-reason="{reason}"><small>{label}</small><h2>{title}</h2>'
                    f'{reason}<br><small>{key}</small><br>')
        for url in dict.fromkeys(row["sources"]):
            if not url:
                continue
            parsed = urlsplit(url)
            if parsed.scheme in ("http", "https") and parsed.hostname:
                page.append(f'<a href="{escape(url)}" target="_blank" rel="noreferrer">{escape(parsed.hostname)}</a>')
        page.append('</article>')
    page.append('''</main><script>
const norm=s=>s.toLowerCase().normalize("NFD").replace(/\\p{M}/gu,"");
const entries=[...document.querySelectorAll("article")].map(el=>[el,norm(el.textContent)]);
const q=document.querySelector("#q"),reason=document.querySelector("#reason");
function filter(){
  const term=norm(q.value.trim()); let n=0;
  for(const [el,text] of entries){
    el.hidden=!!(reason.value && reason.value!==el.dataset.reason) || !text.includes(term);
    if(!el.hidden)n++;
  }
  document.querySelector("output").textContent=n+" / "+entries.length;
}
q.oninput=reason.onchange=filter;
filter();
</script></html>''')
    return "\n".join(page)


if __name__ == "__main__":
    with sqlite3.connect(":memory:") as db:
        for path in ("d1/schema.sql", "d1/build/seed.sql"):
            db.executescript((ROOT / path).read_text(encoding="utf-8"))
        result = audit(db)
    (ROOT / "d1/build/review-queue.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (ROOT / "d1/build/review-queue.html").write_text(render_queue(result), encoding="utf-8")
    print(json.dumps(result["summary"], indent=2))
