/** PoE 2 Currency Exchange: the currencies an item trades against, and picking a flip's route among them. */

export type Poe2ExchangeCurrency = "exalted" | "divine" | "chaos";
export const POE2_EXCHANGE_CURRENCIES: readonly Poe2ExchangeCurrency[] = ["exalted", "divine", "chaos"];

/**
 * The best flip among `markets` (one per currency, each with its hourly average in Exalted): buy on
 * the cheapest market whose currency is in `buyWith`, sell on the dearest in `sellFor`. Undefined
 * when either set leaves no market, or no allowed pair makes a profit.
 */
export function bestPoe2Route<M extends { currency: Poe2ExchangeCurrency; exalted: number }>(
  markets: readonly M[],
  buyWith?: ReadonlySet<Poe2ExchangeCurrency>,
  sellFor?: ReadonlySet<Poe2ExchangeCurrency>
): { buy: M; sell: M } | undefined {
  let buy: M | undefined;
  let sell: M | undefined;
  for (const m of markets) {
    if ((!buyWith || buyWith.has(m.currency)) && (!buy || m.exalted < buy.exalted)) buy = m;
    if ((!sellFor || sellFor.has(m.currency)) && (!sell || m.exalted > sell.exalted)) sell = m;
  }
  return buy && sell && sell.exalted > buy.exalted ? { buy, sell } : undefined;
}
