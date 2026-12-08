import { itemDetailUrlKey } from "./poe-ninja";
import { CURRENT_LEAGUE, CURRENT_LEAGUE_START_DATE } from "./league-recency";
import { POE2_CURRENT_LEAGUE, POE2_LEAGUE_START_DATE } from "./poe2-league";
import type { PriceUnit } from "./price-unit";

/**
 * Path of Exile 1 and 2. Flip Predictions works for both: same pipeline (past leagues' growth at the
 * same league day, then the predictor), different data. PoE1 prices in Chaos Orbs, PoE2 in Exalted
 * Orbs; every `chaos*` field in the pipeline holds the game's base currency (see lib/price-unit.ts).
 * Everything defaults to "poe1", so a caller that doesn't pass a game behaves as before.
 */
export type Game = "poe1" | "poe2";

export interface GameConfig {
  id: Game;
  label: string;
  currentLeague: string;
  /** League day 0 (YYYY-MM-DD, UTC). */
  leagueStartDate: string;
  /** Past leagues' daily history, relative to the repo root (see lib/db.ts). */
  dbPath: string;
  /** Base of poe.ninja's API routes for this game. */
  ninjaApi: string;
  /** The currency every `chaos*` value is in. */
  baseCurrency: string;
  baseUnit: PriceUnit;
}

/** PoE2's league and start date live in lib/poe2-league.ts, which the league swap check rewrites. */
export const GAMES: Record<Game, GameConfig> = {
  poe1: {
    id: "poe1",
    label: "PoE 1",
    currentLeague: CURRENT_LEAGUE,
    leagueStartDate: CURRENT_LEAGUE_START_DATE,
    dbPath: "db/history.duckdb",
    ninjaApi: "https://poe.ninja/poe1/api",
    baseCurrency: "Chaos Orb",
    baseUnit: "chaos",
  },
  poe2: {
    id: "poe2",
    label: "PoE 2",
    currentLeague: POE2_CURRENT_LEAGUE,
    leagueStartDate: POE2_LEAGUE_START_DATE,
    dbPath: "db/history-poe2.duckdb",
    ninjaApi: "https://poe.ninja/poe2/api",
    baseCurrency: "Exalted Orb",
    baseUnit: "exalted",
  },
};

export { POE2_LEAGUES } from "./poe2-league";

/** A `game` query parameter, defaulting to PoE1 for anything else (including none). */
export function parseGame(value: string | null | undefined): Game {
  return value === "poe2" ? "poe2" : "poe1";
}

/** The community wiki page for an item: poewiki.net for PoE1, poe2wiki.net for PoE2. */
export function wikiUrl(game: Game, name: string): string {
  const page = encodeURIComponent(name.replace(/ /g, "_"));
  return game === "poe2" ? `https://www.poe2wiki.net/wiki/${page}` : `https://www.poewiki.net/wiki/${page}`;
}

/** An item's own detail page: /item/... for PoE1, /poe2/item/... for PoE2 (same layout, see
 *  components/item-detail-panel.tsx). */
export function itemPagePath(game: Game, category: "currency" | "item", name: string, variant?: string): string {
  return `${game === "poe2" ? "/poe2" : ""}/item/${category}/${itemDetailUrlKey(name, variant)}`;
}
