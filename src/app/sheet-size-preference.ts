export type SizeMode = "rings" | "in" | "cm";

const KEY = "maillemaker:size-mode";

export function readSizeMode(): SizeMode {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "in" || saved === "cm") return saved;
  } catch {
    // Storage may be unavailable in some browsers.
  }
  return "rings";
}

export function writeSizeMode(mode: SizeMode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // The current selection can still work without storage.
  }
}
