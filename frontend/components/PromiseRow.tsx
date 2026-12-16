import Link from "next/link";
import StatusBadge, { type StatusLabels } from "@/components/StatusBadge";
import type { PromiseView } from "@/components/PromisesTab";

/** A single promise row linking to its detail page (status badge + confidence). */
export default function PromiseRow({
  promise,
  lang,
  textLang,
  labels,
}: {
  promise: PromiseView;
  lang: string;
  /** Language of the promise text (see TextLangProps). */
  textLang?: string;
  labels: StatusLabels;
}) {
  const v = promise.verification;
  return (
    <Link
      href={`/${lang}/promises/${promise.id}`}
      className="block rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-slate-300 hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-semibold text-slate-900" lang={textLang}>
            {promise.title}
          </h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            {promise.category && (
              <span
                className="rounded-sm bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600"
                lang={textLang}
              >
                {promise.category}
              </span>
            )}
            {promise.dateLabel && <span>{promise.dateLabel}</span>}
          </p>
          {v && <p className="mt-1 text-xs text-slate-500">{promise.reviewLabel}</p>}
          {promise.description && (
            <p className="mt-2 line-clamp-2 text-sm text-slate-600" lang={textLang}>
              {promise.description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <StatusBadge status={v?.status ?? null} labels={labels} />
          {promise.confidenceLabel && (
            <span className="text-xs tabular-nums text-slate-400">
              {promise.confidenceLabel}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
