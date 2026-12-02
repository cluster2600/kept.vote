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
                     └─ Workers Builds: build_d1.py → D1 "kept-vote" → deploy kept.vote
```

| Piece | Where | Config |
| --- | --- | --- |
| Worker + Workflow `kept-vote-scout` | runs `7 * * * *`, one profile per run | [`scout/cloudflare.config.ts`](../scout/cloudflare.config.ts) |
| Tables `scout_candidates`, `scout_usage`, `scout_state` | D1 `kept-vote-harvest` | [`scout/schema.sql`](../scout/schema.sql) |
| GitHub token `kept-vote-scout-github-token` | Secrets Store `786afc6b…` | fine-grained PAT: this repo, Contents read/write |
| Site build on push to `main` | Workers Builds on `kept-vote` | [`scripts/ci_site_build.sh`](../scripts/ci_site_build.sh) |

## Safeguards

- **Sources only.** The model sees numbered sources and must cite them per
  record; it is told never to use its own knowledge. Sources come only through
  the harvest, so only allowlisted domains are read; the scout never adds a
  domain.
- **Second pass.** Every record (and the bio) is checked against the sources it
  cites. Unsupported, exaggerated or non-neutral records are dropped, as are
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
  UTC day. One profile uses roughly 4,000–8,000 neurons.
- **Commits** say they are automated, with the model, research date, number of
  sources and dropped records, and the Wikidata item.

Automated profiles are written in English; other locales fall back to it until
`translate.py` runs (it needs an Anthropic key and is not part of the
automation). Portraits are not added automatically: run
`python harvest.py portrait <slug>`.

## Operating it

```bash
# status: candidates by status, recent results, neurons per day
curl https://kept-vote-scout.career-ops-kitesurf-worker.workers.dev/

# dry run (drafts and checks, commits nothing; result in scout_state "dry:<qid>")
cf workflows instances create kept-vote-scout --body '{"params":{"dry":true,"qid":"Q123"}}'

# deploy after a change
cd scout && npm test && npx cf deploy
```

To retry a rejected or failed person, set their `status` back to `queued` in
`scout_candidates`. To stop the automation, remove the schedule from
`scout/cloudflare.config.ts` and deploy, or replace the GitHub token with
`unset` (runs then exit at once).
