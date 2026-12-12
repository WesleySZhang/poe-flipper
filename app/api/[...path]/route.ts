import * as divinationFlips from "../_routes/divination-flips";
import * as dustValue from "../_routes/dust-value";
import * as faustusPrice from "../_routes/faustus-price";
import * as faustusSpreads from "../_routes/faustus-spreads";
import * as flipSuggestionCurve from "../_routes/flip-suggestion-curve";
import * as flipSuggestions from "../_routes/flip-suggestions";
import * as flipSuggestionsPrecomputed from "../_routes/flip-suggestions-precomputed";
import * as itemDetail from "../_routes/item-detail";
import * as itemNames from "../_routes/item-names";
import * as itemSearch from "../_routes/item-search";
import * as login from "../_routes/login";
import * as pastLeagueSimulation from "../_routes/past-league-simulation";
import * as predictItem from "../_routes/predict-item";
import * as priceHistory from "../_routes/price-history";
import * as soldListings from "../_routes/sold-listings";
import * as tradingHours from "../_routes/trading-hours";

/**
 * Every /api/* endpoint, in ONE Route Handler. Vercel deploys each route as its own serverless
 * function, and the Hobby plan allows 12 per deployment: with 15 API routes plus the item pages the
 * build failed (2026-12-03). The handlers themselves are unchanged in app/api/_routes/ (the leading
 * underscore keeps Next from routing that folder), keyed here by their old path, so every URL
 * stays the same. A new endpoint: add its file there and a line below.
 */
type Handler = (request: Request) => Response | Promise<Response>;
interface RouteModule {
  GET?: Handler;
  POST?: Handler;
}

const ROUTES: Record<string, RouteModule> = {
  "divination-flips": divinationFlips,
  "dust-value": dustValue,
  "faustus-price": faustusPrice,
  "faustus-spreads": faustusSpreads,
  "flip-suggestion-curve": flipSuggestionCurve,
  "flip-suggestions": flipSuggestions,
  "flip-suggestions/precomputed": flipSuggestionsPrecomputed,
  "item-detail": itemDetail,
  "item-names": itemNames,
  "item-search": itemSearch,
  login,
  "past-league-simulation": pastLeagueSimulation,
  "predict-item": predictItem,
  "price-history": priceHistory,
  "sold-listings": soldListings,
  "trading-hours": tradingHours,
};

async function dispatch(method: "GET" | "POST", request: Request, path: string[]): Promise<Response> {
  const route = ROUTES[path.join("/")];
  if (!route) return Response.json({ error: "not found" }, { status: 404 });
  const handler = route[method];
  if (!handler) return Response.json({ error: "method not allowed" }, { status: 405 });
  return handler(request);
}

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return dispatch("GET", request, (await params).path);
}

export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return dispatch("POST", request, (await params).path);
}
