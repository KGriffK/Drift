import { clamp } from './smoothing';

const GRAVITY = 9.81;

/**
 * Detects a shake: several sharp accelerations close together.
 * Feed it the magnitude of accelerationIncludingGravity (m/s^2).
 */
export class ShakeDetector {
  private spikes: number[] = [];
  private lastSpike = -Infinity;
  private cooldownUntil = -Infinity;
  private opts: Required<ShakeOptions>;

  constructor(opts: ShakeOptions = {}) {
    this.opts = {
      threshold: 12,
      spikes: 4,
      windowMs: 1000,
      minGapMs: 90,
      cooldownMs: 1500,
      ...opts,
    };
  }

  /** Returns true on the sample that completes a shake. */
  feed(accMag: number, tMs: number): boolean {
    const o = this.opts;
    if (tMs < this.cooldownUntil) return false;
    if (Math.abs(accMag - GRAVITY) < o.threshold) return false;
    if (tMs - this.lastSpike < o.minGapMs) return false;
    this.lastSpike = tMs;
    this.spikes.push(tMs);
    this.spikes = this.spikes.filter((s) => tMs - s <= o.windowMs);
    if (this.spikes.length >= o.spikes) {
      this.spikes = [];
      this.cooldownUntil = tMs + o.cooldownMs;
      return true;
    }
    return false;
  }
}

export interface ShakeOptions {
  threshold?: number;
  spikes?: number;
  windowMs?: number;
  minGapMs?: number;
  cooldownMs?: number;
}

export const STILL_AFTER_MS = 60_000;
export const THIN_OVER_MS = 60_000;

/** Tracks how long nothing has happened (no touch, no movement). */
export class StillnessTracker {
  private last: number;

  constructor(startMs = 0) {
    this.last = startMs;
  }

  activity(tMs: number): void {
    this.last = Math.max(this.last, tMs);
  }

  stillMs(tMs: number): number {
    return Math.max(0, tMs - this.last);
  }

  /** True once the player has been still for a minute: time for self-play. */
  isSelfPlaying(tMs: number): boolean {
    return this.stillMs(tMs) >= STILL_AFTER_MS;
  }

  /** 0 until a minute of stillness, then rises to 1 over the next minute. */
  thin(tMs: number): number {
    return clamp((this.stillMs(tMs) - STILL_AFTER_MS) / THIN_OVER_MS, 0, 1);
  }
}

/** Press and hold on one spot. poll() returns true once, when the hold completes. */
export class HoldDetector {
  private startT = 0;
  private x = 0;
  private y = 0;
  private active = false;

  constructor(
    private holdMs = 700,
    private slopPx = 12,
  ) {}

  start(tMs: number, x: number, y: number): void {
    this.startT = tMs;
    this.x = x;
    this.y = y;
    this.active = true;
  }

  move(x: number, y: number): void {
    if (this.active && Math.hypot(x - this.x, y - this.y) > this.slopPx) this.active = false;
  }

  cancel(): void {
    this.active = false;
  }

  poll(tMs: number): boolean {
    if (this.active && tMs - this.startT >= this.holdMs) {
      this.active = false;
      return true;
    }
    return false;
  }
}
