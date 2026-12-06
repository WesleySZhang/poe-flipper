import { upstreamSignal } from "@/lib/upstream-timeout";
import { PRECOMPUTE_DATA_BRANCH } from "./data-branches";
import { getPoe2Prices, type Poe2Price, type Poe2Prices } from "./poe2-ninja";

/**
 * Path of Exile 2's daily price snapshot - the PoE2 counterpart of lib/price-snapshot.ts. The daily
 * job (scripts/precompute-poe2-prices.ts) writes poe.ninja's whole PoE2 price map, in Exalted, to
 * poe2/prices.json on the precompute-data branch; the item page and the header search read it back
 * instead of calling poe.ninja, falling back to a live fetch when it's missing, from another league
 * or over a day and a half old. Never throws.
 */

interface SnapshotPrice {
  c: number; // Exalted
  t: string; // poe.ninja type
  s?: Array<number | null>; // sparkline
  n?: number; // listings (uniques)
  d?: string; // poe.ninja detailsId
}

export interface Poe2PriceSnapshot {
  league: string;
  fetchedAt: string;
  /** Exalted per Divine. */
  divineRate: number;
  currency: Record<string, SnapshotPrice>;
  items: Record<string, SnapshotPrice>;
}

const DEFAULT_REPO = "WesleySZhang/poe-flipper";
const DATA_FILE_PATH = "poe2/prices.json";
const USER_AGENT = "poe-flipper/0.1.0 (personal, non-commercial; unaffiliated with GGG)";
// Same freshness rules as PoE1's snapshot (lib/price-snapshot.ts).
const MAX_SNAPSHOT_AGE_MS = 36 * 60 * 60 * 1000;
const CACHE_TTL_MS = 30 * 60 * 1000;

const pack = (p: Poe2Price): SnapshotPrice => ({ c: p.chaosValue, t: p.type, s: p.spark, n: p.sellerCount, d: p.detailsId });
const unpack = (p: SnapshotPrice): Poe2Price => ({ chaosValue: p.c, type: p.t, spark: p.s, sellerCount: p.n, detailsId: p.d });

export function buildPoe2PriceSnapshot(league: string, prices: Poe2Prices): Poe2PriceSnapshot {
  return {
    league,
    fetchedAt: new Date().toISOString(),
    divineRate: prices.divineRate ?? 0,
    currency: Object.fromEntries(Array.from(prices.currency, ([name, p]) => [name, pack(p)])),
    items: Object.fromEntries(Array.from(prices.items, ([key, p]) => [key, pack(p)])),
  };
}

function isSnapshot(value: unknown): value is Poe2PriceSnapshot {
  const v = value as Partial<Poe2PriceSnapshot> | null;
  return (
    !!v &&
    typeof v.league === "string" &&
    typeof v.fetchedAt === "string" &&
    typeof v.divineRate === "number" &&
    !!v.currency &&
    typeof v.currency === "object" &&
    !!v.items &&
    typeof v.items === "object"
  );
}

let cache: { data: Poe2PriceSnapshot | null; expiresAt: number } | undefined;
let inFlight: Promise<Poe2PriceSnapshot | null> | undefined;

async function fetchSnapshot(): Promise<Poe2PriceSnapshot | null> {
  if (cache && cache.expiresAt > Date.now()) return cache.data;
  inFlight ??= (async () => {
    let data: Poe2PriceSnapshot | null = null;
    try {
      const repo = process.env.PREDICTIONS_REPO ?? DEFAULT_REPO;
      const res = await fetch(`https://raw.githubusercontent.com/${repo}/${PRECOMPUTE_DATA_BRANCH}/${DATA_FILE_PATH}`, {
        headers: { "User-Agent": USER_AGENT },
        signal: upstreamSignal(),
      });
      if (res.ok) {
        const parsed: unknown = await res.json();
        if (isSnapshot(parsed)) data = parsed;
      }
    } catch {
      // Network error / malformed JSON - callers fall back to live poe.ninja.
    }
    cache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
    inFlight = undefined;
    return data;
  })();
  return inFlight;
}

const unpacked = new WeakMap<Poe2PriceSnapshot, Poe2Prices>();

/** The snapshot's prices when it's usable for `league`, else a live poe.ninja fetch. */
export async function getPoe2PricesPreferSnapshot(league: string): Promise<Poe2Prices> {
  const snapshot = await fetchSnapshot();
  const usable =
    snapshot && snapshot.league === league && Date.now() - Date.parse(snapshot.fetchedAt) <= MAX_SNAPSHOT_AGE_MS;
  if (!usable) return getPoe2Prices(league);
  let prices = unpacked.get(snapshot);
  if (!prices) {
    prices = {
      currency: new Map(Object.entries(snapshot.currency).map(([name, p]) => [name, unpack(p)])),
      items: new Map(Object.entries(snapshot.items).map(([key, p]) => [key, unpack(p)])),
      divineRate: snapshot.divineRate || undefined,
    };
    unpacked.set(snapshot, prices);
  }
  return prices;
}
