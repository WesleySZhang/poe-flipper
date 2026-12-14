---
name: precompute-check
description: Use to check or trigger the precompute job (every 3 hours) - whether the precompute-data branch is fresh, prices.json/predictions.json/history exist and look right, or a rerun is needed after a deploy or data bug.
---

# Check the precompute job

The workflow (`.github/workflows/precompute-predictions.yml`) runs every 3 hours from 00:10 UTC
(since 2026-12-14; the day's first run is the "daily" one - it alone writes history rows and the
`daily/` copies, and a 3-hourly run takes that role when no daily file from today exists yet; the
run log says "Run kind"), on manual dispatch, and on pushes to prediction-algorithm files, `db/history.duckdb`, `db/history-poe2.duckdb`,
`lib/games.ts` or `lib/league-recency.ts`
(a merged league swap). It force-pushes an orphan `precompute-data` branch with `predictions.json`,
`prices.json`, `history/`, `vercel.json`, and `poe2/` (Path of Exile 2: `prices.json` and
`history/<League>/<League>.daily.<YYYY-MM>.csv` from `scripts/precompute-poe2-prices.ts`,
`predictions.json` from `scripts/precompute-predictions.ts --game poe2`, not written on league days 0-2: the
page then predicts from live prices, so items listed during launch show up. `prices.json` is refused while
poe.ninja lists under 50 currencies or 100 uniques, also normal at launch;
and `exchange-hours.jsonl.gz` +
`trading-hours.json` from `scripts/precompute-poe2-trading-hours.ts` for Best trading hours: a rolling 14-day
store of GGG's hourly trades, topped up each run; its log says how many hours were stored, fetched and
missing, and how many days/items the page has). The PoE2 steps can fail
without blocking PoE1; the publish carries the branch's previous `poe2/` files forward, like `history/`.

The scripts only produce the current league's current month, so the publish step first copies the
branch's existing `history/` (`git archive`) and overlays today's files. Before that fix (2026-09-26)
each 1st of the month dropped earlier months and a league swap dropped the old league's folder;
collection only began 2026-09-21, so Allflame has nothing before that.

1. **Freshness.** `git fetch origin precompute-data`, then:
   - `git log origin/precompute-data -1 --format=%cd` - last publish time.
   - `git ls-tree -r --name-only origin/precompute-data` - expect `predictions.json`, `prices.json`,
     `current-league-chart.json` (charts read it; without it every chart falls back to parsing ~60 MB
     of CSVs, slow), `vercel.json`, and `history/<League>/*.csv` with **one pair per month since collection began**
     (plus ended leagues' folders). A missing earlier month means the carry-forward failed; the
     run log lists "Publishing history files". There must be no `history/history/`.
   - `git show origin/precompute-data:prices.json | head -c 200` - check `league` and `fetchedAt` (< 36h old,
     or the app ignores it).
2. **Recent runs.** `gh run list --workflow precompute-predictions.yml -L 5`; `gh run view <id> --log-failed`.
3. **Predictions.** `predictions.json` items may carry an `e` array marking filled horizons (1 =
   interpolated, 2 = held); the job logs "Filled N horizon gaps across M items". Every item with any
   prediction should have all 30 horizons. See `lib/horizon-fill.ts`.
4. **History rows.** `git show origin/precompute-data:history/<League>/<League>.items.<YYYY-MM>.csv | cut -d';' -f2,10 | sort | uniq -c`
   - one block per day; today's date present after the run. `High` = the job's own reading, `Medium` =
     rebuilt from poe.ninja's sparkline for a day the job missed (`lib/spark-backfill.ts`).
   - A missed run is repaired by the next one if it's within 6 days: look for `::notice::` lines
     ("was missing - rebuilt ...") in the run log. Older holes show as `::warning::` and can't be
     recovered; the league's poe.ninja export fills them once it ends.
5. **Trigger a run.** `gh workflow run precompute-predictions.yml` (or GitHub -> Actions -> Run workflow).
   Needed after: first deploy of new snapshot code, a fix to the scripts, or a missed daily run.
   Pushing to master alone won't trigger it unless a watched algorithm file changed.
6. **Stale-day symptoms.** The app accepts a file up to 2 league days old (shifted to today,
   `alignPrecomputedToDay`). Older than that, or from the wrong league, and every page degrades: the
   predicted line has only today + target (hover shows 2 values), `/api/flip-suggestion-curve`
   returns `[]`, `/api/flip-suggestions/precomputed` returns `null`, and tables/charts only update on
   slider release. Compare `currentDay` in the published file with `currentLeagueDay()`.
   Scheduled runs start hours after the 00:10 UTC cron; that alone is expected, not a failure.
7. **Prices on the page are live, not the file's** (since 2026-12-14): `lib/precomputed-predictions.ts`
   swaps in poe.ninja's current price (`lib/live-prices.ts`) and keeps the file's ratios. A "wrong
   price" is then poe.ninja's (or a >6 s poe.ninja stall, which falls back to the file's price), not
   a stale file. The response's `pricesAt` says which: set = live. Forecast quality from live vs job
   prices: `npx tsx scripts/score-forecast-checks.ts` (README "Forecast checks").
8. **App picks it up** within ~30 min (`prices.json` cache) / ~2 min (history and predictions). If the
   page still looks stale after that, suspect raw.githubusercontent.com's CDN cache (up to ~5 min), and
   Vercel's CDN copy of `/api/flip-suggestions/precomputed` (`s-maxage=120`,
   `stale-while-revalidate=600`: up to ~12 min). `curl -sI` that endpoint (with the login cookie) and
   read `x-vercel-cache` (HIT/MISS/STALE).

Report what you verified and what you could only infer.
