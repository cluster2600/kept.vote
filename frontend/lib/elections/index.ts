// The 2027 French presidential election. The data is written by
// scripts/research_desk.py: only proposals whose quote was found on the cited
// page and that a second reader passed. Proposals carry no verdict.
import data from "./france-2027.json";
import type en from "@/app/[lang]/dictionaries/en.json";

export type Theme = keyof typeof en.election.themes;

export interface Proposal {
  id: string;
  theme: Theme;
  /** English summary. */
  text: string;
  /** French wording. */
  original: string;
  date: string;
  source_url: string[];
}

export interface Candidate {
  name: string;
  status: "declared" | "withdrawn" | "potential";
  party: string;
  since: string;
  statement: string;
  statement_fr?: string;
  source_url: string[];
  proposals: Proposal[];
}

export interface ElectionFact {
  key: string;
  text: string;
  text_fr?: string;
  source_url: string;
}

export interface Election {
  updated: string;
  facts: ElectionFact[];
  /** Keyed by profile slug. */
  candidates: Record<string, Candidate>;
  others: { date: string; source_url: string; names: { name: string; party: string }[] };
}

export const FRANCE_2027 = data as unknown as Election;

const PARTICLES = new Set(["de", "du", "des", "d'", "von", "van"]);

/** Sort key: the surname as French usage files it ("Villepin", "Le Pen"). */
export function surname(name: string): string {
  const [, ...rest] = name.split(/\s+/);
  while (rest.length > 1 && PARTICLES.has(rest[0].toLowerCase())) rest.shift();
  return rest.join(" ") || name;
}
