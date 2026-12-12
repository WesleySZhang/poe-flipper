/**
 * "chaos" and "exalted" are each game's base currency (PoE1 prices in Chaos Orbs, PoE2 in Exalted
 * Orbs) and read the same `chaos*` fields - those fields hold the base currency, whichever game it
 * is. "divine" reads the `divine*` fields in both games.
 */
export type PriceUnit = "chaos" | "exalted" | "divine";

/** Fewer rows than this worth a Divine, and Divine mode starts with no minimum cost. */
const MIN_ROWS_OVER_ONE_DIVINE = 10;

/**
 * The cost filter Divine mode starts with: at least 1 Divine, to hide items too cheap to matter at
 * that scale. Not early in a league, when almost nothing is worth a Divine yet (Conquerors of
 * Wraeclast's day 1) and the table would come up empty. `values` = the Divine prices of the rows the
 * other filters let through.
 */
export function defaultDivineRange(values: Array<number | undefined>): { min?: number } {
  return values.filter((v) => v !== undefined && v >= 1).length >= MIN_ROWS_OVER_ONE_DIVINE ? { min: 1 } : {};
}

/** The base-currency unit for a game: what its "chaos" fields hold. */
export function baseUnit(game: "poe1" | "poe2"): PriceUnit {
  return game === "poe2" ? "exalted" : "chaos";
}

/**
 * Bulk-flippable currency (Orb of Alteration, Armourer's Scrap, ...) can trade well under 0.01c -
 * a flat decimal count would round most of those straight to "0.0c", hiding the exact price that
 * bulk-flip math actually depends on. Scale precision to the value instead; wholeDecimals is how
 * many places to use once the value is >= 1 (differs between chaos and divine below).
 */
function decimalsFor(value: number, wholeDecimals: number): number {
  // Magnitude, not the raw signed value - a large negative price/profit (e.g. -167000, a real
  // loss on House of Mirrors) is "< 0.01" for any negative number, which used to force it into
  // the small-value 4-decimal branch and print "-167000.0000c" instead of "-167000.0c".
  const magnitude = Math.abs(value);
  if (magnitude === 0) return wholeDecimals;
  if (magnitude < 0.01) return 4;
  if (magnitude < 1) return 3;
  return wholeDecimals;
}

/**
 * Formats a price for table display in the selected unit. Chaos values on their own can be
 * misleading for expensive items - since they're really priced in Divine Orbs by traders, a chaos
 * price swings with the Divine Orb exchange rate (which inflates a lot over a league) as much as
 * with the item's own actual value. Divine amounts are usually much smaller than chaos ones, so
 * they get more decimal places to stay legible for cheaper items.
 */
export function formatPriceValue(chaosValue: number, divineValue: number | undefined, unit: PriceUnit): string {
  if (unit !== "divine") return `${chaosValue.toFixed(decimalsFor(chaosValue, 1))}${unit === "exalted" ? "ex" : "c"}`;
  if (divineValue === undefined) return "—";
  return `${divineValue.toFixed(decimalsFor(divineValue, 2))}d`;
}

export function priceUnitLabel(unit: PriceUnit): string {
  return unit === "divine" ? "div" : unit === "exalted" ? "ex" : "c";
}

/**
 * The growth ratio for the selected unit. The divine one measures real value change (chaos
 * debasement divided out) and is undefined when too few leagues had a Divine Orb rate to average.
 */
export function activeRatio(chaosRatio: number, divineRatio: number | undefined, unit: PriceUnit): number | undefined {
  return unit === "divine" ? divineRatio : chaosRatio;
}

/** The price for the selected unit - same undefined-for-divine caveat as activeRatio. Used for sorting a price column by whichever unit is currently displayed. */
export function activePrice(chaosValue: number, divineValue: number | undefined, unit: PriceUnit): number | undefined {
  return unit === "divine" ? divineValue : chaosValue;
}

export function formatRatio(chaosRatio: number, divineRatio: number | undefined, unit: PriceUnit): string {
  const ratio = activeRatio(chaosRatio, divineRatio, unit);
  return ratio === undefined ? "—" : `${ratio.toFixed(2)}x`;
}

export function formatPercentChange(
  chaosRatio: number,
  divineRatio: number | undefined,
  unit: PriceUnit
): string {
  const ratio = activeRatio(chaosRatio, divineRatio, unit);
  return ratio === undefined ? "—" : `${Math.round((ratio - 1) * 100)}%`;
}
