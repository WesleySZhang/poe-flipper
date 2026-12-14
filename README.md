# PoE Flipper

A Path of Exile trading assistant. It predicts which items and currency are likely to gain value
over the next few days of the current league, finds same-day flips on GGG's Currency Exchange
and in divination card turn-ins, and tracks which trade site listings sell.

Built with Next.js, DuckDB (an embedded database holding past leagues' price history) and a small
learned model. Prices come from [poe.ninja](https://poe.ninja) and GGG's Currency Exchange API.

- [Pages](#pages)
- [How predictions work](#how-predictions-work)
- [The daily data job](#the-daily-data-job)
- [The sold listing tracker](#the-sold-listing-tracker)
- [Setup](#setup)
- [Updating data and the model](#updating-data-and-the-model)
- [Deploying](#deploying)
- [Working on this repo](#working-on-this-repo)
- [Known limitations](#known-limitations)
- [Project structure](#project-structure)

See [`TODO.md`](TODO.md) for open ideas and known gaps.

---

## Pages

The header's **PoE 1 / PoE 2** switch sets the game for the whole site and is remembered per browser. Pages about the
current league show its name and league day under the page title.
PoE 2 has Flip Predictions (and its item pages), Currency Exchange Flip, Sold Listings and the Past league simulator; Divination
Card Flips, Dust Value and the League tester are PoE 1 only, and Best trading hours is PoE 2 only. Each leaves the nav in the
other game's mode.

| Page | Path | What it's for |
| --- | --- | --- |
| **Flip Predictions** | `/` | Items ranked by predicted growth over a chosen number of days (default 1), for Path of Exile 1 or 2. |
| **Currency Exchange Flip** | `/currency_exchange_flip` | Live buy/sell spreads on GGG's Currency Exchange, for flipping today. |
| **Divination Card Flips** | `/divination-cards` | Cards whose full stack costs less than the reward it turns into. |
| **Dust Value** | `/dust-value` | Uniques ranked by Thaumaturgic Dust per chaos, for disenchanting in Kingsmarch. |
| **Sold Listings** | `/sold-listings` | Trade site listings the sold listing tracker followed: what sold, at what price, after how long. |
| **Best trading hours** | `/trading-hours` | PoE 2: when in the day each exchange item usually trades cheapest and dearest, in your local time. |
| **Item detail** | `/item/<category>/<Item_Name>`, PoE2: `/poe2/item/<category>/<Item_Name>` | Everything the app knows about one item. |
| **Past league simulator** | `/past-league-simulator` | Replays a finished league to compare predictions with what happened. Each league (PoE 1: Allflame, Mirage; PoE 2: Forbidden Rites, Runes of Aldur, Fate of the Vaal, Rise of the Abyssal, Dawn of the Hunt) is scored by its game's model trained without that league. A row's chart draws the league's actual price as a solid line beside the dashed prediction. PoE 2 has a Chaos tab, at Chaos Orb's price on the replayed day. Each league tab shows its game version (`lib/mirage-league.ts`). |
| **League tester** | `/current-league-tester` | Applies an item's historical growth to a price you type in. |

### Flip Predictions

Pick a "Days ahead" value with the slider (1–30, instant) or type any number (beyond 30 triggers a
live calculation). Each row shows the current price, predicted price, change and a confidence tier.

- **Click a row** to expand a price chart across every past league, with markers for today and
  the target day, and the model's day-by-day forecast as a dotted line. The solid line's last point is
  today's live price, and the dotted line starts from it (the forecast is today's price times each
  day's predicted growth). Past leagues are gray; hover a line, or click a league chip under the chart,
  to spotlight it in black with its name.
- **Click an item's name** to open its detail page. The small icon next to it opens poewiki; a cart
  icon on uniques opens a trade site search.
- **Filters:** category, price range, search, and confidence tier (Low is hidden by default).
  PoE1's categories come in tiers (Categories, Meta items, Etc.), only the first on by default; PoE2's
  are Categories plus Meta items (Unique Weapons, Armours, Accessories), all on (`GROUP_CATEGORIES_BY_TIER`,
  `POE2_META_CATEGORIES` in `lib/category-reliability.ts`).
- **Chaos / Divine** toggle switches every price and ratio to that currency.
- **In PoE 2 mode** (the header switch) the table is Path of Exile 2's: PoE2's own
  past leagues and live poe.ninja prices, priced in **Exalted / Chaos / Divine** (Chaos = Exalted ÷ today's Chaos Orb price), with the same model (it
  beat the alternatives on PoE2 too; `ml/README.md` section 13). A PoE2 row's name opens its PoE2
  item page; the icon opens poe2wiki. No trade link for PoE2 yet; its Exchange Price button and filter read GGG's PoE2 exchange (`lib/poe2-exchange.ts`): the latest hour the item traded in, averaged across its Exalted, Divine and Chaos markets, each market's own price in the button's tooltip. Current is the daily snapshot, so a thin item's exchange price can be far from it. PoE2's
  current league is set by hand in `lib/games.ts`. Unique tablets have forecasts (their past-league
  history is poe2scout's unique "map" category); Precursor Tablets (one item per rarity) and
  Forgemarks have no past-league data, so they get prices, search and item pages but no forecast.

### Currency Exchange Flip

Buy/sell spreads from GGG's own exchange data, with trade volume, a liquidity tier and the gold
cost per trade. GGG's API is historical (about 2 hours old) and has no gold-cost field, so gold
costs are transcribed from community sources (`lib/faustus-gold.ts`).

An item can trade against Chaos and against Divine on separate markets that don't always agree, so
each row takes the best of four routes: buy with either currency, sell for either. Buy and Sell
are shown in the currency their market trades in (`c` or `d`; hover for the other). Profit is in
divines only when both legs are. There's no Chaos/Divine toggle on this page. Divine legs are valued
at the hour's Divine rate for sorting and profit. A market more than 2× away from the item's other
one is ignored as an odd trade.

**PoE 2** works differently (`getPoe2ExchangeFlips` in `lib/poe2-exchange.ts`): buy on the item's
cheapest of its Exalted, Divine and Chaos markets and sell on its dearest, each at the hour's average
price. PoE 2's hourly low/high ratios are single outlier trades, so PoE 1's low-to-high spread would
show Divine Orb itself as a 50-4,650% flip. A market needs 5+ units traded to count, markets over 2×
apart drop the thinner one, and liquidity tiers are on Exalted traded (30,000 / 3,000). Values in
Exalted, legs in the currency they trade in (`ex`, `c`, `d`), no gold column (no PoE 2 gold table).
Converting the currency you end up with back is not counted.
**Buy with** / **Sell for** chips limit which currencies a flip may pay or be paid in; each item's
route is re-picked among its allowed markets in the browser (`lib/poe2-flip-route.ts`).

### Divination Card Flips

Cost of a full stack (card price × stack size) versus the value of its reward, at today's prices.

- **Cost** is a buy order: the bottom of the card's last closed hour on the Currency Exchange ×
  stack size. A card with no exchange market falls back to poe.ninja's price.
- **Chaos mode:** cards on their Chaos market, the reward at its chaos price.
- **Divine mode:** cards bought with divines, on their own Divine market, not a conversion. A card
  with no Divine market that hour is hidden. The reward is still valued at its chaos price,
  converted to divines.
- **Instant buy** (button, off by default): Cost, Profit % and Profit switch to the stack bought off
  other players' sell orders: the top of the same hour's range × stack size, so it's never below
  Cost (often equal: many cards trade at one price in an hour). Cards with no exchange market, or
  fewer listed than a stack at any point that hour, are hidden. The item page's card section has the
  same button.
- Hovering Min/Max shows the stock listed on that market during the hour (cards for sale, currency in
  buy orders), lowest to highest.

Only cards with a single, fixed, priceable reward are included: a specific unique, a set amount of
currency, another card, or a specific plain item. Excluded:

- random rewards (a random unique of a class, a random gem roll);
- guaranteed-corrupted uniques, since poe.ninja has no separate corrupted price.

Magic/rare rewards are priced as their base type, ignoring affixes. Card data is generated from
RePoE's game files (`scripts/generate-divination-cards.ts`).

"Confidence" here means **liquidity**: the weaker of the two trades (buying the card, selling the
reward). Each leg uses GGG's traded volume that hour, or poe.ninja's exchange volume when GGG had no
market for it (most cards in a given hour). A unique reward has a cart icon for its trade site search.

### Dust Value

Uniques ranked by how much Thaumaturgic Dust they give when disenchanted in Kingsmarch, per chaos
(or divine) they cost. Dust values come from poedb's Kingsmarch page
(`scripts/generate-disenchant-values.ts`); prices are poe.ninja's.

- **One row per unique:** its cheapest poe.ninja line (variant, link count), preferring lines with at
  least 5 sellers so a lone lowball listing doesn't win.
- **Item level** (default 84) scales the dust shown: ×1 at 65 and below up to ×20 at 84+. It's the
  same factor for every unique, so it never changes the order. poe.ninja prices don't say a
  listing's item level; each row's cart icon searches the trade site at that item level or above.
- **0% quality** is assumed for every item (unqualified, as most disenchant fodder actually is).
- **Confidence** is the seller count on poe.ninja (High 20+, Medium 5+).
- **Left out:** Foulborn (mutated) uniques, since it's unchecked whether they give their base's dust;
  corruption and influence bonuses.

### Sold Listings

What happened to the trade site listings the [sold listing tracker](#the-sold-listing-tracker)
followed: instant buyout, from the searches in [`sold-tracker/searches.md`](sold-tracker/searches.md)
(PoE 1) or [`searches-poe2.md`](sold-tracker/searches-poe2.md) (PoE 2) - the site-wide game toggle
picks which.

- **Filters:** search text, price (in divines at today's rates, like the price sort; a listing in a
  currency with no rate is left out while a price bound is set), and when it sold (Unsold: last seen
  or expired) - any time, or the last 24 hours, 3, 7 or 30 days.
- **Paused:** "Tracking paused since ..." under the counts when the game is paused; a paused search's
  chip says "· paused" (an automatic pause for growing past 3,000 listings says "· over limit").

- **Tabs:** Sold (last 30 days) and Unsold: every listing still up (badged "Still listed", with
  when the tracker last saw it) plus those that expired a week after listing (last 7 days).
- **Each row:** the item drawn like the game's own tooltip (`components/poe-item-tooltip.tsx`; the
  game's dark look in dark mode, black and white in light mode),
  taking most of the width, with the listing's facts stacked beside it (under it on a phone):
  every price it had, earlier ones struck through, each with how long it stood at that price; when
  it was listed; when it sold or expired; how long it was up; the search that found it. Sort by
  sold/expired time (the default, most recent first), price, listed time or time up. Price sorts in
  divines: a listing in chaos (or another currency) is converted at today's rate (the API adds
  `chaosRates` from the price snapshot); one with no known rate goes last. Badges: **Relisted**
  (the same seller pulled and relisted it - not counted as a sale; hover for when), **Resold** (on a
  sale whose item a new seller listed again) and **Resale** (that new listing). A removed search's
  chip stays, dashed and marked "removed", while its sales are on the page.
- **Each item shows** every mod, centred, with its tier at the left (T1 = best; magic/rare mods
  only). Hover a mod (tap, on a phone) to see its roll range at the right, e.g. `(40–60)` for
  `46% increased Attack Damage while affected by Precision`. Also properties, item level,
  influences, relic/foil and corruption. Rows don't open anything, so text can be selected. Listings
  recorded before details were kept get them at their next check.
- **Copy item** puts the item on the clipboard as the game's Ctrl+C text (`lib/item-text.ts`), for
  Path of Building, Craft of Exile or the trade site's search. PoE 1 only: PoE 2's trade API gives
  no item text to check the rebuild against.
- **The searches** are listed first, as filters: pick one or more to see only the listings they
  found (All = every search); each shows how many of the current tab's listings it found, and its
  hover shows how many listings it matches on the trade site now. "paused" means a
  search grew past the per-search limit; a warning icon means it failed or got more than 200 new
  listings between runs (so it missed some). Under them, "Tracking N / 6,000" shows how many
  listings are followed against the limit; a red line means it's reached and new listings are
  being skipped.

### Best trading hours

PoE 2 only. From the last 14 days of GGG's hourly Currency Exchange data (each item's Exalted pair), each hour's price vs the
surrounding 24 hours' average, averaged by hour of day (`lib/trading-hours.ts`):

- **Whole market:** a 24-hour strip in your local time. Highlighted hours are cheaper than usual (buy), grey ones dearer (sell);
  the current hour is outlined. Shown only when the window's two halves agree (held-out gain +2% or more): the
  market-wide pattern doesn't hold every fortnight.
- **Table:** items with a steady pattern, with their cheapest (**Buy at**) and dearest (**Sell at**) hour, and **Gain**: what
  buying at the one and selling at the other made on days the hours weren't picked from (the window's two halves, both
  ways). Items need 5,000ex traded a day and a gain of at least +2%.
- **Why it works:** it's who is trading, not what items are worth. In Rise of the Abyssal and late Forbidden Rites,
  prices in Exalted were lowest around 05:00-12:00 UTC and highest around 18:00-23:00 UTC, while the Divine Orb ran the
  opposite way; Forbidden Rites' days 14-27 peaked around 04:00 UTC instead, so the page works it out per fortnight.
  Item by item it's steadier: hours picked from two weeks still paid off a month later for 64-79% of shown items (67%
  from a league's first week). It helps most when buying or selling at the going price; a patient order already gets a
  good price.
- Nothing shows until 7 days are collected, so a new league's page is empty for its first week. Items that mostly trade in
  Divines drop out (converting their trades would mix in the Divine Orb's own cycle).

### Item detail page

Reached from any item name, or from the header search (the current game's items only). Opening an
item page switches the site to that item's game. PoE2 items have their own page at `/poe2/item/...` (title ends "(PoE 2)"), in Exalted /
Chaos / Divine, without the Currency Exchange, divination card and trade site parts. It shows:

- a **Days ahead** slider and a large price chart with the detailed forecast line;
- **Overview**: current price, predicted price, change, category, seller count;
- **Historical performance**: model prediction, past-leagues average, leagues used, share of
  leagues that rose, forecast precision (hover any label for a short explanation);
- **Recent momentum**: 1/3/6-day change, volatility and acceleration, from the same inputs the
  model uses;
- **Currency Exchange** (if the item trades there): the same flip as the Currency Exchange Flip
  table, each price in its market's currency whatever the page's Chaos/Divine toggle says;
- **Divination Card Flip** (if it's a card);
- links to the item's **poewiki** and **poe.ninja** pages, and for a unique, a **trade site** search.

On desktop the chart and Overview take the left 70%, and the other cards stack on the right.

### Shared across pages

- **Header:** app name, page links (a menu button on narrower screens), theme toggle and a
  **global search** box. Search suggests any item poe.ninja currently prices as you type, and
  opens its detail page. On a phone it's an icon that opens a full-width search.
- **Page layout:** the page title is the header's alone - panels have no title of their own. Each
  panel's controls (search, filters, Chaos/Divine toggle) share one wrapping row at its top.
- **Mobile:** tables become stacked cards, with a "Sort by" control and the confidence/liquidity
  filter above them. Nothing needs horizontal scrolling. The league tester doesn't have this yet.
- **Charts:** the current league has its own solid line up to today, joining the dotted forecast.
  On touch devices a tap shows the tooltip; the bar under the chart is for zooming.
- **Trade site links** (cart icon) for items not on the Currency Exchange - uniques, including Vaal
  Aspects: the official trade site's search for that item (online or instant-buyout sellers,
  cheapest first, one listing per seller; link count when the row is a 5/6-link line). The search
  runs in your browser, not through this app (`lib/trade-site.ts`).

---

## How predictions work

1. **Historical growth.** For each item, the app looks up how its price changed over the same
   stretch of days in past leagues (`lib/growth-ratios.ts`). It needs at least **3 past leagues**
   with a price near both today and the target day. Every league counts equally.
2. **Learned adjustment.** A gradient-boosted model adjusts that average using how today's price
   compares with past leagues on the same day (expensive items tend to fall, cheap ones to rise)
   and poe.ninja's 7-day sparkline (currency momentum tends to continue, items' does not).
   Replaying the finished Mirage league with a model that never saw it, rank correlation went from
   0.185 to 0.334, and the share of top-10% picks that actually gained from 61.7% to 72.8%.
   Details in [`ml/README.md`](ml/README.md).
3. **Confidence tier (High/Medium/Low).** How consistently the item gained in past leagues, not
   how big the predicted gain is (`lib/confidence.ts`). "Forecast precision" is a separate number:
   how wide the model's own uncertainty range is for this item. A **thin market** is rated Low
   whatever its history says (`thinMarket`, `tm` in the daily file): an exchange item with fewer
   than 5 units traded (poe.ninja volume / price, both games), or a stash item with one seller. Its
   price may be one trade, often a "crash" the model expects to bounce back. Cheap bulk currency
   trades tens of thousands of units and is never caught.
4. **Filling gaps.** One past league with a hole in an item's data can drop it below 3 leagues for
   a stretch of days. The daily job fills those gaps so every item gets all 30 days
   (`lib/horizon-fill.ts`): interpolated between real days, or held flat past the last one.
   Filled days are marked on the detail page and their confidence is cut to 75% (held: 50%), so
   almost all land in Low. Against the model's own output, a hidden 10-day stretch was reproduced
   with a median error of about 2%. Past the last day any item has a real forecast (PoE 2 mid-league:
   fewer than 3 past leagues reach that far), the slider shows "No forecast data past N days ahead".

The model is chosen with `PREDICTOR`: `xgb` (default), `formula` (a simpler per-day linear model)
or `baseline` (the plain historical average). A missing model file falls back automatically.

The current league and its start date are set in `lib/league-recency.ts`. A daily GitHub Action
checks poe.ninja for a new league and opens a pull request with the change, taking the start date
from GGG's leagues API (`.github/workflows/check-current-league-swap.yml`). `npm run check-league` checks by hand;
`npm run league:sync` applies the change locally.

PoE 2's league is in `lib/poe2-league.ts`. The same workflow checks it (`scripts/sync-poe2-league.ts`)
and opens its own pull request once poe.ninja lists a new PoE2 league and GGG's exchange has a market
in it; the start date is its first exchange hour. `npm run league:sync-poe2` runs it locally
(`-- --league "Name" --start YYYY-MM-DD` forces one). See `docs/new-league.md`.

---

## The daily data job

`.github/workflows/precompute-predictions.yml` runs every 3 hours (00:10 UTC, then 03:10, 06:10, ...),
on demand, and on any push to `master` that changes the prediction code. The day's first run (00:10,
or the first 3-hourly one if that's late or dropped) also writes the price-history rows and copies
its predictions to `daily/` and `poe2/daily/` (kept for the forecast checks; the app doesn't read them).
The others only refresh predictions and price snapshots. It publishes to the **`precompute-data` branch**, which
never triggers a Vercel deploy. Each run replaces the branch with fresh files:

| File | Made by | Used for |
| --- | --- | --- |
| `prices.json` (~1.7 MB) | `scripts/precompute-price-snapshot.ts` | poe.ninja's whole price map (price, type, sparkline, seller count, poe.ninja id) plus which categories had listings. The detail page, search and Past league simulator read this instead of calling poe.ninja. |
| `predictions.json` (~20 MB, ~5 MB gzipped) | `scripts/precompute-predictions.ts` | Every item's prediction for every "Days ahead" from 1 to 30. |
| `poe2/exchange-hours.jsonl.gz`, `poe2/trading-hours.json` | `scripts/precompute-poe2-trading-hours.ts` | Best trading hours: a rolling 14-day store of the current league's hourly Exalted-pair trades (each run downloads only the hours it lacks; ~1.4 MB per hour from GGG, often a 503 for older hours, retried next run) and the page's figures. `--league`/`--now`/`--store`/`--out` replay a past league; `TRADING_HOURS_FILE` points the app at a local file. |
| `poe2/prices.json`, `poe2/history/<League>/*.csv` | `scripts/precompute-poe2-prices.ts` | Path of Exile 2's price snapshot (item pages and search read it) and daily prices (they extend the current league's chart line past the last poe2scout download; missed days rebuilt from the sparkline, like PoE1's). In Exalted. |
| `poe2/predictions.json` (~1.5 MB) | `scripts/precompute-predictions.ts --game poe2` | The same predictions for Path of Exile 2. The PoE2 steps may fail without blocking PoE1; the branch then keeps the previous PoE2 files. |
| `current-league-chart.json` (~4 MB) | `scripts/build-current-league-chart.ts` | The current league's chart lines, pre-parsed from the CSVs below, so the server reads one small file instead of ~60 MB of CSVs. If it's missing or for another league, the server parses the CSVs (slow). |
| `history/<League>/*.csv` | `scripts/precompute-price-history.ts` | The current league's daily prices, one CSV pair per month. Earlier months and ended leagues' folders are kept (the job copies them forward). A missed day within the last 6 is rebuilt from poe.ninja's sparkline (see below). |

How the app uses them:

- **Live prices.** The server swaps each item's price in the file for this hour's poe.ninja price
  (`lib/live-prices.ts`, cached ~10-20 min) and keeps the file's growth ratios, so "Current" and
  "Predicted" follow the market through the day. Item pages show the same price. If poe.ninja is slow
  (over 6 s) or down, the file's prices are used. Whether this forecasts better than the job's price
  is being measured: see "Forecast checks" below.
- **Instant slider.** The browser downloads `predictions.json` once and rebuilds each day's rows
  itself (`lib/predicted-suggestion.ts`), so dragging the slider makes no network requests.
- **Late runs are expected.** GitHub starts the scheduled run hours late (usually 04:00–05:00 UTC).
  Until it lands, the app uses yesterday's file shifted to today: yesterday's 5-day forecast is
  today's 4-day forecast (`alignPrecomputedToDay`). A day-old file covers 1–29 days; files more
  than 2 days old are rejected.
- **When a file can't be used** (missing, wrong league, too old): predictions fall back to a live
  calculation, prices to live poe.ninja, and the chart shows only a straight today-to-target line.
- **Fewer poe.ninja calls.** The job's three scripts share one set of poe.ninja responses through a
  disk cache (`POE_NINJA_DISK_CACHE`), about 48 requests per run. Divination Card Flips still fetch
  live prices but skip categories that had no listings.
- **Missed days are rebuilt.** If a run is skipped or fails, the next one rebuilds any of the last
  6 days with no rows from each price's 7-day poe.ninja sparkline, tagged `Confidence=Medium`
  (`lib/spark-backfill.ts`). Stash items come back exact; exchange-priced types within a median
  ~8-17% of what the job would have read. Older holes can't be rebuilt and show as a warning in
  the Actions run.
- **Caching.** The app re-checks the predictions and history files every 2 minutes and the price
  snapshot every 30 minutes, so a new day is picked up quickly. The predictions endpoint is also
  cached at Vercel's CDN for 2 minutes (`s-maxage=120`), so repeat visits don't run the function.

---

## The sold listing tracker

`scripts/track-sold-listings.ts` follows trade site listings and records which ones sell, for both
games in one process (PoE 2 through `/api/trade2/`). The "Track sold listings" workflow (`.github/workflows/track-sold-listings.yml`) runs it for ~5.5 hours
every 6 hours, then publishes to the **`sold-tracker-data` branch** (not `precompute-data`, which the daily job
rebuilds from scratch):

| File | What it is |
| --- | --- |
| `state/<League>.json` | The tracker's state: listed listings, ones that ended in the last week, search status |
| `sold-listings/<League>.json` | What the Sold Listings page reads (`lib/sold-listings.ts`): sales from the last 30 days, unsold from the last 7, every listing still up |
| `ended/<League>/<YYYY-MM-DD>.jsonl` | Every listing that ended, by the day it ended, one per line - the full history |
| `poe2/...` | The same three for PoE 2 |

- **Published as it goes:** every 30 minutes during a run, and once more at its end (even if
  tracking failed partway), `scripts/publish-sold-tracker.sh` force-pushes a full snapshot of the
  three folders as one fresh commit. Each publish is complete and consistent (taken straight after
  a save, from the tracker's own process), so publishing again is harmless and a failed push just
  leaves the previous snapshot. It never touches the job's checkout. The archive skips listings
  it already holds, so a run that stopped between archiving and saving doesn't write them twice.

- **What it tracks:** the searches in [`sold-tracker/searches.md`](sold-tracker/searches.md) (PoE 1)
  and [`sold-tracker/searches-poe2.md`](sold-tracker/searches-poe2.md) (PoE 2, `/trade2/` links). Add
  one by pasting a trade site link as a list item; the link's id is the search itself, gzipped
  (`lib/trade-query.ts`), so reading it costs no request. The tracker adds its own rules to every
  search: instant buyout only (no offline sellers or bait), listed in the last week, current league
  (PoE 2: `lib/poe2-league.ts`; between PoE 2 leagues, when it isn't on the trade site, PoE 2 is skipped).
  Everything else, including any price range, is the link's. A change needs no Vercel deploy: the
  tracker reads the file (from master) when a run starts, and the page's search chips come from its
  published file, so a merged change shows up at the next run's first publish.
- **Adding or removing a search without editing the file:** Actions -> **"Add or remove a sold
  tracker search"** -> paste a trade site link (and optionally a label), or a search's label/link to
  remove it (pick the game if both have that label). It edits the link's game's file
  (`scripts/edit-sold-searches.ts`, also runnable locally), runs
  the limit check and opens a PR with the check's report. The PR's own "Check sold tracker
  searches" check only runs if the `SOLD_SEARCHES_PR_TOKEN` secret is set (a fine-grained token with
  Contents and Pull requests read/write); GitHub doesn't run checks on PRs its built-in token opens.
  Once merged, **"Start the sold tracker on a search change"** starts a tracker run straight away if
  none is running or queued, so the change shows within ~30 minutes.
- **Pausing and resuming:** Actions -> **"Pause or resume the sold tracker"** -> pause or resume,
  a game (PoE 1, PoE 2 or both), and optionally one search's label. It writes `control.json` to the
  **`sold-tracker-control` branch** (`scripts/sold-tracker-control.ts`); the tracker re-reads it every
  5 minutes and the page within ~5. A paused game makes no requests at all; a paused search takes no
  new listings, but those it already follows are still checked. With everything paused a run saves
  and exits. Resuming starts a tracker run if none is running. After a pause, a listing that sold
  during it counts as sold at the first check (late by up to the pause), unless its week ran out
  first - then it's unsold, as after a late run.
- **Removing or renaming a search:** at the next run's start, listings still up that only it found
  are dropped (they free the budget and the cap); ones another search also found carry on under
  that one. Its sales and unsold listings stay - on the page and in the archive. A label changed
  with the same link is a rename: its listings move to the new label.
- **Finding listings:** a search returns at most 100 listings, so two passes:
  - **A sweep at the start of each run** pages through every listing a search matches, cheapest
    first, 100 at a time (each page starts at the last one's price; a price shared by a whole page,
    like a round 100d, is taken newest and oldest first, up to 200). It takes in everything not yet
    tracked, so "Tracking N" matches the trade site's count from the first run - including the
    backlog already listed when a search is added. ~1 search per 100 listings.
  - **Discovery during the run**, newest-first every 30 minutes (sooner when busy), keeps up with
    new listings; when all 100 are new it also fetches the oldest 100 since the last pass.
- **How long records are kept:** a sale shows on the page (and stays in the state) for 30 days, an
  unsold listing for 7; the archive keeps everything, gzipping day files after 30 days (~10x
  smaller). There's no backup: each publish replaces the branch with one commit, so its history
  holds no older copies.
- **When the archive gets big:** each run logs its size, and warns (also in the run's summary) past
  500 MB. **"Cull sold tracker archive"** (Actions; `scripts/cull-sold-archive.ts`) deletes records
  only one search found, whole days before a date, or a past league's files, for one game. It's a dry run unless
  "confirm" is ticked; with it, the archive is saved as a run artifact (90 days) first. It shares the
  tracker's concurrency group, so it never runs during a tracker run.
- **Deciding a sale:** every listing is checked by its item id once per run. A listing that's gone
  still comes back from the fetch, marked `gone: true`, and counts as gone. A fetch by id ignores
  the search's filters, and the id survives a price change, so a price drop (even out of the
  search's price range) is recorded as a new price, not a sale (repricing happens in place). A
  listing counts as sold at the first check that finds it gone. One still up after a week counts as
  unsold. Times on the page are accurate to about 6 hours.
- **A sale that comes back:** a search showing it again (any time it's in the state, 30 days), or a
  re-check by id every other run for a day after the sale (~2 extra checks per sale, shared with
  the regular ones), finds it live. Each listing keeps a hash of its seller's account name (not the
  name). The same seller (or a sale recorded before sellers were kept): it was pulled and relisted -
  reopened as listed, marked Relisted, not a sale. A different seller: the sale stands (moved to
  `<item id>~<ms>`), and the item is tracked again as a Resale. Each run logs how many of each.
  Listings also record `indexed` changes at an unchanged price (`touchedAt`), a weaker sign the
  seller moved or re-listed it.
- **Rate limits:** GGG limits the trade API per IP, and **PoE 1 and PoE 2 share the same limits**
  (`/api/trade2/` counts against `/api/trade/`'s; checked 2026-12-08). So both games run in one
  process with one limiter, checks alternate between them, and every limit below is a total across
  both games. `lib/trade-api.ts` queues every request until
  each limit window has room, keeps to 70% of each limit, and follows the limits and usage the
  site reports on every response. A 502/503/504 (the site's brief outages) is retried after 30 s,
  1 min and 2 min; a check that still fails is skipped and retried later in the run, so one outage
  doesn't end it (a 403 still does). The fetch limit (1,000 per 6 hours, 10 listings each) is the
  ceiling: at 70% that's ~7,000 listing checks per 6 hours. Fetches are paced ~25 s apart, so a
  run's ~600 are spread over its hours instead of spent in bursts. Searches (~420 per 6 hours at
  70%) go to the sweep (~1 per 100 listings, plus 1 fetch per page to read its last price) and to
  discovery (~11 per search per run). A first sweep that takes in hundreds of new listings spends
  ~15 minutes fetching them at that pace.
- **Limits on volume** (`lib/sold-tracker.ts`): 3,000 listings per search, 6,000 in total across both games (every
  listing checked each 6 hours, with room for GitHub's late starts), 20 searches across both games. Enforced before merge by the **"Check sold tracker searches"** PR check
  (`scripts/check-sold-searches.ts`, `npm run sold:check` locally): it runs every search on the
  trade site and fails the PR when a limit is over, a link can't be read, two searches share a
  label, or the trade site can't be reached. To make it block merging, add `check-searches` as a
  required status check on `master` (Settings > Branches). And enforced while running, since the
  market grows after a search is approved (a league start): a search past 3,000 is paused ("over limit"; its
  tracked listings are still checked), and at 6,000 tracked listings new ones are skipped.
- **Run it locally:** `npm run sold:track -- --minutes 60` (add `--fetch-pace-ms 1000` to go faster) (state in `.sold-tracker/`, which it
  resumes from). `--games poe1` runs one game; `--league-poe2 Standard` tests PoE 2 between leagues;
  `--control-file <path>` pauses from a local file. To see a local run on the page, start the dev server with
  `SOLD_LISTINGS_FILE=.sold-tracker/sold-listings/<League>.json`.
- **Caveats:** a seller pulling an item for good looks the same as a sale. The trade API isn't in
  GGG's developer docs. pathofexile.com accepts requests from GitHub's runners (checked
  2026-09-28); if the workflow ever fails with a 403, run the tracker elsewhere. See `TODO.md`.

---

## Setup

1. Copy `.env.local.example` to `.env.local` and set:

   | Variable | Required | Meaning |
   | --- | --- | --- |
   | `SITE_PASSWORD` | when the login is on | Shared password for the whole app (`proxy.ts`, `lib/site-auth.ts`). Not per-user auth. The gate is switched on or off by `LOGIN_REQUIRED` in `lib/site-auth.ts` (off: the site is open). |
   | `POE_DATA_DIR` | for ingest | Folder with past leagues' CSV exports (see below). Default `../poe-pricing/data/poe1`. |
   | `POE2_DATA_DIR` | no | Path of Exile 2 history (see below). Default `../poe-pricing/data/poe2`. |
   | `PREDICTOR` | no | `xgb` (default), `formula` or `baseline`. |
   | `PREDICTIONS_REPO` | no | Repo whose `precompute-data` branch to read. Defaults to this repo. |

2. Build the history database: `npm run db:ingest`
3. Start the dev server: `npm run dev`

### Historical price data

Past leagues' prices aren't in the repo; download them once per machine.

1. Run `npx tsx scripts/download-league-history.ts`. It fetches every training league in
   `lib/training-leagues.ts` from [poe.ninja's exports](https://poe.ninja/poe1/data) into
   `<POE_DATA_DIR>/<League>/`. A league poe.ninja hasn't exported yet comes from the
   `precompute-data` branch's `history/` instead, which is less complete.
2. Run `npm run db:ingest`. It rebuilds `db/history.duckdb` from scratch each time.
   (`POE_INCLUDED_LEAGUES` overrides the league list for an experiment.)

Path of Exile 2 has no poe.ninja exports. `npm run poe2:history` runs both steps below. `npx tsx scripts/download-poe2-history.ts` fetches every
PoE2 challenge league's daily history from poe2scout into `POE2_DATA_DIR` (layout: `README.md` in
the data folder), then `npm run db:ingest-poe2` rebuilds `db/history-poe2.duckdb` (~5 MB, Git LFS,
same tables as PoE1's, prices in Exalted). A league still trading at the last download is fetched again in full; a finished one is reused. League launch and end hours come from GGG's exchange history (`lib/poe2-exchange-history.ts`). It keeps the current PoE2 league too, up to the download
date: that's the start of the PoE2 charts' current-league line (the daily job's `poe2/history/` CSVs carry it on). A league
that kept trading after the next one launched (Runes of Aldur beside Forbidden Rites) is cut at that
launch for forecasting, not on the charts. See `ml/README.md` section 13.

---

## Updating data and the model

For the whole changeover in order (retrain, league swap, new items, deploys), see
[`docs/new-league.md`](docs/new-league.md).

### Retraining after a new league

Once a league ends and you've decided to train on it, run GitHub → Actions → **Retrain model** with
that league in "add_league" (`.github/workflows/retrain-model.yml`). It adds the league to
`lib/training-leagues.ts`, downloads the history, rebuilds `db/history.duckdb`, retrains on CPU,
runs the parity check and Mirage backtest, and opens a pull request. The PR's report shows:

- where each league's data came from and how many days it covers;
- the new model's validation scores next to the previous model's (stored in `predictor.json`);
- the check results.

It takes 1-3 hours. "drop_league" removes a league; both empty retrains on the same leagues. After
merging, the daily job reruns by itself; then run **Deploy to production**.

To do the same by hand (Python 3.11+ with `ml/requirements.txt`; set `XGB_DEVICE=cpu` without an
NVIDIA GPU):

```bash
npx tsx scripts/retrain-leagues.ts --add <League>   # or edit lib/training-leagues.ts
npx tsx scripts/download-league-history.ts && npm run db:ingest
npm run ml:export-features          # ~30 min: builds training rows with the app's own code
python ml/fit_production.py all     # validation report, writes lib/models/predictor.json
npm run ml:parity                   # checks the TypeScript model matches Python's output
npm run ml:backtest                 # replays Mirage through the app, per predictor
```

Then commit `lib/training-leagues.ts`, `db/history.duckdb` and `lib/models/predictor.json`.

**PoE 2 has its own model,** `lib/models/predictor-poe2.json`, trained only on PoE 2's finished
leagues (`db/history-poe2.duckdb`). It beat the PoE 1 model on every PoE 2 league (`ml/README.md`
section 14). The Retrain model workflow doesn't cover it. After a PoE 2 league ends, retrain it by
hand with section 14's commands (every finished PoE 2 league in `LEAGUES` and `HOLDOUTS`), check
`ROWS_DIR=ml/cache/tsrows-poe2 npm run ml:parity -- "<League>"`, then copy
`ml/cache/tsrows-poe2/predictor-poe2.json` to `lib/models/` and each `model_holdout_<League>.json` to
`lib/models/holdout/poe2/<League>.json`.

The full new-league checklist (config, ingest, retrain, regenerating name maps, new poe.ninja
categories) is in `.claude/skills/new-league/SKILL.md`.

### New items and categories

A daily GitHub Action (`.github/workflows/check-new-items.yml`, running `scripts/check-new-items.ts`)
keeps the app's item lists current and opens a pull request when something changed:

- **poe.ninja categories** the app doesn't request yet are added to `lib/poe-ninja.ts` (exchange- or
  stash-priced, as poe.ninja itself says) with their page slug in `lib/ninja-link.ts`. poe.ninja has no
  category API, so the list is read from the config compiled into its site's JavaScript.
- **Currency Exchange names** are added to `lib/faustus.ts` (never removed, since markets open and
  close hour to hour), and `docs/faustus-mapping.md` is regenerated.
- **Divination cards** are regenerated from RePoE in `lib/divination-cards.ts`.

The PR description lists what needs a human: gold costs for new exchange items
(`lib/faustus-gold.ts`) and where new categories go in the category filter
(`lib/category-reliability.ts`). After merging, rerun the daily data job so the price snapshot picks
up new categories. Run it locally with `npx tsx scripts/check-new-items.ts` (`--dry-run` to only report).
The workflow typechecks its changes before opening the PR; any CI job that runs `tsc` needs
`npx next typegen` first, since `PageProps`/`LayoutProps` are types Next generates into `.next/types`.

To regenerate one list by hand (prints by default; `--write` writes the file):

| Command | Regenerates |
| --- | --- |
| `npx tsx scripts/generate-faustus-mapping.ts --write` | Currency Exchange name ↔ id map in `lib/faustus.ts` (replaces it with what's traded this hour) |
| `npx tsx scripts/generate-faustus-mapping.ts --poe2 --write` | PoE2's map in `lib/poe2-exchange.ts`, from RePoE's PoE2 dump and the last 24 hours of trades. Rerun when a league adds exchange items |
| `npx tsx scripts/generate-poe2-items.ts --write` | `lib/poe2-items.json`: every PoE2 unique and exchange item, from the trade site, so search and item pages cover items poe.ninja doesn't price yet. Rerun when a league adds items |
| `npx tsx scripts/generate-faustus-doc.ts` | `docs/faustus-mapping.md` |
| `npx tsx scripts/generate-divination-cards.ts --write` | `lib/divination-cards.ts` (stack sizes, rewards) |
| `npx tsx scripts/generate-disenchant-values.ts --write` | `lib/disenchant-values.ts` (each unique's dust value, from poedb; not part of the daily check) |

### Forecast checks

Since 2026-12-14 Flip Predictions forecasts from the live price instead of the job's, and the job
re-runs every 3 hours instead of daily. To see whether each helped, "Record forecast checks" logs
every version every 3 hours (PoE 1 every 6) to the `forecast-check-data` branch, and this scores them
against the price actually seen 1, 2, 3 and 7 days later:

```
npx tsx scripts/score-forecast-checks.ts            # downloads the branch; --game poe2 for one game
```

| Arm | Forecast | The page |
| --- | --- | --- |
| A | day's first file, its own price | before 2026-12-14 |
| B | day's first file, live price | live prices, forecasts once a day |
| C | latest (3-hourly) file, live price | now |
| C0 | latest file, its own price | - |
| flat | live price, no change | - |

Lower median error is better. "B beats A" over 50% means live prices helped; "C beats B" over 50%
means the 3-hourly runs helped.

### Running the daily job by hand

GitHub → Actions → "Precompute predictions" → Run workflow, or `gh workflow run
precompute-predictions.yml`. Do this after changing any of the job's scripts. The
`precompute-check` skill covers checking the output.

---

## Deploying

The app deploys to Vercel as a normal Next.js project; nothing is trained in production.

- **Pushing to `master` doesn't deploy.** Run "Deploy to production" from the Actions tab
  (`.github/workflows/deploy-production.yml`). It calls a Vercel Deploy Hook, which needs a
  `VERCEL_DEPLOY_HOOK_URL` repo secret; see that workflow's comments for setup. `vercel.json`
  (`git.deploymentEnabled: false`) turns off every push-triggered deploy, preview included, on
  every branch - feature, bot PR (`auto/*`) and data branches alike. That workflow is the only way
  anything deploys.
- **Git LFS:** `db/history.duckdb` (~72 MB) and `db/history-poe2.duckdb` (~5 MB) are stored with Git LFS, so enable LFS in the Vercel
  project. If every query fails, the build got an LFS pointer instead of the file.
- **Environment:** set `SITE_PASSWORD` (only needed while `LOGIN_REQUIRED` in `lib/site-auth.ts` is true). Set `PREDICTOR=baseline` to switch off the learned model
  without a code change.
- **Cost:** the model is a 4.5 MB JSON file; scoring ~10k items takes about 0.2 s of CPU.
- **Sold listing tracker:** runs in GitHub Actions, not Vercel. It publishes to the
  `sold-tracker-data` branch, which `vercel.json` keeps from deploying. Make its PR check (`check-searches`) a required
  status check on `master` so an over-limit search can't be merged.

---

## Working on this repo

- **`AGENTS.md`** (loaded via `CLAUDE.md`) holds the working rules: shared UI changes go in the
  shared row/card components, every UI change is checked at phone width, on-page text stays
  short, and README/skills are updated alongside the change.
- **Project skills** in `.claude/skills/`:
  - `verify-ui` runs the app and checks a change at desktop and phone width;
  - `precompute-check` checks or reruns the daily job;
  - `new-league` is the checklist for a league launch or end;
  - `sold-tracker` covers adding searches to, running, changing and debugging the sold listing
    tracker, and the mock-data preview;
  - `new-page` wires up a new page and holds the panel layout rules.
- **Path of Exile knowledge skills** in `poe-knowledge/` (economy, data sources, divination cards,
  league lifecycle, item categories, item tooltips, disenchanting), kept generic for use in other projects. See
  [`poe-knowledge/README.md`](poe-knowledge/README.md).

---

## Known limitations

- **poe.ninja's API is unofficial** and can change without notice. Categories have moved between
  its endpoints more than once (see the comments above `CURRENCY_OVERVIEW_TYPES` in
  `lib/poe-ninja.ts`).
- **Predictions aren't trade advice.** The model learned from a handful of past leagues and is measured on
  how well it ranks items, not on spreads, fees or whether an item can actually be sold. Items
  under 1c use the plain historical average.
- **Confidence describes history,** not the learned forecast, and varies with how many past
  leagues have data for an item.
- **New leagues need a human.** The league-swap PR must be reviewed and merged (the repo needs
  Settings → Actions → "Allow GitHub Actions to create and approve pull requests"). Choosing to
  train on a finished league means starting the Retrain model workflow and reviewing its PR.
- **Currency Exchange data is about 2 hours old** and gold costs are hand-transcribed.
- **The sold listing tracker uses the trade site's API,** which isn't in GGG's developer docs, and
  can't tell a sale from a seller taking an item off the market.
- **One item, several poe.ninja lines.** Base types have one line per item level or influence.
  The live price uses the first line while history averages them, so the two can differ.

---

## Project structure

### Pages and API

| Path | What it is |
| --- | --- |
| `app/page.tsx` | Flip Predictions (renders `components/dashboard.tsx`; code/routes still say "flip-suggestions") |
| `app/item/[category]/[key]/page.tsx` | An item's page; PoE2's `/poe2/item/...` is rewritten to it with `?game=poe2` (`next.config.ts`) |
| `app/currency_exchange_flip/`, `app/divination-cards/`, `app/dust-value/`, `app/sold-listings/`, `app/trading-hours/`, `app/past-league-simulator/` (`/mirage-simulator` redirects there), `app/current-league-tester/` | Other pages |
| `app/api/[...path]/route.ts`, `app/api/_routes/*.ts` | The JSON endpoints (Route Handlers, not Server Actions): one catch-all route that hands each `/api/<name>` to its handler file, so all of them are one Vercel function (Hobby allows 12) |
| `proxy.ts`, `lib/site-auth.ts` | Password gate |

### Components

| File | What it is |
| --- | --- |
| `app-header.tsx`, `global-search.tsx` | Header, page links and search |
| `game-toggle.tsx`, `poe1-only.tsx`, `lib/use-game.ts` | The site-wide PoE 1 / PoE 2 switch, kept in localStorage; `Poe1Only` wraps PoE 1-only pages |
| `item-history-row.tsx`, `item-history-card.tsx` | Shared table row (desktop) and card (mobile) every table uses |
| `price-history-chart.tsx` | The price chart (past leagues gray, spotlight on hover or chip click, zoom brush) |
| `item-detail-panel.tsx` | Item detail page content |
| `*-panel.tsx` | Each page's main panel |
| `mobile-sort-control.tsx` | Mobile sort and confidence/liquidity filter |
| `trade-site-link.tsx` | Trade site link icon |
| `poe-item-tooltip.tsx` | An item drawn like the game's tooltip (Sold Listings) |
| `ui/` | shadcn components |

### Predictions

| File | What it is |
| --- | --- |
| `lib/growth-ratios.ts` | Historical growth queries against DuckDB |
| `lib/prediction-features.ts`, `lib/prediction-model.ts` | Model inputs and evaluator; `lib/models/predictor.json` is the trained PoE 1 model, `lib/models/predictor-poe2.json` PoE 2's |
| `lib/mirage-simulator.ts`, `lib/mirage-league.ts`, `lib/simulator-models.ts`, `lib/models/holdout/` | The Past league simulator: replays a league in `SIMULATED_LEAGUES_BY_GAME` (PoE 1: with a model trained without it (copied from the retrain's `model_holdout_<League>.json`; PoE 2: likewise, from `lib/models/holdout/poe2/`; the in-progress league is also left out of the growth ratios) |
| `lib/flip-suggestions.ts` | Ranks live prices by predicted growth (live path) |
| `lib/confidence.ts` | Confidence tiers |
| `lib/precomputed-predictions.ts` | Reads `predictions.json` from the `precompute-data` branch and swaps in live prices |
| `lib/live-prices.ts` | This hour's poe.ninja price per item, for the predictions and item pages |
| `lib/predicted-suggestion.ts` | Rebuilds rows from that file (server and browser), and shifts a day-old file to today |
| `lib/horizon-fill.ts` | Fills missing days in the precomputed file |
| `lib/league-recency.ts`, `lib/league-day.ts` | Current league, release dates, league-day math |
| `lib/poe2-league.ts`, `lib/poe2-exchange-history.ts` | PoE2 current league and past leagues; league launch/end hours from GGG's exchange history |
| `lib/games.ts` | PoE1 / PoE2: each game's current league, start date, database, base currency |
| `lib/training-leagues.ts` | The finished leagues the model trains on |

### Prices and history

| File | What it is |
| --- | --- |
| `lib/poe-ninja.ts` | poe.ninja client, item keys, display names, poewiki links |
| `lib/poe2-ninja.ts` | poe.ninja's PoE2 prices, converted to Exalted |
| `lib/trading-hours.ts`, `lib/poe2-trading-hours.ts` | Best trading hours: the hour-of-day figures (shared by the daily script and tests) and the page's reader of `poe2/trading-hours.json` |
| `lib/poe2-price-snapshot.ts`, `lib/poe2-current-league-history.ts` | PoE2's `poe2/prices.json` and `poe2/history/` from the `precompute-data` branch |
| `lib/price-snapshot.ts` | Reads/builds `prices.json` |
| `lib/faustus.ts`, `lib/faustus-gold.ts` | Currency Exchange client (Chaos and Divine markets per item) and gold costs |
| `lib/poe2-exchange.ts` | PoE2's Currency Exchange prices in Exalted (the latest hour's average across an item's Exalted, Divine and Chaos markets) and name map |
| `lib/use-load.ts`, `components/load-failed.tsx` | A panel's data load: leaving the page or changing a setting aborts it, it fails after 45s, and the panel shows Retry |
| `lib/upstream-timeout.ts` | Server calls to poe.ninja, GGG and GitHub give up after 30s |
| `lib/use-poe2-chaos-rate.ts` | PoE2's Chaos view: today's Exalted per Chaos, and `inChaos` to rescale a row |
| `lib/exchange-route.ts` | Picking a flip's buy/sell markets, and which currency to show profit in |
| `lib/liquidity.ts` | Liquidity tiers (exchange volume - PoE 1 in chaos, PoE 2 in Exalted - and poe.ninja seller count for uniques) |
| `lib/trade-site.ts` | Official trade site search links |
| `lib/trade-query.ts`, `lib/trade-api.ts` | Trade site links decoded to their queries; the rate-limited trade API client (tracker only) |
| `lib/sold-tracker.ts`, `lib/sold-listings.ts`, `lib/sold-tracker-searches.ts` | The sold listing tracker's data model, sale rules, limits and pause switches; reading its file (and `control.json`) for the page; reading the searches files |
| `lib/item-text.ts` | A stored item rebuilt as the game's Ctrl+C text (Sold Listings' Copy item) |
| `lib/price-history.ts` | Past-league history for the chart |
| `lib/current-league-history.ts`, `lib/current-league-chart.ts` | Current league's history: `current-league-chart.json` from the `precompute-data` branch (CSV fallback), cached 2 min and refreshed in the background |
| `lib/spark-backfill.ts` | Rebuilding missed days from poe.ninja's sparkline |
| `lib/poe2-items.ts`, `lib/poe2-items.json` | Every PoE2 item by name, priced or not |
| `components/no-matches.tsx` | A table with no rows left: how many the tier filter hides, and links to matching item pages |
| `lib/item-detail.ts`, `lib/item-search.ts`, `lib/ninja-link.ts` | Detail page data, search, poe.ninja links |
| `lib/divination-cards.ts`, `lib/divination-flips.ts` | Card data (generated) and card flip scoring |
| `lib/disenchant-values.ts`, `lib/dust.ts`, `lib/dust-value.ts` | Dust values (generated), the dust formula, and the Dust Value ranking |
| `lib/db.ts`, `lib/api-response.ts` | DuckDB connection; JSON responses with cached, gzipped bytes |

### Scripts and tooling

| Path | What it is |
| --- | --- |
| `scripts/precompute-*.ts` | The daily job's three scripts; `raw-response-cache.ts` is their shared disk cache |
| `scripts/record-forecast-check.ts`, `scripts/score-forecast-checks.ts`, `.github/workflows/record-forecast-checks.yml` | Forecast checks: log job-price and live-price forecasts every 3 hours (`forecast-check-data` branch), then score them |
| `scripts/track-sold-listings.ts`, `sold-tracker/searches.md`, `sold-tracker/searches-poe2.md` | The sold listing tracker and the searches it follows (PoE 1, PoE 2) |
| `scripts/sold-tracker-control.ts`, `.github/workflows/pause-sold-tracker.yml` | Pause or resume the tracker, a game or one search (`control.json` on the `sold-tracker-control` branch) |
| `scripts/edit-sold-searches.ts`, `.github/workflows/edit-sold-search.yml` | Add or remove a tracker search from the Actions tab (opens a PR) |
| `.github/workflows/start-sold-tracker-on-search-change.yml` | Starts a tracker run when `searches.md` changes on master (if none is running) |
| `scripts/cull-sold-archive.ts`, `.github/workflows/cull-sold-archive.yml` | Delete archive records (by search, date or past league) when it gets big |
| `scripts/publish-sold-tracker.sh` | Publishes the tracker's files to the `sold-tracker-data` branch (during and after a run) |
| `scripts/check-sold-searches.ts` | PR check: every search within the tracker's limits |
| `scripts/ingest-history.ts` | Builds `db/history.duckdb` from CSV exports |
| `scripts/download-poe2-history.ts`, `scripts/ingest-poe2-history.ts` | PoE2 history from poe2scout, and `db/history-poe2.duckdb` from it |
| `scripts/check-current-league.ts`, `sync-current-league.ts` | League-swap check and fix |
| `scripts/sync-poe2-league.ts` | PoE2 league-swap check and fix |
| `scripts/check-new-items.ts` | Daily check for new items and poe.ninja categories (see [New items and categories](#new-items-and-categories)) |
| `scripts/generate-*.ts`, `scripts/generated-data.ts` | Regenerate the exchange map, its doc, card data and dust values; shared fetch/parse/write helpers |
| `scripts/export-training-features.ts`, `check-predictor-parity.ts`, `backtest-predictor.ts` | Model training export, parity check and backtest (`npm run ml:*`) |
| `scripts/retrain-leagues.ts`, `download-league-history.ts`, `retrain-report.ts` | The Retrain model workflow: edit the league list, fetch history, write the PR report |
| `scripts/backtest-mirage.ts`, `discover-*.ts` | One-off analyses |
| `ml/` | Offline Python for training and experiments; see `ml/README.md` |
