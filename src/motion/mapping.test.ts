import { describe, expect, it } from 'vitest';
import { betaToHazeOffset, layerMix, layerPosition, tiltToUnit } from './mapping';

describe('tiltToUnit', () => {
  it('has a deadzone and saturates', () => {
    expect(tiltToUnit(0)).toBe(0);
    expect(tiltToUnit(2)).toBe(0);
    expect(tiltToUnit(35)).toBe(1);
    expect(tiltToUnit(80)).toBe(1);
    expect(tiltToUnit(-80)).toBe(-1);
    expect(tiltToUnit(10)).toBeGreaterThan(0);
  });
});

describe('betaToHazeOffset', () => {
  it('is zero at rest, signed, and capped', () => {
    expect(betaToHazeOffset(0)).toBe(0);
    expect(betaToHazeOffset(30)).toBeGreaterThan(0);
    expect(betaToHazeOffset(-30)).toBeLessThan(0);
    expect(betaToHazeOffset(500)).toBeCloseTo(0.45);
    expect(betaToHazeOffset(-500)).toBeCloseTo(-0.45);
  });
});

describe('layerPosition', () => {
  it('spreads layers from -1 to 1', () => {
    expect([0, 1, 2].map((i) => layerPosition(i, 3))).toEqual([-1, 0, 1]);
    expect(layerPosition(0, 1)).toBe(0);
  });
});

describe('layerMix', () => {
  it('is louder when you face the layer than when it is behind you', () => {
    const facing = layerMix(0, 0, 0, 0, 1);
    const behind = layerMix(180, 0, 0, 0, 1);
    expect(facing.gain).toBeGreaterThan(behind.gain);
    expect(behind.gain).toBeGreaterThan(0);
  });

  it('follows you as you turn', () => {
    expect(layerMix(90, 90, 0, 0, 1).gain).toBeCloseTo(layerMix(0, 0, 0, 0, 1).gain);
  });

  it('pans a layer left or right of where you face', () => {
    expect(layerMix(90, 0, 0, 0, 1).pan).toBeLessThan(-0.5);
    expect(layerMix(-90, 0, 0, 0, 1).pan).toBeGreaterThan(0.5);
    expect(layerMix(0, 0, 0, 0, 1).pan).toBeCloseTo(0);
  });

  it('crossfades towards the layer the tilt points at', () => {
    const left = layerMix(0, 0, -1, -1, 1).gain;
    const right = layerMix(0, 0, -1, 1, 1).gain;
    expect(left).toBeGreaterThan(right);
  });

  it('ignores heading and tilt when there is no motion input', () => {
    const a = layerMix(200, 0, 0, 1, 0);
    const b = layerMix(200, 123, 0.9, 1, 0);
    expect(a).toEqual(b);
    expect(a.gain).toBeCloseTo(0.8);
  });

  it('keeps gain and pan in range', () => {
    for (let d = 0; d < 360; d += 15) {
      for (const t of [-1, 0, 1]) {
        const m = layerMix(d, 33, t, 0.5, 0.6);
        expect(m.gain).toBeGreaterThan(0);
        expect(m.gain).toBeLessThanOrEqual(1);
        expect(Math.abs(m.pan)).toBeLessThanOrEqual(1);
      }
    }
  });
});
