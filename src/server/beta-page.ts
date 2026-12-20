// Builds beta.html from index.html, so the beta page is always the current app plus a marker that turns on beta
// features (see src/app/channel.ts). beta.html is generated, not committed.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

export function betaHtml(indexHtml: string): string {
  // The beta stays out of search results, so nobody lands on unfinished weaves from a search
  return indexHtml
    .replace("<head>", '<head>\n    <meta name="maillemaker-channel" content="beta" />\n    <meta name="robots" content="noindex" />')
    .replace(/\s*<link rel="canonical"[^>]*>/, "")
    .replace(/<title>([^<]*)<\/title>/, "<title>$1 (Beta)</title>");
}

export function betaPage(root = process.cwd()): Plugin {
  const write = () => {
    const html = betaHtml(readFileSync(resolve(root, "index.html"), "utf8"));
    const out = resolve(root, "beta.html");
    let old = "";
    try { old = readFileSync(out, "utf8"); } catch { /* first build */ }
    if (old !== html) writeFileSync(out, html);
  };
  return {
    name: "maillemaker-beta-page",
    config() { write(); },
    configureServer(server) {
      server.watcher.on("change", (file) => { if (file === resolve(root, "index.html")) write(); });
    },
  };
}
