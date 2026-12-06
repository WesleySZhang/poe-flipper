---
name: new-page
description: Use when adding a new page to this app, or reworking a page panel's layout - the route/nav wiring and the panel layout conventions (one title, one controls row, Chaos/Divine toggle, loading state, mobile cards).
---

# Add a page (or rework a panel's layout)

## Wiring

1. `app/<route>/page.tsx` - thin server component, same shape as `app/dust-value/page.tsx`:
   `<div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-2 sm:p-6">`, `<AppHeader title="..." />`,
   then the panel. The login gate (`proxy.ts` matcher) covers new routes on its own.
2. Nav link: add `{ href, label }` to `components/app-header.tsx` - the main list, or the Testing
   dropdown list for test tools. A PoE 1-only page (most are; PoE 2 has only Flip Predictions and the Past league simulator) gets
   `poe1Only: true` (hidden in PoE 2 mode) and its panel wrapped in `<Poe1Only>` in `page.tsx`
   (`components/poe1-only.tsx`). A page for both games reads the game with `useGame()`
   (`lib/use-game.ts`) and goes in `BOTH_GAMES_PATHS` in `components/game-toggle.tsx`.
3. The panel: `components/<name>-panel.tsx` (`"use client"`), data from an endpoint: add
   `app/api/_routes/<name>.ts` (export `GET`/`POST`) and its line in `app/api/[...path]/route.ts`'s
   `ROUTES`. **Don't add a new `app/api/<name>/route.ts` or another dynamic page route:** each is its
   own Vercel function, and the Hobby plan allows 12 per deployment (the build failed at 17,
   2026-12-03). A page variant goes through `rewrites()` in `next.config.ts` instead (see
   `/poe2/item/...`).
4. README: add the page to the pages table and give it a section; list new files in the file tables.

## Panel layout (owner's rules, 2026-09-28)

- **One title.** The page title is `AppHeader`'s `<h1>`. The panel is `<Card><CardContent>` with
  **no `CardHeader`/`CardTitle`** - a second, smaller title repeats the page name and wastes a row.
- **One controls row** at the top of `CardContent`: search, range filters, toggles and the
  Chaos/Divine tabs share a `flex flex-wrap items-end gap-4` row. Put the price tabs last with
  `ml-auto` so they sit at the right on desktop and wrap on a phone. Don't stack a control above
  the search.
- **Labels sit inline**, left of their input ("Days ahead [7] ---o---", "Cost (c) [0] - [inf]"), never
  stacked above it: a stacked label makes the whole row taller. A refetch shows a small spinner
  after the controls, not a "Loading..." row. Category chips: one row per group, label and
  All / None on the left (`components/category-filter.tsx`). Owner asked for this (2026-12-05).
- **Chaos/Divine tabs have no label** ("Prices in" was removed everywhere) - the tab text says it.
- **Small notes stay small**: a warning or caveat goes beside the controls in `text-[11px]`, with the
  full sentence in `title`, not as a full-width paragraph.
- **No caption lines** restating what the table shows. AGENTS.md's short-text rule applies.
- **Loading**: load with `useLoad` (`lib/use-load.ts`) and `fetchJson`, never
  `startTransition(async () => { await fetch(...) })`: React 19 entangles pending transitions with
  Next's navigation, so a click on another page waited for the fetch (and never happened if it
  hung). Show a centred `Loader2` block while the first load runs (see `dust-value-panel.tsx`), or
  a small inline spinner beside the controls for a reload, and `<LoadFailed onRetry={retry} />`
  when `failed`.
- **Tables**: reuse `ItemHistoryRow`/`ItemHistoryCard`, `SortableHeader`, `MobileSortControl`,
  `Pagination`, `LiquidityTierFilter` (see AGENTS.md: shared components first). Desktop table is
  `hidden sm:table`; the mobile card list is `sm:hidden` (no `-mx-4`: Cards have no side padding).

## Look ("Signal", 2026-12-05)

Black and white, square corners (`--radius: 0`), Schibsted Grotesk, heavy rules instead of boxes.
The tokens in `app/globals.css` and the `components/ui/` primitives carry it, so a new page gets it
by using them; don't add rounded corners, shadows, or new colours.

- **Cards are frameless**: a 3px rule on top, no side padding, so content lines up with the title.
- **One highlighter colour** (`bg-highlight`, `--highlight`) means "this is the opportunity": a
  positive forecast (`components/change-value.tsx`), the High confidence/liquidity tier
  (`Badge variant="highlight"`). Don't use it for decoration or anything else.
- **Selected = solid black** (badges, active tab); unselected = outlined. Red stays for errors.

## Check

Run the `verify-ui` skill at 1280px and 390px: no duplicate title, the controls row fits (wraps on
a phone without horizontal scroll), the nav link is highlighted on the new page.
