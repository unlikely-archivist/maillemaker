import { describe, expect, it } from "vitest";
import { countRings, fabricationReportText, rowChart } from "../src/core/counts.ts";
import { analyzeTopology } from "../src/core/edit.ts";
import { countTrimmedRings, EMPTY, getRing, newPattern, resized, scaledPattern, withRings } from "../src/core/pattern.ts";
import { parseProjectFile, toProjectFile } from "../src/core/project-file.ts";

const layout = { sx: 5.2, sy: 5.0, tilt: 0.66 };

describe("anchored resize & scaling", () => {
  it("centers existing artwork when padding with anchor='center'", () => {
    const p = withRings(newPattern({ cols: 4, rows: 4, ringSize: '16 SWG 1/4"' }), [
      { row: 1, col: 1, color: 2 },
      { row: 2, col: 2, color: 2 },
    ]);
    const padded = resized(p, 8, 8, 0, "equal", "center");
    // offset is (8-4)/2 = 2
    expect(getRing(padded, 3, 3)).toBe(2);
    expect(getRing(padded, 4, 4)).toBe(2);
    expect(getRing(padded, 1, 1)).toBe(0);
  });

  it("scales existing artwork proportionally across the new grid", () => {
    const p = newPattern({ cols: 4, rows: 4, ringSize: '16 SWG 1/4"' });
    // left half red, right half silver
    const half = withRings(
      p,
      Array.from({ length: 4 }, (_, r) => [
        { row: r, col: 0, color: 2 },
        { row: r, col: 1, color: 2 },
      ]).flat(),
    );
    const big = scaledPattern(half, 8, 8);
    expect(getRing(big, 4, 0)).toBe(2);
    expect(getRing(big, 4, 3)).toBe(2);
    expect(getRing(big, 4, 4)).toBe(0);
    expect(getRing(big, 4, 7)).toBe(0);
  });

  it("reports trimmed ring count accurately before cropping", () => {
    const p = newPattern({ cols: 10, rows: 10, ringSize: '16 SWG 1/4"' });
    expect(countTrimmedRings(p, 6, 6, "center")).toBe(64);
    expect(countTrimmedRings(p, 12, 12, "center")).toBe(0);
  });
});

describe("project round-trip & fabrication consistency", () => {
  it("preserves explicit null cleared speed, projectName, and completedRows across save/open", () => {
    const p = withRings(newPattern({ cols: 6, rows: 6, ringSize: '16 SWG 1/4"', rowMode: "alternating" }), [
      { row: 0, col: 0, color: EMPTY },
      { row: 2, col: 2, color: 2 },
    ]);
    const saved = JSON.stringify(
      toProjectFile(p, { projectName: "Eye Patch", ringsPerHour: null, completedRows: [0, 1, 3] }),
    );
    const loaded = parseProjectFile(saved);
    expect(loaded.projectName).toBe("Eye Patch");
    expect(loaded.ringsPerHour).toBeNull();
    expect(loaded.completedRows).toEqual([0, 1, 3]);
    expect(loaded.pattern.rings).toEqual(p.rings);
  });

  it("fabrication report row runs sum to exact canonical ring counts including gaps", () => {
    const p = withRings(newPattern({ cols: 7, rows: 5, ringSize: '16 SWG 1/4"', rowMode: "alternating" }), [
      { row: 0, col: 0, color: EMPTY },
      { row: 2, col: 3, color: EMPTY },
      { row: 1, col: 2, color: 1 },
      { row: 3, col: 4, color: 2 },
    ]);
    const counts = countRings(p);
    const fromRuns = new Map<number, number>();
    for (const runs of rowChart(p)) {
      for (const r of runs) if (r.color !== EMPTY) fromRuns.set(r.color, (fromRuns.get(r.color) ?? 0) + r.length);
    }
    expect(fromRuns).toEqual(counts);
    const txt = fabricationReportText(p, layout, [layout], { projectName: "Eye Patch", sparePct: 10 });
    expect(txt).toContain("Eye Patch");
    expect(txt).toContain("includes +10% spare");
    expect(txt).toContain("gap");
  });
});

describe("E4-1 cutout topology analyzer", () => {
  it("reports a solid sheet with no gaps cleanly", () => {
    const p = newPattern({ cols: 6, rows: 6, ringSize: '16 SWG 1/4"' });
    expect(analyzeTopology(p)).toEqual({ hasGaps: false, pieces: 1, floatingRings: 0, danglingRings: 0 });
  });

  it("detects floating rings and disconnected islands created by cut-out gaps", () => {
    // Erase entire row 2 to split a 6x5 sheet into two separate pieces + isolate a single floating ring at (2, 2)
    const base = newPattern({ cols: 6, rows: 5, ringSize: '16 SWG 1/4"' });
    const cuts = [
      ...Array.from({ length: 6 }, (_, c) => ({ row: 1, col: c, color: EMPTY })),
      ...Array.from({ length: 6 }, (_, c) => ({ row: 3, col: c, color: EMPTY })),
      ...Array.from({ length: 6 }, (_, c) => ({ row: 2, col: c, color: c === 2 ? 1 : EMPTY })),
    ];
    const p = withRings(base, cuts);
    const topo = analyzeTopology(p);
    expect(topo.hasGaps).toBe(true);
    expect(topo.floatingRings).toBeGreaterThanOrEqual(1);
    expect(topo.pieces).toBeGreaterThan(1);
  });
});
