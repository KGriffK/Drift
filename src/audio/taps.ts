import type { Rng } from '../chance/rng';

/**
 * What makes one tap different from another. It is worked out from where you
 * tap and how long you press, plus a little chance, so no two taps match.
 */
export interface TapShape {
  /** Extra notes played with the main one, as pentatonic steps above (or below) it. */
  extra: number[];
  /** Seconds between the notes of a strum. 0 plays them together. */
  arpSec: number;
  /** 0 dark .. 1 bright. Follows x: left is dark, right is bright. */
  bright: number;
  /** Seconds the note takes to open. A longer press gives a softer start. */
  attack: number;
  /** How long it rings, as a multiple of normal. High taps are short, low taps long. */
  length: number;
  /** Vibrato depth as a fraction of the note's frequency. 0 for none. */
  vib: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Chords as pentatonic step offsets: none, a fifth, an octave, a third and fifth, and so on. */
export const CHORDS: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [],
  [3],
  [5],
  [2, 3],
  [-5],
  [3, 5],
  [2, 5],
];

/**
 * A press this long is the softest, longest tap. It is also the hold threshold
 * (main.ts), so softness rises over the whole time a press still counts as a tap.
 */
export const FULL_PRESS_MS = 700;

/** x and y are 0..1 with y = 0 at the top. pressMs is how long the finger stayed down. */
export function tapShape(x: number, y: number, pressMs: number, rng: Rng): TapShape {
  const soft = clamp(pressMs / FULL_PRESS_MS, 0, 1);
  const bright = clamp(0.1 + 0.8 * clamp(x, 0, 1) + rng.range(-0.15, 0.15), 0, 1);
  const length = clamp(
    (0.5 + 1.8 * clamp(y, 0, 1)) * (1 + 0.8 * soft) * rng.range(0.8, 1.25),
    0.3,
    4,
  );
  const slowSwell = rng.chance(0.15);
  const swell = rng.range(0.15, 0.4);
  const attack = slowSwell ? swell : 0.008 + 0.2 * soft;
  const extra = [...rng.pick(CHORDS)];
  const strum = rng.chance(0.55);
  const gap = rng.range(0.05, 0.18);
  const arpSec = extra.length > 0 && strum ? gap : 0;
  const wobble = rng.chance(0.3);
  const depth = rng.range(0.004, 0.012);
  return { extra, arpSec, bright, attack, length, vib: wobble ? depth : 0 };
}
