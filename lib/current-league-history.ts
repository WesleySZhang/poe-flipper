import { upstreamSignal } from "@/lib/upstream-timeout";
import "server-only";
import { PRECOMPUTE_DATA_BRANCH } from "./data-branches";
import { CURRENT_LEAGUE, CURRENT_LEAGUE_START_DATE } from "./league-recency";
import { itemPriceKey } from "./poe-ninja";
import {
  decodeChartFile,
  parseCurrencyCsvs,
  parseItemCsvs,
  type CurrentLeagueChartData,
  type CurrentLeagueChartFile,
} from "./current-league-chart";
import type { LeagueSeries, PriceHistoryPoint } from "./price-history";

/**
 * The CURRENTLY ACTIVE league's own price history, built from the raw daily CSV snapshots
 * scripts/precompute-price-history.ts has been collecting on the "precompute-data" branch since the day it was
 * added - not from db/history.duckdb, which only ever has FINISHED, manually-ingested leagues (see
 * that file's own module doc). This is what lets components/price-history-chart.tsx draw a real,
 * solid line for the current league up to today, instead of starting the chart with nothing but a
 * dashed forecast and no actual history behind it.
 *
 * Reads exactly the two raw file conventions scripts/precompute-price-history.ts writes and
 * scripts/ingest-history.ts will eventually ingest this same league from once it's over - see that
 * script's own module doc for the exact column layout. Deliberately mirrors the SAME
 * currency-vs-item split lib/price-history.ts's two DB-backed functions already use (one function
 * each, one raw file each) rather than trying to reclassify rows by "type" - a row's presence in
 * currency.csv vs items.csv is already the correct, existing signal for which of the two this app's
 * FlipSuggestion.category ends up as.
 *
 * Never throws - a missing/not-yet-collected file, a network error, or empty content all just
 * resolve to no data for that name, so the chart simply doesn't draw a current-league line (falls
 * back to exactly today's behavior, same "graceful when a secondary source is missing" pattern
 * predictions.json and the price-history CSVs themselves already follow).
 */

const DEFAULT_REPO = "WesleySZhang/poe-flipper";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
// Same reasoning as lib/precomputed-predictions.ts's own cache - these files only change once a day.
// Short (not e.g. 20 minutes) specifically so that once the daily ingest job (see
// .github/workflows/precompute-predictions.yml) publishes a new day's row, an already-warm
// serverless instance picks it up quickly rather than serving the previous day's cached fetch for
// up to a further 20 minutes on top of however late the job itself ran.
const CACHE_TTL_MS = 2 * 60 * 1000;

function branchRawUrl(filePath: string): string {
  const repo = process.env.PREDICTIONS_REPO ?? DEFAULT_REPO;
  return `https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/${filePath}`;
}

function repoRawUrl(filePath: string): string {
  return branchRawUrl(`history/${filePath}`);
}

// Moved to the shared module (the build script needs it too); re-exported for existing importers.
export { parseCsvLine } from "./current-league-chart";

/** Every calendar month from the league's launch through today, "YYYY-MM" - the exact chunk
 *  filenames scripts/precompute-price-history.ts writes (see that file for why it's chunked). A
 *  month with nothing collected yet (the future, or before this feature existed) just 404s below. */
function monthsSinceLeagueStart(): string[] {
  const start = new Date(CURRENT_LEAGUE_START_DATE);
  const now = new Date();
  const months: string[] = [];
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();
  while (year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month <= now.getUTCMonth())) {
    months.push(`${year}-${String(month + 1).padStart(2, "0")}`);
    month++;
    if (month > 11) {
      month = 0;
      year++;
    }
  }
  return months;
}

async function fetchMonth(kind: "currency" | "items", month: string): Promise<string | undefined> {
  const path = `${CURRENT_LEAGUE}/${CURRENT_LEAGUE}.${kind}.${month}.csv`;
  try {
    const res = await fetch(repoRawUrl(path), { headers: { "User-Agent": USER_AGENT }, signal: upstreamSignal() });
    return res.ok ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

function toSeriesPoints(byDay: Map<number, number>, divinePerDay: Map<number, number>): PriceHistoryPoint[] {
  return Array.from(byDay, ([dayOffset, chaosValue]) => {
    const rate = divinePerDay.get(dayOffset);
    return { dayOffset, chaosValue, divineValue: rate && rate > 0 ? chaosValue / rate : undefined };
  }).sort((a, b) => a.dayOffset - b.dayOffset);
}

/** current-league-chart.json, the daily job's pre-parsed form of the CSVs (lib/current-league-chart.ts).
 *  Undefined if it's missing or for another league (e.g. the first run after a league swap). */
async function fetchChartFile(): Promise<CurrentLeagueChartData | undefined> {
  try {
    const res = await fetch(branchRawUrl("current-league-chart.json"), { headers: { "User-Agent": USER_AGENT }, signal: upstreamSignal() });
    if (!res.ok) return undefined;
    const file = (await res.json()) as CurrentLeagueChartFile;
    if (file.league !== CURRENT_LEAGUE) return undefined;
    return decodeChartFile(file);
  } catch {
    return undefined;
  }
}

/** Fallback: download and parse the raw CSVs (slow - ~60 MB of item rows by mid-league). */
async function parseCsvsFromBranch(): Promise<CurrentLeagueChartData> {
  const months = monthsSinceLeagueStart();
  const [currencyTexts, itemTexts] = await Promise.all([
    Promise.all(months.map((m) => fetchMonth("currency", m))),
    Promise.all(months.map((m) => fetchMonth("items", m))),
  ]);
  const { byName, divinePerDay } = parseCurrencyCsvs(currencyTexts, CURRENT_LEAGUE_START_DATE);
  return { currency: byName, items: parseItemCsvs(itemTexts, CURRENT_LEAGUE_START_DATE), divinePerDay };
}

let cache: { data: CurrentLeagueChartData; fetchedAt: number } | undefined;
let inFlight: Promise<CurrentLeagueChartData> | undefined;

function refresh(): Promise<CurrentLeagueChartData> {
  // One load at a time: concurrent requests share it instead of each downloading.
  inFlight ??= (async () => {
    try {
      const data = (await fetchChartFile()) ?? (await parseCsvsFromBranch());
      cache = { data, fetchedAt: Date.now() };
      return data;
    } finally {
      inFlight = undefined;
    }
  })();
  return inFlight;
}

/** Stale-while-revalidate: past the TTL, the previous data is returned at once and a fresh copy
 *  loads in the background, so only an instance's very first request ever waits. */
async function loadChartData(): Promise<CurrentLeagueChartData> {
  if (!cache) return refresh();
  if (Date.now() - cache.fetchedAt > CACHE_TTL_MS) refresh().catch(() => {});
  return cache.data;
}

/** The current league's own history for one currency name - undefined if nothing's been collected
 *  for it yet (a brand-new currency this league, or the daily job hasn't run at all). */
export async function getCurrentLeagueCurrencyHistory(name: string): Promise<LeagueSeries | undefined> {
  const { currency, divinePerDay } = await loadChartData();
  const byDay = currency.get(name);
  if (!byDay || byDay.size === 0) return undefined;
  return { league: CURRENT_LEAGUE, points: toSeriesPoints(byDay, divinePerDay) };
}

/** Same as getCurrentLeagueCurrencyHistory but for items/uniques/gems, keyed by (name, variant) -
 *  needs the currency data too purely for its
 *  Divine Orb rate, same reason lib/price-history.ts's getItemPriceHistory joins divine_rate_dayed. */
export async function getCurrentLeagueItemHistory(name: string, variant?: string): Promise<LeagueSeries | undefined> {
  const { items, divinePerDay } = await loadChartData();
  const byDay = items.get(itemPriceKey(name, variant));
  if (!byDay || byDay.size === 0) return undefined;
  return { league: CURRENT_LEAGUE, points: toSeriesPoints(byDay, divinePerDay) };
}
