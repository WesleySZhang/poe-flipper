/**
 * Downloads Path of Exile 2 price history for every challenge league into POE2_DATA_DIR
 * (default ../poe-pricing/data/poe2). PoE2 has no poe.ninja export, so the daily history comes from
 * poe2scout (https://api.poe2scout.com, a community service - one request at a time, cached, never
 * re-fetched), and each league's launch and end hour come from GGG's own Currency Exchange history
 * (web.poecdn.com/api/currency-exchange/poe2/<hour>), which goes back to PoE2's launch.
 *
 * Layout (see data/README.md in the data folder):
 *   leagues.json                         league name, launch/end hour, base currency
 *   <League>/raw/categories.json         poe2scout's category list
 *   <League>/raw/list-<kind>-<cat>.json  every item poe2scout has in that category (all pages)
 *   <League>/raw/items/<itemId>.json     the item's full daily history, as poe2scout returned it
 *   <League>/<League>.daily.csv          one row per item per day (derived from raw/, rebuilt each run)
 *
 * Raw files are the source of truth and are only ever written once; delete one to refetch it.
 * Prices are in the league's base currency (Exalted Orb so far - it's read from each response, not
 * assumed). Divine Orb's own row is in the same file, so any price converts to Divines per day.
 *
 *   npx tsx scripts/download-poe2-history.ts                  # every non-hardcore challenge league
 *   npx tsx scripts/download-poe2-history.ts "Fate of the Vaal"
 */
import { config } from "dotenv";
import fs from "node:fs";
import path from "node:path";

config({ path: ".env.local" });

const DATA_DIR = process.env.POE2_DATA_DIR
  ? path.resolve(process.env.POE2_DATA_DIR)
  : path.resolve(process.cwd(), "..", "poe-pricing", "data", "poe2");
const SCOUT = "https://api.poe2scout.com/poe2";
const EXCHANGE = "https://web.poecdn.com/api/currency-exchange/poe2";
const HEADERS = { "User-Agent": "poe-flipper history download (github.com/WesleySZhang/poe-flipper)" };
/** Pause between poe2scout requests: one person's service, and this is a one-off download. */
const SCOUT_DELAY_MS = 300;
const HOUR = 3600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: string, attempt = 0): Promise<T> {
  const res = await fetch(url, { headers: HEADERS });
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 5) throw new Error(`${res.status} after retries: ${url}`);
    const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * 2 ** attempt;
    console.warn(`  ${res.status}, waiting ${Math.round(wait / 1000)}s`);
    await sleep(wait);
    return getJson(url, attempt + 1);
  }
  if (!res.ok) throw new Error(`${res.status}: ${url}`);
  return (await res.json()) as T;
}

/** Fetches url once: returns the cached file if it exists, else fetches, saves and returns it. */
async function cached<T>(file: string, url: string): Promise<T> {
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  const data = await getJson<T>(url);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  await sleep(SCOUT_DELAY_MS);
  return data;
}

interface ScoutLeague {
  Value: string;
  IsCurrent: boolean;
}
interface Categories {
  UniqueCategories: { ApiId: string }[];
  CurrencyCategories: { ApiId: string }[];
}
interface ListPage {
  Pages: number;
  Total: number;
  Items: {
    ItemId: number;
    Name?: string;
    Text: string;
    ApiId?: string;
    BaseItemTypeId?: string;
    CategoryApiId: string;
    ItemMetadata?: { base_type?: string };
  }[];
}
interface DailyHistory {
  DailyStats: { Time: string; Open: number; High: number; Low: number; Close: number; Average: number; Volume: number }[];
  HasMore: boolean;
  BaseCurrencyApiId: string;
}
export interface LeagueInfo {
  name: string;
  /** First hour (UTC, ISO) GGG's exchange has a market in this league. */
  launch: string;
  /** Last hour it has one; null while the league still trades. */
  end: string | null;
  /** True while poe2scout still lists it as current. */
  current: boolean;
  baseCurrency?: string;
}

// ---- League dates from GGG's exchange history ----

const presence = new Map<number, Set<string>>();
async function leaguesAt(hour: number): Promise<Set<string>> {
  const hit = presence.get(hour);
  if (hit) return hit;
  const json = await getJson<{ markets: { league: string }[] }>(`${EXCHANGE}/${hour}`);
  const set = new Set(json.markets.map((m) => m.league));
  presence.set(hour, set);
  return set;
}

/** First hour in (lo, hi] where `has(hour)` is true, given it's false at lo and true at hi. */
async function firstTrue(lo: number, hi: number, has: (hour: number) => Promise<boolean>): Promise<number> {
  while (hi - lo > HOUR) {
    const mid = lo + Math.floor((hi - lo) / HOUR / 2) * HOUR;
    if (await has(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

const toHour = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000 / HOUR) * HOUR;
const iso = (hour: number) => new Date(hour * 1000).toISOString();

/** Launch and end hours, searched around poe2scout's first and last day of data. */
async function leagueDates(name: string, firstDay: string, lastDay: string, current: boolean) {
  const has = async (h: number) => (await leaguesAt(h)).has(name);
  let lo = toHour(firstDay) - 4 * 24 * HOUR;
  let hi = toHour(firstDay) + 24 * HOUR;
  if (await has(lo)) throw new Error(`${name}: already trading 4 days before poe2scout's first day`);
  if (!(await has(hi))) throw new Error(`${name}: not trading the day after poe2scout's first day`);
  const launch = await firstTrue(lo, hi, has);
  if (current) return { launch: iso(launch), end: null };
  // End: last hour it trades. Search for the first hour it's gone, after poe2scout's last day.
  lo = toHour(lastDay);
  hi = toHour(lastDay) + 6 * 24 * HOUR;
  if (!(await has(lo))) lo = toHour(lastDay) - 6 * 24 * HOUR;
  const gone = async (h: number) => !(await has(h));
  if (!(await gone(hi))) return { launch: iso(launch), end: null };
  const firstGone = await firstTrue(lo, hi, gone);
  return { launch: iso(launch), end: iso(firstGone - HOUR) };
}

// ---- poe2scout history ----

interface Row {
  league: string;
  date: string;
  itemId: number;
  kind: "unique" | "currency";
  category: string;
  name: string;
  baseType: string;
  metadataId: string;
  stats: DailyHistory["DailyStats"][number];
}

async function downloadLeague(league: string): Promise<{ rows: Row[]; base: string | undefined }> {
  const dir = path.join(DATA_DIR, league, "raw");
  const L = encodeURIComponent(league);
  const cats = await cached<Categories>(path.join(dir, "categories.json"), `${SCOUT}/Leagues/${L}/Items/Categories`);
  const lists: { kind: "unique" | "currency"; items: ListPage["Items"] }[] = [];
  for (const [kind, list, route] of [
    ["unique", cats.UniqueCategories, "Uniques"],
    ["currency", cats.CurrencyCategories, "Currencies"],
  ] as const) {
    for (const { ApiId: cat } of list) {
      const items: ListPage["Items"] = [];
      for (let page = 1; ; page++) {
        const url = `${SCOUT}/Leagues/${L}/${route}/ByCategory?category=${cat}&page=${page}&perPage=250&dataPoints=7&frequencyHours=24`;
        const json = await cached<ListPage>(path.join(dir, `list-${kind}-${cat}-p${page}.json`), url);
        items.push(...json.Items);
        if (page >= json.Pages) break;
      }
      lists.push({ kind, items });
    }
  }
  const all = lists.flatMap((l) => l.items.map((item) => ({ kind: l.kind, item })));
  console.log(`${league}: ${all.length} items`);
  const rows: Row[] = [];
  let base: string | undefined;
  let n = 0;
  for (const { kind, item } of all) {
    const file = path.join(dir, "items", `${item.ItemId}.json`);
    const history = await cached<DailyHistory>(file, `${SCOUT}/Leagues/${L}/Items/${item.ItemId}/DailyStatsHistory?dayCount=1000`);
    if (history.HasMore) console.warn(`  ${item.Text}: history has more than 1000 days?`);
    if (history.DailyStats.length > 0) base ??= history.BaseCurrencyApiId;
    if (base && history.BaseCurrencyApiId !== base) {
      throw new Error(`${league}: base currency changed (${base} vs ${history.BaseCurrencyApiId})`);
    }
    for (const stats of history.DailyStats) {
      rows.push({
        league,
        date: stats.Time.slice(0, 10),
        itemId: item.ItemId,
        kind,
        category: item.CategoryApiId,
        name: item.Name ?? item.Text,
        baseType: item.ItemMetadata?.base_type ?? "",
        metadataId: item.BaseItemTypeId ?? "",
        stats,
      });
    }
    if (++n % 100 === 0) console.log(`  ${n}/${all.length}`);
  }
  return { rows, base };
}

const csvField = (v: string | number) => {
  const s = String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function writeCsv(league: string, rows: Row[]) {
  const header = "League;Date;ItemId;Kind;Category;Name;BaseType;MetadataId;Average;Open;High;Low;Close;Volume";
  const lines = rows
    .sort((a, b) => a.itemId - b.itemId || a.date.localeCompare(b.date))
    .map((r) =>
      [r.league, r.date, r.itemId, r.kind, r.category, r.name, r.baseType, r.metadataId,
        r.stats.Average, r.stats.Open, r.stats.High, r.stats.Low, r.stats.Close, r.stats.Volume]
        .map(csvField)
        .join(";")
    );
  fs.writeFileSync(path.join(DATA_DIR, league, `${league}.daily.csv`), [header, ...lines].join("\n") + "\n");
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const scoutLeagues = await getJson<ScoutLeague[]>(`${SCOUT}/Leagues`);
  const wanted = process.argv.slice(2);
  const leagues = scoutLeagues.filter(
    (l) => !/^(HC |Hardcore|Standard)/.test(l.Value) && (wanted.length === 0 || wanted.includes(l.Value))
  );
  const infoFile = path.join(DATA_DIR, "leagues.json");
  const infos: LeagueInfo[] = fs.existsSync(infoFile) ? JSON.parse(fs.readFileSync(infoFile, "utf8")) : [];
  for (const league of leagues) {
    const { rows, base } = await downloadLeague(league.Value);
    writeCsv(league.Value, rows);
    const dates = rows.map((r) => r.date).sort();
    const known = infos.find((i) => i.name === league.Value);
    // Dates of a finished league never change, so they're looked up once.
    const fresh =
      known && known.end !== null && !league.IsCurrent
        ? { launch: known.launch, end: known.end }
        : await leagueDates(league.Value, dates[0], dates[dates.length - 1], league.IsCurrent);
    const info: LeagueInfo = { name: league.Value, ...fresh, current: league.IsCurrent, baseCurrency: base };
    if (known) infos[infos.indexOf(known)] = info;
    else infos.push(info);
    fs.writeFileSync(infoFile, JSON.stringify(infos.sort((a, b) => a.launch.localeCompare(b.launch)), null, 2) + "\n");
    console.log(`${league.Value}: ${rows.length} rows, ${dates[0]} -> ${dates[dates.length - 1]}, launch ${info.launch}, end ${info.end}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
