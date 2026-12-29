interface Bloom {
  x: number; // 0..1
  y: number; // 0..1
  born: number;
  life: number; // ms
  size: number; // 0..2
  hue: number;
}

/**
 * Warm dusk colours: plum at the top, wine in the middle, ember at the bottom.
 * Each stop drifts around its base hue on its own slow cycle (a few minutes),
 * so the sky changes gently without ever leaving the warm range.
 */
const SKY: Array<{ at: number; hue: number; sat: number; light: number; swing: number; period: number; phase: number }> = [
  { at: 0, hue: 305, sat: 34, light: 21, swing: 20, period: 22, phase: 0 },
  { at: 0.55, hue: 350, sat: 42, light: 33, swing: 22, period: 31, phase: 1.3 },
  { at: 1, hue: 9, sat: 48, light: 48, swing: 24, period: 41, phase: 2.6 },
];

/** Soft expanding circles over a warm gradient. */
export class Bloomfield {
  private ctx: CanvasRenderingContext2D;
  private blooms: Bloom[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;
  private hazeShown = 0;
  /** Visual clock in ms. It only moves when advance() is called, so pausing freezes everything. */
  private time = 0;

  /** 0..1. More haze means a warmer fog and softer, wider circles. */
  haze = 0.4;

  /** With "reduce motion" set, the sky holds still and blooms fade in place instead of growing. */
  private reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  get count(): number {
    return this.blooms.length;
  }

  advance(dtMs: number): void {
    this.time += dtMs;
  }

  clear(): void {
    this.blooms = [];
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  /**
   * x, y in 0..1. Pass `hue` (0..360) to colour a bloom by what made it, for
   * example its layer. Without it, colour follows pitch from rose to gold.
   */
  add(x: number, y: number, strength = 1, hue?: number): void {
    this.blooms.push({
      x,
      y,
      born: this.time,
      life: 2400 + 1800 * Math.min(1, strength),
      size: strength,
      hue: hue ?? (350 + (1 - y) * 70) % 360,
    });
    if (this.blooms.length > 60) this.blooms.shift();
  }

  draw(): void {
    const { ctx, w, h, dpr } = this;
    const now = this.time;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';

    const still = this.reduceMotion.matches;
    const secs = still ? 0 : now / 1000;
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    for (const s of SKY) {
      const a = (secs / s.period) * Math.PI * 2 + s.phase;
      const hue = (s.hue + s.swing * Math.sin(a) + 360) % 360;
      const light = s.light + 2 * Math.sin(a * 0.7 + 1);
      sky.addColorStop(s.at, `hsl(${hue.toFixed(1)}, ${s.sat}%, ${light.toFixed(1)}%)`);
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const reach = Math.min(w, h);
    this.hazeShown += (this.haze - this.hazeShown) * 0.08;
    const hz = this.hazeShown;

    // Haze fog: a warm glow that grows with the Haze slider.
    const fog = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.8);
    fog.addColorStop(0, `rgba(255, 190, 130, ${0.05 + hz * 0.3})`);
    fog.addColorStop(1, 'rgba(255, 190, 130, 0)');
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'screen';
    this.blooms = this.blooms.filter((b) => now - b.born < b.life);
    for (const b of this.blooms) {
      const p = (now - b.born) / b.life;
      const ease = still ? 0.6 : 1 - Math.pow(1 - p, 3);
      const r = reach * (0.05 + 0.3 * Math.min(1.3, 0.5 + b.size * 0.5) * ease) * (1 + hz * 0.35);
      const alpha = Math.pow(1 - p, 1.6) * 0.6;
      const cx = b.x * w;
      const cy = b.y * h;
      const inner = 0.15 + 0.4 * (1 - hz);

      const g = ctx.createRadialGradient(cx, cy, r * inner, cx, cy, r);
      const h2 = (b.hue + 40) % 360;
      g.addColorStop(0, `hsla(${b.hue}, 85%, 70%, ${alpha * 0.3})`);
      g.addColorStop(0.7, `hsla(${b.hue}, 85%, 70%, ${alpha * 0.6})`);
      g.addColorStop(0.9, `hsla(${h2}, 90%, 74%, ${alpha})`);
      g.addColorStop(1, `hsla(${h2}, 90%, 74%, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `hsla(${h2}, 100%, 82%, ${alpha * 0.75})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
