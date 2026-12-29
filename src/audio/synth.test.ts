import { describe, expect, it } from 'vitest';
import { TEXTURE_RECIPES, crossfadeLoop, normalizeRms, renderTexture, rmsGain } from './synth';

const SR = 8000;

function rms(x: Float32Array) {
  let s = 0;
  for (const v of x) s += v * v;
  return Math.sqrt(s / x.length);
}

describe('synth textures', () => {
  for (const recipe of TEXTURE_RECIPES) {
    describe(recipe.id, () => {
      const a = renderTexture(recipe.id, SR);

      it('is deterministic', () => {
        expect(Array.from(renderTexture(recipe.id, SR).slice(0, 500))).toEqual(
          Array.from(a.slice(0, 500)),
        );
      });

      it('is finite, quiet enough and not silent', () => {
        let peak = 0;
        for (const v of a) {
          expect(Number.isFinite(v)).toBe(true);
          peak = Math.max(peak, Math.abs(v));
        }
        expect(peak).toBeLessThanOrEqual(0.9 + 1e-6);
        expect(rms(a)).toBeGreaterThan(0.02);
        expect(rms(a)).toBeLessThanOrEqual(0.1 + 1e-6);
      });

      it('loops without a jump at the seam', () => {
        // The jump from the last sample back to the first must be no bigger
        // than the biggest step between neighbours elsewhere in the buffer.
        let maxStep = 0;
        for (let i = 1; i < a.length; i++) maxStep = Math.max(maxStep, Math.abs(a[i] - a[i - 1]));
        const seam = Math.abs(a[0] - a[a.length - 1]);
        expect(seam).toBeLessThanOrEqual(maxStep * 1.05 + 1e-6);
      });
    });
  }

  it('has unique ids', () => {
    const ids = TEXTURE_RECIPES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rejects unknown ids', () => {
    expect(() => renderTexture('nope', SR)).toThrow();
  });
});

describe('crossfadeLoop', () => {
  it('shortens by the fade length and joins continuously', () => {
    const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 17));
    const y = crossfadeLoop(x, 200);
    expect(y.length).toBe(800);
    expect(y[0]).toBeCloseTo(x[800], 6);
  });
});

describe('loudness', () => {
  it('reaches the target RMS when peaks allow', () => {
    const x = Float32Array.from({ length: 4000 }, (_, i) => 0.3 * Math.sin(i / 5));
    normalizeRms(x, 0.1, 0.9);
    expect(rms(x)).toBeCloseTo(0.1, 5);
  });

  it('limits the gain by the peak', () => {
    const x = new Float32Array(1000);
    x[10] = 0.5;
    const g = rmsGain(x, 0.1, 0.9);
    expect(0.5 * g).toBeLessThanOrEqual(0.9 + 1e-9);
  });

  it('leaves silence alone', () => {
    expect(rmsGain(new Float32Array(10))).toBe(1);
  });
});
