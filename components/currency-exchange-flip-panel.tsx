"use client";

import { useMemo, useState } from "react";
import { LoadFailed } from "@/components/load-failed";
import { fetchJson, useLoad } from "@/lib/use-load";
import { Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { LiquidityTierFilter } from "@/components/liquidity-tier-filter";
import { ItemHistoryRow } from "@/components/item-history-row";
import { ItemHistoryCard } from "@/components/item-history-card";
import { MobileSortControl } from "@/components/mobile-sort-control";
import { Pagination } from "@/components/pagination";
import { SearchInput } from "@/components/search-input";
import { SortableHeader } from "@/components/sortable-header";
import { NumericRangeFilter, isWithinRange, type NumericRange } from "@/components/numeric-range-filter";
import type { FaustusSpread } from "@/lib/faustus";
import type { Poe2Flip, Poe2FlipLeg } from "@/lib/poe2-exchange";
import { bestPoe2Route, POE2_EXCHANGE_CURRENCIES, type Poe2ExchangeCurrency } from "@/lib/poe2-flip-route";
import { LEG_LABEL, otherCurrencyTitle, profitUnit } from "@/lib/exchange-route";
import { NoMatches } from "@/components/no-matches";
import { GAMES, type Game } from "@/lib/games";
import { currentLeagueDay } from "@/lib/league-day";
import { liquidityTier, poe2LiquidityTier, type LiquidityTier } from "@/lib/liquidity";
import { useGame } from "@/lib/use-game";
import { sortByKey, toggleSort, type SortState } from "@/lib/sort";
import { formatPercentChange, formatPriceValue, priceUnitLabel } from "@/lib/price-unit";

const PAGE_SIZE = 25;

type SortKey = "buy" | "sell" | "profitPercent" | "profitAbs" | "profitPerGold";

// Same variant-as-state vocabulary as ConfidenceBadge - no green/amber, red stays reserved for warnings.
const LIQUIDITY_VARIANT = { high: "highlight", medium: "secondary", low: "outline" } as const;
const LIQUIDITY_LABEL = { high: "High", medium: "Medium", low: "Low" } as const;

/** One table row, from either game's data. `*Base` values are in the game's base currency (Chaos
 *  for PoE 1, Exalted for PoE 2): sorting and the buy filter use them. */
interface FlipRow {
  name: string;
  buyBase: number;
  sellBase: number;
  profitBase: number;
  ratio: number;
  buyText: string;
  buyTitle?: string;
  sellText: string;
  sellTitle?: string;
  profitText: string;
  profitTitle?: string;
  /** PoE 1 only (lib/faustus-gold.ts). */
  profitPer1000Gold?: number;
  goldApproximate?: boolean;
  liquidity: LiquidityTier;
  liquidityTitle: string;
}

/** Liquidity badge hover text: what traded on each leg's market. */
function liquidityTitle(s: FaustusSpread): string {
  const buy = s.buyMarket;
  const sell = s.sellMarket;
  return [
    `Buy on ${LEG_LABEL[s.buyIn]}: ${Math.round(buy.volumeChaos).toLocaleString()}c traded this hour, ${buy.itemStock.toLocaleString()} listed`,
    `Sell on ${LEG_LABEL[s.sellIn]}: ${Math.round(sell.volumeChaos).toLocaleString()}c traded, ${Math.round(sell.currencyStockChaos).toLocaleString()}c to sell into`,
  ].join("\n");
}

function poe1Row(s: FaustusSpread): FlipRow {
  const spreadDivineValue =
    s.buyDivineValue !== undefined && s.sellDivineValue !== undefined ? s.sellDivineValue - s.buyDivineValue : undefined;
  const profitIn = profitUnit(s.buyIn, s.sellIn);
  return {
    name: s.name,
    buyBase: s.buyChaosValue,
    sellBase: s.sellChaosValue,
    profitBase: s.spreadChaosValue,
    ratio: s.sellChaosValue / s.buyChaosValue,
    buyText: formatPriceValue(s.buyChaosValue, s.buyDivineValue, s.buyIn),
    buyTitle: otherCurrencyTitle(s.buyChaosValue, s.buyDivineValue, s.buyIn),
    sellText: formatPriceValue(s.sellChaosValue, s.sellDivineValue, s.sellIn),
    sellTitle: otherCurrencyTitle(s.sellChaosValue, s.sellDivineValue, s.sellIn),
    profitText: formatPriceValue(s.spreadChaosValue, spreadDivineValue, profitIn),
    profitTitle: otherCurrencyTitle(s.spreadChaosValue, spreadDivineValue, profitIn),
    // Gold is charged on the BUY side per unit (see lib/faustus-gold.ts), so this is the chaos
    // profit a flip nets back per 1000 gold spent acquiring the item - the number that actually
    // matters once gold, not chaos, caps how much you can flip in a day. Always chaos - gold has
    // no divine-denominated equivalent to convert to.
    profitPer1000Gold: s.goldCost && s.goldCost.perItem > 0 ? (s.spreadChaosValue / s.goldCost.perItem) * 1000 : undefined,
    goldApproximate: s.goldCost?.approximate,
    liquidity: liquidityTier(s.volumeChaos),
    liquidityTitle: liquidityTitle(s),
  };
}

const POE2_LEG_LABEL = { exalted: "Exalted", divine: "Divine", chaos: "Chaos" } as const;

/** A PoE 2 leg in the currency its market trades in ("4,840ex", "12.1d", "146c"), Exalted on hover. */
function poe2LegText(leg: Poe2FlipLeg, f: Poe2Flip): { text: string; title: string } {
  const ex = formatPriceValue(leg.exalted, undefined, "exalted");
  const div = formatPriceValue(0, leg.exalted / f.exaltedPerDivine, "divine");
  if (leg.currency === "divine") return { text: div, title: `≈ ${ex}` };
  if (leg.currency === "chaos" && f.exaltedPerChaos) return { text: formatPriceValue(leg.exalted / f.exaltedPerChaos, undefined, "chaos"), title: `≈ ${ex}` };
  return { text: ex, title: `≈ ${div}` };
}

function poe2Row(f: Poe2Flip, route: { buy: Poe2FlipLeg; sell: Poe2FlipLeg }): FlipRow {
  const buy = poe2LegText(route.buy, f);
  const sell = poe2LegText(route.sell, f);
  const profit = route.sell.exalted - route.buy.exalted;
  const leg = (verb: string, l: Poe2FlipLeg) =>
    `${verb} on ${POE2_LEG_LABEL[l.currency]}: ${l.units.toLocaleString()} traded this hour (${Math.round(l.volumeExalted).toLocaleString()}ex)`;
  return {
    name: f.name,
    buyBase: route.buy.exalted,
    sellBase: route.sell.exalted,
    profitBase: profit,
    ratio: route.sell.exalted / route.buy.exalted,
    buyText: buy.text,
    buyTitle: buy.title,
    sellText: sell.text,
    sellTitle: sell.title,
    profitText: formatPriceValue(profit, undefined, "exalted"),
    profitTitle: `≈ ${formatPriceValue(0, profit / f.exaltedPerDivine, "divine")}`,
    liquidity: poe2LiquidityTier(Math.min(route.buy.volumeExalted, route.sell.volumeExalted)),
    liquidityTitle: [leg("Buy", route.buy), leg("Sell", route.sell)].join("\n"),
  };
}

type FlipData = { game: "poe1"; spreads: FaustusSpread[] } | { game: "poe2"; flips: Poe2Flip[] };

async function fetchFlipData(game: Game, signal: AbortSignal): Promise<FlipData> {
  if (game === "poe2") return { game, flips: await fetchJson<Poe2Flip[]>("/api/faustus-spreads?game=poe2", signal) };
  return { game, spreads: await fetchJson<FaustusSpread[]>("/api/faustus-spreads", signal) };
}

const ALL_POE2_CURRENCIES: ReadonlySet<Poe2ExchangeCurrency> = new Set(POE2_EXCHANGE_CURRENCIES);

/** PoE 2's "Buy with" / "Sell for" chips: which currencies a flip may pay or be paid in. Laid out
 *  like the Flip Predictions category filter (label left, chips right; stacked on a phone). */
function CurrencyChips({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: ReadonlySet<Poe2ExchangeCurrency>;
  onToggle: (currency: Poe2ExchangeCurrency) => void;
}) {
  return (
    <div className="flex items-center gap-3" role="group" aria-label={label}>
      <span className="w-16 shrink-0 text-xs font-bold">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {POE2_EXCHANGE_CURRENCIES.map((c) => (
          <Badge
            key={c}
            variant={selected.has(c) ? "default" : "outline"}
            role="button"
            aria-pressed={selected.has(c)}
            tabIndex={0}
            onClick={() => onToggle(c)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onToggle(c);
              }
            }}
            className="cursor-pointer select-none"
          >
            {POE2_LEG_LABEL[c]}
          </Badge>
        ))}
      </div>
    </div>
  );
}

/** The page's panel for the site-wide game (keyed, so switching games starts fresh). */
export function CurrencyExchangeFlip() {
  const game = useGame();
  return game && <CurrencyExchangeFlipPanel key={game} game={game} />;
}

/**
 * Same-day Currency Exchange (GGG's "Faustus" NPC) flip opportunities: items whose buy price and
 * sell price diverged within the last closed exchange hour, ranked by spread percent - see this
 * data's two real caveats surfaced directly in the UI rather than buried in a comment: the exchange
 * API is purely historical (roughly 2 hours stale, and "buy"/"sell" are the low/high ends of one
 * hour's trade range, not two live standing orders), and a wide percentage on a barely-traded item
 * is usually just ratio-rounding noise, not a real opportunity - the Liquidity column is how to tell
 * the two apart.
 *
 * Each row buys and sells on whichever of the item's markets (against Chaos or against Divine) gives
 * the best route - see lib/faustus.ts's getFaustusSpreads. Buy and Sell are shown in the currency
 * their market trades in ("6.0c", "0.0189d"); Profit is in divines only when both legs are.
 * Sorting and the buy-price filter use chaos values, so rows in either currency compare fairly.
 *
 * PoE 2 (lib/poe2-exchange.ts's getPoe2ExchangeFlips) buys on the item's cheapest Exalted/Divine/Chaos
 * market and sells on its dearest, at each market's hourly average; values in Exalted, no gold column.
 */
export function CurrencyExchangeFlipPanel({ game }: { game: Game }) {
  const [data, setData] = useState<FlipData>();
  const [buyWith, setBuyWith] = useState<ReadonlySet<Poe2ExchangeCurrency>>(ALL_POE2_CURRENCIES);
  const [sellFor, setSellFor] = useState<ReadonlySet<Poe2ExchangeCurrency>>(ALL_POE2_CURRENCIES);
  const [searchText, setSearchText] = useState("");
  const [buyRange, setBuyRange] = useState<NumericRange>({});
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<SortState<SortKey>>({ key: "profitPercent", direction: "desc" });
  // Low hidden by default, same "curated by default" philosophy as the flip-suggestions table's
  // confidence filter - a Low-liquidity row's profit % is usually a couple of trades' worth of
  // ratio-rounding noise, not a real opportunity, so it's not worth showing until asked for.
  const [hiddenLiquidityTiers, setHiddenLiquidityTiers] = useState<Set<LiquidityTier>>(() => new Set(["low"]));

  const currentDay = currentLeagueDay(GAMES[game].leagueStartDate);
  const showGold = game === "poe1";

  const { isPending, failed, retry } = useLoad(async (signal) => {
    setData(await fetchFlipData(game, signal));
    setPage(0);
  }, [game]);

  // PoE 2 rows depend on the currency chips: each item's route is re-picked among the allowed markets.
  const spreads = useMemo<FlipRow[]>(() => {
    if (!data) return [];
    if (data.game === "poe1") return data.spreads.map(poe1Row);
    return data.flips.flatMap((f) => {
      const route = bestPoe2Route(f.markets ?? [f.buy, f.sell], buyWith, sellFor);
      return route ? [poe2Row(f, route)] : [];
    });
  }, [data, buyWith, sellFor]);

  /** Rows loaded, before any filter - the table and its filters stay up even when the chips hide all. */
  const loadedCount = !data ? 0 : data.game === "poe1" ? data.spreads.length : data.flips.length;

  const sorted = useMemo(
    () =>
      sortByKey(spreads, sort, (s, key) => {
        switch (key) {
          case "buy":
            return s.buyBase;
          case "sell":
            return s.sellBase;
          case "profitPercent":
            return s.ratio;
          case "profitAbs":
            return s.profitBase;
          case "profitPerGold":
            return s.profitPer1000Gold;
        }
      }),
    [spreads, sort]
  );

  const normalizedSearch = searchText.trim().toLowerCase();
  // Every filter but liquidity - what the liquidity filter then hides is counted for NoMatches.
  const matching = sorted.filter((s) => s.name.toLowerCase().includes(normalizedSearch) && isWithinRange(s.buyBase, buyRange));
  const visible = matching.filter((s) => !hiddenLiquidityTiers.has(s.liquidity));
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const pageStart = Math.min(page, pageCount - 1) * PAGE_SIZE;
  const paged = visible.slice(pageStart, pageStart + PAGE_SIZE);

  function changeSearchText(text: string) {
    setSearchText(text);
    setPage(0);
  }

  function changeBuyRange(range: NumericRange) {
    setBuyRange(range);
    setPage(0);
  }

  function toggleCurrency(set: typeof setBuyWith, currency: Poe2ExchangeCurrency) {
    set((prev) => {
      const next = new Set(prev);
      if (next.has(currency)) next.delete(currency);
      else next.add(currency);
      return next;
    });
    setPage(0);
  }

  function toggleLiquidityTier(tier: LiquidityTier) {
    setHiddenLiquidityTiers((prev) => {
      const next = new Set(prev);
      if (next.has(tier)) next.delete(tier);
      else next.add(tier);
      return next;
    });
    setPage(0);
  }

  function handleSort(key: SortKey) {
    setSort((prev) => toggleSort(prev, key));
    setPage(0);
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        {isPending && (
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Loading...
          </span>
        )}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <SearchInput value={searchText} onChange={changeSearchText} placeholder="Search items..." />
            <NumericRangeFilter label={`buy price (${priceUnitLabel(GAMES[game].baseUnit)})`} onChange={changeBuyRange} />
          </div>
        </div>
        {game === "poe2" && (
          <div className="flex flex-col gap-2">
            <CurrencyChips label="Buy with" selected={buyWith} onToggle={(c) => toggleCurrency(setBuyWith, c)} />
            <CurrencyChips label="Sell for" selected={sellFor} onToggle={(c) => toggleCurrency(setSellFor, c)} />
          </div>
        )}
        {isPending && (
          <div className="flex h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
            <p className="text-sm">Loading Currency Exchange spreads...</p>
          </div>
        )}
        {failed && <LoadFailed onRetry={retry} />}
        {!isPending && !failed && loadedCount === 0 && (
          <p className="text-sm text-muted-foreground">No Currency Exchange spread data available right now.</p>
        )}
        {!isPending && loadedCount > 0 && (
          <MobileSortControl
            options={[
              { key: "buy", label: "Buy" },
              { key: "sell", label: "Sell" },
              { key: "profitPercent", label: "Profit %" },
              { key: "profitAbs", label: "Profit" },
              ...(showGold ? [{ key: "profitPerGold" as const, label: "Profit / 1k gold" }] : []),
            ]}
            sort={sort}
            onSort={handleSort}
            filterLabel="Liquidity"
            filter={<LiquidityTierFilter hidden={hiddenLiquidityTiers} onToggle={toggleLiquidityTier} large />}
          />
        )}
        {!isPending && loadedCount > 0 && (
          <div className="flex flex-col gap-2 sm:hidden">
            {paged.map((s) => (
              <ItemHistoryCard
                key={s.name}
                displayName={s.name}
                category="currency"
                historyName={s.name}
                currentDay={currentDay}
                priceUnit={GAMES[game].baseUnit}
                game={game}
                expandable={false}
                fields={[
                  {
                    label: "Liquidity",
                    value: (
                      <Badge
                        variant={LIQUIDITY_VARIANT[s.liquidity]}
                        title={s.liquidityTitle}
                      >
                        {LIQUIDITY_LABEL[s.liquidity]}
                      </Badge>
                    ),
                    emphasized: true,
                  },
                  { label: "Profit", value: <span title={s.profitTitle}>{s.profitText}</span> },
                  ...(showGold
                    ? [
                        {
                          label: "Profit / 1k gold",
                          value:
                            s.profitPer1000Gold !== undefined
                              ? `${s.goldApproximate ? "~" : ""}${formatPriceValue(s.profitPer1000Gold, undefined, "chaos")}`
                              : "—",
                        },
                      ]
                    : []),
                ]}
                rightFields={[
                  { label: "Buy", value: <span title={s.buyTitle}>{s.buyText}</span> },
                  { label: "Sell", value: <span title={s.sellTitle}>{s.sellText}</span> },
                  { label: "Profit %", value: formatPercentChange(s.ratio, undefined, "chaos"), emphasized: true },
                ]}
              />
            ))}
          </div>
        )}
        {!isPending && loadedCount > 0 && (
          // Keyed on loadedCount, not paged.length - the header (and the Liquidity column's tier
          // filter it carries) must stay visible even when every row is currently filtered out, same
          // reasoning as the flip-suggestions table's Confidence column.
          <Table className="hidden sm:table">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[140px] sm:w-[200px] lg:w-[240px]">Item</TableHead>
                <SortableHeader label="Buy" sortKey="buy" sort={sort} onSort={handleSort} />
                <SortableHeader label="Sell" sortKey="sell" sort={sort} onSort={handleSort} />
                <SortableHeader label="Profit %" sortKey="profitPercent" sort={sort} onSort={handleSort} />
                <SortableHeader label="Profit" sortKey="profitAbs" sort={sort} onSort={handleSort} />
                {showGold && (
                  <SortableHeader
                    label="Profit / 1k gold"
                    sortKey="profitPerGold"
                    sort={sort}
                    onSort={handleSort}
                    className="max-w-[90px]"
                  />
                )}
                <TableHead>
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-muted-foreground">Liquidity</span>
                    <LiquidityTierFilter hidden={hiddenLiquidityTiers} onToggle={toggleLiquidityTier} />
                  </div>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.map((s) => (
                <ItemHistoryRow
                  key={s.name}
                  displayName={s.name}
                  category="currency"
                  historyName={s.name}
                  currentDay={currentDay}
                  priceUnit={GAMES[game].baseUnit}
                  game={game}
                  colSpan={showGold ? 7 : 6}
                  expandable={false}
                >
                  <TableCell className="text-right" title={s.buyTitle}>
                    {s.buyText}
                  </TableCell>
                  <TableCell className="text-right" title={s.sellTitle}>
                    {s.sellText}
                  </TableCell>
                  <TableCell className="text-right font-medium">{formatPercentChange(s.ratio, undefined, "chaos")}</TableCell>
                  <TableCell className="text-right" title={s.profitTitle}>
                    {s.profitText}
                  </TableCell>
                  {showGold && (
                    <TableCell className="max-w-[90px] text-right">
                      {s.profitPer1000Gold !== undefined ? (
                        <span title={s.goldApproximate ? "Estimated - gold cost for this item is a family estimate, not a confirmed value" : undefined}>
                          {s.goldApproximate ? "~" : ""}
                          {formatPriceValue(s.profitPer1000Gold, undefined, "chaos")}
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  )}
                  <TableCell>
                    <div className="flex justify-center">
                      <Badge
                        variant={LIQUIDITY_VARIANT[s.liquidity]}
                        title={s.liquidityTitle}
                      >
                        {LIQUIDITY_LABEL[s.liquidity]}
                      </Badge>
                    </div>
                  </TableCell>
                </ItemHistoryRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!isPending && loadedCount > 0 && visible.length === 0 && (
          <NoMatches
            message="No items match the current filters."
            game={game}
            searchText={searchText}
            hiddenCount={matching.length}
            filterName="Liquidity"
            onShowAll={() => setHiddenLiquidityTiers(new Set())}
          />
        )}
        <Pagination page={Math.min(page, pageCount - 1)} pageCount={pageCount} totalRows={visible.length} onPageChange={setPage} />
      </CardContent>
    </Card>
  );
}
