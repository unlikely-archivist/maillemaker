// Zero-glitch palette editor, Known Ring Colors browser, numbered toolbar swatches, materials + topology checker, Shopping List & Cost Breakdown, Focused Build Mode bar, and draft switcher.
import {
  buildShoppingPlan,
  formatMoney,
  getSupplier,
  inferColorMetal,
  knownColorsFor,
  offerKey,
  offersForColor,
  SUPPLIER_CATALOG,
  type ShoppingPlan,
} from "../core/catalog.ts";
import { patternStats, rowChart, rowChartText, sizeRangeText } from "../core/counts.ts";
import { analyzeTopology, fillSheet } from "../core/edit.ts";
import { getMetal, isPreciousMetal, METALS, type MetalId } from "../core/metals.ts";
import { EMPTY, type PaletteColor } from "../core/pattern.ts";
import { findRingSize, RING_SIZES, ringSizeId } from "../core/ring-sizes.ts";
import type { Preview } from "./preview.ts";
import { adoptClaude, current, discardClaude, layout, notifyMetaChange, onRefresh, setPattern, setStatus, showDraft, state } from "./state.ts";

const $ = (id: string) => document.getElementById(id)!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  if (kids.length) node.append(...kids);
  return node;
}

const NEW_COLOR_CYCLE = ["#1c4ec4", "#1c7a32", "#6c2eb8", "#d85a8c", "#147c7e", "#50545c", "#c89b28", "#f0f0ee"];

let previewRef: Preview | null = null;
let onSelectToolCallback: ((tool: "brush" | "eraser") => void) | null = null;
let onOpenColorsTabCallback: (() => void) | null = null;
let onEnterBuildModeCallback: (() => void) | null = null;
let lastRowCount = 0;
let lastPaletteSig = "";
let lastPaletteLen = 0;
let catalogMetalFilter: MetalId | "all" = "anodized-aluminum";
let catalogOnlyStocked = true;
let lastShoppingPlan: ShoppingPlan | null = null;

export function registerSidePanelHooks(opts: {
  preview: Preview;
  onSelectTool: (tool: "brush" | "eraser") => void;
  onOpenColorsTab: () => void;
  onEnterBuildMode: () => void;
}): void {
  previewRef = opts.preview;
  onSelectToolCallback = opts.onSelectTool;
  onOpenColorsTabCallback = opts.onOpenColorsTab;
  onEnterBuildModeCallback = opts.onEnterBuildMode;
}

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

/** Smooth in-place active color update — NEVER rebuilds DOM so native color pickers and inputs never glitch! */
export function selectColor(i: number, switchTool = false): void {
  state.color = i;
  if (switchTool) {
    if (i === EMPTY) onSelectToolCallback?.("eraser");
    else if (state.tool === "eraser" || state.tool === "pick") onSelectToolCallback?.("brush");
  }
  syncActiveSwatchClasses();
  renderBrush();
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
  const ringSize = p.ringSizes[0];
  const entries = knownColorsFor(ringSize, catalogMetalFilter);
  const filtered = catalogOnlyStocked ? entries.filter((e) => e.suppliersInSize.length > 0) : entries;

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
    const stocked = entry.suppliersInSize.length > 0;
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
          ? `Stocked in ${ringSize}: ${supList.join(", ")}`
          : `Not recorded in ${ringSize} — carried in other sizes by: ${supList.join(", ")}`
      }${inPaletteIdx >= 0 ? "\nAlready in palette — click to select" : "\nClick to add to palette"}`,
    });
    const dot = el("span", { className: "cat-dot" });
    dot.style.background = entry.hex;
    const info = el("span", { className: "cat-info" },
      el("span", { className: "cat-name", textContent: entry.name }),
      el("span", { className: "cat-sups", textContent: stocked ? supList.join("·") : `other sizes` }),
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
  addBtn.onclick = () => onOpenColorsTabCallback?.();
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
      if (previewRef && layout()) {
        const live = { ...current(), palette: current().palette.map((x, j) => (j === i ? { ...x, hex } : x)) };
        previewRef.setPattern(live, layout()!, findRingSize(live.ringSizes[0]));
      }
    };
    colorInput.onchange = () => {
      lastPaletteSig = "";
      updateColor(i, { hex: colorInput.value });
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
      const usedCount = cur.rings.filter((r) => r === i).length;
      const palette = cur.palette.filter((_, j) => j !== i);
      const rings = cur.rings.map((r) => (r === EMPTY ? r : r === i ? 0 : r > i ? r - 1 : r));
      if (state.color === i) state.color = 0;
      else if (state.color > i) state.color--;
      lastPaletteSig = "";
      lastPaletteLen = 0;
      setPattern({ ...cur, palette, rings });
      if (usedCount > 0) {
        setStatus(`Removed ${c.name} (${usedCount.toLocaleString()} rings reassigned)`, false, true);
      }
    };

    row.append(selectBtn, name, colorInput, del);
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

function renderStats(): void {
  const p = current(), l = layout();
  if (!l) return;
  const s = patternStats(p, l, state.ringsPerHour);

  const cards = $("stats-cards");
  cards.replaceChildren();
  const addCard = (label: string, val: string, sub?: string) => {
    const card = el("div", { className: "metric-card" },
      el("span", { className: "m-label", textContent: label }),
      el("span", { className: "m-val", textContent: val }),
    );
    if (sub) card.append(el("span", { className: "m-sub", textContent: sub }));
    cards.append(card);
  };
  const usedMetalIds = [...new Set(s.colors.map((c) => inferColorMetal(p.palette[c.index], p.defaultMetal)))];
  const allPrecious = usedMetalIds.length > 0 && usedMetalIds.every((m) => isPreciousMetal(m));
  const ozSub = allPrecious
    ? `${(s.weightGrams / 31.1035).toFixed(2)} troy oz`
    : `${(s.weightGrams / 28.3495).toFixed(1)} oz`;
  addCard("Total Rings", s.total.toLocaleString(), `${p.cols} × ${p.rows} grid`);
  const unbroken = (t: string) => t.replaceAll("–", "–\u2060").replace(/ (?=in|cm|×)/g, "\u00a0"); // wrap only after ×
  addCard("Est. Size", unbroken(sizeRangeText(p, state.layouts!, "in")), unbroken(sizeRangeText(p, state.layouts!, "cm")));
  addCard("Est. Weight", `${Math.round(s.weightGrams)} g`, ozSub);
  addCard("Est. Time", s.hours === undefined ? "—" : `${s.hours.toFixed(1)} hrs`, s.hours === undefined ? "set speed below" : `@ ${state.ringsPerHour}/hr`);

  const cost = el("div", { className: "metric-card wide", id: "stats-cost" });
  cards.append(cost);

  const weightNote = document.getElementById("weight-metal-note");
  if (weightNote) {
    const usedMetals = usedMetalIds.map((m) => getMetal(m).label);
    weightNote.textContent = `Size runs from fully compressed to fully stretched. Weight is for ${usedMetals.length ? usedMetals.join(", ") : getMetal(p.defaultMetal).label}.`;
  }

  // Cut-out / Gap physical buildability topology check (MM-10)
  const topoEl = document.getElementById("topology-status");
  if (topoEl) {
    const topo = analyzeTopology(p);
    if (!topo.hasGaps) {
      topoEl.hidden = true;
    } else {
      topoEl.hidden = false;
      const issues: string[] = [];
      if (topo.floatingRings > 0) issues.push(`${topo.floatingRings} unlinked floating ring${topo.floatingRings === 1 ? "" : "s"}`);
      if (topo.pieces > 1) issues.push(`${topo.pieces} disconnected pieces`);
      if (topo.danglingRings > 0 && issues.length === 0) issues.push(`${topo.danglingRings} single-link edge ring${topo.danglingRings === 1 ? "" : "s"}`);
      if (issues.length) {
        topoEl.className = "topology-card warn";
        topoEl.textContent = `⚠ Cut-out check: ${issues.join(" · ")}.`;
      } else {
        topoEl.className = "topology-card";
        topoEl.textContent = "✓ Cut-out check: all rings interlocked (1 solid piece).";
      }
    }
  }

  const spare = state.sparePct;
  const table = $("counts") as HTMLTableElement;
  table.replaceChildren();
  const head = table.insertRow();
  for (const t of ["Color", spare > 0 ? `Need (+${spare}%)` : "Rings"]) head.append(el("th", { textContent: t }));
  for (const c of s.colors) {
    const tr = table.insertRow();
    const dot = el("span", { className: "dot" });
    dot.style.background = c.hex;
    const finish = tr.insertCell();
    finish.append(dot, c.name);
    const material = p.palette[c.index]?.material;
    if (material?.ringSize === p.ringSizes[0]) {
      finish.append(el("a", { className: "sku", href: material.url, target: "_blank", rel: "noopener noreferrer", textContent: material.sku, title: material.supplier }));
    }
    const need = spare > 0 ? Math.ceil(c.count * (1 + spare / 100)) : c.count;
    tr.insertCell().textContent = need.toLocaleString();
  }

  $("rows").textContent = rowChartText(p);
  renderShopping(p, s.colors);
  renderWeaveGuide(p);
}

function formatPackLabel(packType: "rings" | "oz" | "ozt", packQty: number, ringsPerPack: number, est: boolean): string {
  const approx = est ? "≈" : "";
  if (packType === "ozt") return `${packQty} troy oz (${approx}${ringsPerPack}r)`;
  if (packType === "oz") return `${packQty} oz (${approx}${ringsPerPack}r)`;
  return `bag of ${ringsPerPack}r`;
}

function shoppingListText(plan: ShoppingPlan): string {
  const lines: string[] = [
    `${state.projectName || "Untitled Inlay"} — Maillemaker Shopping List`,
    `Ring size: ${plan.ringSize}${state.sparePct > 0 ? ` (+${state.sparePct}% spare included)` : ""}`,
    `Est. total: ~${formatMoney(plan.estimatedTotalUsd, "USD")} USD${plan.hasUnpricedItems ? " (plus unpriced/custom items)" : ""} · ${plan.totalPacks} packs across ${plan.supplierCount} supplier${plan.supplierCount === 1 ? "" : "s"}`,
    `Catalog snapshot: ${SUPPLIER_CATALOG.scrapedAt} (prices & stock are estimates; verify on supplier site)`,
    "",
  ];
  for (const g of plan.bySupplier) {
    lines.push(`=== ${g.supplierName} (${g.region}) — ${g.usdSubtotal !== null ? `est. ${formatMoney(g.usdSubtotal, "USD")}` : "check site"} ===`);
    for (const item of g.items) {
      const o = item.selectedOffer!;
      const packStr = formatPackLabel(o.packType, o.packQty, o.ringsPerPack, o.ringsPerPackEstimated);
      const costStr = item.estimatedNativeCost !== null ? formatMoney(item.estimatedNativeCost, item.currency) : "check site";
      const matchTag = o.match === "exact" ? "" : ` [${o.supplierSize}]`;
      lines.push(`  - ${item.name} (${getMetal(item.metal).label}): need ${item.ringsToBuy.toLocaleString()}r -> ${item.packsNeeded} × ${packStr} = ${costStr}${matchTag}`);
      lines.push(`    ${o.url}`);
    }
    lines.push("");
  }
  if (plan.unmatched.length) {
    lines.push("=== Custom / Source Separately ===");
    for (const item of plan.unmatched) {
      lines.push(`  - ${item.name} (${getMetal(item.metal).label}): need ${item.ringsToBuy.toLocaleString()} rings in ${plan.ringSize}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function renderShopping(p: ReturnType<typeof current>, colorCounts: ReturnType<typeof patternStats>["colors"]): void {
  const sumCards = document.getElementById("shop-summary-cards");
  const metaEl = document.getElementById("shop-meta");
  const colorListEl = document.getElementById("shop-color-list");
  const supGroupsEl = document.getElementById("shop-supplier-groups");
  const extraEl = document.getElementById("shop-extra-notes");
  if (!sumCards || !colorListEl || !supGroupsEl || !extraEl) return;

  const plan = buildShoppingPlan(p, colorCounts, {
    sparePct: state.sparePct,
    defaultMetal: p.defaultMetal,
    preferredOffers: state.preferredOffers,
    priceOverrides: state.priceOverrides,
  });
  lastShoppingPlan = plan;

  const costText = plan.totalRingsToBuy === 0
    ? "$0.00"
    : `~${formatMoney(plan.estimatedTotalUsd, "USD")}${plan.hasUnpricedItems ? "+" : ""}`;
  document.getElementById("stats-cost")?.replaceChildren(
    el("span", { className: "m-label", textContent: "Est. Cost" }),
    el("span", { className: "m-val", textContent: costText }),
    el("span", { className: "m-sub", textContent: plan.unmatched.length
      ? `missing ${plan.unmatched.length} color${plan.unmatched.length === 1 ? "" : "s"} not sold in this size`
      : `${plan.totalPacks} pack${plan.totalPacks === 1 ? "" : "s"}, before shipping & tax` }),
  );

  sumCards.replaceChildren();
  const addCard = (label: string, val: string, sub?: string) => {
    const card = el("div", { className: "metric-card" },
      el("span", { className: "m-label", textContent: label }),
      el("span", { className: "m-val", textContent: val }),
    );
    if (sub) card.append(el("span", { className: "m-sub", textContent: sub }));
    sumCards.append(card);
  };
  addCard(
    "Est. Cost",
    costText,
    "excl. shipping & tax",
  );
  const orderedRings = plan.lines.reduce((s, l) => s + (l.selectedOffer ? l.ringsToBuy : 0), 0);
  addCard(
    "Order Plan",
    `${plan.totalPacks} pack${plan.totalPacks === 1 ? "" : "s"}`,
    plan.supplierCount === 0
      ? "no order needed"
      : `${plan.supplierCount} supplier${plan.supplierCount === 1 ? "" : "s"} · ${orderedRings.toLocaleString()}r`,
  );

  if (metaEl) {
    metaEl.textContent = `Live catalog (${SUPPLIER_CATALOG.suppliers.length} suppliers, scraped ${SUPPLIER_CATALOG.scrapedAt}). Mixing suppliers is totally fine — pick your favorite shop per color below.`;
  }

  // Per-color supplier & custom price selector
  colorListEl.replaceChildren();
  for (const item of plan.lines) {
    const row = el("div", { className: "shop-item-card" });
    const dot = el("span", { className: "dot" });
    dot.style.background = item.hex;
    const head = el("div", { className: "shop-item-head" },
      el("div", { className: "shop-item-title" }, dot, el("strong", { textContent: item.name }), el("span", { className: "metal-tag", textContent: getMetal(item.metal).shortLabel })),
      el("span", {
        className: "mono-val",
        textContent: `Buy ${item.ringsToBuy.toLocaleString()}r`,
      }),
    );
    row.append(head);

    if (item.offers.length === 0) {
      row.append(
        el("div", {
          className: "shop-item-sub warn-text",
          textContent: `Not found in catalog for ${plan.ringSize}. You can still design with it or check nearby sizes in the Sheet tab.`,
        }),
      );
      colorListEl.append(row);
      continue;
    }

    const controls = el("div", { className: "shop-item-controls" });
    const sel = el("select", { title: `Supplier for ${item.name}` });
    sel.setAttribute("aria-label", `Supplier for ${item.name}`);
    for (const o of item.offers) {
      const sup = getSupplier(o.supplier);
      const priceTxt = o.price !== null ? formatMoney(o.price, o.currency) : "check site";
      const matchTxt = o.match === "exact" ? "" : ` [${o.supplierSize}]`;
      const finishTxt = o.finish && o.finish !== "bare" && o.finish !== "shiny" ? ` (${o.finish})` : "";
      const shortPack = o.packType === "rings" ? `${o.ringsPerPack}r` : formatPackLabel(o.packType, o.packQty, o.ringsPerPack, o.ringsPerPackEstimated);
      const opt = el("option", {
        value: offerKey(o),
        textContent: `${sup?.short ?? o.supplier.toUpperCase()}${finishTxt} · ${priceTxt}/${shortPack}${matchTxt}`,
      });
      if (item.selectedOffer === o) opt.selected = true;
      sel.append(opt);
    }
    sel.onchange = () => {
      state.preferredOffers[item.colorIndex] = sel.value;
      renderShopping(current(), patternStats(current(), layout()!, state.ringsPerHour).colors);
    };

    const customPrice = el("input", {
      type: "number",
      min: "0",
      step: "0.01",
      className: "shop-price-override",
      placeholder: "$/pk",
      title: "Optional custom USD price per pack",
      value: item.packPriceOverride !== undefined ? String(item.packPriceOverride) : "",
    });
    customPrice.setAttribute("aria-label", `Custom USD pack price for ${item.name}`);
    customPrice.onchange = () => {
      const raw = customPrice.value.trim();
      if (raw === "") delete state.priceOverrides[item.colorIndex];
      else state.priceOverrides[item.colorIndex] = Math.max(0, Number(raw));
      renderShopping(current(), patternStats(current(), layout()!, state.ringsPerHour).colors);
    };
    controls.append(sel, customPrice);
    row.append(controls);

    const o = item.selectedOffer!;
    const subParts: string[] = [
      `${item.packsNeeded} × ${formatPackLabel(o.packType, o.packQty, o.ringsPerPack, o.ringsPerPackEstimated)}`,
      item.estimatedNativeCost !== null
        ? `${formatMoney(item.estimatedNativeCost, item.currency)}${item.currency !== "USD" && item.estimatedUsdCost !== null ? ` (≈${formatMoney(item.estimatedUsdCost, "USD")})` : ""}`
        : "check price on site",
    ];
    if (o.match !== "exact") subParts.push(`close match: ${o.supplierSize}`);
    row.append(el("div", { className: "shop-item-sub", textContent: subParts.join(" · ") }));
    colorListEl.append(row);
  }

  // Grouped by Supplier order cards
  supGroupsEl.replaceChildren();
  if (plan.bySupplier.length === 0) {
    supGroupsEl.append(
      el("p", {
        className: "hint",
        textContent: "No catalog listings matched for this ring size.",
      }),
    );
  } else {
    for (const g of plan.bySupplier) {
      const card = el("div", { className: "supplier-order-card" });
      const subTxt =
        g.usdSubtotal !== null
          ? g.currency !== "USD" && g.nativeSubtotal !== null
            ? `${formatMoney(g.nativeSubtotal, g.currency)} (≈${formatMoney(g.usdSubtotal, "USD")})`
            : formatMoney(g.usdSubtotal, "USD")
          : "check site";
      card.append(
        el("div", { className: "supplier-order-head" },
          el("div", {},
            el("strong", { textContent: g.supplierName }),
            el("span", { className: "supplier-region", textContent: ` · ${g.region}` }),
          ),
          el("span", { className: "mono-val", textContent: subTxt }),
        ),
      );
      for (const item of g.items) {
        const o = item.selectedOffer!;
        const dot = el("span", { className: "dot" });
        dot.style.background = item.hex;
        const lineEl = el("div", { className: "supplier-order-line" },
          el("span", { className: "sol-name" }, dot, `${item.name} × ${item.packsNeeded}`),
          el("a", {
            className: "sol-link",
            href: o.url,
            target: "_blank",
            rel: "noopener noreferrer",
            textContent: "Order ↗",
            title: `Open ${g.supplierName} product page (${o.supplierSize})`,
          }),
        );
        card.append(lineEl);
      }
      supGroupsEl.append(card);
    }
  }

  // Extra helpful notes (unmatched custom colors)
  extraEl.replaceChildren();
  if (plan.unmatched.length > 0) {
    const box = el("div", { className: "avail-note spaced-sm" });
    box.textContent = `Custom / separate sourcing (${plan.ringSize}): ${plan.unmatched.map((u) => `${u.name} (${u.ringsToBuy.toLocaleString()}r)`).join(", ")}.`;
    extraEl.append(box);
  }
}

function setActiveBuildRow(row: number | null): void {
  const p = current();
  state.highlightedRow = row !== null && row >= 0 && row < p.rows ? row : null;
  previewRef?.setHighlightedRow(state.highlightedRow);
  renderWeaveGuide(p);
}

function renderBuildModeBar(p: ReturnType<typeof current>, rows: ReturnType<typeof rowChart>): void {
  const bar = document.getElementById("build-bar");
  if (!bar) return;
  const r = state.highlightedRow;
  if (r === null || r < 0 || r >= rows.length) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const isDone = state.completedRows.has(r);
  $("build-bar-row").textContent = `Row ${r + 1} / ${rows.length}${isDone ? " ✓" : ""}`;
  ($("build-prev") as HTMLButtonElement).disabled = r <= 0;
  ($("build-next") as HTMLButtonElement).disabled = r >= rows.length - 1;
  $("build-done").textContent = isDone ? "Uncheck" : "Done ✓";

  const runsEl = $("build-bar-runs");
  runsEl.replaceChildren();
  for (const run of rows[r]) {
    const dot = el("span", { className: "dot" + (run.color === EMPTY ? " is-gap" : "") });
    if (run.color !== EMPTY) dot.style.background = p.palette[run.color]?.hex ?? "#f0f";
    const label = run.color === EMPTY ? "gap" : p.palette[run.color]?.name ?? String(run.color);
    runsEl.append(el("span", { className: "build-run-pill" }, dot, `${run.length} ${label}`));
  }
}

function renderWeaveGuide(p: ReturnType<typeof current>): void {
  if (p.rows !== lastRowCount) {
    if (lastRowCount > 0) {
      for (const r of [...state.completedRows]) if (r >= p.rows) state.completedRows.delete(r);
    }
    lastRowCount = p.rows;
    if (state.highlightedRow !== null && state.highlightedRow >= p.rows) {
      state.highlightedRow = null;
      previewRef?.setHighlightedRow(null);
    }
  }
  const container = $("weave-rows");
  container.replaceChildren();
  const rows = rowChart(p);
  const doneCount = [...state.completedRows].filter((r) => r < rows.length).length;
  $("weave-progress-text").textContent = `${doneCount} / ${rows.length} rows woven`;
  $("weave-progress-fill").style.width = `${rows.length ? Math.round((doneCount / rows.length) * 100) : 0}%`;

  rows.forEach((runs, r) => {
    const isDone = state.completedRows.has(r);
    const isActive = state.highlightedRow === r;
    const item = el("div", { className: "weave-row-item" + (isDone ? " done" : "") + (isActive ? " active" : "") });
    const cb = el("input", { type: "checkbox", checked: isDone, title: `Mark row ${r + 1} woven` });
    cb.setAttribute("aria-label", `Mark row ${r + 1} woven`);
    cb.onclick = (e) => {
      e.stopPropagation();
      if (cb.checked) state.completedRows.add(r);
      else state.completedRows.delete(r);
      notifyMetaChange();
      renderWeaveGuide(current());
    };
    const num = el("span", { className: "weave-row-num", textContent: `R${r + 1}` });
    const runsBox = el("div", { className: "weave-runs" });
    for (const run of runs) {
      const dot = el("span", { className: "dot" + (run.color === EMPTY ? " is-gap" : "") });
      if (run.color !== EMPTY) dot.style.background = p.palette[run.color]?.hex ?? "#f0f";
      const label = run.color === EMPTY ? "gap" : p.palette[run.color]?.name ?? String(run.color);
      runsBox.append(el("span", { className: "run-chip" }, dot, `${run.length} ${label}`));
    }
    item.onclick = () => {
      const next = state.highlightedRow === r ? null : r;
      setActiveBuildRow(next);
      if (next !== null) onEnterBuildModeCallback?.();
    };
    item.append(cb, num, runsBox);
    container.append(item);
  });

  renderBuildModeBar(p, rows);
}

function renderDrafts(): void {
  $("drafts").hidden = !state.docs.claude;
  $("view-mine").classList.toggle("active", state.view === "mine");
  $("view-claude").classList.toggle("active", state.view === "claude");
  ($("btn-undo") as HTMLButtonElement).disabled = !state.docs[state.view]?.past.length;
  ($("btn-redo") as HTMLButtonElement).disabled = !state.docs[state.view]?.future.length;
}

export function initSidePanels(): void {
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

  const copyShopBtn = document.getElementById("btn-copy-shopping");
  if (copyShopBtn) {
    copyShopBtn.onclick = async () => {
      if (!lastShoppingPlan) return;
      const txt = shoppingListText(lastShoppingPlan);
      try {
        await navigator.clipboard.writeText(txt);
        setStatus("Copied shopping list to clipboard");
      } catch {
        setStatus("Could not copy automatically — export Rows .txt or select text", true);
      }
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
    const keep = p.palette.map((_, i) => i).filter((i) => p.rings.includes(i));
    if (!keep.length) keep.push(0);
    const removed = p.palette.length - keep.length;
    if (!removed) return void setStatus("Every palette color is in use");
    state.color = Math.max(0, keep.indexOf(state.color));
    lastPaletteSig = "";
    lastPaletteLen = 0;
    setPattern({ ...p, palette: keep.map((i) => p.palette[i]), rings: p.rings.map((r) => (r === EMPTY ? EMPTY : keep.indexOf(r))) });
    setStatus(`Removed ${removed} unused color${removed === 1 ? "" : "s"}`, false, true);
  };

  $("btn-fill-sheet").onclick = () => {
    const p = current();
    const unique = new Set(p.rings);
    const label = state.color === EMPTY ? "gaps" : p.palette[state.color]?.name ?? "active color";
    // Protect against accidental wipe of finished artwork (MM-03)
    if (unique.size > 1 && !window.confirm(`Fill the entire ${p.cols} × ${p.rows} sheet with ${label}? (You can Undo afterward.)`)) {
      return;
    }
    setPattern(fillSheet(p, state.color, state.color !== EMPTY));
    setStatus(`Filled sheet with ${label}`, false, true);
  };

  $("btn-reset-weave").onclick = () => {
    state.completedRows.clear();
    state.highlightedRow = null;
    previewRef?.setHighlightedRow(null);
    notifyMetaChange();
    renderWeaveGuide(current());
  };

  // Focused Build Mode Bar controls (MM-08)
  $("build-prev").onclick = () => {
    if (state.highlightedRow !== null && state.highlightedRow > 0) setActiveBuildRow(state.highlightedRow - 1);
  };
  $("build-next").onclick = () => {
    if (state.highlightedRow !== null && state.highlightedRow < current().rows - 1) setActiveBuildRow(state.highlightedRow + 1);
  };
  $("build-done").onclick = () => {
    const r = state.highlightedRow;
    if (r === null) return;
    if (state.completedRows.has(r)) {
      state.completedRows.delete(r);
    } else {
      state.completedRows.add(r);
      if (r < current().rows - 1) state.highlightedRow = r + 1;
      previewRef?.setHighlightedRow(state.highlightedRow);
    }
    notifyMetaChange();
    renderWeaveGuide(current());
  };
  $("build-exit").onclick = () => setActiveBuildRow(null);

  // Spare % selector
  ($("spare-pct") as HTMLSelectElement).onchange = (e) => {
    state.sparePct = Number((e.target as HTMLSelectElement).value) || 0;
    renderStats();
  };

  // Weaving speed: ALWAYS persist immediately including clearing to undefined/null (fixes MM-05!)
  const onSpeedChange = (e: Event) => {
    const raw = (e.target as HTMLInputElement).value.trim();
    const v = Number(raw);
    state.ringsPerHour = raw !== "" && v > 0 ? v : undefined;
    renderStats();
    notifyMetaChange();
  };
  ($("rph") as HTMLInputElement).onchange = onSpeedChange;
  ($("rph") as HTMLInputElement).oninput = onSpeedChange;

  $("view-mine").onclick = () => showDraft("mine");
  $("view-claude").onclick = () => showDraft("claude");
  $("btn-adopt").onclick = async () => {
    await adoptClaude();
    setStatus("Kept suggestion", false, true);
  };
  $("btn-discard").onclick = async () => {
    await discardClaude();
    setStatus("Discarded suggestion");
  };

  onRefresh(() => renderPalette());
  onRefresh(renderKnownColorsBrowser);
  onRefresh(renderBrush);
  onRefresh(renderStats);
  onRefresh(renderDrafts);
  renderPalette(true);
  renderKnownColorsBrowser();
  renderBrush();
}
