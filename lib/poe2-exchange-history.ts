/**
 * PoE2 league dates from GGG's own Currency Exchange history (web.poecdn.com/api/currency-exchange/
 * poe2/<unix hour>): every hour since PoE2's launch, which markets traded in which league. Public, no
 * login (GGG's leagues API needs one for PoE2). An hour not published yet answers 404 with no markets;
 * the newest one is ~1-2 hours old.
 *
 * A league's launch is the first hour it has a market. That one rule gives both the past leagues' day
 * numbering in db/history-poe2.duckdb (scripts/download-poe2-history.ts writes it to leagues.json) and
 * the current league's day 0 (scripts/sync-poe2-league.ts), so the two can't drift apart.
 *
 * Used by scripts only.
 */

const EXCHANGE = "https://web.poecdn.com/api/currency-exchange/poe2";
const HEADERS = { "User-Agent": "poe-flipper league dates (github.com/WesleySZhang/poe-flipper)" };
export const HOUR = 3600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The leagues with a market in this hour, or null if GGG hasn't published the hour yet. */
async function fetchHour(hour: number, attempt = 0): Promise<Set<string> | null> {
  const res = await fetch(`${EXCHANGE}/${hour}`, { headers: HEADERS });
  if (res.status === 404) return null;
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 5) throw new Error(`${res.status} after retries: ${EXCHANGE}/${hour}`);
    await sleep(Number(res.headers.get("retry-after")) * 1000 || 5000 * 2 ** attempt);
    return fetchHour(hour, attempt + 1);
  }
  if (!res.ok) throw new Error(`${res.status}: ${EXCHANGE}/${hour}`);
  const json = (await res.json()) as { markets: { league: string }[] };
  return new Set(json.markets.map((m) => m.league));
}

const presence = new Map<number, Set<string> | null>();
/** Cached fetchHour. */
export async function leaguesAt(hour: number): Promise<Set<string> | null> {
  if (!presence.has(hour)) presence.set(hour, await fetchHour(hour));
  return presence.get(hour)!;
}

/** True if the league had a market in this hour (false for an unpublished hour). */
export async function tradesAt(league: string, hour: number): Promise<boolean> {
  return (await leaguesAt(hour))?.has(league) ?? false;
}

/** First hour in (lo, hi] where `has(hour)` is true, given it's false at lo and true at hi. */
export async function firstTrue(lo: number, hi: number, has: (hour: number) => Promise<boolean>): Promise<number> {
  while (hi - lo > HOUR) {
    const mid = lo + Math.floor((hi - lo) / HOUR / 2) * HOUR;
    if (await has(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** The newest published hour (searching back up to 12 hours from now). */
export async function latestHour(now = Date.now()): Promise<number> {
  const start = Math.floor(now / 1000 / HOUR) * HOUR;
  for (let h = start; h > start - 12 * HOUR; h -= HOUR) if ((await leaguesAt(h)) !== null) return h;
  throw new Error("GGG's exchange history has no hour published in the last 12 hours");
}

export const toHour = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000 / HOUR) * HOUR;
export const isoHour = (hour: number) => new Date(hour * 1000).toISOString();

/** Launch hour: the first hour the league has a market, searched in (lo, hi]. Throws if it already
 *  traded at lo or doesn't at hi. */
export async function launchHour(league: string, lo: number, hi: number): Promise<number> {
  const has = (h: number) => tradesAt(league, h);
  if (await has(lo)) throw new Error(`${league}: already trading at ${isoHour(lo)}, before the search window`);
  if (!(await has(hi))) throw new Error(`${league}: not trading at ${isoHour(hi)}`);
  return firstTrue(lo, hi, has);
}

/** End hour: the last hour the league has a market, searched from `from` up to the newest published
 *  hour; null while it still trades. */
export async function endHour(league: string, from: number, latest: number): Promise<number | null> {
  if (await tradesAt(league, latest)) return null;
  let lo = from;
  // Step back until it's trading, so the search starts inside the league.
  for (let back = 0; !(await tradesAt(league, lo)); back++) {
    if (back >= 30) throw new Error(`${league}: no market in the 30 days before ${isoHour(from)}`);
    lo -= 24 * HOUR;
  }
  const gone = async (h: number) => !(await tradesAt(league, h));
  return (await firstTrue(lo, latest, gone)) - HOUR;
}

/** A challenge league's name, not a permanent or private one ("Standard", "Early Access" (since 1.0), "HC Forbidden Rites",
 *  "Full Release Stallathon (PL88398)"). Hardcore and SSF variants are left out. */
export function isChallengeLeague(name: string): boolean {
  return !/^(Standard|Hardcore|Early Access|HC |SSF |Solo Self-Found)/i.test(name) && !/\(PL\d+\)$/.test(name);
}
