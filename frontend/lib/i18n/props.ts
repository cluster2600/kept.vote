import type { Dictionary } from "@/app/[lang]/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import type { BadgeMeta } from "@/lib/api";

/** Props every server-rendered, translated component receives. */
export interface I18nProps {
  dict: Dictionary;
  lang: Locale;
}

/** Language of the profile-data text a component renders: the profile's
 *  source language when untranslated, the UI locale when server-translated.
 *  Set as `lang` on every element holding profile text (never on names,
 *  dates, amounts, links or UI strings), which is also what in-browser
 *  translation (components/BrowserTranslation) uses to find that text. */
export interface TextLangProps {
  textLang?: string;
}

/** Label for a badge: the dictionary entry for its key, else the raw text. */
export function badgeLabel<K extends string>(
  meta: BadgeMeta<K>,
  labels: Record<K, string>,
): string {
  return meta.key ? labels[meta.key] : (meta.raw ?? "");
}
