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
6. **Tidy up:** knowledge skills in `poe-knowledge/` (league list, new mechanics), the README, and
   optionally `ml/README.md` results.
7. **Past league simulator** (`/past-league-simulator`): to offer the ended league, add it to
   `SIMULATED_LEAGUES` (`lib/mirage-league.ts`, with its last day in the DB) and copy a model trained
   without it to `lib/models/holdout/<League>.json` (`ml/cache/tsrows/model_holdout_<League>.json`,
   written when it's a holdout of the export), then import it in `lib/simulator-models.ts`. Each
   retrain also refreshes the existing holdout models - copy them again, or the page keeps scoring
   with the previous run's. The retrain's backtest still replays Mirage.

8. **Path of Exile 2** (Flip Predictions' PoE 2 switch) has no swap check yet. When a PoE2 league
   starts: set `GAMES.poe2.currentLeague` and `leagueStartDate` in `lib/games.ts` (the start date is
   the league's first exchange hour - `scripts/download-poe2-history.ts` finds it; GGG's leagues API
   needs a login for PoE2), rerun that download (the ended league's history) and
   `npm run db:ingest-poe2`, commit `db/history-poe2.duckdb`, merge, Deploy to production. The daily
   job then writes `poe2/predictions.json` for the new league. Until then PoE2 prices the old league.

Nothing reaches the live site until Deploy to production runs: `vercel.json` disables auto-deploy.
