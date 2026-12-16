# Automated profiles (kept-vote-scout)

Scout prepares profiles for editorial review. The research workflow cannot publish drafts.

```
Workflow kept-vote-scout (hourly)
  ├─ candidates ── Wikidata: current heads of state and government, national ministers (weekly)
  ├─ sources ───── kept-vote-kitesurf (service binding): Wikipedia article + the cited pages
  │                on allowlisted domains, rendered by Kitesurf (robots.txt, limits as in HARVEST.md)
  ├─ draft ─────── Workers AI (@cf/openai/gpt-oss-120b), from those sources only
  ├─ check ─────── Workers AI: every record against the sources it cites; unsupported records dropped
  ├─ validate ──── scout/src/validate.ts = validate_profile.py --strict (parity-tested)
  └─ review ────── private D1 scout_state record keyed by review:<qid>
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
- **Review queue.** The bio and two work-history entries must be supported.
  Valid drafts enter review even if no pledge survives. This avoids pressure to
  manufacture promises. For each proposed verdict, the draft must cite a distinct
  non-Wikipedia commitment and outcome URL from the fetched sources. Source IDs
  alone are insufficient evidence. The queue retains failed promise drafts for
  diagnosis. No candidate draft is committed or deployed by this workflow.
- **Not in office / not a politician** (stale Wikidata, hereditary monarchs):
  `skipped`.
- **Budget.** Workers AI use is capped at `DAILY_NEURONS` (9,500, inside the
  10,000 free neurons a day); a run that would exceed it waits for the next
  UTC day. One profile uses roughly 3,500–6,500 neurons, so about two a day
  for free. Beyond the free allocation Workers AI costs $0.011 per 1,000
  neurons (about $0.05 a profile): raise `DAILY_NEURONS` to go faster.

## Editorial workflow

Read the private queue from the harvest database with authorised access.

```sql
SELECT c.qid, c.slug, c.updated_at, s.value
FROM scout_candidates c JOIN scout_state s ON s.key = 'review:' || c.qid
WHERE c.status = 'review' ORDER BY c.updated_at;
```

Review the original evidence for each record, including attribution, scope,
deadlines and procedural stage. Only `outcome.files` contains the candidate
profile. Exclude unverified material in `proposedPromises`. Check for aliases
and existing profiles before preparing files in a working branch. Apply the
[review rules](PROFILE_FORMAT.md#review-provenance), then validate the profile,
build the local seed and review the changes. Refresh source monitoring via
the normal harvest sync after an authorised release. Once the profile appears
on the site, record its publication in the candidate table. The separate
translation workflow still uses its existing commit and deploy process.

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
`scout/cloudflare.config.ts` and deploy the updated schedule.
