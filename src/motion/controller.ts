import { ShakeDetector, StillnessTracker } from './gestures';
import { betaToHazeOffset, tiltToUnit } from './mapping';
import { AngleSmoother, Smoother, clamp, wrapDeg } from './smoothing';

export interface MotionFrame {
  /** Degrees turned from the resting pose (same sense as device alpha). */
  heading: number;
  /** -1..1, left/right tilt. */
  tilt: number;
  /** Added to the Haze slider, -0.6..0.6. */
  hazeOffset: number;
  /** 0..1, how much motion (sensor or touch) is driving things. */
  amount: number;
  /** 0..1, how fast the phone is being moved right now. */
  energy: number;
}

interface Pose {
  a: number;
  b: number;
  g: number;
}

/** Degrees of change before the phone counts as "being moved" for stillness. */
const ACTIVITY_DEG = 4;
/** Turning speed that counts as full energy, in degrees per second. */
const FULL_ENERGY_DEG_PER_S = 90;

/**
 * Turns raw sensor readings and touch gestures into smoothed control values.
 * Every control can be driven by touch, so the app is fully usable when
 * motion is denied, unavailable or switched off.
 *
 * Rotation is always relative to a resting pose (the first reading, or the
 * last recentre), because the compass heading wanders.
 */
export class MotionController {
  alpha = new AngleSmoother(250);
  beta = new Smoother(250);
  gamma = new Smoother(250);
  private energySmoother = new Smoother(400);
  readonly shake = new ShakeDetector();
  readonly still: StillnessTracker;

  onShake: (() => void) | null = null;
  /** When false, sensor readings are ignored. Touch still works. */
  enabled = true;
  sensorSeen = false;
  touchUsed = false;
  touchHeading = 0;
  touchTilt = 0;
  touchHaze = 0;

  private base: Pose | null = null;
  private ref: Pose | null = null;
  private last: { a: number; b: number; g: number; t: number } | null = null;
  private amount = 0;

  constructor(startMs = 0) {
    this.still = new StillnessTracker(startMs);
  }

  /** Switch sensor input on or off. Turning it on starts from a fresh resting pose. */
  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.base = null;
      this.ref = null;
      this.last = null;
      this.sensorSeen = false;
      this.alpha = new AngleSmoother(250);
      this.beta = new Smoother(250);
      this.gamma = new Smoother(250);
      this.energySmoother = new Smoother(400);
    }
  }

  feedOrientation(a: number, b: number, g: number, tMs: number): void {
    if (!this.enabled) return;
    if (![a, b, g].every(Number.isFinite)) return;
    this.sensorSeen = true;
    this.alpha.update(a, tMs);
    this.beta.update(b, tMs);
    this.gamma.update(g, tMs);
    if (!this.base) this.base = { a, b, g };

    if (this.last && tMs > this.last.t) {
      const dt = Math.max(0.005, (tMs - this.last.t) / 1000);
      const speed =
        (Math.abs(wrapDeg(a - this.last.a)) + Math.abs(b - this.last.b) + Math.abs(g - this.last.g)) / dt;
      this.energySmoother.update(Math.min(speed, 600), tMs);
    } else {
      this.energySmoother.update(0, tMs);
    }
    this.last = { a, b, g, t: tMs };

    const pose = { a, b, g };
    if (!this.ref) {
      this.ref = pose;
    } else if (
      Math.max(
        Math.abs(wrapDeg(a - this.ref.a)),
        Math.abs(b - this.ref.b),
        Math.abs(g - this.ref.g),
      ) > ACTIVITY_DEG
    ) {
      this.ref = pose;
      this.still.activity(tMs);
    }
  }

  feedMotion(accMagnitude: number, tMs: number): void {
    if (!this.enabled) return;
    if (!Number.isFinite(accMagnitude)) return;
    if (this.shake.feed(accMagnitude, tMs)) {
      this.still.activity(tMs);
      this.onShake?.();
    }
  }

  /** Any touch or control use counts as activity. */
  poke(tMs: number): void {
    this.still.activity(tMs);
  }

  touchTurn(deg: number): void {
    this.touchHeading = wrapDeg(this.touchHeading + deg);
    this.touchUsed = true;
  }

  touchTiltBy(unit: number): void {
    this.touchTilt = clamp(this.touchTilt + unit, -1, 1);
    this.touchUsed = true;
  }

  touchHazeBy(v: number): void {
    this.touchHaze = clamp(this.touchHaze + v, -0.5, 0.5);
    this.touchUsed = true;
  }

  /** Make the current pose the new "straight ahead". */
  recenter(): void {
    if (this.sensorSeen) {
      this.base = { a: this.alpha.value, b: this.beta.value, g: this.gamma.value };
    }
    this.touchHeading = 0;
    this.touchTilt = 0;
    this.touchHaze = 0;
  }

  frame(): MotionFrame {
    const b = this.base;
    const sensorHeading = b ? wrapDeg(this.alpha.value - b.a) : 0;
    const sensorTilt = b ? tiltToUnit(this.gamma.value - b.g) : 0;
    const sensorHaze = b ? betaToHazeOffset(this.beta.value - b.b) : 0;

    const target = this.sensorSeen || this.touchUsed ? 1 : 0;
    this.amount += (target - this.amount) * 0.05;

    return {
      heading: wrapDeg(sensorHeading + this.touchHeading),
      tilt: clamp(sensorTilt + this.touchTilt, -1, 1),
      hazeOffset: clamp(sensorHaze + this.touchHaze, -0.6, 0.6),
      amount: this.amount,
      energy: this.sensorSeen ? clamp(this.energySmoother.value / FULL_ENERGY_DEG_PER_S, 0, 1) : 0,
    };
  }
}
