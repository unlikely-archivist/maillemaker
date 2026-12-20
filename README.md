# ![Maillemaker](docs/logo.png)

A free, open source design tool for planning European 4-in-1 chainmaille (chainmail) inlays. It runs in your browser, with no account or install.

**[Open Maillemaker](https://erynmontgomery.com/maillemaker/)**

[Read the manual](https://erynmontgomery.com/maillemaker/manual.html) · [What's new](https://erynmontgomery.com/maillemaker/whats-new.html)

![The Maillemaker app with a red and gold wyvern banner in the middle, the color palette on the left, and a shopping list with prices on the right](docs/preview.png)

## Watch the demo

[![The Maillemaker demo video, with a play button over a red and gold wyvern banner](docs/demo-thumbnail.png)](https://youtu.be/cQM4Fz0Cp9E)

## How it works

**1. Set up your sheet.** Choose your jump ring size, or enter your own in mm, and how many rings across and down. You see the finished size before you start, in inches or metric.

**2. Pick your colors.** Build a palette from ring colors real suppliers sell in your size, or add your own. Swap any color for another, and the shopping list follows.

| New pattern | Palette |
|---|---|
| ![The New Pattern window, with ring size, sheet size in rings, and the finished size in inches](docs/new-pattern.png) | ![The Colors tab, with a four-color palette, a Swap button beside each color, and a list of ring colors suppliers sell](docs/palette.png) |

**3. Design it.** Paint ring by ring, fill an area, or replace a color everywhere. Mirror mode paints both halves, or all four corners, at once.

![A red, black and gold diamond panel being painted with a mirrored brush](docs/design-by-hand.png)

**Japanese weaves (beta).** On the [beta page](https://erynmontgomery.com/maillemaker/beta.html), you can try Japanese 12-in-2 and 6-in-1. In these weaves, flat large rings are joined by small rings, and every ring, small ones included, can be its own color. Counts, weight, the shopping list, picture import, weave steps and the printed chart cover both ring sizes. It's still being checked, so weave a small test patch before you order rings for a big piece.

![A Japanese 12-in-2 sheet with a red rose on black, framed in silver](docs/japanese-12-2.png)

**Have a picture to work from?** This part is optional. Convert it to rings, or lay it over the sheet and trace it. Each ring takes the color its visible front shows in the weave, and you can swap any of the picture's colors for a different ring color.

![The import window, with the original picture on the left, a ring preview in the middle, and color and size options](docs/import-picture.png)

**4. Shape it.** Cut a point, a V-notch or rounded corners in one click from **Shape the edges**, or remove rings by hand for a custom outline. Then add a border and adjust the stretch to see how it hangs.

| Cut the outline | Add a border | Fill the background |
|---|---|---|
| ![Silver sheet cut to a pointed banner shape around a wyvern](docs/shape-cut.png) | ![The same banner with a copper and red border](docs/shape-border.png) | ![The same banner with its background filled in black](docs/shape-fill.png) |

**5. Plan the build.** Check ring counts, size, weight, weaving time and cost. The shopping list shows who sells each color and warns you when nobody sells one in your ring size.

| Check the numbers | Catch missing colors | Get the order |
|---|---|---|
| ![Materials panel with ring counts, size, weight, time and cost](docs/panel-materials.png) | ![Shopping panel warning that the copper color is not sold in this ring size](docs/panel-shopping.png) | ![Shopping panel with packs, prices and an order total for one supplier](docs/panel-order.png) |

**6. Weave it.** Follow along one row at a time and check off rows as you go.

![Weave mode, showing the colors to pick up for the current row and a checklist of finished rows](docs/weave.png)

Like to prep ahead? **4-in-1 sets** splits the design into sets of a center ring with 4 rings through it, numbered and counted by color, plus the joining rings that tie them together. The sets chart shows where each set goes.

![A sets chart: each set is a shaded diamond around a numbered center ring, with a list of sets by color](docs/sets-chart.png)

Or download a 3D image, a numbered chart to print, or row-by-row text.

| 3D image | Printable chart |
|---|---|
| ![A finished chainmaille wyvern banner with a gold border](docs/step-rings.png) | ![Numbered ring chart of the banner](docs/step-chart.png) |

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
- Before opening a pull request, run `npm test` and `npx tsc -p .`

| Folder | What's in it |
|---|---|
| `src/core/` | Weave geometry, ring counts, shopping math, and image conversion |
| `src/app/` | The interface |
| `src/server/` | The local server behind `npm run dev`, including an optional MCP connection for controlling the app from other programs |
| `data/` | Ring sizes, starter colors, and the supplier catalog |
| `scripts/` | Refreshes the supplier catalog from shop websites (`npm run refresh-catalog`) |
| `tools/` | The Python generator behind **Auto-generate inlay** |
| `tests/` | Automated tests |

## License

The code is licensed under [AGPL-3.0](LICENSE). You can use, change, and share it. If you distribute a modified version or run one for others, you must share its source under the same license.
