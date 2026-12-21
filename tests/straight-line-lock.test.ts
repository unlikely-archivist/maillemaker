import { describe, expect, it } from "vitest";
import { straightRun } from "../src/core/edit.ts";
import { newPattern } from "../src/core/pattern.ts";

const p = newPattern({ cols: 20, rows: 20, ringSize: '16 SWG 1/4"' });
const run = (start: { row: number; col: number }, hit: { row: number; col: number }) => straightRun(p, start, hit, 8, 5);
const x = (q: { row: number; col: number }) => q.col + (q.row % 2) / 2;

describe("straightRun", () => {
  const start = { row: 4, col: 3 };
  it("keeps a mostly sideways stroke on the starting row", () => {
    const line = run(start, { row: 5, col: 9 });
    expect(line.every((q) => q.row === 4)).toBe(true);
    expect(line.at(-1)).toEqual({ row: 4, col: 9 });
  });
  it("keeps a mostly up-down stroke on the starting column", () => {
    const line = run(start, { row: 14, col: 4 });
    expect(line.every((q) => q.col === 3)).toBe(true);
    expect(line).toHaveLength(11);
  });
  it.each([[1, 1], [1, -1], [-1, 1], [-1, -1]])("follows the weave's diagonal (rows %i, sideways %i) without wobbling", (down, over) => {
    const from = { row: 10, col: 10 };
    const line = run(from, { row: 10 + 8 * down, col: 10 + 4 * over });
    expect(line).toHaveLength(9);
    line.forEach((q, i) => {
      expect(q.row).toBe(10 + i * down);
      expect(x(q)).toBe(10 + (i * over) / 2);
    });
  });
  it("draws only the starting ring when the cursor hasn't moved", () => {
    expect(run(start, start)).toEqual([start]);
  });
  it("stops at the edge of the sheet", () => {
    expect(run({ row: 18, col: 18 }, { row: 19, col: 19 }).every((q) => q.row < 20 && q.col < 20)).toBe(true);
  });
});
