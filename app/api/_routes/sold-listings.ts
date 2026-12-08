import { cachedJsonResponse } from "@/lib/api-response";
import { parseGame } from "@/lib/games";
import { getSoldListings } from "@/lib/sold-listings";

// The tracker's published file for ?game= (poe1 default) plus today's currency rates and the pause
// switches; same TTL as getSoldListings's own cache.
export async function GET(request: Request) {
  const game = parseGame(new URL(request.url).searchParams.get("game"));
  return cachedJsonResponse(`sold-listings:${game}`, 5 * 60 * 1000, request, () => getSoldListings(game));
}
