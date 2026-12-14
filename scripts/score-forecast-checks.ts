/**
 * Scores the forecast-check log (scripts/record-forecast-check.ts). Arms, each a forecast of the
 * price h days later:
 *   A    daily file's price x its ratio              - the page before 2026-12-14
 *   B    daily file at the live price                - the page from 2026-12-14 (live prices)
 *   C    3-hourly file at the live price             - the page once forecasts re-run every 3 hours
 *   C0   3-hourly file at its own price
 *   flat the live price, no change                   - does the model beat doing nothing?
 * The "actual" price is the live price in the check closest to t + h days (within MATCH_WINDOW_H
 * hours). Error = |ln(forecast / actual)|, shown as %. "X beats Y" = the share of items (that both
 * forecast) where X's error was smaller, ties excluded: over 50% means X was better. PoE 2 also
 * scores against GGG's exchange price where the later check has one.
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
  r?: (number | null)[];
  p?: number | null;
  rp?: (number | null)[];
  cf?: number | null;
  cr?: (number | null)[];
  cp?: number | null;
  crp?: (number | null)[];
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

type Arm = "A" | "B" | "C" | "C0" | "flat";
const ARMS: Arm[] = ["A", "B", "C", "C0", "flat"];
const DUELS: Array<[Arm, Arm]> = [["B", "A"], ["C", "B"], ["C", "C0"], ["C", "flat"]];

const times = (price: number | null | undefined, ratios: (number | null)[] | undefined, i: number) => {
  const r = ratios?.[i];
  return price && r ? price * r : undefined;
};

/** Every arm's forecast for one logged row at horizon index i (undefined = that arm had none). */
function forecasts(row: Row, i: number): Record<Arm, number | undefined> {
  return {
    A: times(row.f, row.r, i),
    // The first checks (2026-12-14 12:30) predate p/rp: then the page was the live price x the file's ratio.
    B: row.p !== undefined ? times(row.p, row.rp, i) : times(row.l, row.r, i),
    C: times(row.cp, row.crp, i),
    C0: times(row.cf, row.cr, i),
    flat: row.l ?? undefined,
  };
}

function score(checks: Check[], horizon: number, actualOf: (r: Row) => number | null | undefined) {
  const errs: Record<Arm, number[]> = { A: [], B: [], C: [], C0: [], flat: [] };
  const duels = DUELS.map(() => ({ wins: 0, losses: 0 }));
  let pairs = 0;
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
      const actualRow = later.rows.get(row.k);
      const actual = actualRow ? actualOf(actualRow) : undefined;
      if (!actual || actual <= 0) continue;
      const f = forecasts(row, hi);
      const e: Partial<Record<Arm, number>> = {};
      for (const arm of ARMS) {
        const v = f[arm];
        if (v && v > 0) errs[arm].push((e[arm] = Math.abs(Math.log(v / actual))));
      }
      DUELS.forEach(([x, y], n) => {
        const ex = e[x];
        const ey = e[y];
        if (ex === undefined || ey === undefined) return;
        if (ex < ey) duels[n].wins++;
        else if (ey < ex) duels[n].losses++;
      });
    }
  }
  return { pairs, errs, duels };
}

function report(label: string, checks: Check[], actualOf: (r: Row) => number | null | undefined) {
  const horizons = [...new Set(checks.flatMap((c) => c.header.horizons))].sort((a, b) => a - b);
  console.log(`\n${label}`);
  const table: Record<string, Record<string, string | number>> = {};
  for (const h of horizons) {
    const s = score(checks, h, actualOf);
    const row: Record<string, string | number> = { "check pairs": s.pairs };
    for (const arm of ARMS) row[`items ${arm}`] = s.errs[arm].length;
    for (const arm of ARMS) row[`median err ${arm}`] = pct(median(s.errs[arm]));
    for (const arm of ARMS) row[`within 10% ${arm}`] = s.errs[arm].length ? pct(s.errs[arm].filter((x) => x <= Math.log(1.1)).length / s.errs[arm].length) : "-";
    DUELS.forEach(([x, y], n) => {
      const { wins, losses } = s.duels[n];
      row[`${x} beats ${y}`] = wins + losses ? pct(wins / (wins + losses)) : "-";
    });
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
    "\nA = daily forecast at the job's price (before 2026-12-14). B = daily forecast at the live price. C = 3-hourly\n" +
      "forecast at the live price. C0 = 3-hourly at its own price. flat = no change. Errors |ln(forecast/actual)| as %;\n" +
      "'X beats Y' over 50% = X was closer more often."
  );
}

main();
