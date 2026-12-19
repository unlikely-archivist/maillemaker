import { describe, expect, it } from "vitest";
import { buildShoppingPlan, nearestStockedColor, stockedRingColors } from "../src/core/catalog.ts";
import { patternStats } from "../src/core/counts.ts";
import { solveE41 } from "../src/core/e41-solver.ts";
import { findRingSize } from "../src/core/ring-sizes.ts";
import { colorKey, EMPTY, mergeDuplicateColors, newPattern, swapPaletteColor, type Pattern } from "../src/core/pattern.ts";

const RING = '16 SWG 1/4"';

function sheet(): Pattern {
  const p = newPattern({ cols: 6, rows: 4, ringSize: RING });
  const stocked = stockedRingColors(RING);
  const black = stocked.find((c) => c.name.toLowerCase() === "black")!;
  const silver = stocked.find((c) => /silver/i.test(c.name))!;
  return { ...p, palette: [silver, black], rings: p.rings.map((v, i) => (v === EMPTY ? EMPTY : i % 3 === 0 ? 1 : 0)) };
}

describe("recoloring a palette color updates what gets bought", () => {
  it("nearestStockedColor names the real ring closest to a picked shade", () => {
    const red = nearestStockedColor("#c4161c", RING);
    expect(red?.name.toLowerCase()).toContain("red");
    expect(red?.catalogColor).toBe(red?.name);
    expect(nearestStockedColor("#c4161c", "not a size")).toBeNull();
  });

  it("swapping a color keeps every ring and changes the shopping list", () => {
    const p = sheet();
    const red = stockedRingColors(RING).find((c) => c.name.toLowerCase() === "red")!;
    const blackRings = p.rings.filter((v) => v === 1).length;
    const swapped = swapPaletteColor(p, 1, red);
    expect(swapped.rings).toEqual(p.rings);
    expect(swapped.palette[1].name).toBe("Red");
    const sz = findRingSize(RING), l = solveE41(sz.idMm, sz.wireMm, 0.5);
    const names = (q: Pattern) => buildShoppingPlan(q, patternStats(q, l).colors).lines.map((i) => i.name);
    expect(names(p)).toContain("Black");
    expect(names(swapped)).toContain("Red");
    expect(names(swapped)).not.toContain("Black");
    expect(swapped.rings.filter((v) => v === 1)).toHaveLength(blackRings);
  });

  it("swapping to a color already in the palette merges the two", () => {
    const p = sheet();
    const merged = swapPaletteColor(p, 1, p.palette[0]);
    expect(merged.palette).toHaveLength(1);
    expect(merged.rings.every((v) => v === 0 || v === EMPTY)).toBe(true);
  });

  it("mergeDuplicateColors leaves a palette of distinct colors alone", () => {
    const p = sheet();
    expect(mergeDuplicateColors(p)).toBe(p);
    expect(new Set(p.palette.map(colorKey)).size).toBe(2);
  });
});
