/**
 * Builds db/history-poe2.duckdb from the PoE2 daily history in POE2_DATA_DIR (written by
 * scripts/download-poe2-history.ts), in the same three tables as PoE1's db/history.duckdb, so
 * lib/growth-ratios.ts and lib/price-history.ts read it unchanged:
 *
 *   currency_history_dayed (league, name, value, day_offset)
 *   item_history_dayed     (league, name, variant, value, type, day_offset)   uniques, variant NULL
 *   divine_rate_dayed      (league, day_offset, chaos_per_divine)
 *
 * PoE2 prices are in Exalted Orbs, so `value` is Exalted and `chaos_per_divine` holds Exalted per
 * Divine (the column keeps PoE1's name so the shared queries don't change). Each item's daily price
 * is poe2scout's daily average, smoothed with a centred 3-day median and dropped on days with fewer
 * than MIN_VOLUME trades - the best setup in ml/README.md section 13. League days count from the
 * league's first exchange trade (leagues.json). Unlike PoE1's, the current league is kept in the file
 * (up to the last download): it starts PoE2's current-league chart line, and lib/flip-suggestions.ts
 * leaves it out of the growth ratios (excludeLeague).
 *
 * A league that keeps trading after the next one launches (Runes of Aldur ran on beside Forbidden
 * Rites from 2026-09-04, its league day 98) is cut at that launch in these three tables: most
 * players moved, its trading fell ~5x within days and its prices crept up (+121% in Divines from day
 * 88 to 118, against ~+30% in other leagues), which isn't a normal late league to learn growth from.
 * The charts keep its whole line: the same data uncut is in currency_history_chart,
 * item_history_chart and divine_rate_chart, which only lib/price-history.ts's PoE2 path reads.
 *
 *   npx tsx scripts/ingest-poe2-history.ts
 */
import { DuckDBInstance } from "@duckdb/node-api";
import { config } from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { GAMES } from "../lib/games";

config({ path: ".env.local" });

const DATA_DIR = process.env.POE2_DATA_DIR
  ? path.resolve(process.env.POE2_DATA_DIR)
  : path.resolve(process.cwd(), "..", "poe-pricing", "data", "poe2");
const DB_PATH = path.resolve(process.cwd(), GAMES.poe2.dbPath);
const MIN_VOLUME = 3;

/** poe2scout's unique categories -> poe.ninja's PoE2 stash types (what the live prices are keyed by). */
const UNIQUE_TYPES: Record<string, string> = {
  accessory: "UniqueAccessories",
  armour: "UniqueArmours",
  flask: "UniqueFlasks",
  jewel: "UniqueJewels",
  weapon: "UniqueWeapons",
  sanctum: "UniqueSanctumRelics",
  map: "UniqueTablets", // every PoE2 unique "map" is a Precursor Tablet; poe.ninja calls them UniqueTablets
};

interface LeagueInfo {
  name: string;
  launch: string;
  end: string | null;
}

/** Each league's last usable day for growth ratios: the day before the next league launched, if
 *  it was still trading then (end null or later); undefined = keep every day. */
function cutoffDays(leagues: LeagueInfo[]): Map<string, number> {
  const sorted = [...leagues].sort((a, b) => a.launch.localeCompare(b.launch));
  const cutoffs = new Map<string, number>();
  sorted.forEach((league, i) => {
    const next = sorted[i + 1];
    if (!next || (league.end !== null && league.end <= next.launch)) return;
    const days = Math.round((Date.parse(next.launch.slice(0, 10)) - Date.parse(league.launch.slice(0, 10))) / 86400000);
    cutoffs.set(league.name, days);
  });
  return cutoffs;
}

const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function main() {
  const leagues: LeagueInfo[] = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "leagues.json"), "utf8"));
  const included = leagues;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.rmSync(DB_PATH, { force: true });
  fs.rmSync(`${DB_PATH}.wal`, { force: true });

  const instance = await DuckDBInstance.create(":memory:");
  const db = await instance.connect();
  const cutoffs = cutoffDays(included);
  await db.run(`CREATE TABLE launches (league VARCHAR, launch DATE, cutoff_day INTEGER)`);
  for (const l of included) {
    const cutoff = cutoffs.get(l.name);
    await db.run(`INSERT INTO launches VALUES (${sql(l.name)}, DATE ${sql(l.launch.slice(0, 10))}, ${cutoff ?? "NULL"})`);
    if (cutoff !== undefined) console.log(`${l.name}: growth ratios use league days 0-${cutoff - 1} (the next league launched on day ${cutoff})`);
  }
  const files = included.map((l) => sql(path.join(DATA_DIR, l.name, `${l.name}.daily.csv`).replace(/\\/g, "/")));
  await db.run(`
    CREATE TABLE raw AS
    SELECT r."League" AS league, r."Kind" AS kind, r."Category" AS category, r."Name" AS name,
           r."BaseType" AS base_type, CAST(r."Date" AS DATE) - l.launch AS day_offset,
           r."Average" AS value
    FROM read_csv([${files.join(", ")}], delim=';', header=true, quote='"') r
    JOIN launches l ON l.league = r."League"
    WHERE r."Volume" >= ${MIN_VOLUME} AND r."Average" > 0
  `);
  // Two lines can share a name (e.g. one unique on two bases); one value per name and day.
  await db.run(`
    CREATE TABLE smoothed AS
    SELECT league, kind, category, name, day_offset,
           MEDIAN(v) OVER (PARTITION BY league, kind, name ORDER BY day_offset
                           RANGE BETWEEN 1 PRECEDING AND 1 FOLLOWING) AS value
    FROM (SELECT league, kind, ANY_VALUE(category) AS category, name, day_offset, MEDIAN(value) AS v
          FROM raw GROUP BY league, kind, name, day_offset)
  `);
  await db.run(`
    CREATE TABLE currency_history_chart AS
    SELECT league, name, value, day_offset FROM smoothed
    WHERE kind = 'currency' AND name != 'Exalted Orb'
  `);
  const typeCase = Object.entries(UNIQUE_TYPES)
    .map(([cat, type]) => `WHEN ${sql(cat)} THEN ${sql(type)}`)
    .join(" ");
  await db.run(`
    CREATE TABLE item_history_chart AS
    SELECT league, name, CAST(NULL AS VARCHAR) AS variant, value,
           CASE category ${typeCase} ELSE 'Unique' END AS type, day_offset
    FROM smoothed WHERE kind = 'unique'
  `);
  await db.run(`
    CREATE TABLE divine_rate_chart AS
    SELECT league, day_offset, value AS chaos_per_divine FROM smoothed
    WHERE kind = 'currency' AND name = 'Divine Orb'
  `);
  // The growth-ratio tables: the chart tables cut at each league's cutoff (see the module doc).
  for (const [table, chart] of [
    ["currency_history_dayed", "currency_history_chart"],
    ["item_history_dayed", "item_history_chart"],
    ["divine_rate_dayed", "divine_rate_chart"],
  ]) {
    await db.run(`
      CREATE TABLE ${table} AS
      SELECT c.* FROM ${chart} c JOIN launches l ON l.league = c.league
      WHERE l.cutoff_day IS NULL OR c.day_offset < l.cutoff_day
    `);
  }

  for (const table of ["currency_history_dayed", "item_history_dayed", "divine_rate_dayed"]) {
    const rows = await db.runAndReadAll(`SELECT league, COUNT(*) AS rows, COUNT(DISTINCT day_offset) AS days, MAX(day_offset) AS last_day FROM ${table} GROUP BY league ORDER BY league`);
    console.log(table);
    console.table(rows.getRowObjects());
  }
  await db.run(`ATTACH ${sql(DB_PATH.replace(/\\/g, "/"))} AS out`);
  const tables = ["currency_history_dayed", "item_history_dayed", "divine_rate_dayed"];
  const chartTables = ["currency_history_chart", "item_history_chart", "divine_rate_chart"];
  for (const table of [...tables, ...chartTables]) {
    await db.run(`CREATE TABLE out.${table} AS SELECT * FROM ${table} ORDER BY league, day_offset`);
  }
  await db.run("DETACH out");
  console.log(`Wrote ${DB_PATH} (${(fs.statSync(DB_PATH).size / 1e6).toFixed(1)} MB), leagues: ${included.map((l) => l.name).join(", ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
