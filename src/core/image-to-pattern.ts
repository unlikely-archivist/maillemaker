// Image → E4-1 inlay. Supports both weave-accurate physical mapping (sx/sy spacing) and exact 1:1 pixel-grid mapping.
import { forEachJoin, isJapanese, newSmallRings, smallIndex, smallRingPlacement, smallSizeId } from "./japanese.ts";
import { adjustRgb, hexToRgb, labDist2, nearest, rgbToHex, rgbToLab, type Adjust, type Lab, type RGB } from "./color.ts";
import { labelPixels, readAlpha, readRgb, removeThin, type KnockoutMode, type LabelInput, type TransparentMode } from "./image-labels.ts";
import type { E41Layout } from "./e41-solver.ts";
import { EMPTY, rowLength, type PaletteColor, type Pattern } from "./pattern.ts";
import { cleanupLone, cleanupSmallRegions, fillColumnGaps, growOutlines, widenThinColumns } from "./pattern-cleanup.ts";
import { tryFindRingSize } from "./ring-sizes.ts";
import { visibleFootprint } from "./ring-visibility.ts";

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray | number[]; // RGBA
}

export type MappingMode = "physical" | "grid";

export interface ImageSettings {
  mapping?: MappingMode; // "physical" (default, real sx/sy aspect) or "grid" (exact 1:1 cell-to-ring mapping)
  fit: "contain" | "cover" | "stretch";
  crop: { left: number; top: number; right: number; bottom: number }; // fraction trimmed from each side
  place: Placement | null; // pinned image position on the sheet; null = place by `fit` (relative to the sheet)
  adjust: Adjust;
  colorMode: "auto" | "palette"; // auto: use the best `colorCount` palette colors; palette: every allowed color
  colorCount: number;
  allowed: number[]; // usable palette indices (empty = all)
  background: number; // palette index for empty areas and base metal
  knockout: boolean; // pixels matching the image's edge color become background
  knockoutMode?: KnockoutMode; // "global" (default) or "edge" (flood-fill from border only)
  knockoutEmpty?: boolean; // edge mode: knocked-out pixels become gaps instead of background rings
  transparent?: TransparentMode; // how transparent PNG pixels map ("white" default, "background", or "empty")
  sampling: "average" | "mode";
  detail: number; // mode sampling: weight of non-background colors (higher keeps thin lines)
  dither: "none" | "checker" | "diffusion"; // average sampling only
  removeLone: boolean;
  minRegion: number; // merge color regions smaller than this many rings (0 = off)
  thinLines: number; // remove lines thinner than this many rings before sampling (0 = off); regrow them with `outlines`
  outlines: number[]; // palette colors grown around shapes, one ring each, inside → out
  outlineInto: number; // outlines grow into base metal and this color (-1 = base metal only), e.g. a logo's black backing
}

export const DEFAULT_IMAGE_SETTINGS: ImageSettings = {
  mapping: "physical",
  fit: "contain",
  crop: { left: 0, top: 0, right: 0, bottom: 0 },
  place: null,
  adjust: { brightness: 0, contrast: 0, saturation: 0 },
  colorMode: "palette",
  colorCount: 5,
  allowed: [],
  background: 0,
  knockout: true,
  knockoutMode: "edge",
  transparent: "white",
  sampling: "mode",
  detail: 2,
  dither: "none",
  removeLone: true,
  minRegion: 0,
  thinLines: 0,
  outlines: [],
  outlineInto: -1,
};

/** Pinned placement: top-left of the whole (uncropped) image in sheet mm, and mm per image pixel on each axis. Cropping hides edges without moving the picture. */
export interface Placement {
  x: number;
  y: number;
  kx: number;
  ky: number;
}

export interface CropBox { x0: number; y0: number; w: number; h: number }

export function cropBox(img: Pixels, s: ImageSettings): CropBox {
  const x0 = s.crop.left * img.width, y0 = s.crop.top * img.height;
  return { x0, y0, w: Math.max(1, img.width * (1 - s.crop.left - s.crop.right)), h: Math.max(1, img.height * (1 - s.crop.top - s.crop.bottom)) };
}

/** Sheet extent in ring-center space: x from -sx/2, y from -sy/2. */
function sheetExtent(p: Pattern, l: E41Layout): { W: number; H: number } {
  const shift = p.rowMode === "equal" && p.rows > 1 ? l.sx / 2 : 0;
  return { W: (p.cols - 1) * l.sx + shift + l.sx, H: p.rows * l.sy };
}

/**
 * Where the cropped image sits on the sheet. Sheet coords are mm with (0,0) at the top-left of ring (0,0)'s cell,
 * i.e. world x = sheetX − sx/2, world y = −(sheetY − sy/2). kx/ky are mm per image pixel.
 */
export function imagePlacement(img: Pixels, p: Pattern, l: E41Layout, s: ImageSettings): { crop: CropBox; kx: number; ky: number; ox: number; oy: number; W: number; H: number } {
  const crop = cropBox(img, s);
  const { W, H } = sheetExtent(p, l);
  if (s.mapping === "grid" && !s.place) {
    // In 1:1 grid mode, map cropped image cleanly onto the exact cols × rows grid span
    const gridW = p.cols * l.sx, gridH = p.rows * l.sy;
    return { crop, kx: gridW / crop.w, ky: gridH / crop.h, ox: 0, oy: 0, W: gridW, H: gridH };
  }
  if (s.place) return { crop, kx: s.place.kx, ky: s.place.ky, ox: s.place.x + crop.x0 * s.place.kx, oy: s.place.y + crop.y0 * s.place.ky, W, H };
  let kx = W / crop.w, ky = H / crop.h;
  if (s.fit !== "stretch") kx = ky = s.fit === "contain" ? Math.min(kx, ky) : Math.max(kx, ky);
  return { crop, kx, ky, ox: (W - crop.w * kx) / 2, oy: (H - crop.h * ky) / 2, W, H };
}

/** Pin the image where `fit` would put it on the current sheet. */
export function fitPlacement(img: Pixels, p: Pattern, l: E41Layout, s: ImageSettings, fit: ImageSettings["fit"]): Placement {
  const pl = imagePlacement(img, p, l, { ...s, place: null, fit });
  return { x: pl.ox - pl.crop.x0 * pl.kx, y: pl.oy - pl.crop.y0 * pl.ky, kx: pl.kx, ky: pl.ky };
}

/** Grid size whose sheet just covers the pinned image. */
export function gridForImage(img: Pixels, p: Pattern, l: E41Layout, s: ImageSettings): { cols: number; rows: number } {
  const pl = imagePlacement(img, p, l, s);
  const right = pl.ox + pl.crop.w * pl.kx, bottom = pl.oy + pl.crop.h * pl.ky;
  const shift = p.rowMode === "equal" ? l.sx / 2 : 0;
  return { cols: Math.max(2, Math.ceil((right - shift) / l.sx)), rows: Math.max(2, Math.ceil(bottom / l.sy)) };
}

export interface PixelArtInfo {
  isPixelArt: boolean;
  suggestedCols: number;
  suggestedRows: number;
  blockSize: number;
  uniqueColors: number;
}

/**
 * Find the grid behind pixel art: every color change must sit on a line of one evenly spaced square grid.
 * Works for fractional scales, soft edges and JPEG noise. Small images without a coarser grid are their own grid.
 */
export function detectPixelArt(img: Pixels, crop: CropBox = { x0: 0, y0: 0, w: img.width, h: img.height }): PixelArtInfo {
  const { width, data } = img;
  const x0 = Math.round(crop.x0), y0 = Math.round(crop.y0);
  const w = Math.min(img.width - x0, Math.round(crop.w)), h = Math.min(img.height - y0, Math.round(crop.h));
  const at = (x: number, y: number) => ((y0 + y) * width + x0 + x) * 4;

  const step = Math.max(1, Math.floor(Math.max(w, h) / 160));
  const colors = new Set<number>();
  for (let y = 0; y < h && colors.size <= 64; y += step) for (let x = 0; x < w; x += step) {
    const i = at(x, y);
    if ((data[i + 3] ?? 255) >= 128) colors.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
  }
  const uniqueColors = colors.size;

  // how many color changes fall between each pair of neighboring columns (or rows)
  const changes = (len: number, across: number, index: (along: number, cross: number) => number) => {
    const out = new Float64Array(len);
    const skip = Math.max(1, Math.floor(across / 300));
    for (let a = 1; a < len; a++) for (let c = 0; c < across; c += skip) {
      const i = index(a, c), j = index(a - 1, c);
      let d = 0;
      for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs((data[i + k] ?? 255) - (data[j + k] ?? 255)));
      if (d > 28) out[a]++;
    }
    return out;
  };
  const colChanges = changes(w, h, at), rowChanges = changes(h, w, (a, c) => at(c, a));
  const onGrid = (edges: Float64Array, n: number) => {
    const k = edges.length / n, tolerance = k < 6 ? 0.5 : Math.max(1, k * 0.12);
    let on = 0, all = 0;
    edges.forEach((v, i) => {
      all += v;
      if (Math.abs(i - Math.round(i / k) * k) <= tolerance) on += v;
    });
    return all > 0 && on / all >= 0.94;
  };
  for (let cols = 4; cols <= 128 && w / cols >= 2; cols++) {
    const rows = Math.round((h * cols) / w);
    if (rows < 4 || rows > 128 || Math.abs((w / cols) / (h / rows) - 1) > 0.04) continue;
    if (onGrid(colChanges, cols) && onGrid(rowChanges, rows)) {
      return { isPixelArt: true, suggestedCols: cols, suggestedRows: rows, blockSize: w / cols, uniqueColors };
    }
  }
  const small = w <= 128 && h <= 128;
  return { isPixelArt: small, suggestedCols: w, suggestedRows: h, blockSize: 1, uniqueColors };
}

/** Everyday color names for naming an image's own colors. Not a stock list. */
const JUMP_RING_COLORS: { name: string; hex: string }[] = [
  { name: "silver", hex: "#c9ccd1" },
  { name: "black", hex: "#141416" },
  { name: "gunmetal", hex: "#50545c" },
  { name: "white", hex: "#f0f0ee" },
  { name: "red", hex: "#b8181e" },
  { name: "burgundy", hex: "#6b151e" },
  { name: "orange", hex: "#df6214" },
  { name: "copper", hex: "#9e542a" },
  { name: "bronze", hex: "#7d5630" },
  { name: "gold", hex: "#c89b28" },
  { name: "yellow", hex: "#e8c41c" },
  { name: "champagne", hex: "#c9b998" },
  { name: "lime", hex: "#78b828" },
  { name: "green", hex: "#1c7a32" },
  { name: "teal", hex: "#147c7e" },
  { name: "sky blue", hex: "#4a9ed8" },
  { name: "blue", hex: "#1c4ec4" },
  { name: "navy", hex: "#1a2868" },
  { name: "purple", hex: "#6c2eb8" },
  { name: "lavender", hex: "#a67cd8" },
  { name: "pink", hex: "#d85a8c" },
  { name: "rose", hex: "#b83668" },
  { name: "brown", hex: "#54341e" },
];

const JUMP_RING_LAB = JUMP_RING_COLORS.map((s) => ({ ...s, lab: rgbToLab(hexToRgb(s.hex)) }));

function guessColorName(rgb: RGB, usedNames: Set<string>): string {
  const lab = rgbToLab(rgb);
  let best = JUMP_RING_LAB[0].name, bestD = Infinity;
  for (const s of JUMP_RING_LAB) {
    const d = labDist2(lab, s.lab);
    if (d < bestD) { bestD = d; best = s.name; }
  }
  if (!usedNames.has(best)) { usedNames.add(best); return best; }
  for (let n = 2; n < 64; n++) {
    const candidate = `${best} ${n}`;
    if (!usedNames.has(candidate)) { usedNames.add(candidate); return candidate; }
  }
  return rgbToHex(rgb);
}

/** The picture as the importer sees it: brightness, contrast and saturation applied, removed background made transparent. */
export function preparePixels(img: Pixels, crop: CropBox, adjust: Adjust, removeBackground: boolean): Pixels {
  if (!removeBackground && !adjust.brightness && !adjust.contrast && !adjust.saturation) return img;
  const data = Uint8ClampedArray.from(img.data);
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = adjustRgb([data[i], data[i + 1], data[i + 2]], adjust);
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
  }
  if (removeBackground) {
    const input: LabelInput = { width: img.width, height: img.height, data: img.data, crop, adjust };
    const map = labelPixels(input, [{ hex: "#000000" }], [0], 0, true, "edge", "empty", EMPTY);
    map.labels.forEach((label, i) => {
      if (label !== EMPTY) return;
      const x = Math.floor(crop.x0 + (i % map.w)), y = Math.floor(crop.y0 + Math.floor(i / map.w));
      data[(y * img.width + x) * 4 + 3] = 0;
    });
  }
  return { width: img.width, height: img.height, data };
}

/**
 * Extract up to `maxColors` well-separated main colors from an image.
 * Combines similar shades aggressively in OKLab and, when `ringColors` is given,
 * snaps each extracted color to the nearest of those (deduplicated). An empty `ringColors` gives an empty palette.
 */
export function extractPaletteFromPixels(
  img: Pixels,
  maxColors = 5,
  crop?: CropBox,
  ringColors?: PaletteColor[],
): PaletteColor[] {
  if (ringColors && !ringColors.length) return [];
  const ringLabList = ringColors?.map((c) => rgbToLab(hexToRgb(c.hex)));
  const box = crop ?? { x0: 0, y0: 0, w: img.width, h: img.height };
  const step = Math.max(1, Math.floor(Math.max(box.w, box.h) / 160));
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (let y = Math.floor(box.y0); y < Math.min(img.height, Math.ceil(box.y0 + box.h)); y += step) {
    for (let x = Math.floor(box.x0); x < Math.min(img.width, Math.ceil(box.x0 + box.w)); x += step) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i + 3] ?? 255) < 128) continue;
      const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const entry = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      entry.count++; entry.r += r; entry.g += g; entry.b += b;
      buckets.set(key, entry);
    }
  }
  if (!buckets.size) {
    const silver = { name: "silver", hex: "#c9ccd1" };
    return [ringColors && ringLabList ? ringColors[nearest(rgbToLab(hexToRgb(silver.hex)), ringLabList)] : silver];
  }

  // When snapping, vote directly into the ring colors so like shades merge cleanly
  if (ringColors && ringLabList) {
    const ringVotes = new Map<number, number>();
    for (const e of buckets.values()) {
      const rgb: RGB = [e.r / e.count, e.g / e.count, e.b / e.count];
      const idx = nearest(rgbToLab(rgb), ringLabList);
      ringVotes.set(idx, (ringVotes.get(idx) ?? 0) + e.count);
    }
    const ranked = [...ringVotes.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([idx]) => ({ color: ringColors[idx], lab: ringLabList[idx] }));

    // Merge close jump-ring neighbors when user asks for fewer colors (e.g. red + burgundy -> red)
    const chosen: typeof ranked = [];
    const minSep = maxColors <= 3 ? 0.14 : maxColors <= 5 ? 0.105 : 0.075;
    for (const cand of ranked) {
      if (chosen.length >= maxColors) break;
      const tooClose = chosen.some((c) => Math.sqrt(labDist2(c.lab, cand.lab)) < minSep);
      if (!tooClose) chosen.push(cand);
    }
    // If aggressive separation left room and more distinct votes exist, fill remaining slots with farthest colors
    if (chosen.length < maxColors) {
      for (const cand of ranked) {
        if (chosen.length >= maxColors) break;
        if (chosen.includes(cand)) continue;
        chosen.push(cand);
      }
    }
    return chosen.map((c) => c.color);
  }

  // Exact image color mode: aggressively merge similar shades in OKLab (0.095 threshold), then k-means++
  const sorted = [...buckets.values()]
    .map((e) => {
      const rgb: RGB = [e.r / e.count, e.g / e.count, e.b / e.count];
      return { count: e.count, rgb, lab: rgbToLab(rgb) };
    })
    .sort((a, b) => b.count - a.count);

  const clusters: { count: number; rgb: RGB; lab: Lab }[] = [];
  const mergeThreshold = 0.095 ** 2;
  for (const item of sorted) {
    let merged = false;
    for (const c of clusters) {
      if (labDist2(item.lab, c.lab) < mergeThreshold) {
        const total = c.count + item.count;
        c.rgb = [
          (c.rgb[0] * c.count + item.rgb[0] * item.count) / total,
          (c.rgb[1] * c.count + item.rgb[1] * item.count) / total,
          (c.rgb[2] * c.count + item.rgb[2] * item.count) / total,
        ];
        c.lab = rgbToLab(c.rgb);
        c.count = total;
        merged = true;
        break;
      }
    }
    if (!merged) clusters.push({ ...item });
  }

  const picked: typeof clusters = [];
  if (clusters.length <= maxColors) {
    picked.push(...clusters);
  } else {
    picked.push(clusters[0]);
    const remaining = clusters.slice(1);
    while (picked.length < maxColors && remaining.length) {
      let bestIdx = 0, bestScore = -1;
      for (let i = 0; i < remaining.length; i++) {
        let minDist = Infinity;
        for (const p of picked) minDist = Math.min(minDist, Math.sqrt(labDist2(remaining[i].lab, p.lab)));
        const score = minDist * Math.pow(remaining[i].count, 0.42);
        if (score > bestScore) { bestScore = score; bestIdx = i; }
      }
      picked.push(remaining.splice(bestIdx, 1)[0]);
    }
    let centroids: Lab[] = picked.map((p) => [...p.lab] as Lab);
    for (let iter = 0; iter < 4; iter++) {
      const sums = centroids.map(() => ({ w: 0, r: 0, g: 0, b: 0 }));
      for (const item of clusters) {
        const k = nearest(item.lab, centroids);
        sums[k].w += item.count;
        sums[k].r += item.rgb[0] * item.count;
        sums[k].g += item.rgb[1] * item.count;
        sums[k].b += item.rgb[2] * item.count;
      }
      for (let k = 0; k < centroids.length; k++) {
        if (sums[k].w > 0) {
          const rgb: RGB = [sums[k].r / sums[k].w, sums[k].g / sums[k].w, sums[k].b / sums[k].w];
          picked[k].rgb = rgb;
          picked[k].count = sums[k].w;
          centroids[k] = rgbToLab(rgb);
        }
      }
    }
    picked.sort((a, b) => b.count - a.count);
  }

  const usedNames = new Set<string>();
  return picked.map((c) => ({
    name: guessColorName(c.rgb, usedNames),
    hex: rgbToHex(c.rgb),
  }));
}

export interface GridRecommendation {
  id: string;
  label: string;
  note: string;
  cols: number;
  rows: number;
  recommended?: boolean;
}

/** Analyze cropped image detail & aspect ratio to recommend crisp ring-grid dimensions. */
export function recommendGridSizes(
  img: Pixels,
  crop: CropBox,
  l: E41Layout,
  currentCols: number,
  currentRows: number,
  pixelArt?: PixelArtInfo,
): GridRecommendation[] {
  const aspect = crop.w / Math.max(1, crop.h);
  const ringRatio = l.sx / Math.max(0.01, l.sy);
  const gridAspect = aspect / ringRatio;

  const fitLong = (longSide: number): { cols: number; rows: number } => {
    if (gridAspect >= 1) {
      const cols = Math.max(6, Math.round(longSide));
      const rows = Math.max(6, Math.round(cols / gridAspect));
      return { cols, rows };
    }
    const rows = Math.max(6, Math.round(longSide));
    const cols = Math.max(6, Math.round(rows * gridAspect));
    return { cols, rows };
  };

  const out: GridRecommendation[] = [];
  const add = (rec: GridRecommendation) => {
    if (!out.some((x) => x.cols === rec.cols && x.rows === rec.rows)) out.push(rec);
  };

  // Pixel art: a whole number of rings per pixel, so every square stays the same size
  if (pixelArt?.isPixelArt) {
    const { suggestedCols: c, suggestedRows: r } = pixelArt;
    const longSide = Math.max(c, r);
    const best = Math.max(1, Math.round(44 / longSide));
    for (const n of [...new Set([best, 1, best + 1])]) {
      if (n > 1 && longSide * n > 128) continue;
      add({ id: `pixel${n}`, label: "Pixel art", note: n === 1 ? "1 ring per pixel" : `${n} × ${n} rings per pixel`, cols: c * n, rows: r * n, recommended: n === best });
    }
  } else {
    const long = detailSize(img, crop, fitLong);
    add({ id: "recommended", label: "Suggested", note: "Smallest size that keeps the detail", ...fitLong(long), recommended: true });
    add({ id: "compact", label: "Smaller", note: "Fewer rings, simpler shapes", ...fitLong(long * 0.7) });
    add({ id: "detail", label: "Larger", note: "More rings, smoother edges", ...fitLong(Math.min(120, long * 1.4)) });
  }
  const stretch = (currentCols / currentRows) / gridAspect;
  add({ id: "current", label: "Your sheet", note: stretch > 1.08 || stretch < 0.92 ? "Stretches the picture" : "Keeps your size", cols: currentCols, rows: currentRows });
  return out;
}

/** Longest side, in rings, of the smallest sheet whose rings still look like the picture. */
function detailSize(img: Pixels, crop: CropBox, fit: (long: number) => { cols: number; rows: number }): number {
  const N = 160;
  const lab: Lab[] = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const sx = Math.min(img.width - 1, Math.floor(crop.x0 + ((x + 0.5) / N) * crop.w));
    const sy = Math.min(img.height - 1, Math.floor(crop.y0 + ((y + 0.5) / N) * crop.h));
    const i = (sy * img.width + sx) * 4, a = (img.data[i + 3] ?? 255) / 255;
    lab.push(rgbToLab([0, 1, 2].map((k) => img.data[i + k] * a + 255 * (1 - a)) as RGB));
  }
  const mean = [0, 1, 2].map((k) => lab.reduce((t, v) => t + v[k], 0) / lab.length) as Lab;
  const spread = lab.reduce((t, v) => t + Math.sqrt(labDist2(v, mean)), 0) / lab.length; // so faded pictures count the same as bold ones
  for (let long = 24; long < 64; long += 4) {
    const { cols, rows } = fit(long);
    const sums = Array.from({ length: cols * rows }, () => [0, 0, 0, 0]);
    const cell = (i: number) => Math.floor((Math.floor(i / N) * rows) / N) * cols + Math.floor(((i % N) * cols) / N);
    lab.forEach((v, i) => {
      const s = sums[cell(i)];
      s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; s[3]++;
    });
    let error = 0;
    lab.forEach((v, i) => {
      const s = sums[cell(i)];
      error += Math.sqrt(labDist2(v, [s[0] / s[3], s[1] / s[3], s[2] / s[3]]));
    });
    if (error / lab.length <= spread * 0.07) return long;
  }
  return 64;
}

export function imageToPattern(img: Pixels, base: Pattern, l: E41Layout, s: ImageSettings): Pattern {
  const allowed = (s.allowed.length ? s.allowed : base.palette.map((_, i) => i)).filter((i) => i < base.palette.length);
  if (!allowed.includes(s.background)) allowed.unshift(s.background);
  const { crop, kx, ky, ox, oy, W: sheetW, H: sheetH } = imagePlacement(img, base, l, s);
  const knockoutMode = s.knockoutMode ?? "global";
  const transparent = s.transparent ?? "white";
  // explicit fields: ImageData exposes width/height/data as getters, which object spread drops
  const input: LabelInput = { width: img.width, height: img.height, data: img.data, crop, adjust: s.adjust };

  const knockoutTo = s.knockoutEmpty ? EMPTY : s.background;

  // 1. label every pixel with a palette color; auto mode keeps the N most used
  let use = allowed;
  let map = labelPixels(input, base.palette, use, s.background, s.knockout, knockoutMode, transparent, knockoutTo);
  if (s.colorMode === "auto") {
    const usage = new Map<number, number>();
    for (const v of map.labels) if (v !== EMPTY) usage.set(v, (usage.get(v) ?? 0) + 1);
    const ranked = [...usage.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => i).filter((i) => i !== s.background);
    use = [s.background, ...ranked.slice(0, Math.max(0, s.colorCount - 1))];
    map = labelPixels(input, base.palette, use, s.background, s.knockout, knockoutMode, transparent, knockoutTo);
  }
  // 2. drop lines thinner than `thinLines` rings (they break into dashes at ring scale)
  //    with outlines set, the lines become base metal so the outlines regrow around every shape, not just the silhouette
  if (s.thinLines > 0) map = removeThin(map, 0.5 * s.thinLines * (l.sx / kx), s.background, s.outlines);

  const palLab = base.palette.map((c) => rgbToLab(hexToRgb(c.hex)));
  const useLab = use.map((i) => palLab[i]);
  const bgRgb = hexToRgb(base.palette[s.background].hex);

  const rings = base.rings.slice();
  const idx = (r: number, col: number) => r * base.cols + col;
  const isGrid = s.mapping === "grid";

  // Helper to read map label and RGB by crop pixel coords (px, py)
  const labelAtPx = (px: number, py: number): number => {
    const x = Math.floor(px), y = Math.floor(py);
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) return -2; // out of bounds
    return map.labels[y * map.w + x];
  };
  const rgbAtPx = (px: number, py: number): { rgb: RGB; empty: boolean } => {
    const x = Math.floor(px), y = Math.floor(py);
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) return { rgb: bgRgb, empty: false };
    const label = map.labels[y * map.w + x];
    if (label === EMPTY) return { rgb: bgRgb, empty: true };
    if (label === s.background && s.knockout) return { rgb: bgRgb, empty: false };
    const sx = Math.min(img.width - 1, Math.floor(crop.x0 + x));
    const sy = Math.min(img.height - 1, Math.floor(crop.y0 + y));
    if (transparent === "background" && readAlpha(input, sx, sy) < 128) return { rgb: bgRgb, empty: false };
    return { rgb: readRgb(input, sx, sy), empty: false };
  };

  // Sample coordinates in crop pixel space for ring (r, col)
  let cellSamples: (r: number, col: number) => [number, number][];
  if (isGrid) {
    // Direct 1:1 grid mapping: ring (r, col) maps strictly to cell [col/cols .. (col+1)/cols] × [r/rows .. (r+1)/rows]
    const cellW = map.w / base.cols, cellH = map.h / base.rows;
    const nx = cellW < 1.5 ? 1 : Math.min(5, Math.max(1, Math.floor(cellW)));
    const ny = cellH < 1.5 ? 1 : Math.min(5, Math.max(1, Math.floor(cellH)));
    cellSamples = (r: number, col: number) => {
      const xStart = (col / base.cols) * map.w;
      const yStart = (r / base.rows) * map.h;
      if (nx === 1 && ny === 1) {
        return [[xStart + cellW * 0.5, yStart + cellH * 0.5]];
      }
      // Sample strictly inside the cell (inset 15% from cell edges so upscaled pixel art never bleeds across grid lines)
      const out: [number, number][] = [];
      for (let i = 0; i < nx; i++) {
        const fx = 0.15 + ((i + 0.5) / nx) * 0.7;
        for (let j = 0; j < ny; j++) {
          const fy = 0.15 + ((j + 0.5) / ny) * 0.7;
          out.push([xStart + fx * cellW, yStart + fy * cellH]);
        }
      }
      return out;
    };
  } else if (isJapanese(base)) {
    // Japanese weaves: large rings lie flat, so a large ring shows the color across its own face
    const n = Math.min(8, Math.max(2, Math.ceil(l.sx / kx)));
    const disk: [number, number][] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const dx = ((i + 0.5) / n - 0.5) * l.sx, dy = ((j + 0.5) / n - 0.5) * l.sx;
      if (Math.hypot(dx, dy) <= l.sx * 0.45) disk.push([dx, dy]);
    }
    cellSamples = (r: number, col: number) => {
      const cx = col * l.sx + (r % 2) * (l.sx / 2) + l.sx / 2, cy = r * l.sy + l.sy / 2;
      const clampX = (x: number) => Math.min(sheetW - 1e-6, Math.max(0, x)), clampY = (y: number) => Math.min(sheetH - 1e-6, Math.max(0, y));
      return disk.map(([dx, dy]) => [(clampX(cx + dx) - ox) / kx, (clampY(cy + dy) - oy) / ky] as [number, number]);
    };
  } else {
    // Physical E4-1 weave mapping: sample only where each ring's metal shows in the finished sheet.
    // Rings lean, so a ring on a color edge takes the color under its visible front, not under its center.
    const size = tryFindRingSize(base.ringSizes[0]);
    // Rings are taller than the row spacing, so their visible metal reaches into the rows above and below. The
    // complaint is about the sideways lean, so keep the footprint's sideways shape and squeeze it into its own row:
    // one-row stripes and bars come out exactly as before.
    const squeeze = (pts: [number, number][]): [number, number][] => {
      const reach = Math.max(1e-6, ...pts.map(([, dy]) => Math.abs(dy)));
      return pts.map(([dx, dy]) => [dx, (dy / reach) * (l.sy / 2) * 0.98]);
    };
    const fp = size ? visibleFootprint(size.idMm, size.wireMm, l) : null;
    const footprint = fp ? { even: squeeze(fp.even), odd: squeeze(fp.odd) } : null;
    const n = Math.min(8, Math.max(2, Math.ceil(l.sx / kx)));
    const box: [number, number][] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) box.push([((i + 0.5) / n - 0.5) * l.sx, ((j + 0.5) / n - 0.5) * l.sy]);
    cellSamples = (r: number, col: number) => {
      const cx = col * l.sx + (r % 2) * (l.sx / 2) + l.sx / 2, cy = r * l.sy + l.sy / 2;
      const offsets = footprint ? (r % 2 === 0 ? footprint.even : footprint.odd) : box;
      // a border ring's front can hang past the sheet edge: read the sheet's edge there, not "outside the picture"
      const clampX = (x: number) => Math.min(sheetW - 1e-6, Math.max(0, x)), clampY = (y: number) => Math.min(sheetH - 1e-6, Math.max(0, y));
      return offsets.map(([dx, dy]) => [(clampX(cx + dx) - ox) / kx, (clampY(cy + dy) - oy) / ky] as [number, number]);
    };
  }

  // 3. sample each ring's cell
  if (s.sampling === "mode") {
    const detailWeight = isGrid ? 1 : s.detail;
    for (let r = 0; r < base.rows; r++) for (let col = 0; col < rowLength(base, r); col++) {
      const score = new Map<number, number>();
      for (const [px, py] of cellSamples(r, col)) {
        const v = labelAtPx(px, py);
        const label = v === -2 ? s.background : v;
        const w = label === s.background || label === EMPTY ? 1 : detailWeight;
        score.set(label, (score.get(label) ?? 0) + w);
      }
      rings[idx(r, col)] = [...score.entries()].sort((a, b) => b[1] - a[1])[0][0];
    }
  } else {
    const avg = new Map<number, Lab>();
    const isEmpty = new Set<number>();
    for (let r = 0; r < base.rows; r++) for (let col = 0; col < rowLength(base, r); col++) {
      const pts = cellSamples(r, col);
      let emptyCount = 0;
      const sum: RGB = [0, 0, 0];
      let opaqueCount = 0;
      for (const [px, py] of pts) {
        const res = rgbAtPx(px, py);
        if (res.empty) { emptyCount++; continue; }
        opaqueCount++;
        sum[0] += res.rgb[0]; sum[1] += res.rgb[1]; sum[2] += res.rgb[2];
      }
      if (emptyCount > pts.length / 2) {
        isEmpty.add(idx(r, col));
      } else {
        const denom = Math.max(1, opaqueCount);
        avg.set(idx(r, col), rgbToLab([sum[0] / denom, sum[1] / denom, sum[2] / denom]));
      }
    }
    for (let r = 0; r < base.rows; r++) for (let col = 0; col < rowLength(base, r); col++) {
      const i = idx(r, col);
      if (isEmpty.has(i)) { rings[i] = EMPTY; continue; }
      const v = avg.get(i)!;
      let k = nearest(v, useLab);
      if (s.dither === "checker" && useLab.length > 1) {
        const second = nearest(v, useLab.map((x, j) => (j === k ? ([1e9, 1e9, 1e9] as Lab) : x)));
        const da = Math.sqrt(labDist2(v, useLab[k])), db = Math.sqrt(labDist2(v, useLab[second]));
        if (da / (da + db) > 0.4 && (r + col) % 2 === 1) k = second;
      }
      if (s.dither === "diffusion") {
        const err = [0, 1, 2].map((j) => v[j] - useLab[k][j]);
        const off = r % 2 === 0 ? -1 : 0;
        for (const [rr, cc, w] of [[r, col + 1, 7 / 16], [r + 1, col + off, 4.5 / 16], [r + 1, col + off + 1, 4.5 / 16]]) {
          const t = rr < base.rows && cc >= 0 && cc < rowLength(base, rr) ? avg.get(idx(rr, cc)) : undefined;
          if (t) avg.set(idx(rr, cc), [t[0] + err[0] * w, t[1] + err[1] * w, t[2] + err[2] * w]);
        }
      }
      rings[i] = use[k];
    }
  }

  // 4. cleanup and outlines on the ring grid
  let out: Pattern = { ...base, rings };
  // lines need two full visible columns to read in the weave; pixel-exact grid mapping is left as drawn
  // (Japanese weaves have no columns of leaning rings, so this is E4-1 only)
  if (!isGrid && !isJapanese(base)) {
    const coverage = (r: number, col: number, color: number) => {
      const pts = cellSamples(r, col);
      return pts.filter(([px, py]) => labelAtPx(px, py) === color).length / Math.max(1, pts.length);
    };
    // the most common non-background color under a background ring's visible front, with its share
    const strongestOther = (r: number, col: number): [number, number] => {
      const counts = new Map<number, number>();
      const pts = cellSamples(r, col);
      for (const [px, py] of pts) {
        const v = labelAtPx(px, py);
        if (v !== s.background && v !== EMPTY && v >= 0) counts.set(v, (counts.get(v) ?? 0) + 1);
      }
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      return best ? [best[0], best[1] / Math.max(1, pts.length)] : [EMPTY, 0];
    };
    const rescueThinLines = (p: Pattern, background: number, cov: typeof coverage): Pattern => {
      // a line narrower than a ring that falls between two columns wins neither ring's vote and vanishes;
      // when two background rings side by side hold half a ring of one color between them, both take it
      const next = p.rings.slice();
      for (let r = 0; r < p.rows; r++) for (let col = 0; col + 1 < rowLength(p, r); col++) {
        const i = r * p.cols + col;
        if (p.rings[i] !== background || p.rings[i + 1] !== background) continue;
        const [color, a] = strongestOther(r, col);
        if (color === EMPTY || a < 0.1) continue;
        // only a line standing on its own: beside a shape of that color the pair is just the shape's edge
        if (p.rings[i - 1] === color && col > 0) continue;
        if (col + 2 < rowLength(p, r) && p.rings[i + 2] === color) continue;
        const b = cov(r, col + 1, color);
        if (b >= 0.1 && a + b >= 0.5) { next[i] = color; next[i + 1] = color; }
      }
      return { ...p, rings: next };
    };
    out = rescueThinLines(out, s.background, coverage);
    out = fillColumnGaps(out, s.background);
    out = widenThinColumns(out, s.background, coverage);
    out = fillColumnGaps(out, s.background);
  }
  if (s.removeLone) out = cleanupLone(out);
  if (s.minRegion > 1) out = cleanupSmallRegions(out, s.minRegion);
  if (s.outlines.length) out = growOutlines(out, s.outlineInto >= 0 ? [s.background, s.outlineInto] : [s.background], s.outlines);
  // Preserve manually cut-out gaps in base pattern only when not explicitly creating gaps from transparent image pixels
  const result = {
    ...out,
    rings: out.rings.map((v, i) => (base.rings[i] === EMPTY && transparent !== "empty" ? EMPTY : v)),
  };
  if (!isJapanese(base)) return result;

  // 5. Japanese small rings take the color under them, where the join sits between its two large rings
  const size = tryFindRingSize(smallSizeId(base));
  const small = (base.smallRings ?? newSmallRings(base, s.background)!).slice();
  const toPx = (x: number, y: number): [number, number] => {
    if (isGrid) return [(x / (base.cols * l.sx)) * map.w, (y / (base.rows * l.sy)) * map.h];
    const cx = Math.min(sheetW - 1e-6, Math.max(0, x)), cy = Math.min(sheetH - 1e-6, Math.max(0, y));
    return [(cx - ox) / kx, (cy - oy) / ky];
  };
  forEachJoin(base, (r, c, k) => {
    const at = size ? smallRingPlacement(base, r, c, k, l, size).center : [0, 0, 0];
    const x = at[0] + l.sx / 2, y = at[1] + l.sy / 2;
    const score = new Map<number, number>();
    const reach = l.sx * 0.12;
    for (const [dx, dy] of [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]]) {
      const v = labelAtPx(...toPx(x + dx, y + dy));
      const label = v === -2 || v === EMPTY ? s.background : v;
      score.set(label, (score.get(label) ?? 0) + (label === s.background ? 1 : s.detail || 1));
    }
    small[smallIndex(base, r, c, k)] = [...score.entries()].sort((a, b) => b[1] - a[1])[0][0];
  });
  return { ...result, smallRings: small };
}
