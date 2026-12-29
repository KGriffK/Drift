import { ShakeDetector, StillnessTracker } from './gestures';
import { betaToHazeOffset, tiltToUnit } from './mapping';
import { AngleSmoother, Smoother, clamp, wrapDeg } from './smoothing';

export interface MotionFrame {
  /** Degrees turned from the resting pose (same sense as device alpha). */
  heading: number;
  /** -1..1, left/right tilt. */
  tilt: number;
  /** Added to the Haze slider, -0.5..0.5. */
  hazeOffset: number;
  /** 0..1, how much motion (sensor or touch) is driving things. */
  amount: number;
}

interface Pose {
  a: number;
  b: number;
  g: number;
}

/** Degrees of change before the phone counts as "being moved" for stillness. */
const ACTIVITY_DEG = 4;

/**
 * Turns raw sensor readings and touch gestures into smoothed control values.
 * Every control can be driven by touch, so the app is fully usable when
 * motion is denied or unavailable.
 *
 * Rotation is always relative to a resting pose (the first reading, or the
 * last recentre), because the compass heading wanders.
 */
export class MotionController {
  readonly alpha = new AngleSmoother(250);
  readonly beta = new Smoother(250);
  readonly gamma = new Smoother(250);
  readonly shake = new ShakeDetector();
  readonly still: StillnessTracker;

  onShake: (() => void) | null = null;
  sensorSeen = false;
  touchUsed = false;
  touchHeading = 0;
  touchTilt = 0;
  touchHaze = 0;

  private base: Pose | null = null;
  private ref: Pose | null = null;
  private amount = 0;

  constructor(startMs = 0) {
    this.still = new StillnessTracker(startMs);
  }

  feedOrientation(a: number, b: number, g: number, tMs: number): void {
    if (![a, b, g].every(Number.isFinite)) return;
    this.sensorSeen = true;
    this.alpha.update(a, tMs);
    this.beta.update(b, tMs);
    this.gamma.update(g, tMs);
    if (!this.base) this.base = { a, b, g };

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
      hazeOffset: clamp(sensorHaze + this.touchHaze, -0.5, 0.5),
      amount: this.amount,
    };
  }
}
