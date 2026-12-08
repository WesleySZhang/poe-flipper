# Sold tracker searches: Path of Exile 1

The PoE 1 trade site searches the sold listing tracker follows (`scripts/track-sold-listings.ts`). Each
list item under **Searches** is one search: `[label](link)`, or a bare link.

To add one, set up the search on the trade site, copy the address from the browser, and add it as
a list item. Any filter works - item name, base type, mods, a price range. The tracker applies its
own rules on top, whatever the link says:

- instant buyout only;
- listed in the last week (a shorter age filter in the link wins);
- the current league, whatever league the link was made in.

**Limits** (`lib/sold-tracker.ts`) - what the trade site's rate limit covers with every listing
checked each 6 hours:

- at most **3,000 listings per search**;
- at most **6,000 listings** across all searches;
- at most **20 searches**.

These are totals across PoE 1 and PoE 2 ([searches-poe2.md](searches-poe2.md)): both games use the
same trade site rate limit.

A PR that changes this file runs the "Check sold tracker searches" check: it counts each search's
listings on the trade site today and fails if they're over the limits (`npm run sold:check` does the
same locally). A price range is the usual way to bring a search down. While running, the tracker
also pauses a search that has grown past 3,000, and stops taking new listings at 6,000 - both show on
the Sold Listings page.

Or skip editing this file: Actions -> "Add or remove a sold tracker search" takes a link (or a
label to remove) and opens the PR for you.

Once merged, a change is picked up when the next tracker run starts and shows on the page at its
first publish (~30 minutes in). No app deploy is needed.

## Searches

- [Watcher's Eye](https://www.pathofexile.com/trade/search/Allflame/H4sIAAAAAAAAClWOOw7CMBBEr4KmoXGRtO45AwWKkIkXsSLZWPYGiCzfHTkNZqo3-5FeRlKna4LNWILyIrBINK7R3SZCMRA3EyzOTscHxWM6nDaC2d8S7CVDt1APnHgY3HlSinUxlKGpGRqdp2szaDBEHqnCzALbd535yXh-sewmLJ4-5P9U-zfRE6XmC0mpIPDLAAAA)
- [Pearl of Tsoatha](https://www.pathofexile.com/trade/search/Allflame/H4sIAAAAAAAAE1WOvQrDMAyEXyVozpAOXfIUpXQroai20oo6trGV_hDy7pULBUeT9N1xugWyoMwZ-gVCFA4eeshk5oRXR7C24HEiZQfC5JowNqccUO4ILcgn_pTEeUJh0xzZ35SXRA08L38Heqt4ZCeUijCsQ3WqLaGlSwWqlb2lN9lNv92L6FG6xcSGNpLlJ3vSbxPrue-6tcwXHdjsheYAAAA)
