# Politician profile format

How to add a politician to kept.vote. Every profile is a set of JSON files in
[`data/`](../data), checked by [`validate_profile.py`](../validate_profile.py)
and loaded by the importers. `data/sebastien-lecornu_*` is a reference profile
that passes strict validation.

## Workflow

1. Pick the slug: the person's usual name, ASCII, lowercase, hyphenated
   (`ursula-von-der-leyen`, `petr-fiala`). Diacritics are dropped in the slug
    only, never in the data.
2. Research and write the files below. Record the research date in your commit
   message: profiles describe the situation **as of that date**. Read source
   pages through the harvest, which returns them as Markdown marked untrusted
   (see [HARVEST.md](HARVEST.md)):

   ```bash
   python harvest.py fetch https://www.gov.pl/web/premier
   ```

3. Validate. New profiles must pass strict mode:

   ```bash
   python validate_profile.py --strict <slug>
   ```

   Then check that every source answers. `sync` loads the profile's URLs, `run`
   harvests the next 20 (repeat until none is "not checked yet"), and `report`
   lists the ones that are dead, blocked or unreachable:

   ```bash
   python harvest.py sync && python harvest.py run
   python harvest.py report --slug <slug>
   ```

4. Import locally and check the page renders:

   ```bash
   DATA_PREFIX=<slug> POLITICIAN_SLUG=<slug> BIO_JSON=data/<slug>_bio.json python import_promises.py
   DATA_PREFIX=<slug> POLITICIAN_SLUG=<slug> BIO_JSON=data/<slug>_bio.json python import_profile.py
   ```

5. Commit one politician per commit.

## Files

| File | Required | Content |
| --- | --- | --- |
| `<slug>_bio.json` | yes | one object, see below |
| `<slug>_promises.json` | yes | public commitments with a verdict |
| `<slug>_polemics.json` | yes | public controversies (can be `[]`) |
| `<slug>_justice.json` | yes | legal proceedings (can be `[]`) |
| `<slug>_work_history.json` | yes | career, including current office |
| `<slug>_education.json` | yes | degrees and schools |
| `<slug>_electoral_history.json` | yes | elections stood in |
| `<slug>_key_legislation.json` | yes | laws and policies they drove |
| `<slug>_honors.json` | no | decorations and awards |
| `<slug>_companies.json` | no | company roles and holdings |
| `<slug>_interests.json` | no | declared interests and affiliations |
| `<slug>_finances.json` | no | declared income and assets |
| `<slug>_net_worth_timeline.json` | no | declared net worth over time |
| `<slug>_real_estate.json` | no | declared property |
| `<slug>_stocks_portfolio.json` | no | declared securities |

**Financial sections are only written when the country publishes official
declarations** (France: HATVP; the European Parliament's declarations of
financial interests; national registers where they exist). Don't fill them
from press estimates, and don't add placeholder "none declared" records for a
country with no declaration regime: leave the file out. `companies` and
`interests` can be filled from official registers (company registries,
parliamentary registers of interests) where those are public.

## Bio

```json
{
  "name": "Jana Nováková",
  "country": "Czechia",
  "country_code": "CZ",
  "office": "head_of_government",
  "role": "Prime Minister of the Czech Republic (předsedkyně vlády)",
  "content_lang": "en",
  "party": "Example Party (XP) — Renew Europe",
  "birth_date": "1970-01-31",
  "bio": "Three to six sentences: who they are, current office and since when, party, path to power, defining record."
}
```

- `country`: English short name. `country_code`: ISO 3166-1 alpha-2 (`GR` for
  Greece, not `EL`). Covered: every country on the home page
  map, microstates included (`COUNTRY_CODES` in `validate_profile.py`).
- `office`: one of `head_of_state`, `head_of_government`, `minister`,
  `legislator`, `mayor`, `regional_executive`, `party_leader`, `judge`,
  `other`. The UI translates this; `role` carries the exact title. Judges have
  no promises or legislation: those files hold `[]`, and `electoral_history`
  records their election by parliament where there is one.
- `content_lang`: the language every text field is written in. **New profiles
  are written in English** (`en`), keeping native names and official titles in
  the original language where useful (e.g. "Federal Chancellor
  (Bundeskanzler)"). Write the profile once, in one language: the other
  locales are machine-translated from it at build time and labelled as such
  (see [`TRANSLATION.md`](./TRANSLATION.md)). Never hand-translate a profile
  into a second file.
- `party`: native name with abbreviation, then the European Parliament group.
- `birth_date`: `YYYY-MM-DD`.
- `portrait` (optional): added by `python harvest.py portrait <slug>`, never
  by hand. It takes the lead photo of the person's Wikipedia article, only if
  it is a Wikimedia Commons file under a free license that allows reuse and
  crops with credit (CC0, public domain, CC BY, CC BY-SA, Commons' "Attribution",
  Etalab's Licence Ouverte, Korea's KOGL Type 1, the European Parliament's
  reuse notice),
  saves it as `frontend/public/portraits/<slug>.jpg` and records the credit
  shown under the photo:

  ```json
  "portrait": {
    "file": "jana-novakova.jpg",
    "source_url": "https://commons.wikimedia.org/wiki/File:Jana_Novakova_2025.jpg",
    "author": "Example Photographer",
    "license": "CC BY-SA 4.0",
    "license_url": "https://creativecommons.org/licenses/by-sa/4.0/",
    "retrieved": "2026-10-22"
  }
  ```

  When the command skips someone (no free photo, or the article or file name
  doesn't match), check by hand and pass `--page <Wikipedia article or Commons
  file page>`. Never use a photo from a news site or a government page whose
  license isn't stated as free.

## Sections

Every record has an `id` (unique within its file, stable across edits: the
importer upserts by it) and `source_url` (a list of one or more URLs). Use only
the field names below; the importer accepts some older spellings, but new data
must not add more.

| Section | Fields (required in bold) |
| --- | --- |
| promises | **title**, description, **date_made**, category, **status**, **confidence_score**, **reasoning**, key_evidence[], feasibility, feasibility_basis, feasibility_note, feasibility_source_url[] |
| polemics | **title**, period, category, **description**, **status**, confidence_score, key_facts[] |
| justice | **case**, period, type, **description**, **status**, outcome, **court**, **presumption_note**, key_facts[] |
| work_history | **role**, **organization**, **start_date**, end_date, description, category |
| education | **institution**, qualification, field, years, detail |
| electoral_history | **election**, **date**, role_sought, **result**, vote_share, opponent, detail |
| key_legislation | **law_name**, **year**, area, **description**, significance |
| honors | **honor**, awarded_by, year, detail |
| companies | **entity**, **role**, ownership_stake, period, status, detail |
| interests | **item**, type, period, value, detail, status |
| finances | **year**, **type**, **label**, amount, detail |
| net_worth_timeline | **year**, **declared_net_worth**, note, status |
| real_estate | **property**, location, transaction_type, date, value, detail, status |
| stocks_portfolio | **holding**, type, value, as_of, detail, status |

Controlled values (the UI renders these as badges):

- promises `status`: `kept`, `in_progress`, `compromise`, `broken`,
  `no_action`.
- polemics `status`: `no_charges`, `ongoing`, `resolved`, `judicial`,
  `political`.
- justice `status`: `ongoing`, `appeal_pending`, `convicted`, `acquitted`,
  `dismissed`, `no_charges`, `settled`, `other`.
- real_estate / stocks_portfolio / net_worth_timeline `status`: `declared`,
  `estimated`, `historical`, `divested`, `none`.
- `confidence_score`: a number from 0 to 1 (not a word).
- Dates: `YYYY-MM-DD`, or `YYYY-MM` / `YYYY` when that's all that's known.
  `end_date: null` means "current".

## Promises

A promise is a specific, public, attributable commitment: a manifesto or
coalition-agreement pledge, a government programme item, or an on-the-record
statement ("we will…"). Vague aspirations are not promises. Prefer 6–12 of the
most significant ones, across policy areas.

- `status` is the verdict on the research date: `kept` (done as promised),
  `compromise` (done in a weakened or altered form), `in_progress` (concrete
  steps taken, not finished), `broken` (abandoned, reversed, or impossible
  within the term), `no_action` (nothing done yet).
- `reasoning` explains the verdict in two to four sentences grounded in the
  evidence; `key_evidence` lists the concrete facts.
- `confidence_score` reflects how strong and unambiguous the evidence is
  (0.9+: official record settles it; 0.6–0.8: solid reporting, some
  interpretation; below 0.5: say why in `reasoning`).
- `source_url` must include the source of the promise itself and the evidence
  for the verdict.

### Feasibility — was it ever deliverable?

A separate question from whether it was kept. `status` is the outcome,
`confidence_score` is how strong the evidence for that outcome is, and
`feasibility` is whether the pledge could have been delivered **at the time it
was made**, by the person who made it, with the powers and money available.

- `feasibility`: `feasible` (within the powers and resources available),
  `demanding` (possible, but needs conditions not assured — a majority,
  a negotiation, growth), `underfunded` (the stated or costed funding falls
  short), `outside_competence` (needs powers the officeholder does not hold:
  another level of government, the ECB, EU exclusive competence),
  `legally_blocked` (needs a legal or constitutional change not available to
  them), `arithmetically_impossible` (cannot hold on the numbers),
  `unassessed`.
- `feasibility_basis`: `assessed` when an outside body costed it or ruled on
  it — a court, an audit office (Cour des comptes, NAO), a budget office, an
  official impact assessment, a published independent costing — with that
  assessment in `feasibility_source_url`. `analysis` when the verdict follows
  from kept.vote's own reading of published facts: seat arithmetic, a treaty
  article, a budget line.
- `feasibility_note`: two to four neutral sentences naming the constraint, in
  the same register as `reasoning`. State the arithmetic or the rule; do not
  speculate about motive. "A pledge the costings showed to be unfunded" is a
  finding; "a pledge he never intended to keep" is not.
- `feasibility_source_url`: required for `assessed`. For `analysis`, cite the
  published facts the reasoning rests on (here or in the record's
  `source_url`); an analysis that cites nothing is rejected by the validator.

Both bases are shown on the page, and `analysis` is labelled there as
kept.vote's own reading rather than an outside assessment. Mark a promise
`unassessed` rather than guessing: an empty field is honest, a speculative
verdict about a named person is not.

## Editorial rules

These apply to every section, and strictly to polemics and justice:

- **Every record is sourced.** Prefer primary and official sources (government,
  parliament, courts, official registers, election commissions), then
  established news organisations, then Wikipedia as a pointer only. A claim
  that only one partisan outlet reports doesn't go in.
- **No machine-guessed words.** AI lip reading of silent footage is not evidence
  of what someone said, and neither is AI-generated audio or video. Independent
  tests of the 2026 viral clips found most words wrong. A court or news report
  may be cited for the fact that such a clip circulated, never for its words.
- **Neutral wording.** Report what happened and who said what; no adjectives
  that judge. Allegations are attributed ("prosecutors allege", "according to
  Le Monde") and never stated as fact.
- **Justice is about this person.** The justice section lists only proceedings
  where the politician is a party (suspect, defendant, complainant, plaintiff)
  or a formally summoned witness, so a "Convicted" badge on their page always
  means *they* were convicted. Proceedings against relatives, aides or party
  colleagues go in polemics (status `judicial`), saying how they relate to the
  politician and that the politician is not a party.
- **Presumption of innocence.** Every justice record has a `presumption_note`
  and states the procedural stage precisely (investigation, charge, trial,
  first-instance verdict, appeal, final). Update or close records when the
  outcome changes; an acquittal or dismissal must be recorded as such.
- **Public role only.** No private-life details unless they are themselves a
  matter of documented public controversy. Never include relatives who are not
  public figures, health information, addresses or other personal data.
- **Date-stamped.** State things as of the research date ("as of October
  2026"), so stale facts are visibly stale.

### Review provenance

New and changed verdicts need a dated `review` object. See
[the Swiss example](../data/albert-rosti_promises.json). Use `automated`
for machine assessments. Only a completed human check warrants `human`.
The UTC calendar date records the evidence review. Build time is unrelated.
Both `commitment` and `outcome` must be distinct HTTPS URLs in `source_url`.
Use concrete facts in `key_evidence`. A proposal, vote or announcement alone
cannot substantiate implementation. Include the responsible `institution`,
`deadline` and observable `measure` when supported. Preserve past changes in
the chronological `corrections` array with a date and note for each change.

To withdraw a verdict, keep the stable ID and set `review.kind` to `hold`.
Retain sources and an explanation, remove status and confidence, and document
the withdrawal in the correction history. Holds retain their URLs and are
excluded from promise counts and verdicts.

The D1 build compares unmarked historical entries with the frozen SHA-256
fingerprints in `data/legacy-verdicts.json`. Do not regenerate the baseline
to clear a failed check. A changed claim needs new evidence or withdrawal.
These checks establish record structure, not the truth of a source.

Run `python build_d1.py` and then `python scripts/review_queue.py` to reconcile
the site totals and generate `d1/build/review-queue.json` and a searchable
offline view at `d1/build/review-queue.html`. Filter by reason to isolate
open verdicts with fewer than two distinct URLs. The queue prioritises
withdrawals, open outcomes and pending assessments, then coverage gaps and
historical verdicts. It never assigns a new score.

The separate French Assembly snapshot stays outside the site data. With
the recovered `.research-local/` files and their two SHA-256 manifests present,
run `python scripts/france_review.py` to check the snapshot and regenerate
`.research-local/france.html` and `.research-local/france-audit.json`.
Individual votes and disclosures are research material and carry no verdict.
