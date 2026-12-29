import { describe, expect, it } from 'vitest';
import { deriveScene } from './scene';

const pool = ['synth-air', 'synth-bell', 'synth-pad', 'synth-rain', 'synth-wood', 'synth-glass'];

describe('deriveScene', () => {
  it('is repeatable for the same seed and pool', () => {
    expect(deriveScene('ABCD1234', pool)).toEqual(deriveScene('ABCD1234', pool));
  });

  it('ignores seed case and punctuation', () => {
    expect(deriveScene('abcd-1234', pool)).toEqual(deriveScene('ABCD1234', pool));
  });

  it('ignores the order of the pool', () => {
    expect(deriveScene('ABCD1234', [...pool].reverse())).toEqual(deriveScene('ABCD1234', pool));
  });

  it('picks three distinct layers when the pool is big enough', () => {
    for (const seed of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const ids = deriveScene(seed, pool).layers.map((l) => l.sampleId);
      expect(new Set(ids).size).toBe(3);
      for (const id of ids) expect(pool).toContain(id);
    }
  });

  it('still returns three layers from a tiny pool', () => {
    expect(deriveScene('X', ['only-one']).layers).toHaveLength(3);
  });

  it('throws on an empty pool', () => {
    expect(() => deriveScene('X', [])).toThrow();
  });

  it('keeps settings and layer values in range', () => {
    for (let i = 0; i < 50; i++) {
      const s = deriveScene('SEED' + i, pool);
      for (const v of Object.values(s.settings)) {
        expect(v).toBeGreaterThanOrEqual(0.2);
        expect(v).toBeLessThanOrEqual(0.75);
      }
      for (const l of s.layers) {
        expect(l.direction).toBeGreaterThanOrEqual(0);
        expect(l.direction).toBeLessThan(360);
        expect(l.level).toBeGreaterThanOrEqual(0.6);
        expect(l.level).toBeLessThanOrEqual(1);
        expect(l.grainMs).toBeGreaterThanOrEqual(250);
        expect(l.grainMs).toBeLessThanOrEqual(1400);
      }
    }
  });

  it('produces varied scenes across seeds', () => {
    const keys = new Set(
      Array.from({ length: 20 }, (_, i) => JSON.stringify(deriveScene('S' + i, pool))),
    );
    expect(keys.size).toBeGreaterThan(15);
  });
});
