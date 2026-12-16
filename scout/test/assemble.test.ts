import assert from "node:assert/strict";
import { test } from "node:test";

import { assemble, dateMentioned, recordsToCheck, slugify, urlsFor, withoutEpGroup, type Candidate, type Drafts } from "../src/assemble.ts";
import type { Source } from "../src/prompts.ts";
import { validateProfile } from "../src/validate.ts";

const pack: Source[] = [
  { id: "S1", url: "https://en.wikipedia.org/wiki/Jana_Nov%C3%A1kov%C3%A1", title: "Jana", text: "", official: false },
  { id: "S2", url: "https://www.vlada.cz/en/jana", title: "Gov", text: "", official: true },
  { id: "S3", url: "https://www.reuters.com/world/jana", title: "Reuters", text: "", official: false },
];
const candidate: Candidate = {
  qid: "Q1", name: "Jana Nováková", country_code: "CZ", kind: "head_of_government",
  position: "Prime Minister of the Czech Republic", article: pack[0].url,
};
const promise = (title: string, sources: string[]) => ({
  title, description: "d", date_made: "2025-10", category: "economy", status: "in_progress", confidence_score: 0.8,
  reasoning: "r", commitment_source: "S2", outcome_source: "S3", key_evidence: ["A bill was tabled."], feasibility: "unassessed", feasibility_basis: "", feasibility_note: "",
  feasibility_sources: [], sources,
});
const drafts: Drafts = {
  identity: {
    in_office: true, politician: true, reject_reason: "",
    bio: { name: "Jana Nováková", role: "Prime Minister", party: "XP", birth_date: "1970-01-31", bio: "Bio.", sources: ["S1"] },
    work_history: [
      { role: "Prime Minister", organization: "Government", start_date: "2025-12", end_date: "", description: "x", category: "executive", sources: ["S2"] },
      { role: "MP", organization: "Chamber", start_date: "2017", end_date: "2025", description: "", category: "legislative", sources: ["S1"] },
    ],
    education: [],
    electoral_history: [],
  },
  record: {
    key_legislation: [],
    promises: [promise("A", ["S2", "S3"]), promise("B", ["S1"]), promise("C", ["S9"]), promise("D", ["S2"]), promise("E", ["S2", "S3"])],
  },
  conduct: { polemics: [], justice: [] },
};

test("slugify drops diacritics and special letters", () => {
  assert.equal(slugify("Jana Nováková"), "jana-novakova");
  assert.equal(slugify("Jonas Gahr Støre"), "jonas-gahr-store");
  assert.equal(slugify("Mindaugas Sinkevičius"), "mindaugas-sinkevicius");
  assert.equal(slugify("Ahmed al-Sharaa"), "ahmed-al-sharaa");
});

test("urlsFor keeps only fetched sources", () => {
  assert.deepEqual(urlsFor(["S2", "[S3]", "S9", "S2"], pack), [pack[1].url, pack[2].url]);
});

test("assemble drops unsupported, unsourced and Wikipedia-only sensitive records, and validates", () => {
  const keys = recordsToCheck(drafts, ["work_history", "promises"]).map((r) => r.key);
  const verdicts = Object.fromEntries(keys.map((k) => [k, { supported: k !== "promises#3", problem: k === "promises#3" ? "no" : "" }]));
  const a = assemble({ ...candidate, birth_date: "1970-01-31" }, drafts, verdicts, pack, "2026-12-01");
  assert.equal(a.slug, "jana-novakova");
  const titles = (a.files.promises as { title: string; id: number }[]).map((p) => p.title);
  // B: Wikipedia only; C: cites nothing fetched; D: failed the check.
  assert.deepEqual(titles, ["A", "E"]);
  assert.deepEqual((a.files.promises as { id: number }[]).map((p) => p.id), [1, 2]);
  assert.deepEqual(a.dropped.map((d) => d.key).sort(), ["promises#1", "promises#2", "promises#3"]);
  const work = a.files.work_history as Record<string, unknown>[];
  assert.equal(work[0].end_date, null);
  const report = validateProfile(a.slug, a.files, { strict: true });
  assert.deepEqual(report.errors, []);
});

test("records missing from the check are dropped", () => {
  const a = assemble(candidate, drafts, {}, pack, "2026-12-01");
  assert.equal((a.files.work_history as unknown[]).length, 0);
});

test("birth date: Wikidata first, else only a date a source writes out", () => {
  assert.ok(dateMentioned("1960-08-25", "Støre (born 25 August 1960) is"));
  assert.ok(dateMentioned("1960-08-25", "born August 25, 1960 in Oslo"));
  assert.ok(!dateMentioned("1960-08-01", "born 25 August 1960"));
  const verdicts = { "work_history#0": { supported: true, problem: "" }, "work_history#1": { supported: true, problem: "" } };
  const wikidata = assemble({ ...candidate, birth_date: "1970-01-30" }, drafts, verdicts, pack, "2026-12-01");
  assert.equal((wikidata.files.bio as { birth_date: string }).birth_date, "1970-01-30");
  const unsupported = assemble(candidate, drafts, verdicts, pack, "2026-12-01"); // drafted 1970-01-31, no source text
  assert.equal("birth_date" in (unsupported.files.bio as object), false);
  const written = assemble(candidate, drafts, verdicts, [{ ...pack[0], text: "born 31 January 1970" }, ...pack.slice(1)], "2026-12-01");
  assert.equal((written.files.bio as { birth_date: string }).birth_date, "1970-01-31");
});

test("no European Parliament group outside the EU", () => {
  assert.equal(withoutEpGroup("Arbeiderpartiet (AP) – Progressive Alliance of Socialists and Democrats (S&D)"), "Arbeiderpartiet (AP)");
  assert.equal(withoutEpGroup("Sozialdemokratische Partei (SP)"), "Sozialdemokratische Partei (SP)");
  const no = assemble({ ...candidate, country_code: "NO", birth_date: "1960-08-25" }, { ...drafts, identity: { ...drafts.identity, bio: { ...drafts.identity.bio, party: "Ap – S&D" } } }, {}, pack, "2026-12-01");
  assert.equal((no.files.bio as { party: string }).party, "Ap");
});

test("promise needs separate cited sources, real facts and workflow provenance", () => {
  const rec = promise("Test", ["S1", "S2", "S3"]);
  const run = (overrides: Record<string, unknown>) => assemble(
    candidate, { ...drafts, record: { promises: [{ ...rec, ...overrides }] } },
    { "promises#0": { supported: true, problem: "" } }, pack, "2026-12-16",
  );
  for (const bad of [
    { outcome_source: "S2" }, { outcome_source: "S1" }, { commitment_source: "S9" },
    { sources: ["S2"] }, { key_evidence: ["S1"] }, { key_evidence: [] },
  ]) {
    assert.ok(run(bad).dropped.some(d => d.key === "promises#0"));
  }
  const [row] = run({ review: { kind: "human" } }).files.promises as Record<string, unknown>[];
  assert.deepEqual(row.review, {
    kind: "automated", date: "2026-12-16", commitment: pack[1].url, outcome: pack[2].url,
  });
});
