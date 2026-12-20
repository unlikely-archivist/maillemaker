// Inches or metric: which system shows first. Both are always shown where there's room, the other one second.
export type Units = "imperial" | "metric";

const KEY = "maillemaker:units";
const IMPERIAL_REGIONS = new Set(["US", "LR", "MM"]);
let units: Units | null = null;
const listeners: (() => void)[] = [];

/** First visit: go by the browser's region (US, Liberia and Myanmar use inches). */
export function defaultUnits(lang = typeof navigator === "undefined" ? "en-US" : navigator.language): Units {
  const region = /[-_]([A-Za-z]{2})\b/.exec(lang)?.[1]?.toUpperCase();
  if (region) return IMPERIAL_REGIONS.has(region) ? "imperial" : "metric";
  return lang.toLowerCase().startsWith("en") ? "imperial" : "metric";
}

export function getUnits(): Units {
  if (units) return units;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "imperial" || saved === "metric") return (units = saved);
  } catch { /* storage blocked */ }
  return (units = defaultUnits());
}

export function setUnits(next: Units): void {
  units = next;
  try { localStorage.setItem(KEY, next); } catch { /* still works for this visit */ }
  listeners.forEach((fn) => fn());
}

export function onUnitsChange(fn: () => void): void {
  listeners.push(fn);
}

/** The length unit to show first, then second. */
export function lengthUnits(): ["in", "cm"] | ["cm", "in"] {
  return getUnits() === "metric" ? ["cm", "in"] : ["in", "cm"];
}

/** Weight, first and second: grams for metric, ounces (troy for precious metals) for inches. */
export function weightTexts(grams: number, precious = false): [string, string] {
  const g = `${Math.round(grams)} g`;
  const oz = precious ? `${(grams / 31.1035).toFixed(2)} troy oz` : `${(grams / 28.3495).toFixed(1)} oz`;
  return getUnits() === "metric" ? [g, oz] : [oz, g];
}
