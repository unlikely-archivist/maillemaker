// A dialog listing the ring colors suppliers sell, for swapping one color for another.
import { getSupplier, knownColorsForSizes } from "../core/catalog.ts";
import { getMetal, METALS, type MetalId } from "../core/metals.ts";
import type { PaletteColor } from "../core/pattern.ts";
import { el } from "./dom.ts";

export interface RingColorPickerOptions {
  title: string;
  /** One size, or a sheet's large and small sizes: then "stocked" means sold in both. */
  ringSize: string | string[];
  metal: MetalId;
  /** Shown as the color being replaced, and marked in the list. */
  current?: PaletteColor;
  /** Optional extra button, e.g. to undo an earlier swap. */
  reset?: { label: string; onReset: () => void };
  onPick: (color: PaletteColor) => void;
}

let dlg: HTMLDialogElement | null = null;

function dialog(): HTMLDialogElement {
  if (dlg) return dlg;
  dlg = el("dialog", { className: "studio-dialog ring-picker-dialog", id: "modal-ring-picker" });
  dlg.setAttribute("aria-labelledby", "ring-picker-title");
  document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg!.close(); }); // click on the backdrop
  return dlg;
}

export function openRingColorPicker(opts: RingColorPickerOptions): void {
  const d = dialog();
  let metal: MetalId | "all" = opts.metal;
  let onlyStocked = true;

  const close = el("button", { type: "button", className: "icon-btn", textContent: "×" });
  close.setAttribute("aria-label", "Close");
  close.onclick = () => d.close();
  const head = el("div", { className: "dialog-head" }, el("h3", { id: "ring-picker-title", textContent: opts.title }), close);

  const metalSelect = el("select", { id: "ring-picker-metal" });
  for (const m of METALS) metalSelect.append(el("option", { value: m.id, textContent: m.label }));
  metalSelect.append(el("option", { value: "all", textContent: "All metals" }));
  metalSelect.value = metal;
  metalSelect.setAttribute("aria-label", "Metal");
  const stockedBox = el("input", { type: "checkbox", checked: true, id: "ring-picker-stocked" });
  const grid = el("div", { className: "catalog-swatches ring-picker-grid" });
  const count = el("span", { className: "mono-val" });

  const sizes = Array.isArray(opts.ringSize) ? opts.ringSize : [opts.ringSize];
  const sizesText = sizes.join(" and ");
  // with two sizes, name them by role so the short tag fits on a swatch
  const sizeName = (size: string) => (sizes.length > 1 ? (size === sizes[0] ? "large" : "small") : size);
  const render = () => {
    const entries = knownColorsForSizes(sizes, metal).filter((e) => !onlyStocked || e.soldIn.length === sizes.length);
    count.textContent = `${entries.length} shown`;
    grid.replaceChildren();
    if (!entries.length) {
      grid.append(el("div", { className: "hint", textContent: `No ${metal === "all" ? "" : getMetal(metal).label + " "}colors recorded in ${sizesText}. Untick the box to see other sizes.` }));
      return;
    }
    for (const entry of entries) {
      const stocked = entry.soldIn.length === sizes.length;
      const partly = !stocked && entry.soldIn.length > 0;
      const sups = (stocked ? entry.suppliersInSize : entry.suppliersAnySize).map((id) => getSupplier(id)?.short ?? id.toUpperCase()).slice(0, 4);
      const isCurrent = opts.current?.catalogColor === entry.name && (opts.current.metal ?? entry.metal) === entry.metal;
      const btn = el("button", {
        type: "button",
        className: "cat-swatch" + (isCurrent ? " in-palette" : "") + (stocked ? "" : " not-in-size"),
        title: `${entry.name} (${getMetal(entry.metal).label})\n${stocked ? `Sold in ${sizesText}: ${sups.join(", ")}` : partly ? `Only sold in ${entry.soldIn.join(" and ")}` : `Not recorded in ${sizesText}`}`,
      });
      const dot = el("span", { className: "cat-dot" });
      dot.style.background = entry.hex;
      btn.append(dot, el("span", { className: "cat-info" },
        el("span", { className: "cat-name", textContent: entry.name }),
        el("span", { className: "cat-sups", textContent: stocked ? sups.join("·") : partly ? `${entry.soldIn.map(sizeName).join(", ")} only` : "other sizes" }),
      ));
      btn.onclick = () => {
        d.close();
        opts.onPick({ name: entry.name, hex: entry.hex, metal: entry.metal, catalogColor: entry.name });
      };
      grid.append(btn);
    }
  };
  metalSelect.onchange = () => { metal = metalSelect.value as MetalId | "all"; render(); };
  stockedBox.onchange = () => { onlyStocked = stockedBox.checked; render(); };

  const body = el("div", { className: "dialog-body" });
  if (opts.current) {
    const dot = el("span", { className: "dot" });
    dot.style.background = opts.current.hex;
    body.append(
      el("div", { className: "ring-picker-current" }, el("span", { textContent: "Replacing" }), el("span", { className: "imp-swatch-chip" }, dot, opts.current.name)),
      el("p", { className: "hint ring-picker-note", textContent: "Every ring in that color changes, and so does the shopping list." }),
    );
  }
  body.append(
    el("label", { className: "field" }, "Metal", metalSelect),
    el("div", { className: "field-row spaced-sm" },
      el("label", { className: "checkbox-field" }, stockedBox, el("span", { textContent: `Only colors sold in ${sizes.length > 1 ? "both ring sizes" : sizesText}` })),
      count,
    ),
    grid,
  );
  const foot = el("div", { className: "dialog-foot" });
  const cancel = el("button", { type: "button", className: "subtle-btn", textContent: "Cancel" });
  cancel.onclick = () => d.close();
  foot.append(cancel);
  if (opts.reset) {
    const reset = el("button", { type: "button", className: "ghost-btn", textContent: opts.reset.label });
    const { onReset } = opts.reset;
    reset.onclick = () => { d.close(); onReset(); };
    foot.append(reset);
  }
  body.append(foot);

  d.replaceChildren(head, body);
  render();
  if (!d.open) d.showModal();
}
