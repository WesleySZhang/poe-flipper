"""PoE2 phase 1: does "same league day in past leagues" predict PoE2 prices as well as PoE1's?

Scores the baseline predictor (the mean log growth of the same item, from the same league day,
across the other leagues) leaving each league out in turn, for PoE2 (poe2scout daily history from
scripts/download-poe2-history.ts) and, with the same code and metrics, for PoE1 (db/history.duckdb),
so the two are comparable. PoE1 is also scored with only 3 other leagues, to match PoE2's pool.

Metrics as in ml/README.md: per-scenario Spearman (one scenario = league x start day x horizon),
top-10% hit rate (share of the top predicted decile that actually rose), calibration slope
(actual on predicted log ratio), and median absolute error vs predicting no change.

  python ml/poe2_backtest.py                 # writes ml/cache/poe2/backtest.csv and prints a summary
"""

import json
import os
import sys
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd
from scipy.stats import spearmanr

ROOT = Path(__file__).resolve().parent.parent
POE2_DIR = Path(os.environ.get("POE2_DATA_DIR", ROOT.parent / "poe-pricing" / "data" / "poe2"))
OUT = ROOT / "ml" / "cache" / "poe2"
DAYS = [0, 3, 7, 14, 21, 30, 40, 50, 60, 75, 90, 100]
HORIZONS = [1, 3, 7, 14, 30]
TOLERANCE = 3  # days either side, as lib/growth-ratios.ts
MIN_LEAGUES = 2
MIN_DIVINES = 0.01  # start price floor, in Divine Orbs, for both games
MIN_VOLUME = 3  # PoE2 only: a day needs this many trades to count (poe2scout's Volume)
SCENARIO_MIN_ITEMS = 20


def load_poe2(smooth=False):
    leagues = json.loads((POE2_DIR / "leagues.json").read_text())
    frames = []
    for info in leagues:
        csv = POE2_DIR / info["name"] / f"{info['name']}.daily.csv"
        if not csv.exists():
            continue
        d = pd.read_csv(csv, sep=";", dtype={"Name": str, "BaseType": str})
        launch = pd.Timestamp(info["launch"][:10])
        d["day"] = (pd.to_datetime(d["Date"]) - launch).dt.days
        frames.append(d)
    d = pd.concat(frames)
    d = d[d["Volume"] >= MIN_VOLUME]
    divine = d[(d["Kind"] == "currency") & (d["Name"] == "Divine Orb")][["League", "day", "Average"]]
    divine = divine.rename(columns={"Average": "per_divine"})
    d = d.merge(divine, on=["League", "day"], how="left")
    d["key"] = d["Kind"] + ":" + d["Name"] + ":" + d["BaseType"].fillna("")
    if smooth:
        # poe2scout's late-league daily average is noisy for thin items (see poe2_crosscheck.py):
        # a centred 3-day median per item, in both units.
        d = d.sort_values(["League", "key", "day"])
        d["Average"] = d.groupby(["League", "key"])["Average"].transform(
            lambda x: x.rolling(3, center=True, min_periods=1).median())
        d["per_divine"] = d.groupby(["League", "key"])["per_divine"].transform(
            lambda x: x.rolling(3, center=True, min_periods=1).median())
    out = pd.DataFrame(
        {
            "league": d["League"],
            "key": d["key"],
            "kind": d["Kind"],
            "day": d["day"],
            "base": d["Average"],
            "divine": d["Average"] / d["per_divine"],
        }
    )
    order = [i["name"] for i in leagues]
    return out[out["key"] != "currency:Divine Orb:Divine Orb"], order, leagues


def load_poe1():
    con = duckdb.connect(str(ROOT / "db" / "history.duckdb"), read_only=True)
    rate = con.execute("select league, day_offset as day, chaos_per_divine from divine_rate_dayed").df()
    items = con.execute(
        "select league, 'unique:' || name || ':' || coalesce(variant, '') as key, 'unique' as kind,"
        " day_offset as day, value from item_history_dayed where type like 'Unique%'"
    ).df()
    cur = con.execute(
        "select league, 'currency:' || name as key, 'currency' as kind, day_offset as day, value"
        " from currency_history_dayed where name != 'Divine Orb'"
    ).df()
    d = pd.concat([items, cur]).merge(rate, on=["league", "day"], how="left")
    d["base"] = d["value"]
    d["divine"] = d["value"] / d["chaos_per_divine"]
    order = ["Settlers", "Mercenaries", "Keepers", "Phrecia 2.0", "Mirage", "Allflame"]
    return d[["league", "key", "kind", "day", "base", "divine"]], order


def nearest(series_by_key, key, day):
    """Price nearest `day` within TOLERANCE, or None. series_by_key[key] = (days, prices) sorted."""
    s = series_by_key.get(key)
    if s is None:
        return None
    days, prices = s
    i = np.searchsorted(days, day)
    best = None
    for j in (i - 1, i):
        if 0 <= j < len(days) and abs(days[j] - day) <= TOLERANCE:
            if best is None or abs(days[j] - day) < abs(days[best] - day):
                best = j
    return None if best is None else prices[best]


def index(df, unit):
    out = {}
    for (league, key), g in df.dropna(subset=[unit]).groupby(["league", "key"]):
        g = g.sort_values("day")
        out.setdefault(league, {})[key] = (g["day"].to_numpy(), g[unit].to_numpy())
    return out


def score(df, game, pool_of, unit, label):
    idx = index(df, unit)
    div = index(df, "divine")
    rows = []
    for target, pool in pool_of.items():
        if target not in idx:
            continue
        exact = {k: dict(zip(*v)) for k, v in idx[target].items()}
        for d in DAYS:
            for h in HORIZONS:
                ys, ps, kinds = [], [], []
                for key, by_day in exact.items():
                    if d not in by_day or d + h not in by_day:
                        continue
                    sd = nearest(div.get(target, {}), key, d)
                    if sd is None or sd < MIN_DIVINES:
                        continue
                    ratios = []
                    for other in pool:
                        a = nearest(idx.get(other, {}), key, d)
                        b = nearest(idx.get(other, {}), key, d + h)
                        if a and b and a > 0 and b > 0:
                            ratios.append(np.log(b / a))
                    if len(ratios) < MIN_LEAGUES:
                        continue
                    ys.append(np.log(by_day[d + h] / by_day[d]))
                    ps.append(np.mean(ratios))
                    kinds.append(key.split(":")[0])
                n = len(ys)
                if n < SCENARIO_MIN_ITEMS:
                    rows.append(dict(game=game, setup=label, unit=unit, league=target, day=d, horizon=h, n=n))
                    continue
                y, p = np.array(ys), np.array(ps)
                top = np.argsort(-p)[: max(1, n // 10)]
                slope = np.polyfit(p, y, 1)[0] if np.std(p) > 0 else np.nan
                rows.append(
                    dict(
                        game=game, setup=label, unit=unit, league=target, day=d, horizon=h, n=n,
                        rho=spearmanr(p, y).statistic, hit=float((y[top] > 0).mean()), slope=slope,
                        err=float(np.median(np.abs(y - p))), err_nochange=float(np.median(np.abs(y))),
                        uniques=sum(k == "unique" for k in kinds),
                    )
                )
        print(f"  {game} {label} {unit} {target} done", file=sys.stderr)
    return rows


def summary(r):
    s = r.dropna(subset=["rho"])
    g = s.groupby(["game", "setup", "unit"])
    out = pd.DataFrame(
        {
            "scenarios": g.size(),
            "items/scen": g["n"].median(),
            "spearman": g["rho"].mean(),
            "early(0-25)": s[s.day <= 25].groupby(["game", "setup", "unit"])["rho"].mean(),
            "late(30+)": s[s.day >= 30].groupby(["game", "setup", "unit"])["rho"].mean(),
            "top10 hit": g["hit"].mean(),
            "slope": g["slope"].median(),
            "err": g["err"].median(),
            "err no-change": g["err_nochange"].median(),
        }
    )
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    poe2, order2, _ = load_poe2()
    poe2s, _, _ = load_poe2(smooth=True)
    # Leave one out, as for PoE1: every other league is in the pool, still-running ones included
    # (they only contribute the days they have).
    pools2 = {t: [l for l in order2 if l != t] for t in order2}
    poe1, order1 = load_poe1()
    pools1_all = {t: [l for l in order1 if l != t] for t in order1}
    # Same pool size as PoE2: the 3 other leagues nearest in time.
    pools1_3 = {
        t: sorted([l for l in order1 if l != t], key=lambda l: abs(order1.index(l) - order1.index(t)))[:3]
        for t in order1
    }
    rows = []
    for unit in ["base", "divine"]:
        rows += score(poe2, "poe2", pools2, unit, f"{len(order2) - 1} others")
        rows += score(poe2s, "poe2", pools2, unit, f"{len(order2) - 1} others, 3-day median")
        rows += score(poe1, "poe1", pools1_all, unit, "5 others")
        rows += score(poe1, "poe1", pools1_3, unit, "3 others")
    r = pd.DataFrame(rows)
    r.to_csv(OUT / "backtest.csv", index=False)
    pd.set_option("display.width", 200)
    print(summary(r).round(3).to_string())
    print("\nPer league (divine unit):")
    s = r[(r.unit == "divine")].dropna(subset=["rho"])
    print(s.groupby(["game", "setup", "league"]).agg(scen=("rho", "size"), items=("n", "median"),
          spearman=("rho", "mean"), hit=("hit", "mean"), slope=("slope", "median")).round(3).to_string())


if __name__ == "__main__":
    main()
