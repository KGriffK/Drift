import { describe, expect, it } from 'vitest';
import { createRng } from '../chance/rng';
import { deriveScene } from '../chance/scene';
import { PENTATONIC } from './pitch';
import { GrainScheduler } from './layers';
import { LoopEngine, MAX_LOOPS } from './loops';
import { hazeToFilterHz, hazeToWet, densityToIntervalMs } from './params';

const scene = deriveScene('TESTSEED', ['a', 'b', 'c', 'd']);

function run(seed: string, density = 0.5, drift = 0.5, thin = 0) {
  const s = new GrainScheduler(createRng(seed), scene.layers);
  const events = [];
  for (let t = 0; t <= 20000; t += 50) events.push(...s.update(t, { density, drift, thin }));
  return events;
}

describe('GrainScheduler', () => {
  it('is repeatable for the same seed', () => {
    expect(run('x')).toEqual(run('x'));
  });

  it('plays on every layer', () => {
    const layers = new Set(run('x').map((e) => e.layer));
    expect(layers.size).toBe(3);
  });

  it('plays more at higher density', () => {
    expect(run('x', 0.9).length).toBeGreaterThan(run('x', 0.1).length);
  });

  it('plays less when thinned', () => {
    expect(run('x', 0.6, 0.5, 1).length).toBeLessThan(run('x', 0.6, 0.5, 0).length / 2);
  });

  it('keeps pitches on the scale', () => {
    for (const e of run('x', 0.8, 1)) {
      expect(PENTATONIC).toContain((((e.semitone + 12) % 12) + 12) % 12 as 0 | 2 | 4 | 7 | 9);
    }
  });

  it('plays one pitch when drift is zero', () => {
    expect(new Set(run('x', 0.8, 0).map((e) => e.semitone))).toEqual(new Set([0]));
  });

  it('does not burst after a long pause', () => {
    const s = new GrainScheduler(createRng('p'), scene.layers);
    s.update(0, { density: 1, drift: 0.5, thin: 0 });
    expect(s.update(600000, { density: 1, drift: 0.5, thin: 0 }).length).toBeLessThanOrEqual(3 * 4);
  });
});

describe('LoopEngine', () => {
  it('returns the first note at once and repeats it quieter', () => {
    const rng = createRng('loop');
    const loops = new LoopEngine();
    const first = loops.add(0.3, 0.2, 1, 1.5, 0, rng);
    expect(first.gain).toBeCloseTo(0.8);
    expect(loops.size).toBe(1);
    const repeats = [];
    for (let t = 0; t < 60000; t += 50) repeats.push(...loops.update(t, rng, 0.5));
    expect(repeats.length).toBeGreaterThan(2);
    expect(repeats[0].gain).toBeLessThan(first.gain);
    expect(repeats[repeats.length - 1].gain).toBeLessThan(repeats[0].gain);
  });

  it('fades out completely', () => {
    const rng = createRng('fade');
    const loops = new LoopEngine();
    loops.add(0.5, 0.5, 0, 1, 0, rng);
    for (let t = 0; t < 120000; t += 50) loops.update(t, rng, 0.5);
    expect(loops.size).toBe(0);
  });

  it('never changes pitch when drift is zero', () => {
    const rng = createRng('d0');
    const loops = new LoopEngine();
    const seen = new Set<number>([loops.add(0.5, 0.5, 0, 1, 0, rng).semitone]);
    for (let t = 0; t < 60000; t += 50) for (const n of loops.update(t, rng, 0)) seen.add(n.semitone);
    expect(seen.size).toBe(1);
  });

  it('changes pitch along the way when drift is high', () => {
    const rng = createRng('d1');
    const loops = new LoopEngine();
    const seen = new Set<number>([loops.add(0.5, 0.5, 0, 1, 0, rng).semitone]);
    for (let t = 0; t < 60000; t += 50) for (const n of loops.update(t, rng, 1)) seen.add(n.semitone);
    expect(seen.size).toBeGreaterThan(2);
  });

  it('repeats faster at higher density', () => {
    const count = (density: number) => {
      const rng = createRng('dens');
      const loops = new LoopEngine();
      loops.add(0.5, 0.5, 0, 1, 0, rng, density);
      let n = 0;
      for (let t = 0; t < 6000; t += 50) n += loops.update(t, rng, 0.5, density).length;
      return n;
    };
    expect(count(1)).toBeGreaterThan(count(0));
  });

  it('shifts pending repeats later, for use after a pause', () => {
    const rng = createRng('shift');
    const loops = new LoopEngine();
    loops.add(0.5, 0.5, 0, 1, 0, rng);
    loops.shift(60000);
    expect(loops.update(30000, rng, 0.5)).toHaveLength(0);
    expect(loops.update(80000, rng, 0.5).length).toBeGreaterThan(0);
  });

  it('caps the number of loops and clears', () => {
    const rng = createRng('cap');
    const loops = new LoopEngine();
    for (let i = 0; i < MAX_LOOPS + 10; i++) loops.add(0.5, 0.5, 0, 1, 0, rng);
    expect(loops.size).toBe(MAX_LOOPS);
    loops.clear();
    expect(loops.size).toBe(0);
  });
});

describe('params', () => {
  it('haze darkens the filter and raises reverb', () => {
    expect(hazeToFilterHz(0)).toBeCloseTo(12000);
    expect(hazeToFilterHz(1)).toBeCloseTo(500);
    expect(hazeToFilterHz(0.7)).toBeLessThan(hazeToFilterHz(0.3));
    expect(hazeToWet(1)).toBeGreaterThan(hazeToWet(0));
    expect(hazeToFilterHz(5)).toBeCloseTo(500);
  });

  it('density shortens the interval', () => {
    expect(densityToIntervalMs(1)).toBeLessThan(densityToIntervalMs(0));
  });
});
