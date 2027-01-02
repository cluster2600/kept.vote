// Town dossiers. vevey.json holds every text twice, [English, French]; other
// languages read the English. It is generated from sourced research files, and
// every entry carries its sources.
import data from "./vevey.json";
import type { Locale } from "@/lib/i18n/config";

/** [English, French], or "" when there is no text. */
export type Text = [string, string] | "";

export interface Source {
  n: Text;
  u: string[];
}

export interface Card {
  title: Text;
  date?: Text;
  text?: Text;
  cost?: Text;
  sources?: Source[];
  costSources?: Source[];
}

export interface Bar {
  label: Text;
  value: Text;
  note: Text;
  /** Width in percent of the longest bar. */
  w: number;
  /** Part of this bar that is done, in percent. */
  done?: number;
  /** The row this dossier is about, among others shown for comparison. */
  me?: 1;
}

export interface Vote {
  title: Text;
  date: Text;
  note: Text;
  yes: number;
  no: number;
  yesVotes: Text;
  noVotes: Text;
}

/** A freely licensed photo, cropped and compressed into public/places/. */
export interface Photo {
  src: string;
  w: number;
  h: number;
  text: Text;
  author: string;
  license: string;
  licenseUrl: string;
  /** The photo's page on Wikimedia Commons. */
  page: string;
}

export type PromiseState = "kept" | "partly" | "in_progress" | "not_kept" | "unclear";

export type Block =
  | { t: "lead" | "text" | "note"; text: Text }
  | { t: "heading"; title: Text; text?: Text }
  | { t: "status"; status: PromiseState; n: number }
  | { t: "sources"; sources: Source[] }
  | { t: "cards"; items: Card[] }
  | { t: "table"; cols: { label: Text; num?: 1 }[]; rows: { cells: Text[]; strong?: 1 }[] }
  | { t: "bars"; rows: Bar[] }
  | { t: "votes"; items: Vote[] }
  | { t: "chart"; key: string; title: Text; text: Text }
  | { t: "charts"; items: Block[] }
  | { t: "columns"; columns: Block[][] }
  | { t: "details"; title: Text; blocks: Block[] }
  | { t: "photos"; items: Photo[] }
  | { t: "say" | "list"; items: Text[] };

export type Chart =
  | { kind: "years"; values: Record<string, number> }
  | { kind: "pair"; plan: Record<string, number>; real: Record<string, number> }
  | { kind: "debt"; values: Record<string, number>; path: Record<string, number>; forecast: number };

export interface Place {
  updated: string;
  title: Text;
  intro: Text;
  notes: Text[];
  photos: Photo[];
  figures: { value: Text; text: Text }[];
  sections: { id: string; nav: Text; title: Text; blocks: Block[] }[];
  footer: Text;
  charts: Record<string, Chart>;
}

export const VEVEY = data as unknown as Place;

/** Language the dossier is shown in for a site language. */
export const placeLang = (lang: Locale): "en" | "fr" => (lang === "fr" ? "fr" : "en");

const UI = {
  en: {
    colon: ": ",
    source: "Source",
    cost: "Cost",
    costSource: "Source for the cost",
    document: "document",
    photo: "Photo",
    sections: "Sections",
    more: (n: number) => `Show ${n} more`,
    yes: "Yes",
    no: "No",
    plan: "Budget as voted",
    real: "Real result",
    debt: "Net debt",
    debtPlan: "The town's plan",
    forecast: "Forecast",
    ceiling: "Debt ceiling",
    status: {
      kept: "Kept",
      partly: "Partly kept",
      in_progress: "In progress",
      not_kept: "Not kept",
      unclear: "Unclear",
    },
  },
  fr: {
    colon: "\u00a0: ",
    source: "Source",
    cost: "Coût",
    costSource: "Source pour le coût",
    document: "document",
    photo: "Photo",
    sections: "Rubriques",
    more: (n: number) => `Afficher ${n} de plus`,
    yes: "Oui",
    no: "Non",
    plan: "Budget voté",
    real: "Résultat réel",
    debt: "Dette nette",
    debtPlan: "Plan de la Ville",
    forecast: "Prévision",
    ceiling: "Plafond d'endettement",
    status: {
      kept: "Tenues",
      partly: "Tenues en partie",
      in_progress: "En cours",
      not_kept: "Non tenues",
      unclear: "Pas clair",
    },
  },
};

export type PlaceUi = (typeof UI)["en"];
export const placeUi = (lang: Locale): PlaceUi => UI[placeLang(lang)];
