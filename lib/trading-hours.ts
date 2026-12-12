/**
 * Best trading hours: when in the day an item on PoE 2's Currency Exchange usually trades cheapest
 * and dearest, from GGG's hourly exchange history (web.poecdn.com/api/currency-exchange/poe2/<hour>).
 *
 * The pattern is real but it's about who is trading, not what the item is worth: across Forbidden
 * Rites and Rise of the Abyssal (checked 2026-12-11), prices in Exalted were lowest around 05-12 UTC
 * and highest around 18-23 UTC, while the Divine Orb itself ran the opposite way - so it's buyers and
 * sellers being online at different hours. It pays most when buying or selling at the going price.
 *
 * Only an item's Exalted pair is read. Converting its Divine-pair trades to Exalted would mix in
 * the Divine Orb's own cycle (opposite to everyone else's), so items that mostly trade in Divines
 * drop out.
 *
 * Shared by scripts/precompute-poe2-trading-hours.ts (writes poe2/trading-hours.json daily) and the
 * page's reader (lib/poe2-trading-hours.ts). Pure: no fetches.
 */

/** One hour of one league's Exalted-pair trades: item id -> [units traded, Exalted paid]. */
export interface HourRecord {
  /** Unix seconds, on the hour (UTC). */
  hour: number;
  items: Record<string, [number, number]>;
}

export interface ItemTradingHours {
  id: string;
  name: string;
  /** Median hourly price over the last day, in Exalted. */
  price: number;
  /** Exalted traded per day in its Exalted pair, over the window. */
  volumePerDay: number;
  /** Price at each UTC hour (0-23) vs the surrounding 24 hours' average, as a log ratio, smoothed. */
  profile: number[];
  /** UTC hours with the lowest / highest profile. */
  cheapHour: number;
  dearHour: number;
  /** The held-out gain (log) of buying at the cheap hour and selling at the dear hour: hours picked
   *  from one half of the window, measured on the other, both ways, averaged. Lower than the
   *  profile's own swing, which overstates it 2-3x. */
  edge: number;
}

export interface TradingHoursFile {
  league: string;
  generatedAt: string;
  /** Days of hourly data the figures come from (up to TRADING_HOURS_WINDOW_DAYS). */
  daysCollected: number;
  /** The whole market's profile (UTC hours): items' profiles weighted by log volume. Null when
   *  there's too little data or its own held-out gain (`marketEdge`) is under MIN_EDGE - the
   *  market-wide pattern doesn't hold every fortnight (Forbidden Rites days 14-27 peaked ~04 UTC,
   *  days 42-55 ~17-21 UTC), so it's only shown when its two halves agree. */
  market: number[] | null;
  marketEdge?: number;
  items: ItemTradingHours[];
}

export const TRADING_HOURS_WINDOW_DAYS = 14;
/** Fewer days than this and nothing is shown. */
export const TRADING_HOURS_MIN_DAYS = 7;
/** Exalted a day in the item's Exalted pair; thinner markets' hourly prices are mostly noise. */
export const MIN_VOLUME_PER_DAY = 5000;
/** Share of hours the item must have traded in. */
const MIN_COVERAGE = 0.8;
/** An item is shown when its held-out gain is at least this (log; ~+2%). */
export const MIN_EDGE = 0.02;

export interface TradingHoursOptions {
  minVolumePerDay?: number;
  minEdge?: number;
}

const HOUR = 3600;
const utcHour = (hour: number) => new Date(hour * 1000).getUTCHours();

/** Profile and volume per item over `records` (sorted by hour, consecutive). */
function profiles(records: HourRecord[]): Map<string, { profile: number[]; volumePerDay: number }> {
  const out = new Map<string, { profile: number[]; volumePerDay: number }>();
  if (records.length < 48) return out;
  const ids = new Set(records.flatMap((r) => Object.keys(r.items)));
  // Coverage counts only hours with any trade data: an hour GGG didn't serve (or a gap) isn't the item's fault.
  const activeHours = records.filter((r) => Object.keys(r.items).length > 0).length;
  for (const id of ids) {
    const lp = records.map((r) => {
      const v = r.items[id];
      return v && v[0] > 0 && v[1] > 0 ? Math.log(v[1] / v[0]) : NaN;
    });
    if (lp.filter((x) => !Number.isNaN(x)).length < MIN_COVERAGE * activeHours) continue;
    const paid = records.reduce((s, r) => s + (r.items[id]?.[1] ?? 0), 0);
    const sum = new Array<number>(24).fill(0);
    const n = new Array<number>(24).fill(0);
    for (let i = 0; i < lp.length; i++) {
      if (Number.isNaN(lp[i])) continue;
      // Deviation from the centred 25-hour mean, so a trend over days doesn't read as an hour effect.
      let a = 0;
      let c = 0;
      for (let j = Math.max(0, i - 12); j <= Math.min(lp.length - 1, i + 12); j++) {
        if (!Number.isNaN(lp[j])) {
          a += lp[j];
          c++;
        }
      }
      if (c < 18) continue;
      const h = utcHour(records[i].hour);
      sum[h] += lp[i] - a / c;
      n[h]++;
    }
    if (n.some((x) => x === 0)) continue;
    const raw = sum.map((s, h) => s / n[h]);
    // Light smoothing with the neighbouring hours: steadier picks out of sample (tested).
    const profile = raw.map((_, h) => (raw[(h + 23) % 24] + 2 * raw[h] + raw[(h + 1) % 24]) / 4);
    out.set(id, { profile, volumePerDay: paid / (records.length / 24) });
  }
  return out;
}

const argMin = (p: number[]) => p.indexOf(Math.min(...p));
const argMax = (p: number[]) => p.indexOf(Math.max(...p));

/** Held out both ways: hours picked on one half's profile, gain read on the other's. */
const heldOutGain = (a: number[], b: number[]) => (b[argMax(a)] - b[argMin(a)] + a[argMax(b)] - a[argMin(b)]) / 2;

/** Items' profiles averaged, weighted by log volume, over ids with at least `minVolume` a day. */
function pooledProfile(ps: Map<string, { profile: number[]; volumePerDay: number }>, minVolume: number): number[] | null {
  const sum = new Array<number>(24).fill(0);
  let weight = 0;
  for (const p of ps.values()) {
    if (p.volumePerDay < minVolume) continue;
    const w = Math.log(p.volumePerDay);
    p.profile.forEach((v, h) => (sum[h] += v * w));
    weight += w;
  }
  return weight > 0 ? sum.map((v) => v / weight) : null;
}

/** The hours within the last TRADING_HOURS_WINDOW_DAYS up to `nowHour`, oldest first. */
export function windowRecords(records: HourRecord[], nowHour: number): HourRecord[] {
  const from = nowHour - TRADING_HOURS_WINDOW_DAYS * 24 * HOUR;
  return records.filter((r) => r.hour > from && r.hour <= nowHour).sort((a, b) => a.hour - b.hour);
}

/** Full-day count of the window's hours (missing hours count as gaps, not days). */
export function daysCovered(records: HourRecord[]): number {
  if (records.length === 0) return 0;
  return Math.floor((records[records.length - 1].hour - records[0].hour + HOUR) / (24 * HOUR));
}

/**
 * The page's figures from up to 14 days of hours. `names` maps exchange ids to item names; an id
 * without one (an item newer than the name map) is skipped.
 */
export function buildTradingHours(
  records: HourRecord[],
  names: Record<string, string>,
  league: string,
  generatedAt: string,
  options: TradingHoursOptions = {}
): TradingHoursFile {
  const minVolume = options.minVolumePerDay ?? MIN_VOLUME_PER_DAY;
  const minEdge = options.minEdge ?? MIN_EDGE;
  // From the first hour with any trade: the store starts at 00:00 on the league's start date, hours
  // before its evening launch.
  const sorted = [...records].sort((a, b) => a.hour - b.hour);
  const firstTrade = sorted.findIndex((r) => Object.keys(r.items).length > 0);
  if (firstTrade > 0) sorted.splice(0, firstTrade);
  else if (firstTrade < 0) sorted.length = 0;
  const daysCollected = daysCovered(sorted);
  const empty: TradingHoursFile = { league, generatedAt, daysCollected, market: null, items: [] };
  if (daysCollected < TRADING_HOURS_MIN_DAYS) return empty;

  // Gaps (unpublished hours) are filled with empty hours, so "consecutive" holds for the profile.
  const filled: HourRecord[] = [];
  const byHour = new Map(sorted.map((r) => [r.hour, r]));
  for (let h = sorted[0].hour; h <= sorted[sorted.length - 1].hour; h += HOUR) filled.push(byHour.get(h) ?? { hour: h, items: {} });
  const mid = Math.floor(filled.length / 2 / 24) * 24;
  const all = profiles(filled);
  const first = profiles(filled.slice(0, mid));
  const second = profiles(filled.slice(mid));
  const lastDay = filled.slice(-24);

  const items: ItemTradingHours[] = [];
  for (const [id, p] of all) {
    if (p.volumePerDay < minVolume) continue;
    const name = names[id];
    const a = first.get(id);
    const b = second.get(id);
    if (!name || !a || !b) continue;
    const edge = heldOutGain(a.profile, b.profile);
    if (edge < minEdge) continue;
    const prices = lastDay
      .map((r) => r.items[id])
      .filter((v): v is [number, number] => !!v && v[0] > 0)
      .map((v) => v[1] / v[0])
      .sort((x, y) => x - y);
    if (prices.length === 0) continue;
    items.push({
      id,
      name,
      price: prices[Math.floor(prices.length / 2)],
      volumePerDay: p.volumePerDay,
      profile: p.profile,
      cheapHour: argMin(p.profile),
      dearHour: argMax(p.profile),
      edge,
    });
  }
  items.sort((x, y) => y.edge - x.edge);
  const market = pooledProfile(all, minVolume);
  const marketA = pooledProfile(first, minVolume);
  const marketB = pooledProfile(second, minVolume);
  const marketEdge = marketA && marketB ? heldOutGain(marketA, marketB) : undefined;
  return {
    league,
    generatedAt,
    daysCollected,
    market: market && marketEdge !== undefined && marketEdge >= minEdge ? market : null,
    marketEdge,
    items,
  };
}
