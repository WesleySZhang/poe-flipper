import { readFile } from "node:fs/promises";
import { upstreamSignal } from "@/lib/upstream-timeout";
import { PRECOMPUTE_DATA_BRANCH } from "./data-branches";
import { GAMES } from "./games";
import type { TradingHoursFile } from "./trading-hours";

/**
 * The Best trading hours page's file, poe2/trading-hours.json on the precompute-data branch
 * (scripts/precompute-poe2-trading-hours.ts, daily). TRADING_HOURS_FILE points at a local file
 * instead (e.g. one the script built for a past league with --league/--now/--out).
 *
 * A file for another league (the job hasn't run since a league swap) reads as "collecting, 0 days"
 * for the current league rather than showing the old league's hours.
 */
const DEFAULT_REPO = "WesleySZhang/poe-flipper";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";

export async function getPoe2TradingHours(): Promise<TradingHoursFile> {
  const league = GAMES.poe2.currentLeague;
  const none: TradingHoursFile = { league, generatedAt: "", daysCollected: 0, market: null, items: [] };
  let file: TradingHoursFile | null = null;
  const local = process.env.TRADING_HOURS_FILE;
  if (local) {
    file = JSON.parse(await readFile(local, "utf8")) as TradingHoursFile;
    return file;
  }
  try {
    const repo = process.env.PREDICTIONS_REPO ?? DEFAULT_REPO;
    const res = await fetch(`https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/poe2/trading-hours.json`, {
      headers: { "User-Agent": USER_AGENT },
      signal: upstreamSignal(),
    });
    if (res.ok) file = (await res.json()) as TradingHoursFile;
  } catch {
    // Unreachable or malformed: show the empty state.
  }
  return file && file.league === league && Array.isArray(file.items) ? file : none;
}
