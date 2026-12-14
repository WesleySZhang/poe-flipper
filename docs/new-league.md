# New league: course of action

What to do, in order, when a challenge league ends and the next one starts. Most of it is automated;
your part is starting one workflow, reviewing three pull requests and deploying.

**T** below is the new league's launch: usually a Friday at 20:00 UTC (from GGG's leagues API).

## Timeline

| When | What happens | Automatic? | Your action |
| --- | --- | --- | --- |
| About **T−4 days** | The old league ends. poe.ninja stops updating it; the site keeps showing its last prices. | – | None |
| About **T−3 days** | poe.ninja publishes the old league's export (Mirage's was up a day after it ended). | – | [1. Retrain](#1-retrain-on-the-league-that-ended) |
| **T** | The new league launches. | – | None yet |
| **T + ~4 h** (00:05 UTC) | The league swap PR opens. | Yes | [2. Merge the swap](#2-merge-the-league-swap) |
| After the swap is merged | The new items PR opens at the next 01:20 UTC run, if the league added items or categories. | Yes | [3. New items](#3-new-items-and-categories) |
| **First week** | Daily prices collect; predictions settle. | Yes | [4. Check the first days](#4-check-the-first-days) |
| Any time after | Docs and knowledge. | – | [5. Tidy up](#5-tidy-up) |

The two gaps before launch are from the last two leagues' dates (Keepers ended 2026-03-02, Mirage
started 2026-03-06; Mirage ended 2026-07-20, Allflame started 2026-07-24). Check the dates for the
league at hand: `https://poe.ninja/poe1/api/data/dumps` lists exports, and GGG's
`https://api.pathofexile.com/leagues?type=main&realm=pc` has each league's `startAt` and `endAt`.

## 1. Retrain on the league that ended

Best done before launch, so the model is ready for day 0, when it's most accurate. After launch
works too.

1. **Decide whether to train on it.** Short event leagues and leagues with broken data have been
   left out before (see `lib/training-leagues.ts`). The training set is usually the last five or
   so leagues. Dropping the oldest when adding one is your call.
2. **Wait for poe.ninja's export.** Without it, the data would come from the app's own daily
   snapshots, which miss the days before collection started (Allflame's only began on league day 60).
   The workflow refuses the league that's still `CURRENT_LEAGUE` until the export exists.
3. **Run it:** GitHub → Actions → **Retrain model** → Run workflow, with the league in
   `add_league` (and optionally one in `drop_league`). It takes 1–3 hours.
4. **Review the PR** ("Retrain model: add ..."):
   - every league's source says "poe.ninja export";
   - no warning that a league's prices start late;
   - no "worse than the previous model" line. If there is one, look at the full validation report
     before deciding. More leagues isn't automatically better.
5. **Merge after the league swap (step 2) if you can, then run Deploy to production.** Merging is
   what matters, not deploying: the merge reruns the daily precompute job (it watches
   `db/history.duckdb` and the model), and the live site reads its output without a deploy. Until
   `CURRENT_LEAGUE` changes, the growth ratios read every league in `db/history.duckdb`, the ended
   league included, so the app would forecast that league from its own future prices. Harmless once
   it has ended, but its last forecasts become meaningless.
   The ended league now also shows on item charts as a past league.
6. **Optional: score how it went.** Replay the ended league with the model that served it (the
   `predictor.json` from before the retrain): `npm run ml:backtest -- <old predictor.json>
   0,3,7,14,21,30,40,50,60,75,90,100 --league <League>`. Allflame's result is in `ml/README.md`
   section 9.

## 2. Merge the league swap

The PR ("New challenge league detected: ...") changes `CURRENT_LEAGUE` and adds the league's start
date in `lib/league-recency.ts`.

1. Check it's a real launch, and that the start date matches the launch day. The date comes from
   GGG's leagues API; if GGG didn't list the league yet, it's the detection day, one day late.
   League days count from this date.
2. Merge. The daily job reruns by itself and starts collecting the new league's prices.
3. Run **Deploy to production**. Until you do, the site still prices against the old league.
4. Optional: run **Check for new items** now instead of waiting for its nightly run (step 3).

If the PR doesn't appear, run **Check for a new league** by hand. If it still doesn't find the
league, poe.ninja isn't listing it yet.

## 3. New items and categories

The daily **Check for new items** job checks `CURRENT_LEAGUE`, so it sees the new league once the
swap is merged. It opens a PR when the league adds poe.ninja categories, Currency Exchange names or
divination cards. Merge it, then deploy. Its report lists what it can't do:

- **Gold costs** for new exchange items (`lib/faustus-gold.ts`).
- **Category filter placement** for new categories (`lib/category-reliability.ts`). Until then they
  sit in "Etc.", hidden by default.

RePoE (the game-data source for cards and exchange names) can lag a patch by a few days. Run the
workflow again by hand once it catches up.

Categories that moved between poe.ninja's currency and item endpoints need a human look: history
lookups by exact category can miss them (see the `poe-item-categories` skill).

## 4. Check the first days

- **Day 0–1:** Flip Predictions loads for the new league and the league day reads 0 or 1. Early
  prices are volatile and poe.ninja lists few items at first; that's expected. Items the league
  added get prices and links but no forecast until a league containing them is trained on.
- **Day 2:** the `precompute-data` branch has `history/<New league>/` files, and the item page chart shows a
  current-league line.
- **Currency Exchange Flip:** its name map fills in by itself as markets open (the daily check adds
  names).

## 5. Tidy up

- `poe-knowledge/` skills: the league list and any new mechanics (`poe-league-lifecycle`,
  `poe-economy-basics`).
- `ml/README.md` results, if you want them to reflect the retrained model.
- Optional: offer the ended league in the Past league simulator (`/past-league-simulator`; Allflame
  and Mirage today). It needs the league in `SIMULATED_LEAGUES` (`lib/mirage-league.ts`) and a model
  trained without it in `lib/models/holdout/` - the `new-league` skill has the steps. The retrain's
  Mirage backtest is separate and unchanged.
- Optional: the `precompute-data` branch keeps ended leagues' daily files (about 50 MB a month). Once a league
  is in the training set they're only a fallback and can be deleted.

## Path of Exile 2

Flip Predictions' **PoE 2** switch has its own league, in `lib/poe2-league.ts`. The **Check for a
new league** workflow checks it too (job `check-poe2-league`, `scripts/sync-poe2-league.ts`) and
opens its own pull request, `auto/poe2-league-swap`.

- **Detection** needs poe.ninja's PoE2 economy to list the league *and* GGG's exchange history to
  have a market in it. The start date is the league's first exchange hour, the same rule that
  numbers the past leagues' days. Between leagues poe.ninja lists only Standard and Hardcore; that's
  "no change", and the switch keeps showing the ended league until the new one is found.
- **When it launches:** review the PR (name, date, any base-currency warning), merge (the daily job
  reruns by itself), check `poe2/prices.json` on `precompute-data` names the new league, then run
  **Deploy to production**.
- **Too slow or wrong?** Run the workflow by hand with `poe2_league` (and `poe2_start`, YYYY-MM-DD)
  filled in, or locally `npm run league:sync-poe2 -- --league "Name" --start YYYY-MM-DD`.
- **Launch day, the fast way:** GitHub starts the scheduled check 10-14 hours late. Instead, once
  `https://poe.ninja/poe2/api/economy/leagues` lists the league, copy its exact `id` and run
  **Check for a new league** with `poe2_league` = that id and `poe2_start` = the launch date. With
  `poe2_start` filled in it skips the exchange-market check (GGG's data lags ~2 h), so it works
  straight away. Merge the PR, then Deploy to production, then run **Track sold listings** by hand
  (otherwise the PoE 2 sold page waits for the next scheduled run).
- **New poe.ninja categories:** compare poe.ninja's PoE 2 economy sidebar with
  `POE2_EXCHANGE_TYPES` / `POE2_UNIQUE_TYPES` / `POE2_VARIANT_TYPES` (`lib/poe2-ninja.ts`); nothing
  checks this for you. A new type also needs its page slug in `POE2_CATEGORY_SLUGS`
  (`lib/ninja-link.ts`) and a place in `lib/category-reliability.ts`. New exchange items need
  `scripts/generate-faustus-mapping.ts --poe2 --write` for Currency Exchange Flip.
- **The first days' predictions:** on days 0-1 the model only matches the plain past-league average
  (`ml/README.md` section 14). From day 3 on it beats that average. Trust the ranking more than the
  % sizes: past leagues' day-0 30-day moves ranged from x0.8 to x13.
- **Best trading hours** starts empty with the new league: the daily job collects its hourly trades
  and the page fills in after 7 days. Nothing to do.
- **The ended league's history** (on your machine; the PoE2 data folder isn't in the repo):
  `npm run poe2:history` downloads it again in full from poe2scout and rebuilds
  `db/history-poe2.duckdb`. A league still trading at the last download is fetched again; a
  finished one is reused. Add the ended league to `SIMULATED_LEAGUES_BY_GAME.poe2`
  (`lib/mirage-league.ts`) with its last day (`npm run poe2:history` prints it), then commit.
- **Retrain PoE2's model** (`lib/models/predictor-poe2.json`) on every finished PoE2 league,
  including the one that just ended: the commands are in `ml/README.md` section 14 (the Retrain
  model workflow is PoE 1 only). Copy the new holdout models to `lib/models/holdout/poe2/` and import
  a new league's in `lib/simulator-models.ts`. Forbidden Rites and Runes of Aldur were trained on
  2026-12-08.

Forbidden Rites and Runes of Aldur ended on 2026-12-07 at 22:00 UTC, four days before PoE2 1.0, and
their full history was ingested on 2026-12-08. The 1.0 launch only needs the swap PR.

## If something goes wrong

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| No swap PR a day after launch | poe.ninja not listing the league yet, or the job failed | Run **Check for a new league**; check its log |
| League days off by one | Start date was the detection day | Fix the date in `lib/league-recency.ts`, merge, deploy |
| Retrain refuses the league | Still `CURRENT_LEAGUE` and not exported yet | Wait for poe.ninja's export |
| Retrain job fails at the parity check | The TypeScript model doesn't match Python | Nothing ships; see the job's logs artifact |
| Site still shows the old league | Not deployed | Run **Deploy to production** |
| No PoE2 swap PR after a PoE2 launch | poe.ninja not listing it, or no exchange market yet | Run **Check for a new league** with `poe2_league` filled in |
