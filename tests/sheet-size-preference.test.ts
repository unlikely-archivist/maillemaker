import { afterEach, expect, test, vi } from "vitest";
import { readSizeMode, writeSizeMode } from "../src/app/sheet-size-preference.ts";

afterEach(() => vi.unstubAllGlobals());

test("keeps the explicitly picked unit across initializations", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });

  expect(readSizeMode()).toBe("rings");
  for (const unit of ["in", "cm", "rings"] as const) {
    writeSizeMode(unit);
    expect(readSizeMode()).toBe(unit);
  }
  storage.set("maillemaker:size-mode", "meters");
  expect(readSizeMode()).toBe("rings");
});

test("defaults to rings and allows writes when storage is blocked", () => {
  const unavailable = () => { throw new Error("Blocked storage"); };
  vi.stubGlobal("localStorage", { getItem: unavailable, setItem: unavailable });
  expect(readSizeMode()).toBe("rings");
  expect(() => writeSizeMode("cm")).not.toThrow();
});
