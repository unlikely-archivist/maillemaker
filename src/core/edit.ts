// Pattern edits. All return a new Pattern.
import { carrySmallRings, forEachJoin, isJapanese, joinBetween, joinTarget, perJoin, smallColor, smallIndex, smallsPerSlot } from "./japanese.ts";
import { EMPTY, getRing, newPattern, rowLength, slotExists, type Pattern, type RingRef } from "./pattern.ts";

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
  const rings = p.rings.map((c, i) => (c === from && slotExists(p, Math.floor(i / p.cols), i % p.cols) ? to : c));
  if (!isJapanese(p) || !p.smallRings) return { ...p, rings };
  const small = p.smallRings.slice();
  forEachJoin(p, (r, c, k) => {
    const i = smallIndex(p, r, c, k);
    if (small[i] === from) small[i] = to;
  });
  return { ...p, rings, smallRings: small };
}

/** Small rings that share a large ring with small ring k of (r, c) (Japanese weaves), as refs. */
export function smallNeighbors(p: Pattern, at: RingRef): RingRef[] {
  const per = perJoin(p), K = smallsPerSlot(p);
  if (!per || at.small === undefined) return [];
  const ends = [[at.row, at.col], joinTarget(at.row, at.col, Math.floor(at.small / per))];
  const out: RingRef[] = [];
  for (const [er, ec] of ends) {
    // joins owned by this large ring, and the joins owned by its upper and left neighbors that end on it
    const owners: [number, number][] = [[er, ec], [er, ec - 1]];
    const off = er % 2 === 0 ? -1 : 0; // row above links like the row below
    owners.push([er - 1, ec + off], [er - 1, ec + off + 1]);
    for (const [or, oc] of owners) {
      if (!slotExists(p, or, oc)) continue;
      for (let k = 0; k < K; k++) {
        const [tr, tc] = joinTarget(or, oc, Math.floor(k / per));
        if (!slotExists(p, tr, tc)) continue;
        const touches = (or === er && oc === ec) || (tr === er && tc === ec);
        if (touches && !(or === at.row && oc === at.col && k === at.small)) out.push({ row: or, col: oc, small: k });
      }
    }
  }
  return out;
}

/** Flood-fill a small ring and the same-colored small rings connected to it through shared large rings. */
export function floodFillSmall(p: Pattern, at: RingRef, color: number): Pattern {
  if (at.small === undefined || !isJapanese(p) || !p.smallRings) return p;
  const target = smallColor(p, at.row, at.col, at.small);
  if (target === color) return p;
  const small = p.smallRings.slice();
  const stack: RingRef[] = [at];
  while (stack.length) {
    const cur = stack.pop()!;
    const i = smallIndex(p, cur.row, cur.col, cur.small!);
    if (small[i] !== target) continue;
    small[i] = color;
    for (const n of smallNeighbors(p, cur)) if (small[smallIndex(p, n.row, n.col, n.small!)] === target) stack.push(n);
  }
  return { ...p, smallRings: small };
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
  if (isJapanese(p)) {
    const from = (r: number, c: number): [number, number] | null => {
      const [sr, sc] = axis === "x" ? [r, rowLength(p, r) - 1 - c] : [p.rows - 1 - r, c];
      return slotExists(p, sr, sc) ? [sr, sc] : null;
    };
    return carrySmallRings(p, { ...p, rings }, from);
  }
  return { ...p, rings };
}

/**
 * Rotate artwork 90° clockwise ("cw") or counter-clockwise ("ccw") relative to the horizontal E4-1 weave grain.
 * Swaps cols ↔ rows so chainmaillers can switch whether a design hangs along the tight or stretchy axis.
 * Alternating rows become equal rows: the short rows turn into short columns, which only an equal grid can hold without losing rings.
 */
export function rotatePattern(p: Pattern, dir: "cw" | "ccw"): Pattern {
  if (isJapanese(p)) return p; // a hexagonal grid doesn't turn by 90°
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
  const out = isJapanese(p) ? carrySmallRings(p, next, (r, c) => (slotExists(p, r + offR, c + offC) ? [r + offR, c + offC] : null)) : next;
  return { pattern: out, removed: filledCount(p) - filledCount(next) };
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
    ...(isJapanese(p) ? { weave: p.weave, smallRingSize: p.ringSizes[1] } : {}),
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
  const carried = isJapanese(p) ? carrySmallRings(p, next, (r, c) => (slotExists(p, r - offR, c - offC) ? [r - offR, c - offC] : null), fill) : next;
  return {
    ...carried,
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

/** A large or small ring and its mirror twins. Small rings mirror with their join; twins that don't land on a join are skipped. */
export function mirrorRefs(p: Pattern, at: RingRef, mode: MirrorMode): RingRef[] {
  if (at.small === undefined || !isJapanese(p)) return mirrorPoints(p, at, mode);
  const per = perJoin(p), j = Math.floor(at.small / per), q = at.small % per;
  type Pt = { row: number; col: number };
  const flipX = (x: Pt) => ({ row: x.row, col: rowLength(p, x.row) - 1 - x.col });
  const flipY = (x: Pt) => ({ row: p.rows - 1 - x.row, col: x.col });
  const [br, bc] = joinTarget(at.row, at.col, j);
  let pairs: [Pt, Pt][] = [[{ row: at.row, col: at.col }, { row: br, col: bc }]];
  if (mode === "y" || mode === "xy") pairs = [...pairs, ...pairs.map(([u, v]) => [flipY(u), flipY(v)] as [Pt, Pt])];
  if (mode === "x" || mode === "xy") pairs = [...pairs, ...pairs.map(([u, v]) => [flipX(u), flipX(v)] as [Pt, Pt])];
  const out: RingRef[] = [];
  const seen = new Set<string>();
  for (const [u, v] of pairs) {
    // equal-length rows don't mirror exactly on a hexagonal grid: a slanted join's twin ends one ring over
    const jb = joinBetween(p, [u.row, u.col], [v.row, v.col]) ??
      (u.row !== v.row ? joinBetween(p, [u.row, u.col], [v.row, v.col - 1]) ?? joinBetween(p, [u.row, u.col], [v.row, v.col + 1]) : null);
    if (!jb) continue;
    const ref = { row: jb.r, col: jb.c, small: jb.j * per + q };
    const key = `${ref.row},${ref.col},${ref.small}`;
    if (!seen.has(key)) { seen.add(key); out.push(ref); }
  }
  return out;
}

/**
 * Shift-drag: a straight run from `start` toward `hit`, along whichever line the stroke follows most closely: a row, a
 * column, or one of the weave's two diagonals (half a ring over per row). `sx` and `sy` are the ring spacings in mm.
 */
export function straightRun(p: Pattern, start: { row: number; col: number }, hit: { row: number; col: number }, sx: number, sy: number): { row: number; col: number }[] {
  const x = (q: { row: number; col: number }) => q.col + Math.abs(q.row % 2) / 2;
  const dx = (x(hit) - x(start)) * sx, dy = (hit.row - start.row) * sy;
  const down = Math.sign(dy) || 1, over = Math.sign(dx) || 1;
  const diagonal = Math.hypot(sx / 2, sy);
  const along = { row: Math.abs(dx), column: Math.abs(dy), diagonal: (Math.abs(dx) * (sx / 2) + Math.abs(dy) * sy) / diagonal };
  const out: { row: number; col: number }[] = [];
  if (along.row >= along.column && along.row >= along.diagonal) {
    for (let i = 0; i <= Math.abs(hit.col - start.col); i++) out.push({ row: start.row, col: start.col + i * (Math.sign(hit.col - start.col) || 1) });
  } else {
    const steps = along.column >= along.diagonal ? Math.abs(hit.row - start.row) : Math.round(along.diagonal / diagonal);
    for (let i = 0; i <= steps; i++) {
      const row = start.row + i * down;
      const col = along.column >= along.diagonal ? start.col : x(start) + (i * over) / 2 - (Math.abs(row) % 2) / 2;
      out.push({ row, col });
    }
  }
  return out.filter((q) => slotExists(p, q.row, q.col));
}

/** The rings between two hits, so fast brush drags don't leave gaps. */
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
  if (isJapanese(p) && p.smallRings) {
    const small = p.smallRings.slice();
    forEachJoin(p, (r, c, k) => {
      const i = smallIndex(p, r, c, k);
      if (includeEmpty || small[i] !== EMPTY) small[i] = color;
    });
    return { ...p, rings, smallRings: small };
  }
  return { ...p, rings };
}

/**
 * True physical links: in E4-1 only the 4 interlocked rings in rows above and below (same-row rings do NOT interlock).
 * In Japanese weaves all 6 neighbors, joined through at least one small ring.
 */
export function linkedNeighbors(p: Pattern, r: number, c: number): [number, number][] {
  const off = r % 2 === 0 ? -1 : 0;
  if (isJapanese(p)) {
    return neighbors(p, r, c).filter(([rr, cc]) => p.rings[rr * p.cols + cc] !== -1 && joinHasRing(p, [r, c], [rr, cc]));
  }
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
        const around = isJapanese(p) ? neighbors(p, r, c) : [[r - 1, c + off], [r - 1, c + off + 1], [r + 1, c + off], [r + 1, c + off + 1]];
        const missingGap = around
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

/** At least one small ring of the join between two neighboring large rings is there. */
function joinHasRing(p: Pattern, a: [number, number], b: [number, number]): boolean {
  const per = perJoin(p);
  for (const [from, to] of [[a, b], [b, a]] as const) {
    for (let j = 0; j < 3; j++) {
      const [tr, tc] = joinTarget(from[0], from[1], j);
      if (tr !== to[0] || tc !== to[1]) continue;
      for (let q = 0; q < per; q++) if (smallColor(p, from[0], from[1], j * per + q) !== EMPTY) return true;
      return false;
    }
  }
  return false;
}
