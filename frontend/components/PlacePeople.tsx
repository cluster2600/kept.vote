import Link from "next/link";
import { tx } from "@/components/PlaceBlocks";
import { localePath, type Locale } from "@/lib/i18n/config";
import type { Text } from "@/lib/places";
import type { PeopleGroup, Person } from "@/lib/places/people";

const LABELS = {
  en: { name: "Name", work: "Work", mandates: "Mandates", boards: "Boards and companies", none: "None found" },
  fr: {
    name: "Nom",
    work: "Travail",
    mandates: "Mandats",
    boards: "Conseils d'administration et sociétés",
    none: "Rien trouvé",
  },
};

/** Who sits for the town: work, mandates and boards, one table per group. */
export default function PlacePeople({
  groups,
  lang,
  shown,
}: {
  groups: PeopleGroup[];
  lang: Locale;
  shown: "en" | "fr";
}) {
  return (
    <div className="mt-6 space-y-4">
      {groups.map((group) => (
        <details
          key={tx(group.title, "en")}
          open={!!group.open}
          className="rounded-xl border border-slate-200 bg-white shadow-xs"
        >
          <summary className="cursor-pointer px-5 py-4 font-semibold text-slate-900">
            {tx(group.title, shown)}{" "}
            <span className="text-sm font-normal tabular-nums text-slate-600">{group.people.length}</span>
          </summary>
          <PeopleTable people={group.people} lang={lang} shown={shown} />
        </details>
      ))}
    </div>
  );
}

function PeopleTable({ people, lang, shown }: { people: Person[]; lang: Locale; shown: "en" | "fr" }) {
  const t = LABELS[shown];
  const cell = "block px-5 pb-2 align-top md:table-cell md:px-3 md:py-3 md:first:pl-5 md:last:pr-5";
  return (
    <table className="block w-full text-sm md:table md:table-fixed">
      <thead className="hidden border-t border-slate-200 text-left text-xs text-slate-600 md:table-header-group">
        <tr>
          <th scope="col" className="w-[22%] py-2 pl-5 pr-3 font-medium">{t.name}</th>
          <th scope="col" className="w-[24%] px-3 py-2 font-medium">{t.work}</th>
          <th scope="col" className="w-[27%] px-3 py-2 font-medium">{t.mandates}</th>
          <th scope="col" className="w-[27%] py-2 pl-3 pr-5 font-medium">{t.boards}</th>
        </tr>
      </thead>
      <tbody className="block md:table-row-group">
        {people.map((p) => (
          <tr key={p.id} className="block border-t border-slate-100 py-3 md:table-row md:py-0">
            <th scope="row" className={`${cell} text-left font-normal`}>
              <Link
                href={localePath(lang, `/politicians/${p.id}`)}
                className="font-semibold text-blue-600 hover:text-blue-700"
              >
                {p.name}
              </Link>
              <span className="block text-xs text-slate-600">{p.party}</span>
              {p.office && <span className="block text-xs text-slate-600">{tx(p.office, shown)}</span>}
            </th>
            <Cell className={cell} label={t.work} items={p.work} none={t.none} shown={shown} />
            <Cell className={cell} label={t.mandates} items={p.mandates} none={t.none} shown={shown} />
            <Cell className={cell} label={t.boards} items={p.boards} none={t.none} shown={shown} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Cell({
  className,
  label,
  items,
  none,
  shown,
}: {
  className: string;
  label: string;
  items: Text[];
  none: string;
  shown: "en" | "fr";
}) {
  return (
    <td className={`${className} ${items.length ? "" : "hidden"}`}>
      <span className="block text-xs text-slate-500 md:hidden">{label}</span>
      {items.length ? (
        <ul className="space-y-1 text-slate-700">
          {items.map((item) => (
            <li key={tx(item, "en")} className="break-words">{tx(item, shown)}</li>
          ))}
        </ul>
      ) : (
        <span className="text-slate-400">
          <span aria-hidden>–</span>
          <span className="sr-only">{none}</span>
        </span>
      )}
    </td>
  );
}
