import { createRng } from '../chance/rng';
import type { Scene, LayerSpec } from '../chance/scene';
import { hazeToFilterHz, hazeToWet } from './params';
import { semitoneToHz, semitoneToRate, stepPentatonic } from './pitch';
import { loadBuffer, type SampleInfo } from './samples';
import type { TapShape } from './taps';
import { DEFAULT_VOICE, type VoiceId } from './voices';

// Plain Web Audio, no wrapper library. Signal path:
//   voices -> layer gain -> layer pan -> bus -> low-pass filter
//     -> dry -----------------------\
//     -> convolver (reverb) -> wet --+-> limiter -> master -> speakers

interface LayerNode {
  spec: LayerSpec;
  buffer: AudioBuffer;
  gain: GainNode;
  panner: StereoPannerNode;
}

export interface Voice {
  pan: number;
  semitone: number;
  /** Level of the sample grain (texture). 0 for none. */
  gain: number;
  /** Level of the soft pitched note on top. 0 or missing for none. */
  tone?: number;
  durSec: number;
  offsetFrac: number;
  /** Per-tap character: chord, strum, brightness, length. Missing means plain. */
  shape?: TapShape;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const FALLBACK: SampleInfo = { id: 'synth-air', title: 'Air', kind: 'synth' };
const REVERB_SECONDS = 6;

/** [frequency ratio, level, decay as a fraction of the note length] for the bell, one set per layer. */
const BELL_PARTIALS: Array<Array<[number, number, number]>> = [
  [[1, 1, 1], [2, 0.35, 0.6], [3, 0.12, 0.35]],
  [[1, 1, 1], [2.01, 0.5, 0.5], [4, 0.18, 0.3]],
  [[1, 1, 1], [1.5, 0.3, 0.7], [2, 0.25, 0.5]],
];

/** Each layer is a little brighter or darker, so layers sound like different instruments. */
const LAYER_BRIGHT = [1, 0.7, 1.35];
const VOICE_GAIN: Record<VoiceId, number> = { bell: 1, pad: 0.5, pluck: 0.9, wood: 1.1, breath: 0.9 };
/** Filter cutoff scale per voice. */
const VOICE_CUTOFF: Record<VoiceId, number> = { bell: 1, pad: 0.3, pluck: 1, wood: 0.8, breath: 0.6 };

/** How long a note lasts, in seconds, for each voice. `len` is the tap's length factor. */
function noteSeconds(voice: VoiceId, durSec: number, len: number): number {
  switch (voice) {
    case 'bell':
      return clamp((0.9 + durSec * 0.6) * len, 0.5, 4.5);
    case 'pad':
      return clamp((2.2 + durSec) * len, 1.5, 6);
    case 'pluck':
      return clamp((0.5 + durSec * 0.3) * len, 0.4, 2.5);
    case 'wood':
      return clamp(0.15 + 0.25 * len, 0.2, 0.9);
    case 'breath':
      return clamp((1.6 + durSec * 0.5) * len, 1, 5);
  }
}

/** A stereo noise burst that fades out: a simple room/hall impulse response. */
function makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * seconds);
  const pre = Math.floor(sr * 0.02);
  const buf = ctx.createBuffer(2, n, sr);
  const rng = createRng('reverb-impulse');
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / (n - pre);
      d[i] = (rng.next() * 2 - 1) * Math.exp(-6.9 * t);
    }
  }
  return buf;
}

function makeNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rng = createRng('breath-noise');
  for (let i = 0; i < n; i++) d[i] = rng.next() * 2 - 1;
  return buf;
}

export class Engine {
  private ctx!: AudioContext;
  private bus!: GainNode;
  private filter!: BiquadFilterNode;
  private dry!: GainNode;
  private wet!: GainNode;
  private convolver!: ConvolverNode;
  private irBuffer!: AudioBuffer;
  private noise!: AudioBuffer;
  private limiter!: DynamicsCompressorNode;
  private master!: GainNode;
  private layers: LayerNode[] = [];
  private buffers = new Map<string, AudioBuffer>();
  /** Every sound source that is currently playing, so a reset can stop them all. */
  private active = new Set<AudioScheduledSourceNode>();
  voice: VoiceId = DEFAULT_VOICE;
  paused = false;
  private clearing = false;
  started = false;
  lastError = '';
  fired = 0;
  skipped = 0;

  setVoice(id: VoiceId): void {
    this.voice = id;
  }

  /** Call from a tap handler: this is what unlocks audio on iOS. */
  async start(): Promise<void> {
    // Keep playing with the silent switch on, where the browser supports it.
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch {
      /* not supported */
    }

    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        const w = window as unknown as Record<string, unknown>;
        throw new Error(
          `Web Audio is not available here (AudioContext: ${typeof w.AudioContext}, ` +
            `webkitAudioContext: ${typeof w.webkitAudioContext}, secure page: ${window.isSecureContext}). ` +
            'Try Safari itself, and check Lockdown Mode.',
        );
      }
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    }
    const ctx = this.ctx;

    // Playing a silent sound inside the tap is the classic iOS unlock.
    const unlock = ctx.createBufferSource();
    unlock.buffer = ctx.createBuffer(1, 1, 22050);
    unlock.connect(ctx.destination);
    unlock.start(0);
    await ctx.resume();

    if (this.started) return;

    this.bus = ctx.createGain();
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 8000;
    this.filter.Q.value = 0.7;
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.irBuffer = makeImpulse(ctx, REVERB_SECONDS);
    this.noise = makeNoise(ctx, 2);
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.irBuffer;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.12;
    this.master = ctx.createGain();

    this.bus.connect(this.filter);
    this.filter.connect(this.dry);
    this.dry.connect(this.limiter);
    this.filter.connect(this.convolver);
    this.convolver.connect(this.wet);
    this.wet.connect(this.limiter);
    this.limiter.connect(this.master);
    this.master.connect(ctx.destination);

    this.started = true;
    this.setHaze(0.4);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.resume();
    });
  }

  /** iOS can leave the context "suspended" or "interrupted" after a call or lock. */
  async resume(): Promise<void> {
    if (this.paused || !this.ctx) return;
    try {
      await this.ctx.resume();
    } catch {
      /* ignore */
    }
  }

  /** Freezes all sound, including reverb tails. */
  async pause(): Promise<void> {
    if (!this.started) return;
    this.paused = true;
    try {
      await this.ctx.suspend();
    } catch {
      /* ignore */
    }
  }

  async unpause(): Promise<void> {
    this.paused = false;
    await this.resume();
  }

  /**
   * Stops everything that is sounding right now, including the reverb tail.
   * Nothing plays again until new notes are fired.
   */
  async silenceAll(): Promise<void> {
    if (!this.started) return;
    this.clearing = true;
    try {
      const g = this.master.gain;
      let now = this.ctx.currentTime;
      g.cancelScheduledValues(now);
      if (this.ctx.state === 'running') {
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(0, now + 0.04);
      } else {
        g.setValueAtTime(0, now);
      }
      this.paused = false;
      await this.resume();
      await sleep(90);

      for (const s of this.active) {
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
      }
      this.active.clear();

      // A fresh convolver drops whatever tail the old one was still holding.
      const old = this.convolver;
      const next = this.ctx.createConvolver();
      next.buffer = this.irBuffer;
      this.filter.disconnect(old);
      old.disconnect();
      this.filter.connect(next);
      next.connect(this.wet);
      this.convolver = next;

      now = this.ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0, now);
      g.linearRampToValueAtTime(1, now + 0.05);
    } finally {
      this.clearing = false;
    }
  }

  get state(): string {
    return this.started ? String(this.ctx.state) : 'not started';
  }

  /** Decodes audio bytes with the running context. Used when importing a clip. */
  async decode(bytes: ArrayBuffer): Promise<AudioBuffer> {
    if (!this.ctx) throw new Error('Audio has not started yet');
    return this.ctx.decodeAudioData(bytes);
  }

  /** Drops a cached buffer, for example after its clip was removed. */
  forget(id: string): void {
    this.buffers.delete(id);
  }

  /**
   * Builds the layers for a scene. Returns the titles of any sounds that could
   * not be loaded; those layers use a built-in texture instead.
   */
  async setScene(scene: Scene, pool: readonly SampleInfo[]): Promise<string[]> {
    const infos = new Map(pool.map((p) => [p.id, p]));
    const next: LayerNode[] = [];
    const failed: string[] = [];
    for (const spec of scene.layers) {
      const info = infos.get(spec.sampleId) ?? FALLBACK;
      let buffer: AudioBuffer;
      try {
        buffer = await this.bufferFor(info);
      } catch (e) {
        this.lastError = `${info.id}: ${(e as Error).message}`;
        failed.push(info.title);
        buffer = await this.bufferFor(FALLBACK);
      }
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      const panner = this.ctx.createStereoPanner();
      gain.connect(panner);
      panner.connect(this.bus);
      next.push({ spec, buffer, gain, panner });
    }

    const old = this.layers;
    this.layers = next;
    const now = this.ctx.currentTime;
    for (const l of old) l.gain.gain.setTargetAtTime(0, now, 0.4);
    setTimeout(() => {
      for (const l of old) {
        l.gain.disconnect();
        l.panner.disconnect();
      }
    }, 3000);
    return failed;
  }

  private async bufferFor(info: SampleInfo): Promise<AudioBuffer> {
    const hit = this.buffers.get(info.id);
    if (hit) return hit;
    const buf = await loadBuffer(this.ctx, info);
    this.buffers.set(info.id, buf);
    return buf;
  }

  /** Haze: darker filter and more reverb. */
  setHaze(haze: number): void {
    if (!this.started) return;
    const now = this.ctx.currentTime;
    const wet = hazeToWet(haze);
    this.filter.frequency.setTargetAtTime(hazeToFilterHz(haze), now, 0.08);
    this.wet.gain.setTargetAtTime(wet, now, 0.1);
    this.dry.gain.setTargetAtTime(1 - wet, now, 0.1);
  }

  setLayerMix(index: number, mix: { gain: number; pan: number }): void {
    const l = this.layers[index];
    if (!l) return;
    const now = this.ctx.currentTime;
    l.gain.gain.setTargetAtTime(clamp(mix.gain, 0, 1.5), now, 0.15);
    l.panner.pan.setTargetAtTime(clamp(mix.pan, -1, 1), now, 0.15);
  }

  /** Plays a sample grain and/or a pitched note on one layer. */
  fire(layerIndex: number, v: Voice): void {
    const l = this.layers[layerIndex];
    if (!this.started || !l || this.paused || this.clearing) return;
    if (this.ctx.state !== 'running') {
      this.skipped++;
      void this.resume();
      return;
    }
    this.fired++;
    if (v.gain > 0.001) this.grain(l, v);
    if ((v.tone ?? 0) > 0.001) this.playTone(l, layerIndex, v);
  }

  private track(src: AudioScheduledSourceNode, cleanup: () => void): void {
    this.active.add(src);
    src.onended = () => {
      this.active.delete(src);
      cleanup();
    };
  }

  private osc(
    type: OscillatorType,
    freq: number,
    start: number,
    stop: number,
    dest: AudioNode,
    level: number,
    vibrato?: GainNode,
  ): { o: OscillatorNode; g: GainNode } {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = level;
    o.connect(g);
    g.connect(dest);
    if (vibrato) vibrato.connect(o.detune);
    o.start(start);
    o.stop(stop);
    this.track(o, () => {
      o.disconnect();
      g.disconnect();
    });
    return { o, g };
  }

  /** The main note, plus any chord or strum notes this tap asked for. */
  private playTone(l: LayerNode, index: number, v: Voice): void {
    const shape = v.shape;
    this.voiceNote(l, index, v, v.semitone, 1, 0);
    shape?.extra.forEach((steps, i) =>
      this.voiceNote(l, index, v, stepPentatonic(v.semitone, steps), 0.6, shape.arpSec * (i + 1)),
    );
  }

  private voiceNote(
    l: LayerNode,
    index: number,
    v: Voice,
    semitone: number,
    level: number,
    delay: number,
  ): void {
    const ctx = this.ctx;
    const voice = this.voice;
    const shape = v.shape;
    const t0 = ctx.currentTime + delay + 0.002;
    const freq = semitoneToHz(semitone);
    const len = shape?.length ?? 1;
    const bright = shape?.bright ?? 0.55;
    const vib = shape?.vib ?? 0;
    const dur = noteSeconds(voice, v.durSec, len);
    const end = t0 + dur + 0.05;
    const peak = Math.max(0.0002, clamp(v.tone ?? 0, 0, 1) * 0.5 * level * VOICE_GAIN[voice]);
    const cutoff = clamp(
      (400 + (bright + 0.1) * 9000) * VOICE_CUTOFF[voice] * LAYER_BRIGHT[index % LAYER_BRIGHT.length],
      250,
      16000,
    );

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(v.pan, -1, 1);
    pan.connect(l.gain);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.connect(pan);
    lp.frequency.setValueAtTime(cutoff, t0);
    if (voice === 'pluck') {
      // The string starts bright and darkens as it dies.
      lp.frequency.exponentialRampToValueAtTime(Math.max(200, cutoff * 0.15), t0 + Math.min(0.5, dur));
    }

    const attack = Math.min(
      dur * 0.6,
      voice === 'pad'
        ? Math.max(shape?.attack ?? 0, 0.5)
        : voice === 'breath'
          ? Math.max(shape?.attack ?? 0, 0.25)
          : voice === 'wood'
            ? 0.003
            : voice === 'pluck'
              ? 0.004
              : Math.max(shape?.attack ?? 0.008, 0.004),
    );
    const out = ctx.createGain();
    out.connect(lp);
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.linearRampToValueAtTime(peak, t0 + attack);
    out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    let vibrato: GainNode | undefined;
    if (vib > 0 && voice !== 'wood') {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.2;
      const lg = ctx.createGain();
      lg.gain.value = vib * 1731; // cents: 1% of frequency is about 17 cents
      lfo.connect(lg);
      lfo.start(t0);
      lfo.stop(end);
      this.track(lfo, () => {
        lfo.disconnect();
        lg.disconnect();
      });
      vibrato = lg;
    }

    switch (voice) {
      case 'bell': {
        for (const [ratio, amp, decay] of BELL_PARTIALS[index % BELL_PARTIALS.length]) {
          const f = freq * ratio;
          if (f > 12000) continue;
          const { g } = this.osc('sine', f, t0, end, out, amp, vibrato);
          g.gain.setValueAtTime(amp, t0);
          g.gain.exponentialRampToValueAtTime(Math.max(0.0001, amp * 0.02), t0 + dur * decay);
        }
        break;
      }
      case 'pad': {
        for (const cents of [-9, 0, 9]) {
          const { o } = this.osc('sawtooth', freq, t0, end, out, 0.33, vibrato);
          o.detune.value = cents;
        }
        this.osc('sine', freq / 2, t0, end, out, 0.4, vibrato);
        break;
      }
      case 'pluck': {
        this.osc('triangle', freq, t0, end, out, 0.8, vibrato);
        this.osc('sawtooth', freq, t0, end, out, 0.25, vibrato);
        break;
      }
      case 'wood': {
        const a = this.osc('sine', freq, t0, end, out, 1);
        a.o.frequency.setValueAtTime(freq * 1.02, t0);
        a.o.frequency.exponentialRampToValueAtTime(freq, t0 + 0.04);
        const b = this.osc('sine', freq * 3.9, t0, end, out, 0.4);
        b.g.gain.setValueAtTime(0.4, t0);
        b.g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(dur, 0.12));
        const c = this.osc('sine', freq * 9.2, t0, end, out, 0.15);
        c.g.gain.setValueAtTime(0.15, t0);
        c.g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(dur, 0.05));
        break;
      }
      case 'breath': {
        const n = ctx.createBufferSource();
        n.buffer = this.noise;
        n.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        bp.Q.value = 12;
        const ng = ctx.createGain();
        ng.gain.value = 5;
        n.connect(bp);
        bp.connect(ng);
        ng.connect(out);
        n.start(t0, (v.offsetFrac * 1.5) % 1.5);
        n.stop(end);
        this.track(n, () => {
          n.disconnect();
          bp.disconnect();
          ng.disconnect();
        });
        this.osc('sine', freq, t0, end, out, 0.35, vibrato);
        this.osc('sine', freq * 2, t0, end, out, 0.1, vibrato);
        break;
      }
    }

    // Everything has ended by now. Disconnect the shared nodes.
    setTimeout(() => {
      out.disconnect();
      lp.disconnect();
      pan.disconnect();
    }, (delay + dur + 0.4) * 1000);
  }

  private grain(l: LayerNode, v: Voice): void {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = clamp(v.durSec, 0.15, 6);

    const src = ctx.createBufferSource();
    src.buffer = l.buffer;
    src.loop = true;
    src.playbackRate.value = clamp(semitoneToRate(v.semitone + l.spec.baseSemitone), 0.25, 4);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(clamp(v.gain, 0, 1), now + Math.min(0.06, dur * 0.3));
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(v.pan, -1, 1);

    src.connect(env);
    env.connect(pan);
    pan.connect(l.gain);
    src.start(now, clamp(v.offsetFrac, 0, 1) * Math.max(0, l.buffer.duration - 0.05));
    src.stop(now + dur + 0.05);
    this.track(src, () => {
      src.disconnect();
      env.disconnect();
      pan.disconnect();
    });
  }

  debugInfo() {
    return {
      state: this.state,
      voice: this.voice,
      sampleRate: this.started ? this.ctx.sampleRate : 0,
      baseLatencyMs: this.started ? Math.round((this.ctx.baseLatency ?? 0) * 1000) : 0,
      layers: this.layers.map((l) => ({
        sample: l.spec.sampleId,
        dir: Math.round(l.spec.direction),
        level: l.spec.level,
        seconds: Math.round(l.buffer.duration * 10) / 10,
        gain: Math.round(l.gain.gain.value * 100) / 100,
        pan: Math.round(l.panner.pan.value * 100) / 100,
      })),
      lastError: this.lastError,
      paused: this.paused,
      playingSources: this.active.size,
      fired: this.fired,
      skippedNotRunning: this.skipped,
    };
  }
}
