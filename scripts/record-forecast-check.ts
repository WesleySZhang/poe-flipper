/**
 * Logs what Flip Predictions would forecast right now two ways, so they can be scored later
 * (scripts/score-forecast-checks.ts):
 *   A. the daily job's price x the job's growth ratio (what the page showed before 2026-12-14);
 *   B. what it shows since: this hour's poe.ninja price x the ratio, less any growth already behind a
 *      day-old file (lib/precomputed-predictions.ts's applyLivePrices - the same function).
 * Raw inputs are stored, not finished forecasts, so other variants (e.g. moving only part of the way
 * to the live price) can be scored from the same log.
 *
 * Writes forecast-checks/<game>/<YYYY-MM-DD>/<HHMM>.jsonl.gz: a header line, then one line per item:
 *   k   "category|historyName|variant"   f/fd  job price (base currency / Divine)
 *   l/ld  live price (null when poe.ninja doesn't list it)
 *   g   PoE 2 only: GGG's latest-hour exchange price (lib/poe2-exchange.ts), when it traded
 *   r/rd  the file's growth ratios at HORIZONS days, as the old page used them (null = no forecast)
 *   p/rp  the page's price and ratios now (B) - differ from l/r only for a day-old file or no live price
 * "Record forecast checks" (.github/workflows/record-forecast-checks.yml) runs it every 3 hours and
 * appends the files to the forecast-check-data branch.
 *
 * Run:  npx tsx --conditions=react-server scripts/record-forecast-check.ts --game poe2 [--out dir]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { GAMES, parseGame } from "../lib/games";
import { currentLeagueDay } from "../lib/league-day";
import { applyLivePrices, getPublishedPredictionsFile } from "../lib/precomputed-predictions";
import { getLivePrices } from "../lib/live-prices";
import { getPoe2ExchangePrices } from "../lib/poe2-exchange";

const HORIZONS = [1, 2, 3, 7];

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const game = parseGame(arg("--game"));
const outRoot = arg("--out") ?? "forecast-checks";
const sig = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toPrecision(5)));

async function main() {
  const { currentLeague: league, leagueStartDate } = GAMES[game];
  const now = new Date();
  const currentDay = currentLeagueDay(leagueStartDate, now);
  const [published, live, exchange] = await Promise.all([
    getPublishedPredictionsFile(league, currentDay, game),
    getLivePrices(game, league),
    game === "poe2" ? getPoe2ExchangePrices(league).catch(() => undefined) : Promise.resolve(undefined),
  ]);
  if (!published) throw new Error(`No usable published predictions for ${game} ${league} day ${currentDay}`);
  if (!live) throw new Error(`No live prices for ${game} ${league}`);
  const file = published.aligned;
  const page = applyLivePrices(file, live, published.source);

  const idx = HORIZONS.map((h) => file.durations.indexOf(h));
  const lines: string[] = [
    JSON.stringify({
      t: now.toISOString(),
      game,
      league,
      currentDay,
      fileGeneratedAt: file.generatedAt,
      fileDay: published.source.currentDay,
      livePricesAt: live.fetchedAt,
      liveDivineRate: live.divineRate ?? null,
      horizons: HORIZONS,
    }),
  ];
  let withLive = 0;
  for (const [j, item] of file.items.entries()) {
    const shown = page.items[j];
    const lp = live.lookup(item.category, item.historyName, item.variant);
    if (lp) withLive++;
    const g = item.category === "currency" ? exchange?.get(item.historyName)?.chaosValue : undefined;
    lines.push(
      JSON.stringify({
        k: `${item.category}|${item.historyName}|${item.variant ?? ""}`,
        f: sig(item.currentChaosValue),
        fd: sig(item.currentDivineValue),
        l: sig(lp?.chaosValue),
        ld: sig(lp?.divineValue),
        ...(g !== undefined ? { g: sig(g) } : {}),
        r: idx.map((i) => (i === -1 ? null : sig(item.r[i]))),
        rd: idx.map((i) => (i === -1 ? null : sig(item.rd[i]))),
        p: sig(shown.currentChaosValue),
        rp: idx.map((i) => (i === -1 ? null : sig(shown.r[i]))),
      })
    );
  }
  const stamp = now.toISOString();
  const out = path.join(outRoot, game, stamp.slice(0, 10), `${stamp.slice(11, 13)}${stamp.slice(14, 16)}.jsonl.gz`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, zlib.gzipSync(lines.join("\n") + "\n"));
  console.log(`${game} ${league} day ${currentDay}: ${file.items.length} items, ${withLive} with a live price -> ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
