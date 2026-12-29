import { createRng, type Rng } from '../chance/rng';

// Placeholder textures, synthesized in code so the app works with no audio
// files. They are deterministic: the same id always renders the same samples.

const TAU = Math.PI * 2;

export interface TextureRecipe {
  id: string;
  title: string;
  render: (rng: Rng, sr: number, secs: number) => Float32Array;
}

function noise(rng: Rng, n: number): Float32Array {
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = rng.next() * 2 - 1;
  return o;
}

/** One-pole low-pass in place. a in (0,1], smaller = darker. */
function lowpass(x: Float32Array, a: number): Float32Array {
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i] - y);
    x[i] = y;
  }
  return x;
}

function highpass(x: Float32Array, a: number): Float32Array {
  const lp = lowpass(Float32Array.from(x), a);
  for (let i = 0; i < x.length; i++) x[i] -= lp[i];
  return x;
}

const len = (sr: number, secs: number) => Math.floor(sr * secs);

export const TEXTURE_RECIPES: TextureRecipe[] = [
  {
    id: 'synth-air',
    title: 'Air (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = lowpass(lowpass(noise(rng, n), 0.12), 0.2);
      const ph = rng.range(0, TAU);
      for (let i = 0; i < n; i++) x[i] *= 0.6 + 0.4 * Math.sin((TAU * 0.23 * i) / sr + ph);
      return x;
    },
  },
  {
    id: 'synth-pad',
    title: 'Pad (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = new Float32Array(n);
      const freqs = [110, 164.8, 220, 277.2].map((f) => f * (1 + rng.range(-0.004, 0.004)));
      const ph = freqs.map(() => rng.range(0, TAU));
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const vib = 0.3 * Math.sin(TAU * 0.3 * t);
        let s = 0;
        freqs.forEach((f, k) => (s += Math.sin(TAU * f * t + ph[k] + vib) / (k + 1.5)));
        x[i] = s * (0.7 + 0.3 * Math.sin(TAU * 0.17 * t));
      }
      return x;
    },
  },
  {
    id: 'synth-bell',
    title: 'Bell (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = new Float32Array(n);
      const base = rng.pick([392, 523.25, 659.25]);
      const partials: Array<[number, number, number]> = [
        [1, 1, 1.6],
        [2.76, 0.5, 1.1],
        [5.4, 0.25, 0.7],
        [8.93, 0.12, 0.45],
      ];
      for (let hit = 0; hit < 3; hit++) {
        const start = Math.floor(rng.range(0, secs - 2) * sr);
        const amp = rng.range(0.6, 1);
        for (let i = start; i < n; i++) {
          const t = (i - start) / sr;
          if (t > 3) break;
          let s = 0;
          for (const [ratio, a, decay] of partials) {
            s += a * Math.sin(TAU * base * ratio * t) * Math.exp(-t / decay);
          }
          x[i] += s * amp;
        }
      }
      return x;
    },
  },
  {
    id: 'synth-drone',
    title: 'Drone (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = new Float32Array(n);
      const f = rng.pick([55, 65.4, 73.4]);
      const grit = lowpass(noise(rng, n), 0.02);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const s =
          Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 2 * t) + 0.25 * Math.sin(TAU * f * 3.01 * t);
        x[i] = s * (0.75 + 0.25 * Math.sin(TAU * 0.11 * t)) + grit[i] * 6;
      }
      return x;
    },
  },
  {
    id: 'synth-rain',
    title: 'Rain (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = noise(rng, n);
      let env = 0;
      const drops = 0.0012;
      for (let i = 0; i < n; i++) {
        env *= 0.996;
        if (rng.next() < drops) env = rng.range(0.4, 1);
        x[i] *= env + 0.03;
      }
      return highpass(x, 0.3);
    },
  },
  {
    id: 'synth-wood',
    title: 'Wood (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = new Float32Array(n);
      const hits = Math.floor(secs * 1.3);
      for (let h = 0; h < hits; h++) {
        const start = Math.floor(rng.range(0, secs - 0.4) * sr);
        const f = rng.range(300, 900);
        const amp = rng.range(0.4, 1);
        const m = Math.floor(sr * 0.3);
        for (let k = 0; k < m && start + k < n; k++) {
          const t = k / sr;
          x[start + k] += amp * Math.sin(TAU * f * t) * Math.exp(-t / 0.05);
        }
      }
      return x;
    },
  },
  {
    id: 'synth-glass',
    title: 'Glass (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = new Float32Array(n);
      const base = rng.pick([1046.5, 1174.7, 1318.5]);
      const ratios = [1, 1.5, 2, 3.01];
      const rates = ratios.map(() => rng.range(0.1, 0.5));
      const ph = ratios.map(() => rng.range(0, TAU));
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let s = 0;
        ratios.forEach((r, k) => {
          const trem = 0.5 + 0.5 * Math.sin(TAU * rates[k] * t + ph[k]);
          s += (trem * Math.sin(TAU * base * r * t + ph[k])) / (k + 1);
        });
        x[i] = s;
      }
      return x;
    },
  },
  {
    id: 'synth-tide',
    title: 'Tide (synthesized)',
    render(rng, sr, secs) {
      const n = len(sr, secs);
      const x = lowpass(lowpass(noise(rng, n), 0.03), 0.05);
      for (let i = 0; i < n; i++) x[i] *= 0.4 + 0.6 * (0.5 + 0.5 * Math.sin((TAU * 0.14 * i) / sr));
      return x;
    },
  },
];

/**
 * Blend the tail into the head so the buffer loops without a click.
 * The result is `fade` samples shorter than the input.
 */
export function crossfadeLoop(data: Float32Array, fade: number): Float32Array {
  const f = Math.min(Math.max(1, Math.floor(fade)), Math.floor(data.length / 2));
  const n = data.length - f;
  const out = data.slice(0, n);
  for (let i = 0; i < f; i++) {
    const t = i / f;
    out[i] = data[i] * Math.sin((t * Math.PI) / 2) + data[n + i] * Math.cos((t * Math.PI) / 2);
  }
  return out;
}

/** Gain that brings `data` to the target RMS without peaking above `peak`. */
export function rmsGain(data: Float32Array, target = 0.1, peak = 0.9): number {
  let sum = 0;
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i] * data[i];
    max = Math.max(max, Math.abs(data[i]));
  }
  const rms = Math.sqrt(sum / Math.max(1, data.length));
  if (rms < 1e-9 || max < 1e-9) return 1;
  return Math.min(target / rms, peak / max);
}

export function normalizeRms(data: Float32Array, target = 0.1, peak = 0.9): number {
  const g = rmsGain(data, target, peak);
  for (let i = 0; i < data.length; i++) data[i] *= g;
  return g;
}

export const SYNTH_SAMPLE_RATE = 24000;
export const SYNTH_SECONDS = 7;
export const SYNTH_FADE_SECONDS = 1;

export function renderTexture(id: string, sr = SYNTH_SAMPLE_RATE): Float32Array {
  const recipe = TEXTURE_RECIPES.find((r) => r.id === id);
  if (!recipe) throw new Error('Unknown texture: ' + id);
  const raw = recipe.render(createRng('texture:' + id), sr, SYNTH_SECONDS);
  const looped = crossfadeLoop(raw, SYNTH_FADE_SECONDS * sr);
  normalizeRms(looped);
  return looped;
}
