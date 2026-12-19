// Pattern edits. All return a new Pattern.
import { EMPTY, getRing, newPattern, rowLength, slotExists, type Pattern } from "./pattern.ts";

/** Rings that touch (r, c) in E4-1: same-row neighbors plus the 4 linked rings above and below. */
export function neighbors(p: Pattern, r: number, c: number): [number, number][] {
  // odd rows sit half a ring to the right, so row r links cols (c-1, c) of an odd row when r is even, (c, c+1) when r is odd
  const off = r % 2 === 0 ? -1 : 0;
  const out: [number, number][] = [[r, c - 1], [r, c + 1], [r - 1, c + off], [r - 1, c + off + 1], [r + 1, c + off], [r + 1, c + off + 1]];
  return out.filter(([rr, cc]) => slotExists(p, rr, cc));
}

export function floodFill(p: Pattern, row: number, col: number, color: number): Pattern {
  const target = getRing(p, row, col);
  if (!slotExists(p, row, col) || target === color) return p;
  const rings = p.rings.slice();
  const stack: [number, number][] = [[row, col]];
  while (stack.length) {
    const [r, c] = stack.pop()!;
    const i = r * p.cols + c;
    if (rings[i] !== target) continue;
    rings[i] = color;
    for (const n of neighbors(p, r, c)) if (rings[n[0] * p.cols + n[1]] === target) stack.push(n);
  }
  return { ...p, rings };
}

export function replaceColor(p: Pattern, from: number, to: number): Pattern {
  return { ...p, rings: p.rings.map((c, i) => (c === from && slotExists(p, Math.floor(i / p.cols), i % p.cols) ? to : c)) };
}

/** Flip left↔right (axis "x") or top↔bottom (axis "y"). Exact in alternating row mode; equal mode flips per row. */
export function mirror(p: Pattern, axis: "x" | "y"): Pattern {
  const rings = p.rings.slice();
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const [sr, sc] = axis === "x" ? [r, rowLength(p, r) - 1 - c] : [p.rows - 1 - r, c];
      if (slotExists(p, sr, sc)) rings[r * p.cols + c] = p.rings[sr * p.cols + sc];
    }
  }
  return { ...p, rings };
}

/**
 * Rotate artwork 90° clockwise ("cw") or counter-clockwise ("ccw") relative to the horizontal E4-1 weave grain.
 * Swaps cols ↔ rows so chainmaillers can switch whether a design hangs along the tight or stretchy axis.
 * Alternating rows become equal rows: the short rows turn into short columns, which only an equal grid can hold without losing rings.
 */
export function rotatePattern(p: Pattern, dir: "cw" | "ccw"): Pattern {
  const newCols = p.rows;
  const newRows = p.cols;
  const next = newPattern({
    cols: newCols,
    rows: newRows,
    rowMode: "equal",
    ringSize: p.ringSizes[0],
    palette: p.palette,
    background: EMPTY,
    relax: p.relax,
  });
  for (let r = 0; r < newRows; r++) {
    for (let c = 0; c < rowLength(next, r); c++) {
      const srcR = dir === "cw" ? p.rows - 1 - c : c;
      const srcC = dir === "cw" ? r : p.cols - 1 - r;
      next.rings[r * newCols + c] = slotExists(p, srcR, srcC) ? p.rings[srcR * p.cols + srcC] : EMPTY;
    }
  }
  return {
    ...next,
    referenceImage: p.referenceImage,
    stretchX: p.stretchX,
    stretchY: p.stretchY,
    defaultMetal: p.defaultMetal,
  };
}

const MAX_EXPANDED = 200;

/** Expand the sheet by adding up to `amount` rows or columns onto one side without disturbing existing rings. Returns `p` itself when there is no room. */
export type SheetSide = "top" | "bottom" | "left" | "right";
const MIN_SHEET = 2;

function filledCount(p: Pattern): number {
  let n = 0;
  for (const v of p.rings) if (v !== EMPTY) n++;
  return n;
}

/**
 * Cut `amount` rows or columns off one edge, keeping the rest of the design where it is: the opposite of
 * expandSheet. In alternating rows, trimming the top goes in pairs so long rows stay long.
 * Returns the trimmed sheet and how many placed rings were cut away.
 */
export function trimSheet(p: Pattern, side: SheetSide, amount = 4): { pattern: Pattern; removed: number } {
  const sideways = side === "left" || side === "right";
  let n = Math.min(Math.max(1, Math.round(amount)), (sideways ? p.cols : p.rows) - MIN_SHEET);
  if (side === "top" && p.rowMode === "alternating") n -= n % 2;
  if (n <= 0) return { pattern: p, removed: 0 };
  const newCols = sideways ? p.cols - n : p.cols;
  const newRows = sideways ? p.rows : p.rows - n;
  const offC = side === "left" ? n : 0;
  const offR = side === "top" ? n : 0;
  const rings = new Array<number>(newCols * newRows).fill(EMPTY);
  const next: Pattern = { ...p, cols: newCols, rows: newRows, rings, sizeIndex: new Array<number>(newCols * newRows).fill(0) };
  for (let r = 0; r < newRows; r++) {
    for (let c = 0; c < rowLength(next, r); c++) {
      const sr = r + offR, sc = c + offC;
      if (slotExists(p, sr, sc)) {
        rings[r * newCols + c] = p.rings[sr * p.cols + sc];
        next.sizeIndex[r * newCols + c] = p.sizeIndex[sr * p.cols + sc] ?? 0;
      }
    }
  }
  return { pattern: next, removed: filledCount(p) - filledCount(next) };
}

/** Trim away every edge row and column that has no rings in it, e.g. after cutting a shape. */
export function trimEmptyEdges(p: Pattern): Pattern {
  let cur = p;
  for (const side of ["top", "bottom", "left", "right"] as SheetSide[]) {
    const step = side === "top" && cur.rowMode === "alternating" ? 2 : 1;
    for (;;) {
      const { pattern, removed } = trimSheet(cur, side, step);
      if (pattern === cur || removed > 0) break;
      cur = pattern;
    }
  }
  return cur;
}

export function expandSheet(
  p: Pattern,
  side: "top" | "bottom" | "left" | "right",
  amount = 4,
  fill: number = 0,
): Pattern {
  const sideways = side === "left" || side === "right";
  let n = Math.min(Math.max(1, Math.min(40, Math.round(amount))), MAX_EXPANDED - (sideways ? p.cols : p.rows));
  if (side === "top" && p.rowMode === "alternating") n -= n % 2; // an odd shift would move long rows into short ones
  if (n <= 0) return p;
  const newCols = sideways ? p.cols + n : p.cols;
  const newRows = sideways ? p.rows : p.rows + n;
  const offC = side === "left" ? newCols - p.cols : 0;
  const offR = side === "top" ? newRows - p.rows : 0;
  const next = newPattern({
    cols: newCols,
    rows: newRows,
    rowMode: p.rowMode,
    ringSize: p.ringSizes[0],
    palette: p.palette,
    background: fill,
    relax: p.relax,
  });
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const nr = r + offR;
      const nc = c + offC;
      if (slotExists(next, nr, nc)) {
        next.rings[nr * newCols + nc] = p.rings[r * p.cols + c];
      }
    }
  }
  return {
    ...next,
    referenceImage: p.referenceImage,
    stretchX: p.stretchX,
    stretchY: p.stretchY,
    defaultMetal: p.defaultMetal,
  };
}

export type MirrorMode = "off" | "x" | "y" | "xy";

/** A ring and its mirror twins (left↔right, top↔bottom, or all four quadrants), using the same mapping as `mirror`. */
export function mirrorPoints(p: Pattern, at: { row: number; col: number }, mode: MirrorMode): { row: number; col: number }[] {
  const flipX = (q: { row: number; col: number }) => ({ row: q.row, col: rowLength(p, q.row) - 1 - q.col });
  const flipY = (q: { row: number; col: number }) => ({ row: p.rows - 1 - q.row, col: q.col });
  let pts = [{ row: at.row, col: at.col }];
  // top↔bottom first, so left↔right uses the length of the row each twin lands in
  if (mode === "y" || mode === "xy") pts = [...pts, ...pts.map(flipY)];
  if (mode === "x" || mode === "xy") pts = [...pts, ...pts.map(flipX)];
  const seen = new Set<string>();
  return pts.filter((q) => slotExists(p, q.row, q.col) && !seen.has(`${q.row},${q.col}`) && seen.add(`${q.row},${q.col}`));
}

/** Draw a straight run of rings between two hits (so fast brush drags don't leave gaps). */
// Shift-drag: snap the ring under the cursor onto the start ring's row or column, whichever the stroke follows more.
export function lockToStraightLine(start: { row: number; col: number }, hit: { row: number; col: number }): { row: number; col: number } {
  return Math.abs(hit.col - start.col) >= Math.abs(hit.row - start.row) ? { row: start.row, col: hit.col } : { row: hit.row, col: start.col };
}

export function lineBetween(a: { row: number; col: number }, b: { row: number; col: number }): { row: number; col: number }[] {
  const steps = Math.max(Math.abs(b.row - a.row), Math.abs(b.col - a.col), 1);
  const out: { row: number; col: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    out.push({ row: Math.round(a.row + ((b.row - a.row) * i) / steps), col: Math.round(a.col + ((b.col - a.col) * i) / steps) });
  }
  return out;
}

/** Ring slots within `radius - 1` link hops of `center` (radius 1 = single ring, 2 = 7-ring cluster, 3 = 19-ring cluster). */
export function brushDisk(p: Pattern, center: { row: number; col: number }, radius: number): { row: number; col: number }[] {
  if (!slotExists(p, center.row, center.col)) return [];
  if (radius <= 1) return [center];
  const maxHops = Math.min(4, Math.floor(radius) - 1);
  const seen = new Set<number>([center.row * p.cols + center.col]);
  let frontier: [number, number][] = [[center.row, center.col]];
  const out: { row: number; col: number }[] = [center];
  for (let hop = 0; hop < maxHops; hop++) {
    const next: [number, number][] = [];
    for (const [r, c] of frontier) {
      for (const [nr, nc] of neighbors(p, r, c)) {
        const key = nr * p.cols + nc;
        if (!seen.has(key)) {
          seen.add(key);
          next.push([nr, nc]);
          out.push({ row: nr, col: nc });
        }
      }
    }
    frontier = next;
  }
  return out;
}

/** Fill every existing (non-EMPTY) ring slot with `color`, or all slots when `includeEmpty` is true. */
export function fillSheet(p: Pattern, color: number, includeEmpty = false): Pattern {
  const rings = p.rings.slice();
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const i = r * p.cols + c;
      if (includeEmpty || rings[i] !== -1) rings[i] = color;
    }
  }
  return { ...p, rings };
}

/** True physical E4-1 links: only the 4 interlocked rings in rows above and below (same-row rings do NOT interlock). */
export function linkedNeighbors(p: Pattern, r: number, c: number): [number, number][] {
  const off = r % 2 === 0 ? -1 : 0;
  const candidates: [number, number][] = [
    [r - 1, c + off],
    [r - 1, c + off + 1],
    [r + 1, c + off],
    [r + 1, c + off + 1],
  ];
  return candidates.filter(([rr, cc]) => slotExists(p, rr, cc) && p.rings[rr * p.cols + cc] !== -1);
}

export interface TopologyReport {
  hasGaps: boolean;
  pieces: number; // connected components under real E4-1 interlocking links
  floatingRings: number; // rings with 0 physical E4-1 links (will fall out)
  danglingRings: number; // rings with only 1 physical E4-1 link
}

/** Check whether cut-out shapes form a physically buildable E4-1 piece or have floating/disconnected rings. */
export function analyzeTopology(p: Pattern): TopologyReport {
  let hasGaps = false;
  let floatingRings = 0;
  let danglingRings = 0;
  const visited = new Uint8Array(p.cols * p.rows);
  let pieces = 0;

  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const i = r * p.cols + c;
      if (p.rings[i] === -1) {
        hasGaps = true;
        continue;
      }
      const links = linkedNeighbors(p, r, c);
      if (links.length === 0) floatingRings++;
      else if (links.length === 1) {
        // Only flag as dangling if an adjacent E4-1 link slot was explicitly cut out (EMPTY), not normal equal-row sheet corners
        const off = r % 2 === 0 ? -1 : 0;
        const missingGap = [[r - 1, c + off], [r - 1, c + off + 1], [r + 1, c + off], [r + 1, c + off + 1]]
          .some(([rr, cc]) => slotExists(p, rr, cc) && p.rings[rr * p.cols + cc] === -1);
        if (missingGap) danglingRings++;
      }

      if (!visited[i]) {
        pieces++;
        visited[i] = 1;
        const stack: [number, number][] = [[r, c]];
        while (stack.length) {
          const [cr, cc] = stack.pop()!;
          for (const [nr, nc] of linkedNeighbors(p, cr, cc)) {
            const ni = nr * p.cols + nc;
            if (!visited[ni]) {
              visited[ni] = 1;
              stack.push([nr, nc]);
            }
          }
        }
      }
    }
  }
  return { hasGaps, pieces, floatingRings, danglingRings };
}
