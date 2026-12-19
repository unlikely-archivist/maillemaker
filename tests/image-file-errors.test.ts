import { afterEach, expect, test, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

test("a damaged picture tells the user instead of failing silently", async () => {
  const status = { textContent: "" };
  vi.stubGlobal("document", { getElementById: (id: string) => (id === "status" ? status : null) });
  vi.stubGlobal("FileReader", class {
    result = "data:image/png;base64,broken";
    onload?: () => void;
    readAsDataURL() { this.onload!(); }
  });
  vi.stubGlobal("Image", class {
    src = "";
    async decode() { throw new Error("The source image cannot be decoded."); }
  });
  const { getSource, loadImageFile } = await import("../src/app/image-panel.ts");
  await loadImageFile(new File(["not an image"], "photo.png", { type: "image/png" }));
  expect(status.textContent).toBe("Couldn't open photo.png. Try a PNG, JPG or WebP picture.");
  expect(getSource()).toBeNull();
});
