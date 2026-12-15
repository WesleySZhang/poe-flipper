/**
 * Links to an item's own page on poe.ninja's economy site, e.g.
 * https://poe.ninja/poe1/economy/allflame/divination-cards/the-nurse. Pure (no server-only), so both
 * the snapshot builder and any component can use it.
 *
 * Two things the URL needs: the site's category slug (a map from the API's type name, taken from
 * poe.ninja's own category config) and the item's `detailsId`. For stash-scraped items poe.ninja returns
 * `detailsId` on each line (it folds in variant + base type, e.g. "mageblood-5-flasks-heavy-belt") and
 * it's stored in the price snapshot; for currency-style types it's simply the slugified name.
 */
import { CURRENCY_OVERVIEW_TYPES } from "./poe-ninja";

// A type with no entry here gets no link. New categories are appended by scripts/check-new-items.ts
// from poe.ninja's own category config.
export const CATEGORY_SLUGS: Record<string, string> = {
  Currency: "currency",
  Fragment: "fragments",
  DivinationCard: "divination-cards",
  Scarab: "scarabs",
  Essence: "essences",
  Fossil: "fossils",
  Oil: "oils",
  DeliriumOrb: "delirium-orbs",
  Omen: "omens",
  Resonator: "resonators",
  Runegraft: "runegrafts",
  Artifact: "artifacts",
  DjinnCoin: "djinn-coins",
  Tattoo: "tattoos",
  AllflameEmber: "allflame-embers",
  UniqueWeapon: "unique-weapons",
  UniqueArmour: "unique-armours",
  UniqueAccessory: "unique-accessories",
  UniqueFlask: "unique-flasks",
  UniqueJewel: "unique-jewels",
  UniqueMap: "unique-maps",
  UniqueRelic: "unique-relics",
  UniqueTincture: "unique-tinctures",
  SkillGem: "skill-gems",
  ImbuedGem: "imbued-gems",
  ClusterJewel: "cluster-jewels",
  Map: "maps",
  BlightedMap: "blighted-maps",
  BlightRavagedMap: "blight-ravaged-maps",
  ValdoMap: "valdo-maps",
  Incubator: "incubators",
  Vial: "vials",
  Invitation: "invitations",
  Memory: "memories",
  ShrineBelt: "shrine-belts",
  Wombgift: "wombgifts",
  Beast: "beasts",
  IncursionTemple: "temples",
  BaseType: "base-types",
  Corpse: "corpses",
  Ducat: "ducats",
  EnshroudingCrystal: "enshrouding-crystals",
  ForbiddenJewel: "forbidden-jewels",
  Astrolabe: "astrolabes",
  ScryingOrb: "scrying-orbs",
  Flask: "flasks",
  Viscera: "viscera",
  Thread: "threads",
};

// Currency-style (exchange-priced) types, whose detailsId is just the slugified name.
const CURRENCY_STYLE_TYPES = new Set<string>(CURRENCY_OVERVIEW_TYPES);

/** "Atziri's Arsenal" -> "atziris-arsenal" - poe.ninja's detailsId for currency-style names. */
export function ninjaSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Undefined when there's no known poe.ninja page for this type, or (for a stash item) no detailsId yet. */
export function ninjaItemUrl(league: string, type: string, name: string, detailsId?: string): string | undefined {
  const category = CATEGORY_SLUGS[type];
  if (!category) return undefined;
  const id = detailsId ?? (CURRENCY_STYLE_TYPES.has(type) ? ninjaSlug(name) : undefined);
  if (!id) return undefined;
  return `https://poe.ninja/poe1/economy/${league.toLowerCase()}/${category}/${id}`;
}

/**
 * PoE 2's category slugs, from poe.ninja's PoE 2 category config (2026-12-05). Several differ from
 * the type name: Ritual is "omens", Delirium "liquid-emotions", Abyss "abyssal-bones".
 */
export const POE2_CATEGORY_SLUGS: Record<string, string> = {
  Currency: "currency",
  Fragments: "fragments",
  Abyss: "abyssal-bones",
  UncutGems: "uncut-gems",
  LineageSupportGems: "lineage-support-gems",
  Essences: "essences",
  SoulCores: "soul-cores",
  Idols: "idols",
  Runes: "runes",
  Ritual: "omens",
  Expedition: "expedition",
  Delirium: "liquid-emotions",
  Breach: "breach-catalyst",
  Verisium: "verisium",
  Forgemarks: "forgemarks-and-bloodmarks",
  UniqueWeapons: "unique-weapons",
  UniqueArmours: "unique-armours",
  UniqueAccessories: "unique-accessories",
  UniqueFlasks: "unique-flasks",
  UniqueCharms: "unique-charms",
  UniqueJewels: "unique-jewels",
  UniqueSanctumRelics: "unique-relics",
  UniqueTablets: "unique-tablets",
  PrecursorTablets: "precursor-tablets",
};

/**
 * PoE 2 item page, e.g. https://poe.ninja/poe2/economy/forbiddenrites/runes/lesser-adept-rune. The
 * league slug is the name lowercased without spaces ("Forbidden Rites" -> "forbiddenrites", from
 * /poe2/api/data/index-state). Exchange items' id is the slugified name; uniques need their
 * `detailsId` (name + base type, e.g. "winters-bite-glass-shank").
 */
export function ninjaPoe2ItemUrl(league: string, type: string, name: string, detailsId?: string): string | undefined {
  const category = POE2_CATEGORY_SLUGS[type];
  if (!category) return undefined;
  const id = detailsId ?? (type.startsWith("Unique") ? undefined : ninjaSlug(name));
  if (!id) return undefined;
  return `https://poe.ninja/poe2/economy/${league.toLowerCase().replace(/[^a-z0-9]/g, "")}/${category}/${id}`;
}
