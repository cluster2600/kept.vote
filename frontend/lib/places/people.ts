// Elected members of a town that has a dossier. Generated from the same sourced
// records as their profiles (data/<id>_*.json); every text is [English, French].
import data from "./vevey-people.json";
import type { Text } from "./index";

export interface Person {
  /** Politician id, for the link to the profile. */
  id: string;
  name: string;
  party: string;
  /** Office held or held until recently, when it is more than a council seat. */
  office: Text;
  work: Text[];
  mandates: Text[];
  boards: Text[];
}

export interface PeopleGroup {
  title: Text;
  /** Shown open; the other groups open on a click. */
  open?: 1;
  people: Person[];
}

export const VEVEY_PEOPLE = data as unknown as PeopleGroup[];

/** Ids of the politicians whose office is in the town, not in the country. */
export const LOCAL_IDS: ReadonlySet<string> = new Set(
  VEVEY_PEOPLE.flatMap((group) => group.people.map((person) => person.id)),
);
