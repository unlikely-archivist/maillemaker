// One-click sheet outlines: a point or a V-notch on any edge, and rounded corners.
// Shapes are cut by each ring's real position in the weave (odd rows sit half a ring over), then any ring the cut left
// loose (one link or none) is removed. Points and notches only use slopes that step in evenly from row to row.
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

function cut(p: Pattern, remove: (r: number, c: number) => boolean): Pattern {
  const rings = p.rings.slice();
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
    if (remove(r, c)) rings[r * p.cols + c] = EMPTY;
  }
  return removeFloating(removeHanging({ ...p, rings }, p));
}

/** How far a shape cut into `edge` can reach, in mm per unit of `depth` (rows for top/bottom, rings across for sides). */
function step(edge: Edge, l: E41Layout): number {
  return edge === "top" || edge === "bottom" ? l.sy : l.sx;
}

const isUpright = (edge: Edge) => edge === "top" || edge === "bottom";
const EPS = 1e-6;

/** A ring's place along its row in ring widths: odd rows sit half a ring over. */
const across = (r: number, c: number) => c + (r % 2) / 2;

/** The sheet's middle, in ring widths across and in rows. */
const middle = (p: Pattern) => ({ x: (p.cols - 1) / 2, y: (p.rows - 1) / 2 });

/** How far row r's middle ring(s) sit from the sheet's middle: 0 for a single ring, 0.5 for a pair. */
function middleOffset(p: Pattern, r: number): number {
  const d = Math.abs(across(r, 0) - middle(p).x) % 1;
  return d > 0.25 && d < 0.75 ? 0.5 : 0;
}

/** The row that is `inward` rows in from the top or bottom. */
const rowIn = (p: Pattern, edge: Edge, inward: number) => (edge === "bottom" ? p.rows - 1 - inward : inward);

export interface Slope {
  depth: number; // rows (top/bottom) or rings (left/right)
  rate: number; // rings the outline steps in per row
  smooth: boolean; // every row steps by the same amount, not just every other row
}

function slopeDepth(p: Pattern, edge: Edge, kind: "point" | "notch", rate: number): number {
  if (!isUpright(edge)) return Math.max(1, Math.round(rate * Math.floor(middle(p).y)));
  const reach = middle(p).x - middleOffset(p, rowIn(p, edge, 0));
  return Math.max(1, kind === "point" ? Math.ceil(reach / rate - EPS) : Math.floor(reach / rate + EPS));
}

/**
 * The slopes that make a clean point or notch on this sheet, shallowest first. Neighboring rows are offset by half a
 * ring, so an outline only repeats evenly when it steps in by a multiple of half a ring per row (or half a ring every
 * few rows, for long shapes). Anything between makes steps of uneven length.
 */
export function cleanSlopes(p: Pattern, edge: Edge, kind: "point" | "notch"): Slope[] {
  const limit = (isUpright(edge) ? p.rows : p.cols) - 1;
  const rates: number[] = [];
  for (let k = Math.max(p.cols, p.rows); k >= 1; k--) rates.push(k / 2);
  for (let k = 2; k <= p.rows; k++) rates.push(1 / (2 * k));
  const byDepth = new Map<number, Slope>();
  for (const rate of rates) {
    const depth = slopeDepth(p, edge, kind, rate);
    const smooth = Number.isInteger(rate - 0.5);
    const had = byDepth.get(depth);
    if (depth <= limit && (!had || (smooth && !had.smooth))) byDepth.set(depth, { depth, rate, smooth });
  }
  return [...byDepth.values()].sort((a, b) => a.depth - b.depth);
}

function nearest(slopes: Slope[], depth: number): Slope | undefined {
  return slopes.reduce<Slope | undefined>((best, s) => (!best || Math.abs(s.depth - depth) < Math.abs(best.depth - depth) ? s : best), undefined);
}

/** Where a side's outline can start: the end ring of the middle row on each half of the sheet, so both halves line up with the weave. */
function sideEnd(p: Pattern, edge: Edge, r: number): number {
  const mid = r <= middle(p).y ? Math.floor(middle(p).y) : Math.ceil(middle(p).y);
  return edge === "left" ? across(mid, 0) : across(mid, rowLength(p, mid) - 1);
}

/** Taper `edge` to a point in its middle, about `depth` rows (top/bottom) or rings (left/right) long: a banner's tip. */
export function pointEdge(p: Pattern, l: E41Layout, edge: Edge, depth: number): Pattern {
  const slope = depth > 0 ? nearest(cleanSlopes(p, edge, "point"), depth) : undefined;
  if (!slope) return p;
  const m = middle(p);
  if (isUpright(edge)) {
    const tip = middleOffset(p, rowIn(p, edge, 0));
    return cut(p, (r, c) => {
      const inward = edge === "bottom" ? p.rows - 1 - r : r;
      return inward < slope.depth && Math.abs(across(r, c) - m.x) > tip + slope.rate * inward + EPS;
    });
  }
  return cut(p, (r, c) => {
    const fromMiddle = Math.floor(Math.abs(r - m.y));
    const inward = Math.abs(sideEnd(p, edge, r) - across(r, c));
    const beyond = edge === "left" ? across(r, c) < sideEnd(p, edge, r) : across(r, c) > sideEnd(p, edge, r);
    return fromMiddle > 0 && (beyond || inward < slope.rate * fromMiddle - EPS);
  });
}

/** Cut a V into the middle of `edge`, about `depth` rows (top/bottom) or rings (left/right) deep: a swallowtail. */
export function notchEdge(p: Pattern, l: E41Layout, edge: Edge, depth: number): Pattern {
  const slope = depth > 0 ? nearest(cleanSlopes(p, edge, "notch"), depth) : undefined;
  if (!slope) return p;
  const m = middle(p);
  if (isUpright(edge)) {
    const apex = middleOffset(p, rowIn(p, edge, slope.depth - 1));
    return cut(p, (r, c) => {
      const inward = edge === "bottom" ? p.rows - 1 - r : r;
      return inward < slope.depth && Math.abs(across(r, c) - m.x) <= apex + slope.rate * (slope.depth - 1 - inward) + EPS;
    });
  }
  const rowsOut = Math.floor(m.y);
  return cut(p, (r, c) => {
    const left = rowsOut - Math.floor(Math.abs(r - m.y)); // rows still to go before the corner
    const end = sideEnd(p, edge, r);
    const beyond = edge === "left" ? across(r, c) < end : across(r, c) > end;
    return left > 0 && (beyond || Math.abs(end - across(r, c)) < slope.rate * left - EPS);
  });
}

/** Round the chosen corners to a circle `radius` rings across. */
export function roundCorners(p: Pattern, l: E41Layout, corners: Corner[], radius: number): Pattern {
  const R = Math.max(0, radius) * l.sx;
  if (!R || !corners.length) return p;
  const slack = Math.min(l.sx, l.sy) / 4;
  const b = bounds(p, l);
  return cut(p, (r, c) => corners.some((k) => {
    const at = place(p, l, r, c);
    const dx = k === "tl" || k === "bl" ? at.fromLeft : at.fromRight;
    const dy = k === "tl" || k === "tr" ? at.y - b.y0 : b.y1 - at.y;
    return dx < R && dy < R && Math.hypot(R - dx, R - dy) > R + slack;
  }));
}

/** The clean point or notch nearest 45° in the finished piece, preferring one that steps evenly on every row. */
export function naturalDepth(p: Pattern, l: E41Layout, edge: Edge, kind: "point" | "notch" = "point"): number {
  const half = isUpright(edge) ? place(p, l, 0, 0).rowHalf : bounds(p, l).halfH;
  const slopes = cleanSlopes(p, edge, kind);
  const smooth = slopes.filter((s) => s.smooth);
  return nearest(smooth.length ? smooth : slopes, half / step(edge, l))?.depth ?? 1;
}

/** Every ring reachable from outside the sheet through gaps, i.e. the outline, `width` rings deep. Enclosed holes don't count. */
export function outlineRings(p: Pattern, width: number): Set<number> {
  const outside = new Set<number>();
  const onRim = (r: number, c: number) => neighbors(p, r, c).length < 6;
  const stack: [number, number][] = [];
  const visit = (r: number, c: number) => {
    const i = r * p.cols + c;
    if (p.rings[i] === EMPTY && !outside.has(i)) { outside.add(i); stack.push([r, c]); }
  };
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) if (onRim(r, c)) visit(r, c);
  while (stack.length) for (const [r, c] of neighbors(p, ...stack.pop()!)) visit(r, c);

  const found = new Set<number>();
  for (let ring = 0; ring < width; ring++) {
    const layer: number[] = [];
    for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
      const i = r * p.cols + c;
      if (p.rings[i] === EMPTY || found.has(i)) continue;
      const near = neighbors(p, r, c).map(([rr, cc]) => rr * p.cols + cc);
      if (ring === 0 ? onRim(r, c) || near.some((j) => outside.has(j)) : near.some((j) => found.has(j))) layer.push(i);
    }
    layer.forEach((i) => found.add(i));
  }
  return found;
}

/** Color the outline of the piece, following cut edges, `width` rings deep. Small rings of a Japanese weave are left alone. */
export function addBorder(p: Pattern, color: number, width: number): Pattern {
  const outline = outlineRings(p, width);
  return { ...p, rings: p.rings.map((v, i) => (outline.has(i) ? color : v)) };
}
