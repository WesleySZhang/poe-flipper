/**
 * Pauses or resumes the sold tracker - a whole game, or one search - by editing control.json (the
 * owner's switches; see TrackerControl in lib/sold-tracker.ts). Run by the "Pause or resume the sold
 * tracker" workflow (.github/workflows/pause-sold-tracker.yml), which commits the file to the
 * sold-tracker-control branch; the tracker picks it up within CONTROL_POLL_MINUTES, the page at once.
 *
 *   npx tsx scripts/sold-tracker-control.ts pause|resume poe1|poe2|both ["<search label>"] --file control.json
 *
 * A search label must be one of that game's searches (sold-tracker/searches*.md). Prints the new
 * state, and writes `summary` to $GITHUB_OUTPUT when set.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Game } from "../lib/games";
import { GAME_LABEL, SEARCHES_DOCS, parseSearchesDoc } from "../lib/sold-tracker-searches";
import { parseTrackerControl, setPaused } from "../lib/sold-tracker";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const fileIndex = args.indexOf("--file");
if (fileIndex === -1 || !args[fileIndex + 1]) fail("Give --file <control.json>");
const file = args[fileIndex + 1];
const [action, gameArg, rawLabel] = [...args.slice(0, fileIndex), ...args.slice(fileIndex + 2)];
if (action !== "pause" && action !== "resume") fail(`Unknown action "${action}" - use pause or resume`);
const games: Game[] = gameArg === "both" ? ["poe1", "poe2"] : gameArg === "poe1" || gameArg === "poe2" ? [gameArg] : fail(`Unknown game "${gameArg}" - use poe1, poe2 or both`);
const label = rawLabel?.trim() || undefined;
if (label && games.length > 1) fail("A search label needs one game (poe1 or poe2), not both");

if (label) {
  const doc = SEARCHES_DOCS[games[0]];
  const searches = existsSync(doc) ? parseSearchesDoc(readFileSync(doc, "utf8"), games[0]) : [];
  if (!searches.some((s) => s.label === label)) {
    fail(`No ${GAME_LABEL[games[0]]} search labelled "${label}" (searches: ${searches.map((s) => `"${s.label}"`).join(", ") || "none"})`);
  }
}

let control = parseTrackerControl(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const now = new Date().toISOString();
for (const game of games) control = setPaused(control, game, action === "pause", label, now);
writeFileSync(file, JSON.stringify(control, null, 2) + "\n");

const what = label ? `${GAME_LABEL[games[0]]} search "${label}"` : games.map((g) => GAME_LABEL[g]).join(" and ");
const summary = `${action === "pause" ? "Paused" : "Resumed"} ${what}`;
console.log(summary);
for (const game of ["poe1", "poe2"] as const) {
  const c = control.games[game];
  const searches = Object.keys(c?.pausedSearches ?? {});
  console.log(`  ${GAME_LABEL[game]}: ${c?.pausedAt ? `paused since ${c.pausedAt}` : "running"}${searches.length ? `; paused searches: ${searches.join(", ")}` : ""}`);
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `summary=${summary}\n`);
