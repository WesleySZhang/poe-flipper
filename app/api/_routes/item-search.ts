import { jsonResponse } from "@/lib/api-response";
import { searchItems } from "@/lib/item-search";
import { CURRENT_LEAGUE } from "@/lib/league-recency";
import { parseGame } from "@/lib/games";

const MAX_RESULTS = 8;
const MAX_QUERY_LENGTH = 60;

// A plain read - deliberately a Route Handler rather than a Server Action; see the comment in
// app/api/_routes/past-league-simulation.ts for why. Powers the header's global search (components/global-search.tsx).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q") ?? "";
  if (!q.trim() || q.length > MAX_QUERY_LENGTH) return jsonResponse([], request);
  // `game` = the site-wide game (lib/use-game.ts); without it, both games are searched.
  const game = params.has("game") ? parseGame(params.get("game") ?? undefined) : undefined;
  return jsonResponse(await searchItems(CURRENT_LEAGUE, q, MAX_RESULTS, game), request);
}
