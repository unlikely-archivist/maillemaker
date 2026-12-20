// One-click sheet outlines: a point or a V-notch on any edge, and rounded corners.
// Shapes are cut by each ring's real position in the weave (odd rows sit half a ring over), so slopes and curves are
// true to the finished piece, then any ring the cut left loose (one link or none) is removed.
import { linkedNeighbors, neighbors } from "./edit.ts";
import { isJapanese } from "./japanese.ts";
import type { E41Layout } from "./e41-solver.ts";
import { EMPTY, rowLength, type Pattern } from "./pattern.ts";

export type Edge = "top" | "bottom" | "left" | "right";
export type Corner = "tl" | "tr" | "bl" | "br";

interface Bounds { y0: number; y1: number; halfH: number }
/** One ring, placed against its own row's ends: each row is cut evenly from both ends, as a weaver would. */
interface Place { x: number; y: number; fromLeft: number; fromRight: number; rowMid: number; rowHalf: number }

/** Ring centers in mm, x right and y down, as the weave places them. */
function center(r: number, c: number, l: E41Layout): [number, number] {
  return [c * l.sx + (r % 2) * (l.sx / 2), r * l.sy];
}

function bounds(p: Pattern, l: E41Layout): Bounds {
  const y1 = (p.rows - 1) * l.sy;
  return { y0: 0, y1, halfH: Math.max(1e-6, y1 / 2) };
}

function place(p: Pattern, l: E41Layout, r: number, c: number): Place {
  const [x, y] = center(r, c, l);
  const left = center(r, 0, l)[0], right = center(r, rowLength(p, r) - 1, l)[0];
  return { x, y, fromLeft: x - left, fromRight: right - x, rowMid: (left + right) / 2, rowHalf: Math.max(1e-6, (right - left) / 2) };
}

/** Rings with no link to the rows above or below would fall out: remove them until none are left. */
export function removeFloating(p: Pattern): Pattern {
  let rings = p.rings;
  for (let pass = 0; pass < 4; pass++) {
    const q = { ...p, rings };
    const next = rings.slice();
    let changed = false;
    for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
      const i = r * p.cols + c;
      if (rings[i] !== EMPTY && linkedNeighbors(q, r, c).length === 0) { next[i] = EMPTY; changed = true; }
    }
    rings = next;
    if (!changed) break;
  }
  return rings === p.rings ? p : { ...p, rings };
}

/** The four rings a ring would link to in E4-1 (two above, two below), whether or not they exist. */
function linkSlots(p: Pattern, r: number, c: number): [number, number][] {
  if (isJapanese(p)) return neighbors(p, r, c); // Japanese rings join all 6 neighbors
  const off = r % 2 === 0 ? -1 : 0;
  return ([[r - 1, c + off], [r - 1, c + off + 1], [r + 1, c + off], [r + 1, c + off + 1]] as [number, number][])
    .filter(([rr, cc]) => rr >= 0 && rr < p.rows && cc >= 0 && cc < rowLength(p, rr));
}

/**
 * After a cut, a ring left hanging by a single link flops loose. Remove those that lost a link to this cut (rings
 * that only ever had one, like the corners of an equal-rows sheet, are left alone), until none are left.
 */
function removeHanging(p: Pattern, before: Pattern): Pattern {
  let rings = p.rings;
  for (let pass = 0; pass < 8; pass++) {
    const q = { ...p, rings };
    const next = rings.slice();
    let changed = false;
    for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
      const i = r * p.cols + c;
      if (rings[i] === EMPTY || linkedNeighbors(q, r, c).length > 1) continue;
      const lostLink = linkSlots(p, r, c).some(([rr, cc]) => {
        const j = rr * p.cols + cc;
        return rings[j] === EMPTY && before.rings[j] !== EMPTY;
      });
      if (lostLink) { next[i] = EMPTY; changed = true; }
    }
    rings = next;
    if (!changed) break;
  }
  return rings === p.rings ? p : { ...p, rings };
}

function cut(p: Pattern, l: E41Layout, remove: (at: Place, b: Bounds) => boolean): Pattern {
  const b = bounds(p, l);
  const rings = p.rings.slice();
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
    if (remove(place(p, l, r, c), b)) rings[r * p.cols + c] = EMPTY;
  }
  return removeFloating(removeHanging({ ...p, rings }, p));
}

/**
 * Distance in from `edge`, where along that edge (−1 at one end, 0 in the middle, 1 at the other), and how far a
 * half a ring along the edge moves the cut line, so the ring(s) nearest the middle reach the edge and tips end cleanly.
 */
function edgeFrame(edge: Edge, at: Place, b: Bounds, l: E41Layout, D: number): { inward: number; along: number; slack: number } {
  switch (edge) {
    case "bottom": return { inward: b.y1 - at.y, along: (at.x - at.rowMid) / at.rowHalf, slack: (D * l.sx) / 2 / at.rowHalf };
    case "top": return { inward: at.y - b.y0, along: (at.x - at.rowMid) / at.rowHalf, slack: (D * l.sx) / 2 / at.rowHalf };
    case "left": return { inward: at.fromLeft, along: (at.y - b.halfH) / b.halfH, slack: (D * l.sy) / 2 / b.halfH };
    case "right": return { inward: at.fromRight, along: (at.y - b.halfH) / b.halfH, slack: (D * l.sy) / 2 / b.halfH };
  }
}

/** How far a shape cut into `edge` can reach, in mm per unit of `depth` (rows for top/bottom, rings across for sides). */
function step(edge: Edge, l: E41Layout): number {
  return edge === "top" || edge === "bottom" ? l.sy : l.sx;
}

/**
 * Taper `edge` to a point in its middle, `depth` rows (top/bottom) or rings (left/right) long: a banner's tip.
 */
export function pointEdge(p: Pattern, l: E41Layout, edge: Edge, depth: number): Pattern {
  const D = Math.max(0, depth) * step(edge, l);
  if (!D) return p;
  return cut(p, l, (at, b) => {
    const { inward, along, slack } = edgeFrame(edge, at, b, l, D);
    return inward < D * Math.abs(along) - slack - 1e-6;
  });
}

/** Cut a V into the middle of `edge`, `depth` rows (top/bottom) or rings (left/right) deep: a swallowtail. */
export function notchEdge(p: Pattern, l: E41Layout, edge: Edge, depth: number): Pattern {
  const D = Math.max(0, depth) * step(edge, l);
  if (!D) return p;
  return cut(p, l, (at, b) => {
    const { inward, along, slack } = edgeFrame(edge, at, b, l, D);
    return inward < D * (1 - Math.abs(along)) - slack - 1e-6;
  });
}

/** Round the chosen corners to a circle `radius` rings across. */
export function roundCorners(p: Pattern, l: E41Layout, corners: Corner[], radius: number): Pattern {
  const R = Math.max(0, radius) * l.sx;
  if (!R || !corners.length) return p;
  const slack = Math.min(l.sx, l.sy) / 4;
  return cut(p, l, (at, b) => corners.some((k) => {
    const dx = k === "tl" || k === "bl" ? at.fromLeft : at.fromRight;
    const dy = k === "tl" || k === "tr" ? at.y - b.y0 : b.y1 - at.y;
    return dx < R && dy < R && Math.hypot(R - dx, R - dy) > R + slack;
  }));
}

/** A point or notch about 45° in the finished piece: as deep as half the edge is long. */
export function naturalDepth(p: Pattern, l: E41Layout, edge: Edge): number {
  const half = edge === "top" || edge === "bottom" ? place(p, l, 0, 0).rowHalf : bounds(p, l).halfH;
  return Math.max(1, Math.round(half / step(edge, l)));
}
