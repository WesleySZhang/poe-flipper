/**
 * Path of Exile 2's Currency Exchange prices, from GGG's own trade history - the same public API
 * PoE 1's lib/faustus.ts reads, under /poe2 (web.poecdn.com/api/currency-exchange/poe2/<hour>).
 * Backs the Exchange Price button on PoE 2's Flip Predictions: a cross-check against poe.ninja,
 * fetched only when clicked.
 *
 * The price is in Exalted Orbs (PoE 2's base currency, the pipeline's `chaos*` fields - see
 * lib/games.ts): the newest closed hour the item traded in (up to LOOKBACK_HOURS back), averaged across
 * its Exalted, Divine and Chaos markets together - everything paid for it, converted to Exalted at that
 * hour's rates, over the units traded. Each market's own average goes with it (the button's tooltip).
 *
 * Why the latest hour and not a longer window: prices move fast early in a league, so a day-old
 * median would lag (owner's call, 2026-12-05). The cost is noise on thin items - one or two trades at
 * an absurd ratio can set the hour (Uncut Skill Gem (Level 3): 2 for 2 Divines one hour, 20 for 3
 * Exalted the hour before; poe.ninja 17 ex). Scored against poe.ninja on 2026-12-05 (league day 92),
 * the latest hour was within 2x for ~74% of items and a 24-hour units-weighted median for 78%;
 * picking one market by price tier scored 60-64%. `unitsTraded` shows how thin an hour was.
 *
 * Rates per hour: Exalted per Divine from their own pair (by far the deepest: ~100,000 ex an hour);
 * Exalted per Chaos from Chaos Orb's Exalted and Divine markets together (its direct Exalted pair is
 * thin). Not the midpoint of an hour's lowest and highest ratio (PoE 1's method): those are single
 * extreme trades - Divine/Exalted ran 1:100 to 1:479 in one hour, while its average was 393.
 *
 * Items are identified by game-file id, so POE2_EXCHANGE_NAME_TO_ID (below) maps display names to
 * ids: generated from RePoE's PoE 2 dump, scoped to ids the exchange traded in a day. Regenerate with
 * `npx tsx scripts/generate-faustus-mapping.ts --poe2 --write` when a league adds exchange items.
 */
import "server-only";
import type { Poe2ExchangeCurrency } from "./poe2-flip-route";
import { fetchExchangeMarkets, type ExchangeMarket, type FaustusPrice } from "./faustus";

const EXALTED_ID = "Metadata/Items/Currency/CurrencyAddModToRare";
const DIVINE_ID = "Metadata/Items/Currency/CurrencyModValues";
const CHAOS_ID = "Metadata/Items/Currency/CurrencyRerollRare";
const PIVOT_NAMES: Record<string, "exalted" | "divine" | "chaos"> = { [EXALTED_ID]: "exalted", [DIVINE_ID]: "divine", [CHAOS_ID]: "chaos" };

/** How far back to look for an item that didn't trade in the latest closed hour (2 hours back).
 *  Each hour is one ~1.5 MB fetch, cached for a day once closed (lib/faustus.ts). */
const FIRST_HOUR_BACK = 2;
const LOOKBACK_HOURS = 6;

export function isPoe2ExchangeTradeable(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(POE2_EXCHANGE_NAME_TO_ID, name);
}

type Market = NonNullable<FaustusPrice["markets"]>[number];

/** `id`'s average on each Exalted/Divine/Chaos market `rates` can convert, in Exalted, most units first. */
function marketAverages(pairs: ExchangeMarket[], id: string, rates: Map<string, number>): Market[] {
  const out: Market[] = [];
  for (const m of pairs) {
    const pivot = m.market_pair.find((p) => p !== id);
    const currency = pivot === undefined ? undefined : PIVOT_NAMES[pivot];
    const rate = pivot === undefined ? undefined : rates.get(pivot);
    const units = m.volume_traded[id] ?? 0;
    const paid = pivot === undefined ? 0 : (m.volume_traded[pivot] ?? 0);
    if (currency && rate !== undefined && units > 0 && paid > 0) out.push({ currency, price: (paid * rate) / units, units });
  }
  return out.sort((x, y) => y.units - x.units);
}

/** Units-weighted average of the markets: everything paid over everything traded. */
function combined(markets: Market[]): { price: number; units: number } | undefined {
  const units = markets.reduce((t, m) => t + m.units, 0);
  return units > 0 ? { price: markets.reduce((t, m) => t + m.price * m.units, 0) / units, units } : undefined;
}

/** Every mapped item that traded in the closed hour `hoursBack` hours ago, in Exalted, by display name. */
export async function getPoe2ExchangePrices(league: string, hoursBack = FIRST_HOUR_BACK): Promise<Map<string, FaustusPrice>> {
  const result = new Map<string, FaustusPrice>();
  const byId = new Map<string, ExchangeMarket[]>();
  for (const m of await fetchExchangeMarkets(league, "poe2", hoursBack)) {
    for (const id of m.market_pair) {
      const list = byId.get(id);
      if (list) list.push(m);
      else byId.set(id, [m]);
    }
  }
  const pairsOf = (id: string) => byId.get(id) ?? [];

  const divinePair = pairsOf(DIVINE_ID).find((m) => m.market_pair.includes(EXALTED_ID));
  const divUnits = divinePair?.volume_traded[DIVINE_ID] ?? 0;
  const exPaid = divinePair?.volume_traded[EXALTED_ID] ?? 0;
  if (!(divUnits > 0 && exPaid > 0)) return result;
  const exaltedPerDivine = exPaid / divUnits;
  const rates = new Map<string, number>([[EXALTED_ID, 1], [DIVINE_ID, exaltedPerDivine]]);
  const chaos = combined(marketAverages(pairsOf(CHAOS_ID), CHAOS_ID, rates));
  if (chaos) rates.set(CHAOS_ID, chaos.price);

  for (const [name, id] of Object.entries(POE2_EXCHANGE_NAME_TO_ID)) {
    if (id === EXALTED_ID) {
      result.set(name, { chaosValue: 1, divineValue: 1 / exaltedPerDivine });
      continue;
    }
    // Divine Orb's price is the rate itself: only its Exalted pair, not Divine -> Chaos -> Exalted.
    const markets: Market[] =
      id === DIVINE_ID ? [{ currency: "exalted", price: exaltedPerDivine, units: divUnits }] : marketAverages(pairsOf(id), id, rates);
    const avg = combined(markets);
    if (!avg) continue;
    result.set(name, {
      chaosValue: avg.price,
      divineValue: avg.price / exaltedPerDivine,
      divineQuoted: markets[0]?.currency === "divine",
      unitsTraded: avg.units,
      hoursAgo: hoursBack,
      markets,
    });
  }
  return result;
}

/** The newest hour that traded `name`: the map holds anything traded in a day, and a quiet item can miss an hour. */
export async function getPoe2ExchangePrice(name: string, league: string): Promise<FaustusPrice | undefined> {
  if (!isPoe2ExchangeTradeable(name)) return undefined;
  for (let hoursBack = FIRST_HOUR_BACK; hoursBack < FIRST_HOUR_BACK + LOOKBACK_HOURS; hoursBack++) {
    const price = (await getPoe2ExchangePrices(league, hoursBack)).get(name);
    if (price) return price;
  }
  return undefined;
}

/** One leg of a PoE 2 flip: an item's market against Exalted, Divine or Chaos that hour. */
export interface Poe2FlipLeg {
  currency: Poe2ExchangeCurrency;
  /** The hour's average, in Exalted (at that hour's rates). */
  exalted: number;
  /** The item's units traded on this market. */
  units: number;
  /** Currency traded on it, in Exalted. */
  volumeExalted: number;
}

export interface Poe2Flip {
  name: string;
  buy: Poe2FlipLeg;
  sell: Poe2FlipLeg;
  /** Every market that counts as a price (the legs above among them), so the page can pick another
   *  route when the user rules some currencies out (lib/poe2-flip-route.ts). */
  markets: Poe2FlipLeg[];
  exaltedPerDivine: number;
  exaltedPerChaos?: number;
}

/** A market needs this many of the item traded in the hour to count as a leg. */
const MIN_FLIP_LEG_UNITS = 5;
/** Markets further apart than this aren't both a price - the thinner one is dropped (as PoE 1's
 *  MAX_MARKET_GAP in lib/faustus.ts). Lesser Adept Rune: 10 ex on Exalted (6 traded), 365 ex on Divine. */
const MAX_FLIP_GAP = 2;

/**
 * PoE 2 Currency Exchange flips from the latest closed hour: buy on the item's cheapest Exalted/Divine/
 * Chaos market and sell on its dearest, each at the hour's average (paid / units, in Exalted).
 *
 * Not PoE 1's method (buy at the hour's lowest ratio, sell at its highest - getFaustusSpreads): PoE 2's
 * extremes are single outlier trades. Checked 2026-12-05 on three hours: Divine Orb's own Exalted
 * market read as a 56% to 4,650% flip, Chaos Orb's 1,200%, and half of markets with 2,000+ ex traded
 * showed 50%+. The cross-market averages give liquid items 10-40% (Omen of Light: Chaos market 3,990
 * ex, Divine market 4,840 ex).
 *
 * Buying on one market and selling on another leaves you holding a different currency; converting
 * back costs its own spread, which this leaves out.
 */
export async function getPoe2ExchangeFlips(league: string): Promise<Poe2Flip[]> {
  for (let hoursBack = FIRST_HOUR_BACK; hoursBack < FIRST_HOUR_BACK + 2; hoursBack++) {
    const flips = await flipsForHour(league, hoursBack);
    if (flips) return flips;
  }
  return [];
}

async function flipsForHour(league: string, hoursBack: number): Promise<Poe2Flip[] | undefined> {
  const byId = new Map<string, ExchangeMarket[]>();
  for (const m of await fetchExchangeMarkets(league, "poe2", hoursBack)) {
    for (const id of m.market_pair) {
      const list = byId.get(id);
      if (list) list.push(m);
      else byId.set(id, [m]);
    }
  }
  const pairsOf = (id: string) => byId.get(id) ?? [];
  const divinePair = pairsOf(DIVINE_ID).find((m) => m.market_pair.includes(EXALTED_ID));
  const divUnits = divinePair?.volume_traded[DIVINE_ID] ?? 0;
  const exPaid = divinePair?.volume_traded[EXALTED_ID] ?? 0;
  if (!(divUnits > 0 && exPaid > 0)) return undefined;
  const exaltedPerDivine = exPaid / divUnits;
  const rates = new Map<string, number>([[EXALTED_ID, 1], [DIVINE_ID, exaltedPerDivine]]);
  const exaltedPerChaos = combined(marketAverages(pairsOf(CHAOS_ID), CHAOS_ID, rates))?.price;
  if (exaltedPerChaos) rates.set(CHAOS_ID, exaltedPerChaos);

  const flips: Poe2Flip[] = [];
  for (const [name, id] of Object.entries(POE2_EXCHANGE_NAME_TO_ID)) {
    if (id === EXALTED_ID) continue;
    let legs: Poe2FlipLeg[] = marketAverages(pairsOf(id), id, rates)
      .filter((m) => m.units >= MIN_FLIP_LEG_UNITS)
      .map((m) => ({ currency: m.currency, exalted: m.price, units: m.units, volumeExalted: m.price * m.units }));
    while (legs.length >= 2) {
      const buy = legs.reduce((a, b) => (b.exalted < a.exalted ? b : a));
      const sell = legs.reduce((a, b) => (b.exalted > a.exalted ? b : a));
      if (sell.exalted / buy.exalted <= MAX_FLIP_GAP) {
        if (sell.exalted > buy.exalted) flips.push({ name, buy, sell, markets: legs, exaltedPerDivine, exaltedPerChaos });
        break;
      }
      const thinner = buy.units < sell.units ? buy : sell;
      legs = legs.filter((l) => l !== thinner);
    }
  }
  return flips;
}

// Generated by scripts/generate-faustus-mapping.ts --poe2 from RePoE's PoE 2 dump + a live GGG
// exchange snapshot - do not hand-edit; re-run the generator instead.
export const POE2_EXCHANGE_NAME_TO_ID: Readonly<Record<string, string>> = {
  "Adaptive Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy2",
  "Adaptive Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityAttribute",
  "Adept Rune": "Metadata/Items/SoulCores/RuneDexterity",
  "Ahn's Citadel": "Metadata/Items/Gems/SupportGemAhnsCitadel",
  "Ailith's Chimes": "Metadata/Items/Gems/SupportGemAilithLineage",
  "Aldur's Legacy": "Metadata/Items/SoulCores/RuneWarpingOlrothsLegacy",
  "Aldur's Saga": "Metadata/Items/Expedition/Expedition2LogbookSpecial",
  "Altered Collarbone": "Metadata/Items/Currency/AbyssalBenchTicketBreach",
  "Amanamu's Gaze": "Metadata/Items/SoulCores/AmanamusGaze",
  "Amanamu's Tithe": "Metadata/Items/Gem/SupportGemAmanamusTithe",
  "An Audience with the King": "Metadata/Items/MapFragments/CurrencyRitualBossFragment",
  "Ancient Collarbone": "Metadata/Items/Currency/AbyssalBenchTicketJewelleryHigh",
  "Ancient Concentrated Liquid Fear": "Metadata/Items/Currency/DistilledEmotionTimeLost8",
  "Ancient Concentrated Liquid Isolation": "Metadata/Items/Currency/DistilledEmotionTimeLost10",
  "Ancient Concentrated Liquid Suffering": "Metadata/Items/Currency/DistilledEmotionTimeLost9",
  "Ancient Crisis Fragment": "Metadata/Items/Pinnacle/BurningMonolithKey1",
  "Ancient Diluted Liquid Greed": "Metadata/Items/Currency/DistilledEmotionTimeLost3",
  "Ancient Diluted Liquid Guilt": "Metadata/Items/Currency/DistilledEmotionTimeLost2",
  "Ancient Diluted Liquid Ire": "Metadata/Items/Currency/DistilledEmotionTimeLost1",
  "Ancient Infuser": "Metadata/Items/Currency/CurrencyIncursionCorruptTablet",
  "Ancient Jawbone": "Metadata/Items/Currency/AbyssalBenchTicketWeaponHigh",
  "Ancient Liquid Despair": "Metadata/Items/Currency/DistilledEmotionTimeLost7",
  "Ancient Liquid Disgust": "Metadata/Items/Currency/DistilledEmotionTimeLost6",
  "Ancient Liquid Envy": "Metadata/Items/Currency/DistilledEmotionTimeLost5",
  "Ancient Liquid Paranoia": "Metadata/Items/Currency/DistilledEmotionTimeLost4",
  "Ancient Potent Liquid Contempt": "Metadata/Items/Currency/EndgameDistilledEmotionTimeLost3",
  "Ancient Potent Liquid Ferocity": "Metadata/Items/Currency/EndgameDistilledEmotionTimeLost2",
  "Ancient Potent Liquid Melancholy": "Metadata/Items/Currency/EndgameDistilledEmotionTimeLost1",
  "Ancient Rib": "Metadata/Items/Currency/AbyssalBenchTicketArmourHigh",
  "Ancient Rune of Animosity": "Metadata/Items/SoulCores/RuneOfTheAncients11",
  "Ancient Rune of Blades": "Metadata/Items/SoulCores/RuneOfTheAncients28",
  "Ancient Rune of Control": "Metadata/Items/SoulCores/RuneOfTheAncients6",
  "Ancient Rune of Decay": "Metadata/Items/SoulCores/RuneOfTheAncients8",
  "Ancient Rune of Detonation": "Metadata/Items/SoulCores/RuneOfTheAncients12",
  "Ancient Rune of Discovery": "Metadata/Items/SoulCores/RuneOfTheAncients7",
  "Ancient Rune of Dueling": "Metadata/Items/SoulCores/RuneOfTheAncients2",
  "Ancient Rune of Extraction": "Metadata/Items/SoulCores/RuneOfTheAncients27",
  "Ancient Rune of Mechanism": "Metadata/Items/SoulCores/RuneOfTheAncients29",
  "Ancient Rune of Prowess": "Metadata/Items/SoulCores/RuneOfTheAncients5",
  "Ancient Rune of Retaliation": "Metadata/Items/SoulCores/RuneOfTheAncients13",
  "Ancient Rune of Shattering": "Metadata/Items/SoulCores/RuneOfTheAncients4",
  "Ancient Rune of Splinters": "Metadata/Items/SoulCores/RuneOfTheAncients1",
  "Ancient Rune of the Horde": "Metadata/Items/SoulCores/RuneOfTheAncients10",
  "Ancient Rune of the Titan": "Metadata/Items/SoulCores/RuneOfTheAncients3",
  "Ancient Rune of Witchcraft": "Metadata/Items/SoulCores/RuneOfTheAncients9",
  "Arakaali's Lust": "Metadata/Items/Gem/SupportGemArakaalisLust",
  "Arbiter's Ignition": "Metadata/Items/Gem/SupportGemArbitersIgnition",
  "Arbiter's Reach": "Metadata/Items/Gem/SupportGemArbitersReach",
  "Arcanist's Etcher": "Metadata/Items/Currency/CurrencyMagicQuality",
  "Architect's Orb": "Metadata/Items/Currency/CurrencyIncursionDoubleCorrupt",
  "Arjun's Medal": "Metadata/Items/Gem/SupportGemAmmoConservationFour",
  "Armourer's Scrap": "Metadata/Items/Currency/CurrencyArmourQuality",
  "Artificer's Orb": "Metadata/Items/Currency/CurrencyAddEquipmentSocket",
  "Artificer's Shard": "Metadata/Items/Currency/CurrencyAddEquipmentSocketShard",
  "Astrid's Creativity": "Metadata/Items/SoulCores/RuneWarpingAdditionalCraftedMod",
  "Atalui's Bloodletting": "Metadata/Items/Gems/SupportGemAtaluiBloodletting",
  "Atmohua's Soul Core of Retreat": "Metadata/Items/SoulCores/SoulCoreSpecial4",
  "Atziri's Allure": "Metadata/Items/Gem/SupportGemAtzirisAllure",
  "Atziri's Communion": "Metadata/Items/Gem/SupportGemAtzirisCommunion",
  "Atziri's Impatience": "Metadata/Items/Gem/SupportGemAtzirisImpatience",
  "Atziri's Soul Core of Alacrity": "Metadata/Items/SoulCores/SoulCoreSpecial31",
  "Atziri's Soul Core of Devotion": "Metadata/Items/SoulCores/SoulCoreSpecial29",
  "Atziri's Soul Core of Inoculation": "Metadata/Items/SoulCores/SoulCoreSpecial32",
  "Atziri's Soul Core of Vitality": "Metadata/Items/SoulCores/SoulCoreSpecial30",
  "Auric Gold": "Metadata/Items/Currency/ConquerorsReforgeJewellery",
  "Azmeri Reliquary Key": "Metadata/Items/MapFragments/VaultKeyAzmeriSpirits",
  "Bear Idol": "Metadata/Items/SoulCores/TalismanBear",
  "Betrayal of Aldur": "Metadata/Items/SoulCores/RuneConvertChaos",
  "Bhatair's Vengeance": "Metadata/Items/Gems/SupportGemBhatairsVengeance",
  "Blacksmith's Whetstone": "Metadata/Items/Currency/CurrencyWeaponQuality",
  "Blazing Flux": "Metadata/Items/Currency/CurrencyArcaneFluxFire",
  "Bloodstone of Sevira": "Metadata/Items/Currency/ConquerorsReforgeVampireJewel",
  "Bloodvial of Eldra": "Metadata/Items/Currency/ConquerorsReforgeEzomyte",
  "Bloodvial of Komaki": "Metadata/Items/Currency/ConquerorsReforgeKarui",
  "Bloodvial of Rithva": "Metadata/Items/Currency/ConquerorsReforgeMaraketh",
  "Bloodvial of Sevira": "Metadata/Items/Currency/ConquerorsReforgeVampireJewellery",
  "Boar Idol": "Metadata/Items/SoulCores/TalismanBoar",
  "Body Rune": "Metadata/Items/SoulCores/RuneLife",
  "Breach Splinter": "Metadata/Items/Currency/CurrencyBreachShard",
  "Breachlord Sac": "Metadata/Items/Currency/Breach/BreachPinnacleKey",
  "Breachlord's Amalgam": "Metadata/Items/Gem/SupportGemBreachlordsAmalgam",
  "Breachlord's Rift": "Metadata/Items/Gem/SupportGemBreachlordsRift",
  "Breachstone": "Metadata/Items/MapFragments/CurrencyBreachFragment",
  "Breath of Aldur": "Metadata/Items/SoulCores/RuneConvertCold",
  "Brutus' Brain": "Metadata/Items/Gems/SupportGemBrutusBrain",
  "Cadigan's Epiphany": "Metadata/Items/SoulCores/RuneWarpingCreateJewelSocket",
  "Call of the Shadows": "Metadata/Items/Pinnacle/RitualPinnacleEffigyPiece",
  "Carapace Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityDefences",
  "Carved Cunning": "Metadata/Items/SoulCores/CarvedCunning",
  "Carved Majesty": "Metadata/Items/SoulCores/CarvedMajesty",
  "Carved Mischief": "Metadata/Items/SoulCores/CarvedMischief",
  "Carved Tenacity": "Metadata/Items/SoulCores/CarvedTenacity",
  "Cat Idol": "Metadata/Items/SoulCores/TalismanCat",
  "Catha's Brilliance": "Metadata/Items/Gem/SupportGemCathasBrilliance",
  "Celestial Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy10",
  "Chance Shard": "Metadata/Items/Currency/CurrencyUpgradeRandomlyShard",
  "Chaos Orb": "Metadata/Items/Currency/CurrencyRerollRare",
  "Charging Rune": "Metadata/Items/SoulCores/RuneWard2Normal",
  "Chayula's Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityChaos",
  "Chilling Flux": "Metadata/Items/Currency/CurrencyArcaneFluxCold",
  "Cholotl's Soul Core of War": "Metadata/Items/SoulCores/SoulCoreSpecial13",
  "Cirel's Cultivation": "Metadata/Items/Gem/SupportGemGreatwood",
  "Citaqualotl's Soul Core of Foulness": "Metadata/Items/SoulCores/SoulCoreSpecial14",
  "Citaqualotl's Thesis": "Metadata/Items/SoulCores/ThesisOfSacrifice",
  "Concentrated Liquid Fear": "Metadata/Items/Currency/DistilledEmotion8",
  "Concentrated Liquid Isolation": "Metadata/Items/Currency/DistilledEmotion10",
  "Concentrated Liquid Suffering": "Metadata/Items/Currency/DistilledEmotion9",
  "Core Destabiliser": "Metadata/Items/Currency/CurrencyIncursionModifySoulCore",
  "Countess Seske's Rune of Archery": "Metadata/Items/SoulCores/RuneSpecial18",
  "Courtesan Mannan's Rune of Cruelty": "Metadata/Items/SoulCores/RuneSpecial15",
  "Cowardly Fate": "Metadata/Items/Ultimatum/TrialmasterKey1",
  "Crackling Flux": "Metadata/Items/Currency/CurrencyArcaneFluxLightning",
  "Craiceann's Rune of Recovery": "Metadata/Items/SoulCores/RuneSpecial14",
  "Craiceann's Rune of Warding": "Metadata/Items/SoulCores/RuneSpecial10",
  "Crimson Copper": "Metadata/Items/Currency/ConquerorsReforgeWeaponModTier",
  "Crimson Iron": "Metadata/Items/Currency/ConquerorsReforgeWeaponLow",
  "Crimson Leather": "Metadata/Items/Currency/ConquerorsReforgeArmourModTier",
  "Crimson Silver": "Metadata/Items/Currency/ConquerorsReforgeJewelleryModTier",
  "Cryptic Key": "Metadata/Items/Currency/StrongboxKey",
  "Crystallised Corruption": "Metadata/Items/Currency/CurrencyIncursionDoubleCorruptGem",
  "Cyclonic Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy6",
  "Daresso's Passion": "Metadata/Items/Gem/SupportGemDaressosPassion",
  "Darktongue's Reproach": "Metadata/Items/Gem/SupportGemDarktonguesReproach",
  "Deadly Fate": "Metadata/Items/Ultimatum/TrialmasterKey2",
  "Desert Rune": "Metadata/Items/SoulCores/RuneFire",
  "Dialla's Desire": "Metadata/Items/Gem/SupportGemDiallasDesire",
  "Diluted Liquid Greed": "Metadata/Items/Currency/DistilledEmotion3",
  "Diluted Liquid Guilt": "Metadata/Items/Currency/DistilledEmotion2",
  "Diluted Liquid Ire": "Metadata/Items/Currency/DistilledEmotion1",
  "Divine Orb": "Metadata/Items/Currency/CurrencyModValues",
  "Doedre's Undoing": "Metadata/Items/Gem/SupportGemDoedresUndoing",
  "Dominus' Grasp": "Metadata/Items/Gem/SupportGemPietysMercy",
  "Einhar's Beastrite": "Metadata/Items/Gems/SupportGemEinharsBeastrite",
  "Emergent Instinct": "Metadata/Items/SoulCores/EmergentInstinct",
  "Emergent Possibility": "Metadata/Items/SoulCores/EmergentPossibility",
  "Emergent Protection": "Metadata/Items/SoulCores/EmergentProtection",
  "Emergent Vigour": "Metadata/Items/SoulCores/EmergentVigour",
  "Eonyr's Thunder": "Metadata/Items/Gems/SupportGemEonyrsThunder",
  "Esh's Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityLightning",
  "Esh's Prowess": "Metadata/Items/Gem/SupportGemEshsProwess",
  "Esh's Radiance": "Metadata/Items/Gem/SupportGemEshsRadiance",
  "Essence of Abrasion": "Metadata/Items/Currency/CurrencyEssencePhysical",
  "Essence of Alacrity": "Metadata/Items/Currency/CurrencyEssenceSpeedCaster",
  "Essence of Battle": "Metadata/Items/Currency/CurrencyEssenceAttack",
  "Essence of Command": "Metadata/Items/Currency/CurrencyEssenceAlly",
  "Essence of Delirium": "Metadata/Items/Currency/CurrencyCorruptedEssenceDelirium",
  "Essence of Electricity": "Metadata/Items/Currency/CurrencyEssenceLightning",
  "Essence of Enhancement": "Metadata/Items/Currency/CurrencyEssenceDefences",
  "Essence of Flames": "Metadata/Items/Currency/CurrencyEssenceFire",
  "Essence of Grounding": "Metadata/Items/Currency/CurrencyEssenceLightningResist",
  "Essence of Haste": "Metadata/Items/Currency/CurrencyEssenceSpeed",
  "Essence of Horror": "Metadata/Items/Currency/CurrencyCorruptedEssenceHorror",
  "Essence of Hysteria": "Metadata/Items/Currency/CurrencyCorruptedEssenceHysteria",
  "Essence of Ice": "Metadata/Items/Currency/CurrencyEssenceCold",
  "Essence of Insanity": "Metadata/Items/Currency/CurrencyCorruptedEssenceInsanity",
  "Essence of Insulation": "Metadata/Items/Currency/CurrencyEssenceFireResist",
  "Essence of Opulence": "Metadata/Items/Currency/CurrencyEssenceRarity",
  "Essence of Ruin": "Metadata/Items/Currency/CurrencyEssenceChaos",
  "Essence of Seeking": "Metadata/Items/Currency/CurrencyEssenceCritical",
  "Essence of Sorcery": "Metadata/Items/Currency/CurrencyEssenceCaster",
  "Essence of Thawing": "Metadata/Items/Currency/CurrencyEssenceColdResist",
  "Essence of the Abyss": "Metadata/Items/Currency/CurrencyCorruptedEssenceAbyss",
  "Essence of the Body": "Metadata/Items/Currency/CurrencyEssenceLife",
  "Essence of the Breach": "Metadata/Items/Currency/CurrencyCorruptedEssenceBreach",
  "Essence of the Infinite": "Metadata/Items/Currency/CurrencyEssenceAttribute",
  "Essence of the Mind": "Metadata/Items/Currency/CurrencyEssenceMana",
  "Estazunti's Soul Core of Convalescence": "Metadata/Items/SoulCores/SoulCoreSpecial11",
  "Eternal Gold": "Metadata/Items/Currency/ConquerorsReforgeJewelleryHigh",
  "Exalted Orb": "Metadata/Items/Currency/CurrencyAddModToRare",
  "Exceptional Verisium": "Metadata/Items/Currency/CurrencyVerisiumMetal2",
  "Expansive Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy4",
  "Expedition Logbook": "Metadata/Items/Expedition/Expedition2Logbook",
  "Faded Crisis Fragment": "Metadata/Items/Pinnacle/BurningMonolithKey2",
  "Farrul's Rune of Grace": "Metadata/Items/SoulCores/RuneSpecial8",
  "Farrul's Rune of the Chase": "Metadata/Items/SoulCores/RuneSpecial9",
  "Farrul's Rune of the Hunt": "Metadata/Items/SoulCores/RuneSpecial13",
  "Fenumus' Rune of Agony": "Metadata/Items/SoulCores/RuneSpecial7",
  "Fenumus' Rune of Draining": "Metadata/Items/SoulCores/RuneSpecial20",
  "Fenumus' Rune of Spinning": "Metadata/Items/SoulCores/RuneSpecial17",
  "Flesh Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityLife",
  "Fox Idol": "Metadata/Items/SoulCores/TalismanFox",
  "Fracturing Orb": "Metadata/Items/Currency/CurrencyFractureRare",
  "Garukhan's Resolve": "Metadata/Items/Gem/SupportGemGarukhansResolve",
  "Gemcutter's Prism": "Metadata/Items/Currency/CurrencyGemQuality",
  "Glacial Rune": "Metadata/Items/SoulCores/RuneCold",
  "Glassblower's Bauble": "Metadata/Items/Currency/CurrencyFlaskQuality",
  "Gnawed Collarbone": "Metadata/Items/Currency/AbyssalBenchTicketJewelleryLow",
  "Gnawed Jawbone": "Metadata/Items/Currency/AbyssalBenchTicketWeaponLow",
  "Gnawed Rib": "Metadata/Items/Currency/AbyssalBenchTicketArmourLow",
  "Greater Adept Rune": "Metadata/Items/SoulCores/RuneDexterityGreater",
  "Greater Body Rune": "Metadata/Items/SoulCores/RuneLifeGreater",
  "Greater Chaos Orb": "Metadata/Items/Currency/CurrencyRerollRare2",
  "Greater Charging Rune": "Metadata/Items/SoulCores/RuneWard2Greater",
  "Greater Desert Rune": "Metadata/Items/SoulCores/RuneFireGreater",
  "Greater Essence of Abrasion": "Metadata/Items/Currency/CurrencyGreaterEssencePhysical",
  "Greater Essence of Alacrity": "Metadata/Items/Currency/CurrencyGreaterEssenceSpeedCaster",
  "Greater Essence of Battle": "Metadata/Items/Currency/CurrencyGreaterEssenceAttack",
  "Greater Essence of Command": "Metadata/Items/Currency/CurrencyGreaterEssenceAlly",
  "Greater Essence of Electricity": "Metadata/Items/Currency/CurrencyGreaterEssenceLightning",
  "Greater Essence of Enhancement": "Metadata/Items/Currency/CurrencyGreaterEssenceDefences",
  "Greater Essence of Flames": "Metadata/Items/Currency/CurrencyGreaterEssenceFire",
  "Greater Essence of Grounding": "Metadata/Items/Currency/CurrencyGreaterEssenceLightningResist",
  "Greater Essence of Haste": "Metadata/Items/Currency/CurrencyGreaterEssenceSpeed",
  "Greater Essence of Ice": "Metadata/Items/Currency/CurrencyGreaterEssenceCold",
  "Greater Essence of Insulation": "Metadata/Items/Currency/CurrencyGreaterEssenceFireResist",
  "Greater Essence of Opulence": "Metadata/Items/Currency/CurrencyGreaterEssenceRarity",
  "Greater Essence of Ruin": "Metadata/Items/Currency/CurrencyGreaterEssenceChaos",
  "Greater Essence of Seeking": "Metadata/Items/Currency/CurrencyGreaterEssenceCritical",
  "Greater Essence of Sorcery": "Metadata/Items/Currency/CurrencyGreaterEssenceCaster",
  "Greater Essence of Thawing": "Metadata/Items/Currency/CurrencyGreaterEssenceColdResist",
  "Greater Essence of the Body": "Metadata/Items/Currency/CurrencyGreaterEssenceLife",
  "Greater Essence of the Infinite": "Metadata/Items/Currency/CurrencyGreaterEssenceAttribute",
  "Greater Essence of the Mind": "Metadata/Items/Currency/CurrencyGreaterEssenceMana",
  "Greater Exalted Orb": "Metadata/Items/Currency/CurrencyAddModToRare2",
  "Greater Glacial Rune": "Metadata/Items/SoulCores/RuneColdGreater",
  "Greater Inspiration Rune": "Metadata/Items/SoulCores/RuneManaRecoveryGreater",
  "Greater Iron Rune": "Metadata/Items/SoulCores/RuneEnhanceGreater",
  "Greater Jeweller's Orb": "Metadata/Items/Currency/CurrencyAddSkillGemSocket4",
  "Greater Mind Rune": "Metadata/Items/SoulCores/RuneManaGreater",
  "Greater Orb of Augmentation": "Metadata/Items/Currency/CurrencyAddModToMagic2",
  "Greater Orb of Transmutation": "Metadata/Items/Currency/CurrencyUpgradeToMagic2",
  "Greater Rebirth Rune": "Metadata/Items/SoulCores/RuneLifeRecoveryGreater",
  "Greater Regal Orb": "Metadata/Items/Currency/CurrencyUpgradeMagicToRare2",
  "Greater Resolve Rune": "Metadata/Items/SoulCores/RuneIntelligenceGreater",
  "Greater Robust Rune": "Metadata/Items/SoulCores/RuneStrengthGreater",
  "Greater Rune of Alacrity": "Metadata/Items/SoulCores/RuneSpecial3",
  "Greater Rune of Leadership": "Metadata/Items/SoulCores/RuneSpecial1",
  "Greater Rune of Nobility": "Metadata/Items/SoulCores/RuneSpecial4",
  "Greater Rune of Tithing": "Metadata/Items/SoulCores/RuneSpecial2",
  "Greater Stone Rune": "Metadata/Items/SoulCores/RuneStunGreater",
  "Greater Storm Rune": "Metadata/Items/SoulCores/RuneLightningGreater",
  "Greater Vision Rune": "Metadata/Items/SoulCores/RuneAccuracyGreater",
  "Greater Ward Rune": "Metadata/Items/SoulCores/RuneWard1Greater",
  "Greatwolf's Bane": "Metadata/Items/Gems/SupportGemGreatwolfsBane",
  "Guatelitzi's Ablation": "Metadata/Items/Gem/SupportGemGuatelitzi",
  "Guatelitzi's Soul Core of Endurance": "Metadata/Items/SoulCores/SoulCoreSpecial9",
  "Guatelitzi's Thesis": "Metadata/Items/SoulCores/ThesisOfBlood",
  "Hawk Idol": "Metadata/Items/SoulCores/IdolHawk",
  "Hayoxi's Fulmination": "Metadata/Items/Gem/SupportGemHayoxisFulmination",
  "Hayoxi's Soul Core of Heatproofing": "Metadata/Items/SoulCores/SoulCoreSpecial1",
  "Head of the King": "Metadata/Items/Currency/Ritual/RitualPinnacleKey",
  "Hedgewitch Assandra's Rune of Wisdom": "Metadata/Items/SoulCores/RuneSpecial5",
  "Helbrym's Hide": "Metadata/Items/Gem/SupportGemHelbrymsHide",
  "Her Declaration": "Metadata/Items/Gem/SupportGemHerDeclaration",
  "Hinekora's Lock": "Metadata/Items/Currency/CurrencyHinekorasLock",
  "Hyrri's Draw": "Metadata/Items/Gems/SupportGemHyrrisDraw",
  "Idol of Alira": "Metadata/Items/SoulCores/IdolSpecial5",
  "Idol of Eeshta": "Metadata/Items/SoulCores/TalismanSpecial4",
  "Idol of Egrin": "Metadata/Items/SoulCores/TalismanSpecial5",
  "Idol of Eramir": "Metadata/Items/SoulCores/IdolSpecial3",
  "Idol of Greust": "Metadata/Items/SoulCores/IdolSpecial1",
  "Idol of Grold": "Metadata/Items/SoulCores/TalismanSpecial3",
  "Idol of Kraityn": "Metadata/Items/SoulCores/IdolSpecial6",
  "Idol of Maxarius": "Metadata/Items/SoulCores/TalismanSpecial6",
  "Idol of Oak": "Metadata/Items/SoulCores/IdolSpecial4",
  "Idol of Ralakesh": "Metadata/Items/SoulCores/TalismanSpecial7",
  "Idol of Silk": "Metadata/Items/SoulCores/IdolSpecial7",
  "Idol of Sirrius": "Metadata/Items/SoulCores/TalismanSpecial1",
  "Idol of the Martyr": "Metadata/Items/SoulCores/IdolCorrupted2",
  "Idol of the Pharisee": "Metadata/Items/SoulCores/IdolCorrupted3",
  "Idol of the Sycophant": "Metadata/Items/SoulCores/IdolCorrupted1",
  "Idol of Thruldana": "Metadata/Items/SoulCores/TalismanSpecial2",
  "Idol of Yeena": "Metadata/Items/SoulCores/IdolSpecial2",
  "Incurable Hide": "Metadata/Items/Currency/ConquerorsReforgeArmour",
  "Innocence's Ambition": "Metadata/Items/Gem/SupportGemFlamepierce",
  "Inspiration Rune": "Metadata/Items/SoulCores/RuneManaRecovery",
  "Ire of Aldur": "Metadata/Items/SoulCores/RuneConvertLightning",
  "Iron Rune": "Metadata/Items/SoulCores/RuneEnhance",
  "Ixchel's Torment": "Metadata/Items/Gem/SupportGemFlukeTwo",
  "Jiquani's Soul Core of Abundance": "Metadata/Items/SoulCores/SoulCoreSpecial26",
  "Jiquani's Soul Core of Automation": "Metadata/Items/SoulCores/SoulCoreSpecial16",
  "Jiquani's Soul Core of Malediction": "Metadata/Items/SoulCores/SoulCoreSpecial17",
  "Jiquani's Soul Core of Munitions": "Metadata/Items/SoulCores/SoulCoreSpecial24",
  "Jiquani's Soul Core of Quaking": "Metadata/Items/SoulCores/SoulCoreSpecial23",
  "Jiquani's Soul Core of Radiance": "Metadata/Items/SoulCores/SoulCoreSpecial20",
  "Jiquani's Soul Core of Rallying": "Metadata/Items/SoulCores/SoulCoreSpecial19",
  "Jiquani's Soul Core of Rippling": "Metadata/Items/SoulCores/SoulCoreSpecial22",
  "Jiquani's Soul Core of Severing": "Metadata/Items/SoulCores/SoulCoreSpecial21",
  "Jiquani's Soul Core of Snares": "Metadata/Items/SoulCores/SoulCoreSpecial25",
  "Jiquani's Soul Core of Squalls": "Metadata/Items/SoulCores/SoulCoreSpecial27",
  "Jiquani's Soul Core of Targeting": "Metadata/Items/SoulCores/SoulCoreSpecial18",
  "Jiquani's Soul Core of Thundering": "Metadata/Items/SoulCores/SoulCoreSpecial28",
  "Jiquani's Thesis": "Metadata/Items/SoulCores/ThesisOfSouls",
  "Kalisa's Crescendo": "Metadata/Items/Gem/SupportGemKalisasCrescendo",
  "Kamasa's Orb of Sacrifice": "Metadata/Items/Currency/CurrencyIncursionMutateCorruptionEnchantJewellery",
  "Kaom's Madness": "Metadata/Items/Gem/SupportGemKaomsMadness",
  "Katla's Gloom": "Metadata/Items/SoulCores/RuneWarpingDecayInfluence",
  "Khatal's Rejuvenation": "Metadata/Items/Gem/SupportGemKhatalsRejuvenation",
  "Kolr's Hunt": "Metadata/Items/SoulCores/RuneWarpingMarksmanInfluence",
  "Kopec's Orb of Sacrifice": "Metadata/Items/Currency/CurrencyIncursionMutateCorruptionEnchantArmour",
  "Kulemak's Dominion": "Metadata/Items/Gem/SupportGemKulemaksDominion",
  "Kulemak's Invitation": "Metadata/Items/Currency/Abyss/AbyssPinnacleKey",
  "Kurgal's Gaze": "Metadata/Items/SoulCores/KurgalsGaze",
  "Kurgal's Leash": "Metadata/Items/Gem/SupportGemKurgalsLeash",
  "Lady Hestra's Rune of Winter": "Metadata/Items/SoulCores/RuneSpecial22",
  "Lesser Adept Rune": "Metadata/Items/SoulCores/RuneDexterityLesser",
  "Lesser Body Rune": "Metadata/Items/SoulCores/RuneLifeLesser",
  "Lesser Charging Rune": "Metadata/Items/SoulCores/RuneWard2Lesser",
  "Lesser Desert Rune": "Metadata/Items/SoulCores/RuneFireLesser",
  "Lesser Essence of Abrasion": "Metadata/Items/Currency/CurrencyLesserEssencePhysical",
  "Lesser Essence of Alacrity": "Metadata/Items/Currency/CurrencyLesserEssenceSpeedCaster",
  "Lesser Essence of Battle": "Metadata/Items/Currency/CurrencyLesserEssenceAttack",
  "Lesser Essence of Command": "Metadata/Items/Currency/CurrencyLesserEssenceAlly",
  "Lesser Essence of Electricity": "Metadata/Items/Currency/CurrencyLesserEssenceLightning",
  "Lesser Essence of Enhancement": "Metadata/Items/Currency/CurrencyLesserEssenceDefences",
  "Lesser Essence of Flames": "Metadata/Items/Currency/CurrencyLesserEssenceFire",
  "Lesser Essence of Grounding": "Metadata/Items/Currency/CurrencyLesserEssenceLightningResist",
  "Lesser Essence of Haste": "Metadata/Items/Currency/CurrencyLesserEssenceSpeed",
  "Lesser Essence of Ice": "Metadata/Items/Currency/CurrencyLesserEssenceCold",
  "Lesser Essence of Insulation": "Metadata/Items/Currency/CurrencyLesserEssenceFireResist",
  "Lesser Essence of Opulence": "Metadata/Items/Currency/CurrencyLesserEssenceRarity",
  "Lesser Essence of Ruin": "Metadata/Items/Currency/CurrencyLesserEssenceChaos",
  "Lesser Essence of Seeking": "Metadata/Items/Currency/CurrencyLesserEssenceCritical",
  "Lesser Essence of Sorcery": "Metadata/Items/Currency/CurrencyLesserEssenceCaster",
  "Lesser Essence of Thawing": "Metadata/Items/Currency/CurrencyLesserEssenceColdResist",
  "Lesser Essence of the Body": "Metadata/Items/Currency/CurrencyLesserEssenceLife",
  "Lesser Essence of the Infinite": "Metadata/Items/Currency/CurrencyLesserEssenceAttribute",
  "Lesser Essence of the Mind": "Metadata/Items/Currency/CurrencyLesserEssenceMana",
  "Lesser Glacial Rune": "Metadata/Items/SoulCores/RuneColdLesser",
  "Lesser Inspiration Rune": "Metadata/Items/SoulCores/RuneManaRecoveryLesser",
  "Lesser Iron Rune": "Metadata/Items/SoulCores/RuneEnhanceLesser",
  "Lesser Jeweller's Orb": "Metadata/Items/Currency/CurrencyAddSkillGemSocket3",
  "Lesser Mind Rune": "Metadata/Items/SoulCores/RuneManaLesser",
  "Lesser Rebirth Rune": "Metadata/Items/SoulCores/RuneLifeRecoveryLesser",
  "Lesser Resolve Rune": "Metadata/Items/SoulCores/RuneIntelligenceLesser",
  "Lesser Robust Rune": "Metadata/Items/SoulCores/RuneStrengthLesser",
  "Lesser Stone Rune": "Metadata/Items/SoulCores/RuneStunLesser",
  "Lesser Storm Rune": "Metadata/Items/SoulCores/RuneLightningLesser",
  "Lesser Vision Rune": "Metadata/Items/SoulCores/RuneAccuracyLesser",
  "Lesser Ward Rune": "Metadata/Items/SoulCores/RuneWard1Lesser",
  "Liquid Despair": "Metadata/Items/Currency/DistilledEmotion7",
  "Liquid Disgust": "Metadata/Items/Currency/DistilledEmotion6",
  "Liquid Envy": "Metadata/Items/Currency/DistilledEmotion5",
  "Liquid Paranoia": "Metadata/Items/Currency/DistilledEmotion4",
  "Liquid Verisium": "Metadata/Items/Currency/CurrencyRerollRemnant",
  "Lundara's Gale": "Metadata/Items/Gem/SupportGemLundarasGale",
  "Mark of Silas": "Metadata/Items/Currency/ConquerorsBloodmoon",
  "Masterwork Rune": "Metadata/Items/SoulCores/RuneUpgrade",
  "Medved's Crest of the Circle": "Metadata/Items/Currency/CurrencyVerisiumMetalUnique1",
  "Medved's Felling": "Metadata/Items/Gem/SupportGemMedvedsFelling",
  "Medved's Saga": "Metadata/Items/Expedition/Expedition2LogbookMedved",
  "Medved's Tending": "Metadata/Items/SoulCores/RuneWarpingSoulInfluence",
  "Meginord's Pride": "Metadata/Items/Gem/SupportGemMeginordsPride",
  "Mind Rune": "Metadata/Items/SoulCores/RuneMana",
  "Mirror of Kalandra": "Metadata/Items/Currency/CurrencyDuplicate",
  "Morgana's Tempest": "Metadata/Items/Gem/SupportGemMorganasTempest",
  "Mórrigan's Insight": "Metadata/Items/Gem/SupportGemMorrigansInsight",
  "Mystic Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy8",
  "Necrotic Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityMinion",
  "Neural Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityMana",
  "Ngamahu's Fire": "Metadata/Items/Gems/SupportGemNgamahusFire",
  "Oisín's Oath": "Metadata/Items/Gems/SupportGemOisinsOath",
  "Olroth's Conviction": "Metadata/Items/Gems/SupportOlrothsConviction",
  "Olroth's Crest of the Sun": "Metadata/Items/Currency/CurrencyVerisiumMetalUnique4",
  "Olroth's Hubris": "Metadata/Items/Gems/SupportGemOlrothsHubris",
  "Olroth's Reliquary Key": "Metadata/Items/MapFragments/VaultKeyExpedition",
  "Olroth's Saga": "Metadata/Items/Expedition/Expedition2LogbookOlroth",
  "Omen of Abyssal Echoes": "Metadata/Items/Currency/OmenOnAbyssRerollOptions",
  "Omen of Amelioration": "Metadata/Items/Currency/OmenOnDeathPreventExpLoss",
  "Omen of Answered Prayers": "Metadata/Items/Currency/OmenShrineAdditionalEffect",
  "Omen of Bartering": "Metadata/Items/Currency/OmenSellVendorRandomise",
  "Omen of Catalysing Exaltation": "Metadata/Items/Currency/OmenOnExaltConsumeQuality",
  "Omen of Chance": "Metadata/Items/Currency/OmenOnChanceNotDestroy",
  "Omen of Chaotic Effectiveness": "Metadata/Items/Currency/OmenOnChaosMapMonsterEffectiveness",
  "Omen of Chaotic Monsters": "Metadata/Items/Currency/OmenOnChaosMapMonsterRarity",
  "Omen of Chaotic Quantity": "Metadata/Items/Currency/OmenOnChaosMapPackSize",
  "Omen of Chaotic Rarity": "Metadata/Items/Currency/OmenOnChaosMapItemRarity",
  "Omen of Dextral Annulment": "Metadata/Items/Currency/OmenOnAnnulRemoveSuffixes",
  "Omen of Dextral Crystallisation": "Metadata/Items/Currency/OmenOnPerfectEssenceSuffix",
  "Omen of Dextral Erasure": "Metadata/Items/Currency/OmenOnChaosSuffix",
  "Omen of Dextral Exaltation": "Metadata/Items/Currency/OmenOnExaltAddSuffixes",
  "Omen of Dextral Necromancy": "Metadata/Items/Currency/OmenOnAbyssAddSuffixes",
  "Omen of Gambling": "Metadata/Items/Currency/OmenGambleNoGoldCost",
  "Omen of Greater Exaltation": "Metadata/Items/Currency/OmenOnExaltAddTwoMods",
  "Omen of Light": "Metadata/Items/Currency/OmenOnAnnulRemoveAbyssMod",
  "Omen of Putrefaction": "Metadata/Items/Currency/OmenOnAbyssVeilAllAndCorrupt",
  "Omen of Refreshment": "Metadata/Items/Currency/OmenOnLowLifeRecoverCharges",
  "Omen of Reinforcements": "Metadata/Items/Currency/OmenRogueExileSummonsPartyMember",
  "Omen of Resurgence": "Metadata/Items/Currency/OmenOnLowLifeFullyHeal",
  "Omen of Sanctification": "Metadata/Items/Currency/OmenOnDivineSanctify",
  "Omen of Secret Compartments": "Metadata/Items/Currency/OmenStrongboxOpenableAgain",
  "Omen of Sinistral Annulment": "Metadata/Items/Currency/OmenOnAnnulRemovePrefixes",
  "Omen of Sinistral Crystallisation": "Metadata/Items/Currency/OmenOnPerfectEssencePrefix",
  "Omen of Sinistral Erasure": "Metadata/Items/Currency/OmenOnChaosPrefix",
  "Omen of Sinistral Exaltation": "Metadata/Items/Currency/OmenOnExaltAddPrefixes",
  "Omen of Sinistral Necromancy": "Metadata/Items/Currency/OmenOnAbyssAddPrefixes",
  "Omen of the Ancients": "Metadata/Items/Currency/OmenOnChanceAncientOrb",
  "Omen of the Blackblooded": "Metadata/Items/Currency/OmenOnAbyssGuarenteeLichTypeMod3",
  "Omen of the Blessed": "Metadata/Items/Currency/OmenOnDivineRerollImplicits",
  "Omen of the Hunt": "Metadata/Items/Currency/OmenTormentedMonsterReleased",
  "Omen of the Liege": "Metadata/Items/Currency/OmenOnAbyssGuarenteeLichTypeMod2",
  "Omen of the Sovereign": "Metadata/Items/Currency/OmenOnAbyssGuarenteeLichTypeMod1",
  "Omen of Whittling": "Metadata/Items/Currency/OmenOnChaosLowestLevelMod",
  "Opiloti's Soul Core of Assault": "Metadata/Items/SoulCores/SoulCoreSpecial8",
  "Orb of Alchemy": "Metadata/Items/Currency/CurrencyUpgradeToRare",
  "Orb of Annulment": "Metadata/Items/Currency/CurrencyRemoveMod",
  "Orb of Augmentation": "Metadata/Items/Currency/CurrencyAddModToMagic",
  "Orb of Chance": "Metadata/Items/Currency/CurrencyUpgradeRandomly",
  "Orb of Extraction": "Metadata/Items/Currency/CurrencyIncursionExtractAllSocketablesCurrency",
  "Orb of Transmutation": "Metadata/Items/Currency/CurrencyUpgradeToMagic",
  "Origin Core": "Metadata/Items/Pinnacle/MothersoulCombined",
  "Origin Cradle": "Metadata/Items/Pinnacle/MothersoulEgg",
  "Origin Spark": "Metadata/Items/Pinnacle/MothersoulEmbryo",
  "Owl Idol": "Metadata/Items/SoulCores/TalismanOwl",
  "Ox Idol": "Metadata/Items/SoulCores/TalismanOx",
  "Panther Idol": "Metadata/Items/SoulCores/IdolPanther",
  "Paquate's Pact": "Metadata/Items/Gems/SupportGemCorruptingCryThree",
  "Passion of Aldur": "Metadata/Items/SoulCores/RuneConvertFire",
  "Perfect Adept Rune": "Metadata/Items/SoulCores/RuneDexterityPerfect",
  "Perfect Body Rune": "Metadata/Items/SoulCores/RuneLifePerfect",
  "Perfect Chaos Orb": "Metadata/Items/Currency/CurrencyRerollRare3",
  "Perfect Charging Rune": "Metadata/Items/SoulCores/RuneWard2Perfect",
  "Perfect Desert Rune": "Metadata/Items/SoulCores/RuneFirePerfect",
  "Perfect Essence of Abrasion": "Metadata/Items/Currency/CurrencyPerfectEssencePhysical",
  "Perfect Essence of Alacrity": "Metadata/Items/Currency/CurrencyPerfectEssenceSpeedCaster",
  "Perfect Essence of Battle": "Metadata/Items/Currency/CurrencyPerfectEssenceAttack",
  "Perfect Essence of Command": "Metadata/Items/Currency/CurrencyPerfectEssenceAlly",
  "Perfect Essence of Electricity": "Metadata/Items/Currency/CurrencyPerfectEssenceLightning",
  "Perfect Essence of Enhancement": "Metadata/Items/Currency/CurrencyPerfectEssenceDefences",
  "Perfect Essence of Flames": "Metadata/Items/Currency/CurrencyPerfectEssenceFire",
  "Perfect Essence of Grounding": "Metadata/Items/Currency/CurrencyPerfectEssenceLightningResist",
  "Perfect Essence of Haste": "Metadata/Items/Currency/CurrencyPerfectEssenceSpeed",
  "Perfect Essence of Ice": "Metadata/Items/Currency/CurrencyPerfectEssenceCold",
  "Perfect Essence of Insulation": "Metadata/Items/Currency/CurrencyPerfectEssenceFireResist",
  "Perfect Essence of Opulence": "Metadata/Items/Currency/CurrencyPerfectEssenceRarity",
  "Perfect Essence of Ruin": "Metadata/Items/Currency/CurrencyPerfectEssenceChaos",
  "Perfect Essence of Seeking": "Metadata/Items/Currency/CurrencyPerfectEssenceCritical",
  "Perfect Essence of Sorcery": "Metadata/Items/Currency/CurrencyPerfectEssenceCaster",
  "Perfect Essence of Thawing": "Metadata/Items/Currency/CurrencyPerfectEssenceColdResist",
  "Perfect Essence of the Body": "Metadata/Items/Currency/CurrencyPerfectEssenceLife",
  "Perfect Essence of the Infinite": "Metadata/Items/Currency/CurrencyPerfectEssenceAttribute",
  "Perfect Essence of the Mind": "Metadata/Items/Currency/CurrencyPerfectEssenceMana",
  "Perfect Exalted Orb": "Metadata/Items/Currency/CurrencyAddModToRare3",
  "Perfect Flux": "Metadata/Items/Currency/CurrencyUpgradeInherentTo20",
  "Perfect Glacial Rune": "Metadata/Items/SoulCores/RuneColdPerfect",
  "Perfect Inspiration Rune": "Metadata/Items/SoulCores/RuneManaRecoveryPerfect",
  "Perfect Iron Rune": "Metadata/Items/SoulCores/RuneEnhancePerfect",
  "Perfect Jeweller's Orb": "Metadata/Items/Currency/CurrencyAddSkillGemSocket5",
  "Perfect Mind Rune": "Metadata/Items/SoulCores/RuneManaPerfect",
  "Perfect Orb of Augmentation": "Metadata/Items/Currency/CurrencyAddModToMagic3",
  "Perfect Orb of Transmutation": "Metadata/Items/Currency/CurrencyUpgradeToMagic3",
  "Perfect Rebirth Rune": "Metadata/Items/SoulCores/RuneLifeRecoveryPerfect",
  "Perfect Regal Orb": "Metadata/Items/Currency/CurrencyUpgradeMagicToRare3",
  "Perfect Resolve Rune": "Metadata/Items/SoulCores/RuneIntelligencePerfect",
  "Perfect Robust Rune": "Metadata/Items/SoulCores/RuneStrengthPerfect",
  "Perfect Stone Rune": "Metadata/Items/SoulCores/RuneStunPerfect",
  "Perfect Storm Rune": "Metadata/Items/SoulCores/RuneLightningPerfect",
  "Perfect Vision Rune": "Metadata/Items/SoulCores/RuneAccuracyPerfect",
  "Perfect Ward Rune": "Metadata/Items/SoulCores/RuneWard1Perfect",
  "Potent Liquid Contempt": "Metadata/Items/Currency/EndgameDistilledEmotion3",
  "Potent Liquid Ferocity": "Metadata/Items/Currency/EndgameDistilledEmotion2",
  "Potent Liquid Melancholy": "Metadata/Items/Currency/EndgameDistilledEmotion1",
  "Preserved Collarbone": "Metadata/Items/Currency/AbyssalBenchTicketJewellery",
  "Preserved Cranium": "Metadata/Items/Currency/AbyssalBenchTicketJewel",
  "Preserved Jawbone": "Metadata/Items/Currency/AbyssalBenchTicketWeapon",
  "Preserved Rib": "Metadata/Items/Currency/AbyssalBenchTicketArmour",
  "Preserved Vertebrae": "Metadata/Items/Currency/AbyssalBenchTicketWaystone",
  "Primate Idol": "Metadata/Items/SoulCores/TalismanMonkey",
  "Prismatic Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy7",
  "Protective Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy3",
  "Prototype Seventeen": "Metadata/Items/Gem/SupportGemPrototypeSeventeen",
  "Quipolatl's Soul Core of Flow": "Metadata/Items/SoulCores/SoulCoreSpecial5",
  "Quipolatl's Thesis": "Metadata/Items/SoulCores/ThesisOfExperiments",
  "Rabbit Idol": "Metadata/Items/SoulCores/TalismanRabbit",
  "Rakiata's Flow": "Metadata/Items/Gem/SupportGemRakiatasFlow",
  "Ratha's Assault": "Metadata/Items/Gem/SupportGemCombatReload",
  "Raven-Touched Shard": "Metadata/Items/SoulCores/AugmentAnoint",
  "Raven's Reflection": "Metadata/Items/Currency/Delirium/DeliriumPinnacleKey",
  "Raw Bloodstone": "Metadata/Items/Currency/ConquerorsReforgeJewel",
  "Reaver Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityAttack",
  "Rebirth Rune": "Metadata/Items/SoulCores/RuneLifeRecovery",
  "Refined Adaptive Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityAttribute",
  "Refined Carapace Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityDefences",
  "Refined Chayula's Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityChaos",
  "Refined Esh's Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityLightning",
  "Refined Flesh Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityLife",
  "Refined Necrotic Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityMinion",
  "Refined Neural Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityMana",
  "Refined Reaver Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityAttack",
  "Refined Sibilant Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityCaster",
  "Refined Skittering Catalyst": "Metadata/Items/Currency/CurrencyJewelQualitySpeed",
  "Refined Tul's Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityCold",
  "Refined Uul-Netol's Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityPhysical",
  "Refined Xoph's Catalyst": "Metadata/Items/Currency/CurrencyJewelQualityFire",
  "Regal Orb": "Metadata/Items/Currency/CurrencyUpgradeMagicToRare",
  "Regal Shard": "Metadata/Items/Currency/CurrencyUpgradeMagicToRareShard",
  "Resolve Rune": "Metadata/Items/SoulCores/RuneIntelligence",
  "Revered Starlit Ore": "Metadata/Items/Currency/CurrencyVerisiumOreUniqueTheUnleashed",
  "Rigwald's Ferocity": "Metadata/Items/Gem/SupportGemRigwaldsFerocity",
  "Ritualistic Reliquary Key": "Metadata/Items/MapFragments/VaultKeyRitual",
  "Robust Rune": "Metadata/Items/SoulCores/RuneStrength",
  "Romira's Requital": "Metadata/Items/Gem/SupportGemRomirasRequital",
  "Rune of Accumulation": "Metadata/Items/SoulCores/RuneOfTheAncients19",
  "Rune of Confrontation": "Metadata/Items/SoulCores/RuneOfTheAncients26",
  "Rune of Consistency": "Metadata/Items/SoulCores/RuneOfTheAncients23",
  "Rune of Culmination": "Metadata/Items/SoulCores/RuneOfTheAncients17",
  "Rune of Foundations": "Metadata/Items/SoulCores/RuneOfTheAncients20",
  "Rune of Liberation": "Metadata/Items/SoulCores/RuneOfTheAncients16",
  "Rune of Reach": "Metadata/Items/SoulCores/RuneOfTheAncients24",
  "Rune of Renown": "Metadata/Items/SoulCores/RuneOfTheAncients18",
  "Rune of the Blossom": "Metadata/Items/SoulCores/RuneOfTheAncients22",
  "Rune of the Hunt": "Metadata/Items/SoulCores/RuneOfTheAncients15",
  "Rune of the Prism": "Metadata/Items/SoulCores/RuneOfTheAncients21",
  "Rune of Vital Flame": "Metadata/Items/SoulCores/RuneOfTheAncients25",
  "Rune of Vitality": "Metadata/Items/SoulCores/RuneOfTheAncients14",
  "Runic Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy1",
  "Sacred Bloom": "Metadata/Items/MapFragments/CurrencyWildwoodFragment",
  "Sanguine Iron": "Metadata/Items/Currency/ConquerorsReforgeWeapon",
  "Saqawal's Rune of Erosion": "Metadata/Items/SoulCores/RuneSpecial12",
  "Saqawal's Rune of Memory": "Metadata/Items/SoulCores/RuneSpecial11",
  "Saqawal's Rune of the Sky": "Metadata/Items/SoulCores/RuneSpecial6",
  "Scarlet Hide": "Metadata/Items/Currency/ConquerorsReforgeArmourLow",
  "Scroll of Wisdom": "Metadata/Items/Currency/CurrencyIdentification",
  "Seraph's Heart": "Metadata/Items/Gem/SupportGemSeraphsHeart",
  "Serle's Triumph": "Metadata/Items/SoulCores/RuneWarpingAdditionalSuffix",
  "Sevira's Devotion": "Metadata/Items/Gems/SupportGemSevirasDevotion",
  "Sevira's First Signet": "Metadata/Items/Currency/Conquerors/EzomyteKey",
  "Sevira's Malice": "Metadata/Items/Gems/SupportGemSevirasMalice",
  "Sevira's Second Signet": "Metadata/Items/Currency/Conquerors/MarakethKey",
  "Sevira's Third Signet": "Metadata/Items/Currency/Conquerors/KaruiKey",
  "Shattered Triskelion": "Metadata/Items/Currency/Expedition/ExpeditionPinnacleKeyShard",
  "Sibilant Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityCaster",
  "Silas' Hunger": "Metadata/Items/Gems/SupportGemSilasHunger",
  "Simulacrum": "Metadata/Items/MapFragments/CurrencyAfflictionFragment",
  "Simulacrum Splinter": "Metadata/Items/Currency/CurrencyAfflictionShard",
  "Sin's Lament": "Metadata/Items/Gem/SupportGemFreezefork",
  "Sione's Temper": "Metadata/Items/Gem/SupportGemWildshardsThree",
  "Skittering Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualitySpeed",
  "Snake Idol": "Metadata/Items/SoulCores/TalismanSnake",
  "Solerai's Spite": "Metadata/Items/Gems/SupportGemSoleraisSpite",
  "Soul Core of Atmohua": "Metadata/Items/SoulCores/SoulCoreStrength",
  "Soul Core of Azcapa": "Metadata/Items/SoulCores/SoulCoreLight",
  "Soul Core of Cholotl": "Metadata/Items/SoulCores/SoulCoreDexterity",
  "Soul Core of Citaqualotl": "Metadata/Items/SoulCores/SoulCoreEnlighten",
  "Soul Core of Jiquani": "Metadata/Items/SoulCores/SoulCoreMaxLife",
  "Soul Core of Opiloti": "Metadata/Items/SoulCores/SoulCoreBleed",
  "Soul Core of Puhuarte": "Metadata/Items/SoulCores/SoulCoreIgnite",
  "Soul Core of Quipolatl": "Metadata/Items/SoulCores/SoulCoreSpeed",
  "Soul Core of Tacati": "Metadata/Items/SoulCores/SoulCoreChaos",
  "Soul Core of Ticaba": "Metadata/Items/SoulCores/SoulCoreCrit",
  "Soul Core of Topotante": "Metadata/Items/SoulCores/SoulCoreElemental",
  "Soul Core of Tzamoto": "Metadata/Items/SoulCores/SoulCoreFreeze",
  "Soul Core of Xopec": "Metadata/Items/SoulCores/SoulCoreShock",
  "Soul Core of Zalatl": "Metadata/Items/SoulCores/SoulCoreMaxMana",
  "Soul Core of Zantipi": "Metadata/Items/SoulCores/SoulCoreIntelligence",
  "Sovereign Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy9",
  "Sovereign Iron": "Metadata/Items/Currency/ConquerorsReforgeWeaponHigh",
  "Stag Idol": "Metadata/Items/SoulCores/TalismanStag",
  "Starlit Ore": "Metadata/Items/Currency/CurrencyVerisiumOreUniqueSerlesGrit",
  "Stoat Idol": "Metadata/Items/SoulCores/IdolStoat",
  "Stone Rune": "Metadata/Items/SoulCores/RuneStun",
  "Storm Rune": "Metadata/Items/SoulCores/RuneLightning",
  "Styrn's Ferocity": "Metadata/Items/Gem/SupportGemStyrnsFerocity",
  "Styrn's Mountain": "Metadata/Items/Gem/SupportGemStyrnsMountain",
  "Swift Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy5",
  "Tacati's Ire": "Metadata/Items/Gem/SupportGemTacatisIre",
  "Tacati's Soul Core of Affliction": "Metadata/Items/SoulCores/SoulCoreSpecial12",
  "Tangmazu's Reliquary Key": "Metadata/Items/MapFragments/VaultKeyDelirium",
  "Tangmazu's Thurible": "Metadata/Items/Gem/SupportGemTangmazusThurible",
  "Tasalio's Rhythm": "Metadata/Items/Gem/SupportGemTasaliosRhythm",
  "Tawhoa's Tending": "Metadata/Items/Gem/SupportGemHardyTotemsThree",
  "Tecrod's Gaze": "Metadata/Items/SoulCores/TecrodsGaze",
  "Tecrod's Revenge": "Metadata/Items/Gem/SupportGemTecrodsRevenge",
  "Thane Girt's Rune of Wildness": "Metadata/Items/SoulCores/RuneSpecial19",
  "Thane Grannell's Rune of Mastery": "Metadata/Items/SoulCores/RuneSpecial16",
  "Thane Leld's Rune of Spring": "Metadata/Items/SoulCores/RuneSpecial23",
  "Thane Myrk's Rune of Summer": "Metadata/Items/SoulCores/RuneSpecial21",
  "Thaumaturgic Flux (Level 11)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel11",
  "Thaumaturgic Flux (Level 13)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel13",
  "Thaumaturgic Flux (Level 14)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel14",
  "Thaumaturgic Flux (Level 15)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel15",
  "Thaumaturgic Flux (Level 16)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel16",
  "Thaumaturgic Flux (Level 17)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel17",
  "Thaumaturgic Flux (Level 18)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel18",
  "Thaumaturgic Flux (Level 19)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel19",
  "Thaumaturgic Flux (Level 20)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel20",
  "Thaumaturgic Flux (Level 5)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel5",
  "Thaumaturgic Flux (Level 8)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel8",
  "Thaumaturgic Flux (Level 9)": "Metadata/Items/Currency/CurrencySetKalguuranSkillGemLevel9",
  "The Arbiter's Reliquary Key": "Metadata/Items/MapFragments/VaultKeyPinnacle",
  "The Greatwolf's Rune of Claws": "Metadata/Items/SoulCores/RuneSpecial24",
  "The Greatwolf's Rune of Willpower": "Metadata/Items/SoulCores/RuneSpecial25",
  "The Runebinder's Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy12",
  "The Runefather's Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy13",
  "The Trialmaster's Reliquary Key": "Metadata/Items/MapFragments/VaultKeyUltimatum",
  "The Triskelion Reforged": "Metadata/Items/Currency/Expedition/ExpeditionPinnacleKey",
  "Thrud's Might": "Metadata/Items/SoulCores/RuneWarpingDestructionInfluence",
  "Topotante's Soul Core of Dampening": "Metadata/Items/SoulCores/SoulCoreSpecial3",
  "Transcendent Alloy": "Metadata/Items/Currency/CurrencyVerisiumAlloy11",
  "Transmutation Shard": "Metadata/Items/Currency/CurrencyUpgradeToMagicShard",
  "Trickster's Shard": "Metadata/Items/Gem/SupportGemTrickstersShard",
  "Tul's Avalanche": "Metadata/Items/Gem/SupportGemTulsAvalanche",
  "Tul's Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityCold",
  "Tul's Stillness": "Metadata/Items/Gem/SupportGemTulsStillness",
  "Twilight Reliquary Key": "Metadata/Items/MapFragments/VaultKeyWorldDrop",
  "Tzamoto's Soul Core of Ferocity": "Metadata/Items/SoulCores/SoulCoreSpecial6",
  "Uhtred's Augury": "Metadata/Items/Gem/SupportGemUhtredsAugury",
  "Uhtred's Constellation": "Metadata/Items/Gem/SupportGemUhtredsConstellation",
  "Uhtred's Crest of the Chalice": "Metadata/Items/Currency/CurrencyVerisiumMetalUnique3",
  "Uhtred's Exodus": "Metadata/Items/Gem/SupportGemUhtredsExodus",
  "Uhtred's Omen": "Metadata/Items/Gem/SupportGemUhtredsOmen",
  "Uhtred's Rite": "Metadata/Items/Gem/SupportGemUhtredsRite",
  "Uhtred's Saga": "Metadata/Items/Expedition/Expedition2LogbookUhtred",
  "Uhtred's Sidereus": "Metadata/Items/SoulCores/RuneWarpingTimeInfluence",
  "Ulaman's Gaze": "Metadata/Items/SoulCores/UlamansGaze",
  "Uncut Skill Gem (Level 1)": "Metadata/Items/Gems/SkillGemUncut1",
  "Uncut Skill Gem (Level 10)": "Metadata/Items/Gems/SkillGemUncut10",
  "Uncut Skill Gem (Level 11)": "Metadata/Items/Gems/SkillGemUncut11",
  "Uncut Skill Gem (Level 12)": "Metadata/Items/Gems/SkillGemUncut12",
  "Uncut Skill Gem (Level 13)": "Metadata/Items/Gems/SkillGemUncut13",
  "Uncut Skill Gem (Level 14)": "Metadata/Items/Gems/SkillGemUncut14",
  "Uncut Skill Gem (Level 15)": "Metadata/Items/Gems/SkillGemUncut15",
  "Uncut Skill Gem (Level 16)": "Metadata/Items/Gems/SkillGemUncut16",
  "Uncut Skill Gem (Level 17)": "Metadata/Items/Gems/SkillGemUncut17",
  "Uncut Skill Gem (Level 18)": "Metadata/Items/Gems/SkillGemUncut18",
  "Uncut Skill Gem (Level 19)": "Metadata/Items/Gems/SkillGemUncut19",
  "Uncut Skill Gem (Level 2)": "Metadata/Items/Gems/SkillGemUncut2",
  "Uncut Skill Gem (Level 20)": "Metadata/Items/Gems/SkillGemUncut20",
  "Uncut Skill Gem (Level 3)": "Metadata/Items/Gems/SkillGemUncut3",
  "Uncut Skill Gem (Level 4)": "Metadata/Items/Gems/SkillGemUncut4",
  "Uncut Skill Gem (Level 5)": "Metadata/Items/Gems/SkillGemUncut5",
  "Uncut Skill Gem (Level 6)": "Metadata/Items/Gems/SkillGemUncut6",
  "Uncut Skill Gem (Level 7)": "Metadata/Items/Gems/SkillGemUncut7",
  "Uncut Skill Gem (Level 8)": "Metadata/Items/Gems/SkillGemUncut8",
  "Uncut Skill Gem (Level 9)": "Metadata/Items/Gems/SkillGemUncut9",
  "Uncut Spirit Gem (Level 10)": "Metadata/Items/Gems/ReservationGemUncut10",
  "Uncut Spirit Gem (Level 11)": "Metadata/Items/Gems/ReservationGemUncut11",
  "Uncut Spirit Gem (Level 12)": "Metadata/Items/Gems/ReservationGemUncut12",
  "Uncut Spirit Gem (Level 13)": "Metadata/Items/Gems/ReservationGemUncut13",
  "Uncut Spirit Gem (Level 14)": "Metadata/Items/Gems/ReservationGemUncut14",
  "Uncut Spirit Gem (Level 15)": "Metadata/Items/Gems/ReservationGemUncut15",
  "Uncut Spirit Gem (Level 16)": "Metadata/Items/Gems/ReservationGemUncut16",
  "Uncut Spirit Gem (Level 17)": "Metadata/Items/Gems/ReservationGemUncut17",
  "Uncut Spirit Gem (Level 18)": "Metadata/Items/Gems/ReservationGemUncut18",
  "Uncut Spirit Gem (Level 19)": "Metadata/Items/Gems/ReservationGemUncut19",
  "Uncut Spirit Gem (Level 20)": "Metadata/Items/Gems/ReservationGemUncut20",
  "Uncut Spirit Gem (Level 4)": "Metadata/Items/Gems/ReservationGemUncut4",
  "Uncut Spirit Gem (Level 5)": "Metadata/Items/Gems/ReservationGemUncut5",
  "Uncut Spirit Gem (Level 6)": "Metadata/Items/Gems/ReservationGemUncut6",
  "Uncut Spirit Gem (Level 7)": "Metadata/Items/Gems/ReservationGemUncut7",
  "Uncut Spirit Gem (Level 8)": "Metadata/Items/Gems/ReservationGemUncut8",
  "Uncut Spirit Gem (Level 9)": "Metadata/Items/Gems/ReservationGemUncut9",
  "Uncut Support Gem (Level 1)": "Metadata/Items/Gems/SupportGemUncut1",
  "Uncut Support Gem (Level 2)": "Metadata/Items/Gems/SupportGemUncut2",
  "Uncut Support Gem (Level 3)": "Metadata/Items/Gems/SupportGemUncut3",
  "Uncut Support Gem (Level 4)": "Metadata/Items/Gems/SupportGemUncut4",
  "Uncut Support Gem (Level 5)": "Metadata/Items/Gems/SupportGemUncut5",
  "Undying Hide": "Metadata/Items/Currency/ConquerorsReforgeArmourHigh",
  "Uromoti's Soul Core of Attenuation": "Metadata/Items/SoulCores/SoulCoreSpecial7",
  "Uruk's Smelting": "Metadata/Items/Gems/SupportGemUruksSmelting",
  "Uul-Netol's Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityPhysical",
  "Uul-Netol's Embrace": "Metadata/Items/Gem/SupportGemUulNetolsEmbrace",
  "Vaal Arcanist's Infuser": "Metadata/Items/Currency/CurrencyIncursionCasterWeaponQuality",
  "Vaal Armourer's Infuser": "Metadata/Items/Currency/CurrencyIncursionWeaponOrArmourQualityHigh",
  "Vaal Blacksmith's Infuser": "Metadata/Items/Currency/CurrencyIncursionMartialWeaponQuality",
  "Vaal Catalysing Infuser": "Metadata/Items/Currency/CurrencyIncursionJewelleryQuality",
  "Vaal Cultivation Orb": "Metadata/Items/Currency/CurrencyIncursionMutateUnique",
  "Vaal Orb": "Metadata/Items/Currency/CurrencyCorrupt",
  "Vaal Siphoner": "Metadata/Items/Currency/CurrencyIncursionVaalIncubator",
  "Varashta's Blessing": "Metadata/Items/Gem/SupportGemVarashtasBlessing",
  "Venerable Starlit Ore": "Metadata/Items/Currency/CurrencyVerisiumOreUniqueEyesOfTheRunefather",
  "Veridical Starlit Ore": "Metadata/Items/Currency/CurrencyVerisiumOreUniqueEventidePetals",
  "Verisium": "Metadata/Items/Currency/CurrencyVerisiumMetal1",
  "Vermilion Gold": "Metadata/Items/Currency/ConquerorsReforgeJewelleryLow",
  "Victorious Fate": "Metadata/Items/Ultimatum/TrialmasterKey3",
  "Vilenta's Propulsion": "Metadata/Items/Gems/SupportGemVilentasPropulsion",
  "Viridi's Lead": "Metadata/Items/Gems/SupportGemLineageViridisLead",
  "Vision Rune": "Metadata/Items/SoulCores/RuneAccuracy",
  "Void Flux": "Metadata/Items/Currency/CurrencyArcaneFluxChaos",
  "Vorana's Carnage": "Metadata/Items/SoulCores/RuneWarpingBerserkerInfluence",
  "Vorana's Crest of the Scythe": "Metadata/Items/Currency/CurrencyVerisiumMetalUnique2",
  "Vorana's Saga": "Metadata/Items/Expedition/Expedition2LogbookVorana",
  "Vorana's Siege": "Metadata/Items/Gem/SupportGemVoranasSiege",
  "Vruun's Aftermath": "Metadata/Items/Gem/SupportGemVruunsAftermath",
  "Vruun's Inevitability": "Metadata/Items/Gem/SupportGemVruunsInevitability",
  "Ward Rune": "Metadata/Items/SoulCores/RuneWard1Normal",
  "Warding Rune of Annihilation": "Metadata/Items/SoulCores/RuneWardSpecial16",
  "Warding Rune of Armature": "Metadata/Items/SoulCores/RuneWardSpecial18",
  "Warding Rune of Bodyguards": "Metadata/Items/SoulCores/RuneWardSpecial23",
  "Warding Rune of Courage": "Metadata/Items/SoulCores/RuneWardSpecial9",
  "Warding Rune of Desperation": "Metadata/Items/SoulCores/RuneWardSpecial4",
  "Warding Rune of Disintegration": "Metadata/Items/SoulCores/RuneWardSpecial3",
  "Warding Rune of Equinox": "Metadata/Items/SoulCores/RuneWardSpecial20",
  "Warding Rune of Glancing": "Metadata/Items/SoulCores/RuneWardSpecial13",
  "Warding Rune of Heart": "Metadata/Items/SoulCores/RuneWardSpecial14",
  "Warding Rune of Hollowing": "Metadata/Items/SoulCores/RuneWardSpecial24",
  "Warding Rune of Nourishment": "Metadata/Items/SoulCores/RuneWardSpecial15",
  "Warding Rune of Obsession": "Metadata/Items/SoulCores/RuneWardSpecial19",
  "Warding Rune of Protection": "Metadata/Items/SoulCores/RuneWardSpecial2",
  "Warding Rune of Reinforcement": "Metadata/Items/SoulCores/RuneWardSpecial1",
  "Warding Rune of Salvaging": "Metadata/Items/SoulCores/RuneWardSpecial21",
  "Warding Rune of Stability": "Metadata/Items/SoulCores/RuneWardSpecial10",
  "Warding Rune of Symbiosis": "Metadata/Items/SoulCores/RuneWardSpecial8",
  "Warding Starlit Ore": "Metadata/Items/Currency/CurrencyVerisiumOreUniqueStolvarheim",
  "Weathered Crisis Fragment": "Metadata/Items/Pinnacle/BurningMonolithKey3",
  "Wolf Idol": "Metadata/Items/SoulCores/TalismanWolf",
  "Xesht's Reliquary Key": "Metadata/Items/MapFragments/VaultKeyBreach",
  "Xibaqua's Rending": "Metadata/Items/Gem/SupportGemXibaquasRending",
  "Xipocado's Soul Core of Dominion": "Metadata/Items/SoulCores/SoulCoreSpecial15",
  "Xopec's Soul Core of Power": "Metadata/Items/SoulCores/SoulCoreSpecial10",
  "Xoph's Catalyst": "Metadata/Items/Currency/CurrencyJewelleryQualityFire",
  "Xoph's Pyre": "Metadata/Items/Gem/SupportGemXophsPyre",
  "Yaomac's Orb of Sacrifice": "Metadata/Items/Currency/CurrencyIncursionMutateCorruptionEnchantWeapon",
  "Yugul's Orb of Sacrifice": "Metadata/Items/Currency/CurrencyIncursionMutateCorruptionEnchantJewel",
  "Zalatl's Soul Core of Insulation": "Metadata/Items/SoulCores/SoulCoreSpecial2",
  "Zarokh's Refrain": "Metadata/Items/Gem/SupportGemZarokhsRefrain",
  "Zarokh's Reliquary Key: Against the Darkness": "Metadata/Items/MapFragments/VaultKeySanctumRelic2",
  "Zarokh's Reliquary Key: Sekhema's Resolve": "Metadata/Items/MapFragments/VaultKeySanctumRelic5",
  "Zarokh's Reliquary Key: Temporalis": "Metadata/Items/MapFragments/VaultKeySanctumRelic6",
  "Zarokh's Revolt": "Metadata/Items/Gems/SupportGemZarokhsRevolt",
  "Zerphi's Infamy": "Metadata/Items/Gem/SupportGemZerphisLegacy",
};
