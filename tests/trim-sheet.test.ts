import { describe, expect, it } from "vitest";
import { expandSheet, trimEmptyEdges, trimSheet } from "../src/core/edit.ts";
import { EMPTY, getRing, newPattern, rowLength, type Pattern, type RowMode } from "../src/core/pattern.ts";

const ring = '16 SWG 1/4"';
const palette = [{ name: "Silver", hex: "#c9ccd1" }, { name: "Red", hex: "#b8181e" }];
/** A sheet whose every ring is numbered by position, so moves are easy to check. */
function marked(cols: number, rows: number, rowMode: RowMode = "alternating"): Pattern {
  const p = newPattern({ cols, rows, rowMode, ringSize: ring, palette });
  return { ...p, rings: p.rings.map((_, i) => (i % cols < rowLength(p, Math.floor(i / cols)) ? i : EMPTY)) };
}
const filled = (p: Pattern) => p.rings.filter((v) => v !== EMPTY).length;
/** Rings row by row, real slots only (short alternating rows have an unused slot at the end). */
const realRings = (p: Pattern) => Array.from({ length: p.rows }, (_, r) => Array.from({ length: rowLength(p, r) }, (_, c) => getRing(p, r, c)));

describe("trimSheet", () => {
  it.each(["equal", "alternating"] as RowMode[])("trims each edge without moving the rest (%s rows)", (mode) => {
    const p = marked(10, 10, mode);
    const right = trimSheet(p, "right", 3).pattern;
    expect([right.cols, right.rows]).toEqual([7, 10]);
    for (let r = 0; r < 10; r++) for (let c = 0; c < rowLength(right, r); c++) expect(getRing(right, r, c)).toBe(getRing(p, r, c));

    const left = trimSheet(p, "left", 2).pattern;
    expect(left.cols).toBe(8);
    for (let r = 0; r < 10; r++) for (let c = 0; c < rowLength(left, r); c++) expect(getRing(left, r, c)).toBe(getRing(p, r, c + 2));

    const bottom = trimSheet(p, "bottom", 4).pattern;
    expect(bottom.rows).toBe(6);
    for (let r = 0; r < 6; r++) for (let c = 0; c < rowLength(bottom, r); c++) expect(getRing(bottom, r, c)).toBe(getRing(p, r, c));

    const top = trimSheet(p, "top", 4).pattern;
    expect(top.rows).toBe(6);
    for (let r = 0; r < 6; r++) for (let c = 0; c < rowLength(top, r); c++) expect(getRing(top, r, c)).toBe(getRing(p, r + 4, c));
  });

  it("counts the rings it cuts", () => {
    const p = newPattern({ cols: 10, rows: 10, rowMode: "equal", ringSize: ring, palette });
    expect(trimSheet(p, "bottom", 2).removed).toBe(20);
    expect(trimSheet(p, "right", 1).removed).toBe(10);
  });

  it("trims the top of alternating rows in pairs, so long rows stay long", () => {
    const p = marked(10, 10, "alternating");
    expect(trimSheet(p, "top", 3).pattern.rows).toBe(8);
    expect(trimSheet(p, "top", 1).pattern).toBe(p);
    expect(trimSheet(marked(10, 10, "equal"), "top", 3).pattern.rows).toBe(7);
  });

  it("stops at a 2×2 sheet", () => {
    const p = marked(5, 5, "equal");
    expect(trimSheet(p, "right", 40).pattern.cols).toBe(2);
    const tiny = marked(2, 2, "equal");
    expect(trimSheet(tiny, "left", 1).pattern).toBe(tiny);
  });

  it("undoes an expand exactly", () => {
    const p = marked(8, 8, "alternating");
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const back = trimSheet(expandSheet(p, side, 4, EMPTY), side, 4);
      expect(back.removed).toBe(0);
      expect(realRings(back.pattern)).toEqual(realRings(p));
      expect([back.pattern.cols, back.pattern.rows]).toEqual([p.cols, p.rows]);
    }
  });
});

describe("trimEmptyEdges", () => {
  it("cuts empty margins on every side and keeps every ring", () => {
    const p = marked(8, 8, "alternating");
    let padded = expandSheet(p, "top", 4, EMPTY);
    padded = expandSheet(padded, "bottom", 3, EMPTY);
    padded = expandSheet(padded, "left", 5, EMPTY);
    padded = expandSheet(padded, "right", 2, EMPTY);
    const out = trimEmptyEdges(padded);
    expect([out.cols, out.rows]).toEqual([8, 8]);
    expect(realRings(out)).toEqual(realRings(p));
    expect(filled(out)).toBe(filled(p));
  });

  it("leaves a sheet with no empty edges alone", () => {
    const p = marked(6, 6, "equal");
    expect(trimEmptyEdges(p)).toBe(p);
  });
});
