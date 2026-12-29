// Seeded random generator. Everything that must be repeatable goes through
// here. The only source of fresh entropy is freshSeed(), which uses the
// platform crypto API.

export interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Float in [min, max). */
  range(min: number, max: number): number;
  /** Integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
}

/** FNV-1a with a final avalanche step. Returns an unsigned 32-bit integer. */
export function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRng(seed: string | number): Rng {
  const n = typeof seed === 'string' ? hashString(seed) : seed;
  const f = mulberry32(n);
  const rng: Rng = {
    next: f,
    range: (min, max) => min + (max - min) * f(),
    int: (maxExclusive) => Math.floor(f() * maxExclusive),
    chance: (p) => f() < p,
    pick: (items) => items[Math.floor(f() * items.length)],
  };
  return rng;
}

/** 30 symbols, no 0/1/I/L/O/U, so seeds are easy to read out and retype. */
export const SEED_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** Uppercase and strip everything except letters and digits. */
export function normalizeSeed(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** "ABCD1234" -> "ABCD-1234" for display. */
export function formatSeed(seed: string): string {
  return seed.match(/.{1,4}/g)?.join('-') ?? '';
}

const platformBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/** New random seed. `bytes` is injectable for tests. */
export function freshSeed(bytes: (n: number) => Uint8Array = platformBytes, length = 8): string {
  let out = '';
  while (out.length < length) {
    for (const b of bytes(length * 2)) {
      // Reject bytes >= 240 so every symbol is equally likely (240 = 30 * 8).
      if (b < 240 && out.length < length) out += SEED_ALPHABET[b % SEED_ALPHABET.length];
    }
  }
  return out;
}
