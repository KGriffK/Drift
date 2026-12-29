const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Haze 0 = open (12 kHz), haze 1 = dark (500 Hz). Exponential, so it feels even. */
export function hazeToFilterHz(haze: number): number {
  return 12000 * Math.pow(500 / 12000, clamp(haze, 0, 1));
}

/** Reverb wet amount, 0.08 .. 0.8. */
export function hazeToWet(haze: number): number {
  return 0.08 + 0.72 * clamp(haze, 0, 1);
}

/** Average time between grains for one layer. Density 1 = busy, 0 = sparse. */
export function densityToIntervalMs(density: number): number {
  const d = clamp(density, 0, 1);
  return 4500 + (500 - 4500) * d;
}
