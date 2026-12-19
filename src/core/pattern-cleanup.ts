// Ring-grid cleanup: remove lone rings, merge small regions, grow outlines around shapes.
import { neighbors } from "./edit.ts";
import { EMPTY, rowLength, type Pattern } from "./pattern.ts";

function mostCommon(values: number[]): number {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** A ring with no same-colored neighbor takes its neighbors' most common color. */
export function cleanupLone(p: Pattern): Pattern {
  const rings = p.rings.slice();
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const me = p.rings[r * p.cols + c];
      const ns = neighbors(p, r, c).map(([rr, cc]) => p.rings[rr * p.cols + cc]);
      if (ns.length && !ns.includes(me)) rings[r * p.cols + c] = mostCommon(ns);
    }
  }
  return { ...p, rings };
}

/** Connected same-color regions smaller than `minSize` take the most common color around them. */
export function cleanupSmallRegions(p: Pattern, minSize: number): Pattern {
  const rings = p.rings.slice();
  const seen = new Uint8Array(rings.length);
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const start = r * p.cols + c;
      if (seen[start] || rings[start] === EMPTY) continue;
      const color = p.rings[start];
      const region: number[] = [], border: number[] = [];
      const stack: [number, number][] = [[r, c]];
      seen[start] = 1;
      while (stack.length) {
        const [rr, cc] = stack.pop()!;
        region.push(rr * p.cols + cc);
        for (const [nr, nc] of neighbors(p, rr, cc)) {
          const ni = nr * p.cols + nc;
          if (p.rings[ni] !== color) border.push(p.rings[ni]);
          else if (!seen[ni]) {
            seen[ni] = 1;
            stack.push([nr, nc]);
          }
        }
      }
      if (region.length < minSize && border.length) {
        const fill = mostCommon(border);
        for (const i of region) rings[i] = fill;
      }
    }
  }
  return { ...p, rings };
}

/**
 * Grow outline layers around shapes, one ring per layer (inside → out). Shapes are rings whose color is not in
 * `into`; each layer claims the not-yet-claimed `into`-colored rings that touch a shape or an earlier layer.
 */
export function growOutlines(p: Pattern, into: number[], layers: number[]): Pattern {
  const rings = p.rings.slice();
  const claimed = new Uint8Array(rings.length);
  for (let i = 0; i < rings.length; i++) claimed[i] = rings[i] !== EMPTY && !into.includes(rings[i]) ? 1 : 0;
  for (const color of layers) {
    const take: number[] = [];
    for (let r = 0; r < p.rows; r++) {
      for (let c = 0; c < rowLength(p, r); c++) {
        const i = r * p.cols + c;
        if (claimed[i] || rings[i] === EMPTY) continue;
        if (neighbors(p, r, c).some(([rr, cc]) => claimed[rr * p.cols + cc])) take.push(i);
      }
    }
    for (const i of take) {
      rings[i] = color;
      claimed[i] = 1;
    }
  }
  return { ...p, rings };
}

/**
 * Rings sharing a visible column in the weave: the fronts of even-row ring c and odd-row ring c − 1 line up,
 * so the ring above and below (r, c) in its column sits at c − 1 from an even row and c + 1 from an odd row.
 */
export function columnNeighbors(p: Pattern, r: number, c: number): [number, number][] {
  const cc = r % 2 === 0 ? c - 1 : c + 1;
  return ([[r - 1, cc], [r + 1, cc]] as [number, number][]).filter(([rr, x]) => rr >= 0 && rr < p.rows && x >= 0 && x < rowLength(p, rr));
}

/**
 * A line in the weave only reads when its visible columns are unbroken. A background ring whose column neighbors
 * above and below share another color splits that column, so it takes their color, unless it belongs to a
 * horizontal background stripe (a ring beside it that is sandwiched the same way), which is drawn on purpose.
 */
export function fillColumnGaps(p: Pattern, background: number): Pattern {
  const rings = p.rings.slice();
  const at = (r: number, c: number) => (c >= 0 && c < rowLength(p, r) ? p.rings[r * p.cols + c] : undefined);
  const sandwich = (r: number, c: number): number | undefined => {
    if (at(r, c) !== background) return undefined;
    const ns = columnNeighbors(p, r, c);
    if (ns.length < 2) return undefined;
    const [a, b] = ns.map(([rr, cc]) => p.rings[rr * p.cols + cc]);
    return a === b && a !== background && a !== EMPTY ? a : undefined;
  };
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
    const color = sandwich(r, c);
    if (color === undefined) continue;
    if (sandwich(r, c - 1) === color || sandwich(r, c + 1) === color) continue;
    rings[r * p.cols + c] = color;
  }
  return { ...p, rings };
}

/**
 * A vertical line one visible column wide barely shows in the weave. A thin line is a run of same-colored rings
 * (not background) down one visible column with neither ring beside each of them in its row the same color.
 * The whole run spreads one column toward the side the picture covers more, so the line becomes two columns wide.
 */
export function widenThinColumns(p: Pattern, background: number, coverage: (r: number, c: number, color: number) => number): Pattern {
  const rings = p.rings.slice();
  const at = (r: number, c: number) => (c >= 0 && c < rowLength(p, r) ? p.rings[r * p.cols + c] : undefined);
  const thin = (r: number, c: number, color: number) => at(r, c) === color && at(r, c - 1) !== color && at(r, c + 1) !== color;
  const seen = new Uint8Array(p.rings.length);
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < rowLength(p, r); c++) {
    const me = p.rings[r * p.cols + c];
    if (seen[r * p.cols + c] || me === background || me === EMPTY || !thin(r, c, me)) continue;
    // collect the run down its visible column
    const run: [number, number][] = [];
    const stack: [number, number][] = [[r, c]];
    seen[r * p.cols + c] = 1;
    while (stack.length) {
      const [rr, cc] = stack.pop()!;
      run.push([rr, cc]);
      for (const [nr, nc] of columnNeighbors(p, rr, cc)) {
        if (!seen[nr * p.cols + nc] && thin(nr, nc, me)) { seen[nr * p.cols + nc] = 1; stack.push([nr, nc]); }
      }
    }
    if (run.length < 2) continue;
    const score = (dir: number) => run.reduce((t, [rr, cc]) => t + (at(rr, cc + dir) === background ? coverage(rr, cc + dir, me) : 0), 0);
    // ties go right, so a line centered on its column still widens one way only
    const dir = score(-1) > score(1) + 1e-9 ? -1 : 1;
    for (const [rr, cc] of run) if (at(rr, cc + dir) === background) rings[rr * p.cols + cc + dir] = me;
  }
  return { ...p, rings };
}
