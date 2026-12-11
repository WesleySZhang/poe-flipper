/**
 * The Best trading hours page's data (lib/trading-hours.ts), written under poe2/ for the
 * precompute-data branch by the daily job (.github/workflows/precompute-predictions.yml):
 *
 *   poe2/exchange-hours.jsonl.gz
 *     The last 14 days of the current league's Exalted-pair trades, one line per hour
 *     ({league, hour, items: {id: [units, exalted paid]}}). A rolling store: each run downloads only
 *     the hours it doesn't have yet (GGG's hourly file is ~1.4 MB, every league), drops hours older
 *     than 14 days or from another league (a league swap starts it again), and carries the rest.
 *   poe2/trading-hours.json
 *     The page's figures (TradingHoursFile). Empty until 7 days are collected.
 *
 * An hour is stored only once GGG has published it (200; an hour with no market in the league is
 * stored empty). A 404 (not published yet) or a failure after retries (web.poecdn.com often answers
 * 503 for older hours) isn't stored, so the next run fetches it again.
 *
 *   npx tsx --conditions=react-server scripts/precompute-poe2-trading-hours.ts
 *     [--league "Forbidden Rites"] [--now 2026-10-02T00:00:00Z]   # replay a past league
 *     [--store <file>]   # start from a local store instead of the branch's
 *     [--out <dir>]      # default poe2/
 */
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { GAMES } from "../lib/games";
import { POE2_EXCHANGE_NAME_TO_ID } from "../lib/poe2-exchange";
import { PRECOMPUTE_DATA_BRANCH } from "../lib/data-branches";
import { buildTradingHours, TRADING_HOURS_WINDOW_DAYS, windowRecords, type HourRecord } from "../lib/trading-hours";

const EXCHANGE = "https://web.poecdn.com/api/currency-exchange/poe2";
const EXALTED_ID = "Metadata/Items/Currency/CurrencyAddModToRare";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
const HOUR = 3600;
/** At most this many hours per run (a first run takes 336, ~470 MB); the rest wait for the next run. */
const MAX_FETCH = 400;
const CONCURRENCY = 4;
/** Stop starting fetches after this long, so a slow run (503s on old hours) still saves what it has
 *  well inside the workflow step's 30-minute timeout. */
const FETCH_BUDGET_MS = 20 * 60 * 1000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const league = arg("league") ?? GAMES.poe2.currentLeague;
const outDir = path.resolve(arg("out") ?? path.join(__dirname, "..", "poe2"));
const nowMs = arg("now") ? Date.parse(arg("now")!) : Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Stored = HourRecord & { league: string };

async function loadStore(): Promise<Stored[]> {
  const local = arg("store");
  let gz: Buffer | undefined;
  if (local) {
    if (fs.existsSync(local)) gz = fs.readFileSync(local);
  } else {
    const repo = process.env.PREDICTIONS_REPO ?? "WesleySZhang/poe-flipper";
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/poe2/exchange-hours.jsonl.gz`, {
        headers: { "User-Agent": USER_AGENT },
      });
      if (res.ok) gz = Buffer.from(await res.arrayBuffer());
    } catch {
      // First run, or the branch is unreachable: start empty.
    }
  }
  if (!gz) return [];
  return gunzipSync(gz)
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Stored);
}

/** The league's Exalted-pair trades in one hour; null = not published yet, or failed after retries. */
async function fetchHour(hour: number): Promise<Stored | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(`${EXCHANGE}/${hour}`, { headers: { "User-Agent": USER_AGENT } });
      if (res.status === 404) return null;
      if (res.ok) {
        const json = (await res.json()) as {
          markets: { league: string; market_pair: string[]; volume_traded: Record<string, number> }[];
        };
        const items: HourRecord["items"] = {};
        for (const m of json.markets) {
          if (m.league !== league || !m.market_pair.includes(EXALTED_ID)) continue;
          const id = m.market_pair.find((x) => x !== EXALTED_ID)!;
          const units = m.volume_traded[id] ?? 0;
          const paid = m.volume_traded[EXALTED_ID] ?? 0;
          if (units > 0 && paid > 0) items[id] = [units, paid];
        }
        return { league, hour, items };
      }
    } catch {
      // Network error: retry like a 5xx.
    }
    await sleep(2000 * 2 ** Math.min(attempt, 4));
  }
  return null;
}

async function main() {
  const nowHour = Math.floor(nowMs / 1000 / HOUR) * HOUR;
  // Not before the league's start date (00:00 UTC that day; its first hours just have no market).
  const leagueStart = league === GAMES.poe2.currentLeague ? Date.parse(`${GAMES.poe2.leagueStartDate}T00:00:00Z`) / 1000 : 0;
  const from = Math.max(nowHour - TRADING_HOURS_WINDOW_DAYS * 24 * HOUR + HOUR, leagueStart);

  const stored = (await loadStore()).filter((r) => r.league === league && r.hour >= from && r.hour <= nowHour);
  const have = new Set(stored.map((r) => r.hour));
  const missing: number[] = [];
  for (let h = nowHour; h >= from; h -= HOUR) if (!have.has(h)) missing.push(h); // newest first
  const toFetch = missing.slice(0, MAX_FETCH);
  console.log(`${league}: ${stored.length} hours stored, ${missing.length} missing, fetching ${toFetch.length}.`);

  let next = 0;
  let unpublished = 0;
  const deadline = Date.now() + FETCH_BUDGET_MS;
  const fetched: Stored[] = [];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < toFetch.length && Date.now() < deadline) {
        const hour = toFetch[next++];
        const r = await fetchHour(hour);
        if (r) fetched.push(r);
        else unpublished++;
      }
    })
  );
  const skipped = toFetch.length - next;
  console.log(
    `Fetched ${fetched.length} hours; ${unpublished} not published or failed${skipped ? `, ${skipped} left for the time budget` : ""} (retried next run).`
  );

  const records = [...stored, ...fetched].sort((a, b) => a.hour - b.hour);
  const names = Object.fromEntries(Object.entries(POE2_EXCHANGE_NAME_TO_ID).map(([name, id]) => [id, name]));
  const ids = new Set(records.flatMap((r) => Object.keys(r.items)));
  const unnamed = [...ids].filter((id) => !names[id]).length;
  if (unnamed) console.log(`${unnamed} traded ids have no name in lib/poe2-exchange.ts's POE2_EXCHANGE_NAME_TO_ID - skipped.`);

  const file = buildTradingHours(windowRecords(records, nowHour), names, league, new Date(nowMs).toISOString());
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "exchange-hours.jsonl.gz"), gzipSync(records.map((r) => JSON.stringify(r)).join("\n") + "\n"));
  fs.writeFileSync(path.join(outDir, "trading-hours.json"), JSON.stringify(file));
  console.log(`trading-hours.json: ${file.daysCollected} days, ${file.items.length} items with a steady pattern.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
