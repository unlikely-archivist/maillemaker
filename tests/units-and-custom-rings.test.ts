import { describe, expect, it } from "vitest";
import { solveE41, validE41Layouts } from "../src/core/e41-solver.ts";
import { patternStats } from "../src/core/counts.ts";
import { newPattern } from "../src/core/pattern.ts";
import {
  customRingSize, customRingSizeId, customRingSizeProblem, findRingSize, isCustomRingSize, MIN_E41_AR,
  ringSizeId, ringSizeLabel, tryFindRingSize,
} from "../src/core/ring-sizes.ts";
import { defaultUnits } from "../src/app/units.ts";

describe("custom ring sizes", () => {
  it("round-trip through their id, so projects reopen", () => {
    const id = customRingSizeId(1.6, 6.4);
    expect(id).toBe("1.60 mm wire, 6.40 mm ID");
    expect(isCustomRingSize(id)).toBe(true);
    expect(findRingSize(id)).toEqual({ gauge: "custom", wireMm: 1.6, idInch: "", idMm: 6.4 });
    expect(ringSizeId(findRingSize(id))).toBe(id);
    expect(isCustomRingSize('16 SWG 1/4"')).toBe(false);
    expect(tryFindRingSize("nonsense")).toBeNull();
  });

  it("work through counts and size like any listed ring", () => {
    const p = newPattern({ cols: 10, rows: 10, ringSize: customRingSizeId(1.6, 6.4) });
    const l = solveE41(6.4, 1.6);
    const s = patternStats(p, l);
    expect(s.total).toBe(100);
    expect(s.widthMm).toBeGreaterThan(0);
    expect(s.weightGrams).toBeGreaterThan(0);
  });

  it("MIN_E41_AR matches the solver: just above weaves, just below doesn't, at any wire size", () => {
    for (const w of [0.8, 2.5]) {
      expect(validE41Layouts(MIN_E41_AR * w, w).length).toBeGreaterThan(0);
      expect(validE41Layouts((MIN_E41_AR - 0.05) * w, w).length).toBe(0);
    }
  }, 30_000);

  it("refuses rings that can't weave, and explains why", () => {
    expect(customRingSizeProblem(1.6, 6.4)).toBeNull();
    expect(customRingSizeProblem(1.6, 4.0)).toMatch(/too tight/);
    expect(customRingSizeProblem(1.0, 7.5)).toMatch(/too loose/);
    expect(customRingSizeProblem(0.2, 3)).toMatch(/Wire/);
    expect(customRingSizeProblem(1.6, -1)).toMatch(/outside diameter/);
    expect(customRingSizeProblem(NaN, 5)).toMatch(/both/);
  });

  it("are named by their mm sizes", () => {
    expect(ringSizeLabel(customRingSize(1.6, 6.4))).toBe("Custom: 1.60 × 6.40 mm (wire × inside)");
    const listed = findRingSize('16 SWG 1/4"');
    expect(ringSizeLabel(listed, "imperial")).toBe('16 SWG 1/4"');
    expect(ringSizeLabel(listed, "metric")).toMatch(/^\d\.\d\d × \d\.\d\d mm \(16 SWG 1\/4"\)$/);
  });
});

describe("measurement default", () => {
  it("goes by the browser's region", () => {
    expect(defaultUnits("en-US")).toBe("imperial");
    expect(defaultUnits("en-GB")).toBe("metric");
    expect(defaultUnits("de-DE")).toBe("metric");
    expect(defaultUnits("fr")).toBe("metric");
    expect(defaultUnits("en")).toBe("imperial");
  });
});
