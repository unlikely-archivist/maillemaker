// Polite live catalog scraper for chainmaille jump ring suppliers.
// Respects public sitemaps/APIs, maps exact wire gauge standards (SWG vs AWG vs mm) without conflation,
// and writes a compact, dated snapshot to data/supplier-catalog.json.
// Usage: npm run refresh-catalog

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import ringSizesData from "../data/ring-sizes.json" with { type: "json" };

const UA = "MaillemakerCatalogBot/1.0 (+https://erynmontgomery.com/maillemaker/)";

export type MetalId =
  | "anodized-aluminum"
  | "bright-aluminum"
  | "stainless-steel"
  | "copper"
  | "brass"
  | "bronze"
  | "sterling-silver"
  | "argentium-silver"
  | "titanium"
  | "niobium"
  | "gold-filled";

const METAL_DENSITY: Record<MetalId, number> = {
  "anodized-aluminum": 2.70,
  "bright-aluminum": 2.70,
  "stainless-steel": 7.93,
  copper: 8.96,
  brass: 8.53,
  bronze: 8.80,
  "sterling-silver": 10.36,
  "argentium-silver": 10.36,
  titanium: 4.51,
  niobium: 8.57,
  "gold-filled": 8.68, // 14/20 GF = 5% 14k gold over 95% brass core
};

// Exact wire diameters in mm (BS 3737 Imperial SWG & ASTM B258 AWG)
const SWG_MM: Record<number, number> = {
  12: 2.642,
  14: 2.032,
  16: 1.626,
  17: 1.422,
  18: 1.219,
  19: 1.016,
  20: 0.914,
  22: 0.711,
};

const AWG_MM: Record<number, number> = {
  12: 2.053,
  14: 1.628,
  16: 1.291,
  18: 1.024,
  19: 0.912,
  20: 0.812,
  22: 0.644,
};

const FRAC_MM: Record<string, number> = {
  "7/64": (7 / 64) * 25.4,
  "1/8": (1 / 8) * 25.4,
  "9/64": (9 / 64) * 25.4,
  "5/32": (5 / 32) * 25.4,
  "3/16": (3 / 16) * 25.4,
  "7/32": (7 / 32) * 25.4,
  "1/4": (1 / 4) * 25.4,
  "9/32": (9 / 32) * 25.4,
  "5/16": (5 / 16) * 25.4,
  "3/8": (3 / 8) * 25.4,
  "7/16": (7 / 16) * 25.4,
  "1/2": (1 / 2) * 25.4,
};

interface RingSizeRef {
  id: string;
  gauge: string;
  wireMm: number;
  idInch: string;
  idMm: number;
}

const SIZES: RingSizeRef[] = ringSizesData.sizes.map((s) => ({
  ...s,
  id: `${s.gauge} ${s.idInch}"`,
}));

interface SupplierMeta {
  id: string;
  short: string;
  name: string;
  region: string;
  currency: "USD" | "CAD" | "EUR" | "AUD";
  gaugeSystem: string;
  website: string;
  notes?: string;
}

interface CatalogOffer {
  supplier: string;
  metal: MetalId;
  ringSize: string; // canonical Maillemaker ringSizeId
  match: "exact" | "close-awg" | "close-mm";
  matchScore?: number; // internal ranking score (stripped before writing JSON)
  supplierSize: string; // exact size string as sold by the supplier
  colors: string[]; // canonical color names sold on this listing, minus any the shop reports as out of stock (most shops do not report it)
  finish?: "shiny" | "matte" | "bare" | "oxidized" | "enameled" | "anodized";
  price: number | null;
  currency: "USD" | "CAD" | "EUR" | "AUD";
  packType: "rings" | "oz" | "ozt";
  packQty: number; // number of rings, avoirdupois oz (28.35g), or troy oz (31.10g)
  ringsPerPack: number;
  ringsPerPackEstimated: boolean;
  url: string;
  sku?: string;
}

const SUPPLIERS: SupplierMeta[] = [
  { id: "cj", short: "CJ", name: "Chainmail Joe", region: "US", currency: "USD", gaugeSystem: "SWG", website: "https://chainmailjoe.com" },
  { id: "trl", short: "TRL", name: "The Ring Lord", region: "CA/US", currency: "USD", gaugeSystem: "SWG (20g AWG)", website: "https://theringlord.com" },
  { id: "wgm", short: "WGM", name: "Weave Got Maille", region: "US", currency: "USD", gaugeSystem: "AWG", website: "https://weavegotmaille.com", notes: "Sold in AWG; 14 AWG ≈ 16 SWG, 16 AWG is ~6% thicker than 18 SWG." },
  { id: "md", short: "MD", name: "Metal Designz", region: "CA", currency: "CAD", gaugeSystem: "SWG (20g AWG)", website: "https://www.metaldesignz.com" },
  { id: "jd", short: "JD", name: "Joshua Diliberto", region: "US", currency: "USD", gaugeSystem: "SWG & AWG", website: "https://www.joshuadiliberto.com" },
  { id: "tom", short: "TOM", name: "Tom's Ringshop", region: "EU (AT)", currency: "EUR", gaugeSystem: "SWG / mm", website: "https://www.toms-ringshop.at" },
  { id: "qr", short: "QR", name: "The Queen Ring", region: "EU (NL)", currency: "EUR", gaugeSystem: "mm", website: "https://www.thequeenring.com" },
  { id: "um", short: "UM", name: "Urban Maille", region: "US", currency: "USD", gaugeSystem: "AWG", website: "https://www.urbanmaille.com", notes: "Precious metals in AWG." },
  { id: "sc", short: "SC", name: "Spiderchain", region: "US", currency: "USD", gaugeSystem: "AWG", website: "https://www.spiderchain.com", notes: "Precious & base metals in AWG." },
];

// Canonical jump-ring color hexes (used to normalize supplier dye names into a coherent color catalog)
export const COLOR_HEX_MAP: Record<string, string> = {
  // Bare metals
  "Bright Aluminum": "#c9ccd1",
  "Silver": "#c9ccd1",
  "Frost Silver": "#d8dbe0",
  "Stainless Steel": "#adb3bc",
  "Blackened Steel": "#2a2c30",
  "Copper": "#b86b3a",
  "Antiqued Copper": "#6e3e24",
  "Jeweler's Brass": "#c7a13b",
  "Bronze": "#9c7442",
  "Sterling Silver": "#dcdfe4",
  "Argentium Silver": "#e2e5ea",
  "Oxidized Silver": "#404248",
  "Gold Filled": "#d9b44a",
  "Rose Gold Filled": "#d69a82",
  "White Gold Filled": "#d5d8de",
  "Titanium": "#8e949d",
  "Niobium": "#7c828d",

  // Anodized / dyed colors
  "Black": "#161619",
  "Gunmetal": "#494d56",
  "Titanium Grey": "#727780",
  "Stormy Gray": "#5c626d",
  "White": "#eceee8",
  "Red": "#b8181e",
  "Crimson": "#9c1220",
  "Burgundy": "#6b1525",
  "Rose": "#c74868",
  "Pink": "#de6498",
  "Hot Pink": "#d92b7c",
  "Bubblegum Pink": "#eb8bb5",
  "Orange": "#df6214",
  "Copper Anodized": "#b55228",
  "Gold": "#cfa122",
  "Champagne": "#d6be7a",
  "Yellow": "#e8c41c",
  "Lime": "#88c426",
  "Green": "#1c7a32",
  "Kelly Green": "#1a8a38",
  "Emerald": "#10683c",
  "Forest Green": "#1e4d2b",
  "Olive Green": "#556132",
  "Seafoam": "#52b89a",
  "Teal": "#127c7e",
  "Turquoise": "#1aa6b8",
  "Sky Blue": "#52a8e0",
  "Ice Blue": "#94c8e8",
  "Blue": "#1d52c4",
  "Royal Blue": "#183ea8",
  "Cobalt Blue": "#1a3b96",
  "Navy Blue": "#16265c",
  "Indigo": "#382e8a",
  "Purple": "#6b28a8",
  "Violet": "#7c3cc4",
  "Lilac": "#a87ad4",
  "Magenta": "#a81e78",
  "Brown": "#6b4226",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#8243;|&#34;|&rdquo;|&ldquo;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "-")
    .replace(/&#39;|&#8217;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function ringMass(wireMm: number, idMm: number, metal: MetalId): number {
  const volMm3 = (Math.PI ** 2 / 4) * wireMm ** 2 * (idMm + wireMm);
  return (volMm3 / 1000) * METAL_DENSITY[metal];
}

function estimateRingsPerOz(wireMm: number, idMm: number, metal: MetalId, troy = false): number {
  const grams = troy ? 31.1035 : 28.3495;
  return Math.max(1, Math.round(grams / ringMass(wireMm, idMm, metal)));
}

/** Match a supplier's (wireMm, idMm, gaugeSystem) strictly to one of Maillemaker's verified E4-1 sizes. */
function matchRingSize(
  wireMm: number,
  idMm: number,
  gaugeLabel?: string,
  idInchHint?: string,
): { ringSize: string; match: "exact" | "close-awg" | "close-mm"; matchScore: number } | null {
  // Reject any supplier ring whose actual physical Aspect Ratio is below E4-1 minimum (3.15)
  if (!wireMm || !idMm || idMm / wireMm < 3.15) return null;
  let best: { s: RingSizeRef; wDiff: number; idDiff: number; score: number } | null = null;
  for (const s of SIZES) {
    const exactWire = s.gauge.includes("AWG")
      ? AWG_MM[parseInt(s.gauge, 10)] ?? s.wireMm
      : SWG_MM[parseInt(s.gauge, 10)] ?? s.wireMm;
    const exactId = FRAC_MM[s.idInch] ?? s.idMm;
    const wDiff = Math.abs(wireMm - exactWire) / exactWire;
    const idDiff = Math.abs(idMm - exactId) / exactId;
    // Strict tolerances: never match wrong wire gauge!
    // Allow up to 6.5% wire diff (covers 16 AWG 1.291mm vs 18 SWG 1.219mm = 5.9%) and up to 7.0% ID diff (springback)
    if (wDiff > 0.068 || idDiff > 0.072) continue;
    const inchBonus = idInchHint && idInchHint === s.idInch ? -0.02 : 0;
    const score = wDiff * 2 + idDiff + inchBonus;
    if (!best || score < best.score) best = { s, wDiff, idDiff, score };
  }
  if (!best) return null;
  const isSameGaugeStd =
    gaugeLabel &&
    ((gaugeLabel.includes("SWG") && best.s.gauge.includes("SWG") && parseInt(gaugeLabel, 10) === parseInt(best.s.gauge, 10)) ||
      (gaugeLabel.includes("AWG") && best.s.gauge.includes("AWG") && parseInt(gaugeLabel, 10) === parseInt(best.s.gauge, 10)));
  // NEVER call a match "exact" if physical wire differs >2.0% or physical ID differs >3.2%!
  const physicallyExact = best.wDiff <= 0.020 && best.idDiff <= 0.032;
  const match: "exact" | "close-awg" | "close-mm" =
    physicallyExact && (isSameGaugeStd || !gaugeLabel?.includes("AWG") || best.s.gauge.includes("AWG"))
      ? "exact"
      : gaugeLabel?.includes("AWG") && !best.s.gauge.includes("AWG")
        ? "close-awg"
        : "close-mm";
  return { ringSize: best.s.id, match, matchScore: best.score };
}

/** Normalize supplier dye/color names into clean, recognizable ring color names; returns null for multi-color mixes or non-colors. */
function normalizeColorName(raw: string, metal: MetalId): string | null {
  let s = decodeEntities(raw)
    .replace(/^[A-Z0-9-]+\s*-\s*/, "") // strip TRL SKU prefixes like "SX-MA-1614-BLAC - BLACK"
    .replace(/\([^)]*\)/g, "")
    .replace(/special run|\*|limited|new!|discontinued|out of stock/gi, "")
    .trim();
  if (!s || s.length > 42) return null;
  const low = s.toLowerCase();
  // Skip multi-color mixes, grab bags, placeholder labels
  if (/mix|rainbow|assort|patriotic|choose|select|view option|bag of|ounce|oz|pack|in stock|color:|colour:|size:/i.test(low)) {
    return null;
  }

  // Normalize common chainmaille supplier dye names (including Dutch/German for EU shops)
  if (/\b(black|northern black|obsidian|onyx|jet|matte black|shiny black|zwart|schwarz)\b/.test(low)) return metal === "stainless-steel" ? "Blackened Steel" : "Black";
  if (/\b(frost|ice silver|bright silver|natural silver|silver|zilver|silber)\b/.test(low)) {
    if (metal === "anodized-aluminum") return low.includes("frost") ? "Frost Silver" : "Silver";
    if (metal === "sterling-silver") return "Sterling Silver";
    if (metal === "bright-aluminum") return "Bright Aluminum";
    return "Silver";
  }
  if (/\b(gunmetal|charcoal|dark grey|dark gray|slate|pewter|wolf grey|wolf gray)\b/.test(low)) return "Gunmetal";
  if (/\b(stormy|smoke|canadian grey|canadian gray)\b/.test(low)) return "Stormy Gray";
  if (/\b(titanium gr[ae]y|light gr[ae]y|gr[ae]y|gray|grijs|grau)\b/.test(low)) return "Titanium Grey";
  if (/\b(white|snow|pearl|wit|weiß|weiss)\b/.test(low)) return "White";

  if (/\b(crimson|blood red|dark red|ruby|scarlet|garnet)\b/.test(low)) return "Crimson";
  if (/\b(burgundy|wine|marsala|maroon|merlot|oxblood|plum red)\b/.test(low)) return "Burgundy";
  if (/\b(red|candy apple|mountie red|cherry|fire|rood|rot)\b/.test(low)) return "Red";

  if (/\b(hot pink|fuchsia|magenta|berry|raspberry|electric pink)\b/.test(low)) return low.includes("magenta") ? "Magenta" : "Hot Pink";
  if (/\b(bubblegum|baby pink|light pink|blush|pastel pink|cotton candy)\b/.test(low)) return "Bubblegum Pink";
  if (/\b(rose|mauve|dusty rose|antique pink|roze|rosa)\b/.test(low)) return "Rose";
  if (/\b(pink|cosmic pink)\b/.test(low)) return "Pink";

  if (/\b(orange|tangerine|pumpkin|harvest orange|sunset|coral|peach|apricot|oranje)\b/.test(low)) return "Orange";
  if (/\b(copper|new penny|rust|cinnamon|terracotta|koper|kupfer)\b/.test(low)) return metal === "copper" ? "Copper" : "Copper Anodized";
  if (/\b(bronze|brown|chocolate|espresso|mocha|walnut|bruin|braun|brons)\b/.test(low)) return low.includes("bronze") || low.includes("brons") ? "Bronze" : "Brown";
  if (/\b(champagne|light gold|pale gold|sand|cream|beige)\b/.test(low)) return "Champagne";
  if (/\b(gold|yukon gold|brass|sunflower|amber|honey|goud)\b/.test(low)) return "Gold";
  if (/\b(yellow|lemon|canary|buttercup|geel|gelb)\b/.test(low)) return "Yellow";

  if (/\b(lime|sour apple|chartreuse|neon green|acid green|apple green)\b/.test(low)) return "Lime";
  if (/\b(olive|od green|camo|army green|moss|sage|khaki)\b/.test(low)) return "Olive Green";
  if (/\b(forest|hunter|dark green|pine|myrtle|evergreen)\b/.test(low)) return "Forest Green";
  if (/\b(emerald|jade|shamrock)\b/.test(low)) return "Emerald";
  if (/\b(kelly green|grass green)\b/.test(low)) return "Kelly Green";
  if (/\b(seafoam|mint|aqua green|spearmint)\b/.test(low)) return "Seafoam";
  if (/\b(green|grün|groen)\b/.test(low)) return "Green";

  if (/\b(teal|peacock|dark aqua|deep teal)\b/.test(low)) return "Teal";
  if (/\b(turquoise|aqua|cyan|caribbean|mermaid|lagoon)\b/.test(low)) return "Turquoise";
  if (/\b(ice blue|baby blue|light blue|powder blue|glacier|pale blue)\b/.test(low)) return "Ice Blue";
  if (/\b(sky blue|maui blue|cerulean|robin|ocean blue|azure|periwinkle)\b/.test(low)) return "Sky Blue";
  if (/\b(navy|midnight|dark blue|deep blue|sapphire)\b/.test(low)) return "Navy Blue";
  if (/\b(cobalt|lapis)\b/.test(low)) return "Cobalt Blue";
  if (/\b(royal blue)\b/.test(low)) return "Royal Blue";
  if (/\b(blue|blau|blauw)\b/.test(low)) return "Blue";

  if (/\b(indigo|blurple|blue violet)\b/.test(low)) return "Indigo";
  if (/\b(lilac|lavender|light purple|orchid|pastel purple|wisteria)\b/.test(low)) return "Lilac";
  if (/\b(violet|electric violet|amethyst)\b/.test(low)) return "Violet";
  if (/\b(purple|grape|eggplant|plum|paars|lila)\b/.test(low)) return "Purple";

  // Bare metal fallback
  if (metal === "bright-aluminum") return "Bright Aluminum";
  if (metal === "stainless-steel") return "Stainless Steel";
  if (metal === "copper") return "Copper";
  if (metal === "brass") return "Jeweler's Brass";
  if (metal === "bronze") return "Bronze";
  if (metal === "sterling-silver") return "Sterling Silver";
  if (metal === "argentium-silver") return "Argentium Silver";
  if (metal === "titanium") return "Titanium";
  if (metal === "niobium") return "Niobium";
  return null;
}

async function fetchText(url: string, timeoutMs = 12000): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string, timeoutMs = 12000): Promise<T | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

async function mapPool<T, R>(items: T[], concurrency: number, delayMs: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function parseFracInch(str: string): string | null {
  const m = str.match(/\b(7\/64|1\/8|9\/64|5\/32|3\/16|7\/32|1\/4|9\/32|5\/16|3\/8|7\/16|1\/2)\b/);
  return m ? m[1] : null;
}

function parseUrlFracInch(slug: string): string | null {
  const pairs: [RegExp, string][] = [
    [/(?:^|-)7-64(?:-|$)/, "7/64"],
    [/(?:^|-)1-8(?:-|$)/, "1/8"],
    [/(?:^|-)9-64(?:-|$)/, "9/64"],
    [/(?:^|-)5-32(?:-|$)/, "5/32"],
    [/(?:^|-)3-16(?:-|$)/, "3/16"],
    [/(?:^|-)7-32(?:-|$)/, "7/32"],
    [/(?:^|-)1-4(?:-|$)/, "1/4"],
    [/(?:^|-)9-32(?:-|$)/, "9/32"],
    [/(?:^|-)5-16(?:-|$)/, "5/16"],
    [/(?:^|-)3-8(?:-|$)/, "3/8"],
    [/(?:^|-)7-16(?:-|$)/, "7/16"],
    [/(?:^|-)1-2(?:-|$)/, "1/2"],
  ];
  for (const [re, frac] of pairs) if (re.test(slug)) return frac;
  return null;
}

// ============================================================================
// 1. CHAINMAIL JOE (BigCommerce + exact per-size availability via attribute API)
// ============================================================================
async function scrapeChainmailJoe(): Promise<CatalogOffer[]> {
  const offers: CatalogOffer[] = [];
  const pages: { url: string; metal: MetalId; finish: CatalogOffer["finish"] }[] = [
    { url: "https://chainmailjoe.com/anodized-aluminum-rings-by-the-ounce/", metal: "anodized-aluminum", finish: "shiny" },
    { url: "https://chainmailjoe.com/bright-aluminum-rings-by-the-ounce/", metal: "bright-aluminum", finish: "bare" },
  ];
  for (const page of pages) {
    const html = await fetchText(page.url);
    if (!html) continue;
    const prodId = html.match(/name="product_id"\s+value="(\d+)"/)?.[1];
    const sizeSelectMatch = html.match(/<select[^>]*name="attribute\[(\d+)\]"[^>]*>([\s\S]*?)<\/select>/i);
    if (!prodId || !sizeSelectMatch) continue;
    const sizeAttrId = sizeSelectMatch[1];
    const sizeOpts = [...sizeSelectMatch[2].matchAll(/<option[^>]*value="(\d+)"[^>]*>([\s\S]*?)<\/option>/gi)].map((m) => ({
      val: m[1],
      label: decodeEntities(m[2]),
    }));
    const colorLabels = new Map<number, string>();
    const colorAttrMatch = html.match(/name="attribute\[(\d+)\]"[^>]*data-product-attribute-id|data-product-attribute="swatch"[\s\S]{0,600}?name="attribute\[(\d+)\]"/i);
    const colorAttrId = colorAttrMatch?.[1] || colorAttrMatch?.[2] || html.match(/<input[^>]*type="radio"[^>]*name="attribute\[(\d+)\]"/i)?.[1];
    const packAttrMatch = html.match(/name="attribute\[(\d+)\]"[^>]*value="(\d+)"[\s\S]{0,200}?1 Ounce/i);
    for (const m of html.matchAll(/<label[^>]*data-product-attribute-value="(\d+)"[^>]*>([\s\S]*?)<\/label>/gi)) {
      const val = Number(m[1]);
      const title = m[0].match(/title="([^"]+)"/)?.[1] || decodeEntities(m[2].replace(/<[^>]+>/g, " "));
      const norm = normalizeColorName(title, page.metal);
      if (norm) colorLabels.set(val, norm);
    }
    const basePrice = Number(html.match(/"price"\s*:\s*"?([0-9.]+)"?/)?.[1] || "0") || null;

    for (const opt of sizeOpts) {
      const gm = opt.label.match(/(\d+)\s*(SWG|AWG)/i);
      const frac = parseFracInch(opt.label);
      if (!gm || !frac) continue;
      const gNum = Number(gm[1]);
      const gStd = gm[2].toUpperCase();
      const wireMm = gStd === "AWG" ? AWG_MM[gNum] : SWG_MM[gNum];
      const idMm = FRAC_MM[frac];
      if (!wireMm || !idMm) continue;
      const matched = matchRingSize(wireMm, idMm, `${gNum} ${gStd}`, frac);
      if (!matched) continue;

      // Query BigCommerce attribute API to get EXACT colors stocked in this size + exact per-size variant price!
      let colors: string[] = page.metal === "bright-aluminum" ? ["Bright Aluminum"] : [];
      let price = basePrice;
      let stockKnown = false;
      try {
        const res = await fetch(`https://chainmailjoe.com/remote/v1/product-attributes/${prodId}`, {
          method: "POST",
          headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest" },
          body: `action=add&product_id=${prodId}&attribute%5B${sizeAttrId}%5D=${opt.val}`,
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            data?: {
              in_stock_attributes?: number[];
              available_variant_values?: number[];
              price?: { without_tax?: { value?: number } };
            };
          };
          if (json.data?.price?.without_tax?.value) price = json.data.price.without_tax.value;
          if (page.metal === "anodized-aluminum") {
            stockKnown = Boolean(json.data?.in_stock_attributes ?? json.data?.available_variant_values);
            const avail = new Set([...(json.data?.in_stock_attributes ?? []), ...(json.data?.available_variant_values ?? [])]);
            const found = new Set<string>();
            let firstColorValId: number | null = null;
            for (const [valId, cName] of colorLabels) {
              if (avail.has(valId)) {
                found.add(cName);
                if (firstColorValId === null) firstColorValId = valId;
              }
            }
            colors = [...found];
            // Send a 2nd POST with size + an in-stock color + 1oz pack so BigCommerce returns the TRUE per-size variant price (not base $3.70)!
            if (colorAttrId && firstColorValId !== null) {
              const packPart = packAttrMatch ? `&attribute%5B${packAttrMatch[1]}%5D=${packAttrMatch[2]}` : "";
              const res2 = await fetch(`https://chainmailjoe.com/remote/v1/product-attributes/${prodId}`, {
                method: "POST",
                headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest" },
                body: `action=add&product_id=${prodId}&attribute%5B${sizeAttrId}%5D=${opt.val}&attribute%5B${colorAttrId}%5D=${firstColorValId}${packPart}`,
                signal: AbortSignal.timeout(10000),
              });
              if (res2.ok) {
                const json2 = (await res2.json()) as { data?: { price?: { without_tax?: { value?: number } } } };
                if (json2.data?.price?.without_tax?.value) price = json2.data.price.without_tax.value;
              }
            }
          }
        }
      } catch {}
      // only fall back to every advertised color when the shop didn't answer, never when it answered "none"
      if (page.metal === "anodized-aluminum" && !stockKnown) {
        colors = [...new Set(colorLabels.values())];
      }
      if (!colors.length) continue;

      offers.push({
        supplier: "cj",
        metal: page.metal,
        ringSize: matched.ringSize,
        match: matched.match,
        matchScore: matched.matchScore,
        supplierSize: `${gNum} ${gStd} ${frac}"`,
        colors: colors.sort(),
        finish: page.finish,
        price,
        currency: "USD",
        packType: "oz",
        packQty: 1,
        ringsPerPack: estimateRingsPerOz(wireMm, idMm, page.metal),
        ringsPerPackEstimated: true,
        url: page.url,
      });
      await new Promise((r) => setTimeout(r, 80));
    }
  }
  return offers;
}

// ============================================================================
// 2. THE RING LORD (BigCommerce sitemap -> targeted saw-cut jump rings)
// ============================================================================
async function scrapeTheRingLord(): Promise<CatalogOffer[]> {
  const xml = await fetchText("https://theringlord.com/xmlsitemap.php?type=products&page=1");
  if (!xml) return [];
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

  // Filter for saw-cut round jump rings across metals, excluding machine-cut/clearance/off-sale/scales/kits/square/twisted
  const candidateUrls = locs.filter((u) => {
    const slug = u.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
    if (/off-|sale|scale|kit|square|twisted|epdm|rubber|mobius|captive|bead|clasp|pliers|tool|book|pendant|bulk|sampler|assort|mix|pin-point|blemish|clearance|seconds|half-round|coil|costume|machine-cut|copper-clad/i.test(slug)) {
      return false;
    }
    const isMetal =
      /^(saw-cut-|matte-|blackened-)?(anodized-aluminum|bright-aluminum|stainless-steel|copper|jewelers-brass|brass|bronze|sterling-silver|anodized-titanium|titanium|niobium)-?\d+g/i.test(slug);
    if (!isMetal) return false;
    // Exclude bare machine-cut consolidated pages (require saw-cut, anodized, blackened, sterling, titanium, or niobium)
    if (!/(saw-cut|anodized|blackened|sterling|titanium|niobium)/i.test(slug)) return false;
    const gm = slug.match(/(\d+)ga?(?:-|$)/i);
    if (!gm || ![14, 16, 18, 20].includes(Number(gm[1]))) return false;
    const frac = parseUrlFracInch(slug);
    const isConsolidated = /^(saw-cut-|blackened-)?(bright-aluminum|stainless-steel|copper|jewelers-brass|sterling-silver|bronze|niobium|titanium)-\d+g$/i.test(slug);
    return Boolean(frac || isConsolidated);
  });

  const offers: CatalogOffer[] = [];
  await mapPool(candidateUrls.slice(0, 180), 5, 50, async (url) => {
    const html = await fetchText(url);
    if (!html) return;
    const slug = url.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
    let metal: MetalId = "anodized-aluminum";
    let finish: CatalogOffer["finish"] = "shiny";
    if (/matte-anodized-aluminum/i.test(slug)) {
      metal = "anodized-aluminum";
      finish = "matte";
    } else if (/anodized-aluminum/i.test(slug)) {
      metal = "anodized-aluminum";
      finish = "shiny";
    } else if (/bright-aluminum/i.test(slug)) {
      metal = "bright-aluminum";
      finish = "bare";
    } else if (/blackened-stainless-steel/i.test(slug)) {
      metal = "stainless-steel";
      finish = "oxidized";
    } else if (/stainless-steel/i.test(slug)) {
      metal = "stainless-steel";
      finish = "bare";
    } else if (/copper/i.test(slug)) {
      metal = "copper";
      finish = "bare";
    } else if (/brass/i.test(slug)) {
      metal = "brass";
      finish = "bare";
    } else if (/bronze/i.test(slug)) {
      metal = "bronze";
      finish = "bare";
    } else if (/sterling-silver/i.test(slug)) {
      metal = "sterling-silver";
      finish = "bare";
    } else if (/titanium/i.test(slug)) {
      metal = "titanium";
      finish = slug.includes("anodized") ? "anodized" : "bare";
    } else if (/niobium/i.test(slug)) {
      metal = "niobium";
      finish = "anodized";
    }

    // Parse custom fields <dt>/<dd>
    const cf: Record<string, string> = {};
    for (const m of html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi)) {
      cf[decodeEntities(m[1].replace(/<[^>]+>/g, "")).replace(/:+$/, "").toLowerCase()] = decodeEntities(m[2].replace(/<[^>]+>/g, ""));
    }
    const priceMatch = html.match(/"price":\s*\{"without_tax":\{"formatted":"[^"]+","value":([0-9.]+),"currency":"([A-Z]+)"/);
    const price = priceMatch ? Number(priceMatch[1]) : null;
    const sku = cf["sku"] || undefined;

    // Parse wire mm and gauge from custom field or slug (TRL 20g is 20 AWG 0.81mm unless wire OD proves 0.91mm SWG!)
    const wireText = cf["wire od"] || "";
    const gNum = Number(slug.match(/(\d+)ga?/i)?.[1] || "0");
    let gStd = gNum === 20 ? "AWG" : "SWG";
    let wireMm = gNum === 20 ? AWG_MM[20] : SWG_MM[gNum];
    if (/20g?\s*SWG|0\.9[01]\d*\s*mm/i.test(wireText)) {
      gStd = "SWG";
      wireMm = SWG_MM[20];
    } else if (/20g?\s*AWG|0\.8[01]\d*\s*mm/i.test(wireText)) {
      gStd = "AWG";
      wireMm = AWG_MM[20];
    } else if (wireText.match(/([0-9.]+)\s*mm/i)) {
      const mm = Number(wireText.match(/([0-9.]+)\s*mm/i)![1]);
      if (mm > 0.5 && mm < 3.5) wireMm = mm;
      if (/AWG/i.test(wireText) && !/SWG/i.test(wireText)) gStd = "AWG";
    }

    const qtyText = cf["quantity"] || "";
    const qtyRings = qtyText.match(/~?(\d[\d,]*)\s*(?:pieces?|rings?)/i)?.[1];
    const packRings = qtyRings ? Number(qtyRings.replace(/,/g, "")) : null;

    // Case A: Single-size product page (most TRL pages)
    const frac = parseUrlFracInch(slug);
    if (frac && wireMm) {
      const idMm = FRAC_MM[frac];
      const matched = matchRingSize(wireMm, idMm, `${gNum} ${gStd}`, frac);
      if (!matched) return;

      const foundColors = new Set<string>();
      for (const m of html.matchAll(/<label[^>]*data-product-attribute-value="\d+"[^>]*>([\s\S]*?)<\/label>/gi)) {
        const title = m[0].match(/title="([^"]+)"/)?.[1] || decodeEntities(m[1].replace(/<[^>]+>/g, " "));
        const norm = normalizeColorName(title, metal);
        if (norm) foundColors.add(norm);
      }
      if (foundColors.size === 0) {
        const bare = normalizeColorName(metal.replace(/-/g, " "), metal);
        if (bare) foundColors.add(bare);
      }
      const colors = [...foundColors].sort();
      if (!colors.length) return;
      if ((metal === "titanium" || metal === "niobium") && colors.length > 1) finish = "anodized";

      const ringsPerPack = packRings ?? estimateRingsPerOz(wireMm, idMm, metal);
      offers.push({
        supplier: "trl",
        metal,
        ringSize: matched.ringSize,
        match: matched.match,
        matchScore: matched.matchScore,
        supplierSize: `${gNum} ${gStd} ${frac}"`,
        colors,
        finish,
        price,
        currency: "USD",
        packType: packRings ? "rings" : "oz",
        packQty: packRings ?? 1,
        ringsPerPack,
        ringsPerPackEstimated: !packRings,
        url,
        sku,
      });
    } else if (wireMm) {
      // Case B: Consolidated gauge page (e.g. /saw-cut-bright-aluminum-16g/, /sterling-silver-18g/)
      // Variant price & bag count differ per ID size on TRL consolidated pages, so leave price: null instead of stamping one size's base price across all IDs!
      const isPrecious = metal === "sterling-silver";
      const seenSizes = new Set<string>();
      for (const m of html.matchAll(/<label[^>]*data-product-attribute-value="\d+"[^>]*>([\s\S]*?)<\/label>|<option[^>]*>([\s\S]*?)<\/option>/gi)) {
        const txt = decodeEntities((m[1] || m[2] || "").replace(/<[^>]+>/g, " "));
        const optFrac = parseFracInch(txt);
        if (!optFrac || seenSizes.has(optFrac)) continue;
        seenSizes.add(optFrac);
        const idMm = FRAC_MM[optFrac];
        const matched = matchRingSize(wireMm, idMm, `${gNum} ${gStd}`, optFrac);
        if (!matched) continue;
        const bare = finish === "oxidized" && metal === "stainless-steel" ? "Blackened Steel" : normalizeColorName(metal.replace(/-/g, " "), metal);
        if (!bare) continue;
        offers.push({
          supplier: "trl",
          metal,
          ringSize: matched.ringSize,
          match: matched.match,
          matchScore: matched.matchScore,
          supplierSize: `${gNum} ${gStd} ${optFrac}"`,
          colors: [bare],
          finish,
          price: null,
          currency: "USD",
          packType: isPrecious ? "ozt" : "oz",
          packQty: 1,
          ringsPerPack: estimateRingsPerOz(wireMm, idMm, metal, isPrecious),
          ringsPerPackEstimated: true,
          url,
          sku,
        });
      }
    }
  });

  return offers;
}

// ============================================================================
// 3. WEAVE GOT MAILLE (BigCommerce, AWG with explicit rings/oz & colors)
// ============================================================================
async function scrapeWeaveGotMaille(): Promise<CatalogOffer[]> {
  const xml = await fetchText("https://weavegotmaille.com/xmlsitemap.php?type=products&page=1");
  if (!xml) return [];
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  const ringUrls = locs.filter((u) => {
    const slug = u.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
    if (!/jump-rings/i.test(slug)) return false;
    if (/square|twisted|kit|sampler|grab|mix|bulk|scale|clasp|oval|mobius|bead|epdm|rubber/i.test(slug)) return false;
    // Only 12, 14, 16, 18, 20 AWG pages
    return /^(12|14|16|18|20)-awg/i.test(slug);
  });

  const offers: CatalogOffer[] = [];
  await mapPool(ringUrls, 4, 80, async (url) => {
    const html = await fetchText(url);
    if (!html) return;
    const slug = url.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
    const gNum = Number(slug.match(/^(\d+)-awg/i)?.[1] || "0");
    const wireMm = AWG_MM[gNum];
    if (!wireMm) return;

    let metal: MetalId = "anodized-aluminum";
    let finish: CatalogOffer["finish"] = "shiny";
    if (/anodized-aluminum/i.test(slug)) {
      metal = "anodized-aluminum";
      finish = "shiny";
    } else if (/bright-aluminum/i.test(slug)) {
      metal = "bright-aluminum";
      finish = "bare";
    } else if (/stainless-steel/i.test(slug)) {
      metal = "stainless-steel";
      finish = "bare";
    } else if (/enameled-copper/i.test(slug)) {
      metal = "copper";
      finish = "enameled";
    } else if (/copper/i.test(slug)) {
      metal = "copper";
      finish = "bare";
    } else if (/brass|nugold/i.test(slug)) {
      metal = "brass";
      finish = "bare";
    } else if (/bronze/i.test(slug)) {
      metal = "bronze";
      finish = "bare";
    } else if (/argentium/i.test(slug)) {
      metal = "argentium-silver";
      finish = "bare";
    } else if (/sterling-silver/i.test(slug)) {
      metal = "sterling-silver";
      finish = "bare";
    } else if (/gold-filled/i.test(slug)) {
      metal = "gold-filled";
      finish = "bare";
    } else if (/titanium/i.test(slug)) {
      metal = "titanium";
      finish = "bare";
    } else if (/niobium/i.test(slug)) {
      metal = "niobium";
      finish = "anodized";
    } else {
      return;
    }

    const priceMatch = html.match(/"price":\s*\{"without_tax":\{"formatted":"[^"]+","value":([0-9.]+)/);
    const price = priceMatch ? Number(priceMatch[1]) : null;
    const isHalfOz = /1-2-ounce|half-ounce/i.test(slug);
    const isPrecious = metal === "sterling-silver" || metal === "argentium-silver" || metal === "gold-filled";
    const isOz = isHalfOz || /1-ounce|ounce/i.test(slug);

    // Extract colors from swatch labels
    const colorSet = new Set<string>();
    for (const m of html.matchAll(/<label[^>]*data-product-attribute-value="\d+"[^>]*>([\s\S]*?)<\/label>/gi)) {
      const title = m[0].match(/title="([^"]+)"/)?.[1] || decodeEntities(m[1].replace(/<[^>]+>/g, " "));
      const norm = normalizeColorName(title, metal);
      if (norm) colorSet.add(norm);
    }
    if (colorSet.size === 0) {
      const bare = normalizeColorName(metal.replace(/-/g, " "), metal);
      if (bare) colorSet.add(bare);
    }
    const colors = [...colorSet].sort();
    if (!colors.length) return;

    // Extract size options: e.g. `1/4" - 224 rings per ounce - AR 4.36` or `5.5mm (7/32") - 242 rings per ounce`
    for (const sel of html.matchAll(/<select[^>]*name="attribute\[\d+\]"[^>]*>([\s\S]*?)<\/select>/gi)) {
      for (const opt of sel[1].matchAll(/<option[^>]*>([\s\S]*?)<\/option>/gi)) {
        const label = decodeEntities(opt[1].replace(/<[^>]+>/g, ""));
        if (!/mm|"|rings/i.test(label)) continue;
        const frac = parseFracInch(label);
        const mmMatch = label.match(/(\d+(?:\.\d+)?)\s*mm/i);
        const idMm = frac ? FRAC_MM[frac] : mmMatch ? Number(mmMatch[1]) : 0;
        if (!idMm) continue;

        const matched = matchRingSize(wireMm, idMm, `${gNum} AWG`, frac ?? undefined);
        if (!matched) continue;

        const ringsPerOzM = label.match(/(\d[\d,]*)\s*rings?\s*per\s*(?:troy\s*)?ounce/i)?.[1];
        const ringsPerBagM = !ringsPerOzM ? label.match(/(\d[\d,]*)\s*rings?\b/i)?.[1] : null;
        const perOzCount = ringsPerOzM ? Number(ringsPerOzM.replace(/,/g, "")) : null;
        const bagCount = ringsPerBagM ? Number(ringsPerBagM.replace(/,/g, "")) : null;
        const packType: "rings" | "oz" | "ozt" = isPrecious ? "ozt" : (isOz || perOzCount !== null) ? "oz" : "rings";
        const packQty = isHalfOz ? 0.5 : packType === "rings" ? (bagCount ?? 100) : 1;
        const rawPerPack =
          perOzCount !== null
            ? isHalfOz
              ? Math.round(perOzCount * 0.5)
              : perOzCount
            : bagCount !== null
              ? bagCount
              : Math.round(estimateRingsPerOz(wireMm, idMm, metal, isPrecious) * (isHalfOz ? 0.5 : 1));

        offers.push({
          supplier: "wgm",
          metal,
          ringSize: matched.ringSize,
          match: matched.match,
          matchScore: matched.matchScore,
          supplierSize: `${gNum} AWG ${frac ? frac + '"' : mmMatch![1] + "mm"}`,
          colors,
          finish,
          price,
          currency: "USD",
          packType,
          packQty,
          ringsPerPack: rawPerPack,
          ringsPerPackEstimated: perOzCount === null && bagCount === null,
          url,
        });
      }
    }
  });
  return offers;
}

// ============================================================================
// 4. METAL DESIGNZ (BigCommerce, Canada CAD, SWG + 20 AWG)
// ============================================================================
async function scrapeMetalDesignz(): Promise<CatalogOffer[]> {
  const xml = await fetchText("https://www.metaldesignz.com/xmlsitemap.php?type=products&page=1");
  if (!xml) return [];
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  const ringUrls = locs.filter((u) => {
    const slug = u.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
    if (/square|twisted|kit|scale|clasp|oval|bead|rubber|epdm|sampler|mix|grab|bracelet|necklace|earring|wire|coil|pendant|charm|rainbow/i.test(slug)) return false;
    if (!/(anodized-aluminum|bright-aluminum|stainless-steel|copper|brass|bronze|sterling-silver|titanium|niobium)/i.test(slug)) return false;
    const gm = slug.match(/(14|16|18|20)-(?:gauge|ga)/i);
    if (!gm) return false;
    return Boolean(parseUrlFracInch(slug));
  });

  const offers: CatalogOffer[] = [];
  await mapPool(ringUrls.slice(0, 180), 5, 50, async (url) => {
    const html = await fetchText(url);
    if (!html) return;
    const slug = url.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
    let metal: MetalId | null = null;
    let finish: CatalogOffer["finish"] = "shiny";
    if (/anodized-aluminum/i.test(slug)) {
      metal = "anodized-aluminum";
      finish = slug.includes("matte") ? "matte" : "shiny";
    } else if (/bright-aluminum/i.test(slug)) {
      metal = "bright-aluminum";
      finish = "bare";
    } else if (/stainless-steel/i.test(slug)) {
      metal = "stainless-steel";
      finish = "bare";
    } else if (/copper/i.test(slug)) {
      metal = "copper";
      finish = slug.includes("enameled") ? "enameled" : "bare";
    } else if (/brass/i.test(slug)) {
      metal = "brass";
      finish = "bare";
    } else if (/bronze/i.test(slug)) {
      metal = "bronze";
      finish = "bare";
    } else if (/sterling-silver/i.test(slug)) {
      metal = "sterling-silver";
      finish = "bare";
    } else if (/titanium/i.test(slug)) {
      metal = "titanium";
      finish = slug.includes("anodized") ? "anodized" : "bare";
    } else if (/niobium/i.test(slug)) {
      metal = "niobium";
      finish = "anodized";
    }
    if (!metal) return;

    const gNum = Number(slug.match(/(14|16|18|20)-(?:gauge|ga)/i)?.[1] || "0");
    const frac = parseUrlFracInch(slug);
    if (!gNum || !frac) return;
    const isAwg = gNum === 20 && (frac === "7/64" || /20\s*awg/i.test(html));
    const gStd = isAwg ? "AWG" : "SWG";
    const wireMm = isAwg ? AWG_MM[gNum] : SWG_MM[gNum];
    const idMm = FRAC_MM[frac];
    const matched = matchRingSize(wireMm, idMm, `${gNum} ${gStd}`, frac);
    if (!matched) return;

    const priceMatch = html.match(/"price":\s*\{"without_tax":\{"formatted":"[^"]+","value":([0-9.]+),"currency":"([A-Z]+)"/);
    const price = priceMatch ? Number(priceMatch[1]) : null;
    const currency = (priceMatch?.[2] === "USD" ? "USD" : "CAD") as "USD" | "CAD";

    const colorSet = new Set<string>();
    let smallestBag: number | null = null;
    for (const sel of html.matchAll(/<select[^>]*name="attribute\[\d+\]"[^>]*>([\s\S]*?)<\/select>/gi)) {
      const opts = [...sel[1].matchAll(/<option[^>]*>([\s\S]*?)<\/option>/gi)].map((o) => decodeEntities(o[1].replace(/<[^>]+>/g, "")));
      if (opts.some((o) => /bag of \d+|^\d+\s*rings?$/i.test(o))) {
        for (const o of opts) {
          const m = o.match(/(?:bag of\s+)?(\d+)(?:\s*rings?)?/i);
          if (m && Number(m[1]) >= 10) {
            const n = Number(m[1]);
            if (smallestBag === null || n < smallestBag) smallestBag = n;
          }
        }
      } else {
        for (const o of opts) {
          const norm = normalizeColorName(o, metal);
          if (norm) colorSet.add(norm);
        }
      }
    }
    if (colorSet.size === 0) {
      const bare = normalizeColorName(metal.replace(/-/g, " "), metal);
      if (bare) colorSet.add(bare);
    }
    const colors = [...colorSet].sort();
    if (!colors.length) return;

    offers.push({
      supplier: "md",
      metal,
      ringSize: matched.ringSize,
      match: matched.match,
      matchScore: matched.matchScore,
      supplierSize: `${gNum} ${gStd} ${frac}"`,
      colors,
      finish,
      price: smallestBag ? price : null, // never misattribute an unknown bag size price to 1 oz
      currency,
      packType: smallestBag ? "rings" : "oz",
      packQty: smallestBag ?? 1,
      ringsPerPack: smallestBag ?? estimateRingsPerOz(wireMm, idMm, metal),
      ringsPerPackEstimated: !smallestBag,
      url,
    });
  });

  return offers;
}

// ============================================================================
// 5. JOSHUA DILIBERTO (Static HTML supply pages: Stainless, Bronze, Titanium, Sterling)
// ============================================================================
async function scrapeJoshuaDiliberto(): Promise<CatalogOffer[]> {
  const xml = await fetchText("https://www.joshuadiliberto.com/sitemap.xml");
  if (!xml) return [];
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  const supplyUrls = locs.filter((u) => /SUPPLY(14|16|18|20)(SWG|AWG)(STAINLESSSTEEL|BRONZE|TITANIUM|STERLINGSILVER|ALUMINUM|BRASS|COPPER)RINGS\.html$/i.test(u));

  const offers: CatalogOffer[] = [];
  for (const url of supplyUrls) {
    const m = url.match(/SUPPLY(\d+)(SWG|AWG)(STAINLESSSTEEL|BRONZE|TITANIUM|STERLINGSILVER|ALUMINUM|BRASS|COPPER)RINGS\.html$/i);
    if (!m) continue;
    const gNum = Number(m[1]);
    const gStd = m[2].toUpperCase();
    const rawMetal = m[3].toUpperCase();
    const metalMap: Record<string, MetalId> = {
      STAINLESSSTEEL: "stainless-steel",
      BRONZE: "bronze",
      TITANIUM: "titanium",
      STERLINGSILVER: "sterling-silver",
      ALUMINUM: "bright-aluminum",
      BRASS: "brass",
      COPPER: "copper",
    };
    const metal = metalMap[rawMetal];
    const wireMm = gStd === "AWG" ? AWG_MM[gNum] : SWG_MM[gNum];
    if (!metal || !wireMm) continue;

    // Follow meta refresh to JD_newWebPages/*.php
    const phpUrl = `https://www.joshuadiliberto.com/JD_newWebPages/SUPPLY${gNum}${gStd}${rawMetal}RINGS.php`;
    const html = (await fetchText(phpUrl)) || (await fetchText(url));
    if (!html) continue;

    // Look for 1oz price on page (e.g. "$6.00" or "$7.50 per oz")
    const text = decodeEntities(html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " "));
    const ozPriceMatch = text.match(/1\s*oz[^$]{0,30}\$([0-9]+(?:\.[0-9]{2})?)|\$([0-9]+(?:\.[0-9]{2})?)\s*(?:per\s*oz|\/\s*oz)/i);
    const price = ozPriceMatch ? Number(ozPriceMatch[1] || ozPriceMatch[2]) : null;
    const bare = normalizeColorName(metal.replace(/-/g, " "), metal);
    if (!bare) continue;

    // Find all fractional inch mandrels listed on the page
    const foundFracs = new Set<string>();
    for (const fm of text.matchAll(/\b(7\/64|1\/8|9\/64|5\/32|3\/16|7\/32|1\/4|9\/32|5\/16|3\/8|7\/16|1\/2)"/g)) {
      foundFracs.add(fm[1]);
    }
    for (const frac of foundFracs) {
      const idMm = FRAC_MM[frac];
      const matched = matchRingSize(wireMm, idMm, `${gNum} ${gStd}`, frac);
      if (!matched) continue;
      offers.push({
        supplier: "jd",
        metal,
        ringSize: matched.ringSize,
        match: matched.match,
        supplierSize: `${gNum} ${gStd} ${frac}"`,
        colors: [bare],
        finish: "bare",
        price,
        currency: "USD",
        packType: "oz",
        packQty: 1,
        ringsPerPack: estimateRingsPerOz(wireMm, idMm, metal),
        ringsPerPackEstimated: true,
        url: phpUrl,
      });
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  return offers;
}

// ============================================================================
// 6. TOM'S RINGSHOP (Shopify JSON API, Austria/EU EUR, SWG & mm)
// ============================================================================
interface ShopifyProduct {
  title: string;
  handle: string;
  product_type: string;
  body_html?: string;
  options?: { name: string; values: string[] }[];
  variants?: { title: string; price: string; available: boolean; option1?: string; option2?: string; option3?: string }[];
}

async function fetchShopifyAll(base: string, maxPages = 4): Promise<ShopifyProduct[]> {
  const all: ShopifyProduct[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await fetchJson<{ products: ShopifyProduct[] }>(`${base}/products.json?limit=250&page=${page}`);
    if (!res?.products?.length) break;
    all.push(...res.products);
    if (res.products.length < 250) break;
    await new Promise((r) => setTimeout(r, 120));
  }
  return all;
}

/** Values of the matching option that at least one in-stock variant has. */
function inStockOptions(p: ShopifyProduct, name: RegExp): string[] {
  const inStock = (p.variants ?? []).filter((v) => v.available);
  return (p.options ?? []).flatMap((opt, i) =>
    name.test(opt.name) ? opt.values.filter((value) => inStock.some((v) => [v.option1, v.option2, v.option3][i] === value)) : [],
  );
}

async function scrapeTomsRingshop(): Promise<CatalogOffer[]> {
  const products = await fetchShopifyAll("https://www.toms-ringshop.at");
  const offers: CatalogOffer[] = [];
  for (const p of products) {
    const t = p.title;
    if (/rainbow|square|vierkant|twisted|kit|scale|mix/i.test(t + " " + p.handle)) continue;
    const wireM = t.match(/wire:\s*(\d+[.,]\d+)\s*mm/i) || (p.product_type || "").match(/(\d+[.,]\d+)\s*mm/i);
    const idM = t.match(/ID:\s*(\d+[.,]\d+)\s*mm/i);
    if (!wireM || !idM) continue;
    const wireMm = Number(wireM[1].replace(",", "."));
    const idMm = Number(idM[1].replace(",", "."));
    const swgM = t.match(/(\d+)\s*(SWG|AWG)/i);
    const frac = parseFracInch(t);

    let metal: MetalId | null = null;
    let finish: CatalogOffer["finish"] = "bare";
    const full = `${t} ${p.product_type}`;
    if (/\bAA\b|anod/i.test(full)) {
      metal = "anodized-aluminum";
      finish = "shiny";
    } else if (/\bBA\b|bright/i.test(full) || (/aluminium/i.test(full) && !/\bAA\b/i.test(full))) {
      metal = "bright-aluminum";
      finish = "bare";
    } else if (/edelstahl|stainless|\bSS\b/i.test(full)) {
      metal = "stainless-steel";
      finish = "bare";
    } else if (/bronze/i.test(full)) {
      metal = "bronze";
      finish = "bare";
    } else if (/brass|messing/i.test(full)) {
      metal = "brass";
      finish = "bare";
    } else if (/titan/i.test(full)) {
      metal = "titanium";
      finish = "bare";
    }
    if (!metal) continue;

    const matched = matchRingSize(wireMm, idMm, swgM ? `${swgM[1]} ${swgM[2].toUpperCase()}` : undefined, frac ?? undefined);
    if (!matched) continue;

    const availVar = p.variants?.find((v) => v.available);
    if (!availVar) continue; // sold out
    const colorSet = new Set<string>();
    for (const v of inStockOptions(p, /color|farbe/i)) {
      const norm = normalizeColorName(v, metal);
      if (norm) colorSet.add(norm);
    }
    if (colorSet.size === 0) {
      const bare = normalizeColorName(metal.replace(/-/g, " "), metal);
      if (bare) colorSet.add(bare);
    }
    const colors = [...colorSet].sort();
    if (!colors.length) continue;

    const bodyText = decodeEntities((p.body_html || "").replace(/<[^>]+>/g, " "));
    const perOzM = bodyText.match(/rings?\s*per\s*(?:ounce|oz|30\s*g)(?:\s*\([^)]*\))?\s*[:~≈-]?\s*(\d{2,4})/i);
    const packRingsM = !perOzM ? bodyText.match(/(?:bag|pack|paket|packung)[^0-9]{0,16}(\d{2,4})\s*(?:rings?|stücke?|stk|pcs)/i) : null;
    const price = Number(availVar.price);
    const grams = (availVar as { grams?: number }).grams ?? 30;

    let packType: "rings" | "oz" = "oz";
    let packQty = 1;
    let ringsPerPack = estimateRingsPerOz(wireMm, idMm, metal);
    let est = true;
    if (perOzM) {
      packType = "oz";
      packQty = 1;
      ringsPerPack = Number(perOzM[1]);
      est = false;
    } else if (packRingsM) {
      packType = "rings";
      packQty = Number(packRingsM[1]);
      ringsPerPack = packQty;
      est = false;
    } else if (grams >= 15 && grams <= 500) {
      packType = "oz";
      packQty = Math.max(1, Math.round(grams / 28.35));
      ringsPerPack = Math.max(10, Math.round(grams / ringMass(wireMm, idMm, metal)));
      est = true;
    }

    offers.push({
      supplier: "tom",
      metal,
      ringSize: matched.ringSize,
      match: matched.match,
      matchScore: matched.matchScore,
      supplierSize: swgM ? `${swgM[1]} ${swgM[2].toUpperCase()} (${wireMm}×${idMm}mm)` : `${wireMm}×${idMm}mm`,
      colors,
      finish,
      price,
      currency: "EUR",
      packType,
      packQty,
      ringsPerPack,
      ringsPerPackEstimated: est,
      url: `https://www.toms-ringshop.at/products/${p.handle}`,
    });
  }
  return offers;
}

// ============================================================================
// 7. THE QUEEN RING (Shopify JSON API, Netherlands/EU EUR, mm)
// ============================================================================
async function scrapeTheQueenRing(): Promise<CatalogOffer[]> {
  const products = await fetchShopifyAll("https://www.thequeenring.com", 2);
  const offers: CatalogOffer[] = [];
  for (const p of products) {
    const t = p.title;
    if (/schubben|scale|kit|pakket|boek|book|tang|pliers|sluiting|clasp|vierkant|square|rainbow|mix/i.test(t + " " + p.handle)) continue;
    const dimM = t.match(/(\d+[.,]\d+)\s*[x×]\s*(\d+[.,]\d+)\s*mm/i);
    if (!dimM) continue;
    const wireMm = Number(dimM[1].replace(",", "."));
    const idMm = Number(dimM[2].replace(",", "."));
    const matched = matchRingSize(wireMm, idMm);
    if (!matched) continue;

    let metal: MetalId | null = null;
    let finish: CatalogOffer["finish"] = "bare";
    if (/anod|gekleurd|kleur/i.test(t) || (p.options?.some((o) => /kleur|color/i.test(o.name)) && /alum/i.test(t))) {
      metal = "anodized-aluminum";
      finish = "shiny";
    } else if (/alum/i.test(t)) {
      metal = "bright-aluminum";
    } else if (/rvs|roestvrij|stainless|steel|staal/i.test(t)) {
      metal = "stainless-steel";
    } else if (/koper|copper/i.test(t)) {
      metal = "copper";
    } else if (/messing|brass/i.test(t)) {
      metal = "brass";
    } else if (/brons|bronze/i.test(t)) {
      metal = "bronze";
    }
    if (!metal) continue;

    const availVar = p.variants?.find((v) => v.available);
    if (!availVar) continue; // sold out
    const colorSet = new Set<string>();
    if (/zwart/i.test(t)) colorSet.add(metal === "stainless-steel" ? "Blackened Steel" : "Black");
    for (const v of inStockOptions(p, /kleur|color/i)) {
      const norm = normalizeColorName(v, metal);
      if (norm) colorSet.add(norm);
    }
    if (colorSet.size === 0) {
      const bare = normalizeColorName(metal.replace(/-/g, " "), metal);
      if (bare) colorSet.add(bare);
    }
    const colors = [...colorSet].sort();
    if (!colors.length) continue;
    const countM = t.match(/(\d+)\s*(?:ringen|rings|stuks)/i);
    const packRings = countM ? Number(countM[1]) : null;
    const price = packRings ? Number(availVar.price) : null;

    offers.push({
      supplier: "qr",
      metal,
      ringSize: matched.ringSize,
      match: matched.match,
      matchScore: matched.matchScore,
      supplierSize: `${wireMm}×${idMm}mm`,
      colors,
      finish,
      price,
      currency: "EUR",
      packType: "rings",
      packQty: packRings ?? 100,
      ringsPerPack: packRings ?? 100,
      ringsPerPackEstimated: !packRings,
      url: `https://www.thequeenring.com/products/${p.handle}`,
    });
  }
  return offers;
}

// ============================================================================
// 8. URBAN MAILLE (Shopify JSON API, US USD, AWG precious metals)
// ============================================================================
async function scrapeUrbanMaille(): Promise<CatalogOffer[]> {
  const products = await fetchShopifyAll("https://www.urbanmaille.com", 4);
  const offers: CatalogOffer[] = [];
  for (const p of products) {
    if (p.product_type !== "Jump Rings") continue;
    if (/square|half-round|oval/i.test(p.title)) continue;
    const gM = p.title.match(/(\d+)\s*Gauge/i);
    const idM = p.title.match(/(\d+(?:\.\d+)?)\s*mm\s*Mandrel/i);
    if (!gM || !idM) continue;
    const gNum = Number(gM[1]);
    const wireMm = AWG_MM[gNum];
    const idMm = Number(idM[1]);
    if (!wireMm) continue;
    const matched = matchRingSize(wireMm, idMm, `${gNum} AWG`);
    if (!matched) continue;

    // Urban Maille sells per individual ring or small increment; inspect variants by metal
    for (const v of p.variants ?? []) {
      if (!v.available) continue;
      const mName = (v.option1 || v.title || "").toLowerCase();
      let metal: MetalId | null = null;
      let color = "";
      if (mName.includes("argentium")) {
        metal = "argentium-silver";
        color = "Argentium Silver";
      } else if (mName.includes("sterling")) {
        metal = "sterling-silver";
        color = "Sterling Silver";
      } else if (mName.includes("rose gold filled")) {
        metal = "gold-filled";
        color = "Rose Gold Filled";
      } else if (mName.includes("gold filled")) {
        metal = "gold-filled";
        color = "Gold Filled";
      }
      if (!metal) continue;
      // Note: Urban Maille jump ring pricing is per small pack (check body_html if specified; otherwise keep price as null if unit ambiguous)
      const body = (p.body_html || "").replace(/<[^>]+>/g, " ");
      const unitM = body.match(/sold\s+(?:in\s+)?(?:packs?\s+of\s+)?(\d+)\s*rings?|price\s+is\s+per\s+(\d+)\s*rings?/i);
      const packQty = unitM ? Number(unitM[1] || unitM[2]) : null;
      offers.push({
        supplier: "um",
        metal,
        ringSize: matched.ringSize,
        match: matched.match,
        supplierSize: `${gNum} AWG ${idMm}mm`,
        colors: [color],
        finish: "bare",
        price: packQty ? Number(v.price) : null, // never publish ambiguous unit price
        currency: "USD",
        packType: "rings",
        packQty: packQty ?? 100,
        ringsPerPack: packQty ?? 100,
        ringsPerPackEstimated: !packQty,
        url: `https://www.urbanmaille.com/products/${p.handle}`,
      });
    }
  }
  return offers;
}

// ============================================================================
// 9. SPIDERCHAIN (WooCommerce Store API, US USD, AWG)
// ============================================================================
interface WooProduct {
  name: string;
  permalink: string;
  is_in_stock?: boolean;
  description?: string;
  prices?: { price?: string; currency_minor_unit?: number };
  attributes?: { name: string; terms?: { name: string }[] }[];
}

async function scrapeSpiderchain(): Promise<CatalogOffer[]> {
  const offers: CatalogOffer[] = [];
  for (let page = 1; page <= 3; page++) {
    const prods = await fetchJson<WooProduct[]>(`https://www.spiderchain.com/wp-json/wc/store/v1/products?per_page=100&page=${page}`);
    if (!prods?.length) break;
    for (const p of prods) {
      if (p.is_in_stock === false) continue;
      const name = decodeEntities(p.name);
      if (!/jump rings/i.test(name) || /sampler|rubber|square/i.test(name)) continue;
      const gM = name.match(/(\d+)\s*Gauge/i);
      if (!gM) continue;
      const gNum = Number(gM[1]);
      // Spiderchain uses AWG for jewelry metals
      const wireMm = AWG_MM[gNum];
      if (!wireMm) continue;

      let metal: MetalId | null = null;
      let color = "";
      if (/copper/i.test(name)) {
        metal = "copper";
        color = "Copper";
      } else if (/brass/i.test(name)) {
        metal = "brass";
        color = "Jeweler's Brass";
      } else if (/sterling/i.test(name)) {
        metal = "sterling-silver";
        color = /blackened|oxidized/i.test(name) ? "Oxidized Silver" : "Sterling Silver";
      } else if (/rose gold filled/i.test(name)) {
        metal = "gold-filled";
        color = "Rose Gold Filled";
      } else if (/white gold filled/i.test(name)) {
        metal = "gold-filled";
        color = "White Gold Filled";
      } else if (/gold filled/i.test(name)) {
        metal = "gold-filled";
        color = "Gold Filled";
      } else if (/niobium/i.test(name)) {
        metal = "niobium";
        color = "Niobium";
      } else if (/titanium/i.test(name)) {
        metal = "titanium";
        color = "Titanium";
      }
      if (!metal) continue;

      const idAttr = p.attributes?.find((a) => /inner diameter|size/i.test(a.name));
      if (!idAttr?.terms?.length) continue;

      // Spiderchain sells by the ounce for base metals / precious metals (verify pack unit from price)
      const minor = p.prices?.currency_minor_unit ?? 2;
      const rawPrice = p.prices?.price ? Number(p.prices.price) / 10 ** minor : null;
      const price = rawPrice && rawPrice > 0 ? rawPrice : null;

      for (const term of idAttr.terms) {
        const frac = parseFracInch(term.name);
        if (!frac) continue;
        const idMm = FRAC_MM[frac];
        const matched = matchRingSize(wireMm, idMm, `${gNum} AWG`, frac);
        if (!matched) continue;
        const isPrecious = metal === "sterling-silver" || metal === "gold-filled";
        offers.push({
          supplier: "sc",
          metal,
          ringSize: matched.ringSize,
          match: matched.match,
          matchScore: matched.matchScore,
          supplierSize: `${gNum} AWG ${frac}"`,
          colors: [color],
          finish: color === "Oxidized Silver" ? "oxidized" : "bare",
          price,
          currency: "USD",
          packType: isPrecious ? "ozt" : "oz",
          packQty: 1,
          ringsPerPack: estimateRingsPerOz(wireMm, idMm, metal, isPrecious),
          ringsPerPackEstimated: true,
          url: p.permalink,
        });
      }
    }
    if (prods.length < 100) break;
  }
  return offers;
}

// ============================================================================
// Drop repeats of the same listing. Different listings stay separate, so every color keeps its own link, pack and price.
// ============================================================================
function mergeOffers(raw: CatalogOffer[]): CatalogOffer[] {
  const map = new Map<string, CatalogOffer>();
  for (const o of raw) {
    if (!o.colors.length) continue;
    const key = JSON.stringify([o.supplier, o.metal, o.ringSize, o.finish, o.url, o.supplierSize, o.price, o.packType, o.ringsPerPack]);
    map.set(key, { ...o, colors: [...new Set([...(map.get(key)?.colors ?? []), ...o.colors])].sort() });
  }
  return [...map.values()]
    .map(({ matchScore: _drop, ...rest }) => rest)
    .sort((a, b) => a.ringSize.localeCompare(b.ringSize) || a.metal.localeCompare(b.metal) || a.supplier.localeCompare(b.supplier));
}

async function main() {
  console.log("Scraping live chainmaille supplier catalogs...");
  const tasks: [string, () => Promise<CatalogOffer[]>][] = [
    ["Chainmail Joe", scrapeChainmailJoe],
    ["The Ring Lord", scrapeTheRingLord],
    ["Weave Got Maille", scrapeWeaveGotMaille],
    ["Metal Designz", scrapeMetalDesignz],
    ["Joshua Diliberto", scrapeJoshuaDiliberto],
    ["Tom's Ringshop", scrapeTomsRingshop],
    ["The Queen Ring", scrapeTheQueenRing],
    ["Urban Maille", scrapeUrbanMaille],
    ["Spiderchain", scrapeSpiderchain],
  ];

  const allRaw: CatalogOffer[] = [];
  for (const [label, fn] of tasks) {
    const t0 = Date.now();
    try {
      const rows = await fn();
      allRaw.push(...rows);
      console.log(`  ✓ ${label}: ${rows.length} listings (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (e) {
      console.error(`  ✗ ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const offers = mergeOffers(allRaw);
  const activeSupplierIds = new Set(offers.map((o) => o.supplier));
  const suppliers = SUPPLIERS.filter((s) => activeSupplierIds.has(s.id));

  // Build canonical color index from all colors actually observed in scraped listings
  const observedColors = new Set<string>();
  for (const o of offers) for (const c of o.colors) observedColors.add(c);
  const colors: Record<string, string> = {};
  for (const name of [...observedColors].sort()) {
    colors[name] = COLOR_HEX_MAP[name] ?? "#888888";
  }

  const output = {
    version: 1,
    scrapedAt: new Date().toISOString().slice(0, 10),
    usdRates: { USD: 1, CAD: 0.72, EUR: 1.08, AUD: 0.65 },
    suppliers,
    colors,
    offers,
  };

  const outPath = resolve("data/supplier-catalog.json");
  writeFileSync(outPath, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(`\nWrote ${outPath}`);
  console.log(`  Suppliers: ${suppliers.map((s) => s.short).join(", ")} (${suppliers.length})`);
  console.log(`  Offers: ${offers.length}`);
  console.log(`  Canonical colors: ${Object.keys(colors).length}`);
}

main();
