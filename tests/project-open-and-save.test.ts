import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newPattern, withRings } from "../src/core/pattern.ts";
import { toProjectFile } from "../src/core/project-file.ts";

vi.mock("../src/app/layouts.ts", () => ({ getLayouts: async () => [{}] }));

const ringSize = '16 SWG 1/4"';
const storage = new Map<string, string>();
const image = { dataUrl: "data:image/png;base64,broken", settings: {} };
const project = (image?: { dataUrl: string; settings: Record<string, unknown> }) =>
  JSON.stringify(toProjectFile(newPattern({ cols: 7, rows: 6, ringSize }), { projectName: "Opened", ringsPerHour: 90, image }));

let app: typeof import("../src/app/state.ts");
let files: typeof import("../src/app/files.ts");

beforeEach(async () => {
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { getElementById: (id: string) => (id === "busy" ? { hidden: true } : null) });
  vi.resetModules();
  app = await import("../src/app/state.ts");
  files = await import("../src/app/files.ts");
});
afterEach(() => vi.unstubAllGlobals());

const paint = (color: number) => app.setPattern(withRings(app.current("mine"), [{ row: 0, col: 0, color }]));

test("a project with an unreadable image leaves the open design and autosave alone", async () => {
  files.initAutosave();
  await paint(-1);
  files.saveAutosaveNow();
  const before = { pattern: app.current("mine"), name: app.state.projectName, speed: app.state.ringsPerHour, saved: new Map(storage) };
  files.imageHooks.prepare = async () => { throw new Error("bad image"); };
  await expect(files.loadProject(project(image))).rejects.toThrow("bad image");
  expect(app.current("mine")).toBe(before.pattern);
  expect(app.state.projectName).toBe(before.name);
  expect(app.state.ringsPerHour).toBe(before.speed);
  expect(storage).toEqual(before.saved);
});

test("an autosave with an unreadable image still brings the design back", async () => {
  storage.set("maillemaker:autosave:v1", project(image));
  files.imageHooks.prepare = async () => { throw new Error("bad image"); };
  expect(await files.restoreAutosave()).toBe(true);
  expect(app.current("mine").cols).toBe(7);
});

test("unsaved changes follow undo and redo relative to the last save", async () => {
  expect(app.isDirty()).toBe(false);
  await paint(-1);
  expect(app.isDirty()).toBe(true);
  app.markSaved();
  expect(app.isDirty()).toBe(false);
  await app.undoRedo(false);
  expect(app.isDirty()).toBe(true);
  await app.undoRedo(true);
  expect(app.isDirty()).toBe(false);
});

test("changes to project metadata count as unsaved changes", () => {
  for (const change of [
    () => { app.state.projectName = "New name"; },
    () => { app.state.ringsPerHour = 120; },
    () => { app.state.completedRows.add(3); },
    () => { app.state.sparePct = 10; },
    () => { app.state.preferredOffers["red"] = "shop"; },
    () => { app.state.priceOverrides["red"] = 0; },
  ]) {
    app.markSaved();
    change();
    expect(app.isDirty()).toBe(true);
  }
});

test("unsaved changes are still unsaved after a reload", async () => {
  await paint(-1);
  files.saveAutosaveNow();
  await files.restoreAutosave();
  expect(app.isDirty()).toBe(true);
  app.markSaved();
  files.saveAutosaveNow();
  await files.restoreAutosave();
  expect(app.isDirty()).toBe(false);
});

test("the save indicator says so when browser storage is full", async () => {
  const indicator = { textContent: "", title: "", classList: { toggle: () => {} } };
  vi.stubGlobal("document", { getElementById: (id: string) => (id === "busy" ? { hidden: true } : id === "save-indicator" ? indicator : null) });
  files.imageHooks.saved = () => ({ dataUrl: "x".repeat(5000), settings: {} });
  let room = 4000;
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    removeItem: () => {},
    setItem: (_: string, v: string) => { if (v.length > room) throw new Error("QuotaExceededError"); },
  });
  await paint(-1);
  files.saveAutosaveNow();
  expect(indicator.textContent).toBe("Picture not saved");
  room = 10;
  files.saveAutosaveNow();
  expect(indicator.textContent).toBe("Not saved");
  room = 1e6;
  files.saveAutosaveNow();
  expect(indicator.textContent).toBe("Autosaved*");
});

test("moving the tracing image autosaves and counts as unsaved, except on the suggested draft", () => {
  files.initAutosave();
  app.markSaved();
  app.ensureClaudeDraft();
  app.state.view = "claude";
  app.notifyImageChange();
  expect(app.isDirty()).toBe(false);
  expect(storage.has("maillemaker:autosave:v1")).toBe(false);
  app.state.view = "mine";
  app.notifyImageChange();
  expect(app.isDirty()).toBe(true);
  expect(storage.has("maillemaker:autosave:v1")).toBe(true);
});

const shopping = { sparePct: 10, preferredOffers: { red: "shop" }, priceOverrides: { red: 0, blue: 5.25 } };
const defaults = { sparePct: 0, preferredOffers: {}, priceOverrides: {} };

test("shopping settings round-trip with the project and reset on a new pattern", async () => {
  Object.assign(app.state, shopping);
  const saved = files.projectJson();
  await app.resetDocs(newPattern({ cols: 7, rows: 6, ringSize }));
  expect(app.state).toMatchObject(defaults);
  expect(app.state.preferredOffers).toEqual({});
  expect(app.state.priceOverrides).toEqual({});
  await files.loadProject(saved);
  expect(app.state).toMatchObject(shopping);
  expect(app.isDirty()).toBe(false);
});

test("autosave restores shopping settings even when the picture does not fit", async () => {
  files.initAutosave();
  files.imageHooks.saved = () => image;
  vi.stubGlobal("localStorage", {
    ...localStorage,
    setItem: (k: string, v: string) => {
      if (v.includes(image.dataUrl)) throw new Error("QuotaExceededError");
      storage.set(k, v);
    },
  });
  Object.assign(app.state, shopping);
  app.notifyMetaChange();
  Object.assign(app.state, defaults);
  expect(await files.restoreAutosave()).toBe(true);
  expect(app.state).toMatchObject(shopping);
  expect(app.isDirty()).toBe(true);
});

test("older projects open with default shopping settings", async () => {
  Object.assign(app.state, shopping);
  await files.loadProject(project());
  expect(app.state).toMatchObject(defaults);
  expect(app.state.preferredOffers).toEqual({});
  expect(app.state.priceOverrides).toEqual({});
});
