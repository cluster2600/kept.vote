// Wikidata queries for the people kept.vote should cover: the current head of
// state, head of government and national ministers of every covered country.
// Covered countries are listed in docs/PROFILE_FORMAT.md (bio.country_code).

/** ISO 3166-1 alpha-2 code -> Wikidata item of the country. */
export const COUNTRIES: Record<string, string> = {
  AT: "Q40", BE: "Q31", BG: "Q219", HR: "Q224", CY: "Q229", CZ: "Q213", DK: "Q35", EE: "Q191", FI: "Q33",
  FR: "Q142", DE: "Q183", GR: "Q41", HU: "Q28", IE: "Q27", IT: "Q38", LV: "Q211", LT: "Q37", LU: "Q32",
  MT: "Q233", NL: "Q55", PL: "Q36", PT: "Q45", RO: "Q218", SK: "Q214", SI: "Q215", ES: "Q29", SE: "Q34",
  CH: "Q39", NO: "Q20", LB: "Q822", SY: "Q858", IL: "Q801", PS: "Q219060",
};

// Birth date with its precision (11 = day): the profile's birth_date comes
// from here, never from the model.
const PERSON = `
  ?person wdt:P31 wd:Q5 .
  FILTER NOT EXISTS { ?person wdt:P570 ?died }
  OPTIONAL { ?person p:P569/psv:P569 ?bv . ?bv wikibase:timeValue ?birth ; wikibase:timePrecision ?prec . }
  ?article schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;

/** Current heads of state and government of every covered country. */
export function leadersQuery(): string {
  const values = Object.entries(COUNTRIES).map(([code, q]) => `(wd:${q} "${code}")`).join(" ");
  return `SELECT DISTINCT ?person ?personLabel ?code ?kind ?countryLabel ?article ?birth ?prec WHERE {
  VALUES (?country ?code) { ${values} }
  VALUES (?prop ?ps ?kind) { (p:P35 ps:P35 "head_of_state") (p:P6 ps:P6 "head_of_government") }
  ?country ?prop ?st . ?st ?ps ?person .
  FILTER NOT EXISTS { ?st pq:P582 ?end }
  FILTER NOT EXISTS { ?st wikibase:rank wikibase:DeprecatedRank }${PERSON}`;
}

/** Current national ministers of one country. */
export function ministersQuery(code: string): string {
  return `SELECT DISTINCT ?person ?personLabel ?code ?kind ?posLabel ?article ?birth ?prec WHERE {
  BIND("${code}" AS ?code)
  BIND("minister" AS ?kind)
  ?pos wdt:P1001 wd:${COUNTRIES[code]} ; wdt:P279 wd:Q83307 .
  ?person p:P39 ?st . ?st ps:P39 ?pos ; pq:P580 ?start .
  FILTER NOT EXISTS { ?st pq:P582 ?end }
  FILTER(?start > "2018-01-01"^^xsd:dateTime)${PERSON}`;
}
