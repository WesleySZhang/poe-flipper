---
name: sold-tracker
description: Use for any work on the sold listing tracker or the Sold Listings page - adding/removing trade searches for PoE 1 or PoE 2 (sold-tracker/searches.md, searches-poe2.md, or the "Add or remove a sold tracker search" workflow), pausing or resuming tracking (the "Pause or resume the sold tracker" workflow, control.json on the sold-tracker-control branch), changing the tracker script, lib/sold-tracker.ts or lib/trade-api.ts, the "Track sold listings", "Start the sold tracker on a search change" or "Cull sold tracker archive" workflows or the sold-tracker-data branch and its archive size, running it locally or against live data, previewing the page with mock data, or working out why the page is empty, stale, shows no sales or odd sales, or tracks fewer listings than the trade site.
---

# The sold listing tracker

`scripts/track-sold-listings.ts` follows trade site listings (instant buyout, listed in the last
week) matched by the links in `sold-tracker/searches.md` (PoE 1) and `sold-tracker/searches-poe2.md`
(PoE 2, `/trade2/` links), and records which sell. Both games run in one process: their trade API
rate limits are shared (see "Two games" below). The "Track sold
listings" workflow runs it ~5.5 h every 6 h, then force-pushes `state/`, `sold-listings/` (the
page's file: recent sales/unsold and every listing still up, which the page shows as unsold) and `ended/` (the full history, JSONL by day) to the
`sold-tracker-data` branch; `/sold-listings` reads `sold-listings/<League>.json` (`lib/sold-listings.ts`,
5-min cache). Publishing (`scripts/publish-sold-tracker.sh`, a full snapshot force-pushed as one
commit) happens every 30 min during a run and once at its end, so the page lags by up to ~35 min.

## Two games

- **Shared rate limits** (checked 2026-12-08): `/api/trade2/` requests count against the same per-IP
  `trade-search-request-limit` / `trade-fetch-request-limit` as `/api/trade/`. So: one process, one
  `TradeApiClient`, check batches alternating between games, and `MAX_TRACKED_LISTINGS` /
  `MAX_SEARCHES` are totals across both (the PR check sums both files). Never run a second tracker
  process for PoE 2 - it would double the request rate.
- **Files:** PoE 1's at the branch root (unchanged), PoE 2's under `poe2/` (`TRACKER_GAME_DIR`). The
  page asks `/api/sold-listings?game=poe2`; the site-wide game toggle picks.
- **League:** PoE 2's is `POE2_CURRENT_LEAGUE` (`lib/poe2-league.ts`). At each start the tracker asks
  the trade site's league list (`/api/trade2/data/leagues`, no rate-limit cost worth counting); a
  league not on it (between PoE 2 leagues: an ended league's search is a 400 "Invalid query") marks
  that game's searches errored and skips it. `--league-poe2 Standard` for testing between leagues.
- **PoE 2 items:** no `extended.text` (so no Copy item); `runeMods` (stored as kind `rune`, shown
  with enchants), `desecratedMods` (`desecrated`, with explicits), `grantedSkills` (as properties),
  sockets `{group, type: "rune"}` with no colour (shown as "S"). Prices mostly in exalted; the
  page's price sort uses exalted-based rates (`chaosRates` = exalted per unit in PoE 2).

## Pause and resume

- Actions -> "Pause or resume the sold tracker" (`.github/workflows/pause-sold-tracker.yml`): a game
  (poe1/poe2/both) or one search by label. It runs `scripts/sold-tracker-control.ts` on
  `control.json` and commits it (plumbing, with the previous commit as parent) to the
  **`sold-tracker-control`** branch - its own branch because `sold-tracker-data` is force-pushed
  every 30 min and master would need a deploy. Locally: `npx tsx scripts/sold-tracker-control.ts
  pause poe2 --file control.json`, and `--control-file control.json` on the tracker.
- The tracker reads it at start and every `CONTROL_POLL_MINUTES` (5). Paused game: no requests at
  all. Paused search: no new listings, tracked ones still checked. Everything paused: save, exit.
  The state/page file get `pausedAt` / a status's `userPaused`; the page prefers the control branch
  (`SoldListingsResponse.control`) since the file only changes at the next save.
- `userPaused` (owner) is not `paused` (automatic, over 3,000 listings; the chip says "over limit").
- After a pause: a sale during it is recorded at the first check (late by up to the pause). A listing
  whose week ran out during the pause settles as unsold at its expiry time, even if it sold before
  that - a check after expiry can't tell a sale before it from one after (checking first was tried
  and dropped 2026-12-08: with GitHub starting runs 1-2 times a day it turned day-8/9 sales into
  sales on every run, paused or not).
- Resuming starts a tracker run if none is running or queued.

## Add a search

1. Build the search on the trade site; copy the browser address (`/trade/search/<League>/H4sI...`,
   PoE 2: `/trade2/search/poe2/<League>/H4sI...`).
2. Add it under `## Searches` in `sold-tracker/searches.md` (PoE 2: `searches-poe2.md`; the other
   game's link is an error) as `- [Label](link)`. Labels must be
   unique (they tie listings to searches); a bare link gets the item name as its label.
3. Check it decodes: `npx tsx -e 'import("./lib/trade-query").then(m => console.log(JSON.stringify(m.parseTradeSearchUrl("<link>"))))'`.
   An id not starting `H4sI` can't be decoded - copy the link again.
4. Check the limits: `npm run sold:check` counts every search's listings on the trade site today.
   Limits (`lib/sold-tracker.ts`): 3,000 per search, 6,000 in total, 20 searches - totals across both games. Over? Add a price
   range or more filters to the link. Near a limit (80%+) passes with a warning - a busier league
   will likely push it over, and the tracker then pauses it.
5. Open a PR: the "Check sold tracker searches" check runs the same count and fails over the
   limits. The tracker workflow checks out master, so a search only goes live once merged - at
   the next run's start (a running one keeps its list), on the page at that run's first publish.
   No Vercel deploy: the app never reads `searches.md`; the chips come from the published file.

**Or from the Actions tab:** "Add or remove a sold tracker search" (`.github/workflows/edit-sold-search.yml`)
does steps 2-5: `scripts/edit-sold-searches.ts add "<link>" ["<label>"]` / `remove "<label or link>"`
(same script locally; the link's game picks the file; `remove "<label>" poe1|poe2` when both games
have the label; it refuses an unreadable link, a taken label or a link already there), the
limit check, then a PR (branch `auto/sold-search-<run id>`, the check's report as its body).
Gotchas:
- The PR's own check runs only with the `SOLD_SEARCHES_PR_TOKEN` secret: a PR opened by the built-in
  `GITHUB_TOKEN` starts no workflows.
- Two such PRs open at once both append to the list's end and conflict - merge one first.
- Merging a change to searches.md starts a tracker run ("Start the sold tracker on a search change") when none is running or queued; otherwise the next run picks it up. Removing a search drops its listings still up and keeps its sales (see "When something looks wrong").

## Run it locally

```
npm run sold:track -- --minutes 10            # state in .sold-tracker/, resumed next run
SOLD_LISTINGS_FILE=.sold-tracker/sold-listings/Allflame.json npm run dev   # page reads the local file
```

Only one `next dev` can run per project; stop the other one first. For UI work without a real run,
fulfil `/api/sold-listings` with a fixture file from Playwright (`page.route`) instead.

**Testing against the live data:** copy the branch (`git archive origin/sold-tracker-data | tar -x -C
<dir>`), then run `npx tsx scripts/track-sold-listings.ts --minutes 25 --fetch-pace-ms 9000 --dir
<dir>` with no `--publish-cmd`, so nothing is pushed. A run only re-checks listings not checked
in the last 5.5 hours, so right after a GitHub run few are due - to test the check itself, call
`TradeApiClient.fetchListings` on known ids directly. Probe scripts use this machine's IP, with
its own rate limits: go through `TradeApiClient` (it queues and backs off); raw `fetch` loops can
hit a 429 that locks the IP out for up to 5 minutes. Output piped through `tail` only shows at the
end - write to a log file to watch progress.

## Change what it stores

The workflows only run the script from master, so a change to `lib/sold-tracker.ts` or the script
goes live on merge - no workflow edit (check `git diff master <branch> -- .github/workflows/`).
Keep the stored shape backward compatible, since `state/` on `sold-tracker-data` carries over:

- New fields optional (`detail?`). `recordListing` rebuilds `item` on every check, so listed
  listings pick a new item field up at their next check; ended ones keep what they had.
- Dropped fields (e.g. `missingSince`) can stay in old JSON - nothing reads them.
- Don't rename or re-mean a `status` value without migrating `state/` by hand.
- `lib/trade-api.ts` types are what we read of GGG's fetch response; the response already carries
  mods with roll ranges, properties, item text etc., so reading more of it needs no new request.

## When something looks wrong

- **"publish failed" in the run log:** the push was refused or timed out. Tracking carries on and the
  next publish (30 min later, or the final step) retries; the branch keeps the previous snapshot.
- **Page says "No tracker data yet":** the `sold-tracker-data` branch or the current league's file is
  missing. Check the workflow's last run; the file is per league, so a league swap starts empty.
- **Run ended early with `TradeApiError: fetch 503` (or 502/504):** the site was briefly down. Since
  2026-09-30 the client retries these (30 s, 1 min, 2 min) and a failed check is skipped and
  retried later, so it shouldn't end a run; if it does, the outage outlasted the retries. The
  final publish step still saves the state, and the next run carries on. Before the fix, one 503
  ended the 22:20 UTC run of 2026-09-29 after 23 minutes.
- **Workflow fails with `403 (blocked before reaching the API)`:** pathofexile.com refused GitHub's
  runner IP. Run the tracker from another machine (it only needs Node and the repo).
- **Warning icon on a search:** it failed (hover for the error), or discovery got more than 200
  new listings between passes (the newest and oldest 100 are fetched) and missed some. The next
  run's sweep takes the missed ones in, so it's only a problem if it shows every run - then narrow
  the search or check the sweep's log line.
- **Page not updated today:** check the day's "Track sold listings" run. GitHub starts it hours
  late, and occasionally skips it; the next run catches up (state carries over).
- **"Tracking N" well below the trade site's count:** it shouldn't be after one run - each run
  starts with a sweep (`sweepIds` in the script) that pages through everything a search matches.
  Before the sweep existed (2026-09-28) the first run took only the newest and oldest 100 of the
  backlog: 205 of 546, and ~290 were never tracked. Compare with the trade site using the same
  rules (instant buyout, listed in the last week; a 2-week filter shows far more). If it's short,
  look for `sweep "...": ... (incomplete)` in the run log: a listing priced in a different currency
  than the link's price filter stops the paging, over 200 listings at one exact price only 200 are
  taken, and a paused search (over 3,000) isn't swept. The run log line
  `sweep "<label>": N of TOTAL found, K new` shows how complete it was.
- **Checking coverage by hand:** page the search by price like `sweepIds` does, diff the ids with
  `state/<League>.json`, and fetch the untracked ones to see their `indexed` time - posted before
  the tracker started means backlog; after means discovery missed them.
- **Listings from a removed or renamed search** (`reconcileSearches`, at each run's start; the log
  says `searches removed: ... N listings still up dropped` / `search renamed`): listed ones only it
  found are deleted from the state (not archived - they weren't results); shared ones lose the label.
  Its sold/unsold stay, and its status stays with `removed` (a dashed "removed" chip) until none of
  them is in the state. A rename = a label gone whose exact link is now under a new label: every
  listing's label is rewritten. Re-adding a removed search clears `removed` and the sweep takes its
  listings back in.
- **Short manual runs:** "How long to run" defaults to 330 minutes. A short run (e.g. 20) publishes
  only at its end and re-checks little, so the page barely moves.
- **"paused" on a search:** it now matches more than 3,000 listings, so it takes nothing new (its
  tracked listings are still checked). Narrow the link; it resumes on its own once under.
- **"Tracking limit reached":** 6,000 listings are being followed, so new ones are skipped until
  some sell or expire. Narrow or remove searches. (TODO.md item 7 plans checking less often past
  the limit instead, favouring recently listed items.)
- **PR check fails with "Couldn't measure":** the trade site refused or failed - it fails closed.
  Re-run it; if it's a 403 from GitHub's runners, see the workflow's comments.
- **No sales at all for days:** check that "gone" is still detected. A sold or pulled listing comes
  back from the fetch with `gone: true`, not as `null`; `fetchListings` (`lib/trade-api.ts`) turns
  it into `null`. Until 2026-09-29 it didn't, and Sold stayed empty. To check by hand: fetch the
  tracked "listed" ids and count `gone: true`; for any tracked listing the search no longer shows
  (at an unchanged price, under a week old), search its seller's account for the item with status
  `any` - absent there but still fetched means gone. Don't test with a made-up id: that's `null`
  whatever the rule is.
- **A "sale" that wasn't:** a listing counts as sold at the first check that finds it gone (the
  owner's call: pulling an item to relist it later is rare, and repricing happens in place). A
  seller pulling an item for good looks the same. A sale that comes back - a search shows its id
  again (while it's in the state, 30 days), or the by-id re-check (`listingsDueForCheck`: every
  `RECHECK_SOLD_MINUTES` = 660, for `SOLD_RECHECK_DAYS` = 1, so ~2 per sale) finds it live - goes
  through `recordListing`, which compares `seller` (a cyrb53 hash of the account name, refreshed at
  every live fetch; names aren't stored):
  - same seller, or no seller on file (sales recorded before 2026-10-02): **reopened** - listed
    again, `reappeared`, `relists[]` gets {goneAt, backAt}, archived as a "listed" line;
  - different seller: **resold** - the sale is moved to key/id `<item id>~<sold ms>` (`itemId`,
    `resoldAs`), archived again under that id, and the item is tracked afresh with `resaleOf`.
  A re-check that finds it still gone only bumps `lastChecked` (`recordMissing` returns nothing).
  Each run ends with `sales that came back this run: N pulled and relisted, M resold`. A pull and
  relist between two checks is never seen as gone. `touchedAt` lists `indexed` changes at an
  unchanged price - 2 of 10 live listings had one on 2026-10-02 - a weaker relist sign, not acted on.
- The rules (gone = sold; 7 days = unsold; each listing checked once per 6-hour run; fetches
  paced 25 s apart) and limits are constants in `lib/sold-tracker.ts`; the rate-limit margin (70%)
  is in `lib/trade-api.ts`.
- **Page slow to load:** the page file holds every listing still up, ~1.7 KB each with item details
  - ~10 MB near the 6,000 cap. Next step if needed: load item details per row as they scroll into
  view, rather than in the page file.
- **File sizes:** GitHub rejects files over 100 MB, which would fail every publish. The archive is
  one file per day (`ended/<League>/<YYYY-MM-DD>.jsonl`) to stay far under it; the tracker splits
  any old month file (`YYYY-MM.jsonl`) into day files at start. `dropUnusedDetail` strips fields
  older versions stored (item text, flavour text) from the state as it loads.
- **How long records are kept:** page file and state alike (the page is built from the state;
  `endedToDrop`) - sold 30 days (`SOLD_PAGE_DAYS`), unsold 7 (`UNSOLD_PAGE_DAYS`), listed always.
  Before 2026-10-02 the state dropped every ended listing after 7 days, so sales left the page at 7.
  Archive - forever; day files older than `ARCHIVE_GZIP_DAYS` (30) become `.jsonl.gz` (~10x smaller,
  one line per listing per day). **No backup:** each publish replaces the branch with a single
  commit, and each run restores the branch, then republishes it all, so a run that restored an
  incomplete copy and published would lose the archive for good. Copy `ended/` elsewhere if the
  history matters.
- **Archive too big** (the run log's `archive: N MB` line, `WARNING` past `ARCHIVE_WARN_BYTES` =
  500 MB, also in the run summary): run "Cull sold tracker archive" (`scripts/cull-sold-archive.ts`)
  - by `--search` (records only that label found), `--before` a day, or `--league X --all-league`.
  Dry run unless confirmed; the workflow uploads `ended/` as an artifact first and shares the
  tracker's concurrency group (a cull pushed mid-run would be overwritten by the run's next publish).
  Reading the archive: `.jsonl` and `.jsonl.gz` per day; a listing can appear several times (later
  line wins; a resold sale has its own `~` id).
- **Checks falling behind** (listings not re-checked each run): the tracked count is near what one
  run's fetch budget covers (~6,750), or runs were short/skipped. Lower `MAX_TRACKED_LISTINGS` or
  narrow searches.

## The page

- The searches head the page as filter chips (none picked = All; counts are the current tab's).
- One row per item: `components/poe-item-tooltip.tsx` draws the item like the game's tooltip (see the
  `poe-item-display` skill for its colours, markup and sections); beside it, the listing's facts -
  a price timeline (earlier prices struck through, time at each; `priceSpans` in
  `lib/sold-tracker.ts`), listed / sold or expired / time up / search. Each mod line: text centred,
  tier ("T7", magic/rare only) at the left, roll range at the right on hover/tap only (laid over
  the line so the text never shifts). Rows don't open anything (the owner dropped the detail dialog
  so text can be selected). Both tabs sort by sold/expired time, most recent first, by default (shared sort state; on Unsold a still-listed one sorts by its last check).
- Unsold = listings still up ("Still listed" badge, "Last seen" date) + ones expired after 7 days.
- Badges: Relisted (`reappeared`; hover lists each gone/back), Resold (`resoldAs`, on a sale), Resale
  (`resaleOf`, the new seller's listing). A removed search's chip is dashed with "· removed".
- Price sort is in divines: `priceInDivines` with `chaosRates` (trade currency id -> chaos), which
  `getSoldListings` adds from the price snapshot (`TRADE_CURRENCY_NAMES` maps ids to poe.ninja names;
  an unmapped currency sorts last - add it there).
- Item stats come from the tracker's `SoldListingItem.detail` (every mod with roll ranges and tier,
  properties with "(augmented)" markers, requirements, sockets, influences, relic/foil, item class).
  The in-game item text and flavour text aren't stored whole (the item text was half of each
  listing's size): **Copy item** rebuilds it with `itemGameText` (`lib/item-text.ts`) - GGG's format
  plus the in-game "(implicit)"/"(crafted)"/... markers PoB needs; see the `poe-item-display` skill.
  To re-check the rebuild, fetch a mix of items (rare, magic, unique, relic, fractured, crafted,
  mirrored, synthesised, influenced, corrupted, sockets, a weapon), run each through
  `toListingItem` and diff `itemGameText` against the decoded `extended.text` (drop its flavour
  and "Place into..." sections and the markers). Path of Building can parse it headless: its
  repo's `src/HeadlessWrapper.lua` + LuaJIT, run from the PoB install, with a pure-Lua stand-in for
  `lua-utf8` if its DLL doesn't load; `new("Item", text)`.
  Listings stored before a field existed get it at their next check (ended ones never do).
- **Previewing the UI with no real data:** build a fixture of real items (fetch ids with
  `TradeApiClient.fetchListings`, run them through `recordListing`, set statuses/times by hand) and
  either fulfil `/api/sold-listings` with it from Playwright (`page.route`) or point
  `SOLD_LISTINGS_FILE` at it. The local-only `preview/sold-listings-mock` branch does this with 40
  real Watcher's Eyes - never merge it or push it.
- **Mock preview not showing?** Usually one of:
  - The checkout isn't `preview/sold-listings-mock` (only that branch's `lib/sold-listings.ts`
    returns the fixture). `git checkout preview/sold-listings-mock`; the dev server picks it up.
  - The branch is behind: `git merge master` (or the feature branch) into it to see the latest UI.
  - Cache: its route caches under `"sold-listings-preview"` so real data cached under
    `"sold-listings"` on another branch can't be served in its place. Keep that key distinct.
  - Check: `curl` `/api/sold-listings` (logged in) should return league `"Allflame"`, 187 tracked.
  Make UI changes on a feature branch, then merge that into the preview branch.

Trade API facts (limits, listing fields, repricing keeps the id) are in the `poe-data-sources`
skill.
