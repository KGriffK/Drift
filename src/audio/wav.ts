/** The parts of an AudioBuffer that encodeWav needs. Lets tests pass plain objects. */
export interface PcmSource {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/**
 * Encodes decoded audio as a 16-bit mono WAV, keeping at most `maxSeconds`.
 * Imported clips are stored this way, so a long or heavily compressed file is
 * decoded once, at import, and never again at full length.
 */
export function encodeWav(src: PcmSource, maxSeconds = Infinity): Blob {
  const rate = src.sampleRate;
  const n = Math.max(0, Math.min(src.length, Math.floor(rate * maxSeconds)));
  const channels = Array.from({ length: src.numberOfChannels }, (_, c) => src.getChannelData(c));
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const tag = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  tag(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per frame
  view.setUint16(34, 16, true); // bits per sample
  tag(36, 'data');
  view.setUint32(40, n * 2, true);

  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const d of channels) s += d[i];
    s = Math.max(-1, Math.min(1, s / Math.max(1, channels.length)));
    view.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}
