/**
 * Scores the forecast-check log (scripts/record-forecast-check.ts): did forecasting from the live
 * price (B, what Flip Predictions shows since 2026-12-14) beat forecasting from the daily job's
 * price (A, what it showed before)?
 *
 * For each logged check at time t and horizon h, the "actual" price is the live price in the check
 * closest to t + h days (within MATCH_WINDOW_H hours). Arms:
 *   A    job price x ratio (old page)      B    the page's price x the page's ratio (new page)
 *   half halfway (geometric) between A and B - in case B overshoots      flat  live price, no change
 * Error = |ln(forecast / actual)|. "B beats A" = the share of items where B's error is smaller (ties
 * excluded). PoE 2 also scores against GGG's exchange price where the later check has one.
 *
 * Run:  npx tsx scripts/score-forecast-checks.ts [--dir <folder holding forecast-checks/>] [--game poe2]
 *       Without --dir it downloads the forecast-check-data branch (needs git and the origin remote).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execSync } from "node:child_process";

/** A later check counts as "h days later" within this many hours (PoE 1 logs every 6 hours, and
 *  GitHub starts scheduled runs late). */
const MATCH_WINDOW_H = 3.5;

interface Header {
  t: string;
  game: string;
  league: string;
  currentDay: number;
  horizons: number[];
}
interface Row {
  k: string;
  f: number | null;
  l: number | null;
  g?: number | null;
  r: (number | null)[];
  p?: number | null;
  rp?: (number | null)[];
}
interface Check {
  header: Header;
  time: number;
  rows: Map<string, Row>;
}

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};

function loadDir(): string {
  const dir = arg("--dir");
  if (dir) return dir;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forecast-checks-"));
  execSync("git fetch --depth=1 origin forecast-check-data", { stdio: "inherit" });
  execSync(`git archive FETCH_HEAD forecast-checks | tar -x -C "${tmp.replace(/\\/g, "/")}"`, { stdio: "inherit", shell: "bash" });
  return tmp;
}

function readChecks(root: string): Check[] {
  const checks: Check[] = [];
  const base = fs.existsSync(path.join(root, "forecast-checks")) ? path.join(root, "forecast-checks") : root;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".jsonl.gz")) {
        const [first, ...rest] = zlib.gunzipSync(fs.readFileSync(p)).toString("utf8").trim().split("\n");
        const header = JSON.parse(first) as Header;
        const rows = new Map<string, Row>();
        for (const line of rest) {
          const row = JSON.parse(line) as Row;
          rows.set(row.k, row);
        }
        checks.push({ header, time: Date.parse(header.t), rows });
      }
    }
  };
  walk(base);
  return checks.sort((a, b) => a.time - b.time);
}

const median = (xs: number[]) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "-");

type Arm = "A" | "B" | "half" | "flat";
const ARMS: Arm[] = ["A", "B", "half", "flat"];

function score(checks: Check[], horizon: number, actualOf: (r: Row) => number | null | undefined) {
  const errs: Record<Arm, number[]> = { A: [], B: [], half: [], flat: [] };
  let bWins = 0;
  let aWins = 0;
  let pairs = 0;
  let moved = 0; // rows where live and job prices differ by over 10%
  const movedErrs: Record<"A" | "B", number[]> = { A: [], B: [] };
  for (const c of checks) {
    const hi = c.header.horizons.indexOf(horizon);
    if (hi === -1) continue;
    const target = c.time + horizon * 24 * 3600 * 1000;
    let later: Check | undefined;
    for (const d of checks) {
      if (d.header.league !== c.header.league) continue;
      if (Math.abs(d.time - target) > MATCH_WINDOW_H * 3600 * 1000) continue;
      if (!later || Math.abs(d.time - target) < Math.abs(later.time - target)) later = d;
    }
    if (!later) continue;
    pairs++;
    for (const row of c.rows.values()) {
      const r = row.r[hi];
      const actualRow = later.rows.get(row.k);
      const actual = actualRow ? actualOf(actualRow) : undefined;
      if (!r || !row.f || !row.l || !actual || actual <= 0) continue;
      const e = (forecast: number) => Math.abs(Math.log(forecast / actual));
      const fa = row.f * r;
      const rb = row.rp ? row.rp[hi] : r;
      const fb = row.p !== undefined ? (row.p && rb ? row.p * rb : undefined) : row.l * r;
      if (!fb) continue;
      const a = e(fa);
      const b = e(fb);
      errs.A.push(a);
      errs.B.push(b);
      errs.half.push(e(Math.sqrt(fa * fb)));
      errs.flat.push(e(row.l));
      if (b < a) bWins++;
      else if (a < b) aWins++;
      if (Math.abs(Math.log(row.l / row.f)) > Math.log(1.1)) {
        moved++;
        movedErrs.A.push(a);
        movedErrs.B.push(b);
      }
    }
  }
  return { pairs, n: errs.A.length, errs, bWins, aWins, moved, movedErrs };
}

function report(label: string, checks: Check[], actualOf: (r: Row) => number | null | undefined) {
  const horizons = [...new Set(checks.flatMap((c) => c.header.horizons))].sort((a, b) => a - b);
  console.log(`\n${label}`);
  const table: Record<string, Record<string, string | number>> = {};
  for (const h of horizons) {
    const s = score(checks, h, actualOf);
    if (s.n === 0) {
      table[`${h}d`] = { "check pairs": s.pairs, items: 0 };
      continue;
    }
    const row: Record<string, string | number> = { "check pairs": s.pairs, items: s.n };
    for (const arm of ARMS) row[`median err ${arm}`] = pct(median(s.errs[arm]));
    for (const arm of ARMS) row[`within 10% ${arm}`] = pct(s.errs[arm].filter((x) => x <= Math.log(1.1)).length / s.n);
    row["B beats A"] = pct(s.bWins / Math.max(1, s.bWins + s.aWins));
    row["moved >10%"] = s.moved;
    row["moved: median err A"] = pct(median(s.movedErrs.A));
    row["moved: median err B"] = pct(median(s.movedErrs.B));
    table[`${h}d`] = row;
  }
  // One row per horizon, transposed so it fits a terminal.
  const metrics = [...new Set(Object.values(table).flatMap((r) => Object.keys(r)))];
  const out: Record<string, Record<string, string | number>> = {};
  for (const m of metrics) {
    out[m] = {};
    for (const [h, r] of Object.entries(table)) out[m][h] = r[m] ?? "";
  }
  console.table(out);
}

function main() {
  const checks = readChecks(loadDir());
  const onlyGame = arg("--game");
  const games = [...new Set(checks.map((c) => c.header.game))].filter((g) => !onlyGame || g === onlyGame);
  if (checks.length === 0) {
    console.log("No checks logged yet.");
    return;
  }
  for (const game of games) {
    const mine = checks.filter((c) => c.header.game === game);
    const first = mine[0].header.t;
    const last = mine[mine.length - 1].header.t;
    console.log(`\n=== ${game}: ${mine.length} checks, ${first} to ${last}`);
    report("Actual = later live poe.ninja price", mine, (r) => r.l);
    if (game === "poe2") report("Actual = later GGG exchange price (exchange items that traded)", mine, (r) => r.g);
  }
  console.log(
    "\nErrors are |ln(forecast/actual)| shown as %. A = job price x ratio (old page), B = live price x ratio (new page),\n" +
      "half = halfway between, flat = live price, no change. B beats A = share of items where B was closer."
  );
}

main();
