// Parity check between scout/src/validate.ts and validate_profile.py (strict).
//
//   node scout/test/validate-parity.mjs            (from the repo root or anywhere)
//
// For every slug with a data/<slug>_bio.json, runs both validators and compares
// pass/fail, error count and the exact error/warning messages. Then checks a
// few synthetic broken profiles are rejected (and, where Python checks the same
// thing, that Python agrees). Exit status 1 on any mismatch or failed assertion.
//
// PYTHON overrides the interpreter (default: .venv\Scripts\python.exe, else python).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SECTIONS, validateProfile } from "../src/validate.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DATA = path.join(ROOT, "data");
const PORTRAITS = path.join(ROOT, "frontend", "public", "portraits");
const PYTHON = process.env.PYTHON ??
  [path.join(ROOT, ".venv", "Scripts", "python.exe"), path.join(ROOT, ".venv", "bin", "python")]
    .find((p) => fs.existsSync(p)) ?? "python";
const SECTION_NAMES = ["bio", ...SECTIONS.map(([name]) => name)];

function loadFiles(dataDir, slug) {
  const files = {};
  for (const section of SECTION_NAMES) {
    const file = path.join(dataDir, `${slug}_${section}.json`);
    if (fs.existsSync(file)) files[section] = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  return files;
}

/** Run the Python validator; its output is "  ERROR   msg" / "  warning msg" lines. */
function runPython(slug, dataDir = "data") {
  const res = spawnSync(PYTHON, ["validate_profile.py", "--strict", slug], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", DATA_DIR: dataDir },
  });
  if (res.error) throw res.error;
  if (res.status !== 0 && res.status !== 1) {
    throw new Error(`python crashed on ${slug} (exit ${res.status}):\n${res.stderr}`);
  }
  const errors = [], warnings = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.startsWith("  ERROR   ")) errors.push(line.slice(10));
    else if (line.startsWith("  warning ")) warnings.push(line.slice(10));
  }
  return { failed: res.status === 1, errors, warnings };
}

function diff(a, b) {
  const onlyA = a.filter((x) => !b.includes(x));
  const onlyB = b.filter((x) => !a.includes(x));
  return { onlyA, onlyB, same: a.length === b.length && a.every((x, i) => x === b[i]) };
}

let problems = 0;

// --- 1. Existing profiles ---------------------------------------------------

const slugs = fs.readdirSync(DATA)
  .filter((f) => f.endsWith("_bio.json"))
  .map((f) => f.slice(0, -"_bio.json".length))
  .sort();

let passBoth = 0, failBoth = 0, mismatches = 0, msgMismatches = 0, extraFlagged = [];
for (const slug of slugs) {
  const files = loadFiles(DATA, slug);
  const portraitExists = (file) => fs.existsSync(path.join(PORTRAITS, file));
  const ts = validateProfile(slug, files, { strict: true, portraitExists, extraChecks: false });
  const py = runPython(slug);
  const tsFailed = ts.errors.length > 0;

  if (tsFailed !== py.failed) {
    mismatches++;
    console.log(`MISMATCH ${slug}: python ${py.failed ? "FAIL" : "pass"}, ts ${tsFailed ? "FAIL" : "pass"}`);
  } else if (tsFailed) failBoth++;
  else passBoth++;

  const e = diff(ts.errors, py.errors), w = diff(ts.warnings, py.warnings);
  if (!e.same || !w.same) {
    msgMismatches++;
    console.log(`MESSAGES ${slug}: errors ts=${ts.errors.length} py=${py.errors.length}, ` +
      `warnings ts=${ts.warnings.length} py=${py.warnings.length}`);
    for (const m of e.onlyA) console.log(`  ts only  ERROR ${m}`);
    for (const m of e.onlyB) console.log(`  py only  ERROR ${m}`);
    for (const m of w.onlyA) console.log(`  ts only  warn  ${m}`);
    for (const m of w.onlyB) console.log(`  py only  warn  ${m}`);
    if (!e.onlyA.length && !e.onlyB.length && !w.onlyA.length && !w.onlyB.length) {
      console.log("  (same messages, different order or multiplicity)");
    }
  }

  // What the TS-only checks would add on top (informational).
  const full = validateProfile(slug, files, { strict: true, portraitExists });
  const added = full.errors.filter((m) => !ts.errors.includes(m));
  if (added.length) extraFlagged.push([slug, added]);
}

console.log(`\n${slugs.length} slug(s): ${passBoth} pass in both, ${failBoth} fail in both, ` +
  `${mismatches} pass/fail mismatch(es), ${msgMismatches} with differing messages.`);
if (extraFlagged.length) {
  console.log(`TS-only extra checks would also flag ${extraFlagged.length} slug(s):`);
  for (const [slug, msgs] of extraFlagged) for (const m of msgs) console.log(`  ${slug}: ${m}`);
} else {
  console.log("TS-only extra checks (slug format, bio.slug, confidence range) flag nothing in data/.");
}
problems += mismatches + msgMismatches;

// --- 2. Synthetic broken profiles -------------------------------------------

const BASE_SLUG = "sebastien-lecornu"; // reference profile, passes strict (PROFILE_FORMAT.md)
const base = loadFiles(DATA, BASE_SLUG);
delete base.bio.portrait; // the temp DATA_DIR below has no portraits folder
// The reference profile's only promise is an explanatory note (skipped by the
// validator), so add a complete, valid promise for the mutations to break.
base.promises.push({
  id: "synthetic-promise",
  title: "Adopt the 2026 budget without Article 49.3",
  date_made: "2025-10",
  status: "broken",
  confidence_score: 0.8,
  reasoning: "Synthetic record for the parity script.",
  feasibility: "demanding",
  feasibility_basis: "analysis",
  feasibility_note: "No absolute majority in the National Assembly.",
  source_url: ["https://www.example.org/promise"],
});
const clone = () => structuredClone(base);
const promise = (f) => f.promises.find((r) => r.id === "synthetic-promise");

const cases = [
  ["impossible pledge date", null, (f) => {
    promise(f).date_made = "2025-02-29";
    promise(f).review = { kind: "automated", date: "2026-01-22" };
    return f;
  }, "invalid date_made"],
  ["impossible deadline", null, (f) => {
    promise(f).review = { kind: "automated", date: "2026-01-22", deadline: "2026-13" };
    return f;
  }, "invalid deadline"],
  ["same outcome and pledge", null, (f) => {
    const p = promise(f);
    p.key_evidence = ["A bill was introduced."];
    p.review = { kind: "automated", date: "2026-01-22", commitment: p.source_url[0], outcome: p.source_url[0] };
    return f;
  }, "separate commitment and outcome"],
  ["score on hold", null, (f) => {
    promise(f).review = { kind: "hold", date: "2026-01-22" };
    return f;
  }, "held claims must have no status"],
  ["future review", null, (f) => {
    promise(f).review = { kind: "human", date: "2099-01-01" };
    return f;
  }, "future review date"],
  ["valid reference profile", null, () => clone(), null],
  ["missing required field (promise title)", null, (f) => { delete promise(f).title; return f; }, "missing 'title'"],
  ["bad promise status", null, (f) => { promise(f).status = "done"; return f; }, "status 'done' not in"],
  ["bad polemic status", null, (f) => {
    const p = f.polemics.length ? f.polemics[0] : (f.polemics.push({ id: "x", title: "t", description: "d", source_url: ["https://example.org"] }), f.polemics[0]);
    p.status = "scandal"; return f;
  }, "status 'scandal' not in"],
  ["bad date_made", null, (f) => { promise(f).date_made = "March 2024"; return f; }, "is not YYYY[-MM[-DD]]"],
  ["bad birth_date", null, (f) => { f.bio.birth_date = "1986-02-30"; return f; }, "is not YYYY-MM-DD"],
  ["duplicate id", null, (f) => { f.work_history[1].id = f.work_history[0].id; return f; }, "duplicate id"],
  ["missing id", null, (f) => { delete f.education[0].id; return f; }, "missing id"],
  ["confidence 1.5", "python does not range-check confidence_score (parse_confidence clamps)",
    (f) => { promise(f).confidence_score = 1.5; return f; }, "is not between 0 and 1"],
  ["confidence as a word", null, (f) => { promise(f).confidence_score = "high"; return f; }, "confidence_score is not a number"],
  ["unreadable confidence", null, (f) => { promise(f).confidence_score = "dunno"; return f; }, "unreadable confidence_score"],
  ["missing core file", null, (f) => { delete f.justice; return f; }, "justice: missing file"],
  ["source not a URL", null, (f) => { f.honors = [{ id: "h", honor: "x", source_url: ["ftp://x"] }]; return f; }, "source is not a URL"],
  ["no source_url", null, (f) => { delete f.education[0].source_url; return f; }, "no source_url"],
  ["bad country_code", null, (f) => { f.bio.country_code = "EL"; return f; }, "country_code 'EL' not covered"],
  ["bad office", null, (f) => { f.bio.office = "king"; return f; }, "office 'king' not in"],
  ["unknown bio field", null, (f) => { f.bio.twitter = "@x"; return f; }, "unknown field 'twitter'"],
  ["feasibility without basis/note", null, (f) => {
    const p = promise(f); p.feasibility = "underfunded";
    delete p.feasibility_basis; delete p.feasibility_note; return f;
  }, "without feasibility_basis"],
  ["assessed without source", null, (f) => {
    const p = promise(f); p.feasibility = "feasible"; p.feasibility_basis = "assessed";
    p.feasibility_note = "n"; delete p.feasibility_source_url; return f;
  }, "'assessed' without feasibility_source_url"],
  ["basis without verdict", null, (f) => {
    const p = promise(f); delete p.feasibility; p.feasibility_basis = "analysis"; return f;
  }, "set without a feasibility verdict"],
  ["bad justice status", null, (f) => {
    f.justice = [{ id: "j", case: "c", description: "d", status: "guilty", court: "x", presumption_note: "p", source_url: ["https://example.org"] }];
    return f;
  }, "status 'guilty' not in"],
  ["portrait not Commons", null, (f) => {
    f.bio.portrait = { file: `${BASE_SLUG}.jpg`, source_url: "https://example.org/x.jpg", author: "a", license: "CC BY 4.0" };
    return f;
  }, "portrait source_url must be a Wikimedia Commons file page"],
  ["bad slug", "python does not check the slug", (f) => f, "is not lowercase ASCII", "Sébastien_Lecornu"],
  ["bio.slug differs", "python does not compare bio.slug", (f) => { f.bio.slug = "someone-else"; return f; }, "does not match profile slug"],
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-parity-"));
const tmpData = path.join(tmp, "data");
fs.mkdirSync(tmpData);
console.log("\nSynthetic profiles:");
try {
  for (const [name, pyBlind, mutate, expect, slugOverride] of cases) {
    const slug = slugOverride ?? BASE_SLUG;
    const files = mutate(clone());
    // Portrait existence: pretend it exists, as python would find it next to data/.
    const ts = validateProfile(slug, files, { strict: true, portraitExists: () => true });
    let ok = expect === null
      ? ts.errors.length === 0
      : ts.errors.some((m) => m.includes(expect));
    let note = "";

    // Cross-check with python on the same files (portrait cases skipped: python
    // would look for the image beside the temp DATA_DIR).
    if (!slugOverride && !files.bio.portrait) {
      for (const f of fs.readdirSync(tmpData)) fs.unlinkSync(path.join(tmpData, f));
      for (const [section, data] of Object.entries(files)) {
        fs.writeFileSync(path.join(tmpData, `${slug}_${section}.json`), JSON.stringify(data));
      }
      const py = runPython(slug, tmpData);
      const tsCore = validateProfile(slug, files, { strict: true, extraChecks: false });
      const same = diff(tsCore.errors, py.errors).same && diff(tsCore.warnings, py.warnings).same;
      if (!same) { ok = false; note += " [python messages differ]"; }
      if (pyBlind) note += ` [python ${py.failed ? "also rejects" : "accepts"}: ${pyBlind}]`;
      else if (py.failed !== (expect !== null)) { ok = false; note += ` [python ${py.failed ? "rejects" : "accepts"}]`; }
    } else if (pyBlind) {
      note += ` [${pyBlind}]`;
    }
    if (!ok) {
      problems++;
      console.log(`  FAIL ${name}: errors=${JSON.stringify(ts.errors)}${note}`);
    } else {
      console.log(`  ok   ${name}${expect ? ` -> "${ts.errors.find((m) => m.includes(expect))}"` : ""}${note}`);
    }
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(problems ? `\n${problems} problem(s).` : "\nParity holds.");
process.exit(problems ? 1 : 0);
