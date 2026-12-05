import { jsonResponse } from "@/lib/api-response";
import { parseGame } from "@/lib/games";
import { getKnownNames } from "@/lib/growth-ratios";
import { formatItemDisplayName } from "@/lib/poe-ninja";

// A plain read - deliberately a Route Handler rather than a Server Action; see the comment in
// app/api/_routes/past-league-simulation.ts for why. Powers the current-league tester's item picker.
export async function GET(request: Request) {
  const names = await getKnownNames(parseGame(new URL(request.url).searchParams.get("game")));
  // Precomputed here (server-side, where lib/poe-ninja.ts is already used) rather than in the
  // client picker, so the client bundle never needs to import that module at all.
  return jsonResponse(
    names.map((n) => ({ ...n, displayName: formatItemDisplayName(n.name, n.variant) })),
    request
  );
}
