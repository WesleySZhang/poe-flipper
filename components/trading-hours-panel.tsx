"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { LoadFailed } from "@/components/load-failed";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MobileSortControl } from "@/components/mobile-sort-control";
import { Pagination } from "@/components/pagination";
import { SearchInput } from "@/components/search-input";
import { SortableHeader } from "@/components/sortable-header";
import { itemPagePath } from "@/lib/games";
import { sortByKey, toggleSort, type SortState } from "@/lib/sort";
import { TRADING_HOURS_MIN_DAYS, type ItemTradingHours, type TradingHoursFile } from "@/lib/trading-hours";
import { fetchJson, useLoad } from "@/lib/use-load";
import { cn } from "cn";

const PAGE_SIZE = 25;
type SortKey = "edge" | "price" | "volume";

/** A UTC hour as the visitor's local clock time ("07:00", or "05:30" in a half-hour zone). */
/** Today at `utcHour` UTC, so the local clock uses today's offset (summer time included). */
function atUtcHour(utcHour: number): Date {
  const d = new Date();
  d.setUTCHours(utcHour, 0, 0, 0);
  return d;
}

function localTime(utcHour: number): string {
  return atUtcHour(utcHour).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Axis label: just the hour ("6 AM", "18"), with minutes only in a half-hour zone. */
function localTick(utcHour: number): string {
  const d = atUtcHour(utcHour);
  return d.toLocaleTimeString([], d.getMinutes() ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
}

/** Minutes past local midnight for a UTC hour - orders the strip from local midnight. */
function localMinutes(utcHour: number): number {
  const d = atUtcHour(utcHour);
  return d.getHours() * 60 + d.getMinutes();
}

function utcOffsetLabel(): string {
  const minutes = -new Date().getTimezoneOffset();
  if (minutes === 0) return "UTC";
  const sign = minutes > 0 ? "+" : "−";
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

const pct = (log: number) => `${(Math.exp(log) - 1) * 100 >= 0 ? "+" : ""}${((Math.exp(log) - 1) * 100).toFixed(1)}%`;

function formatExalted(value: number): string {
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : value >= 1 ? 2 : 3;
  return `${value.toLocaleString("en-US", { maximumFractionDigits: digits })}ex`;
}

function formatVolume(value: number): string {
  return `${value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })}ex`;
}

/**
 * 24 cells, local midnight first. Cheaper-than-usual hours in the highlighter (a time to buy),
 * dearer ones in black (a time to sell), shade by how far from the day's average; the current hour
 * is outlined. Cell title gives the hour and the figure.
 */
function HourStrip({ profile, className, ticks = false }: { profile: number[]; className?: string; ticks?: boolean }) {
  const order = useMemo(() => Array.from({ length: 24 }, (_, h) => h).sort((a, b) => localMinutes(a) - localMinutes(b)), []);
  const nowUtc = new Date().getUTCHours();
  const scale = Math.max(...profile.map(Math.abs)) || 1;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="grid grid-cols-24 gap-px" role="img" aria-label={`Price by hour: cheapest ${localTime(order.reduce((a, b) => (profile[b] < profile[a] ? b : a)))}, dearest ${localTime(order.reduce((a, b) => (profile[b] > profile[a] ? b : a)))}`}>
        {order.map((h) => {
          const v = profile[h];
          const strength = Math.min(1, Math.abs(v) / scale);
          return (
            <div
              key={h}
              title={`${localTime(h)}: ${pct(v)} vs the day's average`}
              className={cn("h-5", h === nowUtc && "outline-2 -outline-offset-2 outline-foreground")}
              style={{
                background:
                  v < 0
                    ? `color-mix(in srgb, var(--highlight) ${Math.round(15 + 85 * strength)}%, var(--background))`
                    : `color-mix(in srgb, var(--foreground) ${Math.round(8 + 72 * strength)}%, var(--background))`,
              }}
            />
          );
        })}
      </div>
      {ticks && (
        <div className="grid grid-cols-24 text-[11px] text-muted-foreground tabular-nums">
          {order.map((h, i) => (
            <span key={h} className={cn("whitespace-nowrap", i % 6 !== 0 && "invisible")}>
              {localTick(h)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function HoursCell({ hour, label }: { hour: number; label: string }) {
  return (
    <span className="whitespace-nowrap tabular-nums" title={`${label} around ${localTime(hour)} your time`}>
      {localTime(hour)}
    </span>
  );
}

/** PoE 2's Best trading hours: when each exchange item usually trades cheapest and dearest. */
export function TradingHoursPanel() {
  const [data, setData] = useState<TradingHoursFile | undefined>();
  const [searchText, setSearchText] = useState("");
  const [sort, setSort] = useState<SortState<SortKey>>({ key: "edge", direction: "desc" });
  const [page, setPage] = useState(0);

  const { isPending, failed, retry } = useLoad(async (signal) => {
    setData(await fetchJson<TradingHoursFile>("/api/trading-hours", signal));
  }, []);

  const rows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const filtered = (data?.items ?? []).filter((r) => r.name.toLowerCase().includes(q));
    return sortByKey(filtered, sort, (r: ItemTradingHours, key) => (key === "edge" ? r.edge : key === "price" ? r.price : r.volumePerDay));
  }, [data, searchText, sort]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const pageStart = Math.min(page, pageCount - 1) * PAGE_SIZE;
  const paged = rows.slice(pageStart, pageStart + PAGE_SIZE);

  function handleSort(key: SortKey) {
    setSort((prev) => toggleSort(prev, key));
    setPage(0);
  }

  const collecting = data !== undefined && data.daysCollected < TRADING_HOURS_MIN_DAYS;
  const market = data?.market;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <SearchInput
            value={searchText}
            onChange={(t) => {
              setSearchText(t);
              setPage(0);
            }}
          />
          {data && !collecting && (
            <p
              className="ml-auto text-[11px] text-muted-foreground"
              title="From the last 14 days of the Currency Exchange's Exalted pairs. Highlighted = cheaper than usual, grey = dearer."
            >
              Your time ({utcOffsetLabel()}) · last {data.daysCollected} days
            </p>
          )}
        </div>

        {isPending && (
          <div className="flex h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
            <p className="text-sm">Loading trading hours...</p>
          </div>
        )}
        {failed && <LoadFailed onRetry={retry} />}
        {collecting && (
          <p className="text-sm text-muted-foreground">
            Collecting hourly trades: {data.daysCollected} of {TRADING_HOURS_MIN_DAYS} days.
          </p>
        )}

        {market && !collecting && (
          <section className="flex flex-col gap-2 border-t-[3px] border-foreground pt-3" aria-labelledby="market-hours">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="market-hours" className="text-sm font-bold">
                Whole market
              </h2>
              <p className="text-xs text-muted-foreground">
                Cheapest around <span className="font-bold text-foreground">{localTime(market.indexOf(Math.min(...market)))}</span>, dearest
                around <span className="font-bold text-foreground">{localTime(market.indexOf(Math.max(...market)))}</span>
              </p>
            </div>
            <HourStrip profile={market} ticks />
          </section>
        )}

        {data && !collecting && rows.length === 0 && <p className="text-sm text-muted-foreground">No items with a steady pattern.</p>}

        {rows.length > 0 && (
          <>
            <MobileSortControl
              options={[
                { key: "edge", label: "Gain" },
                { key: "price", label: "Price (ex)" },
                { key: "volume", label: "Traded / day" },
              ]}
              sort={sort}
              onSort={handleSort}
            />
            <div className="flex flex-col gap-2 sm:hidden">
              {paged.map((r) => (
                <div key={r.id} className="flex flex-col gap-2 border-b border-border pb-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <Link href={itemPagePath("poe2", "currency", r.name)} className="font-medium underline-offset-4 hover:underline">
                      {r.name}
                    </Link>
                    <span className="bg-highlight px-1 text-sm font-bold text-highlight-foreground tabular-nums">{pct(r.edge)}</span>
                  </div>
                  <div className="flex gap-4 text-sm">
                    <span>
                      <span className="text-muted-foreground">Buy </span>
                      <HoursCell hour={r.cheapHour} label="Cheapest" />
                    </span>
                    <span>
                      <span className="text-muted-foreground">Sell </span>
                      <HoursCell hour={r.dearHour} label="Dearest" />
                    </span>
                    <span className="ml-auto text-muted-foreground tabular-nums">{formatExalted(r.price)}</span>
                  </div>
                  <HourStrip profile={r.profile} />
                </div>
              ))}
            </div>
            <Table className="hidden sm:table">
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <SortableHeader label="Price (ex)" sortKey="price" sort={sort} onSort={handleSort} />
                  <TableHead className="text-right">Buy at</TableHead>
                  <TableHead className="text-right">Sell at</TableHead>
                  <SortableHeader
                    label={<span title="Buying at the cheap hour and selling at the dear one, checked on days the hours weren't picked from">Gain</span>}
                    sortKey="edge"
                    sort={sort}
                    onSort={handleSort}
                  />
                  <SortableHeader label="Traded / day" sortKey="volume" sort={sort} onSort={handleSort} />
                  <TableHead className="w-[30%] min-w-48">Your day</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paged.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link href={itemPagePath("poe2", "currency", r.name)} className="underline-offset-4 hover:underline">
                        {r.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatExalted(r.price)}</TableCell>
                    <TableCell className="text-right">
                      <HoursCell hour={r.cheapHour} label="Cheapest" />
                    </TableCell>
                    <TableCell className="text-right">
                      <HoursCell hour={r.dearHour} label="Dearest" />
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="bg-highlight px-1 font-bold text-highlight-foreground tabular-nums">{pct(r.edge)}</span>
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground tabular-nums">{formatVolume(r.volumePerDay)}</TableCell>
                    <TableCell>
                      <HourStrip profile={r.profile} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination page={Math.min(page, pageCount - 1)} pageCount={pageCount} totalRows={rows.length} onPageChange={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
