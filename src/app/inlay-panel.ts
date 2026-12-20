import compact from "../../tools/e41-inlay/profiles/compact.json";
import { parseProjectFile, type ProjectFile } from "../core/project-file.ts";
import { findRingSize } from "../core/ring-sizes.ts";
import { sheetSizeMm } from "../core/counts.ts";
import { isJapanese } from "../core/japanese.ts";
import { current, layout, onRefresh, setPattern, setStatus, state } from "./state.ts";

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export async function reviewInlay(project: ProjectFile) {
  const p = project.pattern;
  findRingSize(p.ringSizes[0]);
  await setPattern(p, "claude");
  setStatus("Draft ready for review");
}

async function imageData(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1,1000/Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas.toDataURL("image/png");
  } finally { bitmap.close(); }
}

export function initInlayPanel() {
  const form = get<HTMLFormElement>("inlay-form"), button=get<HTMLButtonElement>("generate-inlay");
  const file=get<HTMLInputElement>("inlay-image"), review=get<HTMLInputElement>("inlay-project");
  const feedback=get("inlay-feedback");
  const showError=(error:unknown)=>{ feedback.textContent=error instanceof Error?error.message:String(error); };
  get("choose-inlay-project").onclick=()=>review.click();
  review.onchange=async()=>{
    const f=review.files?.[0]; review.value="";
    if(!f) return;
    try { await reviewInlay(parseProjectFile(await f.text())); feedback.textContent=f.name; }
    catch(e){showError(e);}
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    const f=file.files?.[0]; if(!f) return;
    if(isJapanese(current())) return;
    if(get<HTMLSelectElement>("inlay-stock").value!=="compact" && current().palette.length<2){
      feedback.textContent="Your sheet has one color. Add at least one more in Colors, then generate.";
      return;
    }
    button.disabled=true; feedback.textContent="Comparing candidate sizes…";
    const previousMine=state.docs.mine?.present, previousDraft=state.docs.claude?.present;
    try {
      const p=current(), alternate=get<HTMLSelectElement>("inlay-stock").value==="compact";
      const stock=compact.stocks[0];
      const palette=alternate?Object.entries(compact.palette).map(([name,hex])=>({
        name,hex, material:stock.materials[name as keyof typeof stock.materials]})):p.palette;
      const request={image:await imageData(f),ringSize:alternate?stock.maillemaker_id:p.ringSizes[0],
        relax:alternate?stock.relax:p.relax,
        ...(alternate?{}:{stretchX:p.stretchX,stretchY:p.stretchY,defaultMetal:p.defaultMetal}),
        palette,widthIn:get<HTMLInputElement>("inlay-width").valueAsNumber,
        heightIn:get<HTMLInputElement>("inlay-height").valueAsNumber};
      const resp=await fetch("/api/inlay",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)});
      if(!resp.headers.get("content-type")?.includes("application/json")) throw new Error("Start the local app with npm run dev to generate inlays here.");
      const body=await resp.json();
      if(!resp.ok) throw new Error(body.error || "Generation failed.");
      if(previousMine!==state.docs.mine?.present || previousDraft!==state.docs.claude?.present) throw new Error("The design changed during generation. Generate again to review against the current design.");
      await reviewInlay(parseProjectFile(JSON.stringify(body.project)));
      feedback.textContent=body.selected.meets_threshold?"Draft generated. Check the smallest features.":"Draft generated. Some detail was lost within these limits.";
    } catch(e){showError(e);} finally {button.disabled=false;}
  };
  onRefresh(()=>{
    const p=current(), ref=get<HTMLImageElement>("inlay-reference");
    // The solver only makes European 4-in-1 sheets; Japanese sheets convert pictures in the Image tab instead
    const jp=isJapanese(p);
    form.hidden=jp;
    get("inlay-japanese-note").hidden=!jp;
    ref.hidden=!p.referenceImage;
    if(p.referenceImage && ref.getAttribute("src")!==p.referenceImage) ref.src=p.referenceImage;
    if(!p.referenceImage) ref.removeAttribute("src");
    get<HTMLOptionElement>("inlay-current").textContent=p.ringSizes[0]+" · sheet palette";
    // Generate makes the largest design that fits these limits, so start them at the sheet's size until the user types.
    const l=layout();
    if(l){
      const {widthMm,heightMm}=sheetSizeMm(p,l);
      for(const [id,mm] of [["inlay-width",widthMm],["inlay-height",heightMm]] as const){
        const box=get<HTMLInputElement>(id);
        if(!box.dataset.edited) box.value=String(Math.max(0.1,Math.round(mm/25.4*10)/10));
      }
    }
  });
  for(const id of ["inlay-width","inlay-height"]) get(id).addEventListener("input",e=>{(e.target as HTMLElement).dataset.edited="1";});
}
