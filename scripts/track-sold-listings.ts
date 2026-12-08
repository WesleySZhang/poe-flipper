/**
 * The sold listing tracker: follows the trade site listings matched by the links in
 * sold-tracker/searches.md (PoE1) and sold-tracker/searches-poe2.md (PoE2) and records which ones
 * sell. Runs for --minutes, then exits; the "Track sold listings" workflow runs it ~5.5 hours every 6
 * hours and then publishes --dir to the sold-tracker-data branch, where the Sold Listings page reads it
 * (lib/sold-listings.ts). The published files change only at the end of a run; the local ones are
 * saved every few minutes.
 *
 *   npx tsx scripts/track-sold-listings.ts [--minutes 330] [--dir .sold-tracker] [--games poe1,poe2]
 *                                          [--fetch-pace-ms 25000] [--publish-cmd "<command>"]
 *                                          [--publish-every-minutes 30]
 *                                          [--control-branch sold-tracker-control | --control-file <path>]
 *                                          [--searches-poe1 <file>] [--searches-poe2 <file>]
 *                                          [--league-poe1 <League>] [--league-poe2 <League>]
 *
 * Both games run in this one process with one TradeApiClient: GGG's search and fetch limits are per
 * IP and shared by PoE1 and PoE2 (lib/trade-api.ts), so one limiter must see both games' requests,
 * and lib/sold-tracker.ts's limits are totals across the two. Checks alternate between the games, so
 * neither can starve the other. --league-* overrides a game's league (testing, e.g. Standard).
 *
 * Pausing (lib/sold-tracker.ts's TrackerControl): the owner's switches are read at start and every
 * CONTROL_POLL_MINUTES from the control branch (--control-branch; the workflow passes it) or a local
 * file. A paused game makes no requests; a paused search takes nothing new (its listings are still
 * checked). When every game is paused (or has nothing to do), the run saves - so the page shows the
 * pause - and exits early.
 *
 * With --publish-cmd, the files are published as the run goes: right after a save, every
 * PUBLISH_EVERY_MINUTES (the workflow passes scripts/publish-sold-tracker.sh). Publishing from this
 * process, straight after a save, means every snapshot is consistent - nothing is written while it
 * copies. A failed publish is logged and retried at the next one; it never stops tracking.
 *
 * Files under --dir, per game (PoE1's at the root, PoE2's under poe2/ - TRACKER_GAME_DIR; see
 * lib/sold-tracker.ts for each one's shape):
 *   state/<League>.json          the tracker's state: listed listings, recently ended ones, searches
 *   sold-listings/<League>.json  the page's file: recent sales, unsold and listings still up
 *   ended/<League>/<YYYY-MM-DD>.jsonl  every ended listing, by the day it ended, one per line - the
 *                                      full history (a file per day keeps each far under GitHub's 100 MB)
 *
 * Each loop:
 *  1. Discovery, per search, every DISCOVERY_MINUTES (shorter when a search is busy): the newest
 *     listings first, with the tracker's rules applied (instant buyout, last week - see
 *     applyTrackerRules). A search returns only 100, and the new listings since the last run can be
 *     more: when all 100 are new, the oldest 100 since the last run are fetched too. New ids are
 *     fetched for their item and price - within the limits in lib/sold-tracker.ts
 *     (admitNewListings): a search matching too many listings is paused, and nothing new is taken
 *     in once MAX_TRACKED_LISTINGS listings are being followed.
 *  2. Checks: listed ids due a re-check are fetched by id, 10 per request. A fetch ignores the
 *     search's filters, so a listing repriced out of its search still comes back (a price change);
 *     an empty result means it's gone (lib/sold-tracker.ts decides when gone counts as sold).
 *     Recent sales ride along every other run for a day, to catch a relist; a sale that comes back
 *     is reopened (same seller) or kept as a sale with the item tracked as a resale (a new one).
 * At start: searches removed from the searches file drop the listings still up only they found (their
 * sales stay), renamed ones move theirs to the new label (reconcileSearches); archive days older
 * than ARCHIVE_GZIP_DAYS are gzipped, and the archive's size is logged. A game whose league isn't on
 * its trade site (it ended, or a new one hasn't started) is skipped, with the reason on its searches.
 * Requests go through lib/trade-api.ts's rate limiter, with fetches paced (FETCH_PACE_MS) so a run's
 * ~600 fetches are spread over hours rather than bursts. The state is saved every few minutes and on
 * exit, so a killed run loses little.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { GAMES, type Game } from "../lib/games";
import { TradeApiClient, TradeApiError, type TradeListing } from "../lib/trade-api";
import { GAME_LABEL, SEARCHES_DOCS, parseSearchesDoc, type TrackedSearch } from "../lib/sold-tracker-searches";
import { withListingAge } from "../lib/trade-query";
import {
  ARCHIVE_GZIP_DAYS,
  ARCHIVE_WARN_BYTES,
  DISCOVERY_MINUTES,
  FETCH_PACE_MS,
  MAX_LISTINGS_PER_SEARCH,
  MAX_SEARCHES,
  MIN_DISCOVERY_MINUTES,
  SEARCH_RESULT_CAP,
  SOLD_PAGE_DAYS,
  SWEEP_MAX_PAGES,
  TRACKER_GAME_DIR,
  UNSOLD_PAGE_DAYS,
  admitNewListings,
  buildSoldListingsFile,
  dropUnusedDetail,
  emptyTrackerState,
  endedToDrop,
  listingsDueForCheck,
  parseTrackerControl,
  recordListing,
  reconcileSearches,
  recordMissing,
  settleListings,
  type RelistChange,
  type TrackedListing,
  type TrackerControl,
  type TrackerState,
  type TrackedSearchStatus,
} from "../lib/sold-tracker";

const SAVE_EVERY_MS = 5 * 60 * 1000;
const PUBLISH_EVERY_MINUTES = 30;
const PUBLISH_TIMEOUT_MS = 2 * 60 * 1000;
/** How often a running tracker re-reads the pause switches. */
const CONTROL_POLL_MINUTES = 5;
const STATE_DAYS_LABEL = `sold ${SOLD_PAGE_DAYS} days, unsold ${UNSOLD_PAGE_DAYS}`;
const IDLE_SLEEP_MS = 60 * 1000;
const ALL_GAMES: Game[] = ["poe1", "poe2"];

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const minutes = Number(arg("minutes", "330"));
// Lower for a quick local test; the workflow uses the default.
const fetchPaceMs = Number(arg("fetch-pace-ms", String(FETCH_PACE_MS)));
const publishCmd = arg("publish-cmd", "");
const publishEveryMs = Number(arg("publish-every-minutes", String(PUBLISH_EVERY_MINUTES))) * 60 * 1000;
const saveEveryMs = Math.min(SAVE_EVERY_MS, publishEveryMs);
const dir = arg("dir", ".sold-tracker");
const controlBranch = arg("control-branch", "");
const controlFile = arg("control-file", "");
const games = arg("games", ALL_GAMES.join(","))
  .split(",")
  .map((g) => g.trim())
  .filter((g): g is Game => (ALL_GAMES as string[]).includes(g));

/** One game's part of the run: its files, searches, state and listings. */
interface GameRun {
  game: Game;
  /** "PoE 1" - for the log. */
  name: string;
  league: string;
  statePath: string;
  pagePath: string;
  archiveDir: string;
  /** What each day's archive holds, as "<id>|<event time>" - read once per day per run. */
  archived: Map<string, Set<string>>;
  searches: TrackedSearch[];
  state: TrackerState;
  listings: Map<string, TrackedListing>;
  statuses: Map<string, TrackedSearchStatus>;
  atCapacity: boolean;
  /** False when the league isn't on the game's trade site: nothing to search or check. */
  leagueLive: boolean;
}

function log(message: string) {
  console.log(`${new Date().toISOString().slice(11, 19)} ${message}`);
}

function gameRun(game: Game): GameRun {
  const league = arg(`league-${game}`, GAMES[game].currentLeague);
  const base = path.join(dir, TRACKER_GAME_DIR[game]);
  return {
    game,
    name: GAME_LABEL[game],
    league,
    statePath: path.join(base, "state", `${league}.json`),
    pagePath: path.join(base, "sold-listings", `${league}.json`),
    archiveDir: path.join(base, "ended", league),
    archived: new Map(),
    searches: [],
    state: emptyTrackerState(league),
    listings: new Map(),
    statuses: new Map(),
    atCapacity: false,
    leagueLive: true,
  };
}

/** The game's searches file; none (e.g. no PoE2 file yet) = no searches. */
function readSearches(g: GameRun): TrackedSearch[] {
  const file = arg(`searches-${g.game}`, SEARCHES_DOCS[g.game]);
  if (!existsSync(file)) return [];
  return parseSearchesDoc(readFileSync(file, "utf8"), g.game);
}

/** Past MAX_SEARCHES (counted across both games, PoE1 first), the rest are paused rather than
 *  dropped, so the page still lists them. */
function capSearches(runs: GameRun[]) {
  let n = 0;
  for (const g of runs) {
    g.searches = g.searches.map((s) => {
      if (s.error) return s;
      return ++n <= MAX_SEARCHES ? s : { ...s, query: undefined, error: `Over the ${MAX_SEARCHES}-search limit (both games together)` };
    });
  }
}

function loadState(g: GameRun): TrackerState {
  if (!existsSync(g.statePath)) return emptyTrackerState(g.league);
  const state = JSON.parse(readFileSync(g.statePath, "utf8")) as TrackerState;
  if (state.version !== 2 || state.league !== g.league) return emptyTrackerState(g.league);
  state.listings.forEach(dropUnusedDetail);
  return state;
}

function writeJson(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

function archivedKeys(g: GameRun, day: string): Set<string> {
  let keys = g.archived.get(day);
  if (!keys) {
    keys = new Set();
    for (const line of readArchiveDay(g, day)) keys.add(archiveKey(JSON.parse(line) as TrackedListing));
    g.archived.set(day, keys);
  }
  return keys;
}

/**
 * Appends newly ended listings to the archive, by the day they ended - skipping any already
 * there, so it's idempotent: if a run stopped after archiving but before saving its state, the
 * next run settles the same listing again and this adds nothing. (A relisted listing that ends
 * again has a new endedAt, so it's a new line.) A reopened listing (status "listed", no endedAt) is
 * keyed and filed by when it was seen back.
 */
function archive(g: GameRun, ended: TrackedListing[]) {
  if (ended.length === 0) return;
  mkdirSync(g.archiveDir, { recursive: true });
  const byDay = new Map<string, string[]>();
  for (const t of ended) {
    const day = eventTime(t).slice(0, 10);
    const keys = archivedKeys(g, day);
    const key = archiveKey(t);
    if (keys.has(key)) continue;
    keys.add(key);
    byDay.set(day, [...(byDay.get(day) ?? []), JSON.stringify(t)]);
  }
  for (const [day, lines] of byDay) appendFileSync(path.join(g.archiveDir, `${day}.jsonl`), lines.join("\n") + "\n");
}

/** When an archived record happened: when it ended, or (a reopen line) when it was seen back. */
function eventTime(t: TrackedListing): string {
  return t.endedAt ?? t.lastSeen;
}

function archiveKey(t: TrackedListing): string {
  return `${t.id}|${eventTime(t)}`;
}

/** A day's archive lines: the gzipped file (an older day) and/or the plain one. */
function readArchiveDay(g: GameRun, day: string): string[] {
  const lines: string[] = [];
  const gz = path.join(g.archiveDir, `${day}.jsonl.gz`);
  const plain = path.join(g.archiveDir, `${day}.jsonl`);
  if (existsSync(gz)) lines.push(...gunzipSync(readFileSync(gz)).toString("utf8").split("\n"));
  if (existsSync(plain)) lines.push(...readFileSync(plain, "utf8").split("\n"));
  return lines.filter((l) => l.trim());
}

/**
 * Gzips day files older than ARCHIVE_GZIP_DAYS (~10x smaller), keeping each listing once per day
 * (the later line wins, as when reading the archive). A plain file next to a gzipped one (a late
 * write to an old day) is merged into it.
 */
function compressOldArchives(g: GameRun) {
  if (!existsSync(g.archiveDir)) return;
  const cutoff = new Date(Date.now() - ARCHIVE_GZIP_DAYS * 24 * 3600e3).toISOString().slice(0, 10);
  for (const name of readdirSync(g.archiveDir)) {
    const day = name.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1];
    if (!day || day >= cutoff) continue;
    const byId = new Map<string, string>();
    for (const line of readArchiveDay(g, day)) byId.set((JSON.parse(line) as TrackedListing).id, line);
    writeFileSync(path.join(g.archiveDir, `${day}.jsonl.gz`), gzipSync([...byId.values()].join("\n") + "\n"));
    unlinkSync(path.join(g.archiveDir, name));
    g.archived.delete(day);
    log(`${g.name} archive: gzipped ${name} (${byId.size} listings)`);
  }
}

/** The archive's total size, logged each run, with a warning past ARCHIVE_WARN_BYTES (also in the
 *  workflow's run summary). Over budget: see scripts/cull-sold-archive.ts. Both games' archives
 *  count against the same budget, since they're on the same branch. */
function reportArchiveSize(runs: GameRun[]) {
  let bytes = 0;
  let files = 0;
  for (const g of runs) {
    if (!existsSync(g.archiveDir)) continue;
    for (const name of readdirSync(g.archiveDir)) {
      bytes += statSync(path.join(g.archiveDir, name)).size;
      files++;
    }
  }
  if (files === 0) return;
  const over = bytes > ARCHIVE_WARN_BYTES;
  const line =
    `archive: ${(bytes / 1024 / 1024).toFixed(1)} MB in ${files} files` +
    (over ? ` - over the ${ARCHIVE_WARN_BYTES / 1024 / 1024} MB budget; cull it (scripts/cull-sold-archive.ts)` : "");
  log(over ? `WARNING ${line}` : line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${over ? "**Warning:** " : ""}Sold tracker ${line}\n`);
}

/** The archive was once one file per month (YYYY-MM.jsonl): moves any into day files, slimmed. */
function splitMonthArchives(g: GameRun) {
  if (!existsSync(g.archiveDir)) return;
  for (const name of readdirSync(g.archiveDir)) {
    if (!/^\d{4}-\d{2}\.jsonl$/.test(name)) continue;
    const file = path.join(g.archiveDir, name);
    const lines = readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
    archive(
      g,
      lines.map((l) => dropUnusedDetail(JSON.parse(l) as TrackedListing))
    );
    unlinkSync(file);
    log(`${g.name} archive: split ${name} (${lines.length} listings) into day files`);
  }
}

/** Runs --publish-cmd (see the module doc). Never throws: a failure waits for the next publish. */
function publish() {
  if (!publishCmd) return;
  const result = spawnSync(publishCmd, { shell: true, encoding: "utf8", timeout: PUBLISH_TIMEOUT_MS });
  // The command's last line of normal output, or of its errors when it failed.
  const text = result.status === 0 ? result.stdout : `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const output = (text ?? "").trim().split("\n").pop();
  if (result.status === 0) log(`published: ${output}`);
  else log(`publish failed (${result.error?.message ?? `exit ${result.status}`}): ${output} - retrying at the next one`);
}

/** Saves the game's state and page file, dropping ended listings the state no longer needs. */
function save(g: GameRun) {
  // A game with no searches and nothing on file (e.g. PoE2 before its first search) writes nothing.
  if (g.statuses.size === 0 && g.listings.size === 0 && !existsSync(g.statePath)) return;
  const now = new Date().toISOString();
  for (const id of endedToDrop(g.listings.values(), now)) g.listings.delete(id);
  g.state.updatedAt = now;
  if (g.atCapacity) g.state.atCapacity = true;
  else delete g.state.atCapacity;
  g.state.searches = [...g.statuses.values()];
  g.state.listings = [...g.listings.values()];
  writeJson(g.statePath, g.state);
  writeJson(g.pagePath, buildSoldListingsFile(g.state, g.listings.values(), now));
}

/**
 * The owner's pause switches (see the module doc). Undefined when they couldn't be read this time -
 * the caller keeps what it had. A control branch that doesn't exist yet means nothing is paused.
 */
function readControl(): TrackerControl | undefined {
  try {
    if (controlFile) return parseTrackerControl(existsSync(controlFile) ? JSON.parse(readFileSync(controlFile, "utf8")) : null);
    if (!controlBranch) return parseTrackerControl(null);
    const fetched = spawnSync("git", ["fetch", "--quiet", "--depth=1", "origin", controlBranch], { encoding: "utf8", timeout: 60_000 });
    if (fetched.status !== 0) {
      if (/couldn't find remote ref/i.test(fetched.stderr ?? "")) return parseTrackerControl(null);
      log(`couldn't read the pause switches (git fetch: ${(fetched.stderr ?? fetched.error?.message ?? "").trim().split("\n").pop()}) - keeping the last ones`);
      return undefined;
    }
    const shown = spawnSync("git", ["show", "FETCH_HEAD:control.json"], { encoding: "utf8", timeout: 30_000 });
    return parseTrackerControl(shown.status === 0 ? JSON.parse(shown.stdout) : null);
  } catch (e) {
    log(`couldn't read the pause switches (${(e as Error).message}) - keeping the last ones`);
    return undefined;
  }
}

/** Applies the switches to a game's state and search statuses, logging what changed. */
function applyControl(g: GameRun, control: TrackerControl) {
  const c = control.games[g.game] ?? {};
  if (c.pausedAt && !g.state.pausedAt) log(`${g.name}: paused (since ${c.pausedAt})`);
  if (!c.pausedAt && g.state.pausedAt) log(`${g.name}: resumed`);
  if (c.pausedAt) g.state.pausedAt = c.pausedAt;
  else delete g.state.pausedAt;
  for (const status of g.statuses.values()) {
    if (status.removed) continue;
    const since = c.pausedSearches?.[status.label];
    if (since && !status.userPaused) log(`${g.name} search "${status.label}": paused`);
    if (!since && status.userPaused) log(`${g.name} search "${status.label}": resumed`);
    if (since) status.userPaused = since;
    else delete status.userPaused;
  }
}

async function main() {
  const runs = games.map(gameRun);
  for (const g of runs) g.searches = readSearches(g);
  capSearches(runs);
  for (const g of runs) {
    g.state = loadState(g);
    splitMonthArchives(g);
    compressOldArchives(g);
    g.listings = new Map(g.state.listings.map((t) => [t.id, t]));
    g.atCapacity = g.state.atCapacity ?? false;
    const { statuses, renamed, removed, dropped } = reconcileSearches(g.listings, g.state.searches, g.searches, new Date().toISOString());
    g.statuses = statuses;
    for (const [from, to] of renamed) log(`${g.name} search renamed: "${from}" -> "${to}" (its listings moved)`);
    if (removed.length > 0) {
      log(`${g.name} searches removed: ${removed.map((l) => `"${l}"`).join(", ")} - ${dropped} listings still up dropped; sales kept`);
    }
    for (const s of g.searches) if (s.error) log(`${g.name} skipping "${s.label}": ${s.error}`);
  }
  reportArchiveSize(runs);
  let control = readControl() ?? parseTrackerControl(null);
  for (const g of runs) applyControl(g, control);
  let lastControlRead = Date.now();

  const client = new TradeApiClient({ fetch: fetchPaceMs });
  const hasWork = (g: GameRun) => g.searches.some((s) => s.query) || [...g.listings.values()].some((t) => t.status !== "unsold");
  // A league the trade site doesn't serve (ended, or not started) can't be searched or checked.
  for (const g of runs) {
    if (g.state.pausedAt || !hasWork(g)) continue;
    try {
      const live = await client.leagues(g.game);
      if (!live.includes(g.league)) {
        g.leagueLive = false;
        const why = `${g.league} isn't on the ${g.name} trade site (ended, or not started)`;
        log(`${g.name}: ${why} - skipped`);
        for (const status of g.statuses.values()) if (!status.removed) status.error = why;
      }
    } catch (e) {
      log(`${g.name}: couldn't list the trade site's leagues (${(e as Error).message}) - assuming ${g.league} is live`);
    }
  }
  const running = (g: GameRun) => !g.state.pausedAt && g.leagueLive;
  const searchable = (g: GameRun) => (running(g) ? g.searches.filter((s) => s.query && !g.statuses.get(s.label)!.userPaused) : []);
  for (const g of runs) {
    const paused = g.searches.filter((s) => s.query && g.statuses.get(s.label)!.userPaused).length;
    log(
      `${g.name}: ${g.state.pausedAt ? "PAUSED, " : ""}${searchable(g).length} searches` +
        (paused ? ` (${paused} paused)` : "") +
        `, ${g.listings.size} listings on file, league ${g.league}`
    );
  }
  log(`running ${minutes} min`);
  // Save now, so a pause (or resume) shows on the page at the first publish, even if nothing runs.
  for (const g of runs) save(g);

  const deadline = Date.now() + minutes * 60 * 1000;
  let lastSave = Date.now();
  let lastPublish = Date.now();
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const relistCounts = { reopened: 0, resold: 0 };
  /** Records a fetched listing; a sale that came back is archived (and counted) as what it was. */
  function record(g: GameRun, l: TradeListing, now: string, label?: string) {
    const { change } = recordListing(g.listings, l, now, label);
    if (change) noteChange(g, change);
  }
  function noteChange(g: GameRun, change: RelistChange) {
    relistCounts[change.kind]++;
    if (change.kind === "reopened") {
      log(`${g.name} relisted by the same seller - not a sale: ${change.listing.id.slice(0, 8)}`);
      archive(g, [change.listing]);
    } else {
      log(`${g.name} resold by a new seller - the sale stands: ${change.sale.itemId?.slice(0, 8)}`);
      archive(g, [change.sale]);
    }
  }
  /** Listings being followed, across both games: the tracking limit is one budget for the two. */
  const listedCount = () => {
    let n = 0;
    for (const g of runs) for (const t of g.listings.values()) if (t.status === "listed") n++;
    return n;
  };
  const setCapacity = (full: boolean) => {
    for (const g of runs) g.atCapacity = full;
  };

  async function discover(g: GameRun, search: TrackedSearch) {
    const status = g.statuses.get(search.label)!;
    const now = new Date().toISOString();
    try {
      const newest = await client.search(g.game, g.league, search.query, { indexed: "desc" });
      const total = newest.total;
      let ids = newest.ids;
      let missed = false;
      // Every one of the newest 100 is new: the page likely cut off listings since the last run.
      // Fetch the oldest 100 of that window too (limited to the last day or 3 days, as the gap
      // allows), which covers up to 200 new listings per run - the per-search limit averages ~110
      // per 6 hours. Skipped for a search that's over the limit, which admitNewListings pauses anyway.
      if (ids.length >= SEARCH_RESULT_CAP && ids.every((id) => !g.listings.has(id)) && total <= MAX_LISTINGS_PER_SEARCH) {
        const sinceMs = status.lastRun ? Date.now() - Date.parse(status.lastRun) : Infinity;
        const window = sinceMs <= 24 * 3600e3 ? "1day" : sinceMs <= 72 * 3600e3 ? "3days" : "1week";
        const oldest = await client.search(g.game, g.league, withListingAge(search.query!, window), { indexed: "asc" });
        ids = [...new Set([...ids, ...oldest.ids])];
        missed = status.lastRun !== undefined && oldest.total > SEARCH_RESULT_CAP * 2;
      }
      // Unsold records are final; a sold one showing up again is fetched to reopen it.
      const fresh = ids.filter((id) => {
        const t = g.listings.get(id);
        return !t || t.status === "sold";
      });
      for (const id of ids) {
        const t = g.listings.get(id);
        if (t?.status === "listed") {
          t.lastSeen = now;
          if (!t.searches.includes(search.label)) t.searches.push(search.label);
        }
      }
      const { admit, paused, atCapacity: full } = admitNewListings(fresh, total, listedCount());
      setCapacity(full);
      const fetched = await client.fetchListings(g.game, admit);
      fetched.forEach((l) => l && record(g, l, now, search.label));
      const interval = status.intervalMinutes ?? DISCOVERY_MINUTES;
      // Busy: over half a page of new listings since the last run - look sooner. Quiet (or paused,
      // taking nothing in): ease back.
      const nextInterval =
        !paused && fresh.length > SEARCH_RESULT_CAP / 2
          ? Math.max(MIN_DISCOVERY_MINUTES, interval / 2)
          : Math.min(DISCOVERY_MINUTES, interval * 2);
      Object.assign(status, {
        lastRun: now,
        total,
        newListings: admit.length,
        missedListings: !paused && missed,
        intervalMinutes: nextInterval,
      });
      delete status.error;
      if (paused) status.paused = paused;
      else delete status.paused;
      const skipped = fresh.length - admit.length;
      log(
        `${g.name} search "${search.label}": ${total} matching, ${admit.length} new` +
          (paused ? ` - PAUSED: ${paused}` : skipped > 0 ? ` - ${skipped} skipped, at the tracking limit` : "") +
          `, next in ${nextInterval} min`
      );
    } catch (e) {
      status.lastRun = now;
      status.error = (e as Error).message;
      log(`${g.name} search "${search.label}" failed: ${status.error}`);
      if (e instanceof TradeApiError && e.status === 403) throw e;
    }
  }

  /**
   * Every listing a search matches, not just the newest page: a search returns at most 100 ids, so
   * this pages through it cheapest first, starting each page at the last one's price. Listings at
   * one price that fill a whole page (e.g. many at a round 100d) are taken newest and oldest first,
   * up to 200. Run once per run per search, it takes in listings discovery never saw - the backlog
   * already up when a search starts, or more new listings than a discovery pass can reach.
   * Returns the ids found, and whether that's all of them.
   */
  async function sweepIds(g: GameRun, search: TrackedSearch): Promise<{ ids: Set<string>; total: number; complete: boolean }> {
    const query = search.query!;
    const priceFilter = (query.filters?.trade_filters?.filters?.price ?? {}) as { min?: number; max?: number; option?: string };
    // Paging needs listing prices in the filter's own unit: no option = the base currency's equivalent.
    const unit = priceFilter.option || (g.game === "poe2" ? "exalted" : "chaos");
    const withPrice = (min: number | undefined, max?: number) => {
      const trade = query.filters?.trade_filters ?? {};
      const price = { ...priceFilter, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
      return { ...query, filters: { ...query.filters, trade_filters: { ...trade, filters: { ...trade.filters, price } } } };
    };
    const ids = new Set<string>();
    let min = priceFilter.min;
    let total = 0;
    for (let page = 0; page < SWEEP_MAX_PAGES; page++) {
      const r = await client.search(g.game, g.league, withPrice(min), { price: "asc" });
      if (page === 0) {
        total = r.total;
        // Over the limit it's paused (admitNewListings) - don't spend searches paging it.
        if (total > MAX_LISTINGS_PER_SEARCH) return { ids, total, complete: false };
      }
      r.ids.forEach((id) => ids.add(id));
      if (r.total <= r.ids.length) return { ids, total, complete: true };
      const [first, last] = await client.fetchListings(g.game, [r.ids[0], r.ids[r.ids.length - 1]]);
      const firstPrice = first?.listing.price;
      const lastPrice = last?.listing.price;
      if (!firstPrice || !lastPrice || firstPrice.currency !== unit || lastPrice.currency !== unit) {
        log(`${g.name} sweep "${search.label}": can't page past a listing not priced in ${unit} - stopped at ${ids.size}`);
        return { ids, total, complete: false };
      }
      if (firstPrice.amount === lastPrice.amount) {
        const p = lastPrice.amount;
        const newest = await client.search(g.game, g.league, withPrice(p, p), { indexed: "desc" });
        const oldest = await client.search(g.game, g.league, withPrice(p, p), { indexed: "asc" });
        [...newest.ids, ...oldest.ids].forEach((id) => ids.add(id));
        if (newest.total > SEARCH_RESULT_CAP * 2) log(`${g.name} sweep "${search.label}": ${newest.total} listings at ${p} ${unit}, took 200`);
        min = p + 0.01;
      } else {
        min = lastPrice.amount;
      }
    }
    log(`${g.name} sweep "${search.label}": stopped after ${SWEEP_MAX_PAGES} pages at ${ids.size}`);
    return { ids, total, complete: false };
  }

  async function sweep(g: GameRun, search: TrackedSearch) {
    const status = g.statuses.get(search.label)!;
    try {
      const { ids, total, complete } = await sweepIds(g, search);
      const now = new Date().toISOString();
      const fresh: string[] = [];
      for (const id of ids) {
        const t = g.listings.get(id);
        if (!t || t.status === "sold") fresh.push(id);
        else if (t.status === "listed") {
          t.lastSeen = now;
          if (!t.searches.includes(search.label)) t.searches.push(search.label);
        }
      }
      const { admit, paused, atCapacity: full } = admitNewListings(fresh, total, listedCount());
      setCapacity(full);
      const fetched = await client.fetchListings(g.game, admit);
      fetched.forEach((l) => l && record(g, l, now, search.label));
      status.total = total;
      log(
        `${g.name} sweep "${search.label}": ${ids.size} of ${total} found${complete ? "" : " (incomplete)"}, ${admit.length} new` +
          (paused ? ` - PAUSED: ${paused}` : fresh.length > admit.length ? ` - ${fresh.length - admit.length} skipped, at the tracking limit` : "")
      );
    } catch (e) {
      log(`${g.name} sweep "${search.label}" failed: ${(e as Error).message}`);
      if (e instanceof TradeApiError && e.status === 403) throw e;
    }
  }

  async function check(g: GameRun, ids: string[]) {
    const fetched = await client.fetchListings(g.game, ids);
    const now = new Date().toISOString();
    const sold: TrackedListing[] = [];
    ids.forEach((id, i) => {
      const l = fetched[i];
      const t = g.listings.get(id)!;
      if (l) record(g, l, now);
      else {
        const ended = recordMissing(t, now);
        if (ended) sold.push(ended);
      }
    });
    archive(g, sold);
  }

  /** Re-reads the pause switches every CONTROL_POLL_MINUTES. */
  function pollControl() {
    if (Date.now() - lastControlRead < CONTROL_POLL_MINUTES * 60 * 1000) return;
    lastControlRead = Date.now();
    const next = readControl();
    if (!next) return;
    control = next;
    for (const g of runs) applyControl(g, control);
  }

  let nextCheckGame = 0;
  try {
    // Once per run, every listing each search matches (see sweepIds); discovery then keeps up.
    // The switches are re-read before each sweep too: a first run's sweeps can take many minutes.
    for (const g of runs) {
      for (const search of searchable(g)) {
        if (stopping || Date.now() >= deadline) break;
        pollControl();
        if (!searchable(g).some((s) => s.label === search.label)) continue;
        await sweep(g, search);
      }
    }
    while (!stopping && Date.now() < deadline) {
      pollControl();
      const active = runs.filter(running);
      if (!active.some(hasWork)) {
        log(runs.some((g) => g.state.pausedAt) ? "nothing left to run (paused) - stopping early" : "nothing to track - stopping early");
        break;
      }
      let didWork = false;
      for (const g of active) {
        for (const search of searchable(g)) {
          if (stopping || Date.now() >= deadline) break;
          const status = g.statuses.get(search.label)!;
          const dueAt = status.lastRun ? Date.parse(status.lastRun) + (status.intervalMinutes ?? DISCOVERY_MINUTES) * 60 * 1000 : 0;
          if (Date.now() >= dueAt) {
            await discover(g, search);
            didWork = true;
          }
        }
      }
      // One batch per loop, taking turns between the games that have one due, so neither starves
      // the other of the shared fetch budget.
      for (let k = 0; k < active.length && !stopping; k++) {
        const g = active[(nextCheckGame + k) % active.length];
        const due = listingsDueForCheck(g.listings.values(), new Date().toISOString(), 10);
        if (due.length === 0) continue;
        nextCheckGame = (nextCheckGame + k + 1) % active.length;
        try {
          await check(g, due);
        } catch (e) {
          // Still failing after the client's retries: skip this batch (it stays due) and carry on,
          // rather than ending a 5.5-hour run. A 403 means this IP is blocked - stop.
          if (e instanceof TradeApiError && e.status === 403) throw e;
          log(`${g.name} check failed, retrying later: ${(e as Error).message.slice(0, 120)}`);
          await new Promise((r) => setTimeout(r, IDLE_SLEEP_MS));
        }
        didWork = true;
        break;
      }
      for (const g of active) archive(g, settleListings(g.listings.values(), new Date().toISOString()));
      if (Date.now() - lastSave >= saveEveryMs) {
        for (const g of runs) save(g);
        lastSave = Date.now();
        if (Date.now() - lastPublish >= publishEveryMs) {
          publish();
          lastPublish = Date.now();
        }
      }
      if (!didWork) await new Promise((r) => setTimeout(r, Math.min(IDLE_SLEEP_MS, Math.max(0, deadline - Date.now()))));
    }
  } finally {
    for (const g of runs) {
      if (running(g)) archive(g, settleListings(g.listings.values(), new Date().toISOString()));
      save(g);
      const counts = { listed: 0, sold: 0, unsold: 0 };
      for (const t of g.listings.values()) counts[t.status]++;
      if (g.listings.size > 0 || g.statuses.size > 0) {
        log(`${g.name} saved: ${counts.listed} listed, ${counts.sold} sold, ${counts.unsold} unsold (last ${STATE_DAYS_LABEL})`);
      }
    }
    log(`sales that came back this run: ${relistCounts.reopened} pulled and relisted (not sales), ${relistCounts.resold} resold`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
