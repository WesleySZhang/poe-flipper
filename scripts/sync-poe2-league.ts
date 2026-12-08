/**
 * PoE2's league swap: checks whether poe.ninja's PoE2 economy serves a challenge league other than
 * lib/poe2-league.ts's POE2_CURRENT_LEAGUE and, if so, rewrites that file (current league, start
 * date, and the league list). The PoE1 equivalent is scripts/sync-current-league.ts.
 *
 * A swap needs two sources to agree: poe.ninja lists the league (the live prices come from there),
 * and GGG's exchange history has a market in it (lib/poe2-exchange-history.ts). The first hour with
 * a market is the start date, the same rule that numbers past leagues' days in
 * db/history-poe2.duckdb. If the exchange can't confirm it yet, nothing changes and the next run
 * tries again.
 *
 * Between leagues poe.ninja's PoE2 list holds only Standard and Hardcore (the ended league moves to
 * its "old leagues"); that's "no change", and the app keeps showing the ended league until the new
 * one is found.
 *
 * Run daily by .github/workflows/check-current-league-swap.yml, which opens a pull request with the
 * diff. By hand (previews the edit on disk):
 *
 *   npm run league:sync-poe2                                         # detect
 *   npm run league:sync-poe2 -- --league "Name"                      # force a league; date looked up
 *   npm run league:sync-poe2 -- --league "Name" --start 2026-12-11   # force both
 */
import fs from "node:fs";
import path from "node:path";
import { HOUR, isoHour, latestHour, launchHour, tradesAt, isChallengeLeague } from "../lib/poe2-exchange-history";
import { POE2_CURRENT_LEAGUE } from "../lib/poe2-league";

const NINJA_LEAGUES = "https://poe.ninja/poe2/api/economy/leagues";
const SCOUT_LEAGUES = "https://api.poe2scout.com/poe2/Leagues";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
const FILE = path.join(__dirname, "..", "lib", "poe2-league.ts");
/** How far back a launch is searched for: the check runs daily, so a launch is at most days old. */
const LAUNCH_WINDOW_DAYS = 21;

function setOutput(name: string, value: string) {
  const file = process.env.GITHUB_OUTPUT;
  if (file) fs.appendFileSync(file, `${name}=${value.replace(/\r?\n/g, " ")}\n`);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]?.trim() || undefined : undefined;
}

function noChange(message: string) {
  console.log(`${message} - no change made.`);
  setOutput("changed", "false");
}

/** The first challenge league in poe.ninja's PoE2 list, or undefined if there's none. */
async function ninjaLeague(): Promise<string | undefined> {
  const res = await fetch(NINJA_LEAGUES, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`poe.ninja's PoE2 leagues answered ${res.status}`);
  const leagues = (await res.json()) as { id: string }[];
  return leagues.map((l) => l.id).find(isChallengeLeague);
}

/** poe2scout's base currency for the league ("exalted" so far), if it lists the league. */
async function baseCurrency(league: string): Promise<string | undefined> {
  try {
    const res = await fetch(SCOUT_LEAGUES, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return undefined;
    const leagues = (await res.json()) as { Value: string; BaseCurrencyApiId?: string }[];
    return leagues.find((l) => l.Value === league)?.BaseCurrencyApiId;
  } catch {
    return undefined;
  }
}

/** Rewrites lib/poe2-league.ts for the new league. */
function writeLeague(league: string, startDate: string) {
  let source = fs.readFileSync(FILE, "utf8");
  const replace = (re: RegExp, value: string) => {
    if (!re.test(source)) throw new Error(`${re} not found in lib/poe2-league.ts - its shape changed; edit it by hand.`);
    source = source.replace(re, value);
  };
  replace(/export const POE2_CURRENT_LEAGUE = "[^"]*";/, `export const POE2_CURRENT_LEAGUE = ${JSON.stringify(league)};`);
  replace(/export const POE2_LEAGUE_START_DATE = "[^"]*";/, `export const POE2_LEAGUE_START_DATE = "${startDate}";`);
  const list = /export const POE2_LEAGUES = (\[[^\]]*\]);/.exec(source);
  if (!list) throw new Error("POE2_LEAGUES not found in lib/poe2-league.ts - edit it by hand.");
  const leagues = JSON.parse(list[1]) as string[];
  if (!leagues.includes(league)) {
    source = source.replace(list[0], `export const POE2_LEAGUES = ${JSON.stringify([...leagues, league]).replace(/","/g, '", "')};`);
  }
  fs.writeFileSync(FILE, source);
}

async function main() {
  const forced = arg("league");
  const forcedStart = arg("start");
  if (forcedStart && !/^\d{4}-\d{2}-\d{2}$/.test(forcedStart)) throw new Error(`--start must be YYYY-MM-DD, got ${forcedStart}`);

  const league = forced ?? (await ninjaLeague());
  if (!league) return noChange("poe.ninja's PoE2 economy lists no challenge league (between leagues)");
  if (league === POE2_CURRENT_LEAGUE && !forcedStart) return noChange(`Still ${league}`);

  let startDate = forcedStart;
  let source = "given by hand";
  if (!startDate) {
    const latest = await latestHour();
    if (!(await tradesAt(league, latest))) {
      return noChange(`poe.ninja lists ${league}, but GGG's exchange has no market in it at ${isoHour(latest)} yet`);
    }
    const launch = await launchHour(league, latest - LAUNCH_WINDOW_DAYS * 24 * HOUR, latest);
    startDate = isoHour(launch).slice(0, 10);
    source = `first exchange market at ${isoHour(launch)}`;
  }

  const warnings: string[] = [];
  const base = await baseCurrency(league);
  if (base && base !== "exalted") {
    warnings.push(`poe2scout prices ${league} in "${base}", not Exalted - lib/games.ts's baseCurrency/baseUnit assume Exalted.`);
  }
  if (!base) warnings.push(`poe2scout doesn't list ${league} yet, so its base currency is unchecked.`);

  console.log(`PoE2 league swap: ${POE2_CURRENT_LEAGUE} -> ${league}, started ${startDate} (${source}).`);
  for (const w of warnings) console.log(`Warning: ${w}`);
  writeLeague(league, startDate);

  setOutput("changed", "true");
  setOutput("new_league", league);
  setOutput("old_league", POE2_CURRENT_LEAGUE);
  setOutput("start_date", startDate);
  setOutput("start_source", source);
  setOutput("warnings", warnings.map((w) => `- ${w}`).join(" "));
}

main().catch((err) => {
  console.error("PoE2 league check errored:", err);
  process.exitCode = 1;
});
