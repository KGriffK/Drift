import type { Rng } from '../chance/rng';
import type { LayerSpec } from '../chance/scene';
import { densityToIntervalMs } from './params';
import { stepPentatonic } from './pitch';

export interface GrainEvent {
  layer: number;
  pan: number;
  semitone: number;
  /** Level of the sample grain. */
  gain: number;
  /** Level of the soft pitched note played with it, 0 for none. */
  tone: number;
  durSec: number;
  /** Where in the sample the grain starts, 0..1. */
  offsetFrac: number;
}

export interface GrainParams {
  density: number;
  drift: number;
  /** 0 = normal, 1 = fully thinned out (after a minute of stillness). */
  thin: number;
}

/**
 * Decides when each layer plays its next grain. Pure logic, no audio:
 * call update() on a timer and play what comes back.
 */
export class GrainScheduler {
  private next: number[];

  constructor(
    private rng: Rng,
    private specs: readonly LayerSpec[],
  ) {
    this.next = specs.map(() => NaN);
  }

  update(nowMs: number, p: GrainParams): GrainEvent[] {
    const out: GrainEvent[] = [];
    this.specs.forEach((spec, i) => {
      if (Number.isNaN(this.next[i])) this.next[i] = nowMs + this.rng.range(0, 1500);
      // After a long pause (tab hidden) do not fire a burst.
      if (nowMs - this.next[i] > 2000) this.next[i] = nowMs;
      let guard = 0;
      while (nowMs >= this.next[i] && guard++ < 4) {
        out.push(this.makeEvent(i, spec, p));
        const slow = 1 / Math.max(0.15, 1 - 0.85 * p.thin);
        this.next[i] += densityToIntervalMs(p.density) * (0.6 + 0.8 * this.rng.next()) * slow;
      }
    });
    return out;
  }

  private makeEvent(layer: number, spec: LayerSpec, p: GrainParams): GrainEvent {
    const spread = Math.round(p.drift * 6);
    const steps = spread === 0 ? 0 : this.rng.int(spread * 2 + 1) - spread;
    return {
      layer,
      pan: (this.rng.next() - 0.5) * 2 * (0.2 + 0.6 * p.drift),
      semitone: stepPentatonic(0, steps),
      gain: 0.35 + 0.25 * this.rng.next(),
      tone: this.rng.chance(0.55) ? 0.12 + 0.18 * this.rng.next() : 0,
      durSec: (spec.grainMs / 1000) * (0.7 + 0.6 * this.rng.next()),
      offsetFrac: this.rng.next(),
    };
  }
}
