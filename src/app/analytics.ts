// Lightweight cookieless GoatCounter event helper (no-ops on localhost or when blocked).
declare global {
  interface Window {
    goatcounter?: {
      count?: (vars: { path: string; title?: string; event?: boolean }) => void;
    };
  }
}

export function trackEvent(path: string, title?: string): void {
  try {
    if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return;
    window.goatcounter?.count?.({ path, title, event: true });
  } catch {
    // ignore
  }
}

const sentThisVisit = new Set<string>();

/** Count something at most once per page load, e.g. "started a design" rather than every brush stroke. */
export function trackEventOnce(path: string, title?: string): void {
  if (sentThisVisit.has(path)) return;
  sentThisVisit.add(path);
  trackEvent(path, title);
}

/** The first ring painted (brush, fill, replace or keyboard) in this visit. */
export function trackStartedDesign(): void {
  trackEventOnce("design/started", "Started a design (first ring painted)");
}
