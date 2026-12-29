// Printable fabrication build chart: numbered colorblind-friendly circles, explicit gap symbols, 5-ring grid,
// weave direction arrow, dimensions estimate, and color legend with ring counts.
import { hexToRgb } from "../core/color.ts";
import { sizeGroups } from "../core/counts.ts";
import { forEachJoin, isJapanese, joinEndsPresent, joinTarget, perJoin, smallColor } from "../core/japanese.ts";
import { EMPTY, rowLength, type Pattern } from "../core/pattern.ts";
import { setTypeText, type SetPlan } from "../core/sets.ts";

function contrastInk(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.56 ? "#111111" : "#ffffff";
}

const TITLE_FONT = "bold 14px sans-serif";
const TITLE_LINE_HEIGHT = 17;
const SUBTITLE_LINE_HEIGHT = 14;

// Wrap measured text without narrowing the chart or shrinking the type.
function wrapTitle(g: CanvasRenderingContext2D, title: string, width: number): string[] {
  if (g.measureText(title).width <= width) return [title];

  const lines: string[] = [];
  let line = "";
  for (const word of title.trim().split(/\s+/u)) {
    const candidate = line ? `${line} ${word}` : word;
    if (g.measureText(candidate).width <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    // Long words can still exceed the full header width; split at code points.
    for (const char of word) {
      if (line && g.measureText(line + char).width > width) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Just under the 16384 × 16384 pixel area desktop browsers can draw. */
const MAX_CHART_PIXELS = 260_000_000;

/**
 * With `sets`, the chart shows 4-in-1 sets instead of palette numbers: each set center is a bold ring carrying
 * its set number, with lines to the rings through it, and joining rings are smaller dots in their color.
 */
export function drawChart(p: Pattern, title: string, subtitle = "Weave direction: Row 1 at top, left → right · Dashed ○ = gap (no ring)", sets?: SetPlan, scale = 1): HTMLCanvasElement {
  const jp = isJapanese(p);
  // Japanese charts space the large rings out on their hexagonal grid so the small rings between them show
  const cell = jp ? (p.cols > 50 || p.rows > 50 ? 34 : 44) : p.cols > 70 || p.rows > 70 ? 15 : 19;
  const rowH = jp ? cell * 0.866 : cell;
  const margin = 48;
  const subtitleLines = subtitle.split("\n");
  const legendRow = 24;
  const groups = sizeGroups(p);
  const legendLines = groups.reduce((n, gr) => n + gr.colors.length + (gr.label ? 1 : 0), 0);
  const gridW = (p.cols + 0.5) * cell;
  const gridH = p.rows * rowH;
  const canvas = document.createElement("canvas");
  const W = Math.max(540, Math.ceil(gridW + margin * 2));
  const g = canvas.getContext("2d")!;
  g.font = TITLE_FONT;
  const titleLines = wrapTitle(g, title, W - 2 * margin);
  const extraTitleHeight = (titleLines.length - 1) * TITLE_LINE_HEIGHT;
  const subtitleY = 41 + extraTitleHeight;
  const columnY = subtitleY + SUBTITLE_LINE_HEIGHT * subtitleLines.length;
  const topHeader = columnY + 6;
  const legendRows = sets ? 3 + sets.types.length + sets.joining.size + (sets.loose.size ? 1 + sets.loose.size : 0) : legendLines;
  const H = Math.ceil(topHeader + gridH + margin + 36 + legendRows * legendRow);
  scale = Math.min(scale, Math.sqrt(MAX_CHART_PIXELS / (W * H))); // a bigger canvas comes out blank
  canvas.width = W * scale; // resizing resets the context, so scale after
  canvas.height = H * scale;
  if (scale !== 1) g.setTransform(scale, 0, 0, scale, 0, 0);

  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, W, H);

  // Header
  g.fillStyle = "#111111";
  g.font = TITLE_FONT;
  titleLines.forEach((line, i) => g.fillText(line, margin, 24 + TITLE_LINE_HEIGHT * i));
  g.fillStyle = "#555555";
  g.font = "11px sans-serif";
  subtitleLines.forEach((line, i) => g.fillText(line, margin, subtitleY + SUBTITLE_LINE_HEIGHT * i));

  // Column markers every 5 rings
  g.font = "10px monospace";
  g.textAlign = "center";
  g.fillStyle = "#444444";
  for (let c = 0; c < p.cols; c += 5) {
    const cx = margin + c * cell + cell / 2;
    g.fillText(String(c + 1), cx, columnY);
    if (c > 0 && !jp) {
      g.strokeStyle = "#dddddd";
      g.beginPath();
      g.moveTo(margin + c * cell, topHeader);
      g.lineTo(margin + c * cell, topHeader + gridH);
      g.stroke();
    }
  }

  const ringX = (r: number, c: number) => margin + c * cell + (r % 2) * (cell / 2) + cell / 2;
  const ringY = (r: number) => topHeader + r * rowH + rowH / 2;
  if (sets) {
    // Shade each set as a diamond behind its rings, so the 5 rings read as one unit
    for (const s of sets.sets) {
      const cx = ringX(...s.center), cy = ringY(s.center[0]);
      const pts = s.outer.map(([r, c]) => [ringX(r, c), ringY(r)] as const)
        .sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
      g.beginPath();
      if (pts.length >= 3) {
        pts.forEach(([x, y], i) => {
          const ex = cx + (x - cx) * 1.32, ey = cy + (y - cy) * 1.32;
          if (i) g.lineTo(ex, ey); else g.moveTo(ex, ey);
        });
        g.closePath();
      } else {
        g.arc(cx, cy, cell * 0.95, 0, Math.PI * 2);
      }
      g.fillStyle = "#e4e4e8";
      g.fill();
      g.strokeStyle = "#8a8a92";
      g.lineWidth = 1.5;
      g.stroke();
      g.lineWidth = 1;
    }
  }

  // Japanese small rings: a bar across each join (two side by side for 12-2), under the large-ring dots
  if (jp) {
    const per = perJoin(p);
    const at = (r: number, c: number) => [margin + c * cell + (r % 2) * (cell / 2) + cell / 2, topHeader + r * rowH + rowH / 2];
    forEachJoin(p, (r, c, k) => {
      if (!joinEndsPresent(p, r, c, k)) return;
      const [ax, ay] = at(r, c), [bx, by] = at(...joinTarget(r, c, Math.floor(k / per)));
      const len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
      const side = per === 2 ? (k % 2 === 0 ? 1 : -1) * cell * 0.1 : 0;
      const mx = (ax + bx) / 2 - uy * side, my = (ay + by) / 2 + ux * side;
      const idx = smallColor(p, r, c, k);
      g.save();
      g.translate(mx, my);
      g.rotate(Math.atan2(uy, ux));
      const w = cell * 0.42, h = per === 2 ? cell * 0.18 : cell * 0.27;
      if (idx === EMPTY) {
        g.setLineDash([2, 2]);
        g.strokeStyle = "#999999";
        g.strokeRect(-w / 2, -h / 2, w, h);
      } else {
        g.fillStyle = p.palette[idx]?.hex ?? "#ff00ff";
        g.fillRect(-w / 2, -h / 2, w, h);
        g.strokeStyle = "rgba(0,0,0,0.5)";
        g.strokeRect(-w / 2, -h / 2, w, h);
      }
      g.restore();
      if (idx !== EMPTY) {
        // palette number on every small ring too, upright so it reads the same on every join
        const hex = p.palette[idx]?.hex ?? "#ff00ff";
        g.fillStyle = contrastInk(hex);
        g.font = `bold ${per === 2 ? 7 : 9}px monospace`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(String(idx + 1), mx, my + 0.5);
        g.textBaseline = "alphabetic";
      }
    });
  }

  // Rows & rings
  for (let r = 0; r < p.rows; r++) {
    const cy = topHeader + r * rowH + rowH / 2;
    g.textAlign = "right";
    g.fillStyle = "#444444";
    g.font = "10px monospace";
    g.fillText(String(r + 1), margin - 8, cy + 3);

    if (r % 5 === 4 && !jp) {
      g.strokeStyle = "#cccccc";
      g.beginPath();
      g.moveTo(margin, topHeader + (r + 1) * cell);
      g.lineTo(margin + gridW, topHeader + (r + 1) * cell);
      g.stroke();
    }

    for (let c = 0; c < rowLength(p, r); c++) {
      const idx = p.rings[r * p.cols + c];
      const x = ringX(r, c);
      if (idx === EMPTY) {
        // Explicit dashed gap symbol so makers never lose count
        g.save();
        g.setLineDash([2, 2]);
        g.strokeStyle = "#999999";
        g.beginPath();
        g.arc(x, cy, cell * (jp ? 0.24 : 0.34), 0, Math.PI * 2);
        g.stroke();
        g.restore();
        continue;
      }
      const hex = p.palette[idx]?.hex ?? "#ff00ff";
      if (sets) {
        const role = sets.roles[r * p.cols + c];
        const id = sets.setIdAt[r * p.cols + c];
        g.beginPath();
        g.arc(x, cy, cell * (role === "center" ? 0.46 : role === "join" ? 0.27 : 0.4), 0, Math.PI * 2);
        g.fillStyle = hex;
        g.fill();
        g.strokeStyle = role === "center" ? "#000000" : "rgba(0,0,0,0.45)";
        g.lineWidth = role === "center" ? 2.5 : 1;
        if (role === "loose") g.setLineDash([3, 2]);
        g.stroke();
        g.setLineDash([]);
        g.lineWidth = 1;
        if (role === "center") {
          const label = String(id);
          g.fillStyle = contrastInk(hex);
          g.font = `bold ${label.length > 2 ? 7 : cell >= 18 ? 9 : 8}px monospace`;
          g.textAlign = "center";
          g.fillText(label, x, cy + 3);
        }
        continue;
      }
      g.beginPath();
      g.arc(x, cy, cell * (jp ? 0.27 : 0.43), 0, Math.PI * 2);
      g.fillStyle = hex;
      g.fill();
      g.strokeStyle = "rgba(0,0,0,0.45)";
      g.stroke();

      // Colorblind-friendly palette number inside every ring
      g.fillStyle = contrastInk(hex);
      g.font = `bold ${cell >= 18 ? 9 : 8}px monospace`;
      g.textAlign = "center";
      g.fillText(String(idx + 1), x, cy + 3);
    }
  }

  // Legend
  g.textAlign = "left";
  let y = topHeader + gridH + 34;
  if (sets) {
    drawSetsLegend(g, p, sets, margin, y, legendRow);
    return canvas;
  }
  g.fillStyle = "#111111";
  g.font = "bold 12px sans-serif";
  g.fillText("LEGEND & RING COUNTS", margin, y - 14);
  for (const gr of groups) {
    if (gr.label) {
      g.fillStyle = "#111111";
      g.font = "bold 11.5px sans-serif";
      g.textAlign = "left";
      g.fillText(`${gr.label} (${gr.ringSize})${gr.label === "Small rings" ? ": bars between the large rings" : ""}`, margin, y);
      y += legendRow;
    }
    for (const { index: idx, count: n } of gr.colors) {
      const hex = p.palette[idx]?.hex ?? "#ff00ff";
      g.fillStyle = hex;
      g.fillRect(margin, y - 12, 16, 16);
      g.strokeStyle = "#444444";
      g.strokeRect(margin, y - 12, 16, 16);
      g.fillStyle = contrastInk(hex);
      g.font = "bold 10px monospace";
      g.textAlign = "center";
      g.fillText(String(idx + 1), margin + 8, y);

      g.textAlign = "left";
      g.fillStyle = "#111111";
      g.font = "12.5px sans-serif";
      g.fillText(`${p.palette[idx]?.name ?? `color ${idx + 1}`}: ${n.toLocaleString()} ring${n === 1 ? "" : "s"}`, margin + 24, y);
      y += legendRow;
    }
  }
  return canvas;
}

function swatch(g: CanvasRenderingContext2D, hex: string, x: number, y: number, r: number, bold = false): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = hex;
  g.fill();
  g.strokeStyle = bold ? "#000000" : "#444444";
  g.lineWidth = bold ? 2 : 1;
  g.stroke();
  g.lineWidth = 1;
}

function drawSetsLegend(g: CanvasRenderingContext2D, p: Pattern, sets: SetPlan, margin: number, top: number, rowH: number): void {
  const hex = (i: number) => p.palette[i]?.hex ?? "#ff00ff";
  const name = (i: number) => p.palette[i]?.name ?? `color ${i + 1}`;
  let y = top;
  let first = true;
  const heading = (text: string) => {
    if (!first) y += 10;
    first = false;
    g.textAlign = "left";
    g.fillStyle = "#111111";
    g.font = "bold 12px sans-serif";
    g.fillText(text, margin, y - 14 + 10);
    y += rowH;
  };
  heading("4-IN-1 SETS: make these first");
  for (const t of sets.types) {
    swatch(g, hex(t.center), margin + 8, y - 4, 8, true);
    g.fillStyle = contrastInk(hex(t.center));
    g.font = "bold 9px monospace";
    g.textAlign = "center";
    g.fillText(String(t.id), margin + 8, y - 1);
    t.outer.forEach((c, i) => swatch(g, hex(c), margin + 24 + i * 13, y - 4, 5.5));
    g.textAlign = "left";
    g.fillStyle = "#111111";
    g.font = "12.5px sans-serif";
    g.fillText(`Set ${t.id}: ${setTypeText(p, t)} × ${t.count.toLocaleString()}${t.outer.length < 4 ? " (edge)" : ""}`, margin + 80, y);
    y += rowH;
  }
  heading("JOINING RINGS: close each through 4 rings of neighboring sets");
  for (const [c, n] of [...sets.joining.entries()].sort((a, b) => b[1] - a[1])) {
    swatch(g, hex(c), margin + 8, y - 4, 5);
    g.textAlign = "left";
    g.fillStyle = "#111111";
    g.font = "12.5px sans-serif";
    g.fillText(`${name(c)}: ${n.toLocaleString()} joining ring${n === 1 ? "" : "s"}`, margin + 24, y);
    y += rowH;
  }
  if (sets.loose.size) {
    heading("RINGS IN NO SET (dashed): add them on their own");
    for (const [c, n] of [...sets.loose.entries()].sort((a, b) => b[1] - a[1])) {
      swatch(g, hex(c), margin + 8, y - 4, 6);
      g.textAlign = "left";
      g.fillStyle = "#111111";
      g.font = "12.5px sans-serif";
      g.fillText(`${name(c)}: ${n.toLocaleString()} ring${n === 1 ? "" : "s"}`, margin + 24, y);
      y += rowH;
    }
  }
}
