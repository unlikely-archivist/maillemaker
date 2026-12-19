import { describe, expect, it } from "vitest";
import {
  cropBox,
  DEFAULT_IMAGE_SETTINGS,
  detectPixelArt,
  extractPaletteFromPixels,
  fitPlacement,
  imageToPattern,
  preparePixels,
  recommendGridSizes,
  type Pixels,
} from "../src/core/image-to-pattern.ts";
import { offersForColor, stockedRingColors } from "../src/core/catalog.ts";
import { contentCrop } from "../src/core/image-labels.ts";
import { pickLayout2D, solveE41, validE41Layouts } from "../src/core/e41-solver.ts";
import { RING_SIZES, ringSizeId } from "../src/core/ring-sizes.ts";
import { brushDisk, fillSheet } from "../src/core/edit.ts";
import { EMPTY, newPattern, resized, rowLength, getRing } from "../src/core/pattern.ts";

const layout = { sx: 5.2, sy: 5.0, tilt: 0.66 };
const SILVER = 0, BLACK = 1, RED = 2, WHITE = 9;

function image(w: number, h: number, color: (x: number, y: number) => [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(color(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
}

describe("imageToPattern", () => {
  const base = newPattern({ cols: 20, rows: 20, ringSize: '16 SWG 1/4"' });
  const settings = { ...DEFAULT_IMAGE_SETTINGS, fit: "stretch" as const, allowed: [SILVER, BLACK, RED, WHITE], removeLone: false };

  it("maps left red / right white halves to the right rings", () => {
    const img = image(200, 200, (x) => (x < 100 ? [200, 20, 25, 255] : [250, 250, 250, 255]));
    const p = imageToPattern(img, base, layout, { ...settings, knockout: false });
    expect(getRing(p, 10, 2)).toBe(RED);
    expect(getRing(p, 10, 17)).toBe(WHITE);
  });

  it("works with class instances whose fields are getters (like ImageData)", () => {
    class Img { #d: Pixels; constructor(d: Pixels) { this.#d = d; } get width() { return this.#d.width; } get height() { return this.#d.height; } get data() { return this.#d.data; } }
    const img = new Img(image(100, 100, (x, y) => (x > 40 && x < 60 && y > 40 && y < 60 ? [200, 20, 25, 255] : [250, 250, 250, 255])));
    expect(getRing(imageToPattern(img, base, layout, settings), 10, 10)).toBe(RED);
  });

  it("a pinned image stays put when the sheet is resized", () => {
    const img = image(100, 100, (x, y) => (x > 40 && x < 60 && y > 40 && y < 60 ? [200, 20, 25, 255] : [250, 250, 250, 255]));
    const place = fitPlacement(img, base, layout, settings, "contain");
    const pinned = { ...settings, place };
    const small = imageToPattern(img, base, layout, pinned);
    const big = imageToPattern(img, resized(base, 35, 30), layout, pinned);
    for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) expect(getRing(big, r, c)).toBe(getRing(small, r, c));
  });

  it("flattens transparency onto white instead of black", () => {
    const img = image(50, 50, () => [0, 0, 0, 0]);
    const p = imageToPattern(img, base, layout, { ...settings, knockout: false });
    expect(getRing(p, 5, 5)).toBe(WHITE);
  });

  it("keeps a thin dark line continuous with mode sampling + detail", () => {
    // 1 px line in a 400 px image: ~5% of each ring cell
    const img = image(400, 400, (_x, y) => (y >= 200 && y < 203 ? [10, 10, 10, 255] : [250, 250, 250, 255]));
    const p = imageToPattern(img, base, layout, { ...settings, detail: 30 });
    let rowWithLine = -1;
    for (let r = 0; r < p.rows; r++) if (getRing(p, r, 10) === BLACK) rowWithLine = r;
    expect(rowWithLine).toBeGreaterThan(0);
    const len = rowLength(p, rowWithLine);
    for (let c = 1; c < len - 1; c++) expect(getRing(p, rowWithLine, c)).toBe(BLACK);
  });

  it("knocks the image's background out to base metal", () => {
    const img = image(100, 100, (x, y) => (x > 40 && x < 60 && y > 40 && y < 60 ? [200, 20, 25, 255] : [250, 250, 250, 255]));
    const p = imageToPattern(img, base, layout, settings);
    expect(getRing(p, 1, 1)).toBe(SILVER);
    expect(getRing(p, 10, 10)).toBe(RED);
  });

  it("removes thin lines but keeps fill shapes", () => {
    // big red square plus a 2 px red hairline across the image
    const img = image(400, 400, (x, y) => ((x > 100 && x < 300 && y > 100 && y < 300) || (y >= 50 && y < 52) ? [200, 20, 25, 255] : [250, 250, 250, 255]));
    const p = imageToPattern(img, base, layout, { ...settings, detail: 30, thinLines: 1 });
    expect(getRing(p, 10, 10)).toBe(RED);
    for (let c = 0; c < 20; c++) expect([getRing(p, 2, c), getRing(p, 3, c)]).not.toContain(RED);
  });

  it("regrows outlines between shapes that only a thin line separates", () => {
    // two red blocks split by a 4 px black line (well under a ring), like touching letters
    const img = image(200, 200, (x, y) => (y < 40 || y >= 160 || x < 40 || x >= 160 ? [250, 250, 250, 255] : x >= 98 && x < 102 ? [10, 10, 10, 255] : [200, 20, 25, 255]));
    const p = imageToPattern(img, base, layout, { ...settings, thinLines: 1, outlines: [BLACK] });
    const middle = [7, 8, 9, 10, 11, 12].map((c) => getRing(p, 10, c));
    expect(middle).toContain(BLACK);
    expect(getRing(p, 10, 6)).toBe(RED);
  });

  it("grows an outline one ring per layer", () => {
    const img = image(200, 200, (x, y) => (Math.hypot(x - 100, y - 100) < 30 ? [200, 20, 25, 255] : [201, 204, 209, 255]));
    const p1 = imageToPattern(img, base, layout, { ...settings, outlines: [BLACK] });
    const p2 = imageToPattern(img, base, layout, { ...settings, outlines: [BLACK, BLACK] });
    const count = (p: typeof p1, c: number) => p.rings.filter((v) => v === c).length;
    expect(count(p1, RED)).toBe(count(p2, RED));
    expect(count(p2, BLACK)).toBeGreaterThan(count(p1, BLACK));
    expect(count(p1, BLACK)).toBeGreaterThan(0);
  });

  it("maps a 20x20 pixel image 1:1 onto a 20x20 ring grid with zero drift", () => {
    const img = image(20, 20, (x, y) => {
      if (x === y) return [200, 20, 25, 255]; // red diagonal
      if ((x + y) % 2 === 0) return [15, 15, 18, 255]; // black checker
      return [250, 250, 250, 255]; // white checker
    });
    const p = imageToPattern(img, base, layout, {
      ...settings,
      mapping: "grid",
      knockout: false,
      removeLone: false,
    });
    for (let r = 0; r < 20; r++) {
      for (let c = 0; c < 20; c++) {
        const expected = r === c ? RED : (r + c) % 2 === 0 ? BLACK : WHITE;
        expect(getRing(p, r, c)).toBe(expected);
      }
    }
  });

  it("detects upscaled 20x20 pixel art (200x200) and maps every square 1:1", () => {
    const img = image(200, 200, (x, y) => {
      const gx = Math.floor(x / 10), gy = Math.floor(y / 10);
      if (gx === 10 || gy === 10) return [200, 20, 25, 255];
      return (gx + gy) % 2 === 0 ? [15, 15, 18, 255] : [250, 250, 250, 255];
    });
    const info = detectPixelArt(img);
    expect(info.isPixelArt).toBe(true);
    expect(info.suggestedCols).toBe(20);
    expect(info.suggestedRows).toBe(20);
    expect(info.blockSize).toBe(10);

    const p = imageToPattern(img, base, layout, {
      ...settings,
      mapping: "grid",
      knockout: false,
      removeLone: false,
    });
    for (let r = 0; r < 20; r++) {
      for (let c = 0; c < 20; c++) {
        const expected = c === 10 || r === 10 ? RED : (r + c) % 2 === 0 ? BLACK : WHITE;
        expect(getRing(p, r, c)).toBe(expected);
      }
    }
  });

  it("edge knockout removes outer white background while preserving interior white", () => {
    // White outer background, black ring frame, white interior square
    const img = image(20, 20, (x, y) => {
      if (x < 3 || x > 16 || y < 3 || y > 16) return [250, 250, 250, 255];
      if (x < 6 || x > 13 || y < 6 || y > 13) return [15, 15, 18, 255];
      return [250, 250, 250, 255];
    });
    const p = imageToPattern(img, base, layout, {
      ...settings,
      mapping: "grid",
      knockout: true,
      knockoutMode: "edge",
      removeLone: false,
    });
    expect(getRing(p, 0, 0)).toBe(SILVER); // outer white knocked out to base metal
    expect(getRing(p, 4, 10)).toBe(BLACK); // black border preserved
    expect(getRing(p, 10, 10)).toBe(WHITE); // interior white preserved!
  });

  it("maps transparent pixels to EMPTY gaps when transparent='empty'", () => {
    const img = image(20, 20, (x, y) => (x >= 5 && x < 15 && y >= 5 && y < 15 ? [200, 20, 25, 255] : [0, 0, 0, 0]));
    const p = imageToPattern(img, base, layout, {
      ...settings,
      mapping: "grid",
      knockout: false,
      transparent: "empty",
      removeLone: false,
    });
    expect(getRing(p, 0, 0)).toBe(EMPTY);
    expect(getRing(p, 10, 10)).toBe(RED);
  });

  it("extractPaletteFromPixels snaps to real jump-ring colors and respects N-color limit", () => {
    const img = image(20, 20, (x) =>
      x < 8 ? [24, 22, 28, 255] : x < 14 ? [190, 28, 36, 255] : x < 17 ? [175, 22, 30, 255] : [235, 195, 28, 255],
    );
    const stocked = stockedRingColors('16 SWG 1/4"');
    const pal = extractPaletteFromPixels(img, 3, undefined, stocked);
    expect(pal.length).toBeLessThanOrEqual(3);
    for (const c of pal) expect(stocked).toContainEqual(c);
  });

  it("snaps only to colors sold in the ring size and metal", () => {
    const size = '16 SWG 1/4"';
    const img = image(20, 20, (x) => (x < 12 ? [0xe8, 0xe4, 0xd8, 255] : [190, 28, 36, 255]));
    for (const metal of ["anodized-aluminum", "copper"] as const) {
      const pal = extractPaletteFromPixels(img, 4, undefined, stockedRingColors(size, metal));
      expect(pal.length).toBeGreaterThan(0);
      for (const c of pal) {
        expect(c.metal).toBe(metal);
        expect(offersForColor(c, size).some((o) => o.metal === metal), c.name).toBe(true);
      }
    }
  });

  it("a fully transparent image still snaps to a stocked color", () => {
    const stocked = stockedRingColors('16 SWG 1/4"', "copper");
    const [c] = extractPaletteFromPixels(image(4, 4, () => [0, 0, 0, 0]), 4, undefined, stocked);
    expect(stocked).toContainEqual(c);
  });

  it("returns no colors when nothing is stocked in the size and metal", () => {
    const stocked = stockedRingColors('14 SWG 9/32"', "anodized-aluminum");
    expect(stocked).toEqual([]);
    expect(extractPaletteFromPixels(image(4, 4, () => [190, 28, 36, 255]), 4, undefined, stocked)).toEqual([]);
  });

  it("without snapping, keeps the image's own colors", () => {
    expect(extractPaletteFromPixels(image(4, 4, () => [0xe8, 0xe4, 0xd8, 255]), 4)).toEqual([{ name: "white", hex: "#e8e4d8" }]);
  });

  it("every ring size in RING_SIZES has workable E4-1 layouts", () => {
    for (const s of RING_SIZES) {
      const ar = s.idMm / s.wireMm;
      expect(ar, ringSizeId(s)).toBeGreaterThanOrEqual(3.15);
      expect(ar, ringSizeId(s)).toBeLessThanOrEqual(6.8);
    }
    // Spot-check the tightest entry in RING_SIZES with the full geometric solver
    const tightest = [...RING_SIZES].sort((a, b) => a.idMm / a.wireMm - b.idMm / b.wireMm)[0];
    expect(validE41Layouts(tightest.idMm, tightest.wireMm).length).toBeGreaterThan(0);
  });

  it("brushDisk and fillSheet work cleanly on E4-1 grid", () => {
    expect(brushDisk(base, { row: 10, col: 10 }, 1)).toHaveLength(1);
    expect(brushDisk(base, { row: 10, col: 10 }, 2)).toHaveLength(7);
    expect(brushDisk(base, { row: 10, col: 10 }, 3)).toHaveLength(19);
    const filled = fillSheet(base, RED);
    expect(filled.rings.every((c) => c === RED)).toBe(true);
  });

  // k×k blocks of a fixed pseudo-random n×n sprite, optionally with a plain margin and noise
  const sprite = (n: number, k: number, margin = 0, noise = 0) =>
    image(Math.round(n * k) + margin * 2, Math.round(n * k) + margin * 2, (x, y) => {
      const c = Math.floor((x - margin) / k), r = Math.floor((y - margin) / k);
      const inside = x >= margin && y >= margin && c < n && r < n;
      const edge = c === 0 || r === 0 || c === n - 1 || r === n - 1;
      const v = !inside ? 250 : edge || (c * 7 + r * 13 + c * r) % 3 === 0 ? 30 : 200;
      const d = ((x * 31 + y * 17) % 3) * noise;
      return [v - d, v - d, v - d, 255];
    });

  it("detects pixel art at whole, fractional, small and noisy scales", () => {
    for (const [n, k, noise] of [[20, 10, 0], [16, 8, 0], [64, 18.75, 0], [24, 41.7, 5]] as const) {
      const info = detectPixelArt(sprite(n, k, 0, noise));
      expect([info.isPixelArt, info.suggestedCols, info.suggestedRows], `${n} @ ${k}`).toEqual([true, n, n]);
    }
  });

  it("finds the pixel grid inside a margin once the crop is trimmed", () => {
    const img = sprite(20, 15, 37);
    const crop = contentCrop({ ...img, crop: { x0: 0, y0: 0, w: img.width, h: img.height }, adjust: settings.adjust });
    const info = detectPixelArt(img, cropBox(img, { ...settings, crop }));
    expect([info.isPixelArt, info.suggestedCols]).toEqual([true, 20]);
  });

  it("does not call a smooth round shape pixel art", () => {
    const img = image(400, 400, (x, y) => (Math.hypot(x - 200, y - 200) < 150 ? [200, 30, 30, 255] : [255, 255, 255, 255]));
    expect(detectPixelArt(img).isPixelArt).toBe(false);
  });

  it("recommends whole rings per pixel for pixel art", () => {
    const img = sprite(20, 10);
    const recs = recommendGridSizes(img, { x0: 0, y0: 0, w: 200, h: 200 }, layout, 40, 30, detectPixelArt(img));
    expect(recs.some((r) => r.id === "current" && r.cols === 40 && r.rows === 30)).toBe(true);
    expect(recs.some((r) => r.cols === 20 && r.rows === 20)).toBe(true);
    const best = recs.filter((r) => r.recommended);
    expect(best).toHaveLength(1);
    expect(best[0].cols % 20).toBe(0);
    expect(best[0].rows % 20).toBe(0);
  });

  it("recommends bigger sheets for busier pictures", () => {
    const best = (img: Pixels) => recommendGridSizes(img, { x0: 0, y0: 0, w: 400, h: 400 }, layout, 20, 20).find((r) => r.recommended)!.rows;
    const dots = (n: number) => image(400, 400, (x, y) => {
      const p = 400 / n;
      return Math.hypot((x % p) - p / 2, (y % p) - p / 2) < p * 0.35 ? [20, 20, 20, 255] : [250, 250, 250, 255];
    });
    const sizes = [1, 2, 4].map((n) => best(dots(n)));
    expect(sizes[0]).toBeLessThan(sizes[1]);
    expect(sizes[1]).toBeLessThan(sizes[2]);
  });

  it("removes only the outer background, to base rings or to gaps", () => {
    // white page, red ring shape with a white center
    const img = image(60, 60, (x, y) => {
      const d = Math.max(Math.abs(x - 30), Math.abs(y - 30));
      return d < 20 && d > 8 ? [184, 24, 30, 255] : [255, 255, 255, 255];
    });
    const sheet = newPattern({ cols: 20, rows: 20, ringSize: '16 SWG 1/4"', palette: [{ name: "silver", hex: "#c9ccd1" }, { name: "white", hex: "#ffffff" }, { name: "red", hex: "#b8181e" }] });
    const grid = { ...settings, mapping: "grid" as const, fit: "stretch" as const, knockout: true, removeLone: false };
    const silver = imageToPattern(img, sheet, layout, grid);
    expect([getRing(silver, 0, 0), getRing(silver, 10, 10), getRing(silver, 10, 5)]).toEqual([0, 1, 2]);
    const gaps = imageToPattern(img, sheet, layout, { ...grid, transparent: "empty", knockoutEmpty: true });
    expect([getRing(gaps, 0, 0), getRing(gaps, 10, 10), getRing(gaps, 10, 5)]).toEqual([EMPTY, 1, 2]);
  });

  it("picks colors from the adjusted picture, without the removed background", () => {
    const img = image(60, 60, (x, y) => (x > 15 && x < 45 && y > 15 && y < 45 ? [120, 120, 120, 255] : [255, 255, 255, 255]));
    const box = { x0: 0, y0: 0, w: 60, h: 60 };
    const plain = extractPaletteFromPixels(preparePixels(img, box, settings.adjust, true), 4);
    expect(plain.map((c) => c.hex)).toEqual(["#787878"]);
    const bright = extractPaletteFromPixels(preparePixels(img, box, { ...settings.adjust, brightness: 60 }, true), 4);
    expect(parseInt(bright[0].hex.slice(1, 3), 16)).toBeGreaterThan(0x78);
  });

  it("pickLayout2D separates horizontal stretch from vertical drape monotonically", () => {
    const all = validE41Layouts(6.35, 1.63);
    const narrow = pickLayout2D(all, 0, 0.5);
    const wide = pickLayout2D(all, 1, 0.5);
    expect(wide.sx).toBeGreaterThan(narrow.sx);
    const compact = pickLayout2D(all, 0.5, 0);
    const hanging = pickLayout2D(all, 0.5, 1);
    expect(hanging.sy).toBeGreaterThan(compact.sy);
  });
});

describe("imageToPattern colors rings by their visible front", () => {
  // rings lean: the front of an even-row ring sits left of its center, an odd-row ring's front sits right,
  // so even ring c and odd ring c − 1 line up into one visible column at x = c·sx + sx/4
  const ring = '16 SWG 1/4"';
  const size = RING_SIZES.find((r) => ringSizeId(r) === ring)!;
  const l = solveE41(size.idMm, size.wireMm, 0.5);
  const base = newPattern({ cols: 16, rows: 12, ringSize: ring });
  const W = ((base.cols - 1) * l.sx + l.sx / 2 + l.sx), H = base.rows * l.sy, k = 10; // px per mm
  const settings = { ...DEFAULT_IMAGE_SETTINGS, fit: "stretch" as const, allowed: [SILVER, BLACK], background: SILVER, knockout: false, removeLone: false };
  const picture = (black: (x: number, y: number) => boolean) =>
    image(Math.round(W * k), Math.round(H * k), (x, y) => (black(x / k, y / k) ? [10, 10, 10, 255] : [205, 208, 212, 255]));

  it("a thin vertical line becomes two straight full columns wherever it falls, never split by every-other background rings", () => {
    // x of a ring's visible front: centers sit at col·sx + sx/2 (+ sx/2 on odd rows), fronts a quarter step toward their lean
    const frontX = (r: number, col: number) => col * l.sx + (r % 2) * (l.sx / 2) + l.sx / 2 + (r % 2 ? 0.25 : -0.25) * l.sx;
    for (const width of [0.6, 1]) for (let shift = 0; shift < 1; shift += 0.125) {
      const lineX = (6.3 + shift) * l.sx;
      const p = imageToPattern(picture((x) => Math.abs(x - lineX) < (width / 2) * l.sx), base, l, { ...settings, detail: 1 });
      const columns = new Set<string>();
      for (let r = 1; r < base.rows - 1; r++) {
        const xs = [];
        for (let col = 0; col < rowLength(p, r); col++) if (getRing(p, r, col) === BLACK) xs.push(frontX(r, col).toFixed(2));
        columns.add(xs.join(","));
      }
      // the same visible columns in every row: no column that is black only every other ring
      expect([...columns]).toHaveLength(1);
      // and two columns wide: one visible column barely shows in the weave
      const [line] = columns;
      expect(line.split(",")).toHaveLength(2);
    }
  });

  it("a ring on a color edge takes the color its front shows, not the color under its center", () => {
    // edge exactly through every even-row ring center, black on the left: the fronts (left halves) are black
    const c = 7, edge = c * l.sx + l.sx / 2;
    const p = imageToPattern(picture((x) => x < edge), base, l, settings);
    for (let r = 0; r < base.rows; r += 2) expect(getRing(p, r, c)).toBe(BLACK);
    // and the mirror image: black on the right, so the same rings show their silver fronts
    const q = imageToPattern(picture((x) => x >= edge), base, l, settings);
    for (let r = 0; r < base.rows; r += 2) expect(getRing(q, r, c)).toBe(SILVER);
  });

  it("keeps a one-row background stripe drawn across a shape", () => {
    const p = imageToPattern(picture((x, y) => x > 3 * l.sx && x < 12 * l.sx && Math.abs(y - 6.5 * l.sy) > 0.5 * l.sy), base, l, { ...settings, detail: 1 });
    for (let col = 5; col < 10; col++) {
      expect(getRing(p, 6, col)).toBe(SILVER);
      expect(getRing(p, 5, col)).toBe(BLACK);
      expect(getRing(p, 7, col)).toBe(BLACK);
    }
  });

  it("leaves horizontal lines and solid shapes as sampled", () => {
    const bar = picture((_, y) => Math.abs(y - 6.5 * l.sy) < 0.5 * l.sy);
    const p = imageToPattern(bar, base, l, settings);
    const blackRows = new Set<number>();
    for (let r = 0; r < base.rows; r++) for (let col = 0; col < rowLength(p, r); col++) if (getRing(p, r, col) === BLACK) blackRows.add(r);
    expect([...blackRows]).toEqual([6]);
    for (let col = 0; col < rowLength(p, 6); col++) expect(getRing(p, 6, col)).toBe(BLACK);
    // a wide block: every ring inside it black, none outside more than a column past its edge
    const block = imageToPattern(picture((x) => x > 4 * l.sx && x < 9 * l.sx), base, l, settings);
    for (let r = 0; r < base.rows; r++) for (let col = 0; col < rowLength(block, r); col++) {
      const front = col * l.sx + (r % 2) * (l.sx / 2) + l.sx / 2 + (r % 2 ? 0.2 : -0.2) * l.sx;
      if (front > 4.6 * l.sx && front < 8.4 * l.sx) expect(getRing(block, r, col)).toBe(BLACK);
      if (front < 3.4 * l.sx || front > 9.6 * l.sx) expect(getRing(block, r, col)).toBe(SILVER);
    }
  });
});
