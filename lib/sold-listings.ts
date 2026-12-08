import { upstreamSignal } from "@/lib/upstream-timeout";
import { readFile } from "node:fs/promises";
import { SOLD_TRACKER_DATA_BRANCH } from "./data-branches";
import { GAMES, type Game } from "./games";
import { getPoe2PricesPreferSnapshot } from "./poe2-price-snapshot";
import { getCurrencyPricesPreferSnapshot } from "./price-snapshot";
import {
  SOLD_TRACKER_CONTROL_BRANCH,
  TRACKER_GAME_DIR,
  TRADE_CURRENCY_NAMES,
  parseTrackerControl,
  type GameControl,
  type SoldListingsFile,
  type SoldListingsResponse,
} from "./sold-tracker";

/**
 * Reads the sold listing tracker's page file (recent sales and unsold - see buildSoldListingsFile)
 * for the Sold Listings page. The tracker
 * (scripts/track-sold-listings.ts, run by the "Track sold listings" workflow) publishes it to its own
 * "sold-tracker-data" branch - not "precompute-data", which the daily job rebuilds from scratch every run.
 *
 * Same shape as lib/price-snapshot.ts: raw GitHub file, short in-memory cache, never throws (null =
 * no file yet). SOLD_LISTINGS_FILE points at a local file instead, e.g. a local tracker run's
 * `.sold-tracker/sold-listings/<League>.json`. PoE2's file is under poe2/ (TRACKER_GAME_DIR).
 *
 * Also reads the pause switches (control.json on the sold-tracker-control branch), so the page shows
 * a pause as soon as it's set rather than at the tracker's next save.
 */
const DEFAULT_REPO = "WesleySZhang/poe-flipper";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
// The workflow publishes at the end of each run (every few hours), so a few minutes' cache is plenty.
const CACHE_TTL_MS = 5 * 60 * 1000;

const cache = new Map<Game, { league: string; data: SoldListingsResponse | null; expiresAt: number }>();

function isSoldListingsFile(value: unknown): value is SoldListingsFile {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<SoldListingsFile>;
  return (
    v.version === 2 &&
    typeof v.league === "string" &&
    typeof v.trackedCount === "number" &&
    Array.isArray(v.listings) &&
    Array.isArray(v.searches)
  );
}

function rawUrl(branch: string, file: string): string {
  return `https://raw.githubusercontent.com/${process.env.PREDICTIONS_REPO ?? DEFAULT_REPO}/${branch}/${file}`;
}

async function readTrackerFile(game: Game, league: string): Promise<unknown> {
  const localFile = process.env.SOLD_LISTINGS_FILE;
  if (localFile) return game === "poe1" ? JSON.parse(await readFile(localFile, "utf8")) : null;
  const dir = TRACKER_GAME_DIR[game] ? `${TRACKER_GAME_DIR[game]}/` : "";
  const res = await fetch(
    rawUrl(SOLD_TRACKER_DATA_BRANCH, `${dir}sold-listings/${encodeURIComponent(league)}.json`),
    { headers: { "User-Agent": USER_AGENT }, signal: upstreamSignal() }
  );
  return res.ok ? res.json() : null;
}

/** The game's base currency (chaos for PoE1, exalted for PoE2) per unit of each currency the
 *  listings are priced in, from today's prices (the daily snapshot, else poe.ninja live). Missing
 *  ones are left out; the page sorts those last. */
async function chaosRatesFor(game: Game, file: SoldListingsFile): Promise<Record<string, number>> {
  const currencies = new Set(file.listings.flatMap((t) => t.prices.map((p) => p.currency)));
  currencies.add("divine");
  const base = game === "poe2" ? "exalted" : "chaos";
  const rates: Record<string, number> = { [base]: 1 };
  if (game === "poe2") {
    const prices = await getPoe2PricesPreferSnapshot(file.league);
    if (prices.divineRate && prices.divineRate > 0) rates.divine = prices.divineRate;
    for (const id of currencies) {
      const name = TRADE_CURRENCY_NAMES[id];
      const value = id === base || id === "divine" || !name ? undefined : prices.currency.get(name)?.chaosValue;
      if (value && value > 0) rates[id] = value;
    }
    return rates;
  }
  const prices = await getCurrencyPricesPreferSnapshot(file.league);
  for (const id of currencies) {
    const name = TRADE_CURRENCY_NAMES[id];
    const value = id === base || !name ? undefined : prices.get(name)?.chaosValue;
    if (value && value > 0) rates[id] = value;
  }
  return rates;
}

/** This game's pause switches; undefined when there's no control branch or it can't be read. */
async function readControl(game: Game): Promise<GameControl | undefined> {
  if (process.env.SOLD_LISTINGS_FILE) return undefined;
  try {
    const res = await fetch(rawUrl(SOLD_TRACKER_CONTROL_BRANCH, "control.json"), {
      headers: { "User-Agent": USER_AGENT },
      signal: upstreamSignal(),
    });
    return res.ok ? (parseTrackerControl(await res.json()).games[game] ?? {}) : undefined;
  } catch {
    return undefined;
  }
}

export async function getSoldListings(game: Game = "poe1"): Promise<SoldListingsResponse | null> {
  const league = GAMES[game].currentLeague;
  const cached = cache.get(game);
  if (cached && cached.league === league && cached.expiresAt > Date.now()) return cached.data;
  let data: SoldListingsResponse | null = null;
  const control = readControl(game);
  try {
    const parsed = await readTrackerFile(game, league);
    if (isSoldListingsFile(parsed) && parsed.league === league) data = parsed;
  } catch {
    // Missing branch/file, network error or malformed JSON - the page says there's no data yet.
  }
  if (data) {
    try {
      data = { ...data, chaosRates: await chaosRatesFor(game, data) };
    } catch {
      // No prices right now: the page sorts by divine amount and puts other currencies last.
    }
  }
  const switches = await control;
  if (data && switches) data = { ...data, control: switches };
  cache.set(game, { league, data, expiresAt: Date.now() + CACHE_TTL_MS });
  return data;
}
