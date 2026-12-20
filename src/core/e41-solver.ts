// European 4-in-1 geometry: ring placement, link/collision checks, spacing solver.
// Ported from ~/Dev/chainmail/scripts/ring_geometry.py. Units: mm.

export type Vec3 = [number, number, number];

export interface E41Layout {
  sx: number; // horizontal spacing between ring centers in a row
  sy: number; // vertical spacing between rows
  tilt: number; // radians; even rows lean +tilt, odd rows -tilt
}

const SAMPLES = 96;

export function circlePoints(center: Vec3, normal: Vec3, radius: number): Float64Array {
  const [nx, ny, nz] = normalize(normal);
  const helper: Vec3 = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(cross([nx, ny, nz], helper));
  const v = cross([nx, ny, nz], u);
  const pts = new Float64Array(SAMPLES * 3);
  for (let i = 0; i < SAMPLES; i++) {
    const t = (2 * Math.PI * i) / SAMPLES;
    const c = Math.cos(t), s = Math.sin(t);
    for (let k = 0; k < 3; k++) pts[i * 3 + k] = center[k] + radius * (c * u[k] + s * v[k]);
  }
  return pts;
}

/** True if any sampled point pair is closer than `clearance`. */
export function tooClose(a: Float64Array, b: Float64Array, clearance: number): boolean {
  const c2 = clearance * clearance;
  for (let i = 0; i < SAMPLES; i++) {
    const ax = a[i * 3], ay = a[i * 3 + 1], az = a[i * 3 + 2];
    for (let j = 0; j < SAMPLES; j++) {
      const dx = ax - b[j * 3], dy = ay - b[j * 3 + 1], dz = az - b[j * 3 + 2];
      if (dx * dx + dy * dy + dz * dz < c2) return true;
    }
  }
  return false;
}

/** True if circle A passes through circle B's disk an odd number of times. */
export function isLinked(a: Float64Array, bCenter: Vec3, bNormal: Vec3, bRadius: number): boolean {
  const n = normalize(bNormal);
  const side = new Float64Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    side[i] = (a[i * 3] - bCenter[0]) * n[0] + (a[i * 3 + 1] - bCenter[1]) * n[1] + (a[i * 3 + 2] - bCenter[2]) * n[2];
  }
  let crossings = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const j = (i + 1) % SAMPLES;
    if (side[i] * side[j] < 0) {
      const f = side[i] / (side[i] - side[j]);
      let d2 = 0;
      for (let k = 0; k < 3; k++) {
        const p = a[i * 3 + k] + f * (a[j * 3 + k] - a[i * 3 + k]);
        d2 += (p - bCenter[k]) ** 2;
      }
      if (d2 < bRadius * bRadius) crossings++;
    }
  }
  return crossings % 2 === 1;
}

/** Center and normal of the ring at (row, col). Odd rows shift half a ring. */
export function e41Ring(row: number, col: number, { sx, sy, tilt }: E41Layout): { center: Vec3; normal: Vec3 } {
  const center: Vec3 = [col * sx + (row % 2) * (sx / 2), row * sy, 0];
  const angle = row % 2 === 0 ? tilt : -tilt;
  return { center, normal: [Math.sin(angle), 0, Math.cos(angle)] };
}

/** Collision-free and every ring links exactly its 4 neighbors (checked on a 3x4 patch). */
export function e41Valid(idMm: number, wdMm: number, layout: E41Layout, clearanceFactor = 1.02): boolean {
  const bigR = (idMm + wdMm) / 2;
  const clearance = wdMm * clearanceFactor;
  const rings: { row: number; center: Vec3; normal: Vec3; pts: Float64Array }[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = -1; col < 3; col++) {
      const { center, normal } = e41Ring(row, col, layout);
      rings.push({ row, center, normal, pts: circlePoints(center, normal, bigR) });
    }
  }
  for (let i = 0; i < rings.length; i++) {
    for (let j = i + 1; j < rings.length; j++) {
      const a = rings[i], b = rings[j];
      if (dist(a.center, b.center) > 2 * bigR + clearance) continue;
      if (tooClose(a.pts, b.pts, clearance)) return false;
      const shouldLink = Math.abs(a.row - b.row) === 1 && Math.abs(a.center[0] - b.center[0]) < layout.sx * 0.75;
      if (isLinked(a.pts, b.center, b.normal, bigR) !== shouldLink) return false;
    }
  }
  return true;
}

/** Every valid layout on the search grid, sorted by area per ring (tightest first). */
export function validE41Layouts(idMm: number, wdMm: number, clearanceFactor = 1.02): E41Layout[] {
  const bigR = (idMm + wdMm) / 2;
  const found: { area: number; layout: E41Layout }[] = [];
  for (let tiltDeg = 20; tiltDeg < 75; tiltDeg += 3) {
    const tilt = (tiltDeg * Math.PI) / 180;
    for (let i = 0; i < 33; i++) {
      const sx = 0.6 * bigR + (i * (1.6 * bigR)) / 32;
      for (let j = 0; j < 33; j++) {
        const sy = 0.4 * bigR + (j * (1.6 * bigR)) / 32;
        const layout = { sx, sy, tilt };
        if (e41Valid(idMm, wdMm, layout, clearanceFactor)) found.push({ area: sx * sy, layout });
      }
    }
  }
  found.sort((a, b) => a.area - b.area || a.layout.sx - b.layout.sx || a.layout.sy - b.layout.sy || a.layout.tilt - b.layout.tilt);
  return found.map((f) => f.layout);
}

const cache = new Map<string, E41Layout[]>();

/**
 * Valid E4-1 spacing for this ring size.
 * relax 0 = tightest packing, 1 = most stretched; 0.5 approximates a sheet lying flat.
 */
export function solveE41(idMm: number, wdMm: number, relax = 0.5): E41Layout {
  return pickLayout(solvedLayouts(idMm, wdMm), relax);
}

/** Every valid layout for a ring size, solved once. Throws when the ring is too tight for the weave. */
export function solvedLayouts(idMm: number, wdMm: number): E41Layout[] {
  const key = `${idMm}|${wdMm}`;
  let layouts = cache.get(key);
  if (!layouts) {
    layouts = validE41Layouts(idMm, wdMm);
    cache.set(key, layouts);
  }
  if (layouts.length === 0) {
    throw new Error(`no valid E4-1 layout for ID ${idMm} WD ${wdMm} (AR ${(idMm / wdMm).toFixed(2)})`);
  }
  return layouts;
}

/** Layout at `relax` (0 tightest … 1 most stretched) from a sorted list of valid layouts. */
export function pickLayout(layouts: E41Layout[], relax: number): E41Layout {
  return layouts[Math.round(Math.min(1, Math.max(0, relax)) * (layouts.length - 1))];
}

/**
 * Pick the valid E4-1 layout closest to independent horizontal (width) and vertical (height) stretch factors (0..1).
 * Avoids the aspect-ratio jumping of sorting solely by sx*sy area.
 */
export function pickLayout2D(layouts: E41Layout[], stretchX: number, stretchY: number): E41Layout {
  if (layouts.length <= 1) return layouts[0];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const l of layouts) {
    if (l.sx < minX) minX = l.sx;
    if (l.sx > maxX) maxX = l.sx;
    if (l.sy < minY) minY = l.sy;
    if (l.sy > maxY) maxY = l.sy;
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const tx = minX + Math.min(1, Math.max(0, stretchX)) * spanX;
  const ty = minY + Math.min(1, Math.max(0, stretchY)) * spanY;
  let best = layouts[0], bestD = Infinity;
  for (const l of layouts) {
    const dx = (l.sx - tx) / spanX;
    const dy = (l.sy - ty) / spanY;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = l; }
  }
  return best;
}

/** Normalized (0..1) width and height stretch coordinates of a layout within a solved set. */
export function layoutStretch2D(layouts: E41Layout[], l: E41Layout): { stretchX: number; stretchY: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const x of layouts) {
    if (x.sx < minX) minX = x.sx;
    if (x.sx > maxX) maxX = x.sx;
    if (x.sy < minY) minY = x.sy;
    if (x.sy > maxY) maxY = x.sy;
  }
  return {
    stretchX: maxX > minX ? (l.sx - minX) / (maxX - minX) : 0.5,
    stretchY: maxY > minY ? (l.sy - minY) / (maxY - minY) : 0.5,
  };
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
