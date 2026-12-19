// Printable fabrication build chart: numbered colorblind-friendly circles, explicit gap symbols, 5-ring grid,
// weave direction arrow, dimensions estimate, and color legend with ring counts.
import { hexToRgb } from "../core/color.ts";
import { countRings } from "../core/counts.ts";
import { EMPTY, rowLength, type Pattern } from "../core/pattern.ts";

function contrastInk(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.56 ? "#111111" : "#ffffff";
}

const TITLE_FONT = "bold 14px sans-serif";
const TITLE_LINE_HEIGHT = 17;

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

export function drawChart(p: Pattern, title: string, subtitle = "Weave direction: Row 1 at top, left → right · Dashed ○ = gap (no ring)"): HTMLCanvasElement {
  const cell = p.cols > 70 || p.rows > 70 ? 15 : 19;
  const margin = 48;
  const subtitleLines = subtitle.split("\n");
  const legendRow = 24;
  const used = [...countRings(p).entries()].sort((a, b) => b[1] - a[1]);
  const gridW = (p.cols + 0.5) * cell;
  const gridH = p.rows * cell;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(540, Math.ceil(gridW + margin * 2));
  const g = canvas.getContext("2d")!;
  g.font = TITLE_FONT;
  const titleLines = wrapTitle(g, title, canvas.width - 2 * margin);
  const extraTitleHeight = (titleLines.length - 1) * TITLE_LINE_HEIGHT;
  const topHeader = 42 + 14 * subtitleLines.length + extraTitleHeight;
  canvas.height = Math.ceil(topHeader + gridH + margin + 36 + used.length * legendRow);

  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, canvas.width, canvas.height);

  // Header
  g.fillStyle = "#111111";
  g.font = TITLE_FONT;
  titleLines.forEach((line, i) => g.fillText(line, margin, 24 + TITLE_LINE_HEIGHT * i));
  g.fillStyle = "#555555";
  g.font = "11px sans-serif";
  subtitleLines.forEach((line, i) => g.fillText(line, margin, 41 + extraTitleHeight + 14 * i));

  // Column markers every 5 rings
  g.font = "10px monospace";
  g.textAlign = "center";
  g.fillStyle = "#444444";
  for (let c = 0; c < p.cols; c += 5) {
    const cx = margin + c * cell + cell / 2;
    g.fillText(String(c + 1), cx, topHeader - 6);
    if (c > 0) {
      g.strokeStyle = "#dddddd";
      g.beginPath();
      g.moveTo(margin + c * cell, topHeader);
      g.lineTo(margin + c * cell, topHeader + gridH);
      g.stroke();
    }
  }

  // Rows & rings
  for (let r = 0; r < p.rows; r++) {
    const cy = topHeader + r * cell + cell / 2;
    g.textAlign = "right";
    g.fillStyle = "#444444";
    g.font = "10px monospace";
    g.fillText(String(r + 1), margin - 8, cy + 3);

    if (r % 5 === 4) {
      g.strokeStyle = "#cccccc";
      g.beginPath();
      g.moveTo(margin, topHeader + (r + 1) * cell);
      g.lineTo(margin + gridW, topHeader + (r + 1) * cell);
      g.stroke();
    }

    for (let c = 0; c < rowLength(p, r); c++) {
      const idx = p.rings[r * p.cols + c];
      const x = margin + c * cell + (r % 2) * (cell / 2) + cell / 2;
      if (idx === EMPTY) {
        // Explicit dashed gap symbol so makers never lose count
        g.save();
        g.setLineDash([2, 2]);
        g.strokeStyle = "#999999";
        g.beginPath();
        g.arc(x, cy, cell * 0.34, 0, Math.PI * 2);
        g.stroke();
        g.restore();
        continue;
      }
      const hex = p.palette[idx]?.hex ?? "#ff00ff";
      g.beginPath();
      g.arc(x, cy, cell * 0.43, 0, Math.PI * 2);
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
  g.fillStyle = "#111111";
  g.font = "bold 12px sans-serif";
  g.fillText("LEGEND & RING COUNTS", margin, y - 14);
  for (const [idx, n] of used) {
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
    g.fillText(`${p.palette[idx]?.name ?? `color ${idx + 1}`}: ${n.toLocaleString()} rings`, margin + 24, y);
    y += legendRow;
  }
  return canvas;
}
