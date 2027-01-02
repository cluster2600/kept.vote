import SourceLinks from "@/components/SourceLinks";
import type { I18nProps, TextLangProps } from "@/lib/i18n/props";

export interface Mandate {
  id: string;
  body: string;
  role: string | null;
  period: string | null;
  detail: string | null;
  status: string | null;
  source_urls: string[] | null;
}

/** Seats held on boards, councils and committees, one line each. */
export default function Mandates({
  items,
  dict,
  lang,
  textLang,
}: { items: Mandate[] } & I18nProps & TextLangProps) {
  return (
    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-4 shadow-xs">
      {[...items]
        .sort((a, b) => Number(a.status === "former") - Number(b.status === "former"))
        .map((m) => (
        <li key={m.id} className="py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 className="font-semibold text-slate-900" lang={textLang}>{m.body}</h3>
            <span className="text-xs tabular-nums text-slate-500">
              {[m.status === "former" ? dict.assetStatus.historical : null, m.period]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          {m.role && <p className="text-sm font-medium text-slate-600" lang={textLang}>{m.role}</p>}
          {m.detail && (
            <p className="mt-1 text-sm leading-relaxed text-slate-600" lang={textLang}>{m.detail}</p>
          )}
          <SourceLinks urls={m.source_urls} dict={dict} lang={lang} />
        </li>
      ))}
    </ul>
  );
}
