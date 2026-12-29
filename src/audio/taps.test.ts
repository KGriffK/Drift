import { describe, expect, it } from 'vitest';
import { createRng } from '../chance/rng';
import { DEFAULT_VOICE, VOICES, isVoiceId } from './voices';
import { CHORDS, FULL_PRESS_MS, tapShape } from './taps';

const many = (x: number, y: number, press: number, n = 300) => {
  const rng = createRng(`taps:${x}:${y}:${press}`);
  return Array.from({ length: n }, () => tapShape(x, y, press, rng));
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('tapShape', () => {
  it('is repeatable for the same random stream', () => {
    expect(tapShape(0.3, 0.6, 100, createRng('a'))).toEqual(tapShape(0.3, 0.6, 100, createRng('a')));
  });

  it('stays in range', () => {
    for (const s of many(0.5, 0.5, 300)) {
      expect(s.bright).toBeGreaterThanOrEqual(0);
      expect(s.bright).toBeLessThanOrEqual(1);
      expect(s.length).toBeGreaterThanOrEqual(0.3);
      expect(s.length).toBeLessThanOrEqual(4);
      expect(s.attack).toBeGreaterThan(0);
      expect(s.attack).toBeLessThanOrEqual(0.41);
      expect(s.vib).toBeGreaterThanOrEqual(0);
      expect(s.arpSec).toBeGreaterThanOrEqual(0);
    }
  });

  it('varies a lot between taps in the same spot', () => {
    const shapes = many(0.5, 0.5, 100);
    const chords = new Set(shapes.map((s) => s.extra.join(',')));
    expect(chords.size).toBeGreaterThanOrEqual(CHORDS.length - 2);
    expect(shapes.some((s) => s.arpSec === 0 && s.extra.length > 0)).toBe(true);
    expect(shapes.some((s) => s.arpSec > 0)).toBe(true);
    expect(shapes.some((s) => s.vib === 0)).toBe(true);
    expect(shapes.some((s) => s.vib > 0)).toBe(true);
    expect(shapes.some((s) => s.attack > 0.14)).toBe(true);
    expect(shapes.some((s) => s.attack < 0.05)).toBe(true);
  });

  it('is brighter on the right than on the left', () => {
    const right = mean(many(0.9, 0.5, 100).map((s) => s.bright));
    const left = mean(many(0.1, 0.5, 100).map((s) => s.bright));
    expect(right - left).toBeGreaterThan(0.4);
  });

  it('rings longer low on the screen than high up', () => {
    const low = mean(many(0.5, 0.9, 100).map((s) => s.length));
    const high = mean(many(0.5, 0.1, 100).map((s) => s.length));
    expect(low).toBeGreaterThan(high * 2);
  });

  it('rings longer and starts softer after a longer press', () => {
    const quick = many(0.5, 0.5, 0);
    const long = many(0.5, 0.5, FULL_PRESS_MS);
    expect(mean(long.map((s) => s.length))).toBeGreaterThan(mean(quick.map((s) => s.length)) * 1.5);
    expect(mean(long.map((s) => s.attack))).toBeGreaterThan(mean(quick.map((s) => s.attack)));
  });
});

describe('voices', () => {
  it('offers five distinct voices and a valid default', () => {
    expect(VOICES).toHaveLength(5);
    expect(new Set(VOICES.map((v) => v.id)).size).toBe(5);
    expect(isVoiceId(DEFAULT_VOICE)).toBe(true);
  });

  it('recognises voice ids only', () => {
    expect(isVoiceId('pad')).toBe(true);
    expect(isVoiceId('nope')).toBe(false);
    expect(isVoiceId(null)).toBe(false);
  });
});
