---
name: new-league
description: Use when a new Path of Exile (1 or 2) challenge league launches or the current one ends - the checklist of what to update, regenerate, retrain and rerun in this app.
---

# New league checklist

The full, dated course of action for the owner is `docs/new-league.md`; read it first and keep it in
sync with this. In short, in order:

1. **Old league ends (about T−4 days).** Once poe.ninja exports it (`/poe1/api/data/dumps`), run the
   "Retrain model" workflow with it in `add_league` (whether to train on it is the owner's call; see
   `lib/training-leagues.ts`). It edits the list, downloads history, rebuilds `db/history.duckdb`,
   trains on CPU, checks parity and the Mirage backtest, and opens a PR (`auto/retrain-model`).
   Review: every source "poe.ninja export", no late-start warning, no "worse than the previous
   model" line. Merge - preferably after the league swap - then Deploy to production. The merge
   itself reruns precompute (it watches `db/history.duckdb`), and the live growth ratios don't exclude
   `CURRENT_LEAGUE`, so a merge before the swap makes the app forecast the ended league from its own
   future (no deploy needed for that to happen). Manual equivalent: `ml/README.md` section 12 (run the export as 4 `SHARD`s in
   parallel locally). Keep the old `predictor.json`: replaying the ended league with it
   (`ml:backtest ... --league <League>`) scores how the live model did; never score the new model
   on that league (it trained on it).
2. **New league launches (T, ~20:00 UTC).** The league swap PR opens at 00:05 UTC: `CURRENT_LEAGUE`
   plus the start date from GGG's leagues API (the detection day if GGG doesn't list it, one day
   late). Check the date, merge (precompute reruns by itself), Deploy to production.
3. **New items and categories.** "Check for new items" checks `CURRENT_LEAGUE`, so it only sees the
   new league after the swap is merged; run it by hand then instead of waiting for 01:20 UTC. Its
   report lists the manual follow-ups: gold costs (`lib/faustus-gold.ts`) and category filter
   placement (`lib/category-reliability.ts`). RePoE can lag a patch by a few days; rerun it once
   RePoE updates. Dust values aren't part of that check: once poedb has the new league's uniques,
   run `npx tsx scripts/generate-disenchant-values.ts --write` (Dust Value page) and commit it.
4. **Categories that moved** between the currency and item endpoints need a look beyond what the check
   does (see the `poe-item-categories` skill): history lookups by exact category can miss.
5. **First days:** the league day reads 0-1, and `history/<League>/` appears on the `precompute-data` branch
   after the first daily run (see the `precompute-check` skill).
   **PoE 2 launch day:** test against the real new league, not Standard or a past league: both are
   mature and hide what breaks on day 1. Check every filter and price tab for an empty table (few items
   are worth a Divine, every exchange flip is Low liquidity), and search an unpriced unique
   (poe.ninja listed 2 uniques in the first 9 hours of Conquerors of Wraeclast). Rerun
   `npx tsx scripts/generate-poe2-items.ts --write` for new items.
6. **Tidy up:** knowledge skills in `poe-knowledge/` (league list, new mechanics), the README, and
   optionally `ml/README.md` results.
7. **Past league simulator** (`/past-league-simulator`): to offer the ended league, add it to
   `SIMULATED_LEAGUES` (`lib/mirage-league.ts`, with its last day in the DB) and copy a model trained
   without it to `lib/models/holdout/<League>.json` (`ml/cache/tsrows/model_holdout_<League>.json`,
   written when it's a holdout of the export), then import it in `lib/simulator-models.ts`. Each
   retrain also refreshes the existing holdout models - copy them again, or the page keeps scoring
   with the previous run's. The retrain's backtest still replays Mirage.

8. **Path of Exile 2** (Flip Predictions' PoE 2 switch): the league lives in `lib/poe2-league.ts`.
   "Check for a new league" also runs `scripts/sync-poe2-league.ts` and opens `auto/poe2-league-swap`.
   It swaps only when poe.ninja's PoE2 economy lists the league AND GGG's exchange history has a
   market in it. The start date is the first exchange hour (`lib/poe2-exchange-history.ts`), the same
   rule as the past leagues' day numbering. GGG's leagues API needs a login for PoE2, so it isn't
   used. Between leagues poe.ninja lists only Standard and Hardcore, which counts as no change.
   When a PoE2 league ends, also retrain PoE2's own model (`lib/models/predictor-poe2.json`,
   `ml/README.md` section 14 - not covered by the Retrain model workflow) and copy its holdouts to
   `lib/models/holdout/poe2/` (imported in `lib/simulator-models.ts`).
   - Merge the PR, check `poe2/prices.json` names the new league, then Deploy to production.
   - Manual override: the workflow's `poe2_league` / `poe2_start` inputs, or
     `npm run league:sync-poe2 -- --league "Name" --start YYYY-MM-DD`.
   - Launch day: don't wait for the scheduled check (GitHub starts it 10-14 h late). Once poe.ninja's
     PoE2 leagues list shows the league, dispatch with `poe2_league` (its exact id) and `poe2_start`
     (filling the date skips the exchange-market check, whose data lags ~2 h). Merge, deploy, then
     dispatch "Track sold listings". Also compare poe.ninja's PoE2 categories with
     `POE2_EXCHANGE_TYPES` / `POE2_UNIQUE_TYPES` / `POE2_VARIANT_TYPES` (stash lines priced per
     rarity); nothing checks them automatically. A new type also needs its page slug in
     `POE2_CATEGORY_SLUGS` (`lib/ninja-link.ts`) and a place in `lib/category-reliability.ts`.
     Then rerun `scripts/generate-faustus-mapping.ts --poe2 --write` for new exchange items; it keeps
     only ids traded that hour, so add back any quiet items it drops.
   - The ended league's full history is a local step (the data folder is outside the repo). Run
     `npm run poe2:history`, then add the league to `SIMULATED_LEAGUES_BY_GAME.poe2` with the last
     day it prints, and commit `db/history-poe2.duckdb`.
   - Best trading hours (`/trading-hours`) starts again with a new league: the daily job's 14-day store keeps
     one league only, and the page shows "Collecting" until 7 days are in.
   - poe2scout's raw files are cached; the download refetches any league that was still trading at
     the last download. poe2scout can keep a league marked "current" after it ends, so league end
     dates come from the exchange instead.

Nothing reaches the live site until Deploy to production runs: `vercel.json` disables auto-deploy.
