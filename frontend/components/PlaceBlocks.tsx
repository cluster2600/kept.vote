import type { Bar, Block, Card, Chart, Photo, Place, PlaceUi, PromiseState, Source, Text, Vote } from "@/lib/places";

/** What every block needs: the texts' language, labels and chart data. */
export interface PlaceContext {
  lang: "en" | "fr";
  ui: PlaceUi;
  charts: Place["charts"];
}

/** Cards shown before the rest folds into "Show n more". */
const VISIBLE_CARDS = 6;

const STATUS_STYLE: Record<PromiseState, string> = {
  kept: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  partly: "bg-amber-50 text-amber-800 ring-amber-600/20",
  in_progress: "bg-sky-50 text-sky-800 ring-sky-600/20",
  not_kept: "bg-rose-50 text-rose-800 ring-rose-600/20",
  unclear: "bg-slate-100 text-slate-700 ring-slate-500/20",
};

export const tx = (text: Text | undefined, lang: "en" | "fr"): string =>
  text ? text[lang === "fr" ? 1 : 0] : "";

const number = (n: number, lang: "en" | "fr", digits = 0) =>
  new Intl.NumberFormat(lang === "fr" ? "fr-CH" : "en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);

/** Renders a dossier's blocks in order. */
export default function PlaceBlocks({ blocks, ctx }: { blocks: Block[]; ctx: PlaceContext }) {
  return blocks.map((block, i) => <BlockView key={i} block={block} ctx={ctx} />);
}

function BlockView({ block: b, ctx }: { block: Block; ctx: PlaceContext }) {
  const { lang, ui } = ctx;
  switch (b.t) {
    case "lead":
      return <p className="mt-2 max-w-3xl leading-relaxed text-slate-700">{tx(b.text, lang)}</p>;
    case "text":
      return <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-700">{tx(b.text, lang)}</p>;
    case "note":
      return <p className="mt-2 max-w-3xl text-xs leading-relaxed text-slate-600">{tx(b.text, lang)}</p>;
    case "heading":
      return (
        <div className="mt-8">
          <h3 className="text-base font-semibold text-slate-900">{tx(b.title, lang)}</h3>
          {b.text && <p className="mt-1 max-w-3xl text-sm text-slate-600">{tx(b.text, lang)}</p>}
        </div>
      );
    case "status":
      return (
        <h4 className="mt-6">
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset ${STATUS_STYLE[b.status]}`}
          >
            {ui.status[b.status]}
            <span className="tabular-nums">{b.n}</span>
          </span>
        </h4>
      );
    case "sources":
      return <Sources sources={b.sources} label={ui.source} ctx={ctx} />;
    case "cards":
      return <Cards items={b.items} ctx={ctx} />;
    case "table":
      return (
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className={`w-full text-left text-sm ${b.cols.length > 3 ? "min-w-[44rem]" : "min-w-[28rem]"}`}>
            <thead className="border-b border-slate-200 text-xs text-slate-600">
              <tr>
                {b.cols.map((c, i) => (
                  <th key={i} scope="col" className={`px-3 py-2 font-medium ${c.num ? "text-right" : ""}`}>
                    {tx(c.label, lang)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {b.rows.map((row, i) => (
                <tr key={i} className={row.strong ? "font-semibold text-slate-900" : "text-slate-700"}>
                  {row.cells.map((cell, j) => (
                    <td
                      key={j}
                      className={`px-3 py-2 align-top ${b.cols[j]?.num ? "text-right tabular-nums whitespace-nowrap" : ""} ${j === 0 ? "font-medium text-slate-900" : ""}`}
                    >
                      {tx(cell, lang)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "bars":
      return <Bars rows={b.rows} lang={lang} />;
    case "votes":
      return (
        <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-4 shadow-xs">
          {b.items.map((v, i) => (
            <VoteRow key={i} vote={v} ctx={ctx} />
          ))}
        </ul>
      );
    case "chart":
      return (
        <figure className="mt-4 min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <figcaption>
            <span className="block text-sm font-semibold text-slate-900">{tx(b.title, lang)}</span>
            <span className="block text-xs text-slate-600">{tx(b.text, lang)}</span>
          </figcaption>
          <ChartView name={tx(b.title, lang)} chart={ctx.charts[b.key]} ctx={ctx} />
        </figure>
      );
    case "charts":
      return (
        <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
          <PlaceBlocks blocks={b.items} ctx={ctx} />
        </div>
      );
    case "columns":
      return (
        <div className="grid items-start gap-x-6 md:grid-cols-2">
          {b.columns.map((column, i) => (
            <div key={i} className="min-w-0">
              <PlaceBlocks blocks={column} ctx={ctx} />
            </div>
          ))}
        </div>
      );
    case "details":
      return (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-blue-700">{tx(b.title, lang)}</summary>
          <PlaceBlocks blocks={b.blocks} ctx={ctx} />
        </details>
      );
    case "photos":
      return (
        <div className={`mt-4 grid gap-4 ${PHOTO_COLUMNS[b.items.length] ?? "sm:grid-cols-2"}`}>
          {b.items.map((photo) => (
            <PhotoView key={photo.src} photo={photo} ctx={ctx} shape={b.items.length === 1 ? "aspect-[3/2] sm:aspect-[7/3]" : "aspect-[3/2]"} />
          ))}
        </div>
      );
    case "say":
      return (
        <div className="mt-4 max-w-3xl space-y-2 rounded-md bg-sky-50 px-4 py-3 text-sm leading-relaxed text-sky-900 ring-1 ring-inset ring-sky-600/20">
          {b.items.map((item, i) => (
            <p key={i} className={i === 0 ? "font-semibold" : ""}>
              {tx(item, lang)}
            </p>
          ))}
        </div>
      );
    case "list":
      return (
        <ul className="mt-3 max-w-3xl list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
          {b.items.map((item, i) => (
            <li key={i}>{tx(item, lang)}</li>
          ))}
        </ul>
      );
  }
}

const PHOTO_COLUMNS: Record<number, string> = { 1: "", 4: "grid-cols-2 lg:grid-cols-4" };

/** A photo with its caption, author and license, as the licenses ask. */
export function PhotoView({ photo: p, ctx, shape, eager }: { photo: Photo; ctx: PlaceContext; shape: string; eager?: boolean }) {
  const text = tx(p.text, ctx.lang);
  const link = "underline decoration-slate-300 underline-offset-2 hover:text-slate-700";
  return (
    <figure className="min-w-0">
      {/* A plain <img>: the files are already cropped and compressed static assets. */}
      <img
        src={p.src}
        alt={text}
        width={p.w}
        height={p.h}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={`w-full rounded-xl bg-slate-200 object-cover ${shape}`}
      />
      <figcaption className="mt-1.5 text-xs leading-relaxed text-slate-700">
        {text}.
        <span className="block text-[11px] text-slate-500">
          {ctx.ui.photo + ctx.ui.colon}
          <a href={p.page} target="_blank" rel="noopener noreferrer" className={link}>
            {p.author}
          </a>
          ,{" "}
          <a href={p.licenseUrl} target="_blank" rel="noopener noreferrer license" className={link}>
            {p.license}
          </a>
        </span>
      </figcaption>
    </figure>
  );
}

/** Publisher names, each linked to its document or documents. */
function Sources({ sources, label, ctx }: { sources?: Source[]; label: string; ctx: PlaceContext }) {
  if (!sources?.length) return null;
  return (
    <p className="mt-2 text-xs leading-relaxed text-slate-500 [overflow-wrap:anywhere]">
      <span className="font-medium">{label + ctx.ui.colon}</span>
      {sources.map((s, i) => (
        <span key={i}>
          {i > 0 && "; "}
          {s.u.map((url, k) => (
            <span key={url}>
              {k > 0 && ", "}
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={k > 0 ? `${tx(s.n, ctx.lang)}, ${ctx.ui.document} ${k + 1}` : undefined}
                className="text-blue-600 hover:text-blue-700 hover:underline"
              >
                {k === 0 ? tx(s.n, ctx.lang) : k + 1}
              </a>
            </span>
          ))}
        </span>
      ))}
    </p>
  );
}

function Cards({ items, ctx }: { items: Card[]; ctx: PlaceContext }) {
  const list = (cards: Card[]) => (
    <ul className="mt-4 grid gap-4 sm:grid-cols-2">
      {cards.map((card, i) => (
        <li key={i} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          {card.date && <p className="text-xs text-slate-500">{tx(card.date, ctx.lang)}</p>}
          <h4 className="text-sm font-semibold text-slate-900">{tx(card.title, ctx.lang)}</h4>
          <p className="mt-1 text-sm leading-relaxed text-slate-700">{tx(card.text, ctx.lang)}</p>
          <Sources sources={card.sources} label={ctx.ui.source} ctx={ctx} />
          {card.cost && (
            <p className="mt-3 border-l-2 border-blue-300 pl-3 text-sm leading-relaxed text-slate-700">
              <span className="font-medium text-slate-900">{ctx.ui.cost + ctx.ui.colon}</span>
              {tx(card.cost, ctx.lang)}
            </p>
          )}
          <Sources sources={card.costSources} label={ctx.ui.costSource} ctx={ctx} />
        </li>
      ))}
    </ul>
  );
  // One or two left over are not worth a fold.
  if (items.length <= VISIBLE_CARDS + 2) return list(items);
  return (
    <>
      {list(items.slice(0, VISIBLE_CARDS))}
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-blue-700">
          {ctx.ui.more(items.length - VISIBLE_CARDS)}
        </summary>
        {list(items.slice(VISIBLE_CARDS))}
      </details>
    </>
  );
}

function Bars({ rows, lang }: { rows: Bar[]; lang: "en" | "fr" }) {
  const compared = rows.some((r) => r.me);
  return (
    <ul className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      {rows.map((r, i) => (
        <li key={i} className="text-sm">
          <p className="flex items-baseline justify-between gap-3">
            <span className={r.me ? "font-semibold text-slate-900" : "text-slate-700"}>{tx(r.label, lang)}</span>
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold text-slate-900">{tx(r.value, lang)}</span>
              {r.note && <span className="ml-2 text-xs text-slate-600">{tx(r.note, lang)}</span>}
            </span>
          </p>
          <span
            aria-hidden
            className={`mt-1 block h-3 overflow-hidden rounded-r-sm ${r.done !== undefined || (compared && !r.me) ? "bg-slate-300" : "bg-blue-600"}`}
            style={{ width: `${r.w}%` }}
          >
            {r.done !== undefined && <span className="block h-full bg-blue-600" style={{ width: `${r.done}%` }} />}
          </span>
        </li>
      ))}
    </ul>
  );
}

function VoteRow({ vote: v, ctx }: { vote: Vote; ctx: PlaceContext }) {
  const { lang, ui } = ctx;
  const pct = (n: number) => number(n, lang, 1) + (lang === "fr" ? "\u00a0%" : "%");
  return (
    <li className="grid gap-x-6 gap-y-2 py-4 md:grid-cols-2 md:items-center">
      <div>
        <p className="text-xs text-slate-500">{tx(v.date, lang)}</p>
        <p className="text-sm font-semibold text-slate-900">{tx(v.title, lang)}</p>
        <p className="text-xs text-slate-600">{tx(v.note, lang)}</p>
      </div>
      <div>
        <div aria-hidden className="flex h-4 gap-0.5">
          <span className="rounded-l-sm bg-blue-600" style={{ width: `${v.yes}%` }} />
          <span className="rounded-r-sm bg-orange-600" style={{ width: `${v.no}%` }} />
        </div>
        <p className="mt-1 flex justify-between gap-3 text-xs tabular-nums text-slate-700">
          <span>
            <span className="font-semibold">
              {ui.yes} {pct(v.yes)}
            </span>{" "}
            ({tx(v.yesVotes, lang)})
          </span>
          <span className="text-right">
            <span className="font-semibold">
              {ui.no} {pct(v.no)}
            </span>{" "}
            ({tx(v.noVotes, lang)})
          </span>
        </p>
      </div>
    </li>
  );
}

// --- Charts: plain HTML columns, so they work without JavaScript and keep
// readable labels on a phone. Each column shows its value on hover.

interface Column {
  value: number;
  className: string;
  label?: string;
  tip: string;
}

function Columns({
  name,
  years,
  max,
  tall,
  axis,
  lines,
}: {
  name: string;
  years: { year: string; columns: Column[] }[];
  max: number;
  tall?: boolean;
  /** Years named under the chart; the first and last when absent. */
  axis?: (year: string, index: number) => boolean;
  /** Height of a limit line over one year. */
  lines?: (year: string) => number | undefined;
}) {
  const named = axis ?? ((_: string, i: number) => i === 0 || i === years.length - 1);
  return (
    <div
      role="img"
      aria-label={`${name}. ${years.map((y) => y.columns.map((c) => c.tip).join(", ")).join("; ")}`}
      className="mt-6"
    >
      <div className={`flex items-end border-b border-slate-300 ${tall ? "h-52" : "h-24"}`}>
        {years.map(({ year, columns }) => {
          const line = lines?.(year);
          return (
            <div key={year} className="group relative flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 px-px">
              {line !== undefined && (
                <span className="absolute inset-x-0 h-0.5 bg-orange-600" style={{ bottom: `${(line / max) * 100}%` }} />
              )}
              {columns.map((c, i) => (
                <span
                  key={i}
                  className={`relative block max-w-7 flex-1 rounded-t-sm group-hover:opacity-80 ${c.className}`}
                  style={{ height: `${(c.value / max) * 100}%` }}
                >
                  {c.label && (
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[11px] leading-none font-medium whitespace-nowrap text-slate-700 tabular-nums">
                      {c.label}
                    </span>
                  )}
                </span>
              ))}
              <span className="pointer-events-none absolute bottom-full left-1/2 z-[1] hidden -translate-x-1/2 rounded-sm bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white group-hover:block">
                {columns.map((c, i) => (
                  <span key={i} className="block">
                    {c.tip}
                  </span>
                ))}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex text-[11px] text-slate-600 tabular-nums">
        {years.map(({ year }, i) => (
          <span key={year} className="flex min-w-0 flex-1 justify-center">
            {named(year, i) && <span className="whitespace-nowrap">{year}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {items.map(([className, label]) => (
        <li key={label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={`inline-block w-3 rounded-xs ${className}`} />
          {label}
        </li>
      ))}
    </ul>
  );
}

const PLANNED = "border border-b-0 border-dashed border-blue-600 bg-blue-50";

function ChartView({ name, chart, ctx }: { name: string; chart: Chart | undefined; ctx: PlaceContext }) {
  const { lang, ui } = ctx;
  if (!chart) return null;
  if (chart.kind === "years") {
    const years = Object.keys(chart.values).sort();
    const max = Math.max(...Object.values(chart.values));
    // The town's total gets the large chart; single offences are small multiples.
    const tall = max > 2500;
    const last = years[years.length - 1];
    const marked = tall ? ["2012", "2021", "2024", last] : [last];
    return (
      <Columns
        name={name}
        max={max * 1.05}
        tall={tall}
        axis={tall ? (_, i) => i % 3 === 0 : undefined}
        years={years.map((year) => ({
          year,
          columns: [
            {
              value: chart.values[year],
              className: "bg-blue-600",
              label: marked.includes(year) ? number(chart.values[year], lang) : undefined,
              tip: `${year}${ui.colon}${number(chart.values[year], lang)}`,
            },
          ],
        }))}
      />
    );
  }
  if (chart.kind === "pair") {
    const years = Object.keys(chart.plan).sort();
    const one = (n: number) => number(n, lang, 1);
    return (
      <>
        <Legend items={[["h-3 bg-slate-300", ui.plan], ["h-3 bg-blue-600", ui.real]]} />
        <Columns
          name={name}
          max={Math.max(...Object.values(chart.plan), ...Object.values(chart.real)) * 1.05}
          tall
          axis={() => true}
          years={years.map((year) => ({
            year,
            columns: [
              {
                value: chart.plan[year],
                className: "bg-slate-300",
                label: one(chart.plan[year]),
                tip: `${year}, ${ui.plan}${ui.colon}${one(chart.plan[year])}`,
              },
              ...(year in chart.real
                ? [
                    {
                      value: chart.real[year],
                      className: "bg-blue-600",
                      label: one(chart.real[year]),
                      tip: `${year}, ${ui.real}${ui.colon}${one(chart.real[year])}`,
                    },
                  ]
                : []),
            ],
          }))}
        />
      </>
    );
  }
  const known = Object.keys(chart.values).sort();
  const lastKnown = known[known.length - 1];
  const planned = Object.keys(chart.path)
    .sort()
    .filter((y) => y > lastKnown);
  const end = planned[planned.length - 1];
  const one = (n: number) => number(n, lang, 1);
  return (
    <>
      <Legend
        items={[
          ["h-3 bg-blue-600", ui.debt],
          [`h-3 ${PLANNED}`, `${ui.debtPlan} (${end}${ui.colon}${one(chart.path[end])})`],
          ["h-0.5 bg-orange-600", `${ui.ceiling}${ui.colon}165, 175`],
        ]}
      />
      <Columns
        name={name}
        max={190}
        tall
        axis={(year) => ["2016", "2021", "2026", "2031"].includes(year)}
        lines={(year) => (year < "2022" ? undefined : year < "2027" ? 165 : 175)}
        years={[
          ...known.map((year) => ({
            year,
            columns: [
              {
                value: chart.values[year],
                className: "bg-blue-600",
                label: year === known[0] || year === lastKnown ? one(chart.values[year]) : undefined,
                tip: `${year}${ui.colon}${one(chart.values[year])}`,
              },
            ],
          })),
          ...planned.map((year) => ({
            year,
            columns: [
              {
                value: chart.path[year],
                className: PLANNED,
                tip:
                  `${year}, ${ui.debtPlan}${ui.colon}${one(chart.path[year])}` +
                  (year === "2026" ? ` (${ui.forecast}${ui.colon}${one(chart.forecast)})` : ""),
              },
            ],
          })),
        ]}
      />
    </>
  );
}
