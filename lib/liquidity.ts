/**
 * How much real trade backs a Currency Exchange spread, as distinct from how wide the spread looks.
 * A huge percentage on a barely-traded item is usually just ratio-rounding noise (integer ratios
 * make a cheap stack-priced item's "spread" explode from a single unlucky trade), not a real
 * opportunity - see components/currency-exchange-flip-panel.tsx's header caption.
 */
export type LiquidityTier = "high" | "medium" | "low";

// Thresholds on chaos volume traded in the last closed hour (not stock) - chosen from the live
// spread of values actually observed across a real league's markets (a few dozen up to hundreds of
// thousands), not an arbitrary round number. "High" means real, fillable volume; "low" means the
// spread you're looking at might just be one or two trades' worth of noise.
export const LIQUIDITY_HIGH_MIN = 10000;
export const LIQUIDITY_MEDIUM_MIN = 1000;

// PoE 2 (Exalted traded on the thinner leg's market). From the volume of PoE 2's 819 traded exchange
// markets in one hour (2026-12-05): median 761 ex, p75 3,612, p90 36,922 - so roughly the same
// share of markets lands in each tier as PoE 1's chaos thresholds were picked for.
export const POE2_LIQUIDITY_HIGH_MIN = 30000;
export const POE2_LIQUIDITY_MEDIUM_MIN = 3000;
export function poe2LiquidityTier(volumeExalted: number): LiquidityTier {
  if (volumeExalted >= POE2_LIQUIDITY_HIGH_MIN) return "high";
  if (volumeExalted >= POE2_LIQUIDITY_MEDIUM_MIN) return "medium";
  return "low";
}
export function liquidityTier(volumeChaos: number): LiquidityTier {
  if (volumeChaos >= LIQUIDITY_HIGH_MIN) return "high";
  if (volumeChaos >= LIQUIDITY_MEDIUM_MIN) return "medium";
  return "low";
}

// Seller-count tiering for a unique item on poe.ninja, which exposes no volume figure for it (only
// ItemPrice.sellerCount) - mirrors the shape of the thin-market guard in lib/flip-suggestions.ts
// (MIN_ITEM_SELLER_COUNT_FOR_EXTREME_RATIO). Much lower thresholds than the chaos-volume ones above,
// since seller count and chaos volume aren't the same unit - this only separates "plenty of
// listings to buy from" from "one or two sellers setting the whole price". Used by the Divination
// Card Flips' unique-reward leg and the Dust Value page.
export const UNIQUE_SELLER_COUNT_HIGH_MIN = 20;
export const UNIQUE_SELLER_COUNT_MEDIUM_MIN = 5;

export function sellerCountTier(sellerCount: number | undefined): LiquidityTier {
  if (sellerCount === undefined) return "low";
  if (sellerCount >= UNIQUE_SELLER_COUNT_HIGH_MIN) return "high";
  if (sellerCount >= UNIQUE_SELLER_COUNT_MEDIUM_MIN) return "medium";
  return "low";
}
