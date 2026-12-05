import { daysBetweenUtc } from "./league-day";
import { itemPriceKey } from "./poe-ninja";

/**
 * The current league's chart history, parsed from the daily CSVs on the precompute-data branch
 * (scripts/precompute-price-history.ts), and its compact JSON form.
 *
 * Why the JSON: the item CSVs grow ~2 MB a day (Covens: 60 MB by day 22) and the server used to
 * download and parse all of them for every chart - ~1.4 s and ~265 MB on a laptop, more on Vercel,
 * once per instance every 2 minutes. The daily job now runs the same parsing once
 * (scripts/build-current-league-chart.ts) and publishes `current-league-chart.json`; the server
 * reads that (lib/current-league-history.ts) and only parses the CSVs if it's missing.
 *
 * No "server-only": the build script imports this too.
 */

/**
 * Minimal semicolon-delimited CSV line parser matching scripts/precompute-price-history.ts's own
 * csvField() quoting exactly (a field is wrapped in "..." with internal quotes doubled, but ONLY
 * when it contains a delimiter/quote/newline - most fields are plain, unquoted text). A bare
 * `.split(";")` would misparse a quoted field's own internal semicolons; this handles both cases.
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i <= line.length) {
    let field = "";
    if (line[i] === '"') {
      i++;
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += line[i++];
      }
    } else {
      while (i < line.length && line[i] !== ";") field += line[i++];
    }
    fields.push(field);
    if (line[i] === ";") {
      i++;
      continue;
    }
    break;
  }
  return fields;
}

/** day offset -> chaos value. */
export type DaySeries = Map<number, number>;

export interface CurrentLeagueChartData {
  /** Currency name -> its days (Chaos Orb itself is never a row). */
  currency: Map<string, DaySeries>;
  /** itemPriceKey(name, variant) -> its days, rows sharing a key and day averaged. */
  items: Map<string, DaySeries>;
  /** Divine Orb's chaos price per day, for the divine conversion. */
  divinePerDay: DaySeries;
}

/** Currency CSV texts (League;Date;Get;Pay;Value;Confidence) -> name -> days. */
export function parseCurrencyCsvs(texts: Array<string | undefined>, leagueStartDate: string): { byName: Map<string, DaySeries>; divinePerDay: DaySeries } {
  const byName = new Map<string, DaySeries>();
  const divinePerDay: DaySeries = new Map();
  const leagueStart = new Date(leagueStartDate);
  for (const text of texts) {
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i]) continue;
      const [, date, get, pay, value] = parseCsvLine(lines[i]);
      // Same filter ingest-history.ts's own currency_daily view applies: "Get" priced in Chaos
      // Orb, Chaos Orb itself never a row (nothing is priced in itself).
      if (pay !== "Chaos Orb" || get === "Chaos Orb") continue;
      const dayOffset = daysBetweenUtc(leagueStart, new Date(date));
      const chaosValue = Number(value);
      if (!Number.isFinite(chaosValue)) continue;
      // A day in two month files keeps the last row seen.
      const points = byName.get(get) ?? new Map<number, number>();
      points.set(dayOffset, chaosValue);
      byName.set(get, points);
      if (get === "Divine Orb") divinePerDay.set(dayOffset, chaosValue);
    }
  }
  return { byName, divinePerDay };
}

/** Item CSV texts (League;Date;Id;Type;Name;BaseType;Variant;Links;Value;Confidence) -> key -> days. */
export function parseItemCsvs(texts: Array<string | undefined>, leagueStartDate: string): Map<string, DaySeries> {
  // Several rows can share one (name, variant, day) - e.g. a base type has a separate poe.ninja line
  // per item level/influence that all collapse to the same key here. They're averaged, exactly as
  // scripts/ingest-history.ts does for past leagues; keeping just the last row seen drew a line
  // that disagreed with both that and today's live price.
  const sums = new Map<string, Map<number, { sum: number; n: number }>>();
  const leagueStart = new Date(leagueStartDate);
  for (const text of texts) {
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i]) continue;
      const [, date, , , name, , variant, , value] = parseCsvLine(lines[i]);
      const dayOffset = daysBetweenUtc(leagueStart, new Date(date));
      const chaosValue = Number(value);
      if (!Number.isFinite(chaosValue)) continue;
      const key = itemPriceKey(name, variant);
      const days = sums.get(key) ?? new Map<number, { sum: number; n: number }>();
      const acc = days.get(dayOffset) ?? { sum: 0, n: 0 };
      acc.sum += chaosValue;
      acc.n += 1;
      days.set(dayOffset, acc);
      sums.set(key, days);
    }
  }
  const byKey = new Map<string, DaySeries>();
  for (const [key, days] of sums) byKey.set(key, new Map(Array.from(days, ([day, { sum, n }]) => [day, sum / n])));
  return byKey;
}

/**
 * current-league-chart.json. Each series is `[firstDay, v, v, ...]`: the value for firstDay, then
 * one per following day, `null` on a day with no row. Values keep 6 significant digits.
 */
export interface CurrentLeagueChartFile {
  league: string;
  leagueStartDate: string;
  generatedAt: string;
  currency: Record<string, Array<number | null>>;
  items: Record<string, Array<number | null>>;
  divinePerDay: Array<number | null>;
}

function encodeSeries(days: DaySeries): Array<number | null> {
  const offsets = [...days.keys()].sort((a, b) => a - b);
  if (offsets.length === 0) return [];
  const first = offsets[0];
  const out: Array<number | null> = [first];
  for (let d = first; d <= offsets[offsets.length - 1]; d++) {
    const v = days.get(d);
    out.push(v === undefined ? null : Number(v.toPrecision(6)));
  }
  return out;
}

function decodeSeries(encoded: Array<number | null>): DaySeries {
  const days: DaySeries = new Map();
  if (encoded.length < 2 || encoded[0] === null) return days;
  const first = encoded[0];
  for (let i = 1; i < encoded.length; i++) {
    const v = encoded[i];
    if (v !== null) days.set(first + i - 1, v);
  }
  return days;
}

const encodeMap = (m: Map<string, DaySeries>) => Object.fromEntries(Array.from(m, ([k, v]) => [k, encodeSeries(v)]));
const decodeMap = (r: Record<string, Array<number | null>>) => new Map(Object.entries(r).map(([k, v]) => [k, decodeSeries(v)]));

export function encodeChartFile(data: CurrentLeagueChartData, league: string, leagueStartDate: string): CurrentLeagueChartFile {
  return {
    league,
    leagueStartDate,
    generatedAt: new Date().toISOString(),
    currency: encodeMap(data.currency),
    items: encodeMap(data.items),
    divinePerDay: encodeSeries(data.divinePerDay),
  };
}

export function decodeChartFile(file: CurrentLeagueChartFile): CurrentLeagueChartData {
  return { currency: decodeMap(file.currency), items: decodeMap(file.items), divinePerDay: decodeSeries(file.divinePerDay) };
}
