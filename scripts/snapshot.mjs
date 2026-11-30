// Save copies of the directory and family tree data so the site still works
// when the SPARQL endpoint cannot be reached from a visitor's browser.
//
//   node scripts/snapshot.mjs
//
// Runs the same queries the page runs (assets/js/queries.js) and writes the raw
// SPARQL JSON, plus the time it was fetched, to data/members.json and data/families.json.

import { mkdir, writeFile } from "node:fs/promises";
import {
  ENDPOINT,
  MEMBERS_QUERY,
  FAMILY_PEOPLE_QUERY,
  FAMILY_LINKS_QUERY,
  parseMembers,
  parseFamilies,
} from "../assets/js/queries.js";

const HEADERS = {
  Accept: "application/sparql-results+json",
  "User-Agent": "semlab-data-process (linked-jazz-local-496 site build)",
};

async function runQuery(query, label) {
  const response = await fetch(`${ENDPOINT}?query=${encodeURIComponent(query)}`, { headers: HEADERS });
  if (!response.ok) {
    console.error(`${label} query answered ${response.status} ${response.statusText}`);
    process.exit(1);
  }
  return response.json();
}

const dataDir = new URL("../data/", import.meta.url);
await mkdir(dataDir, { recursive: true });
const fetched = new Date().toISOString();

const membersJson = await runQuery(MEMBERS_QUERY, "Members");
const members = parseMembers(membersJson);
if (members.length === 0) {
  console.error("The members query returned no members; not writing a snapshot.");
  process.exit(1);
}
membersJson.fetched = fetched;
await writeFile(new URL("members.json", dataDir), JSON.stringify(membersJson));
console.log(`Saved ${members.length} members (${members.filter((m) => m.lat != null).length} with coordinates) to data/members.json`);

const [peopleJson, linksJson] = await Promise.all([
  runQuery(FAMILY_PEOPLE_QUERY, "Family people"),
  runQuery(FAMILY_LINKS_QUERY, "Family links"),
]);
const families = parseFamilies(peopleJson, linksJson);
if (families.people.length === 0) {
  console.error("The family query returned no people; not writing a snapshot.");
  process.exit(1);
}
await writeFile(new URL("families.json", dataDir), JSON.stringify({ people: peopleJson, links: linksJson, fetched }));
console.log(`Saved ${families.people.length} people and ${families.links.length} family links to data/families.json`);
