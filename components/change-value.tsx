import { activeRatio, formatPercentChange, type PriceUnit } from "@/lib/price-unit";

/**
 * A forecast's % change. A gain is marked with the highlighter (--highlight): the one colour the
 * app keeps for "this is the opportunity", so a scan down the Change column lands on the gains.
 */
export function ChangeValue({
  chaosRatio,
  divineRatio,
  unit,
}: {
  chaosRatio: number;
  divineRatio: number | undefined;
  unit: PriceUnit;
}) {
  const text = formatPercentChange(chaosRatio, divineRatio, unit);
  const ratio = activeRatio(chaosRatio, divineRatio, unit);
  if (ratio === undefined || ratio <= 1) return <>{text}</>;
  return <mark className="bg-highlight px-1 font-bold text-highlight-foreground">+{text}</mark>;
}
