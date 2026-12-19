// Local Vite middleware. The browser sends a reduced image, never a filesystem path.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import type { Plugin, Connect } from "vite";
import { z } from "zod";
import { colorSchema, parseProjectFile, patternSchema } from "../core/project-file.ts";
import { findRingSize } from "../core/ring-sizes.ts";
import { pickLayout, pickLayout2D, solvedLayouts } from "../core/e41-solver.ts";

const execute = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const requestSchema = z.object({
  image: z.string().max(4_000_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/),
  ringSize: z.string(), relax: z.number().min(0).max(1),
  stretchX: patternSchema.shape.stretchX, stretchY: patternSchema.shape.stretchY, defaultMetal: patternSchema.shape.defaultMetal,
  palette: z.array(colorSchema).min(2).max(32),
  widthIn: z.number().positive().max(60), heightIn: z.number().positive().max(60),
});
let active = false;

const generate: Connect.NextHandleFunction = async (req, res, next) => {
  if (req.url?.split("?")[0] !== "/api/inlay") return next();
  res.setHeader("Content-Type", "application/json");
  const fail = (code: number, message: string) => { res.statusCode = code; res.end(JSON.stringify({ error: message })); };
  const host = req.headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || req.headers.origin !== "http://" + host) {
    return fail(403,"Open Maillemaker on localhost to generate a draft.");
  }
  if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return fail(400,"Expected a JSON image request.");
  if (active) return fail(409,"Another inlay is generating. Try again when it finishes.");
  active = true;
  let directory: string | undefined;
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 4_100_000) return fail(413,"The image is too large.");
      chunks.push(chunk);
    }
    const input = requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString()));
    const size = findRingSize(input.ringSize);
    const names = input.palette.map(c => c.name.trim());
    if (names.some(name => !name) || new Set(names).size !== names.length) return fail(400,"Each finish needs a distinct name.");
    const { stretchX, stretchY } = input, layouts = solvedLayouts(size.idMm,size.wireMm);
    const layout = stretchX !== undefined && stretchY !== undefined ? pickLayout2D(layouts,stretchX,stretchY) : pickLayout(layouts,input.relax);
    const extentX = (size.idMm+size.wireMm)*Math.cos(layout.tilt)+size.wireMm;
    const extentY = size.idMm + 2*size.wireMm;
    const maxCols = Math.min(180, Math.floor((input.widthIn*25.4-extentX)/layout.sx)+1);
    if (maxCols < 7) return fail(400,"The requested width is too small for this ring.");
    const stock = {
      name: input.ringSize, maillemaker_id: input.ringSize, relax: input.relax, stretchX, stretchY,
      pitch_mm: [layout.sx,layout.sy], outer_extent_mm: [extentX,extentY],
      id_mm:size.idMm, wire_mm:size.wireMm, tilt_deg:layout.tilt*180/Math.PI,
      basis:"Calculated E4-1 layout; dimensions are estimates.",
      materials:Object.fromEntries(input.palette.filter(c=>c.material?.ringSize===input.ringSize).map(c=>[c.name,c.material])),
    };
    const columns = [...new Set([7,11,17,23,31,35,43,55,69,89,113,143,maxCols].filter(n=>n<=maxCols))];
    const brief = { stocks:[stock], default_metal:input.defaultMetal,
      color_details:Object.fromEntries(input.palette.map(c=>[c.name,{metal:c.metal,catalogColor:c.catalogColor}])),
      palette:Object.fromEntries(input.palette.map(c=>[c.name,c.hex])),
      ink:input.palette.map(c=>c.name), columns, margin:[2,2], threshold:.8, fill_limits:true };
    directory = await mkdtemp(resolve(tmpdir(),"maillemaker-inlay-"));
    const image = resolve(directory,"source"), config = resolve(directory,"brief.json"), output=resolve(directory,"result");
    await writeFile(image,Buffer.from(input.image.split(",")[1],"base64"));
    await writeFile(config,JSON.stringify(brief));
    await execute(process.env.MAILLEMAKER_PYTHON || "python3",[resolve(root,"tools/e41-inlay/scripts/inlay.py"),image,config,output,
      "--max-width-mm",String(input.widthIn*25.4),"--max-height-mm",String(input.heightIn*25.4)],{timeout:120000, maxBuffer:256_000});
    const project = parseProjectFile(await readFile(resolve(output,"editable.maillemaker.json"),"utf8"));
    const { selected } = JSON.parse(await readFile(resolve(output,"size-options.json"),"utf8"));
    res.end(JSON.stringify({project, selected}));
  } catch (error) {
    const e = error as Error & { stderr?:string };
    const reason = e.stderr?.trim().split("\n").at(-1) ?? e.message;
    fail(400, reason?.includes("No module named") ? "Install the Python packages in tools/e41-inlay/requirements.txt for your Maillemaker Python interpreter." : reason);
  } finally {
    active=false;
    if(directory) await rm(directory,{recursive:true,force:true});
  }
};

export function inlayGenerator(): Plugin {
  return { name:"maillemaker-inlay", configureServer(server){ server.middlewares.use(generate); },
    configurePreviewServer(server){ server.middlewares.use(generate); } };
}
