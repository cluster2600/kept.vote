import type { Dictionary } from "@/app/[lang]/dictionaries";
import { fmt } from "@/lib/i18n/format";

/** The strings <BrowserTranslation> shows, formatted on the server with the
 *  profile language's localized name (`{percent}` is filled in the browser). */
export function browserTranslationStrings(dict: Dictionary, language: string) {
  const t = dict.translation;
  return {
    offer: t.browserOffer,
    progress: t.browserProgress,
    translating: t.browserTranslating,
    notice: fmt(t.browserNotice, { language }),
    detail: t.browserDetail,
    failed: fmt(t.browserFailed, { language }),
    showOriginal: fmt(t.showOriginal, { language }),
    showTranslation: t.showTranslation,
  };
}

// Chrome's built-in, on-device Translator API
// (https://developer.chrome.com/docs/ai/translator-api). TypeScript's DOM lib
// doesn't ship these types yet, so a minimal subset is declared here, kept
// local (not global) so a future lib.dom version can't conflict with it.

export type TranslatorAvailability =
  | "unavailable"
  | "downloadable"
  | "downloading"
  | "available";

export interface TranslatorLanguages {
  sourceLanguage: string;
  targetLanguage: string;
}

/** Fires `downloadprogress` events whose `loaded` is a 0–1 fraction. */
export type TranslatorCreateMonitor = EventTarget;

export interface TranslatorCreateOptions extends TranslatorLanguages {
  monitor?: (monitor: TranslatorCreateMonitor) => void;
  signal?: AbortSignal;
}

export interface BrowserTranslator {
  translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy?(): void;
}

export interface TranslatorStatic {
  availability(options: TranslatorLanguages): Promise<TranslatorAvailability>;
  /** Needs a user gesture unless availability() said "available". */
  create(options: TranslatorCreateOptions): Promise<BrowserTranslator>;
}

/** The browser's Translator API, or null when unsupported (or on the server). */
export function getTranslatorApi(): TranslatorStatic | null {
  if (typeof self === "undefined" || !("Translator" in self)) return null;
  const api = (self as unknown as { Translator?: Partial<TranslatorStatic> })
    .Translator;
  return api &&
    typeof api.availability === "function" &&
    typeof api.create === "function"
    ? (api as TranslatorStatic)
    : null;
}

/** Fraction (0–1) carried by a `downloadprogress` event. The spec reports
 *  `loaded` as a fraction with `total` 1; tolerate byte counts too. */
export function progressFraction(event: Event): number | null {
  const { loaded, total } = event as Event & { loaded?: number; total?: number };
  if (typeof loaded !== "number" || !Number.isFinite(loaded)) return null;
  const fraction = typeof total === "number" && total > 1 ? loaded / total : loaded;
  return Math.max(0, Math.min(1, fraction));
}

// Quoted material is evidence and must stay verbatim, so it is cut out before
// translation: straight "…", English “…” and ‘…’, guillemets «…», German/
// Polish „…“ / „…” and single ‚…‘ / ‚…’. A lone apostrophe (’ in "don’t") never
// opens a span, since only the opening marks start one.
const QUOTED = /"[^"]*"|“[^”]*”|«[^»]*»|„[^“”]*[“”]|‚[^‘’]*[‘’]|‘[^’]*’/g;

export interface TextPart {
  text: string;
  quoted: boolean;
}

/** Split text into alternating unquoted / quoted parts (quote marks included
 *  in the quoted part). Joining every part's text gives back the input. */
export function splitQuoted(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(QUOTED)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start), quoted: false });
    parts.push({ text: match[0], quoted: true });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), quoted: false });
  return parts;
}
