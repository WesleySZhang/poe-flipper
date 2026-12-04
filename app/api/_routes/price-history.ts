import { jsonResponse } from "@/lib/api-response";
import { getCurrencyPriceHistory, getItemPriceHistory } from "@/lib/price-history";
import { parseGame } from "@/lib/games";

// A plain read - deliberately a Route Handler rather than a Server Action; see the comment in
// app/api/_routes/past-league-simulation.ts for why.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category");
  const name = searchParams.get("name");
  const variant = searchParams.get("variant") || undefined;
  const game = parseGame(searchParams.get("game"));

  if (category !== "currency" && category !== "item") {
    return jsonResponse({ error: "category must be 'currency' or 'item'" }, request, { status: 400 });
  }
  if (!name) {
    return jsonResponse({ error: "name is required" }, request, { status: 400 });
  }

  // Unlike predict-item, an empty result here is a normal, unremarkable state (an item that never
  // existed in any past league) rather than a user-facing error - the chart just renders its own
  // "no historical data" message for an empty array.
  const series =
    category === "currency" ? await getCurrencyPriceHistory(name, game) : await getItemPriceHistory(name, variant, game);
  return jsonResponse(series, request);
}
