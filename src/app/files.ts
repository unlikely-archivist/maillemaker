import { countSetRings, planSets } from "../core/sets.ts";
import { aspectRatio, e41FitLabel, findRingSize, isCustomRingSize, RING_SIZES, ringSizeId, ringSizeLabel, tryFindRingSize } from "../core/ring-sizes.ts";
import { getUnits, lengthUnits } from "./units.ts";
// New / open / save project files, immediate autosave, interactive spotlight tour, and fabrication exports.
import { fabricationReportText, patternStats, sizeGroups, sizeRangeText } from "../core/counts.ts";
import { isJapanese, JAPANESE_SIZE_PAIRS, japaneseLayouts, japaneseSizeProblem, WEAVE_NAMES, WEAVE_SHORT, weaveOf } from "../core/japanese.ts";
import type { E41Layout } from "../core/e41-solver.ts";
import { newPattern, type Pattern, type WeaveId } from "../core/pattern.ts";
import { parseProjectFile, toProjectFile, type ProjectFile } from "../core/project-file.ts";
import { trackEvent } from "./analytics.ts";
import { betaUrl, channelKey, IS_BETA } from "./channel.ts";
import { drawChart } from "./chart-image.ts";
import { getLayouts } from "./layouts.ts";
import type { Preview } from "./preview.ts";
import { current, ensureLayouts, isDirty, layout, markSaved, markUnsaved, notifyMetaChange, onMetaChange, onRefresh, resetDocs, setStatus, STARTER_PALETTE, state, type DraftName } from "./state.ts";

/** Optional image-import state saved inside the project file. */
export const imageHooks = {
  saved: (_draft?: DraftName): ProjectFile["image"] => undefined,
  clear: () => {},
  /** Decode a saved image without changing anything; call the result to put it in place. */
  prepare: async (_img: NonNullable<ProjectFile["image"]>): Promise<() => void> => () => {},
};

function fileSlug(): string {
  const base = (state.projectName || "maille-project").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return base || "maille-project";
}

function download(name: string, href: string): void {
  const a = Object.assign(document.createElement("a"), { href, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}

function downloadText(name: string, text: string, type = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  download(name, url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function projectJson(draft: DraftName = state.view): string {
  return JSON.stringify(
    toProjectFile(current(draft), {
      projectName: state.projectName,
      // Explicitly serialize null when cleared so fresh-tab recovery never restores a stale speed
      ringsPerHour: state.ringsPerHour ?? null,
      completedRows: [...state.completedRows].sort((a, b) => a - b),
      image: imageHooks.saved(draft),
    }),
  );
}

export function chartPng(draft: DraftName = state.view): string {
  const p = current(draft), l = layout()!;
  const s = patternStats(p, l);
  const sizes = weaveOf(p) === "e41" ? p.ringSizes[0] : `${p.ringSizes[0]} + ${p.ringSizes[1]}`;
  const title = `${state.projectName || "Maillemaker"} · ${sizes} ${WEAVE_SHORT[weaveOf(p)]}${isJapanese(p) ? " (beta)" : ""} (${p.rowMode}) · ${p.cols} × ${p.rows} · ${s.total.toLocaleString()} rings`;
  const [lenMain, lenSub] = lengthUnits();
  const sub = `Est. ${sizeRangeText(p, state.layouts!, lenMain)} (${sizeRangeText(p, state.layouts!, lenSub)}), depending on stretch\nRow 1 at top, left → right · Dashed ○ = gap`;
  return drawChart(p, title, sub, undefined, isJapanese(p) ? 2 : 1).toDataURL("image/png"); // small-ring numbers need the extra resolution
}

/** The build chart drawn as 4-in-1 sets: numbered set centers, the rings through them, and joining rings. */
export function setsChartPng(draft: DraftName = state.view): string {
  const p = current(draft);
  const plan = planSets(p);
  const k = countSetRings(plan);
  const title = `${state.projectName || "Maillemaker"} · 4-in-1 sets · ${p.ringSizes[0]} · ${p.cols} × ${p.rows} · ${k.sets.toLocaleString()} sets + ${k.joining.toLocaleString()} joining rings`;
  const sub = "Row 1 at top, left → right · Shaded diamond = one set\nBold numbered ring = set center · Small dots between sets = joining rings";
  return drawChart(p, title, sub, plan, 2).toDataURL("image/png"); // double resolution, for printing
}

/** Open a project. Everything that can fail runs first, so a bad file leaves the current design and autosave alone. */
export async function loadProject(json: string, imageOptional = false): Promise<void> {
  const f = parseProjectFile(json);
  if (!IS_BETA && f.pattern.weave && f.pattern.weave !== "e41") {
    throw new Error(`this design uses ${WEAVE_NAMES[f.pattern.weave]}, which is still in beta. Open it on the beta page: ${betaUrl()}`);
  }
  for (const id of f.pattern.ringSizes) findRingSize(id);
  let placeImage: (() => void) | undefined;
  if (f.image) {
    try {
      placeImage = await imageHooks.prepare(f.image);
    } catch (err) {
      if (!imageOptional) throw err;
    }
  }
  await ensureLayouts(f.pattern as Pattern);
  state.ringsPerHour = typeof f.ringsPerHour === "number" && f.ringsPerHour > 0 ? f.ringsPerHour : undefined;
  const rphInput = document.getElementById("rph") as HTMLInputElement | null;
  if (rphInput) rphInput.value = state.ringsPerHour ? String(state.ringsPerHour) : "";
  const name = f.projectName ?? "Untitled Inlay";
  const nameInput = document.getElementById("project-name") as HTMLInputElement | null;
  if (nameInput) nameInput.value = name;
  imageHooks.clear();
  await resetDocs(f.pattern, name, f.completedRows ?? []);
  placeImage?.();
}

const AUTOSAVE_KEY = channelKey("maillemaker:autosave:v1");
const UNSAVED_KEY = channelKey("maillemaker:unsaved:v1"); // set while the autosave holds work that was never downloaded
const TUTORIAL_KEY = "maillemaker:tour:seen:v2";
let autosaveTimer = 0;

/** How the last autosave went. Browser storage can be full or blocked. */
let autosaved: "all" | "without-image" | "failed" = "all";
const AUTOSAVE_LABELS = {
  all: ["Autosaved*", "Autosaved in this browser — click Save to download a backup file"],
  "without-image": ["Picture not saved", "Browser storage is full: the rings are autosaved but the picture is not. Click Save to download everything"],
  failed: ["Not saved", "Browser storage is full or blocked, so nothing is autosaved. Click Save to download your work"],
};

function updateSaveIndicator(): void {
  const el = document.getElementById("save-indicator");
  if (!el) return;
  const dirty = isDirty();
  const [label, title] = dirty ? AUTOSAVE_LABELS[autosaved] : ["Saved", "Saved"];
  el.textContent = label;
  el.classList.toggle("dirty", dirty);
  el.title = title;
}

export function saveAutosaveNow(): void {
  try {
    if (isDirty()) localStorage.setItem(UNSAVED_KEY, "1");
    else localStorage.removeItem(UNSAVED_KEY);
  } catch {}
  const before = autosaved;
  try {
    localStorage.setItem(AUTOSAVE_KEY, projectJson("mine"));
    autosaved = "all";
  } catch {
    try {
      localStorage.setItem(
        AUTOSAVE_KEY,
        JSON.stringify(
          toProjectFile(current("mine"), {
            projectName: state.projectName,
            ringsPerHour: state.ringsPerHour ?? null,
            completedRows: [...state.completedRows].sort((a, b) => a - b),
          }),
        ),
      );
      autosaved = imageHooks.saved("mine") ? "without-image" : "all";
    } catch {
      autosaved = "failed";
    }
  }
  if (autosaved !== before && autosaved !== "all") setStatus(AUTOSAVE_LABELS[autosaved][1], true);
  updateSaveIndicator();
}

/** Save the user's design & metadata (speed, project name, weave progress) to browser storage automatically. */
export function initAutosave(): void {
  const schedule = () => {
    updateSaveIndicator();
    clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(saveAutosaveNow, 300);
  };
  onRefresh(schedule);
  onMetaChange(() => {
    clearTimeout(autosaveTimer);
    saveAutosaveNow();
  });
}

/** Restore the autosaved design, if any. Returns true when something was restored. */
export async function restoreAutosave(): Promise<boolean> {
  let saved: string | null = null;
  let unsaved = false;
  try {
    saved = localStorage.getItem(AUTOSAVE_KEY);
    unsaved = localStorage.getItem(UNSAVED_KEY) !== null;
  } catch {}
  if (!saved) return false;
  try {
    await loadProject(saved, true);
    if (unsaved) markUnsaved();
    updateSaveIndicator();
    setStatus("Restored saved project");
    return true;
  } catch {
    return false;
  }
}

export function saveProjectFile(): void {
  markSaved();
  saveAutosaveNow();
  downloadText(`${fileSlug()}.maillemaker.json`, projectJson("mine"), "application/json");
  trackEvent("export/project-json", "Export Project JSON");
  setStatus(`Saved ${fileSlug()}.maillemaker.json`);
}

let openNewModalFn: (() => void) | null = null;
export function openNewPatternDialog(): void {
  openNewModalFn?.();
}

interface TourStep {
  selector: string;
  title: string;
  body: string;
  beforeShow?: () => void;
}

/** Interactive spotlight walkthrough pointing at every real part of the interface. */
export function initSpotlightTour(opts: {
  hadAutosave: boolean;
  onFocusTab: (side: "left" | "right", tab: string) => void;
  onCloseDrawers: () => void;
}): void {
  const layer = document.getElementById("tour-layer")!;
  const spot = document.getElementById("tour-spotlight")!;
  const card = document.getElementById("tour-card")!;
  const tag = document.getElementById("tour-step-tag")!;
  const titleEl = document.getElementById("tour-title")!;
  const bodyEl = document.getElementById("tour-body")!;
  const prevBtn = document.getElementById("tour-prev") as HTMLButtonElement;
  const nextBtn = document.getElementById("tour-next") as HTMLButtonElement;
  const skipBtn = document.getElementById("tour-skip-top") as HTMLButtonElement;

  const steps: TourStep[] = [
    {
      selector: window.innerWidth <= 640 ? "#btn-phone-menu" : "#file-actions",
      title: "New, Open & Save",
      body: "Start a fresh sheet with any verified E4-1 ring size and grid size, open a saved .json design, or download a project backup anytime.",
      beforeShow: () => opts.onCloseDrawers(),
    },
    {
      selector: "#toolbar",
      title: "Tools & Numbered Colors",
      body: "Pick colors with 1 tap or keys 1–9 (always open here). Use Brush to paint, Gap (E) for cut-outs, Fill for a connected area, Replace to swap a color across the whole sheet, and Hand to slide the view.",
      beforeShow: () => opts.onCloseDrawers(),
    },
    {
      selector: "#panel-left",
      title: "Colors, Image Studio & Sheet",
      body: "Edit your palette in Colors, drop any picture in Image to visually crop & convert it into real jump-ring colors, or change ring size and Horizontal/Vertical drape in Sheet.",
      beforeShow: () => opts.onFocusTab("left", "image"),
    },
    {
      selector: "#panel-right",
      title: "Materials & Focused Weave Guide",
      body: "See live ring counts, cut-out topology checks, spare-ring buffers, and weight in Materials. Tap any row in Weave Guide to launch Focused Build Mode.",
      beforeShow: () => opts.onFocusTab("right", "materials"),
    },
    {
      selector: window.innerWidth <= 640 ? "#btn-phone-menu" : "#btn-open-export",
      title: "Fabrication Exports & Touch",
      body: "Export clean transparent 3D PNGs, numbered colorblind-friendly printable build charts, or row lists. On iPad: pinch to zoom or resize images, 2-finger tap to Undo, 3-finger tap to Redo.",
      beforeShow: () => {
        opts.onCloseDrawers();
        opts.onFocusTab("left", "colors");
      },
    },
  ];

  let idx = 0;
  let promptNewAfter = false;

  const positionSpotlight = () => {
    if (layer.hidden) return;
    const step = steps[idx];
    const target = document.querySelector<HTMLElement>(step.selector);
    const rect = target?.getBoundingClientRect();
    const pad = 6;
    const vw = window.innerWidth, vh = window.innerHeight;

    if (rect && rect.width > 0 && rect.height > 0) {
      const left = Math.max(4, rect.left - pad);
      const top = Math.max(4, rect.top - pad);
      const width = Math.min(vw - left - 4, rect.width + pad * 2);
      const height = Math.min(vh - top - 4, rect.height + pad * 2);
      spot.style.left = `${left}px`;
      spot.style.top = `${top}px`;
      spot.style.width = `${width}px`;
      spot.style.height = `${height}px`;

      const cardW = Math.min(350, vw - 24);
      const cardH = card.offsetHeight || 190;
      let cx = left;
      let cy = top + height + 12;
      if (cy + cardH > vh - 12) cy = top - cardH - 12;
      if (cy < 12) {
        cy = Math.min(vh - cardH - 12, Math.max(58, top + 20));
        cx = left + width + 12 + cardW <= vw ? left + width + 12 : Math.max(12, left - cardW - 12);
      }
      cx = Math.min(vw - cardW - 12, Math.max(12, cx));
      card.style.left = `${cx}px`;
      card.style.top = `${cy}px`;
    } else {
      spot.style.left = `${vw / 2 - 20}px`;
      spot.style.top = `${vh / 2 - 20}px`;
      spot.style.width = "40px";
      spot.style.height = "40px";
      card.style.left = `${Math.max(12, (vw - 340) / 2)}px`;
      card.style.top = `${Math.max(60, (vh - 200) / 2)}px`;
    }
  };

  const renderStep = () => {
    const step = steps[idx];
    step.beforeShow?.();
    tag.textContent = `Step ${idx + 1} of ${steps.length}`;
    titleEl.textContent = step.title;
    bodyEl.textContent = step.body;
    prevBtn.hidden = idx === 0;
    nextBtn.textContent = idx === steps.length - 1 ? "Finish" : "Next";
    requestAnimationFrame(() => requestAnimationFrame(positionSpotlight));
  };

  const closeTour = () => {
    layer.hidden = true;
    opts.onCloseDrawers();
    opts.onFocusTab("left", "colors");
    try { localStorage.setItem(TUTORIAL_KEY, "1"); } catch {}
    if (promptNewAfter) {
      promptNewAfter = false;
      openNewPatternDialog();
    }
  };

  const startTour = (openNewWhenDone: boolean) => {
    idx = 0;
    promptNewAfter = openNewWhenDone;
    layer.hidden = false;
    renderStep();
  };

  prevBtn.onclick = () => { idx = Math.max(0, idx - 1); renderStep(); };
  nextBtn.onclick = () => {
    if (idx >= steps.length - 1) closeTour();
    else { idx++; renderStep(); }
  };
  skipBtn.onclick = closeTour;
  window.addEventListener("resize", positionSpotlight);

  const replayBtn = document.getElementById("btn-replay-tutorial");
  if (replayBtn) {
    replayBtn.onclick = () => {
      (document.getElementById("modal-help") as HTMLDialogElement).close();
      startTour(false);
    };
  }

  let seen = false;
  try { seen = localStorage.getItem(TUTORIAL_KEY) === "1"; } catch {}
  if (!seen) {
    window.setTimeout(() => startTour(!opts.hadAutosave), 320);
  } else if (!opts.hadAutosave) {
    window.setTimeout(() => openNewPatternDialog(), 250);
  }
}

export function initFiles(preview: Preview, onCloseDrawers?: () => void): void {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  // Platform-aware shortcut display
  const isMac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
  const modEl = document.getElementById("help-mod-keys");
  if (modEl && isMac) {
    modEl.innerHTML = "<kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd> / <kbd>⌘S</kbd>";
  }

  // Project Name input
  const nameInput = $<HTMLInputElement>("project-name");
  nameInput.value = state.projectName;
  nameInput.onchange = () => {
    state.projectName = nameInput.value.trim() || "Untitled Inlay";
    nameInput.value = state.projectName;
    notifyMetaChange();
  };

  document.querySelectorAll<HTMLDialogElement>("dialog.studio-dialog").forEach((dlg) => {
    // Close only when the press started outside too: dragging to select text can end out there
    let pressedOutside = false;
    const isOutside = (e: MouseEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    };
    dlg.addEventListener("pointerdown", (e) => { pressedOutside = isOutside(e); });
    dlg.addEventListener("click", (e) => {
      if (pressedOutside && isOutside(e)) dlg.close();
    });
    dlg.querySelectorAll("[data-close-dialog]").forEach((btn) => {
      btn.addEventListener("click", () => dlg.close());
    });
  });

  // New Pattern Dialog — includes dirty warning, Project Name, Ring Size, Base Color
  const modalNew = $<HTMLDialogElement>("modal-new");
  const newCols = $<HTMLInputElement>("new-cols");
  const newRows = $<HTMLInputElement>("new-rows");
  const newRingSize = $<HTMLSelectElement>("new-ring-size");
  const newWeave = $<HTMLSelectElement>("new-weave");
  const newSmallSize = $<HTMLSelectElement>("new-small-size");
  const weaveChoice = () => newWeave.value as WeaveId;
  const newNameInput = $<HTMLInputElement>("new-project-name");
  const dirtyWarn = $("new-dirty-warn");

  /** The ring sizes on offer, named in the chosen units, plus the sheet's own size if it's a custom one. */
  const fillNewRingSizes = () => {
    const jp = weaveChoice() !== "e41";
    const own = current("mine").ringSizes;
    const sizes = [...RING_SIZES, ...own.filter(isCustomRingSize).map(findRingSize)];
    const fill = (sel: HTMLSelectElement) => {
      const keep = sel.value;
      sel.replaceChildren(...sizes.map((s) => {
        const o = document.createElement("option");
        o.value = ringSizeId(s);
        o.textContent = `${ringSizeLabel(s, getUnits())} (AR ${aspectRatio(s).toFixed(1)}${jp ? "" : ` · ${e41FitLabel(s)}`})`;
        return o;
      }));
      if (keep && sizes.some((s) => ringSizeId(s) === keep)) sel.value = keep;
    };
    fill(newRingSize);
    fill(newSmallSize);
    $("new-ring-size-label").textContent = jp ? "Large rings" : "Ring size (all verified workable for E4-1)";
    $("new-small-size-wrap").hidden = !jp;
  };
  fillNewRingSizes();

  /** Switching weave picks ring sizes that suit it: a tried pair for Japanese weaves, the usual E4-1 size otherwise. */
  newWeave.onchange = () => {
    fillNewRingSizes();
    if (weaveChoice() !== "e41") {
      const ok = (id: string) => [...newRingSize.options].some((o) => o.value === id);
      const fits = japaneseSizeProblem(weaveChoice(), findRingSize(newRingSize.value), findRingSize(newSmallSize.value)) === null;
      if (!fits) {
        const pair = JAPANESE_SIZE_PAIRS.find((x) => ok(x.large) && ok(x.small)) ?? JAPANESE_SIZE_PAIRS[0];
        newRingSize.value = pair.large;
        newSmallSize.value = pair.small;
      }
    } else if (aspectRatio(findRingSize(newRingSize.value)) > 6) {
      newRingSize.value = '16 SWG 1/4"';
    }
    void showNewSizes();
  };
  newSmallSize.onchange = () => void showNewSizes();

  const newSheetLike = (cols: number, rows: number): Pattern => ({
    cols, rows, rowMode: current("mine").rowMode,
    ringSizes: weaveChoice() === "e41" ? [newRingSize.value] : [newRingSize.value, newSmallSize.value],
    weave: weaveChoice(),
  } as Pattern);
  const sizeText = (cols: number, rows: number, layouts: E41Layout[]) => sizeRangeText(newSheetLike(cols, rows), layouts, lengthUnits()[0]);
  const showNewSizes = async () => {
    const ringSize = newRingSize.value, weave = weaveChoice();
    $("new-weave-beta-note").hidden = weave === "e41";
    const warn = $("new-weave-warn");
    const problem = weave === "e41" ? null : japaneseSizeProblem(weave, findRingSize(ringSize), findRingSize(newSmallSize.value));
    warn.hidden = !problem;
    warn.textContent = problem ?? "";
    const layouts = weave === "e41"
      ? await getLayouts(findRingSize(ringSize))
      : japaneseLayouts(weave, findRingSize(ringSize), findRingSize(newSmallSize.value));
    if (newRingSize.value !== ringSize) return; // picked another size while this one was solving
    // Japanese sheets are counted in large rings; the small rings come on top
    const unit = weave === "e41" ? "rings" : "large rings";
    $("new-size-label").textContent = `Sheet size, in ${unit}`;
    $("new-cols-label").textContent = `Columns (${unit} across)`;
    $("new-rows-label").textContent = `Rows (${unit} down)`;
    modalNew.querySelectorAll<HTMLButtonElement>("[data-tpl-cols]").forEach((btn) => {
      btn.querySelector("strong")!.textContent = `${btn.dataset.tplCols} × ${btn.dataset.tplRows} ${unit}`;
      btn.querySelector("[data-tpl-size]")!.textContent = sizeText(Number(btn.dataset.tplCols), Number(btn.dataset.tplRows), layouts);
    });
    const cols = Number(newCols.value), rows = Number(newRows.value);
    $("new-size-note").textContent = cols >= 2 && rows >= 2
      ? `Finished size: ${sizeText(cols, rows, layouts)}, from squeezed tight to fully stretched. ${ringCountText(cols, rows)}.`
      : "";
  };
  const ringCountText = (cols: number, rows: number) => {
    if (weaveChoice() === "e41") return `${(cols * rows).toLocaleString()} rings`;
    const g = sizeGroups(newPattern({ cols, rows, rowMode: current("mine").rowMode, ringSize: newRingSize.value, weave: weaveChoice(), smallRingSize: newSmallSize.value }));
    return `${g[0].total.toLocaleString()} large + ${g[1].total.toLocaleString()} small rings`;
  };
  newRingSize.onchange = showNewSizes;
  newCols.oninput = showNewSizes;
  newRows.oninput = showNewSizes;
  // Enter in the name box should not wipe the sheet
  newNameInput.onkeydown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    newRingSize.focus();
  };

  const openNew = () => {
    onCloseDrawers?.();
    const p = current("mine");
    newCols.value = String(p.cols);
    newRows.value = String(p.rows);
    newNameInput.value = "Untitled Inlay";
    $("new-weave-wrap").hidden = !IS_BETA; // Japanese weaves are only on the beta page for now
    newWeave.value = IS_BETA ? p.weave ?? "e41" : "e41";
    fillNewRingSizes();
    newRingSize.value = tryFindRingSize(p.ringSizes[0]) ? p.ringSizes[0] : '16 SWG 1/4"';
    newSmallSize.value = p.ringSizes[1] && tryFindRingSize(p.ringSizes[1]) ? p.ringSizes[1] : JAPANESE_SIZE_PAIRS[0].small;
    dirtyWarn.hidden = !isDirty();
    if (!modalNew.open) modalNew.showModal();
    void showNewSizes();
  };
  openNewModalFn = openNew;
  $("btn-new").onclick = openNew;
  $("new-save-first").onclick = () => {
    saveProjectFile();
    dirtyWarn.hidden = true;
  };

  modalNew.querySelectorAll<HTMLButtonElement>("[data-tpl-cols]").forEach((btn) => {
    btn.onclick = () => {
      newCols.value = btn.dataset.tplCols!;
      newRows.value = btn.dataset.tplRows!;
      void showNewSizes();
    };
  });

  $<HTMLFormElement>("form-new").onsubmit = async (e) => {
    e.preventDefault();
    const cols = Math.max(2, Math.min(200, Math.round(Number(newCols.value) || 20)));
    const rows = Math.max(2, Math.min(200, Math.round(Number(newRows.value) || 20)));
    const ringSize = newRingSize.value || '16 SWG 1/4"';
    const name = newNameInput.value.trim() || "Untitled Inlay";
    imageHooks.clear();
    const p = current("mine");
    state.color = 0;
    nameInput.value = name;
    await resetDocs(
      newPattern({
        cols,
        rows,
        rowMode: p.rowMode,
        ringSize,
        palette: STARTER_PALETTE,
        relax: 0.5,
        weave: weaveChoice(),
        smallRingSize: newSmallSize.value,
      }),
      name,
      [],
    );
    modalNew.close();
    setStatus(weaveChoice() === "e41"
      ? `Created ${cols}×${rows} ${ringSize} sheet`
      : `Created ${cols}×${rows} ${WEAVE_SHORT[weaveChoice()]} sheet: ${ringSize} large, ${newSmallSize.value} small rings`);
  };

  // Save & Open (with unsaved-changes guard on Open)
  const triggerOpen = () => {
    if (isDirty() && !window.confirm("You have unsaved edits on this sheet. Open another project file anyway?")) return;
    $("file-open").click();
  };
  $("btn-save").onclick = saveProjectFile;
  $("btn-open").onclick = triggerOpen;

  $<HTMLInputElement>("file-open").onchange = async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      await loadProject(await file.text());
      saveAutosaveNow();
      setStatus(`Opened ${file.name}`);
    } catch (err) {
      // An invalid file never alters the active design
      setStatus(err instanceof Error ? err.message : String(err), true);
    }
  };

  // Phone Compact File Menu
  const phoneBtn = $("btn-phone-menu");
  const phoneMenu = $("phone-menu");
  const closePhoneMenu = () => {
    phoneMenu.hidden = true;
    phoneBtn.setAttribute("aria-expanded", "false");
  };
  phoneBtn.onclick = (e) => {
    e.stopPropagation();
    const willOpen = Boolean(phoneMenu.hidden);
    phoneMenu.hidden = !willOpen;
    phoneBtn.setAttribute("aria-expanded", String(willOpen));
  };
  document.addEventListener("pointerdown", (e) => {
    if (!phoneMenu.hidden && !phoneMenu.contains(e.target as Node) && !phoneBtn.contains(e.target as Node)) {
      closePhoneMenu();
    }
  });
  $("pm-new").onclick = () => { closePhoneMenu(); openNew(); };
  $("pm-open").onclick = () => { closePhoneMenu(); triggerOpen(); };
  $("pm-save").onclick = () => { closePhoneMenu(); saveProjectFile(); };
  $("pm-export").onclick = () => { closePhoneMenu(); $<HTMLDialogElement>("modal-export").showModal(); };
  $("pm-help").onclick = () => { closePhoneMenu(); $<HTMLDialogElement>("modal-help").showModal(); };

  // Export Actions + Export Dialog (using canonical fabrication reports & slugified project filenames)
  const exportPng = () => {
    const transparent = $<HTMLInputElement>("export-transparent")?.checked ?? false;
    download(`${fileSlug()}-preview.png`, preview.toPNG(transparent));
    trackEvent("export/preview-png", "Export 3D Preview PNG");
    setStatus(`Exported ${fileSlug()}-preview.png`);
  };
  const exportChart = () => {
    download(`${fileSlug()}-chart.png`, chartPng());
    trackEvent("export/chart-png", "Export Printable Build Chart");
    setStatus(`Exported ${fileSlug()}-chart.png`);
  };
  const exportSets = () => {
    download(`${fileSlug()}-sets-chart.png`, setsChartPng());
    trackEvent("export/sets-chart-png", "Export 4-in-1 Sets Chart");
    setStatus(`Exported ${fileSlug()}-sets-chart.png`);
  };
  const exportRows = () => {
    const l = layout();
    if (!l) return;
    const text = fabricationReportText(current(), l, state.layouts!, {
      projectName: state.projectName,
      ringsPerHour: state.ringsPerHour,
      sparePct: state.sparePct,
    });
    downloadText(`${fileSlug()}-build-list.txt`, text);
    trackEvent("export/build-list-txt", "Export Fabrication Build List");
    setStatus(`Exported ${fileSlug()}-build-list.txt`);
  };

  $("btn-export-png").onclick = exportPng;
  $("btn-export-chart").onclick = exportChart;
  $("btn-export-rows").onclick = exportRows;
  $("btn-sets-chart").onclick = exportSets;

  const modalExport = $<HTMLDialogElement>("modal-export");
  $("btn-open-export").onclick = () => modalExport.showModal();
  $("modal-btn-png").onclick = () => { exportPng(); modalExport.close(); };
  $("modal-btn-chart").onclick = () => { exportChart(); modalExport.close(); };
  $("modal-btn-rows").onclick = () => { exportRows(); modalExport.close(); };
  $("modal-btn-sets").onclick = () => { exportSets(); modalExport.close(); };
  $("modal-btn-json").onclick = () => { saveProjectFile(); modalExport.close(); };
  document.getElementById("link-kofi-footer")?.addEventListener("click", () => trackEvent("support/kofi-footer", "Ko-fi Footer"));
  document.getElementById("link-kofi-export")?.addEventListener("click", () => trackEvent("support/kofi-export", "Ko-fi Export"));

  // Help Modal
  const modalHelp = $<HTMLDialogElement>("modal-help");
  $("btn-help").onclick = () => modalHelp.showModal();
  updateSaveIndicator();
}
