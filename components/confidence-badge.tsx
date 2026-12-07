"use client";

import { Badge } from "@/components/ui/badge";
import { confidenceTier, describeConfidence, formatConfidence } from "@/lib/confidence";

/** Badge variant per tier. High gets the highlighter, the app's one colour for "this is the
 *  opportunity" (see components/change-value.tsx); the rest stay gray and outlined. Red is
 *  reserved for warnings. */
const TIER_VARIANT = {
  high: "highlight",
  medium: "secondary",
  low: "outline",
} as const;

/**
 * How reliably a prediction's item has gained in past leagues - see lib/confidence.ts. Rendered as
 * a tier rather than a bare number because the score is a heuristic ranking, not a probability;
 * the exact number and what it's based on live in the hover text.
 */
export function ConfidenceBadge({
  score,
  upFraction,
  leagueCount,
  forecastSpread,
  thinMarket,
}: {
  score: number | undefined;
  upFraction: number | undefined;
  leagueCount: number;
  /** See lib/confidence.ts's describeConfidence - a distinct "how sure is the model of THIS number" signal,
   *  appended to the hover text rather than blended into the badge/score itself. */
  forecastSpread?: number;
  /** Rated Low because the current price rests on too little trading - see FlipSuggestion.thinMarket. */
  thinMarket?: boolean;
}) {
  const title = describeConfidence(score, upFraction, leagueCount, forecastSpread, thinMarket);
  if (score === undefined) {
    return (
      <span className="text-muted-foreground" title={title}>
        {formatConfidence(score)}
      </span>
    );
  }
  return (
    <Badge variant={TIER_VARIANT[confidenceTier(score)]} title={title}>
      {formatConfidence(score)}
    </Badge>
  );
}
