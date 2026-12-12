import { confidenceScore } from "./confidence";
import { getDb } from "./db";
import type { Game } from "./games";
import { allLeagueRecencyWeights } from "./league-recency";

export interface GrowthRatioRow {
  name: string;
  variant?: string;
  avgRatio: number;
  leagueCount: number;
  /**
   * The same growth ratio measured in divines instead of chaos - i.e. with chaos debasement
   * divided out, so it reflects the item's real change in value rather than the economy inflating
   * around it. Undefined when too few leagues had a Divine Orb rate on both matched days.
   */
  avgRatioDivine?: number;
  leagueCountDivine: number;
  /** How much to trust this prediction, 0-100 - see lib/confidence.ts. Distinct from how big the
   *  predicted gain is: a steady repeat performer and a one-league fluke can share an avgRatio. */
  confidence: number;
  /** Same, measured on the divine-denominated ratios. Undefined on the same thin-data rule that
   *  drops avgRatioDivine. */
  confidenceDivine?: number;
  /** Share of past leagues where this gained, 0-1 - kept alongside the score so the UI can say
   *  "4 of 5 leagues gained" rather than only showing a number. */
  upFraction: number;
  upFractionDivine?: number;
  // ---- inputs for lib/prediction-features.ts (the learned predictor). All derived from the same matched
  // per-league rows avgRatio already averages, so they cost nothing extra to scan.
  /** log of the league-weighted mean growth ratio BEFORE peer shrinkage. */
  rawLogRatio: number;
  /** Std-dev of the per-league log ratios (undefined with a single league) - how much leagues disagree. */
  ratioSpread?: number;
  /** Weighted mean log price (chaos) the matched leagues had on the "now" day - what this item "usually"
   *  costs at this point of a league, to compare today's live price against. */
  refLevelLog: number;
  /** The divine-denominated counterparts of the three fields above. */
  rawLogRatioDivine?: number;
  ratioSpreadDivine?: number;
  refLevelLogDivine?: number;
  /** Peer group this row is shrunk toward (poe.ninja type bucket for items, "currency" for all currency). */
  peerCategory: string;
}

export interface GrowthRatioScenario {
  /** Day-of-league (0 = launch day) treated as "now". */
  currentDay: number;
  /** How many days after currentDay to project to. */
  durationDays: number;
}

// A historical league's day must land within this many days of the target day to count as a match -
// otherwise a league that ended early (or started late) would silently extrapolate a misleading price.
export const DEFAULT_TOLERANCE_DAYS = 3;
// Every "nearest day" lookup below orders by distance THEN by day_offset. Without that second key, a league
// that has no price on the exact day but has prices equally far either side (day-1 and day+1) was resolved
// by whichever row DuckDB's parallel scan happened to emit first - the same query returned different ratios
// (up to ~17% apart for a few items) on consecutive runs. Ties now deterministically take the earlier day.
// Likewise MAX(type) instead of ANY_VALUE(type) when picking an item's peer bucket.
// The ingested history now only covers a handful of the most recent leagues (see
// lib/training-leagues.ts), and the currently-active/backtested league is
// always excluded on top of that, leaving at most a few training leagues - so 5 (tuned back when
// ~20 leagues were ingested) is often unreachable. 3 was already shown to perform about as well as
// 5 did in that earlier tuning pass.
// Exported so a caller that deliberately overrides this via GrowthRatioBatchOptions (currently only
// app/api/_routes/predict-item.ts, which lets the spot-checker surface thin-data items the normal
// tables hide) can still tell how thin a result actually is, e.g. to badge it as low-confidence.
export const MIN_LEAGUES_WITH_DATA = 3;
// Bulk-flipping cheap, high-liquidity currency (Orb of Alteration, Orb of Fusing, etc.) is a real,
// deliberate trading strategy, not noise - buy a stack at a low price, sell it later at a better
// one. This used to sit at 0.2c on the theory that anything cheaper gets too thin/glitchy to trust,
// but checked that empirically: these items are tagged "High" confidence by poe.ninja on
// essentially every single day across every league (Orb of Alteration and Orb of Fusing both never
// once drop below High in the ingested data) - the 0.2c line was catching genuinely well-supported
// bulk currency purely for being cheap, not for being unreliable. Confirmed by sweeping the floor
// from 0.2 down to 0.001: zero currencies produced an extreme (>5x or <0.2x) avgRatio at ANY floor
// tested, so the real protection against bad data is the confidence tag plus the sequential
// magnitude sanity check at ingest time (see ingest-history.ts), not this price cutoff. Still keep
// a small floor rather than 0, purely to guard the division itself against a literal 0 or
// near-zero "value_now" (which would blow the ratio up regardless of confidence).
const MIN_STARTING_VALUE_CURRENCY = 0.02;
// Items don't have the same bulk-flip dynamic - they're traded one at a time, not in stacks - so a
// random item worth a fraction of a chaos is usually just low-value junk. Below ~1c there, tiny
// absolute price noise (e.g. 0.1c -> 0.4c) produces enormous ratios that swamp genuine signal.
const MIN_STARTING_VALUE_ITEM = 1;

// A literal SQL VALUES table of every known league's recency weight, for joining onto matched
// rows below. Built from a hardcoded release-date table (see league-recency.ts) by default, not
// user input, so inlining is safe - `overrideWeights` is also never user-supplied (only the
// backtest passes one, to test alternate weighting schemes), same reasoning applies. A league in
// the historical data that isn't in this table just gets the default weight of 1 via COALESCE at
// the join site (see leagueRecencyWeight, or an override scheme deliberately testing a flat/uniform
// weighting - see backtest-mirage.ts).
function leagueWeightsValuesSql(overrideWeights?: Map<string, number>): string {
  const weights = overrideWeights
    ? Array.from(overrideWeights, ([league, weight]) => ({ league, weight }))
    : allLeagueRecencyWeights();
  return weights.map(({ league, weight }) => `('${league.replace(/'/g, "''")}', ${weight.toFixed(8)})`).join(", ");
}

// currency_history_dayed/item_history_dayed (one row per league/name[/variant]/day) and
// divine_rate_dayed (chaos-per-divine per league/day) are built once, permanently, at ingest time
// (see scripts/ingest-history.ts) rather than materialized here at query time - the raw
// per-listing history they're derived from is dropped after ingest, since nothing else needs it,
// which keeps the shipped database small enough to deploy (see README's deployment section).

// Each matched row carries the Divine Orb rate from its own day, so the divine-denominated ratio
// is (future price in divines) / (now price in divines) - chaos inflation between the two days
// cancels out instead of being counted as growth.
const DIVINE_RATIO_SQL =
  "(f.value_future / NULLIF(f.rate_future, 0)) / NULLIF(n.value_now / NULLIF(n.rate_now, 0), 0)";

// Averaged the same way as the chaos ratio (recency-weighted, in log space), but only over the
// leagues that actually had a divine rate on both days - hence the FILTERs and separate count.
const DIVINE_AGGREGATE_SQL = `
      EXP(
        SUM(weight * LN(ratio_divine)) FILTER (WHERE ratio_divine > 0) /
        NULLIF(SUM(weight) FILTER (WHERE ratio_divine > 0), 0)
      ) AS avg_ratio_divine,
      COUNT(*) FILTER (WHERE ratio_divine > 0) AS league_count_divine,
      SUM(weight * CASE WHEN ratio_divine > 1 THEN 1 ELSE 0 END) FILTER (WHERE ratio_divine > 0) /
        NULLIF(SUM(weight) FILTER (WHERE ratio_divine > 0), 0) AS up_fraction_divine,
      STDDEV_SAMP(LN(ratio_divine)) FILTER (WHERE ratio_divine > 0) AS ratio_spread_divine`;

// The two inputs (beyond league_count, already selected) behind the confidence score - see
// lib/confidence.ts for how they combine and why these two. Both are aggregates over the same
// per-league rows avg_ratio is already averaging, so they cost nothing extra to scan:
//   up_fraction  - weighted share of leagues where this actually gained. Backtested against the
//                  Mirage holdout, "every league gained" preceded a real gain 72.8% of the time vs
//                  37.9% for "most leagues fell", making it the single strongest signal available.
//   ratio_spread - how much the leagues disagreed on magnitude (stddev of the log ratios). Tight
//                  spread halved prediction error (MAE 0.52 vs 1.09) in the same test.
// Weighted to match how avg_ratio itself is weighted, so both follow along if league weighting ever
// changes again (it's flat today - see league-recency.ts).
const CONFIDENCE_AGGREGATE_SQL = `
      SUM(weight * CASE WHEN ratio > 1 THEN 1 ELSE 0 END) / NULLIF(SUM(weight), 0) AS up_fraction,
      STDDEV_SAMP(LN(ratio)) AS ratio_spread`;

// What the matched leagues' prices were on the "now" day, averaged in log space with the same weights - the
// reference level the learned predictor compares today's live price against (mean reversion signal).
const LEVEL_AGGREGATE_SQL = `
      SUM(weight * LN(value_now)) / NULLIF(SUM(weight), 0) AS ref_level_log,
      SUM(weight * LN(value_now / NULLIF(rate_now, 0))) FILTER (WHERE ratio_divine > 0) /
        NULLIF(SUM(weight) FILTER (WHERE ratio_divine > 0), 0) AS ref_level_log_divine`;

/** "AND d.league NOT IN (...)": leagues are internal constants (never user input), so inlining is safe. */
function excludeLeaguesClause(options: { excludeLeague?: string; excludeLeagues?: string[] }): string {
  const leagues = [...(options.excludeLeagues ?? []), ...(options.excludeLeague ? [options.excludeLeague] : [])];
  if (leagues.length === 0) return "";
  return `AND d.league NOT IN (${leagues.map((l) => `'${l.replace(/'/g, "''")}'`).join(", ")})`;
}

function finiteOrUndefined(value: unknown): number | undefined {
  const parsed = Number(value);
  return value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : undefined;
}

/** One result row -> GrowthRatioRow, shared by all four queries below. */
function growthRowFrom(
  row: Record<string, unknown>,
  identity: { name: string; variant?: string; peerCategory: string }
): GrowthRatioRow {
  const avgRatio = Number(row.avg_ratio);
  const avgRatioDivine = divineRatioFrom(row);
  return {
    ...identity,
    avgRatio,
    leagueCount: Number(row.league_count),
    avgRatioDivine,
    leagueCountDivine: Number(row.league_count_divine ?? 0),
    confidence: confidenceFrom(row),
    confidenceDivine: confidenceDivineFrom(row),
    upFraction: Number(row.up_fraction ?? 0),
    upFractionDivine: upFractionDivineFrom(row),
    rawLogRatio: Math.log(avgRatio),
    ratioSpread: finiteOrUndefined(row.ratio_spread),
    refLevelLog: Number(row.ref_level_log),
    rawLogRatioDivine: avgRatioDivine !== undefined ? Math.log(avgRatioDivine) : undefined,
    ratioSpreadDivine: avgRatioDivine !== undefined ? finiteOrUndefined(row.ratio_spread_divine) : undefined,
    refLevelLogDivine: avgRatioDivine !== undefined ? finiteOrUndefined(row.ref_level_log_divine) : undefined,
  };
}

// Blends each item's own noisy few-league average toward its peer group's average (poe.ninja type
// bucket for items, all currency pooled as one group - currency_history_dayed has no type column
// of its own). A single item's training sample (currently up to 5 leagues, often fewer) is thin
// enough that its own estimation noise dominates; borrowing strength from a broader peer group
// trades a little bias for a lot less variance. Validated in scripts/discover-peer-shrinkage.ts
// (Mirage holdout: MAE -8%, directional accuracy +3pp, Pearson flat) and reconfirmed in
// scripts/discover-training-leagues.ts across all five leagues, including on recent-only holdouts.
// Exported so scripts/backtest-mirage.ts can sweep it the same way it sweeps league weighting and
// confidence weights - weight 0 reproduces the pre-shrinkage baseline exactly.
export const PEER_SHRINK_WEIGHT = 0.5;

/**
 * Weighted mean of `logRatio` values in log space (i.e. the log of what would be a weighted
 * geometric mean of the underlying ratios) - the same aggregation growth-ratios.ts's SQL already
 * does for a single item's own leagues, applied here across a peer group's items instead.
 */
function weightedLogMean(entries: Array<{ logRatio: number; weight: number }>): number | undefined {
  let sumWeight = 0;
  let sumWeightedLog = 0;
  for (const { logRatio, weight } of entries) {
    if (!(weight > 0) || !Number.isFinite(logRatio)) continue;
    sumWeight += weight;
    sumWeightedLog += weight * logRatio;
  }
  return sumWeight > 0 ? sumWeightedLog / sumWeight : undefined;
}

interface ShrinkableRow {
  avgRatio: number;
  leagueCount: number;
  avgRatioDivine?: number;
  leagueCountDivine: number;
}

/**
 * Blends each row's avgRatio/avgRatioDivine toward its peer group's weighted-log-mean ratio, at
 * `weight` (see PEER_SHRINK_WEIGHT) - weight 1 keeps the row's own value unchanged, 0 replaces it
 * entirely with the peer average. Peer weighting uses each row's own leagueCount/leagueCountDivine
 * as its contribution to the group average, which is mathematically identical to pooling every
 * underlying (league, item) pair directly PROVIDED league weighting is flat (weight 1 per league -
 * true of production today, see allLeagueRecencyWeights): a weighted mean of group members' means,
 * weighted by each member's own total weight, associates into the same value as one pooled mean
 * over every row. If league weighting is ever made non-flat again, this would need to weight by
 * each row's actual SUM(weight) instead of its plain leagueCount.
 *
 * Confidence/upFraction/leagueCount are left untouched - those describe how consistently the item
 * ITSELF has performed, which shrinkage doesn't change; only the point-estimate ratio is blended.
 */
function shrinkToPeers<T extends ShrinkableRow>(rows: T[], categoryOf: (row: T) => string, weight: number): T[] {
  if (weight >= 1) return rows;
  const byCategory = new Map<string, T[]>();
  for (const row of rows) {
    const category = categoryOf(row);
    const group = byCategory.get(category) ?? [];
    group.push(row);
    byCategory.set(category, group);
  }
  const categoryLogRatio = new Map<string, number | undefined>();
  const categoryLogRatioDivine = new Map<string, number | undefined>();
  for (const [category, group] of byCategory) {
    categoryLogRatio.set(
      category,
      weightedLogMean(group.map((r) => ({ logRatio: Math.log(r.avgRatio), weight: r.leagueCount })))
    );
    categoryLogRatioDivine.set(
      category,
      weightedLogMean(
        group
          .filter((r): r is T & { avgRatioDivine: number } => r.avgRatioDivine !== undefined)
          .map((r) => ({ logRatio: Math.log(r.avgRatioDivine), weight: r.leagueCountDivine }))
      )
    );
  }
  return rows.map((row) => {
    const category = categoryOf(row);
    const peerLog = categoryLogRatio.get(category);
    const avgRatio =
      peerLog === undefined ? row.avgRatio : Math.exp(weight * Math.log(row.avgRatio) + (1 - weight) * peerLog);
    let avgRatioDivine = row.avgRatioDivine;
    if (avgRatioDivine !== undefined) {
      const peerLogDivine = categoryLogRatioDivine.get(category);
      if (peerLogDivine !== undefined) {
        avgRatioDivine = Math.exp(weight * Math.log(avgRatioDivine) + (1 - weight) * peerLogDivine);
      }
    }
    return { ...row, avgRatio, avgRatioDivine };
  });
}

/** A divine ratio backed by fewer leagues than the chaos one is too thin to trust - drop it. */
function divineRatioFrom(row: Record<string, unknown>): number | undefined {
  if (Number(row.league_count_divine ?? 0) < MIN_LEAGUES_WITH_DATA) return undefined;
  const parsed = Number(row.avg_ratio_divine);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Chaos-side confidence for a result row - see lib/confidence.ts. */
function confidenceFrom(row: Record<string, unknown>): number {
  return confidenceScore({
    upFraction: Number(row.up_fraction ?? 0),
    // STDDEV_SAMP is NULL for a single league; treat "no spread measurable" as no disagreement,
    // since leagueCount already penalizes the thin sample separately.
    spread: Number(row.ratio_spread ?? 0),
    leagueCount: Number(row.league_count ?? 0),
  });
}

/** Divine-side confidence, gated on the same thin-data rule as the divine ratio itself. */
function confidenceDivineFrom(row: Record<string, unknown>): number | undefined {
  const leagueCountDivine = Number(row.league_count_divine ?? 0);
  if (leagueCountDivine < MIN_LEAGUES_WITH_DATA) return undefined;
  return confidenceScore({
    upFraction: Number(row.up_fraction_divine ?? 0),
    spread: Number(row.ratio_spread_divine ?? 0),
    leagueCount: leagueCountDivine,
  });
}

/** The divine-side gained-share, gated the same way - powers the "N of M leagues gained" hover. */
function upFractionDivineFrom(row: Record<string, unknown>): number | undefined {
  if (Number(row.league_count_divine ?? 0) < MIN_LEAGUES_WITH_DATA) return undefined;
  const parsed = Number(row.up_fraction_divine);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export interface GrowthRatioOptions extends GrowthRatioScenario {
  /** Exclude this league from the training data (e.g. the player's own active league, or a backtest holdout). */
  excludeLeague?: string;
  /** Exclude several leagues at once (a training row's own league AND the holdout - see ml/README.md's nested exclusion). */
  excludeLeagues?: string[];
  toleranceDays?: number;
  /** Override PEER_SHRINK_WEIGHT - e.g. the backtest sweeping it, or 0 to disable shrinkage entirely. */
  shrinkWeight?: number;
  /** Which game's history to read (lib/games.ts); PoE1 by default. */
  game?: Game;
}

/** Historical growth ratio (price at currentDay+duration / price at currentDay) for currencies, averaged across leagues. */
export async function getCurrencyGrowthRatios(options: GrowthRatioOptions): Promise<GrowthRatioRow[]> {
  const {
    currentDay,
    durationDays,
    toleranceDays = DEFAULT_TOLERANCE_DAYS,
    shrinkWeight = PEER_SHRINK_WEIGHT,
  } = options;
  const targetDay = currentDay + durationDays;
  const db = await getDb(options.game);
  const excludeClause = excludeLeaguesClause(options);
  const reader = await db.runAndReadAll(
    `
    WITH league_weights (league, weight) AS (
      VALUES ${leagueWeightsValuesSql()}
    ),
    nearest_now AS (
      SELECT d.league, d.name, d.value AS value_now, dr.chaos_per_divine AS rate_now, d.day_offset,
             ROW_NUMBER() OVER (PARTITION BY d.league, d.name ORDER BY ABS(d.day_offset - $currentDay), d.day_offset) AS rn
      FROM currency_history_dayed d
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE d.day_offset BETWEEN $currentDay - $tolerance AND $currentDay + $tolerance ${excludeClause}
    ),
    nearest_future AS (
      SELECT d.league, d.name, d.value AS value_future, dr.chaos_per_divine AS rate_future, d.day_offset,
             ROW_NUMBER() OVER (PARTITION BY d.league, d.name ORDER BY ABS(d.day_offset - $targetDay), d.day_offset) AS rn
      FROM currency_history_dayed d
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE d.day_offset BETWEEN $targetDay - $tolerance AND $targetDay + $tolerance ${excludeClause}
    ),
    matched AS (
      SELECT n.name, n.value_now AS value_now, n.rate_now AS rate_now, f.value_future / NULLIF(n.value_now, 0) AS ratio,
             ${DIVINE_RATIO_SQL} AS ratio_divine,
             COALESCE(lw.weight, 1) AS weight
      FROM nearest_now n
      JOIN nearest_future f ON n.league = f.league AND n.name = f.name
      LEFT JOIN league_weights lw ON lw.league = n.league
      WHERE n.rn = 1 AND f.rn = 1
        AND n.value_now >= ${MIN_STARTING_VALUE_CURRENCY}
        AND f.value_future > 0
    )
    -- Ratios are multiplicative (a 10x league and a 0.1x league should cancel out), so average
    -- in log space - a plain average would also let one outlier league dominate. Weighted by
    -- league recency on top of that, so a recent league's ratio counts far more than an old one's.
    SELECT name, EXP(SUM(weight * LN(ratio)) / SUM(weight)) AS avg_ratio, COUNT(*) AS league_count,
${DIVINE_AGGREGATE_SQL},${CONFIDENCE_AGGREGATE_SQL},${LEVEL_AGGREGATE_SQL}
    FROM matched
    GROUP BY name
    HAVING COUNT(*) >= ${MIN_LEAGUES_WITH_DATA}
    `,
    {
      currentDay,
      targetDay,
      tolerance: toleranceDays,
    }
  );
  const rows = reader.getRowObjects().map((row) => growthRowFrom(row, { name: String(row.name), peerCategory: "currency" }));
  // Currency has no type/category column of its own (see currency_history_dayed's schema) - all
  // currency is pooled as a single peer group, validated the same way in discover-peer-shrinkage.ts.
  return shrinkToPeers(rows, () => "currency", shrinkWeight);
}

/** Same as getCurrencyGrowthRatios but for items/uniques/gems, keyed by (name, variant). */
export async function getItemGrowthRatios(options: GrowthRatioOptions): Promise<GrowthRatioRow[]> {
  const {
    currentDay,
    durationDays,
    toleranceDays = DEFAULT_TOLERANCE_DAYS,
    shrinkWeight = PEER_SHRINK_WEIGHT,
  } = options;
  const targetDay = currentDay + durationDays;
  const db = await getDb(options.game);
  const excludeClause = excludeLeaguesClause(options);
  const reader = await db.runAndReadAll(
    `
    WITH league_weights (league, weight) AS (
      VALUES ${leagueWeightsValuesSql()}
    ),
    nearest_now AS (
      SELECT d.league, d.name, d.variant, d.type, d.value AS value_now, dr.chaos_per_divine AS rate_now, d.day_offset,
             ROW_NUMBER() OVER (
               PARTITION BY d.league, d.name, d.variant ORDER BY ABS(d.day_offset - $currentDay), d.day_offset
             ) AS rn
      FROM item_history_dayed d
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE d.day_offset BETWEEN $currentDay - $tolerance AND $currentDay + $tolerance ${excludeClause}
    ),
    nearest_future AS (
      SELECT d.league, d.name, d.variant, d.value AS value_future, dr.chaos_per_divine AS rate_future, d.day_offset,
             ROW_NUMBER() OVER (
               PARTITION BY d.league, d.name, d.variant ORDER BY ABS(d.day_offset - $targetDay), d.day_offset
             ) AS rn
      FROM item_history_dayed d
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE d.day_offset BETWEEN $targetDay - $tolerance AND $targetDay + $tolerance ${excludeClause}
    ),
    matched AS (
      SELECT n.name, n.variant, n.type, n.value_now AS value_now, n.rate_now AS rate_now, f.value_future / NULLIF(n.value_now, 0) AS ratio,
             ${DIVINE_RATIO_SQL} AS ratio_divine,
             COALESCE(lw.weight, 1) AS weight
      FROM nearest_now n
      JOIN nearest_future f
        ON n.league = f.league AND n.name = f.name AND n.variant IS NOT DISTINCT FROM f.variant
      LEFT JOIN league_weights lw ON lw.league = n.league
      WHERE n.rn = 1 AND f.rn = 1
        AND n.value_now >= ${MIN_STARTING_VALUE_ITEM}
        AND f.value_future > 0
    )
    -- Ratios are multiplicative (a 10x league and a 0.1x league should cancel out), so average
    -- in log space - a plain average would also let one outlier league dominate. Weighted by
    -- league recency on top of that, so a recent league's ratio counts far more than an old one's.
    -- MAX(type) is only for peer-group shrinkage below (see shrinkToPeers) - poe.ninja's type
    -- bucket is expected stable per name/variant, so any single occurrence represents it fine.
    SELECT name, variant, MAX(type) AS peer_category,
           EXP(SUM(weight * LN(ratio)) / SUM(weight)) AS avg_ratio, COUNT(*) AS league_count,
${DIVINE_AGGREGATE_SQL},${CONFIDENCE_AGGREGATE_SQL},${LEVEL_AGGREGATE_SQL}
    FROM matched
    GROUP BY name, variant
    HAVING COUNT(*) >= ${MIN_LEAGUES_WITH_DATA}
    `,
    {
      currentDay,
      targetDay,
      tolerance: toleranceDays,
    }
  );
  const rows = reader.getRowObjects().map((row) =>
    growthRowFrom(row, {
      name: String(row.name),
      variant: row.variant ? String(row.variant) : undefined,
      peerCategory: row.peer_category ? String(row.peer_category) : "Unknown",
    })
  );
  return shrinkToPeers(rows, (r) => r.peerCategory, shrinkWeight);
}

// Scenario (current_day, target_day) pairs are internal, numeric, and never user-supplied, so
// inlining them as SQL literals alongside league_weights is safe - no injection surface.
function scenarioValuesSql(scenarios: GrowthRatioScenario[]): string {
  return scenarios.map((s, i) => `(${i}, ${s.currentDay}, ${s.currentDay + s.durationDays})`).join(", ");
}

export interface GrowthRatioBatchOptions {
  /** Exclude this league from the training data (e.g. the player's own active league, or a backtest holdout). */
  excludeLeague?: string;
  /** Exclude several leagues at once (a training row's own league AND the holdout - see ml/README.md's nested exclusion). */
  excludeLeagues?: string[];
  toleranceDays?: number;
  /** Override the default recency-based league weights (see league-recency.ts) - used by the
   *  backtest to test alternate weighting schemes without touching production behavior. A league
   *  missing from this map gets the default weight of 1 via COALESCE at the join site, same as an
   *  unrecognized league normally would - so to deliberately zero a league out, include it
   *  explicitly at weight 0 rather than omitting it. */
  leagueWeights?: Map<string, number>;
  /** Override MIN_LEAGUES_WITH_DATA - e.g. to test training on a single league (with weight 0 on
   *  every other league, since omitting them would just fall back to weight 1 - see above). */
  minLeaguesWithData?: number;
  /** Override PEER_SHRINK_WEIGHT - e.g. the backtest sweeping it, or 0 to disable shrinkage entirely. */
  shrinkWeight?: number;
}

/**
 * Same growth ratio as getCurrencyGrowthRatios, but for many (currentDay, durationDays) scenarios
 * in one query - used by the backtest, which otherwise re-scans the whole dayed table once per
 * scenario for no benefit (the per-league/name aggregation is identical every time; only the
 * "nearest day" window changes). Returns one array per input scenario, same order.
 */
export async function getCurrencyGrowthRatiosBatch(
  scenarios: GrowthRatioScenario[],
  options: GrowthRatioBatchOptions = {}
): Promise<GrowthRatioRow[][]> {
  const {
    toleranceDays = DEFAULT_TOLERANCE_DAYS,
    leagueWeights,
    minLeaguesWithData = MIN_LEAGUES_WITH_DATA,
    shrinkWeight = PEER_SHRINK_WEIGHT,
  } = options;
  const db = await getDb();
  const excludeClause = excludeLeaguesClause(options);
  const reader = await db.runAndReadAll(
    `
    WITH league_weights (league, weight) AS (
      VALUES ${leagueWeightsValuesSql(leagueWeights)}
    ),
    scenarios (scenario_id, current_day, target_day) AS (
      VALUES ${scenarioValuesSql(scenarios)}
    ),
    -- Narrow the cross join to only the day range each scenario could ever match, before it
    -- multiplies the dayed table's row count by the scenario count.
    expanded AS (
      SELECT s.scenario_id, s.current_day, s.target_day, d.league, d.name, d.day_offset, d.value,
             dr.chaos_per_divine AS rate
      FROM scenarios s
      JOIN currency_history_dayed d
        ON d.day_offset BETWEEN s.current_day - $tolerance AND s.target_day + $tolerance
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE TRUE ${excludeClause}
    ),
    nearest_now AS (
      SELECT scenario_id, current_day, target_day, league, name, value AS value_now, rate AS rate_now, day_offset,
             ROW_NUMBER() OVER (PARTITION BY scenario_id, league, name ORDER BY ABS(day_offset - current_day), day_offset) AS rn
      FROM expanded
      WHERE day_offset BETWEEN current_day - $tolerance AND current_day + $tolerance
    ),
    nearest_future AS (
      SELECT scenario_id, league, name, value AS value_future, rate AS rate_future, day_offset,
             ROW_NUMBER() OVER (PARTITION BY scenario_id, league, name ORDER BY ABS(day_offset - target_day), day_offset) AS rn
      FROM expanded
      WHERE day_offset BETWEEN target_day - $tolerance AND target_day + $tolerance
    ),
    matched AS (
      SELECT n.scenario_id, n.name, n.value_now AS value_now, n.rate_now AS rate_now, f.value_future / NULLIF(n.value_now, 0) AS ratio,
             ${DIVINE_RATIO_SQL} AS ratio_divine,
             COALESCE(lw.weight, 1) AS weight
      FROM nearest_now n
      JOIN nearest_future f ON n.scenario_id = f.scenario_id AND n.league = f.league AND n.name = f.name
      LEFT JOIN league_weights lw ON lw.league = n.league
      WHERE n.rn = 1 AND f.rn = 1
        AND n.value_now >= ${MIN_STARTING_VALUE_CURRENCY}
        AND f.value_future > 0
    )
    SELECT scenario_id, name, EXP(SUM(weight * LN(ratio)) / SUM(weight)) AS avg_ratio, COUNT(*) AS league_count,
${DIVINE_AGGREGATE_SQL},${CONFIDENCE_AGGREGATE_SQL},${LEVEL_AGGREGATE_SQL}
    FROM matched
    GROUP BY scenario_id, name
    -- SUM(weight) > 0 matters once a caller can override weights (see leagueWeights above): a row
    -- can satisfy COUNT(*) >= minLeaguesWithData purely from leagues weighted to 0 (e.g. testing a
    -- "only this one league counts" scheme), which would otherwise divide by zero into a NaN/Infinity
    -- avg_ratio that still technically passes the row-count check.
    HAVING COUNT(*) >= ${minLeaguesWithData} AND SUM(weight) > 0
    `,
    {
      tolerance: toleranceDays,
    }
  );
  const byScenario = new Map<number, GrowthRatioRow[]>();
  for (const row of reader.getRowObjects()) {
    const scenarioId = Number(row.scenario_id);
    const list = byScenario.get(scenarioId) ?? [];
    list.push(growthRowFrom(row, { name: String(row.name), peerCategory: "currency" }));
    byScenario.set(scenarioId, list);
  }
  // See getCurrencyGrowthRatios - all currency is one peer group, computed per scenario since
  // different (currentDay, durationDays) scenarios have different ratios to shrink toward.
  return scenarios.map((_, i) => shrinkToPeers(byScenario.get(i) ?? [], () => "currency", shrinkWeight));
}

/** Same as getCurrencyGrowthRatiosBatch but for items/uniques/gems, keyed by (name, variant). */
export async function getItemGrowthRatiosBatch(
  scenarios: GrowthRatioScenario[],
  options: GrowthRatioBatchOptions = {}
): Promise<GrowthRatioRow[][]> {
  const {
    toleranceDays = DEFAULT_TOLERANCE_DAYS,
    leagueWeights,
    minLeaguesWithData = MIN_LEAGUES_WITH_DATA,
    shrinkWeight = PEER_SHRINK_WEIGHT,
  } = options;
  const db = await getDb();
  const excludeClause = excludeLeaguesClause(options);
  const reader = await db.runAndReadAll(
    `
    WITH league_weights (league, weight) AS (
      VALUES ${leagueWeightsValuesSql(leagueWeights)}
    ),
    scenarios (scenario_id, current_day, target_day) AS (
      VALUES ${scenarioValuesSql(scenarios)}
    ),
    -- Narrow the cross join to only the day range each scenario could ever match, before it
    -- multiplies the dayed table's row count by the scenario count.
    expanded AS (
      SELECT s.scenario_id, s.current_day, s.target_day, d.league, d.name, d.variant, d.type, d.day_offset, d.value,
             dr.chaos_per_divine AS rate
      FROM scenarios s
      JOIN item_history_dayed d
        ON d.day_offset BETWEEN s.current_day - $tolerance AND s.target_day + $tolerance
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE TRUE ${excludeClause}
    ),
    nearest_now AS (
      SELECT scenario_id, current_day, target_day, league, name, variant, type, value AS value_now,
             rate AS rate_now, day_offset,
             ROW_NUMBER() OVER (
               PARTITION BY scenario_id, league, name, variant ORDER BY ABS(day_offset - current_day), day_offset
             ) AS rn
      FROM expanded
      WHERE day_offset BETWEEN current_day - $tolerance AND current_day + $tolerance
    ),
    nearest_future AS (
      SELECT scenario_id, league, name, variant, value AS value_future, rate AS rate_future, day_offset,
             ROW_NUMBER() OVER (
               PARTITION BY scenario_id, league, name, variant ORDER BY ABS(day_offset - target_day), day_offset
             ) AS rn
      FROM expanded
      WHERE day_offset BETWEEN target_day - $tolerance AND target_day + $tolerance
    ),
    matched AS (
      SELECT n.scenario_id, n.name, n.variant, n.type, n.value_now AS value_now, n.rate_now AS rate_now, f.value_future / NULLIF(n.value_now, 0) AS ratio,
             ${DIVINE_RATIO_SQL} AS ratio_divine,
             COALESCE(lw.weight, 1) AS weight
      FROM nearest_now n
      JOIN nearest_future f
        ON n.scenario_id = f.scenario_id AND n.league = f.league AND n.name = f.name
        AND n.variant IS NOT DISTINCT FROM f.variant
      LEFT JOIN league_weights lw ON lw.league = n.league
      WHERE n.rn = 1 AND f.rn = 1
        AND n.value_now >= ${MIN_STARTING_VALUE_ITEM}
        AND f.value_future > 0
    )
    -- MAX(type) - see getItemGrowthRatios's identical comment.
    SELECT scenario_id, name, variant, MAX(type) AS peer_category,
           EXP(SUM(weight * LN(ratio)) / SUM(weight)) AS avg_ratio,
           COUNT(*) AS league_count,
${DIVINE_AGGREGATE_SQL},${CONFIDENCE_AGGREGATE_SQL},${LEVEL_AGGREGATE_SQL}
    FROM matched
    GROUP BY scenario_id, name, variant
    -- See the currency batch query's comment above for why SUM(weight) > 0 is needed alongside the
    -- row-count check once a caller can override weights.
    HAVING COUNT(*) >= ${minLeaguesWithData} AND SUM(weight) > 0
    `,
    {
      tolerance: toleranceDays,
    }
  );
  const byScenario = new Map<number, GrowthRatioRow[]>();
  for (const row of reader.getRowObjects()) {
    const scenarioId = Number(row.scenario_id);
    const list = byScenario.get(scenarioId) ?? [];
    list.push(
      growthRowFrom(row, {
        name: String(row.name),
        variant: row.variant ? String(row.variant) : undefined,
        peerCategory: row.peer_category ? String(row.peer_category) : "Unknown",
      })
    );
    byScenario.set(scenarioId, list);
  }
  return scenarios.map((_, i) => {
    const rows = byScenario.get(i) ?? [];
    return shrinkToPeers(rows, (r) => r.peerCategory, shrinkWeight);
  });
}

export interface ActualValue {
  /** Chaos price on the matched day. */
  value: number;
  /** The same price in divines, using the Divine Orb rate from that same day. */
  valueDivine?: number;
  /** The day this actually matched, within +/-toleranceDays of the day requested - lets a caller
   *  fetching two days for the same name (a "now" and a "future") detect when both snapped to the
   *  SAME single day (e.g. an item whose tracking starts partway through the league, after both
   *  requested days) and reject that pairing, rather than silently reporting a spurious 0% change
   *  from comparing a value against itself. See lib/mirage-simulator.ts. */
  dayOffset: number;
}

/** Actual (not averaged/predicted) currency values for one specific league at a given day - used for backtesting. */
export async function getActualCurrencyValueAtDay(
  league: string,
  day: number,
  toleranceDays = DEFAULT_TOLERANCE_DAYS,
  game: Game = "poe1"
): Promise<Map<string, ActualValue>> {
  const db = await getDb(game);
  const reader = await db.runAndReadAll(
    `
    WITH nearest AS (
      SELECT d.name, d.value, dr.chaos_per_divine AS rate, d.day_offset,
             ROW_NUMBER() OVER (PARTITION BY d.name ORDER BY ABS(d.day_offset - $day), d.day_offset) AS rn
      FROM currency_history_dayed d
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE d.league = $league AND d.day_offset BETWEEN $day - $tolerance AND $day + $tolerance
    )
    SELECT name, value, rate, day_offset FROM nearest WHERE rn = 1
    `,
    { league, day, tolerance: toleranceDays }
  );
  const map = new Map<string, ActualValue>();
  for (const row of reader.getRowObjects()) {
    map.set(String(row.name), {
      value: Number(row.value),
      valueDivine: divineValueFrom(row),
      dayOffset: Number(row.day_offset),
    });
  }
  return map;
}

export interface ActualItemValue extends ActualValue {
  /** poe.ninja type bucket (SkillGem, UniqueWeapon, ...), for the category filter - the historical
   * replay has no live poe.ninja data to pull it from, so it comes from item_history instead. */
  type?: string;
}

/** Actual (not averaged/predicted) item values for one specific league at a given day, keyed by name(::variant). */
export async function getActualItemValueAtDay(
  league: string,
  day: number,
  toleranceDays = DEFAULT_TOLERANCE_DAYS,
  game: Game = "poe1"
): Promise<Map<string, ActualItemValue>> {
  const db = await getDb(game);
  const reader = await db.runAndReadAll(
    `
    WITH nearest AS (
      SELECT d.name, d.variant, d.value, d.type, dr.chaos_per_divine AS rate, d.day_offset,
             ROW_NUMBER() OVER (PARTITION BY d.name, d.variant ORDER BY ABS(d.day_offset - $day), d.day_offset) AS rn
      FROM item_history_dayed d
      LEFT JOIN divine_rate_dayed dr ON dr.league = d.league AND dr.day_offset = d.day_offset
      WHERE d.league = $league AND d.day_offset BETWEEN $day - $tolerance AND $day + $tolerance
    )
    SELECT name, variant, value, type, rate, day_offset FROM nearest WHERE rn = 1
    `,
    { league, day, tolerance: toleranceDays }
  );
  const map = new Map<string, ActualItemValue>();
  for (const row of reader.getRowObjects()) {
    const variant = row.variant ? String(row.variant) : "";
    const key = variant ? `${String(row.name)}::${variant}` : String(row.name);
    map.set(key, {
      value: Number(row.value),
      valueDivine: divineValueFrom(row),
      dayOffset: Number(row.day_offset),
      type: row.type ? String(row.type) : undefined,
    });
  }
  return map;
}

/** Converts a matched row's chaos price to divines using the rate joined from its own day. */
function divineValueFrom(row: Record<string, unknown>): number | undefined {
  const rate = Number(row.rate);
  if (!Number.isFinite(rate) || rate <= 0) return undefined;
  return Number(row.value) / rate;
}

export interface KnownName {
  category: "currency" | "item";
  name: string;
  variant?: string;
  /** poe.ninja's bucket in the history - items only, the currency history has none. */
  type?: string;
}

/**
 * Every (category, name[, variant]) this app has historical data for - powers the current-league
 * tester's item picker, so a lookup can offer exact, autocompleted matches instead of the user
 * guessing an exact historical name/variant string blind. Not filtered by MIN_LEAGUES_WITH_DATA or
 * either starting-value floor (see getCurrencyGrowthRatios/getItemGrowthRatios) - those apply per
 * (currentDay, durationDays) scenario, which this name list is independent of, so an item can
 * legitimately appear here yet still return "not enough data" for a specific day/duration the user
 * later picks.
 */
export async function getKnownNames(game: Game = "poe1"): Promise<KnownName[]> {
  const db = await getDb(game);
  const [currencyReader, itemReader] = await Promise.all([
    db.runAndReadAll("SELECT DISTINCT name FROM currency_history_dayed ORDER BY name"),
    db.runAndReadAll("SELECT name, variant, MAX(type) AS type FROM item_history_dayed GROUP BY name, variant ORDER BY name, variant"),
  ]);
  const names: KnownName[] = currencyReader
    .getRowObjects()
    .map((row) => ({ category: "currency" as const, name: String(row.name) }));
  for (const row of itemReader.getRowObjects()) {
    names.push({
      category: "item",
      name: String(row.name),
      variant: row.variant ? String(row.variant) : undefined,
      type: row.type ? String(row.type) : undefined,
    });
  }
  return names;
}

export interface NameDayCoverage {
  /** Earliest/latest day_offset this exact (name[, variant]) has a price for, across every league
   *  that has any. Not the same as "a prediction exists here" - getCurrencyGrowthRatios/
   *  getItemGrowthRatios also need a second, nearby day to pair it with (see DEFAULT_TOLERANCE_DAYS)
   *  and enough leagues to clear MIN_LEAGUES_WITH_DATA - this is just "does the name/variant exist
   *  at all, and roughly when". */
  minDay: number;
  maxDay: number;
  leagues: string[];
}

/**
 * Diagnostic for the current-league tester's "no prediction" error: a specific (name, variant) can
 * be real and correctly spelled but still have no match at the day the user picked - e.g. poe.ninja
 * started splitting Mageblood's price out by corrupted flask count partway through Mirage, so
 * "Mageblood (4 Flasks)" only has data from around day 60 of that one league onward, nothing earlier
 * and nothing in any other league. Told apart from "doesn't exist"/"wrong name" so the error can
 * point at an actual fix (pick a different Current day) instead of implying a typo.
 */
export async function getNameDayCoverage(
  category: "currency" | "item",
  name: string,
  variant?: string
): Promise<NameDayCoverage | undefined> {
  const db = await getDb();
  const variantClause = category === "item" ? (variant ? "AND variant = $variant" : "AND variant IS NULL") : "";
  const reader = await db.runAndReadAll(
    `SELECT league, MIN(day_offset) AS min_day, MAX(day_offset) AS max_day
     FROM ${category === "currency" ? "currency_history_dayed" : "item_history_dayed"}
     WHERE name = $name ${variantClause}
     GROUP BY league`,
    { name, ...(category === "item" && variant ? { variant } : {}) }
  );
  const rows = reader.getRowObjects();
  if (rows.length === 0) return undefined;
  return {
    minDay: Math.min(...rows.map((r) => Number(r.min_day))),
    maxDay: Math.max(...rows.map((r) => Number(r.max_day))),
    leagues: rows.map((r) => String(r.league)),
  };
}
