# Sold tracker searches: Path of Exile 2

The PoE 2 trade site searches the sold listing tracker follows - the same as
[searches.md](searches.md) (format, rules, PR check), for `pathofexile.com/trade2` links. A PoE 1
link here, or a PoE 2 link there, is an error.

The limits are shared with PoE 1: both games' searches and listings count against the same
**6,000 listings** and **20 searches**, since both use the same trade site rate limit. Each search
can match at most **3,000 listings**.

The tracker searches the current PoE 2 league (`lib/poe2-league.ts`), whatever league the link was
made in. Between leagues (the old one ended, the new one not started) it skips PoE 2.

## Searches

