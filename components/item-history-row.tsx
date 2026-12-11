"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ExternalLink } from "lucide-react";
import { cn } from "cn";
import { TableCell, TableRow } from "@/components/ui/table";
import { TradeSiteLink } from "@/components/trade-site-link";
import { PriceHistoryChart, type PriceHistoryFetchState } from "@/components/price-history-chart";
import { activeRatio, type PriceUnit } from "@/lib/price-unit";
import { itemPagePath, wikiUrl, type Game } from "@/lib/games";
import type { LeagueSeries } from "@/lib/price-history";
import type { PredictionCurvePoint } from "@/lib/flip-suggestions";

type CurveFetchState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "loaded"; points: PredictionCurvePoint[] };

interface UseItemHistoryExpandArgs {
  category: "currency" | "item";
  /** Raw, pre-display-formatting name the price-history API keys on - see FlipSuggestion.historyName. */
  historyName: string;
  variant?: string;
  /** When true, also fetches this item's full day-1-30 predicted curve on expand (see
   *  app/api/_routes/flip-suggestion-curve.ts) so the chart draws a detailed forecast line instead of
   *  a single straight segment to targetDay - see PriceHistoryChart's predictedCurve prop. Only
   *  meaningful for a row that's pricing TODAY's real league day against TODAY's live prices (the
   *  curve endpoint always answers for "today"); the mirage simulator's replayed-history rows leave
   *  this unset and keep the plain two-point line. */
  fetchPredictedCurve?: boolean;
  priceUnit: PriceUnit;
  /** Which game's history and forecast curve to fetch (lib/games.ts); PoE1 by default. */
  game?: Game;
  /** Divides the history's base-currency values - PoE 2's Chaos view (lib/use-poe2-chaos-rate.ts). */
  baseDivisor?: number;
}

/**
 * Owns the expand/fetch state for one item's price-history chart - split out of ItemHistoryRow so
 * both the desktop table row and the mobile card (components/item-history-card.tsx) can drive the
 * same chart from the same lazy-fetched data, without duplicating the fetch logic in two places.
 * One hook call per item, same reasoning as FaustusPriceButton: React hooks need a component
 * instance per row, not an inline call inside a .map() callback.
 */
export function useItemHistoryExpand({
  category,
  historyName,
  variant,
  fetchPredictedCurve,
  priceUnit,
  game = "poe1",
  baseDivisor = 1,
}: UseItemHistoryExpandArgs) {
  const [expanded, setExpanded] = useState(false);
  // Sticks at true forever once expanded once - the chart stays mounted after that (see callers)
  // so collapsing can play a closing animation instead of vanishing instantly, and re-expanding
  // doesn't need a fresh "grow from nothing" transition every time.
  const [hasExpandedOnce, setHasExpandedOnce] = useState(false);
  const [state, setState] = useState<PriceHistoryFetchState | undefined>();
  const [curveState, setCurveState] = useState<CurveFetchState | undefined>();

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (next) setHasExpandedOnce(true);
    // Fetch once per row, on first expand - cached across collapse/re-expand like FaustusPriceButton
    // does, except a failed fetch is retried on the next expand rather than staying stuck on error.
    if (next && (state === undefined || state.status === "error")) {
      setState({ status: "loading" });
      const params = new URLSearchParams({ category, name: historyName });
      if (variant) params.set("variant", variant);
      if (game !== "poe1") params.set("game", game);
      fetch(`/api/price-history?${params}`)
        .then((res) => {
          if (!res.ok) throw new Error("price-history request failed");
          return res.json() as Promise<LeagueSeries[]>;
        })
        .then((series) => setState({ status: "loaded", series }))
        .catch(() => setState({ status: "error" }));
    }
    // Same lazy-fetch-once-cached-on-error-retry pattern as price-history above, just a separate
    // request/cache - the two are independent data sources that happen to land on the same chart.
    if (next && fetchPredictedCurve && (curveState === undefined || curveState.status === "error")) {
      setCurveState({ status: "loading" });
      const params = new URLSearchParams({ category, name: historyName });
      if (variant) params.set("variant", variant);
      if (game !== "poe1") params.set("game", game);
      fetch(`/api/flip-suggestion-curve?${params}`)
        .then((res) => {
          if (!res.ok) throw new Error("flip-suggestion-curve request failed");
          return res.json() as Promise<PredictionCurvePoint[]>;
        })
        .then((points) => setCurveState({ status: "loaded", points }))
        .catch(() => setCurveState({ status: "error" }));
    }
  }

  // Growth ratios in the active priceUnit; the chart applies them to today's price (see its
  // predictedCurve prop). A null ratio (the item wasn't priceable at that duration, see
  // lib/flip-suggestions.ts's PredictionCurvePoint) becomes undefined, which the chart skips.
  const predictedCurve =
    curveState?.status === "loaded"
      ? curveState.points.map((p) => ({
          durationDays: p.durationDays,
          ratio: p.ratio === null ? undefined : activeRatio(p.ratio, p.ratioDivine ?? undefined, priceUnit),
        }))
      : undefined;

  const shownState = useMemo<PriceHistoryFetchState | undefined>(
    () =>
      state?.status === "loaded" && baseDivisor !== 1
        ? {
            status: "loaded",
            series: state.series.map((s) => ({
              ...s,
              points: s.points.map((p) => ({ ...p, chaosValue: p.chaosValue / baseDivisor })),
            })),
          }
        : state,
    [state, baseDivisor]
  );

  return { expanded, hasExpandedOnce, state: shownState, predictedCurve, toggle };
}

interface ItemHistoryRowProps {
  /** The name shown in the Item cell - already formatted with any variant suffix. */
  displayName: string;
  category: "currency" | "item";
  /** Raw, pre-display-formatting name the price-history API keys on - see FlipSuggestion.historyName. */
  historyName: string;
  variant?: string;
  currentDay: number;
  /** currentDay + the prediction's duration - see PriceHistoryChart's targetDay prop. */
  targetDay?: number;
  /** Already resolved to the active priceUnit - see PriceHistoryChart's matching props. Both (and
   *  targetDay) are required to draw the dashed "Predicted" line at all. */
  currentValue?: number;
  predictedValue?: number;
  /** When true, also fetches this item's full day-1-30 predicted curve on expand (see
   *  app/api/_routes/flip-suggestion-curve.ts) so the chart draws a detailed forecast line instead of
   *  a single straight segment to targetDay - see PriceHistoryChart's predictedCurve prop. Only
   *  meaningful for a row that's pricing TODAY's real league day against TODAY's live prices (the
   *  curve endpoint always answers for "today"); the mirage simulator's replayed-history rows leave
   *  this unset and keep the plain two-point line. */
  fetchPredictedCurve?: boolean;
  priceUnit: PriceUnit;
  /** Total column count of the table this row lives in, so the expanded chart row can span all of them. */
  colSpan: number;
  /** Every other <TableCell> in the summary row (Category, Current, Predicted, ...), unchanged. */
  children: React.ReactNode;
  /** Default true. Set false for a page whose ranking isn't trend-based at all (Currency Exchange
   *  Flip, Divination Card Flips - both price off the current market snapshot, not history), so the
   *  row is just a static summary: no click-to-expand chart, no chevron, no cursor-pointer/hover
   *  affordance. The name link and poewiki link are unaffected either way. */
  expandable?: boolean;
  /** An official trade site search for this item (lib/trade-site.ts) - only for items not on the
   *  Currency Exchange; shown as an icon after the poewiki link. */
  tradeUrl?: string;
  /** PoE1 by default. A PoE2 row fetches PoE2's history and links to the PoE2 item page and poe2wiki. */
  game?: Game;
  /** The league being replayed (Past league simulator) - see PriceHistoryChart's actualLeague prop. */
  actualLeague?: string;
  /** See UseItemHistoryExpandArgs.baseDivisor. */
  baseDivisor?: number;
}

/**
 * Wraps a table row with a click-to-expand chart of the item's price history across every past
 * league - see components/price-history-chart.tsx. Consolidates the Item-cell markup that used to
 * be duplicated identically in both flip-suggestions-panel.tsx and mirage-simulator-panel.tsx.
 * Desktop-table-only - components/item-history-card.tsx is the mobile-card equivalent, sharing the
 * same useItemHistoryExpand hook above.
 */
export function ItemHistoryRow({
  displayName,
  category,
  historyName,
  variant,
  currentDay,
  targetDay,
  currentValue,
  predictedValue,
  fetchPredictedCurve,
  priceUnit,
  colSpan,
  children,
  expandable = true,
  tradeUrl,
  game = "poe1",
  actualLeague,
  baseDivisor,
}: ItemHistoryRowProps) {
  const { expanded, hasExpandedOnce, state, predictedCurve, toggle } = useItemHistoryExpand({
    category,
    historyName,
    variant,
    fetchPredictedCurve,
    priceUnit,
    game,
    baseDivisor,
  });

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  }

  const nameCell = (
    <TableCell>
      <div className="flex max-w-[140px] items-center gap-1 sm:max-w-[200px] lg:max-w-[280px]">
        {/* A real link to the full per-item detail page (app/item/[category]/[key]/page.tsx) -
            deliberately distinct from the row's own click-to-expand behavior below: clicking
            the name navigates away, clicking anywhere else on the row still just expands the
            inline chart. stopPropagation keeps the row's own onClick from ALSO firing on a
            name click. No flex-1/min-w-0 here - the link sizes to its own text (up to the
            truncation cap), not the full cell width, so clicking the empty space next to a
            short name falls through to the row's own click-to-expand instead of navigating. */}
        <Link
          href={itemPagePath(game, category, historyName, variant)}
          onClick={(e) => e.stopPropagation()}
          className="min-w-0 truncate text-primary hover:overflow-x-auto hover:text-clip hover:underline focus:overflow-x-auto focus:text-clip"
          title={displayName}
        >
          {displayName}
        </Link>
        {/* poewiki.net (not Fandom - see poeWikiUrl's own comment) cross-reference, opened in a
            new tab so it never navigates away from the table; stopPropagation for the same
            reason as the name link above. */}
        <a
          href={wikiUrl(game, historyName)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          title="View on poewiki"
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          <ExternalLink className="size-3" />
        </a>
        {tradeUrl && <TradeSiteLink href={tradeUrl} />}
      </div>
    </TableCell>
  );

  if (!expandable) {
    return (
      <TableRow>
        {nameCell}
        {children}
      </TableRow>
    );
  }

  return (
    <>
      {/* The whole row toggles the chart - tabIndex/onKeyDown make it keyboard-reachable
          (Enter/Space) without claiming role="button" on a <tr>, which would strip its table-row
          semantics for screen readers. */}
      <TableRow
        tabIndex={0}
        aria-expanded={expanded}
        onClick={toggle}
        onKeyDown={handleKeyDown}
        className={cn("cursor-pointer", expanded && "bg-muted/50")}
      >
        {nameCell}
        {children}
        {/* Trailing cell (callers add a matching empty header cell) so the chevron sits at the
            row's far right. Purely decorative - not its own click target, so it falls through
            to the row's click-to-expand. Flips to point up while expanded. */}
        <TableCell className="w-6 pl-0 pr-2 text-right">
          <ChevronDown
            className="ml-auto size-3.5 text-muted-foreground transition-transform"
            style={{ transform: expanded ? "rotate(180deg)" : undefined }}
          />
        </TableCell>
      </TableRow>
      {/* Always mounted (not gated on hasExpandedOnce) - a CSS transition needs the browser to have
          already painted the "before" state (grid-template-rows: 0fr) at least one frame before the
          "after" state, or there's nothing to interpolate from. Mounting this collapsed AND flipping
          it open in the very same render (which gating on hasExpandedOnce would do on a row's first
          expand) skips straight to the end state with no animation at all - confirmed by measuring
          the row's actual height mid-transition in a real browser. PriceHistoryChart itself still
          only mounts once hasExpandedOnce (below), so an unexpanded row costs just a couple of empty,
          zero-height divs, not a chart instance. */}
      <TableRow>
        {/* p-0 - the animated wrapper below owns its own padding, so the grid row can actually
            collapse to a true 0px (any padding left on the <td> itself would floor the collapsed
            height there instead). The grid-template-rows 0fr<->1fr trick animates a height that's
            otherwise "auto" (the chart's real height varies by content) without JS measuring it -
            a plain max-height transition would need a guessed-too-large fixed end value instead. */}
        <TableCell colSpan={colSpan + 1} className="p-0">
          <div
            className="grid"
            style={{ gridTemplateRows: expanded ? "1fr" : "0fr", transition: "grid-template-rows 250ms ease" }}
          >
            {/* min-h-0 overrides a grid item's default min-height:auto, which would otherwise keep
                it (and so the row) at its content height regardless of the 0fr track size above. */}
            <div className="min-h-0 overflow-hidden">
              {hasExpandedOnce && (
                <div className="bg-muted/20 p-2">
                  <PriceHistoryChart
                    state={state ?? { status: "loading" }}
                    currentDay={currentDay}
                    targetDay={targetDay}
                    currentValue={currentValue}
                    predictedValue={predictedValue}
                    predictedCurve={predictedCurve}
                    priceUnit={priceUnit}
                    game={game}
                    actualLeague={actualLeague}
                  />
                </div>
              )}
            </div>
          </div>
        </TableCell>
      </TableRow>
    </>
  );
}
