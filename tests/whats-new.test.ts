import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LATEST_UPDATE } from "../src/app/whats-new.ts";

describe("What's new", () => {
  it("LATEST_UPDATE matches the newest entry on whats-new.html, so the app's dot shows for it", () => {
    const html = readFileSync(new URL("../whats-new.html", import.meta.url), "utf8");
    const dates = [...html.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})">/g)].map((m) => m[1]);
    expect(dates.length).toBeGreaterThan(0);
    expect(LATEST_UPDATE.replace(/\.\d+$/, "")).toBe(dates[0]);
    expect([...dates].sort().reverse()).toEqual(dates); // newest first
  });
});
