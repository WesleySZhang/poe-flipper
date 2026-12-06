import { jsonResponse } from "@/lib/api-response";
import { getFaustusSpreads } from "@/lib/faustus";
import { GAMES, parseGame } from "@/lib/games";
import { CURRENT_LEAGUE } from "@/lib/league-recency";
import { getPoe2ExchangeFlips } from "@/lib/poe2-exchange";

// A plain read - deliberately a Route Handler rather than a Server Action; see the comment in
// app/api/_routes/past-league-simulation.ts for why. Backs the Currency Exchange Flip page - unlike the flip
// suggestions table, this has no per-day scenario parameter: the exchange data is always "the last
// closed hour", so there's nothing to project, only the current, live spread.
// ?game=poe2 returns PoE 2's cross-market flips instead (a different shape: lib/poe2-exchange.ts).
export async function GET(request: Request) {
  const game = parseGame(new URL(request.url).searchParams.get("game"));
  if (game === "poe2") return jsonResponse(await getPoe2ExchangeFlips(GAMES.poe2.currentLeague), request);
  const spreads = await getFaustusSpreads(CURRENT_LEAGUE);
  return jsonResponse(spreads, request);
}
