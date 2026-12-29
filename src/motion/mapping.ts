import { clamp, deadzone, lerp, wrapDeg } from './smoothing';

/** Left/right tilt in degrees (relative to the resting pose) to -1..1. */
export function tiltToUnit(deg: number, range = 35): number {
  return clamp(deadzone(deg, 3) / (range - 3), -1, 1);
}

/** Forward/back tilt in degrees to a haze offset in -0.45..0.45. */
export function betaToHazeOffset(deg: number): number {
  return clamp((deadzone(deg, 4) / 60) * 0.45, -0.45, 0.45);
}

/** Spread layers across -1..1 so a tilt can crossfade between them. */
export function layerPosition(index: number, count: number): number {
  return count <= 1 ? 0 : (index / (count - 1)) * 2 - 1;
}

export interface LayerMix {
  gain: number;
  pan: number;
}

/**
 * How one layer sounds given where you face and how you tilt.
 *
 * direction: where the layer sits, degrees, in the same sense as the
 *            device's alpha (counter-clockwise seen from above).
 * heading:   how far you have turned from the resting pose, same sense.
 * tilt:      -1..1, left/right tilt.
 * position:  -1..1, this layer's place in the crossfade.
 * amount:    0..1. 0 means no motion input at all, so every layer sits at a
 *            fixed, audible, spread-out position.
 */
export function layerMix(
  direction: number,
  heading: number,
  tilt: number,
  position: number,
  amount: number,
): LayerMix {
  const off = (wrapDeg(direction - heading) * Math.PI) / 180;
  const facing = (1 + Math.cos(off)) / 2;
  let gain = 0.2 + 0.8 * Math.pow(facing, 1.5);
  gain *= 1 - 0.45 * Math.min(1, Math.abs(tilt - position) / 2);
  const pan = -Math.sin(off) * 0.9 + tilt * 0.4;

  return {
    gain: lerp(0.8, gain, amount),
    pan: clamp(lerp(position * 0.5, pan, amount), -1, 1),
  };
}
