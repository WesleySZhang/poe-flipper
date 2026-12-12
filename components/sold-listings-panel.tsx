"use client";

import { useMemo, useState } from "react";
import { LoadFailed } from "@/components/load-failed";
import { fetchJson, useLoad } from "@/lib/use-load";
import { AlertTriangle, Check, Copy, Loader2, Pause } from "lucide-react";
import { cn } from "cn";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MobileSortControl } from "@/components/mobile-sort-control";
import { Pagination } from "@/components/pagination";
import { PoeItemTooltip } from "@/components/poe-item-tooltip";
import { SearchInput } from "@/components/search-input";
import { NumericRangeFilter, isWithinRange, type NumericRange } from "@/components/numeric-range-filter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TradeSiteLink } from "@/components/trade-site-link";
import { sortByKey, toggleSort, type SortState } from "@/lib/sort";
import {
  LISTING_MAX_AGE_DAYS,
  MAX_TRACKED_LISTINGS,
  SOLD_PAGE_DAYS,
  UNSOLD_PAGE_DAYS,
  currentPrice,
  formatSearchTotal,
  listedDurationMs,
  priceSpans,
  type ListingPrice,
  priceInDivines,
  type SoldListingsResponse,
  type TrackedListing,
} from "@/lib/sold-tracker";
import { itemGameText } from "@/lib/item-text";
import type { Game } from "@/lib/games";
import { useGame } from "@/lib/use-game";

const PAGE_SIZE = 25;

type SortKey = "ended" | "listed" | "price" | "duration";
// The page file holds recently ended listings and those still up - see buildSoldListingsFile.
type Tab = "sold" | "unsold";

const TAB_LABEL: Record<Tab, string> = { sold: "Sold", unsold: "Unsold" };
const TAB_TITLE: Record<Tab, string> = {
  sold: `Last ${SOLD_PAGE_DAYS} days`,
  unsold: `Still listed, or expired (up ${LISTING_MAX_AGE_DAYS} days) in the last ${UNSOLD_PAGE_DAYS} days`,
};
// The end date's sort label per tab; on Unsold it's the expiry, or the last check for one still up.
const ENDED_LABEL: Record<Tab, string> = { sold: "Sold", unsold: "Last seen" };

/** A price in divines within the range; one with no known rate (undefined) never is. */
function inPriceRange(divines: number | undefined, range: NumericRange): boolean {
  return divines !== undefined && Number.isFinite(divines) && isWithinRange(divines, range);
}

// The sold (on Unsold: expired / last seen) date filter, in days back from the page load; "any" = no limit.
const ENDED_WITHIN = [
  { key: "any", label: "Any time" },
  { key: "1", label: "Last 24 hours" },
  { key: "3", label: "Last 3 days" },
  { key: "7", label: "Last 7 days" },
  { key: "30", label: "Last 30 days" },
] as const;
type EndedWithin = (typeof ENDED_WITHIN)[number]["key"];

// Listings still up count as unsold.
function tabOf(t: TrackedListing): Tab {
  return t.status === "sold" ? "sold" : "unsold";
}

function fetchSoldListings(game: Game, signal: AbortSignal): Promise<SoldListingsResponse | null> {
  return fetchJson(`/api/sold-listings?game=${game}`, signal);
}

const CURRENCY_SHORT: Record<string, string> = { divine: "d", chaos: "c", exalted: "ex" };

function formatPrice(p: ListingPrice | undefined): string {
  if (!p) return "—";
  const short = CURRENCY_SHORT[p.currency];
  return short ? `${p.amount}${short}` : `${p.amount} ${p.currency}`;
}

function formatDate(iso: string | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days}d ${rest}h` : `${days}d`;
}

function endedAt(t: TrackedListing): string {
  return t.endedAt ?? t.lastSeen;
}

function itemName(t: TrackedListing): string {
  return t.item.name ? `${t.item.name} ${t.item.typeLine}` : t.item.typeLine;
}

function matchesSearch(t: TrackedListing, text: string): boolean {
  if (!text) return true;
  return [itemName(t), ...t.searches, ...t.item.implicits, ...t.item.mods].some((s) => s.toLowerCase().includes(text));
}

/** The price as the item's note reads on the trade site, e.g. "~b/o 100 divine". */
function priceNote(t: TrackedListing): string | undefined {
  const p = currentPrice(t);
  return p ? `${p.type ?? "~b/o"} ${p.amount} ${p.currency}` : undefined;
}

/** Every price the listing had, oldest first: earlier ones struck through, each with how long it
 *  stood at that price. The last is the price it sold (or expired) at. */
function PriceTimeline({ t, now }: { t: TrackedListing; now: string }) {
  return (
    <ul className="flex flex-col">
      {priceSpans(t, now).map((s) => (
        <li key={s.price.at} className="flex items-baseline justify-between gap-3" title={`From ${formatDate(s.price.at)}`}>
          <span className={cn(s.current ? "text-base font-semibold" : "text-sm text-muted-foreground line-through")}>
            {formatPrice(s.price)}
          </span>
          <span className="text-xs text-muted-foreground">{formatDuration(s.durationMs)}</span>
        </li>
      ))}
    </ul>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function SearchLinks({ t, searchLinks }: { t: TrackedListing; searchLinks: Map<string, string> }) {
  return (
    <>
      {t.searches.map((label) => (
        <span key={label} className="inline-flex items-center gap-1">
          {label}
          {searchLinks.get(label) && <TradeSiteLink href={searchLinks.get(label)!} className="size-3.5" />}
        </span>
      ))}
    </>
  );
}

/** The listing's own facts, stacked: price history, then listed / sold / time up / search. */
/** Copies the item in the game's Ctrl+C text (lib/item-text.ts). */
function CopyItemButton({ t }: { t: TrackedListing }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      className="self-start"
      title="Copies the item as the game's Ctrl+C text - pastes into Path of Building, Craft of Exile and the trade site"
      onClick={() => {
        void navigator.clipboard.writeText(itemGameText(t.item, currentPrice(t))).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : "Copy item"}
    </Button>
  );
}

function ListingFacts({ t, now, searchLinks, game }: { t: TrackedListing; now: string; searchLinks: Map<string, string>; game: Game }) {
  const endedLabel = t.status === "sold" ? "Sold" : t.status === "unsold" ? "Expired" : "Last seen";
  return (
    <div className="flex flex-col gap-2">
      <div>
        <span className="text-xs text-muted-foreground">Price · time at price</span>
        <PriceTimeline t={t} now={now} />
      </div>
      <div className="flex flex-col gap-0.5 border-t border-border pt-2">
        <Field label="Listed">{formatDate(t.listedAt)}</Field>
        <Field label={endedLabel}>{formatDate(endedAt(t))}</Field>
        <Field label="Time up">{formatDuration(listedDurationMs(t, now))}</Field>
        <Field label="Search">
          <SearchLinks t={t} searchLinks={searchLinks} />
        </Field>
      </div>
      {/* PoE2's trade API has no item text to rebuild the copy from. */}
      {game === "poe1" && <CopyItemButton t={t} />}
      {(t.status === "listed" || t.reappeared || t.resoldAs || t.resaleOf) && (
        <div className="flex flex-wrap gap-1.5">
          {t.status === "listed" && (
            <Badge variant="secondary" title="Not sold yet; still on the trade site at the last check">
              Still listed
            </Badge>
          )}
          {t.reappeared && (
            <Badge
              variant="outline"
              title={`Pulled and relisted by the same seller - not counted as a sale${
                t.relists?.length ? ` (${t.relists.map((r) => `gone ${formatDate(r.goneAt)}, back ${formatDate(r.backAt)}`).join("; ")})` : ""
              }`}
            >
              Relisted
            </Badge>
          )}
          {t.resoldAs && (
            <Badge variant="outline" title="Listed again later by a new seller">
              Resold
            </Badge>
          )}
          {t.resaleOf && (
            <Badge variant="outline" title="Bought earlier (see Sold), now listed by a new seller">
              Resale
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Listings the sold listing tracker followed, by what happened to them - see lib/sold-tracker.ts for
 * how a sale is decided and scripts/track-sold-listings.ts for the tracker itself. One row per item:
 * the item drawn like the game's tooltip, and its listing facts stacked beside it (under it on a
 * phone).
 */
export function SoldListingsPanel() {
  const game = useGame();
  return game && <SoldListingsGamePanel key={game} game={game} />;
}

function SoldListingsGamePanel({ game }: { game: Game }) {
  const [file, setFile] = useState<SoldListingsResponse | null>(null);
  const [tab, setTab] = useState<Tab>("sold");
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(0);
  // Most recently sold first (on Unsold: most recently seen or expired).
  const [sort, setSort] = useState<SortState<SortKey>>({ key: "ended", direction: "desc" });
  // Durations count up to "now" for anything still open; fixed per load so renders stay pure.
  const [loadedAt, setLoadedAt] = useState(() => new Date(0).toISOString());

  const { isPending, failed, retry } = useLoad(async (signal) => {
    setFile(await fetchSoldListings(game, signal));
    setLoadedAt(new Date().toISOString());
    setPage(0);
  }, [game]);

  const listings = useMemo(() => file?.listings ?? [], [file]);
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { sold: 0, unsold: 0 };
    for (const t of listings) c[tabOf(t)]++;
    return c;
  }, [listings]);

  // Searches picked as filters at the top; empty = every search.
  const [pickedSearches, setPickedSearches] = useState<Set<string>>(() => new Set());
  const tabListings = useMemo(() => listings.filter((t) => tabOf(t) === tab), [listings, tab]);
  // How many of this tab's listings each search found.
  const searchCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const t of tabListings) for (const label of t.searches) c.set(label, (c.get(label) ?? 0) + 1);
    return c;
  }, [tabListings]);

  const normalizedSearch = searchText.trim().toLowerCase();
  // Price in divines at today's rates, like the price sort; with a bound set, a listing whose
  // currency has no rate can't be placed, so it's left out (see inPriceRange).
  const [priceRange, setPriceRange] = useState<NumericRange>({});
  const priceFiltered = priceRange.min !== undefined || priceRange.max !== undefined;
  const [endedWithin, setEndedWithin] = useState<EndedWithin>("any");
  const endedSinceMs = endedWithin === "any" ? undefined : Date.parse(loadedAt) - Number(endedWithin) * 24 * 60 * 60 * 1000;
  const visible = useMemo(
    () =>
      sortByKey(
        tabListings.filter(
          (t) =>
            (pickedSearches.size === 0 || t.searches.some((l) => pickedSearches.has(l))) &&
            matchesSearch(t, normalizedSearch) &&
            (!priceFiltered || inPriceRange(priceInDivines(currentPrice(t), file?.chaosRates), priceRange)) &&
            (endedSinceMs === undefined || Date.parse(endedAt(t)) >= endedSinceMs)
        ),
        sort,
        (t, key) => {
          switch (key) {
            case "ended":
              return Date.parse(endedAt(t));
            case "listed":
              return Date.parse(t.listedAt);
            case "price": {
              // In divines: other currencies at today's rates (chaosRates); one with no rate sorts last.
              const p = currentPrice(t);
              return priceInDivines(p, file?.chaosRates);
            }
            case "duration":
              return listedDurationMs(t, loadedAt);
          }
        }
      ),
    [tabListings, pickedSearches, normalizedSearch, sort, loadedAt, file?.chaosRates, priceFiltered, priceRange, endedSinceMs]
  );
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const pageStart = Math.min(page, pageCount - 1) * PAGE_SIZE;
  const paged = visible.slice(pageStart, pageStart + PAGE_SIZE);

  function changeTab(value: Tab) {
    setTab(value);
    setPage(0);
  }

  function changePickedSearches(next: Set<string>) {
    setPickedSearches(next);
    setPage(0);
  }

  function toggleSearch(label: string) {
    const next = new Set(pickedSearches);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    changePickedSearches(next);
  }

  function changePriceRange(range: NumericRange) {
    setPriceRange(range);
    setPage(0);
  }

  function changeEndedWithin(value: EndedWithin) {
    setEndedWithin(value);
    setPage(0);
  }

  function changeSearchText(text: string) {
    setSearchText(text);
    setPage(0);
  }

  function handleSort(key: SortKey) {
    setSort((prev) => toggleSort(prev, key));
    setPage(0);
  }

  const searchLinks = new Map((file?.searches ?? []).map((s) => [s.label, s.url]));
  // The owner's pauses: the control branch as set now, else the file's markers from the last save.
  const gamePausedAt = file?.control ? file.control.pausedAt : file?.pausedAt;
  const searchPausedAt = (label: string, marker: string | undefined) => (file?.control ? file.control.pausedSearches?.[label] : marker);

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        {/* Searches (as filters: none picked = all) on the left, Sold/Unsold on the right. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {file && file.searches.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={pickedSearches.size === 0}
                onClick={() => changePickedSearches(new Set())}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm",
                  pickedSearches.size === 0 ? "border-primary bg-primary text-primary-foreground" : "border-border"
                )}
              >
                All <span className="opacity-70">{tabListings.length}</span>
              </button>
              {file.searches.map((s) => {
                const on = pickedSearches.has(s.label);
                const pausedAt = s.removed ? undefined : searchPausedAt(s.label, s.userPaused);
                return (
                  <div
                    key={s.label}
                    className={cn(
                      "flex items-center rounded-md border text-sm",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-border",
                      s.removed && !on && "border-dashed text-muted-foreground"
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleSearch(s.label)}
                      title={
                        (s.removed && `Removed ${formatDate(s.removed)} - no longer tracked; its sales stay`) ||
                        s.error ||
                        (pausedAt && `Paused ${formatDate(pausedAt)} - no new listings; tracked ones still checked`) ||
                        s.paused ||
                        `${s.total !== undefined ? `${formatSearchTotal(s.total)} listed now. ` : ""}${s.lastRun ? `Last run ${formatDate(s.lastRun)}` : "Not run yet"}`
                      }
                      className="flex h-8 items-center gap-1.5 pl-2.5 pr-1"
                    >
                      {s.label}
                      <span className="opacity-70">{searchCounts.get(s.label) ?? 0}</span>
                      {s.removed && <span>· removed</span>}
                      {pausedAt && (
                        <span className={cn("flex items-center gap-0.5", !on && "text-muted-foreground")}>
                          · <Pause className="size-3" aria-hidden /> paused
                        </span>
                      )}
                      {s.paused && <span className={on ? "" : "text-destructive"}>· over limit</span>}
                      {(s.error || s.missedListings) && (
                        <AlertTriangle className="size-3.5" aria-label={s.error ? "Search failed" : "Missed listings"} />
                      )}
                    </button>
                    <TradeSiteLink href={s.url} className="mr-2 size-3.5" />
                  </div>
                );
              })}
            </div>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-3">
            {isPending && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
            <Tabs value={tab} onValueChange={(value) => changeTab(value as Tab)}>
              <TabsList>
                {(["sold", "unsold"] as const).map((s) => (
                  <TabsTrigger key={s} value={s} title={TAB_TITLE[s]}>
                    {TAB_LABEL[s]} {counts[s]}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </div>
        {file && (
          <div className="flex flex-col gap-2">
            <p
              className="text-xs text-muted-foreground"
              title={`Instant buyout, listed in the last week. Sold = no longer listed. Unsold = still listed, or expired after ${LISTING_MAX_AGE_DAYS} days. An item the same seller relists isn't counted as sold; one pulled for good looks like a sale.`}
            >
              Tracking {file.trackedCount.toLocaleString("en-US")} / {MAX_TRACKED_LISTINGS.toLocaleString("en-US")} listings · instant buyout · updated {formatDate(file.updatedAt)}
            </p>
            {gamePausedAt && (
              <p className="flex items-center gap-1.5 text-xs font-medium" title="Nothing is checked or added until it's resumed">
                <Pause className="size-3.5 shrink-0" />
                Tracking paused since {formatDate(gamePausedAt)}
              </p>
            )}
            {file.atCapacity && (
              <p className="flex items-center gap-1.5 text-xs text-destructive">
                <AlertTriangle className="size-3.5 shrink-0" />
                Tracking limit ({MAX_TRACKED_LISTINGS}) reached - new listings skipped
              </p>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <SearchInput value={searchText} onChange={changeSearchText} placeholder="Search items or mods..." />
          <NumericRangeFilter label="price (d)" onChange={changePriceRange} />
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium whitespace-nowrap">{ENDED_LABEL[tab]}</span>
            <Select value={endedWithin} onValueChange={(value) => changeEndedWithin(value as EndedWithin)}>
              <SelectTrigger className="h-8 w-36" size="sm" aria-label={`${ENDED_LABEL[tab]} within`}>
                <SelectValue>{(value: EndedWithin) => ENDED_WITHIN.find((o) => o.key === value)?.label ?? value}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {ENDED_WITHIN.map((o) => (
                  <SelectItem key={o.key} value={o.key}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!isPending && file && listings.length > 0 && (
            <div className="w-full sm:ml-auto sm:w-auto">
              <MobileSortControl
                allWidths
                options={[
                  { key: "ended", label: ENDED_LABEL[tab] },
                  { key: "listed", label: "Listed" },
                  { key: "price", label: "Price" },
                  { key: "duration", label: "Time up" },
                ]}
                sort={sort}
                onSort={handleSort}
              />
            </div>
          )}
        </div>
        {isPending && (
          <div className="flex h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
            <p className="text-sm">Loading listings...</p>
          </div>
        )}
        {failed && <LoadFailed onRetry={retry} />}
        {!isPending && !failed && !file && <p className="text-sm text-muted-foreground">No tracker data yet.</p>}
        {!isPending && file && (
          <div className="flex flex-col gap-2">
            {paged.map((t) => (
              <div
                key={t.id}
                className="grid grid-cols-1 gap-3 rounded-lg border border-border p-2 sm:grid-cols-[minmax(0,1fr)_15rem] sm:p-3"
              >
                <PoeItemTooltip item={t.item} price={priceNote(t)} showRanges />
                <ListingFacts t={t} now={loadedAt} searchLinks={searchLinks} game={game} />
              </div>
            ))}
          </div>
        )}
        {!isPending && file && visible.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {listings.length === 0 ? "No listings tracked yet." : `No ${TAB_LABEL[tab].toLowerCase()} listings match.`}
          </p>
        )}
        <Pagination page={Math.min(page, pageCount - 1)} pageCount={pageCount} totalRows={visible.length} onPageChange={setPage} />
      </CardContent>
    </Card>
  );
}
