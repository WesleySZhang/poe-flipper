import { upstreamSignal } from "@/lib/upstream-timeout";
import "server-only";
import { PRECOMPUTE_DATA_BRANCH } from "./data-branches";
import { GAMES } from "./games";
import { daysBetweenUtc } from "./league-day";
import { parseCsvLine } from "./current-league-history";
import type { PriceHistoryPoint } from "./price-history";

/**
 * Path of Exile 2's current league, day by day, from the daily CSVs scripts/precompute-poe2-prices.ts
 * keeps on the precompute-data branch (poe2/history/<League>/<League>.daily.<YYYY-MM>.csv, in
 * Exalted) - the PoE2 counterpart of lib/current-league-history.ts. lib/price-history.ts adds these
 * days to the current league's line after the last poe2scout download in db/history-poe2.duckdb.
 * Never throws: a missing month or a network error is just no data.
 */

const DEFAULT_REPO = "WesleySZhang/poe-flipper";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
const CACHE_TTL_MS = 2 * 60 * 1000;

function monthsSince(start: string): string[] {
  const months: string[] = [];
  const now = new Date();
  for (let d = new Date(`${start.slice(0, 7)}-01T00:00:00Z`); d <= now; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
}

interface Poe2History {
  /** `${kind}|${name}` -> day -> Exalted */
  byKey: Map<string, Map<number, number>>;
  divinePerDay: Map<number, number>;
}

let cache: { data: Poe2History; expiresAt: number } | undefined;

async function load(): Promise<Poe2History> {
  if (cache && cache.expiresAt > Date.now()) return cache.data;
  const { currentLeague: league, leagueStartDate } = GAMES.poe2;
  const repo = process.env.PREDICTIONS_REPO ?? DEFAULT_REPO;
  const texts = await Promise.all(
    monthsSince(leagueStartDate).map(async (month) => {
      const file = encodeURIComponent(`${league}.daily.${month}.csv`);
      const url = `https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/poe2/history/${encodeURIComponent(league)}/${file}`;
      try {
        const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: upstreamSignal() });
        return res.ok ? await res.text() : undefined;
      } catch {
        return undefined;
      }
    })
  );
  const byKey = new Map<string, Map<number, number>>();
  const divinePerDay = new Map<number, number>();
  const start = new Date(leagueStartDate);
  for (const text of texts) {
    for (const line of (text ?? "").split(/\r?\n/).slice(1)) {
      if (!line) continue;
      const [, date, kind, , name, value] = parseCsvLine(line);
      const v = Number(value);
      if (!date || !Number.isFinite(v) || v <= 0) continue;
      const day = daysBetweenUtc(start, new Date(date));
      const key = `${kind}|${name}`;
      const days = byKey.get(key) ?? new Map<number, number>();
      days.set(day, v);
      byKey.set(key, days);
      if (kind === "currency" && name === "Divine Orb") divinePerDay.set(day, v);
    }
  }
  const data = { byKey, divinePerDay };
  cache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
  return data;
}

/** The collected days for one PoE2 currency or item, by name (itemPriceKey(name, variant) for a variant item), oldest first; [] if none. */
export async function getPoe2CurrentLeagueDays(kind: "currency" | "item", name: string): Promise<PriceHistoryPoint[]> {
  const { byKey, divinePerDay } = await load();
  const days = byKey.get(`${kind}|${name}`);
  if (!days) return [];
  return Array.from(days, ([dayOffset, chaosValue]) => {
    const rate = divinePerDay.get(dayOffset);
    return { dayOffset, chaosValue, divineValue: rate ? chaosValue / rate : undefined };
  }).sort((a, b) => a.dayOffset - b.dayOffset);
}
