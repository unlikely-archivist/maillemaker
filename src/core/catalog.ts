// Pure supplier catalog query, known jump-ring color browser, availability checks, and multi-supplier shopping/cost math.
import catalogData from "../../data/supplier-catalog.json" with { type: "json" };
import { hexToRgb, labDist2, rgbToLab } from "./color.ts";
import type { ColorCount } from "./counts.ts";
import { getMetal, METALS, type MetalId } from "./metals.ts";
import { colorKey, EMPTY, type PaletteColor, type Pattern } from "./pattern.ts";
import { RING_SIZES, ringSizeId, tryFindRingSize, type RingSize } from "./ring-sizes.ts";

export type Currency = "USD" | "CAD" | "EUR" | "AUD";

export interface SupplierInfo {
  id: string;
  short: string;
  name: string;
  region: string;
  currency: Currency;
  gaugeSystem: string;
  website: string;
  notes?: string;
}

export interface CatalogOffer {
  supplier: string;
  metal: MetalId;
  ringSize: string;
  match: "exact" | "close-awg" | "close-mm";
  supplierSize: string;
  colors: string[];
  finish?: string;
  price: number | null;
  currency: Currency;
  packType: "rings" | "oz" | "ozt";
  packQty: number;
  ringsPerPack: number;
  ringsPerPackEstimated: boolean;
  url: string;
  sku?: string;
}

export interface SupplierCatalog {
  version: number;
  scrapedAt: string;
  usdRates: Record<Currency, number>;
  suppliers: SupplierInfo[];
  colors: Record<string, string>;
  offers: CatalogOffer[];
}

export const SUPPLIER_CATALOG: SupplierCatalog = catalogData as SupplierCatalog;

const SUPPLIER_BY_ID = new Map<string, SupplierInfo>(SUPPLIER_CATALOG.suppliers.map((s) => [s.id, s]));

export function getSupplier(id: string): SupplierInfo | undefined {
  return SUPPLIER_BY_ID.get(id);
}

export function toUsd(amount: number, currency: Currency): number {
  return amount * (SUPPLIER_CATALOG.usdRates[currency] ?? 1);
}

export function formatMoney(amount: number, currency: Currency = "USD"): string {
  const sym = currency === "EUR" ? "€" : currency === "CAD" ? "CA$" : currency === "AUD" ? "A$" : "$";
  return `${sym}${amount.toFixed(2)}`;
}

export interface KnownColorEntry {
  name: string;
  hex: string;
  metal: MetalId;
  /** Suppliers stocking this exact color + metal in the requested ring size (exact or close AWG/mm) */
  suppliersInSize: string[];
  /** All suppliers stocking this color + metal across any ring size */
  suppliersAnySize: string[];
  /** Best (lowest est. USD per ring) offer for this ring size, if stocked */
  bestOffer?: CatalogOffer;
}

const COLOR_ALIASES: Record<string, string[]> = {
  silver: ["Bright Aluminum", "Silver", "Frost Silver", "Sterling Silver", "Stainless Steel"],
  "bright aluminum": ["Bright Aluminum", "Silver"],
  "bright silver": ["Bright Aluminum", "Silver", "Frost Silver"],
  black: ["Black", "Blackened Steel"],
  red: ["Red", "Crimson"],
  orange: ["Orange"],
  yellow: ["Yellow", "Gold"],
  gold: ["Gold", "Jeweler's Brass", "Champagne"],
  blue: ["Blue", "Royal Blue", "Cobalt Blue", "Sky Blue", "Navy Blue"],
  green: ["Green", "Kelly Green", "Emerald", "Forest Green"],
  purple: ["Purple", "Violet"],
  pink: ["Pink", "Hot Pink", "Bubblegum Pink", "Rose"],
  teal: ["Teal", "Turquoise"],
  grey: ["Titanium Grey", "Stormy Gray", "Gunmetal"],
  gray: ["Titanium Grey", "Stormy Gray", "Gunmetal"],
  copper: ["Copper", "Copper Anodized"],
  brass: ["Jeweler's Brass", "Gold"],
  bronze: ["Bronze"],
  "stainless steel": ["Stainless Steel"],
  steel: ["Stainless Steel"],
  "sterling silver": ["Sterling Silver", "Argentium Silver"],
  titanium: ["Titanium"],
  niobium: ["Niobium"],
};

/** Resolve a palette swatch to candidate canonical color names in the supplier catalog. */
export function resolveCatalogColorNames(c: PaletteColor): string[] {
  if (c.catalogColor) return [c.catalogColor];
  const raw = c.name.trim();
  if (SUPPLIER_CATALOG.colors[raw]) return [raw];
  const exactCi = Object.keys(SUPPLIER_CATALOG.colors).find((k) => k.toLowerCase() === raw.toLowerCase());
  if (exactCi) return [exactCi];
  const alias = COLOR_ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  return [raw];
}

/** Infer the intended metal for a palette color when `c.metal` isn't explicitly set. */
export function inferColorMetal(c: PaletteColor, defaultMetal?: MetalId): MetalId {
  if (c.metal) return c.metal;
  const low = c.name.trim().toLowerCase();
  if (low === "bright aluminum" || low === "bright silver") return "bright-aluminum";
  if (low.includes("stainless") || low === "steel" || low === "blackened steel") return "stainless-steel";
  if (low.includes("sterling")) return "sterling-silver";
  if (low.includes("argentium")) return "argentium-silver";
  if (low.includes("gold filled")) return "gold-filled";
  if (low === "copper" || low === "antiqued copper") return "copper";
  if (low.includes("brass")) return "brass";
  if (low === "bronze") return "bronze";
  if (low === "titanium") return "titanium";
  if (low === "niobium") return "niobium";
  if (low === "silver") {
    return defaultMetal && defaultMetal !== "anodized-aluminum" ? defaultMetal : "bright-aluminum";
  }
  return defaultMetal ?? "anodized-aluminum";
}

/** List all known jump-ring colors for a given metal (or all metals) with availability for `ringSize`. */
export function knownColorsFor(ringSize: string, metalFilter?: MetalId | "all"): KnownColorEntry[] {
  const map = new Map<string, KnownColorEntry>();
  const allowedMetals = metalFilter && metalFilter !== "all" ? new Set<MetalId>([metalFilter]) : new Set<MetalId>(METALS.map((m) => m.id));

  for (const offer of SUPPLIER_CATALOG.offers) {
    if (!allowedMetals.has(offer.metal)) continue;
    for (const colorName of offer.colors) {
      const key = `${offer.metal}|${colorName}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          name: colorName,
          hex: SUPPLIER_CATALOG.colors[colorName] ?? getMetal(offer.metal).defaultHex,
          metal: offer.metal,
          suppliersInSize: [],
          suppliersAnySize: [],
        };
        map.set(key, entry);
      }
      if (!entry.suppliersAnySize.includes(offer.supplier)) entry.suppliersAnySize.push(offer.supplier);
      if (offer.ringSize === ringSize) {
        if (!entry.suppliersInSize.includes(offer.supplier)) entry.suppliersInSize.push(offer.supplier);
        if (isBetterOffer(offer, entry.bestOffer)) entry.bestOffer = offer;
      }
    }
  }

  return [...map.values()].sort((a, b) => {
    const aAvail = a.suppliersInSize.length > 0 ? 1 : 0;
    const bAvail = b.suppliersInSize.length > 0 ? 1 : 0;
    if (aAvail !== bAvail) return bAvail - aAvail;
    if (b.suppliersInSize.length !== a.suppliersInSize.length) return b.suppliersInSize.length - a.suppliersInSize.length;
    return a.name.localeCompare(b.name);
  });
}

export interface SizedColorEntry extends KnownColorEntry {
  /** Which of the requested ring sizes sell this color, in the order asked. */
  soldIn: string[];
  /** Suppliers selling it in every requested size. */
  suppliersInAll: string[];
}

/**
 * Known colors with availability across several ring sizes, e.g. the large and small rings of a Japanese sheet.
 * Colors sold in every size come first. Supplier lists are for the first size.
 */
export function knownColorsForSizes(sizes: string[], metalFilter?: MetalId | "all"): SizedColorEntry[] {
  const [first, ...rest] = sizes;
  const others = rest.map((size) => new Map(knownColorsFor(size, metalFilter).map((e) => [`${e.metal}|${e.name}`, e])));
  return knownColorsFor(first, metalFilter)
    .map((e) => {
      const key = `${e.metal}|${e.name}`;
      const soldIn = e.suppliersInSize.length ? [first] : [];
      let suppliersInAll = e.suppliersInSize;
      others.forEach((m, i) => {
        const o = m.get(key);
        if (o?.suppliersInSize.length) soldIn.push(rest[i]);
        suppliersInAll = suppliersInAll.filter((id) => o?.suppliersInSize.includes(id));
      });
      return { ...e, soldIn, suppliersInAll };
    })
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e.soldIn.length - a.e.soldIn.length || a.i - b.i)
    .map(({ e }) => e);
}

/**
 * The ring color sold in `ringSize` and `metal` that looks most like `hex`, as a palette entry whose name and
 * catalog color are the real ring's, so the shopping list buys it. Null when nothing is sold there.
 */
export function nearestStockedColor(hex: string, ringSize: string | string[], metal: MetalId = "anodized-aluminum"): PaletteColor | null {
  const stocked = stockedRingColors(ringSize, metal);
  if (!stocked.length) return null;
  const lab = rgbToLab(hexToRgb(hex));
  return stocked.reduce((best, c) => (labDist2(lab, rgbToLab(hexToRgb(c.hex))) < labDist2(lab, rgbToLab(hexToRgb(best.hex))) ? c : best));
}

/** Catalog colors that can be bought in `ringSize` and `metal`, as palette entries. Given several sizes, only colors sold in all of them. */
export function stockedRingColors(ringSize: string | string[], metal: MetalId = "anodized-aluminum"): PaletteColor[] {
  const [first, ...rest] = Array.isArray(ringSize) ? ringSize : [ringSize];
  const alsoIn = rest.map((size) => new Set(knownColorsFor(size, metal).filter((e) => e.suppliersInSize.length > 0).map((e) => e.name)));
  return knownColorsFor(first, metal)
    .filter((e) => e.suppliersInSize.length > 0 && alsoIn.every((names) => names.has(e.name)))
    .map((e) => ({ name: e.name, hex: e.hex, metal: e.metal, catalogColor: e.name }));
}

function isBetterOffer(a: CatalogOffer, b?: CatalogOffer): boolean {
  if (!b) return true;
  if (a.match === "exact" && b.match !== "exact") return true;
  if (b.match === "exact" && a.match !== "exact") return false;
  if (a.price !== null && b.price === null) return true;
  if (a.price === null && b.price !== null) return false;
  if (a.price !== null && b.price !== null) {
    const aPer = toUsd(a.price, a.currency) / Math.max(1, a.ringsPerPack);
    const bPer = toUsd(b.price, b.currency) / Math.max(1, b.ringsPerPack);
    return aPer < bPer;
  }
  return false;
}

/** Find all supplier offers for a palette color in a ring size, only in the metal its weight and label are based on. */
export function offersForColor(c: PaletteColor, ringSize: string, defaultMetal: MetalId = "anodized-aluminum"): CatalogOffer[] {
  const targetMetal = inferColorMetal(c, defaultMetal);
  const find = (names: string[]) =>
    SUPPLIER_CATALOG.offers.filter((o) => o.ringSize === ringSize && o.metal === targetMetal && names.some((n) => o.colors.includes(n)));
  let list = find(resolveCatalogColorNames(c));
  // a plain "Silver" or "Black" on a steel or sterling sheet is sold under that metal's own name
  if (!list.length && !c.metal && targetMetal !== "anodized-aluminum") list = find(COLOR_ALIASES[c.name.trim().toLowerCase()] ?? []);
  return list.sort((a, b) => (isBetterOffer(a, b) ? -1 : 1));
}

/** Identifies one listing. A shop can sell the same color in more than one finish, each with its own page. */
export function offerKey(o: CatalogOffer): string {
  return `${o.supplier}|${o.finish ?? ""}|${o.supplierSize}|${o.url}`;
}

export interface ColorAvailabilityIssue {
  colorIndex: number;
  name: string;
  hex: string;
  metal: MetalId;
  stockedInTarget: boolean;
  supplierShorts: string[];
  alternativeSizes: string[]; // nearby ring sizes that DO stock this color
}

/** Check which colors currently painted on `p` are stocked in `targetRingSize`, and suggest nearby sizes if any aren't. */
export function checkPatternAvailability(
  p: Pattern,
  targetRingSize: string,
  defaultMetal: MetalId = "anodized-aluminum",
  colors?: Iterable<number>, // palette indices to check; the large (or E4-1) rings' colors by default
): ColorAvailabilityIssue[] {
  const used = new Set<number>(colors);
  if (!colors) for (const r of p.rings) if (r !== EMPTY) used.add(r);
  // Suggest the closest sizes first: nearest inside diameter and wire to the one asked for.
  const target = tryFindRingSize(targetRingSize);
  const closeness = (s: RingSize) => (target ? Math.abs(s.idMm - target.idMm) + 2 * Math.abs(s.wireMm - target.wireMm) : 0);
  const allSizeIds = [...RING_SIZES].sort((a, b) => closeness(a) - closeness(b)).map(ringSizeId);

  const out: ColorAvailabilityIssue[] = [];
  for (const idx of [...used].sort((a, b) => a - b)) {
    const c = p.palette[idx];
    if (!c) continue;
    const metal = inferColorMetal(c, defaultMetal);
    const offers = offersForColor(c, targetRingSize, defaultMetal);
    const shorts = [...new Set(offers.map((o) => getSupplier(o.supplier)?.short ?? o.supplier.toUpperCase()))];
    const altSizes: string[] = [];
    if (offers.length === 0) {
      for (const sz of allSizeIds) {
        if (sz === targetRingSize) continue;
        if (offersForColor(c, sz, defaultMetal).length > 0) altSizes.push(sz);
      }
    }
    out.push({
      colorIndex: idx,
      name: c.name,
      hex: c.hex,
      metal,
      stockedInTarget: offers.length > 0,
      supplierShorts: shorts,
      alternativeSizes: altSizes.slice(0, 4),
    });
  }
  return out;
}

export interface ShoppingLineItem {
  colorIndex: number;
  ringSize: string;
  sizeLabel: string; // "" with one ring size, "Large rings" / "Small rings" for Japanese weaves
  prefKey: string; // key into preferredOffers / priceOverrides
  name: string;
  hex: string;
  metal: MetalId;
  ringsToBuy: number;
  offers: CatalogOffer[];
  selectedOffer: CatalogOffer | null;
  packsNeeded: number;
  packPriceOverride?: number;
  estimatedNativeCost: number | null;
  estimatedUsdCost: number | null;
  currency: Currency;
}

export interface SupplierOrderGroup {
  supplierId: string;
  supplierName: string;
  supplierShort: string;
  region: string;
  currency: Currency;
  website: string;
  items: ShoppingLineItem[];
  nativeSubtotal: number | null;
  usdSubtotal: number | null;
}

export interface ShoppingPlan {
  ringSize: string; // main ring size
  ringSizes: string[];
  lines: ShoppingLineItem[];
  bySupplier: SupplierOrderGroup[];
  unmatched: ShoppingLineItem[];
  totalRingsToBuy: number;
  totalPacks: number;
  estimatedTotalUsd: number;
  hasUnpricedItems: boolean;
  supplierCount: number;
}

/**
 * Compute a non-blocking, multi-supplier shopping plan & cost estimate for the current pattern.
 * Respects optional spare % and per-color listing/price overrides.
 */
export function buildShoppingPlan(
  p: Pattern,
  colorCounts: ColorCount[] | { ringSize: string; label: string; colors: ColorCount[] }[],
  opts: {
    sparePct?: number;
    defaultMetal?: MetalId;
    preferredOffers?: Record<string, string>; // colorKey -> offerKey
    priceOverrides?: Record<string, number>; // colorKey -> custom USD/pack price
  } = {},
): ShoppingPlan {
  const ringSize = p.ringSizes[0];
  const spare = Math.max(0, opts.sparePct ?? 0);
  const defaultMetal = opts.defaultMetal ?? "anodized-aluminum";
  const groups = colorCounts.length && "colors" in colorCounts[0]
    ? (colorCounts as { ringSize: string; label: string; colors: ColorCount[] }[])
    : [{ ringSize, label: "", colors: colorCounts as ColorCount[] }];

  const lines: ShoppingLineItem[] = [];
  for (const [gi, group] of groups.entries()) for (const cc of group.colors) {
    const sw = p.palette[cc.index];
    if (!sw) continue;
    const ringSize = group.ringSize;
    // the main size keeps plain color keys, so choices saved before Japanese weaves still apply
    const prefKey = gi === 0 ? colorKey(sw) : `${ringSize}|${colorKey(sw)}`;
    const metal = inferColorMetal(sw, defaultMetal);
    const ringsToBuy = spare > 0 ? Math.ceil(cc.count * (1 + spare / 100)) : cc.count;
    const offers = offersForColor(sw, ringSize, defaultMetal);

    const preferred = opts.preferredOffers?.[prefKey];
    const selectedOffer =
      (preferred ? offers.find((o) => offerKey(o) === preferred) : undefined) ??
      offers[0] ??
      null;

    const packsNeeded = selectedOffer ? Math.ceil(ringsToBuy / Math.max(1, selectedOffer.ringsPerPack)) : 0;
    const override = opts.priceOverrides?.[prefKey];
    const unitPrice = override !== undefined && override >= 0 ? override : selectedOffer?.price ?? null;
    const currency: Currency = override !== undefined ? "USD" : selectedOffer?.currency ?? "USD";
    const estimatedNativeCost = unitPrice !== null && packsNeeded > 0 ? unitPrice * packsNeeded : null;
    const estimatedUsdCost = estimatedNativeCost !== null ? toUsd(estimatedNativeCost, currency) : null;

    lines.push({
      colorIndex: cc.index,
      ringSize,
      sizeLabel: group.label,
      prefKey,
      name: sw.name,
      hex: sw.hex,
      metal,
      ringsToBuy,
      offers,
      selectedOffer,
      packsNeeded,
      packPriceOverride: override,
      estimatedNativeCost,
      estimatedUsdCost,
      currency,
    });
  }

  const groupMap = new Map<string, SupplierOrderGroup>();
  const unmatched: ShoppingLineItem[] = [];
  let totalRingsToBuy = 0;
  let totalPacks = 0;
  let estimatedTotalUsd = 0;
  let hasUnpricedItems = false;

  for (const line of lines) {
    totalRingsToBuy += line.ringsToBuy;
    if (!line.selectedOffer) {
      unmatched.push(line);
      hasUnpricedItems = true;
      continue;
    }
    totalPacks += line.packsNeeded;
    if (line.estimatedUsdCost !== null) estimatedTotalUsd += line.estimatedUsdCost;
    else hasUnpricedItems = true;

    const sup = getSupplier(line.selectedOffer.supplier);
    const sid = line.selectedOffer.supplier;
    let group = groupMap.get(sid);
    if (!group) {
      group = {
        supplierId: sid,
        supplierName: sup?.name ?? sid.toUpperCase(),
        supplierShort: sup?.short ?? sid.toUpperCase(),
        region: sup?.region ?? "",
        currency: line.currency,
        website: sup?.website ?? line.selectedOffer.url,
        items: [],
        nativeSubtotal: 0,
        usdSubtotal: 0,
      };
      groupMap.set(sid, group);
    }
    group.items.push(line);
    if (line.estimatedNativeCost !== null && group.nativeSubtotal !== null && line.currency === group.currency) {
      group.nativeSubtotal += line.estimatedNativeCost;
    } else if (line.estimatedNativeCost === null) {
      group.nativeSubtotal = null;
    }
    if (line.estimatedUsdCost !== null && group.usdSubtotal !== null) {
      group.usdSubtotal += line.estimatedUsdCost;
    } else if (line.estimatedUsdCost === null) {
      group.usdSubtotal = null;
    }
  }

  const bySupplier = [...groupMap.values()].sort((a, b) => (b.usdSubtotal ?? 0) - (a.usdSubtotal ?? 0));
  return {
    ringSize,
    ringSizes: groups.map((g) => g.ringSize),
    lines,
    bySupplier,
    unmatched,
    totalRingsToBuy,
    totalPacks,
    estimatedTotalUsd,
    hasUnpricedItems,
    supplierCount: bySupplier.length,
  };
}
