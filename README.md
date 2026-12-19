# ![Maillemaker](docs/logo.png)

A free, open source design tool for planning European 4-in-1 chainmaille inlays. It runs in your browser.

**[Open Maillemaker](https://erynmontgomery.com/maillemaker/)**

![The Maillemaker app with a red and gold wyvern banner in the middle, the color palette on the left, and a shopping list with prices on the right](docs/preview.png)

## What it does

1. **Set up:** choose your jump ring size and the dimensions of your piece.
2. **Pick colors:** build a palette from ring colors real suppliers sell.
3. **Design:** paint ring by ring, fill, replace colors, and mirror for symmetry.
4. **Import a picture:** convert it to rings, or keep it as an overlay to paint over.
5. **Shape it:** remove rings to cut a custom outline, and adjust the stretch to see how it hangs.
6. **Check the numbers:** finished size range, ring counts, weight, weaving time, and materials cost.
7. **Shop:** get a list of what to buy, with prices and which supplier has it.
8. **Weave:** check off rows as you go, or download a 3D image, a printable chart, or row-by-row text.

## How it works

**Bring in a picture.** Crop it, tune the colors, and choose how many ring colors to use. The preview in the middle shows it in rings before you commit.

![The import window, with the original picture on the left, a ring preview in the middle, and color and size options](docs/import-picture.png)

**Shape it and fill it in.** Mirror mode cuts both sides at once. Add a border with a bigger brush, then fill whole areas in one click.

| Cut the outline | Add a border | Fill the background |
|---|---|---|
| ![Silver sheet cut to a pointed banner shape around a wyvern](docs/shape-cut.png) | ![The same banner with a copper and red border](docs/shape-border.png) | ![The same banner with its background filled in black](docs/shape-fill.png) |

**Plan the build.** Shopping warns you when nobody sells a color in your ring size, so you can swap it before you order.

| Check the numbers | Catch missing colors | Get the order | Weave it |
|---|---|---|---|
| ![Materials panel with ring counts, size, weight, time and cost](docs/panel-materials.png) | ![Shopping panel warning that the copper color is not sold in this ring size](docs/panel-shopping.png) | ![Shopping panel with packs, prices and an order total for one supplier](docs/panel-order.png) | ![Weave panel with a checklist of rows](docs/panel-weave.png) |

**Weave one row at a time.** Focused mode shows which colors to pick up next.

![Weave mode, showing the colors to pick up for the current row and a checklist of finished rows](docs/weave.png)

**Or print the chart** and work from paper.

| Picture | Rings | Chart |
|---|---|---|
| ![Flat drawing of a red and gold wyvern](docs/step-picture.png) | ![The same wyvern as a finished chainmaille banner with a gold border](docs/step-rings.png) | ![Numbered ring chart of the banner](docs/step-chart.png) |

Your design autosaves in your browser. Use **Save** to download a backup. Prices and stock can be out of date, so check the shop before ordering.

## Run it locally

You need [Node.js](https://nodejs.org).

```sh
git clone https://github.com/unlikely-archivist/maillemaker.git
cd maillemaker
npm install
npm run dev
```

Then open http://localhost:5178.

The local app also has an **Auto-generate inlay** tool in the Image tab. It needs Python 3 and a few packages:

```sh
pip install -r tools/e41-inlay/requirements.txt
```

## Contributing

Bug reports, ideas, and pull requests are welcome, from maillers as well as programmers.

- New here? Try a [good first issue](https://github.com/unlikely-archivist/maillemaker/labels/good%20first%20issue).
- `src/core/` holds the weave geometry, ring counts, and image conversion. `src/app/` holds the interface.
- Before opening a pull request, run `npm test` and `npx tsc -p .`

## License

The code is licensed under [AGPL-3.0](LICENSE). You can use, change, and share it. If you distribute a modified version or run one for others, you must share its source under the same license.
