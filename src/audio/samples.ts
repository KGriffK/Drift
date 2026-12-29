import { hashString } from '../chance/rng';
import { TEXTURE_RECIPES, SYNTH_SAMPLE_RATE, renderTexture, rmsGain } from './synth';
import { getClip, listClips, saveClip } from './store';
import { encodeWav } from './wav';

export interface SampleInfo {
  id: string;
  title: string;
  kind: 'synth' | 'file' | 'user';
  /** Absolute URL for shipped clips. */
  url?: string;
}

const BASE = import.meta.env.BASE_URL;

interface ClipManifest {
  clips?: Array<{ id: string; title?: string; file: string }>;
}

/** Built-in textures, shipped clips from public/samples/manifest.json, then the user's own. */
export async function listPool(): Promise<SampleInfo[]> {
  const pool: SampleInfo[] = TEXTURE_RECIPES.map((r) => ({ id: r.id, title: r.title, kind: 'synth' }));

  try {
    const res = await fetch(`${BASE}samples/manifest.json`, { cache: 'no-cache' });
    if (res.ok) {
      const m = (await res.json()) as ClipManifest;
      for (const c of m.clips ?? []) {
        pool.push({
          id: `clip-${c.id}`,
          title: c.title ?? c.id,
          kind: 'file',
          url: `${BASE}samples/${c.file}`,
        });
      }
    }
  } catch {
    // Offline with nothing cached, or no manifest: synthesized textures still work.
  }

  for (const c of await listClips()) {
    pool.push({ id: c.id, title: c.name, kind: 'user' });
  }
  return pool;
}

/** Imported clips keep at most this much audio. */
export const MAX_CLIP_SECONDS = 60;

/** Same name, size and modification time give the same id, so re-adding a file replaces it. */
export function userClipId(file: { name: string; size: number; lastModified?: number }): string {
  return `user-${hashString(`${file.name}:${file.size}:${file.lastModified ?? 0}`).toString(36)}`;
}

/**
 * Decodes the file once, keeps the first MAX_CLIP_SECONDS as a mono WAV, and
 * stores that. A file that can't be decoded throws here, at import, instead of
 * failing later inside a scene.
 */
export async function importFile(
  file: File,
  decode: (bytes: ArrayBuffer) => Promise<AudioBuffer>,
): Promise<SampleInfo> {
  const buf = await decode(await file.arrayBuffer());
  if (buf.length === 0) throw new Error('The file has no sound in it');
  const id = userClipId(file);
  await saveClip({ id, name: file.name, blob: encodeWav(buf, MAX_CLIP_SECONDS) });
  return { id, title: file.name, kind: 'user' };
}

function matchLoudness(buf: AudioBuffer): void {
  const g = rmsGain(buf.getChannelData(0));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= g;
  }
}

export async function loadBuffer(ctx: AudioContext, info: SampleInfo): Promise<AudioBuffer> {
  if (info.kind === 'synth') {
    const data = renderTexture(info.id);
    const buf = ctx.createBuffer(1, data.length, SYNTH_SAMPLE_RATE);
    buf.getChannelData(0).set(data);
    return buf;
  }

  let bytes: ArrayBuffer;
  if (info.kind === 'file') {
    const res = await fetch(info.url as string);
    if (!res.ok) throw new Error(`Could not load ${info.url}`);
    bytes = await res.arrayBuffer();
  } else {
    const clip = await getClip(info.id);
    if (!clip) throw new Error('Imported clip is missing');
    bytes = await clip.blob.arrayBuffer();
  }
  const buf = await ctx.decodeAudioData(bytes);
  matchLoudness(buf);
  return buf;
}
