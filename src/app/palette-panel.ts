// Colors tab: the palette editor, the list of ring colors suppliers sell, and the numbered swatches in the toolbar.
import { getSupplier, inferColorMetal, knownColorsForSizes, nearestStockedColor, SUPPLIER_CATALOG } from "../core/catalog.ts";
import { sheetRingSizes } from "../core/japanese.ts";
import { fillSheet } from "../core/edit.ts";
import { getMetal, METALS, type MetalId } from "../core/metals.ts";
import { countAllRings } from "../core/counts.ts";
import { colorKey, EMPTY, remapColors, swapPaletteColor, usedColors, type PaletteColor } from "../core/pattern.ts";
import { findRingSize } from "../core/ring-sizes.ts";
import { $, el } from "./dom.ts";
import { openRingColorPicker } from "./ring-color-picker.ts";
import type { Preview } from "./preview.ts";
import { current, layout, onRefresh, setPattern, setStatus, state } from "./state.ts";

const NEW_COLOR_CYCLE = ["#1c4ec4", "#1c7a32", "#6c2eb8", "#d85a8c", "#147c7e", "#50545c", "#c89b28", "#f0f0ee"];

interface PaletteHooks {
  preview: Preview;
  onSelectTool: (tool: "brush" | "eraser") => void;
  onOpenColorsTab: () => void;
}

let hooks: PaletteHooks | null = null;
let lastPaletteSig = "";
let lastPaletteLen = 0;
let catalogMetalFilter: MetalId | "all" = "anodized-aluminum";
let catalogOnlyStocked = true;

function updateColor(i: number, change: Partial<PaletteColor>): void {
  const isIdentityChange = change.hex !== undefined || change.name !== undefined;
  setPattern({
    ...current(),
    palette: current().palette.map((x, j) =>
      j === i
        ? {
            ...x,
            ...change,
            ...(isIdentityChange ? { material: undefined, catalogColor: undefined, metal: undefined } : {}),
          }
        : x,
    ),
  });
}

/** Update the active color in place. Rebuilding the list would close an open color picker. */
export function selectColor(i: number, switchTool = false): void {
  state.color = i;
  if (switchTool) {
    if (i === EMPTY) hooks?.onSelectTool("eraser");
    else if (state.tool === "eraser" || state.tool === "pick") hooks?.onSelectTool("brush");
  }
  syncActiveSwatchClasses();
  renderBrush();
  document.dispatchEvent(new Event("colorselected"));
}

function syncActiveSwatchClasses(): void {
  document.querySelectorAll<HTMLElement>("#palette .swatch-row").forEach((row) => {
    const idx = Number(row.dataset.colorIndex);
    row.classList.toggle("active", idx === state.color);
  });
  document.querySelectorAll<HTMLElement>("#toolbar-swatches .tb-swatch").forEach((btn) => {
    const idx = Number(btn.dataset.colorIndex);
    btn.classList.toggle("active", idx === state.color);
  });
}

function renderBrush(): void {
  const c = current().palette[state.color];
  const isGap = state.color === EMPTY;
  const name = isGap ? "No ring (gap)" : c?.name || "Unnamed";
  const chip = $("brush-color");
  chip.classList.toggle("is-gap", isGap);
  chip.style.background = isGap ? "" : c?.hex ?? "transparent";
  chip.title = `Painting with ${name}`;
  $("brush-name").textContent = name;
}

function paletteSignature(palette: PaletteColor[]): string {
  return palette.map((c) => `${c.name}|${c.hex}|${c.metal ?? ""}|${c.catalogColor ?? ""}`).join(";");
}

function renderKnownColorsBrowser(): void {
  const grid = document.getElementById("catalog-swatches");
  const countEl = document.getElementById("catalog-count");
  const noteEl = document.getElementById("catalog-metal-note");
  if (!grid) return;

  const p = current();
  // Japanese sheets have two ring sizes: a color counts as stocked when it's sold in both
  const sizes = sheetRingSizes(p);
  const ringSize = sizes.join(" and ");
  const two = sizes.length > 1;
  const sizeName = (size: string) => (two ? (size === sizes[0] ? "large" : "small") : size);
  const onlyLabel = document.getElementById("catalog-only-stocked-label");
  if (onlyLabel) onlyLabel.textContent = two ? "Only colors sold in both ring sizes" : "Only colors sold in this ring size";
  const entries = knownColorsForSizes(sizes, catalogMetalFilter);
  const filtered = catalogOnlyStocked ? entries.filter((e) => e.soldIn.length === sizes.length) : entries;

  if (countEl) countEl.textContent = `${filtered.length} shown`;
  if (noteEl) {
    noteEl.textContent =
      catalogMetalFilter === "all"
        ? `Showing known jump-ring colors across ${SUPPLIER_CATALOG.suppliers.length} suppliers (${ringSize}).`
        : `${getMetal(catalogMetalFilter).colorNote} (${getMetal(catalogMetalFilter).densityGcm3} g/cm³)`;
  }

  grid.replaceChildren();
  if (filtered.length === 0) {
    grid.append(
      el("div", {
        className: "hint",
        textContent: `No ${catalogMetalFilter === "all" ? "" : getMetal(catalogMetalFilter).label + " "}colors recorded in ${ringSize}. Uncheck the filter above to browse all sizes or click + Custom.`,
      }),
    );
    return;
  }

  for (const entry of filtered) {
    const stocked = entry.soldIn.length === sizes.length;
    const partly = !stocked && entry.soldIn.length > 0;
    const supList = (stocked ? entry.suppliersInSize : entry.suppliersAnySize)
      .map((id) => getSupplier(id)?.short ?? id.toUpperCase())
      .slice(0, 4);
    const inPaletteIdx = p.palette.findIndex(
      (c) =>
        (c.catalogColor === entry.name && inferColorMetal(c, p.defaultMetal) === entry.metal) ||
        (c.name.toLowerCase() === entry.name.toLowerCase() && inferColorMetal(c, p.defaultMetal) === entry.metal),
    );
    const btn = el("button", {
      type: "button",
      className:
        "cat-swatch" +
        (inPaletteIdx >= 0 ? " in-palette" : "") +
        (!stocked ? " not-in-size" : ""),
      title: `${entry.name} (${getMetal(entry.metal).label})\n${
        stocked
          ? `Sold in ${ringSize}: ${supList.join(", ")}`
          : partly
            ? `Only sold in ${entry.soldIn.join(" and ")}`
            : `Not recorded in ${ringSize} — carried in other sizes by: ${supList.join(", ")}`
      }${inPaletteIdx >= 0 ? "\nAlready in palette — click to select" : "\nClick to add to palette"}`,
    });
    const dot = el("span", { className: "cat-dot" });
    dot.style.background = entry.hex;
    const info = el("span", { className: "cat-info" },
      el("span", { className: "cat-name", textContent: entry.name }),
      el("span", { className: "cat-sups", textContent: stocked ? supList.join("·") : partly ? `${entry.soldIn.map(sizeName).join(", ")} only` : `other sizes` }),
    );
    btn.append(dot, info);
    btn.onclick = () => {
      const cur = current();
      const existing = cur.palette.findIndex(
        (c) =>
          (c.catalogColor === entry.name && inferColorMetal(c, cur.defaultMetal) === entry.metal) ||
          (c.name.toLowerCase() === entry.name.toLowerCase() && inferColorMetal(c, cur.defaultMetal) === entry.metal),
      );
      if (existing >= 0) {
        selectColor(existing, true);
        setStatus(`Selected ${entry.name}`);
        return;
      }
      const nextIdx = cur.palette.length;
      state.color = nextIdx;
      lastPaletteSig = "";
      lastPaletteLen = 0;
      const newColor: PaletteColor = {
        name: entry.name,
        hex: entry.hex,
        metal: entry.metal,
        catalogColor: entry.name,
      };
      setPattern({ ...cur, palette: [...cur.palette, newColor] });
      setStatus(`Added ${entry.name} (${getMetal(entry.metal).shortLabel})`, false, true);
    };
    grid.append(btn);
  }
}

function renderToolbarSwatches(): void {
  const p = current();
  const bar = document.getElementById("toolbar-swatches");
  if (!bar) return;
  bar.replaceChildren();

  p.palette.forEach((c, i) => {
    const keyNum = i < 9 ? String(i + 1) : "";
    const btn = el("button", {
      type: "button",
      className: "tb-swatch" + (i === state.color ? " active" : ""),
      textContent: keyNum,
      title: `${c.name}${keyNum ? ` (key ${keyNum})` : ""}`,
    });
    btn.dataset.colorIndex = String(i);
    btn.style.background = c.hex;
    btn.setAttribute("aria-label", `Select ${c.name}${keyNum ? `, key ${keyNum}` : ""}`);
    btn.onclick = () => selectColor(i, true);
    bar.append(btn);
  });

  const gapBtn = el("button", {
    type: "button",
    className: "tb-swatch gap" + (state.color === EMPTY ? " active" : ""),
    textContent: "E",
    title: "No ring / Gap (key E)",
  });
  gapBtn.dataset.colorIndex = String(EMPTY);
  gapBtn.setAttribute("aria-label", "No ring gap eraser, key E");
  gapBtn.onclick = () => selectColor(EMPTY, true);
  bar.append(gapBtn);

  const addBtn = el("button", {
    type: "button",
    className: "tb-swatch-add",
    textContent: "+",
    title: "Edit or add colors",
  });
  addBtn.onclick = () => hooks?.onOpenColorsTab();
  bar.append(addBtn);
}

function renderPalette(force = false): void {
  const p = current();
  const sig = paletteSignature(p.palette);
  renderToolbarSwatches();

  const box = $("palette");
  const activeEl = document.activeElement;
  const editingInput = activeEl instanceof HTMLInputElement && box.contains(activeEl);
  if (!force && sig === lastPaletteSig && box.children.length > 0) {
    syncActiveSwatchClasses();
    return;
  }
  if (!force && editingInput && p.palette.length === lastPaletteLen) {
    syncActiveSwatchClasses();
    return;
  }

  lastPaletteSig = sig;
  lastPaletteLen = p.palette.length;
  box.replaceChildren();

  p.palette.forEach((c, i) => {
    const row = el("div", { className: "swatch-row" + (i === state.color ? " active" : "") });
    row.dataset.colorIndex = String(i);
    const keyNum = i < 9 ? String(i + 1) : "•";

    const selectBtn = el("button", {
      type: "button",
      className: "swatch-select-btn",
      textContent: keyNum,
      title: `Paint with ${c.name}${i < 9 ? ` (key ${i + 1})` : ""}`,
    });
    selectBtn.style.background = c.hex;
    selectBtn.setAttribute("aria-label", `Paint with ${c.name}`);
    selectBtn.onclick = () => selectColor(i, true);

    const name = el("input", { type: "text", value: c.name, title: "Color name", placeholder: "Name" });
    name.setAttribute("aria-label", `Color ${i + 1} name`);
    name.onfocus = () => { if (state.color !== i) selectColor(i); };
    name.onchange = () => {
      const trimmed = name.value.trim() || `color ${i + 1}`;
      lastPaletteSig = "";
      updateColor(i, { name: trimmed });
    };

    const colorInput = el("input", {
      type: "color",
      className: "swatch-color-input",
      value: c.hex,
      title: `Pick color for ${c.name}`,
    });
    colorInput.setAttribute("aria-label", `Pick hex color for ${c.name}`);
    colorInput.oninput = () => {
      const hex = colorInput.value;
      selectBtn.style.background = hex;
      const tbBtn = document.querySelector<HTMLElement>(`#toolbar-swatches .tb-swatch[data-color-index="${i}"]`);
      if (tbBtn) tbBtn.style.background = hex;
      if (state.color === i) $("brush-color").style.background = hex;
      if (hooks && layout()) {
        const live = { ...current(), palette: current().palette.map((x, j) => (j === i ? { ...x, hex } : x)) };
        hooks.preview.setPattern(live, layout()!, findRingSize(live.ringSizes[0]));
      }
    };
    colorInput.onchange = () => {
      lastPaletteSig = "";
      const cur = current();
      const before = cur.palette[i];
      // the shopping list buys by name, so a recolored swatch takes the name of the nearest ring actually sold;
      // the shade picked stays as drawn
      const sizes = sheetRingSizes(cur);
      const ring = nearestStockedColor(colorInput.value, sizes, inferColorMetal(before, cur.defaultMetal));
      if (!ring) {
        updateColor(i, { hex: colorInput.value });
        setStatus(`No ${getMetal(inferColorMetal(before, cur.defaultMetal)).label} rings are sold in ${sizes.join(" and ")}: ${before.name} is now a custom color to source yourself`, false, true);
        return;
      }
      setPattern(swapPaletteColor(cur, i, { ...ring, hex: colorInput.value }));
      if (ring.name !== before.name) setStatus(`${before.name} → ${ring.name}: the nearest ring sold in ${sizes.join(" and ")}. The shopping list now buys ${ring.name}.`, false, true);
    };

    const swap = el("button", {
      type: "button",
      className: "ghost-btn swatch-swap-btn",
      textContent: "Swap",
      title: `Swap ${c.name} for another ring color. Every ${c.name} ring changes, and so does the shopping list.`,
    });
    swap.setAttribute("aria-label", `Swap ${c.name} for another ring color`);
    swap.onclick = (e) => {
      e.stopPropagation();
      const cur = current();
      openRingColorPicker({
        title: `Swap ${c.name}`,
        ringSize: sheetRingSizes(cur),
        // a plain "Silver" reads as bright aluminum; open on the sheet's metal so the full color range shows
        metal: c.metal ?? cur.defaultMetal ?? "anodized-aluminum",
        current: c,
        onPick: (ring) => {
          const now = current();
          const at = now.palette.findIndex((x) => colorKey(x) === colorKey(c));
          if (at < 0) return;
          const used = countAllRings(now).get(at) ?? 0;
          const merged = now.palette.some((x, j) => j !== at && colorKey(x) === colorKey(ring));
          lastPaletteSig = "";
          lastPaletteLen = 0;
          const next = swapPaletteColor(now, at, ring);
          state.color = Math.min(state.color, next.palette.length - 1);
          setPattern(next);
          setStatus(`Swapped ${c.name} for ${ring.name}${used ? ` (${used.toLocaleString()} rings)` : ""}${merged ? `, merged with the ${ring.name} already in your palette` : ""}`, false, true);
        },
      });
    };

    const del = el("button", {
      type: "button",
      className: "del",
      textContent: "×",
      title: p.palette.length <= 1 ? "At least one color is required" : `Remove ${c.name}`,
      disabled: p.palette.length <= 1,
    });
    del.setAttribute("aria-label", `Remove ${c.name}`);
    del.onclick = (e) => {
      e.stopPropagation();
      const cur = current();
      if (cur.palette.length <= 1) return;
      const usedCount = countAllRings(cur).get(i) ?? 0;
      const palette = cur.palette.filter((_, j) => j !== i);
      if (state.color === i) state.color = 0;
      else if (state.color > i) state.color--;
      lastPaletteSig = "";
      lastPaletteLen = 0;
      setPattern({ ...remapColors(cur, (r) => (r === EMPTY ? r : r === i ? 0 : r > i ? r - 1 : r)), palette });
      if (usedCount > 0) {
        setStatus(`Removed ${c.name} (${usedCount.toLocaleString()} rings reassigned)`, false, true);
      }
    };

    row.append(selectBtn, name, colorInput, swap, del);
    box.append(row);
  });

  const gap = el("div", {
    className: "swatch-row gap-row" + (state.color === EMPTY ? " active" : ""),
    title: "Paint with this (or press E) to remove rings for cut-outs and shaped edges",
  });
  gap.dataset.colorIndex = String(EMPTY);
  gap.append(el("span", { className: "gap-chip", textContent: "E" }), el("span", { textContent: "No ring (cut-out gap)" }));
  gap.onclick = () => selectColor(EMPTY, true);
  box.append(gap);
}

export function initPalettePanel(opts: PaletteHooks): void {
  hooks = opts;

  // Populate Known Ring Colors metal filter
  const catMetal = document.getElementById("catalog-metal") as HTMLSelectElement | null;
  if (catMetal) {
    catMetal.replaceChildren();
    for (const m of METALS) {
      catMetal.append(el("option", { value: m.id, textContent: `${m.label} (${m.densityGcm3} g/cm³)` }));
    }
    catMetal.append(el("option", { value: "all", textContent: "All metals" }));
    catMetal.value = catalogMetalFilter;
    catMetal.onchange = () => {
      catalogMetalFilter = catMetal.value as MetalId | "all";
      renderKnownColorsBrowser();
    };
  }
  const catOnly = document.getElementById("catalog-only-stocked") as HTMLInputElement | null;
  if (catOnly) {
    catOnly.checked = catalogOnlyStocked;
    catOnly.onchange = () => {
      catalogOnlyStocked = catOnly.checked;
      renderKnownColorsBrowser();
    };
  }

  $("btn-add-color").onclick = () => {
    const p = current();
    const hex = NEW_COLOR_CYCLE[p.palette.length % NEW_COLOR_CYCLE.length];
    state.color = p.palette.length;
    lastPaletteSig = "";
    lastPaletteLen = 0;
    setPattern({ ...p, palette: [...p.palette, { name: `color ${p.palette.length + 1}`, hex }] });
  };

  $("btn-reset-palette").onclick = () => {
    const p = current();
    const used = usedColors(p);
    const keep = p.palette.map((_, i) => i).filter((i) => used.has(i));
    if (!keep.length) keep.push(0);
    const removed = p.palette.length - keep.length;
    if (!removed) return void setStatus("Every palette color is in use");
    state.color = Math.max(0, keep.indexOf(state.color));
    lastPaletteSig = "";
    lastPaletteLen = 0;
    setPattern({ ...remapColors(p, (r) => (r === EMPTY ? EMPTY : keep.indexOf(r))), palette: keep.map((i) => p.palette[i]) });
    setStatus(`Removed ${removed} unused color${removed === 1 ? "" : "s"}`, false, true);
  };

  $("btn-fill-sheet").onclick = () => {
    const p = current();
    const unique = new Set([...p.rings, ...(p.smallRings ?? [])]);
    const label = state.color === EMPTY ? "gaps" : p.palette[state.color]?.name ?? "active color";
    // Protect against accidental wipe of finished artwork
    if (unique.size > 1 && !window.confirm(`Fill the entire ${p.cols} × ${p.rows} sheet with ${label}? (You can Undo afterward.)`)) {
      return;
    }
    setPattern(fillSheet(p, state.color, state.color !== EMPTY && !state.lockGaps));
    setStatus(`Filled sheet with ${label}`, false, true);
  };

  onRefresh(() => renderPalette());
  onRefresh(renderKnownColorsBrowser);
  onRefresh(renderBrush);
  renderPalette(true);
  renderKnownColorsBrowser();
  renderBrush();
}
