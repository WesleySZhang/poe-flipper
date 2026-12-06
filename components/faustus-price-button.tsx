"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPriceValue, type PriceUnit } from "@/lib/price-unit";
import { otherCurrencyTitle } from "@/lib/exchange-route";
import type { Game } from "@/lib/games";

interface FaustusPriceResponse {
  chaosValue: number;
  divineValue?: number;
  /** divineValue is the item's own Divine market quote (that market traded more) - see lib/faustus.ts. */
  divineQuoted?: boolean;
  /** PoE 2 only: units traded in the hour read, how many hours ago it closed, and each market's price (Exalted). */
  unitsTraded?: number;
  hoursAgo?: number;
  markets?: Array<{ currency: "exalted" | "divine" | "chaos"; price: number; units: number }>;
}

type State = { status: "idle" } | { status: "loading" } | { status: "error" } | { status: "loaded"; price: FaustusPriceResponse };

/**
 * On-demand cross-check against GGG's own Currency Exchange (Faustus) trade data - only rendered
 * for the small, evergreen currency subset it actually covers (see lib/faustus.ts), so a click here
 * should basically always succeed; the error state exists for the rare case the exchange had no
 * recent trades for this specific currency.
 *
 * priceUnit "market" shows the price in the currency the item mainly trades in on the exchange
 * (divines when its Divine market traded more, else chaos), like the Currency Exchange Flip table;
 * otherwise it follows the page's Chaos/Divine toggle.
 */
export function FaustusPriceButton({
  name,
  priceUnit,
  game = "poe1",
  baseDivisor = 1,
}: {
  name: string;
  priceUnit: PriceUnit | "market";
  /** PoE 2 asks lib/poe2-exchange.ts, priced in Exalted. */
  game?: Game;
  /** Divides the base-currency price - PoE 2's Chaos view (lib/use-poe2-chaos-rate.ts). */
  baseDivisor?: number;
}) {
  const [state, setState] = useState<State>({ status: "idle" });

  async function handleClick(e: React.MouseEvent) {
    // This can sit inside a row that's itself click-to-expand (see ItemHistoryRow) - stop the click
    // from also toggling that row.
    e.stopPropagation();
    setState({ status: "loading" });
    try {
      const res = await fetch(`/api/faustus-price?name=${encodeURIComponent(name)}${game === "poe2" ? "&game=poe2" : ""}`);
      if (!res.ok) {
        setState({ status: "error" });
        return;
      }
      setState({ status: "loaded", price: await res.json() });
    } catch {
      setState({ status: "error" });
    }
  }

  if (state.status === "loaded") {
    const { divineValue, divineQuoted, unitsTraded, hoursAgo, markets } = state.price;
    const chaosValue = state.price.chaosValue / baseDivisor;
    const base: PriceUnit = game === "poe2" ? "exalted" : "chaos";
    const unit: PriceUnit = priceUnit === "market" ? (divineQuoted ? "divine" : base) : priceUnit;
    // PoE 2: what traded in the hour, and each market's own price - they can differ a lot on a thin item.
    const perDivine = divineValue ? state.price.chaosValue / divineValue : undefined;
    const byMarket = markets
      ?.map((m) => `${m.currency[0].toUpperCase()}${m.currency.slice(1)} market ${formatPriceValue(m.price / baseDivisor, perDivine ? m.price / perDivine : undefined, unit)} (${m.units.toLocaleString()})`)
      .join(", ");
    const traded =
      unitsTraded !== undefined ? `: ${unitsTraded.toLocaleString()} traded in the hour ${hoursAgo ?? 2}h ago${byMarket ? `. ${byMarket}` : ""}` : "";
    const other = priceUnit === "market" ? otherCurrencyTitle(chaosValue, divineValue, unit) : undefined;
    return (
      <span className="text-sm tabular-nums" title={`From GGG's Currency Exchange, not poe.ninja${traded}${other ? ` (${other})` : ""}`}>
        {formatPriceValue(chaosValue, divineValue, unit)}
      </span>
    );
  }

  return (
    <Button
      variant="outline"
      size="xs"
      disabled={state.status === "loading"}
      onClick={handleClick}
      title="Fetch this currency's price from GGG's Currency Exchange instead of poe.ninja"
    >
      {state.status === "loading" && <Loader2 className="animate-spin" />}
      {state.status === "error" ? "Unavailable" : "Exchange Price"}
    </Button>
  );
}
