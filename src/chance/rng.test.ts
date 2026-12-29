import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import {
  SEED_ALPHABET,
  createRng,
  formatSeed,
  freshSeed,
  hashString,
  normalizeSeed,
} from './rng';

describe('rng', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = createRng('ABCD1234');
    const b = createRng('ABCD1234');
    const sa = Array.from({ length: 50 }, () => a.next());
    const sb = Array.from({ length: 50 }, () => b.next());
    expect(sa).toEqual(sb);
  });

  it('differs for different seeds', () => {
    const a = createRng('ABCD1234').next();
    const b = createRng('ABCD1235').next();
    expect(a).not.toBe(b);
  });

  it('stays in range', () => {
    const r = createRng('range');
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const n = r.int(7);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(7);
      const x = r.range(-2, 3);
      expect(x).toBeGreaterThanOrEqual(-2);
      expect(x).toBeLessThan(3);
    }
  });

  it('hashes strings to stable unsigned 32-bit values', () => {
    expect(hashString('drift')).toBe(hashString('drift'));
    expect(hashString('drift')).not.toBe(hashString('drifT'));
    const h = hashString('anything');
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
  });

  it('normalizes and formats seeds', () => {
    expect(normalizeSeed(' abcd-12 34 ')).toBe('ABCD1234');
    expect(formatSeed('ABCD1234')).toBe('ABCD-1234');
    expect(formatSeed('')).toBe('');
  });

  it('makes fresh seeds from the alphabet using injected bytes', () => {
    const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => i * 7);
    const s = freshSeed(bytes, 8);
    expect(s).toHaveLength(8);
    for (const ch of s) expect(SEED_ALPHABET).toContain(ch);
  });

  it('skips biased bytes (>= 240)', () => {
    const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i < 4 ? 255 : 0));
    // First four bytes rejected, the rest map to index 0 ("A").
    expect(freshSeed(bytes, 3)).toBe('AAA');
  });

  it('platform freshSeed gives distinct seeds', () => {
    expect(freshSeed()).not.toBe(freshSeed());
  });

  it('never uses Math.random inside chance/', () => {
    const dir = new URL('.', import.meta.url);
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
      expect(readFileSync(new URL(f, dir), 'utf8')).not.toContain('Math.random');
    }
  });
});
