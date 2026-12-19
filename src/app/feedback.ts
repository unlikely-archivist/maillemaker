// "Send feedback": messages go to the contact form on erynmontgomery.com. Bug reports are easier to act on with the
// setup they happened in, so the Help window can copy a few plain details to paste into the form. No design or
// personal info is included.
import { EMPTY } from "../core/pattern.ts";
import { current, setStatus } from "./state.ts";

export const FEEDBACK_URL = "https://erynmontgomery.com/?about=maillemaker#contact";

export function bugDetails(): string {
  const p = current();
  const rings = p.rings.filter((v) => v !== EMPTY).length;
  const touch = navigator.maxTouchPoints > 0 ? "touch" : "no touch";
  return [
    "Maillemaker bug details",
    `Page: ${location.origin}${location.pathname}`,
    `Browser: ${navigator.userAgent}`,
    `Screen: ${window.innerWidth}×${window.innerHeight} window, ${screen.width}×${screen.height} screen, ${touch}`,
    `Sheet: ${p.ringSizes.join(" + ")}, ${p.defaultMetal ?? "metal not set"}, ${p.cols}×${p.rows} rings, ${p.rowMode} rows, ${p.palette.length} ${p.palette.length === 1 ? "color" : "colors"}, ${rings} rings placed`,
    `Date: ${new Date().toISOString().slice(0, 10)}`,
  ].join("\n");
}

export function initFeedback(): void {
  const btn = document.getElementById("btn-copy-bug-details");
  if (!btn) return;
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(bugDetails());
      setStatus("Bug details copied. Paste them into your message.");
      btn.textContent = "Copied!";
      window.setTimeout(() => { btn.textContent = "Copy bug details"; }, 2000);
    } catch {
      setStatus("Couldn't copy. Your browser blocked the clipboard.", true);
    }
  };
}
