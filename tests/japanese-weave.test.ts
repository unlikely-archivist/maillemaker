import { describe, expect, it } from "vitest";
import { buildShoppingPlan } from "../src/core/catalog.ts";
import { countRings, countSmallRings, patternStats, rowJoins, sizeGroups } from "../src/core/counts.ts";
import { expandSheet, floodFillSmall, linkedNeighbors, mirror, mirrorRefs, replaceColor, rotatePattern, trimSheet } from "../src/core/edit.ts";
import { DEFAULT_IMAGE_SETTINGS, imageToPattern, type Pixels } from "../src/core/image-to-pattern.ts";
import {
  JAPANESE_SIZE_PAIRS,
  japaneseLayouts,
  japaneseSizeProblem,
  joinBetween,
  joinTarget,
  smallColor,
  smallExists,
  smallsAround,
} from "../src/core/japanese.ts";
import { EMPTY, getRingRef, mergeDuplicateColors, newPattern, resized, scaledPattern, withRings, type Pattern } from "../src/core/pattern.ts";
import { parseProjectFile, toProjectFile } from "../src/core/project-file.ts";
import { findRingSize } from "../src/core/ring-sizes.ts";

const LARGE = '18 SWG 5/16"', SMALL = '18 SWG 5/32"';
const sheet = (weave: "jpn12-2" | "jpn6-1", cols = 10, rows = 8, rowMode: "equal" | "alternating" = "equal") =>
  newPattern({ cols, rows, rowMode, ringSize: LARGE, weave, smallRingSize: SMALL });
const layout = japaneseLayouts(findRingSize(LARGE), findRingSize(SMALL))[16];

/** Paint one join's small rings (all copies) a color. */
function paintJoin(p: Pattern, a: [number, number], b: [number, number], color: number): Pattern {
  const j = joinBetween(p, a, b)!;
  const per = p.weave === "jpn12-2" ? 2 : 1;
  return withRings(p, Array.from({ length: per }, (_, q) => ({ row: j.r, col: j.c, small: j.j * per + q, color })));
}
const joinColor = (p: Pattern, a: [number, number], b: [number, number], q = 0) => {
  const j = joinBetween(p, a, b)!;
  return smallColor(p, j.r, j.c, j.j * (p.weave === "jpn12-2" ? 2 : 1) + q);
};

describe("Japanese weave sheets", () => {
  it("counts large rings and the small rings joining every pair of neighbors", () => {
    // 10 × 8 equal rows: 9 joins across each row, 19 down between each pair of rows
    const joins = 9 * 8 + 19 * 7;
    expect(sizeGroups(sheet("jpn12-2")).map((g) => g.total)).toEqual([80, joins * 2]);
    expect(sizeGroups(sheet("jpn6-1")).map((g) => g.total)).toEqual([80, joins]);
    // alternating rows: short rows have 9 rings, each linking down to 2 rings
    const alt = sheet("jpn6-1", 10, 8, "alternating");
    expect(countRings(alt).get(0)).toBe(10 * 4 + 9 * 4);
    expect(countSmallRings(alt).get(0)).toBe(9 * 4 + 8 * 4 + 18 * 7);
  });

  it("each large ring away from the edge joins 6 neighbors through 12 (12-2) or 6 (6-1) small rings", () => {
    expect(smallsAround(sheet("jpn12-2"), 3, 4)).toHaveLength(12);
    expect(smallsAround(sheet("jpn6-1"), 3, 4)).toHaveLength(6);
    expect(linkedNeighbors(sheet("jpn6-1"), 3, 4)).toHaveLength(6);
  });

  it("paints small rings one at a time, and a small ring only counts while both its large rings are there", () => {
    let p = sheet("jpn12-2");
    p = { ...p, palette: [...p.palette.slice(0, 1), { name: "Red", hex: "#cc2222" }] };
    p = withRings(p, [{ row: 2, col: 3, small: 1, color: 1 }]);
    expect(getRingRef(p, { row: 2, col: 3, small: 1 })).toBe(1);
    expect(getRingRef(p, { row: 2, col: 3, small: 0 })).toBe(0); // its partner in the doubled join is untouched
    expect(countSmallRings(p).get(1)).toBe(1);
    // cutting out the large ring removes every small ring hanging on it, without forgetting their colors
    const cut = withRings(p, [{ row: 2, col: 3, color: EMPTY }]);
    expect(smallExists(cut, 2, 3, 1)).toBe(false);
    expect(countSmallRings(cut).get(1)).toBeUndefined();
    expect(getRingRef(withRings(cut, [{ row: 2, col: 3, color: 0 }]), { row: 2, col: 3, small: 1 })).toBe(1);
    // leaving out every small ring of a join unlinks the two large rings
    const [tr, tc] = joinTarget(2, 3, 0);
    const unjoined = paintJoin(p, [2, 3], [tr, tc], EMPTY);
    expect(linkedNeighbors(unjoined, 2, 3).some(([r, c]) => r === tr && c === tc)).toBe(false);
  });

  it("replace, flood fill and palette merges reach small rings too", () => {
    let p = sheet("jpn6-1", 6, 6);
    p = { ...p, palette: [p.palette[0], { name: "Red", hex: "#cc2222" }, { ...p.palette[0] }] };
    expect(countSmallRings(replaceColor(p, 0, 1)).get(1)).toBe(countSmallRings(p).get(0));
    expect(countSmallRings(floodFillSmall(p, { row: 2, col: 2, small: 0 }, 1)).get(1)).toBe(countSmallRings(p).get(0));
    const merged = mergeDuplicateColors(withRings(p, [{ row: 1, col: 1, small: 0, color: 2 }]));
    expect(merged.palette).toHaveLength(2);
    expect(getRingRef(merged, { row: 1, col: 1, small: 0 })).toBe(0);
  });

  it("growing, trimming and resizing keep each join's colors with its large rings", () => {
    let p = sheet("jpn12-2", 8, 8, "alternating");
    p = { ...p, palette: [p.palette[0], { name: "Red", hex: "#cc2222" }] };
    p = paintJoin(p, [4, 3], [5, 3], 1);
    const grown = expandSheet(p, "left", 3);
    expect(joinColor(grown, [4, 6], [5, 6])).toBe(1);
    expect(joinColor(grown, [4, 6], [5, 6], 1)).toBe(1);
    const grownTop = expandSheet(p, "top", 2);
    expect(joinColor(grownTop, [6, 3], [7, 3])).toBe(1);
    const trimmed = trimSheet(p, "top", 2).pattern;
    expect(joinColor(trimmed, [2, 3], [3, 3])).toBe(1);
    expect(countSmallRings(trimmed).get(1)).toBe(2);
    const bigger = resized(p, 10, 10, 0, p.rowMode, "tl");
    expect(joinColor(bigger, [4, 3], [5, 3])).toBe(1);
    expect(countSmallRings(scaledPattern(p, 16, 16)).get(1)).toBeGreaterThan(0);
  });

  it("flipping moves painted joins with their rings; turning by 90° isn't offered", () => {
    let p = sheet("jpn6-1", 7, 6, "alternating");
    p = { ...p, palette: [p.palette[0], { name: "Red", hex: "#cc2222" }] };
    p = paintJoin(p, [2, 1], [2, 2], 1);
    const flipped = mirror(p, "x");
    expect(joinColor(flipped, [2, 5], [2, 4])).toBe(1);
    expect(countSmallRings(flipped).get(1)).toBe(1);
    expect(rotatePattern(p, "cw")).toBe(p);
    // mirrored painting finds the twin join
    const twins = mirrorRefs(p, { row: 2, col: 1, small: 0 }, "x");
    expect(twins).toHaveLength(2);
  });

  it("saves and reopens, and older files without a weave still open as E4-1", () => {
    let p = sheet("jpn12-2", 6, 5);
    p = withRings(p, [{ row: 1, col: 1, small: 3, color: EMPTY }]);
    const back = parseProjectFile(JSON.stringify(toProjectFile(p))).pattern as Pattern;
    expect(back.weave).toBe("jpn12-2");
    expect(back.ringSizes).toEqual([LARGE, SMALL]);
    expect(getRingRef(back, { row: 1, col: 1, small: 3 })).toBe(EMPTY);
    const broken = { ...p, smallRings: p.smallRings!.slice(1) };
    expect(() => parseProjectFile(JSON.stringify(toProjectFile(broken)))).toThrow(/small ring/);
    const e41 = parseProjectFile(JSON.stringify(toProjectFile(newPattern({ cols: 4, rows: 4, ringSize: LARGE })))).pattern;
    expect(e41.weave).toBeUndefined();
  });

  it("spaces large rings from touching up to as far as the small rings reach", () => {
    const large = findRingSize(LARGE), small = findRingSize(SMALL);
    const all = japaneseLayouts(large, small);
    expect(all[0].sx).toBeCloseTo(large.idMm + 2 * large.wireMm, 5);
    expect(all.at(-1)!.sx - (large.idMm + large.wireMm)).toBeCloseTo(small.idMm - large.wireMm, 5);
    expect(all.every((l) => l.tilt === 0 && Math.abs(l.sy - (l.sx * Math.sqrt(3)) / 2) < 1e-9)).toBe(true);
  });

  it("suggested ring size pairs pass the minimum aspect ratios; tight ones get a warning", () => {
    for (const pair of JAPANESE_SIZE_PAIRS) {
      expect(japaneseSizeProblem("jpn12-2", findRingSize(pair.large), findRingSize(pair.small))).toBeNull();
      expect(japaneseSizeProblem("jpn6-1", findRingSize(pair.large), findRingSize(pair.small))).toBeNull();
    }
    expect(japaneseSizeProblem("jpn12-2", findRingSize('18 SWG 7/32"'), findRingSize(SMALL))).toMatch(/Large rings/);
    expect(japaneseSizeProblem("jpn12-2", findRingSize(SMALL), findRingSize(LARGE))).toMatch(/bigger/);
  });

  it("weight and the shopping list cover both ring sizes", () => {
    const p = sheet("jpn12-2", 6, 6);
    const s = patternStats(p, layout);
    expect(s.groups.map((g) => g.ringSize)).toEqual([LARGE, SMALL]);
    expect(s.total).toBe(s.groups[0].total + s.groups[1].total);
    const largeOnly = patternStats({ ...newPattern({ cols: 6, rows: 6, ringSize: LARGE }) }, layout);
    expect(s.weightGrams).toBeGreaterThan(largeOnly.weightGrams);
    const plan = buildShoppingPlan(p, s.groups);
    expect(plan.lines.map((l) => [l.ringSize, l.sizeLabel])).toEqual([[LARGE, "Large rings"], [SMALL, "Small rings"]]);
    expect(plan.lines[0].prefKey).not.toBe(plan.lines[1].prefKey);
  });

  it("weave steps list every small ring once, row by row", () => {
    const p = sheet("jpn12-2", 7, 5, "alternating");
    let listed = 0;
    for (let r = 0; r < p.rows; r++) {
      const { side, down } = rowJoins(p, r);
      listed += [...side, ...down].reduce((n, x) => n + x.length, 0);
      if (r === p.rows - 1) expect(down).toEqual([]);
    }
    expect(listed).toBe(countSmallRings(p).get(0));
  });

  it("colors small rings from a picture by where they sit", () => {
    let base = sheet("jpn6-1", 10, 10, "alternating");
    base = { ...base, palette: [{ name: "Silver", hex: "#c9ccd1" }, { name: "Red", hex: "#cc2222" }] };
    const w = 200, h = 200, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < 100 ? [204, 34, 34, 255] : [201, 204, 209, 255], (y * w + x) * 4);
    const img: Pixels = { width: w, height: h, data };
    const p = imageToPattern(img, base, layout, { ...DEFAULT_IMAGE_SETTINGS, fit: "stretch", allowed: [0, 1], background: 0, removeLone: false, knockout: false });
    expect(getRingRef(p, { row: 4, col: 1 })).toBe(1);
    expect(getRingRef(p, { row: 4, col: 8 })).toBe(0);
    expect(joinColor(p, [4, 1], [4, 2])).toBe(1);
    expect(joinColor(p, [4, 7], [4, 8])).toBe(0);
  });
});
