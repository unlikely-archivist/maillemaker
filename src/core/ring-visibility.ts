// Which part of each ring you actually see in a finished E4-1 sheet.
// Rings lean, so their front half sits on top and their back half hides under the next column.
// The front leans left in even rows and right in odd rows (the same geometry the 3D preview draws).
import { e41Ring, type E41Layout } from "./e41-solver.ts";

/** Offsets in mm from a ring's center (x right, y down) where that ring's metal is the topmost surface. */
export interface VisibleFootprint {
  even: [number, number][];
  odd: [number, number][];
}

const cache = new Map<string, VisibleFootprint>();

/** Visible footprint of one ring in each row parity, found by drawing a patch of the weave into a depth buffer. */
export function visibleFootprint(idMm: number, wireMm: number, l: E41Layout, maxPoints = 120): VisibleFootprint {
  const key = [idMm, wireMm, l.sx, l.sy, l.tilt, maxPoints].join("|");
  const hit = cache.get(key);
  if (hit) return hit;

  const R = (idMm + wireMm) / 2, tube = wireMm / 2;
  const res = Math.min(l.sx, l.sy) / 48;
  const pad = R + tube;
  const X0 = -pad, Y0 = -pad, X1 = 4 * l.sx + pad, Y1 = 4 * l.sy + pad;
  const W = Math.ceil((X1 - X0) / res), H = Math.ceil((Y1 - Y0) / res);
  const depth = new Float64Array(W * H).fill(-Infinity);
  const owner = new Int32Array(W * H).fill(-1);
  const rings: { row: number; col: number; cx: number; cy: number }[] = [];

  const dt = res / (2 * R), du = Math.min(0.5, res / (2 * tube));
  for (let row = 0; row < 5; row++) for (let col = -1; col < 5; col++) {
    const { center, normal } = e41Ring(row, col, l);
    const k = rings.length;
    rings.push({ row, col, cx: center[0], cy: center[1] });
    // a torus in the XY plane, turned about the y axis so its axis points along `normal`
    const ca = normal[2], sa = normal[0];
    for (let t = 0; t < 2 * Math.PI; t += dt) {
      const ct = Math.cos(t), st = Math.sin(t);
      for (let u = 0; u < 2 * Math.PI; u += du) {
        const rr = R + tube * Math.cos(u), lz = tube * Math.sin(u);
        const lx = rr * ct;
        const x = center[0] + lx * ca + lz * sa, y = center[1] + rr * st, z = -lx * sa + lz * ca;
        const px = Math.floor((x - X0) / res), py = Math.floor((y - Y0) / res);
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        const i = py * W + px;
        if (z > depth[i]) { depth[i] = z; owner[i] = k; }
      }
    }
  }

  // read off two interior rings, one per row parity, so every neighbor that can cover them is drawn
  const pick = (row: number) => rings.findIndex((g) => g.row === row && g.col === 1);
  const collect = (k: number): [number, number][] => {
    const g = rings[k], pts: [number, number][] = [];
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      if (owner[py * W + px] === k) pts.push([X0 + (px + 0.5) * res - g.cx, Y0 + (py + 0.5) * res - g.cy]);
    }
    if (pts.length <= maxPoints) return pts;
    const step = Math.ceil(Math.sqrt(pts.length / maxPoints)) * res;
    return pts.filter(([x, y]) => Math.abs(((x + 1e3) % step) - step / 2) < res / 2 && Math.abs(((y + 1e3) % step) - step / 2) < res / 2);
  };
  const out = { even: collect(pick(2)), odd: collect(pick(1)) };
  cache.set(key, out);
  return out;
}
