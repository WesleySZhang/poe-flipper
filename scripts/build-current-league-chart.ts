/**
 * Builds current-league-chart.json from the current league's daily CSVs, for the precompute-data
 * branch. The app reads it instead of downloading and parsing every CSV (see lib/current-league-chart.ts).
 *
 *   npx tsx scripts/build-current-league-chart.ts <history dir> <output file>
 *
 * <history dir> holds `<League>/<League>.{currency,items}.<YYYY-MM>.csv` (the workflow passes
 * /tmp/history, every month carried forward plus today's).
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CURRENT_LEAGUE, CURRENT_LEAGUE_START_DATE } from "../lib/league-recency";
import { encodeChartFile, parseCurrencyCsvs, parseItemCsvs } from "../lib/current-league-chart";

const [historyDir, outFile] = process.argv.slice(2);
if (!historyDir || !outFile) {
  console.error("usage: build-current-league-chart.ts <history dir> <output file>");
  process.exit(1);
}

const leagueDir = path.join(historyDir, CURRENT_LEAGUE);
let files: string[] = [];
try {
  files = readdirSync(leagueDir).sort();
} catch {
  console.log(`No ${leagueDir} yet - writing an empty chart file.`);
}
const read = (kind: "currency" | "items") =>
  files.filter((f) => f.startsWith(`${CURRENT_LEAGUE}.${kind}.`) && f.endsWith(".csv")).map((f) => readFileSync(path.join(leagueDir, f), "utf8"));

const started = Date.now();
const { byName, divinePerDay } = parseCurrencyCsvs(read("currency"), CURRENT_LEAGUE_START_DATE);
const items = parseItemCsvs(read("items"), CURRENT_LEAGUE_START_DATE);
const json = JSON.stringify(encodeChartFile({ currency: byName, items, divinePerDay }, CURRENT_LEAGUE, CURRENT_LEAGUE_START_DATE));
writeFileSync(outFile, json);
console.log(
  `Wrote ${outFile}: ${byName.size} currencies, ${items.size} items, ${(json.length / 1e6).toFixed(1)} MB, in ${Date.now() - started} ms.`
);
