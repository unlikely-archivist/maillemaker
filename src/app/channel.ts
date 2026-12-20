// Which copy of the app this is. beta.html is index.html plus
// <meta name="maillemaker-channel" content="beta">, written by src/server/beta-page.ts.
// The beta page unlocks weaves that are still being checked and keeps its own autosave.
export const IS_BETA =
  typeof document !== "undefined" &&
  typeof document.querySelector === "function" &&
  document.querySelector('meta[name="maillemaker-channel"][content="beta"]') !== null;

/** Browser storage key for this copy of the app, so beta designs never overwrite main-app ones. */
export function channelKey(key: string): string {
  return IS_BETA ? key.replace(/^maillemaker:/, "maillemaker:beta:") : key;
}

export function betaUrl(): string {
  return new URL("beta.html", document.baseURI).href;
}
