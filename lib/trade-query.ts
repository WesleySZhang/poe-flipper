import { gunzipSync, gzipSync } from "node:zlib";
import type { Game } from "./games";

/**
 * Trade site search links -> the query they run, for the sold listing tracker
 * (scripts/track-sold-listings.ts). Server/script only (node:zlib).
 *
 * A link copied from the trade site is `/trade/search/<League>/<id>`, where the id is the query
 * itself: gzipped JSON, base64url ("H4sI..." is gzip's header). The API can't look an id up
 * (GET /api/trade/search/<League>/<id> is a 404), so decoding it locally is the only way - and it
 * costs no request. Links this app builds put the JSON in `?q=` instead (lib/trade-site.ts).
 */
export type TradeQuery = Record<string, unknown> & {
  status?: { option: string };
  filters?: Record<string, { filters?: Record<string, unknown>; disabled?: boolean }>;
};

const GZIP_BASE64_PREFIX = "H4sI";

/** Which game a link is for: PoE2's trade site is /trade2/search/poe2/<League>/<id>. */
export function parseTradeSearchUrl(url: string): { game: Game; league: string; query: TradeQuery } {
  const parsed = new URL(url);
  const match = parsed.pathname.match(/\/trade(2)?\/search\/(?:(poe2)\/)?([^/]+)(?:\/([^/]+))?\/?$/);
  if (!match || Boolean(match[1]) !== Boolean(match[2])) throw new Error(`Not a trade site search link: ${url}`);
  const game: Game = match[1] ? "poe2" : "poe1";
  const league = decodeURIComponent(match[3]);
  const q = parsed.searchParams.get("q");
  if (q) {
    const json = JSON.parse(q) as { query?: TradeQuery } & TradeQuery;
    return { game, league, query: json.query ?? json };
  }
  const id = match[4];
  if (!id) throw new Error(`Link has no search in it: ${url}`);
  if (!id.startsWith(GZIP_BASE64_PREFIX)) {
    throw new Error(`Can't read this search id (${id}) - copy the link again from the trade site: ${url}`);
  }
  return { game, league, query: JSON.parse(gunzipSync(Buffer.from(id, "base64url")).toString("utf8")) as TradeQuery };
}

/** The link form the trade site itself uses - for the tracker's own default searches. */
export function tradeSearchUrlForQuery(league: string, query: TradeQuery, game: Game = "poe1"): string {
  const id = gzipSync(Buffer.from(JSON.stringify(query))).toString("base64url");
  const base = game === "poe2" ? "https://www.pathofexile.com/trade2/search/poe2" : "https://www.pathofexile.com/trade/search";
  return `${base}/${encodeURIComponent(league)}/${id}`;
}

// The trade site's listing-age options, shortest first. The tracker keeps a link's own age filter
// when it's a week or less, else caps it at a week.
const INDEXED_OPTIONS = ["1hour", "3hours", "12hours", "1day", "3days", "1week"];
export const TRACKER_MAX_LISTING_AGE = "1week";

/**
 * The tracker's rules on top of a link's own filters: instant buyout only (status `securable`) and
 * listed in the last week. Instant buyout rules out offline sellers and bait (weeks-old 1c
 * listings): its price is what a buyer really pays, and the seller needn't be online. Everything
 * else - including any price range - is the link's; lib/sold-tracker.ts's limits keep the volume in
 * check.
 */
export function applyTrackerRules(query: TradeQuery): TradeQuery {
  const filters = { ...(query.filters ?? {}) };
  const trade = { ...(filters.trade_filters ?? {}), disabled: false };
  const tradeFilters = { ...(trade.filters ?? {}) };
  const indexed = (tradeFilters.indexed as { option?: string } | undefined)?.option;
  tradeFilters.indexed = { option: indexed && INDEXED_OPTIONS.includes(indexed) ? indexed : TRACKER_MAX_LISTING_AGE };
  trade.filters = tradeFilters;
  filters.trade_filters = trade;
  return { ...query, status: { option: "securable" }, filters };
}

/** The query limited to listings from the last `age` (an INDEXED_OPTIONS value) - never wider than
 *  the query's own age filter. */
export function withListingAge(query: TradeQuery, age: string): TradeQuery {
  const trade = query.filters?.trade_filters ?? {};
  const current = (trade.filters?.indexed as { option?: string } | undefined)?.option;
  const narrower = current && INDEXED_OPTIONS.indexOf(current) !== -1 && INDEXED_OPTIONS.indexOf(current) < INDEXED_OPTIONS.indexOf(age) ? current : age;
  return {
    ...query,
    filters: { ...query.filters, trade_filters: { ...trade, filters: { ...trade.filters, indexed: { option: narrower } } } },
  };
}

/** A short label for a link with none: the item name or base type it searches for. */
export function describeQuery(query: TradeQuery): string | undefined {
  const name = typeof query.name === "string" ? query.name : undefined;
  const type = typeof query.type === "string" ? query.type : undefined;
  return name ?? type;
}
