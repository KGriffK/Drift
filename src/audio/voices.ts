/** The five choices for the main sound. They are built to differ in attack, length, brightness and body. */
export const VOICES = [
  { id: 'bell', title: 'Bell', blurb: 'Bright and ringing, with a long shimmer.' },
  { id: 'pad', title: 'Pad', blurb: 'Slow, warm and wide. Notes swell and linger.' },
  { id: 'pluck', title: 'Pluck', blurb: 'A plucked string that fades fast.' },
  { id: 'wood', title: 'Wood', blurb: 'Short, round and percussive, like a marimba.' },
  { id: 'breath', title: 'Breath', blurb: 'Airy and soft, like wind through a flute.' },
] as const;

export type VoiceId = (typeof VOICES)[number]['id'];

export const DEFAULT_VOICE: VoiceId = 'bell';

export function isVoiceId(v: unknown): v is VoiceId {
  return VOICES.some((x) => x.id === v);
}
