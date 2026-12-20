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
    expect(betaHtml(index).replace(/\s*<meta name="(maillemaker-channel|robots)"[^>]*>/g, "").replace(" (Beta)", "")).toBe(index);
  });
  it("keeps the beta out of search results", () => {
    const withCanonical = index.replace("</title>", '</title>\n    <link rel="canonical" href="https://erynmontgomery.com/maillemaker/" />');
    const out = betaHtml(withCanonical);
    expect(out).toContain('<meta name="robots" content="noindex" />');
    expect(out).not.toContain("canonical");
  });
  it("the real index.html has valid structured data for search engines", async () => {
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
    const data = JSON.parse(json);
    expect(data["@type"]).toBe("SoftwareApplication");
    expect(data.offers.price).toBe("0");
    expect(html).not.toMatch(/name="robots"/);
  });
});
