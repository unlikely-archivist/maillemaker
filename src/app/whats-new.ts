// "What's new": the date of the newest entry on whats-new.html, and a dot on the app's link until it's been read.
// When you add an entry to whats-new.html, set LATEST_UPDATE to its date (a test checks they match). For a second
// entry on the same day, add ".2", ".3"…: visitors who saw the day's earlier entry still get the dot.
export const LATEST_UPDATE = "2026-12-20.2";

const KEY = "maillemaker.whatsNewSeen";

function read(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
function write(v: string): void {
  try { localStorage.setItem(KEY, v); } catch { /* private mode: no dot, no harm */ }
}

/** True when there's an update this visitor hasn't seen. First-time visitors start caught up. */
export function hasUnseenUpdate(): boolean {
  const seen = read();
  if (seen === null) { write(LATEST_UPDATE); return false; }
  return seen < LATEST_UPDATE;
}

export function markUpdatesSeen(): void {
  write(LATEST_UPDATE);
}

/** Show the dot on any "What's new" link in the app, and clear it once clicked. */
export function initWhatsNewLinks(): void {
  const links = document.querySelectorAll<HTMLAnchorElement>("a[data-whats-new]");
  if (!links.length) return;
  const unseen = hasUnseenUpdate();
  links.forEach((a) => {
    a.classList.toggle("has-update", unseen);
    if (unseen) a.title = "New since your last visit";
    a.addEventListener("click", () => {
      markUpdatesSeen();
      document.querySelectorAll("a[data-whats-new]").forEach((x) => { x.classList.remove("has-update"); x.removeAttribute("title"); });
    });
  });
}
