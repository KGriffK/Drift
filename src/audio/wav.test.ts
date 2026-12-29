import { describe, expect, it } from 'vitest';
import { encodeWav } from './wav';

const source = (channels: number[][], sampleRate = 8000) => ({
  sampleRate,
  length: channels[0].length,
  numberOfChannels: channels.length,
  getChannelData: (c: number) => Float32Array.from(channels[c]),
});

const read = async (blob: Blob) => new DataView(await blob.arrayBuffer());
const tagAt = (view: DataView, offset: number) =>
  String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));

describe('encodeWav', () => {
  it('writes a 16-bit mono PCM header', async () => {
    const view = await read(encodeWav(source([[0, 0.5, -0.5, 1]])));
    expect(tagAt(view, 0)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(44);
    expect(tagAt(view, 8)).toBe('WAVE');
    expect(tagAt(view, 12)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(28, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(tagAt(view, 36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.byteLength).toBe(52);
  });

  it('mixes channels down to mono and clips at full scale', async () => {
    const view = await read(encodeWav(source([[1, -1, 0.5, 2], [1, -1, -0.5, 2]])));
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
    expect(view.getInt16(48, true)).toBe(0);
    expect(view.getInt16(50, true)).toBe(32767);
  });

  it('keeps only the first maxSeconds', () => {
    const blob = encodeWav(source([new Array(8000 * 3).fill(0.1)]), 2);
    expect(blob.size).toBe(44 + 8000 * 2 * 2);
    expect(blob.type).toBe('audio/wav');
  });
});
