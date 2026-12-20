// Mouse, keyboard & iPad touch input on the viewport: painting, eraser, brush sizes, corner-handle & pinch image resize, multi-finger undo/redo.
import { trackStartedDesign } from "./analytics.ts";
import { brushDisk, floodFill, lineBetween, lockToStraightLine, mirror, mirrorPoints, replaceColor, rotatePattern, type MirrorMode } from "../core/edit.ts";
import { EMPTY, getRing, withRings, type Pattern } from "../core/pattern.ts";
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

let setToolFn: ((t: Tool) => void) | null = null;
export function activateTool(t: Tool): void {
  setToolFn?.(t);
}

export function initViewportInput(preview: Preview, onSaveShortcut?: () => void): void {
  const vp = document.getElementById("viewport")!;
  const hud = document.getElementById("hud-coords")!;
  const zoomReadout = document.getElementById("zoom-readout")!;
  let spaceDown = false;
  let drag: { mode: "pan" | "brush" | "image"; x: number; y: number; start?: RingHit; last?: RingHit; working?: Pattern } | null = null;

  const show = (p: Pattern) => {
    const l = layout();
    if (l) preview.setPattern(p, l, findRingSize(p.ringSizes[0]));
  };

  const activePaintColor = () => (state.tool === "eraser" ? EMPTY : state.color);

  const expandStrokeHits = (p: Pattern, hits: { row: number; col: number }[]) => {
    const seen = new Set<number>();
    const out: { row: number; col: number }[] = [];
    for (const h of hits) {
      for (const diskPt of brushDisk(p, h, state.brushSize)) {
        for (const m of mirrorPoints(p, diskPt, state.mirror)) {
          const key = m.row * p.cols + m.col;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(m);
          }
        }
      }
    }
    return out;
  };

  const paint = (p: Pattern, hits: { row: number; col: number }[]) => {
    const col = activePaintColor();
    return withRings(p, expandStrokeHits(p, hits).map((h) => ({ ...h, color: col })));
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

  const updateHudIdle = () => {
    const p = current();
    hud.textContent = `${p.cols} × ${p.rows} rings · ${p.ringSizes[0]}`;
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
    const hit = preview.pick(e.clientX, e.clientY);
    if (!hit) return;
    const p = current();
    if (state.tool === "pick") {
      const pickedColor = getRing(p, hit.row, hit.col);
      selectColor(pickedColor, true);
      const name = pickedColor === EMPTY ? "No ring (gap)" : p.palette[pickedColor]?.name ?? "";
      setStatus(`Picked ${name}`);
      return;
    }
    if (state.tool === "fill") {
      trackStartedDesign();
      return void setPattern(mirrorPoints(p, hit, state.mirror).reduce((q, h) => floodFill(q, h.row, h.col, state.color), p));
    }
    if (state.tool === "replace") {
      const fromColor = getRing(p, hit.row, hit.col);
      setPattern(replaceColor(p, fromColor, state.color));
      trackStartedDesign();
      const fromName = fromColor === EMPTY ? "gaps" : p.palette[fromColor]?.name ?? "color";
      const toName = state.color === EMPTY ? "gaps" : p.palette[state.color]?.name ?? "color";
      setStatus(`Replaced all ${fromName} with ${toName}`, false, true);
      return;
    }
    drag = { mode: "brush", x: e.clientX, y: e.clientY, start: hit, last: hit, working: paint(p, [hit]) };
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
      const hoverHit = preview.pick(e.clientX, e.clientY);
      if (hoverHit && state.tool !== "pan" && state.tool !== "image") {
        const p = current();
        const ringColor = getRing(p, hoverHit.row, hoverHit.col);
        const colName = ringColor === EMPTY ? "gap" : p.palette[ringColor]?.name ?? "";
        hud.textContent = `Col ${hoverHit.col + 1} · Row ${hoverHit.row + 1} · ${colName}`;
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
    const picked = preview.pick(e.clientX, e.clientY);
    const hit = picked && e.shiftKey && drag.start ? lockToStraightLine(drag.start, picked) : picked;
    if (!hit || !drag.working || (drag.last && hit.row === drag.last.row && hit.col === drag.last.col)) return;
    const path = drag.last ? lineBetween(drag.last, hit) : [hit];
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
    if (drag?.mode === "brush" && drag.working) {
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
      const ringColor = getRing(p, kbCursor.row, kbCursor.col);
      const colName = ringColor === EMPTY ? "gap" : p.palette[ringColor]?.name ?? "";
      hud.textContent = `Col ${kbCursor.col + 1} · Row ${kbCursor.row + 1} · ${colName}`;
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
