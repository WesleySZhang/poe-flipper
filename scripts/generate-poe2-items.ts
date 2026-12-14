/**
 * Regenerates lib/poe2-items.json: every PoE 2 unique and exchange item the official trade site knows,
 * priced or not, so search and item pages cover an item before poe.ninja lists it. Rerun when a league
 * or patch adds items (docs/new-league.md).
 *
 *   npx tsx scripts/generate-poe2-items.ts           # counts only
 *   npx tsx scripts/generate-poe2-items.ts --write   # replace lib/poe2-items.json
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const API = "https://www.pathofexile.com/api/trade2/data";
const OUT = join(__dirname, "..", "lib", "poe2-items.json");

/** Trade site group -> poe.ninja's category name (lib/poe2-ninja.ts). */
const UNIQUE_TYPES: Record<string, string> = {
  accessory: "UniqueAccessories",
  armour: "UniqueArmours",
  flask: "UniqueFlasks",
  jewel: "UniqueJewels",
  map: "UniqueTablets", // every PoE2 unique "map" is a Precursor Tablet; poe.ninja calls them UniqueTablets
  sanctum: "UniqueSanctumRelics",
  weapon: "UniqueWeapons",
};

interface TradeData<T> {
  result: { id: string; entries: T[] }[];
}

async function get<T>(path: string): Promise<TradeData<T>> {
  const res = await fetch(`${API}/${path}`, { headers: { "User-Agent": "poe-flipper/1.0" } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as TradeData<T>;
}

async function main() {
  const items = await get<{ type: string; name?: string; flags?: { unique?: boolean } }>("items");
  const statics = await get<{ id: string; text: string }>("static");
  const item: Record<string, string> = {};
  const currency: Record<string, string> = {};
  for (const group of items.result) {
    for (const e of group.entries) {
      if (!e.name || !e.flags?.unique) continue;
      const type = group.id === "flask" && e.type.endsWith("Charm") ? "UniqueCharms" : UNIQUE_TYPES[group.id];
      if (!type) throw new Error(`Uniques in an unknown trade site group: ${group.id}`);
      item[e.name] = type;
    }
  }
  for (const group of statics.result) {
    // "sep" entries are headings inside a group. Waystones have no poe.ninja price.
    if (group.id === "Waystones") continue;
    for (const e of group.entries) if (e.id !== "sep" && e.text) currency[e.text] = group.id;
  }
  const counts = `${Object.keys(item).length} uniques, ${Object.keys(currency).length} exchange items`;
  if (Object.keys(item).length < 400 || Object.keys(currency).length < 400) throw new Error(`Suspiciously few items (${counts}).`);
  const sorted = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  console.log(counts);
  if (process.argv.includes("--write")) writeFileSync(OUT, JSON.stringify({ item: sorted(item), currency: sorted(currency) }, null, 1) + "\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
