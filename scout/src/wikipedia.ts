// Reads a Wikipedia article rendered to Markdown by Kitesurf: keeps the
// sections that matter for a kept.vote profile (current office, record,
// positions, controversies, elections) and lists the references those
// sections cite, most relevant first. Pure functions: test/wikipedia.test.ts.

export interface Section {
  heading: string;
  level: number;
  text: string;
  cites: number[];
  score: number;
}

const DROP = /\b(early life|family|personal life|private life|honou?rs|awards|decorations|see also|references|notes|external links|bibliography|further reading|contents|other activities|works|publications|legacy|in popular culture|gallery)\b/i;
const CURRENT = /\b(present|incumbent|20(2[2-9]))\b/i;
const RECORD = /\b(prime minister|premiership|chancellor|president|presidency|government|cabinet|tenure|minister|ministry|mayor|policy|policies|political positions|positions|reforms?|budget|legislation|controvers|scandal|investigation|legal|trial|charges|election|campaign|leader(ship)?)\b/i;
const CITE = /\[\\?\[(\d+)\\?\]\]\(#cite_note-[^)]*\)/g;

/** Body sections (before the reference list), with the citation numbers they use. */
export function sections(source: string): Section[] {
  const markdown = source.replace(/\r\n?/g, "\n");
  const refsAt = markdown.search(/\n#{2}\s*(References|Notes|Citations|Sources)\s*\n/i);
  const body = refsAt > 0 ? markdown.slice(0, refsAt) : markdown;
  const parts = body.split(/\n(?=#{1,4} )/);
  const out: Section[] = [];
  for (const part of parts) {
    const m = part.match(/^(#{1,4}) (.+)\n/);
    const heading = m ? m[2].trim() : "";
    const level = m ? m[1].length : 1;
    const raw = m ? part.slice(m[0].length) : part;
    const cites = [...raw.matchAll(CITE)].map((c) => Number(c[1]));
    // Footnote markers stay as [R12], so a claim can be traced to reference 12.
    const text = raw
      .replace(CITE, "[R$1]")
      .replace(/\\\[\[edit\]\([^)]*\)\]/g, "")
      .replace(/\[([^\]]+)\]\(https?:\/\/[a-z]+\.wikipedia\.org\/[^)]*\)/g, "$1") // wiki links -> text
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!text || heading === "Contents") continue;
    let score = 1;
    if (DROP.test(heading)) score = 0;
    else if (RECORD.test(heading)) score = 3;
    if (score && CURRENT.test(heading)) score += 2;
    out.push({ heading, level, text, cites, score });
  }
  // The lead (under the "# Title" heading) always matters; anything rendered
  // above the title is page chrome.
  const lead = out.findIndex((s) => s.level === 1 && s.heading);
  if (lead >= 0) {
    out.slice(0, lead).forEach((s) => (s.score = 0));
    out[lead].score = 4;
    out[lead].text = out[lead].text.slice(0, 6_000);
  } else if (out[0]) out[0].score = 4;
  // A subsection inherits a dropped or current parent.
  let parent: Section | null = null;
  for (const s of out) {
    if (s.level <= 2) parent = s;
    else if (parent) {
      if (parent.score === 0) s.score = 0;
      else if (CURRENT.test(parent.heading)) s.score = Math.max(s.score, parent.score);
    }
  }
  return out;
}

/** The text sent to the model: best sections first chosen, kept in article order, within `limit` characters. */
export function articleText(all: Section[], limit: number): { text: string; chosen: Section[] } {
  const ranked = all.map((s, i) => ({ s, i })).filter((x) => x.s.score > 0).sort((a, b) => b.s.score - a.s.score || b.i - a.i);
  const keep = new Set<number>();
  let used = 0;
  for (const { s, i } of ranked) {
    const size = s.heading.length + s.text.length + 8;
    if (used + size > limit) continue;
    keep.add(i);
    used += size;
  }
  const chosen = all.filter((_, i) => keep.has(i));
  const text = chosen.map((s) => (s.heading ? `${"#".repeat(s.level)} ${s.heading}\n${s.text}` : s.text)).join("\n\n");
  return { text, chosen };
}

/**
 * The whole career in brief, for the identity sections: every kept section in
 * article order, each cut to `perSection` characters, within `limit`.
 */
export function careerText(all: Section[], limit: number, perSection = 1_500): string {
  const out: string[] = [];
  let used = 0;
  for (const s of all) {
    if (s.score === 0) continue;
    // The lead (under "# Title") carries birth, office and party: keep more of it.
    const cap = s.level === 1 && s.heading ? perSection * 3 : perSection;
    const body = s.text.length > cap ? `${s.text.slice(0, cap)} …` : s.text;
    const block = s.heading ? `${"#".repeat(s.level)} ${s.heading}\n${body}` : body;
    if (used + block.length > limit) break;
    out.push(block);
    used += block.length + 2;
  }
  return out.join("\n\n");
}

const STOP = new Set("about after also against been before being between both could from have into more most only other over said should since such than that their there these they this those through under until were what when where which while will with within would year years government minister prime".split(" "));

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => (w.length >= 4 || /^\d{2,}$/.test(w)) && !STOP.has(w)),
  );
}

/**
 * Footnotes for a record that cites Wikipedia without giving markers: the
 * markers of the paragraph that shares the most words with the record, if the
 * match is clear. The footnoted pages are then checked like any source, so a
 * poor match only means the record is dropped.
 */
export function inferRefs(record: Record<string, unknown>, wikipediaText: string, max = 4): string[] {
  const own = words(Object.entries(record)
    .filter(([k]) => !["sources", "refs", "status", "feasibility", "feasibility_basis", "category"].includes(k))
    .map(([, v]) => (Array.isArray(v) ? v.join(" ") : String(v ?? "")))
    .join(" "));
  if (own.size < 3) return [];
  let best = { score: 0, markers: [] as string[] };
  for (const paragraph of wikipediaText.split(/\n{2,}/)) {
    const markers = [...paragraph.matchAll(/\[R(\d+)\]/g)].map((m) => `R${m[1]}`);
    if (!markers.length) continue;
    const theirs = words(paragraph);
    let score = 0;
    for (const w of own) if (theirs.has(w)) score++;
    if (score > best.score) best = { score, markers };
  }
  return best.score >= Math.max(3, Math.ceil(own.size * 0.25)) ? [...new Set(best.markers)].slice(0, max) : [];
}

/** [R12] markers -> reference numbers. */
export function refMarkers(values: unknown): number[] {
  const list = Array.isArray(values) ? values : [];
  return [...new Set(list.map((v) => Number(String(v).replace(/[^\d]/g, ""))).filter((n) => Number.isInteger(n) && n > 0))];
}

const NOT_SOURCE = /(^|\.)(wikipedia|wikimedia|wikidata|wiktionary|mediawiki|worldcat|wikisource)\.org$|(^|\.)(doi\.org|books\.google\.[a-z.]+|jstor\.org|archive\.today|ghostarchive\.org)$/;

export interface Reference {
  n: number;
  url: string;
  year: number | null;
}

/** Numbered reference list -> the first usable URL of each (the original, not the archive copy). */
export function references(source: string): Map<number, Reference> {
  const markdown = source.replace(/\r\n?/g, "\n");
  const refsAt = markdown.search(/\n#{2}\s*(References|Notes|Citations)\s*\n/i);
  const out = new Map<number, Reference>();
  if (refsAt < 0) return out;
  for (const line of markdown.slice(refsAt).split("\n")) {
    const m = line.match(/^(\d+)\.\s+(.*)$/);
    if (!m) continue;
    const urls = [...m[2].matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((u) => u[1]);
    const url = urls.find((u) => !NOT_SOURCE.test(host(u)) && !/web\.archive\.org/.test(u)) ?? urls.find((u) => /web\.archive\.org/.test(u));
    if (!url) continue;
    const years = [...m[2].matchAll(/\b(19[5-9]\d|20[0-3]\d)\b/g)].map((y) => Number(y[1]));
    out.set(Number(m[1]), { n: Number(m[1]), url, year: years.length ? Math.max(...years) : null });
  }
  return out;
}

export function host(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export interface Ranked {
  url: string;
  host: string;
  official: boolean;
  score: number;
}

/**
 * Sources to fetch, best first: cited by the chosen sections (weighted by the
 * section's score), recent, official; allowlisted only; at most 2 per domain.
 */
export function rankSources(
  chosen: Section[],
  refs: Map<number, Reference>,
  isAllowed: (host: string) => boolean,
  isOfficial: (host: string) => boolean,
  thisYear: number,
): Ranked[] {
  const best = new Map<string, Ranked>();
  for (const s of chosen) {
    for (const n of s.cites) {
      const ref = refs.get(n);
      if (!ref) continue;
      const h = host(ref.url);
      if (!h || NOT_SOURCE.test(h) || !isAllowed(h)) continue;
      const official = isOfficial(h);
      const age = ref.year ? thisYear - ref.year : 10;
      const score = s.score * 2 + (official ? 3 : 0) + (age <= 1 ? 4 : age <= 3 ? 2 : age <= 6 ? 1 : 0);
      const prev = best.get(ref.url);
      if (!prev || prev.score < score) best.set(ref.url, { url: ref.url, host: h, official, score });
    }
  }
  const perDomain = new Map<string, number>();
  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .filter((r) => {
      const n = perDomain.get(r.host) ?? 0;
      perDomain.set(r.host, n + 1);
      return n < 2;
    });
}

/** official.json (harvest/) -> host test: listed domains (and subdomains) or patterns. */
export function officialMatcher(official: { patterns: string[]; countries: Record<string, { domains: Record<string, unknown> }> }) {
  const domains = new Set(Object.values(official.countries).flatMap((c) => Object.keys(c.domains)));
  const patterns = official.patterns.map((p) => new RegExp(`(^|\\.)${p}$`));
  return (h: string) => {
    const parts = h.split(".");
    for (let i = 0; i < parts.length - 1; i++) if (domains.has(parts.slice(i).join("."))) return true;
    return patterns.some((p) => p.test(h));
  };
}
