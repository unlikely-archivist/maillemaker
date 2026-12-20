// Weave tab: the row checklist, and the bar that steps through one row at a time.
import { rowChart, rowJoins, type RowRun } from "../core/counts.ts";
import { isJapanese } from "../core/japanese.ts";
import { EMPTY } from "../core/pattern.ts";
import { $, el } from "./dom.ts";
import type { Preview } from "./preview.ts";
import { current, notifyMetaChange, state } from "./state.ts";

interface WeaveHooks {
  preview: Preview;
  onEnterBuildMode: () => void;
}

let hooks: WeaveHooks | null = null;
let lastRowCount = 0;

function setActiveBuildRow(row: number | null): void {
  const p = current();
  state.highlightedRow = row !== null && row >= 0 && row < p.rows ? row : null;
  hooks?.preview.setHighlightedRow(state.highlightedRow);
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
  runsEl.append(...runChips(p, rows[r], "build-run-pill"));
  if (isJapanese(p)) {
    for (const line of joinLines(p, r, "build-run-pill")) runsEl.append(line);
  }
}

/** Color chips for runs of rings; small rings get a bar-shaped dot. */
function runChips(p: ReturnType<typeof current>, runs: RowRun[], className: string, small = false): HTMLElement[] {
  return runs.map((run) => {
    const dot = el("span", { className: "dot" + (run.color === EMPTY ? " is-gap" : "") + (small ? " small-dot" : "") });
    if (run.color !== EMPTY) dot.style.background = p.palette[run.color]?.hex ?? "#f0f";
    const label = run.color === EMPTY ? (small ? "left out" : "gap") : p.palette[run.color]?.name ?? String(run.color);
    return el("span", { className }, dot, `${run.length} ${label}`);
  });
}

/** Japanese weaves: the small rings that go with row r, as labeled lines of chips. */
function joinLines(p: ReturnType<typeof current>, r: number, className: string): HTMLElement[] {
  if (!isJapanese(p)) return [];
  const { side, down } = rowJoins(p, r);
  const out: HTMLElement[] = [];
  if (side.length) out.push(el("div", { className: "join-line" }, el("span", { className: "join-label", textContent: "small, across:" }), ...runChips(p, side, className, true)));
  if (down.length) out.push(el("div", { className: "join-line" }, el("span", { className: "join-label", textContent: `small, for row ${r + 2}:` }), ...runChips(p, down, className, true)));
  return out;
}

export function renderWeaveGuide(p: ReturnType<typeof current>): void {
  if (p.rows !== lastRowCount) {
    if (lastRowCount > 0) {
      for (const r of [...state.completedRows]) if (r >= p.rows) state.completedRows.delete(r);
    }
    lastRowCount = p.rows;
    if (state.highlightedRow !== null && state.highlightedRow >= p.rows) {
      state.highlightedRow = null;
      hooks?.preview.setHighlightedRow(null);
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
    const runsBox = el("div", { className: "weave-runs" }, ...runChips(p, runs, "run-chip"), ...joinLines(p, r, "run-chip"));
    item.onclick = () => {
      const next = state.highlightedRow === r ? null : r;
      setActiveBuildRow(next);
      if (next !== null) hooks?.onEnterBuildMode();
    };
    item.append(cb, num, runsBox);
    container.append(item);
  });

  renderBuildModeBar(p, rows);
}

export function initWeavePanel(opts: WeaveHooks): void {
  hooks = opts;

  $("btn-reset-weave").onclick = () => {
    state.completedRows.clear();
    state.highlightedRow = null;
    hooks?.preview.setHighlightedRow(null);
    notifyMetaChange();
    renderWeaveGuide(current());
  };

  // Focused Build Mode Bar controls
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
      hooks?.preview.setHighlightedRow(state.highlightedRow);
    }
    notifyMetaChange();
    renderWeaveGuide(current());
  };
  $("build-exit").onclick = () => setActiveBuildRow(null);
}
