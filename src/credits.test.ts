import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));

const ALLOWED = ['CC0-1.0', 'Public Domain'];

interface Credit {
  id: string;
  title: string;
  author: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
  file: string;
  verifiedOn: string;
}

describe('shipped clips', () => {
  const manifest = read('public/samples/manifest.json') as {
    clips: Array<{ id: string; title?: string; file: string }>;
  };
  const credits = read('credits.json') as { clips: Credit[] };

  it('lists every manifest clip in credits.json, and nothing else', () => {
    const a = manifest.clips.map((c) => c.id).sort();
    const b = credits.clips.map((c) => c.id).sort();
    expect(b).toEqual(a);
  });

  it('has the audio file on disk for every clip', () => {
    for (const c of manifest.clips) {
      expect(existsSync(new URL(`public/samples/${c.file}`, root)), c.file).toBe(true);
    }
  });

  it('records title, author, source, licence and verification for every clip', () => {
    for (const c of credits.clips) {
      expect(c.title, c.id).toBeTruthy();
      expect(c.author, c.id).toBeTruthy();
      expect(c.sourceUrl, c.id).toMatch(/^https:\/\//);
      expect(c.licenseUrl, c.id).toMatch(/^https:\/\//);
      expect(ALLOWED, c.id).toContain(c.license);
      expect(c.verifiedOn, c.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('uses unique ids', () => {
    const ids = manifest.clips.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
