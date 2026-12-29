export interface SourceHandlers {
  onOrientation(alpha: number, beta: number, gamma: number, tMs: number): void;
  onMotion(accMagnitude: number, tMs: number): void;
}

/** Wraps the raw browser sensor events. Events with missing values are counted and skipped. */
export class MotionSource {
  counts = { orientation: 0, motion: 0, skipped: 0 };
  last = { alpha: 0, beta: 0, gamma: 0, acc: 0 };
  private running = false;

  constructor(private handlers: SourceHandlers) {}

  private onO = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) {
      this.counts.skipped++;
      return;
    }
    this.counts.orientation++;
    this.last.alpha = e.alpha;
    this.last.beta = e.beta;
    this.last.gamma = e.gamma;
    this.handlers.onOrientation(e.alpha, e.beta, e.gamma, performance.now());
  };

  private onM = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) {
      this.counts.skipped++;
      return;
    }
    const mag = Math.hypot(a.x, a.y, a.z);
    this.counts.motion++;
    this.last.acc = mag;
    this.handlers.onMotion(mag, performance.now());
  };

  start(): void {
    if (this.running) return;
    this.running = true;
    window.addEventListener('deviceorientation', this.onO);
    window.addEventListener('devicemotion', this.onM);
  }

  stop(): void {
    this.running = false;
    window.removeEventListener('deviceorientation', this.onO);
    window.removeEventListener('devicemotion', this.onM);
  }

  hasData(): boolean {
    return this.counts.orientation > 0 || this.counts.motion > 0;
  }
}
