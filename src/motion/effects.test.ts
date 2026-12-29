import { describe, expect, it } from 'vitest';
import { motionToSound } from './effects';

const base = { heading: 0, tilt: 0, energy: 0, amount: 1 };

describe('motionToSound', () => {
  it('does nothing when motion is not driving things', () => {
    expect(motionToSound({ heading: 90, tilt: 1, energy: 1, amount: 0 })).toEqual({
      densityBoost: 0,
      transposeSteps: 0,
      panBias: 0,
    });
  });

  it('changes the key as you turn, in both directions', () => {
    expect(motionToSound({ ...base, heading: 90 }).transposeSteps).toBe(2);
    expect(motionToSound({ ...base, heading: -90 }).transposeSteps).toBe(-2);
    expect(motionToSound({ ...base, heading: 180 }).transposeSteps).toBe(4);
    expect(motionToSound({ ...base, heading: 400 }).transposeSteps).toBe(4);
  });

  it('bends pitch and pan with tilt', () => {
    expect(motionToSound({ ...base, tilt: 1 }).transposeSteps).toBe(2);
    expect(motionToSound({ ...base, tilt: -1 }).transposeSteps).toBe(-2);
    expect(motionToSound({ ...base, tilt: 1 }).panBias).toBeCloseTo(0.5);
    expect(motionToSound({ ...base, tilt: -1 }).panBias).toBeCloseTo(-0.5);
  });

  it('makes it busier the faster you move', () => {
    expect(motionToSound({ ...base, energy: 0 }).densityBoost).toBe(0);
    expect(motionToSound({ ...base, energy: 0.5 }).densityBoost).toBeCloseTo(0.3);
    expect(motionToSound({ ...base, energy: 5 }).densityBoost).toBeCloseTo(0.6);
  });

  it('stays at rest when you are at rest', () => {
    const r = motionToSound(base);
    expect(r.transposeSteps === 0).toBe(true);
    expect(r.panBias === 0).toBe(true);
    expect(r.densityBoost === 0).toBe(true);
  });
});
