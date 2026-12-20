import data from "../../data/ring-sizes.json" with { type: "json" };

export interface RingSize {
  gauge: string;
  wireMm: number;
  idInch: string;
  idMm: number;
}

export const RING_SIZES: RingSize[] = data.sizes;

/** Rings someone measured themselves, entered in mm instead of picked from the list. */
export const CUSTOM_GAUGE = "custom";
const CUSTOM_ID = /^(\d+(?:\.\d+)?) mm wire, (\d+(?:\.\d+)?) mm ID$/;

export function customRingSizeId(wireMm: number, idMm: number): string {
  return `${wireMm.toFixed(2)} mm wire, ${idMm.toFixed(2)} mm ID`;
}

export function customRingSize(wireMm: number, idMm: number): RingSize {
  return { gauge: CUSTOM_GAUGE, wireMm: +wireMm.toFixed(2), idInch: "", idMm: +idMm.toFixed(2) };
}

export function isCustomRingSize(id: string): boolean {
  return CUSTOM_ID.test(id);
}

export function ringSizeId(s: RingSize): string {
  if (s.gauge === CUSTOM_GAUGE) return customRingSizeId(s.wireMm, s.idMm);
  return `${s.gauge} ${s.idInch}"`;
}

/** How to show a ring size: gauge and inch mandrel, or mm first for metric. */
export function ringSizeLabel(s: RingSize, units: "imperial" | "metric" = "imperial"): string {
  const mm = `${s.wireMm.toFixed(2)} × ${s.idMm.toFixed(2)} mm`;
  if (s.gauge === CUSTOM_GAUGE) return `Custom: ${mm} (wire × inside)`;
  return units === "metric" ? `${mm} (${s.gauge} ${s.idInch}")` : `${s.gauge} ${s.idInch}"`;
}

export function aspectRatio(s: RingSize): number {
  return s.idMm / s.wireMm;
}

export function e41FitLabel(s: RingSize): "very tight" | "tight" | "ideal" | "loose" | "very loose" {
  const ar = aspectRatio(s);
  if (ar < 3.35) return "very tight";
  if (ar < 3.55) return "tight";
  if (ar <= 5.05) return "ideal";
  if (ar <= 5.85) return "loose";
  return "very loose";
}

export function tryFindRingSize(id: string): RingSize | null {
  const s = RING_SIZES.find((r) => ringSizeId(r) === id);
  if (s) return s;
  const m = CUSTOM_ID.exec(id);
  return m ? customRingSize(Number(m[1]), Number(m[2])) : null;
}

export function findRingSize(id: string): RingSize {
  const s = tryFindRingSize(id);
  if (!s) throw new Error(`unknown ring size "${id}"`);
  return s;
}

/**
 * The tightest aspect ratio (inside diameter ÷ wire) that can weave European 4-in-1 at all. The solver's geometry
 * depends only on this ratio; a test checks this value against the solver itself.
 */
export const MIN_E41_AR = 3.1;
/** Past this the weave is too floppy to hold its shape. */
export const MAX_E41_AR = 7;

/**
 * Why a measured ring can't be used, or null if it can. `idMm` is the inside diameter: for an outside measurement,
 * pass outside − 2 × wire.
 */
export function customRingSizeProblem(wireMm: number, idMm: number): string | null {
  if (!Number.isFinite(wireMm) || !Number.isFinite(idMm)) return "Enter both measurements in mm.";
  if (wireMm < 0.4 || wireMm > 4) return "Wire should be between 0.4 and 4 mm thick.";
  if (idMm <= 0) return "The outside diameter must be bigger than twice the wire.";
  if (idMm < 1.5 || idMm > 25) return "The inside diameter should be between 1.5 and 25 mm.";
  const ar = idMm / wireMm;
  if (ar < MIN_E41_AR) return `These rings are too tight for European 4-in-1 (aspect ratio ${ar.toFixed(2)}). Try a bigger diameter or thinner wire.`;
  if (ar > MAX_E41_AR) return `These rings are too loose for European 4-in-1 (aspect ratio ${ar.toFixed(2)}): the weave would fall apart. Try a smaller diameter or thicker wire.`;
  return null;
}

/** Aluminum ring mass in grams: volume = π²/4 × WD² × (ID + WD). */
export function ringMassGrams(s: RingSize, densityGcm3 = 2.7): number {
  const volMm3 = (Math.PI ** 2 / 4) * s.wireMm ** 2 * (s.idMm + s.wireMm);
  return (volMm3 / 1000) * densityGcm3;
}
