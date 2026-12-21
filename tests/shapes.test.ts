import { describe, expect, it } from "vitest";
import { analyzeTopology } from "../src/core/edit.ts";
import { solveE41 } from "../src/core/e41-solver.ts";
import { EMPTY, getRing, newPattern, rowLength, type Pattern, type RowMode } from "../src/core/pattern.ts";
import { findRingSize } from "../src/core/ring-sizes.ts";
import { addBorder, cleanSlopes, naturalDepth, notchEdge, pointEdge, removeFloating, roundCorners, type Edge } from "../src/core/shapes.ts";

const ring = '16 SWG 1/4"';
const size = findRingSize(ring)!;
const l = solveE41(size.idMm, size.wireMm, 0.5);
const sheet = (cols: number, rows: number, rowMode: RowMode = "alternating") => newPattern({ cols, rows, rowMode, ringSize: ring });

const filled = (p: Pattern, r: number, c: number) => getRing(p, r, c) !== EMPTY;
const rowCount = (p: Pattern, r: number) => {
  let n = 0;
  for (let c = 0; c < rowLength(p, r); c++) if (filled(p, r, c)) n++;
  return n;
};
const total = (p: Pattern) => p.rings.filter((v) => v !== EMPTY).length;

/** Every row cut the same from both ends. */
function expectMirroredRows(p: Pattern) {
  for (let r = 0; r < p.rows; r++) {
    const n = rowLength(p, r);
    for (let c = 0; c < n; c++) expect(filled(p, r, c), `row ${r} ring ${c}`).toBe(filled(p, r, n - 1 - c));
  }
}

function expectOneSolidPiece(p: Pattern) {
  const t = analyzeTopology(p);
  expect(t.floatingRings).toBe(0);
  expect(t.danglingRings).toBe(0);
  expect(t.pieces).toBe(1);
}

const sheets: [number, number, RowMode][] = [[16, 16, "equal"], [17, 16, "equal"], [16, 16, "alternating"], [17, 15, "alternating"], [30, 20, "alternating"]];

describe("pointEdge", () => {
  it.each(sheets)("tapers the bottom of a %i×%i %s sheet to a tip, mirrored and in one piece", (cols, rows, mode) => {
    const p = sheet(cols, rows, mode);
    const out = pointEdge(p, l, "bottom", naturalDepth(p, l, "bottom"));
    // Equal-rows sheets sit odd rows half a ring over, so a centered tip isn't mirrored ring-for-ring there.
    if (mode === "alternating") expectMirroredRows(out);
    expectOneSolidPiece(out);
    expect(rowCount(out, 0)).toBe(rowLength(out, 0)); // top untouched
    // Rows only get narrower toward the tip, and it ends at one or two rings.
    let last = Infinity;
    let lastFilledRow = 0;
    for (let r = 0; r < out.rows; r++) {
      const n = rowCount(out, r);
      if (n) lastFilledRow = r;
      expect(n).toBeLessThanOrEqual(last + 1); // alternating rows are one shorter, so allow 1 of jitter
      last = Math.min(last, n);
    }
    expect(lastFilledRow).toBeGreaterThanOrEqual(out.rows - 2);
    expect(rowCount(out, lastFilledRow)).toBeLessThanOrEqual(3);
  });

  it.each(["top", "left", "right"] as Edge[])("points the %s edge, leaving the opposite edge whole", (edge) => {
    const p = sheet(24, 24);
    const out = pointEdge(p, l, edge, naturalDepth(p, l, edge));
    expectOneSolidPiece(out);
    expect(total(out)).toBeLessThan(total(p));
    if (edge === "top") {
      expect(rowCount(out, p.rows - 1)).toBe(rowLength(p, p.rows - 1));
      expect(rowCount(out, 0)).toBeLessThanOrEqual(3);
    } else {
      // The middle row reaches the pointed side; the corners on that side are gone.
      const edgeCol = (r: number) => (edge === "left" ? 0 : rowLength(p, r) - 1);
      const farCol = (r: number) => (edge === "left" ? rowLength(p, r) - 1 : 0);
      expect(filled(out, 11, edgeCol(11)) || filled(out, 12, edgeCol(12))).toBe(true);
      expect(filled(out, 0, edgeCol(0))).toBe(false);
      expect(filled(out, p.rows - 1, edgeCol(p.rows - 1))).toBe(false);
      for (let r = 0; r < p.rows; r++) expect(filled(out, r, farCol(r))).toBe(true);
    }
  });

  it("depth 0 changes nothing", () => {
    const p = sheet(10, 10);
    expect(pointEdge(p, l, "bottom", 0)).toBe(p);
  });
});

describe("notchEdge", () => {
  it.each(sheets)("cuts a V into the bottom of a %i×%i %s sheet, keeping both tails", (cols, rows, mode) => {
    const p = sheet(cols, rows, mode);
    const depth = naturalDepth(p, l, "bottom");
    const out = notchEdge(p, l, "bottom", depth);
    if (mode === "alternating") expectMirroredRows(out);
    expectOneSolidPiece(out);
    const last = out.rows - 1;
    const n = rowLength(out, last);
    expect(filled(out, last, 0)).toBe(true);
    expect(filled(out, last, n - 1)).toBe(true);
    expect(filled(out, last, Math.floor(n / 2))).toBe(false);
    // The notch reaches roughly `depth` rows up the middle.
    const middleGone = Array.from({ length: out.rows }, (_, r) => !filled(out, r, Math.floor(rowLength(out, r) / 2))).filter(Boolean).length;
    expect(middleGone).toBeGreaterThanOrEqual(depth - 2);
    expect(middleGone).toBeLessThanOrEqual(depth + 1);
    expect(rowCount(out, 0)).toBe(rowLength(out, 0));
  });
});

describe("roundCorners", () => {
  it("rounds all four corners and leaves the edge middles alone", () => {
    const p = sheet(24, 24);
    const out = roundCorners(p, l, ["tl", "tr", "bl", "br"], 5);
    expectMirroredRows(out);
    expectOneSolidPiece(out);
    const lastRow = p.rows - 1;
    for (const [r, c] of [[0, 0], [0, rowLength(p, 0) - 1], [lastRow, 0], [lastRow, rowLength(p, lastRow) - 1]]) expect(filled(out, r, c)).toBe(false);
    expect(filled(out, 0, 12)).toBe(true);
    expect(filled(out, lastRow, 11)).toBe(true);
    expect(filled(out, 12, 0)).toBe(true);
    expect(filled(out, 12, rowLength(p, 12) - 1)).toBe(true);
    // Top-bottom mirror too, give or take the row stagger.
    expect(Math.abs(rowCount(out, 0) - rowCount(out, lastRow))).toBeLessThanOrEqual(1);
  });

  it("rounds only the corners asked for", () => {
    const p = sheet(20, 20);
    const out = roundCorners(p, l, ["tl", "tr"], 4);
    expect(filled(out, 0, 0)).toBe(false);
    expect(rowCount(out, p.rows - 1)).toBe(rowLength(p, p.rows - 1));
  });

  it("a bigger radius removes more rings", () => {
    const p = sheet(30, 30);
    const counts = [2, 4, 8].map((r) => total(roundCorners(p, l, ["tl", "tr", "bl", "br"], r)));
    expect(counts[0]).toBeGreaterThan(counts[1]);
    expect(counts[1]).toBeGreaterThan(counts[2]);
  });
});

describe("loose rings", () => {
  it.each(sheets)("no shape on a %i×%i %s sheet leaves a ring hanging by one link", (cols, rows, mode) => {
    const p = sheet(cols, rows, mode);
    for (const e of ["top", "bottom", "left", "right"] as Edge[]) {
      for (const d of [2, naturalDepth(p, l, e), 5]) {
        expectOneSolidPiece(pointEdge(p, l, e, d));
        expectOneSolidPiece(notchEdge(p, l, e, d));
      }
    }
    for (const r of [2, 3, 5]) expectOneSolidPiece(roundCorners(p, l, ["tl", "tr", "bl", "br"], r));
  });
});

describe("removeFloating", () => {
  it("drops rings with nothing to link to", () => {
    const p = sheet(10, 10);
    const rings = p.rings.map(() => EMPTY);
    rings[0] = 0; // lone ring
    rings[5 * p.cols + 4] = 0; // another lone ring
    const out = removeFloating({ ...p, rings });
    expect(total(out)).toBe(0);
  });
});

describe("cleanSlopes", () => {
  it.each(sheets)("every point on a %i×%i %s sheet steps in evenly, and the same on both sides", (cols, rows, mode) => {
    const p = sheet(cols, rows, mode);
    for (const { depth, rate, smooth } of cleanSlopes(p, "bottom", "point")) {
      const out = pointEdge(p, l, "bottom", depth);
      const ends = Array.from({ length: depth }, (_, i) => rows - 1 - i).map((r) => {
        const xs = Array.from({ length: rowLength(p, r) }, (_, c) => c).filter((c) => filled(out, r, c)).map((c) => c + (r % 2) / 2);
        return [xs[0], xs.at(-1)!];
      });
      for (const [a, b] of ends) expect(a + b, `depth ${depth}`).toBe(cols - 1);
      if (smooth) for (let i = 1; i < ends.length; i++) expect(ends[i - 1][0] - ends[i][0], `depth ${depth}`).toBe(rate);
    }
  });
});

describe("addBorder", () => {
  it("colors every outer ring of a plain sheet and nothing inside", () => {
    const p = sheet(10, 8, "equal");
    const out = addBorder(p, 1, 1);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 10; c++) expect(getRing(out, r, c)).toBe(r === 0 || r === 7 || c === 0 || c === 9 ? 1 : 0);
  });
  it("follows a cut edge, fills no gaps and skips holes inside the piece", () => {
    const cut = pointEdge(sheet(20, 20), l, "bottom", 6);
    const hole = 6 * cut.cols + 10;
    const p = { ...cut, rings: cut.rings.map((v, i) => (i === hole ? EMPTY : v)) };
    const out = addBorder(p, 1, 1);
    expect(total(out)).toBe(total(p));
    expect(out.rings[hole + 1]).toBe(0);
    for (let r = 14; r < 20; r++) {
      const row = Array.from({ length: rowLength(p, r) }, (_, c) => getRing(out, r, c)).filter((v) => v !== EMPTY);
      expect([row[0], row.at(-1)]).toEqual([1, 1]);
    }
  });
});
