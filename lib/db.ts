import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import path from "node:path";
import type { Game } from "./games";

// Override lets a discovery script point at an experimental DB (e.g. one built with extra
// candidate training leagues via scripts/ingest-history.ts's own POE_DB_PATH override) without
// touching the real db/history.duckdb the deployed app and dev server both read from.
// POE2_DB_PATH does the same for PoE2's db/history-poe2.duckdb.
// Spelled out (not built from GAMES[game].dbPath) so Next's output file tracer can see which files
// the deployed functions need, as it did before PoE2 existed.
export const DB_PATH = process.env.POE_DB_PATH
  ? path.resolve(process.env.POE_DB_PATH)
  : path.join(process.cwd(), "db", "history.duckdb");
const POE2_DB_PATH = process.env.POE2_DB_PATH
  ? path.resolve(process.env.POE2_DB_PATH)
  : path.join(process.cwd(), "db", "history-poe2.duckdb");

declare global {
  // singletons must survive Next.js dev hot-reloads
  var __duckdbConnections: Partial<Record<Game, Promise<DuckDBConnection>>> | undefined;
}

async function createConnection(file: string): Promise<DuckDBConnection> {
  // The app only ever reads this file - all writes happen offline via `npm run db:ingest`, which
  // opens its own separate connection - so open read-only. This is required on Vercel (its
  // deployed function filesystem is read-only outside /tmp; the default read-write open mode fails
  // there with "Read-only file system" since DuckDB needs write access to take its file lock), and
  // as a bonus, read-only connections don't take that lock at all, so this also lets a local script
  // (e.g. the backtest) run against the file at the same time as the dev server without conflict.
  const instance = await DuckDBInstance.fromCache(file, { access_mode: "READ_ONLY" });
  return instance.connect();
}

/** Shared connection per game for the whole process; DuckDB only supports one writer per file. */
export function getDb(game: Game = "poe1"): Promise<DuckDBConnection> {
  globalThis.__duckdbConnections ??= {};
  const connections = globalThis.__duckdbConnections;
  connections[game] ??= createConnection(game === "poe2" ? POE2_DB_PATH : DB_PATH);
  return connections[game]!;
}
