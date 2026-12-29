import { describe, expect, it } from 'vitest';
import {
  PENTATONIC,
  semitoneToHz,
  semitoneToRate,
  semitoneToY,
  stepPentatonic,
  xToPan,
  yToSemitone,
} from './pitch';

const inScale = (s: number) => PENTATONIC.includes((((s + 12) % 12) + 12) % 12 as 0 | 2 | 4 | 7 | 9);

describe('yToSemitone', () => {
  it('maps the bottom to the lowest note and the top to the highest', () => {
    expect(yToSemitone(1)).toBe(-12);
    expect(yToSemitone(0)).toBe(2 * 12 + 9 - 12);
  });

  it('only returns pentatonic notes', () => {
    for (let i = 0; i <= 200; i++) expect(inScale(yToSemitone(i / 200))).toBe(true);
  });

  it('never goes down as y decreases', () => {
    let prev = -Infinity;
    for (let i = 200; i >= 0; i--) {
      const s = yToSemitone(i / 200);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });

  it('clamps out-of-range input', () => {
    expect(yToSemitone(-5)).toBe(yToSemitone(0));
    expect(yToSemitone(9)).toBe(yToSemitone(1));
  });

  it('uses every one of the 15 steps', () => {
    const seen = new Set(Array.from({ length: 1000 }, (_, i) => yToSemitone(i / 999)));
    expect(seen.size).toBe(15);
  });
});

describe('semitoneToRate', () => {
  it('doubles per octave', () => {
    expect(semitoneToRate(0)).toBe(1);
    expect(semitoneToRate(12)).toBeCloseTo(2, 10);
    expect(semitoneToRate(-12)).toBeCloseTo(0.5, 10);
    expect(semitoneToRate(7)).toBeCloseTo(1.4983, 3);
  });
});

describe('semitoneToHz and semitoneToY', () => {
  it('puts the root at C4 and doubles per octave', () => {
    expect(semitoneToHz(0)).toBeCloseTo(261.63, 2);
    expect(semitoneToHz(12)).toBeCloseTo(523.26, 2);
  });

  it('maps pitch back to screen height, high notes at the top', () => {
    expect(semitoneToY(-12)).toBe(1);
    expect(semitoneToY(21)).toBe(0);
    expect(semitoneToY(0)).toBeGreaterThan(semitoneToY(7));
    expect(semitoneToY(99)).toBe(0);
  });
});

describe('xToPan', () => {
  it('maps left, centre, right', () => {
    expect(xToPan(0)).toBe(-1);
    expect(xToPan(0.5)).toBe(0);
    expect(xToPan(1)).toBe(1);
    expect(xToPan(3)).toBe(1);
    expect(xToPan(-3)).toBe(-1);
  });
});

describe('stepPentatonic', () => {
  it('steps within and across octaves', () => {
    expect(stepPentatonic(-12, 1)).toBe(-10);
    expect(stepPentatonic(-12, -1)).toBe(-15);
    expect(stepPentatonic(-12, 5)).toBe(0);
    expect(stepPentatonic(0, 0)).toBe(0);
  });

  it('keeps results in scale and is reversible', () => {
    for (const start of [-12, -10, -8, -5, -3, 0, 7, 9, 12]) {
      for (const n of [-3, -1, 1, 2, 4]) {
        const up = stepPentatonic(start, n);
        expect(inScale(up)).toBe(true);
        expect(stepPentatonic(up, -n)).toBe(start);
      }
    }
  });
});
