// Materials tab, the switcher between the user's design and a suggested draft, and setup for the other side panels.
import { inferColorMetal } from "../core/catalog.ts";
import { patternStats, rowChartText, sizeRangeText } from "../core/counts.ts";
import { lengthUnits, weightTexts } from "./units.ts";
import { analyzeTopology } from "../core/edit.ts";
import { getMetal, isPreciousMetal } from "../core/metals.ts";
import { $, el } from "./dom.ts";
import { initPalettePanel } from "./palette-panel.ts";
import { initShoppingPanel, renderShopping } from "./shopping-panel.ts";
import { adoptClaude, current, discardClaude, layout, notifyMetaChange, onRefresh, setStatus, showDraft, state } from "./state.ts";
import { initWeavePanel, renderWeaveGuide } from "./weave-panel.ts";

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
  const usedMetalIds = [...new Set(s.groups.flatMap((g) => g.colors).map((c) => inferColorMetal(p.palette[c.index], p.defaultMetal)))];
  const allPrecious = usedMetalIds.length > 0 && usedMetalIds.every((m) => isPreciousMetal(m));
  const [weightMain, weightSub] = weightTexts(s.weightGrams, allPrecious);
  addCard("Total Rings", s.total.toLocaleString(), s.groups.length > 1
    ? `${s.groups[0].total.toLocaleString()} large + ${s.groups[1].total.toLocaleString()} small`
    : `${p.cols} × ${p.rows} grid`);
  const unbroken = (t: string) => t.replaceAll("–", "–\u2060").replace(/ (?=in|cm|×)/g, "\u00a0"); // wrap only after ×
  const [lenMain, lenSub] = lengthUnits();
  addCard("Est. Size", unbroken(sizeRangeText(p, state.layouts!, lenMain)), unbroken(sizeRangeText(p, state.layouts!, lenSub)));
  addCard("Est. Weight", weightMain, weightSub);
  addCard("Est. Time", s.hours === undefined ? "—" : `${s.hours.toFixed(1)} hrs`, s.hours === undefined ? "set speed below" : `@ ${state.ringsPerHour}/hr`);

  const cost = el("div", { className: "metric-card wide", id: "stats-cost" });
  cards.append(cost);

  const weightNote = document.getElementById("weight-metal-note");
  if (weightNote) {
    const usedMetals = usedMetalIds.map((m) => getMetal(m).label);
    weightNote.textContent = `Size runs from fully compressed to fully stretched. Weight is for ${usedMetals.length ? usedMetals.join(", ") : getMetal(p.defaultMetal).label}.`;
  }

  // Cut-out / Gap physical buildability topology check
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
  for (const g of s.groups) {
    if (g.label) {
      const sub = table.insertRow();
      sub.className = "counts-size-row";
      const cell = sub.insertCell();
      cell.colSpan = 2;
      cell.textContent = `${g.label} · ${g.ringSize}`;
    }
    for (const c of g.colors) {
      const tr = table.insertRow();
      const dot = el("span", { className: "dot" });
      dot.style.background = c.hex;
      const finish = tr.insertCell();
      finish.append(dot, c.name);
      const material = p.palette[c.index]?.material;
      if (material?.ringSize === g.ringSize) {
        finish.append(el("a", { className: "sku", href: material.url, target: "_blank", rel: "noopener noreferrer", textContent: material.sku, title: material.supplier }));
      }
      const need = spare > 0 ? Math.ceil(c.count * (1 + spare / 100)) : c.count;
      tr.insertCell().textContent = need.toLocaleString();
    }
  }

  $("rows").textContent = rowChartText(p);
  renderShopping(p, s.groups);
  renderWeaveGuide(p);
}

function renderDrafts(): void {
  $("drafts").hidden = !state.docs.claude;
  $("view-mine").classList.toggle("active", state.view === "mine");
  $("view-claude").classList.toggle("active", state.view === "claude");
  ($("btn-undo") as HTMLButtonElement).disabled = !state.docs[state.view]?.past.length;
  ($("btn-redo") as HTMLButtonElement).disabled = !state.docs[state.view]?.future.length;
}

export function initSidePanels(opts: Parameters<typeof initPalettePanel>[0] & Parameters<typeof initWeavePanel>[0]): void {
  initPalettePanel(opts);
  initShoppingPanel();
  initWeavePanel(opts);

  // Spare % selector
  ($("spare-pct") as HTMLSelectElement).onchange = (e) => {
    state.sparePct = Number((e.target as HTMLSelectElement).value) || 0;
    renderStats();
  };

  // Weaving speed: save right away, including when it is cleared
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

  onRefresh(renderStats);
  onRefresh(renderDrafts);
}
