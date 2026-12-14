/**
 * Path of Exile 2's half of the daily job's price files - the counterpart of PoE1's
 * scripts/precompute-price-snapshot.ts and scripts/precompute-price-history.ts, written under poe2/
 * for the precompute-data branch (.github/workflows/precompute-predictions.yml publishes them):
 *
 *   poe2/prices.json
 *     poe.ninja's whole PoE2 price map in Exalted (lib/poe2-price-snapshot.ts reads it back: the
 *     item page and the header search use it instead of calling poe.ninja).
 *
 *   poe2/history/<League>/<League>.daily.<YYYY-MM>.csv
 *     today's price for every item, appended to the month's file (League;Date;Kind;Type;Name;Value;
 *     Confidence, Value in Exalted, Kind "currency" or "item"). lib/poe2-current-league-history.ts
 *     reads it for the current league's chart line past the last poe2scout download. Like PoE1's
 *     history CSVs: re-running the same day replaces that day's rows, and a day missed in the last 6
 *     is rebuilt from poe.ninja's sparkline (Confidence=Medium; lib/spark-backfill.ts).
 *
 * Run: npx tsx scripts/precompute-poe2-prices.ts
 */
import fs from "node:fs";
import path from "node:path";
import { GAMES } from "../lib/games";
import { getPoe2Prices } from "../lib/poe2-ninja";
import { buildPoe2PriceSnapshot } from "../lib/poe2-price-snapshot";
import { PRECOMPUTE_DATA_BRANCH } from "../lib/data-branches";
import { isoDaysAgo, LOST_LOOKBACK_DAYS, planBackfill, SPARK_WINDOW_DAYS, valueFromSpark } from "../lib/spark-backfill";
import { installRawResponseCache } from "./raw-response-cache";

const LEAGUE = GAMES.poe2.currentLeague;
const OUT_DIR = path.join(__dirname, "..", "poe2");
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
const POE2_HISTORY_HEADER = "League;Date;Kind;Type;Name;Value;Confidence";

function csvField(value: string | number): string {
  const s = String(value);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function fetchExisting(file: string): Promise<string | undefined> {
  const repo = process.env.PREDICTIONS_REPO ?? "WesleySZhang/poe-flipper";
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/poe2/history/${file}`, {
      headers: { "User-Agent": USER_AGENT },
    });
    return res.ok ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

function annotate(level: "notice" | "warning", message: string) {
  console.log(process.env.GITHUB_ACTIONS ? `::${level}::${message}` : `${level}: ${message}`);
}

async function main() {
  installRawResponseCache();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const prices = await getPoe2Prices(LEAGUE);
  // An empty or tiny map means poe.ninja failed (or no longer serves this league) - don't publish it.
  if (prices.currency.size < 50 || prices.items.size < 100 || !prices.divineRate) {
    throw new Error(
      `Suspiciously small PoE2 snapshot for ${LEAGUE} (${prices.currency.size} currency, ${prices.items.size} items) - refusing to publish.`
    );
  }
  fs.mkdirSync(path.join(OUT_DIR, "history", LEAGUE), { recursive: true });
  const snapshotFile = path.join(OUT_DIR, "prices.json");
  fs.writeFileSync(snapshotFile, JSON.stringify(buildPoe2PriceSnapshot(LEAGUE, prices)));
  console.log(`poe2/prices.json: ${(fs.statSync(snapshotFile).size / 1024).toFixed(0)} KB, ${prices.currency.size} currency, ${prices.items.size} items`);
  // The 3-hourly runs refresh the snapshot only: history keeps one reading per day, from the day's
  // first run (.github/workflows/precompute-predictions.yml), like every day before them.
  if (process.argv.includes("--snapshot-only")) return;

  const rows: Array<{ spark?: Array<number | null>; value: number; row: (date: string, value: number, confidence: string) => string }> = [];
  for (const [name, p] of prices.currency) {
    if (name === GAMES.poe2.baseCurrency) continue; // the base currency, 1 by definition
    rows.push({ spark: p.spark, value: p.chaosValue, row: (d, v, c) => [LEAGUE, d, "currency", p.type, name, v, c].map(csvField).join(";") });
  }
  // Name is the price key: "Delirium Tablet::Rare" for a variant item (Precursor Tablets), plain
  // for uniques - lib/poe2-current-league-history.ts looks rows up by the same key.
  for (const [key, p] of prices.items) {
    rows.push({ spark: p.spark, value: p.chaosValue, row: (d, v, c) => [LEAGUE, d, "item", p.type, key, v, c].map(csvField).join(";") });
  }

  const fileFor = (month: string) => `${LEAGUE}/${LEAGUE}.daily.${month}.csv`;
  const months = [...new Set(Array.from({ length: LOST_LOOKBACK_DAYS + 1 }, (_, i) => isoDaysAgo(now, i).slice(0, 7)))].sort();
  const existing = new Map<string, string | undefined>();
  for (const month of months) existing.set(month, await fetchExisting(fileFor(month)));
  const presentDates = new Set<string>();
  for (const text of existing.values()) {
    for (const line of (text ?? "").split(/\r?\n/).slice(1)) {
      const date = line.split(";")[1];
      if (date) presentDates.add(date);
    }
  }

  const newRows = new Map<string, string[]>();
  const add = (date: string, row: string) => {
    const month = date.slice(0, 7);
    newRows.set(month, [...(newRows.get(month) ?? []), row]);
  };
  for (const r of rows) add(today, r.row(today, r.value, "High"));
  const plan = planBackfill(presentDates, now, GAMES.poe2.leagueStartDate);
  for (const { date, daysAgo } of plan.recoverable) {
    let rebuilt = 0;
    for (const r of rows) {
      const value = r.spark ? valueFromSpark(r.spark, r.value, daysAgo) : undefined;
      if (value === undefined) continue;
      add(date, r.row(date, value, "Medium"));
      rebuilt++;
    }
    annotate("notice", `PoE2 ${date} was missing - rebuilt ${rebuilt} rows from poe.ninja's sparkline (Confidence=Medium).`);
  }
  if (plan.unrecoverable.length > 0) {
    annotate("warning", `PoE2: no rows for ${plan.unrecoverable.join(", ")} - older than the ${SPARK_WINDOW_DAYS}-day sparkline, can't be rebuilt.`);
  }

  for (const [month, monthRows] of newRows) {
    const rebuiltDates = new Set(monthRows.map((r) => r.split(";")[1]));
    const kept = (existing.get(month) ?? "")
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => line && !rebuiltDates.has(line.split(";")[1]));
    const out = path.join(OUT_DIR, "history", fileFor(month));
    fs.writeFileSync(out, [POE2_HISTORY_HEADER, ...kept, ...monthRows].join("\n") + "\n");
    console.log(`poe2/history/${fileFor(month)}: ${(fs.statSync(out).size / 1024).toFixed(0)} KB (+${monthRows.length} rows)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
