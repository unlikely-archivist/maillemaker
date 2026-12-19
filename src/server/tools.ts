// MCP tools. Each design tool runs in the open app tab (see bridge.ts) on Claude's draft, so the user watches it happen.
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { colorSchema } from "../core/project-file.ts";
import { call } from "./bridge.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const NOTES = resolve(ROOT, "local/claude-notes.md");
const EXPORTS = resolve(ROOT, "local/exports");
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const INSTRUCTIONS = `maillemaker designs European 4-in-1 chainmaille inlays. Edits go to "Claude's draft" in the user's open browser tab; the user can adopt it.
Start every session with get_notes: it holds lessons from earlier runs. When you learn something that would help next time (settings that worked, mistakes, the user's preferences), save it with add_note.
For a new image, generate with the project-local npm run inlay command, then use review_inlay on editable.maillemaker.json. For interactive refinements, the existing loop is: load_image → set_sheet (size) → place_image → convert → get_preview (compare) → look at it critically → adjust settings or paint fixes → repeat until it matches the image.`;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const text = (v: unknown): { content: Content[] } => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 1) }] });
const png = (dataUrl: string): Content => ({ type: "image", data: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType: "image/png" });

const ringEdit = z.object({ row: z.number().int().min(0), col: z.number().int().min(0), color: z.number().int().min(-1) });
const imageSettings = z
  .object({
    colorMode: z.enum(["auto", "palette"]).describe("auto: pick the best colorCount colors; palette: use every allowed color"),
    colorCount: z.number().int().min(1).max(32),
    allowed: z.array(z.number().int()).describe("usable palette indices; [] = all"),
    background: z.number().int().describe("palette index of the base metal / empty areas"),
    knockout: z.boolean().describe("treat the image's edge color as background"),
    sampling: z.enum(["average", "mode"]),
    detail: z.number().min(0).describe("mode sampling: weight of non-background colors; higher keeps thin lines"),
    dither: z.enum(["none", "checker", "diffusion"]),
    removeLone: z.boolean(),
    minRegion: z.number().int().min(0).describe("merge color regions smaller than this many rings"),
    thinLines: z.number().min(0).describe("remove image lines thinner than this many rings before sampling; regrow them with outlines"),
    outlines: z.array(z.number().int()).describe("palette colors grown around shapes, one ring per layer, inside → out"),
    outlineInto: z.number().int().describe("outlines grow into base metal and this color (-1 = base metal only)"),
    adjust: z.object({ brightness: z.number(), contrast: z.number(), saturation: z.number() }).partial(),
    crop: z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() }).partial().describe("fraction trimmed from each side"),
  })
  .partial();

function expandPath(p: string): string {
  return resolve(p.startsWith("~/") ? homedir() + p.slice(1) : p);
}

export function createMcpServer(): McpServer {
  const server = new McpServer({ name: "maillemaker", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  const bridged = (name: string, description: string, method: string, inputSchema: z.ZodRawShape = {}) =>
    server.registerTool(name, { description, inputSchema }, async (args: Record<string, unknown>) => text(await call(method, args)));

  server.registerTool("get_notes", { description: "Read the design lessons saved in earlier sessions. Call this first." }, async () =>
    text(await readFile(NOTES, "utf8").catch(() => "(no notes yet)")),
  );
  server.registerTool(
    "add_note",
    { description: "Save a lesson for future sessions (what worked, what failed, the user's preferences). One short line.", inputSchema: { note: z.string().min(1).max(1000), topic: z.string().max(60).optional() } },
    async ({ note, topic }) => {
      await mkdir(resolve(ROOT, "local"), { recursive: true });
      await appendFile(NOTES, `- ${new Date().toISOString().slice(0, 10)}${topic ? ` [${topic}]` : ""} ${note.replace(/\s+/g, " ")}\n`);
      return text("saved");
    },
  );

  server.registerTool("review_inlay", {description:"Show a generated editable.maillemaker.json as a separate draft in the browser.", inputSchema:{path:z.string()}},async ({path})=>{
    const file=expandPath(path);
    if(extname(file)!==".json" || (await stat(file)).size>16*1024*1024) throw new Error("Choose a Maillemaker JSON file under 16 MB.");
    return text(await call("reviewProject",{json:await readFile(file,"utf8")}));
  });
  bridged("get_state", "Sheet size, ring size, palette (indices), ring sizes available, counts, image settings and the current match score.", "getState");
  server.registerTool(
    "load_image",
    { description: "Load an image file from this computer as the design source (shown as an overlay).", inputSchema: { path: z.string().describe("absolute path, ~ allowed") } },
    async ({ path }) => {
      const file = expandPath(path);
      const mime = IMAGE_TYPES[extname(file).toLowerCase()];
      if (!mime) throw new Error(`not an image (${Object.keys(IMAGE_TYPES).join(", ")})`);
      if ((await stat(file)).size > MAX_IMAGE_BYTES) throw new Error("image is over 25 MB");
      return text(await call("loadImage", { dataUrl: `data:${mime};base64,${(await readFile(file)).toString("base64")}` }));
    },
  );
  bridged("set_sheet", "Change the sheet. Give widthIn+heightIn to size it physically, or cols/rows in rings. ringSize like '16 SWG 1/4\"'. relax 0 = tight weave, 1 = loose.", "setSheet", {
    ringSize: z.string().optional(),
    relax: z.number().min(0).max(1).optional(),
    rowMode: z.enum(["equal", "alternating"]).optional(),
    widthIn: z.number().positive().max(60).optional(),
    heightIn: z.number().positive().max(60).optional(),
    cols: z.number().int().min(2).max(400).optional(),
    rows: z.number().int().min(2).max(400).optional(),
  });
  bridged("set_palette", "Replace the palette. Ring colors are palette indices, so keep existing indices stable when possible.", "setPalette", {
    colors: z.array(colorSchema).min(1).max(32),
  });
  bridged("place_image", "Position the image on the sheet: fit (contain/cover/stretch), or fitSheetToImage to resize the sheet's height to the image, or move (mm) and scale about its center.", "placeImage", {
    fit: z.enum(["contain", "cover", "stretch"]).optional(),
    fitSheetToImage: z.boolean().optional(),
    moveXmm: z.number().optional(),
    moveYmm: z.number().optional(),
    scale: z.number().positive().optional(),
  });
  bridged("convert", "Convert the image into rings with these settings (merged into the current ones). Returns counts and a 0–1 match score.", "convert", { settings: imageSettings.optional() });
  bridged("paint_rings", "Set individual rings. color is a palette index (-1 = no ring).", "paint", { rings: z.array(ringEdit).min(1).max(20000) });
  bridged("fill_region", "Flood-fill the same-colored region containing a ring.", "fill", { row: z.number().int().min(0), col: z.number().int().min(0), color: z.number().int().min(-1) });
  bridged("replace_color", "Change every ring of one palette color to another.", "replaceColor", { from: z.number().int(), to: z.number().int() });
  bridged("get_counts", "Rings per color, total, size, weight, and the match score.", "counts");
  bridged("get_row_chart", "Row-by-row build chart as text.", "rowChart");
  bridged("detect_outlines", "Guess the outline colors in the image (inside → out) for thin-line logos.", "outlines", { thinRings: z.number().min(0).optional() });

  server.registerTool(
    "get_preview",
    {
      description: "See the design. compare: source image placed on the sheet above the flat ring pattern, same scale (best for judging the match). rings: the 3D metal view. chart: the printable chart.",
      inputSchema: { kind: z.enum(["compare", "rings", "chart"]).optional(), width: z.number().int().min(300).max(2000).optional() },
    },
    async (args) => {
      const r = await call<{ png: string }>("preview", args);
      return { content: [png(r.png)] };
    },
  );
  server.registerTool(
    "export",
    { description: "Save Claude's draft to local/exports/: project (.json, opens in the app), chart (.png), rings (.png, the 3D metal view the user sees) or rows (.txt).", inputSchema: { kind: z.enum(["project", "chart", "rings", "rows"]), name: z.string().regex(/^[a-z0-9-]+$/).describe("lowercase-with-dashes") } },
    async ({ kind, name }) => {
      const r = await call<{ png?: string; text?: string }>("exportData", { kind });
      const file = resolve(EXPORTS, `${name}${kind === "project" ? ".maillemaker.json" : kind === "chart" ? ".png" : kind === "rings" ? "-rings.png" : ".txt"}`);
      await mkdir(EXPORTS, { recursive: true });
      await writeFile(file, r.png ? Buffer.from(r.png.slice(r.png.indexOf(",") + 1), "base64") : (r.text ?? ""));
      return text(`saved ${file}`);
    },
  );
  return server;
}
