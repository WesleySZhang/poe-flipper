/**
 * PoE2's current league and its past ones. scripts/sync-poe2-league.ts rewrites this file when a new
 * league launches (the "Check for a new league" workflow opens it as a pull request), so keep these
 * three declarations in this exact shape.
 *
 * The start date is the UTC date of the first hour GGG's exchange history has a market in the league
 * (lib/poe2-exchange-history.ts) - the same rule that numbers the past leagues' days in
 * db/history-poe2.duckdb.
 */
export const POE2_CURRENT_LEAGUE = "Conquerors of Wraeclast";
export const POE2_LEAGUE_START_DATE = "2026-12-11";

/** PoE2's challenge leagues, oldest first - a fixed order for the chart's per-league colours. */
export const POE2_LEAGUES = ["Dawn of the Hunt", "Rise of the Abyssal", "Fate of the Vaal", "Runes of Aldur", "Forbidden Rites", "Conquerors of Wraeclast"];
