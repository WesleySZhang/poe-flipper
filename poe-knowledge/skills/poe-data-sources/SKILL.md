---
name: poe-data-sources
description: Use when deciding where PoE data comes from or why a number is missing/wrong - poe.ninja endpoints, GGG's Currency Exchange API, the trade site's search/fetch API (listing fields, gone flag, rate limits, paging), RePoE, poewiki, the history CSVs, and Path of Exile 2's sources (poe.ninja PoE2 endpoints, poe2scout history, GGG's PoE2 exchange) - and each source's quirks.
---

# PoE data sources

As of: Allflame league (2026-09). Tags: `[verified]` confirmed in repo/source, `[owner]` from the
owner's play knowledge, `[unsure]` unchecked - never present these as settled.

## Facts

| Source | Gives | Quirks |
| --- | --- | --- |
| poe.ninja overview endpoints | Live prices, 7-day sparkline, seller count, by category type | Community service; be polite (cache, few requests). Categories migrate between endpoints. `[verified]` |
| poe.ninja history export | Daily price CSVs per league, published after a league ends | Used to train the model; noisy days need filtering. `GET /poe1/api/data/dumps` lists them (name, min/max date); `/poe1/api/data/dumps/dump?name=<League>` is a ~50 MB zip that also holds hardcore and standard files. Mirage's was up the day after it ended. `[verified]` (`scripts/download-league-history.ts`) |
| GGG Currency Exchange API | Per-hour buy/sell range and volume, by GGG internal ids | Ids are game-file paths, not names; needs a name map. ~2h stale. `[verified]` |
| GGG leagues API (`api.pathofexile.com/leagues?type=main&realm=pc`) | Every league's `startAt` / `endAt` | Public, no login needed (checked 2026-09-26). `endAt` is null while a league has no set end. `[verified]` (`scripts/sync-current-league.ts`) |
| RePoE (repoe-fork) | Game-file dump: item names, ids, divination card stack sizes and reward text | Unofficial community mirror; the source for the name map and card data. `[verified]` |
| poewiki.net | Item/mechanic pages | Not Fandom; the app links to it per item. `[verified]` |
| poedb.tw | Game-data tables, e.g. per-unique Thaumaturgic Dust values (Kingsmarch page, Disenchant tab) | A site, not an API: scrape the HTML tables. See `poe-disenchanting`. `[verified]` |

- poe.ninja's sparkline points are the % change vs a fixed base 6-7 days earlier, oldest first, `null`
  on a day with no price; the last point is today. `[verified]` (`lib/poe-ninja.ts`)
- Rebuilding a past day from the sparkline (anchored on today's price) matches stored daily prices
  exactly for stash items (median error 0.0%). For exchange-priced types (currency, scarabs, cards,
  essences, ...) it's within a median ~8-17% of a single live reading, and the gap is mostly the
  reading's noise: a thin exchange market's live price can jump day to day (Timeless Templar
  Splinter read 22c, 3c, 0.3c, 0.02c, 20c on consecutive days) while the sparkline is steadier.
  `[verified]` (tested 2026-09-27; `lib/spark-backfill.ts`)
- PoE 2 has the same Currency Exchange history API under `/poe2` (`web.poecdn.com/api/currency-exchange/poe2/<hour>`).
  Its ids are PoE 2 game-file paths, named by RePoE's PoE 2 dump (`repoe-fork.github.io/poe2/base_items.json`).
  That dump named all 669 ids traded in Forbidden Rites over 24 hours, with no name collisions. Most items trade
  against Exalted (`CurrencyAddModToRare`), Divine (`CurrencyModValues`) and Chaos (`CurrencyRerollRare`).
  `[verified]` (2026-12-05; `lib/poe2-exchange.ts`)
- `volume_traded` on a pair is the two legs of the same trades, so `paid / units` is the hour's average rate.
  It matched poe.ninja where the midpoint of `lowest_ratio` / `highest_ratio` didn't: PoE 2 Divine/Exalted ran
  1:100 to 1:479 in one hour (midpoint 289), while the volume average was 393, against poe.ninja's 388. An item's
  markets also disagree within the hour: Orb of Annulment averaged 71 ex on Exalted and 211 ex on Divine, 197
  combined, against poe.ninja 179. Over 460 PoE 2 items, the combined average's ratio to poe.ninja had a median
  of 0.99 (p25-p75 0.77-1.18), with a wide spread on items that traded only a few units. PoE 1's `lib/faustus.ts`
  still uses the midpoint. `[verified]` (2026-12-05)
- In PoE 2, poe.ninja and the exchange can disagree wildly on thin items: Essence of the Body 1,476 ex on poe.ninja
  (Greater Essence of the Body 1.6 ex) against one 3 ex trade. Which one is right is unchecked. `[unsure]`
- A thin PoE 2 item's single hour is often one or two trades at an absurd ratio (Uncut Skill Gem (Level 3): 2 for
  2 Divines one hour, 20 for 3 Exalted the hour before; poe.ninja 17 ex). Scored against poe.ninja at league day 92,
  a 24-hour units-weighted median across the Exalted, Divine and Chaos markets was within 2x for 78% of items with
  10+ units, the latest hour's combined average ~74%, picking one market by price tier 60-64%. The app uses the
  latest hour anyway (owner's call): early in a league prices move too fast for a day-old median. `[verified]`
  (2026-12-05; `lib/poe2-exchange.ts`)
- The Current column (poe.ninja in the daily `poe2/prices.json` snapshot) can be far from live poe.ninja for a
  thin item: Lesser Adept Rune read 5 ex in the snapshot and 377 ex live on 2026-12-05 (exchange 24h median 365).
  Divine-priced trades made most of its units; its Exalted market (2 units) said 5. `[verified]` (which is the
  real price is `[unsure]`)
- PoE 2's hourly `lowest_ratio` / `highest_ratio` are too wide to read as bid/ask: across 819 traded PoE 2 markets
  in one hour, markets with 200+ units had a median high/low of 3x (p90 11x); Exalted/Divine (107k units) ran 1:319
  to 1:497. So PoE 1's buy-at-low/sell-at-high flip shows Divine Orb as a 56-4,650% flip. PoE 2's Currency Exchange
  Flip uses each market's hourly average instead and compares markets. Liquid items' Chaos markets averaged 10-40%
  below their Divine markets (Omen of Light 3,990 vs 4,840 ex); whether that is fillable is `[unsure]`.
  `[verified]` (2026-12-05; `getPoe2ExchangeFlips` in `lib/poe2-exchange.ts`)
- PoE 2 Chaos prices: the app shows Exalted values divided by Chaos Orb's poe.ninja price in Exalted (~31.6 ex per
  Chaos on 2026-12-05; `lib/use-poe2-chaos-rate.ts`). `[verified]`
- GGG's Currency Exchange `lowest_stock` / `highest_stock` are each side's lowest and highest
  listed stock during the hour, not stock at the low or high price: the API has no order-book depth
  and no split of stock by price. A pair can trade with 0 of the item listed at both extremes (orders
  filled as soon as they were placed). `[verified]` (2026-09-27; `stockRange` in `lib/faustus.ts`)
  The in-game exchange's order book (stock at each price) is only visible in game.
- The trade site's bulk exchange (`POST https://www.pathofexile.com/api/trade/exchange/<League>`,
  body `{"query":{"status":{"option":"online"|"any"},"have":["chaos","divine"],"want":["the-doctor"]},"sort":{"have":"asc"},"engine":"new"}`)
  gives price + stock per listing inline (no second fetch) and needs no login, but it's a thin market
  since the in-game exchange: on 2026-09-28, online listings were 4 for Divine Orb, 5 Stacked Deck,
  1 The Doctor; "any" adds weeks-old offline bait (1c Doctors). A query can take `minimum` (only
  sellers with at least that much stock). The app tried it behind the Exchange Price button and
  dropped it as effectively dead (owner's call, 2026-09-28). `[verified]`
- Trade item ids (`the-doctor`, `divine`) are the same as poe.ninja's exchange-overview line ids -
  726 of 728 matched `/api/trade/data/static` on 2026-09-28 (the 2 misses were too new for the trade
  site), so a name-to-trade-id map comes free with the exchange overview. `[verified]`
- Trade item search (`POST /api/trade/search/<League>`): a unique searches by `name` alone (no base
  type needed). A Foulborn (mutated) unique is NOT a trade name ("Unknown item name") - search the
  base name with `filters.misc_filters.filters.mutated`. Other filters that work: `status`
  `available` (online or instant buyout), `trade_filters.collapse` (one listing per account),
  `misc_filters.ilvl.min`, `socket_filters.links.min`. A link with the query in it,
  `/trade/search/<League>?q=<json>`, runs the search in the user's browser (`lib/trade-site.ts`).
  `[verified]` (2026-09-28)
- A search returns at most 100 result ids (cheapest first) plus `total`. `GET /api/trade/fetch/<up to
  10 ids>` returns the listings; `?query=<search id>` is optional. Each has `item` (full mods, ilvl,
  ...) and `listing` (`indexed` = listed/last changed, `price` {type `~b/o`/`~price`, amount,
  currency}, `account` {name, online}, `stash` {name, x, y}, `method: "psapi"`). The result id equals
  `item.id`. **A listing that sold or was pulled is NOT `null`**: the fetch still returns its last
  listing (old price, stash, account) with top-level **`gone: true`** and `item.verified: false`.
  Only an id that never existed comes back `null`. So the "still listed?" check is `!r || r.gone`.
  Checked on 521 tracked Watcher's Eyes: 14 had `gone: true`, all 14 missing from the search and
  from their seller's own listings; none of the rest had it. `?query=<search id>` on the fetch
  changes nothing. `[verified]` (2026-09-29; an earlier note here said `null`, which was wrong)
  A gone listing keeps its last `listing.account.name`, `stash`, `price` and `indexed` - so who
  listed it is still readable after it sells (16 of 16 checked, 2026-09-30). `[verified]`
- Whether an item keeps its id when it changes hands (bought, then relisted by the buyer) is
  unchecked (the id does survive repricing). `[unsure]` The sold tracker assumes it might, and
  compares the seller (as a hash) when a sold id comes back; a first "Resold" in its run log would
  confirm it.
- `indexed` changing at an unchanged price is common: 2 of 10 live Watcher's Eyes checked on
  2026-10-02 had moved since first seen. `[verified]`
- `indexed` also changes without a price change: a Watcher's Eye first seen at 125d (indexed
  09-28 05:27) read indexed 09-29 17:33 at the same 125d when found gone. It's likely the seller
  moving or re-listing it. `[verified]` (the reset; the cause is `[unsure]`)
- **Getting every listing past the 100 cap:** sort `{"price": "asc"}`, take the page, fetch its last
  id for its price, and search again with `trade_filters.price.min` = that price (inclusive; ids
  repeat, dedupe). When a whole page shares one price (e.g. 105 Watcher's Eyes at exactly 100d),
  search `min = max = price` sorted `{"indexed": "desc"}` and `"asc"` (covers 200), then continue
  from price + 0.01. Paging needs listing prices in the filter's unit: `price.option` "divine" =
  divine-priced, no option = chaos equivalent. 544 listings took 8 searches (2026-09-29).
  Bisecting the price range instead (split until each slice is under 100) works but costs many
  more searches. Newest-first alone (`indexed` desc) only ever sees the latest 100.
  `[verified]` (2026-09-29)
- Other search filters: `status.option` "securable" = instant buyout only; `trade_filters.indexed`
  ("1day", "3days", "1week", "2weeks", ...) = listed or last repriced within that window - a
  2-week window roughly doubles a week's count. `total` is exact up to 10,000. `[verified]`
- A fetched listing's `item` carries far more than names and mod text (2026-09-28):
  - each mod as `{description, hash, mods: [{magnitudes: [{min, max}]}]}` - `min`/`max` is the
    **roll range** of each number in the mod (a Watcher's Eye "60% increased Lightning Damage while
    affected by Wrath" has 40-60; a fixed mod has min = max). Magic/rare explicit mods also have
    `name` ("of the Furnace"), `tier` ("P7" = prefix tier 7, "S2" = suffix tier 2; 1 is best) and
    `level`. Unique mods and implicits have no tier. A crafted mod's tier is "R1" (a bench rank).
    `[verified]` (2026-09-28)
  - **Fractured and crafted mods sit inside `explicitMods`**, marked `domain: "fractured"` /
    `"crafted"` (and `flags`), not in `fracturedMods` / `craftedMods`. `[verified]` (2026-09-28)
  - `properties` / `requirements` as `{name, values: [[text, displayType]]}` ("Limited to", [["1",0]]).
    displayType 0 = plain, 1 = augmented (changed by a mod), 4/5/6 = fire/cold/lightning damage
    (7 = chaos, assumed); the item text writes "(augmented)" after 1 and 4-7. `[verified]`
  - `sockets` (`{group, sColour}`; same group = linked), `influences`, `corrupted`, `fractured`,
    `synthesised`, `isRelic`, `foilVariation` (a number - the foil's name is only in the item text),
    `flavourText`, `descrText`. **A mirrored item is `duplicated: true`** - there is no `mirrored`
    field. `[verified]` (2026-09-28)
  - `extended.text`: the in-game item text (what Ctrl+C copies), base64 - pastes into Path of
    Building. See the `poe-item-display` skill for rendering it. `[verified]`
- Repricing keeps the listing id. A Watcher's Eye lowered from 100d to 50d kept its id. A fetch
  returned the new price, with `indexed` reset to the time of the change and the gold `fee`
  unchanged. The change reached the trade site ~6 minutes later (the original listing took ~9).
  `[verified]` (2026-09-28)
- Status `securable` = instant buyout only; its listings carry a gold `fee` and `account.online:
  null`. A search's `total` caps at 10,000. `sort: {"indexed": "desc"}` lists newest first. Filter
  by listing age with `trade_filters.indexed` (`1day`, `1week`, ...) and by price with
  `trade_filters.price` (`min`/`max`, `option: "divine"`). `[verified]` (2026-09-28)
- A trade site search link's id (`/trade/search/<League>/H4sI...`) IS the query: gzipped JSON,
  base64url (`H4sI` = gzip's header), with no sort. Decode it locally; the API has no lookup by id
  (`GET /api/trade/search/<League>/<id>` is a 404). `[verified]` (2026-09-28; `lib/trade-query.ts`)
- **Trade API rate limits are per IP and punish overruns** with a timeout (the third number). Every
  response reports them: `X-Rate-Limit-Rules: Ip`, `X-Rate-Limit-Ip: max:window:timeout,...`,
  `X-Rate-Limit-Ip-State: used:window:activeTimeout,...`. Search: `5:10:60,15:60:300,30:300:1800,
  600:21600:3600`; fetch: `12:4:10,16:12:300,50:300:300,1000:21600:1800` (2026-09-27); bulk
  exchange: `5:15:60,10:90:300,30:300:1800` (2026-09-28). Read them from the
  headers, don't hard-code them; they differ per endpoint and can change. `Retry-After` on a 429.
  Every user of a server-side caller shares the server's IP - prefer links (the search runs in the
  user's browser). `[verified]`
- **PoE 2's trade API** mirrors PoE 1's under `/api/trade2/`: `POST /api/trade2/search/poe2/<League>`,
  `GET /api/trade2/fetch/<ids>`, `GET /api/trade2/data/leagues`. Site links are
  `/trade2/search/poe2/<League>/<H4sI id>` (same gzip+base64url query). **Its rate limits are the
  same policies as PoE 1's and shared with them**: a PoE 2 request moves PoE 1's
  `X-Rate-Limit-Ip-State` counters (search `trade-search-request-limit`, fetch
  `trade-fetch-request-limit`). Anything calling both must budget them together. An ended league
  returns 400 `{"code":2,"message":"Invalid query"}`; between leagues the league list has only
  Standard and Hardcore. `[verified]` (2026-12-08)
- PoE 2 fetched items have **no `extended.text`** (only stat hashes), so no Ctrl+C text to copy.
  Extra fields: `runeMods`, `desecratedMods`, `grantedSkills` (property-shaped), `notableProperties`,
  `socketedItems`; `sockets` are `{group, type: "rune"}` with no `sColour`. Prices are mostly in
  `exalted`. `[verified]` (2026-12-08, Standard listings)
- poe.ninja's stash-scrape currency overview (the only non-exchange source left for Currency and
  Fragment) can be wildly low early in a league: on Covens day ~1 (2026-12-05) it read Synthesising
  Fragment 1c (one data point, 35 listings) vs 21c on the exchange with 42k chaos traded; Simulacrum
  1c vs 306c. poe.ninja's site shows the exchange number. The app now lets the exchange win for both
  types (`EXCHANGE_WINS_TYPES` in `lib/poe-ninja.ts`); stash fills only items the exchange lacks
  (some Reliquary Keys). `[verified]`
- poe.ninja's exchange overview lines carry `volumePrimaryValue`: chaos traded, on about the same
  scale as GGG's hourly exchange volume (median ratio ~0.85, p10-p90 ~0.3-3, across Currency,
  Scarab, Essence, DivinationCard on 2026-09-28), so hourly chaos-volume tiers apply to it. It covers
  items GGG's hourly data has no market for (153 of 213 cards that hour). `[verified]`
- Units traded = `volumePrimaryValue / primaryValue` (same unit, so it works for PoE 2's Divine-based
  lines too) separates real cheap markets from one-trade prices. Covens 2026-12-07: Orb of Fusing
  ~116,000 units, Alteration ~228,000, Jeweller's ~74,000, Rain of Chaos ~680; the 1c cards topping
  Flip Predictions had 0.17-2.3 (Brotherhood in Exile 0.17 at 1c, normally 10-50c - one trade after a
  -94% sparkline day). Median across PoE 1 exchange lines ~49 units; PoE 2 is far thinner (median ~2,
  p25 0.5; runes, idols, essences and soul cores at round prices like exactly 5 ex). A line can vanish
  from the overview when nothing trades (Keeper's Corruption was in the morning snapshot, gone by
  noon). The app's thin-market rule is < 5 units (`MIN_UNITS_TRADED`, `lib/flip-suggestions.ts`).
  `[verified]`
- poe.ninja also serves every category in one response:
  `/poe1/api/economy/current/dense/overviews?league=<League>&language=en` (~366 KB, ~0.3 s). Lines
  are only `{name, variant, chaos, graph}` - no seller count, links, detailsId or base type, and
  variants embed the base type and links ("…, Sage's Robe, 6L"). Stash-type prices (uniques, gems)
  match the per-type endpoints; currency and card prices don't match the exchange overview (71 of
  213 cards, 77 of 100 currencies differed on 2026-09-28). Not used by the app yet (TODO). `[verified]`
- poe.ninja has **no API listing its categories**. Its site sidebar is built from a config object
  compiled into one of its JavaScript chunks (`{availableViews:[...], title, type, url}` per
  category); chunk names change every deploy, so find it by walking the imports from the page's
  entry scripts (~50 files, ~2 s). `/poe1/api/data/index-state` lists leagues only. `[verified]`
  (`fetchNinjaCategories` in `scripts/generated-data.ts`)
- **poe.ninja's HTML pages sit behind a Cloudflare challenge** (since ~2026-11-19): Node's `fetch`
  gets a 403 "Just a moment..." page whatever the User-Agent, and so does a fake browser UA
  (`Mozilla/5.0`) from curl; curl with a descriptive app UA gets the real page. Its `/poe1|poe2/api/`
  endpoints and `assets.poe.ninja` still answer Node. Scripts that need a page use curl as a
  fallback (`fetchNinjaPage` in `scripts/generated-data.ts`). Whether GitHub's runners pass is
  checked by the next "Check for new items" run. `[verified]` (2026-12-03, locally)
- poe.ninja item pages: `https://poe.ninja/poe1/economy/<league-lowercase>/<category-slug>/<detailsId>`
  (e.g. `.../allflame/divination-cards/the-nurse`). Category slugs are read off poe.ninja's nav; a stash
  item's `detailsId` comes on its API line (it folds in variant + base type), a currency-style one is the
  slugified name with apostrophes dropped. `?search=` on a category page did not filter. `[verified]`
  (`lib/ninja-link.ts`)
- PoE 2 item pages: `https://poe.ninja/poe2/economy/<league>/<category-slug>/<id>`, league = name lowercased
  without spaces (`forbiddenrites`, from `/poe2/api/data/index-state`). Several slugs differ from the API type:
  Ritual `omens`, Delirium `liquid-emotions`, Abyss `abyssal-bones`, Breach `breach-catalyst`, UniqueSanctumRelics
  `unique-relics`. Exchange items use the slugified name (a bad id is a 404); uniques their `detailsId`
  (`winters-bite-glass-shank`). Unique pages answer 200 even for a bad id, so those links are unchecked.
  The pages sit behind Cloudflare for Node fetch; curl with an app User-Agent gets through. `[verified]`
  (2026-12-05; `ninjaPoe2ItemUrl` in `lib/ninja-link.ts`)
- The current league has no ingested daily history until it ends; the app collects its own daily
  snapshots into CSVs on the `precompute-data` branch to fill that gap. They're a weaker substitute for
  poe.ninja's export: only items the live API lists, `Confidence` always "High", and only since
  collection began (Allflame: from 2026-09-22, league day ~60). Train on the export instead. `[verified]`
- poe.ninja's `/poe1/api/economy/leagues` lists the live league first (e.g. Allflame, Hardcore
  Allflame, Standard, Hardcore); the swap check reads `[0]`. Whether it switches the moment a league
  launches is unchecked. `[unsure]`

## Path of Exile 2 (checked 2026-11-30)

- **poe.ninja** documents its economy endpoints at https://poe.ninja/docs/api (the only supported
  surface; builds/profiles are off limits; send a descriptive User-Agent, respect the ~5 min HTTP
  cache). PoE2: `/poe2/api/economy/leagues`, `/poe2/api/economy/exchange/current/overview?league=&type=`
  (`Currency`, `Fragments`, `Abyss`, `UncutGems`, `LineageSupportGems`, `Essences`, `SoulCores`,
  `Idols`, `Runes`, `Ritual`, `Expedition`, `Delirium`, `Breach`, `Verisium`, `Forgemarks`) and
  `/poe2/api/economy/stash/current/item/overview?league=&type=` (`UniqueWeapons`, `UniqueArmours`,
  `UniqueAccessories`, `UniqueFlasks`, `UniqueCharms`, `UniqueJewels`, `UniqueSanctumRelics`,
  `UniqueTablets` - plural, unlike PoE1's `UniqueWeapon` - and `PrecursorTablets`, whose lines carry
  `variant` "Normal"/"Magic"/"Rare", one per rarity of each base). Page slugs: Forgemarks
  `forgemarks-and-bloodmarks`, UniqueTablets `unique-tablets`, PrecursorTablets `precursor-tablets`.
  poe2scout's unique "map" category is the unique tablets (ingested as UniqueTablets); it has no
  non-unique tablets or Forgemarks, so those have prices but no forecast. `[verified]` (2026-12-14)
  Exchange lines are in Divines (`core.primary`) with a
  7-day sparkline; PoE2 data refreshes about hourly. **No PoE2 history exports**
  (`/poe2/api/data/dumps` is a 404) and no `dense/overviews`. `[verified]`
- **poe2scout** (`https://api.poe2scout.com/poe2/...`, OpenAPI at `/openapi/v1.json`) has full
  daily history for past PoE2 leagues: `/Leagues`, `/Leagues/{league}/Items/Categories`,
  `/Uniques/ByCategory` and `/Currencies/ByCategory` (`perPage` <= 250, `dataPoints` must be 7 or
  8), `/Items/{itemId}/DailyStatsHistory?dayCount=1000` (open/high/low/close/average/volume per day,
  in `BaseCurrencyApiId`, Exalted so far). A community service with no stated limits; one request
  at a time was fine for ~4,500 requests. Its **Average** is the field that matches GGG's exchange
  (median gap 8.5% before day 60, 20-30% after); thin items are noisy late in a league. It has
  almost no unique prices from ~July to October 2026. `[verified]` (`scripts/download-poe2-history.ts`,
  `ml/poe2_crosscheck.py`)
- **GGG's exchange history covers PoE2** at `https://web.poecdn.com/api/currency-exchange/poe2/<hour>`,
  no login, back to PoE2's launch (Dec 2024), ~2.3 MB per hour. Same fields as PoE1; Exalted Orb is
  `CurrencyAddModToRare`, Divine `CurrencyModValues`, Chaos `CurrencyRerollRare`. Price an item from
  each ratio quote's own two sides (as PoE1); `volume_traded` ratios alone came out 20x off late in a
  league. A league's first exchange hour is a few hours after launch (Dawn of the Hunt: launch
  2025-04-04 ~20:00 UTC, first trades 00:00 the next day). `[verified]`
- **poe.ninja's PoE2 quote currency changes:** `core.primary` was `exalted` in Conquerors of Wraeclast's first
  hours and `divine` in older leagues; `core.rates` is how many of each currency one primary buys (the stash
  overview's can be empty). Read the unit, never assume it (`exaltedPerUnit` in `lib/poe2-ninja.ts`). PoE2 1.0
  also added permanent "Early Access" leagues, which aren't challenge leagues. `[verified]` (2026-12-11)
- **PoE 2 prices follow the clock.** From the hourly exchange (each item's Exalted pair, units-weighted price per
  hour, vs the surrounding 24 hours). In Rise of the Abyssal (days 14-27 and 42-55) and Forbidden Rites days 42-55,
  prices in Exalted ran lowest around 05:00-12:00 UTC and highest around 18:00-23:00 UTC (up to ~13% apart
  market-wide), while the Divine Orb ran the opposite way - so it's who is online and trading, not Exalted's
  value. Forbidden Rites days 14-27 peaked around 04:00 UTC instead: the market-wide shape isn't fixed. Per item
  it's steadier: hours picked from two weeks still paid off a month later for 64-79% of items with 5,000+ ex a day
  and a held-out gain of +2% or more (67% from a league's first week). One hour's file is ~1.4 MB (every league); older hours often answer 503 "Temporarily
  Unavailable" and work on a retry. `[verified]` (2026-12-11; `lib/trading-hours.ts`, the Best trading hours page)
- GGG's leagues API ignores `realm=poe2` without auth (returns the PoE1 list). `[verified]`
- PoE2 challenge leagues so far (first exchange hour): Dawn of the Hunt 2025-04-05, Rise of the
  Abyssal 2025-08-29, Fate of the Vaal 2025-12-12, Runes of Aldur 2026-05-29, Forbidden Rites
  2026-09-04. Forbidden Rites is patch 0.5.5's bonus "mini season"; Runes of Aldur (0.5's league)
  runs on in the background with its own economy, but its trading fell ~5x within days and its
  prices crept up, so its days from Forbidden Rites' launch (its day 98) are left out of forecasting
  (`scripts/ingest-poe2-history.ts`). `[verified]` (PCGamesN; poe2scout volumes, 2026-12-01)

## In this app

- Live prices: `lib/poe-ninja.ts`; daily snapshot: `lib/price-snapshot.ts` (`prices.json`).
- Exchange: `lib/faustus.ts` (`FAUSTUS_NAME_TO_ID`, generated by `scripts/generate-faustus-mapping.ts`).
- Card data: `lib/divination-cards.ts` (generated by `scripts/generate-divination-cards.ts`).
- Official trade site: search links, `lib/trade-site.ts` - the running app makes no trade API calls.
  The sold listing tracker (`scripts/track-sold-listings.ts`, a separate job) does, through the
  queuing rate limiter in `lib/trade-api.ts`; see the `sold-tracker` project skill.
- Past-league history: `db/history.duckdb`, built by `scripts/ingest-history.ts` from
  `POE_DATA_DIR` (`../poe-pricing/data/poe1`). PoE2 history: `POE2_DATA_DIR`
  (`../poe-pricing/data/poe2`) -> `db/history-poe2.duckdb` (`scripts/ingest-poe2-history.ts`); PoE2
  live prices: `lib/poe2-ninja.ts` (Divines x `core.rates.exalted` = Exalted). Flip Predictions'
  PoE 2 switch reads both (`lib/games.ts`).
- Current-league history: CSVs on the `precompute-data` branch, read by `lib/current-league-history.ts`.

## Sources

- https://poe.ninja  |  https://github.com/repoe-fork/repoe  |  https://www.poewiki.net
- GGG developer docs (Currency Exchange endpoint)
- `docs/faustus-mapping.md` for the full id map

## Owner notes

<!-- Add trusted tools, sites, or sources you use and what they are good/bad at. -->

## Gaps

- No documented rate-limit numbers for poe.ninja or GGG's endpoints.
- GGG's public stash API (`GET /public-stash-tabs`, scope `service:psapi`, 5-minute delay) is the
  official feed of every stash change, but its docs say "We are currently unable to process new
  applications" (2026-09-27). The trade site API isn't in GGG's docs, which call reverse-engineering
  undocumented endpoints a Terms of Use (7i) breach. See TODO.md's "Sold tracker: Terms of Use" and "Sold tracker: background". `[verified]`
