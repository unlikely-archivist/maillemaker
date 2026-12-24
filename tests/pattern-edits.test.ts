import { describe, expect, it } from "vitest";
import { expandSheet, replaceColor, rotatePattern } from "../src/core/edit.ts";
import { EMPTY, newPattern, rowLength, type Pattern } from "../src/core/pattern.ts";
import { JAPANESE_SIZE_PAIRS } from "../src/core/japanese.ts";

const ringSize = '16 SWG 1/4"';
const count = (p: Pattern) => p.rings.filter((c) => c !== EMPTY).length;
const colors = (p: Pattern) => p.rings.filter((c) => c !== EMPTY).sort((a, b) => a - b);

/** Alternating sheet where every ring has its own number, so a lost or moved ring shows up. */
function numbered(cols: number, rows: number): Pattern {
  const p = newPattern({ cols, rows, rowMode: "alternating", ringSize });
  let n = 0;
  return { ...p, rings: p.rings.map((c) => (c === EMPTY ? EMPTY : n++)) };
}

describe("replaceColor", () => {
  it("fills gaps without adding rings to the unused slots of short rows", () => {
    const p = newPattern({ cols: 4, rows: 4, rowMode: "alternating", ringSize, background: EMPTY });
    const filled = replaceColor(p, EMPTY, 0);
    expect(count(filled)).toBe(14);
    for (const r of [1, 3]) expect(filled.rings[r * 4 + rowLength(p, r)]).toBe(EMPTY);
  });
});

describe("rotatePattern on alternating rows", () => {
  it.each([[4, 4], [5, 4], [4, 5], [7, 3]])("keeps every ring of a %i x %i sheet in both directions", (cols, rows) => {
    const p = numbered(cols, rows);
    for (const dir of ["cw", "ccw"] as const) expect(colors(rotatePattern(p, dir))).toEqual(colors(p));
    const back = rotatePattern(rotatePattern(p, "cw"), "ccw");
    expect(back.rings).toEqual(p.rings);
  });
});

describe("expandSheet", () => {
  it.each(["top", "bottom", "left", "right"] as const)("never shrinks a sheet larger than the limit (%s)", (side) => {
    const p = newPattern({ cols: 450, rows: 420, ringSize });
    const next = expandSheet(p, side, 4, EMPTY);
    expect([next.cols, next.rows]).toEqual([450, 420]);
    expect(count(next)).toBe(count(p));
  });

  it("stops at 400 rings for ordinary sheets", () => {
    expect(expandSheet(newPattern({ cols: 398, rows: 5, ringSize }), "right").cols).toBe(400);
  });

  it("stops Japanese weaves at 200 rings", () => {
    const p = newPattern({ cols: 198, rows: 5, ringSize: JAPANESE_SIZE_PAIRS[0].large, weave: "jpn12-2", smallRingSize: JAPANESE_SIZE_PAIRS[0].small });
    expect(expandSheet(p, "right").cols).toBe(200);
  });

  it("keeps every ring when only an odd number of rows fits above alternating rows", () => {
    const p = numbered(4, 397);
    expect(colors(expandSheet(p, "top", 4, EMPTY))).toEqual(colors(p));
  });
});
