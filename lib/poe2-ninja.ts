import { GAMES } from "./games";
import { fetchJson, itemPriceKey, sparkPointsFrom, type SparkLine } from "./poe-ninja";

/**
 * Path of Exile 2 live prices from poe.ninja (documented at https://poe.ninja/docs/api). PoE2 has
 * no stash currency scrape: every currency-like category comes from the exchange overview, and
 * uniques from the stash item overview. Both quote prices in `core.primary` (Divine or Exalted Orbs, see exaltedPerUnit) with an
 * Exalted-per-Divine rate in `core.rates`; everything here is converted to Exalted Orbs, PoE2's
 * base currency (it's what the history in db/history-poe2.duckdb is in). One rate - the Currency
 * response's - converts every category, so prices from different responses stay consistent.
 */

/** Exchange categories, as poe.ninja's PoE2 economy pages name them. */
export const POE2_EXCHANGE_TYPES = [
  "Currency",
  "Fragments",
  "Abyss",
  "UncutGems",
  "LineageSupportGems",
  "Essences",
  "SoulCores",
  "Idols",
  "Runes",
  "Ritual",
  "Expedition",
  "Delirium",
  "Breach",
  "Verisium",
  "Forgemarks",
] as const;

/** Unique categories (plural, unlike PoE1's UniqueWeapon). Past-league history has UniqueTablets
 *  too (poe2scout's unique "map" category, scripts/ingest-poe2-history.ts). */
export const POE2_UNIQUE_TYPES = [
  "UniqueWeapons",
  "UniqueArmours",
  "UniqueAccessories",
  "UniqueFlasks",
  "UniqueCharms",
  "UniqueJewels",
  "UniqueSanctumRelics",
  "UniqueTablets",
] as const;

/** Stash categories priced per rarity: one line per base and Normal/Magic/Rare `variant`, keyed
 *  name::variant. poe2scout has no history for them, so they get prices but no forecast. */
export const POE2_VARIANT_TYPES = ["PrecursorTablets"] as const;

const POE2_STASH_TYPES = [...POE2_UNIQUE_TYPES, ...POE2_VARIANT_TYPES];

export const POE2_CATEGORIES: readonly string[] = [...POE2_EXCHANGE_TYPES, ...POE2_STASH_TYPES];

interface Core {
  primary?: string;
  rates?: Record<string, number>;
}
interface ExchangeResponse {
  core?: Core;
  lines?: { id: string; primaryValue: number; volumePrimaryValue?: number; sparkline?: SparkLine }[];
  items?: { id: string; name: string }[];
}
interface StashResponse {
  core?: Core;
  lines?: {
    name: string;
    baseType?: string;
    /** PrecursorTablets: "Normal" / "Magic" / "Rare". */
    variant?: string;
    primaryValue: number;
    listingCount?: number;
    corrupted?: boolean;
    detailsId?: string;
    sparkLine?: SparkLine;
  }[];
}

export interface Poe2Price {
  /** Exalted Orbs (the pipeline's base-currency field). */
  chaosValue: number;
  type: string;
  spark?: Array<number | null>;
  sellerCount?: number;
  detailsId?: string;
  /** Exchange items: units traded (poe.ninja's volume / price, both in its primary currency) - the thin-market test in lib/flip-suggestions.ts. */
  unitsTraded?: number;
}

export interface Poe2Prices {
  currency: Map<string, Poe2Price>;
  /** Keyed by itemPriceKey(name, variant) - uniques have no variant, Precursor Tablets do. */
  items: Map<string, Poe2Price>;
  /** Exalted Orbs per Divine Orb. */
  divineRate?: number;
}

const url = (route: string, league: string, type: string) =>
  `${GAMES.poe2.ninjaApi}/economy/${route}?league=${encodeURIComponent(league)}&type=${type}`;

/**
 * Exalted Orbs per unit of each currency poe.ninja may quote in (`core.primary`), from the Currency
 * response. The unit changes over a league: Conquerors of Wraeclast's first hours were quoted in
 * Exalted, earlier leagues seen mid-league in Divines. `core.rates` is "how many of X one primary buys".
 * Undefined when the Divine rate can't be worked out.
 */
export function exaltedPerUnit(res: ExchangeResponse | null | undefined): Record<string, number> | undefined {
  const primary = res?.core?.primary;
  if (!primary) return undefined;
  const rates: Record<string, number> = { ...res?.core?.rates, [primary]: 1 };
  const perPrimary = rates.exalted;
  if (!(perPrimary > 0)) return undefined;
  const out: Record<string, number> = {};
  for (const [unit, perOne] of Object.entries(rates)) if (perOne > 0) out[unit] = perPrimary / perOne;
  // The Divine Orb's own line is less rounded than a rate well below 1 (0.03774 Divine per Exalted).
  const line = primary === "divine" ? undefined : res?.lines?.find((l) => l.id === "divine");
  if (line && line.primaryValue > 0) out.divine = line.primaryValue * perPrimary;
  return out.divine > 0 ? out : undefined;
}

export async function getPoe2Prices(league: string): Promise<Poe2Prices> {
  const [exchange, stash] = await Promise.all([
    Promise.all(POE2_EXCHANGE_TYPES.map((t) => fetchJson<ExchangeResponse>(url("exchange/current/overview", league, t)))),
    Promise.all(POE2_STASH_TYPES.map((t) => fetchJson<StashResponse>(url("stash/current/item/overview", league, t)))),
  ]);
  const perUnit = exaltedPerUnit(exchange[0]);
  const currency = new Map<string, Poe2Price>();
  const items = new Map<string, Poe2Price>();
  if (!perUnit) return { currency, items };
  const divineRate = perUnit.divine;

  exchange.forEach((res, i) => {
    const type = POE2_EXCHANGE_TYPES[i];
    const rate = perUnit[res?.core?.primary ?? ""];
    if (!res || !rate) return;
    const names = new Map(res.items?.map((item) => [item.id, item.name]));
    for (const line of res.lines ?? []) {
      const name = names.get(line.id);
      if (!name || !(line.primaryValue > 0) || currency.has(name)) continue;
      const unitsTraded = line.volumePrimaryValue !== undefined ? line.volumePrimaryValue / line.primaryValue : undefined;
      currency.set(name, { chaosValue: line.primaryValue * rate, type, spark: sparkPointsFrom(line.sparkline), unitsTraded });
    }
  });
  // The base currency, exactly (quoted in Divines, its line is 1/rate, which rounds).
  currency.set("Exalted Orb", { ...currency.get("Exalted Orb"), chaosValue: 1, type: "Currency" });
  currency.set("Divine Orb", { ...currency.get("Divine Orb"), chaosValue: divineRate, type: "Currency" });

  stash.forEach((res, i) => {
    const type = POE2_STASH_TYPES[i];
    const rate = perUnit[res?.core?.primary ?? ""];
    if (!res || !rate) return;
    const byVariant = (POE2_VARIANT_TYPES as readonly string[]).includes(type);
    // A unique can have several lines (corrupted, another base): the uncorrupted one with the most
    // listings wins, matching the history, which is one price per unique name.
    const best = new Map<string, NonNullable<StashResponse["lines"]>[number]>();
    for (const line of res.lines ?? []) {
      if (!(line.primaryValue > 0)) continue;
      const key = itemPriceKey(line.name, byVariant ? line.variant : undefined);
      const prev = best.get(key);
      const better =
        !prev ||
        (prev.corrupted && !line.corrupted) ||
        (!!prev.corrupted === !!line.corrupted && (line.listingCount ?? 0) > (prev.listingCount ?? 0));
      if (better) best.set(key, line);
    }
    for (const [key, line] of best) {
      items.set(key, {
        chaosValue: line.primaryValue * rate,
        type,
        spark: sparkPointsFrom(line.sparkLine),
        sellerCount: line.listingCount,
        detailsId: line.detailsId,
      });
    }
  });
  return { currency, items, divineRate };
}
