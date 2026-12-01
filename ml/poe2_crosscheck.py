"""PoE2 phase 1: checks poe2scout's daily prices against GGG's own Currency Exchange history.

For a few days of a league, reads GGG's hourly exchange file at four hours of the day, prices each
item from its busiest pair (against Exalted, Chaos or Divine; see the loop), and compares the
median of those with poe2scout's daily average for the same item and day.

  python ml/poe2_crosscheck.py "Fate of the Vaal" 3 30 90
"""

import json
import os
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
POE2_DIR = Path(os.environ.get("POE2_DATA_DIR", ROOT.parent / "poe-pricing" / "data" / "poe2"))
EXCHANGE = "https://web.poecdn.com/api/currency-exchange/poe2"
UA = {"User-Agent": "poe-flipper history check (github.com/WesleySZhang/poe-flipper)"}
BASE_IDS = {"exalted": "Metadata/Items/Currency/CurrencyAddModToRare"}
CHAOS_ID = "Metadata/Items/Currency/CurrencyRerollRare"
DIVINE_ID = "Metadata/Items/Currency/CurrencyModValues"
HOURS = [3, 9, 15, 21]
FIELDS = ["Average", "Open", "Close", "Low", "High"]


def hour_file(ts):
    req = urllib.request.Request(f"{EXCHANGE}/{ts}", headers=UA)
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def main():
    league, days = sys.argv[1], [int(d) for d in sys.argv[2:]]
    info = next(i for i in json.loads((POE2_DIR / "leagues.json").read_text()) if i["name"] == league)
    base_id = BASE_IDS[info["baseCurrency"]]
    scout = pd.read_csv(POE2_DIR / league / f"{league}.daily.csv", sep=";")
    scout = scout[scout["MetadataId"].notna() & (scout["MetadataId"] != "")]
    launch = pd.Timestamp(info["launch"][:10], tz="UTC")
    rows = []
    for day in days:
        date = launch + pd.Timedelta(days=day)
        prices = {}
        for h in HOURS:
            ts = int((date + pd.Timedelta(hours=h)).timestamp())
            markets = [m for m in hour_file(ts)["markets"] if m["league"] == league]
            # Each of lowest_ratio / highest_ratio is one self-contained quote, as lib/faustus.ts's
            # rateFromPair: the price is the mean of the two quotes' own ratios. An item is priced
            # from its busiest pair against Exalted, Chaos or Divine, converted to the base currency
            # at that hour's rate. (volume_traded alone gave prices 20x off late in the league.)
            def quote(m, item, cur):
                lo, hi = m["lowest_ratio"], m["highest_ratio"]
                if not (lo.get(item) and hi.get(item) and lo.get(cur) and hi.get(cur)):
                    return None
                return (lo[cur] / lo[item] + hi[cur] / hi[item]) / 2
            to_base = {base_id: 1.0}
            for cur in (CHAOS_ID, DIVINE_ID):
                m = next((m for m in markets if set(m["market_pair"]) == {cur, base_id}), None)
                if m:
                    to_base[cur] = quote(m, cur, base_id)
            best = {}
            for m in markets:
                for item in m["market_pair"]:
                    cur = next(x for x in m["market_pair"] if x != item)
                    if cur not in to_base or to_base[cur] is None or item in (base_id,):
                        continue
                    v = m["volume_traded"].get(item, 0)
                    q = quote(m, item, cur)
                    if v > 0 and q and (item not in best or v > best[item][0]):
                        best[item] = (v, q * to_base[cur])
            for item, (_, price) in best.items():
                prices.setdefault(item, []).append(price)
            time.sleep(0.5)
        day_scout = scout[scout["Date"] == date.strftime("%Y-%m-%d")].set_index("MetadataId")
        for item, ps in prices.items():
            if item in day_scout.index:
                s = day_scout.loc[item]
                s = s.iloc[0] if isinstance(s, pd.DataFrame) else s
                rows.append(dict(day=day, item=s["Name"], ggg=float(np.median(ps)), scout=s["Average"],
                                 volume=s["Volume"], **{f: s[f] for f in FIELDS}))
    r = pd.DataFrame(rows)
    r["ratio"] = r["scout"] / r["ggg"]
    r["abs_log"] = np.abs(np.log(r["ratio"]))
    print(f"{league}: {len(r)} item-days matched")
    print(r.groupby("day").agg(items=("item", "size"), median_ratio=("ratio", "median"),
                               median_abs_pct=("abs_log", lambda x: (np.exp(np.median(x)) - 1) * 100),
                               within_20pct=("abs_log", lambda x: (x < np.log(1.2)).mean())).round(3).to_string())
    print("\nMedian |gap| % by poe2scout field, all items / items with 500+ trades that day:")
    for f in FIELDS:
        g = np.abs(np.log(r[f] / r["ggg"]))
        for label, mask in (("days < 60", r["day"] < 60), ("days >= 60", r["day"] >= 60)):
            liquid = g[mask & (r["volume"] >= 500)]
            print(f"  {f:8} {label:10} {(np.exp(g[mask].median()) - 1) * 100:6.1f}%  "
                  f"{(np.exp(liquid.median()) - 1) * 100:6.1f}% ({len(liquid)} items)")
    print("\nLargest gaps:")
    print(r.sort_values("abs_log", ascending=False).head(8)[["day", "item", "ggg", "scout", "volume"]].to_string())


if __name__ == "__main__":
    main()
