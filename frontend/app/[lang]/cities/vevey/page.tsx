import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import PlaceBlocks, { PhotoView, tx, type PlaceContext } from "@/components/PlaceBlocks";
import { getDictionary } from "../../dictionaries";
import PlacePeople from "@/components/PlacePeople";
import { VEVEY, placeLang, placeUi } from "@/lib/places";
import { VEVEY_PEOPLE } from "@/lib/places/people";
import { isLocale, localePath } from "@/lib/i18n/config";
import { countryName, fmt, formatDate } from "@/lib/i18n/format";
import { alternatesFor } from "@/lib/i18n/metadata";

export const dynamic = "force-dynamic";

const PATH = "/cities/vevey";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const shown = placeLang(lang);
  return {
    title: `${tx(VEVEY.title, shown)} · kept.vote`,
    description: tx(VEVEY.intro, shown),
    alternates: alternatesFor(lang, PATH),
  };
}

export default async function VeveyPage({ params }: Props) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  const shown = placeLang(lang);
  const ctx: PlaceContext = { lang: shown, ui: placeUi(lang), charts: VEVEY.charts };
  const t = (text: Parameters<typeof tx>[0]) => tx(text, shown);

  return (
    <div className="mx-auto max-w-5xl px-4 pb-12">
      <nav className="pt-8 text-sm text-slate-500">
        <Link href={`${localePath(lang)}?country=CH`} className="hover:text-slate-700">
          {countryName("CH", lang) ?? "CH"}
        </Link>
      </nav>
      {lang !== shown && (
        <p className="mt-4 max-w-2xl rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-inset ring-sky-600/20">
          {dict.town.languages}
        </p>
      )}
      <div lang={shown}>
        <section className="py-6">
          <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{t(VEVEY.title)}</h1>
          <p className="mt-3 max-w-2xl text-lg leading-relaxed text-slate-600">{t(VEVEY.intro)}</p>
          {VEVEY.notes.length > 0 && (
            <p className="mt-4 max-w-2xl rounded-md bg-sky-50 px-3 py-2 text-sm leading-relaxed text-sky-900 ring-1 ring-inset ring-sky-600/20">
              {VEVEY.notes.map(t).join(" ")}
            </p>
          )}
          <p lang={lang} className="mt-2 text-xs text-slate-500">
            {fmt(dict.election.asOf, { date: formatDate(VEVEY.updated, lang) ?? VEVEY.updated })}
          </p>
        </section>

        <div className="mb-6 grid grid-cols-3 gap-4">
          {VEVEY.photos.map((photo, i) => (
            <div key={photo.src} className={i === 0 ? "col-span-2" : ""}>
              <PhotoView photo={photo} ctx={ctx} eager shape="h-48 sm:h-80 lg:h-96" />
            </div>
          ))}
        </div>

        <dl className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs md:grid-cols-5">
          {VEVEY.figures.map((f, i) => (
            <div key={i} className="flex flex-col-reverse justify-end gap-1">
              <dt className="text-xs leading-relaxed text-slate-600">{t(f.text)}</dt>
              <dd className="text-2xl font-bold tabular-nums text-slate-900">{t(f.value)}</dd>
            </div>
          ))}
        </dl>

        <nav aria-label={ctx.ui.sections} className="mt-6">
          <ul className="flex flex-wrap gap-2">
            {VEVEY.sections.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="inline-flex rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300"
                >
                  {t(s.nav)}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {VEVEY.sections.map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="mt-12 scroll-mt-24">
            <h2 id={`${s.id}-title`} className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {t(s.title)}
            </h2>
            <PlaceBlocks blocks={s.blocks} ctx={ctx} />
            {s.id === "elected" && <PlacePeople groups={VEVEY_PEOPLE} lang={lang} shown={shown} />}
          </section>
        ))}

        <p className="mt-12 max-w-3xl border-t border-slate-200 pt-4 text-xs leading-relaxed text-slate-600">
          {t(VEVEY.footer)}
        </p>
      </div>
    </div>
  );
}
