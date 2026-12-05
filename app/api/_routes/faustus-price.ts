import { jsonResponse } from "@/lib/api-response";
import { getFaustusPrice } from "@/lib/faustus";
import { CURRENT_LEAGUE } from "@/lib/league-recency";
import { GAMES, parseGame } from "@/lib/games";
import { getPoe2ExchangePrice } from "@/lib/poe2-exchange";

// A plain read - deliberately a Route Handler rather than a Server Action; see the comment in
// app/api/_routes/past-league-simulation.ts for why. Backs the flip-suggestions table's on-demand
// "Faustus Price" button - fetched only when clicked, rather than upfront for every row, since most
// rows already have a poe.ninja price and never need this at all.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const name = searchParams.get("name");
  if (!name) {
    return jsonResponse({ error: "name is required" }, request, { status: 400 });
  }

  // PoE 2: the same GGG exchange, its own name map and Exalted pricing (lib/poe2-exchange.ts).
  const price =
    parseGame(searchParams.get("game")) === "poe2"
      ? await getPoe2ExchangePrice(name, GAMES.poe2.currentLeague)
      : await getFaustusPrice(name, CURRENT_LEAGUE);
  if (!price) {
    return jsonResponse(
      { error: "No Faustus (Currency Exchange) price available for this item right now." },
      request,
      { status: 404 }
    );
  }

  return jsonResponse(price, request);
}
