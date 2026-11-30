// The SPARQL that powers the site. Shared by the browser (assets/js/app.js)
// and by the deploy-time snapshot script (scripts/snapshot.mjs).

export const ENDPOINT = "https://query.semlab.io/proxy/wdqs/bigdata/namespace/wdq/sparql";
export const ITEM_URL = "https://base.semlab.io/wiki/Item:";
export const PROJECT_ITEM = "Q20719";
export const UNION_ITEM = "Q27053";

// One row per member of the Local 496 project (Q20719):
// name, instruments, the address the directory lists, coordinates, GeoNames ID and page.
export const MEMBERS_QUERY = `
PREFIX wd: <http://base.semlab.io/entity/>
PREFIX wdt: <http://base.semlab.io/prop/direct/>
PREFIX p: <http://base.semlab.io/prop/>
PREFIX ps: <http://base.semlab.io/prop/statement/>
PREFIX pq: <http://base.semlab.io/prop/qualifier/>
PREFIX pr: <http://base.semlab.io/prop/reference/>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT ?item ?name
       (GROUP_CONCAT(DISTINCT ?instrument; separator="|") AS ?instruments)
       (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases)
       (SAMPLE(?address_) AS ?address)
       (SAMPLE(?city_) AS ?city)
       (SAMPLE(?coord_) AS ?coord)
       (SAMPLE(?geonames_) AS ?geonames)
       (SAMPLE(?page_) AS ?page)
       (SAMPLE(?thumb_) AS ?thumb)
       (SAMPLE(?wikidata_) AS ?wikidata)
WHERE {
  ?item wdt:P11 wd:${PROJECT_ITEM} ;      # part of project: Local 496
        wdt:P1 wd:Q1 ;                    # instance of: person
        wdt:P65 wd:${UNION_ITEM} ;        # member of: American Federation of Musicians, Local 496
        rdfs:label ?name .
  FILTER(LANG(?name) = "en")
  OPTIONAL { ?item wdt:P57 ?ins . ?ins rdfs:label ?instrument . FILTER(LANG(?instrument) = "en") }
  OPTIONAL { ?item skos:altLabel ?alias . FILTER(LANG(?alias) = "en") }
  OPTIONAL {
    ?item p:P69 ?home .                                                   # lived in
    OPTIONAL { ?home ps:P69 ?c . ?c rdfs:label ?city_ . FILTER(LANG(?city_) = "en") }
    OPTIONAL { ?home pq:P152 ?address_ }                                  # street address
    OPTIONAL { ?home pq:P146 ?coord_ }                                    # coordinate location
    OPTIONAL { ?home pq:P282 ?geonames_ }                                 # GeoNames ID of the residence
    OPTIONAL { ?home prov:wasDerivedFrom ?ref . ?ref pr:P87 ?page_ }      # directory page
  }
  OPTIONAL { ?item wdt:P3 ?thumb_ }                                       # thumbnail URL
  OPTIONAL { ?item wdt:P8 ?wikidata_ }                                    # Wikidata QID
}
GROUP BY ?item ?name
ORDER BY ?name`;

const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|2nd|3rd)$/i;

/** Family name used for sorting: drops quoted nicknames and Jr./Sr./3rd. */
export function familyName(name) {
  const parts = name.replace(/"[^"]*"/g, " ").replace(/,/g, " ").trim().split(/\s+/);
  while (parts.length > 1 && SUFFIX.test(parts[parts.length - 1])) parts.pop();
  return parts[parts.length - 1] || name;
}

/** Turn SPARQL JSON results into plain member objects. */
export function parseMembers(json) {
  const val = (row, key) => (row[key] ? row[key].value : "");
  return json.results.bindings.map((row) => {
    const name = val(row, "name");
    const point = /Point\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/.exec(val(row, "coord"));
    const address = val(row, "address");
    const thumb = val(row, "thumb");
    const page = parseInt(val(row, "page"), 10);
    const geonames = val(row, "geonames");
    return {
      id: val(row, "item").split("/").pop(),
      name,
      family: familyName(name),
      instruments: val(row, "instruments").split("|").filter(Boolean).sort(),
      aliases: val(row, "aliases").split("|").filter(Boolean),
      address,
      street: address.split(",")[0].trim(),
      city: val(row, "city").replace(/\s*\(.*\)\s*$/, ""),
      lon: point ? Number(point[1]) : null,
      lat: point ? Number(point[2]) : null,
      page: Number.isFinite(page) ? page : null,
      thumb: /^https:\/\//.test(thumb) ? thumb : "",
      wikidata: val(row, "wikidata"),
      geonames: /^\d+$/.test(geonames) ? geonames : "",
    };
  });
}

// People in the Local 496 project who have at least one family or partner relation.
export const FAMILY_PEOPLE_QUERY = `
PREFIX wd: <http://base.semlab.io/entity/>
PREFIX wdt: <http://base.semlab.io/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>

SELECT ?person ?name
       (SAMPLE(?description_) AS ?description)
       (GROUP_CONCAT(DISTINCT ?instrument; separator="|") AS ?instruments)
       (SAMPLE(?thumb_) AS ?thumb)
       (SAMPLE(?wikidata_) AS ?wikidata)
       (SAMPLE(?local496_) AS ?local496)
WHERE {
  ?person wdt:P1 wd:Q1 ;
          wdt:P11 wd:${PROJECT_ITEM} .
  { ?person wdt:P113 ?someone } UNION { ?person wdt:P123 ?someone }
  ?person rdfs:label ?name .
  FILTER(LANG(?name) = "en")
  OPTIONAL { ?person schema:description ?description_ . FILTER(LANG(?description_) = "en") }
  OPTIONAL { ?person wdt:P57 ?ins . ?ins rdfs:label ?instrument . FILTER(LANG(?instrument) = "en") }
  OPTIONAL { ?person wdt:P3 ?thumb_ }
  OPTIONAL { ?person wdt:P8 ?wikidata_ }
  OPTIONAL { ?person wdt:P65 wd:${UNION_ITEM} . BIND("1" AS ?local496_) }
}
GROUP BY ?person ?name
ORDER BY ?name`;

// Every relative (P113, with optional P119 kinship term) and life partner (P123)
// statement in the Local 496 project, together with its stated-in (P105) sources and page (P87).
export const FAMILY_LINKS_QUERY = `
PREFIX wd: <http://base.semlab.io/entity/>
PREFIX wdt: <http://base.semlab.io/prop/direct/>
PREFIX p: <http://base.semlab.io/prop/>
PREFIX ps: <http://base.semlab.io/prop/statement/>
PREFIX pq: <http://base.semlab.io/prop/qualifier/>
PREFIX pr: <http://base.semlab.io/prop/reference/>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT ?person ?kind ?kin ?relation ?relative ?source ?sourceLabel ?page
WHERE {
  ?person wdt:P11 wd:${PROJECT_ITEM} .
  {
    ?person p:P113 ?st .
    ?st ps:P113 ?relative .
    BIND("relative" AS ?kind)
    OPTIONAL { ?st pq:P119 ?kin . ?kin rdfs:label ?relation . FILTER(LANG(?relation) = "en") }
  } UNION {
    ?person p:P123 ?st .
    ?st ps:P123 ?relative .
    BIND("partner" AS ?kind)
    BIND("life partner" AS ?relation)
  }
  OPTIONAL {
    ?st prov:wasDerivedFrom ?ref .
    ?ref pr:P105 ?source .
    ?source rdfs:label ?sourceLabel .
    FILTER(LANG(?sourceLabel) = "en")
    OPTIONAL { ?ref pr:P87 ?page }
  }
}
ORDER BY ?person ?kind ?relation ?relative`;

/** Pull a concise year range or date cue from a Wikibase English description, if present. */
function extractDates(description) {
  if (!description) return "";
  const fullRange = /\([A-Z][a-z]+\s+\d{1,2},\s*(\d{4})\s*[–-]\s*[A-Z][a-z]+\s+\d{1,2},\s*(\d{4})\)/.exec(description);
  if (fullRange) return `${fullRange[1]}–${fullRange[2]}`;
  const yearRange = /\((\d{4})\s*[–-]\s*(\d{4})\)/.exec(description);
  if (yearRange) return `${yearRange[1]}–${yearRange[2]}`;
  const bornAbout = /\(born about (\d{4})\)/i.exec(description);
  if (bornAbout) return `b. ca. ${bornAbout[1]}`;
  const born = /\(born (\d{4})\)/i.exec(description);
  if (born) return `b. ${born[1]}`;
  const diedAbout = /died[^.;]*about (\d{4})/i.exec(description);
  if (diedAbout) return `d. ca. ${diedAbout[1]}`;
  return "";
}

/** Turn the two family SPARQL JSON responses into plain people and link arrays. */
export function parseFamilies(peopleJson, linksJson) {
  const val = (row, key) => (row[key] ? row[key].value : "");
  const qid = (row, key) => val(row, key).split("/").pop();

  const people = (peopleJson?.results?.bindings || []).map((row) => {
    const name = val(row, "name");
    const description = val(row, "description");
    const thumb = val(row, "thumb");
    return {
      id: qid(row, "person"),
      name,
      family: familyName(name),
      description,
      dates: extractDates(description),
      instruments: val(row, "instruments").split("|").filter(Boolean).sort(),
      thumb: /^https:\/\//.test(thumb) ? thumb : "",
      wikidata: val(row, "wikidata"),
      local496: val(row, "local496") === "1",
    };
  });

  // Group duplicate rows created by multiple cited sources on one statement.
  const byStatement = new Map();
  for (const row of linksJson?.results?.bindings || []) {
    const person = qid(row, "person");
    const relative = qid(row, "relative");
    const kind = val(row, "kind");
    const kin = qid(row, "kin");
    const relation = val(row, "relation");
    const key = `${person}|${kind}|${kin}|${relative}`;
    let entry = byStatement.get(key);
    if (!entry) {
      entry = { person, relative, kind, kin, relation, sources: [] };
      byStatement.set(key, entry);
    }
    const sourceId = qid(row, "source");
    const sourceLabel = val(row, "sourceLabel");
    const page = val(row, "page");
    if (sourceId && sourceLabel) {
      const exists = entry.sources.some((s) => s.id === sourceId && s.page === page);
      if (!exists) entry.sources.push({ id: sourceId, label: sourceLabel, page });
    }
  }

  return { people, links: [...byStatement.values()] };
}
