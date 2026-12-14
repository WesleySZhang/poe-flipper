/**
 * Logs what Flip Predictions would forecast right now several ways, so they can be scored later
 * (scripts/score-forecast-checks.ts):
 *   A.  the day's first file (daily/predictions.json): its price x its growth ratio - the page
 *       before 2026-12-14;
 *   B.  the same file at this hour's poe.ninja price - the page from 2026-12-14 (live prices, forecasts
 *       once a day);
 *   C.  the latest file (re-run every 3 hours since 2026-12-14) at this hour's price - the page now;
 *   C0. the latest file at its own price.
 * B and C go through lib/precomputed-predictions.ts's applyLivePrices, as the page does (including
 * discounting growth already behind a day-old file). Raw inputs are stored so other variants can be
 * scored from the same log.
 *
 * Writes forecast-checks/<game>/<YYYY-MM-DD>/<HHMM>.jsonl.gz: a header line, then one line per item:
 *   k     "category|historyName|variant"
 *   l/ld  live price (null when poe.ninja doesn't list it)
 *   g     PoE 2 only: GGG's latest-hour exchange price (lib/poe2-exchange.ts), when it traded
 *   f/fd, r/rd  daily file: price, ratios at HORIZONS days (A)     p/rp  daily file as shown live (B)
 *   cf/cr  latest file: price, ratios (C0)                         cp/crp  latest file as shown live (C)
 * Fields are absent when the item isn't in that file (all of A/B when there's no daily file). "Record forecast checks"
 * (.github/workflows/record-forecast-checks.yml) runs it every 3 hours (PoE 1 every 6) and appends the
 * files to the forecast-check-data branch.
 *
 * Run:  npx tsx --conditions=react-server scripts/record-forecast-check.ts --game poe2 [--out dir]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { GAMES, parseGame } from "../lib/games";
import { currentLeagueDay } from "../lib/league-day";
import { applyLivePrices, getPublishedPredictionsFile } from "../lib/precomputed-predictions";
import type { PrecomputedItem, PrecomputedPredictions } from "../lib/predicted-suggestion";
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
const keyOf = (item: PrecomputedItem) => `${item.category}|${item.historyName}|${item.variant ?? ""}`;

/** Per item key: the file's own item and the same item as the page shows it (live price). */
function index(file: PrecomputedPredictions, page: PrecomputedPredictions) {
  const idx = HORIZONS.map((h) => file.durations.indexOf(h));
  const pick = (arr: (number | null)[]) => idx.map((i) => (i === -1 ? null : sig(arr[i])));
  const out = new Map<string, { item: PrecomputedItem; shown: PrecomputedItem; pick: typeof pick }>();
  file.items.forEach((item, j) => out.set(keyOf(item), { item, shown: page.items[j], pick }));
  return out;
}

async function main() {
  const { currentLeague: league, leagueStartDate } = GAMES[game];
  const now = new Date();
  const currentDay = currentLeagueDay(leagueStartDate, now);
  const [latest, dailyFile, live, exchange] = await Promise.all([
    getPublishedPredictionsFile(league, currentDay, game, "latest"),
    getPublishedPredictionsFile(league, currentDay, game, "daily"),
    getLivePrices(game, league),
    game === "poe2" ? getPoe2ExchangePrices(league).catch(() => undefined) : Promise.resolve(undefined),
  ]);
  if (!latest) throw new Error(`No usable published predictions for ${game} ${league} day ${currentDay}`);
  if (!live) throw new Error(`No live prices for ${game} ${league}`);
  // No daily copy (before the first daily run after this change, or a fetch/league mismatch): log
  // no A/B fields rather than copies of C0/C, which would score as if they were real.
  const daily = dailyFile;
  const dailyRows = daily ? index(daily.aligned, applyLivePrices(daily.aligned, live, daily.source)) : new Map<string, never>();
  const latestRows = index(latest.aligned, applyLivePrices(latest.aligned, live, latest.source));

  const lines: string[] = [
    JSON.stringify({
      t: now.toISOString(),
      game,
      league,
      currentDay,
      dailyGeneratedAt: daily?.source.generatedAt ?? null,
      dailyDay: daily?.source.currentDay ?? null,
      latestGeneratedAt: latest.source.generatedAt,
      latestDay: latest.source.currentDay,
      livePricesAt: live.fetchedAt,
      liveDivineRate: live.divineRate ?? null,
      horizons: HORIZONS,
    }),
  ];
  let withLive = 0;
  for (const k of new Set([...dailyRows.keys(), ...latestRows.keys()])) {
    const d = dailyRows.get(k);
    const c = latestRows.get(k);
    const any = (d ?? c)!.item;
    const lp = live.lookup(any.category, any.historyName, any.variant);
    if (lp) withLive++;
    const g = any.category === "currency" ? exchange?.get(any.historyName)?.chaosValue : undefined;
    lines.push(
      JSON.stringify({
        k,
        l: sig(lp?.chaosValue),
        ld: sig(lp?.divineValue),
        ...(g !== undefined ? { g: sig(g) } : {}),
        ...(d && {
          f: sig(d.item.currentChaosValue),
          fd: sig(d.item.currentDivineValue),
          r: d.pick(d.item.r),
          rd: d.pick(d.item.rd),
          p: sig(d.shown.currentChaosValue),
          rp: d.pick(d.shown.r),
        }),
        ...(c && {
          cf: sig(c.item.currentChaosValue),
          cr: c.pick(c.item.r),
          cp: sig(c.shown.currentChaosValue),
          crp: c.pick(c.shown.r),
        }),
      })
    );
  }
  const stamp = now.toISOString();
  const out = path.join(outRoot, game, stamp.slice(0, 10), `${stamp.slice(11, 13)}${stamp.slice(14, 16)}.jsonl.gz`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, zlib.gzipSync(lines.join("\n") + "\n"));
  console.log(
    `${game} ${league} day ${currentDay}: daily file ${daily?.source.generatedAt ?? "none"}, latest ${latest.source.generatedAt}; ` +
      `${lines.length - 1} items, ${withLive} with a live price -> ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
