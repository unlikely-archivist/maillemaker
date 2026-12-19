"""Design a European 4-in-1 rectangular inlay from a raster logo and a JSON brief."""
import argparse
import base64
import io
import csv
from collections import Counter
import hashlib
from itertools import groupby
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps
from scipy import ndimage as ndi

from proof import woven


def load_art(path, spec, palette):
    with Image.open(path) as raw:
        image = ImageOps.exif_transpose(raw).convert("RGBA")
    image.thumbnail((1500, 1500), Image.Resampling.LANCZOS)
    rgba = np.asarray(image)
    rgb = rgba[:, :, :3].astype(float)
    visible = rgba[:, :, 3] >= 128
    if "fill_seed" in spec:
        # Keep connected areas that contain the chosen fill. This allows a gradient
        # to reach yellow without also admitting an unrelated yellow pinstripe.
        colorful = visible & (rgb.max(2) - rgb.min(2) >= spec.get("min_chroma", 65))
        regions, _ = ndi.label(colorful)
        seed = np.array(ImageColor.getrgb(spec["fill_seed"]))
        seeds = colorful & (np.linalg.norm(rgb - seed, axis=2) < spec.get("seed_radius", 85))
        ids = np.unique(regions[seeds])
        mask = np.isin(regions, ids) & colorful
    else:
        mask = visible.copy()
        if "source_background" in spec:
            bg = np.array(ImageColor.getrgb(spec["source_background"]))
            mask &= np.linalg.norm(rgb - bg, axis=2) > spec.get("background_tolerance", 38)
    if not mask.any():
        raise ValueError("No artwork remains after applying the background or fill seed")
    box = ndi.find_objects(mask.astype(int))[0]
    mask, rgb = mask[box], rgb[box]
    names = list(palette)
    labels = np.zeros(mask.shape, np.uint8)
    if "lettering" in spec:
        # Each polygon is relative to one source glyph. Its box can move or
        # resize without changing the shared master outline of repeated glyphs.
        lettering = spec["lettering"]
        regions, _ = ndi.label(mask)
        boxes = sorted((b for b in ndi.find_objects(regions) if b is not None
                        and (b[0].stop-b[0].start)*(b[1].stop-b[1].start) > mask.size*.003),
                       key=lambda b:b[1].start)
        if len(boxes) != len(lettering["glyphs"]):
            raise ValueError("The glyph count differs from the lettering brief")
        master = Image.new("L",(mask.shape[1],mask.shape[0]))
        pen = ImageDraw.Draw(master)
        for box, glyph in zip(boxes,lettering["glyphs"]):
            y,x=box
            left,right=glyph.get("span",[x.start/mask.shape[1],x.stop/mask.shape[1]])
            points=[((left+u*(right-left))*(mask.shape[1]-1), y.start+v*(y.stop-y.start-1))
                    for u,v in lettering["outlines"][glyph["shape"]]]
            pen.polygon(points,fill=255)
        mask=np.asarray(master)>0
        if "bands" not in spec:
            raise ValueError("Lettering guides require a band palette (one band for a solid ink)")
    if "bands" in spec:
        bands = spec["bands"]
        ends = [v[0] for v in bands]
        if ends != sorted(set(ends)) or ends[0] <= 0 or ends[-1] != 1:
            raise ValueError("Band endpoints must increase and end at 1")
        for end, color in reversed(bands):
            inside = (np.arange(mask.shape[0]) + .5) / mask.shape[0] < end
            labels[mask & inside[:, None]] = names.index(color)
    else:
        best = np.full(mask.shape, np.inf)
        for color in spec.get("ink", names[1:]):
            distance = np.sum((rgb - ImageColor.getrgb(palette[color])) ** 2, axis=2)
            select = mask & (distance < best)
            labels[select] = names.index(color)
            best[select] = distance[select]
    if not labels.any():
        raise ValueError("Artwork has no foreground color in the requested palette")
    return labels


def feature_masks(labels):
    # Score each substantial disconnected letter/emblem separately.
    ids, n = ndi.label(labels != 0)
    sizes = np.bincount(ids.ravel(), minlength=n + 1)
    return [ids == i for i in range(1, n + 1) if sizes[i] >= max(3, labels.size * .00025)]


def grid_rows(image, spec, stock, cols):
    mx, my = spec.get("margin", [2, 2])
    inside = cols - 2 * mx
    if min(mx, my) < 0 or inside < 2:
        raise ValueError("The side margins leave insufficient room for the artwork")
    h, w = image.shape
    sx, sy = stock["pitch_mm"]
    return round(inside * sx / sy / (spec.get("art_aspect") or w / h) + 2 * my)


def fit_grid(image, features, spec, stock, cols):
    mx, my = spec.get("margin", [2, 2])
    inside = cols - 2 * mx
    h, w = image.shape
    rows = grid_rows(image, spec, stock, cols)
    if not 3 <= rows <= 500 or rows <= 2 * my:
        raise ValueError("Computed row count is outside the supported sheet or margins")
    hh = rows - 2 * my
    # Proof metric works on a continuous, de-staggered reconstruction of the chart.
    yy, xx = np.indices(image.shape)
    best = None
    sample = 8
    for dx, dy in [(0, 0), (-.25, 0), (.25, 0), (0, -.25), (0, .25)]:
        rr, cc = np.indices((rows, cols))
        votes = np.zeros((int(image.max()) + 1, rows, cols), np.uint8)
        for oy in (np.arange(sample) + .5) / sample:
            iy = np.floor((rr + oy - my - dy) * h / hh).astype(int)
            for ox in (np.arange(sample) + .5) / sample:
                ix = np.floor((cc + (rr % 2) / 2 + ox - mx - dx) * w / inside).astype(int)
                valid = (ix >= 0) & (ix < w) & (iy >= 0) & (iy < h)
                pixels = np.zeros(rr.shape, np.uint8)
                pixels[valid] = image[iy[valid], ix[valid]]
                votes[pixels, rr, cc] += 1
        grid = votes.argmax(0).astype(int)
        grid[1::2, -1] = -1
        py = np.floor((yy + .5) * hh / h + my + dy).astype(int)
        px = np.floor((xx + .5) * inside / w + mx + dx - (py % 2) / 2).astype(int)
        proof = grid[py.clip(0, rows-1), px.clip(0, cols-1)]
        ink = proof > 0
        # Match each source component to its best overlapping output component.
        # A letter merger therefore lowers its intersection-over-union.
        groups, _ = ndi.label(ink)
        areas = np.bincount(groups.ravel())
        matches = []
        for feature in features:
            hits = np.bincount(groups[feature], minlength=len(areas))[1:]
            overlap = hits / np.maximum(1, feature.sum() + areas[1:] - hits)
            matches.append(float(overlap.max(initial=0)))
        color_scores = []
        for index in np.unique(image[image != 0]):
            a, b = image == index, proof == index
            color_scores.append(np.sum(a & b) / np.sum(a | b))
        fidelity = min(matches + color_scores)
        if best is None or fidelity > best[0]:
            best = fidelity, grid, matches, color_scores
    return best


def add_frame(grid, index):
    # The half-row stagger lets the short rows carry both vertical silver edges.
    grid[1, :-1] = index
    grid[-2, 1:grid.shape[1] - 1] = index
    for r in range(1, len(grid)-1, 2):
        grid[r, [0, -2]] = index


def make_proof(grid, colors, ratio):
    unit = max(5, min(22, 1200 / grid.shape[1]))
    pitch = unit / ratio
    im = Image.new("RGB", (math.ceil(unit * grid.shape[1]), math.ceil(pitch * len(grid))), colors[0])
    draw = ImageDraw.Draw(im)
    for r,c in zip(*np.where(grid >= 0)):
        x = (c + .5 * (r % 2)) * unit
        draw.rectangle((round(x), round(r*pitch), round(x+unit)-1, round((r+1)*pitch)-1), fill=colors[grid[r,c]])
    return im


def font(size):
    try:
        return ImageFont.truetype("DejaVuSans.ttf", size)
    except OSError:
        return ImageFont.load_default(size=size)


def chart(grid, palette):
    names, colors = list(palette), list(palette.values())
    cols, rows = grid.shape[1], grid.shape[0]
    cell, row_h, left, top = 26, 23, 70, 73
    im = Image.new("RGB", (left + cols*cell + 35, top+rows*row_h+75), "white")
    d = ImageDraw.Draw(im)
    d.text((20,10), "European 4-in-1  /  front face  /  read each row left to right", fill="black", font=font(18))
    for c in range(0,cols,5):
        d.text((left+(c+.5)*cell,top-12), str(c+1), anchor="mm", fill="black", font=font(13))
    for r,row in enumerate(grid):
        y = top+(r+.5)*row_h
        d.text((left-12,y),str(r+1),anchor="rm",fill="black",font=font(14))
        for c, index in enumerate(row[row>=0]):
            x = left+(c+.5+(r%2)*.5)*cell
            d.rounded_rectangle((x-12,y-10,x+12,y+10),radius=5,fill=colors[index],outline="#999999")
            rgb = ImageColor.getrgb(colors[index])
            d.text((x,y),str(index+1),anchor="mm",fill="white" if np.dot(rgb,[.299,.587,.114])<133 else "black",font=font(12))
    legend = "     ".join(f"{i+1}  {name}" for i,name in enumerate(names))
    d.text((20,top+rows*row_h+20),legend,fill="black",font=font(15))
    return im


def generate(image_path, config, output, widths=None, max_width=381.0, max_height=381.0, reference=None):
    spec = json.loads(config.read_text())
    if spec.get("source_sha256") and hashlib.sha256(image_path.read_bytes()).hexdigest() != spec["source_sha256"]:
        raise ValueError("This lettering profile belongs to another source. Use or adapt the general logo brief.")
    palette = spec["palette"]  # the first color is the woven ground
    if not 2 <= len(palette) <= 32:
        raise ValueError("Choose between 2 and 32 palette colors")
    stocks = spec["stocks"]
    if not stocks or any(min(s["pitch_mm"]) <= 0 or min(s["outer_extent_mm"]) <= 0 for s in stocks):
        raise ValueError("Supply positive center pitches and ring extents for each stock")
    sizes = sorted(set(widths or spec["columns"]))
    if not sizes or min(sizes)<5 or max(sizes)>500:
        raise ValueError("Choose widths between 5 and 500 rings")
    frame = spec.get("frame")
    if frame and min(spec.get("margin",[2,2])) < 2:
        raise ValueError("An inset frame needs two rings of margin")
    source = load_art(image_path,spec,palette)
    proof_scale = min(1, 720 / max(source.shape))
    proof_size = tuple(max(1,round(n*proof_scale)) for n in reversed(source.shape))
    source = np.asarray(Image.fromarray(source).resize(proof_size,Image.Resampling.NEAREST))
    features = feature_masks(source)
    candidates = []
    selected = []
    fit_cache = {}
    thumbnails = []
    for stock in stocks:
        group = []
        sx,sy = stock["pitch_mm"]
        ex,ey = stock["outer_extent_mm"]
        stock_sizes = sizes
        if spec.get("fill_limits"):  # the widest grid inside both limits is rarely one of the listed candidates
            fits = [c for c in range(sizes[0],sizes[-1]+1) if (c-1)*sx+ex <= max_width
                    and (grid_rows(source,spec,stock,c)-1)*sy+ey <= max_height]
            stock_sizes = sorted({*sizes, *fits[-1:]})
        for cols in stock_sizes:
            width = (cols-1)*sx+ex
            height = (grid_rows(source,spec,stock,cols)-1)*sy+ey
            if width > max_width or height > max_height:
                continue
            key = (cols, round(sx/sy,8))
            if key not in fit_cache:
                fit_cache[key] = fit_grid(source,features,spec,stock,cols)
            score, raw_grid, parts, inks = fit_cache[key]
            grid = raw_grid.copy()
            if frame:
                add_frame(grid,list(palette).index(frame))
            item = dict(stock=stock["name"], columns=cols, rows=len(grid), total=int((grid>=0).sum()),
                        width_mm=round(width,1),height_mm=round((len(grid)-1)*sy+ey,1),
                        size_basis=stock["basis"],weakest_match=round(float(score),4),
                        feature_matches=np.round(parts,4).tolist(),color_matches=np.round(inks,4).tolist(),
                        meets_threshold=bool(score>=spec.get("threshold",.80)))
            candidates.append(item)
            group.append((item,grid))
            if len(sizes)>1:
                miniature = make_proof(grid,list(palette.values()),sx/sy)
                miniature.thumbnail((330,112),Image.Resampling.LANCZOS)
                thumbnails.append((item,miniature))
        if group:
            passing=[entry for entry in group if entry[0]["meets_threshold"]]
            if spec.get("fill_limits"):  # the browser asks for the largest design inside its width and height
                chosen=group[-1]
            else:
                chosen=passing[0] if passing else max(group,key=lambda e:e[0]["weakest_match"])
            selected.append((stock,*chosen))
    if not selected:
        raise ValueError("No candidate fits the finished width and height limits. Try finer stock or fewer columns.")
    # Render the requested proof size when explicitly given as a single width.
    stock, item, grid = min(selected,key=lambda v:(not v[1]["meets_threshold"],
                            v[1]["width_mm"] if v[1]["meets_threshold"] else -v[1]["weakest_match"],v[1]["total"]))
    output.mkdir(parents=True,exist_ok=True)
    names, colors = list(palette),list(palette.values())
    rows=[[names[v] for v in row if v>=0] for row in grid]
    counts=dict(Counter(v for row in rows for v in row))
    result=dict(weave="European 4-in-1",view="front",row_order="top down, each left to right",
                even_rows="half a pitch right, one fewer ring",stock=stock,counts=counts,rows=rows,selected=item)
    def save(name,data):
        (output/name).write_text(json.dumps(data,indent=2)+"\n")
    save("pattern.json",result)
    save("size-options.json",dict(threshold=spec.get("threshold",.80),selected=item,candidates=candidates))
    if thumbnails:
        sheet = Image.new("RGB",(720,170*((len(thumbnails)+1)//2)),"#f4f2eb")
        draw = ImageDraw.Draw(sheet)
        for i,(candidate,thumb) in enumerate(thumbnails):
            x,y = 12 + i%2*360, 8 + i//2*170
            draw.text((x,y),f"{candidate['stock']}  |  {candidate['columns']} × {candidate['rows']}  |  {candidate['total']:,} rings",fill="black",font=font(13))
            draw.text((x,y+20),f"{candidate['width_mm']/10:.1f} cm est. width   ·   detail score {candidate['weakest_match']:.2f}",fill="#49443e",font=font(13))
            sheet.paste(thumb,(x,y+43))
        sheet.save(output/"size-comparison.png")
    with (output/"rows.txt").open("w") as f:
        print(f"European 4-in-1 | {stock['name']} | {item['total']} rings\nFront face. Top down. Read every row left to right. Even rows start half a ring to the right.\n",file=f)
        print("   ".join(f"{name}: {n}" for name,n in counts.items())+"\n",file=f)
        for r,row in enumerate(rows,1):
            runs=[f"{len(list(g))} {color}" for color,g in groupby(row)]
            print(f"{r:3} ({len(row):3})  "+", ".join(runs),file=f)
    make_proof(grid,colors,stock["pitch_mm"][0]/stock["pitch_mm"][1]).save(output/"proof.png")
    chart(grid,palette).save(output/"chart.png")
    if all(k in stock for k in ("tilt_deg","id_mm","wire_mm")):
        woven(grid,colors,stock).save(output/"woven.png")
    size_id = stock.get("maillemaker_id")
    project_palette = []
    with (output/"materials.csv").open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["Finish","Ring size","Required","Supplier","SKU","Product"])
        for name,hex_color in palette.items():
            details = spec.get("color_details",{}).get(name,{})
            color = dict(name=name,hex=hex_color,**{k:details[k] for k in ("metal","catalogColor") if details.get(k)})
            material = stock.get("materials",{}).get(name)
            if material and material["ringSize"] == size_id:
                color["material"] = material
            else:
                material = {}
            required = counts.get(name,0)
            if required:
                writer.writerow([name,stock["name"],required,
                                 material.get("supplier"),material.get("sku"),material.get("url")])
            project_palette.append(color)
    if size_id:
        with Image.open(reference or image_path) as original:
            thumbnail = ImageOps.exif_transpose(original).convert("RGBA")
            thumbnail.thumbnail((480,480),Image.Resampling.LANCZOS)
            encoded = io.BytesIO()
            thumbnail.save(encoded,format="PNG")
        reference_image = "data:image/png;base64," + base64.b64encode(encoded.getvalue()).decode("ascii")
        flat=grid.ravel().tolist()
        sheet_settings = {k:v for k,v in dict(stretchX=stock.get("stretchX"),stretchY=stock.get("stretchY"),
                                              defaultMetal=spec.get("default_metal")).items() if v is not None}
        save("editable.maillemaker.json",dict(app="maillemaker",version=1,pattern=dict(
            cols=grid.shape[1],rows=len(grid),rowMode="alternating",palette=project_palette,referenceImage=reference_image,
            rings=flat,ringSizes=[stock["maillemaker_id"]],sizeIndex=[0]*len(flat),relax=stock.get("relax",.5),**sheet_settings)))
    print(json.dumps(item))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image",type=Path)
    parser.add_argument("brief",type=Path)
    parser.add_argument("output",type=Path,help="A new or empty directory for this run")
    parser.add_argument("--columns",type=int,nargs="+",help="Candidate widths in rings")
    parser.add_argument("--max-width-mm",type=float,default=381.0)
    parser.add_argument("--max-height-mm",type=float,default=381.0)
    parser.add_argument("--reference",type=Path,help="Original photo or artwork to show in the browser beside the edited pattern")
    args=parser.parse_args()
    if args.output.exists() and (not args.output.is_dir() or any(args.output.iterdir())):
        parser.error("Choose a new or empty output directory")
    try:
        generate(args.image,args.brief,args.output,args.columns,args.max_width_mm,args.max_height_mm,args.reference)
    except (OSError,ValueError,KeyError) as error:
        parser.exit(2,f"Input error: {error}\n")
