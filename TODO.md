# TODO

Known gaps and ideas, so they don't get lost. Not a schedule or a promise. Open items are roughly
ordered by importance.

## At a glance

| # | Item | Status |
| --- | --- | --- |
| 1 | [League tester has no mobile layout](#1-league-tester-has-no-mobile-layout) | Open |
| 2 | [New items and categories: manual follow-ups](#2-new-items-and-categories-manual-follow-ups) | Open (small) |
| 3 | [Live price vs history for items with several poe.ninja lines](#3-live-price-vs-history-for-items-with-several-poeninja-lines) | Undecided |
| 4 | [Holes in past-league history](#4-holes-in-past-league-history) | Open |
| 5 | [Small follow-ups](#5-small-follow-ups) | Open |
| 6 | [Sold tracker: back up the archive](#6-sold-tracker-back-up-the-archive) | Open |
| 7 | [Sold tracker: spread checks out instead of hitting the limit](#7-sold-tracker-spread-checks-out-instead-of-hitting-the-limit) | Idea |
| 8 | [Sold tracker: make the PR check required](#8-sold-tracker-make-the-pr-check-required) | Open (settings) |
| 9 | [Sold tracker: scheduled runs start late or not at all](#9-sold-tracker-scheduled-runs-start-late-or-not-at-all) | Watching |
| 10 | [Sold tracker: sweep limits](#10-sold-tracker-sweep-limits) | Open (not hit yet) |
| 11 | [Sold tracker: sold times for the first sales are late](#11-sold-tracker-sold-times-for-the-first-sales-are-late) | Known, won't fix |
| 12 | [Sold tracker: copy item in Craft of Exile](#12-sold-tracker-copy-item-in-craft-of-exile) | Untested |
| 13 | [Sold tracker: a fresh league's volume](#13-sold-tracker-a-fresh-leagues-volume) | Check at league start |
| 14 | [Sold tracker: Terms of Use](#14-sold-tracker-terms-of-use) | Risk |
| 15 | [Trade site links don't always match the item](#15-trade-site-links-dont-always-match-the-item) | Open |
| 16 | [Should DuckDB stay in the deployed app?](#16-should-duckdb-stay-in-the-deployed-app) | Discovery |
| 17 | [Path of Exile 2 predictions](#17-path-of-exile-2-predictions) | Built; league swap by hand |
| 18 | [Late-league predictions chase dips](#18-late-league-predictions-chase-dips) | Open (on hold)
| – | [Sold tracker: background](#sold-tracker-background) | – |
| – | [Done](#done) | – |

---

## 1. League tester has no mobile layout

Every other table switches to stacked cards on a phone (`components/item-history-card.tsx`), with a
"Sort by" control and the confidence filter above them. The league tester still renders a plain
table that scrolls sideways.

**Fix:** give it its own `fields` / `rightFields` for `ItemHistoryCard`, the way the other panels do.
The shared card and expand logic should need no changes.

## 2. New items and categories: manual follow-ups

A daily job now picks up new poe.ninja categories, Currency Exchange names and divination cards, and
opens a PR (see Done, and the README's "New items and categories"). Its first run added 7 categories
and 75 exchange names. What it can't do, and is still open from that run:

- **Place the new categories in the category filter** (`lib/category-reliability.ts`). Corpse, Ducat,
  Enshrouding Crystal, Forbidden Jewel, Astrolabe, Scrying Orb and Flask currently sit in "Etc.",
  hidden by default.
- **Gold cost for Scrap Metal** in `lib/faustus-gold.ts`.
- **Categories poe.ninja no longer lists** (Prophecy, Seed, Helmet Enchant, Watchstone, Unique Idol,
  Kalguuran Rune, Coffin) are still requested. Harmless, since empty categories are skipped after the
  first daily snapshot, but they could be removed once no past-league history needs them.

## 3. Live price vs history for items with several poe.ninja lines

Base types (e.g. Dragonscale Doublet) have one poe.ninja line per item level or influence, all under
one name. The live price takes the **first** line (1.8c); past-league and current-league history
**average** the day's lines (~1.4c). The chart's history line and forecast start at different
prices, and the model predicts from a price that doesn't match what it was trained on.

**Option:** average the lines for the live price too. That would change the starting price, and so
the forecast and ranking, for every affected item (mostly base types). Needs a decision.

## 4. Holes in past-league history

Some items have gaps in a past league's data. The Last One Standing has no Keepers prices on days
78–93, and its Mirage history stops at day 34. The daily job now fills the resulting missing
forecast days (see Done), but:

- the live calculation path (used past 30 days, or when the file is missing) doesn't fill;
- training data keeps the holes;
- a Mirage series ending at day 34 for a card is suspicious and worth checking against the raw
  export and the ingest's outlier filters.

**Option:** interpolate short gaps (say up to 20 days) within a league at ingest time.

## 5. Small follow-ups

- **Dust Value gaps.** Foulborn (mutated) uniques are left out until it's confirmed they give their
  base unique's dust; corruption/influence (+50% each) aren't counted. poedb lists unique maps too;
  unchecked whether Kingsmarch accepts them.
- **Dust formula: ×2000 or ×2500?** The page uses poedb's item-level multiplier (×2000 of the base
  value at ilvl 84). Another formula in circulation gives exactly 1.25× that from ilvl 68 up (×2500
  at 84) and a gentler slope below 68 (poedb bottoms out at 65). Settle it with one in-game
  disenchant of a unique with a known item level. The ranking doesn't change either way, only the
  dust shown. Also unconfirmed: quality would count +2% per point (the in-game text; poedb's
  formula says +1%) if assumed above 0% - the page assumes every item is unqualified.
- **poe.ninja's single-request price feed, on hold.** `/poe1/api/economy/current/dense/overviews`
  returns every category in one response (~366 KB, ~0.3 s) instead of the ~48 requests the app and
  daily job make. Not a drop-in: lines carry only name, variant, price and 7-day graph (no seller
  count, links, detailsId or base type; variants include the base type and "6L"), and its currency
  and card prices differ from the exchange-based ones the app uses (71 of 213 cards, 77 of 100
  currencies on 2026-09-28). Unique and gem prices match. Candidate use: the daily job's stash-type
  fetches.
- **Slider when a day has no precomputed data.** On the detail page and main table, dragging to a
  day the file doesn't cover (day 30 when the file is a day old, or past 30) freezes the chart and
  table on the previous value until release, then waits for a live calculation.

## 6. Sold tracker: back up the archive

`ended/` is the only full history and lives only on `sold-tracker-data`, which each publish
replaces with a single commit. A run that restored an incomplete copy and published would lose it
for good. E.g. copy it to a release asset or a second branch weekly. (The "Cull sold tracker
archive" workflow saves a 90-day artifact before it deletes anything, but nothing protects against
the restore case.)

## 7. Sold tracker: spread checks out instead of hitting the limit

Today, past 6,000 tracked listings new ones are skipped, and a search over 3,000 is paused. Those
caps exist because every listing is checked once per run, and one run's fetch budget covers about 6,750 listings (1,000 fetches per 6 hours
at 70%, 10 listings each). Instead, when the tracked count goes over what one run can check,
stretch the recheck interval to fit, e.g. each listing every 2nd run at 12,000 listings. Also
stretch discovery for busy searches, and keep a ceiling beyond which the data is too stale to use
(e.g. checks 24 hours apart). The cost is freshness: a sale is timed at the first check that
finds it gone, so sold times get up to one interval late, and the page moves more slowly.
Ideas to make it smarter:
- Over the limit, prioritize by listing age: check recently listed items more often, since they're
  more likely to sell soon, and items up a long time less often (they tend to stay up). Don't try
  to judge whether an item is overpriced - too hard to tell reliably.
- Show the current interval on the page ("checked every ~12 h").
- Have the PR check and `admitNewListings` use the new ceiling in place of the fixed caps.

## 8. Sold tracker: make the PR check required

Settings > Branches > a rule for `master` > required status check `check-searches`, so an
over-limit search can't be merged.

## 9. Sold tracker: scheduled runs start late or not at all

On 2026-09-28 the 12:20 UTC run never started and the 18:20 one started 82 minutes late, so the page went ~8 hours without an update. If it keeps
happening, run the tracker on an always-on machine.

## 10. Sold tracker: sweep limits

The per-run sweep (which replaced "backfill a new search") pages by price, so it stops at a listing priced in a different currency than the link's price filter (e.g. a chaos
listing on a divine-priced search), and takes only 200 of a price shared by more than 200
listings. Neither happens on Watcher's Eye today. Splitting by listing age would cover both.

## 11. Sold tracker: sold times for the first sales are late

The 14 listings that sold before the `gone` fix get their sold time from the first run after it (up to ~1.5 days late), and their "Time up" is
long by the same amount. Listings already settled as unsold after 7 days aren't re-checked, so
one that actually sold before then stays unsold.

## 12. Sold tracker: copy item in Craft of Exile

"Copy item" is untested in Craft of Exile (Path of Building's parser reads it correctly).

## 13. Sold tracker: a fresh league's volume

Unmeasured. The PR check counts today's market, so searches near the limits may get paused at a league start. Check the page in the first days.

## 14. Sold tracker: Terms of Use

The trade API isn't in GGG's docs (see "Sold tracker: background"). The tracker keeps to 70% of
the rate limits, but it's still steady automated use.

## 15. Trade site links don't always match the item

The cart-icon links (`tradeSearchUrl` in `lib/trade-site.ts`) search by name, plus a few filters
(Foulborn, 5/6 links, item level on Dust Value), so the results can include items that aren't what
the row prices. Example: the filter doesn't exclude corrupted items when the item isn't corrupted,
so corrupted copies (often cheaper or pricier) show up mixed in.

**To do:** go through what poe.ninja's line for an item actually describes (variant, links,
corruption, base type, gem level/quality, influence, ...) and check each against the link's filters.
Find every gap like corruption, and add the matching trade filter (e.g.
`misc_filters.corrupted: false` for an uncorrupted line). Check a sample of links from each page
against the trade site's results.

## 16. Should DuckDB stay in the deployed app?

Not decided - find out whether it's actually costing anything first. Production still ships `db/history.duckdb` (~72 MB, Git LFS) and DuckDB's native library in the
Vercel function. The main Flip Predictions table doesn't need it (it reads `precompute-data`), but
these routes query it live:

| Route | Used by | Needs |
| --- | --- | --- |
| `/api/price-history` | Every price chart (row expand, item detail page) | One item's past-league daily prices |
| `/api/flip-suggestions` (live path) | Durations outside the precomputed 1–30; League tester's day override | Growth ratios for any day pair |
| `/api/predict-item`, `/api/item-names` | League tester | Same, one item |
| `/api/past-league-simulation` | Past league simulator | A past league replayed day by day |

**Possible reasons to drop it:** a lighter function (no 72 MB file or native library, so no
`serverExternalPackages`/`outputFileTracingIncludes` workarounds in `next.config.ts`), no LFS
pointer risk on Vercel, and no LFS storage/bandwidth use (every DB rebuild is kept; every build
downloads it).

**Costs:** the testing tools work for any day/duration the user picks, which can't all be
precomputed. Past-league history only changes at a league ingest, so publishing it to a data branch
gains little over files built at ingest and shipped with the app, and adds a runtime fetch from
`raw.githubusercontent.com`.

**Discovery** (answer these, then decide):
1. **Is it a problem today?** Vercel function size and cold-start time for the DuckDB routes vs
   the others; `/api/price-history` response time (first call and warm); build time spent pulling
   LFS. None measured yet.
2. **What does LFS cost?** GitHub LFS storage and bandwidth used this month (repo/account billing
   page) against the plan's allowance, and how many builds a month pull the file.
3. **Are the testing tools used in production?** Vercel logs/analytics for `/api/predict-item`,
   `/api/item-names`, `/api/past-league-simulation`, and `/api/flip-suggestions` calls that miss the
   precomputed file. If nobody uses them there, they can be local-only.
4. **How big would static chart files be?** Export every item's past-league series once and
   measure total size, file count and the largest single item, sharded by item. Compare with the
   72 MB DB.
5. **Middle options:** DuckDB reading a Parquet export over HTTP (from a data branch or blob
   storage) instead of a bundled file; keeping DuckDB but dropping LFS (a release asset or blob
   storage fetched at build/start). Check whether either removes the costs found in 1-2 without
   losing the testing tools.
6. Write the findings and a recommendation here.

**If the answer is to take it out:**
1. At ingest (`scripts/ingest-history.ts`), export each item's past-league chart series to small
   static JSON files. Point `/api/price-history` at them. This covers every everyday page.
2. Make the testing tools local-only, or keep DuckDB for those routes only (per discovery step 3).
3. Remove the `next.config.ts` workarounds and LFS if nothing in production needs DuckDB; update
   README (deploy notes, LFS) and the `new-league` and `precompute-check` skills.

---

## 17. Path of Exile 2 predictions

**Built (2026-12-01):** Flip Predictions has a PoE 1 / PoE 2 switch (`lib/games.ts`). PoE2 uses its
own past leagues (`db/history-poe2.duckdb`, from poe2scout) and live poe.ninja prices in Exalted,
with the same model, which beat the formula and baseline on every PoE2 league replayed
(`ml/README.md` section 13). The daily job also writes `poe2/predictions.json`, `poe2/prices.json`
and `poe2/history/` (2026-12-01). Still to do:

- **PoE2 league swap.** `GAMES.poe2.currentLeague` and its start date are set by hand. PoE2 1.0
  (reported for 2026-12-11) starts a new league: until they're changed, the page prices Forbidden
  Rites. Then rerun `scripts/download-poe2-history.ts` and `npm run db:ingest-poe2` so the ended
  league joins the history. A check like PoE1's (poe.ninja's PoE2 league list, start date from the
  first exchange hour; GGG's leagues API needs a login for PoE2) would open the PR.
- **Trade links, Exchange Price, poe.ninja link** for PoE2 (PoE2 item pages exist at
  `/poe2/item/...` since 2026-12-01; lib/faustus.ts is PoE1-only, PoE2's trade site is `/trade2/`,
  and poe.ninja's PoE2 page slugs couldn't be checked behind its Cloudflare page).
- **A PoE2-trained model**, once there's enough PoE2 data to beat the PoE1-trained one.
- **Two live PoE2 leagues.** Runes of Aldur runs on beside Forbidden Rites; only Forbidden Rites is
  priced, and Runes of Aldur's history is cut at Forbidden Rites' launch for forecasting
  (`ml/README.md` section 13). A per-league view (league list in `lib/games.ts`, a selector,
  per-league files) only if GGG keeps two economies running after 1.0.
- **1.0 may break the history.** Backtest the new league's first weeks before trusting it.
- poe2scout has almost no unique prices from July to October 2026 (Runes of Aldur after day 60,
  Forbidden Rites before ~day 49), so 30-day unique forecasts can be missing mid-league.

## 18. Late-league predictions chase dips

Late in a league (day 70+, worst in PoE 2) the top picks are often items predicted to double or
more after months at a steady price. Checked 2026-12-06: the model is mostly a "bounce after a dip"
detector. Its predictions correlate -0.54 with today's price vs the item's 14-day median.

- On noisy items the bounce is real only because the dip was a bogus reading that snaps back. That
  gives the replays most of their apparent late-league skill (Spearman ~0.35).
- On steady items (no daily move over 1.5x) it has almost no skill. Late-league PoE 2 Spearman is
  0.04, and rows predicted above +30% actually moved a median +1.9%. PoE 1 is milder (0.10-0.17).
- PoE 2 history is spikier late in a league: daily jumps over 3x are 3.1% of days at days 70-99 vs
  0.8% before day 40. PoE 1 currency is ~1.3-1.7%.

**Planned fixes (on hold):**

1. **Clean past-league history.** Despike `scripts/ingest-poe2-history.ts` the way
   `scripts/ingest-history.ts` cleans PoE 1 (one-day spikes that snap back), check PoE 1's filter
   catches multi-day blips too, and rebuild both DBs.
2. **Retrain** on the cleaned data (`ml/README.md` section 12). Judge it on steady items only, not
   the all-rows Spearman that bogus dips inflate.
3. **Interim:** rate Low any row whose predicted gain mostly comes from today's price sitting far
   below its recent level (the sparkline median), like the thin-market cap in
   `lib/flip-suggestions.ts`.

---

## Sold tracker: background

**Built** (`scripts/track-sold-listings.ts`, the "Track sold listings" workflow, `/sold-listings`;
see the README). Searches come from trade site links in `sold-tracker/searches.md`, starting with
Watcher's Eye. Runs ~5.5 hours every 6 hours, checking every listing each run. No price floor of
its own; volume is capped at 3,000 listings per search, 6,000 in total and 20 searches, checked on
every PR and enforced while running. Live since 2026-09-28: GitHub's runners reach the trade site
(no 403 so far).

The research this was built on (2026-09-27/28). Some choices changed in the build - it runs in
GitHub Actions, stores to a branch, and counts a listing sold at the first check that finds it
gone; the README describes what it does now:

**Goal:** list items that sold on the trade site: the item and its mods, price, when it sold and how
long it was listed. A job polls the trade site every few minutes, and a listing that disappears is
assumed sold.

**Scope chosen:** Watcher's Eye only, instant buyout, priced at 100d or more, listed in the last
week. All items is out of scope: ~20,500 listings match even in a late, quiet league, and each
could only be re-checked about once a day.

**Verdict: feasible.** Watcher's Eye is small enough to re-check every listing often:

| Listings tracked | Re-checked about every |
| --- | --- |
| ~540 (now, late Allflame) | ~10 minutes |
| ~2,700 (5x, a guess at an active league) | ~30-40 minutes |
| ~5,400 (10x) | ~1-1.5 hours |

A fresh league's volume is a guess. Measure it in the first days of the next league, and raise the
price floor if re-checks fall too far behind. Findings (probed 2026-09-27/28):

- **Watcher's Eye, measured (2026-09-28, ~06:00 UTC):**
  - 540 listings: instant buyout, 100d+, listed in the last week.
    - Listed in the last day: 146. The newest 100 spanned 15 hours, so about 7 new or repriced
      listings an hour.
    - Any status instead of instant buyout: 643.
    - Instant buyout at any price: over 10,000.
  - Prices run from 100d to 999d, and about a quarter sit at exactly 100d.
  - Each listing's mods come with it (e.g. "Gain 30 Life per Enemy Hit while affected by
    Vitality"), so a sold record can show the full roll.
- **How it would run:**
  - Instant buyout is status `securable`. These listings have a gold `fee` and `online: null`
    (the seller needn't be online), so offline sellers and bait are both handled.
  - *Discovery:* a newest-first search (`sort: {"indexed": "desc"}`) every 10 minutes. About one
    search and one fetch per cycle.
  - *Re-checks, mainly by search:* slice the price range so each search returns ≤100 listings. Any
    tracked id missing from its slice gets one fetch, which marks it `gone: true` if the listing is gone (not `null` - see Done)
    or shows its new price if it was repriced out of the slice.
    - Sorting a slice both newest-first and oldest-first covers up to 200 listings. That's needed
      for the 100d tie, which no price range can split.
    - Budget: at ~70% of the limits, ~54 searches an hour (~5,400 listings) plus ~90 fetches
      (~900 listings). That's what the table above divides up.
  - **A price drop is not a sale** (tested 2026-09-28 with the owner's own Watcher's Eye). Lowering
    it from 100d to 50d kept the same id. A fetch by id returned the new price and a new `indexed`
    (the time of the change), not `null`. The trade site showed the change ~6 minutes later; the
    original listing had taken ~9. So:
    - Track by item id and keep each id's price history.
    - Count a sale only when a fetch says it's gone (`gone: true`). Dropping out of a search, e.g. below the
      100d floor, doesn't count.
    - Store a first-seen time, since `indexed` resets on every price change.
    - Freshness doesn't matter, so wait (say 24 hours) before calling a missing id sold, in case
      it's relisted under the same id.
    - The one false positive left: an item taken off the market for good looks like a sale.
  - Listings still up after 7 days drop out as "unsold after a week".
  - Overpriced listings that never sell still take re-check budget.
- **Storage** is small: a few thousand listings and their sales, each with mods, price, first seen,
  `indexed` and gone time.

- **The official route is closed.** GGG's public stash API (`service:psapi`, the feed poe.ninja
  uses, with a 5-minute delay) reports every stash change. That's how you'd see removals across the
  whole market. But GGG's developer docs say "We are currently unable to process new applications."
- **The trade site API is undocumented.** GGG's docs say reverse-engineering endpoints outside their
  documentation is against the Terms of Use (7i), and they revoke access for exceeding rate limits.
  Price-check tools use it at a user's click. A server polling around the clock is a heavier pattern
  and a real risk, though no login is involved. Use a descriptive `User-Agent` either way.
- **Per-IP limits** (from the response headers):

  | Endpoint | Limits (requests:seconds) | Sustained |
  | --- | --- | --- |
  | Search | `5:10`, `15:60`, `30:300`, `600:21600` | ~100/hour |
  | Fetch | `12:4`, `16:12`, `50:300`, `1000:21600` | ~167/hour, 10 listings each |

  Going over a limit locks the IP out for the penalty in the header (up to 1 hour).
- **What the API gives:**
  - A search returns at most 100 listing ids, cheapest first, plus a `total`. Kaom's Heart had 3,448
    listings.
  - A fetch returns each listing:
    - the item: full mods, ilvl, sockets, corruption;
    - `price`: amount, currency, `~b/o` or `~price`;
    - account name and whether they're online;
    - stash tab name and position;
    - `indexed`: when it was listed or last changed.
  - The listing id equals the item's own id, and a repriced item keeps it (tested; see above).
  - ~~A fetch of a listing that's gone returns `null`~~ - wrong: it returns the last listing with
    `gone: true` (found 2026-09-29; see Done). Fetch doesn't need the search id, so it's still a
    cheap "still up?" check, 10 per request.
- **Traps:**
  - *Gone isn't sold.* A listing also disappears when the seller moves the item to a private tab,
    removes its price or uses it. Treat an id as sold only once it's been missing for 2+ checks
    and hasn't reappeared.
  - *Offline sellers and bait* (weeks-old 1c listings): gone with instant buyout only. Without it,
    search with status `any`, since with `online` a seller logging off looks like a sale.
  - *Only the cheapest 100.* Narrow each search (price range, filters) until `total` ≤ 100. Then
    an id missing from the results is really gone (or repriced out of range; one fetch tells which).
- **Timing is approximate:**
  - Sold time falls between the last check that saw the listing and the first that didn't, plus up
    to ~10 minutes of trade-site indexing delay.
  - "How long it was up" = sold time minus the tracker's first-seen time. `indexed` resets on every
    price change, so it only gives the time since the last change.
- **Rate limiter:** use one shared, queuing rate limiter per endpoint: before each request, wait
  until every window has room. Update the windows from the `X-Rate-Limit-Ip`/`-State` headers after
  every response, and on a 429 honour `Retry-After`.
- **Where it runs:**
  - *GitHub Actions cron* has a 5-minute minimum and starts runs late (the daily job here has run
    hours late). That's poor for sale timing, and every run has to commit its state somewhere.
  - *Vercel cron* depends on the plan; Hobby allows once a day.
  - *An always-on worker* (a small VM or container, or a home machine) is the reliable choice.
  - Storage for listings and sales needs a small database (e.g. Postgres or KV) rather than CSVs on
    the `precompute-data` branch, since it changes every few minutes.
  - GitHub's runners are not blocked (checked 2026-09-28); Vercel's are untested.

## Done

- **Sold tracker: sales show for 30 days** (2026-10-02). Ended listings stay in the state as long
  as the page shows them (sold 30 days, unsold 7); they used to leave after 7, so sales did too.
- **Sold tracker: pulled and relisted vs sold** (2026-10-02). Each listing keeps a hash of its
  seller's account name. A sale that comes back - seen by a search (any time it's in the state), or
  by a re-check by id every other run for a day after the sale - is reopened (same seller, or one
  recorded before sellers were kept: "Relisted", not a sale) or kept as a sale with the item tracked
  again as a "Resale" (a new seller). Reopens and moved-aside sales get their own archive lines;
  `indexed` changes at an unchanged price are kept as `touchedAt`. Each run logs the counts.
  Open: the counts, once there are some, settle how often a "sale" is a pull.
- **Sold tracker: removing a search, and culling stored sales** (2026-10-02). A removed search's
  listings still up are dropped (unless another search found them); its sales stay, with a dashed
  "removed" chip while they're on the page. A label changed with the same link is a rename. Archive
  days older than 30 days are gzipped; each run logs the archive's size and warns past 500 MB; the
  "Cull sold tracker archive" workflow (dry run by default, backs up as an artifact first) deletes by
  search, date or past league.
- **Sold tracker: start a run when a search change is merged** (2026-10-02). "Start the sold
  tracker on a search change" starts one if none is running or queued.
- **Sold tracker: price sort across currencies** (2026-10-02). Prices sort in divines; other
  currencies are converted at today's rates (`chaosRates` on /api/sold-listings).
- **Add or remove a sold tracker search from the Actions tab** (2026-10-01). The "Add or remove a
  sold tracker search" workflow edits `sold-tracker/searches.md` (`scripts/edit-sold-searches.ts`:
  the link must decode, and the label and link must be new), runs the limit check and opens a PR.
  The PR's own check only runs with a `SOLD_SEARCHES_PR_TOKEN` secret (see the workflow's comments).

- **Sales were never detected** (fixed 2026-09-29). The tracker counted a sale only when a fetch
  came back `null`, but the trade site returns a sold or pulled listing with `gone: true` instead.
  So every sale read as "still listed", and Sold stayed empty. `fetchListings` now treats `gone`
  as not listed. 14 of 521 tracked listings were gone at the time.
- **Sold tracker follows every listing a search matches** (2026-09-29). Each run starts with a sweep
  that pages the search by price (`sweepIds` in `scripts/track-sold-listings.ts`). Before it, the
  first run only reached the newest and oldest 100 of the backlog: 260 tracked of 544 matching,
  290 never seen. A test run took in 292 and ended at 554 tracked.
- **Copy a sold listing's item as game text** (2026-09-28). "Copy item" on each Sold Listings row
  rebuilds the game's Ctrl+C text from the stored item (`lib/item-text.ts`): identical to GGG's own
  text for 14 real items (minus flavour text), plus the in-game "(implicit)"/"(crafted)" markers, and
  parsed correctly by Path of Building's own parser. Along the way: fractured/crafted mods (which the
  fetch lists among the explicits) and mirrored items ('duplicated') are now recognised. Not tried
  in Craft of Exile.
- **Sold Listings page, reworked** (2026-09-28). Listings still up count as Unsold ("Still listed",
  "Last seen"); a listing counts as sold the first time it's found gone (no "Gone" state); each
  item drawn like the game's tooltip with mod tiers (T1 = best) at the left and roll ranges on
  hover; price timeline with earlier prices struck through; searches as filters; "Tracking N /
  6,000"; sorted by price, lowest first. Page headers on every page lost their duplicate title.
- **Sold tracker files kept small.** The item text and flavour text aren't stored (half of each
  listing; the detail dialog and its "Copy item text" button were removed), and the archive is one
  file per day, so none nears GitHub's 100 MB limit. A listing is ~1.7 KB, so the page file is ~10 MB
  at the 6,000 cap.
- **Trade site links.** Uniques (and Vaal Aspects) link to an official trade site search - on every
  table that lists them, the item page, and card flips' unique rewards. (A live bulk-exchange search
  behind the Exchange Price button was tried and removed: the trade site's bulk exchange is nearly
  empty since the in-game Currency Exchange.)
- **Liquidity from poe.ninja's exchange volume.** Divination Card Flips rate a leg with no GGG market
  this hour by poe.ninja's exchange volume (same chaos scale) instead of calling it Low.
- **Dust Value assumes 0% quality** (unqualified, as most disenchant fodder actually is).
- **Dust Value page** (`/dust-value`). Uniques ranked by Thaumaturgic Dust per chaos for Kingsmarch
  disenchanting: poedb's dust values (generated into `lib/disenchant-values.ts`) against poe.ninja's
  cheapest trusted line per unique, with an item-level input and the usual price, confidence and
  Chaos/Divine controls.
- **Divination Card Flips: instant buy could read cheaper than a buy order.** Cost used poe.ninja's
  card price and instant the exchange hour's top - different sources and times, so 13 of 33 cards
  (Divine Beauty, The Doctor, ...) had instant below Cost. Both now come from the exchange hour
  (bottom / top), with poe.ninja only for cards with no exchange market.
- **Per-item detail page** (`app/item/[category]/[key]/`). Linked from every item name and from
  search. Slider, big chart, overview, historical performance, momentum, Currency Exchange and card
  flip data, poewiki and poe.ninja links.
- **Mobile support** for Flip Predictions, Mirage simulator, Currency Exchange Flip and Divination
  Card Flips: stacked cards, "Sort by" control, confidence/liquidity filter, larger chart text, and
  tap-to-show tooltips on the chart. (The league tester is item 1.)
- **Slow chart loading and app-wide freezes.** Added caching and request sharing for the heavy
  calculations, cached serialized responses, and removed the live forecast-curve fallback, which
  recomputed the whole catalog 30 times and could stall the app for over a minute.
- **Global search** in the header, over everything poe.ninja prices, linking to detail pages.
- **Fewer poe.ninja calls.** The daily job publishes `prices.json`; the detail page, search and
  Mirage simulator read it instead of poe.ninja.
- **Every item predicts all 30 days.** Missing days are filled with marked, lower-confidence
  estimates (`lib/horizon-fill.ts`).
- **Late daily runs no longer degrade the app.** GitHub starts the scheduled job hours late; the app
  used to reject the day-old file until then, losing the detailed forecast line and the instant
  slider. It now shifts a file up to 2 days old to today (`alignPrecomputedToDay`).
- **New items and categories are picked up automatically.** A daily job
  (`.github/workflows/check-new-items.yml`) adds new poe.ninja categories (read from poe.ninja's own
  site config), new Currency Exchange names and regenerated divination cards, and opens a PR listing
  what needs a human.
- **Divination Card Flips have an Instant buy button.** Off by default; on, Cost/Profit %/Profit use
  the stack bought off sell orders (the top of the card's hour range on the exchange × stack size),
  in both price modes, on the table and the item page. Cards that never had a full stack listed that
  hour are hidden while it's on. Min/Max's hover shows the hour's listed stock.
- **Divination Card Flips' Divine mode buys the cards with divines.** Each card at its own Divine
  market price (hour midpoint) instead of its chaos price converted; cards with no Divine market that
  hour are hidden in Divine mode. The reward stays at its chaos price, converted.
- **A missed day of price history is rebuilt automatically.** Before writing today's row, the daily
  job reads the last two weeks of files and rebuilds any of the last 6 days with no rows from
  poe.ninja's sparkline (Confidence=Medium). Older holes can't be rebuilt and show as a warning in
  the Actions run for a week. Tested on real days: stash items came back exact (median error 0.0%);
  exchange-priced types within a median ~8-17% of the job's own noisier single readings.
- **The predictions file is cached at Vercel's CDN.** `/api/flip-suggestions/precomputed` sends
  `Cache-Control: public, s-maxage=120, stale-while-revalidate=600` (and `Vary: Accept-Encoding`),
  so repeats don't invoke the function. It's ~5.4 MB gzipped, under the 10 MB cache limit, and the
  site password still applies (Vercel runs proxy.ts before its cache).
- **Predict further than 30 days ahead: decided against, for now.** Raising it would sit right at
  or over the CDN's 10 MB response-cache limit (60 days ~10 MB gzipped, 90 days ~15 MB), and the
  model is only trained/validated up to a 30-day horizon anyway. Revisit only alongside shipping
  just the needed days instead of the whole file.
- **Retraining runs from a workflow.** After choosing a finished league to train on, run "Retrain
  model" (`.github/workflows/retrain-model.yml`): it downloads the history, rebuilds the DB,
  retrains, checks parity and the Mirage backtest, and opens a PR comparing validation scores with
  the previous model.
- **Currency Exchange Flip can buy with one currency and sell for the other.** It considers an
  item's Chaos and Divine markets separately and takes the best of the four routes, each price
  shown in its market's currency (e.g. Stacked Deck: buy 6.0c, sell 0.019d). This also replaced
  converting every Divine price from chaos (the old item 6). Divination Card Flips doesn't pick a
  route per leg the same way - its buy/sell prices are unchanged.
- **Current-league history** for migrated types (cards, scarabs, ...) now shows on the chart, and
  same-day duplicate rows are averaged like past leagues.
