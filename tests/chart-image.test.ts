import { afterEach, describe, expect, it, vi } from "vitest";
import { newPattern } from "../src/core/pattern.ts";
import { drawChart } from "../src/app/chart-image.ts";

const pattern = newPattern({ cols: 20, rows: 20, ringSize: "18g 3/16in" });
const longTitle = "A very long project name for a wall hanging gift · 18g 3/16in · 400 rings";

function captureChart(title: string) {
  const width = (text: string) => Array.from(text).reduce((n, char) => n + (char === " " ? 4 : 9), 0);
  const context = {
    measureText: (text: string) => ({ width: width(text) }),
    fillText: vi.fn<(text: string, x: number, y: number) => void>(),
    fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    stroke: vi.fn(), fill: vi.fn(), arc: vi.fn<(x: number, y: number) => void>(), strokeRect: vi.fn(),
  };
  const canvas = { width: 0, height: 0, getContext: () => context };
  vi.stubGlobal("document", { createElement: () => canvas });
  drawChart(pattern, title, "First detail\nSecond detail");
  const calls = context.fillText.mock.calls;
  return {
    canvas, width,
    titleLines: calls.slice(0, calls.findIndex(([text]) => text === "First detail")),
    detail: calls.find(([text]) => text === "Second detail")!,
    firstColumnY: calls.find(([text]) => text === "1")![2],
    firstRingY: context.arc.mock.calls[0][1],
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("printable chart title", () => {
  it.each(["Wall hanging", longTitle])("gives column numbers their own line below %s", (title) => {
    const chart = captureChart(title);
    expect(chart.firstColumnY - chart.detail[2]).toBeGreaterThanOrEqual(14);
    expect(chart.firstColumnY).toBeLessThan(chart.firstRingY);
  });

  it("keeps a short title on one line", () => {
    const chart = captureChart("Wall hanging");
    expect(chart.titleLines).toEqual([["Wall hanging", 48, 24]]);
  });

  it("keeps long project titles and ring information inside the chart", () => {
    const chart = captureChart(longTitle);
    const short = captureChart("Wall hanging");
    expect(chart.canvas.width).toBe(short.canvas.width);
    expect(chart.titleLines.length).toBeGreaterThan(1);
    expect(chart.titleLines.map(([text]) => text).join(" ")).toBe(longTitle);
    for (const [text, x] of chart.titleLines) {
      expect(x + chart.width(text)).toBeLessThanOrEqual(chart.canvas.width - x);
    }
    const addedHeight = chart.canvas.height - short.canvas.height;
    expect(addedHeight).toBeGreaterThan(0);
    expect(chart.detail[2] - short.detail[2]).toBe(addedHeight);
    expect(chart.firstRingY - short.firstRingY).toBe(addedHeight);
  });

  it("wraps long unbroken names without discarding Unicode code points", () => {
    const title = "🌻".repeat(120);
    const chart = captureChart(title);
    expect(chart.titleLines.length).toBeGreaterThan(1);
    expect(chart.titleLines.map(([text]) => text).join("")).toBe(title);
    for (const [text, x] of chart.titleLines) {
      expect(x + chart.width(text)).toBeLessThanOrEqual(chart.canvas.width - x);
    }
  });
});
