import { polemicStatusMeta, type Polemic } from "@/lib/api";
import SourceLinks from "@/components/SourceLinks";
import { badgeLabel, type I18nProps, type TextLangProps } from "@/lib/i18n/props";

/** Controversies, presented neutrally. Description, key facts and the legal/
 *  political status are shown verbatim; the status badge is shown prominently
 *  so allegations are never presented as settled fact. */
export default function PolemicsSection({
  items,
  dict,
  lang,
  textLang,
}: { items: Polemic[] } & I18nProps & TextLangProps) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-4">
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-500">
        {dict.polemics.intro}
      </p>
      {items.map((item) => {
        const meta = polemicStatusMeta(item.status);
        // When the badge was derived from a longer free-text status (e.g. a
        // verbatim "preliminary investigation; presumption of innocence applies"
        // sentence), show it in full so the exact legal framing isn't lost.
        const statusLine = meta.derived && item.status ? item.status.trim() : null;
        return (
          <article
            key={item.id}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-semibold text-slate-900" lang={textLang}>
                  {item.title}
                </h3>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  {item.category && (
                    <span
                      className="rounded-sm bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600"
                      lang={textLang}
                    >
                      {item.category}
                    </span>
                  )}
                  {item.period && <span>{item.period}</span>}
                </p>
              </div>
              {/* Status badge — shown prominently */}
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${meta.badge}`}
              >
                <span className={`h-2 w-2 rounded-full ${meta.dot}`} aria-hidden />
                {badgeLabel(meta, dict.legalStatus)}
              </span>
            </div>

            {statusLine && (
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                <span className="font-semibold text-slate-600">
                  {dict.polemics.statusLine}{" "}
                </span>
                <span lang={textLang}>{statusLine}</span>
              </p>
            )}

            {item.description && (
              <p className="mt-3 text-sm leading-relaxed text-slate-700" lang={textLang}>
                {item.description}
              </p>
            )}

            {item.key_facts && item.key_facts.length > 0 && (
              <div className="mt-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {dict.polemics.keyFacts}
                </h4>
                <ul className="mt-1.5 space-y-1.5">
                  {item.key_facts.map((fact, i) => (
                    <li
                      key={i}
                      className="flex gap-2.5 text-sm leading-relaxed text-slate-600"
                      lang={textLang}
                    >
                      <span
                        className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300"
                        aria-hidden
                      />
                      {fact}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <SourceLinks urls={item.source_urls} dict={dict} lang={lang} />
          </article>
        );
      })}
    </div>
  );
}
