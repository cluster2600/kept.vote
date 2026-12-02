# Automated profiles (kept-vote-scout)

kept.vote adds politicians on its own, around the clock, with Cloudflare only:

```
Workflow kept-vote-scout (hourly)
  ├─ candidates ── Wikidata: current heads of state and government, national ministers (weekly)
  ├─ sources ───── kept-vote-kitesurf (service binding): Wikipedia article + the cited pages
  │                on allowlisted domains, rendered by Kitesurf (robots.txt, limits as in HARVEST.md)
  ├─ draft ─────── Workers AI (@cf/openai/gpt-oss-120b), from those sources only
  ├─ check ─────── Workers AI: every record against the sources it cites; unsupported records dropped
  ├─ validate ──── scout/src/validate.ts = validate_profile.py --strict (parity-tested)
  └─ publish ───── one commit per politician to main (data/<slug>_*.json)
                     └─ deploy hook → Workers Builds: build_d1.py → D1 "kept-vote" → deploy kept.vote
```

| Piece | Where | Config |
| --- | --- | --- |
| Worker + Workflow `kept-vote-scout` | runs `7 * * * *`, one profile per run | [`scout/cloudflare.config.ts`](../scout/cloudflare.config.ts) |
| Tables `scout_candidates`, `scout_usage`, `scout_state` | D1 `kept-vote-harvest` | [`scout/schema.sql`](../scout/schema.sql) |
| GitHub token `kept-vote-scout-github-token` | Secrets Store `786afc6b…` | fine-grained PAT: this repo, Contents read/write |
| Site build after each commit | Workers Builds on `kept-vote`, started by deploy hook `kept-vote-site-deploy-hook` (Secrets Store) | [`scripts/ci_site_build.sh`](../scripts/ci_site_build.sh) |
| Build token `kept.vote builds` | Workers Builds | own API token: Workers Scripts + D1 (account), Workers Routes + certificates (zone kept.vote only); not shared with other projects in the account |
| Addresses | `scout.kept.vote`, `harvest.kept.vote` | custom domains; workers.dev is off (the account's workers.dev subdomain belongs to other projects) |
| Which politicians exist | D1 `kept-vote` (the site), read only | `SITE_DB` binding |

## Safeguards

- **Sources only.** The model sees numbered sources and must cite them per
  record; it is told never to use its own knowledge. Sources come only through
  the harvest (allowlist, robots.txt, Kitesurf). S1 is the Wikipedia article:
  the sections on the current office and record for promises and conduct, a
  trimmed whole-career view for the identity sections. The other sources are
  the pages its relevant sections cite, official and recent first.
- **Footnotes are read, not trusted.** Wikipedia footnote markers stay in the
  text (`[R12]`). Records name the footnotes behind their claims (or get those
  of the best-matching paragraph); the scout then reads those pages and checks
  the record against them. To read a footnoted page on a new domain, the scout
  allowlists that domain with the reason ("cited as a footnote by <article>
  for <name>"), visible in `allowed_domains`. Social media, video, blogs and
  self-publishing platforms are never added.
- **Facts the model doesn't write.** `birth_date` comes from Wikidata (day
  precision) or, failing that, only from a date a fetched source writes out;
  otherwise the profile is rejected. Outside the EU, a European Parliament
  group is stripped from `party`.
- **Second pass.** Every record (and the bio) is checked against the sources it
  cites. A rejected bio gets one correction from the checker's objection and
  is checked again. Unsupported, exaggerated or non-neutral records are dropped, as are
  records citing nothing fetched. Promises, polemics and justice need at least
  one source other than Wikipedia.
- **Gates.** A profile is published only if the bio is supported, at least two
  work-history records and enough promises survive (3 for a head of
  government, 2 for a minister), and it passes strict validation. Otherwise
  the candidate is marked `rejected` with the reason.
- **Not in office / not a politician** (stale Wikidata, hereditary monarchs):
  `skipped`.
- **Budget.** Workers AI use is capped at `DAILY_NEURONS` (9,500, inside the
  10,000 free neurons a day); a run that would exceed it waits for the next
  UTC day. One profile uses roughly 3,500–6,500 neurons, so about two a day
  for free. Beyond the free allocation Workers AI costs $0.011 per 1,000
  neurons (about $0.05 a profile): raise `DAILY_NEURONS` to go faster.
- **Commits** say they are automated, with the model, research date, number of
  sources and dropped records, and the Wikidata item.

Automated profiles are written in English; other locales fall back to it until
`translate.py` runs (it needs an Anthropic key and is not part of the
automation). Portraits are not added automatically: run
`python harvest.py portrait <slug>`.

## Operating it

```bash
# status: candidates by status, recent results, neurons per day
curl https://scout.kept.vote/

# dry run (drafts and checks, commits nothing; result in scout_state "dry:<qid>")
cf workflows instances create kept-vote-scout --body '{"params":{"dry":true,"qid":"Q123"}}'

# deploy after a change
cd scout && npm test && npx cf deploy
```

To retry a rejected or failed person, set their `status` back to `queued` in
`scout_candidates`. To stop the automation, remove the schedule from
`scout/cloudflare.config.ts` and deploy, or replace the GitHub token with
`unset` (runs then exit at once).
