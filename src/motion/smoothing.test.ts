import { describe, expect, it } from 'vitest';
import { AngleSmoother, Smoother, clamp, deadzone, lerp, wrapDeg } from './smoothing';

describe('helpers', () => {
  it('clamps and lerps', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(lerp(0, 10, 0.25)).toBe(2.5);
  });

  it('wraps angles into (-180, 180]', () => {
    expect(wrapDeg(190)).toBe(-170);
    expect(wrapDeg(-190)).toBe(170);
    expect(wrapDeg(360)).toBe(0);
    expect(wrapDeg(180)).toBe(180);
    expect(wrapDeg(-180)).toBe(180);
    expect(wrapDeg(725)).toBe(5);
  });

  it('applies a deadzone without a step', () => {
    expect(deadzone(2, 3)).toBe(0);
    expect(deadzone(-3, 3)).toBe(0);
    expect(deadzone(5, 3)).toBe(2);
    expect(deadzone(-5, 3)).toBe(-2);
  });
});

describe('Smoother', () => {
  it('starts at the first value', () => {
    const s = new Smoother(250);
    expect(s.update(42, 1000)).toBe(42);
  });

  it('covers about 63% of a step after one time constant', () => {
    const s = new Smoother(250);
    s.update(0, 0);
    expect(s.update(1, 250)).toBeCloseTo(1 - Math.exp(-1), 6);
  });

  it('gives the same result however finely time is sliced', () => {
    const coarse = new Smoother(300);
    coarse.update(0, 0);
    const a = coarse.update(10, 600);
    const fine = new Smoother(300);
    fine.update(0, 0);
    let b = 0;
    for (let t = 20; t <= 600; t += 20) b = fine.update(10, t);
    expect(b).toBeCloseTo(a, 6);
  });

  it('converges and damps jitter', () => {
    const s = new Smoother(200);
    s.update(0, 0);
    let out = 0;
    for (let t = 16; t <= 3000; t += 16) out = s.update(10 + (t % 32 === 0 ? 2 : -2), t);
    expect(out).toBeGreaterThan(9);
    expect(out).toBeLessThan(11);
  });

  it('ignores time going backwards', () => {
    const s = new Smoother(100);
    s.update(0, 1000);
    expect(s.update(5, 900)).toBe(0);
  });
});

describe('AngleSmoother', () => {
  it('takes the short way across 0/360', () => {
    const s = new AngleSmoother(250);
    s.update(350, 0);
    const v = s.update(10, 250);
    // Moves from -10 towards +10, never through 180.
    expect(v).toBeGreaterThan(-10);
    expect(v).toBeLessThan(10);
    expect(Math.abs(v)).toBeLessThan(10);
  });

  it('settles on the target', () => {
    const s = new AngleSmoother(100);
    s.update(170, 0);
    let v = 0;
    for (let t = 20; t < 3000; t += 20) v = s.update(-170, t);
    expect(Math.abs(wrapDeg(v - -170))).toBeLessThan(0.5);
  });
});
