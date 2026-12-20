// 4-in-1 sets: split a European 4-in-1 sheet into "a center ring with 4 rings through it" units that can be
// built ahead of time, plus the single joining rings that tie the sets together.
//
// Every E4-1 ring links the two rings diagonally above it and the two diagonally below, so the sheet is a
// square lattice turned 45°. Rings in even rows only link rings in odd rows and the other way round. Pick one
// row parity for the centers; on that side, the candidate centers form their own square lattice and every ring
// on the other side sits in one of its little squares, touching its 4 corners. Taking every other center in
// both directions puts exactly one chosen center on each square, so every other-side ring belongs to exactly
// one set. That leaves 1/8 of the rings as centers, 1/2 as set outer rings and 3/8 as joining rings.
import { EMPTY, rowLength, slotExists, type Pattern } from "./pattern.ts";

export type Slot = [row: number, col: number];

export interface SetType {
  /** 1-based number shown on the chart. */
  id: number;
  center: number;
  /** Outer ring colors, sorted by palette index. Fewer than 4 for sets along an edge or a cut-out. */
  outer: number[];
  count: number;
}

export interface PlacedSet {
  center: Slot;
  outer: Slot[];
  type: number; // SetType.id
}

export interface SetPlan {
  sets: PlacedSet[];
  types: SetType[];
  /** Single rings closed through 4 rings of neighboring sets, by color. */
  joining: Map<number, number>;
  /** Rings that end up in no set because their center would be off the sheet or in a gap, by color. */
  loose: Map<number, number>;
  /** "center" | "join" | "outer" | "loose" for every slot, row-major over cols × rows; null for gaps and missing slots. */
  roles: (SetRole | null)[];
  /** Set id for every center slot, row-major; 0 elsewhere. */
  setIdAt: Int32Array;
  phase: SetPhase;
}

export type SetRole = "center" | "outer" | "join" | "loose";

export interface SetPhase {
  /** Row parity of the center rings. */
  parity: 0 | 1;
  colPhase: 0 | 1;
  rowPhase: 0 | 1;
}

function ringAt(p: Pattern, r: number, c: number): number {
  return slotExists(p, r, c) ? p.rings[r * p.cols + c] : EMPTY;
}

/** The 4 slots linked to (r, c), on the sheet or not. */
function links(r: number, c: number): Slot[] {
  const off = r % 2 === 0 ? -1 : 0;
  return [
    [r - 1, c + off],
    [r - 1, c + off + 1],
    [r + 1, c + off],
    [r + 1, c + off + 1],
  ];
}

function isCenter(r: number, c: number, ph: SetPhase): boolean {
  if (((r % 2) + 2) % 2 !== ph.parity) return false;
  const b = (r - ph.parity) / 2;
  return ((c % 2) + 2) % 2 === ph.colPhase && ((b % 2) + 2) % 2 === ph.rowPhase;
}

function planFor(p: Pattern, ph: SetPhase): SetPlan {
  const n = p.cols * p.rows;
  const roles: (SetRole | null)[] = new Array(n).fill(null);
  const raw: { center: Slot; outer: Slot[] }[] = [];
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      if (ringAt(p, r, c) === EMPTY) continue;
      if (r % 2 === ph.parity) {
        if (isCenter(r, c, ph)) {
          const outer = links(r, c).filter(([rr, cc]) => ringAt(p, rr, cc) !== EMPTY);
          raw.push({ center: [r, c], outer });
          roles[r * p.cols + c] = "center";
          for (const [rr, cc] of outer) roles[rr * p.cols + cc] = "outer";
        } else {
          roles[r * p.cols + c] = "join";
        }
      }
    }
  }
  const joining = new Map<number, number>();
  const loose = new Map<number, number>();
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < rowLength(p, r); c++) {
      const color = ringAt(p, r, c);
      if (color === EMPTY) continue;
      const i = r * p.cols + c;
      if (roles[i] === "join") joining.set(color, (joining.get(color) ?? 0) + 1);
      else if (roles[i] === null) {
        roles[i] = "loose";
        loose.set(color, (loose.get(color) ?? 0) + 1);
      }
    }
  }

  // Group sets by colors: the center's color, then the outer colors in any order.
  const byKey = new Map<string, { center: number; outer: number[]; count: number; members: number[] }>();
  raw.forEach((s, i) => {
    const center = ringAt(p, s.center[0], s.center[1]);
    const outer = s.outer.map(([r, c]) => ringAt(p, r, c)).sort((a, b) => a - b);
    const key = `${center}|${outer.join(",")}`;
    const g = byKey.get(key) ?? { center, outer, count: 0, members: [] };
    g.count++;
    g.members.push(i);
    byKey.set(key, g);
  });
  // Full sets first, then the most common, so set 1 is the one you make the most of.
  const groups = [...byKey.values()].sort(
    (a, b) => b.outer.length - a.outer.length || b.count - a.count || a.center - b.center || a.outer.join(",").localeCompare(b.outer.join(",")),
  );
  const setIdAt = new Int32Array(n);
  const sets: PlacedSet[] = new Array(raw.length);
  const types: SetType[] = groups.map((g, gi) => {
    const id = gi + 1;
    for (const m of g.members) {
      sets[m] = { ...raw[m], type: id };
      setIdAt[raw[m].center[0] * p.cols + raw[m].center[1]] = id;
    }
    return { id, center: g.center, outer: g.outer, count: g.count };
  });
  return { sets, types, joining, loose, roles, setIdAt, phase: ph };
}

function sum(m: Map<number, number>): number {
  let n = 0;
  for (const v of m.values()) n += v;
  return n;
}

/**
 * Split the sheet into 4-in-1 sets. Of the 8 ways to line the sets up, this takes the one with the fewest
 * rings left out of any set and the fewest part-sets along the edges.
 */
export function planSets(p: Pattern): SetPlan {
  let best: SetPlan | null = null;
  let bestScore = Infinity;
  for (const parity of [0, 1] as const) {
    for (const rowPhase of [0, 1] as const) {
      for (const colPhase of [0, 1] as const) {
        const plan = planFor(p, { parity, colPhase, rowPhase });
        const partial = plan.sets.filter((s) => s.outer.length < 4).length;
        const score = sum(plan.loose) * 2 + partial - plan.sets.length * 0.001;
        if (score < bestScore) {
          bestScore = score;
          best = plan;
        }
      }
    }
  }
  return best!;
}

export function countSetRings(plan: SetPlan): { sets: number; fullSets: number; joining: number; loose: number } {
  return {
    sets: plan.sets.length,
    fullSets: plan.sets.filter((s) => s.outer.length === 4).length,
    joining: sum(plan.joining),
    loose: sum(plan.loose),
  };
}

/** "Black center + 3 Silver, 1 Red". */
export function setTypeText(p: Pattern, t: SetType): string {
  const name = (i: number) => p.palette[i]?.name ?? `color ${i + 1}`;
  const tally = new Map<number, number>();
  for (const c of t.outer) tally.set(c, (tally.get(c) ?? 0) + 1);
  const outer = [...tally.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([c, k]) => `${k} ${name(c)}`)
    .join(", ");
  return `${name(t.center)} center + ${outer || "no outer rings"}`;
}

/** Plain-text section for the build list. */
export function setsReportText(p: Pattern, plan: SetPlan = planSets(p)): string[] {
  const k = countSetRings(plan);
  const name = (i: number) => p.palette[i]?.name ?? `color ${i + 1}`;
  const lines = [
    `4-IN-1 SETS (a center ring with up to 4 rings through it): ${k.sets.toLocaleString()} sets, ${k.fullSets.toLocaleString()} of them full`,
  ];
  for (const t of plan.types) {
    lines.push(`  Set ${t.id}: ${setTypeText(p, t)} × ${t.count.toLocaleString()}${t.outer.length < 4 ? " (edge)" : ""}`);
  }
  const list = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${n.toLocaleString()} ${name(c)}`).join(", ");
  lines.push(`JOINING RINGS (close each one through 4 rings of neighboring sets): ${k.joining.toLocaleString()}${k.joining ? ` — ${list(plan.joining)}` : ""}`);
  if (k.loose) lines.push(`RINGS IN NO SET (add them on their own): ${k.loose.toLocaleString()} — ${list(plan.loose)}`);
  return lines;
}
