"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchJson, loadTimeoutSignal, useLoad } from "@/lib/use-load";
import { ExternalLink, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfidenceBadge } from "@/components/confidence-badge";
import { FaustusPriceButton } from "@/components/faustus-price-button";
import { LEG_LABEL, fullStackListed, otherCurrencyTitle, profitUnit, stockRangeTitle } from "@/lib/exchange-route";
import { PriceHistoryChart, type PriceHistoryFetchState } from "@/components/price-history-chart";
import { humanizeCategoryName } from "@/lib/category-reliability";
import { lastForecastDay, reconstructAllFlipSuggestions, type PrecomputedPredictions } from "@/lib/predicted-suggestion";
import type { FlipSuggestion, PredictionCurvePoint } from "@/lib/flip-suggestions";
import type { ItemDetail } from "@/lib/item-detail";
import { isTradeSiteItem, tradeSearchUrl } from "@/lib/trade-site";
import type { DivinationFlip } from "@/lib/divination-flips";
import type { LeagueSeries } from "@/lib/price-history";
import { inChaos, usePoe2ChaosRate } from "@/lib/use-poe2-chaos-rate";
import { GAMES, wikiUrl, type Game } from "@/lib/games";
import { currentLeagueDay } from "@/lib/league-day";
import { liquidityTier } from "@/lib/liquidity";
import {
  activePrice,
  activeRatio,
  formatPercentChange,
  formatPriceValue,
  priceUnitLabel,
  type PriceUnit,
} from "@/lib/price-unit";

const MIN_DURATION_DAYS = 1;
// Matches lib/flip-suggestions.ts's own CURVE_MAX_DURATION_DAYS - can't import that constant
// directly (that module is "server-only"), so this is redeclared here the same way
// flip-suggestions-panel.tsx's own PRECOMPUTED_MAX_DURATION_DAYS already does. Past this, the
// slider still drags (via the live per-duration fallback below), it's just no longer instant.
const PRECOMPUTED_MAX_DURATION_DAYS = 30;

const LIQUIDITY_VARIANT = { high: "highlight", medium: "secondary", low: "outline" } as const;
const LIQUIDITY_LABEL = { high: "High", medium: "Medium", low: "Low" } as const;

/** `&game=poe2` for PoE2 requests, nothing for PoE1 (every route defaults to PoE1). */
const gameParam = (game: Game, sep: "?" | "&") => (game === "poe2" ? `${sep}game=poe2` : "");

async function fetchPrecomputedFile(game: Game): Promise<PrecomputedPredictions | null> {
  try {
    const res = await fetch(`/api/flip-suggestions/precomputed${gameParam(game, "?")}`, { signal: loadTimeoutSignal() });
    if (!res.ok) return null;
    return (await res.json()) as PrecomputedPredictions | null;
  } catch {
    return null;
  }
}

function fetchFlipSuggestions(durationDays: number, game: Game, signal: AbortSignal): Promise<FlipSuggestion[]> {
  return fetchJson(`/api/flip-suggestions?durationDays=${durationDays}${gameParam(game, "&")}`, signal);
}

async function fetchItemDetail(
  category: "currency" | "item",
  historyName: string,
  variant: string | undefined,
  game: Game
): Promise<ItemDetail | undefined> {
  const params = new URLSearchParams({ category, name: historyName });
  if (variant) params.set("variant", variant);
  if (game !== "poe1") params.set("game", game);
  const res = await fetch(`/api/item-detail?${params}`);
  if (!res.ok) return undefined;
  return res.json();
}

/** Tries the URL's own category first, then the other one - see lib/flip-suggestions.ts's own
 *  comment on the poe.ninja category migration (Scarabs/Essences/Fossils/Oils/Omens/Resonators/
 *  Tattoos/Delirium Orbs/Divination Cards) for the full story: a page reached via a Flip Predictions
 *  row link is category "item" for one of these (matching how it was historically ingested), but its
 *  LIVE price - and so this page's momentum/Currency Exchange sections - only ever exists under
 *  category "currency". Without this fallback, that route (.../item/item/The%20Sephirot, say) 404s
 *  on /api/item-detail entirely and silently drops every section gated on `detail`. Cheap either
 *  way - this only ever makes a second request on an actual 404, not on every load. */
async function fetchItemDetailWithFallback(
  category: "currency" | "item",
  historyName: string,
  variant: string | undefined,
  game: Game
): Promise<ItemDetail | undefined> {
  const primary = await fetchItemDetail(category, historyName, variant, game);
  if (primary) return primary;
  return fetchItemDetail(category === "currency" ? "item" : "currency", historyName, variant, game);
}

/** Same whole-list-then-find-by-name approach as fetchItemDetail's siblings elsewhere in this app -
 *  the divination-flips list is small enough that fetching it whole and finding one row client-side
 *  needs no new per-item backend endpoint. Called unconditionally regardless of the page's own
 *  category (see fetchItemDetailWithFallback's comment - a card can arrive here as category "item")
 *  and cheap either way now that lib/divination-flips.ts caches/coalesces this request. */
async function fetchDivinationFlip(name: string): Promise<DivinationFlip | undefined> {
  const res = await fetch("/api/divination-flips");
  if (!res.ok) return undefined;
  const flips = (await res.json()) as DivinationFlip[];
  return flips.find((f) => f.name === name);
}

/** log(now/then) -> a %-change string, "-" when the sparkline didn't reach back that far. */
function formatMomentum(logValue: number | undefined): string {
  if (logValue === undefined || !Number.isFinite(logValue)) return "—";
  const pct = (Math.exp(logValue) - 1) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

interface ItemDetailPanelProps {
  category: "currency" | "item";
  historyName: string;
  variant?: string;
  /** PoE1 by default; /poe2/item/... (rewritten to the item page with ?game=poe2) passes "poe2" (PoE2 prices in Exalted, its own history and
   *  predictions, no Currency Exchange or divination card sections, poe2wiki). */
  game?: Game;
  /** PoE2: the item's category from the full item list (lib/poe2-items.ts), for one with no live price. */
  knownType?: string;
}

/**
 * The per-item detail page's actual content (see app/item/[category]/[key]/page.tsx, the thin
 * server wrapper around this). Reuses the exact same client-side precomputed-predictions
 * reconstruction components/flip-suggestions-panel.tsx already relies on for its "Days ahead"
 * slider - see lib/predicted-suggestion.ts - so dragging this page's own slider is just as instant,
 * with zero new prediction-serving code. Everything ELSE about the item (poe.ninja's seller count/
 * sparkline, GGG's Currency Exchange spread) doesn't depend on the chosen duration at all, so it's
 * fetched once, separately - see lib/item-detail.ts's own module doc.
 */
export function ItemDetailPanel({ category, historyName, variant, game = "poe1", knownType }: ItemDetailPanelProps) {
  const { baseUnit, leagueStartDate } = GAMES[game];
  const [precomputedData, setPrecomputedData] = useState<PrecomputedPredictions | null | undefined>(undefined);
  const [liveSuggestions, setLiveSuggestions] = useState<FlipSuggestion[]>([]);
  const [durationDays, setDurationDays] = useState(1);
  const [dragValue, setDragValue] = useState<number | undefined>(undefined);
  const [priceUnit, setPriceUnit] = useState<PriceUnit>(baseUnit);
  // Divination Card Flip section: buy the stack off sell orders instead of with a buy order, same
  // toggle as the Divination Card Flips table.
  const [instantBuy, setInstantBuy] = useState(false);
  const [rawDetail, setDetail] = useState<ItemDetail | null | undefined>(undefined);
  // undefined = still loading/not applicable (never fetched for category "item"); null = fetched
  // but this name isn't a priceable divination card flip (see lib/divination-cards.ts's scoping
  // rule for why most cards, and every non-card currency item, land here).
  const [divinationFlip, setDivinationFlip] = useState<DivinationFlip | null | undefined>(undefined);
  const [historyState, setHistoryState] = useState<PriceHistoryFetchState>({ status: "loading" });
  const [curveState, setCurveState] = useState<
    { status: "loading" } | { status: "error" } | { status: "loaded"; points: PredictionCurvePoint[] }
  >({ status: "loading" });

  const sliderValue = dragValue ?? Math.min(durationDays, PRECOMPUTED_MAX_DURATION_DAYS);
  const inputValue = dragValue ?? durationDays;
  const currentDay = currentLeagueDay(leagueStartDate);

  // Once on mount - same "fetch the whole file once, reconstruct every duration locally" pattern
  // as flip-suggestions-panel.tsx.
  useEffect(() => {
    fetchPrecomputedFile(game).then(setPrecomputedData);
  }, [game]);

  useEffect(() => {
    const params = new URLSearchParams({ category, name: historyName });
    if (variant) params.set("variant", variant);
    if (game !== "poe1") params.set("game", game);
    fetch(`/api/price-history?${params}`, { signal: loadTimeoutSignal() })
      .then((res) => {
        if (!res.ok) throw new Error("price-history request failed");
        return res.json() as Promise<LeagueSeries[]>;
      })
      .then((series) => setHistoryState({ status: "loaded", series }))
      .catch(() => setHistoryState({ status: "error" }));

    fetch(`/api/flip-suggestion-curve?${params}`, { signal: loadTimeoutSignal() })
      .then((res) => {
        if (!res.ok) throw new Error("flip-suggestion-curve request failed");
        return res.json() as Promise<PredictionCurvePoint[]>;
      })
      .then((points) => setCurveState({ status: "loaded", points }))
      .catch(() => setCurveState({ status: "error" }));

    fetchItemDetailWithFallback(category, historyName, variant, game).then((d) => setDetail(d ?? null));
    // Unconditional regardless of `category` - see fetchDivinationFlip's own comment. PoE2 has no
    // divination cards.
    if (game === "poe1") fetchDivinationFlip(historyName).then((f) => setDivinationFlip(f ?? null));
    // Deliberately no `variant`/`category` change support beyond mount - this page is always
    // rendered fresh per item (a new URL, hence a new component instance) by the Link that
    // navigates here (see components/item-history-row.tsx), never re-parented onto a different item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clientSuggestions = useMemo(
    () => reconstructAllFlipSuggestions(precomputedData, inputValue),
    [precomputedData, inputValue]
  );
  const lastRealDay = useMemo(() => lastForecastDay(precomputedData), [precomputedData]);
  const committedClientSuggestions = useMemo(
    () => reconstructAllFlipSuggestions(precomputedData, durationDays),
    [precomputedData, durationDays]
  );

  // Only when the precomputed file can't already answer for the committed duration.
  const { isPending } = useLoad(
    async (signal) => setLiveSuggestions(await fetchFlipSuggestions(durationDays, game, signal)),
    [durationDays, game],
    committedClientSuggestions === undefined
  );

  const displaySuggestions = clientSuggestions ?? liveSuggestions;
  const displayDurationDays = clientSuggestions !== undefined ? inputValue : durationDays;
  // No forecast at any horizon (e.g. an item with no past-league history): a shorter duration won't
  // help. Only trusted when today's predictions file loaded - without it the curve can be empty for
  // every item.
  const noPredictionText =
    precomputedData && curveState.status === "loaded" && curveState.points.length === 0
      ? "No prediction for this item."
      : displayDurationDays <= 1
        ? `No ${displayDurationDays}-day prediction.`
        : `No ${displayDurationDays}-day prediction - try a shorter duration.`;
  // Exact category match first, but fall back to matching on historyName/variant alone if that
  // fails - lib/flip-suggestions.ts deliberately keeps a small set of migrated types (Scarabs,
  // Essences, Fossils, Oils, Omens, Resonators, Tattoos, Delirium Orbs, Divination Cards) under
  // category "item" there, matching how they were ingested historically, even though their LIVE
  // price (and so this page's own URL, built by callers like the Divination Card Flips/Currency
  // Exchange Flip panels) is category "currency". Without the fallback, a card like "The Sephirot"
  // would show real historical-price data (lib/price-history.ts has its own matching fallback) but
  // "Not enough data to score this item" here, since the suggestion genuinely exists, just filed
  // under the other category. Variant is never set for any of these migrated types, so the
  // historyName+variant pair alone is exact enough to risk no cross-category collision in practice.
  const rawSuggestion =
    displaySuggestions.find(
      (s) => s.category === category && s.historyName === historyName && (s.variant ?? "") === (variant ?? "")
    ) ?? displaySuggestions.find((s) => s.historyName === historyName && (s.variant ?? "") === (variant ?? ""));

  // PoE 2's Chaos view: its data is in Exalted, converted at today's rate (lib/use-poe2-chaos-rate.ts).
  const exaltedPerChaos = usePoe2ChaosRate(game);
  const chaosDivisor = game === "poe2" && priceUnit === "chaos" && exaltedPerChaos ? exaltedPerChaos : 1;
  const suggestion = rawSuggestion && chaosDivisor !== 1 ? inChaos(rawSuggestion, chaosDivisor, ["currentChaosValue", "predictedChaosValue"]) : rawSuggestion;
  const detail = rawDetail && chaosDivisor !== 1 ? inChaos(rawDetail, chaosDivisor, ["currentChaosValue"]) : rawDetail;
  const shownHistory = useMemo<PriceHistoryFetchState>(
    () =>
      historyState.status === "loaded" && chaosDivisor !== 1
        ? {
            status: "loaded",
            series: historyState.series.map((s) => ({
              ...s,
              points: s.points.map((p) => ({ ...p, chaosValue: p.chaosValue / chaosDivisor })),
            })),
          }
        : historyState,
    [historyState, chaosDivisor]
  );

  // Falls back to `detail`'s own live price when there's no FlipSuggestion for this duration (see
  // ItemDetail.currentChaosValue's own doc) - today's price/the chart's "current day" stitch don't
  // depend on a prediction existing at all, only Predicted/Change do.
  const currentValue = suggestion
    ? activePrice(suggestion.currentChaosValue, suggestion.currentDivineValue, priceUnit)
    : detail
      ? activePrice(detail.currentChaosValue, detail.currentDivineValue, priceUnit)
      : undefined;
  const predictedValue = suggestion
    ? activePrice(suggestion.predictedChaosValue, suggestion.predictedDivineValue, priceUnit)
    : undefined;
  // Ratios, applied to today's price by the chart - see components/item-history-row.tsx.
  const predictedCurve =
    curveState.status === "loaded"
      ? curveState.points.map((p) => ({
          durationDays: p.durationDays,
          ratio: p.ratio === null ? undefined : activeRatio(p.ratio, p.ratioDivine ?? undefined, priceUnit),
        }))
      : undefined;

  const liquidity = detail?.faustus ? liquidityTier(detail.faustus.volumeChaos) : detail?.liquidity;

  // Same derivations as currency-exchange-flip-panel.tsx's own `enriched` - this card mirrors that
  // table's per-row numbers exactly, just for this one item, so "today's Currency Exchange flip"
  // means the same thing in both places.
  const faustus = detail?.faustus;
  const faustusChaosRatio = faustus ? faustus.sellChaosValue / faustus.buyChaosValue : undefined;
  const faustusSpreadDivine =
    faustus?.buyDivineValue !== undefined && faustus?.sellDivineValue !== undefined
      ? faustus.sellDivineValue - faustus.buyDivineValue
      : undefined;
  const faustusProfitIn = faustus ? profitUnit(faustus.buyIn, faustus.sellIn) : undefined;
  const profitPer1000Gold =
    faustus?.goldCost && faustus.goldCost.perItem > 0 ? (faustus.spreadChaosValue / faustus.goldCost.perItem) * 1000 : undefined;

  const divinationConfidence =
    priceUnit === "divine" ? (divinationFlip?.confidenceDivine ?? divinationFlip?.confidence ?? "low") : (divinationFlip?.confidence ?? "low");

  // The card flip's figures for the active price unit and buy mode, same as
  // divination-flips-panel.tsx's `enriched`. Undefined cost = can't be bought that way this hour.
  const cardDivine = priceUnit === "divine";
  const cardStock = cardDivine ? divinationFlip?.buyStockDivine : divinationFlip?.buyStock;
  // An instant buy also needs a full stack listed that hour.
  const cardInstantBuyable = divinationFlip ? fullStackListed(cardStock, divinationFlip.stackSize) : false;
  const cardCost = divinationFlip
    ? instantBuy
      ? cardInstantBuyable
        ? cardDivine
          ? divinationFlip.instantCostDivineValue
          : divinationFlip.instantCostChaosValue
        : undefined
      : cardDivine
        ? divinationFlip.stackCostDivineValue
        : divinationFlip.stackCostChaosValue
    : undefined;
  const cardProfit = divinationFlip
    ? instantBuy
      ? cardDivine
        ? divinationFlip.instantProfitDivineValue
        : divinationFlip.instantProfitChaosValue
      : cardDivine
        ? divinationFlip.profitDivineValue
        : divinationFlip.profitChaosValue
    : undefined;
  const cardReward = cardDivine ? divinationFlip?.rewardDivineValue : divinationFlip?.rewardChaosValue;
  const cardRatio = cardCost !== undefined && cardCost > 0 && cardReward !== undefined ? cardReward / cardCost : undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="-mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <a href={wikiUrl(game, historyName)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
          {game === "poe2" ? "View on poe2wiki" : "View on poewiki"}
          <ExternalLink className="size-3.5" />
        </a>
        {detail?.ninjaUrl && (
          <a href={detail.ninjaUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
            View on poe.ninja
            <ExternalLink className="size-3.5" />
          </a>
        )}
        {game === "poe1" && detail && isTradeSiteItem(detail.category, detail.filterCategory) && (
          <a
            href={tradeSearchUrl(detail.historyName, detail.variant)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
          >
            Search the trade site
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
      <Card>
        {/* One row, like Flip Predictions: label, box, slider, then a spinner while refetching. */}
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Label>Days ahead</Label>
            <Input
              type="number"
              aria-label="Days ahead (exact)"
              min={MIN_DURATION_DAYS}
              value={inputValue}
              onChange={(e) => {
                const value = Number(e.target.value);
                setDurationDays(Number.isFinite(value) && value > 0 ? Math.floor(value) : MIN_DURATION_DAYS);
              }}
              className="w-20"
            />
            <Slider
              aria-label="Days ahead"
              min={MIN_DURATION_DAYS}
              max={PRECOMPUTED_MAX_DURATION_DAYS}
              step={1}
              value={sliderValue}
              onValueChange={(value) => setDragValue(value)}
              onValueCommitted={(value) => {
                setDurationDays(value);
                setDragValue(undefined);
              }}
              className="w-40 sm:w-56"
            />
            {isPending && <Loader2 aria-label="Loading" className="size-4 animate-spin text-muted-foreground" />}
            {lastRealDay !== undefined && inputValue > lastRealDay && (
              <p
                className="basis-full text-xs text-muted-foreground"
                title="Fewer than 3 past leagues have prices that far ahead, so each item shows its last forecast."
              >
                No forecast data past {lastRealDay} days ahead
              </p>
            )}
          </div>
          <div>
            <Tabs value={priceUnit} onValueChange={(value) => setPriceUnit(value as PriceUnit)}>
              <TabsList>
                <TabsTrigger value={baseUnit}>{baseUnit === "exalted" ? "Exalted" : "Chaos"}</TabsTrigger>
                {game === "poe2" && (
                  <TabsTrigger value="chaos" disabled={!exaltedPerChaos}>
                    Chaos
                  </TabsTrigger>
                )}
                <TabsTrigger value="divine">Divine</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </CardHeader>
      </Card>

      {/* Desktop: overview + chart take the left 70%, every other "additional info" card stacks in the
          remaining 30% on the right (spanning the overview's height too), so the chart and its detail cards are visible side by side
          without scrolling past one to see the other. Below `lg`, there's no room for a 30%-wide
          info column to stay legible, so it falls back to the normal full-width stack (chart, then
          every card in the same order) - same breakpoint the rest of this app uses for its own
          desktop-only layouts (e.g. ItemHistoryRow's table vs. ItemHistoryCard's mobile stack). */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex flex-col gap-4 lg:w-[70%] lg:min-w-0 lg:shrink-0">
        <Card>
          <CardHeader>
            <CardTitle>Overview</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-x-8 gap-y-3">
            {/* !detail (still loading/genuinely no live price anywhere) vs. detail-but-no-suggestion
                (a real live price exists, there's just no prediction AT THIS DURATION - e.g. an item
                whose past leagues are too short to project this far ahead, see
                lib/flip-suggestions.ts's growth-ratio matching) used to both show the same "no live
                price" message, which was simply wrong in the second, common case - ItemDetail.
                currentChaosValue now lets Current still show even without a prediction. */}
            {!detail && (
              <p className="text-sm text-muted-foreground">
                {rawDetail === undefined ? "Loading price..." : knownType ? "No price yet this league." : "No live price right now."}
              </p>
            )}
            {detail && (
              <Stat
                label={`Current (${priceUnitLabel(priceUnit)})`}
                value={formatPriceValue(detail.currentChaosValue, detail.currentDivineValue, priceUnit)}
              />
            )}
            {suggestion ? (
              <>
                <Stat label={`Predicted (${priceUnitLabel(priceUnit)})`} value={formatPriceValue(suggestion.predictedChaosValue, suggestion.predictedDivineValue, priceUnit)} />
                <Stat label="Change" value={formatPercentChange(suggestion.avgGrowthRatio, suggestion.avgGrowthRatioDivine, priceUnit)} />
              </>
            ) : (
              detail && (
                <p className="text-sm text-muted-foreground">{noPredictionText}</p>
              )
            )}
            <Stat label="Category" value={humanizeCategoryName(detail?.filterCategory ?? knownType ?? "—")} />
            {/* sellerCount is only ever set for an "item"-category lookup (see lib/item-detail.ts) -
                gated on the field itself, not the URL's own `category`, since a name reached via a
                category "item" URL (see fetchItemDetailWithFallback's comment) can still resolve its
                live detail under "currency", which never sets sellerCount at all. */}
            {detail?.sellerCount !== undefined && <Stat label="Sellers listing this" value={detail.sellerCount.toString()} />}
          </CardContent>
        </Card>
          <Card>
            <CardContent>
              {/* A dedicated page has a full column's width to give the chart, not a table cell's - the
                  same fixed 2.5:1 aspect ratio (components/price-history-chart.tsx) just renders bigger
                  and more legible as a result, with no changes to the chart component itself. */}
              <PriceHistoryChart
                state={shownHistory}
                currentDay={currentDay}
                targetDay={currentDay + displayDurationDays}
                currentValue={currentValue}
                predictedValue={predictedValue}
                predictedCurve={predictedCurve}
                priceUnit={priceUnit}
                game={game}
              />
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-4 lg:w-[30%] lg:min-w-0 lg:shrink-0">
          {/* detail.faustus is only ever set for a "currency"-category lookup (lib/item-detail.ts) -
              gated on the field itself, not the URL's own `category`, for the same reason as the
              Sellers stat above: fetchItemDetailWithFallback can resolve "currency" detail even when
              this page's URL says category "item". */}
          {detail?.faustus && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <CardTitle>Currency Exchange</CardTitle>
                <FaustusPriceButton name={historyName} priceUnit="market" />
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-xs text-muted-foreground">
                  Prices are roughly 2 hours stale
                </p>
                <div className="flex flex-wrap gap-x-8 gap-y-3">
                  {/* Buy/Sell in the currency each leg's market trades in, and Profit in divines only
                      when both legs are - the same as the Currency Exchange Flip table, regardless of
                      this page's Chaos/Divine toggle. */}
                  <Stat
                    label="Buy"
                    value={formatPriceValue(detail.faustus.buyChaosValue, detail.faustus.buyDivineValue, detail.faustus.buyIn)}
                    hint={otherCurrencyTitle(detail.faustus.buyChaosValue, detail.faustus.buyDivineValue, detail.faustus.buyIn)}
                  />
                  <Stat
                    label="Sell"
                    value={formatPriceValue(detail.faustus.sellChaosValue, detail.faustus.sellDivineValue, detail.faustus.sellIn)}
                    hint={otherCurrencyTitle(detail.faustus.sellChaosValue, detail.faustus.sellDivineValue, detail.faustus.sellIn)}
                  />
                  {/* Same Profit %/Profit (abs)/Profit per 1k gold this card is ranked by on the
                      Currency Exchange Flip table (components/currency-exchange-flip-panel.tsx) - "today's
                      Currency Exchange flip" for this one item, not a separate metric invented for this page. */}
                  <Stat label="Profit %" value={formatPercentChange(faustusChaosRatio ?? 1, undefined, "chaos")} />
                  <Stat
                    label="Profit"
                    value={formatPriceValue(detail.faustus.spreadChaosValue, faustusSpreadDivine, faustusProfitIn ?? "chaos")}
                    hint={otherCurrencyTitle(detail.faustus.spreadChaosValue, faustusSpreadDivine, faustusProfitIn ?? "chaos")}
                  />
                  {profitPer1000Gold !== undefined && (
                    <Stat
                      label="Profit / 1k gold"
                      value={`${detail.faustus.goldCost?.approximate ? "~" : ""}${formatPriceValue(profitPer1000Gold, undefined, "chaos")}`}
                    />
                  )}
                  <Stat
                    label="Volume (chaos)"
                    value={Math.round(detail.faustus.volumeChaos).toLocaleString()}
                    hint={`Traded this hour on the thinner market (buy: ${LEG_LABEL[detail.faustus.buyIn]}, sell: ${LEG_LABEL[detail.faustus.sellIn]})`}
                  />
                  <Stat label="Item volume" value={detail.faustus.buyMarket.volumeItem.toLocaleString()} hint={`Units traded on the ${LEG_LABEL[detail.faustus.buyIn]} market (buy)`} />
                  <Stat label="Item stock" value={detail.faustus.buyMarket.itemStock.toLocaleString()} hint={`Units listed on the ${LEG_LABEL[detail.faustus.buyIn]} market (buy)`} />
                  <Stat
                    label="Sell stock (chaos)"
                    value={Math.round(detail.faustus.sellMarket.currencyStockChaos).toLocaleString()}
                    hint={`Currency listed to sell into on the ${LEG_LABEL[detail.faustus.sellIn]} market`}
                  />
                  {detail.faustus.goldCost && (
                    <Stat
                      label="Gold cost"
                      value={`${detail.faustus.goldCost.approximate ? "~" : ""}${detail.faustus.goldCost.perItem.toLocaleString()}`}
                    />
                  )}
                  {liquidity && (
                    <div className="flex flex-col">
                      <span className="text-xs text-muted-foreground">Liquidity</span>
                      <Badge variant={LIQUIDITY_VARIANT[liquidity]} className="w-fit">
                        {LIQUIDITY_LABEL[liquidity]}
                      </Badge>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {divinationFlip && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <CardTitle>Divination Card Flip</CardTitle>
                <div className="flex items-center gap-2">
                  {divinationFlip.faustusTradeable && <FaustusPriceButton name={historyName} priceUnit={priceUnit} />}
                  <Button
                    type="button"
                    size="sm"
                    variant={instantBuy ? "default" : "outline"}
                    aria-pressed={instantBuy}
                    onClick={() => setInstantBuy(!instantBuy)}
                    title="Buy the stack off other players' sell orders instead of with a buy order"
                  >
                    Instant buy
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {/* Divine mode buys the cards on their own Divine market, and an instant buy needs an
                    exchange market (see lib/divination-flips.ts): with none this hour there's
                    nothing to show. */}
                {cardCost === undefined ? (
                  <p className="text-sm text-muted-foreground">
                    {cardDivine && divinationFlip.stackCostDivineValue === undefined
                      ? "Not traded for divines this hour"
                      : cardStock === undefined
                        ? "Not on the Currency Exchange this hour"
                        : "Fewer listed than a stack this hour"}
                  </p>
                ) : (
                <div className="flex flex-wrap gap-x-8 gap-y-3">
                  <Stat label="Stack size" value={`x${divinationFlip.stackSize}`} />
                  <Stat
                    label={`Cost (${priceUnitLabel(priceUnit)})`}
                    value={formatPriceValue(cardCost, cardCost, priceUnit)}
                    hint={
                      instantBuy
                        ? "Bought off sell orders: the top of the card's hour range on the Currency Exchange"
                        : "Bought with a buy order"
                    }
                  />
                  <Stat
                    label="Reward"
                    value={
                      divinationFlip.rewardQuantity > 1
                        ? `${divinationFlip.rewardQuantity}x ${divinationFlip.rewardName}`
                        : divinationFlip.rewardName
                    }
                  />
                  <Stat
                    label={`Sell (${priceUnitLabel(priceUnit)})`}
                    value={formatPriceValue(divinationFlip.rewardChaosValue, divinationFlip.rewardDivineValue, priceUnit)}
                  />
                  {divinationFlip.buyMinChaosValue !== undefined && divinationFlip.buyMaxChaosValue !== undefined && (
                    <Stat
                      label={`Min/Max (${priceUnitLabel(priceUnit)})`}
                      value={`${formatPriceValue(divinationFlip.buyMinChaosValue, divinationFlip.buyMinDivineValue, priceUnit)} – ${formatPriceValue(divinationFlip.buyMaxChaosValue, divinationFlip.buyMaxDivineValue, priceUnit)}`}
                      hint={stockRangeTitle(priceUnit === "divine" ? divinationFlip.buyStockDivine : divinationFlip.buyStock)}
                    />
                  )}
                  <Stat label="Profit %" value={cardRatio === undefined ? "—" : `${Math.round((cardRatio - 1) * 100)}%`} />
                  <Stat
                    label={`Profit (${priceUnitLabel(priceUnit)})`}
                    value={cardProfit === undefined ? "—" : formatPriceValue(cardProfit, cardProfit, priceUnit)}
                  />
                  <div className="flex flex-col">
                    <span className="text-xs text-muted-foreground">Confidence</span>
                    <Badge
                      variant={LIQUIDITY_VARIANT[divinationConfidence]}
                      className="w-fit"
                      title="Weaker of the two legs' liquidity: buying the card, selling the reward. Not the item-growth confidence score used elsewhere in this app - a card's reward is fixed, not a forecast."
                    >
                      {LIQUIDITY_LABEL[divinationConfidence]}
                    </Badge>
                  </div>
                </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Historical performance</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {suggestion ? (
                <>
                  <ConfidenceBadge
                    score={priceUnit !== "divine" ? suggestion.confidence : suggestion.confidenceDivine}
                    upFraction={priceUnit !== "divine" ? suggestion.upFraction : suggestion.upFractionDivine}
                    leagueCount={priceUnit !== "divine" ? suggestion.leagueCount : suggestion.leagueCountDivine}
                    forecastSpread={priceUnit !== "divine" ? suggestion.forecastSpread : undefined}
                    thinMarket={suggestion.thinMarket}
                  />
                  {suggestion.thinMarket && <p className="text-xs text-muted-foreground">Thin market: few traded</p>}
                  {suggestion.estimate && (
                    <p className="text-xs text-muted-foreground">
                      {suggestion.estimate === "interpolated" ? "Estimated from nearby days" : "Held from the last full day"}
                    </p>
                  )}
                  {/* The same facts buildFlipRationale() (lib/predicted-suggestion.ts) used to word as
                      one long sentence, as scannable stats instead - a narrow sidebar card reads a
                      wall of prose worse than a table does, and every number here (model prediction,
                      the past-leagues baseline it adjusted, league count, hit rate, forecast width) is
                      already independently meaningful without the connecting sentence. */}
                  <div className="flex flex-wrap gap-x-8 gap-y-3">
                    <Stat
                      label={`Model prediction (${displayDurationDays}d)`}
                      hint="Price change the model forecasts over this window."
                      value={formatPercentChange(suggestion.avgGrowthRatio, suggestion.avgGrowthRatioDivine, priceUnit)}
                    />
                    <Stat
                      label="Past-leagues avg"
                      hint="Average change over the same window in past leagues."
                      value={formatPercentChange(suggestion.baselineGrowthRatio, suggestion.baselineGrowthRatioDivine, priceUnit)}
                    />
                    <Stat
                      label="Leagues used"
                      hint="Past leagues with enough data to compare."
                      value={`${priceUnit !== "divine" ? suggestion.leagueCount : suggestion.leagueCountDivine}`}
                    />
                    <Stat
                      label="Leagues up"
                      hint="Share of those leagues where the price rose."
                      value={`${Math.round((priceUnit !== "divine" ? suggestion.upFraction : (suggestion.upFractionDivine ?? suggestion.upFraction)) * 100)}%`}
                    />
                    {priceUnit !== "divine" && suggestion.forecastSpread !== undefined && (
                      <Stat
                        label="Forecast precision"
                        value={`~${suggestion.forecastSpread.toFixed(1)}x`}
                        hint="Width of the forecast range. Lower is tighter."
                      />
                    )}
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {detail ? noPredictionText : "Not enough data to score this item."}
                </p>
              )}
            </CardContent>
          </Card>

          {detail?.momentum && (
            <Card>
              <CardHeader>
                <CardTitle>Recent momentum</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-x-8 gap-y-3">
                <Stat label="1-day" value={formatMomentum(detail.momentum.mom1)} hint="Price change over the last day." />
                <Stat label="3-day" value={formatMomentum(detail.momentum.mom3)} hint="Price change over the last 3 days." />
                <Stat label="6-day" value={formatMomentum(detail.momentum.mom6)} hint="Price change over the last 6 days." />
                <Stat
                  label="Volatility (6-day)"
                  hint="How much the price swung day to day."
                  value={Number.isFinite(detail.momentum.vol6) ? `${(detail.momentum.vol6 * 100).toFixed(1)}%` : "—"}
                />
                <Stat
                  label="Acceleration"
                  value={formatMomentum(detail.momentum.accel)}
                  hint="Whether the trend is speeding up (+) or slowing (-)."
                />
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className={hint ? "flex cursor-help flex-col" : "flex flex-col"} title={hint}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm font-semibold">{value}</span>
    </div>
  );
}
