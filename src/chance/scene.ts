import { createRng, normalizeSeed } from './rng';

export interface LayerSpec {
  sampleId: string;
  /** Semitone shift applied to everything this layer plays. */
  baseSemitone: number;
  /** Direction in degrees where the layer "sits" when you turn around. */
  direction: number;
  /** Layer loudness, 0..1. */
  level: number;
  /** Typical grain length in milliseconds. */
  grainMs: number;
}

export interface SoundSettings {
  density: number;
  drift: number;
  haze: number;
}

export interface Scene {
  seed: string;
  layers: LayerSpec[];
  settings: SoundSettings;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * A seed recreates layers and sound settings. It does not recreate loops
 * that were tapped in.
 *
 * The result depends on the pool: the same seed gives the same layers only
 * while the set of sample ids is the same. The pool is sorted first, so
 * input order does not matter.
 */
export function deriveScene(seedInput: string, pool: readonly string[], layerCount = 3): Scene {
  const seed = normalizeSeed(seedInput);
  const sorted = [...new Set(pool)].sort();
  if (sorted.length === 0) throw new Error('Sample pool is empty');

  const rng = createRng('scene:' + seed);

  const picks: string[] = [];
  let bag = [...sorted];
  for (let i = 0; i < layerCount; i++) {
    if (bag.length === 0) bag = [...sorted];
    const j = rng.int(bag.length);
    picks.push(bag.splice(j, 1)[0]);
  }

  const start = rng.range(0, 360);
  const layers: LayerSpec[] = picks.map((sampleId, i) => ({
    sampleId,
    baseSemitone: rng.pick([-12, -5, 0, 0, 7]),
    direction: (start + (360 / layerCount) * i + rng.range(-25, 25) + 360) % 360,
    level: round2(rng.range(0.6, 1)),
    grainMs: Math.round(rng.range(250, 1400)),
  }));

  const settings: SoundSettings = {
    density: round2(rng.range(0.25, 0.75)),
    drift: round2(rng.range(0.2, 0.7)),
    haze: round2(rng.range(0.25, 0.7)),
  };

  return { seed, layers, settings };
}
