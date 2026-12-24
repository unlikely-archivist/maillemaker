import { trackEvent } from "./analytics.ts";
import { checkPatternAvailability } from "../core/catalog.ts";
// Sheet controls: ring size, default metal, color availability notes, grid size (rings / in / cm), expand edges, explicit resize strategy modal, row mode, and 2D drape.
import { countSmallRings, gridForSize, patternStats, sizeRangeText } from "../core/counts.ts";
import { layoutStretch2D, type E41Layout } from "../core/e41-solver.ts";
import { expandSheet, trimEmptyEdges, trimSheet, type SheetSide } from "../core/edit.ts";
import { addBorder, cleanSlopes, naturalDepth, notchEdge, pointEdge, roundCorners, type Corner, type Edge, type Slope } from "../core/shapes.ts";
import { METALS, type MetalId } from "../core/metals.ts";
import { countTrimmedRings, EMPTY, maxSheet, resized, scaledPattern, type Pattern, type ResizeAnchor, type RowMode } from "../core/pattern.ts";
import { aspectRatio, customRingSize, customRingSizeProblem, e41FitLabel, findRingSize, isCustomRingSize, RING_SIZES, ringSizeId, ringSizeLabel } from "../core/ring-sizes.ts";
import { isJapanese, japaneseSizeProblem, smallSizeId, WEAVE_NAMES, WEAVE_SHORT, weaveOf } from "../core/japanese.ts";
import { IS_BETA } from "./channel.ts";
import { getUnits, lengthUnits, onUnitsChange, setUnits, weightTexts } from "./units.ts";
import { current, ensureLayouts, layout, onRefresh, refresh, resolveLayout, setPattern, setStatus, state } from "./state.ts";

import type { Preview } from "./preview.ts";
import { readSizeMode, writeSizeMode, type SizeMode } from "./sheet-size-preference.ts";

const MM_PER = { in: 25.4, cm: 10, rings: 1 };
let sizeMode: SizeMode = "rings";
let applySeq = 0;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function hasPaintedArtwork(p: Pattern): boolean {
  let first: number | null = null;
  for (const r of [...p.rings, ...(p.smallRings ?? [])]) {
    if (r === EMPTY) return true;
    if (first === null) first = r;
    else if (r !== first) return true;
  }
  return false;
}

function renderAvailBox(el: HTMLElement | null, p: Pattern, targetSize: string, colors?: Iterable<number>, what = ""): void {
  if (!el) return;
  const issues = checkPatternAvailability(p, targetSize, p.defaultMetal, colors);
  if (!issues.length) {
    el.hidden = true;
    return;
  }
  const missing = issues.filter((i) => !i.stockedInTarget);
  el.hidden = false;
  if (missing.length === 0) {
    const allSups = [...new Set(issues.flatMap((i) => i.supplierShorts))].slice(0, 5);
    el.className = "avail-note ok";
    el.textContent = `✓ All ${issues.length} ${what}painted color${issues.length === 1 ? "" : "s"} sold in ${targetSize} (${allSups.join(", ")}).`;
  } else {
    el.className = "avail-note";
    const lines = missing.map((m) =>
      m.alternativeSizes.length
        ? `${m.name} (carried in ${m.alternativeSizes.slice(0, 3).join(", ")})`
        : `${m.name} (custom color)`,
    );
    el.textContent = `Note: ${issues.length - missing.length} of ${issues.length} ${what}colors found in ${targetSize}. Not in catalog for this size: ${lines.join("; ")}.`;
  }
}

function render(): void {
  const p = current(), l = layout();
  if (!l) return;
  const s = findRingSize(p.ringSizes[0]);
  fillRingSizes(p.ringSizes[0]);

  const metalSel = document.getElementById("default-metal") as HTMLSelectElement | null;
  if (metalSel) metalSel.value = p.defaultMetal ?? "anodized-aluminum";

  const info = $("ring-info");
  info.replaceChildren();
  const inch = (mm: number) => `${(mm / 25.4).toFixed(3)} in`;
  const wire = getUnits() === "metric" ? `Wire ${s.wireMm} mm` : `Wire ${s.wireMm} mm (${inch(s.wireMm)})`;
  const id = getUnits() === "metric" ? `ID ${s.idMm} mm` : `ID ${s.idInch ? `${s.idInch}"` : inch(s.idMm)} (${s.idMm} mm)`;
  for (const txt of [wire, id, isJapanese(p) ? `AR ${aspectRatio(s).toFixed(2)}` : `AR ${aspectRatio(s).toFixed(2)} · ${e41FitLabel(s)}`]) {
    const chip = document.createElement("span");
    chip.className = "spec-chip";
    chip.textContent = txt;
    info.append(chip);
  }
  const jp = isJapanese(p);
  renderAvailBox(document.getElementById("ring-color-avail"), p, p.ringSizes[0], undefined, jp ? "large-ring " : "");
  const smallAvail = document.getElementById("small-color-avail");
  if (jp) renderAvailBox(smallAvail, p, smallSizeId(p), countSmallRings(p).keys(), "small-ring ");
  else if (smallAvail) smallAvail.hidden = true;
  renderWeaveSizes(p);

  $<HTMLSelectElement>("row-mode").value = p.rowMode;

  const stretch = state.layouts ? layoutStretch2D(state.layouts, l) : { stretchX: 0.5, stretchY: 0.5 };
  const sx = p.stretchX ?? stretch.stretchX;
  const sy = p.stretchY ?? stretch.stretchY;
  $<HTMLInputElement>("stretch-x").value = String(sx.toFixed(2));
  $<HTMLInputElement>("stretch-y").value = String(sy.toFixed(2));
  $("stretch-x-val").textContent = `${Math.round(sx * 100)}%`;
  $("stretch-y-val").textContent = `${Math.round(sy * 100)}%`;

  $<HTMLSelectElement>("size-mode").value = sizeMode;
  document.querySelectorAll<HTMLButtonElement>("#size-mode-seg [data-size-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.sizeMode === sizeMode);
  });

  $("size-target-note").hidden = sizeMode === "rings";
  const w = $<HTMLInputElement>("size-w"), h = $<HTMLInputElement>("size-h");
  if (sizeMode === "rings") {
    w.value = String(p.cols);
    h.value = String(p.rows);
    w.step = "1";
    h.step = "1";
  } else {
    const { widthMm, heightMm } = patternStats(p, l);
    w.value = (widthMm / MM_PER[sizeMode]).toFixed(1);
    h.value = (heightMm / MM_PER[sizeMode]).toFixed(1);
    w.step = "0.1";
    h.step = "0.1";
  }
}

interface PendingResize {
  before: Pattern;
  beforeLayout: NonNullable<ReturnType<typeof layout>>;
  beforeLayouts: E41Layout[];
  nextBase: Pattern; // ringSize / stretch / rowMode already applied, original grid dimensions
  nextLayout: NonNullable<ReturnType<typeof layout>>;
  nextLayouts: E41Layout[];
  targetCols: number;
  targetRows: number;
  isRingSizeChange: boolean;
}

let pendingResize: PendingResize | null = null;

function openResizeDialog(req: PendingResize): void {
  pendingResize = req;
  const dlg = $<HTMLDialogElement>("modal-resize");
  const keepGridRadio = dlg.querySelector<HTMLInputElement>('input[value="keep-grid"]')!;
  const padRadio = dlg.querySelector<HTMLInputElement>('input[value="pad-crop"]')!;
  const keepGridCard = keepGridRadio.closest<HTMLElement>(".radio-card")!;
  const anchorWrap = $("resize-anchor-wrap");
  const anchorSel = $<HTMLSelectElement>("resize-anchor");

  // "Keep ring grid" only makes sense when ring size changed; for direct dimension edits, offer Scale vs Pad/Crop
  keepGridCard.hidden = !req.isRingSizeChange;
  if (req.isRingSizeChange) keepGridRadio.checked = true;
  else padRadio.checked = true;
  anchorSel.value = "center";

  const updatePreviewInfo = () => {
    const strategy = dlg.querySelector<HTMLInputElement>('input[name="resize-strategy"]:checked')?.value ?? "keep-grid";
    anchorWrap.hidden = strategy !== "pad-crop";

    const beforeStats = patternStats(req.before, req.beforeLayout);
    const previewPat = buildResizedPattern(req, strategy, anchorSel.value as ResizeAnchor);
    const afterStats = patternStats(previewPat, req.nextLayout);

    const compare = $("resize-compare");
    compare.replaceChildren();
    const mk = (heading: string, p: Pattern, st: ReturnType<typeof patternStats>, layouts: E41Layout[]) => {
      const box = document.createElement("div");
      box.className = "resize-box";
      const h = document.createElement("strong");
      h.textContent = heading;
      box.append(
        h,
        `${ringSizeLabel(findRingSize(p.ringSizes[0]), getUnits())}\n`,
        document.createElement("br"),
        `${p.cols} × ${p.rows} (${st.total.toLocaleString()} rings)`,
        document.createElement("br"),
        `Est. ${sizeRangeText(p, layouts, lengthUnits()[0])} · ${weightTexts(st.weightGrams)[0]}`,
      );
      return box;
    };
    compare.append(mk("Before", req.before, beforeStats, req.beforeLayouts), mk("After", previewPat, afterStats, req.nextLayouts));
    renderAvailBox(document.getElementById("resize-avail-note"), req.before, req.nextBase.ringSizes[0]);

    const warn = $("resize-trim-warn");
    if (strategy === "pad-crop") {
      const trimmed = countTrimmedRings(req.before, req.targetCols, req.targetRows, anchorSel.value as ResizeAnchor);
      if (trimmed > 0) {
        warn.textContent = `This will crop ${trimmed.toLocaleString()} existing ring slot${trimmed === 1 ? "" : "s"} outside the new bounds (Undo restores them).`;
        warn.hidden = false;
      } else {
        warn.hidden = true;
      }
    } else {
      warn.hidden = true;
    }
  };

  dlg.querySelectorAll<HTMLInputElement>('input[name="resize-strategy"]').forEach((r) => (r.onchange = updatePreviewInfo));
  anchorSel.onchange = updatePreviewInfo;
  updatePreviewInfo();
  if (!dlg.open) dlg.showModal();
}

function buildResizedPattern(req: PendingResize, strategy: string, anchor: ResizeAnchor): Pattern {
  if (strategy === "keep-grid") {
    return req.nextBase;
  }
  if (strategy === "scale") {
    return scaledPattern(req.nextBase, req.targetCols, req.targetRows, req.nextBase.rowMode);
  }
  return resized(req.nextBase, req.targetCols, req.targetRows, 0, req.nextBase.rowMode, anchor);
}

async function apply(change: {
  ringSize?: string;
  smallRingSize?: string;
  stretchX?: number;
  stretchY?: number;
  rowMode?: RowMode;
  w?: number;
  h?: number;
  forceRings?: boolean;
}): Promise<void> {
  const seq = ++applySeq;
  const before = current();
  const prevL = layout();
  if (!prevL) return;
  const prevLayouts = state.layouts!;
  const prevStats = patternStats(before, prevL);

  let nextBase = before;
  if (change.ringSize) nextBase = { ...nextBase, ringSizes: [change.ringSize, ...nextBase.ringSizes.slice(1)] };
  if (change.smallRingSize && isJapanese(nextBase)) nextBase = { ...nextBase, ringSizes: [nextBase.ringSizes[0], change.smallRingSize] };
  if (change.stretchX !== undefined || change.stretchY !== undefined) {
    const curStretch = state.layouts ? layoutStretch2D(state.layouts, prevL) : { stretchX: 0.5, stretchY: 0.5 };
    nextBase = {
      ...nextBase,
      stretchX: change.stretchX ?? nextBase.stretchX ?? curStretch.stretchX,
      stretchY: change.stretchY ?? nextBase.stretchY ?? curStretch.stretchY,
    };
  }
  if (change.rowMode) nextBase = resized(nextBase, nextBase.cols, nextBase.rows, 0, change.rowMode);

  let layouts;
  try {
    layouts = await ensureLayouts(nextBase);
  } catch (error) {
    if (seq !== applySeq) return;
    render();
    setStatus(error instanceof Error ? error.message : String(error), true);
    return;
  }
  // Drop stale async solver response if a newer change was initiated while solving
  if (seq !== applySeq) return;
  const nextL = resolveLayout(layouts, nextBase);
  if (!nextL) return;

  let targetCols = nextBase.cols;
  let targetRows = nextBase.rows;
  if (change.w !== undefined && change.h !== undefined) {
    if (sizeMode === "rings" || change.forceRings) {
      targetCols = Math.max(2, Math.min(maxSheet(nextBase), Math.round(change.w)));
      targetRows = Math.max(2, Math.min(maxSheet(nextBase), Math.round(change.h)));
    } else {
      const g = gridForSize(change.w * MM_PER[sizeMode], change.h * MM_PER[sizeMode], nextBase, nextL);
      targetCols = Math.max(2, Math.min(maxSheet(nextBase), g.cols));
      targetRows = Math.max(2, Math.min(maxSheet(nextBase), g.rows));
    }
  } else if (sizeMode !== "rings" && change.ringSize) {
    // In physical-size mode, calculate the grid that would match the previous physical inches/cm
    const g = gridForSize(prevStats.widthMm, prevStats.heightMm, nextBase, nextL);
    targetCols = Math.max(2, Math.min(maxSheet(nextBase), g.cols));
    targetRows = Math.max(2, Math.min(maxSheet(nextBase), g.rows));
  }

  const gridChanged = targetCols !== nextBase.cols || targetRows !== nextBase.rows;
  // Never silently translate, crop, or pad a sheet that already has painted artwork.
  if (gridChanged && hasPaintedArtwork(before)) {
    openResizeDialog({
      before,
      beforeLayout: prevL,
      beforeLayouts: prevLayouts,
      nextBase,
      nextLayout: nextL,
      nextLayouts: layouts,
      targetCols,
      targetRows,
      isRingSizeChange: Boolean(change.ringSize),
    });
    return;
  }

  const finalPattern = gridChanged ? resized(nextBase, targetCols, targetRows, 0, nextBase.rowMode, "center") : nextBase;
  try {
    await setPattern(finalPattern);
    setStatus("");
  } catch (error) {
    await ensureLayouts(current());
    render();
    setStatus(error instanceof Error ? error.message : String(error), true);
  }
}

export function initSheetPanel(preview: Preview): void {
  sizeMode = readSizeMode();
  const sel = $<HTMLSelectElement>("ring-size");
  sel.onchange = () => {
    if (sel.value === CUSTOM_OPTION) {
      sel.value = current().ringSizes[0];
      openCustomRing("large");
      return;
    }
    closeCustomRing();
    void apply({ ringSize: sel.value });
  };
  initCustomRing();
  initUnits();
  const smallSel = $<HTMLSelectElement>("small-ring-size");
  smallSel.onchange = () => {
    if (smallSel.value === CUSTOM_OPTION) {
      smallSel.value = smallSizeId(current());
      openCustomRing("small");
      return;
    }
    closeCustomRing();
    void apply({ smallRingSize: smallSel.value });
  };

  const metalSel = document.getElementById("default-metal") as HTMLSelectElement | null;
  if (metalSel) {
    metalSel.replaceChildren();
    for (const m of METALS) {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = `${m.label} (${m.densityGcm3} g/cm³)`;
      metalSel.append(o);
    }
    metalSel.onchange = () => {
      const m = metalSel.value as MetalId;
      setPattern({ ...current(), defaultMetal: m });
    };
  }

  const edgeAmount = (): number => {
    const el = document.getElementById("edge-amount") as HTMLInputElement | null;
    const n = Math.round(Number(el?.value ?? 4));
    return Number.isFinite(n) ? Math.min(40, Math.max(1, n)) : 4;
  };
  const sideWord = (side: SheetSide, n: number) =>
    `${n} ${side === "left" || side === "right" ? (n === 1 ? "column" : "columns") : n === 1 ? "row" : "rows"}`;

  document.querySelectorAll<HTMLButtonElement>("[data-expand-side]").forEach((btn) => {
    btn.onclick = () => {
      const side = btn.dataset.expandSide as SheetSide;
      const fillMode = (document.getElementById("expand-fill-mode") as HTMLSelectElement | null)?.value ?? "base";
      const fill = fillMode === "empty" ? EMPTY : 0;
      const cur = current();
      const next = expandSheet(cur, side, edgeAmount(), fill);
      if (next === cur) return setStatus(`Can't add to the ${side}: that would go past ${maxSheet(cur)} rings`, true);
      setPattern(next);
      setStatus(`Added ${sideWord(side, next.cols - cur.cols + next.rows - cur.rows)} on the ${side} (${next.cols} × ${next.rows})`, false, true);
    };
  });

  document.querySelectorAll<HTMLButtonElement>("[data-trim-side]").forEach((btn) => {
    btn.onclick = () => {
      const side = btn.dataset.trimSide as SheetSide;
      const cur = current();
      const { pattern: next, removed } = trimSheet(cur, side, edgeAmount());
      if (next === cur) return setStatus(`Can't trim the ${side}: the sheet is already as small as it goes`, true);
      setPattern(next);
      const cut = sideWord(side, cur.cols - next.cols + cur.rows - next.rows);
      const lost = removed ? `, cutting ${removed} ${removed === 1 ? "ring" : "rings"}` : "";
      setStatus(`Trimmed ${cut} off the ${side}${lost} (${next.cols} × ${next.rows}). Undo puts them back.`, false, true);
    };
  });

  const trimEmpty = document.getElementById("trim-empty");
  if (trimEmpty) trimEmpty.onclick = () => {
    const cur = current();
    const next = trimEmptyEdges(cur);
    if (next === cur) return setStatus("No empty edges to trim");
    setPattern(next);
    setStatus(`Trimmed empty edges: ${cur.cols} × ${cur.rows} → ${next.cols} × ${next.rows}`, false, true);
  };

  const propose = initProposals(preview);
  initShapeControls(propose);
  initBorderControls(propose);

  const sxInput = $<HTMLInputElement>("stretch-x");
  const syInput = $<HTMLInputElement>("stretch-y");
  sxInput.oninput = () => { $("stretch-x-val").textContent = `${Math.round(Number(sxInput.value) * 100)}%`; };
  syInput.oninput = () => { $("stretch-y-val").textContent = `${Math.round(Number(syInput.value) * 100)}%`; };
  sxInput.onchange = () => apply({ stretchX: Number(sxInput.value) });
  syInput.onchange = () => apply({ stretchY: Number(syInput.value) });

  $<HTMLSelectElement>("row-mode").onchange = (e) => apply({ rowMode: (e.target as HTMLSelectElement).value as RowMode });

  const setSizeMode = (mode: SizeMode) => {
    sizeMode = mode;
    writeSizeMode(mode);
    render();
  };
  $<HTMLSelectElement>("size-mode").onchange = (e) => setSizeMode((e.target as HTMLSelectElement).value as SizeMode);
  document.querySelectorAll<HTMLButtonElement>("#size-mode-seg [data-size-mode]").forEach((btn) => {
    btn.onclick = () => setSizeMode(btn.dataset.sizeMode as SizeMode);
  });

  const onSize = () => {
    const w = Number($<HTMLInputElement>("size-w").value), h = Number($<HTMLInputElement>("size-h").value);
    if (w >= 2 && h >= 2) apply({ w, h });
  };
  $<HTMLInputElement>("size-w").onchange = onSize;
  $<HTMLInputElement>("size-h").onchange = onSize;

  document.querySelectorAll<HTMLButtonElement>("#size-presets [data-cols]").forEach((btn) => {
    btn.onclick = () => {
      const cols = Number(btn.dataset.cols), rows = Number(btn.dataset.rows);
      sizeMode = "rings";
      apply({ w: cols, h: rows, forceRings: true });
    };
  });

  // Resize confirmation modal buttons
  const resizeDlg = $<HTMLDialogElement>("modal-resize");
  const cancelResize = async () => {
    pendingResize = null;
    resizeDlg.close();
    await ensureLayouts(current());
    render();
  };
  $("resize-cancel").onclick = cancelResize;
  resizeDlg.addEventListener("cancel", (e) => {
    e.preventDefault();
    cancelResize();
  });
  $("resize-apply").onclick = async () => {
    if (!pendingResize) return;
    const req = pendingResize;
    const strategy = resizeDlg.querySelector<HTMLInputElement>('input[name="resize-strategy"]:checked')?.value ?? "keep-grid";
    const anchor = $<HTMLSelectElement>("resize-anchor").value as ResizeAnchor;
    const next = buildResizedPattern(req, strategy, anchor);
    pendingResize = null;
    resizeDlg.close();
    await setPattern(next);
    setStatus(`Updated sheet to ${next.cols} × ${next.rows} (${next.ringSizes[0]})`, false, true);
  };

  onRefresh(render);
}

/** Shows a change on the canvas before it's made. Any real change to the design replaces it. */
let clearProposal = () => {};
function initProposals(preview: Preview): (box: HTMLElement, note: HTMLElement, next: Pattern, text: string) => void {
  let shown: { box: HTMLElement; note: HTMLElement } | null = null;
  const draw = (p: Pattern) => {
    const l = layout();
    if (l) preview.setPattern(p, l, findRingSize(p.ringSizes[0]));
  };
  const forget = () => {
    if (shown) shown.note.textContent = "";
    shown = null;
  };
  clearProposal = () => {
    if (!shown) return;
    forget();
    draw(current());
  };
  onRefresh(forget); // the refresh itself redraws the real design
  // Moving on to anything but looking around drops the preview, so it can't be mistaken for the design or exported.
  document.addEventListener("pointerdown", (e) => {
    const at = e.target as HTMLElement;
    if (shown && !shown.box.contains(at) && !at.closest("#viewport, #toolbar-swatches, #btn-zoom-in, #btn-zoom-out, #btn-fit, #btn-view-mode")) clearProposal();
  }, true);
  return (box, note, next, text) => {
    if (shown && shown.note !== note) forget();
    shown = { box, note };
    note.textContent = text;
    draw(next);
  };
}

/** "Shape the edges": points, V-notches and rounded corners, previewed as you adjust them. */
function initShapeControls(propose: ReturnType<typeof initProposals>): void {
  const kind = $<HTMLSelectElement>("shape-kind");
  const edge = $<HTMLSelectElement>("shape-edge");
  const corners = $<HTMLSelectElement>("shape-corners");
  const size = $<HTMLInputElement>("shape-size");
  const box = $<HTMLDetailsElement>("shape-details");
  let slopes: Slope[] = []; // points and notches: the slider steps through these

  const amount = () => (kind.value === "round" ? Number(size.value) : slopes[Number(size.value)]?.depth ?? 1);
  const showVal = () => {
    const n = amount();
    const unit = kind.value !== "round" && (edge.value === "top" || edge.value === "bottom") ? "row" : "ring";
    $("shape-size-val").textContent = `${n} ${unit}${n === 1 ? "" : "s"}`;
  };
  /** Reset the slider to a sensible size for this shape on this sheet. */
  const reset = () => {
    const p = current();
    const l = layout();
    if (!l) return;
    const round = kind.value === "round";
    $("shape-edge-field").hidden = round;
    $("shape-corners-field").hidden = !round;
    $("shape-size-label").textContent = round ? "Corner radius" : "Depth";
    const ends = $("shape-size-ends");
    ends.firstElementChild!.textContent = round ? "Slight" : "Blunt";
    ends.lastElementChild!.textContent = round ? "Very round" : "Long";
    const e = edge.value as Edge;
    if (round) {
      const span = Math.max(1, Math.floor(Math.min(p.cols, p.rows) / 2));
      size.min = "1";
      size.max = String(span);
      size.value = String(Math.min(span, Math.max(1, Math.round(Math.min(p.cols, p.rows) / 6))));
    } else {
      const v = kind.value as "point" | "notch";
      slopes = cleanSlopes(p, e, v);
      const depth = naturalDepth(p, l, e, v);
      size.min = "0";
      size.max = String(Math.max(0, slopes.length - 1));
      size.value = String(Math.max(0, slopes.findIndex((s) => s.depth === depth)));
    }
    $("shape-parity").hidden = round || e === "top" || e === "bottom" || p.rows % 2 === 1;
    showVal();
  };
  const shaped = (p: Pattern, l: E41Layout): Pattern => {
    if (kind.value === "round") return roundCorners(p, l, corners.value.split(",") as Corner[], amount());
    return (kind.value === "point" ? pointEdge : notchEdge)(p, l, edge.value as Edge, amount());
  };
  const show = () => {
    showVal();
    const cur = current(), l = layout();
    if (!l) return;
    const next = shaped(cur, l);
    const removed = countRings(cur) - countRings(next);
    propose(box, $("shape-note"), next, removed ? `Preview: removes ${removed} ring${removed === 1 ? "" : "s"}.` : "Nothing to cut here.");
  };
  kind.onchange = edge.onchange = () => { reset(); show(); };
  corners.onchange = show;
  size.oninput = show;
  box.ontoggle = () => (box.open ? show() : clearProposal());
  // Keep the default in step when the sheet itself changes size.
  let lastDims = "";
  onRefresh(() => {
    const p = current();
    const dims = `${p.cols}x${p.rows}x${p.rowMode}`;
    if (dims !== lastDims) { lastDims = dims; reset(); }
  });

  $<HTMLButtonElement>("shape-apply").onclick = () => {
    const cur = current();
    const l = layout();
    if (!l) return setStatus("Ring size is still loading. Try again in a moment.", true);
    const next = shaped(cur, l);
    const what = kind.value === "round"
      ? `Rounded ${corners.value.split(",").length === 4 ? "all four corners" : corners.selectedOptions[0].textContent!.toLowerCase() + " corners"}`
      : `${kind.value === "point" ? "Pointed" : "Notched"} the ${edge.value} edge`;
    const removed = countRings(cur) - countRings(next);
    if (removed <= 0) return setStatus("Nothing to cut: that edge already has this shape", true);
    setPattern(next);
    trackEvent(`shape/${kind.value}`, `Shape tool: ${kind.selectedOptions[0]?.textContent ?? kind.value}`);
    setStatus(`${what} (${removed} rings removed). Undo puts them back.`, false, true);
  };
  reset();
}

/** "Add a border": color the outline, cut edges included, in the active color. */
function initBorderControls(propose: ReturnType<typeof initProposals>): void {
  const width = $<HTMLSelectElement>("border-width");
  const box = $<HTMLDetailsElement>("border-details");
  const colorName = () => current().palette[state.color]?.name ?? "";
  const show = () => {
    if (state.color === EMPTY) return void ($("border-note").textContent = "Pick a color first. Gap is selected now.");
    propose(box, $("border-note"), addBorder(current(), state.color, Number(width.value)), `Preview: ${colorName()} border.`);
  };
  width.onchange = show;
  document.addEventListener("colorselected", () => { if (box.open && box.offsetParent) show(); });
  box.ontoggle = () => (box.open ? show() : clearProposal());
  $<HTMLButtonElement>("border-apply").onclick = () => {
    if (state.color === EMPTY) return setStatus("Pick a color for the border first", true);
    setPattern(addBorder(current(), state.color, Number(width.value)));
    trackEvent("border", "Add border");
    setStatus(`Added a ${colorName()} border`, false, true);
  };
}

function countRings(p: Pattern): number {
  let n = 0;
  for (const v of p.rings) if (v !== EMPTY) n++;
  return n;
}

const CUSTOM_OPTION = "__custom__";
let ringOptionsFor = "";

/** The ring size list, named in the chosen units, with the sheet's own custom size and a way to enter one. */
/** Japanese weaves: the small ring size picker, its warning, and the weave name. */
function renderWeaveSizes(p: Pattern): void {
  const jp = isJapanese(p);
  $("weave-name").hidden = !IS_BETA;
  $("weave-name").textContent = `Weave: ${WEAVE_NAMES[weaveOf(p)]}${jp ? " (beta: weave a test patch before ordering)" : " · start a New sheet to pick a Japanese weave"}`;
  $("ring-size-label").textContent = jp ? "Large rings" : "Ring size (workable E4-1 sizes)";
  $("small-size-wrap").hidden = !jp;
  const warn = $("small-size-warn");
  warn.hidden = true;
  if (!jp) return;
  const small = $<HTMLSelectElement>("small-ring-size");
  const smallId = smallSizeId(p);
  const sizes = isCustomRingSize(smallId) ? [findRingSize(smallId), ...RING_SIZES] : RING_SIZES;
  const customSmall = document.createElement("option");
  customSmall.value = CUSTOM_OPTION;
  customSmall.textContent = "Custom size (mm)…";
  small.replaceChildren(...sizes.map((s) => {
    const o = document.createElement("option");
    o.value = ringSizeId(s);
    o.textContent = `${ringSizeLabel(s, getUnits())} (AR ${aspectRatio(s).toFixed(1)})`;
    return o;
  }), customSmall);
  small.value = smallId;
  const problem = japaneseSizeProblem(weaveOf(p), findRingSize(p.ringSizes[0]), findRingSize(smallId));
  warn.hidden = !problem;
  warn.textContent = problem ?? "";
}

function fillRingSizes(selected: string): void {
  const sel = $<HTMLSelectElement>("ring-size");
  const jp = isJapanese(current());
  const key = `${getUnits()}|${selected}|${jp}`;
  if (ringOptionsFor !== key) {
    ringOptionsFor = key;
    const sizes = isCustomRingSize(selected) ? [findRingSize(selected), ...RING_SIZES] : RING_SIZES;
    const opts = sizes.map((s) => {
      const o = document.createElement("option");
      o.value = ringSizeId(s);
      o.textContent = `${ringSizeLabel(s, getUnits())} (AR ${aspectRatio(s).toFixed(1)}${jp ? "" : ` · ${e41FitLabel(s)}`})`;
      return o;
    });
    const custom = document.createElement("option");
    custom.value = CUSTOM_OPTION;
    custom.textContent = "Custom size (mm)…";
    sel.replaceChildren(...opts, custom);
  }
  sel.value = selected;
}

function initUnits(): void {
  const seg = document.getElementById("units-seg");
  if (!seg) return;
  const show = () => seg.querySelectorAll<HTMLButtonElement>("[data-units]").forEach((b) => {
    const on = b.dataset.units === getUnits();
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  seg.querySelectorAll<HTMLButtonElement>("[data-units]").forEach((b) => {
    b.onclick = () => setUnits(b.dataset.units === "metric" ? "metric" : "imperial");
  });
  onUnitsChange(() => {
    show();
    // Canvas size typed in a length follows along; in rings stays in rings.
    if (sizeMode !== "rings") {
      sizeMode = lengthUnits()[0];
      writeSizeMode(sizeMode);
    }
    void refresh();
  });
  show();
}

/** Which ring the custom-size boxes are for: the sheet's (large) rings, or a Japanese sheet's small rings. */
let customFor: "large" | "small" = "large";

function openCustomRing(target: "large" | "small"): void {
  customFor = target;
  const box = $("custom-ring");
  const p = current();
  const s = findRingSize(target === "small" ? smallSizeId(p) : p.ringSizes[0]);
  const intro = document.getElementById("custom-ring-intro");
  if (intro) intro.textContent = `Enter your ${isJapanese(p) ? `${target} rings'` : "rings'"} measurements in mm. Calipers work best: measure a few rings and average them.`;
  $<HTMLInputElement>("custom-wire").value = String(s.wireMm);
  $<HTMLSelectElement>("custom-dia-kind").value = "id";
  $<HTMLInputElement>("custom-dia").value = String(s.idMm);
  box.hidden = false;
  checkCustomRing();
  $<HTMLInputElement>("custom-wire").focus();
}

function closeCustomRing(): void {
  const box = document.getElementById("custom-ring");
  if (box) box.hidden = true;
}

/** Inside diameter and wire from the boxes, and what's wrong with them, if anything. */
function readCustomRing(): { wireMm: number; idMm: number; problem: string | null } {
  const wireMm = Number($<HTMLInputElement>("custom-wire").value);
  const dia = Number($<HTMLInputElement>("custom-dia").value);
  const idMm = $<HTMLSelectElement>("custom-dia-kind").value === "od" ? dia - 2 * wireMm : dia;
  const problem = customRingSizeProblem(wireMm, idMm);
  return { wireMm, idMm, problem };
}

function checkCustomRing(): void {
  const { wireMm, idMm, problem } = readCustomRing();
  const note = $("custom-ring-note");
  const btn = $<HTMLButtonElement>("custom-ring-apply");
  btn.disabled = !!problem;
  note.classList.toggle("is-error", !!problem);
  if (problem) { note.textContent = problem; return; }
  const s = customRingSize(wireMm, idMm);
  const sizes = `Inside ${s.idMm} mm, outside ${(s.idMm + 2 * s.wireMm).toFixed(2)} mm. AR ${aspectRatio(s).toFixed(2)}`;
  const p = current();
  if (isJapanese(p)) {
    // check the pair against the weave, with the other ring size as it is on the sheet
    const large = customFor === "large" ? s : findRingSize(p.ringSizes[0]);
    const small = customFor === "small" ? s : findRingSize(smallSizeId(p));
    const fit = japaneseSizeProblem(weaveOf(p), large, small);
    note.textContent = `${sizes}. ${fit ?? `Works with your ${customFor === "large" ? "small" : "large"} rings for ${WEAVE_SHORT[weaveOf(p)]}.`}`;
    return;
  }
  note.textContent = `${sizes}: ${e41FitLabel(s)} for European 4-in-1.`;
}

function initCustomRing(): void {
  if (!document.getElementById("custom-ring")) return;
  for (const id of ["custom-wire", "custom-dia"]) $<HTMLInputElement>(id).oninput = checkCustomRing;
  $<HTMLSelectElement>("custom-dia-kind").onchange = () => {
    // Keep the same ring when switching which diameter is typed in.
    const wire = Number($<HTMLInputElement>("custom-wire").value) || 0;
    const dia = $<HTMLInputElement>("custom-dia");
    const v = Number(dia.value);
    if (v) dia.value = String(+(($<HTMLSelectElement>("custom-dia-kind").value === "od" ? v + 2 * wire : v - 2 * wire)).toFixed(2));
    checkCustomRing();
  };
  $("custom-ring-cancel").onclick = closeCustomRing;
  $("custom-ring-apply").onclick = () => {
    const { wireMm, idMm, problem } = readCustomRing();
    if (problem) return checkCustomRing();
    closeCustomRing();
    const id = ringSizeId(customRingSize(wireMm, idMm));
    void apply(customFor === "small" ? { smallRingSize: id } : { ringSize: id });
  };
}
