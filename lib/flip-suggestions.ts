import "server-only";
import { getAllCurrentCurrencyPrices, getAllCurrentItemPrices, itemPriceKey, formatItemDisplayName } from "./poe-ninja";
import { getCurrencyGrowthRatios, getItemGrowthRatios, type GrowthRatioRow } from "./growth-ratios";
import { getFaustusPrices, isFaustusTradeable } from "./faustus";
import { currentPredictorMode, predictGrowth, predictorRuntime, type GrowthPrediction, type PredictorMode } from "./prediction-model";
import type { PredictionInput } from "./prediction-features";
import { buildFlipRationale } from "./predicted-suggestion";
import type { Game } from "./games";
import { getPoe2Prices } from "./poe2-ninja";
import { isPoe2ExchangeTradeable } from "./poe2-exchange";
import { MEDIUM_TIER_MIN } from "./confidence";

// Guards against one specific failure mode: a rare item/variant (a corrupted 21/23% quality gem, an
// influence-exalted base) with only a handful of live sellers, where the historical training data
// swung wildly (e.g. 1.08x in one league, 8.94x in another) purely because one seller repriced it -
// not a real trend. Deliberately gated on BOTH a thin live market AND an extreme predicted ratio,
// not liquidity alone: an earlier version of this filter used only a seller-count floor and turned
// out to remove ~42% of all item suggestions (3000+ perfectly ordinary, modest predictions) - most
// niche gear/gem variants simply always have few concurrent sellers, which is normal and not a sign
// of anything wrong, so liquidity by itself was far too broad a signal. Restricting to also require
// an extreme ratio targets just the actual problem: of the ~10.6k current predictions, only 15
// (0.14%) show a >100% predicted swing, and all but 2 of those have 1-4 live sellers right now.
// Exchange-priced items (currency, cards, ...) have no seller count; they get the thin-market rating
// below instead (MIN_UNITS_TRADED), which lowers confidence rather than dropping the row.
const MIN_ITEM_SELLER_COUNT_FOR_EXTREME_RATIO = 5;
// "Extreme" here means outside a 2x/0.5x band - roughly the same territory the ~15 flagged rows
// occupied (all >=2x), with the low end mirrored for symmetry (a thin market can crash the same way
// it can spike).
const EXTREME_RATIO_HIGH = 2;
const EXTREME_RATIO_LOW = 0.5;

// The learned model's trained/validated range (see ml/README.md) - also what
// scripts/precompute-predictions.ts precomputes daily and components/flip-suggestions-panel.tsx caps
// its slider drag range to. Shared here (rather than each of those three redeclaring "1-30"
// independently) so the precomputed file, the live per-item "predicted curve" fallback below, and the
// UI's own notion of "past this point it's live, not precomputed" can never quietly drift apart.
export const CURVE_MIN_DURATION_DAYS = 1;
export const CURVE_MAX_DURATION_DAYS = 30;

// Thin market: the current price rests on too little trading to trust, so the row is rated Low
// (capped just under Medium) whatever its past leagues say. Exchange-priced items (both games):
// fewer than MIN_UNITS_TRADED units traded, from poe.ninja's volume / price - a unit count, so it's
// the same test for a 0.1c orb and a 500c card. Cheap bulk currency is nowhere near it (Covens
// 2026-12-07: Orb of Fusing ~116,000 units, Jeweller's ~74,000, Rain of Chaos ~680); the cards that
// topped the table at 1c had 0.17-2.3 (a fraction of one card: one trade set the price, often after
// a "crash" the model then expects to bounce back). Stash-priced items: fewer than MIN_STASH_SELLERS
// listings (the price is one seller's ask).
export const MIN_UNITS_TRADED = 5;
export const MIN_STASH_SELLERS = 2;
export const THIN_MARKET_CONFIDENCE = MEDIUM_TIER_MIN - 1;

function isThinExchange(chaosValue: number, unitsTraded: number | undefined): boolean {
  return unitsTraded !== undefined && chaosValue > 0 && unitsTraded < MIN_UNITS_TRADED;
}

function isThinStash(sellerCount: number | undefined): boolean {
  return sellerCount !== undefined && sellerCount < MIN_STASH_SELLERS;
}

const unitsFrom = (chaosValue: number, volumeChaos: number | undefined) =>
  volumeChaos !== undefined && chaosValue > 0 ? volumeChaos / chaosValue : undefined;

function isThinMarketOutlier(ratio: number, sellerCount: number | undefined): boolean {
  if (sellerCount === undefined || sellerCount >= MIN_ITEM_SELLER_COUNT_FOR_EXTREME_RATIO) return false;
  return ratio > EXTREME_RATIO_HIGH || ratio < EXTREME_RATIO_LOW;
}

export interface FlipSuggestion {
  name: string;
  /** Raw, pre-display-formatting name - what lib/price-history.ts's queries key on. Equal to `name`
   *  for currency (formatItemDisplayName is a no-op there); differs for items with a variant suffix
   *  like "(21/23c)" appended to `name` for display. */
  historyName: string;
  /** Undefined for currency - present for an item/gem/unique with a distinct quality/level/links
   *  variant, alongside historyName, so a caller can query its exact price history. */
  variant?: string;
  category: "currency" | "item";
  /** What the category filter groups by: the item's or currency's poe.ninja type bucket (SkillGem, Scarab, Currency, ...). */
  filterCategory: string;
  /** Whether GGG's Currency Exchange (Faustus) covers this exact name at all - see lib/faustus.ts.
   *  Only ever true for a small, evergreen currency subset; drives whether the "Faustus Price"
   *  on-demand button renders for this row at all. */
  faustusTradeable: boolean;
  currentChaosValue: number;
  /** Undefined only if the live Divine Orb price itself couldn't be fetched. */
  currentDivineValue?: number;
  predictedChaosValue: number;
  predictedDivineValue?: number;
  avgGrowthRatio: number;
  /** Growth with chaos debasement divided out - see GrowthRatioRow.avgRatioDivine. */
  avgGrowthRatioDivine?: number;
  leagueCount: number;
  /** Leagues backing the divine-denominated figures - can be lower than leagueCount, so the
   *  confidence hover quotes the right denominator in divine mode. */
  leagueCountDivine: number;
  /** How reliably this has gained before, 0-100 - see lib/confidence.ts. */
  confidence: number;
  confidenceDivine?: number;
  /** Share of past leagues that gained, for the "N of M leagues" hover text. */
  upFraction: number;
  upFractionDivine?: number;
  rationale: string;
  /** The original production estimate (plain average of past leagues' growth) that avgGrowthRatio replaces when a
   *  learned predictor is active - kept so the UI/tests can show or compare both. Equal to avgGrowthRatio when
   *  predictor is "baseline". */
  baselineGrowthRatio: number;
  baselineGrowthRatioDivine?: number;
  /** Which model produced avgGrowthRatio - see lib/prediction-model.ts. */
  predictor: PredictorMode;
  /** How wide the model's own forecast range is for THIS row, as a ratio-space multiple (>= 1) - see
   *  GrowthPrediction.forecastSpread. A different signal from `confidence`: that says how consistently this
   *  item has gained historically; this says how much the model itself trusts today's specific number.
   *  Undefined outside xgb mode, in divine-only rows, or when the model file has no quantile heads. */
  forecastSpread?: number;
  /** Set on a precomputed row the model didn't produce itself - see lib/horizon-fill.ts. Its confidence is already lowered. */
  estimate?: "interpolated" | "extended";
  /** The current price rests on too little trading (see MIN_UNITS_TRADED); confidence is already capped at Low. */
  thinMarket?: boolean;
}

/** A live-priced item ready to be scored, before the (cross-sectional) predictor runs over the whole set. */
interface Candidate {
  trend: GrowthRatioRow;
  category: "currency" | "item";
  filterCategory: string;
  chaosValue: number;
  spark?: Array<number | null>;
  thin?: boolean;
}

function buildSuggestion(
  baseTrend: GrowthRatioRow,
  prediction: GrowthPrediction,
  mode: PredictorMode,
  category: "currency" | "item",
  filterCategory: string,
  currentChaosValue: number,
  durationDays: number,
  divineRate: number | undefined,
  thin = false
): FlipSuggestion {
  // The learned predictor replaces the growth ratios (chaos and divine); everything else about the row - league
  // count, confidence, "N of M leagues gained" - still describes the past leagues it was learned from.
  // A Divine Orb is always worth exactly 1 Divine, whatever the model says about its divine ratio.
  const isDivine = category === "currency" && baseTrend.name === "Divine Orb";
  const trend = { ...baseTrend, avgRatio: prediction.ratio, avgRatioDivine: isDivine ? 1 : prediction.ratioDivine };
  const displayName = formatItemDisplayName(trend.name, trend.variant);
  const currentDivineValue = divineRate ? currentChaosValue / divineRate : undefined;
  return {
    name: displayName,
    historyName: trend.name,
    variant: trend.variant,
    category,
    filterCategory,
    // Faustus/Currency Exchange only ever covers plain evergreen currencies (see
    // FAUSTUS_NAME_TO_ID) - guarding on category defends against a coincidental name collision with
    // an item/unique, even though isFaustusTradeable would already return false for those today.
    faustusTradeable: category === "currency" && isFaustusTradeable(trend.name),
    currentChaosValue,
    currentDivineValue,
    predictedChaosValue: currentChaosValue * trend.avgRatio,
    // Grown by the divine-denominated ratio rather than converting the chaos prediction at today's
    // rate - the chaos prediction already includes however much chaos is expected to debase over
    // the window, so converting it at today's rate would double-count that inflation.
    predictedDivineValue:
      currentDivineValue !== undefined && trend.avgRatioDivine !== undefined
        ? currentDivineValue * trend.avgRatioDivine
        : undefined,
    avgGrowthRatio: trend.avgRatio,
    avgGrowthRatioDivine: trend.avgRatioDivine,
    leagueCount: trend.leagueCount,
    leagueCountDivine: trend.leagueCountDivine,
    confidence: thin ? Math.min(trend.confidence, THIN_MARKET_CONFIDENCE) : trend.confidence,
    confidenceDivine:
      thin && trend.confidenceDivine !== undefined ? Math.min(trend.confidenceDivine, THIN_MARKET_CONFIDENCE) : trend.confidenceDivine,
    upFraction: trend.upFraction,
    upFractionDivine: trend.upFractionDivine,
    rationale: buildFlipRationale(mode, trend.avgRatio, baseTrend.avgRatio, trend.leagueCount, durationDays),
    baselineGrowthRatio: baseTrend.avgRatio,
    baselineGrowthRatioDivine: baseTrend.avgRatioDivine,
    predictor: mode,
    forecastSpread: prediction.forecastSpread,
    thinMarket: thin || undefined,
  };
}

// Short-lived cache, keyed on every input this function's result actually depends on - this is the
// expensive live-fallback path (a full DB growth-ratio scan across every item plus the learned
// model, run cross-sectionally) that app/api/_routes/flip-suggestions.ts only reaches when the daily
// precomputed file is missing/stale, but the per-item detail page (components/item-detail-panel.tsx)
// hits it directly for its "predicted curve" fetch AND its own live-suggestions fallback on every
// mount, alongside sibling requests (divination-flips, item-detail) that also do their own heavy DB
// work. Without this, several of those concurrent, uncached, DB-heavy calls landing at once could
// serialize behind each other for tens of seconds - reported as "extreme lag navigating" even to
// unrelated pages, since a slow synchronous DB query blocks the whole single-threaded dev server, not
// just the one request that triggered it. TTL is short since this depends on live, moving prices.
const CACHE_TTL_MS = 60 * 1000;
interface CacheEntry {
  promise: Promise<FlipSuggestion[]>;
  expiresAt: number;
}
const cache = new Map<string, CacheEntry>();

/**
 * Ranks items/currency by projected growth from the current league day over the given duration.
 * Returns every matching row (no top-N cap) - the UI paginates and category-filters client-side,
 * and capping here would silently hide whole categories whenever one category's ratios dominate.
 */
export async function getFlipSuggestions(
  league: string,
  currentDay: number,
  durationDays: number,
  game: Game = "poe1"
): Promise<FlipSuggestion[]> {
  const key = `${game}:${league}:${currentDay}:${durationDays}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  // Cached as the in-flight PROMISE, not just its resolved value - concurrent callers within the
  // same tick (exactly what the item-detail page's simultaneous fetches produce) share this one
  // computation instead of each independently kicking off their own, which plain "cache the result
  // after it resolves" would still allow (every concurrent caller would see a cache miss before the
  // first one finishes). A rejected promise is removed immediately so a transient failure doesn't
  // poison the cache for the rest of its TTL.
  const promise =
    game === "poe2"
      ? computePoe2FlipSuggestions(league, currentDay, durationDays)
      : computeFlipSuggestions(league, currentDay, durationDays);
  cache.set(key, { promise, expiresAt: Date.now() + CACHE_TTL_MS });
  promise.catch(() => cache.delete(key));
  return promise;
}

async function computeFlipSuggestions(
  league: string,
  currentDay: number,
  durationDays: number
): Promise<FlipSuggestion[]> {
  const [currencyTrends, itemTrends, currencyPrices, itemPrices, faustusPrices] = await Promise.all([
    getCurrencyGrowthRatios({ currentDay, durationDays, excludeLeague: league }),
    getItemGrowthRatios({ currentDay, durationDays, excludeLeague: league }),
    getAllCurrentCurrencyPrices(league),
    getAllCurrentItemPrices(league),
    getFaustusPrices(league),
  ]);

  // Expensive items are really priced (by traders) in Divine Orbs, not chaos - a chaos-only price
  // for one of those drifts with the Divine Orb exchange rate (which inflates a lot over a league)
  // as much as with the item's own value, which is misleading. Divine Orb's own live chaos price is
  // just another entry in currencyPrices, fetched the same way as everything else - falls back to
  // Faustus on the same terms as every other currency below, though in practice Divine Orb is about
  // the least likely price to ever be missing from poe.ninja.
  const divineRate = currencyPrices.get("Divine Orb")?.chaosValue ?? faustusPrices.get("Divine Orb")?.chaosValue;

  // Every item with a live price is collected first: the learned predictor's price-vs-history and momentum
  // ranks are cross-sectional (they compare each item with all the others), so all rows are scored together.
  const candidates: Candidate[] = [];

  for (const trend of currencyTrends) {
    const price = currencyPrices.get(trend.name);
    if (price !== undefined && price.chaosValue > 0) {
      const thin = isThinExchange(price.chaosValue, unitsFrom(price.chaosValue, price.volumeChaos));
      candidates.push({ trend, category: "currency", filterCategory: price.type, chaosValue: price.chaosValue, spark: price.spark, thin });
      continue;
    }
    // poe.ninja hasn't listed a live price for this currency at all yet (common for a brand-new or
    // low-volume item early in a league) - GGG's own Currency Exchange (Faustus) trade data covers a
    // small, evergreen subset of currencies (see lib/faustus.ts) and can fill this gap when it does.
    const faustusPrice = faustusPrices.get(trend.name);
    if (faustusPrice !== undefined && faustusPrice.chaosValue > 0) {
      candidates.push({ trend, category: "currency", filterCategory: "Currency", chaosValue: faustusPrice.chaosValue });
    }
  }

  for (const trend of itemTrends) {
    const itemPrice = itemPrices.get(itemPriceKey(trend.name, trend.variant));
    if (itemPrice !== undefined && itemPrice.chaosValue > 0) {
      // See isThinMarketOutlier above - skip rather than fall through to the currency-price
      // fallback below, which prices a completely different set of items (Scarabs/Essences/etc.)
      // and wouldn't legitimately apply to this same trend. Judged on the historical ratio (the thing that
      // was swung by a handful of sellers), not on the learned forecast.
      if (!isThinMarketOutlier(trend.avgRatio, itemPrice.sellerCount)) {
        const thin = isThinStash(itemPrice.sellerCount);
        candidates.push({ trend, category: "item", filterCategory: itemPrice.type, chaosValue: itemPrice.chaosValue, spark: itemPrice.spark, thin });
      }
      continue;
    }
    // Scarabs/Essences/Fossils/Oils/Omens/Resonators/Tattoos/DeliriumOrbs/DivinationCards are
    // categorized as items in the ingested history (item_history.type) but poe.ninja has since moved
    // their live prices onto the currency endpoint (see CURRENCY_OVERVIEW_TYPES) - fall back to the
    // currency price map, keyed on name only since these never have a variant.
    const currencyPrice = !trend.variant ? currencyPrices.get(trend.name) : undefined;
    if (currencyPrice !== undefined && currencyPrice.chaosValue > 0) {
      const thin = isThinExchange(currencyPrice.chaosValue, unitsFrom(currencyPrice.chaosValue, currencyPrice.volumeChaos));
      candidates.push({ trend, category: "item", filterCategory: currencyPrice.type, chaosValue: currencyPrice.chaosValue, spark: currencyPrice.spark, thin });
    }
  }

  const mode = currentPredictorMode();
  const inputs: PredictionInput[] = candidates.map((c, i) => ({
    key: String(i),
    kind: c.category,
    ratio: c.trend,
    priceNow: c.chaosValue,
    divineRateNow: divineRate,
    spark: c.spark,
  }));
  const predictions = predictGrowth(inputs, { currentDay, durationDays, universe: [...currencyTrends, ...itemTrends] }, mode);
  const suggestions = candidates.map((c, i) =>
    buildSuggestion(c.trend, predictions[i], mode, c.category, c.filterCategory, c.chaosValue, durationDays, divineRate, c.thin)
  );

  return suggestions.sort((a, b) => b.avgGrowthRatio - a.avgGrowthRatio);
}

/**
 * The same ranking for Path of Exile 2: PoE2's own past leagues (db/history-poe2.duckdb) and live
 * poe.ninja PoE2 prices, everything in Exalted Orbs (the `chaos*` fields hold Exalted - see
 * lib/games.ts). No Currency Exchange fallback price (PoE 1's fills poe.ninja's gaps); PoE 2's exchange
 * (lib/poe2-exchange.ts) only backs the on-demand Exchange Price button. Same thin-market rules as
 * PoE 1: the extreme-ratio filter for uniques, and the Low rating (MIN_UNITS_TRADED, MIN_STASH_SELLERS).
 */
async function computePoe2FlipSuggestions(
  league: string,
  currentDay: number,
  durationDays: number
): Promise<FlipSuggestion[]> {
  const scenario = { currentDay, durationDays, excludeLeague: league, game: "poe2" as const };
  const [currencyTrends, itemTrends, prices] = await Promise.all([
    getCurrencyGrowthRatios(scenario),
    getItemGrowthRatios(scenario),
    getPoe2Prices(league),
  ]);
  const candidates: Candidate[] = [];
  for (const trend of currencyTrends) {
    const price = prices.currency.get(trend.name);
    if (price && price.chaosValue > 0) {
      const thin = isThinExchange(price.chaosValue, price.unitsTraded);
      candidates.push({ trend, category: "currency", filterCategory: price.type, chaosValue: price.chaosValue, spark: price.spark, thin });
    }
  }
  for (const trend of itemTrends) {
    const price = prices.items.get(itemPriceKey(trend.name, trend.variant));
    if (price && price.chaosValue > 0 && !isThinMarketOutlier(trend.avgRatio, price.sellerCount)) {
      const thin = isThinStash(price.sellerCount);
      candidates.push({ trend, category: "item", filterCategory: price.type, chaosValue: price.chaosValue, spark: price.spark, thin });
    }
  }
  // PoE2's own model (lib/models/predictor-poe2.json): it beat the PoE1 model on every PoE2 league (ml/README.md section 14).
  const mode = currentPredictorMode("poe2");
  const inputs: PredictionInput[] = candidates.map((c, i) => ({
    key: String(i),
    kind: c.category,
    ratio: c.trend,
    priceNow: c.chaosValue,
    divineRateNow: prices.divineRate,
    spark: c.spark,
  }));
  const predictions = predictGrowth(inputs, { currentDay, durationDays, universe: [...currencyTrends, ...itemTrends] }, mode, predictorRuntime("poe2"));
  return candidates
    .map((c, i) => ({
      ...buildSuggestion(c.trend, predictions[i], mode, c.category, c.filterCategory, c.chaosValue, durationDays, prices.divineRate, c.thin),
      faustusTradeable: c.category === "currency" && isPoe2ExchangeTradeable(c.trend.name),
    }))
    .sort((a, b) => b.avgGrowthRatio - a.avgGrowthRatio);
}

export interface PredictionCurvePoint {
  durationDays: number;
  predictedChaosValue: number | null;
  predictedDivineValue: number | null;
  /** The growth ratios behind those values. The chart multiplies TODAY's price by these, so the
   *  forecast line starts exactly where the price line ends, whatever price the file was built on. */
  ratio: number | null;
  ratioDivine: number | null;
}

/**
 * Every item's 1-30 day curve, computed live - ONLY for when the day's precomputed file is missing or
 * stale for this game (app/api/_routes/flip-suggestion-curve.ts checks that first). It runs the whole
 * catalog once per duration, so it's built once per (game, league, day) for every item together,
 * shared by concurrent callers and cached, never per item: a per-item live fallback is what used to
 * stall the page (see that route's comment). An item missing from a file that does exist still gets
 * no curve.
 */
const LIVE_CURVE_TTL_MS = 30 * 60 * 1000;
const liveCurves = new Map<string, { promise: Promise<Map<string, PredictionCurvePoint[]>>; expiresAt: number }>();

const curveKey = (category: string, historyName: string, variant?: string) => `${category}|${historyName}|${variant ?? ""}`;

async function buildLiveCurves(league: string, currentDay: number, game: Game): Promise<Map<string, PredictionCurvePoint[]>> {
  const curves = new Map<string, PredictionCurvePoint[]>();
  for (let d = CURVE_MIN_DURATION_DAYS; d <= CURVE_MAX_DURATION_DAYS; d++) {
    for (const s of await getFlipSuggestions(league, currentDay, d, game)) {
      const key = curveKey(s.category, s.historyName, s.variant);
      const points = curves.get(key) ?? [];
      points.push({
        durationDays: d,
        predictedChaosValue: s.predictedChaosValue,
        predictedDivineValue: s.predictedDivineValue ?? null,
        ratio: s.avgGrowthRatio,
        ratioDivine: s.avgGrowthRatioDivine ?? null,
      });
      curves.set(key, points);
    }
  }
  return curves;
}

export async function getLiveFlipSuggestionCurve(
  league: string,
  currentDay: number,
  category: "currency" | "item",
  historyName: string,
  variant: string | undefined,
  game: Game = "poe1"
): Promise<PredictionCurvePoint[] | undefined> {
  const key = `${game}:${league}:${currentDay}`;
  let entry = liveCurves.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    entry = { promise: buildLiveCurves(league, currentDay, game), expiresAt: Date.now() + LIVE_CURVE_TTL_MS };
    liveCurves.set(key, entry);
    entry.promise.catch(() => liveCurves.delete(key));
  }
  const curves = await entry.promise;
  // Same category fallback as the precomputed lookup (lib/precomputed-predictions.ts).
  return curves.get(curveKey(category, historyName, variant)) ?? curves.get(curveKey(category === "currency" ? "item" : "currency", historyName, variant));
}
