"use client";

import { useEffect, useState } from "react";

/**
 * Exalted Orbs per Chaos Orb in PoE 2, from the same poe.ninja snapshot as every other current price
 * (Chaos Orb's own item detail). Powers PoE 2's Chaos view: PoE 2's data is all in Exalted (and
 * Divine), so Chaos is Exalted / this rate - today's rate, also for history and forecasts, so a
 * Chaos % change equals the Exalted one. Fetched once per page load and shared.
 */
let ratePromise: Promise<number | undefined> | undefined;

function fetchRate(): Promise<number | undefined> {
  ratePromise ??= fetch("/api/item-detail?category=currency&name=Chaos%20Orb&game=poe2")
    .then((res) => (res.ok ? res.json() : undefined))
    .then((detail: { currentChaosValue?: number } | undefined) =>
      detail?.currentChaosValue && detail.currentChaosValue > 0 ? detail.currentChaosValue : undefined
    )
    .catch(() => {
      ratePromise = undefined;
      return undefined;
    });
  return ratePromise;
}

/** Undefined until fetched, and for PoE 1 (whose base currency is already Chaos). */
export function usePoe2ChaosRate(game: "poe1" | "poe2"): number | undefined {
  const [rate, setRate] = useState<number | undefined>();
  useEffect(() => {
    if (game !== "poe2") return;
    let live = true;
    fetchRate().then((r) => live && setRate(r));
    return () => {
      live = false;
    };
  }, [game]);
  return game === "poe2" ? rate : undefined;
}

/** A row's base-currency (`chaos*`) fields divided by `divisor` - PoE 2's Chaos view. */
export function inChaos<T>(row: T, divisor: number, fields: ReadonlyArray<keyof T>): T {
  const out = { ...row };
  for (const f of fields) {
    const v = row[f];
    if (typeof v === "number") (out as Record<keyof T, unknown>)[f] = v / divisor;
  }
  return out;
}
