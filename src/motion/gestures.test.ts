import { describe, expect, it } from 'vitest';
import { HoldDetector, ShakeDetector, StillnessTracker } from './gestures';

describe('ShakeDetector', () => {
  it('fires on four hard spikes in a second', () => {
    const s = new ShakeDetector();
    const results = [0, 150, 300, 450].map((t) => s.feed(30, t));
    expect(results).toEqual([false, false, false, true]);
  });

  it('ignores gentle movement', () => {
    const s = new ShakeDetector();
    for (let t = 0; t < 5000; t += 20) expect(s.feed(11, t)).toBe(false);
  });

  it('ignores slow spikes', () => {
    const s = new ShakeDetector();
    for (const t of [0, 600, 1200, 1800, 2400]) expect(s.feed(30, t)).toBe(false);
  });

  it('does not count one long spike many times', () => {
    const s = new ShakeDetector();
    // A single jolt sampled every 10ms for 60ms.
    for (let t = 0; t <= 60; t += 10) expect(s.feed(30, t)).toBe(false);
  });

  it('waits out a cooldown', () => {
    const s = new ShakeDetector();
    [0, 150, 300, 450].forEach((t) => s.feed(30, t));
    expect([600, 750, 900, 1050].map((t) => s.feed(30, t))).toEqual([false, false, false, false]);
    expect([2000, 2150, 2300, 2450].map((t) => s.feed(30, t))).toEqual([false, false, false, true]);
  });

  it('counts a negative spike (phone dropping) too', () => {
    const s = new ShakeDetector({ threshold: 5, spikes: 2 });
    expect(s.feed(0.5, 0)).toBe(false);
    expect(s.feed(0.5, 200)).toBe(true);
  });
});

describe('StillnessTracker', () => {
  it('thins out only after a minute, then ramps over another minute', () => {
    const s = new StillnessTracker(0);
    expect(s.isSelfPlaying(59_999)).toBe(false);
    expect(s.thin(59_999)).toBe(0);
    expect(s.isSelfPlaying(60_000)).toBe(true);
    expect(s.thin(90_000)).toBeCloseTo(0.5);
    expect(s.thin(500_000)).toBe(1);
  });

  it('resets on activity', () => {
    const s = new StillnessTracker(0);
    s.activity(100_000);
    expect(s.stillMs(100_000)).toBe(0);
    expect(s.isSelfPlaying(150_000)).toBe(false);
    expect(s.isSelfPlaying(160_000)).toBe(true);
  });

  it('ignores activity stamped in the past', () => {
    const s = new StillnessTracker(1000);
    s.activity(500);
    expect(s.stillMs(1500)).toBe(500);
  });
});

describe('HoldDetector', () => {
  it('fires once after the hold time', () => {
    const h = new HoldDetector(700);
    h.start(0, 100, 100);
    expect(h.poll(699)).toBe(false);
    expect(h.poll(700)).toBe(true);
    expect(h.poll(900)).toBe(false);
  });

  it('is cancelled by movement', () => {
    const h = new HoldDetector(700, 12);
    h.start(0, 100, 100);
    h.move(105, 104);
    expect(h.poll(700)).toBe(true);
    h.start(1000, 100, 100);
    h.move(140, 100);
    expect(h.poll(1800)).toBe(false);
  });

  it('is cancelled by cancel()', () => {
    const h = new HoldDetector(700);
    h.start(0, 0, 0);
    h.cancel();
    expect(h.poll(5000)).toBe(false);
  });
});
