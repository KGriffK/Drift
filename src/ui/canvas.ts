interface Bloom {
  x: number; // 0..1
  y: number; // 0..1
  born: number;
  life: number; // ms
  size: number; // 0..2
  hue: number;
}

/** Soft expanding circles on a dark screen. */
export class Bloomfield {
  private ctx: CanvasRenderingContext2D;
  private blooms: Bloom[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;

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

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  /** x, y in 0..1. y also picks the colour: high notes lean violet, low notes blue. */
  add(x: number, y: number, strength = 1): void {
    this.blooms.push({
      x,
      y,
      born: performance.now(),
      life: 2600 + 1800 * Math.min(1, strength),
      size: strength,
      hue: 200 + (1 - y) * 80,
    });
    if (this.blooms.length > 60) this.blooms.shift();
  }

  draw(now: number): void {
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05060a';
    ctx.fillRect(0, 0, w, h);

    const reach = Math.min(w, h);
    this.blooms = this.blooms.filter((b) => now - b.born < b.life);
    for (const b of this.blooms) {
      const p = (now - b.born) / b.life;
      const ease = 1 - Math.pow(1 - p, 3);
      const r = reach * (0.06 + 0.3 * Math.min(1.3, 0.5 + b.size * 0.5) * ease);
      const alpha = Math.pow(1 - p, 2) * 0.55;
      const cx = b.x * w;
      const cy = b.y * h;
      const g = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
      g.addColorStop(0, `hsla(${b.hue}, 80%, 70%, 0)`);
      g.addColorStop(0.75, `hsla(${b.hue}, 80%, 70%, ${alpha})`);
      g.addColorStop(1, `hsla(${b.hue}, 80%, 70%, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
