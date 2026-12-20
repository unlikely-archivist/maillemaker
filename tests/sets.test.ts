import { describe, expect, it } from "vitest";
import { linkedNeighbors } from "../src/core/edit.ts";
import { EMPTY, newPattern, rowLength, type Pattern } from "../src/core/pattern.ts";
import { countSetRings, planSets, setsReportText, setTypeText } from "../src/core/sets.ts";
import { solveE41 } from "../src/core/e41-solver.ts";
import { findRingSize } from "../src/core/ring-sizes.ts";
import { roundCorners } from "../src/core/shapes.ts";

const palette = [
  { name: "Black", hex: "#111111" },
  { name: "Silver", hex: "#cccccc" },
  { name: "Red", hex: "#cc2222" },
];

function sheet(cols: number, rows: number, rowMode: "equal" | "alternating" = "equal"): Pattern {
  return newPattern({ cols, rows, rowMode, ringSize: '16 SWG 1/4"', palette });
}

function ringTotal(p: Pattern): number {
  return p.rings.filter((c) => c !== EMPTY).length;
}

/** Every ring is a center, an outer ring of exactly one set, a joining ring or a loose ring: never two of these. */
function checkPartition(p: Pattern): void {
  const plan = planSets(p);
  const seen = new Map<string, number>();
  const mark = (r: number, c: number) => seen.set(`${r},${c}`, (seen.get(`${r},${c}`) ?? 0) + 1);
  for (const s of plan.sets) {
    mark(...s.center);
    const linked = linkedNeighbors(p, ...s.center).map(([r, c]) => `${r},${c}`);
    for (const o of s.outer) {
      expect(linked).toContain(`${o[0]},${o[1]}`); // outer rings really go through the center
      mark(...o);
    }
  }
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const role = plan.roles[r * p.cols + c];
      if (role === "join" || role === "loose") mark(r, c);
    }
  }
  expect([...seen.values()].every((n) => n === 1)).toBe(true);
  const k = countSetRings(plan);
  const inSets = plan.sets.reduce((n, s) => n + 1 + s.outer.length, 0);
  expect(inSets + k.joining + k.loose).toBe(ringTotal(p));
}

describe("4-in-1 sets", () => {
  it("splits a sheet so every ring is counted exactly once", () => {
    checkPartition(sheet(12, 10));
    checkPartition(sheet(13, 11, "alternating"));
    checkPartition(sheet(2, 2));
    const ring = findRingSize('16 SWG 1/4"');
    const layout = solveE41(ring.idMm, ring.wireMm);
    const cut = roundCorners(sheet(20, 16), layout, ["tl", "tr", "bl", "br"], 5);
    expect(ringTotal(cut)).toBeLessThan(20 * 16);
    checkPartition(cut);
  });

  it("uses about 1/8 of the rings as centers and 3/8 as joining rings", () => {
    const p = sheet(40, 40);
    const k = countSetRings(planSets(p));
    expect(k.sets / ringTotal(p)).toBeCloseTo(1 / 8, 1);
    expect(k.joining / ringTotal(p)).toBeCloseTo(3 / 8, 1);
    expect(k.fullSets).toBeGreaterThan(k.sets * 0.8);
  });

  it("groups sets by colors and numbers the most common full set first", () => {
    const p = sheet(16, 16);
    p.rings.fill(1); // silver
    p.rings[8 * p.cols + 8] = 0; // one black ring
    const plan = planSets(p);
    expect(plan.types[0].outer).toEqual([1, 1, 1, 1]);
    expect(setTypeText(p, plan.types[0])).toBe("Silver center + 4 Silver");
    expect(plan.types.reduce((n, t) => n + t.count, 0)).toBe(plan.sets.length);
    const ids = plan.sets.map((s) => s.type);
    for (const t of plan.types) expect(ids.filter((i) => i === t.id).length).toBe(t.count);
    // the black ring shows up in exactly one place: a black-center set, a set with one black outer ring, or a black joining ring
    const blackSets = plan.types.filter((t) => t.center === 0 || t.outer.includes(0));
    const blackJoins = plan.joining.get(0) ?? 0;
    expect(blackSets.reduce((n, t) => n + t.count, 0) + blackJoins).toBe(1);
    expect(plan.setIdAt[plan.sets[0].center[0] * p.cols + plan.sets[0].center[1]]).toBe(plan.sets[0].type);
  });

  it("writes a sets section for the build list", () => {
    const p = sheet(10, 10);
    const text = setsReportText(p).join("\n");
    expect(text).toMatch(/^4-IN-1 SETS/);
    expect(text).toMatch(/Set 1: Black center \+ 4 Black × \d+/);
    expect(text).toMatch(/JOINING RINGS .*: \d+ — \d+ Black/);
  });
});
