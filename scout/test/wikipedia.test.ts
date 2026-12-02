import assert from "node:assert/strict";
import { test } from "node:test";

import { articleText, careerText, inferRefs, officialMatcher, rankSources, references, refMarkers, sections } from "../src/wikipedia.ts";

const md = [
  "Jump to content",
  "# Jana Novák",
  "Jana Novák is Prime Minister. [\\[1\\]](#cite_note-1)",
  "## Early life",
  "Born in Brno. [\\[2\\]](#cite_note-2)",
  "### Family",
  "Married. [\\[2\\]](#cite_note-2)",
  "## Prime Minister (2025–present)",
  "\\[[edit](https://en.wikipedia.org/w/index.php?title=X&action=edit&section=3 \"Edit\")]",
  "She cut taxes. [\\[3\\]](#cite_note-tax-3) Her [Cabinet](https://en.wikipedia.org/wiki/Cabinet) agreed. [\\[4\\]](#cite_note-4)",
  "### Economy",
  "Budget passed. [\\[5\\]](#cite_note-5)",
  "## References",
  "1. [↑](#cite_ref-1) [\"Profile\"](https://www.vlada.cz/en/jana) Government. Retrieved 2026.",
  "2. [↑](#cite_ref-2) [\"Childhood\"](https://www.idnes.cz/x) 2001.",
  "3. [↑](#cite_ref-tax_3-0) [\"Taxes cut\"](https://www.reuters.com/a) Reuters. 3 March 2026. [Archived](https://web.archive.org/web/2026/https://www.reuters.com/a)",
  "4. [↑](#cite_ref-4) [\"Cabinet\"](https://en.wikipedia.org/wiki/Cabinet) only a wiki link.",
  "5. [↑](#cite_ref-5) [\"Budget\"](https://www.reuters.com/b) 2025. ",
].join("\r\n");

test("sections: lead scored, private sections dropped, current office boosted", () => {
  const all = sections(md);
  const by = Object.fromEntries(all.map((s) => [s.heading, s.score]));
  assert.equal(by[""], 0); // page chrome above the title
  assert.equal(by["Jana Novák"], 4);
  assert.equal(by["Early life"], 0);
  assert.equal(by["Family"], 0);
  assert.equal(by["Prime Minister (2025–present)"], 5);
  assert.equal(by["Economy"], 5);
  const { text } = articleText(all, 10_000);
  assert.ok(!text.includes("Born in Brno"));
  assert.ok(text.includes("She cut taxes.") && text.includes("Her Cabinet agreed."));
  assert.ok(!text.includes("[edit]") && !text.includes("cite_note"));
});

test("references: original URL over archive, wiki-only references skipped", () => {
  const refs = references(md);
  assert.equal(refs.get(3)?.url, "https://www.reuters.com/a");
  assert.equal(refs.get(3)?.year, 2026);
  assert.equal(refs.has(4), false);
});

test("rankSources: cited by chosen sections, allowlisted, official and recent first", () => {
  const { chosen } = articleText(sections(md), 10_000);
  const official = officialMatcher({ patterns: [], countries: { CZ: { domains: { "vlada.cz": {} } } } });
  const ranked = rankSources(chosen, references(md), (h) => h !== "idnes.cz", official, 2026);
  assert.deepEqual(ranked.map((r) => r.url), ["https://www.vlada.cz/en/jana", "https://www.reuters.com/a", "https://www.reuters.com/b"]);
  assert.equal(ranked[0].official, true);
});

test("footnote markers are kept as [Rn] and parsed back", () => {
  const { text } = articleText(sections(md), 10_000);
  assert.ok(text.includes("She cut taxes. [R3]"));
  assert.deepEqual(refMarkers(["R3", "[R12]", "r3", "x", 4]), [3, 12, 4]);
});

test("careerText keeps every non-private section, trimmed, in article order", () => {
  const career = careerText(sections(md), 10_000, 12);
  assert.ok(career.startsWith("# Jana Novák"));
  assert.ok(career.includes("## Prime Minister (2025–present)") && career.includes("### Economy"));
  assert.ok(!career.includes("Early life") && career.includes(" …"));
});

test("inferRefs takes the footnotes of the clearly matching paragraph only", () => {
  const s1 = "She promised to cut income taxes for families. Parliament approved the income tax cut in March. [R3] [R5]\n\nShe visited Brussels for talks on farming subsidies. [R9]";
  assert.deepEqual(inferRefs({ title: "Cut income taxes for families", description: "Income tax cut approved by parliament", sources: ["S1"] }, s1), ["R3", "R5"]);
  assert.deepEqual(inferRefs({ title: "Build a new airport", description: "Airport construction in the north", sources: ["S1"] }, s1), []);
});
