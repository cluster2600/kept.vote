// Turns checked drafts into the data/<slug>_*.json files of docs/PROFILE_FORMAT.md.
// Pure functions: tested in test/assemble.test.ts.

import type { Source } from "./prompts.ts";

export const COUNTRY_NAMES: Record<string, string> = {
  AT: "Austria", BE: "Belgium", BG: "Bulgaria", HR: "Croatia", CY: "Cyprus", CZ: "Czechia", DK: "Denmark",
  EE: "Estonia", FI: "Finland", FR: "France", DE: "Germany", GR: "Greece", HU: "Hungary", IE: "Ireland",
  IT: "Italy", LV: "Latvia", LT: "Lithuania", LU: "Luxembourg", MT: "Malta", NL: "Netherlands", PL: "Poland",
  PT: "Portugal", RO: "Romania", SK: "Slovakia", SI: "Slovenia", ES: "Spain", SE: "Sweden", CH: "Switzerland",
  NO: "Norway", LB: "Lebanon", SY: "Syria", IL: "Israel", PS: "Palestine",
};

const SPECIAL: Record<string, string> = { ø: "o", ł: "l", đ: "d", ß: "ss", æ: "ae", œ: "oe", þ: "th", ı: "i", ð: "d" };

/** The person's usual name, ASCII, lowercase, hyphenated (diacritics dropped). */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[øłđßæœþıð]/g, (c) => SPECIAL[c] ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface Candidate {
  qid: string;
  name: string;
  country_code: string;
  kind: "head_of_state" | "head_of_government" | "minister";
  position: string | null;
  article: string;
}

type Rec = Record<string, unknown> & { sources?: unknown };
export interface Drafts {
  identity: { in_office: boolean; politician: boolean; reject_reason: string; bio: Rec } & Record<string, Rec[] | unknown>;
  record: Record<string, Rec[]>;
  conduct: Record<string, Rec[]>;
}
/** "section#index" -> supported? (records missing from the map were not checked and are dropped) */
export type Verdicts = Record<string, { supported: boolean; problem: string }>;

const WIKIPEDIA = /(^|\.)wikipedia\.org$/;
const NEEDS_NON_WIKIPEDIA = new Set(["promises", "polemics", "justice"]);
const SECTION_GROUP: Record<string, keyof Drafts> = {
  work_history: "identity", education: "identity", electoral_history: "identity",
  key_legislation: "record", promises: "record", polemics: "conduct", justice: "conduct",
};
export const SECTIONS = Object.keys(SECTION_GROUP);

function host(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Source ids -> URLs, keeping only ids that exist in the pack. */
export function urlsFor(ids: unknown, pack: Source[]): string[] {
  const byId = new Map(pack.map((s) => [s.id, s.url]));
  const list = Array.isArray(ids) ? ids : [];
  return [...new Set(list.map((id) => byId.get(String(id).trim().replace(/^\[|\]$/g, ""))).filter((u): u is string => !!u))];
}

export interface Assembled {
  slug: string;
  files: Record<string, unknown>;
  dropped: { key: string; reason: string }[];
  urls: string[];
}

export function assemble(c: Candidate, drafts: Drafts, verdicts: Verdicts, pack: Source[]): Assembled {
  const dropped: { key: string; reason: string }[] = [];
  const urls = new Set<string>();
  const b = drafts.identity.bio as Rec;
  const name = String(b.name || c.name).trim();
  const slug = slugify(name);
  const bioUrls = urlsFor(b.sources, pack);
  bioUrls.forEach((u) => urls.add(u));

  const bio: Record<string, unknown> = {
    name,
    country: COUNTRY_NAMES[c.country_code] ?? c.country_code,
    country_code: c.country_code,
    office: c.kind,
    role: String(b.role || c.position || "").trim(),
    content_lang: "en",
    party: String(b.party || "Independent").trim(),
    birth_date: /^\d{4}-\d{2}-\d{2}$/.test(String(b.birth_date)) ? b.birth_date : undefined,
    bio: String(b.bio || "").trim(),
  };
  if (bio.birth_date === undefined) delete bio.birth_date;
  const files: Record<string, unknown> = { bio };

  for (const section of SECTIONS) {
    const raw = (drafts[SECTION_GROUP[section]] as Record<string, unknown>)[section];
    const out: Record<string, unknown>[] = [];
    (Array.isArray(raw) ? (raw as Rec[]) : []).forEach((rec, i) => {
      const key = `${section}#${i}`;
      const v = verdicts[key];
      if (!v?.supported) return void dropped.push({ key, reason: v?.problem || "not confirmed by the check" });
      const source_url = urlsFor(rec.sources, pack);
      if (!source_url.length) return void dropped.push({ key, reason: "cites no fetched source" });
      if (NEEDS_NON_WIKIPEDIA.has(section) && source_url.every((u) => WIKIPEDIA.test(host(u)))) {
        return void dropped.push({ key, reason: "only Wikipedia" });
      }
      const clean = tidy(section, rec, pack);
      out.push({ id: out.length + 1, ...clean, source_url });
      source_url.forEach((u) => urls.add(u));
      for (const u of (clean.feasibility_source_url as string[] | undefined) ?? []) urls.add(u);
    });
    files[section] = out;
  }
  return { slug, files, dropped, urls: [...urls] };
}

/** Section-specific clean-up: drop empty optional fields, map ids, fix shapes. */
function tidy(section: string, rec: Rec, pack: Source[]): Record<string, unknown> {
  const r: Record<string, unknown> = { ...rec };
  delete r.sources;
  if (section === "work_history") r.end_date = r.end_date ? r.end_date : null;
  if (section === "promises") {
    const feasibilitySources = urlsFor(r.feasibility_sources, pack);
    delete r.feasibility_sources;
    const score = Number(r.confidence_score);
    r.confidence_score = Number.isFinite(score) ? Math.min(1, Math.max(0, Math.round(score * 100) / 100)) : 0.5;
    if (!r.feasibility || r.feasibility === "unassessed") {
      r.feasibility = "unassessed";
      delete r.feasibility_basis;
      delete r.feasibility_note;
    } else {
      if (feasibilitySources.length) r.feasibility_source_url = feasibilitySources;
      if (!r.feasibility_basis) r.feasibility_basis = "analysis";
    }
  }
  if (section === "polemics" || section === "justice") {
    if (r.confidence_score !== undefined) {
      const score = Number(r.confidence_score);
      if (Number.isFinite(score)) r.confidence_score = Math.min(1, Math.max(0, Math.round(score * 100) / 100));
      else delete r.confidence_score;
    }
  }
  for (const [k, v] of Object.entries(r)) {
    if (k === "end_date") continue;
    if (v === "" || v === null || (Array.isArray(v) && v.length === 0)) delete r[k];
  }
  return r;
}

/** The records the check pass reviews, keyed "section#index". */
export function recordsToCheck(drafts: Drafts, sections: readonly string[]) {
  const out: { key: string; record: unknown; sources: string[] }[] = [];
  for (const section of sections) {
    const raw = (drafts[SECTION_GROUP[section]] as Record<string, unknown>)[section];
    (Array.isArray(raw) ? (raw as Rec[]) : []).forEach((rec, i) => {
      const { sources, ...record } = rec;
      out.push({ key: `${section}#${i}`, record, sources: Array.isArray(sources) ? sources.map(String) : [] });
    });
  }
  return out;
}
