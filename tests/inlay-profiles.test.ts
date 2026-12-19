import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { solveE41 } from "../src/core/e41-solver.ts";
import { findRingSize } from "../src/core/ring-sizes.ts";

const dir = new URL("../tools/e41-inlay/profiles/", import.meta.url);

// The app redraws an exported project from its ring size and relax value, so a profile with other spacing changes size on opening.
test.each(readdirSync(dir))("%s uses the same ring spacing the app draws", (file) => {
  for (const stock of JSON.parse(readFileSync(new URL(file, dir), "utf8")).stocks) {
    const ring = findRingSize(stock.maillemaker_id);
    const layout = solveE41(ring.idMm, ring.wireMm, stock.relax);
    expect([stock.id_mm, stock.wire_mm]).toEqual([ring.idMm, ring.wireMm]);
    expect(stock.pitch_mm[0]).toBeCloseTo(layout.sx, 3);
    expect(stock.pitch_mm[1]).toBeCloseTo(layout.sy, 3);
    expect(stock.tilt_deg).toBeCloseTo((layout.tilt * 180) / Math.PI, 3);
    expect(stock.outer_extent_mm[0]).toBeCloseTo((ring.idMm + ring.wireMm) * Math.cos(layout.tilt) + ring.wireMm, 2);
    expect(stock.outer_extent_mm[1]).toBeCloseTo(ring.idMm + 2 * ring.wireMm, 2);
  }
});
