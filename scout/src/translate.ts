// Server-side translation of profile text with Workers AI, within the free
// daily budget the scout leaves. Produces the same translation memory as
// translate.py (translations/<lang>.json, keyed by sha256(text)[:16]), one
// locale at a time; a locale is committed only once it covers every source
// string, so the site switches it from browser translation to server
// translation in one go. Pure helpers are tested in test/translate.test.ts.

/** Locales in the order they are translated (most readers first; Romansh last: models know it least). */
export const ORDER = [
  "fr", "de", "it", "es", "pl", "nl", "pt", "ro", "cs", "sv", "el", "hu", "bg",
  "da", "fi", "sk", "hr", "lt", "sl", "lv", "et", "nb", "ga", "mt", "rm",
];

/** Same names translate.py gives the model (LANGUAGE_NAMES). */
export const LANGUAGE_NAMES: Record<string, string> = {
  bg: "Bulgarian", cs: "Czech", da: "Danish", de: "German", el: "Greek", es: "Spanish", et: "Estonian",
  fi: "Finnish", fr: "French", ga: "Irish", hr: "Croatian", hu: "Hungarian", it: "Italian", lt: "Lithuanian",
  lv: "Latvian", mt: "Maltese", nb: "Norwegian Bokmål", nl: "Dutch", pl: "Polish", pt: "European Portuguese",
  ro: "Romanian", rm: "Romansh (Rumantsch Grischun)", sk: "Slovak", sl: "Slovenian", sv: "Swedish",
};

/** translate.py's SYSTEM_PROMPT, verbatim. */
export function systemPrompt(lang: string): string {
  const language = LANGUAGE_NAMES[lang];
  return `You translate text for kept.vote, a political accountability site that tracks whether politicians kept their promises. You are given a JSON array of source strings and must return a JSON array of translations into ${language}.

Rules:
1. Return ONLY a JSON array of strings, the same length and order as the input.
2. Translate into ${language}. Use the neutral, factual register of a reference work. Never add, remove, soften or strengthen a claim — these are sourced statements about real people and the wording carries legal weight.
3. Keep anything inside quotation marks in its ORIGINAL language, with its quotation marks. Quotes are evidence from sources and must stay verbatim.
4. Do not translate: personal names, party names and their abbreviations, institution and company names, place names that have no established ${language} form, law and case titles, currency amounts, dates and numbers.
5. Where an institution or office has an established ${language} name, use it and keep the original in parentheses on first mention if the source did.
6. Preserve the exact meaning of hedging and attribution ("prosecutors allege", "according to Le Monde", "as of October 2026"). Attribution must never become an assertion.
7. Preserve leading and trailing whitespace, capitalisation style and any markdown or punctuation structure.
`;
}

// Straight quotes must open and close at word boundaries, so the closing quote
// of one passage and the opening quote of the next aren't read as a passage.
const QUOTES = /(?<![\p{L}\p{N}])"([^"\n]{3,})"(?![\p{L}\p{N}])|“([^”\n]{3,})”|«\s?([^»\n]{3,}?)\s?»|„([^“”\n]{3,})[“”]/gu;

/** Quoted passages (evidence) in a source string. */
export function quotedSpans(text: string): string[] {
  return [...text.matchAll(QUOTES)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4]).trim()).filter((q) => /\p{L}/u.test(q));
}

/** A translation is kept only if it is plausible and every quote survived verbatim. */
export function acceptable(source: string, translated: unknown): translated is string {
  if (typeof translated !== "string" || !translated.trim()) return false;
  const ratio = translated.length / Math.max(1, source.length);
  if (source.length > 20 && (ratio < 0.3 || ratio > 3)) return false;
  return quotedSpans(source).every((q) => translated.includes(q));
}

/** The first JSON array in a model answer (tolerates a code fence or preamble). */
export function parseArray(text: string): unknown[] | null {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Take rows until `maxChars` of source text (at least one row). */
export function takeBatch<T extends { text: string }>(rows: T[], maxChars: number): T[] {
  const out: T[] = [];
  let size = 0;
  for (const row of rows) {
    if (out.length && size + row.text.length > maxChars) break;
    out.push(row);
    size += row.text.length;
  }
  return out;
}

/**
 * translations/<lang>.json exactly as translate.py writes it:
 * json.dumps(memory, ensure_ascii=False, indent=0, sort_keys=True) + "\n".
 */
export function memoryFile(memory: Record<string, string>): string {
  const keys = Object.keys(memory).sort();
  if (!keys.length) return "{}\n";
  return `{\n${keys.map((k) => `${JSON.stringify(k)}: ${pyString(memory[k])}`).join(",\n")}\n}\n`;
}

/** JSON string as Python's json.dumps(ensure_ascii=False) writes it. */
function pyString(value: string): string {
  // JSON.stringify matches Python except that Python escapes U+007F as-is too
  // (neither does) and JS escapes lone surrogates (Python would too, as \udXXX).
  return JSON.stringify(value);
}
