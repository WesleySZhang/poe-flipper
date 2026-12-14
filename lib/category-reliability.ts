import type { Game } from "./games";
import { CURRENCY_OVERVIEW_TYPES, ITEM_OVERVIEW_TYPES } from "./poe-ninja";

// The full known category taxonomy (poe.ninja's currency + item type buckets), independent of
// whatever happens to be in a given fetch's results - a fresh/early league can have zero live
// listings for whole categories (e.g. niche crafting currencies before the market fills in), and
// deriving the filter's category list from the fetched rows alone would make the filter itself
// shrink along with it. Keeping it static means every category is always a visible, toggleable
// option even when it currently has nothing to show.
export const ALL_CATEGORIES: string[] = Array.from(new Set<string>([...CURRENCY_OVERVIEW_TYPES, ...ITEM_OVERVIEW_TYPES])).sort();

// poe.ninja's category identifiers are PascalCase with no spaces (e.g. "SkillGem") - insert a
// space at each lowercase-to-uppercase boundary for display purposes only; the raw identifier is
// still what's used as the filter key everywhere else.
export function humanizeCategoryName(category: string): string {
  return category.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

// Historical price data quality varies a lot by category - evergreen, heavily-traded currency
// buckets (fossils, essences, scarabs, delirium orbs, ...) tend to have dense, clean daily price
// history, while niche/derivative categories (unique variants, skill gems, base types, ...) have
// sparser, noisier data that produces less trustworthy growth ratios. This is a fixed, hand-curated
// list (not derived from the data itself), used only to group/order the category filter's UI into
// tiers - everything not listed here (or in UNIQUE_CATEGORIES_ORDERED) falls into the "Etc." group
// (see category-filter.tsx). Order matters here - it's the display order in the UI's top
// "Categories" group, same as UNIQUE_CATEGORIES_ORDERED below for the "Meta items" group.
export const RELIABLE_CATEGORIES_ORDERED: string[] = [
  "Currency",
  "DivinationCard",
  "Essence",
  "Fossil",
  "Fragment",
  "Beast",
  "DeliriumOrb",
  "Invitation",
  "Oil",
  "Omen",
  "Tattoo",
  "AllflameEmber",
  "Memory",
  "Resonator",
  "Wombgift",
  "Vial",
  "IncursionTemple",
  // Path of Exile 2 (poe.ninja's PoE2 exchange categories - see lib/poe2-ninja.ts). "Currency" is
  // shared with PoE1 above. Each page passes only its own game's categories, so these never show
  // in a PoE1 filter.
  "Fragments",
  "Essences",
  "Runes",
  "SoulCores",
  "Idols",
  "Ritual",
  "Expedition",
  "Delirium",
  "Breach",
  "Abyss",
  "Verisium",
  "Forgemarks",
  "PrecursorTablets",
];

const RELIABLE_CATEGORIES: ReadonlySet<string> = new Set(RELIABLE_CATEGORIES_ORDERED);

export function isReliableCategory(category: string): boolean {
  return RELIABLE_CATEGORIES.has(category);
}

// Unique items and skill gems price around build/meta popularity rather than pure supply/demand
// fundamentals, and scarabs price around which league mechanics/strategies are popular that league
// - all three shift with the league's meta in a way the historical growth ratio can't see coming.
// Grouped together as their own tier between "reliable" and "etc." - shown in the UI as the "Meta
// items" group - so the UI can call that caveat out specifically instead of implying either "trust
// this" or "sparse data". Order matters here - it's the display order in the UI.
export const UNIQUE_CATEGORIES_ORDERED: string[] = [
  "Scarab",
  "UniqueJewel",
  "ClusterJewel",
  "ForbiddenJewel", // Forbidden Flame/Flesh: priced by which ascendancy notables are in the meta
  "ShrineBelt",
  "UniqueFlask",
  "UniqueAccessory",
  "UniqueArmour",
  "UniqueTincture",
  "UniqueWeapon",
  "SkillGem",
  "BaseType",
  // Path of Exile 2
  "UniqueWeapons",
  "UniqueArmours",
  "UniqueAccessories",
  "UniqueJewels",
  "UniqueFlasks",
  "UniqueCharms",
  "UniqueSanctumRelics",
  "UniqueTablets",
  "UncutGems",
  "LineageSupportGems",
];

const UNIQUE_CATEGORIES: ReadonlySet<string> = new Set(UNIQUE_CATEGORIES_ORDERED);

export function isUniqueCategory(category: string): boolean {
  return UNIQUE_CATEGORIES.has(category);
}

/**
 * Whether a game's category filter splits categories into tiers ("Categories", "Meta items",
 * "Etc.") with only the first enabled by default. PoE1: yes. PoE2: no (owner's call, 2026-12-01) -
 * PoE2 has a "Categories" group and a "Meta items" group (POE2_META_CATEGORIES), all enabled.
 */
export const GROUP_CATEGORIES_BY_TIER: Record<Game, boolean> = { poe1: true, poe2: false };

/** PoE2's "Meta items" group (owner's call, 2026-12-07): unique gear, priced by what builds use. */
export const POE2_META_CATEGORIES: string[] = ["UniqueWeapons", "UniqueArmours", "UniqueAccessories"];

// With tiers, only the reliable-categories tier is enabled by default. Meta items and "Etc." both
// start disabled - Meta items because every category in it shifts with the league's meta in a way
// the historical growth ratio can't see coming (see UNIQUE_CATEGORIES_ORDERED above), so it's
// opt-in rather than something a first-time view leads with; "Etc." because it's the least-curated,
// catch-all group. Without tiers (GROUP_CATEGORIES_BY_TIER), everything starts enabled.
export function isDefaultEnabledCategory(category: string, game: Game = "poe1"): boolean {
  return GROUP_CATEGORIES_BY_TIER[game] ? isReliableCategory(category) : true;
}
