import "server-only";
import type { Game } from "./games";
import { getAllCurrentCurrencyPrices, getAllCurrentItemPrices, itemPriceKey } from "./poe-ninja";
import { getActiveTypes } from "./price-snapshot";
import { getFaustusPrices } from "./faustus";
import { getPoe2Prices } from "./poe2-ninja";

/**
 * Live poe.ninja prices for the precomputed predictions (lib/precomputed-predictions.ts) and the item
 * page, so "current price" is this hour's, not the daily job's. The job runs once a day (~00:40
 * UTC); by midday on league day 3 of Conquerors of Wraeclast, 417 of 767 PoE 2 prices had moved by
 * more than 25% since (146 by more than 2x), and live poe.ninja was within 10% of GGG's own hourly
 * exchange price for 167 of 396 exchange items vs 70 for the job's price (2026-12-14).
 *
 * Looks items up the way the job priced them (lib/flip-suggestions.ts): PoE 1 - the item map, then
 * the currency map for types poe.ninja moved to its exchange endpoint, then GGG's exchange (Faustus)
 * for currency; PoE 2 - the currency map, then the item map. Prices come from poe.ninja's own 20-minute
 * response cache (lib/poe-ninja.ts's fetchJson), so every caller in one server instance sees the same
 * numbers.
 *
 * Never throws: undefined (no usable live data) means callers keep the file's prices.
 */

export interface LivePrice {
  /** Base currency: Chaos in PoE 1, Exalted in PoE 2 (the pipeline's `chaos*` fields - lib/games.ts). */
  chaosValue: number;
  divineValue?: number;
}

export interface LivePrices {
  /** When these prices were read (ISO). */
  fetchedAt: string;
  /** Base currency per Divine Orb. */
  divineRate?: number;
  lookup(category: "currency" | "item", historyName: string, variant: string | undefined): LivePrice | undefined;
}

/** How long one built lookup is reused - under poe.ninja's 20-minute response cache, so a rebuild
 *  usually costs no requests. */
const LOOKUP_TTL_MS = 10 * 60 * 1000;
/** A request waits this long for live prices on a cold instance, then answers with the file's
 *  prices; the fetch carries on and the next request gets live ones. */
export const LIVE_PRICE_WAIT_MS = 6_000;

const cache: Partial<Record<string, { promise: Promise<LivePrices | undefined>; expiresAt: number; value?: LivePrices }>> = {};

function withDivine(chaosValue: number, divineRate: number | undefined): LivePrice {
  return { chaosValue, divineValue: divineRate ? chaosValue / divineRate : undefined };
}

async function buildPoe1(league: string): Promise<LivePrices | undefined> {
  const active = await getActiveTypes(league);
  const [currency, items, faustus] = await Promise.all([
    getAllCurrentCurrencyPrices(league, active.currency),
    getAllCurrentItemPrices(league, active.item),
    getFaustusPrices(league).catch(() => new Map<string, { chaosValue: number }>()),
  ]);
  if (currency.size === 0 && items.size === 0) return undefined;
  const divineRate = currency.get("Divine Orb")?.chaosValue ?? faustus.get("Divine Orb")?.chaosValue;
  const positive = (v: number | undefined) => (v !== undefined && v > 0 ? v : undefined);
  return {
    fetchedAt: new Date().toISOString(),
    divineRate,
    lookup(category, historyName, variant) {
      let chaos: number | undefined;
      if (category === "item") {
        chaos = positive(items.get(itemPriceKey(historyName, variant))?.chaosValue);
        if (chaos === undefined && !variant) chaos = positive(currency.get(historyName)?.chaosValue);
      } else {
        chaos = positive(currency.get(historyName)?.chaosValue) ?? positive(faustus.get(historyName)?.chaosValue);
      }
      return chaos === undefined ? undefined : withDivine(chaos, divineRate);
    },
  };
}

async function buildPoe2(league: string): Promise<LivePrices | undefined> {
  const prices = await getPoe2Prices(league);
  if (prices.currency.size === 0 && prices.items.size === 0) return undefined;
  const { divineRate } = prices;
  return {
    fetchedAt: new Date().toISOString(),
    divineRate,
    lookup(category, historyName, variant) {
      const p =
        category === "currency"
          ? (prices.currency.get(historyName) ?? prices.items.get(itemPriceKey(historyName, variant)))
          : (prices.items.get(itemPriceKey(historyName, variant)) ?? (variant ? undefined : prices.currency.get(historyName)));
      return p && p.chaosValue > 0 ? withDivine(p.chaosValue, divineRate) : undefined;
    },
  };
}

/** This hour's prices, waiting for them however long poe.ninja takes (scripts use this). */
export function getLivePrices(game: Game, league: string): Promise<LivePrices | undefined> {
  const key = `${game}:${league}`;
  const hit = cache[key];
  if (hit && hit.expiresAt > Date.now()) return hit.promise;
  const entry: NonNullable<(typeof cache)[string]> = {
    promise: (game === "poe2" ? buildPoe2(league) : buildPoe1(league)).catch(() => undefined),
    expiresAt: Date.now() + LOOKUP_TTL_MS,
    value: hit?.value,
  };
  entry.promise.then((v) => {
    if (v) entry.value = v;
    else if (cache[key] === entry) cache[key] = undefined; // don't hold a failed read for 10 minutes
  });
  cache[key] = entry;
  return entry.promise;
}

/** For request handlers: live prices if they arrive within LIVE_PRICE_WAIT_MS, else the last good
 *  ones this instance had (if any), else undefined. */
export async function getLivePricesQuickly(game: Game, league: string): Promise<LivePrices | undefined> {
  const promise = getLivePrices(game, league);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), LIVE_PRICE_WAIT_MS);
  });
  const result = await Promise.race([promise, timeout]);
  clearTimeout(timer);
  return result ?? cache[`${game}:${league}`]?.value;
}
