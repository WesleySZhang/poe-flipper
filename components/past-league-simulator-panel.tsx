"use client";

import { useEffect, useMemo, useState } from "react";
import { LoadFailed } from "@/components/load-failed";
import { fetchJson, useLoad } from "@/lib/use-load";
import { Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CategoryFilter } from "@/components/category-filter";
import { ConfidenceBadge } from "@/components/confidence-badge";
import { ConfidenceTierFilter } from "@/components/confidence-tier-filter";
import { ItemHistoryRow } from "@/components/item-history-row";
import { ItemHistoryCard } from "@/components/item-history-card";
import { MobileSortControl } from "@/components/mobile-sort-control";
import { Pagination } from "@/components/pagination";
import { SearchInput } from "@/components/search-input";
import { SortableHeader } from "@/components/sortable-header";
import { NumericRangeFilter, isWithinRange, type NumericRange } from "@/components/numeric-range-filter";
import { ALL_CATEGORIES, isDefaultEnabledCategory, humanizeCategoryName } from "@/lib/category-reliability";
import { SIMULATED_LEAGUES_BY_GAME, SIMULATOR_END_MARGIN_DAYS, simulatedLeague } from "@/lib/mirage-league";
import { GAMES, type Game } from "@/lib/games";
import { inChaos } from "@/lib/use-poe2-chaos-rate";
import { POE2_CATEGORIES } from "@/lib/poe2-ninja";
import { useGame } from "@/lib/use-game";
import { activeConfidence, confidenceTier, type ConfidenceTier } from "@/lib/confidence";
import { sortByKey, toggleSort, type SortState } from "@/lib/sort";
import {
  activePrice,
  activeRatio,
  defaultDivineRange,
  formatPercentChange,
  formatPriceValue,
  priceUnitLabel,
  type PriceUnit,
} from "@/lib/price-unit";
import type { MirageSimulationRow } from "@/lib/mirage-simulator";
import { rankKnownNameMatches, type KnownItemName } from "@/components/item-name-combobox";

function fetchSimulation(game: Game, league: string, currentDay: number, durationDays: number, signal: AbortSignal): Promise<MirageSimulationRow[]> {
  const params = new URLSearchParams({ league, currentDay: String(currentDay), durationDays: String(durationDays) });
  if (game !== "poe1") params.set("game", game);
  return fetchJson(`/api/past-league-simulation?${params}`, signal);
}

async function fetchKnownNames(game: Game): Promise<KnownItemName[]> {
  const res = await fetch(`/api/item-names${game === "poe1" ? "" : `?game=${game}`}`);
  if (!res.ok) return [];
  return res.json();
}

const PAGE_SIZE = 25;

type SortKey = "now" | "predicted" | "actualFuture" | "predictedX" | "actualX";

/** The page's body: the panel for the site-wide game (lib/use-game.ts), remounted per game so
 *  nothing (league, unit, categories) carries over. Nothing until the stored game is known. */
export function PastLeagueSimulator() {
  const game = useGame();
  return game && <PastLeagueSimulatorPanel key={game} game={game} />;
}

/** Replays a finished league (SIMULATED_LEAGUES_BY_GAME in lib/mirage-league.ts) - see lib/mirage-simulator.ts. */
export function PastLeagueSimulatorPanel({ game }: { game: Game }) {
  const leagues = SIMULATED_LEAGUES_BY_GAME[game];
  const { baseUnit } = GAMES[game];
  const categories = game === "poe2" ? [...POE2_CATEGORIES] : ALL_CATEGORIES;
  const [league, setLeague] = useState(leagues[0].name);
  const [currentDay, setCurrentDay] = useState(3);
  const [durationDays, setDurationDays] = useState(7);
  const [rawRows, setRows] = useState<MirageSimulationRow[]>([]);
  const [knownNames, setKnownNames] = useState<KnownItemName[]>([]);
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(
    () => new Set(categories.filter((c) => !isDefaultEnabledCategory(c, game)))
  );
  const [page, setPage] = useState(0);
  const [searchText, setSearchText] = useState("");
  const [nowRange, setNowRange] = useState<NumericRange>({});
  const [sort, setSort] = useState<SortState<SortKey>>({ key: "predictedX", direction: "desc" });
  const [chosenUnit, setPriceUnit] = useState<PriceUnit>(baseUnit);
  // Low starts hidden - High/Medium only by default, same "curated by default" philosophy as the
  // category filter (see lib/category-reliability.ts's isDefaultEnabledCategory).
  const [hiddenConfidenceTiers, setHiddenConfidenceTiers] = useState<Set<ConfidenceTier>>(() => new Set(["low"]));

  const { isPending, failed, retry } = useLoad(async (signal) => {
    setRows(await fetchSimulation(game, league, currentDay, durationDays, signal));
    setPage(0);
  }, [game, league, currentDay, durationDays]);

  // Fetched once (not scenario-dependent) purely to explain an empty search result: a name can be
  // real - always in the pricing data - and still be absent from `rows` for THIS specific day/
  // duration, e.g. its price tracking in the replayed league started partway through the league (see
  // missingKnownMatch below), which looks identical to a typo/nonexistent item without this check.
  useEffect(() => {
    fetchKnownNames(game).then(setKnownNames);
  }, [game]);

  // PoE 2's Chaos view: Exalted values over Chaos Orb's price on the replayed league's "now" day (from
  // the unfiltered rows, so a filter can't drop it) - the simulated day's rate, not today's. One rate
  // for every column, as on Flip Predictions, so ratios and confidence stay the Exalted ones.
  const exaltedPerChaos =
    game === "poe2" ? rawRows.find((r) => r.category === "currency" && r.name === "Chaos Orb")?.actualNowChaos : undefined;
  // A replayed day with no Chaos Orb price (or rows still loading) shows Exalted; the choice is kept.
  const priceUnit: PriceUnit = chosenUnit === "chaos" && !exaltedPerChaos ? baseUnit : chosenUnit;
  const chaosDivisor = game === "poe2" && priceUnit === "chaos" && exaltedPerChaos ? exaltedPerChaos : 1;
  const rows = useMemo(
    () =>
      chaosDivisor === 1
        ? rawRows
        : rawRows.map((r) => inChaos(r, chaosDivisor, ["actualNowChaos", "predictedChaosValue", "actualFutureChaos"])),
    [rawRows, chaosDivisor]
  );

  const targetDay = currentDay + durationDays;
  // The last day a forecast can start on: target days near the league's end have no price to score.
  const maxCurrentDay = (simulatedLeague(league, game)?.lastDay ?? 0) - SIMULATOR_END_MARGIN_DAYS - 1;
  // Re-sort whenever the unit changes too: in divine mode a price/ratio column should order by real
  // value, not chaos value. Rows with no divine figure for the active sort column sort last.
  const sortedRows = useMemo(
    () =>
      sortByKey(rows, sort, (r, key) => {
        switch (key) {
          case "now":
            return activePrice(r.actualNowChaos, r.actualNowDivine, priceUnit);
          case "predicted":
            return activePrice(r.predictedChaosValue, r.predictedDivineValue, priceUnit);
          case "actualFuture":
            return activePrice(r.actualFutureChaos, r.actualFutureDivine, priceUnit);
          case "predictedX":
            return activeRatio(r.predictedRatio, r.predictedRatioDivine, priceUnit);
          case "actualX":
            return activeRatio(r.actualRatio, r.actualRatioDivine, priceUnit);
        }
      }),
    [rows, sort, priceUnit]
  );
  const normalizedSearch = searchText.trim().toLowerCase();
  const visibleRows = sortedRows.filter((r) => {
    // Undefined only when the row has no divine figure at all - don't exclude on a check we can't
    // actually evaluate, same philosophy as the sort/format helpers elsewhere in this unit.
    const activeNow = activePrice(r.actualNowChaos, r.actualNowDivine, priceUnit);
    const activeConf = activeConfidence(r.confidence, r.confidenceDivine, priceUnit);
    return (
      !hiddenCategories.has(r.filterCategory) &&
      (activeNow === undefined || isWithinRange(activeNow, nowRange)) &&
      r.name.toLowerCase().includes(normalizedSearch) &&
      (activeConf === undefined || !hiddenConfidenceTiers.has(confidenceTier(activeConf)))
    );
  });
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const pageStart = Math.min(page, pageCount - 1) * PAGE_SIZE;
  const pagedRows = visibleRows.slice(pageStart, pageStart + PAGE_SIZE);

  // A search can come up empty for two very different reasons: the name genuinely isn't in this
  // app's data at all, or it's a real item that just didn't make it into `rows` for THIS specific
  // day/duration - e.g. its price tracking in the replayed league started partway through the league (a late-game
  // unique's variant-count breakdown), or (for a name/variant that only ever existed in that league
  // itself) there simply aren't enough OTHER leagues to train a prediction from, no matter the day.
  // Checked against `rows` first (not just the search) so a name that's merely hidden by the
  // category/cost filters still gets the plain "no rows match filters" message below, unchanged.
  const missingKnownMatch =
    normalizedSearch && rows.length > 0 && !rows.some((r) => r.name.toLowerCase().includes(normalizedSearch))
      ? (rankKnownNameMatches(knownNames, normalizedSearch)[0] ?? null)
      : null;

  function toggleCategory(category: string) {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
    setPage(0);
  }

  function selectAllCategories(categories: string[]) {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      categories.forEach((c) => next.delete(c));
      return next;
    });
    setPage(0);
  }

  function deselectAllCategories(categories: string[]) {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      categories.forEach((c) => next.add(c));
      return next;
    });
    setPage(0);
  }

  function changeSearchText(text: string) {
    setSearchText(text);
    setPage(0);
  }

  function changeNowRange(range: NumericRange) {
    setNowRange(range);
    setPage(0);
  }

  function changePriceUnit(unit: PriceUnit) {
    setPriceUnit(unit);
    // Whatever the cost filter meant in the old unit doesn't carry over - a chaos max of 500 is
    // meaningless as a divine max. Divine mode specifically defaults to a minimum of 1: chaos-scale
    // noise (a fraction of a divine) otherwise clutters the table with items too cheap to matter at
    // divine granularity.
    // (defaultDivineRange skips it when too little is worth a Divine.)
    const shownInDivine = rows.filter(
      (r) => r.confidenceDivine === undefined || !hiddenConfidenceTiers.has(confidenceTier(r.confidenceDivine))
    );
    setNowRange(unit === "divine" ? defaultDivineRange(shownInDivine.map((r) => r.actualNowDivine)) : {});
    setPage(0);
  }

  function toggleConfidenceTier(tier: ConfidenceTier) {
    setHiddenConfidenceTiers((prev) => {
      const next = new Set(prev);
      if (next.has(tier)) next.delete(tier);
      else next.add(tier);
      return next;
    });
    setPage(0);
  }

  function changeLeague(name: string) {
    setLeague(name);
    // Another league can be shorter: keep the start day inside it.
    const last = (simulatedLeague(name, game)?.lastDay ?? 0) - SIMULATOR_END_MARGIN_DAYS - 1;
    setCurrentDay((d) => Math.min(d, last));
    setPage(0);
  }

  function handleSort(key: SortKey) {
    setSort((prev) => toggleSort(prev, key));
    setPage(0);
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="flex flex-col gap-4">
          {isPending ? (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Predicting...
            </span>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap items-end gap-4">
            <Tabs value={league} onValueChange={(value) => changeLeague(value as string)} className="max-w-full">
              {/* Wraps on a phone: PoE 2 league names are long. */}
              <TabsList className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
                {leagues.map((l) => (
                  <TabsTrigger key={l.name} value={l.name} className="h-7 flex-none">
                    {l.name}
                    <span className="font-normal opacity-60">{l.version}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="currentDay">Current day</Label>
              <Input
                id="currentDay"
                type="number"
                min={0}
                max={maxCurrentDay}
                value={currentDay}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  setCurrentDay(Number.isFinite(value) ? Math.max(0, Math.min(maxCurrentDay, value)) : 0);
                }}
                className="w-24"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="durationDays">Days ahead</Label>
              <Input
                id="durationDays"
                type="number"
                min={1}
                value={durationDays}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  setDurationDays(Number.isFinite(value) && value > 0 ? Math.floor(value) : 1);
                }}
                className="w-28"
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex items-center gap-2">
            <Tabs value={priceUnit} onValueChange={(value) => changePriceUnit(value as PriceUnit)}>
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
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <CategoryFilter
          categories={categories}
          selected={new Set(categories.filter((c) => !hiddenCategories.has(c)))}
          onToggle={toggleCategory}
          onSelectAll={selectAllCategories}
          onDeselectAll={deselectAllCategories}
          game={game}
        />
        <div className="flex flex-wrap items-end gap-4">
          <SearchInput value={searchText} onChange={changeSearchText} />
          <NumericRangeFilter
            key={priceUnit}
            label={`cost (${priceUnitLabel(priceUnit)})`}
            onChange={changeNowRange}
            initialMin={nowRange.min}
          />
        </div>
        {isPending && (
          <div className="flex h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
            <p className="text-sm">
              Forecasting day {currentDay} &rarr; day {targetDay}&hellip; The first one can take a moment.
            </p>
          </div>
        )}
        {failed && <LoadFailed onRetry={retry} />}
        {!isPending && !failed && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No historical matches for day {currentDay} to day {targetDay} - try an earlier day or shorter duration.
          </p>
        )}
        {!isPending && rows.length > 0 && (
          <MobileSortControl
            options={[
              { key: "now", label: `Now (${priceUnitLabel(priceUnit)})` },
              { key: "predicted", label: `Predicted (${priceUnitLabel(priceUnit)})` },
              { key: "actualFuture", label: `Actual future (${priceUnitLabel(priceUnit)})` },
              { key: "predictedX", label: "Predicted %" },
              { key: "actualX", label: "Actual %" },
            ]}
            sort={sort}
            onSort={handleSort}
            filterLabel="Confidence"
            filter={<ConfidenceTierFilter hidden={hiddenConfidenceTiers} onToggle={toggleConfidenceTier} large />}
          />
        )}
        {!isPending && rows.length > 0 && (
          <div className="flex flex-col gap-2 sm:hidden">
            {pagedRows.map((r) => (
              <ItemHistoryCard
                key={`${r.category}-${r.name}`}
                displayName={r.name}
                category={r.category}
                historyName={r.historyName}
                variant={r.variant}
                currentDay={currentDay}
                targetDay={currentDay + durationDays}
                currentValue={activePrice(r.actualNowChaos, r.actualNowDivine, priceUnit)}
                predictedValue={activePrice(r.predictedChaosValue, r.predictedDivineValue, priceUnit)}
                priceUnit={priceUnit}
                baseDivisor={chaosDivisor}
                game={game}
                actualLeague={league}
                fields={[
                  {
                    label: "Confidence",
                    value: (
                      <ConfidenceBadge
                        score={activeConfidence(r.confidence, r.confidenceDivine, priceUnit)}
                        upFraction={priceUnit !== "divine" ? r.upFraction : r.upFractionDivine}
                        leagueCount={priceUnit !== "divine" ? r.leagueCount : r.leagueCountDivine}
                        forecastSpread={priceUnit !== "divine" ? r.forecastSpread : undefined}
                      />
                    ),
                    emphasized: true,
                  },
                  { label: "Category", value: humanizeCategoryName(r.filterCategory) },
                  { label: `Now (${priceUnitLabel(priceUnit)})`, value: formatPriceValue(r.actualNowChaos, r.actualNowDivine, priceUnit) },
                  { label: `Predicted (${priceUnitLabel(priceUnit)})`, value: formatPriceValue(r.predictedChaosValue, r.predictedDivineValue, priceUnit) },
                  { label: `Actual future (${priceUnitLabel(priceUnit)})`, value: formatPriceValue(r.actualFutureChaos, r.actualFutureDivine, priceUnit) },
                ]}
                // Only the two figures this whole tool exists to compare - predicted vs. what
                // actually happened - go on the right (unwrapped, so keeping it to two keeps it
                // from overflowing a narrow card); everything else wraps in `fields` on the left.
                rightFields={[
                  { label: "Predicted %", value: formatPercentChange(r.predictedRatio, r.predictedRatioDivine, priceUnit), emphasized: true },
                  { label: "Actual %", value: formatPercentChange(r.actualRatio, r.actualRatioDivine, priceUnit), emphasized: true },
                ]}
              />
            ))}
          </div>
        )}
        {!isPending && rows.length > 0 && (
          // Keyed on rows.length, not pagedRows.length - the header (and the Confidence column's
          // tier filter it carries) must stay visible even when every row is currently filtered
          // out, or there'd be no way to re-enable a hidden tier once all three are off and the
          // table disappears out from under the controls that could undo it.
          <Table className="hidden sm:table">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[140px] sm:w-[200px] lg:w-[280px]">Item</TableHead>
                {/* Category/Actual future are dropped below `sm` - mobile keeps Now/Predicted (the
                    actual prices) plus Predicted %/Actual % (this tool's whole point: comparing the
                    two) and Confidence. Actual future's absolute price is still one tap away in the
                    expanded row's chart, same as Category. */}
                <TableHead className="hidden text-center sm:table-cell">Category</TableHead>
                <SortableHeader
                  label={`Now (${priceUnitLabel(priceUnit)})`}
                  sortKey="now"
                  sort={sort}
                  onSort={handleSort}
                />
                <SortableHeader
                  label={`Predicted (${priceUnitLabel(priceUnit)})`}
                  sortKey="predicted"
                  sort={sort}
                  onSort={handleSort}
                />
                <SortableHeader
                  label={`Actual future (${priceUnitLabel(priceUnit)})`}
                  sortKey="actualFuture"
                  sort={sort}
                  onSort={handleSort}
                  className="hidden sm:table-cell"
                />
                <SortableHeader label="Predicted %" sortKey="predictedX" sort={sort} onSort={handleSort} />
                <SortableHeader label="Actual %" sortKey="actualX" sort={sort} onSort={handleSort} />
                <TableHead>
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-muted-foreground">Confidence</span>
                    <ConfidenceTierFilter hidden={hiddenConfidenceTiers} onToggle={toggleConfidenceTier} />
                  </div>
                </TableHead>
                <TableHead className="w-6 px-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedRows.map((r) => (
                <ItemHistoryRow
                  key={`${r.category}-${r.name}`}
                  displayName={r.name}
                  category={r.category}
                  historyName={r.historyName}
                  variant={r.variant}
                  currentDay={currentDay}
                  targetDay={currentDay + durationDays}
                  currentValue={activePrice(r.actualNowChaos, r.actualNowDivine, priceUnit)}
                  predictedValue={activePrice(r.predictedChaosValue, r.predictedDivineValue, priceUnit)}
                  priceUnit={priceUnit}
                  baseDivisor={chaosDivisor}
                  game={game}
                  actualLeague={league}
                  colSpan={8}
                >
                  <TableCell className="hidden sm:table-cell">
                    <div className="flex justify-center">
                      <Badge variant="secondary">{humanizeCategoryName(r.filterCategory)}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    {formatPriceValue(r.actualNowChaos, r.actualNowDivine, priceUnit)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatPriceValue(r.predictedChaosValue, r.predictedDivineValue, priceUnit)}
                  </TableCell>
                  <TableCell className="hidden text-right sm:table-cell">
                    {formatPriceValue(r.actualFutureChaos, r.actualFutureDivine, priceUnit)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatPercentChange(r.predictedRatio, r.predictedRatioDivine, priceUnit)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatPercentChange(r.actualRatio, r.actualRatioDivine, priceUnit)}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-center">
                      <ConfidenceBadge
                        score={activeConfidence(r.confidence, r.confidenceDivine, priceUnit)}
                        upFraction={priceUnit !== "divine" ? r.upFraction : r.upFractionDivine}
                        leagueCount={priceUnit !== "divine" ? r.leagueCount : r.leagueCountDivine}
                        forecastSpread={priceUnit !== "divine" ? r.forecastSpread : undefined}
                      />
                    </div>
                  </TableCell>
                </ItemHistoryRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!isPending && rows.length > 0 && visibleRows.length === 0 && missingKnownMatch && (
          <p className="text-sm text-muted-foreground">
            &quot;{missingKnownMatch.displayName}&quot; is real, always-tracked data - it&apos;s just not
            available for day {currentDay} &rarr; day {targetDay} specifically. This happens when an item&apos;s
            {league} price tracking started partway through the league (common for late-game uniques and
            corrupted-implicit variant breakdowns), or when a variant only ever existed in {league} itself, leaving
            too few other leagues to train a prediction from at any day. Try a different Current day, or search
            without a variant.
          </p>
        )}
        {!isPending && rows.length > 0 && visibleRows.length === 0 && !missingKnownMatch && (
          <p className="text-sm text-muted-foreground">No rows match the current filters.</p>
        )}
        {!isPending && (
          <Pagination
            page={Math.min(page, pageCount - 1)}
            pageCount={pageCount}
            totalRows={visibleRows.length}
            onPageChange={setPage}
          />
        )}
      </CardContent>
    </Card>
  );
}
