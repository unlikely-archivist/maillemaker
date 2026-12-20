import { describe, expect, it } from "vitest";
import { betaHtml } from "../src/server/beta-page.ts";

describe("beta page", () => {
  const index = `<!doctype html>\n<html>\n  <head>\n    <title>Maillemaker</title>\n  </head>\n  <body></body>\n</html>`;
  it("marks the page as the beta channel and renames it", () => {
    const out = betaHtml(index);
    expect(out).toContain('<meta name="maillemaker-channel" content="beta" />');
    expect(out).toContain("<title>Maillemaker (Beta)</title>");
    expect(out.indexOf("maillemaker-channel")).toBeLessThan(out.indexOf("<title>"));
  });
  it("leaves the rest of the page alone", () => {
    expect(betaHtml(index).replace(/\s*<meta name="maillemaker-channel"[^>]*>/, "").replace(" (Beta)", "")).toBe(index);
  });
});
