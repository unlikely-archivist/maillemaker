// Manual page: fills the ring size table from the same data the app uses.
import { aspectRatio, e41FitLabel, RING_SIZES, ringSizeId } from "../core/ring-sizes.ts";
import { el } from "./dom.ts";

document.getElementById("ring-size-rows")!.append(
  ...RING_SIZES.map((s) =>
    el("tr", {},
      el("th", { textContent: ringSizeId(s) }),
      el("td", { textContent: `${s.wireMm} mm` }),
      el("td", { textContent: `${s.idMm} mm` }),
      el("td", { textContent: aspectRatio(s).toFixed(1) }),
      el("td", { textContent: e41FitLabel(s) }),
    ),
  ),
);
