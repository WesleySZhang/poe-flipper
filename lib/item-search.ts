import "server-only";
import { formatItemDisplayName, parseItemPriceKey } from "./poe-ninja";
import { getCurrencyPricesPreferSnapshot, getItemPricesPreferSnapshot } from "./price-snapshot";
import { GAMES, type Game } from "./games";
import { getKnownNames } from "./growth-ratios";
import { POE2_ITEMS } from "./poe2-items";
import { getPoe2PricesPreferSnapshot } from "./poe2-price-snapshot";

/**
 * Name search over everything poe.ninja currently prices, for the header's global search box - so
 * it also finds an item with no prediction/history at all (the detail page handles that case),
 * unlike matching against lib/flip-suggestions.ts's candidates. Reads the daily price snapshot (same
 * source as the detail page, live fallback if missing), so a query costs an in-memory scan, not a
 * poe.ninja request.
 */
export interface ItemSearchResult {
  /** Which game's item page to open (lib/games.ts's itemPagePath) - both games are searched, and a
   *  name in both shows twice. */
  game: Game;
  /** Which detail-page route segment to link to - "currency" wins for a name priced in both maps,
   *  the same direction components/item-detail-panel.tsx's own fallback resolves. */
  category: "currency" | "item";
  name: string;
  variant?: string;
  displayName: string;
  /** poe.ninja's own bucket (Scarab, SkillGem, ...), shown as a small hint next to the name. Empty
   *  for an unpriced currency (the history doesn't store it). */
  type: string;
  /** No price in the current league yet (PoE2 only). */
  unpriced?: boolean;
}

interface IndexEntry extends ItemSearchResult {
  lower: string;
}

let index: { currency: object; items: object; entries: IndexEntry[] } | undefined;
let poe2Index: { currency: object; entries: IndexEntry[] } | undefined;

/**
 * PoE2's daily snapshot (live poe.ninja if it's missing), rebuilt when it changes, plus every item in
 * the game (lib/poe2-items.ts) or in a past league's history: in a league's first days poe.ninja lists
 * almost no uniques (2 on Conquerors of Wraeclast's first day), and every item has a page regardless.
 */
async function getPoe2Index(): Promise<IndexEntry[]> {
  const prices = await getPoe2PricesPreferSnapshot(GAMES.poe2.currentLeague);
  if (poe2Index && poe2Index.currency === prices.currency) return poe2Index.entries;
  const entries: IndexEntry[] = [];
  for (const [name, price] of prices.currency) {
    entries.push({ game: "poe2", category: "currency", name, displayName: name, type: price.type, lower: name.toLowerCase() });
  }
  for (const [key, price] of prices.items) {
    const { name, variant } = parseItemPriceKey(key);
    const displayName = formatItemDisplayName(name, variant);
    entries.push({ game: "poe2", category: "item", name, variant, displayName, type: price.type, lower: displayName.toLowerCase() });
  }
  const priced = new Set(entries.map((e) => e.name));
  const known = await getKnownNames("poe2").catch(() => []); // search still works on live prices alone
  const listed = (["item", "currency"] as const).flatMap((category) =>
    Object.entries(POE2_ITEMS[category]).map(([name, type]) => ({ category, name, type }))
  );
  for (const { category, name, type } of [...listed, ...known]) {
    if (priced.has(name)) continue;
    priced.add(name);
    entries.push({ game: "poe2", category, name, displayName: name, type: type ?? "", unpriced: true, lower: name.toLowerCase() });
  }
  poe2Index = { currency: prices.currency, entries };
  return entries;
}

async function getIndex(league: string): Promise<IndexEntry[]> {
  const [currency, items] = await Promise.all([
    getCurrencyPricesPreferSnapshot(league),
    getItemPricesPreferSnapshot(league),
  ]);
  // Same Map objects come back until the underlying snapshot/cache turns over, so identity is a
  // valid "nothing changed" check - the ~24k-entry index is rebuilt only then.
  if (index && index.currency === currency && index.items === items) return index.entries;

  const entries: IndexEntry[] = [];
  const seen = new Set<string>();
  for (const [name, price] of currency) {
    seen.add(name);
    entries.push({ game: "poe1", category: "currency", name, displayName: name, type: price.type, lower: name.toLowerCase() });
  }
  for (const [key, price] of items) {
    const { name, variant } = parseItemPriceKey(key);
    if (!variant && seen.has(name)) continue; // already listed as currency
    const displayName = formatItemDisplayName(name, variant);
    entries.push({ game: "poe1", category: "item", name, variant, displayName, type: price.type, lower: displayName.toLowerCase() });
  }
  index = { currency, items, entries };
  return entries;
}

// Lower rank = better: a name that starts with the query, then one with a word that does, then any
// other substring hit.
function rank(lower: string, query: string): number {
  if (lower.startsWith(query)) return 0;
  if (lower.includes(` ${query}`) || lower.includes(`(${query}`)) return 1;
  return lower.includes(query) ? 2 : -1;
}

/** `game`: only that game's items (the site-wide game); omitted = both. */
export async function searchItems(league: string, query: string, limit: number, game?: Game): Promise<ItemSearchResult[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Array<{ entry: IndexEntry; rank: number }> = [];
  const [poe1Entries, poe2Entries] = await Promise.all([
    game === "poe2" ? [] : getIndex(league),
    game === "poe1" ? [] : getPoe2Index(),
  ]);
  for (const entry of [...poe1Entries, ...poe2Entries]) {
    const r = rank(entry.lower, q);
    if (r >= 0) hits.push({ entry, rank: r });
  }
  hits.sort((a, b) => a.rank - b.rank || a.entry.lower.length - b.entry.lower.length || a.entry.lower.localeCompare(b.entry.lower));
  return hits.slice(0, limit).map(({ entry }) => ({
    game: entry.game,
    category: entry.category,
    name: entry.name,
    variant: entry.variant,
    displayName: entry.displayName,
    type: entry.type,
    unpriced: entry.unpriced,
  }));
}
