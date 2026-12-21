// Mouse, keyboard & iPad touch input on the viewport: painting, eraser, brush sizes, corner-handle & pinch image resize, multi-finger undo/redo.
import { trackStartedDesign } from "./analytics.ts";
import { brushDisk, floodFill, floodFillSmall, lineBetween, mirror, mirrorRefs, replaceColor, rotatePattern, smallNeighbors, straightRun, type MirrorMode } from "../core/edit.ts";
import { isJapanese, smallsAround, smallsPerSlot, WEAVE_SHORT, weaveOf } from "../core/japanese.ts";
import { EMPTY, getRingRef, rowLength, slotExists, withRings, type Pattern, type RingRef } from "../core/pattern.ts";
import { findRingSize } from "../core/ring-sizes.ts";
import type { Preview, RingHit } from "./preview.ts";
import { selectColor } from "./palette-panel.ts";
import {
  commitImageMove,
  hasImage,
  loadImageFile,
  nudgeImage,
  placeImage,
  resizeImageByCorner,
  syncTransformOverlay,
  toggleOverlay,
  updateOverlay,
} from "./image-panel.ts";
import { current, layout, onRefresh, setPattern, setStatus, state, undoRedo, type BackdropMode, type Tool } from "./state.ts";

const SLIP = 4; // rings

let setToolFn: ((t: Tool) => void) | null = null;
export function activateTool(t: Tool): void {
  setToolFn?.(t);
}

export function initViewportInput(preview: Preview, onSaveShortcut?: () => void): void {
  const vp = document.getElementById("viewport")!;
  const hud = document.getElementById("hud-coords")!;
  const zoomReadout = document.getElementById("zoom-readout")!;
  let spaceDown = false;
  let drag: { mode: "pan" | "brush" | "image"; x: number; y: number; last?: RingHit; working?: Pattern; line?: { from: RingHit; base: Pattern } } | null = null;

  const show = (p: Pattern) => {
    const l = layout();
    if (l) preview.setPattern(p, l, findRingSize(p.ringSizes[0]));
  };

  const activePaintColor = () => (state.tool === "eraser" ? EMPTY : state.color);

  /** The ring under the pointer that the current tool works on (Japanese weaves: limited by the paint setting for brush strokes). */
  const pickFor = (x: number, y: number, painting = state.tool === "brush" || state.tool === "eraser") => {
    if (!painting || !isJapanese(current())) return preview.pick(x, y);
    const t = state.paintTarget;
    return preview.pick(x, y, t === "both" ? "large" : t);
  };

  /** A small ring's brush footprint: itself, then its pair, then every small ring touching the same large rings. */
  const smallDisk = (p: Pattern, h: RingRef): RingRef[] => {
    if (state.brushSize <= 1) return [h];
    const mate = smallsPerSlot(p) === 6 ? [{ ...h, small: h.small! ^ 1 }] : [];
    if (state.brushSize === 2) return [h, ...mate];
    return [h, ...mate, ...smallNeighbors(p, h)];
  };

  const expandStrokeHits = (p: Pattern, hits: RingRef[]) => {
    const seen = new Set<string>();
    const out: RingRef[] = [];
    const add = (m: RingRef) => {
      const key = `${m.row},${m.col},${m.small ?? ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(m);
      }
    };
    for (const h of hits) {
      const disk = h.small !== undefined ? smallDisk(p, h) : brushDisk(p, h, state.brushSize);
      for (const diskPt of disk) {
        for (const m of mirrorRefs(p, diskPt, state.mirror)) {
          add(m);
          if (m.small === undefined && isJapanese(p) && state.paintTarget === "both") smallsAround(p, m.row, m.col).forEach(add);
        }
      }
    }
    return out;
  };

  const sameRing = (a?: RingRef, b?: RingRef) => !!a && !!b && a.row === b.row && a.col === b.col && a.small === b.small;

  const ringName = (p: Pattern, h: RingRef) => {
    const v = getRingRef(p, h);
    const colName = v === EMPTY ? (h.small !== undefined ? "left out" : "gap") : p.palette[v]?.name ?? "";
    return h.small !== undefined ? `Small ring by Col ${h.col + 1} · Row ${h.row + 1} · ${colName}` : `Col ${h.col + 1} · Row ${h.row + 1} · ${colName}`;
  };

  const paint = (p: Pattern, hits: RingRef[]) => {
    const col = activePaintColor();
    const rings = expandStrokeHits(p, hits).filter((h) => !state.lockGaps || col === EMPTY || getRingRef(p, h) !== EMPTY);
    return withRings(p, rings.map((h) => ({ ...h, color: col })));
  };

  /** True, with a note on how to change it, when the ring is a gap that painting would fill in. */
  const isLockedGap = (p: Pattern, h: RingRef): boolean => {
    if (!state.lockGaps || activePaintColor() === EMPTY || getRingRef(p, h) !== EMPTY) return false;
    setStatus("Gaps are locked, so this spot stays empty. Turn off Lock gaps in the toolbar to put rings back.");
    return true;
  };

  /** A stroke that slips just past the edge keeps painting the nearest edge ring. */
  const edgeRingNear = (x: number, y: number): RingRef | null => {
    const at = preview.slotAt(x, y);
    if (!at || state.paintTarget === "small") return null;
    const p = current();
    const row = Math.max(0, Math.min(p.rows - 1, at.row));
    const col = Math.max(0, Math.min(rowLength(p, row) - 1, at.col));
    return Math.abs(row - at.row) <= SLIP && Math.abs(col - at.col) <= SLIP ? { row, col } : null;
  };

  const setTool = (t: Tool): void => {
    if (t === "image" && !hasImage()) {
      setStatus("Load an image in the Image tab first");
      return;
    }
    state.tool = t;
    document.querySelectorAll<HTMLButtonElement>("#toolbar [data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === t));
    vp.style.cursor = t === "pan" ? "grab" : t === "image" ? "move" : "crosshair";
    if (t === "pan" || t === "image") preview.setHoverRings([]);
    updateOverlay();
    syncTransformOverlay();
  };
  setToolFn = setTool;

  const setBrushSize = (sz: number): void => {
    state.brushSize = Math.max(1, Math.min(3, sz));
    document.querySelectorAll<HTMLButtonElement>("[data-brush-size]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.brushSize) === state.brushSize);
    });
  };

  /** A quick swipe can leave the sheet between two mouse events: carry the stroke on to where it crossed the edge. */
  const lastRingToward = (from: RingRef | undefined, x: number, y: number): RingRef | null => {
    const at = preview.slotAt(x, y);
    if (!at || !from || from.small !== undefined || state.paintTarget === "small") return null;
    const p = current();
    return lineBetween(from, at).filter((q) => slotExists(p, q.row, q.col)).at(-1) ?? null;
  };

  const lockBtn = document.getElementById("btn-lock-gaps")!;
  lockBtn.onclick = () => {
    state.lockGaps = !state.lockGaps;
    lockBtn.classList.toggle("active", state.lockGaps);
    lockBtn.setAttribute("aria-pressed", String(state.lockGaps));
    setStatus(state.lockGaps ? "Gaps locked: painting leaves cut-outs empty" : "Gaps unlocked: painting puts rings back");
  };

  const updateHudIdle = () => {
    const p = current();
    hud.textContent = isJapanese(p)
      ? `${WEAVE_SHORT[weaveOf(p)]} · ${p.cols} × ${p.rows} large rings · ${p.ringSizes[0]} + ${p.ringSizes[1]}`
      : `${p.cols} × ${p.rows} rings · ${p.ringSizes[0]}`;
    const wrap = document.getElementById("paint-target-wrap");
    if (wrap) wrap.hidden = !isJapanese(p);
    document.getElementById("btn-rotate-cw")?.toggleAttribute("disabled", isJapanese(p));
    document.getElementById("btn-rotate-ccw")?.toggleAttribute("disabled", isJapanese(p));
  };
  onRefresh(updateHudIdle);

  preview.onCameraChange(() => {
    zoomReadout.textContent = `${preview.getZoomPercent()}%`;
  });

  // ---------- Corner Resize Handles (Mouse + iPad Touch + Apple Pencil) ----------
  document.querySelectorAll<HTMLButtonElement>(".t-handle").forEach((handleEl) => {
    const corner = handleEl.dataset.handle as "nw" | "ne" | "sw" | "se";
    let resizing = false;
    handleEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { handleEl.setPointerCapture(e.pointerId); } catch {}
      resizing = true;
    });
    handleEl.addEventListener("pointermove", (e) => {
      if (!resizing) return;
      e.preventDefault();
      e.stopPropagation();
      const w = preview.toWorld(e.clientX, e.clientY);
      resizeImageByCorner(corner, w.x, w.y);
    });
    const finishResize = (e: PointerEvent) => {
      if (!resizing) return;
      e.stopPropagation();
      resizing = false;
      commitImageMove();
    };
    handleEl.addEventListener("pointerup", finishResize);
    handleEl.addEventListener("pointercancel", finishResize);
  });

  // Image Transform Bar quick actions (great for iPad)
  document.getElementById("img-bar-smaller")!.onclick = () => { nudgeImage(0, 0, 0.9); commitImageMove(); };
  document.getElementById("img-bar-larger")!.onclick = () => { nudgeImage(0, 0, 1.11); commitImageMove(); };
  document.getElementById("img-bar-fit")!.onclick = () => placeImage("contain");
  document.getElementById("img-bar-done")!.onclick = () => setTool("brush");

  // ---------- Viewport Pointer & Multi-Touch Handling ----------
  vp.addEventListener("contextmenu", (e) => e.preventDefault());

  const touches = new Map<number, { x: number; y: number; startX: number; startY: number }>();
  let pinch: { x: number; y: number; dist: number; mode: "camera" | "image" } | null = null;
  let gestureMaxTouches = 0;
  let gestureStartTime = 0;
  let gestureMoved = false;

  const pinchState = () => {
    const [a, b] = [...touches.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  const endTouch = (e: PointerEvent) => {
    const wasPinchImage = pinch?.mode === "image";
    touches.delete(e.pointerId);
    if (touches.size < 2) {
      if (wasPinchImage) commitImageMove();
      pinch = null;
    }
    if (touches.size === 0 && gestureMaxTouches >= 2) {
      const elapsed = performance.now() - gestureStartTime;
      if (!gestureMoved && elapsed < 320) {
        if (gestureMaxTouches === 2) {
          undoRedo(false);
          setStatus("Undo");
        } else if (gestureMaxTouches === 3) {
          undoRedo(true);
          setStatus("Redo");
        }
      }
      gestureMaxTouches = 0;
      gestureMoved = false;
    }
  };

  vp.addEventListener("pointercancel", (e) => {
    endTouch(e);
    if (drag?.mode === "brush") show(current());
    drag = null;
  });

  vp.addEventListener("pointerdown", (e) => {
    try { vp.setPointerCapture(e.pointerId); } catch {}
    if (e.pointerType === "touch") {
      if (touches.size === 0) {
        gestureStartTime = performance.now();
        gestureMaxTouches = 0;
        gestureMoved = false;
      }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
      gestureMaxTouches = Math.max(gestureMaxTouches, touches.size);

      if (touches.size === 2) {
        if (drag?.mode === "brush") show(current());
        drag = null;
        const ps = pinchState();
        // On iPad: 2-finger pinch in Move Image mode resizes & moves the image directly!
        pinch = { ...ps, mode: state.tool === "image" && hasImage() ? "image" : "camera" };
        return;
      }
      if (touches.size > 2) {
        pinch = null;
        return;
      }
    }

    if (state.tool === "pan" || spaceDown || e.button !== 0) {
      drag = { mode: "pan", x: e.clientX, y: e.clientY };
      vp.style.cursor = "grabbing";
      return;
    }
    if (state.tool === "image") {
      if (hasImage()) drag = { mode: "image", x: e.clientX, y: e.clientY };
      return;
    }
    const hit = pickFor(e.clientX, e.clientY);
    if (!hit) return;
    const p = current();
    if (state.tool === "pick") {
      const pickedColor = getRingRef(p, hit);
      selectColor(pickedColor, true);
      const name = pickedColor === EMPTY ? "No ring (gap)" : p.palette[pickedColor]?.name ?? "";
      setStatus(`Picked ${name}`);
      return;
    }
    if ((state.tool === "fill" || state.tool === "replace") && isLockedGap(p, hit)) return;
    if (state.tool === "fill") {
      trackStartedDesign();
      return void setPattern(mirrorRefs(p, hit, state.mirror).reduce((q, h) => (h.small !== undefined ? floodFillSmall(q, h, state.color) : floodFill(q, h.row, h.col, state.color)), p));
    }
    if (state.tool === "replace") {
      const fromColor = getRingRef(p, hit);
      setPattern(replaceColor(p, fromColor, state.color));
      trackStartedDesign();
      const fromName = fromColor === EMPTY ? "gaps" : p.palette[fromColor]?.name ?? "color";
      const toName = state.color === EMPTY ? "gaps" : p.palette[state.color]?.name ?? "color";
      setStatus(`Replaced all ${fromName} with ${toName}`, false, true);
      return;
    }
    isLockedGap(p, hit);
    drag = { mode: "brush", x: e.clientX, y: e.clientY, last: hit, working: paint(p, [hit]) };
    show(drag.working!);
  });

  vp.addEventListener("pointermove", (e) => {
    if (touches.has(e.pointerId)) {
      const t = touches.get(e.pointerId)!;
      if (Math.hypot(e.clientX - t.startX, e.clientY - t.startY) > 14) gestureMoved = true;
      t.x = e.clientX;
      t.y = e.clientY;
    }
    if (pinch && touches.size === 2) {
      const now = pinchState();
      if (pinch.mode === "image") {
        const a = preview.toWorld(pinch.x, pinch.y), b = preview.toWorld(now.x, now.y);
        const scale = pinch.dist > 8 ? now.dist / pinch.dist : 1;
        nudgeImage(b.x - a.x, -(b.y - a.y), scale);
      } else {
        preview.panPixels(now.x - pinch.x, now.y - pinch.y);
        if (pinch.dist > 8) preview.zoomAt(now.dist / pinch.dist, now.x, now.y);
      }
      pinch = { ...now, mode: pinch.mode };
      return;
    }

    // Hover feedback (for mouse & Apple Pencil hover)
    if (!drag && e.pointerType !== "touch") {
      const hoverHit = pickFor(e.clientX, e.clientY);
      if (hoverHit && state.tool !== "pan" && state.tool !== "image") {
        const p = current();
        hud.textContent = ringName(p, hoverHit);
        if (state.tool === "brush" || state.tool === "eraser") {
          preview.setHoverRings(expandStrokeHits(p, [hoverHit]));
        } else {
          preview.setHoverRings([hoverHit]);
        }
      } else {
        preview.setHoverRings([]);
        updateHudIdle();
      }
      return;
    }

    if (!drag) return;
    if (drag.mode === "image") {
      const a = preview.toWorld(drag.x, drag.y), b = preview.toWorld(e.clientX, e.clientY);
      if (e.shiftKey) nudgeImage(0, 0, Math.exp((drag.y - e.clientY) * 0.005));
      else nudgeImage(b.x - a.x, -(b.y - a.y));
      drag.x = e.clientX;
      drag.y = e.clientY;
      return;
    }
    if (drag.mode === "pan") {
      preview.panPixels(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
      return;
    }
    if (e.shiftKey && drag.working && drag.last && drag.last.small === undefined) {
      // the whole line is redrawn from where Shift went down, so it follows the cursor and never wobbles
      drag.line ??= { from: drag.last, base: drag.working };
      const at = preview.slotAt(e.clientX, e.clientY), l = layout();
      if (!at || !l) return;
      const run = straightRun(drag.line.base, drag.line.from, at, l.sx, l.sy);
      drag.working = paint(drag.line.base, run);
      drag.last = run.at(-1) ?? drag.line.from;
      show(drag.working);
      return;
    }
    drag.line = undefined;
    const hit = pickFor(e.clientX, e.clientY) ?? edgeRingNear(e.clientX, e.clientY) ?? lastRingToward(drag.last, e.clientX, e.clientY);
    if (!hit || !drag.working || sameRing(drag.last, hit)) return;
    // small rings sit between large ones, so a stroke across them paints each one it passes rather than a grid line
    const path = drag.last && hit.small === undefined && drag.last.small === undefined ? lineBetween(drag.last, hit) : [hit];
    drag.working = paint(drag.working, path);
    drag.last = hit;
    show(drag.working);
  });

  vp.addEventListener("pointerleave", () => {
    preview.setHoverRings([]);
    updateHudIdle();
  });

  vp.addEventListener("pointerup", (e) => {
    endTouch(e);
    if (drag?.mode === "pan") vp.style.cursor = state.tool === "pan" ? "grab" : "crosshair";
    const before = current();
    if (drag?.mode === "brush" && drag.working && (drag.working.rings.some((v, i) => v !== before.rings[i]) || drag.working.smallRings?.some((v, i) => v !== before.smallRings?.[i]))) {
      setPattern(drag.working);
      trackStartedDesign();
    }
    if (drag?.mode === "image") commitImageMove();
    drag = null;
  });

  vp.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) preview.zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else preview.panPixels(-e.deltaX, -e.deltaY);
    },
    { passive: false },
  );

  // ---------- Toolbar & Zoom Buttons ----------
  const rotate = async (dir: "cw" | "ccw", label: string) => {
    if (isJapanese(current())) return setStatus("Japanese weaves sit on a hexagonal grid, so they can't turn by 90°. Use Flip instead.");
    const wasAlternating = current().rowMode === "alternating";
    await setPattern(rotatePattern(current(), dir));
    preview.fit();
    setStatus(`Rotated 90° ${label} (across E4-1 weave grain)${wasAlternating ? ". Rows are now equal length so no rings are lost" : ""}`, false, true);
  };
  document.querySelectorAll<HTMLButtonElement>("#toolbar [data-tool]").forEach((b) => (b.onclick = () => setTool(b.dataset.tool as Tool)));
  document.querySelectorAll<HTMLButtonElement>("[data-brush-size]").forEach((b) => (b.onclick = () => setBrushSize(Number(b.dataset.brushSize))));
  document.getElementById("btn-undo")!.onclick = () => undoRedo(false);
  document.getElementById("btn-redo")!.onclick = () => undoRedo(true);
  document.getElementById("btn-mirror-x")!.onclick = () => setPattern(mirror(current(), "x"));
  document.getElementById("btn-mirror-y")!.onclick = () => setPattern(mirror(current(), "y"));
  document.getElementById("btn-rotate-ccw")?.addEventListener("click", async () => {
    await rotate("ccw", "left");
  });
  document.getElementById("btn-rotate-cw")?.addEventListener("click", async () => {
    await rotate("cw", "right");
  });
  document.getElementById("btn-fit")!.onclick = () => preview.fit();
  document.getElementById("btn-zoom-in")!.onclick = () => preview.zoomBy(1.25);
  document.getElementById("btn-zoom-out")!.onclick = () => preview.zoomBy(0.8);

  const guides = document.getElementById("btn-guides")!;
  const toggleGuides = () => guides.classList.toggle("active", preview.toggleGuides());
  guides.onclick = toggleGuides;

  const viewBtn = document.getElementById("btn-view-mode")!;
  const toggleViewMode = () => {
    state.viewMode = state.viewMode === "3d" ? "2d" : "3d";
    preview.setViewMode(state.viewMode);
    viewBtn.textContent = state.viewMode === "3d" ? "3D" : "2D";
    viewBtn.classList.toggle("active", state.viewMode === "2d");
  };
  viewBtn.onclick = toggleViewMode;

  const backdropOrder: BackdropMode[] = ["dark", "slate", "light"];
  document.getElementById("btn-backdrop")!.onclick = () => {
    const next = backdropOrder[(backdropOrder.indexOf(state.backdrop) + 1) % backdropOrder.length];
    state.backdrop = next;
    preview.setBackdrop(next);
    setStatus(`Backdrop: ${next}`);
  };

  const paintTarget = document.getElementById("paint-target") as HTMLSelectElement;
  paintTarget.value = state.paintTarget;
  paintTarget.onchange = () => (state.paintTarget = paintTarget.value as typeof state.paintTarget);

  const mirrorMode = document.getElementById("mirror-mode") as HTMLSelectElement;
  mirrorMode.value = state.mirror;
  mirrorMode.onchange = () => (state.mirror = mirrorMode.value as MirrorMode);

  // ---------- Global Drag & Drop Image + Clipboard Paste ----------
  const dropOverlay = document.getElementById("drop-overlay")!;
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (e.dataTransfer?.types.includes("Files")) {
      dragDepth++;
      dropOverlay.hidden = false;
    }
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.hidden = true;
  });
  window.addEventListener("drop", async (e) => {
    dragDepth = 0;
    dropOverlay.hidden = true;
    const f = e.dataTransfer?.files?.[0];
    if (f && f.type.startsWith("image/")) {
      e.preventDefault();
      await loadImageFile(f);
    }
  });

  window.addEventListener("paste", async (e) => {
    if ((e.target as HTMLElement)?.closest("input, textarea")) return;
    const item = [...(e.clipboardData?.items ?? [])].find((it) => it.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (file) {
      e.preventDefault();
      await loadImageFile(file);
    }
  });

  // ---------- Accessible Keyboard Canvas Navigation ----------
  let kbCursor: RingHit = { row: 0, col: 0 };
  vp.addEventListener("focus", () => {
    const p = current();
    kbCursor = {
      row: Math.min(kbCursor.row, p.rows - 1),
      col: Math.min(kbCursor.col, p.cols - 1),
    };
    preview.setHoverRings([kbCursor]);
  });
  vp.addEventListener("blur", () => preview.setHoverRings([]));
  vp.addEventListener("keydown", (e) => {
    const p = current();
    let moved = false;
    if (e.key === "ArrowUp") { kbCursor.row = Math.max(0, kbCursor.row - 1); moved = true; }
    else if (e.key === "ArrowDown") { kbCursor.row = Math.min(p.rows - 1, kbCursor.row + 1); moved = true; }
    else if (e.key === "ArrowLeft") { kbCursor.col = Math.max(0, kbCursor.col - 1); moved = true; }
    else if (e.key === "ArrowRight") { kbCursor.col = Math.min(p.cols - 1, kbCursor.col + 1); moved = true; }
    else if (e.key === "Enter") {
      e.preventDefault();
      setPattern(paint(p, [kbCursor]));
      trackStartedDesign();
      return;
    }
    if (moved) {
      e.preventDefault();
      hud.textContent = ringName(p, kbCursor);
      preview.setHoverRings(expandStrokeHits(p, [kbCursor]));
    }
  });

  // ---------- Keyboard Shortcuts ----------
  const keys: Record<string, Tool> = { b: "brush", e: "eraser", f: "fill", i: "pick", r: "replace", h: "pan", m: "image" };
  window.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).closest("input, select, textarea")) return;
    if (e.code === "Space") {
      spaceDown = true;
      vp.style.cursor = "grab";
      e.preventDefault();
      return;
    }
    const lower = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && lower === "z") {
      e.preventDefault();
      undoRedo(e.shiftKey);
      return;
    }
    if (e.ctrlKey && lower === "y") {
      e.preventDefault();
      undoRedo(true);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && lower === "s") {
      e.preventDefault();
      onSaveShortcut?.();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      if (keys[lower]) { setTool(keys[lower]); return; }
      if (e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key) - 1;
        if (idx < current().palette.length) selectColor(idx, true);
        return;
      }
      if (e.key === "[") { setBrushSize(state.brushSize - 1); return; }
      if (e.key === "]") { setBrushSize(state.brushSize + 1); return; }
      if (e.key === "0") { preview.fit(); return; }
      if (e.key === "=" || e.key === "+") { preview.zoomBy(1.25); return; }
      if (e.key === "-") { preview.zoomBy(0.8); return; }
      if (lower === "g") { toggleGuides(); return; }
      if (lower === "v") { toggleViewMode(); return; }
      if (lower === "o") { toggleOverlay(); return; }
      if (e.key === "?") {
        (document.getElementById("modal-help") as HTMLDialogElement).showModal();
        return;
      }
    }
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      spaceDown = false;
      vp.style.cursor = state.tool === "pan" ? "grab" : state.tool === "image" ? "move" : "crosshair";
    }
  });

  setTool("brush");
  setBrushSize(1);
}
