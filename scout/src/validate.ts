/**
 * TypeScript port of `validate_profile.py` (and the parts of `profile_format.py`
 * it uses), for validating auto-generated politician profiles in a Worker
 * before they are published. Pure and dependency-free: no filesystem access.
 *
 * Input: `files` maps a section name ("bio", "promises", "work_history", ...,
 * i.e. the part after `<slug>_` without `.json`) to its already-parsed JSON.
 * A missing key (or `undefined`) means the file does not exist.
 *
 * Messages match the Python ones, so `errors`/`warnings` are the same lists
 * `python validate_profile.py [--strict] <slug>` prints for the same data.
 * `scout/test/validate-parity.mjs` checks this against every profile in data/.
 *
 * Python checks that touch the filesystem are fed through `opts`:
 *  - portrait file existing in frontend/public/portraits -> `opts.portraitExists`.
 *    When omitted, that one check is skipped (all other portrait checks run).
 *
 * Checks the Python validator does NOT perform are added on top, unless
 * `opts.extraChecks === false` (the parity script turns them off):
 *  - slug is lowercase ASCII words joined by hyphens (PROFILE_FORMAT.md);
 *  - bio `slug`, when present, equals the profile slug;
 *  - numeric `confidence_score` lies within [0, 1] (Python clamps silently).
 *
 * Known, unavoidable divergences from Python (none occur in data/):
 *  - Python's json accepts NaN/Infinity literals, JSON.parse does not (the
 *    caller parses, so this only matters for how files are read).
 *  - JSON.parse turns `1.0` into `1`, so ids `1` and `1.0` (distinct strings
 *    "1" and "1.0" in Python) collide here, and float formatting in messages
 *    can differ for such values.
 *  - Where Python would crash (unhashable list/object compared against a set
 *    of allowed values, non-string portrait license), this reports an error.
 */

export interface ValidateOptions {
  /** Treat legacy problems as errors. Required for new profiles. */
  strict: boolean;
  /**
   * Whether `frontend/public/portraits/<file>` exists. Python checks the disk;
   * a Worker would check its bucket/manifest. Omitted: check skipped.
   */
  portraitExists?: (file: string) => boolean;
  /** Run the checks beyond the Python validator (default true). */
  extraChecks?: boolean;
}

export interface ValidationReport {
  errors: string[];
  warnings: string[];
}

// --- profile_format.py -------------------------------------------------------

export const CORE_SECTIONS = new Set([
  "promises", "polemics", "justice", "work_history", "education",
  "electoral_history", "key_legislation",
]);

export const OFFICES = new Set([
  "head_of_state", "head_of_government", "minister", "legislator", "mayor",
  "regional_executive", "party_leader", "judge", "other",
]);

// --- validate_profile.py constants ------------------------------------------

export const COUNTRY_CODES = new Set([
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR",
  "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO",
  "SE", "SI", "SK", "CH", "NO", "LB", "SY", "IL", "PS",
]);

export const CONTENT_LANGS = new Set([
  "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr",
  "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv",
  "nb", "rm",
]);

const BIO_FIELDS = new Set([
  "name", "country", "country_code", "office", "role", "content_lang",
  "party", "birth_date", "bio",
]);

/** section -> [canonical fields, required fields]. Order matters (report order). */
export const SECTIONS: ReadonlyArray<[string, Set<string>, Set<string>]> = [
  ["promises",
    new Set(["title", "description", "date_made", "category", "status",
      "confidence_score", "reasoning", "key_evidence", "feasibility", "review",
      "feasibility_basis", "feasibility_note", "feasibility_source_url"]),
    new Set(["title", "date_made", "status", "confidence_score", "reasoning"])],
  ["polemics",
    new Set(["title", "period", "category", "description", "status",
      "confidence_score", "key_facts"]),
    new Set(["title", "description", "status"])],
  ["justice",
    new Set(["case", "period", "type", "description", "status", "outcome",
      "court", "presumption_note", "key_facts"]),
    new Set(["case", "description", "status", "court", "presumption_note"])],
  ["work_history",
    new Set(["role", "organization", "start_date", "end_date", "description", "category"]),
    new Set(["role", "organization", "start_date"])],
  ["education",
    new Set(["institution", "qualification", "field", "years", "detail"]),
    new Set(["institution"])],
  ["electoral_history",
    new Set(["election", "date", "role_sought", "result", "vote_share",
      "opponent", "detail"]),
    new Set(["election", "date", "result"])],
  ["key_legislation",
    new Set(["law_name", "year", "area", "description", "significance"]),
    new Set(["law_name", "year", "description"])],
  ["honors", new Set(["honor", "awarded_by", "year", "detail"]), new Set(["honor"])],
  ["companies",
    new Set(["entity", "role", "ownership_stake", "period", "status", "detail"]),
    new Set(["entity", "role"])],
  ["interests",
    new Set(["item", "type", "period", "value", "detail", "status"]),
    new Set(["item"])],
  ["finances",
    new Set(["year", "type", "label", "amount", "detail"]),
    new Set(["year", "type", "label"])],
  ["net_worth_timeline",
    new Set(["year", "declared_net_worth", "note", "status"]),
    new Set(["year", "declared_net_worth"])],
  ["real_estate",
    new Set(["property", "location", "transaction_type", "date", "value",
      "detail", "status"]),
    new Set(["property"])],
  ["stocks_portfolio",
    new Set(["holding", "type", "value", "as_of", "detail", "status"]),
    new Set(["holding"])],
];

export const PROMISE_STATUSES = new Set(["kept", "in_progress", "compromise", "broken", "no_action"]);

export const FEASIBILITY = new Set([
  "feasible", "demanding", "underfunded", "outside_competence",
  "legally_blocked", "arithmetically_impossible", "unassessed",
]);

export const FEASIBILITY_BASIS = new Set(["assessed", "analysis"]);

const ASSET_STATUSES = new Set(["declared", "estimated", "historical", "divested", "none"]);

/** [section, field, allowed], in the Python dict's order. */
const ENUMS: ReadonlyArray<[string, string, Set<string>]> = [
  ["promises", "status", PROMISE_STATUSES],
  ["promises", "feasibility", FEASIBILITY],
  ["promises", "feasibility_basis", FEASIBILITY_BASIS],
  ["polemics", "status", new Set(["no_charges", "ongoing", "resolved", "judicial", "political"])],
  ["justice", "status", new Set([
    "ongoing", "appeal_pending", "convicted", "acquitted", "dismissed",
    "no_charges", "settled", "other",
  ])],
  ["real_estate", "status", ASSET_STATUSES],
  ["stocks_portfolio", "status", ASSET_STATUSES],
  ["net_worth_timeline", "status", ASSET_STATUSES],
];

// Python `re.match(r"^\d{4}(-\d{2}(-\d{2})?)?$")`: `\d` is any Unicode digit
// and `$` also matches before a final newline.
const PARTIAL_DATE = /^\p{Nd}{4}(?:-\p{Nd}{2}(?:-\p{Nd}{2})?)?\n?$/u;

const PORTRAIT_LICENSE =
  /^(?:CC0 1\.0|CC BY(-SA)? \p{Nd}\.\p{Nd}|Public domain|Attribution|Licence Ouverte \p{Nd}\.\p{Nd}|KOGL Type 1|© European Union)$/u;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// --- Python semantics helpers -----------------------------------------------

type Dict = Record<string, unknown>;

function isDict(v: unknown): v is Dict {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Python truthiness of a JSON value. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (isDict(v)) return Object.keys(v).length > 0;
  return true;
}

/** `value in (None, "", [])`. */
function isBlank(v: unknown): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

/** `x in some_set_of_str` (non-strings are never members). */
function inSet(set: Set<string>, v: unknown): boolean {
  return typeof v === "string" && set.has(v);
}

/** Python `str.strip()` emptiness (Python's whitespace set ~ JS trim's). */
function stripEmpty(s: string): boolean {
  return s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/gu, "") === "";
}

function pyFloatRepr(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (!Number.isFinite(n)) return n > 0 ? "inf" : "-inf";
  if (Number.isInteger(n) && Math.abs(n) < 1e16) return String(n);
  // Python repr switches to exponent notation outside [1e-4, 1e16).
  const abs = Math.abs(n);
  if (abs >= 1e16 || abs < 1e-4) {
    const [mant, exp] = n.toExponential().split("e");
    const e = Number(exp);
    return `${mant}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  }
  return String(n);
}

function pyStrRepr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (ch === "\\") out += "\\\\";
    else if (ch === quote) out += "\\" + ch;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (cp < 0x20 || cp === 0x7f) out += "\\x" + cp.toString(16).padStart(2, "0");
    else out += ch;
  }
  return quote + out + quote;
}

/** Python `repr()` of a JSON value. */
function pyRepr(v: unknown): string {
  if (typeof v === "string") return pyStrRepr(v);
  return pyStr(v);
}

/** Python `str()` of a JSON value. */
function pyStr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "string") return v;
  if (typeof v === "number") return pyFloatRepr(v);
  if (Array.isArray(v)) return "[" + v.map(pyRepr).join(", ") + "]";
  if (isDict(v)) {
    return "{" + Object.entries(v).map(([k, x]) => `${pyStrRepr(k)}: ${pyRepr(x)}`).join(", ") + "}";
  }
  return String(v);
}

/** Python `s[:n]` (code points, not UTF-16 units). */
function head(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length <= n ? s : cps.slice(0, n).join("");
}

/** Python `sorted()` of strings (code point order). */
function pySorted(items: Iterable<string>): string[] {
  return Array.from(items).sort((a, b) => {
    const x = Array.from(a), y = Array.from(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
      if (d) return d;
    }
    return x.length - y.length;
  });
}

function sortedRepr(set: Set<string>): string {
  return "[" + pySorted(set).map(pyStrRepr).join(", ") + "]";
}

/** `datetime.date.fromisoformat` acceptance (Python 3.11+). */
function isIsoDate(v: unknown): boolean {
  if (typeof v !== "string") return false;
  let m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v);
  // Mixed separators ("2020-0101") are rejected by Python.
  if (m && (v.length === 10 ? v[4] === "-" && v[7] === "-" : v.length === 8)) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
    const dim = [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    return d <= dim;
  }
  m = /^(\d{4})(-?)W(\d{2})(?:\2([1-7]))?$/.exec(v);
  if (m) {
    const [y, w] = [Number(m[1]), Number(m[3])];
    if (y < 1 || w < 1 || w > 53) return false;
    if (w === 53) {
      const jan1 = new Date(Date.UTC(0, 0, 1));
      jan1.setUTCFullYear(y, 0, 1);
      const dow = jan1.getUTCDay(); // 0=Sun..6=Sat
      if (!(dow === 4 || (dow === 3 && isLeap(y)))) return false;
    }
    return true;
  }
  return false;
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

// Python `float(str)`: optional sign, digits with single underscores between
// them, optional fraction/exponent, or nan/inf/infinity; surrounding whitespace.
const PY_FLOAT =
  /^\s*[+-]?(?:(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?|nan|inf|infinity)\s*$/i;

function fold(text: string): string {
  return text.trim().toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
}

const CONFIDENCE_WORDS: ReadonlyArray<[string[], number]> = [
  [["moyen a eleve", "moyenne-elevee", "moyen-eleve", "medium-high", "medium to high"], 0.7],
  [["tres eleve", "very high"], 0.95],
  [["eleve", "high", "haute", "forte"], 0.85],
  [["moyen", "medium", "moderate"], 0.6],
  [["faible", "low", "basse"], 0.35],
];

/** Port of `profile_format.parse_confidence`: a confidence in [0, 1] or null. */
export function parseConfidence(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "number") return Math.max(0, Math.min(1, value));
  if (typeof value !== "string") return null;
  const text = value.trim();
  const numeric = text.replace(/%+$/, "");
  if (PY_FLOAT.test(numeric)) {
    const s = numeric.trim().replace(/_/g, "").toLowerCase();
    let n = /nan/.test(s) ? NaN : /inf/.test(s) ? (s.startsWith("-") ? -Infinity : Infinity) : Number(s);
    if (text.endsWith("%")) n /= 100;
    return Number.isNaN(n) ? n : Math.max(0, Math.min(1, n));
  }
  const folded = fold(text);
  for (const [prefixes, score] of CONFIDENCE_WORDS) {
    if (prefixes.some((p) => folded.startsWith(p))) return score;
  }
  return null;
}

function sources(value: unknown): string[] {
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) return [];
  return list.filter((v): v is string => typeof v === "string" && !stripEmpty(v));
}

// --- the validator -----------------------------------------------------------

class Report {
  errors: string[] = [];
  warnings: string[] = [];
  strict: boolean;
  constructor(strict: boolean) {
    this.strict = strict;
  }
  error(msg: string): void {
    this.errors.push(msg);
  }
  /** A problem tolerated in existing data but not in new profiles. */
  legacy(msg: string): void {
    (this.strict ? this.errors : this.warnings).push(msg);
  }
}

function has(files: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(files, key) && files[key] !== undefined;
}

function checkBio(slug: string, files: Record<string, unknown>, report: Report, opts: ValidateOptions): void {
  if (!has(files, "bio")) {
    report.legacy("missing bio file");
    return;
  }
  const bio = files.bio;
  if (!isDict(bio)) {
    report.error("bio must be a JSON object");
    return;
  }
  const keys = Object.keys(bio);
  for (const field of pySorted([...BIO_FIELDS].filter((f) => !keys.includes(f)))) {
    report.legacy(`bio: missing '${field}'`);
  }
  for (const field of pySorted(keys.filter((k) => !BIO_FIELDS.has(k) && k !== "slug" && k !== "portrait"))) {
    report.legacy(`bio: unknown field '${field}'`);
  }
  if ("portrait" in bio) checkPortrait(slug, bio.portrait, report, opts);
  if (truthy(bio.country_code) && !inSet(COUNTRY_CODES, bio.country_code)) {
    report.error(`bio: country_code '${pyStr(bio.country_code)}' not covered`);
  }
  if (truthy(bio.office) && !inSet(OFFICES, bio.office)) {
    report.error(`bio: office '${pyStr(bio.office)}' not in ${sortedRepr(OFFICES)}`);
  }
  if (truthy(bio.content_lang) && !inSet(CONTENT_LANGS, bio.content_lang)) {
    report.error(`bio: content_lang '${pyStr(bio.content_lang)}' not a UI locale`);
  }
  if (truthy(bio.birth_date) && !isIsoDate(bio.birth_date)) {
    report.legacy(`bio: birth_date '${pyStr(bio.birth_date)}' is not YYYY-MM-DD`);
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkPortrait(slug: string, portrait: unknown, report: Report, opts: ValidateOptions): void {
  if (!isDict(portrait)) {
    report.error("bio: portrait must be an object");
    return;
  }
  for (const field of ["file", "source_url", "author", "license"]) {
    if (!truthy(portrait[field])) report.error(`bio: portrait missing '${field}'`);
  }
  const file = truthy(portrait.file) ? portrait.file : "";
  if (truthy(file)) {
    const ok = typeof file === "string" &&
      new RegExp(`^${escapeRegExp(slug)}\\.(jpg|png|webp)$`, "u").test(file);
    if (!ok) {
      report.error(`bio: portrait file '${pyStr(file)}' should be ${slug}.jpg, .png or .webp`);
    } else if (opts.portraitExists && !opts.portraitExists(file as string)) {
      report.error(`bio: portrait file frontend/public/portraits/${file} not found`);
    }
  }
  const license = portrait.license;
  if (truthy(license) && !(typeof license === "string" && PORTRAIT_LICENSE.test(license))) {
    report.error(`bio: portrait license '${pyStr(license)}' is not one harvest.py accepts`);
  }
  if (truthy(portrait.source_url) &&
      !pyStr(portrait.source_url).startsWith("https://commons.wikimedia.org/wiki/File:")) {
    report.error("bio: portrait source_url must be a Wikimedia Commons file page");
  }
}

function checkSection(
  section: string, canonical: Set<string>, required: Set<string>,
  files: Record<string, unknown>, report: Report, extra: boolean,
): void {
  if (!has(files, section)) {
    if (CORE_SECTIONS.has(section)) report.legacy(`${section}: missing file`);
    return;
  }
  const records = files[section];
  if (!Array.isArray(records)) {
    report.error(`${section}: must be a JSON array`);
    return;
  }
  const seen = new Set<string>();
  records.forEach((record: unknown, index: number) => {
    let where = `${section}[${index}]`;
    if (!isDict(record)) {
      report.error(`${where}: not an object`);
      return;
    }
    const keys = Object.keys(record);
    if (section === "promises" && keys.every((k) => k === "id" || k === "note" || k === "source_url")) {
      return; // explanatory note: the importer skips it
    }
    const rid = record.id;
    if (rid === null || rid === undefined || stripEmpty(pyStr(rid))) {
      report.error(`${where}: missing id`);
    } else if (seen.has(pyStr(rid))) {
      report.error(`${where}: duplicate id '${pyStr(rid)}'`);
    } else {
      seen.add(pyStr(rid));
      where = `${section}[${pyStr(rid)}]`;
    }
    for (const field of pySorted(keys.filter((k) => !canonical.has(k) && k !== "id" && k !== "source_url"))) {
      report.legacy(`${where}: non-canonical field '${field}'`);
    }
    if (section === "promises") {
      const issue = reviewError(record);
      if (issue) report.error(`${where}: ${issue}`);
    }
    for (const field of pySorted(required)) {
      if (section === "promises" && (record.review as Dict)?.kind === "hold" && ["status", "confidence_score"].includes(field)) continue;
      if (isBlank(record[field])) report.legacy(`${where}: missing '${field}'`);
    }
    const srcs = sources(record.source_url);
    if (srcs.length === 0) report.legacy(`${where}: no source_url`);
    for (const url of srcs) {
      if (url.startsWith("http://")) {
        // Some official and archive sites are http-only; prefer https.
        report.warnings.push(`${where}: http (not https) source: ${head(url, 80)}`);
      } else if (!url.startsWith("https://")) {
        report.error(`${where}: source is not a URL: ${head(url, 80)}`);
      }
    }
    const score = record.confidence_score;
    if (score !== null && score !== undefined) {
      // Python: bool is an int, so True/False pass as numbers.
      if (typeof score !== "number" && typeof score !== "boolean") {
        if (parseConfidence(score) === null) report.error(`${where}: unreadable confidence_score`);
        else report.legacy(`${where}: confidence_score is not a number`);
      } else if (extra && typeof score === "number" && !(score >= 0 && score <= 1)) {
        report.error(`${where}: confidence_score ${pyStr(score)} is not between 0 and 1`);
      }
    }
    for (const [enumSection, field, allowed] of ENUMS) {
      const value = record[field];
      if (enumSection === section && truthy(value) && !inSet(allowed, value)) {
        report.legacy(`${where}: ${field} '${head(pyStr(value), 40)}' not in ${sortedRepr(allowed)}`);
      }
    }
    if (section === "promises") {
      const date = record.date_made;
      if (truthy(date) && !PARTIAL_DATE.test(pyStr(date))) {
        report.legacy(`${where}: date_made '${pyStr(date)}' is not YYYY[-MM[-DD]]`);
      }
      checkFeasibility(record, where, report);
    }
  });
}

/** Same review checks as editorial.py. Historical entries remain readable. */
function reviewError(record: Dict): string | undefined {
  if (!("review" in record)) return;
  const r = record.review;
  if (!isDict(r) || !["human", "automated", "hold"].includes(String(r.kind))) return "unknown review kind";
  const today = new Date().toISOString().slice(0, 10);
  const dayError = (d: unknown) => typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) || !isIsoDate(d)
    ? "expected a YYYY-MM-DD review date" : d > today ? "future review date" : undefined;
  const badDate = dayError(r.date);
  if (badDate) return badDate;
  for (const key of ["title", "date_made", "reasoning"]) {
    if (typeof record[key] !== "string" || !record[key].trim()) return `missing ${key}`;
  }
  for (const key of ["institution", "deadline", "measure"]) {
    if (key in r && typeof r[key] !== "string") return `invalid ${key}`;
  }
  const validPartial = (s: string) => /^\d{4}(-\d{2}(-\d{2})?)?$/.test(s)
    && isIsoDate(s + "-01".repeat(3 - s.split("-").length));
  if (!validPartial(String(record.date_made))) return "invalid date_made";
  if ("deadline" in r && !validPartial(String(r.deadline))) return "invalid deadline";
  if (String(record.date_made) > String(r.date)) return "review predates commitment";
  const changes = "corrections" in r ? r.corrections : [];
  if (!Array.isArray(changes)) return "invalid correction history";
  let last = "";
  for (const change of changes) {
    if (!isDict(change) || typeof change.note !== "string" || !change.note.trim()) return "empty correction";
    const badDay = dayError(change.date);
    if (badDay) return badDay;
    if (String(change.date) < last || String(change.date) > String(r.date)) return "corrections must be chronological and no later than review";
    last = String(change.date);
  }
  if (r.kind === "hold") {
    if (record.status != null || record.confidence_score != null) return "held claims must have no status or confidence";
    return changes.length ? undefined : "held claims require a withdrawal note";
  }
  if (!PROMISE_STATUSES.has(String(record.status))) return "missing or invalid verdict";
  const score = record.confidence_score;
  if (typeof score !== "number" || !(score >= 0 && score <= 1)) return "confidence must be a number from 0 to 1";
  const facts = record.key_evidence;
  if (!Array.isArray(facts) || !facts.length || facts.some(f =>
    typeof f !== "string" || !f.trim() || /^\[?[SR]\d+\]?$/.test(f.trim()))) return "provide concrete evidence instead of source IDs";
  const distinct = new Set<string>();
  for (const role of ["commitment", "outcome"]) {
    const url = r[role];
    if (typeof url !== "string" || !Array.isArray(record.source_url) || !record.source_url.includes(url)) return `missing ${role} citation`;
    let parsed: URL;
    try { parsed = new URL(url); } catch { return `invalid ${role} citation`; }
    const hostname = parsed.hostname.replace(/\.$/, "");
    if (parsed.protocol !== "https:" || !hostname || /(^|\.)wikipedia\.org$/.test(hostname)) return `invalid ${role} citation`;
    distinct.add(hostname + parsed.pathname.replace(/\/+$/, "") + parsed.search);
  }
  if (distinct.size < 2) return "separate commitment and outcome sources required";
}

/**
 * A promise's feasibility fields must hang together: a verdict needs a basis
 * and a note, `assessed` needs the assessment it rests on, `analysis` must cite
 * something.
 */
function checkFeasibility(record: Dict, where: string, report: Report): void {
  const verdict = record.feasibility;
  const basis = record.feasibility_basis;
  const note = record.feasibility_note;
  const cited = sources(record.feasibility_source_url);

  if (!truthy(verdict) || verdict === "unassessed") {
    for (const field of ["feasibility_basis", "feasibility_note", "feasibility_source_url"]) {
      if (!isBlank(record[field])) report.legacy(`${where}: '${field}' set without a feasibility verdict`);
    }
    return;
  }
  const v = pyStr(verdict);
  if (!truthy(basis)) report.legacy(`${where}: feasibility '${v}' without feasibility_basis`);
  if (!truthy(note) || stripEmpty(pyStr(note))) {
    report.legacy(`${where}: feasibility '${v}' without feasibility_note`);
  }
  if (basis === "assessed" && cited.length === 0) {
    report.legacy(`${where}: feasibility_basis 'assessed' without feasibility_source_url`);
  }
  if (basis === "analysis" && cited.length === 0 && sources(record.source_url).length === 0) {
    report.legacy(`${where}: feasibility analysis cites nothing`);
  }
  for (const url of cited) {
    if (!url.startsWith("https://") && !url.startsWith("http://")) {
      report.error(`${where}: feasibility source is not a URL: ${head(url, 80)}`);
    }
  }
}

/**
 * Validate one profile. Same checks, order and messages as
 * `validate_profile.py`; with `strict`, legacy problems are errors. A profile
 * is publishable when `errors` is empty.
 */
export function validateProfile(
  slug: string,
  files: Record<string, unknown>,
  opts: ValidateOptions,
): ValidationReport {
  const report = new Report(opts.strict);
  const extra = opts.extraChecks !== false;
  if (extra) {
    if (!SLUG.test(slug)) {
      report.error(`slug '${slug}' is not lowercase ASCII words joined by hyphens`);
    }
    const bio = files.bio;
    if (isDict(bio) && "slug" in bio && bio.slug !== slug) {
      report.error(`bio: slug '${pyStr(bio.slug)}' does not match profile slug '${slug}'`);
    }
  }
  checkBio(slug, files, report, opts);
  for (const [section, canonical, required] of SECTIONS) {
    checkSection(section, canonical, required, files, report, extra);
  }
  return { errors: report.errors, warnings: report.warnings };
}
