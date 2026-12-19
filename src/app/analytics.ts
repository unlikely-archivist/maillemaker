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
