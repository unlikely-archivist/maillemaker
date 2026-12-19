import { describe, expect, it } from "vitest";
import {
  buildShoppingPlan,
  checkPatternAvailability,
  inferColorMetal,
  knownColorsFor,
  offerKey,
  offersForColor,
  SUPPLIER_CATALOG,
} from "../src/core/catalog.ts";
import { patternStats } from "../src/core/counts.ts";
import { solveE41 } from "../src/core/e41-solver.ts";
import { expandSheet, rotatePattern } from "../src/core/edit.ts";
import { getMetal, isPreciousMetal, metalDensity } from "../src/core/metals.ts";
import { colorKey, EMPTY, newPattern, withRings } from "../src/core/pattern.ts";
import { aspectRatio, e41FitLabel, findRingSize, RING_SIZES, ringMassGrams, ringSizeId } from "../src/core/ring-sizes.ts";

describe("Metrology & Supplier Catalog Accuracy", () => {
  it("every ring size in RING_SIZES matches BS 3737 SWG / ASTM B258 AWG and exact fractional inch mm", () => {
    const swgExact: Record<string, number> = { "14 SWG": 2.03, "16 SWG": 1.63, "18 SWG": 1.22, "20 SWG": 0.91 };
    const awgExact: Record<string, number> = { "20 AWG": 0.81 };
    for (const s of RING_SIZES) {
      const expectedWire = swgExact[s.gauge] ?? awgExact[s.gauge];
      expect(expectedWire, `unknown gauge ${s.gauge}`).toBeDefined();
      expect(s.wireMm, ringSizeId(s)).toBeCloseTo(expectedWire, 2);
      const [num, den] = s.idInch.split("/").map(Number);
      const exactId = (num / den) * 25.4;
      expect(Math.abs(s.idMm - exactId), ringSizeId(s)).toBeLessThanOrEqual(0.006);
      expect(aspectRatio(s), ringSizeId(s)).toBeGreaterThanOrEqual(3.2);
      expect(aspectRatio(s), ringSizeId(s)).toBeLessThanOrEqual(6.6);
      expect(["very tight", "tight", "ideal", "loose", "very loose"]).toContain(e41FitLabel(s));
    }
  });

  it("metal densities and ring mass scale proportionally across aluminum, stainless, and sterling silver", () => {
    const sz = findRingSize('16 SWG 1/4"');
    const alMass = ringMassGrams(sz, metalDensity("bright-aluminum"));
    const ssMass = ringMassGrams(sz, metalDensity("stainless-steel"));
    const agMass = ringMassGrams(sz, metalDensity("sterling-silver"));
    expect(ssMass / alMass).toBeCloseTo(7.93 / 2.70, 3);
    expect(agMass / alMass).toBeCloseTo(10.36 / 2.70, 3);
    expect(isPreciousMetal("sterling-silver")).toBe(true);
    expect(isPreciousMetal("gold-filled")).toBe(true);
    expect(isPreciousMetal("stainless-steel")).toBe(false);
    expect(getMetal("gold-filled").densityGcm3).toBeCloseTo(8.68, 2);
  });

  it("never substitutes anodized aluminum offers when bright-aluminum is requested", () => {
    const offers = offersForColor(
      { name: "Bright Aluminum", hex: "#c9ccd1", metal: "bright-aluminum", catalogColor: "Bright Aluminum" },
      '16 SWG 1/4"',
    );
    expect(offers.length).toBeGreaterThan(0);
    expect(offers.every((o) => o.metal === "bright-aluminum")).toBe(true);
  });

  it("defaultMetal changes pattern weight when starter palette swatches have no explicit metal override", () => {
    const base = newPattern({
      cols: 10,
      rows: 10,
      ringSize: '16 SWG 1/4"',
      palette: [{ name: "silver", hex: "#c9ccd1", catalogColor: "Bright Aluminum" }],
      background: 0,
    });
    const sz = findRingSize('16 SWG 1/4"');
    const l = solveE41(sz.idMm, sz.wireMm, 0.5);
    const alStats = patternStats(base, l);
    const ssStats = patternStats({ ...base, defaultMetal: "stainless-steel" }, l);
    expect(inferColorMetal(base.palette[0], "stainless-steel")).toBe("stainless-steel");
    expect(ssStats.weightGrams / alStats.weightGrams).toBeCloseTo(7.93 / 2.70, 2);
  });

  it("scraped catalog has zero empty color arrays, zero invalid hexes, and clean multi-supplier coverage", () => {
    expect(SUPPLIER_CATALOG.suppliers.length).toBeGreaterThanOrEqual(7);
    expect(SUPPLIER_CATALOG.offers.length).toBeGreaterThan(200);
    for (const o of SUPPLIER_CATALOG.offers) {
      expect(o.colors.length, `${o.supplier} ${o.ringSize} ${o.metal}`).toBeGreaterThan(0);
      expect(o.ringsPerPack, `${o.supplier} ${o.ringSize}`).toBeGreaterThan(0);
      if (o.metal === "bright-aluminum") {
        expect(o.colors.every((c) => c === "Bright Aluminum" || c === "Silver")).toBe(true);
      }
      if (o.metal === "titanium") {
        expect(o.colors.includes("Red")).toBe(false);
        expect(o.colors.includes("Black")).toBe(false);
      }
      if (o.metal === "niobium") {
        expect(o.colors.includes("Red")).toBe(false);
      }
    }
    for (const [name, hex] of Object.entries(SUPPLIER_CATALOG.colors)) {
      expect(hex, name).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("keeps two finishes from one shop apart", () => {
    const black = { name: "Black", hex: "#161619", metal: "anodized-aluminum" as const, catalogColor: "Black" };
    const p = newPattern({ cols: 10, rows: 10, ringSize: '18 SWG 3/16"', palette: [black] });
    const counts = [{ index: 0, name: "Black", hex: black.hex, count: 100 }];
    const offers = offersForColor(black, '18 SWG 3/16"').filter((o) => o.supplier === "trl");
    expect(new Set(offers.map((o) => o.finish)).size).toBeGreaterThan(1);
    for (const offer of offers) {
      const [line] = buildShoppingPlan(p, counts, { preferredOffers: { [colorKey(black)]: offerKey(offer) } }).lines;
      expect(line.selectedOffer).toBe(offer);
      expect(line.estimatedNativeCost).toBe(offer.price);
    }
  });

  it("only offers rings in the metal the label and weight use", () => {
    const silver = { name: "Silver", hex: "#c9ccd1", catalogColor: "Bright Aluminum" };
    const red = { name: "Red", hex: "#b01c1c" };
    const size = '16 SWG 1/4"';
    for (const c of [silver, red]) {
      for (const metal of ["anodized-aluminum", "stainless-steel", "sterling-silver", "copper"] as const) {
        for (const o of offersForColor(c, size, metal)) expect(o.metal).toBe(inferColorMetal(c, metal));
      }
    }
    expect(offersForColor(silver, size).length).toBeGreaterThan(0);
    expect(offersForColor(silver, size, "stainless-steel").length).toBeGreaterThan(0);
    expect(offersForColor(red, size, "stainless-steel")).toEqual([]);
  });

  it("keeps a custom price with its color when another color is removed", () => {
    const red = { name: "Red", hex: "#b01c1c" }, blue = { name: "Blue", hex: "#1c4ec4" };
    const priceOverrides = { [colorKey(blue)]: 7 };
    const plan = (palette: (typeof red)[]) =>
      buildShoppingPlan(
        newPattern({ cols: 4, rows: 4, ringSize: '16 SWG 1/4"', palette }),
        palette.map((c, index) => ({ index, ...c, count: 8 })),
        { priceOverrides },
      ).lines.map((l) => [l.name, l.packPriceOverride]);
    expect(plan([red, blue])).toEqual([["Red", undefined], ["Blue", 7]]);
    expect(plan([blue])).toEqual([["Blue", 7]]);
    expect(plan([red])).toEqual([["Red", undefined]]);
  });

  it("knownColorsFor, checkPatternAvailability, and buildShoppingPlan calculate packs and costs accurately", () => {
    const aa16 = knownColorsFor('16 SWG 1/4"', "anodized-aluminum");
    expect(aa16.length).toBeGreaterThan(10);
    expect(aa16.some((c) => c.name === "Black" && c.suppliersInSize.length >= 2)).toBe(true);

    let p = newPattern({
      cols: 20,
      rows: 20,
      ringSize: '16 SWG 1/4"',
      palette: [
        { name: "Bright Aluminum", hex: "#c9ccd1", metal: "bright-aluminum", catalogColor: "Bright Aluminum" },
        { name: "Black", hex: "#161619", metal: "anodized-aluminum", catalogColor: "Black" },
        { name: "Neon Imaginary", hex: "#12ff34" },
      ],
      background: 0,
    });
    p = withRings(p, [
      { row: 0, col: 0, color: 1 },
      { row: 0, col: 1, color: 1 },
      { row: 1, col: 0, color: 2 },
    ]);

    const avail = checkPatternAvailability(p, '16 SWG 1/4"');
    expect(avail.find((a) => a.name === "Black")?.stockedInTarget).toBe(true);
    expect(avail.find((a) => a.name === "Neon Imaginary")?.stockedInTarget).toBe(false);

    const sz = findRingSize('16 SWG 1/4"');
    const l = solveE41(sz.idMm, sz.wireMm, 0.5);
    const stats = patternStats(p, l);
    const plan = buildShoppingPlan(p, stats.colors, { sparePct: 10 });
    expect(plan.bySupplier.length).toBeGreaterThanOrEqual(1);
    expect(plan.unmatched.some((u) => u.name === "Neon Imaginary")).toBe(true);
    expect(plan.estimatedTotalUsd).toBeGreaterThan(0);
    expect(plan.totalPacks).toBeGreaterThanOrEqual(2);
  });

  it("rotatePattern rotates 90° CW/CCW swapping cols and rows, and 4 rotations return the exact original", () => {
    let p = newPattern({ cols: 6, rows: 4, ringSize: '16 SWG 1/4"', background: 0 });
    p = withRings(p, [
      { row: 0, col: 1, color: 1 },
      { row: 2, col: 5, color: 2 },
    ]);
    const cw = rotatePattern(p, "cw");
    expect(cw.cols).toBe(4);
    expect(cw.rows).toBe(6);
    expect(cw.rings[1 * cw.cols + 3]).toBe(1); // (0,1) -> (1, 4-1-0=3)
    const back = rotatePattern(rotatePattern(rotatePattern(cw, "cw"), "cw"), "cw");
    expect(back.cols).toBe(p.cols);
    expect(back.rows).toBe(p.rows);
    expect(back.rings).toEqual(p.rings);
  });

  it("expandSheet adds rows/cols cleanly onto any edge without disturbing existing artwork", () => {
    let p = newPattern({ cols: 6, rows: 5, ringSize: '16 SWG 1/4"', background: 0 });
    p = withRings(p, [{ row: 1, col: 2, color: 2 }]);
    const topExp = expandSheet(p, "top", 3, EMPTY);
    expect(topExp.rows).toBe(8);
    expect(topExp.cols).toBe(6);
    expect(topExp.rings[0]).toBe(EMPTY);
    expect(topExp.rings[(1 + 3) * 6 + 2]).toBe(2);

    const leftExp = expandSheet(p, "left", 2, 0);
    expect(leftExp.cols).toBe(8);
    expect(leftExp.rings[1 * 8 + (2 + 2)]).toBe(2);
  });
});
