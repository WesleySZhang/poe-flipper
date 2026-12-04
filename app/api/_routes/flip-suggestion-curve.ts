import { jsonResponse } from "@/lib/api-response";
import { getPrecomputedPredictionCurve, getPrecomputedPredictionsFile } from "@/lib/precomputed-predictions";
import { getLiveFlipSuggestionCurve } from "@/lib/flip-suggestions";
import { currentLeagueDay } from "@/lib/league-day";
import { GAMES, parseGame } from "@/lib/games";

// One item's predicted price at every duration from CURVE_MIN_DURATION_DAYS to
// CURVE_MAX_DURATION_DAYS (lib/flip-suggestions.ts) - the detailed day-by-day forecast line
// components/price-history-chart.tsx draws for days 1-30, instead of a single straight segment to
// whichever one duration the "Days ahead" control happens to be set to. Fetched lazily, only when a
// row's chart is actually expanded (see components/item-history-row.tsx) - never as part of the main
// suggestions table fetch, so this never runs for rows nobody looks at.
//
// A plain read - deliberately a Route Handler rather than a Server Action; see the comment in
// app/api/_routes/past-league-simulation.ts for why.
//
// Live fallback only when the WHOLE file is unavailable (missing, or too old to shift to today), and
// then built once for every item and cached (lib/flip-suggestions.ts's getLiveFlipSuggestionCurve).
// An earlier version fell back live PER ITEM whenever an item wasn't in today's file, rerunning the
// full cross-sectional prediction for the entire catalog once per duration on every such click.
// Items missing from an existing file turned out to be common (they didn't clear some
// candidate-building threshold that day), so that was a frequently-hit, CPU-pegging stall. An item
// missing from an existing file still gets [] - components/price-history-chart.tsx then draws a
// straight segment from today's price to the selected duration's own prediction.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category");
  const historyName = searchParams.get("name");
  const variant = searchParams.get("variant") || undefined;

  if (category !== "currency" && category !== "item") {
    return jsonResponse({ error: "category must be 'currency' or 'item'" }, request, { status: 400 });
  }
  if (!historyName) {
    return jsonResponse({ error: "name is required" }, request, { status: 400 });
  }

  const game = parseGame(searchParams.get("game"));
  const { currentLeague, leagueStartDate } = GAMES[game];
  const currentDay = currentLeagueDay(leagueStartDate);
  // The day's file exists: its curve, or none for an item it doesn't have. No file (missing, or too
  // old to shift to today): every item's curve computed live once and cached
  // (getLiveFlipSuggestionCurve), so the forecast line still has its day-by-day shape.
  if (await getPrecomputedPredictionsFile(currentLeague, currentDay, game)) {
    const precomputed = await getPrecomputedPredictionCurve(currentLeague, currentDay, category, historyName, variant, game);
    return jsonResponse(precomputed ?? [], request);
  }
  const live = await getLiveFlipSuggestionCurve(currentLeague, currentDay, category, historyName, variant, game);
  return jsonResponse(live ?? [], request);
}
