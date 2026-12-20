// Japanese weaves (12-in-2 and 6-in-1): large rings lie flat on a hexagonal grid and small rings join each pair of
// neighbors. 12-2 doubles every join (2 small rings per join, 12 per large ring); 6-1 uses 1 (6 per large ring).
//
// Large rings reuse the European grid: rows of `cols` slots, odd rows shifted half a ring right, so each large ring
// touches 6 others (left, right, 2 above, 2 below). Each large ring owns the joins to its right, lower-left and
// lower-right neighbors; small ring k of slot (r, c) sits on join floor(k / perJoin), copy k % perJoin.
// A small ring exists when both large rings it joins exist. Its color lives in `smallRings`; EMPTY leaves it out.

import type { E41Layout, Vec3 } from "./e41-solver.ts";
import { EMPTY, rowLength, slotExists, type Pattern, type WeaveId } from "./pattern.ts";
import type { RingSize } from "./ring-sizes.ts";

export const WEAVE_NAMES: Record<WeaveId, string> = {
  e41: "European 4-in-1",
  "jpn12-2": "Japanese 12-in-2",
  "jpn6-1": "Japanese 6-in-1",
};

export const WEAVE_SHORT: Record<WeaveId, string> = { e41: "E4-1", "jpn12-2": "Japanese 12-2", "jpn6-1": "Japanese 6-1" };

/** Ring size pairs that work for Japanese weaves: same wire, large ring about twice the small one. Checked against AR minimums below. */
export const JAPANESE_SIZE_PAIRS: { large: string; small: string }[] = [
  { large: '18 SWG 5/16"', small: '18 SWG 5/32"' },
  { large: '20 SWG 7/32"', small: '20 SWG 1/8"' },
  { large: '16 SWG 3/8"', small: '16 SWG 7/32"' },
  { large: '14 SWG 1/2"', small: '14 SWG 9/32"' },
];

export function weaveOf(p: Pick<Pattern, "weave">): WeaveId {
  return p.weave ?? "e41";
}

export function isJapanese(p: Pick<Pattern, "weave">): boolean {
  return weaveOf(p) !== "e41";
}

/** Small rings per join: 2 for 12-2, 1 for 6-1, 0 for E4-1. */
export function perJoin(p: Pick<Pattern, "weave">): number {
  const w = weaveOf(p);
  return w === "jpn12-2" ? 2 : w === "jpn6-1" ? 1 : 0;
}

/** Small-ring slots stored per large-ring slot. */
export function smallsPerSlot(p: Pick<Pattern, "weave">): number {
  return 3 * perJoin(p);
}

/** The large ring that join `j` (0 right, 1 lower-left, 2 lower-right) of slot (r, c) leads to. */
export function joinTarget(r: number, c: number, j: number): [number, number] {
  const off = r % 2 === 0 ? -1 : 0;
  if (j === 0) return [r, c + 1];
  return j === 1 ? [r + 1, c + off] : [r + 1, c + off + 1];
}

export function smallIndex(p: Pattern, r: number, c: number, k: number): number {
  return (r * p.cols + c) * smallsPerSlot(p) + k;
}

/** Both large rings of the join are slots on the sheet (whether or not they are painted). */
export function joinOnSheet(p: Pattern, r: number, c: number, k: number): boolean {
  const [tr, tc] = joinTarget(r, c, Math.floor(k / perJoin(p)));
  return slotExists(p, r, c) && slotExists(p, tr, tc);
}

/** Both large rings of the join are on the sheet and painted (not cut out). */
export function joinEndsPresent(p: Pattern, r: number, c: number, k: number): boolean {
  if (!joinOnSheet(p, r, c, k)) return false;
  const [tr, tc] = joinTarget(r, c, Math.floor(k / perJoin(p)));
  return p.rings[r * p.cols + c] !== EMPTY && p.rings[tr * p.cols + tc] !== EMPTY;
}

/** The small ring is part of the piece: both large rings it joins are there, and it isn't left out itself. */
export function smallExists(p: Pattern, r: number, c: number, k: number): boolean {
  return joinEndsPresent(p, r, c, k) && smallColor(p, r, c, k) !== EMPTY;
}

export function smallColor(p: Pattern, r: number, c: number, k: number): number {
  return p.smallRings?.[smallIndex(p, r, c, k)] ?? 0;
}

/** Every join slot on the sheet: (r, c, k) with both ends on the sheet. */
export function forEachJoin(p: Pattern, fn: (r: number, c: number, k: number) => void): void {
  const K = smallsPerSlot(p);
  if (!K) return;
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      for (let k = 0; k < K; k++) if (joinOnSheet(p, r, c, k)) fn(r, c, k);
    }
  }
}

/** Fresh small-ring colors for the sheet's shape. */
export function newSmallRings(p: Pick<Pattern, "cols" | "rows" | "weave">, fill: number): number[] | undefined {
  const K = smallsPerSlot(p);
  return K ? new Array<number>(p.cols * p.rows * K).fill(fill) : undefined;
}

/** The slot and join that connect large rings a and b, in either order. */
export function joinBetween(p: Pattern, a: [number, number], b: [number, number]): { r: number; c: number; j: number } | null {
  for (const [from, to] of [[a, b], [b, a]] as const) {
    for (let j = 0; j < 3; j++) {
      const [tr, tc] = joinTarget(from[0], from[1], j);
      if (tr === to[0] && tc === to[1]) return { r: from[0], c: from[1], j };
    }
  }
  return null;
}

/** Most used small-ring color, or 0. */
export function commonSmallColor(p: Pattern): number {
  const n = new Map<number, number>();
  forEachJoin(p, (r, c, k) => {
    const v = smallColor(p, r, c, k);
    if (v !== EMPTY) n.set(v, (n.get(v) ?? 0) + 1);
  });
  let best = 0, most = -1;
  for (const [v, count] of n) if (count > most) { best = v; most = count; }
  return best;
}

/**
 * Give `next` small rings that follow the large rings from `old`: `from(r, c)` names the old slot that new slot (r, c)
 * came from (or null). A join keeps its colors when both its ends came from joined old slots; others get `fill`.
 * `flip` swaps the two copies of a doubled join (used when mirroring left↔right).
 */
export function carrySmallRings(old: Pattern, next: Pattern, from: (r: number, c: number) => [number, number] | null, fill = commonSmallColor(old), flip = false): Pattern {
  if (!isJapanese(next)) return next.smallRings ? { ...next, smallRings: undefined } : next;
  const K = smallsPerSlot(next), per = perJoin(next);
  const small = new Array<number>(next.cols * next.rows * K).fill(fill);
  if (isJapanese(old) && old.smallRings) {
    for (let r = 0; r < next.rows; r++) {
      for (let c = 0; c < rowLength(next, r); c++) {
        for (let j = 0; j < 3; j++) {
          const a = from(r, c), b = from(...joinTarget(r, c, j));
          if (!a || !b) continue;
          const src = joinBetween(old, a, b);
          if (!src || !slotExists(old, src.r, src.c) || !slotExists(old, ...joinTarget(src.r, src.c, src.j))) continue;
          for (let q = 0; q < per; q++) {
            const sq = flip && per === 2 ? 1 - q : q;
            small[(r * next.cols + c) * K + j * per + q] = old.smallRings[(src.r * old.cols + src.c) * smallsPerSlot(old) + src.j * per + sq] ?? fill;
          }
        }
      }
    }
  }
  return { ...next, smallRings: small };
}

/** Make sure a Japanese pattern's small-ring array matches its grid (filling with the most common small color). */
export function ensureSmallRings(p: Pattern): Pattern {
  if (!isJapanese(p)) return p.smallRings ? { ...p, smallRings: undefined } : p;
  const want = p.cols * p.rows * smallsPerSlot(p);
  if (p.smallRings?.length === want) return p;
  return { ...p, smallRings: new Array<number>(want).fill(0) };
}

/** Large and small ring sizes of a pattern. */
export function smallSizeId(p: Pattern): string {
  return p.ringSizes[1] ?? p.ringSizes[0];
}

// ---------- Geometry ----------

/** Center-to-center spacing range of the large rings (mm): touching rings up to the widest the small rings allow. */
export function japaneseSpacing(large: RingSize, small: RingSize): { min: number; max: number } {
  const od = large.idMm + 2 * large.wireMm; // neighbors can't overlap: they lie flat side by side
  const reach = small.idMm - large.wireMm; // a small ring has to hold both large wires
  return { min: od, max: Math.max(od, large.idMm + large.wireMm + reach) };
}

/** Large-ring layouts from tightest to loosest, in the same form as E4-1 layouts (flat rings on a hexagonal grid). */
export function japaneseLayouts(large: RingSize, small: RingSize, steps = 33): E41Layout[] {
  const { min, max } = japaneseSpacing(large, small);
  return Array.from({ length: steps }, (_, i) => {
    const d = min + ((max - min) * i) / (steps - 1);
    return { sx: d, sy: (d * Math.sqrt(3)) / 2, tilt: 0 };
  });
}

/** How far a doubled small ring sits from the join line, and how far each small ring leans from upright. */
const LEAN = (52 * Math.PI) / 180;

/** Center and normal of small ring k of slot (r, c). Small rings stand across the join, leaning so they show from above. */
export function smallRingPlacement(p: Pattern, r: number, c: number, k: number, l: E41Layout, small: RingSize): { center: Vec3; normal: Vec3; dir: [number, number] } {
  const per = perJoin(p);
  const [tr, tc] = joinTarget(r, c, Math.floor(k / per));
  const ax = c * l.sx + (r % 2) * (l.sx / 2), ay = r * l.sy;
  const bx = tc * l.sx + (tr % 2) * (l.sx / 2), by = tr * l.sy;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const dx = (bx - ax) / len, dy = (by - ay) / len;
  const px = -dy, py = dx; // across the join
  const side = per === 2 ? (k % per === 0 ? 1 : -1) : 1;
  const shift = per === 2 ? ((small.idMm + small.wireMm) / 2) * 0.42 : 0;
  const lean = Math.cos(LEAN);
  return {
    center: [(ax + bx) / 2 + px * shift * side, (ay + by) / 2 + py * shift * side, 0],
    // upright ring has normal (px, py, 0); lean it over toward its own side
    normal: [px * side * lean, py * side * lean, Math.sin(LEAN)],
    dir: [dx, dy],
  };
}

/** Minimum aspect ratios (same wire for both sizes), from the Mail Artisans minimum-AR article. */
const MIN_AR: Record<Exclude<WeaveId, "e41">, { small: number; large: number }> = {
  "jpn12-2": { small: 2.6, large: 5.2 },
  "jpn6-1": { small: 2.0, large: 2.9 },
};

/** A warning when the two ring sizes are too tight to work for the weave, or null when they're fine. */
export function japaneseSizeProblem(weave: WeaveId, large: RingSize, small: RingSize): string | null {
  if (weave === "e41") return null;
  const min = MIN_AR[weave];
  const arL = large.idMm / large.wireMm, arS = small.idMm / small.wireMm;
  if (large.idMm <= small.idMm) return "The large rings need to be bigger than the small rings.";
  if (arS < min.small) return `Small rings at AR ${arS.toFixed(2)} are too tight for ${WEAVE_SHORT[weave]} (needs about ${min.small} or more).`;
  if (arL < min.large) return `Large rings at AR ${arL.toFixed(2)} are too tight for ${WEAVE_SHORT[weave]} (needs about ${min.large} or more).`;
  if (small.idMm < 2 * large.wireMm) return "The small rings are too small to hold two large-ring wires.";
  return null;
}

/** Every small-ring slot joined to large ring (r, c): its own three joins and the joins its neighbors own that end on it. */
export function smallsAround(p: Pattern, r: number, c: number): { row: number; col: number; small: number }[] {
  const per = perJoin(p), K = smallsPerSlot(p);
  if (!per) return [];
  const off = r % 2 === 0 ? -1 : 0;
  const owners: [number, number][] = [[r, c], [r, c - 1], [r - 1, c + off], [r - 1, c + off + 1]];
  const out: { row: number; col: number; small: number }[] = [];
  for (const [or, oc] of owners) {
    if (!slotExists(p, or, oc)) continue;
    for (let k = 0; k < K; k++) {
      if (!joinOnSheet(p, or, oc, k)) continue;
      const [tr, tc] = joinTarget(or, oc, Math.floor(k / per));
      if ((or === r && oc === c) || (tr === r && tc === c)) out.push({ row: or, col: oc, small: k });
    }
  }
  return out;
}
