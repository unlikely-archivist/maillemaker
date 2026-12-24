// Pattern model. Rings are stored row-major in a cols × rows grid.
// In "alternating" row mode, odd rows hold cols − 1 rings and their last slot is unused (EMPTY).

import paletteData from "../../data/palette.json";
import type { MetalId } from "./metals.ts";
import { carrySmallRings, isJapanese, joinOnSheet, newSmallRings, smallIndex, smallsPerSlot } from "./japanese.ts";

export const EMPTY = -1;
/**
 * Most rings across or down a sheet can be made in the app (keep index.html and the manual in step).
 * Japanese weaves stop sooner: their small rings make a 400 × 400 chart too large for browsers to draw.
 */
export function maxSheet(p: Pick<Pattern, "weave">): number {
  return isJapanese(p) ? 200 : 400;
}

export interface PaletteColor {
  material?: { ringSize: string; supplier: string; sku: string; url: string };
  metal?: MetalId; // e.g. "anodized-aluminum", "stainless-steel", "sterling-silver"
  catalogColor?: string; // canonical name in supplier-catalog.json when picked from Known Ring Colors
  name: string;
  hex: string;
}

/** Identifies a palette color by what it is, so choices made for it survive other colors being added or removed. */
export function colorKey(c: PaletteColor): string {
  return JSON.stringify([c.name, c.hex, c.metal, c.catalogColor]);
}

export type RowMode = "equal" | "alternating";

/** European 4-in-1 (the default), or a Japanese weave with small rings joining large ones. */
export type WeaveId = "e41" | "jpn12-2" | "jpn6-1";

export interface Pattern {
  referenceImage?: string; // Embedded thumbnail used for design review.
  cols: number;
  rows: number;
  rowMode: RowMode;
  palette: PaletteColor[];
  /** palette index per slot, EMPTY for unused slots */
  rings: number[];
  /** ring size table (v1 uses one entry) and per-slot index into it */
  ringSizes: string[];
  sizeIndex: number[];
  relax: number;
  stretchX?: number;
  stretchY?: number;
  defaultMetal?: MetalId;
  /** Weave; missing means European 4-in-1. */
  weave?: WeaveId;
  /** Japanese weaves: palette index per small ring (see japanese.ts for the layout); EMPTY leaves a ring out. ringSizes[1] is their size. */
  smallRings?: number[];
}

/** A ring on the sheet: a large (or E4-1) ring at (row, col), or with `small` set, small ring `small` of that slot's joins. */
export interface RingRef {
  row: number;
  col: number;
  small?: number;
}

export const DEFAULT_PALETTE: PaletteColor[] = paletteData.colors;

export function rowLength(p: Pick<Pattern, "cols" | "rowMode">, row: number): number {
  return p.rowMode === "alternating" && row % 2 === 1 ? p.cols - 1 : p.cols;
}

export function slotExists(p: Pattern, row: number, col: number): boolean {
  return row >= 0 && row < p.rows && col >= 0 && col < rowLength(p, row);
}

export function newPattern(opts: {
  cols: number;
  rows: number;
  rowMode?: RowMode;
  ringSize: string;
  palette?: PaletteColor[];
  background?: number;
  relax?: number;
  weave?: WeaveId;
  smallRingSize?: string;
  smallBackground?: number;
}): Pattern {
  const rowMode = opts.rowMode ?? "equal";
  const { cols, rows } = opts;
  const rings: number[] = new Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      rings[r * cols + c] = c < rowLength({ cols, rowMode }, r) ? (opts.background ?? 0) : EMPTY;
    }
  }
  const p: Pattern = {
    cols,
    rows,
    rowMode,
    palette: (opts.palette ?? DEFAULT_PALETTE).map((c) => ({ ...c })),
    rings,
    ringSizes: [opts.ringSize],
    sizeIndex: new Array(cols * rows).fill(0),
    relax: opts.relax ?? 0.5,
  };
  if (opts.weave && opts.weave !== "e41") {
    p.weave = opts.weave;
    p.ringSizes.push(opts.smallRingSize ?? opts.ringSize);
    p.smallRings = newSmallRings(p, opts.smallBackground ?? opts.background ?? 0);
  }
  return p;
}

/** Weave, small ring size and other settings that carry over when a sheet is rebuilt at a new size. */
function sheetOpts(p: Pattern): { weave?: WeaveId; smallRingSize?: string } {
  return isJapanese(p) ? { weave: p.weave, smallRingSize: p.ringSizes[1] } : {};
}

/** Apply `fn` to every ring color, large and small (for palette edits). */
export function remapColors(p: Pattern, fn: (v: number) => number): Pattern {
  return { ...p, rings: p.rings.map(fn), ...(p.smallRings ? { smallRings: p.smallRings.map(fn) } : {}) };
}

/** Every palette index used by a ring that's on the sheet, large or small. */
export function usedColors(p: Pattern): Set<number> {
  const used = new Set<number>();
  for (const v of p.rings) if (v !== EMPTY) used.add(v);
  if (isJapanese(p) && p.smallRings) for (const v of p.smallRings) if (v !== EMPTY) used.add(v);
  return used;
}

export function getRing(p: Pattern, row: number, col: number): number {
  return slotExists(p, row, col) ? p.rings[row * p.cols + col] : EMPTY;
}

/** Copy of the pattern with some rings recolored. */
export function withRings(p: Pattern, changes: { row: number; col: number; small?: number; color: number }[]): Pattern {
  const rings = p.rings.slice();
  const small = p.smallRings?.slice();
  for (const { row, col, small: k, color } of changes) {
    if (k !== undefined) {
      if (small && isJapanese(p) && k >= 0 && k < smallsPerSlot(p) && joinOnSheet(p, row, col, k)) small[smallIndex(p, row, col, k)] = color;
    } else if (slotExists(p, row, col)) rings[row * p.cols + col] = color;
  }
  return small ? { ...p, rings, smallRings: small } : { ...p, rings };
}

/** Color of a large or small ring. */
export function getRingRef(p: Pattern, at: RingRef): number {
  if (at.small === undefined) return getRing(p, at.row, at.col);
  if (!isJapanese(p) || !joinOnSheet(p, at.row, at.col, at.small)) return EMPTY;
  return p.smallRings?.[smallIndex(p, at.row, at.col, at.small)] ?? 0;
}

export type ResizeAnchor = "tl" | "tr" | "center" | "bl" | "br";

/** Resize keeping existing rings positioned by `anchor`; new slots get `fill`. */
export function resized(p: Pattern, cols: number, rows: number, fill = 0, rowMode = p.rowMode, anchor: ResizeAnchor = "tl"): Pattern {
  const next = newPattern({ cols, rows, rowMode, ringSize: p.ringSizes[0], palette: p.palette, background: fill, relax: p.relax, ...sheetOpts(p) });
  const offC =
    anchor === "tl" || anchor === "bl" ? 0 :
    anchor === "tr" || anchor === "br" ? cols - p.cols :
    Math.floor((cols - p.cols) / 2);
  const offR =
    anchor === "tl" || anchor === "tr" ? 0 :
    anchor === "bl" || anchor === "br" ? rows - p.rows :
    Math.floor((rows - p.rows) / 2);
  for (let r = 0; r < rows; r++) {
    const srcR = r - offR;
    for (let c = 0; c < rowLength(next, r); c++) {
      const srcC = c - offC;
      const old = getRing(p, srcR, srcC);
      if (old !== EMPTY) next.rings[r * cols + c] = old;
      else if (slotExists(p, srcR, srcC)) next.rings[r * cols + c] = EMPTY;
    }
  }
  const carried = carrySmallRings(p, next, (r, c) => (slotExists(p, r - offR, c - offC) ? [r - offR, c - offC] : null), fill);
  return { ...carried, referenceImage: p.referenceImage, stretchX: p.stretchX, stretchY: p.stretchY, defaultMetal: p.defaultMetal };
}

/** Resize the grid AND nearest-neighbor scale the existing artwork to fill the new dimensions. */
export function scaledPattern(p: Pattern, cols: number, rows: number, rowMode = p.rowMode): Pattern {
  const next = newPattern({ cols, rows, rowMode, ringSize: p.ringSizes[0], palette: p.palette, background: 0, relax: p.relax, ...sheetOpts(p) });
  const srcOf = (r: number, c: number): [number, number] => {
    const srcR = Math.min(p.rows - 1, Math.floor(((r + 0.5) / rows) * p.rows));
    const srcLen = rowLength(p, srcR);
    return [srcR, Math.min(srcLen - 1, Math.floor(((c + 0.5) / rowLength(next, r)) * srcLen))];
  };
  for (let r = 0; r < rows; r++) {
    const srcR = Math.min(p.rows - 1, Math.floor(((r + 0.5) / rows) * p.rows));
    const srcLen = rowLength(p, srcR);
    const dstLen = rowLength(next, r);
    for (let c = 0; c < dstLen; c++) {
      const srcC = Math.min(srcLen - 1, Math.floor(((c + 0.5) / dstLen) * srcLen));
      next.rings[r * cols + c] = p.rings[srcR * p.cols + srcC];
    }
  }
  if (isJapanese(p)) {
    // each scaled join copies the matching join of the old ring it was scaled from
    const K = smallsPerSlot(p);
    const carried = { ...next, smallRings: next.smallRings!.slice() };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < rowLength(next, r); c++) {
        const [sr, sc] = srcOf(r, c);
        for (let k = 0; k < K; k++) carried.smallRings[(r * cols + c) * K + k] = p.smallRings?.[(sr * p.cols + sc) * K + k] ?? 0;
      }
    }
    return { ...carried, referenceImage: p.referenceImage, stretchX: p.stretchX, stretchY: p.stretchY, defaultMetal: p.defaultMetal };
  }
  return { ...next, referenceImage: p.referenceImage, stretchX: p.stretchX, stretchY: p.stretchY, defaultMetal: p.defaultMetal };
}

/** Count how many non-background / painted rings would be trimmed by an anchored resize. */
export function countTrimmedRings(p: Pattern, cols: number, rows: number, anchor: ResizeAnchor = "tl"): number {
  const offC =
    anchor === "tl" || anchor === "bl" ? 0 :
    anchor === "tr" || anchor === "br" ? cols - p.cols :
    Math.floor((cols - p.cols) / 2);
  const offR =
    anchor === "tl" || anchor === "tr" ? 0 :
    anchor === "bl" || anchor === "br" ? rows - p.rows :
    Math.floor((rows - p.rows) / 2);
  let trimmed = 0;
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const v = p.rings[r * p.cols + c];
      if (v === EMPTY) continue;
      const nr = r + offR, nc = c + offC;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= rowLength({ cols, rowMode: p.rowMode }, nr)) trimmed++;
    }
  }
  return trimmed;
}

/** Palette entries that are the same color (same name, shade, metal and catalog color) become one; rings follow. */
export function mergeDuplicateColors(p: Pattern): Pattern {
  const keys = p.palette.map(colorKey);
  const first = keys.map((k) => keys.indexOf(k));
  if (first.every((f, i) => f === i)) return p;
  const kept = p.palette.map((_, i) => i).filter((i) => first[i] === i);
  const newIndex = first.map((f) => kept.indexOf(f));
  return { ...remapColors(p, (v) => (v === EMPTY ? EMPTY : newIndex[v])), palette: kept.map((i) => p.palette[i]) };
}

/**
 * Replace palette color `i` with `color` in place: every ring painted with it changes, and so does what the
 * shopping list buys. If the palette already has that color, the two merge.
 */
export function swapPaletteColor(p: Pattern, i: number, color: PaletteColor): Pattern {
  return mergeDuplicateColors({ ...p, palette: p.palette.map((c, j) => (j === i ? { ...color } : c)) });
}
