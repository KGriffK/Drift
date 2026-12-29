import { clamp } from './smoothing';

export interface MotionInput {
  /** Degrees turned from the resting pose. */
  heading: number;
  /** -1..1 left/right tilt. */
  tilt: number;
  /** 0..1 how fast the phone is being moved. */
  energy: number;
  /** 0..1 how much motion is driving things. */
  amount: number;
}

export interface MotionSound {
  /** Added to Density. Moving the phone makes it busier. */
  densityBoost: number;
  /** Pentatonic steps to shift every note by. Turning changes the key, tilting bends it. */
  transposeSteps: number;
  /** Added to every note's stereo position. */
  panBias: number;
}

/** What the player's movement does to the notes themselves, on top of the mix. */
export function motionToSound(m: MotionInput): MotionSound {
  const a = clamp(m.amount, 0, 1);
  const turn = (clamp(m.heading, -180, 180) / 45) * a;
  const lean = m.tilt * 2 * a;
  return {
    densityBoost: clamp(m.energy, 0, 1) * 0.6 * a,
    transposeSteps: Math.round(turn + lean),
    panBias: clamp(m.tilt * 0.5 * a, -0.5, 0.5),
  };
}
