// kept-vote-scout: adds politicians to kept.vote around the clock.
//
// A Workflow runs every hour. Each run takes the next politician who has no
// profile yet (current heads of state and government and national ministers
// of the covered countries, from Wikidata), reads their sources through the
// harvest Worker (Kitesurf, allowlisted domains only), drafts the profile with
// Workers AI from those sources only, has every record checked against the
// sources it cites, drops what isn't supported, validates the result with the
// same rules as validate_profile.py --strict, and commits it to main. The push
// starts a Workers Build that rebuilds the site's data and deploys it.
//
// Spending: Workers AI use is capped per day (DAILY_NEURONS, default within
// the free allocation); a run that would exceed it waits for the next day.

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

import { assemble, recordsToCheck, slugify, type Candidate, type Drafts, type Verdicts } from "./assemble.ts";
import { COUNTRIES, leadersQuery, ministersQuery } from "./candidates.sparql.ts";
import { commitFiles, type Repo } from "./github.ts";
import { CHECK_SCHEMA, checkMessages, draftMessages, GROUPS, repairMessages, type GroupName, type Source } from "./prompts.ts";
import { validateProfile } from "./validate.ts";
import { articleText, careerText, inferRefs, officialMatcher, rankSources, references, refMarkers, sections } from "./wikipedia.ts";
import officialSources from "../../harvest/official.json";

const isOfficial = officialMatcher(officialSources as Parameters<typeof officialMatcher>[0]);

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
interface PageResult {
  status: string;
  title: string | null;
  final_url: string | null;
  markdown: string | null;
}
interface Env {
  AI: { run(model: string, input: Record<string, unknown>): Promise<any> };
  DB: { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown> };
  SITE_DB: { prepare(sql: string): D1Statement };
  HARVEST: { page(url: string): Promise<PageResult>; allow(domain: string, reason: string): Promise<boolean> };
  GITHUB_TOKEN: { get(): Promise<string> };
  SITE_DEPLOY_HOOK: { get(): Promise<string> };
  MODEL: string;
  DAILY_NEURONS: string;
  REPO: string;
  USER_AGENT: string;
}

const STEP = { retries: { limit: 2, delay: "1 minute", backoff: "exponential" }, timeout: "15 minutes" } as const;
// Rough cost of one profile, so a run doesn't start when the day's budget can't finish it.
const RUN_ESTIMATE_NEURONS = 4_000;
const WIKIPEDIA_CHARS = 24_000;
const SOURCE_CHARS = 6_000;
const MAX_SOURCES = 9;
const MIN_PROMISES: Record<Candidate["kind"], number> = { head_of_government: 3, minister: 2, head_of_state: 0 };

const today = () => new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString();
const msUntilTomorrow = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5) - d.getTime();
};

// ---- Budget -----------------------------------------------------------------
async function neuronsUsed(env: Env): Promise<number> {
  const row = await env.DB.prepare(`SELECT neurons FROM scout_usage WHERE day = ?`).bind(today()).first<{ neurons: number }>();
  return row?.neurons ?? 0;
}

async function recordUsage(env: Env, neurons: number) {
  await env.DB.prepare(
    `INSERT INTO scout_usage (day, neurons, calls) VALUES (?, ?, 1)
     ON CONFLICT(day) DO UPDATE SET neurons = neurons + excluded.neurons, calls = calls + 1`,
  )
    .bind(today(), neurons)
    .run();
}

/** Wait (durably) until the day's budget allows `estimate` more neurons. */
async function waitForBudget(env: Env, step: WorkflowStep, label: string, estimate: number) {
  for (let i = 0; i < 3; i++) {
    const wait = await step.do(`budget ${label} ${i}`, async () => {
      const left = Number(env.DAILY_NEURONS) - (await neuronsUsed(env));
      return left >= estimate ? 0 : msUntilTomorrow();
    });
    if (!wait) return;
    await step.sleep(`wait for budget ${label} ${i}`, wait);
  }
}

// The schema goes in the prompt rather than in response_format: constrained
// decoding let the model fill its whole output with whitespace (seen on
// 2026-12-02), and gpt-oss follows a schema in the prompt reliably.
async function ai(env: Env, messages: { role: string; content: string }[], schema: unknown, effort: "low" | "medium", maxTokens: number) {
  const withSchema = messages.map((m, i) =>
    i === 0 ? { ...m, content: `${m.content}\n\nReturn exactly one JSON object (no prose, no code fence) matching this JSON Schema:\n${JSON.stringify(schema)}` } : m,
  );
  const res = await env.AI.run(env.MODEL, { messages: withSchema, reasoning_effort: effort, max_tokens: maxTokens });
  await recordUsage(env, Number(res?.usage?.neurons ?? 0));
  const content = res?.choices?.[0]?.message?.content ?? res?.response;
  const parsed = typeof content === "string" ? parseJsonObject(content) : content;
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`model returned no JSON (finish: ${res?.choices?.[0]?.finish_reason ?? "?"}, ${String(content).length} chars)`);
  }
  return parsed as Record<string, any>;
}

/** The first top-level JSON object in a model answer (tolerates a code fence or a preamble). */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

// ---- Candidates ---------------------------------------------------------------
async function sparql(env: Env, query: string) {
  const res = await fetch("https://query.wikidata.org/sparql", {
    method: "POST",
    headers: {
      accept: "application/sparql-results+json",
      "content-type": "application/x-www-form-urlencoded",
      "user-agent": env.USER_AGENT,
    },
    body: new URLSearchParams({ query }),
    signal: AbortSignal.timeout(70_000),
  });
  if (!res.ok) throw new Error(`Wikidata ${res.status}`);
  const body = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
  return body.results.bindings;
}

const PRIORITY: Record<string, number> = { head_of_government: 1, head_of_state: 2, minister: 3 };

async function refreshCandidates(env: Env): Promise<number> {
  const rows = [...(await sparql(env, leadersQuery()))];
  for (const code of Object.keys(COUNTRIES)) {
    try {
      rows.push(...(await sparql(env, ministersQuery(code))));
    } catch {
      // One country timing out shouldn't stop the others; it is retried next week.
    }
  }
  const statements = rows.map((r) =>
    env.DB.prepare(
      `INSERT INTO scout_candidates (qid, name, country_code, kind, position, article, priority, status, attempts, added_at, updated_at, birth_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)
       ON CONFLICT(qid) DO UPDATE SET position = COALESCE(excluded.position, scout_candidates.position),
         birth_date = COALESCE(excluded.birth_date, scout_candidates.birth_date),
         priority = MIN(scout_candidates.priority, excluded.priority), seen_at = excluded.updated_at`,
    ).bind(
      r.person.value.split("/").pop(),
      r.personLabel.value,
      r.code.value,
      r.kind.value,
      r.posLabel?.value ?? null,
      r.article.value,
      PRIORITY[r.kind.value] ?? 9,
      now(),
      now(),
      // Day precision only (11): a year-precision value is not a birth date.
      r.birth && Number(r.prec?.value) >= 11 ? r.birth.value.slice(0, 10) : null,
    ),
  );
  for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50));
  await env.DB.prepare(`INSERT INTO scout_state (key, value) VALUES ('candidates_refreshed', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(now()).run();
  return rows.length;
}

// ---- Sources ------------------------------------------------------------------
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function inSet(host: string, domains: Set<string>): boolean {
  const parts = host.split(".");
  for (let i = 0; i < parts.length - 1; i++) if (domains.has(parts.slice(i).join("."))) return true;
  return false;
}

interface Gathered {
  pack: Source[];
  /** S1 for the identity sections: the whole career in brief. */
  career: string;
  /** Wikipedia footnote number -> URL, for allowlisted references only. */
  footnotes: Record<string, string>;
}

async function readSource(env: Env, id: string, url: string, official: boolean): Promise<Source | null> {
  try {
    const page = await env.HARVEST.page(url);
    if (page.status !== "reachable" || !page.markdown || page.markdown.length < 400) return null;
    return { id, url, title: page.title, text: page.markdown.slice(0, SOURCE_CHARS), official };
  } catch {
    return null; // a source that fails is simply not used
  }
}

async function gatherSources(env: Env, c: Candidate): Promise<Gathered> {
  const article = await env.HARVEST.page(c.article);
  if (article.status !== "reachable" || !article.markdown) throw new Error(`Wikipedia article ${article.status}`);
  const all = sections(article.markdown);
  const { text, chosen } = articleText(all, WIKIPEDIA_CHARS);
  const pack: Source[] = [{ id: "S1", url: c.article, title: article.title, text, official: false }];

  const allowed = new Set(
    (await env.DB.prepare(`SELECT domain FROM allowed_domains`).all<{ domain: string }>()).results.map((r) => r.domain),
  );
  const refs = references(article.markdown);
  const footnotes: Record<string, string> = {};
  for (const [n, ref] of refs) if (!NOT_CITABLE.test(hostOf(ref.url))) footnotes[String(n)] = ref.url;

  const ranked = rankSources(chosen, refs, (h) => inSet(h, allowed), isOfficial, new Date().getUTCFullYear());
  for (const link of ranked.slice(0, MAX_SOURCES * 2)) {
    if (pack.length > MAX_SOURCES) break;
    const source = await readSource(env, `S${pack.length + 1}`, link.url, link.official);
    if (source) pack.push(source);
  }
  return { pack, career: careerText(all, WIKIPEDIA_CHARS), footnotes };
}

const FOOTNOTES_PER_GROUP = 8;
// Never added to the allowlist on the strength of a footnote: social media,
// video, blogs and self-publishing platforms.
const NOT_CITABLE = /(^|\.)(twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|tiktok\.com|reddit\.com|medium\.com|substack\.com|blogspot\.[a-z.]+|wordpress\.com|linkedin\.com|t\.me|telegram\.org|threads\.net|bsky\.app|change\.org|quora\.com|pinterest\.[a-z.]+|imdb\.com|goodreads\.com|amazon\.[a-z.]+|academia\.edu|scribd\.com|wikipedia\.org|wikimedia\.org|wikidata\.org)$/;

/** Read the footnoted pages the records rely on (most-cited first), as new sources. */
async function readFootnotes(env: Env, records: { refs?: unknown }[], g: Gathered, known: Source[], why: string): Promise<Source[]> {
  const count = new Map<string, number>();
  for (const r of records) for (const n of refMarkers(r.refs)) {
    const url = g.footnotes[String(n)];
    if (url && !known.some((s) => s.url === url)) count.set(url, (count.get(url) ?? 0) + 1);
  }
  const out: Source[] = [];
  for (const [url] of [...count].sort((a, b) => b[1] - a[1]).slice(0, FOOTNOTES_PER_GROUP)) {
    // A footnote of the article is a source the scout chose: allowlist its domain, with the reason.
    await env.HARVEST.allow(hostOf(url), why);
    const source = await readSource(env, `S${known.length + out.length + 1}`, url, isOfficial(hostOf(url)));
    if (source) out.push(source);
  }
  return out;
}

/** Each record also cites the footnoted pages that were read. */
function attachFootnotes(records: { refs?: unknown; sources?: unknown }[], g: Gathered, read: Source[]) {
  const idByUrl = new Map(read.map((s) => [s.url, s.id]));
  for (const r of records) {
    const ids = refMarkers(r.refs)
      .map((n) => idByUrl.get(g.footnotes[String(n)] ?? ""))
      .filter((id): id is string => !!id);
    if (ids.length) r.sources = [...new Set([...(Array.isArray(r.sources) ? r.sources.map(String) : []), ...ids])];
  }
}

// ---- Candidate state ----------------------------------------------------------
async function setStatus(env: Env, qid: string, status: string, detail: string | null, slug?: string) {
  await env.DB.prepare(
    `UPDATE scout_candidates SET status = ?, detail = ?, slug = COALESCE(?, slug), updated_at = ? WHERE qid = ?`,
  )
    .bind(status, detail ? detail.slice(0, 4000) : null, slug ?? null, now(), qid)
    .run();
}

/** The token, or "" when the secret doesn't exist yet (public reads still work). */
async function githubToken(env: Env): Promise<string> {
  try {
    const value = ((await env.GITHUB_TOKEN.get()) ?? "").trim();
    return value === "unset" ? "" : value; // placeholder created with the Worker
  } catch {
    return "";
  }
}

function repoFor(env: Env, token: string): Repo {
  const [owner, name] = env.REPO.split("/");
  return { owner, name, branch: "main", token };
}

// ---- The workflow ---------------------------------------------------------------
// Payload for a manual run: `dry` drafts and checks without committing (the
// result is kept in scout_state under "dry:<qid>"); `qid` picks that person.
interface RunParams {
  dry?: boolean;
  qid?: string;
}

export class ScoutWorkflow extends WorkflowEntrypoint<Env, RunParams> {
  async run(event: WorkflowEvent<RunParams>, step: WorkflowStep) {
    const env = this.env;
    const dry = event.payload?.dry === true;
    const only = typeof event.payload?.qid === "string" ? event.payload.qid : null;

    const gate = await step.do("gate", async () => {
      const busy = await env.DB.prepare(
        `SELECT qid FROM scout_candidates WHERE status = 'drafting' AND updated_at > ?`,
      )
        // A run waiting for tomorrow's AI budget still holds its candidate.
        .bind(new Date(Date.now() - 26 * 3600_000).toISOString())
        .first<{ qid: string }>();
      if (busy && !dry) return "another run is drafting";
      if (!dry && !(await githubToken(env))) return "no GitHub token in Secrets Store (kept-vote-scout-github-token)";
      const left = Number(env.DAILY_NEURONS) - (await neuronsUsed(env));
      if (left < RUN_ESTIMATE_NEURONS) return `daily AI budget reached (${Math.round(left)} neurons left)`;
      return "";
    });
    if (gate) return { skipped: gate };

    await step.do("refresh candidates", { ...STEP, timeout: "30 minutes" }, async () => {
      const last = await env.DB.prepare(`SELECT value FROM scout_state WHERE key = 'candidates_refreshed'`).first<{ value: string }>();
      const queued = await env.DB.prepare(`SELECT count(*) AS n FROM scout_candidates WHERE status = 'queued'`).first<{ n: number }>();
      const stale = !last || Date.now() - Date.parse(last.value) > 7 * 86400_000;
      return stale || !queued?.n ? await refreshCandidates(env) : 0;
    });

    const candidate = await step.do("pick", STEP, async () => {
      // Published on the site, plus what the scout committed since the last build.
      const site = await env.SITE_DB.prepare(
        `SELECT DISTINCT politician AS slug FROM docs
         WHERE version = (SELECT value FROM meta WHERE key = 'version') AND politician IS NOT NULL`,
      ).all<{ slug: string }>();
      const mine = await env.DB.prepare(`SELECT slug FROM scout_candidates WHERE status = 'published'`).all<{ slug: string }>();
      const have = new Set([...site.results, ...mine.results].map((r) => r.slug));
      if (site.results.length < 50) throw new Error(`site database lists only ${site.results.length} politicians`);
      for (;;) {
        const c = only
          ? await env.DB.prepare(
              `SELECT qid, name, country_code, kind, position, article, birth_date FROM scout_candidates WHERE qid = ?`,
            ).bind(only).first<Candidate>()
          : await env.DB.prepare(
              `SELECT qid, name, country_code, kind, position, article, birth_date FROM scout_candidates
               WHERE status = 'queued' ORDER BY priority, added_at LIMIT 1`,
            ).first<Candidate>();
        if (!c) return null;
        if (have.has(slugify(c.name)) && !only) {
          await setStatus(env, c.qid, "exists", "a profile with this slug is already in data/", slugify(c.name));
          continue;
        }
        await env.DB.prepare(`UPDATE scout_candidates SET status = 'drafting', attempts = attempts + 1, updated_at = ? WHERE qid = ?`)
          .bind(now(), c.qid)
          .run();
        return c;
      }
    });
    if (!candidate) return { skipped: "no candidates left" };
    const c = candidate as Candidate;
    const who = `${c.name}, ${c.position ?? c.kind.replace(/_/g, " ")} (${c.country_code}); Wikipedia: ${c.article}`;
    const date = today();

    try {
      const gathered = (await step.do("sources", { ...STEP, timeout: "20 minutes" }, () => gatherSources(env, c))) as Gathered;
      // Drafts read `base`; footnoted pages read afterwards are added to `pack`
      // for the check and the final URLs. Identity sections read the career view of S1.
      const base = gathered.pack;
      const pack: Source[] = [...base];
      const viewFor = (group: GroupName, list: Source[]) =>
        group === "identity" ? list.map((s) => (s.id === "S1" ? { ...s, text: gathered.career } : s)) : list;

      const drafts = {} as Drafts;
      const verdicts: Verdicts = {};
      for (const group of Object.keys(GROUPS) as GroupName[]) {
        await waitForBudget(env, step, `draft ${group}`, 1_500);
        const draft = await step.do(`draft ${group}`, STEP, () =>
          ai(env, draftMessages(group, who, date, viewFor(group, base)), GROUPS[group].schema, "low", 12_000),
        );
        (drafts as any)[group] = draft;

        if (group === "identity" && (!draft.in_office || !draft.politician)) {
          const reason = draft.reject_reason || (!draft.in_office ? "not in office on the research date" : "not a politician");
          await step.do("skip", async () => setStatus(env, c.qid, "skipped", reason));
          return { candidate: c.name, skipped: reason };
        }

        const records = GROUPS[group].sections.flatMap((s) => (Array.isArray(draft[s]) ? (draft[s] as Record<string, unknown>[]) : []));
        if (group === "identity" && draft.bio) records.push(draft.bio);
        // Records that lean on Wikipedia without naming its footnotes get the
        // footnotes of the best-matching paragraph (checked like any source).
        const s1 = viewFor(group, base)[0].text;
        for (const r of records) {
          const cites = Array.isArray(r.sources) ? r.sources.map(String) : [];
          if (cites.includes("S1") && refMarkers(r.refs).length === 0) r.refs = inferRefs(r, s1);
        }
        const read = (await step.do(`footnotes ${group}`, { ...STEP, timeout: "20 minutes" }, () =>
          readFootnotes(env, records, gathered, pack, `cited as a footnote by ${c.article} for the ${c.name} profile (kept-vote-scout, ${date})`),
        )) as Source[];
        pack.push(...read);
        attachFootnotes(records, gathered, read);

        const toCheck = recordsToCheck(drafts, GROUPS[group].sections);
        if (group === "identity") {
          const { sources, refs: _refs, ...bio } = draft.bio ?? {};
          toCheck.unshift({ key: "bio#0", record: bio, sources: Array.isArray(sources) ? sources.map(String) : [] });
        }
        for (let i = 0; i < toCheck.length; i += 12) {
          const batch = toCheck.slice(i, i + 12);
          await waitForBudget(env, step, `check ${group} ${i}`, 1_200);
          const result = await step.do(`check ${group} ${i}`, STEP, () =>
            ai(env, checkMessages(batch, viewFor(group, pack)), CHECK_SCHEMA, "medium", 8_000),
          );
          const keys = new Set(batch.map((b) => b.key));
          for (const v of (result.verdicts ?? []) as { key: string; supported: boolean; problem: string }[]) {
            if (keys.has(v.key)) verdicts[v.key] = { supported: v.supported === true, problem: v.problem ?? "" };
          }
        }

        // The bio is required: give it one correction from the checker's objection, then check it again.
        if (group === "identity" && verdicts["bio#0"] && !verdicts["bio#0"].supported) {
          const view = viewFor(group, pack);
          const { refs: _r, ...bio } = draft.bio ?? {};
          await waitForBudget(env, step, "repair bio", 1_200);
          const fixed = await step.do("repair bio", STEP, () =>
            ai(env, repairMessages(bio, verdicts["bio#0"].problem, view, date), GROUPS.identity.schema.properties.bio, "medium", 6_000),
          );
          const sources = Array.isArray(fixed.sources) ? fixed.sources.map(String) : (bio.sources as string[]) ?? [];
          const { sources: _s, ...record } = fixed;
          await waitForBudget(env, step, "recheck bio", 800);
          const again = await step.do("recheck bio", STEP, () =>
            ai(env, checkMessages([{ key: "bio#0", record, sources }], view), CHECK_SCHEMA, "medium", 4_000),
          );
          const v = ((again.verdicts ?? []) as { key: string; supported: boolean; problem: string }[]).find((x) => x.key === "bio#0");
          if (v) {
            verdicts["bio#0"] = { supported: v.supported === true, problem: v.problem ?? "" };
            if (v.supported === true) draft.bio = { ...fixed, sources };
          }
        }
      }

      const outcome = await step.do("assemble", async () => {
        if (!verdicts["bio#0"]?.supported) return { ok: false as const, reason: `bio not supported: ${verdicts["bio#0"]?.problem ?? "unchecked"}` };
        const a = assemble(c, drafts, verdicts, pack);
        const promises = (a.files.promises as unknown[]).length;
        const work = (a.files.work_history as unknown[]).length;
        if (work < 2) return { ok: false as const, reason: `too thin: ${work} verified work_history records`, dropped: a.dropped };
        if (promises < MIN_PROMISES[c.kind]) {
          return { ok: false as const, reason: `${promises} verified promises (need ${MIN_PROMISES[c.kind]})`, dropped: a.dropped };
        }
        const report = validateProfile(a.slug, a.files, { strict: true });
        if (report.errors.length) return { ok: false as const, reason: `validation: ${report.errors.join("; ")}`, dropped: a.dropped };
        return { ok: true as const, ...a };
      });

      if (dry) {
        await step.do("keep dry run", async () => {
          await env.DB.prepare(`INSERT INTO scout_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
            .bind(`dry:${c.qid}`, JSON.stringify({ date, outcome, drafts, verdicts, sources: pack.map(({ text, ...s }) => ({ ...s, chars: text.length })) }))
            .run();
          await setStatus(env, c.qid, "queued", `dry run ${date}: ${outcome.ok ? "would publish" : outcome.reason}`);
        });
        return { candidate: c.name, dry: true, ok: outcome.ok, reason: outcome.ok ? null : outcome.reason };
      }

      if (!outcome.ok) {
        await step.do("reject", async () => setStatus(env, c.qid, "rejected", JSON.stringify(outcome)));
        return { candidate: c.name, rejected: outcome.reason };
      }

      const sha = await step.do("publish", STEP, async () => {
        const token = await env.GITHUB_TOKEN.get();
        const files: Record<string, string> = {};
        for (const [section, content] of Object.entries(outcome.files)) {
          files[`data/${outcome.slug}_${section}.json`] = JSON.stringify(content, null, 2) + "\n";
        }
        const counts = Object.entries(outcome.files)
          .filter(([s]) => s !== "bio")
          .map(([s, v]) => `${s} ${(v as unknown[]).length}`)
          .join(", ");
        const message =
          `Add ${outcome.files.bio && (outcome.files.bio as { name: string }).name} (${c.country_code}, ${(outcome.files.bio as { role: string }).role})\n\n` +
          `Automated profile by kept-vote-scout, research date ${date}. Drafted with ${env.MODEL} from ` +
          `${pack.length} sources read through kept-vote-kitesurf; every record was checked against the sources it cites ` +
          `and ${outcome.dropped.length} unsupported records were dropped. Validated with the validate_profile.py --strict rules.\n\n` +
          `Records: ${counts}.\nWikidata: https://www.wikidata.org/wiki/${c.qid}`;
        return commitFiles(repoFor(env, token), files, message);
      });

      await step.do("record", async () => {
        const statements = outcome.urls.map((url) =>
          env.DB.prepare(
            `INSERT INTO targets (url, domain, kind, profiles, every_days, added_at) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(url) DO UPDATE SET kind = CASE WHEN targets.kind = 'research' THEN excluded.kind ELSE targets.kind END,
               every_days = COALESCE(targets.every_days, excluded.every_days), profiles = excluded.profiles`,
          ).bind(url, hostOf(url), "source", JSON.stringify([outcome.slug]), 30, now()),
        );
        statements.push(
          env.DB.prepare(
            `UPDATE scout_candidates SET status = 'published', slug = ?, detail = ?, updated_at = ? WHERE qid = ?`,
          ).bind(outcome.slug, JSON.stringify({ commit: sha, dropped: outcome.dropped }), now(), c.qid),
        );
        await env.DB.batch(statements);
      });
      const build = await step.do("build site", STEP, async () => {
        const hook = (await env.SITE_DEPLOY_HOOK.get()).trim();
        const res = await fetch(`https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/${hook}`, { method: "POST" });
        if (!res.ok) throw new Error(`deploy hook ${res.status}`);
        return res.status;
      });
      return { candidate: c.name, published: outcome.slug, commit: sha, build };
    } catch (error) {
      await step.do("fail", async () => setStatus(env, c.qid, "failed", String((error as Error)?.message ?? error)));
      throw error;
    }
  }
}

// ---- Status page ------------------------------------------------------------------
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname !== "/") return new Response("not found", { status: 404 });
    const [byStatus, recent, usage] = await Promise.all([
      env.DB.prepare(`SELECT status, count(*) AS n FROM scout_candidates GROUP BY status`).all<Record<string, unknown>>(),
      env.DB.prepare(
        `SELECT name, country_code, status, slug, substr(detail, 1, 300) AS detail, updated_at FROM scout_candidates
         WHERE status != 'queued' ORDER BY updated_at DESC LIMIT 15`,
      ).all<Record<string, unknown>>(),
      env.DB.prepare(`SELECT day, round(neurons) AS neurons, calls FROM scout_usage ORDER BY day DESC LIMIT 7`).all<Record<string, unknown>>(),
    ]);
    return Response.json(
      {
        worker: "kept-vote-scout",
        model: env.MODEL,
        daily_neurons: Number(env.DAILY_NEURONS),
        candidates: Object.fromEntries(byStatus.results.map((r) => [r.status, r.n])),
        recent: recent.results,
        usage: usage.results,
      },
      { headers: { "cache-control": "no-store" } },
    );
  },
};
