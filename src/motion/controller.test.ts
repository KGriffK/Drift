import { describe, expect, it } from 'vitest';
import { MotionController } from './controller';
import { requestMotionPermissions, describePermissions } from './permissions';

function settle(m: MotionController, a: number, b: number, g: number, from: number, ms = 3000) {
  let t = from;
  for (; t < from + ms; t += 20) m.feedOrientation(a, b, g, t);
  return t;
}

describe('MotionController with sensors', () => {
  it('treats the first reading as straight ahead', () => {
    const m = new MotionController(0);
    settle(m, 200, 70, 5, 0);
    const f = m.frame();
    expect(f.heading).toBeCloseTo(0, 1);
    expect(f.tilt).toBe(0);
    expect(f.hazeOffset).toBe(0);
  });

  it('follows a turn, taking the short way round the compass', () => {
    const m = new MotionController(0);
    let t = settle(m, 350, 70, 0, 0, 200);
    t = settle(m, 80, 70, 0, t); // 90 degrees of turn, through 0/360
    expect(m.frame().heading).toBeCloseTo(90, 0);
  });

  it('maps tilt and forward/back', () => {
    const m = new MotionController(0);
    let t = settle(m, 0, 70, 0, 0, 200);
    t = settle(m, 0, 70, 35, t);
    expect(m.frame().tilt).toBeCloseTo(1, 1);
    t = settle(m, 0, 100, 0, t);
    expect(m.frame().hazeOffset).toBeGreaterThan(0.1);
    expect(m.frame().tilt).toBeCloseTo(0, 1);
  });

  it('recentres on the current pose', () => {
    const m = new MotionController(0);
    const t = settle(m, 0, 70, 0, 0, 200);
    settle(m, 60, 70, 0, t);
    expect(m.frame().heading).toBeGreaterThan(50);
    m.recenter();
    expect(m.frame().heading).toBeCloseTo(0, 0);
  });

  it('smooths a single jolt instead of jumping', () => {
    const m = new MotionController(0);
    const t = settle(m, 0, 70, 0, 0, 200);
    m.feedOrientation(90, 70, 0, t + 16);
    expect(m.frame().heading).toBeLessThan(15);
  });

  it('counts real movement, not sensor noise, as activity', () => {
    const m = new MotionController(0);
    m.feedOrientation(0, 70, 0, 0);
    for (let t = 20; t < 70_000; t += 20) m.feedOrientation(1, 70.5, 0.5, t);
    expect(m.still.isSelfPlaying(70_000)).toBe(true);
    m.feedOrientation(30, 70, 0, 70_020);
    expect(m.still.isSelfPlaying(70_020)).toBe(false);
  });

  it('calls onShake and counts it as activity', () => {
    const m = new MotionController(0);
    let shakes = 0;
    m.onShake = () => shakes++;
    [100, 250, 400, 550].forEach((t) => m.feedMotion(35, t));
    expect(shakes).toBe(1);
    expect(m.still.stillMs(600)).toBe(50);
  });

  it('ignores bad numbers', () => {
    const m = new MotionController(0);
    m.feedOrientation(NaN, 0, 0, 0);
    m.feedMotion(NaN, 0);
    expect(m.sensorSeen).toBe(false);
  });

  it('reports energy when moved fast and none when held still', () => {
    const m = new MotionController(0);
    let t = 0;
    for (; t < 1000; t += 20) m.feedOrientation(0, 70, 0, t);
    expect(m.frame().energy).toBeLessThan(0.05);
    for (let i = 0; i < 100; i++) {
      t += 20;
      m.feedOrientation(i * 4, 70, 0, t); // 200 degrees per second
    }
    expect(m.frame().energy).toBeGreaterThan(0.8);
    for (let i = 0; i < 200; i++) {
      t += 20;
      m.feedOrientation(400 % 360, 70, 0, t);
    }
    expect(m.frame().energy).toBeLessThan(0.1);
  });
});

describe('MotionController switched off', () => {
  it('ignores sensors and shakes while disabled, but touch still works', () => {
    const m = new MotionController(0);
    m.setEnabled(false);
    let shakes = 0;
    m.onShake = () => shakes++;
    for (let t = 0; t < 1000; t += 20) m.feedOrientation(90, 80, 20, t);
    [100, 250, 400, 550].forEach((t) => m.feedMotion(35, t));
    expect(m.sensorSeen).toBe(false);
    expect(shakes).toBe(0);
    expect(m.frame()).toMatchObject({ heading: 0, tilt: 0, hazeOffset: 0, energy: 0 });
    m.touchTurn(30);
    expect(m.frame().heading).toBe(30);
  });

  it('starts from a fresh resting pose when switched back on', () => {
    const m = new MotionController(0);
    let t = 0;
    for (; t < 500; t += 20) m.feedOrientation(10, 70, 0, t);
    m.setEnabled(false);
    m.setEnabled(true);
    for (let i = 0; i < 100; i++, t += 20) m.feedOrientation(200, 50, 20, t);
    const f = m.frame();
    expect(f.heading).toBeCloseTo(0, 1);
    expect(f.tilt).toBe(0);
    expect(f.hazeOffset).toBe(0);
  });
});

describe('MotionController without sensors (denied or unavailable)', () => {
  it('stays neutral and does not throw', () => {
    const m = new MotionController(0);
    const f = m.frame();
    expect(f).toEqual({ heading: 0, tilt: 0, hazeOffset: 0, amount: 0, energy: 0 });
    m.recenter();
    expect(m.frame().heading).toBe(0);
  });

  it('is fully driven by touch', () => {
    const m = new MotionController(0);
    m.touchTurn(45);
    m.touchTiltBy(0.5);
    m.touchHazeBy(0.2);
    const f = m.frame();
    expect(f.heading).toBe(45);
    expect(f.tilt).toBe(0.5);
    expect(f.hazeOffset).toBeCloseTo(0.2);
    expect(f.amount).toBeGreaterThan(0);
    for (let i = 0; i < 100; i++) m.frame();
    expect(m.frame().amount).toBeGreaterThan(0.95);
  });

  it('clamps touch input and recentre clears it', () => {
    const m = new MotionController(0);
    m.touchTiltBy(5);
    m.touchHazeBy(5);
    expect(m.frame().tilt).toBe(1);
    expect(m.frame().hazeOffset).toBe(0.5);
    m.recenter();
    expect(m.frame().tilt).toBe(0);
  });

  it('still tracks stillness from touch alone', () => {
    const m = new MotionController(0);
    m.poke(10_000);
    expect(m.still.stillMs(10_000)).toBe(0);
  });
});

describe('requestMotionPermissions', () => {
  it('reports denied without throwing', async () => {
    const win = {
      DeviceOrientationEvent: { requestPermission: () => Promise.resolve('denied') },
      DeviceMotionEvent: { requestPermission: () => Promise.resolve('denied') },
    };
    const r = await requestMotionPermissions(win);
    expect(r).toEqual({ orientation: 'denied', motion: 'denied' });
    expect(describePermissions(r)).toContain('motion off');
  });

  it('reports a rejected prompt as an error, not a crash', async () => {
    const win = {
      DeviceOrientationEvent: { requestPermission: () => Promise.reject(new Error('no gesture')) },
      DeviceMotionEvent: {
        requestPermission: () => {
          throw new Error('sync fail');
        },
      },
    };
    const r = await requestMotionPermissions(win);
    expect(r).toEqual({ orientation: 'error', motion: 'error' });
  });

  it('asks for both permissions in the same tick', () => {
    const calls: string[] = [];
    const win = {
      DeviceOrientationEvent: {
        requestPermission: () => (calls.push('o'), Promise.resolve('granted')),
      },
      DeviceMotionEvent: {
        requestPermission: () => (calls.push('m'), Promise.resolve('granted')),
      },
    };
    void requestMotionPermissions(win);
    expect(calls).toEqual(['o', 'm']);
  });

  it('handles browsers that need no permission or have no sensors', async () => {
    expect(await requestMotionPermissions({ DeviceOrientationEvent: {}, DeviceMotionEvent: {} })).toEqual({
      orientation: 'not-needed',
      motion: 'not-needed',
    });
    const none = await requestMotionPermissions({});
    expect(none).toEqual({ orientation: 'unsupported', motion: 'unsupported' });
    expect(describePermissions(none)).toContain('no motion sensors');
  });
});
