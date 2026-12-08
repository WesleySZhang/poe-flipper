// Plain constants shared by the server-only simulator (lib/mirage-simulator.ts) and the client
// panel that renders it (the Past league simulator) - kept in their own file, with no "server-only"
// or DuckDB imports, so the client component can import the actual values rather than just types.
import type { Game } from "./games";

/** A finished league the Past league simulator can replay. A PoE 1 league needs a model trained
 *  without it in lib/models/holdout/<name>.json (see lib/simulator-models.ts); a PoE 2 league is
 *  scored with the shipped model, which never trains on PoE 2. Its history must be in the game's DB
 *  (lib/games.ts dbPath). */
export interface SimulatedLeague {
  name: string;
  /** The league's last day in the game's history DB (day 0 = launch). */
  lastDay: number;
  /** The game version it launched with (checked against patch news, 2026-12-05). */
  version: string;
}

/** Per game, newest first - the first is the page's default. */
export const SIMULATED_LEAGUES_BY_GAME: Record<Game, readonly SimulatedLeague[]> = {
  poe1: [
    { name: "Allflame", lastDay: 110, version: "3.29" },
    { name: "Mirage", lastDay: 136, version: "3.28" },
  ],
  // db/history-poe2.duckdb (scripts/ingest-poe2-history.ts). Add a league once it has ended and
  // `npm run poe2:history` has fetched all of it (its last_day is the lastDay here).
  poe2: [
    { name: "Forbidden Rites", lastDay: 94, version: "0.5.5" },
    { name: "Runes of Aldur", lastDay: 97, version: "0.5" },
    { name: "Fate of the Vaal", lastDay: 164, version: "0.4" },
    { name: "Rise of the Abyssal", lastDay: 101, version: "0.3" },
    { name: "Dawn of the Hunt", lastDay: 144, version: "0.2" },
  ],
};

/** PoE 1's - what the scripts replay. */
export const SIMULATED_LEAGUES = SIMULATED_LEAGUES_BY_GAME.poe1;

/** The league scripts replay by default (scripts/backtest-predictor.ts, the retrain workflow's backtest). */
export const SIMULATED_LEAGUE = "Mirage";

/** Days kept clear at a league's end: the simulator matches the "actual" price within +-10 days, so a
 *  target day right at the end would be scored against a price from days before it. */
export const SIMULATOR_END_MARGIN_DAYS = 3;

export function simulatedLeague(name: string | null | undefined, game: Game = "poe1"): SimulatedLeague | undefined {
  return SIMULATED_LEAGUES_BY_GAME[game].find((l) => l.name === name);
}
