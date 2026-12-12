"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "cn";
import { GAMES, type Game } from "@/lib/games";
import { activePrice, priceUnitLabel, type PriceUnit } from "@/lib/price-unit";
import type { LeagueSeries } from "@/lib/price-history";

export type PriceHistoryFetchState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "loaded"; series: LeagueSeries[] };

// Fixed logical coordinate space for the main chart. The container is sized via CSS aspect-ratio
// (not a fixed height) so the rendered chart always keeps this exact 2.5:1 shape regardless of how
// wide its table cell ends up - a fixed height + preserveAspectRatio="none" used to stretch the
// chart vertically/horizontally out of proportion on a wide row.
const VIEW_WIDTH = 600;
const VIEW_HEIGHT = 240;
// left is sized to fit the Y-axis price labels drawn next to each gridline (formatTick's longest
// typical output, e.g. "123.4c"). bottom fits two stacked rows of x-axis text: the current/target
// day labels, and below them the plotted day-range labels.
const MARGIN = { top: 22, right: 16, bottom: 22, left: 38 };
// The SVG's viewBox is a FIXED logical size (600x240) regardless of the container's real rendered
// width - on a narrow mobile card (a couple hundred real px), that fixed viewBox is scaled down a
// lot more than on a wide desktop table cell, so the same viewBox-unit font size that reads fine on
// desktop shrinks to illegible real pixels on mobile. Bigger axis text needs a bigger margin to fit
// without crowding/clipping, hence both are bumped together here.
const MOBILE_AXIS_FONT_SIZE = 15;
const MOBILE_MARGIN = { top: 36, right: 16, bottom: 36, left: 66 };
const PLOT_WIDTH = VIEW_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = VIEW_HEIGHT - MARGIN.top - MARGIN.bottom;
const MOBILE_PLOT_WIDTH = VIEW_WIDTH - MOBILE_MARGIN.left - MOBILE_MARGIN.right;
const MOBILE_PLOT_HEIGHT = VIEW_HEIGHT - MOBILE_MARGIN.top - MOBILE_MARGIN.bottom;
const CHART_ASPECT_RATIO = `${VIEW_WIDTH} / ${VIEW_HEIGHT}`;
// Tailwind's own `sm` breakpoint - below this, the app shows the card list (see
// flip-suggestions-panel.tsx) instead of the table, so this is also where the chart itself should
// switch to its mobile layout.
const MOBILE_BREAKPOINT_QUERY = "(max-width: 639px)";
// The brush window can't shrink narrower than this many days, to avoid a degenerate/inverted zoom.
const MIN_ZOOM_DAYS = 1;
// A drag shorter than this (in view units) on the main chart is treated as a click/hover, not a
// deliberate zoom selection - otherwise every hover-then-slightly-move would zoom by accident.
const MIN_CHART_DRAG_VIEW_WIDTH = 8;
// The chart opens already zoomed to [currentDay - this, currentDay + this] (clamped to the actual
// data range) rather than the full history - a multi-hundred-day league squashes the trend around
// "now" into an unreadable sliver otherwise, and that's the window a trader actually cares about
// first. Still fully adjustable via the brush/drag afterward.
// Default zoom padding around [currentDay, targetDay] (or just currentDay, absent a targetDay) -
// proportional to that span rather than a fixed number of days, so Today/Target sit close to the
// window's edges regardless of whether the prediction is a few days or a few months. The right
// (Target-day) side keeps this padding; the left (Today) side deliberately uses much less (see
// DEFAULT_ZOOM_LEFT_* below) so Today sits noticeably closer to the window's left edge than Target
// sits to its right edge, rather than both being framed symmetrically.
const DEFAULT_ZOOM_PADDING_FRACTION = 0.1;
const DEFAULT_ZOOM_MIN_PADDING_DAYS = 2;
// Bumped up further - now that the current league's own real history (lib/current-league-history.ts)
// draws a solid line up to Today, more room on the left lets more of that actual lead-up be visible
// instead of Today sitting close to the plot edge.
const DEFAULT_ZOOM_LEFT_PADDING_FRACTION = 0.03;
const DEFAULT_ZOOM_LEFT_MIN_PADDING_DAYS = 2;
// Mobile's card is a lot narrower in real pixels than a desktop table cell, so the same padding
// fractions/floors as desktop leave the Today->Target span (the part that actually matters) as a
// smaller fraction of an already-small chart - tightened further here so that span fills more of
// the mobile chart's width, making it and its axis labels easier to read at a glance.
const MOBILE_DEFAULT_ZOOM_PADDING_FRACTION = 0.05;
const MOBILE_DEFAULT_ZOOM_MIN_PADDING_DAYS = 1;
const MOBILE_DEFAULT_ZOOM_LEFT_PADDING_FRACTION = 0.02;
const MOBILE_DEFAULT_ZOOM_LEFT_MIN_PADDING_DAYS = 1;
// Logical height of the brush's own mini-preview chart (its width tracks the track's rendered width
// via a 0-100 viewBox, since the track is already positioned with percentages).
const BRUSH_VIEW_HEIGHT = 40;
// Fraction of the data's log range added above and below the Y-axis domain, so a line sitting at
// the actual min/max isn't drawn flush against the plot edge (or the top/bottom gridline label).
const Y_AXIS_PADDING_FRACTION = 0.08;
// Shared size/color for every axis label (Y-axis price ticks and X-axis day labels alike), so they
// read as one consistent axis style rather than two different-looking sets of text.
const AXIS_FONT_SIZE = 7;
const AXIS_LABEL_COLOR = "var(--muted-foreground)";

// "Spotlight" (2026-12-05): every past league is one quiet gray, so the current league (and its
// forecast) is the only thing in black. A past league turns black only when spotlit - picked from
// the legend, or hovered on the chart - see spotLeague below. The tooltip names every league.
const PAST_LEAGUE_COLOR = "var(--chart-past)";
// Hovering a past league's line spotlights the nearest one within this many screen pixels.
const HOVER_LINE_TOLERANCE_PX = 10;

/** Screen distance from point (px, py) to the segment a-b. */
function segmentDistance(px: number, py: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / lengthSq));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}
const SPOTLIGHT_COLOR = "var(--foreground)";

function leagueColor(league: string, oursLeague: string): string {
  // The current league's own real history (lib/current-league-history.ts) gets the SAME color as the
  // "Predicted" series - together they're one visual story (solid = actually happened, dashed =
  // forecast), not just another comparison league.
  return league === oursLeague ? "var(--foreground)" : PAST_LEAGUE_COLOR;
}

function formatTick(value: number, unit: PriceUnit): string {
  const decimals = value < 1 ? (value < 0.01 ? 4 : 3) : value < 10 ? 2 : 1;
  // Trailing zeros stripped - a "nice" axis tick like 0.1 or 5 should read as "0.1c"/"5c", not
  // "0.100c"/"5.0c" just because the magnitude bucket above allows more decimal places.
  const numeric = value.toFixed(decimals).replace(/\.?0+$/, "");
  return `${numeric}${unit === "divine" ? "d" : priceUnitLabel(unit)}`;
}

const TARGET_TICK_COUNT = 4;

/**
 * "Nice" round Y-axis tick values for a linear price axis - the same "nice number" convention most
 * charting libraries (d3, matplotlib, ...) use: pick a round step (1, 2, 5, or 10x/100x/... of
 * those) closest to dividing [min, max] into TARGET_TICK_COUNT pieces, then take every multiple of
 * that step landing inside the range. Produces gridlines like 1/2/3/4/5 or 100/200/300 instead of
 * an arbitrary fraction of the raw range (e.g. 1.2/2.4/3.6/4.8).
 */
function niceLinearTicks(min: number, max: number): number[] {
  if (!(max > min)) return [min];

  const rawStep = (max - min) / TARGET_TICK_COUNT;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude; // in [1, 10)
  const niceStep = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;

  const start = Math.ceil(min / niceStep) * niceStep;
  const ticks: number[] = [];
  // Small epsilon guard against floating-point step accumulation drifting just past max.
  for (let v = start; v <= max + niceStep * 1e-9; v += niceStep) {
    // Snap away from float drift (e.g. 0.30000000000000004) by rounding to the step's own precision.
    ticks.push(Math.round(v / niceStep) * niceStep);
  }
  return ticks.length > 0 ? ticks : [min, max];
}

interface PlottedPoint {
  dayOffset: number;
  value: number;
}

interface PlottedSeries {
  league: string;
  color: string;
  /** Drawn dashed instead of solid - used for the "Predicted" series (see PriceHistoryChart's
   *  currentValue/predictedValue props), never for a real league's own price history. */
  dashed?: boolean;
  points: PlottedPoint[];
}

type BrushDragMode = "left" | "right" | "move";

/**
 * Horizontal range brush below the main chart - a track spanning the full day range with a
 * draggable/resizable window over it, its background a miniature preview of the same lines the main
 * chart shows (over the FULL, unzoomed range) so there's something to aim the window at. Drag either
 * handle to resize the window (zoom in/out); drag the window's body to pan it. Percentage-positioned
 * HTML/CSS for the interactive pieces (simpler pointer math for a purely horizontal, linear-scale
 * control than another coordinate system), with a small 0-100-viewBox SVG behind them for the preview
 * lines - the 0-100 span matches the percentage math exactly, so both use the same day->position
 * formula.
 */
function RangeBrush({
  fullMin,
  fullMax,
  valueMin,
  valueMax,
  onChange,
  series,
  priceDomain,
}: {
  fullMin: number;
  fullMax: number;
  valueMin: number;
  valueMax: number;
  onChange: (min: number, max: number) => void;
  series: PlottedSeries[];
  /** [priceMin, priceMax] over the FULL, unzoomed data - the preview always shows the whole
   *  history, regardless of the main chart's current zoom. */
  priceDomain: [number, number];
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ mode: BrushDragMode; startClientX: number; startMin: number; startMax: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fullRange = fullMax - fullMin || 1;
  const [priceMin, priceMax] = priceDomain;

  function valueAtClientX(clientX: number): number {
    const track = trackRef.current;
    if (!track) return fullMin;
    const rect = track.getBoundingClientRect();
    const fraction = (clientX - rect.left) / rect.width;
    return fullMin + Math.min(1, Math.max(0, fraction)) * fullRange;
  }

  // Three directly-declared handlers rather than one factory called inline in JSX to produce a
  // closure per drag mode - React Compiler's ref-safety lint flags a ref write reachable through any
  // function invoked during render, even when the actual write only happens later inside a returned
  // event-handler closure. Each of these IS the handler (referenced, never called, in JSX), so
  // there's no such intermediate call for the lint to flag.
  function beginDrag(mode: BrushDragMode, e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { mode, startClientX: e.clientX, startMin: valueMin, startMax: valueMax };
    setIsDragging(true);
  }
  function handleLeftPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    beginDrag("left", e);
  }
  function handleRightPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    beginDrag("right", e);
  }
  function handleMovePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    beginDrag("move", e);
  }

  function handlePointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.mode === "left") {
      const next = Math.min(valueAtClientX(e.clientX), drag.startMax - MIN_ZOOM_DAYS);
      onChange(Math.max(fullMin, next), drag.startMax);
    } else if (drag.mode === "right") {
      const next = Math.max(valueAtClientX(e.clientX), drag.startMin + MIN_ZOOM_DAYS);
      onChange(drag.startMin, Math.min(fullMax, next));
    } else {
      // "move" - pan the window, keeping its width fixed. Computed as a delta rather than an
      // absolute position, so panning doesn't jump if the pointer isn't exactly over the window.
      const delta = valueAtClientX(e.clientX) - valueAtClientX(drag.startClientX);
      const width = drag.startMax - drag.startMin;
      let nextMin = drag.startMin + delta;
      let nextMax = nextMin + width;
      if (nextMin < fullMin) {
        nextMin = fullMin;
        nextMax = fullMin + width;
      }
      if (nextMax > fullMax) {
        nextMax = fullMax;
        nextMin = fullMax - width;
      }
      onChange(nextMin, nextMax);
    }
  }

  function endDrag() {
    dragRef.current = null;
    setIsDragging(false);
  }

  const leftPct = ((valueMin - fullMin) / fullRange) * 100;
  const rightPct = ((valueMax - fullMin) / fullRange) * 100;
  const miniX = (day: number) => ((day - fullMin) / fullRange) * 100;
  const miniY = (value: number) => BRUSH_VIEW_HEIGHT * (1 - (value - priceMin) / (priceMax - priceMin || 1));

  return (
    <div
      ref={trackRef}
      className="relative h-10 w-full overflow-hidden rounded-md border border-border bg-muted"
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Mini preview of the same lines the main chart shows, over the full history - purely
          decorative context for aiming the window, so it's not interactive itself. */}
      <svg
        viewBox={`0 0 100 ${BRUSH_VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {series.map((s) => (
          <polyline
            key={s.league}
            fill="none"
            stroke={s.color}
            strokeWidth={1}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            points={s.points.map((p) => `${miniX(p.dayOffset)},${miniY(p.value)}`).join(" ")}
          />
        ))}
      </svg>

      {/* Dim the excluded portions so the selected window reads as "in focus" against the preview. */}
      <div className="absolute inset-y-0 left-0 bg-background/70" style={{ width: `${leftPct}%` }} />
      <div className="absolute inset-y-0 right-0 bg-background/70" style={{ width: `${100 - rightPct}%` }} />

      <div
        onPointerDown={handleMovePointerDown}
        className={cn(
          "absolute top-0 h-full border-y-2 border-foreground bg-transparent",
          isDragging ? "cursor-grabbing" : "cursor-grab"
        )}
        style={{ left: `${leftPct}%`, width: `${Math.max(0, rightPct - leftPct)}%` }}
      />
      <div
        onPointerDown={handleLeftPointerDown}
        className="absolute top-0 h-full w-2.5 -translate-x-1/2 cursor-ew-resize bg-foreground"
        style={{ left: `${leftPct}%` }}
      />
      <div
        onPointerDown={handleRightPointerDown}
        className="absolute top-0 h-full w-2.5 -translate-x-1/2 cursor-ew-resize bg-foreground"
        style={{ left: `${rightPct}%` }}
      />
    </div>
  );
}

/**
 * Per-item price history, one line per past league, with a vertical marker for the current day of
 * the league being predicted from. See lib/price-history.ts for why the live current league itself
 * never has a line here - only past, fully-ingested leagues do.
 *
 * A single item's leagues can have wildly different tracked lengths (a league that ran for a year
 * vs. one that ran for 90 days) - defaulting to the full combined day range would squash every
 * league's early, most-interesting action into a sliver at the left edge. Rather than guess a
 * "reasonable" default window, the full range is always the default and the range brush below the
 * chart lets the user pick whatever window they care about.
 */
export function PriceHistoryChart({
  state,
  currentDay,
  targetDay,
  currentValue,
  predictedValue,
  predictedCurve,
  priceUnit,
  game = "poe1",
  actualLeague,
}: {
  state: PriceHistoryFetchState;
  currentDay: number;
  /** currentDay + the prediction's duration - drawn as a second marker line, the "end" to
   *  currentDay's "start". Undefined skips drawing it (no duration concept for this caller). */
  targetDay?: number;
  /** Today's live price and the model's predicted price at targetDay, both already resolved to the
   *  active priceUnit (see lib/price-unit.ts's activePrice) by the caller - this component only
   *  draws numbers, it doesn't know about chaos/divine itself. Provide both (and targetDay) to draw
   *  a dashed "Predicted" line from today to the forecast; omit either to skip it (e.g. the current-
   *  league tester has no live price to forecast from at all). Tied to `state` being "loaded" rather
   *  than drawn independently of the historical fetch, even though it doesn't actually need that
   *  data - keeps the loading/error branches below simple, at the cost of the forecast line waiting
   *  on a fetch it doesn't strictly depend on. */
  currentValue?: number;
  predictedValue?: number;
  /** One growth ratio per precomputed duration (see lib/flip-suggestions.ts's
   *  CURVE_MAX_DURATION_DAYS), already in the active priceUnit, undefined where that duration has
   *  no usable prediction - draws the "Predicted" line as a day-by-day forecast: currentValue x
   *  ratio, so it always starts at today's price, and it passes through predictedValue at
   *  targetDay (the number the table shows). If targetDay reaches further than this curve does (a
   *  duration past CURVE_MAX_DURATION_DAYS), the line continues from the curve's last point out to
   *  targetDay/predictedValue as one final straight segment, same as when this prop is omitted
   *  entirely (e.g. the Past league simulator - just the two-point line). */
  predictedCurve?: Array<{ durationDays: number; ratio: number | undefined }>;
  priceUnit: PriceUnit;
  /** Whose leagues these are (lib/games.ts) - picks the current league and the colours. */
  game?: Game;
  /** A finished league being replayed (the Past league simulator): its whole series is drawn as
   *  the solid "actual" line, past currentDay too, so the forecast can be checked against it. The
   *  live current league is then just another past league. Unset = the live league, cut at today. */
  actualLeague?: string;
}) {
  const replay = actualLeague !== undefined;
  const currentLeague = actualLeague ?? GAMES[game].currentLeague;
  const svgRef = useRef<SVGSVGElement>(null);
  const clipId = useId();
  const [hoverDay, setHoverDay] = useState<number | undefined>();
  // A past league shown in black with its name: the one picked from the legend (pinned, stays until
  // clicked again) or, when none is pinned, the gray line the mouse is on.
  const [pinnedLeague, setPinnedLeague] = useState<string | undefined>();
  const [hoveredLeague, setHoveredLeague] = useState<string | undefined>();
  const [zoomDomain, setZoomDomain] = useState<[number, number] | undefined>();
  const [chartDragStartDay, setChartDragStartDay] = useState<number | undefined>();
  const [chartDragCurrentDay, setChartDragCurrentDay] = useState<number | undefined>();
  const [hasAutoZoomed, setHasAutoZoomed] = useState(false);
  // The auto-computed [currentDay, targetDay]-centered window (see below) - remembered so "Reset
  // zoom" can return to this sensible default instead of the full, unzoomed history. undefined
  // only until the first real data shows up (mirrors hasAutoZoomed's own timing).
  const [defaultZoomDomain, setDefaultZoomDomain] = useState<[number, number] | undefined>();
  // Tracks the targetDay the zoom window was last computed for, so the render-time check below can
  // tell "the caller's Days-ahead slider moved" (recompute) apart from every other re-render
  // (don't). State, not a ref - the recompute below uses React's "adjust state during rendering"
  // pattern (same as hasAutoZoomed/defaultZoomDomain), not a useEffect: an effect fires one render
  // AFTER the targetDay prop already changed, so the chart briefly paints one frame at the OLD zoom
  // before snapping to the new one - visible as a stutter on every tick while dragging the slider,
  // since each drag tick is its own targetDay change. Recomputing synchronously during the very same
  // render that received the new targetDay skips that extra frame entirely.
  const [lastZoomedTargetDay, setLastZoomedTargetDay] = useState<number | undefined>(targetDay);
  // Lazily read once, synchronously, on first render - matchMedia isn't available during SSR (this
  // "use client" component still renders once on the server for the initial HTML), hence the
  // typeof guard defaulting to desktop there; the client's own first render then immediately
  // corrects it before paint. The effect below only SUBSCRIBES to further changes (rotating a
  // phone, resizing a desktop window across the breakpoint) - it never calls setState synchronously
  // itself, just in the listener callback.
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches
  );
  useEffect(() => {
    const mql = window.matchMedia(MOBILE_BREAKPOINT_QUERY);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  // On touch, the tooltip deliberately stays up after lifting a finger (see
  // handleChartPointerDown/onPointerLeave below - a touch pointer fires pointerleave right after
  // pointerup, which used to erase the tooltip the instant it appeared). That means nothing was
  // left to ever dismiss it again on a touch device - tapping outside the chart didn't fire any of
  // this component's own handlers at all. This listens document-wide (only while a tooltip is
  // actually showing) and clears it the moment a tap/click lands outside the chart's own SVG.
  useEffect(() => {
    if (hoverDay === undefined) return;
    function handlePointerDownOutside(e: PointerEvent) {
      if (svgRef.current && e.target instanceof Node && !svgRef.current.contains(e.target)) {
        setHoverDay(undefined);
      }
    }
    document.addEventListener("pointerdown", handlePointerDownOutside);
    return () => document.removeEventListener("pointerdown", handlePointerDownOutside);
  }, [hoverDay]);
  const margin = isMobile ? MOBILE_MARGIN : MARGIN;
  const plotWidth = isMobile ? MOBILE_PLOT_WIDTH : PLOT_WIDTH;
  const plotHeight = isMobile ? MOBILE_PLOT_HEIGHT : PLOT_HEIGHT;
  const axisFontSize = isMobile ? MOBILE_AXIS_FONT_SIZE : AXIS_FONT_SIZE;
  const zoomPaddingFraction = isMobile ? MOBILE_DEFAULT_ZOOM_PADDING_FRACTION : DEFAULT_ZOOM_PADDING_FRACTION;
  const zoomMinPaddingDays = isMobile ? MOBILE_DEFAULT_ZOOM_MIN_PADDING_DAYS : DEFAULT_ZOOM_MIN_PADDING_DAYS;
  const zoomLeftPaddingFraction = isMobile
    ? MOBILE_DEFAULT_ZOOM_LEFT_PADDING_FRACTION
    : DEFAULT_ZOOM_LEFT_PADDING_FRACTION;
  const zoomLeftMinPaddingDays = isMobile
    ? MOBILE_DEFAULT_ZOOM_LEFT_MIN_PADDING_DAYS
    : DEFAULT_ZOOM_LEFT_MIN_PADDING_DAYS;

  const plotted: PlottedSeries[] = useMemo(() => {
    if (state.status !== "loaded") return [];
    const series: PlottedSeries[] = state.series
      .map((s) => ({
        league: s.league,
        color: leagueColor(s.league, currentLeague),
        points: s.points
          .map((p) => ({ dayOffset: p.dayOffset, value: activePrice(p.chaosValue, p.divineValue, priceUnit) }))
          // Skip points with no value in the active unit (e.g. divine mode with no rate that day)
          // rather than drawing a false zero.
          .filter((p): p is PlottedPoint => p.value !== undefined && p.value > 0),
      }))
      .filter((s) => s.points.length > 0);
    // The current league's own real-history line (lib/current-league-history.ts) only ever has a
    // row for "today" once the daily scheduled ingest job has actually run - there's an inherent
    // window every day, between the league day rolling over and that job completing, where it
    // doesn't yet. Rather than leave a visual gap between the last ingested day and where the
    // "Predicted" line picks up during that window, stitch on TODAY'S OWN already-fetched live price
    // (currentValue - the exact same number the Predicted line's own first point uses below) as this
    // series's last point whenever the ingested data doesn't already reach today. currentValue comes
    // from a live, per-request price lookup with no daily-batch dependency at all, so this closes the
    // gap unconditionally - it doesn't matter how late the ingest job runs, or whether some cached
    // copy of it is stale, because nothing here depends on either.
    // Today's point is ALWAYS currentValue, replacing a stored reading for today if there is one:
    // the stored day (the daily job's snapshot, or PoE2's poe2scout average) can differ from the live
    // price the forecast starts from, which left a gap between the end of this line and the start
    // of the Predicted line.
    // A replayed league has its real reading for every day, so it's drawn as stored.
    if (!replay && currentValue !== undefined && currentValue > 0) {
      const currentLeagueSeries = series.find((s) => s.league === currentLeague);
      if (currentLeagueSeries) {
        currentLeagueSeries.points = currentLeagueSeries.points.filter((p) => p.dayOffset < currentDay);
        currentLeagueSeries.points.push({ dayOffset: currentDay, value: currentValue });
      } else {
        // No ingested history at all yet for the current league (e.g. day 1, before the first daily
        // job has ever run) - still show today's single live point rather than no line at all.
        series.push({ league: currentLeague, color: leagueColor(currentLeague, currentLeague), points: [{ dayOffset: currentDay, value: currentValue }] });
      }
    }
    // Drawn as just another series (rather than separate, parallel logic) so it automatically
    // participates in the Y-axis range, the auto-zoom window, the hover tooltip and the legend below.
    if (targetDay !== undefined && currentValue !== undefined && currentValue > 0) {
      const curvePoints: PlottedPoint[] = [{ dayOffset: currentDay, value: currentValue }];
      if (predictedCurve && predictedCurve.length > 0) {
        for (const p of predictedCurve) {
          const day = currentDay + p.durationDays;
          // The selected duration's own point is the table's predictedValue, so the line ends on it.
          const value = day === targetDay && predictedValue !== undefined ? predictedValue : p.ratio !== undefined ? currentValue * p.ratio : undefined;
          if (value !== undefined && value > 0) curvePoints.push({ dayOffset: day, value });
        }
        // The curve only covers CURVE_MAX_DURATION_DAYS - if the selected duration goes further than
        // that, extend with one final straight segment out to the actual target/predicted value,
        // exactly like the no-curve case below does for its whole line.
        const lastCurveDay = curvePoints[curvePoints.length - 1]?.dayOffset ?? currentDay;
        if (targetDay > lastCurveDay && predictedValue !== undefined && predictedValue > 0) {
          curvePoints.push({ dayOffset: targetDay, value: predictedValue });
        }
      } else if (predictedValue !== undefined && predictedValue > 0) {
        curvePoints.push({ dayOffset: targetDay, value: predictedValue });
      }
      if (curvePoints.length > 1) {
        series.push({ league: "Predicted", color: "var(--foreground)", dashed: true, points: curvePoints });
      }
    }
    return series;
  }, [state, priceUnit, currentDay, targetDay, currentValue, predictedValue, predictedCurve, currentLeague, replay]);

  const allValues = plotted.flatMap((s) => s.points.map((p) => p.value));
  const allDays = plotted.flatMap((s) => s.points.map((p) => p.dayOffset));

  // Shared by the initial auto-zoom below and the "Days ahead" follow effect further down - a tight
  // window around [currentDay, targetDay], padded proportionally to that span (with a small floor)
  // rather than a fixed number of days, so Today sits near the left edge and Target near the right
  // edge regardless of whether the prediction window is a few days or a few months.
  function computeDefaultZoom(): { window: [number, number]; isNarrowerThanFull: boolean } {
    const fullMin = Math.min(0, ...allDays, currentDay, targetDay ?? currentDay);
    const fullMax = Math.max(...allDays, currentDay, targetDay ?? currentDay);
    const coreMin = Math.min(currentDay, targetDay ?? currentDay);
    const coreMax = Math.max(currentDay, targetDay ?? currentDay);
    const rightPadding = Math.max(zoomMinPaddingDays, (coreMax - coreMin) * zoomPaddingFraction);
    const leftPadding = Math.max(zoomLeftMinPaddingDays, (coreMax - coreMin) * zoomLeftPaddingFraction);
    const desiredMin = Math.max(fullMin, coreMin - leftPadding);
    const desiredMax = Math.min(fullMax, coreMax + rightPadding);
    return { window: [desiredMin, desiredMax], isNarrowerThanFull: desiredMin > fullMin || desiredMax < fullMax };
  }

  // Default zoom to a tight window around [currentDay, targetDay], once, the first time real data
  // shows up - a guarded setState call during render (React's documented "adjust state during
  // rendering" pattern: https://react.dev/learn/you-might-not-need-an-effect), not an effect, so it
  // takes effect in the same render pass instead of causing an extra one. The hasAutoZoomed guard
  // means this only runs once per chart instance; the effect below handles every later targetDay
  // change (e.g. dragging a "Days ahead" slider) instead of re-running this block.
  if (!hasAutoZoomed && plotted.length > 0) {
    setHasAutoZoomed(true);
    const { window, isNarrowerThanFull } = computeDefaultZoom();
    // Remembered regardless of whether it's actually narrower than the full range (a short
    // history where the two happen to coincide still has a well-defined "default" to reset to).
    setDefaultZoomDomain(window);
    if (isNarrowerThanFull) {
      setZoomDomain(window);
    }
  }

  // Re-centers the zoom on targetDay whenever it moves (dragging the caller's "Days ahead" slider
  // changes targetDay without remounting this chart) - otherwise a zoom window sized for the OLD
  // target day stays put while the target-day marker itself moves, and can drift entirely out of
  // the visible window. Always overrides the current zoom, including a zoom the user dragged by
  // hand - per the intended UX, moving the slider means "follow the target day", not "keep whatever
  // window I'd manually framed for a different day".
  if (hasAutoZoomed && plotted.length > 0 && lastZoomedTargetDay !== targetDay) {
    setLastZoomedTargetDay(targetDay);
    const { window, isNarrowerThanFull } = computeDefaultZoom();
    setDefaultZoomDomain(window);
    setZoomDomain(isNarrowerThanFull ? window : undefined);
  }

  if (state.status === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground" style={{ aspectRatio: CHART_ASPECT_RATIO }}>
        <Loader2 className="size-4 animate-spin" />
        Loading price history...
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="flex items-center justify-center text-sm text-muted-foreground" style={{ aspectRatio: CHART_ASPECT_RATIO }}>
        Couldn&apos;t load price history.
      </div>
    );
  }

  if (plotted.length === 0) {
    return (
      <div className="flex items-center justify-center text-sm text-muted-foreground" style={{ aspectRatio: CHART_ASPECT_RATIO }}>
        {priceUnit === "divine"
          ? "No historical price data for this item in Divine terms."
          : "No historical price data for this item."}
      </div>
    );
  }

  const fullDayMin = Math.min(0, ...allDays, currentDay, targetDay ?? currentDay);
  const fullDayMax = Math.max(...allDays, currentDay, targetDay ?? currentDay);
  // The active (possibly zoomed) day domain, driven by the range brush below the chart - everything
  // else scales against this, not the full range.
  const dayMin = zoomDomain ? zoomDomain[0] : fullDayMin;
  const dayMax = zoomDomain ? zoomDomain[1] : fullDayMax;
  const dayRange = dayMax - dayMin || 1;

  // Y auto-rescales to whatever's actually visible in the current window, not the full history -
  // otherwise zooming into a flat stretch would still show it squashed against a scale set by a
  // price spike outside the visible window. Falls back to the full range if the window happens to
  // contain no points at all.
  const visibleValues = plotted.flatMap((s) =>
    s.points.filter((p) => p.dayOffset >= dayMin && p.dayOffset <= dayMax).map((p) => p.value)
  );
  const valuesForScale = visibleValues.length > 0 ? visibleValues : allValues;
  let valueMin = Math.min(...valuesForScale);
  let valueMax = Math.max(...valuesForScale);
  if (valueMin === valueMax) {
    // Flat or single-point data - pad the domain so the line isn't drawn on a degenerate 0-height
    // scale (divide-by-zero guard). A fraction of the value itself, not a fixed amount, since prices
    // in this app range from a fraction of a chaos to hundreds of thousands.
    const pad = Math.max(Math.abs(valueMin) * 0.1, 1e-6);
    valueMin -= pad;
    valueMax += pad;
  } else {
    // Headroom above/below the actual min/max so a line touching the top or bottom of its range
    // isn't drawn flush against the plot edge (or hidden behind the axis labels) - same idea as
    // the flat-data guard above, just proportional instead of a fixed padding.
    const padding = (valueMax - valueMin) * Y_AXIS_PADDING_FRACTION;
    valueMin -= padding;
    valueMax += padding;
  }
  // Separate, full-history domain for the brush's own mini-preview, which always shows everything
  // regardless of the main chart's current zoom.
  let fullValueMin = Math.min(...allValues);
  let fullValueMax = Math.max(...allValues);
  if (fullValueMin === fullValueMax) {
    const fullPad = Math.max(Math.abs(fullValueMin) * 0.1, 1e-6);
    fullValueMin -= fullPad;
    fullValueMax += fullPad;
  } else {
    const fullPadding = (fullValueMax - fullValueMin) * Y_AXIS_PADDING_FRACTION;
    fullValueMin -= fullPadding;
    fullValueMax += fullPadding;
  }

  const xScale = (day: number) => margin.left + ((day - dayMin) / dayRange) * plotWidth;
  const yScale = (value: number) => margin.top + (1 - (value - valueMin) / (valueMax - valueMin)) * plotHeight;

  const yTicks = niceLinearTicks(valueMin, valueMax);
  const isZoomed = zoomDomain !== undefined;
  const isChartDragging = chartDragStartDay !== undefined && chartDragCurrentDay !== undefined;

  function dayAtClientX(clientX: number): number {
    const svg = svgRef.current;
    if (!svg) return dayMin;
    const rect = svg.getBoundingClientRect();
    const fraction = (clientX - rect.left) / rect.width;
    const viewX = fraction * VIEW_WIDTH;
    const day = dayMin + ((viewX - margin.left) / plotWidth) * dayRange;
    return Math.min(dayMax, Math.max(dayMin, day));
  }

  function handleBrushChange(min: number, max: number) {
    // Snap back to "not zoomed" once the window is dragged back out to (near) the full range,
    // rather than leaving a technically-zoomed-but-visually-identical state.
    if (min <= fullDayMin + 1e-6 && max >= fullDayMax - 1e-6) {
      setZoomDomain(undefined);
    } else {
      setZoomDomain([min, max]);
    }
  }

  function handleChartPointerDown(e: React.PointerEvent<SVGRectElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const day = dayAtClientX(e.clientX);
    // Touch has no separate "hover" state the way a mouse does - EVERY tap starts as a pointerdown,
    // so routing it into the same drag-to-zoom start as a mouse click meant a tap could never show
    // the tooltip at all (see handleChartPointerMove below), and any natural finger wobble during a
    // tap - just a few real pixels, comfortably past MIN_CHART_DRAG_VIEW_WIDTH at this chart's scale
    // - re-zoomed the chart instead. Touch instead just shows the tooltip immediately; RangeBrush
    // below the chart is this chart's dedicated zoom control on a touch device.
    if (e.pointerType === "touch") {
      setHoverDay(Math.round(day));
      return;
    }
    setChartDragStartDay(day);
    setChartDragCurrentDay(day);
  }

  function handleChartPointerMove(e: React.PointerEvent<SVGRectElement>) {
    const day = dayAtClientX(e.clientX);
    if (e.pointerType === "touch") {
      // Scrub the tooltip along with the finger instead of dragging a zoom selection - see
      // handleChartPointerDown's own comment.
      setHoverDay(Math.round(day));
      return;
    }
    if (chartDragStartDay !== undefined) {
      setChartDragCurrentDay(day);
    } else {
      setHoverDay(Math.round(day));
      setHoveredLeague(pastLeagueNear(e.clientX, e.clientY));
    }
  }

  // The past league whose drawn line passes closest to the pointer, within a few screen pixels.
  // Measured in screen pixels against every segment of the polyline (not just the price on one
  // day): leagues don't have a point every day, and a steep segment can pass right under the
  // pointer while its endpoints' prices are far away vertically.
  function pastLeagueNear(clientX: number, clientY: number): string | undefined {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return undefined;
    const toScreen = (day: number, value: number) => {
      const x = xScale(day);
      const y = yScale(value);
      return [ctm.a * x + ctm.c * y + ctm.e, ctm.b * x + ctm.d * y + ctm.f] as const;
    };
    const distanceTo = (s: PlottedSeries) => {
      let min = Infinity;
      let prev: readonly [number, number] | undefined;
      for (const p of s.points) {
        const cur = toScreen(p.dayOffset, p.value);
        min = Math.min(min, prev ? segmentDistance(clientX, clientY, prev, cur) : Math.hypot(clientX - cur[0], clientY - cur[1]));
        prev = cur;
      }
      return min;
    };
    let best: string | undefined;
    let bestDistance = HOVER_LINE_TOLERANCE_PX;
    for (const s of plotted) {
      if (s.color !== PAST_LEAGUE_COLOR) continue;
      const distance = distanceTo(s);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = s.league;
      }
    }
    return best;
  }

  function commitChartDrag() {
    if (chartDragStartDay !== undefined && chartDragCurrentDay !== undefined) {
      const from = Math.min(chartDragStartDay, chartDragCurrentDay);
      const to = Math.max(chartDragStartDay, chartDragCurrentDay);
      if (xScale(to) - xScale(from) >= MIN_CHART_DRAG_VIEW_WIDTH) {
        handleBrushChange(from, to);
      }
    }
    setChartDragStartDay(undefined);
    setChartDragCurrentDay(undefined);
  }

  // The +/- change badge only makes sense for a day genuinely ahead of "today" (comparing today's
  // price to itself, or to the past, isn't the "is this prediction playing out" question the badge
  // answers) - but not restricted to exactly the target day, so dragging the hover anywhere in the
  // future keeps it live.
  const showChangeBadge = hoverDay !== undefined && hoverDay > currentDay;

  // Nearest point per league to the hovered day, for the tooltip - not necessarily an exact day
  // match, since not every league has a recorded value on every single day.
  const hoverRows =
    hoverDay === undefined || isChartDragging
      ? []
      : plotted
          .map((s) => {
            const nearest = s.points.reduce((best, p) =>
              Math.abs(p.dayOffset - hoverDay) < Math.abs(best.dayOffset - hoverDay) ? p : best
            );
            let changePercent: number | undefined;
            if (showChangeBadge) {
              const atCurrentDay = s.points.reduce((best, p) =>
                Math.abs(p.dayOffset - currentDay) < Math.abs(best.dayOffset - currentDay) ? p : best
              );
              // Same "don't trust a distant nearest point" guard as the hover match below - a
              // league with no data anywhere near currentDay shouldn't get a fabricated baseline.
              if (Math.abs(atCurrentDay.dayOffset - currentDay) <= 5) {
                changePercent = (nearest.value / atCurrentDay.value - 1) * 100;
              }
            }
            return { league: s.league, color: s.color, point: nearest, changePercent };
          })
          // Ignore a "nearest" point that's actually far away - a league whose tracking doesn't
          // reach anywhere near the hovered day shouldn't show a misleading value.
          .filter(({ point }) => Math.abs(point.dayOffset - hoverDay) <= 5)
          // The current league's own real history (lib/current-league-history.ts) can never have a
          // point past today - hovering a future day would otherwise just re-show today's price
          // under the "Allflame" label, right next to the Predicted line's actual forecast for that
          // same day, reading as a confusing near-duplicate. Predicted alone speaks for future days.
          .filter(({ league }) => replay || !(league === currentLeague && hoverDay > currentDay))
          // Symmetric case: the Predicted line's own first point sits exactly AT today (its seed
          // value - literally the same number as Allflame's today reading, not a forecast that's
          // diverged from reality yet), so it'd otherwise show as a redundant duplicate row both
          // today and (via the same 5-day tolerance above) for a few days before today too. Allflame
          // alone speaks for today and every day up to it; Predicted only for days strictly after.
          .filter(({ league }) => !(league === "Predicted" && hoverDay <= currentDay));

  // The spotlit past league: a pinned one wins over the one under the mouse.
  const spotLeague = pinnedLeague ?? hoveredLeague;
  const spotSeries = plotted.find((s) => s.league === spotLeague && s.color === PAST_LEAGUE_COLOR);
  const spotLabelPoint = spotSeries?.points.filter((p) => p.dayOffset >= dayMin && p.dayOffset <= dayMax).at(-1);
  // Draw order: gray past leagues, then the spotlit one, then ours on top.
  const orderedSeries = [
    ...plotted.filter((s) => s.color === PAST_LEAGUE_COLOR && s !== spotSeries),
    ...(spotSeries ? [spotSeries] : []),
    ...plotted.filter((s) => s.color !== PAST_LEAGUE_COLOR),
  ];

  const hoverPercent = hoverDay === undefined ? 0 : (xScale(hoverDay) / VIEW_WIDTH) * 100;
  // Centered on the hover point normally, but flipped to hang off the near edge instead once the
  // cursor gets close to either side of the chart - otherwise a centered tooltip near the right
  // edge overflows past the table's own overflow-x-auto container (see ui/table.tsx) and gets
  // silently clipped rather than visibly overflowing. Thresholds are on the SVG's own 0-100%
  // coordinate space, not the rendered pixel width, so this doesn't need to measure the tooltip's
  // actual (data-dependent) width.
  const tooltipTranslateX = hoverPercent > 85 ? "-100%" : hoverPercent < 15 ? "0%" : "-50%";

  return (
    <div className="flex flex-col gap-2">
      <div className="relative w-full" style={{ aspectRatio: CHART_ASPECT_RATIO }}>
        <svg ref={svgRef} viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} className="h-full w-full overflow-visible">
          <defs>
            {/* Unique per instance (useId) - multiple rows can be expanded at once, and an SVG id
                reference resolves document-wide, not per-<svg>, so a shared literal id would let one
                chart's clip accidentally apply to another's. */}
            <clipPath id={clipId}>
              <rect x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} />
            </clipPath>
          </defs>

          {/* Y-axis gridlines with their price labels - exact values at a specific day are still
              read via the hover tooltip, but these give a sense of scale at a glance. */}
          {yTicks.map((value, i) => (
            <g key={i}>
              <line
                x1={margin.left}
                x2={VIEW_WIDTH - margin.right}
                y1={yScale(value)}
                y2={yScale(value)}
                stroke="var(--border)"
                strokeWidth={1}
              />
              <text
                x={margin.left - 4}
                y={yScale(value)}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={axisFontSize}
                fill={AXIS_LABEL_COLOR}
              >
                {formatTick(value, priceUnit)}
              </text>
            </g>
          ))}

          {/* Day range under the plot, at its two edges. */}
          <text x={margin.left} y={VIEW_HEIGHT - 6} textAnchor="start" fontSize={axisFontSize} fill={AXIS_LABEL_COLOR}>
            Day {Math.round(dayMin)}
          </text>
          <text x={VIEW_WIDTH - margin.right} y={VIEW_HEIGHT - 6} textAnchor="end" fontSize={axisFontSize} fill={AXIS_LABEL_COLOR}>
            Day {Math.round(dayMax)}
          </text>

          {/* Today / Target labels above the plot. Today's reads leftwards from its line and
              Target's rightwards, so the two never collide however close the days are - unless a
              line sits too near the plot's edge for that, where the label flips inwards. */}
          {currentDay >= dayMin && currentDay <= dayMax && (
            <text
              x={xScale(currentDay)}
              y={margin.top - axisFontSize * 0.6}
              textAnchor={xScale(currentDay) - margin.left < axisFontSize * 6 ? "start" : "end"}
              fontSize={axisFontSize}
              fontWeight={700}
              fill="var(--foreground)"
            >
              Today · day {currentDay}
            </text>
          )}
          {targetDay !== undefined && targetDay >= dayMin && targetDay <= dayMax && (
            <text
              x={xScale(targetDay)}
              y={margin.top - axisFontSize * 0.6}
              textAnchor={VIEW_WIDTH - margin.right - xScale(targetDay) < axisFontSize * 6 ? "end" : "start"}
              fontSize={axisFontSize}
              fontWeight={700}
              fill="var(--foreground)"
            >
              {"\u2002"}Target · day {targetDay}
            </text>
          )}

          <g clipPath={`url(#${clipId})`}>
            {/* Today / Target markers in the highlighter: the prediction window's start and end. */}
            {currentDay >= dayMin && currentDay <= dayMax && (
              <line
                x1={xScale(currentDay)}
                x2={xScale(currentDay)}
                y1={margin.top}
                y2={VIEW_HEIGHT - margin.bottom}
                stroke="var(--highlight)"
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {targetDay !== undefined && targetDay >= dayMin && targetDay <= dayMax && (
              <line
                x1={xScale(targetDay)}
                x2={xScale(targetDay)}
                y1={margin.top}
                y2={VIEW_HEIGHT - margin.bottom}
                stroke="var(--highlight)"
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* Hover crosshair */}
            {hoverDay !== undefined && !isChartDragging && (
              <line
                x1={xScale(hoverDay)}
                x2={xScale(hoverDay)}
                y1={margin.top}
                y2={VIEW_HEIGHT - margin.bottom}
                stroke="var(--foreground)"
                strokeWidth={1}
                strokeOpacity={0.3}
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* Past leagues first (gray, the spotlit one on top in black), then the current league
                and its forecast over everything. Stroke widths are screen pixels
                (non-scaling-stroke), so the lines weigh the same on a phone as on a desktop. */}
            {orderedSeries.map((s) => {
              const isPast = s.color === PAST_LEAGUE_COLOR;
              const isSpot = isPast && s.league === spotLeague;
              return (
                <polyline
                  key={s.league}
                  fill="none"
                  stroke={isSpot ? SPOTLIGHT_COLOR : s.color}
                  strokeWidth={isSpot ? 2 : isPast ? 1.25 : 2.5}
                  strokeDasharray={s.dashed ? "5 4" : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  points={s.points.map((p) => `${xScale(p.dayOffset)},${yScale(p.value)}`).join(" ")}
                />
              );
            })}

            {/* Today's price: a dot on the line, the number beside it. */}
            {currentValue !== undefined && currentValue > 0 && currentDay >= dayMin && currentDay <= dayMax && (
              <>
                <circle cx={xScale(currentDay)} cy={yScale(currentValue)} r={axisFontSize * 0.5} fill="var(--foreground)" />
                <text
                  x={xScale(currentDay) - axisFontSize * 0.7}
                  y={yScale(currentValue) + axisFontSize * 1.5}
                  textAnchor="end"
                  fontSize={axisFontSize}
                  fontWeight={800}
                  fill="var(--foreground)"
                  stroke="var(--card)"
                  strokeWidth={axisFontSize * 0.35}
                  paintOrder="stroke"
                >
                  {formatTick(currentValue, priceUnit)}
                </text>
              </>
            )}
            {/* The forecast's end: a highlighter square on the line. */}
            {targetDay !== undefined && predictedValue !== undefined && predictedValue > 0 && targetDay >= dayMin && targetDay <= dayMax && (
              <rect
                x={xScale(targetDay) - axisFontSize * 0.6}
                y={yScale(predictedValue) - axisFontSize * 0.6}
                width={axisFontSize * 1.2}
                height={axisFontSize * 1.2}
                fill="var(--highlight)"
                stroke="var(--foreground)"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* The spotlit league's name, at its last point in view. */}
            {spotSeries && spotLabelPoint && (
              <text
                x={Math.min(xScale(spotLabelPoint.dayOffset), VIEW_WIDTH - margin.right) - 2}
                y={yScale(spotLabelPoint.value) - axisFontSize * 0.7}
                textAnchor="end"
                fontSize={axisFontSize}
                fontWeight={700}
                fill="var(--foreground)"
                stroke="var(--card)"
                strokeWidth={axisFontSize * 0.35}
                paintOrder="stroke"
              >
                {spotSeries.league}
              </text>
            )}

            {/* Drag-to-zoom selection - dragging directly on the chart is a shortcut for the same
                zoom the range brush below controls; both drive the same zoomDomain state. */}
            {isChartDragging && chartDragStartDay !== undefined && chartDragCurrentDay !== undefined && (
              <rect
                x={Math.min(xScale(chartDragStartDay), xScale(chartDragCurrentDay))}
                y={margin.top}
                width={Math.abs(xScale(chartDragCurrentDay) - xScale(chartDragStartDay))}
                height={plotHeight}
                fill="var(--primary)"
                fillOpacity={0.15}
                stroke="var(--foreground)"
                strokeOpacity={0.4}
              />
            )}
          </g>

          {/* The forecast price in a black box beside the target square - right of it, or left
              when the target sits near the plot's right edge. Outside the clip so it's never cut. */}
          {targetDay !== undefined && predictedValue !== undefined && predictedValue > 0 && targetDay >= dayMin && targetDay <= dayMax && (() => {
            const label = formatTick(predictedValue, priceUnit);
            const boxWidth = label.length * axisFontSize * 0.62 + axisFontSize;
            const boxHeight = axisFontSize * 1.6;
            const right = xScale(targetDay) + axisFontSize * 1.2;
            const x = right + boxWidth > VIEW_WIDTH - margin.right ? xScale(targetDay) - axisFontSize * 1.2 - boxWidth : right;
            const y = Math.min(Math.max(yScale(predictedValue) - boxHeight / 2, margin.top), VIEW_HEIGHT - margin.bottom - boxHeight);
            return (
              <g>
                <rect x={x} y={y} width={boxWidth} height={boxHeight} fill="var(--foreground)" />
                <text x={x + boxWidth / 2} y={y + boxHeight / 2} textAnchor="middle" dominantBaseline="central" fontSize={axisFontSize} fontWeight={800} fill="var(--background)">
                  {label}
                </text>
              </g>
            );
          })()}

          {/* Transparent overlay capturing pointer position for hover + drag-to-zoom. */}
          <rect
            x={margin.left}
            y={margin.top}
            width={plotWidth}
            height={plotHeight}
            fill="transparent"
            style={{ touchAction: "none", cursor: "crosshair" }}
            onPointerDown={handleChartPointerDown}
            onPointerMove={handleChartPointerMove}
            onPointerUp={commitChartDrag}
            onPointerLeave={(e) => {
              // A touch pointer fires pointerleave right after pointerup (there's no cursor left to
              // "leave" once the finger lifts) - clearing the tooltip here would erase it the instant
              // it appeared, before there's any chance to actually read it. Leave it showing until
              // the next tap moves it (handleChartPointerDown) instead.
              if (e.pointerType === "touch") return;
              setHoverDay(undefined);
              setHoveredLeague(undefined);
              if (isChartDragging) commitChartDrag();
            }}
          />
        </svg>

        {hoverDay !== undefined && !isChartDragging && hoverRows.length > 0 && (
          <div
            // Slightly see-through (bg-foreground/80) so the lines under it stay readable.
            className="pointer-events-none absolute top-2 z-10 bg-foreground/80 px-2.5 py-2 text-xs text-background"
            style={{ left: `${hoverPercent.toFixed(2)}%`, transform: `translateX(${tooltipTranslateX})` }}
          >
            <div className="mb-1 font-bold">
              Day {hoverDay}
              {hoverDay === currentDay ? " · today" : hoverDay === targetDay ? " · target" : ""}
            </div>
            <div className="grid grid-cols-[auto_auto_auto] gap-x-3 gap-y-0.5">
              {hoverRows.map(({ league, color, point, changePercent }) => {
                const isOurs = color !== PAST_LEAGUE_COLOR;
                return (
                  <Fragment key={league}>
                    <span className={cn("whitespace-nowrap", isOurs || league === spotLeague ? "font-bold" : "opacity-75")}>
                      {replay && league === currentLeague ? `${league} (actual)` : league}
                    </span>
                    <span className={cn("text-right", isOurs && "font-bold")}>{formatTick(point.value, priceUnit)}</span>
                    <span className="text-right">
                      {changePercent !== undefined &&
                        (changePercent > 0 ? (
                          <span className="bg-highlight px-0.5 font-bold text-highlight-foreground">+{changePercent.toFixed(0)}%</span>
                        ) : (
                          <span className="opacity-75">{changePercent.toFixed(0)}%</span>
                        ))}
                    </span>
                  </Fragment>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Range brush - aligned under the plot area (not the Y-axis labels) via the same margin
          proportions as the chart above it. */}
      <div style={{ paddingLeft: `${(margin.left / VIEW_WIDTH) * 100}%`, paddingRight: `${(margin.right / VIEW_WIDTH) * 100}%` }}>
        <RangeBrush
          fullMin={fullDayMin}
          fullMax={fullDayMax}
          valueMin={dayMin}
          valueMax={dayMax}
          onChange={handleBrushChange}
          series={plotted}
          priceDomain={[fullValueMin, fullValueMax]}
        />
      </div>
      <div className="flex items-center justify-end px-1">
        {isZoomed && (
          <button
            type="button"
            onClick={() => setZoomDomain(defaultZoomDomain)}
            className="text-xs font-medium text-foreground underline-offset-2 hover:underline"
          >
            Reset zoom
          </button>
        )}
      </div>

      {/* Legend: the current league and its forecast as line swatches, then one chip per past
          league - click to spotlight it on the chart (black, named), click again to let go. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
        {plotted
          .filter((s) => s.color !== PAST_LEAGUE_COLOR)
          .map((s) => (
            <span key={s.league} className="flex items-center gap-1.5">
              <span
                className="inline-block w-4 shrink-0 border-t-2 border-foreground"
                style={{ borderTopStyle: s.dashed ? "dashed" : "solid" }}
              />
              {replay && s.league === currentLeague ? `${s.league} (actual)` : s.league}
            </span>
          ))}
        {plotted
          .filter((s) => s.color === PAST_LEAGUE_COLOR)
          .map((s) => (
            <button
              key={s.league}
              type="button"
              aria-pressed={pinnedLeague === s.league}
              onClick={(e) => {
                e.stopPropagation();
                setPinnedLeague(pinnedLeague === s.league ? undefined : s.league);
              }}
              className={cn(
                "border px-1.5 py-px transition-colors",
                pinnedLeague === s.league
                  ? "border-foreground bg-foreground text-background"
                  : "border-border hover:border-foreground hover:text-foreground"
              )}
            >
              {s.league}
            </button>
          ))}
      </div>
    </div>
  );
}
