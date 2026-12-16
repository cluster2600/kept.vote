import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  NotFoundError,
  type Politician,
  type PromiseRecord,
  type Verification,
} from "@/lib/api";
import {
  getPolitician,
  getPromise,
  getPromiseVerification,
  hasTranslations,
} from "@/lib/data";
import StatusBadge from "@/components/StatusBadge";
import ConfidenceMeter from "@/components/ConfidenceMeter";
import FeasibilityNote from "@/components/FeasibilityNote";
import BrowserTranslation from "@/components/BrowserTranslation";
import { browserTranslationStrings } from "@/lib/browser-translator";
import { getDictionary } from "../../dictionaries";
import { isLocale, localePath } from "@/lib/i18n/config";
import {
  fmt,
  formatDate,
  formatPercent,
  prettyDate,
  languageName,
  plural,
} from "@/lib/i18n/format";
import { alternatesFor } from "@/lib/i18n/metadata";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ lang: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, id } = await params;
  return isLocale(lang) ? { alternates: alternatesFor(lang, `/promises/${id}`) } : {};
}

export default async function PromisePage({ params }: Props) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  const t = dict.promise;
  let promise: PromiseRecord;
  let verification: Verification | null;
  try {
    [promise, verification] = await Promise.all([
      getPromise(id, lang),
      getPromiseVerification(id, lang),
    ]);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }

  // Best-effort: load the politician for the breadcrumb.
  let politician: Politician | null = null;
  try {
    politician = await getPolitician(promise.politician_id, lang);
  } catch {
    politician = null;
  }

  const dateMade = formatDate(promise.date_made, lang)
    ?? prettyDate(promise.date_made_partial ?? null, lang, dict.dates.present);
  const review = promise.review;
  const verifiedDate = formatDate(review?.date ?? null, lang);
  const approved = review?.kind === "human" && verification?.human_review_status === "approved";

  // Prefer the verification's full source list; fall back to the promise's
  // single source_url. The order alone says nothing about evidence quality.
  const sources =
    verification?.source_urls && verification.source_urls.length > 0
      ? verification.source_urls
      : promise.source_url
        ? [promise.source_url]
        : [];

  // A verdict is the most consequential text on the site, so flag it when the
  // reader is seeing a machine translation rather than the sourced original.
  // content_lang lives on the politician; without it, assume no translation.
  const contentLang = politician?.content_lang ?? null;
  const contentLangName =
    contentLang && contentLang.split("-")[0] !== lang
      ? languageName(contentLang, lang)
      : null;
  // The source language when the text on screen is machine-translated, else
  // null. One value carries both facts, so a guard on it narrows the name too.
  const translatedFrom =
    contentLangName && (await hasTranslations(lang)) ? contentLangName : null;
  const textLang = translatedFrom ? lang : (contentLang ?? undefined);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      {/* Breadcrumb */}
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
        <Link href={localePath(lang)} className="hover:text-slate-700">
          {dict.header.politicians}
        </Link>
        <span aria-hidden>/</span>
        {politician ? (
          <Link
            href={localePath(lang, `/politicians/${politician.id}`)}
            className="hover:text-slate-700"
          >
            {politician.name}
          </Link>
        ) : (
          <span>{t.breadcrumbFallback}</span>
        )}
      </nav>

      {/* Promise + verdict */}
      <article className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 p-6">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {promise.category && (
              <span
                className="rounded-sm bg-slate-100 px-2 py-0.5 font-medium text-slate-600"
                lang={textLang}
              >
                {promise.category}
              </span>
            )}
            {dateMade && review?.kind !== "hold" && <span>{fmt(dict.promises.promised, { date: dateMade })}</span>}
          </div>
          <h1
            className="mt-3 text-2xl font-bold tracking-tight text-slate-900"
            lang={textLang}
          >
            {promise.title}
          </h1>
          {translatedFrom && (
            <p className="mt-3 rounded-md bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-800 ring-1 ring-inset ring-sky-600/20">
              {fmt(dict.translation.machineDetail, {
                language: translatedFrom,
              })}
            </p>
          )}
          {/* No server translation for this locale: offer the reader's own
              browser (on-device, free) to translate the marked text. */}
          {contentLang && contentLangName && !translatedFrom && (
            <BrowserTranslation
              key={promise.id}
              from={contentLang}
              to={lang}
              strings={browserTranslationStrings(dict, contentLangName)}
            />
          )}
          {promise.description && (
            <p
              className="mt-3 text-[15px] leading-relaxed text-slate-600"
              lang={textLang}
            >
              {promise.description}
            </p>
          )}
        </div>

        <section className="border-b border-slate-100 bg-slate-50 px-6 py-4 text-sm text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className={approved ? "text-emerald-800" : "text-slate-700"}>
              {approved ? t.editoriallyReviewed : review?.kind === "automated" ? t.automated
                : review?.kind === "hold" ? dict.status.unverified : t.unknownReview}
            </strong>
            {verifiedDate && <span className="text-xs">{fmt(t.lastReviewed, { date: verifiedDate })}</span>}
          </div>
          {review?.measure && (
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="sm:col-span-2"><dt className="font-medium">{t.measure}</dt><dd lang={textLang}>{review.measure}</dd></div>
              {review.institution && <div><dt className="font-medium">{t.institution}</dt><dd lang={textLang}>{review.institution}</dd></div>}
              {review.deadline && <div><dt className="font-medium">{t.deadline}</dt><dd>{prettyDate(review.deadline, lang, dict.dates.present)}</dd></div>}
            </dl>
          )}
        </section>
        {verification ? (
          <div className="p-6">
            {/* Verdict header */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  {t.verdict}
                </span>
                <StatusBadge
                  status={verification.status}
                  labels={dict.status}
                  size="lg"
                />
              </div>
              <div className="w-full sm:max-w-[200px]">
                <ConfidenceMeter
                  score={verification.confidence_score}
                  label={dict.confidence.label}
                  valueLabel={formatPercent(verification.confidence_score, lang)}
                  size="lg"
                />
              </div>
            </div>

            {/* Reasoning */}
            {verification.reasoning && (
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.assessment}
                </h2>
                <p
                  className="mt-2 text-[15px] leading-relaxed text-slate-700"
                  lang={textLang}
                >
                  {verification.reasoning}
                </p>
              </div>
            )}

            {/* Key evidence */}
            {verification.key_evidence &&
              verification.key_evidence.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {t.keyEvidence}
                  </h2>
                  <ul className="mt-2 space-y-2">
                    {verification.key_evidence.map((item, i) => (
                      <li
                        key={i}
                        className="flex gap-2.5 text-[15px] leading-relaxed text-slate-700"
                        lang={textLang}
                      >
                        <span
                          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500"
                          aria-hidden
                        />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

            {/* Sources */}
            {sources.length > 0 && (
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-slate-900">
                  {plural(t.sourcesHeading, sources.length, lang)}
                </h2>
                <ul className="mt-2 space-y-1.5">
                  {sources.map((url, i) => (
                    <li key={i} className="text-sm">
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-baseline gap-1.5 text-blue-600 hover:text-blue-700"
                      >
                        <span className="font-medium">
                          {url === review?.commitment ? t.commitment : url === review?.outcome
                            ? t.outcome : plural(t.sourcesHeading, 1, lang)}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="break-all text-slate-500">
                          {hostOf(url)}
                        </span>
                        <span aria-hidden>↗</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

          </div>
        ) : (
          <div className="p-6">
            {promise.source_url && <a href={promise.source_url} className="text-sm text-blue-700 underline">{hostOf(promise.source_url)}</a>}
            <p className="mt-3 text-sm text-slate-500">{t.notVerified}</p>
          </div>
        )}
        {review?.corrections && review.corrections.length > 0 && (
          <section className="border-t border-slate-200 p-6">
            <h2 className="text-sm font-semibold text-slate-900">{t.corrections}</h2>
            <ol className="mt-3 space-y-4 border-l-2 border-amber-300 pl-4 text-sm">
              {review.corrections.map((item, i) => (
                <li key={i}>
                  <time dateTime={item.date} className="text-xs font-medium text-slate-500">{formatDate(item.date, lang)}</time>
                  <p className="mt-1 leading-relaxed text-slate-700" lang={textLang}>{item.note}</p>
                </li>
              ))}
            </ol>
          </section>
        )}
      </article>

      {/* Was the pledge deliverable when it was made? Sits outside the verdict
          card: it judges the promise, not the politician's follow-through. */}
      <FeasibilityNote
        feasibility={promise.feasibility}
        basis={promise.feasibility_basis}
        note={promise.feasibility_note}
        sourceUrls={promise.feasibility_source_urls}
        labels={dict.feasibility.labels}
        strings={dict.feasibility}
        lang={textLang}
      />

      {/* Original quote */}
      {promise.original_text && (
        <blockquote className="mt-6 border-l-2 border-slate-300 pl-4 text-sm italic leading-relaxed text-slate-600">
          “{promise.original_text}”
        </blockquote>
      )}
    </div>
  );
}

/** Extract a readable host (without "www.") from a URL for display. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
