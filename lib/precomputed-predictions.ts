import { upstreamSignal } from "@/lib/upstream-timeout";
import "server-only";
import { PRECOMPUTE_DATA_BRANCH } from "./data-branches";
import type { Game } from "./games";
import type { FlipSuggestion, PredictionCurvePoint } from "./flip-suggestions";
import {
  alignPrecomputedToDay,
  reconstructAllFlipSuggestions,
  isPrecomputedPredictions,
  type PrecomputedItem,
  type PrecomputedPredictions,
} from "./predicted-suggestion";
import { getLivePricesQuickly, type LivePrices } from "./live-prices";

/**
 * Reads today's flip suggestions from a small file a scheduled GitHub Actions job publishes once a
 * day to this repo's "precompute-data" branch (see scripts/precompute-predictions.ts and
 * .github/workflows/precompute-predictions.yml), instead of running the model live on every request.
 *
 * This exists purely to cut request latency: the expensive part (growth-ratio SQL + the learned
 * model, roughly 0.7-1s per "Days ahead" value) already ran once, offline, with nobody waiting on it.
 * See ml/README.md's "Whole-trend-line forecasting" section for why that per-request cost isn't
 * safely approximable away instead, especially in a league's first few days.
 *
 * The "precompute-data" branch is deliberately never deployed (see vercel.json's git.deploymentEnabled) - this
 * app's committed database is ~72MB, and a Vercel deployment re-bundles the WHOLE app regardless of
 * how small the actual change was, so a daily commit that triggered a real deployment would burn
 * through deployment storage for no reason. Instead this fetches the branch's raw file content
 * directly over HTTP, the same way lib/poe-ninja.ts fetches poe.ninja's prices, with a similar
 * in-memory cache.
 *
 * Never throws - a missing file (the workflow hasn't run yet, or hasn't been set up at all on a
 * fork), a network error, or a stale/wrong-league/wrong-day payload all just resolve to `undefined`,
 * so the caller falls back to computing live, exactly like this file didn't exist.
 */

// Defaults to this project's own repo/branch - override via PREDICTIONS_REPO only if you've forked
// this project and set up your own scheduled job publishing to your own "precompute-data" branch; otherwise a
// fork simply always falls back to computing live, which is correct (there's nothing wrong with that
// path - see the module doc above).
const DEFAULT_REPO = "WesleySZhang/poe-flipper";
/** Each game's file on the branch: PoE2's lives under poe2/ (see scripts/precompute-predictions.ts). */
const DATA_FILE_PATH: Record<Game, string> = { poe1: "predictions.json", poe2: "poe2/predictions.json" };
/** The day's first run's file, kept unchanged by the 3-hourly runs (the precompute workflow copies it):
 *  the "once a day" forecasts that scripts/record-forecast-check.ts keeps scoring against the
 *  3-hourly ones. The app itself never reads it. */
const DAILY_FILE_PATH: Record<Game, string> = { poe1: "daily/predictions.json", poe2: "poe2/daily/predictions.json" };
type FileKind = "latest" | "daily";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
// The file itself only changes once a day, but kept short (not e.g. lib/poe-ninja.ts's 20-minute
// window) so that once the daily job (.github/workflows/precompute-predictions.yml) publishes a new
// day's file, an already-warm serverless instance picks it up quickly instead of continuing to serve
// yesterday's cached (and so day-mismatched -> live-fallback-triggering, see fetchValidPrecomputed
// below) copy for up to a further 20 minutes on top of however late the job itself ran. A shorter TTL
// here just means slightly more (free, public) GitHub requests, not a correctness issue either way.
const CACHE_TTL_MS = 2 * 60 * 1000;

interface CacheEntry {
  // null = fetched but unusable (missing/malformed) - still cached, so a broken file doesn't get
  // re-fetched on every single request within the TTL window.
  data: PrecomputedPredictions | null;
  expiresAt: number;
}
const caches: Partial<Record<`${Game}:${FileKind}`, CacheEntry>> = {};

function rawUrl(game: Game, kind: FileKind = "latest"): string {
  const repo = process.env.PREDICTIONS_REPO ?? DEFAULT_REPO;
  return `https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/${(kind === "daily" ? DAILY_FILE_PATH : DATA_FILE_PATH)[game]}`;
}

async function fetchPrecomputed(game: Game, kind: FileKind = "latest"): Promise<PrecomputedPredictions | null> {
  const cache = caches[`${game}:${kind}`];
  if (cache && cache.expiresAt > Date.now()) return cache.data;

  let data: PrecomputedPredictions | null = null;
  try {
    const res = await fetch(rawUrl(game, kind), { headers: { "User-Agent": USER_AGENT }, signal: upstreamSignal() });
    if (res.ok) {
      const parsed: unknown = await res.json();
      if (isPrecomputedPredictions(parsed)) data = parsed;
    }
  } catch {
    // Network error / malformed JSON - data stays null, caller falls back to a live computation.
  }

  caches[`${game}:${kind}`] = { data, expiresAt: Date.now() + CACHE_TTL_MS };
  return data;
}

// The aligned copy of the last file, so a day-old file is re-sliced once per (file, day), not per request.
const alignedByGame: Partial<
  Record<Game, { source: PrecomputedPredictions; currentDay: number; data: PrecomputedPredictions | undefined }>
> = {};
// The aligned file re-priced at live prices, once per (aligned file, live price read).
const livePricedByGame: Partial<
  Record<Game, { source: PrecomputedPredictions; live: LivePrices; data: PrecomputedPredictions }>
> = {};

/**
 * The file with each item's current price swapped for this hour's poe.ninja price (lib/live-prices.ts).
 * Forecasts are stored as growth ratios, and every reader multiplies the current price by them, so the
 * predicted price moves with it. Items with no live price keep the file's. New objects throughout: the
 * aligned file can be the cached download itself.
 *
 * A file `lag` days old (before the daily run lands, alignPrecomputedToDay): its ratios run from the
 * file's day, but the live price is today's, so each is divided by the item's own ratio at `lag` -
 * the growth already behind it (r'_h = r_(h+lag) / r_lag; baselines likewise). An item with no ratio
 * at `lag` keeps the file's price and ratios. `aligned.items[j]` is `source.items[j]` sliced.
 *
 * Whether forecasting from the live price beats forecasting from the job's is being measured:
 * scripts/record-forecast-check.ts logs both every 3 hours, scripts/score-forecast-checks.ts scores them.
 */
export function applyLivePrices(
  aligned: PrecomputedPredictions,
  live: LivePrices,
  source: PrecomputedPredictions = aligned
): PrecomputedPredictions {
  const lag = aligned.currentDay - source.currentDay;
  const lagIndex = lag > 0 ? source.durations.indexOf(lag) : -1;
  if (lag > 0 && lagIndex === -1) return aligned;
  let repriced = 0;
  const items = aligned.items.map((item, j) => {
    const price = live.lookup(item.category, item.historyName, item.variant);
    if (!price) return item;
    const src = source.items[j];
    let rebased: Partial<PrecomputedItem> = {};
    if (lag > 0) {
      const base = src?.r[lagIndex];
      if (!base || src.historyName !== item.historyName) return item;
      const by = (arr: (number | null)[], b: number | null | undefined) => arr.map((v) => (v === null || !b ? null : v / b));
      rebased = {
        r: by(item.r, base),
        rd: by(item.rd, src.rd[lagIndex]),
        br: by(item.br, src.br[lagIndex]),
        brd: by(item.brd, src.brd[lagIndex]),
      };
    }
    repriced++;
    return {
      ...item,
      ...rebased,
      currentChaosValue: price.chaosValue,
      currentDivineValue: price.divineValue ?? (item.currentDivineValue === null ? null : item.currentDivineValue * (price.chaosValue / item.currentChaosValue)),
    };
  });
  return { ...aligned, items, pricesAt: repriced > 0 ? live.fetchedAt : aligned.pricesAt };
}

/** Fetches the cached file and returns it in TODAY's (league, currentDay) terms. A file from an
 *  earlier day is still used, shifted to today (see alignPrecomputedToDay), up to
 *  MAX_PRECOMPUTED_LAG_DAYS old: GitHub starts the 00:10 UTC scheduled run hours late, and requiring an
 *  exact day match left every page on the degraded path for those hours each day - no detailed
 *  predicted curve (just today -> target), and a table/chart that only updated on slider release.
 *  Shared by every exported function below so this check can't drift between them. */
async function fetchValidPrecomputed(
  league: string,
  currentDay: number,
  game: Game
): Promise<PrecomputedPredictions | undefined> {
  const data = await fetchPrecomputed(game);
  if (!data || data.league !== league) return undefined;
  let aligned = alignedByGame[game];
  if (aligned?.source !== data || aligned.currentDay !== currentDay) {
    aligned = alignedByGame[game] = { source: data, currentDay, data: alignPrecomputedToDay(data, currentDay) };
  }
  if (!aligned.data) return undefined;
  const live = await getLivePricesQuickly(game, league);
  if (!live) return aligned.data;
  let priced = livePricedByGame[game];
  if (priced?.source !== aligned.data || priced.live !== live) {
    priced = livePricedByGame[game] = { source: aligned.data, live, data: applyLivePrices(aligned.data, live, data) };
  }
  return priced.data;
}

/**
 * Today's precomputed suggestions for one (league, currentDay, durationDays), or undefined if
 * there's no usable match - a stale file (wrong league or league day, since the job only ever
 * computes against "today"), a duration the job didn't cover, or no file at all. The caller should
 * fall back to lib/flip-suggestions.ts's getFlipSuggestions in every one of those cases.
 */
export async function getPrecomputedFlipSuggestions(
  league: string,
  currentDay: number,
  durationDays: number,
  game: Game = "poe1"
): Promise<FlipSuggestion[] | undefined> {
  const data = await fetchValidPrecomputed(league, currentDay, game);
  // item.name is already display-formatted (buildSuggestion() ran formatItemDisplayName() before
  // scripts/precompute-predictions.ts ever saw the row), so no re-formatting is needed here.
  return reconstructAllFlipSuggestions(data, durationDays);
}

/**
 * The raw precomputed file, validated for TODAY's (league, currentDay) exactly like
 * getPrecomputedFlipSuggestions above, but not reconstructed into any one duration - backs
 * app/api/_routes/flip-suggestions-precomputed.ts, which ships the whole thing to the browser ONCE so
 * components/flip-suggestions-panel.tsx can reconstruct every duration locally (via
 * lib/predicted-suggestion.ts's reconstructAllFlipSuggestions) with zero further network round-trips,
 * including while the "Days ahead" slider is being dragged - see that component for why that matters.
 * Undefined on the same terms as every other function here (stale/missing file) - the panel already
 * falls back to its normal per-duration fetch in that case, same as if this endpoint didn't exist.
 */
export async function getPrecomputedPredictionsFile(
  league: string,
  currentDay: number,
  game: Game = "poe1"
): Promise<PrecomputedPredictions | undefined> {
  return fetchValidPrecomputed(league, currentDay, game);
}

/**
 * One item's predicted price at EVERY precomputed duration, straight from the cached file - the
 * price history chart's detailed day-by-day forecast line (see components/price-history-chart.tsx's
 * predictedCurve prop). Undefined on the same terms as getPrecomputedFlipSuggestions above (stale
 * file, no file, league/day mismatch) or if this specific item isn't in the file at all (e.g. it
 * wasn't priceable at any horizon today - see scripts/precompute-predictions.ts). There is
 * deliberately NO live fallback for this one (see app/api/_routes/flip-suggestion-curve.ts's own
 * comment) - undefined here just means the chart draws a plain straight line instead of a detailed
 * curve, not "recompute the whole catalog live," which used to cause multi-minute, CPU-pegging
 * stalls for the (common, not rare) case of an item simply missing from today's file.
 *
 * The item lookup tries the caller's own `category` first, then falls back to matching on
 * historyName/variant alone - lib/flip-suggestions.ts's own comment on the poe.ninja category
 * migration (Scarabs/Essences/Fossils/Oils/Omens/Resonators/Tattoos/Delirium Orbs/Divination Cards)
 * explains why: this file stores each item under whichever category it was ingested as ("item" for
 * every one of those types), but a divination card's own detail page/table row (Divination Card
 * Flips, Currency Exchange Flip) always requests category "currency" to match its live price.
 */
export async function getPrecomputedPredictionCurve(
  league: string,
  currentDay: number,
  category: "currency" | "item",
  historyName: string,
  variant: string | undefined,
  game: Game = "poe1"
): Promise<PredictionCurvePoint[] | undefined> {
  const data = await fetchValidPrecomputed(league, currentDay, game);
  if (!data) return undefined;
  const matches = (it: PrecomputedItem) => it.historyName === historyName && (it.variant ?? "") === (variant ?? "");
  const item = data.items.find((it) => it.category === category && matches(it)) ?? data.items.find(matches);
  if (!item) return undefined;

  return data.durations.map((durationDays, i) => {
    const ratio = item.r[i];
    const ratioDivine = item.rd[i];
    return {
      durationDays,
      predictedChaosValue: ratio === null ? null : item.currentChaosValue * ratio,
      predictedDivineValue:
        ratioDivine === null || item.currentDivineValue === null ? null : item.currentDivineValue * ratioDivine,
      ratio,
      ratioDivine,
    };
  });
}

/** A published file in today's terms with the job's own prices - no live overlay: the latest
 *  (3-hourly) one the app uses, or the day's first. For scripts/record-forecast-check.ts. */
export async function getPublishedPredictionsFile(
  league: string,
  currentDay: number,
  game: Game,
  kind: FileKind = "latest"
): Promise<{ aligned: PrecomputedPredictions; source: PrecomputedPredictions } | undefined> {
  const source = await fetchPrecomputed(game, kind);
  if (!source || source.league !== league) return undefined;
  const aligned = alignPrecomputedToDay(source, currentDay);
  return aligned ? { aligned, source } : undefined;
}
