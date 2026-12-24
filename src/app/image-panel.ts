// Image Studio: visual drag-to-crop + live ring-grid pixelation modal, smart detail size recommendations,
// main-color extraction, and iPad-friendly tracing overlay move/resize controls.
import { forEachJoin, isJapanese, joinEndsPresent, joinTarget, perJoin, sheetRingSizes, smallColor } from "../core/japanese.ts";
import { trackEvent } from "./analytics.ts";
import { sizeRangeText } from "../core/counts.ts";
import { lengthUnits } from "./units.ts";
import {
  cropBox,
  DEFAULT_IMAGE_SETTINGS,
  detectPixelArt,
  extractPaletteFromPixels,
  fitPlacement,
  gridForImage,
  imagePlacement,
  imageToPattern,
  preparePixels,
  recommendGridSizes,
  type ImageSettings,
  type PixelArtInfo,
  type Pixels,
} from "../core/image-to-pattern.ts";
import { stockedRingColors } from "../core/catalog.ts";
import { contentCrop } from "../core/image-labels.ts";
import { getMetal } from "../core/metals.ts";
import { colorKey, EMPTY, maxSheet, mergeDuplicateColors, newPattern, remapColors, resized, rowLength, usedColors, type PaletteColor, type Pattern } from "../core/pattern.ts";
import { el } from "./dom.ts";
import { openRingColorPicker } from "./ring-color-picker.ts";
import { imageHooks } from "./files.ts";
import { ImageSessions, sessionKey } from "./image-sessions.ts";
import type { Preview } from "./preview.ts";
import { current, layout, notifyImageChange, onAdopt, onRefresh, setPattern, setStatus, STARTER_PALETTE, state, type DraftName } from "./state.ts";

const MAX_SIDE = 1200;
let settings: ImageSettings = structuredClone(DEFAULT_IMAGE_SETTINGS);
let source: { dataUrl: string; img: HTMLImageElement; pixels: Pixels; hasAlpha: boolean; pixelArt: PixelArtInfo } | null = null;
let converted = false;
const overlay = { show: false, opacity: 0.45 };
let section: HTMLElement | null = null;
let preview: Preview | null = null;
let onActivateMoveTool: (() => void) | null = null;
let onOpenImageTab: (() => void) | null = null;

// Import Studio modal state
const imp = {
  crop: { left: 0, top: 0, right: 0, bottom: 0 },
  adjust: { brightness: 0, contrast: 0, saturation: 0 },
  cols: 20,
  rows: 20,
  colorMode: "extract" as "extract" | "palette",
  colorCount: 4,
  snapToReal: true,
  background: "keep" as "keep" | "silver" | "gaps",
  recId: "", // chosen suggested size; empty once the user types their own
  style: "crisp" as "crisp" | "smooth" | "dither",
  extractedPalette: [] as PaletteColor[],
  /** Ring colors chosen in place of the picture's own, keyed by the picture color's colorKey. The picture is still
   *  matched against its own colors, so swapping black for red keeps the same shapes, now in red rings. */
  swaps: new Map<string, PaletteColor>(),
  stageBox: { x: 0, y: 0, w: 1, h: 1 }, // drawn image rect inside #imp-crop-stage
};
let modalInitialized = false;

export function registerImagePanelHooks(opts: {
  onActivateMoveTool: () => void;
  onOpenImageTab: () => void;
}): void {
  onActivateMoveTool = opts.onActivateMoveTool;
  onOpenImageTab = opts.onOpenImageTab;
}

function detectAlpha(px: Pixels): boolean {
  const step = Math.max(1, Math.floor((px.width * px.height) / 4000));
  for (let i = 3; i < px.data.length; i += 4 * step) {
    if (px.data[i] < 245) return true;
  }
  return false;
}

async function decodeImage(dataUrl: string) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  // look for a pixel grid at full size: shrinking first would blur it away
  const full = el("canvas", { width: img.width, height: img.height });
  const fg = full.getContext("2d")!;
  fg.drawImage(img, 0, 0);
  let pixelArt = detectPixelArt(fg.getImageData(0, 0, img.width, img.height));
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const c = el("canvas", { width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k)) });
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = k >= 1;
  g.drawImage(img, 0, 0, c.width, c.height);
  if (k < 1) dataUrl = c.toDataURL("image/png");
  const pixels = g.getImageData(0, 0, c.width, c.height);
  const hasAlpha = detectAlpha(pixels);
  let crop = { left: 0, top: 0, right: 0, bottom: 0 };
  if (!pixelArt.isPixelArt) {
    // the grid may only line up once a plain margin is trimmed off
    const trimmed = contentCrop({ ...fullFrame(pixels), adjust: DEFAULT_IMAGE_SETTINGS.adjust });
    const found = detectPixelArt(pixels, cropBox(pixels, { ...DEFAULT_IMAGE_SETTINGS, crop: trimmed }));
    if (found.isPixelArt) {
      pixelArt = found;
      crop = trimmed;
    }
  }
  return { source: { dataUrl, img, pixels, hasAlpha, pixelArt }, crop };
}

export async function loadImage(dataUrl: string): Promise<void> {
  placeDecoded(await decodeImage(dataUrl));
  notifyImageChange();
}

function placeDecoded({ source: decoded, crop }: Awaited<ReturnType<typeof decodeImage>>, keepSettings = false): void {
  source = decoded;
  if (!keepSettings) {
    settings = {
      ...structuredClone(DEFAULT_IMAGE_SETTINGS),
      crop,
      mapping: "grid",
      fit: "stretch",
      place: null,
      knockout: false,
      knockoutMode: "edge",
      transparent: decoded.hasAlpha ? "empty" : "white",
      sampling: "mode",
      detail: 1,
      removeLone: false,
    };
  }
  converted = false;
  overlay.show = !keepSettings ? false : overlay.show;
  render();
  updateOverlay();
}

function fullFrame(px: Pixels) {
  return { width: px.width, height: px.height, data: px.data, crop: { x0: 0, y0: 0, w: px.width, h: px.height } };
}

export async function loadImageFile(file: File): Promise<void> {
  const reader = new FileReader();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.readAsDataURL(file);
  });
  try {
    await loadImage(dataUrl);
  } catch {
    setStatus(`Couldn't open ${file.name}. Try a PNG, JPG or WebP picture.`, true);
    return;
  }
  openImportStudio();
}

// ---------- Visual Crop & Pixelate Import Studio Modal ----------

function initImportStudioModal(): void {
  if (modalInitialized) return;
  modalInitialized = true;

  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const stage = $("imp-crop-stage");
  const cropRectEl = $("imp-crop-rect");

  // Interactive crop box dragging & 4 corner handles (Mouse + iPad Touch!)
  type DragKind = "move" | "nw" | "ne" | "sw" | "se";
  let cropDrag: {
    kind: DragKind;
    startX: number;
    startY: number;
    startCrop: { left: number; top: number; right: number; bottom: number };
  } | null = null;

  const beginCropDrag = (kind: DragKind, e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch {}
    cropDrag = { kind, startX: e.clientX, startY: e.clientY, startCrop: { ...imp.crop } };
  };

  cropRectEl.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest(".c-handle")) return;
    beginCropDrag("move", e);
  });
  cropRectEl.querySelectorAll<HTMLElement>(".c-handle").forEach((h) => {
    const kind = h.dataset.chandle as DragKind;
    h.addEventListener("pointerdown", (e) => beginCropDrag(kind, e));
  });

  const onMoveCrop = (e: PointerEvent) => {
    if (!cropDrag) return;
    e.preventDefault();
    const { w, h } = imp.stageBox;
    const dx = (e.clientX - cropDrag.startX) / Math.max(1, w);
    const dy = (e.clientY - cropDrag.startY) / Math.max(1, h);
    const sc = cropDrag.startCrop;
    const minSpan = 0.08;
    if (cropDrag.kind === "move") {
      const cw = 1 - sc.left - sc.right;
      const ch = 1 - sc.top - sc.bottom;
      const left = Math.min(1 - cw, Math.max(0, sc.left + dx));
      const top = Math.min(1 - ch, Math.max(0, sc.top + dy));
      imp.crop = { left, top, right: 1 - cw - left, bottom: 1 - ch - top };
    } else {
      let { left, top, right, bottom } = sc;
      if (cropDrag.kind.includes("w")) left = Math.min(1 - right - minSpan, Math.max(0, sc.left + dx));
      if (cropDrag.kind.includes("e")) right = Math.min(1 - left - minSpan, Math.max(0, sc.right - dx));
      if (cropDrag.kind.includes("n")) top = Math.min(1 - bottom - minSpan, Math.max(0, sc.top + dy));
      if (cropDrag.kind.includes("s")) bottom = Math.min(1 - top - minSpan, Math.max(0, sc.bottom - dy));
      imp.crop = { left, top, right, bottom };
    }
    syncCropOverlayBox();
    scheduleImportPreview(true);
  };

  const cropChanged = () => {
    syncCropOverlayBox();
    recomputeExtractedPalette();
    refreshImportRecommendations();
    updateImportPixelPreview();
  };
  const endCrop = () => {
    if (!cropDrag) return;
    cropDrag = null;
    cropChanged();
  };

  stage.addEventListener("pointermove", onMoveCrop);
  stage.addEventListener("pointerup", endCrop);
  stage.addEventListener("pointercancel", endCrop);

  // Auto-trim & Reset crop
  $("imp-auto-trim").onclick = () => {
    if (!source) return;
    imp.crop = contentCrop({ ...fullFrame(source.pixels), adjust: imp.adjust });
    cropChanged();
  };
  $("imp-reset-crop").onclick = () => {
    imp.crop = { left: 0, top: 0, right: 0, bottom: 0 };
    cropChanged();
  };

  // Tone sliders
  const bindRange = (id: string, valId: string, key: "brightness" | "contrast" | "saturation") => {
    const inp = $<HTMLInputElement>(id);
    inp.oninput = () => {
      imp.adjust[key] = Number(inp.value);
      $(valId).textContent = `${imp.adjust[key] > 0 ? "+" : ""}${imp.adjust[key]}`;
      drawImportCropCanvas();
      scheduleImportPreview(true);
    };
  };
  bindRange("imp-br", "imp-br-val", "brightness");
  bindRange("imp-ct", "imp-ct-val", "contrast");
  bindRange("imp-sat", "imp-sat-val", "saturation");

  // Dimensions inputs
  const onDimsInput = () => {
    const max = maxSheet(current());
    imp.cols = Math.max(4, Math.min(max, Math.round(Number($<HTMLInputElement>("imp-cols").value) || 20)));
    imp.rows = Math.max(4, Math.min(max, Math.round(Number($<HTMLInputElement>("imp-rows").value) || 20)));
    imp.recId = "";
    syncRecActive();
    scheduleImportPreview(false);
  };
  $<HTMLInputElement>("imp-cols").oninput = onDimsInput;
  $<HTMLInputElement>("imp-rows").oninput = onDimsInput;
  // show the size really used once typing is finished
  $<HTMLInputElement>("imp-cols").onchange = () => { $<HTMLInputElement>("imp-cols").value = String(imp.cols); };
  $<HTMLInputElement>("imp-rows").onchange = () => { $<HTMLInputElement>("imp-rows").value = String(imp.rows); };

  // Color source toggle
  document.querySelectorAll<HTMLButtonElement>("#imp-color-mode [data-imp-colors]").forEach((btn) => {
    btn.onclick = () => {
      imp.colorMode = btn.dataset.impColors as "extract" | "palette";
      syncImportColorControls();
      updateImportPixelPreview();
    };
  });

  const setColorCount = (n: number) => {
    imp.colorCount = Math.max(2, Math.min(10, Math.round(n)));
    $<HTMLInputElement>("imp-color-count").value = String(imp.colorCount);
    $("imp-color-count-val").textContent = `${imp.colorCount} colors`;
    document.querySelectorAll<HTMLButtonElement>("#imp-color-count-btns [data-nc]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.nc) === imp.colorCount);
    });
    recomputeExtractedPalette();
    updateImportPixelPreview();
  };

  $<HTMLInputElement>("imp-color-count").oninput = (e) => setColorCount(Number((e.target as HTMLInputElement).value));
  document.querySelectorAll<HTMLButtonElement>("#imp-color-count-btns [data-nc]").forEach((b) => {
    b.onclick = () => setColorCount(Number(b.dataset.nc));
  });

  $<HTMLInputElement>("imp-snap-real").onchange = (e) => {
    imp.snapToReal = (e.target as HTMLInputElement).checked;
    recomputeExtractedPalette();
    updateImportPixelPreview();
  };

  $<HTMLSelectElement>("imp-knockout").onchange = (e) => {
    imp.background = (e.target as HTMLSelectElement).value as typeof imp.background;
    syncImportHints();
    recomputeExtractedPalette();
    updateImportPixelPreview();
  };

  $<HTMLSelectElement>("imp-style").onchange = (e) => {
    imp.style = (e.target as HTMLSelectElement).value as "crisp" | "smooth" | "dither";
    syncImportHints();
    updateImportPixelPreview();
  };

  // Apply to Rings!
  $("imp-apply").onclick = async () => {
    if (!source || !layout()) return;
    const dlg = $<HTMLDialogElement>("modal-image-import");
    const cur = current();
    const basePalette = sheetPalette();
    if (!basePalette.length) return;
    const targetPattern = newPattern({
      cols: imp.cols,
      rows: imp.rows,
      rowMode: cur.rowMode,
      ringSize: cur.ringSizes[0],
      palette: basePalette,
      background: 0,
      relax: cur.relax,
      weave: cur.weave,
      smallRingSize: cur.ringSizes[1],
    });
    targetPattern.stretchX = cur.stretchX;
    targetPattern.stretchY = cur.stretchY;
    targetPattern.defaultMetal = cur.defaultMetal;

    settings = buildImportSettings();
    const result = withSwaps(withoutUnusedColors(imageToPattern(source.pixels, targetPattern, layout()!, settings)));
    converted = true;
    overlay.show = true;
    await setPattern(result);
    trackEvent("image/import", "Imported a picture");
    dlg.close();
    render();
    updateOverlay();
    onOpenImageTab?.();
    setStatus(`Applied to ${imp.cols} × ${imp.rows} rings. Your picture is on top for tracing: press O to hide it.`, false, true);
  };

  // Tracing overlay only
  $("imp-trace-only").onclick = () => {
    if (!source) return;
    const dlg = $<HTMLDialogElement>("modal-image-import");
    settings = {
      ...buildImportSettings(),
      mapping: "physical",
      fit: "contain",
      place: null,
    };
    overlay.show = true;
    dlg.close();
    render();
    updateOverlay();
    notifyImageChange();
    onOpenImageTab?.();
    setStatus("Placed image as tracing overlay — use Image tool to move or resize");
  };
}

function buildImportSettings(): ImageSettings {
  return {
    ...structuredClone(DEFAULT_IMAGE_SETTINGS),
    // pixel art maps one pixel to one ring exactly; drawings and photos follow the real weave, so each ring
    // takes the color its visible front lands on and thin lines come out as full columns
    mapping: source?.pixelArt.isPixelArt ? "grid" : "physical",
    fit: "stretch",
    place: null,
    crop: { ...imp.crop },
    adjust: { ...imp.adjust },
    colorMode: "palette",
    allowed: [],
    background: 0,
    knockout: imp.background !== "keep",
    knockoutMode: "edge",
    knockoutEmpty: imp.background === "gaps",
    transparent: imp.background === "gaps" ? "empty" : imp.background === "silver" ? "background" : "white",
    sampling: imp.style === "crisp" ? "mode" : "average",
    detail: 1,
    dither: imp.style === "dither" ? "diffusion" : "none",
    removeLone: false,
    minRegion: 0,
    thinLines: 0,
    outlines: [],
    outlineInto: -1,
  };
}

function recomputeExtractedPalette(): void {
  if (!source) return;
  const box = cropBox(source.pixels, { ...DEFAULT_IMAGE_SETTINGS, crop: imp.crop });
  const cur = current();
  // Japanese sheets snap to colors sold in both ring sizes, so every ring can be bought in its color
  const ringColors = imp.snapToReal ? stockedRingColors(sheetRingSizes(cur), cur.defaultMetal) : undefined;
  const pixels = preparePixels(source.pixels, box, imp.adjust, imp.background !== "keep");
  imp.extractedPalette = extractPaletteFromPixels(pixels, imp.colorCount, box, ringColors);
  renderImportSwatches();
}

/** Colors the import will use. Empty when snapping is on and nothing is stocked in the ring size and metal. */
function importPalette(): PaletteColor[] {
  return imp.colorMode === "extract" ? imp.extractedPalette : current().palette;
}

/** Palette for the new sheet. A removed background needs silver rings first, as the base. */
function sheetPalette(): PaletteColor[] {
  const pal = importPalette();
  if (imp.background !== "silver" || !pal.length) return pal;
  const silver = pal.find((c) => c.hex === STARTER_PALETTE[0].hex) ?? STARTER_PALETTE[0];
  return [silver, ...pal.filter((c) => c !== silver)];
}

/** The picture's colors replaced by the ring colors chosen for them in the dialog. */
function withSwaps(p: Pattern): Pattern {
  if (!imp.swaps.size) return p;
  return mergeDuplicateColors({ ...p, palette: p.palette.map((c) => imp.swaps.get(colorKey(c)) ?? c) });
}

/** Drop colors the picture asked for but no ring ended up using. */
function withoutUnusedColors(p: Pattern): Pattern {
  if (imp.colorMode !== "extract") return p;
  const used = usedColors(p);
  const keep = p.palette.map((_, i) => i).filter((i) => used.has(i));
  if (!keep.length) return p;
  return { ...remapColors(p, (v) => (v === EMPTY ? EMPTY : keep.indexOf(v))), palette: keep.map((i) => p.palette[i]) };
}

const BACKGROUND_HINTS = {
  keep: "Every part of the picture becomes rings.",
  silver: "The plain area around your subject becomes silver base rings.",
  gaps: "No rings around your subject, so the piece is cut to its shape.",
};
const STYLE_HINTS = {
  crisp: "Each ring takes the main color under it. Best for logos, icons and pixel art.",
  smooth: "Each ring takes the average color under it. Best for soft drawings.",
  dither: "Mixes rings of two colors to fake the shades in between. Best for photos on big sheets.",
};
function syncImportHints(): void {
  document.getElementById("imp-knockout-hint")!.textContent = BACKGROUND_HINTS[imp.background];
  document.getElementById("imp-style-hint")!.textContent = STYLE_HINTS[imp.style];
}

function renderImportSwatches(): void {
  const box = document.getElementById("imp-swatches");
  if (!box) return;
  box.replaceChildren();
  const pal = sheetPalette();
  (document.getElementById("imp-apply") as HTMLButtonElement).disabled = !pal.length;
  if (!pal.length) {
    const cur = current();
    box.append(el("div", {
      className: "alert-warn",
      textContent: `No ${getMetal(cur.defaultMetal).label} colors are sold in ${sheetRingSizes(cur).join(" and ")}. Change the ring size or metal, or turn off snapping.`,
    }));
    return;
  }
  const cur = current();
  for (const c of pal) {
    const swapped = imp.swaps.get(colorKey(c));
    const shown = swapped ?? c;
    const dot = el("span", { className: "dot" });
    dot.style.background = shown.hex;
    const chip = el("button", {
      type: "button",
      className: "imp-swatch-chip" + (swapped ? " swapped" : ""),
      title: `Click to use a different ring color for the picture's ${c.name}`,
    }, dot, shown.name);
    if (swapped) chip.append(el("span", { className: "was", textContent: `was ${c.name}` }));
    chip.setAttribute("aria-label", `${shown.name}${swapped ? `, in place of ${c.name}` : ""}. Change ring color`);
    chip.onclick = () => openRingColorPicker({
      title: `Ring color for the picture's ${c.name}`,
      ringSize: sheetRingSizes(cur),
      metal: shown.metal ?? cur.defaultMetal ?? "anodized-aluminum",
      current: shown,
      reset: swapped ? { label: `Back to ${c.name}`, onReset: () => { imp.swaps.delete(colorKey(c)); renderImportSwatches(); scheduleImportPreview(false); } } : undefined,
      onPick: (ring) => {
        if (colorKey(ring) === colorKey(c)) imp.swaps.delete(colorKey(c));
        else imp.swaps.set(colorKey(c), ring);
        renderImportSwatches();
        scheduleImportPreview(false);
      },
    });
    box.append(chip);
  }
  if (pal.length) box.append(el("span", { className: "hint imp-swap-hint", textContent: "Click a color to swap it for another ring color." }));
}

function syncImportColorControls(): void {
  document.querySelectorAll<HTMLButtonElement>("#imp-color-mode [data-imp-colors]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.impColors === imp.colorMode);
  });
  const extractRow = document.getElementById("imp-extract-row");
  if (extractRow) extractRow.hidden = imp.colorMode !== "extract";
  renderImportSwatches();
}

function drawImportCropCanvas(): void {
  if (!source) return;
  const stage = document.getElementById("imp-crop-stage");
  const canvas = document.getElementById("imp-crop-canvas") as HTMLCanvasElement | null;
  if (!stage || !canvas) return;
  const { img } = source;
  const stageW = Math.max(200, stage.clientWidth || 360);
  const stageH = Math.max(150, stage.clientHeight || 270);
  const scale = Math.min(stageW / img.width, stageH / img.height);
  const drawW = Math.max(1, Math.round(img.width * scale));
  const drawH = Math.max(1, Math.round(img.height * scale));
  canvas.width = drawW;
  canvas.height = drawH;
  canvas.style.width = `${drawW}px`;
  canvas.style.height = `${drawH}px`;
  const g = canvas.getContext("2d")!;
  g.imageSmoothingEnabled = !source.pixelArt.isPixelArt;
  g.drawImage(img, 0, 0, drawW, drawH);
  // same tone math as the rings, so what you see here is what gets converted
  const shown = g.getImageData(0, 0, drawW, drawH);
  const toned = preparePixels(shown, { x0: 0, y0: 0, w: drawW, h: drawH }, imp.adjust, false);
  shown.data.set(toned.data);
  g.putImageData(shown, 0, 0);

  imp.stageBox = {
    x: (stageW - drawW) / 2,
    y: (stageH - drawH) / 2,
    w: drawW,
    h: drawH,
  };
  syncCropOverlayBox();
}

function syncCropOverlayBox(): void {
  const rect = document.getElementById("imp-crop-rect");
  if (!rect) return;
  const { x, y, w, h } = imp.stageBox;
  const left = x + imp.crop.left * w;
  const top = y + imp.crop.top * h;
  const width = Math.max(16, (1 - imp.crop.left - imp.crop.right) * w);
  const height = Math.max(16, (1 - imp.crop.top - imp.crop.bottom) * h);
  rect.style.left = `${left}px`;
  rect.style.top = `${top}px`;
  rect.style.width = `${width}px`;
  rect.style.height = `${height}px`;
}

function refreshImportRecommendations(): void {
  const box = document.getElementById("imp-rec-sizes");
  const l = layout();
  if (!box || !source || !l) return;
  const cur = current();
  const cBox = cropBox(source.pixels, { ...DEFAULT_IMAGE_SETTINGS, crop: imp.crop });
  const recs = recommendGridSizes(source.pixels, cBox, l, cur.cols, cur.rows, detectPixelArt(source.pixels, cBox));
  const chosen = recs.find((r) => r.id === imp.recId) ?? (imp.recId ? recs.find((r) => r.recommended) : undefined);
  if (chosen) setImportSize(chosen.cols, chosen.rows, chosen.id);
  box.replaceChildren();
  for (const r of recs) {
    const tmp = { cols: r.cols, rows: r.rows, rowMode: cur.rowMode, ringSizes: cur.ringSizes, weave: cur.weave } as Pattern;
    const inches = sizeRangeText(tmp, state.layouts!, lengthUnits()[0]);
    const title = el("strong", {}, `${r.cols} × ${r.rows} rings`);
    if (r.recommended) title.append(el("span", { className: "rec-badge", textContent: "Best" }));
    const btn = el(
      "button",
      {
        type: "button",
        className: "rec-size-btn" + (r.cols === imp.cols && r.rows === imp.rows ? " active" : ""),
      },
      title,
      el("span", { textContent: `${r.label} · ${inches}` }),
      el("span", { textContent: r.note }),
    );
    btn.dataset.recCols = String(r.cols);
    btn.dataset.recRows = String(r.rows);
    btn.onclick = () => {
      setImportSize(r.cols, r.rows, r.id);
      syncRecActive();
      updateImportPixelPreview();
    };
    box.append(btn);
  }
}

function setImportSize(cols: number, rows: number, recId: string): void {
  imp.cols = cols;
  imp.rows = rows;
  imp.recId = recId;
  (document.getElementById("imp-cols") as HTMLInputElement).value = String(cols);
  (document.getElementById("imp-rows") as HTMLInputElement).value = String(rows);
}

function syncRecActive(): void {
  document.querySelectorAll<HTMLElement>("#imp-rec-sizes .rec-size-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.recCols) === imp.cols && Number(b.dataset.recRows) === imp.rows);
  });
}

let impTimer = 0;
function scheduleImportPreview(reextract: boolean): void {
  clearTimeout(impTimer);
  impTimer = window.setTimeout(() => {
    if (reextract && imp.colorMode === "extract") recomputeExtractedPalette();
    updateImportPixelPreview();
  }, 55);
}

function updateImportPixelPreview(): void {
  const canvas = document.getElementById("imp-pixel-canvas") as HTMLCanvasElement | null;
  const dimsLabel = document.getElementById("imp-preview-dims");
  const l = layout();
  if (!canvas || !source || !l) return;
  if (dimsLabel) dimsLabel.textContent = `${imp.cols} × ${imp.rows} rings`;

  const pal = sheetPalette();
  if (!pal.length) {
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  const cur = current();
  const target = newPattern({
    cols: imp.cols,
    rows: imp.rows,
    rowMode: cur.rowMode,
    ringSize: cur.ringSizes[0],
    palette: pal,
    background: 0,
    relax: cur.relax,
    weave: cur.weave,
    smallRingSize: cur.ringSizes[1],
  });
  const s = buildImportSettings();
  const pat = withSwaps(imageToPattern(source.pixels, target, l, s));

  // Draw rings, not flat squares, so thin details that get lost in the weave look lost here too
  const ratio = l.sy / l.sx;
  const cellX = Math.max(5, Math.min(28, 640 / Math.max(pat.cols, pat.rows * ratio)));
  const cellY = cellX * ratio;
  const wire = cellX * 0.24, rx = cellX * 0.58, ry = cellY * 0.82;
  canvas.width = Math.ceil((pat.cols + 1) * cellX);
  canvas.height = Math.ceil((pat.rows + 1) * cellY);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#0b0a0e";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.lineWidth = wire;
  const jp = isJapanese(pat);
  const at = (r: number, c: number): [number, number] => [(c + 0.75 + (r % 2) / 2) * cellX, (r + 1) * cellY];
  if (jp) {
    // small rings as short bars across each join, under the large rings
    const per = perJoin(pat);
    g.lineWidth = Math.max(1.5, cellX * (per === 2 ? 0.1 : 0.16));
    forEachJoin(pat, (r, c, k) => {
      if (!joinEndsPresent(pat, r, c, k)) return;
      const v = smallColor(pat, r, c, k);
      if (v === EMPTY) return;
      const [ax, ay] = at(r, c), [bx, by] = at(...joinTarget(r, c, Math.floor(k / per)));
      const len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
      const side = per === 2 ? (k % 2 === 0 ? 1 : -1) * cellX * 0.08 : 0;
      const mx = (ax + bx) / 2 - uy * side, my = (ay + by) / 2 + ux * side;
      g.strokeStyle = pat.palette[v]?.hex ?? "#f0f";
      g.beginPath();
      g.moveTo(mx - ux * cellX * 0.17, my - uy * cellX * 0.17);
      g.lineTo(mx + ux * cellX * 0.17, my + uy * cellX * 0.17);
      g.stroke();
    });
    g.lineWidth = wire * 0.7;
  }
  for (let r = 0; r < pat.rows; r++) {
    for (let c = 0; c < rowLength(pat, r); c++) {
      const v = pat.rings[r * pat.cols + c];
      if (v === EMPTY) continue;
      g.strokeStyle = pat.palette[v]?.hex ?? "#f0f";
      g.beginPath();
      const [x, y] = at(r, c);
      if (jp) g.arc(x, y, cellX * 0.3, 0, Math.PI * 2);
      else g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      g.stroke();
    }
  }
}

export function openImportStudio(): void {
  if (!source) return;
  initImportStudioModal();
  const dlg = document.getElementById("modal-image-import") as HTMLDialogElement | null;
  if (!dlg) return;

  const cur = current();
  imp.crop = { ...settings.crop };
  imp.adjust = { ...settings.adjust };
  imp.cols = cur.cols;
  imp.rows = cur.rows;
  imp.recId = "suggested"; // refreshImportRecommendations swaps in the suggested size
  imp.colorCount = source.pixelArt.isPixelArt ? Math.max(2, Math.min(8, source.pixelArt.uniqueColors || 4)) : 4;
  imp.style = "crisp";
  imp.colorMode = "extract";
  imp.snapToReal = true;
  imp.background = source.hasAlpha ? "silver" : "keep";
  imp.swaps.clear();

  // Sync form inputs
  (document.getElementById("imp-br") as HTMLInputElement).value = String(imp.adjust.brightness);
  (document.getElementById("imp-ct") as HTMLInputElement).value = String(imp.adjust.contrast);
  (document.getElementById("imp-sat") as HTMLInputElement).value = String(imp.adjust.saturation);
  document.getElementById("imp-br-val")!.textContent = String(imp.adjust.brightness);
  document.getElementById("imp-ct-val")!.textContent = String(imp.adjust.contrast);
  document.getElementById("imp-sat-val")!.textContent = String(imp.adjust.saturation);
  (document.getElementById("imp-cols") as HTMLInputElement).value = String(imp.cols);
  (document.getElementById("imp-rows") as HTMLInputElement).value = String(imp.rows);
  (document.getElementById("imp-color-count") as HTMLInputElement).value = String(imp.colorCount);
  document.getElementById("imp-color-count-val")!.textContent = `${imp.colorCount} colors`;
  document.querySelectorAll<HTMLButtonElement>("#imp-color-count-btns [data-nc]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.nc) === imp.colorCount);
  });
  (document.getElementById("imp-snap-real") as HTMLInputElement).checked = imp.snapToReal;
  const backgroundSelect = document.getElementById("imp-knockout") as HTMLSelectElement;
  backgroundSelect.querySelector<HTMLOptionElement>('[value="keep"]')!.disabled = source.hasAlpha; // nothing there to keep
  backgroundSelect.value = imp.background;
  syncImportHints();
  (document.getElementById("imp-style") as HTMLSelectElement).value = imp.style;

  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(() => {
    drawImportCropCanvas();
    recomputeExtractedPalette();
    syncImportColorControls();
    refreshImportRecommendations();
    updateImportPixelPreview();
  });
}

// ---------- Tracing Overlay & Touch Move/Resize Helpers ----------

export function getOverlayWorldRect(): { x0: number; y0: number; w: number; h: number } | null {
  const l = layout();
  if (!source || !l) return null;
  const pl = imagePlacement(source.pixels, current(), l, settings);
  return {
    x0: pl.ox - l.sx / 2,
    y0: -(pl.oy - l.sy / 2),
    w: pl.crop.w * pl.kx,
    h: pl.crop.h * pl.ky,
  };
}

export function syncTransformOverlay(): void {
  const wrap = document.getElementById("transform-overlay");
  const box = document.getElementById("transform-box");
  const bar = document.getElementById("image-transform-bar");
  if (!wrap || !box || !bar || !preview) return;

  const active = state.tool === "image" && !!source && !!layout();
  wrap.hidden = !active;
  bar.hidden = !active;
  if (!active) return;

  const rect = getOverlayWorldRect();
  if (!rect) {
    wrap.hidden = true;
    return;
  }
  const tl = preview.worldToLocal(rect.x0, rect.y0);
  const br = preview.worldToLocal(rect.x0 + rect.w, rect.y0 - rect.h);
  box.style.left = `${Math.min(tl.x, br.x)}px`;
  box.style.top = `${Math.min(tl.y, br.y)}px`;
  box.style.width = `${Math.max(12, Math.abs(br.x - tl.x))}px`;
  box.style.height = `${Math.max(12, Math.abs(br.y - tl.y))}px`;
}

export function toggleOverlay(): void {
  if (!source) return;
  overlay.show = !overlay.show;
  updateOverlay();
}

function syncQuickOverlayBar(): void {
  const bar = document.getElementById("image-overlay-bar");
  const toggleBtn = document.getElementById("ov-bar-toggle");
  const opSlider = document.getElementById("ov-bar-opacity") as HTMLInputElement | null;
  const opVal = document.getElementById("ov-bar-opacity-val");
  if (!bar || !toggleBtn || !opSlider || !opVal) return;

  // Show quick overlay/opacity bar right under the toolbar whenever an image is loaded (and not in Move mode)
  const visible = !!source && state.tool !== "image";
  bar.hidden = !visible;
  if (!visible) return;
  toggleBtn.textContent = overlay.show ? "Overlay: On" : "Overlay: Off";
  toggleBtn.classList.toggle("active", overlay.show);
  opSlider.value = String(overlay.opacity);
  opVal.textContent = `${Math.round(overlay.opacity * 100)}%`;

  // Keep sidebar checkbox synced if rendered
  const sideCb = section?.querySelector<HTMLInputElement>("#img-show-overlay");
  if (sideCb) sideCb.checked = overlay.show;
}

export function updateOverlay(): void {
  syncQuickOverlayBar();
  if (!preview) return;
  const l = layout();
  if (!source || !l) {
    preview.setOverlay(null);
    syncTransformOverlay();
    return;
  }
  const shouldShow = overlay.show || state.tool === "image";
  if (!shouldShow) {
    preview.setOverlay(null);
    syncTransformOverlay();
    return;
  }
  const pl = imagePlacement(source.pixels, current(), l, settings);
  const k = source.img.width / source.pixels.width;
  const c = el("canvas", { width: Math.max(1, Math.round(pl.crop.w * k)), height: Math.max(1, Math.round(pl.crop.h * k)) });
  c.getContext("2d")!.drawImage(source.img, pl.crop.x0 * k, pl.crop.y0 * k, pl.crop.w * k, pl.crop.h * k, 0, 0, c.width, c.height);
  const x0 = pl.ox - l.sx / 2, y0 = -(pl.oy - l.sy / 2);
  const crisp = settings.mapping === "grid" || source.pixelArt.isPixelArt;
  preview.setOverlay(c, { x0, y0, w: pl.crop.w * pl.kx, h: pl.crop.h * pl.ky }, overlay.opacity, crisp);
  syncTransformOverlay();
}

export function nudgeImage(dxMm: number, dyMm: number, scaleBy = 1): void {
  if (!source || !layout()) return;
  const l = layout()!;
  if (settings.mapping === "grid") settings = { ...settings, mapping: "physical" };
  const pl = imagePlacement(source.pixels, current(), l, settings);
  const kx = Math.max(0.01, pl.kx * scaleBy), ky = Math.max(0.01, pl.ky * scaleBy);
  const cx = pl.ox + (pl.crop.w * pl.kx) / 2 + dxMm, cy = pl.oy + (pl.crop.h * pl.ky) / 2 + dyMm;
  const ox = cx - (pl.crop.w * kx) / 2, oy = cy - (pl.crop.h * ky) / 2;
  settings = { ...settings, place: { x: ox - pl.crop.x0 * kx, y: oy - pl.crop.y0 * ky, kx, ky } };
  overlay.show = true;
  updateOverlay();
  syncScaleSlider();
}

export function resizeImageByCorner(handle: "nw" | "ne" | "sw" | "se", worldX: number, worldY: number): void {
  if (!source || !layout()) return;
  const l = layout()!;
  if (settings.mapping === "grid") settings = { ...settings, mapping: "physical" };
  const pl = imagePlacement(source.pixels, current(), l, settings);
  const x0 = pl.ox - l.sx / 2;
  const y0 = -(pl.oy - l.sy / 2);
  const w = pl.crop.w * pl.kx;
  const h = pl.crop.h * pl.ky;
  const x1 = x0 + w;
  const y1 = y0 - h;

  const ax = handle.includes("w") ? x1 : x0;
  const ay = handle.includes("n") ? y1 : y0;
  const dx = handle.includes("w") ? ax - worldX : worldX - ax;
  const dy = handle.includes("n") ? worldY - ay : ay - worldY;

  const minSize = Math.max(l.sx * 2, 6);
  const aspect = w / Math.max(0.001, h);
  let newW = Math.max(minSize, dx);
  let newH = Math.max(minSize, dy);
  if (newW / aspect > newH) newH = newW / aspect;
  else newW = newH * aspect;

  const newX0 = handle.includes("w") ? ax - newW : ax;
  const newY0 = handle.includes("n") ? ay + newH : ay;
  const kx = newW / pl.crop.w;
  const ky = newH / pl.crop.h;
  const ox = newX0 + l.sx / 2;
  const oy = -(newY0) + l.sy / 2;

  settings = { ...settings, place: { x: ox - pl.crop.x0 * kx, y: oy - pl.crop.y0 * ky, kx, ky } };
  overlay.show = true;
  updateOverlay();
  syncScaleSlider();
}

function getRelativeScalePercent(): number {
  if (!source || !layout()) return 100;
  const l = layout()!;
  const base = imagePlacement(source.pixels, current(), l, { ...settings, place: null, fit: "contain", mapping: "physical" });
  const now = imagePlacement(source.pixels, current(), l, settings);
  return Math.round((now.kx / Math.max(1e-6, base.kx)) * 100);
}

function syncScaleSlider(): void {
  const slider = section?.querySelector<HTMLInputElement>("#img-scale-slider");
  const readout = section?.querySelector<HTMLElement>("#img-scale-val");
  if (!slider || !readout || !source) return;
  const pct = getRelativeScalePercent();
  slider.value = String(Math.min(300, Math.max(20, pct)));
  readout.textContent = `${pct}%`;
}

export function commitImageMove(): void {
  if (converted) applyToSheet(undefined, true);
  notifyImageChange();
}

export function hasImage(): boolean {
  return !!source;
}

export function getSource(): Pixels | null {
  return source?.pixels ?? null;
}

export function getSourceImage(): HTMLImageElement | null {
  return source?.img ?? null;
}

export function getSettings(): ImageSettings {
  return structuredClone(settings);
}

export function updateSettings(change: Partial<ImageSettings>): void {
  settings = {
    ...settings,
    ...change,
    adjust: { ...settings.adjust, ...change.adjust },
    crop: { ...settings.crop, ...change.crop },
  };
  render();
}

export function convert(base: Pattern = current()): Pattern {
  if (!source) throw new Error("no image loaded");
  return imageToPattern(source.pixels, base, layout()!, settings);
}

export function placeImage(fit: ImageSettings["fit"]): void {
  if (!source || !layout()) return;
  settings = {
    ...settings,
    mapping: "physical",
    fit,
    place: fitPlacement(source.pixels, current(), layout()!, { ...settings, mapping: "physical" }, fit),
  };
  updateOverlay();
  syncScaleSlider();
  commitImageMove();
}

export function fitSheetToImage(): void {
  if (!source || !layout()) return;
  const g = gridForImage(source.pixels, current(), layout()!, settings);
  const p = resized(current(), g.cols, g.rows);
  setPattern(converted ? imageToPattern(source.pixels, p, layout()!, settings) : p);
}

export async function applyToSheet(draft?: DraftName, keepOverlay = false): Promise<void> {
  if (!source) return;
  converted = true;
  if (!keepOverlay && state.tool !== "image") overlay.show = false;
  try {
    await setPattern(convert(current(draft)), draft);
    updateOverlay();
  } catch (e) {
    setStatus(e instanceof Error ? e.message : String(e), true);
  }
}

// ---------- Left Sidebar Image Tab ----------

function render(): void {
  if (!section) return;
  const p = current();
  section.replaceChildren();

  const fileInput = el("input", { type: "file", accept: "image/*", hidden: true });
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0];
    fileInput.value = "";
    if (f) await loadImageFile(f);
  };
  section.append(fileInput);

  if (!source) {
    const dz = el("div", { className: "dropzone", role: "button", tabIndex: 0 },
      el("strong", { textContent: "Upload or Drop Image" }),
      el("span", { textContent: "Opens the Crop & Pixelate Studio" }),
      el("span", { textContent: "PNG, JPG, WebP · or paste with ⌘V" }),
    );
    dz.onclick = () => fileInput.click();
    dz.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } };
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
    dz.ondragleave = () => dz.classList.remove("dragover");
    dz.ondrop = async (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      const f = e.dataTransfer?.files?.[0];
      if (f && f.type.startsWith("image/")) await loadImageFile(f);
    };
    section.append(dz);
    return;
  }

  const info = source.pixelArt;
  const thumb = el("img", { className: "img-thumb", src: source.dataUrl, alt: "Loaded image" });
  const dimText = info.isPixelArt && info.blockSize > 1
    ? `${info.suggestedCols}×${info.suggestedRows} pixel grid`
    : `${source.pixels.width} × ${source.pixels.height} px`;

  section.append(
    el("div", { className: "img-header-card" },
      thumb,
      el("div", { className: "img-meta" },
        el("strong", { textContent: dimText }),
        el("span", { textContent: `Sheet: ${p.cols} × ${p.rows} rings` }),
      ),
      el("button", { type: "button", className: "ghost-btn small", textContent: "Replace", onclick: () => fileInput.click() }),
      el("button", {
        type: "button",
        className: "icon-btn",
        textContent: "×",
        title: "Remove image",
        onclick: () => {
          source = null;
          converted = false;
          overlay.show = false;
          render();
          updateOverlay();
          notifyImageChange();
        },
      }),
    ),
    el("button", {
      type: "button",
      className: "primary-btn full",
      textContent: "Crop, Pixelate & Convert…",
      onclick: () => openImportStudio(),
    }),
  );

  // Tracing Overlay & Touch Resize card
  const overlayDetails = el("details", { className: "card-details", open: true },
    el("summary", { textContent: "Tracing overlay & touch resize" }),
  );
  const showCb = el("input", { type: "checkbox", id: "img-show-overlay", checked: overlay.show });
  showCb.onchange = () => {
    overlay.show = showCb.checked;
    updateOverlay();
  };
  const opacityInput = el("input", { type: "range", min: "0.05", max: "1", step: "0.05", value: String(overlay.opacity) });
  const opacityReadout = el("span", { className: "mono-val", textContent: `${Math.round(overlay.opacity * 100)}%` });
  opacityInput.oninput = () => {
    overlay.opacity = Number(opacityInput.value);
    opacityReadout.textContent = `${Math.round(overlay.opacity * 100)}%`;
    updateOverlay();
  };

  const scaleVal = el("span", { className: "mono-val", id: "img-scale-val", textContent: `${getRelativeScalePercent()}%` });
  const scaleSlider = el("input", { type: "range", id: "img-scale-slider", min: "20", max: "300", step: "1", value: String(Math.min(300, Math.max(20, getRelativeScalePercent()))) });
  scaleSlider.oninput = () => {
    const curPct = getRelativeScalePercent();
    if (curPct > 0) nudgeImage(0, 0, Number(scaleSlider.value) / curPct);
  };
  scaleSlider.onchange = () => commitImageMove();
  const minusBtn = el("button", { type: "button", className: "subtle-btn", textContent: "−", title: "Shrink overlay 10%" });
  minusBtn.onclick = () => { nudgeImage(0, 0, 0.9); commitImageMove(); };
  const plusBtn = el("button", { type: "button", className: "subtle-btn", textContent: "+", title: "Enlarge overlay 10%" });
  plusBtn.onclick = () => { nudgeImage(0, 0, 1.11); commitImageMove(); };

  const scaleLabel = el("span", { className: "field", textContent: "Overlay scale" });
  scaleLabel.style.margin = "0";
  const moveBtn = el("button", {
    type: "button",
    className: "subtle-btn small full",
    textContent: "Move & resize on canvas (handles / pinch)",
    onclick: () => {
      overlay.show = true;
      onActivateMoveTool?.();
      updateOverlay();
    },
  });
  moveBtn.style.marginBottom = "8px";

  overlayDetails.append(
    el("label", { className: "checkbox-field" }, showCb, el("span", { textContent: "Show image over rings (for tracing)" })),
    el("label", { className: "field" }, el("span", { className: "field-row" }, el("span", { textContent: "Overlay opacity" }), opacityReadout), opacityInput),
    el("div", { className: "field-row" }, scaleLabel, scaleVal),
    el("div", { className: "scale-row" }, minusBtn, scaleSlider, plusBtn),
    moveBtn,
    el("div", { className: "btns" },
      el("button", { type: "button", className: "subtle-btn small", textContent: "Fit inside", onclick: () => placeImage("contain") }),
      el("button", { type: "button", className: "subtle-btn small", textContent: "Fill sheet", onclick: () => placeImage("cover") }),
      el("button", { type: "button", className: "subtle-btn small", textContent: "Stretch", onclick: () => placeImage("stretch") }),
    ),
  );
  section.append(overlayDetails);
}

export function initImagePanel(container: HTMLElement, view: Preview): void {
  section = container;
  preview = view;
  preview.onCameraChange(syncTransformOverlay);

  // Wire quick on-canvas overlay toggle & opacity bar
  const ovToggle = document.getElementById("ov-bar-toggle");
  const ovSlider = document.getElementById("ov-bar-opacity") as HTMLInputElement | null;
  const ovMove = document.getElementById("ov-bar-move");
  const ovStudio = document.getElementById("ov-bar-studio");
  if (ovToggle) ovToggle.onclick = () => toggleOverlay();
  if (ovSlider) {
    ovSlider.oninput = () => {
      overlay.opacity = Number(ovSlider.value);
      if (!overlay.show) overlay.show = true;
      updateOverlay();
    };
  }
  if (ovMove) {
    ovMove.onclick = () => {
      overlay.show = true;
      onActivateMoveTool?.();
      updateOverlay();
    };
  }
  if (ovStudio) ovStudio.onclick = () => openImportStudio();

  const snapshot = () => ({ source, settings, converted, overlay: { ...overlay } });
  const keyFor = (draft: DraftName) => sessionKey(state.docs[draft] ? draft : "mine", current(draft).referenceImage);
  const sessions = new ImageSessions<ReturnType<typeof snapshot>>(keyFor(state.view));

  const load = (saved?: ReturnType<typeof snapshot>) => {
    source = saved?.source ?? null;
    settings = saved?.settings ?? structuredClone(DEFAULT_IMAGE_SETTINGS);
    converted = saved?.converted ?? false;
    if (saved) Object.assign(overlay, saved.overlay);
    else overlay.show = false;
  };

  imageHooks.clear = () => {
    load();
    sessions.clear();
    render();
    updateOverlay();
  };
  imageHooks.saved = (draft = state.view) => {
    const target = keyFor(draft);
    const session = sessions.key === target ? snapshot() : sessions.find(target);
    return session?.source ? { dataUrl: session.source.dataUrl, settings: { ...session.settings } } : undefined;
  };
  imageHooks.prepare = async (img) => {
    const decoded = await decodeImage(img.dataUrl);
    return () => {
      settings = { ...structuredClone(DEFAULT_IMAGE_SETTINGS), ...(img.settings as Partial<ImageSettings>) };
      placeDecoded(decoded, true);
    };
  };

  onAdopt(() => load(sessions.adopt(keyFor("claude"), snapshot())));

  onRefresh(() => {
    const target = keyFor(state.view);
    const switched = target !== sessions.key;
    if (switched) load(sessions.switchTo(target, snapshot()));
    // keep the plain sheet's image too, so undoing back to it brings the image back
    sessions.keepOnly([sessionKey("mine"), keyFor("mine"), ...(state.docs.claude ? [keyFor("claude")] : [])]);
    if (switched || source) render();
    updateOverlay();
  });

  render();
}
