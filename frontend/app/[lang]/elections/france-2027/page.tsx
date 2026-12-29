import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { PoliticianSummary } from "@/lib/api";
import { listPoliticians } from "@/lib/data";
import PortraitImage from "@/components/PortraitImage";
import SourceLinks from "@/components/SourceLinks";
import { getDictionary, type Dictionary } from "../../dictionaries";
import { FRANCE_2027, surname, type Candidate, type Theme } from "@/lib/elections";
import { isLocale, localePath, type Locale } from "@/lib/i18n/config";
import { fmt, formatDate, plural } from "@/lib/i18n/format";
import { alternatesFor } from "@/lib/i18n/metadata";

export const dynamic = "force-dynamic";

const PATH = "/elections/france-2027";

type Props = {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ theme?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const t = (await getDictionary(lang)).election;
  return {
    title: `${t.title} · kept.vote`,
    description: t.intro,
    alternates: alternatesFor(lang, PATH),
  };
}

type Entry = Candidate & { slug: string; profile: PoliticianSummary | undefined };

export default async function FrenchElectionPage({ params, searchParams }: Props) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  const t = dict.election;

  // Portraits and profile links come from the database; the page still works
  // without it, because the election data ships with the site.
  let politicians: PoliticianSummary[] = [];
  try {
    politicians = await listPoliticians(lang);
  } catch {
    politicians = [];
  }
  const profiles = new Map(politicians.map((p) => [p.id, p]));

  const requested = (await searchParams).theme;
  const theme =
    typeof requested === "string" && requested in t.themes ? (requested as Theme) : null;

  const collator = new Intl.Collator("fr");
  const entries: Entry[] = Object.entries(FRANCE_2027.candidates)
    .map(([slug, c]) => ({ ...c, slug, profile: profiles.get(slug) }))
    .sort((a, b) => collator.compare(surname(a.name), surname(b.name)));
  const by = (status: Candidate["status"]) => entries.filter((c) => c.status === status);
  const used = new Set(entries.flatMap((c) => c.proposals.map((p) => p.theme)));
  const themes = (Object.keys(t.themes) as Theme[]).filter((key) => used.has(key));
  const french = lang === "fr";
  const { facts, others } = FRANCE_2027;

  return (
    <div className="mx-auto max-w-5xl px-4 pb-12">
      <nav className="pt-8 text-sm text-slate-500">
        <Link href={localePath(lang)} className="hover:text-slate-700">
          {dict.header.politicians}
        </Link>
      </nav>
      <section className="py-6">
        <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          {t.title}
        </h1>
        <p className="mt-3 max-w-2xl text-lg leading-relaxed text-slate-600">{t.intro}</p>
        <p className="mt-4 max-w-2xl rounded-md bg-sky-50 px-3 py-2 text-sm leading-relaxed text-sky-900 ring-1 ring-inset ring-sky-600/20">
          {t.noVerdict} {t.evidenceNote}
        </p>
        <p className="mt-2 text-xs text-slate-500">
          {fmt(t.asOf, { date: formatDate(FRANCE_2027.updated, lang) ?? FRANCE_2027.updated })}
        </p>
      </section>

      {facts.length > 0 && (
        <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">{t.keyDates}</h2>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">
            {facts.map((fact) => (
              <li key={fact.key} className="text-sm leading-relaxed text-slate-700">
                <span lang={french && fact.text_fr ? "fr" : "en"}>
                  {(french && fact.text_fr) || fact.text}
                </span>
                <SourceLinks urls={[fact.source_url]} dict={dict} lang={lang} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {themes.length > 0 && (
        <nav aria-label={t.themeFilter} className="mb-8">
          <ul className="flex flex-wrap gap-2">
            {[null, ...themes].map((key) => {
              const active = key === theme;
              return (
                <li key={key ?? "all"}>
                  <Link
                    href={localePath(lang, PATH) + (key ? `?theme=${key}` : "")}
                    scroll={false}
                    aria-current={active ? "page" : undefined}
                    className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    {key ? t.themes[key] : t.allThemes}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      <Group id="declared" title={t.declared} entries={by("declared")} theme={theme} lang={lang} dict={dict} />
      <Group id="potential" title={t.potential} entries={by("potential")} theme={theme} lang={lang} dict={dict} />
      <Group id="withdrawn" title={t.withdrawn} entries={by("withdrawn")} theme={theme} lang={lang} dict={dict} />

      {others.names.length > 0 && (
        <section aria-labelledby="others" className="mt-10">
          <h2 id="others" className="text-lg font-semibold text-slate-900">
            {t.others}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {t.othersNote} {fmt(t.asOf, { date: formatDate(others.date, lang) ?? others.date })}
          </p>
          <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm text-slate-700 sm:grid-cols-2">
            {[...others.names]
              .sort((a, b) => collator.compare(surname(a.name), surname(b.name)))
              .map((o) => (
                <li key={o.name}>
                  {o.name}
                  {o.party && <span className="text-slate-500"> · {o.party}</span>}
                </li>
              ))}
          </ul>
          <SourceLinks urls={[others.source_url]} dict={dict} lang={lang} />
        </section>
      )}
    </div>
  );
}

function Group({
  id,
  title,
  entries,
  theme,
  lang,
  dict,
}: {
  id: string;
  title: string;
  entries: Entry[];
  theme: Theme | null;
  lang: Locale;
  dict: Dictionary;
}) {
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby={id} className="mt-10 first-of-type:mt-0">
      <h2 id={id} className="mb-4 flex items-baseline gap-2 text-lg font-semibold text-slate-900">
        {title}
        <span className="text-sm font-normal tabular-nums text-slate-600">{entries.length}</span>
      </h2>
      <ul className="space-y-4">
        {entries.map((c) => (
          <li key={c.slug}>
            <CandidateCard candidate={c} theme={theme} lang={lang} dict={dict} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function CandidateCard({
  candidate: c,
  theme,
  lang,
  dict,
}: {
  candidate: Entry;
  theme: Theme | null;
  lang: Locale;
  dict: Dictionary;
}) {
  const t = dict.election;
  const french = lang === "fr";
  const order = Object.keys(t.themes);
  const shown = c.proposals
    .filter((p) => !theme || p.theme === theme)
    .sort((a, b) => order.indexOf(a.theme) - order.indexOf(b.theme));
  const portrait = c.profile?.portrait;
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-start gap-4">
        <PortraitImage
          portrait={portrait}
          name={c.name}
          pixels={64}
          title={
            portrait
              ? fmt(dict.politician.photoCredit, {
                  author: portrait.author,
                  license: portrait.license,
                  source: "Wikimedia Commons",
                })
              : undefined
          }
          className="h-16 w-16 rounded-full"
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-slate-900">{c.name}</h3>
          <p className="text-sm text-slate-500">{c.party}</p>
          <p
            className="mt-2 text-sm leading-relaxed text-slate-700"
            lang={french && c.statement_fr ? "fr" : "en"}
          >
            {(french && c.statement_fr) || c.statement}
          </p>
          <SourceLinks urls={c.source_url} dict={dict} lang={lang} />
          {c.profile && (
            <Link
              href={localePath(lang, `/politicians/${c.profile.id}`)}
              className="mt-2 inline-block text-sm font-medium text-blue-600 hover:text-blue-700"
            >
              {t.profile} →
            </Link>
          )}
        </div>
      </div>

      {c.proposals.length > 0 && (
        // Closed by default so every candidate takes the same space; a theme
        // filter opens the cards to compare them.
        <details open={theme !== null} key={theme ?? "all"} className="mt-4 border-t border-slate-100 pt-3">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">
            {plural(t.proposals, shown.length, lang)}
          </summary>
          {shown.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">{t.noneOnTheme}</p>
          ) : (
            <ul className="mt-3 space-y-4">
              {shown.map((p) => (
                <li key={p.id} className="text-sm leading-relaxed text-slate-700">
                  <span className="mr-2 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                    {t.themes[p.theme]}
                  </span>
                  <span lang={french ? "fr" : "en"}>{french ? p.original : p.text}</span>
                  <SourceLinks urls={p.source_url} dict={dict} lang={lang} />
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </article>
  );
}
