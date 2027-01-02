import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  countryCodeOf,
  NotFoundError,
  type Company,
  type EducationItem,
  type ElectoralHistoryItem,
  type FinanceEntry,
  type Honor,
  type Interest,
  type JusticeCase,
  type KeyLegislationItem,
  type NetWorthPoint,
  type Polemic,
  type Politician,
  type PromiseWithVerification,
  type RealEstate,
  type SourcesResponse,
  type StockHolding,
  type VerificationStatus,
  type WorkHistoryItem,
} from "@/lib/api";
import {
  getPolitician,
  getSources,
  hasTranslations,
  listCompanies,
  listEducation,
  listElectoralHistory,
  listFinances,
  listHonors,
  listInterests,
  listJustice,
  listKeyLegislation,
  listNetWorth,
  listPolemics,
  listPoliticianPromises,
  listRealEstate,
  listStocks,
  listWorkHistory,
} from "@/lib/data";
import PortraitImage from "@/components/PortraitImage";
import TrackRecord from "@/components/TrackRecord";
import PoliticianProfile from "@/components/PoliticianProfile";
import BrowserTranslation from "@/components/BrowserTranslation";
import { browserTranslationStrings } from "@/lib/browser-translator";
import { getDictionary } from "../../dictionaries";
import { isLocale, localePath } from "@/lib/i18n/config";
import { countryName, fmt, languageName, plural, rich } from "@/lib/i18n/format";
import { alternatesFor } from "@/lib/i18n/metadata";
import { LOCAL_IDS } from "@/lib/places/people";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ lang: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, id } = await params;
  return isLocale(lang) ? { alternates: alternatesFor(lang, `/politicians/${id}`) } : {};
}

export default async function PoliticianPage({ params }: Props) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);

  // The core politician record is the only thing whose absence means "no such
  // page": a 404 here is a genuine not-found → render the 404 page.
  let politician: Politician;
  try {
    politician = await getPolitician(id, lang);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }

  // Profile sections are resilient. A single section endpoint that 404s (e.g.
  // the justice route before it's deployed), 500s, or errors transiently must
  // NEVER blank the whole page — degrade it to empty and still render the rest.
  const safe = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
    p.catch((err) => {
      console.error(`[politician ${id}] section fetch failed:`, err);
      return fallback;
    });
  const emptySources: SourcesResponse = { total: 0, domain_count: 0, sources: [] };

  const [
    promises,
    workHistory,
    finances,
    polemics,
    stocks,
    realEstate,
    companies,
    sources,
    electoral,
    interests,
    education,
    honors,
    legislation,
    netWorth,
    justice,
  ] = await Promise.all([
    safe(listPoliticianPromises(id, lang), [] as PromiseWithVerification[]),
    safe(listWorkHistory(id, lang), [] as WorkHistoryItem[]),
    safe(listFinances(id, lang), [] as FinanceEntry[]),
    safe(listPolemics(id, lang), [] as Polemic[]),
    safe(listStocks(id, lang), [] as StockHolding[]),
    safe(listRealEstate(id, lang), [] as RealEstate[]),
    safe(listCompanies(id, lang), [] as Company[]),
    safe(getSources(id, lang), emptySources),
    safe(listElectoralHistory(id, lang), [] as ElectoralHistoryItem[]),
    safe(listInterests(id, lang), [] as Interest[]),
    safe(listEducation(id, lang), [] as EducationItem[]),
    safe(listHonors(id, lang), [] as Honor[]),
    safe(listKeyLegislation(id, lang), [] as KeyLegislationItem[]),
    safe(listNetWorth(id, lang), [] as NetWorthPoint[]),
    safe(listJustice(id, lang), [] as JusticeCase[]),
  ]);

  const counts = tally(promises);
  const code = countryCodeOf(politician);
  const country = (code && countryName(code, lang)) || politician.country;
  // A town's councillors are not "legislators" of the country: their role says it.
  const local = LOCAL_IDS.has(politician.id);
  const officeLabel =
    politician.office && (!local || politician.office === "mayor")
      ? dict.office[politician.office]
      : null;
  // Profile text is written in one language (`content_lang`) and may be
  // machine-translated into the UI locale at build time. Say which: a reader
  // has to know whether the words in front of them are the sourced original
  // or unreviewed machine output.
  const contentLang = politician.content_lang ?? null;
  const differentLanguage = !!contentLang && contentLang.split("-")[0] !== lang;
  const contentLangName = differentLanguage
    ? languageName(contentLang, lang)
    : null;
  // The source language when the text on screen is machine-translated, else
  // null. One value carries both facts, so a guard on it narrows the name too.
  const translatedFrom =
    contentLangName && (await hasTranslations(lang)) ? contentLangName : null;
  const machineTranslated = translatedFrom !== null;
  // Translated body text is in the UI locale; untranslated text keeps the
  // language it was written in, so screen readers and hyphenation get it right.
  const textLang = machineTranslated ? lang : (contentLang ?? undefined);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link
        href={localePath(lang)}
        className="text-sm font-medium text-blue-600 hover:text-blue-700"
      >
        {dict.politician.back}
      </Link>
      {local && (
        <Link
          href={`${localePath(lang, "/cities/vevey")}#elected`}
          className="mt-2 block text-sm font-medium text-blue-600 hover:text-blue-700"
        >
          {dict.town.members} →
        </Link>
      )}

      {/* Hero: identity + overall promise track record */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-start gap-4 sm:gap-5">
          <PortraitImage
            portrait={politician.portrait}
            name={politician.name}
            pixels={96}
            alt={politician.name}
            className="h-16 w-16 rounded-xl sm:h-24 sm:w-24"
            initialsClassName="text-xl sm:text-3xl"
          />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {politician.name}
            </h1>
            {(officeLabel || politician.role) && (
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                {officeLabel && (
                  <span className="rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                    {officeLabel}
                  </span>
                )}
                {politician.role && (
                  <span lang={textLang}>{politician.role}</span>
                )}
              </p>
            )}
            <p className="mt-1 text-sm text-slate-500">
              {[politician.party, country].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        {politician.portrait && (
          <p className="mt-2 text-xs text-slate-400">
            {rich(dict.politician.photoCredit, {
              author: politician.portrait.author,
              license: politician.portrait.license_url ? (
                <a
                  href={politician.portrait.license_url}
                  className="underline decoration-slate-300 underline-offset-2 hover:text-slate-600"
                  rel="license noopener"
                  target="_blank"
                >
                  {politician.portrait.license}
                </a>
              ) : (
                politician.portrait.license
              ),
              source: (
                <a
                  href={politician.portrait.source_url}
                  className="underline decoration-slate-300 underline-offset-2 hover:text-slate-600"
                  rel="noopener"
                  target="_blank"
                >
                  Wikimedia Commons
                </a>
              ),
            })}
          </p>
        )}
        {contentLangName && (
          <p
            className="mt-3 inline-flex items-center rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-600/20"
            title={
              translatedFrom
                ? fmt(dict.translation.machineDetail, {
                    language: translatedFrom,
                  })
                : undefined
            }
          >
            {translatedFrom
              ? fmt(dict.translation.machineNotice, { language: translatedFrom })
              : fmt(dict.politician.contentLanguage, {
                  language: contentLangName,
                })}
          </p>
        )}
        {translatedFrom && (
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            {fmt(dict.translation.machineDetail, { language: translatedFrom })}
          </p>
        )}
        {/* No server translation for this locale: offer the reader's own
            browser (on-device, free) to translate the marked profile text. */}
        {contentLang && contentLangName && !translatedFrom && (
          <BrowserTranslation
            key={politician.id}
            from={contentLang}
            to={lang}
            strings={browserTranslationStrings(dict, contentLangName)}
          />
        )}
        {politician.bio && (
          <p
            className="mt-3 text-sm leading-relaxed text-slate-600"
            lang={textLang}
          >
            {politician.bio}
          </p>
        )}

        {(!local || promises.length > 0) && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {dict.politician.trackRecord}
            </span>
            <span className="text-xs text-slate-500">
              {plural(dict.home.promiseCount, promises.filter(p => p.review?.kind !== "hold").length, lang)}
            </span>
          </div>
          <TrackRecord
            kept={counts.fulfilled}
            broken={counts.broken}
            inProgress={counts.in_progress}
            compromise={counts.compromise}
            noAction={counts.no_action}
            labels={dict.status}
            showLegend
          />
        </div>
        )}
      </div>

      {/* Tabbed, navigable profile (client) */}
      <PoliticianProfile
        dict={dict}
        lang={lang}
        textLang={textLang}
        politicianName={politician.name}
        countryCode={code}
        local={local}
        promises={promises}
        workHistory={workHistory}
        education={education}
        electoral={electoral}
        honors={honors}
        legislation={legislation}
        finances={finances}
        netWorth={netWorth}
        stocks={stocks}
        realEstate={realEstate}
        companies={companies}
        interests={interests}
        polemics={polemics}
        justice={justice}
        sources={sources}
      />
    </div>
  );
}

function tally(promises: PromiseWithVerification[]) {
  const counts: Record<VerificationStatus, number> = {
    fulfilled: 0,
    broken: 0,
    in_progress: 0,
    compromise: 0,
    no_action: 0,
  };
  for (const p of promises) {
    if (p.verification) counts[p.verification.status] += 1;
  }
  return counts;
}
