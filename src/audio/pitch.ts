/** Major pentatonic degrees, in semitones above the root. */
export const PENTATONIC = [0, 2, 4, 7, 9] as const;

/** The lowest tap (bottom of the screen) sits an octave below the root. */
export const PITCH_OFFSET = -12;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Screen height to semitones. y = 0 is the top (highest), y = 1 the bottom
 * (lowest). Only pentatonic notes come out.
 */
export function yToSemitone(y: number, octaves = 3): number {
  const steps = octaves * PENTATONIC.length;
  const idx = clamp(Math.floor((1 - clamp(y, 0, 1)) * steps), 0, steps - 1);
  const octave = Math.floor(idx / PENTATONIC.length);
  return octave * 12 + PENTATONIC[idx % PENTATONIC.length] + PITCH_OFFSET;
}

export function semitoneToRate(semitones: number): number {
  return Math.pow(2, semitones / 12);
}

/** The root note for tapped voices (C4). */
export const ROOT_HZ = 261.63;

export function semitoneToHz(semitones: number): number {
  return ROOT_HZ * semitoneToRate(semitones);
}

/** Inverse of the tap mapping, roughly: where on screen a pitch lives (0 = top). */
export function semitoneToY(semitones: number): number {
  return clamp(1 - (semitones - PITCH_OFFSET) / 33, 0, 1);
}

/** Screen x (0..1) to stereo pan (-1..1). */
export function xToPan(x: number): number {
  return clamp(x, 0, 1) * 2 - 1;
}

/** Move a semitone value up or down by scale steps. Off-scale input snaps down first. */
export function stepPentatonic(semitone: number, steps: number): number {
  const shifted = Math.round(semitone) - PITCH_OFFSET;
  const octave = Math.floor(shifted / 12);
  const pc = shifted - octave * 12;
  let degree = 0;
  PENTATONIC.forEach((p, i) => {
    if (p <= pc) degree = i;
  });
  const total = octave * PENTATONIC.length + degree + Math.round(steps);
  const newOctave = Math.floor(total / PENTATONIC.length);
  const newDegree = total - newOctave * PENTATONIC.length;
  return newOctave * 12 + PENTATONIC[newDegree] + PITCH_OFFSET;
}
