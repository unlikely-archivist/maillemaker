// Saved project file: everything needed to reopen a design as it was.
import { z } from "zod";
import type { Pattern } from "./pattern.ts";

export const colorSchema = z.object({
  material: z.object({
    ringSize: z.string(), supplier: z.string(), sku: z.string(),
    url: z.url({ protocol: /^https?$/ }),
  }).optional(),
  metal: z.enum([
    "anodized-aluminum",
    "bright-aluminum",
    "stainless-steel",
    "copper",
    "brass",
    "bronze",
    "sterling-silver",
    "argentium-silver",
    "titanium",
    "niobium",
    "gold-filled",
  ]).optional(),
  catalogColor: z.string().max(60).optional(),
  name: z.string().max(60),
  hex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

export const patternSchema = z
  .object({
    referenceImage: z.string().max(2_000_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/).optional(),
    cols: z.number().int().min(2).max(1000),
    rows: z.number().int().min(2).max(1000),
    rowMode: z.enum(["equal", "alternating"]),
    palette: z.array(colorSchema).min(1).max(64),
    rings: z.array(z.number().int().min(-1)),
    ringSizes: z.array(z.string()).min(1),
    sizeIndex: z.array(z.number().int().min(0)),
    relax: z.number().min(0).max(1),
    stretchX: z.number().min(0).max(1).optional(),
    stretchY: z.number().min(0).max(1).optional(),
    defaultMetal: z.enum([
      "anodized-aluminum",
      "bright-aluminum",
      "stainless-steel",
      "copper",
      "brass",
      "bronze",
      "sterling-silver",
      "argentium-silver",
      "titanium",
      "niobium",
      "gold-filled",
    ]).optional(),
    weave: z.enum(["e41", "jpn12-2", "jpn6-1"]).optional(),
    smallRings: z.array(z.number().int().min(-1)).optional(),
  })
  .refine((p) => !p.weave || p.weave === "e41" || (p.ringSizes.length >= 2 && p.smallRings?.length === p.cols * p.rows * (p.weave === "jpn12-2" ? 6 : 3)), "small ring list doesn't match the Japanese weave grid")
  .refine((p) => (p.smallRings ?? []).every((c) => c < p.palette.length), "a small ring uses a color that isn't in the palette")
  .refine((p) => p.rings.length === p.cols * p.rows && p.sizeIndex.length === p.rings.length, "ring arrays don't match the grid size")
  .refine((p) => p.rings.every((c) => c < p.palette.length), "a ring uses a color that isn't in the palette");

export const projectSchema = z.object({
  app: z.literal("maillemaker"),
  version: z.literal(1),
  projectName: z.string().max(120).optional(),
  pattern: patternSchema,
  ringsPerHour: z.number().positive().nullable().optional(),
  completedRows: z.array(z.number().int().nonnegative()).optional(),
  sparePct: z.number().refine((n) => [0, 5, 10].includes(n), "unknown spare ring percentage").optional(),
  preferredOffers: z.record(z.string(), z.string()).optional(),
  priceOverrides: z.record(z.string(), z.number().nonnegative()).optional(),
  image: z
    .object({
      dataUrl: z.string(),
      settings: z.record(z.string(), z.unknown()),
    })
    .optional(),
});

export type ProjectFile = z.infer<typeof projectSchema>;

export function toProjectFile(pattern: Pattern, extra: Omit<ProjectFile, "app" | "version" | "pattern"> = {}): ProjectFile {
  return { app: "maillemaker", version: 1, pattern, ...extra };
}

export function parseProjectFile(json: string): ProjectFile {
  let data: unknown;
  try { data = JSON.parse(json); } catch { throw new Error("not a valid maillemaker project: the file is damaged or a different type"); }
  const result = projectSchema.safeParse(data);
  if (!result.success) throw new Error(`not a valid maillemaker project: ${result.error.issues[0]?.message ?? "unknown error"}`);
  return result.data;
}
