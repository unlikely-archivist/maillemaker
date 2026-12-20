import { reviewInlay } from "./inlay-panel.ts";
import { parseProjectFile, patternSchema } from "../core/project-file.ts";
// Link from the local MCP server to this tab. Claude's tool calls arrive here as {id, method, params} and run on
// Claude's draft, live in the open page, so the user can watch.
import { pickLayout } from "../core/e41-solver.ts";
import { gridForSize, patternStats, rowChartText } from "../core/counts.ts";
import { floodFill, replaceColor } from "../core/edit.ts";
import { imageLabels, outlinesInImage, scorePattern } from "../core/image-feedback.ts";
import type { ImageSettings } from "../core/image-to-pattern.ts";
import { resized, withRings, type PaletteColor, type Pattern, type RowMode } from "../core/pattern.ts";
import { findRingSize, RING_SIZES, ringSizeId, aspectRatio } from "../core/ring-sizes.ts";
import { compareImage } from "./bridge-previews.ts";
import { chartPng, projectJson } from "./files.ts";
import { convert, fitSheetToImage, getSettings, getSource, getSourceImage, loadImage, nudgeImage, placeImage, updateSettings } from "./image-panel.ts";
import type { Preview } from "./preview.ts";
import { current, ensureClaudeDraft, ensureLayouts, layout, refresh, setPattern, setStatus, state } from "./state.ts";

type Params = Record<string, unknown>;

async function onClaude(): Promise<void> {
  ensureClaudeDraft();
  if (state.view !== "claude") {
    state.view = "claude";
    await refresh();
  }
}

/** Refuse a change that would make a draft the app can't draw or reopen, such as a ring whose color isn't in the palette. */
async function commitDraft(next: Pattern): Promise<void> {
  const checked = patternSchema.safeParse(next);
  if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "invalid pattern");
  await setPattern(next, "claude");
}

function summary() {
  const p = current("claude"), l = layout()!, s = patternStats(p, l, state.ringsPerHour);
  return {
    sheet: { cols: p.cols, rows: p.rows, rowMode: p.rowMode, ringSize: p.ringSizes[0], relax: p.relax },
    size: { widthIn: +(s.widthMm / 25.4).toFixed(2), heightIn: +(s.heightMm / 25.4).toFixed(2), widthCm: +(s.widthMm / 10).toFixed(1), heightCm: +(s.heightMm / 10).toFixed(1) },
    spacingMm: { sx: +l.sx.toFixed(3), sy: +l.sy.toFixed(3) },
    totalRings: s.total,
    weightGrams: Math.round(s.weightGrams),
    colors: s.colors.map((c) => ({ index: c.index, name: c.name, count: c.count })),
  };
}

function score(): number | null {
  const px = getSource();
  if (!px) return null;
  const p = current("claude"), s = getSettings();
  return +scorePattern(p, imageLabels(px, p, layout()!, s), px, layout()!, s, s.background).toFixed(4);
}

const handlers: Record<string, (p: Params) => unknown> = {
  async reviewProject(o) {
    await reviewInlay(parseProjectFile(String(o.json)));
    return summary();
  },
  async getState() {
    await onClaude();
    const p = current("claude");
    return {
      ...summary(),
      palette: p.palette.map((c, i) => ({ index: i, ...c })),
      ringSizes: RING_SIZES.map((r) => ({ id: ringSizeId(r), wireMm: r.wireMm, idMm: r.idMm, ar: +aspectRatio(r).toFixed(2) })),
      image: getSource() ? { loaded: true, widthPx: getSource()!.width, heightPx: getSource()!.height, settings: getSettings() } : { loaded: false },
      score: score(),
    };
  },
  async loadImage(p) {
    await onClaude();
    await loadImage(String(p.dataUrl));
    return { loaded: true, widthPx: getSource()!.width, heightPx: getSource()!.height };
  },
  async setSheet(o) {
    await onClaude();
    let p = current("claude");
    if (typeof o.ringSize === "string") p = { ...p, ringSizes: [ringSizeId(findRingSize(o.ringSize)), ...p.ringSizes.slice(1)] };
    if (typeof o.relax === "number") p = { ...p, relax: o.relax };
    if (o.rowMode === "equal" || o.rowMode === "alternating") p = resized(p, p.cols, p.rows, 0, o.rowMode as RowMode);
    const l = pickLayout(await ensureLayouts(p), p.relax);
    if (typeof o.widthIn === "number" && typeof o.heightIn === "number") {
      const g = gridForSize(o.widthIn * 25.4, o.heightIn * 25.4, p, l);
      p = resized(p, g.cols, g.rows);
    }
    if (typeof o.cols === "number" || typeof o.rows === "number") p = resized(p, Number(o.cols ?? p.cols), Number(o.rows ?? p.rows));
    await commitDraft(p);
    return summary();
  },
  async setPalette(o) {
    await onClaude();
    await commitDraft({ ...current("claude"), palette: o.colors as PaletteColor[] });
    return summary();
  },
  async placeImage(o) {
    await onClaude();
    if (o.fit === "contain" || o.fit === "cover" || o.fit === "stretch") placeImage(o.fit);
    if (o.fitSheetToImage) fitSheetToImage();
    if (typeof o.moveXmm === "number" || typeof o.moveYmm === "number" || typeof o.scale === "number") nudgeImage(Number(o.moveXmm ?? 0), Number(o.moveYmm ?? 0), Number(o.scale ?? 1));
    await refresh();
    return { settings: getSettings().place, ...summary() };
  },
  async convert(o) {
    await onClaude();
    updateSettings((o.settings ?? {}) as Partial<ImageSettings>);
    await commitDraft(convert(current("claude")));
    return { ...summary(), score: score(), settings: getSettings() };
  },
  async paint(o) {
    await onClaude();
    await commitDraft(withRings(current("claude"), o.rings as { row: number; col: number; color: number }[]));
    return { ...summary(), score: score() };
  },
  async fill(o) {
    await onClaude();
    await commitDraft(floodFill(current("claude"), Number(o.row), Number(o.col), Number(o.color)));
    return { ...summary(), score: score() };
  },
  async replaceColor(o) {
    await onClaude();
    await commitDraft(replaceColor(current("claude"), Number(o.from), Number(o.to)));
    return { ...summary(), score: score() };
  },
  async counts() {
    await onClaude();
    return { ...summary(), score: score() };
  },
  async rowChart() {
    await onClaude();
    return { text: rowChartText(current("claude")) };
  },
  async outlines(o) {
    await onClaude();
    const px = getSource();
    if (!px) throw new Error("no image loaded");
    const s = getSettings(), l = layout()!;
    const ringPx = l.sx / (s.place?.kx ?? 1);
    const thin = Number(o.thinRings ?? 1);
    return { layers: outlinesInImage(imageLabels(px, current("claude"), l, s), s.background, 0.5 * thin * ringPx).map((i) => ({ index: i, name: current("claude").palette[i]?.name })) };
  },
  async preview(o) {
    await onClaude();
    const kind = String(o.kind ?? "compare");
    if (kind === "rings") {
      preview!.fit();
      return { png: preview!.toPNG() };
    }
    if (kind === "chart") return { png: chartPng("claude") };
    return { png: compareImage(getSourceImage(), getSource(), current("claude"), layout()!, getSettings(), Number(o.width ?? 1000)) };
  },
  async exportData(o) {
    await onClaude();
    if (o.kind === "chart") return { png: chartPng("claude") };
    if (o.kind === "rings") {
      preview!.fit();
      return { png: preview!.toPNG() };
    }
    if (o.kind === "rows") return { text: rowChartText(current("claude")) };
    return { text: projectJson("claude") };
  },
};

let preview: Preview | null = null;

export function connectBridge(view: Preview): void {
  preview = view;
  const open = () => {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/bridge`);
    ws.onmessage = async (e) => {
      const { id, method, params } = JSON.parse(String(e.data)) as { id: number; method: string; params: Params };
      const fn = handlers[method];
      setStatus(`Claude: ${method}…`);
      try {
        if (!fn) throw new Error(`unknown method ${method}`);
        ws.send(JSON.stringify({ id, result: await fn(params ?? {}) }));
        setStatus(`Claude: ${method} done`);
      } catch (err) {
        ws.send(JSON.stringify({ id, error: err instanceof Error ? err.message : String(err) }));
        setStatus(`Claude: ${method} failed`);
      }
    };
    ws.onclose = () => setTimeout(open, 2000); // server not running yet or restarted
  };
  open();
}
