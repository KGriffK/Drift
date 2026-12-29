export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Wrap an angle in degrees into (-180, 180]. */
export function wrapDeg(d: number): number {
  const x = ((((d + 180) % 360) + 360) % 360) - 180;
  return x === -180 ? 180 : x;
}

/** Ignore values within `dz` of zero and shift the rest so there is no step. */
export function deadzone(v: number, dz: number): number {
  return Math.abs(v) <= dz ? 0 : v - Math.sign(v) * dz;
}

/**
 * Exponential smoothing that depends on elapsed time, not on how often
 * samples arrive. After `tauMs` it has covered about 63% of a step.
 */
export class Smoother {
  value = 0;
  private lastT = 0;
  private ready = false;

  constructor(readonly tauMs: number) {}

  update(v: number, tMs: number): number {
    if (!this.ready) {
      this.value = v;
      this.lastT = tMs;
      this.ready = true;
      return v;
    }
    const dt = Math.max(0, tMs - this.lastT);
    this.lastT = tMs;
    this.value += (v - this.value) * (1 - Math.exp(-dt / this.tauMs));
    return this.value;
  }
}

/** Same, for compass-style angles: takes the short way round 359 -> 1. */
export class AngleSmoother {
  value = 0;
  private lastT = 0;
  private ready = false;

  constructor(readonly tauMs: number) {}

  update(deg: number, tMs: number): number {
    if (!this.ready) {
      this.value = wrapDeg(deg);
      this.lastT = tMs;
      this.ready = true;
      return this.value;
    }
    const dt = Math.max(0, tMs - this.lastT);
    this.lastT = tMs;
    this.value = wrapDeg(this.value + wrapDeg(deg - this.value) * (1 - Math.exp(-dt / this.tauMs)));
    return this.value;
  }
}
