import type { Rng } from '../chance/rng';
import { stepPentatonic, yToSemitone } from './pitch';
import type { TapShape } from './taps';

export interface NoteEvent {
  layer: number;
  x: number;
  y: number;
  semitone: number;
  gain: number;
  durSec: number;
  offsetFrac: number;
  /** What makes this tap sound different from others. Repeats keep it. */
  shape?: TapShape;
}

interface Loop {
  layer: number;
  x: number;
  y: number;
  semitone: number;
  gain: number;
  durSec: number;
  intervalMs: number;
  nextAt: number;
  repeats: number;
  shape?: TapShape;
}

export const MAX_LOOPS = 24;
export const MAX_REPEATS = 8;
const MIN_GAIN = 0.06;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Density 0.5 leaves the tempo alone, 1 doubles-ish the repeat rate, 0 slows it to a third. */
const tempoScale = (density: number) => 1.5 - clamp(density, 0, 1);

/**
 * A tap starts a loop. Each repeat may change pitch and position
 * (more with higher Drift) and gets quieter until the loop fades out.
 */
export class LoopEngine {
  private loops: Loop[] = [];

  get size(): number {
    return this.loops.length;
  }

  clear(): void {
    this.loops = [];
  }

  /** Push every repeat later by `ms`. Used after a pause so loops do not all fire at once. */
  shift(ms: number): void {
    for (const loop of this.loops) loop.nextAt += ms;
  }

  /** Starts a loop and returns the first note, to play right away. */
  add(
    x: number,
    y: number,
    layer: number,
    durSec: number,
    nowMs: number,
    rng: Rng,
    density = 0.5,
    shape?: TapShape,
  ): NoteEvent {
    const loop: Loop = {
      layer,
      x: clamp(x, 0, 1),
      y: clamp(y, 0, 1),
      semitone: yToSemitone(y),
      gain: 0.8,
      durSec,
      intervalMs: 900 + rng.next() * 1800,
      nextAt: 0,
      repeats: 0,
      shape,
    };
    loop.nextAt = nowMs + loop.intervalMs * tempoScale(density);
    this.loops.push(loop);
    if (this.loops.length > MAX_LOOPS) this.loops.shift();
    return this.note(loop, rng);
  }

  /** Density sets how fast loops repeat. Drift sets how often a repeat changes pitch. */
  update(nowMs: number, rng: Rng, drift: number, density = 0.5): NoteEvent[] {
    const out: NoteEvent[] = [];
    for (const loop of this.loops) {
      if (nowMs < loop.nextAt) continue;
      loop.repeats++;
      loop.gain *= 0.8;
      if (rng.chance(0.9 * drift)) {
        const dir = rng.chance(0.5) ? 1 : -1;
        const size = rng.chance(0.3) ? 2 : 1;
        loop.semitone = clamp(stepPentatonic(loop.semitone, dir * size), -24, 24);
      }
      loop.x = clamp(loop.x + (rng.next() - 0.5) * 0.3 * drift, 0, 1);
      loop.nextAt = nowMs + loop.intervalMs * tempoScale(density) * (0.85 + 0.3 * rng.next());
      if (loop.gain >= MIN_GAIN && loop.repeats <= MAX_REPEATS) out.push(this.note(loop, rng));
    }
    this.loops = this.loops.filter((l) => l.gain >= MIN_GAIN && l.repeats <= MAX_REPEATS);
    return out;
  }

  private note(loop: Loop, rng: Rng): NoteEvent {
    return {
      layer: loop.layer,
      x: loop.x,
      y: loop.y,
      semitone: loop.semitone,
      gain: loop.gain,
      durSec: loop.durSec,
      offsetFrac: rng.next(),
      shape: loop.shape,
    };
  }
}
