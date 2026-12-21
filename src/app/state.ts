// App state: user's design and agent draft (each with undo history), solved layouts, dirty state, and change listeners.
import { pickLayout, pickLayout2D, type E41Layout } from "../core/e41-solver.ts";
import type { MirrorMode } from "../core/edit.ts";
import { commit, createHistory, redo, undo, type History } from "../core/history.ts";
import { newPattern, type PaletteColor, type Pattern } from "../core/pattern.ts";
import type { ProjectFile } from "../core/project-file.ts";
import { ensureSmallRings, isJapanese, japaneseLayouts, smallSizeId } from "../core/japanese.ts";
import { findRingSize } from "../core/ring-sizes.ts";
import { getLayouts } from "./layouts.ts";

export type DraftName = "mine" | "claude";
export type Tool = "brush" | "eraser" | "fill" | "pick" | "replace" | "pan" | "image";
export type ViewMode = "3d" | "2d";
export type BackdropMode = "dark" | "slate" | "light";

/** Every new sheet starts as plain silver. */
export const STARTER_PALETTE: PaletteColor[] = [
  { name: "Silver", hex: "#c9ccd1", catalogColor: "Bright Aluminum" },
];

export function resolveLayout(layouts: E41Layout[], p: Pattern): E41Layout | null {
  if (!layouts.length) return null;
  if (p.stretchX !== undefined && p.stretchY !== undefined) {
    return pickLayout2D(layouts, p.stretchX, p.stretchY);
  }
  return pickLayout(layouts, p.relax);
}

export const state = {
  docs: {
    mine: createHistory(
      newPattern({ cols: 20, rows: 20, ringSize: '16 SWG 1/4"', palette: STARTER_PALETTE, background: 0 }),
    ),
    claude: null,
  } as Record<DraftName, History<Pattern> | null>,
  view: "mine" as DraftName,
  projectName: "Untitled Inlay",
  imageRevision: 0, // goes up when the user's tracing image is added, moved or removed
  layouts: null as E41Layout[] | null,
  layoutsFor: "",
  tool: "brush" as Tool,
  brushSize: 1,
  /** Brush, Fill and Replace leave gaps alone, so painting near a cut-out can't bring its rings back. */
  lockGaps: true,
  mirror: "off" as MirrorMode,
  /** Japanese weaves: which rings the brush paints. "both" paints a large ring and every small ring joined to it. */
  paintTarget: "any" as "any" | "large" | "small" | "both",
  color: 0,
  viewMode: "3d" as ViewMode,
  backdrop: "dark" as BackdropMode,
  highlightedRow: null as number | null,
  completedRows: new Set<number>(),
  ringsPerHour: undefined as number | undefined,
  sparePct: 0,
  preferredOffers: {} as Record<string, string>,
  priceOverrides: {} as Record<string, number>,
};

export function projectMetadata() {
  return {
    projectName: state.projectName,
    ringsPerHour: state.ringsPerHour ?? null,
    completedRows: [...state.completedRows].sort((a, b) => a - b),
    sparePct: state.sparePct,
    preferredOffers: state.preferredOffers,
    priceOverrides: state.priceOverrides,
  };
}

// What the last downloaded or opened project file held. A null pattern means the design was never downloaded.
const metaKey = () => JSON.stringify([state.imageRevision, projectMetadata()]);
let savedPattern: Pattern | null = state.docs.mine!.present;
let savedMeta = metaKey();

export function isDirty(): boolean {
  return current("mine") !== savedPattern || metaKey() !== savedMeta;
}
export function markSaved(): void {
  savedPattern = current("mine");
  savedMeta = metaKey();
}
export function markUnsaved(): void {
  savedPattern = null;
}

const listeners: (() => void)[] = [];
export function onRefresh(fn: () => void): void {
  listeners.push(fn);
}

const metaListeners: (() => void)[] = [];
export function onMetaChange(fn: () => void): void {
  metaListeners.push(fn);
}
export function notifyMetaChange(): void {
  for (const fn of metaListeners) fn();
}

/** Autosave a change to the tracing image. The suggested draft's image is never saved, so it doesn't count. */
export function notifyImageChange(): void {
  if (state.view !== "mine") return;
  state.imageRevision++;
  notifyMetaChange();
}

const adoptListeners: (() => void)[] = [];
/** Runs just before the suggested draft replaces the user's design. */
export function onAdopt(fn: () => void): void {
  adoptListeners.push(fn);
}

export function current(draft: DraftName = state.view): Pattern {
  return (state.docs[draft] ?? state.docs.mine)!.present;
}

export function layout(): E41Layout | null {
  return state.layouts ? resolveLayout(state.layouts, current()) : null;
}

let toastTimer = 0;
export function setStatus(text: string, isError = false, withUndo = false): void {
  const el = document.getElementById("status");
  if (el) el.textContent = text;
  const toast = document.getElementById("toast");
  if (!toast) return;
  clearTimeout(toastTimer);
  if (!text) {
    toast.hidden = true;
    return;
  }
  toast.replaceChildren(document.createTextNode(text));
  if (withUndo) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-undo-btn";
    btn.textContent = "Undo";
    btn.onclick = () => {
      undoRedo(false);
      setStatus("Undid last change");
    };
    toast.append(btn);
  }
  toast.classList.toggle("error", isError);
  toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, isError ? 5000 : withUndo ? 4500 : 2400);
}

let layoutReqSeq = 0;
/** Valid spacings for a sheet: E4-1 solved for its ring size, or a Japanese weave's large-ring grid for its two sizes. */
export async function ensureLayouts(target: string | Pattern): Promise<E41Layout[]> {
  if (typeof target !== "string" && isJapanese(target)) {
    const key = `${target.weave}|${target.ringSizes[0]}|${smallSizeId(target)}`;
    if (state.layoutsFor !== key || !state.layouts) {
      ++layoutReqSeq;
      document.getElementById("busy")!.hidden = true;
      state.layouts = japaneseLayouts(target.weave as "jpn12-2", findRingSize(target.ringSizes[0]), findRingSize(smallSizeId(target)));
      state.layoutsFor = key;
    }
    return state.layouts;
  }
  const sizeId = typeof target === "string" ? target : target.ringSizes[0];
  if (state.layoutsFor !== sizeId || !state.layouts) {
    const seq = ++layoutReqSeq;
    const busy = document.getElementById("busy")!;
    busy.hidden = false;
    try {
      const solved = await getLayouts(findRingSize(sizeId));
      if (!solved.length) throw new Error(`${sizeId} is too tight for European 4-in-1.`);
      if (seq === layoutReqSeq) {
        state.layouts = solved;
        state.layoutsFor = sizeId;
      }
      return solved;
    } finally {
      if (seq === layoutReqSeq) busy.hidden = true;
    }
  }
  return state.layouts!;
}

export async function refresh(): Promise<void> {
  try {
    await ensureLayouts(current());
  } catch (e) {
    setStatus(e instanceof Error ? e.message : String(e), true);
    return;
  }
  if (state.color >= current().palette.length) state.color = 0;
  for (const fn of listeners) fn();
}

/** Replace a draft's pattern (one undo step) and redraw. Writing to Claude's draft switches the view to it. */
export async function setPattern(next: Pattern, draft: DraftName = state.view): Promise<void> {
  next = ensureSmallRings(next);
  state.docs[draft] = commit(state.docs[draft] ?? createHistory(next), next);
  if (draft === "claude") state.view = "claude";
  await refresh();
}

export function showDraft(d: DraftName): Promise<void> {
  state.view = d === "claude" && !state.docs.claude ? "mine" : d;
  return refresh();
}

/** Claude's draft starts as a copy of the user's design. */
export function ensureClaudeDraft(): void {
  if (!state.docs.claude) state.docs.claude = createHistory(current("mine"));
}

export function adoptClaude(): Promise<void> {
  if (state.docs.claude) {
    for (const fn of adoptListeners) fn();
    state.docs.mine = commit(state.docs.mine!, state.docs.claude.present);
  }
  state.docs.claude = null;
  return showDraft("mine");
}

export function discardClaude(): Promise<void> {
  state.docs.claude = null;
  return showDraft("mine");
}

export function undoRedo(isRedo: boolean): Promise<void> {
  const h = state.docs[state.view];
  if (h) state.docs[state.view] = isRedo ? redo(h) : undo(h);
  return refresh();
}

export function resetDocs(
  p: Pattern,
  projectName?: string,
  settings: Pick<ProjectFile, "completedRows" | "sparePct" | "preferredOffers" | "priceOverrides"> = {},
): Promise<void> {
  state.docs = { mine: createHistory(p), claude: null };
  state.view = "mine";
  state.highlightedRow = null;
  state.completedRows = new Set(settings.completedRows);
  state.sparePct = settings.sparePct ?? 0;
  state.preferredOffers = settings.preferredOffers ?? {};
  state.priceOverrides = settings.priceOverrides ?? {};
  if (projectName !== undefined) state.projectName = projectName;
  markSaved();
  notifyMetaChange();
  return refresh();
}
