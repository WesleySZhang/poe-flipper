"use client";

import Link from "next/link";
import { ChevronDown, ExternalLink } from "lucide-react";
import { cn } from "cn";
import { PriceHistoryChart } from "@/components/price-history-chart";
import { TradeSiteLink } from "@/components/trade-site-link";
import { useItemHistoryExpand } from "@/components/item-history-row";
import { itemDetailUrlKey } from "@/lib/poe-ninja";
import { wikiUrl, type Game } from "@/lib/games";
import type { PriceUnit } from "@/lib/price-unit";

export interface ItemHistoryCardField {
  label: string;
  value: React.ReactNode;
  /** Slightly bolder than a plain field - for Confidence and Change (Change via `rightFields`
   *  below). Same text size as a plain field, just heavier weight - not a bigger, visually
   *  detached figure. */
  emphasized?: boolean;
}

interface ItemHistoryCardProps {
  displayName: string;
  category: "currency" | "item";
  historyName: string;
  variant?: string;
  currentDay: number;
  targetDay?: number;
  currentValue?: number;
  predictedValue?: number;
  fetchPredictedCurve?: boolean;
  priceUnit: PriceUnit;
  /** Everything besides Current/Predicted/Change (Confidence, Category, Exchange) - rendered as a
   *  wrapping row of label/value chips on the left, in display order. */
  fields: ItemHistoryCardField[];
  /** Current, Predicted, Change, in that exact order - pinned to the far right of the same row as
   *  `fields`, since these three are the "here's the trade" figures a trader scans first. */
  rightFields: ItemHistoryCardField[];
  /** Default true. See ItemHistoryRow's identical prop - set false for a page whose ranking isn't
   *  trend-based (Currency Exchange Flip, Divination Card Flips), making the card a static summary
   *  with no tap-to-expand chart, chevron, or pressed/hover affordance. */
  expandable?: boolean;
  /** See ItemHistoryRow's identical prop. */
  tradeUrl?: string;
  /** See ItemHistoryRow's identical prop. */
  game?: Game;
}

/**
 * Mobile equivalent of ItemHistoryRow - a stacked card instead of a table row, so narrow screens
 * show the same information (item name + every column's value) without the horizontal scrolling a
 * many-column <table> forces at phone width. Tapping the card expands the same PriceHistoryChart
 * inline below it; the chart itself already scales to its container's width via a viewBox (see
 * price-history-chart.tsx's CHART_ASPECT_RATIO), so Today/Target stay visible with no side-scroll
 * of their own once expanded.
 */
export function ItemHistoryCard({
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
  fields,
  rightFields,
  expandable = true,
  tradeUrl,
  game = "poe1",
}: ItemHistoryCardProps) {
  const { expanded, hasExpandedOnce, state, predictedCurve, toggle } = useItemHistoryExpand({
    category,
    historyName,
    variant,
    fetchPredictedCurve,
    priceUnit,
    game,
  });

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div
        role={expandable ? "button" : undefined}
        tabIndex={expandable ? 0 : undefined}
        aria-expanded={expandable ? expanded : undefined}
        onClick={expandable ? toggle : undefined}
        onKeyDown={expandable ? handleKeyDown : undefined}
        className={cn(
          "flex flex-col gap-1.5 p-2",
          expandable && "cursor-pointer active:bg-muted/50",
          expandable && expanded && "bg-muted/50"
        )}
      >
        <div className="flex items-center gap-1">
          {/* A real link to the full per-item detail page - see ItemHistoryRow's identical comment
              for why this is separate from the card's own click-to-expand (stopPropagation below).
              No flex-1 - the link sizes to its own text, not the full row width, so tapping the
              empty space next to a short name falls through to the card's own click-to-expand
              instead of navigating. */}
          {game === "poe1" ? (
            <Link
              href={`/item/${category}/${itemDetailUrlKey(historyName, variant)}`}
              onClick={(e) => e.stopPropagation()}
              className="min-w-0 truncate text-sm font-medium text-primary hover:underline"
              title={displayName}
            >
              {displayName}
            </Link>
          ) : (
            <span className="min-w-0 truncate text-sm font-medium" title={displayName}>
              {displayName}
            </span>
          )}
          {/* poewiki.net (not Fandom - see poeWikiUrl's own comment) cross-reference, opened in a
              new tab so it never navigates away from the card list. */}
          <a
            href={wikiUrl(game, historyName)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            title="View on poewiki"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />
          </a>
          {tradeUrl && <TradeSiteLink href={tradeUrl} className="size-3.5" />}
          {/* Purely decorative - not its own click target, so tapping it (or the empty space
              around it) falls through to the card's own click-to-expand. Flips while expanded.
              Omitted entirely when expandable is false - nothing to indicate. */}
          {expandable && (
            <ChevronDown
              className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform"
              style={{ transform: expanded ? "rotate(180deg)" : undefined }}
            />
          )}
        </div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1.5">
            {fields.map((f, i) => (
              <div key={i} className="flex flex-col">
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{f.label}</span>
                <span className={cn(f.emphasized ? "text-sm font-semibold" : "text-xs text-muted-foreground")}>
                  {f.value}
                </span>
              </div>
            ))}
          </div>
          <div className="flex shrink-0 gap-3">
            {rightFields.map((f, i) => (
              <div key={i} className="flex flex-col items-end">
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{f.label}</span>
                <span className={cn(f.emphasized ? "text-sm font-bold" : "text-sm font-semibold")}>{f.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Same grid-template-rows 0fr<->1fr expand animation as ItemHistoryRow's chart row - see its
          own comment for why this needs to always be mounted rather than gated on hasExpandedOnce.
          Omitted entirely when not expandable - there's nothing to ever expand into. */}
      {expandable && (
        <div
          className="grid border-t border-border"
          style={{
            gridTemplateRows: expanded ? "1fr" : "0fr",
            borderTopWidth: expanded ? undefined : 0,
            transition: "grid-template-rows 250ms ease, border-top-width 250ms ease",
          }}
        >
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
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
