import './style.css';
import { Engine } from './audio/engine';
import { GrainScheduler } from './audio/layers';
import { LoopEngine, type NoteEvent } from './audio/loops';
import { semitoneToY, stepPentatonic, xToPan } from './audio/pitch';
import { importFile, listPool, type SampleInfo } from './audio/samples';
import { tapShape } from './audio/taps';
import { DEFAULT_VOICE, isVoiceId, type VoiceId } from './audio/voices';
import { createRng, freshSeed, normalizeSeed, type Rng } from './chance/rng';
import { deriveScene, type Scene, type SoundSettings } from './chance/scene';
import { MotionController } from './motion/controller';
import { motionToSound, type MotionSound } from './motion/effects';
import { HoldDetector } from './motion/gestures';
import { layerMix, layerPosition } from './motion/mapping';
import {
  describePermissions,
  requestMotionPermissions,
  usable,
  type MotionPermissionResult,
} from './motion/permissions';
import { MotionSource } from './motion/source';
import { clamp } from './motion/smoothing';
import { Bloomfield } from './ui/canvas';
import { Controls } from './ui/controls';
import { isDebug, startDebugPanel } from './ui/debug';

const BASE = import.meta.env.BASE_URL;
const SEED_KEY = 'drift.seed';
const VOICE_KEY = 'drift.voice';
const MAX_IMPORT_BYTES = 60 * 1024 * 1024;

const canvasEl = document.getElementById('field') as HTMLCanvasElement;
const engine = new Engine();
const field = new Bloomfield(canvasEl);
const motion = new MotionController(performance.now());
const loops = new LoopEngine();
const hold = new HoldDetector(700, 12);

let pool: SampleInfo[] = [];
let scene: Scene | null = null;
let scheduler: GrainScheduler | null = null;
let playRng: Rng = createRng('idle');
let epoch = 0;
let settings: SoundSettings = { density: 0.5, drift: 0.4, haze: 0.4 };
let permission: MotionPermissionResult | null = null;
let source: MotionSource | null = null;
let begun = false;
let loadingScene = false;
let nextSelfPlay = 0;
let frames = 0;
let fps = 0;
let swState = 'not registered';
let lastShakeAt = 0;
/** Stays false, and the background stays silent, until the first tap on the canvas. */
let awake = false;
let lastGains: number[] = [];
const lastPreview: Record<string, number> = {};
let paused = false;
let pausedAt = 0;
let resetting = false;
let motionOn = false;
let voice: VoiceId = DEFAULT_VOICE;
/** What movement is doing to the notes right now. Updated every tick. */
let currentSound: MotionSound = { densityBoost: 0, transposeSteps: 0, panBias: 0 };

const hintEl = document.getElementById('hint') as HTMLElement;
const pausedEl = document.getElementById('paused') as HTMLElement;
const helpEl = document.getElementById('help') as HTMLElement;

/** Delayed notes (previews, the Get lost chime). Tracked so Reset can cancel them. */
const timers = new Set<number>();
function later(fn: () => void, ms: number): void {
  const id = window.setTimeout(() => {
    timers.delete(id);
    fn();
  }, ms);
  timers.add(id);
}
function cancelLater(): void {
  timers.forEach((id) => window.clearTimeout(id));
  timers.clear();
}

const controls = new Controls({
  onSettings: (s, changed) => {
    settings = s;
    motion.poke(performance.now());
    previewSetting(changed);
  },
  onGetLost: () => void loadScene(freshSeed(), true),
  onSeed: (s) => void loadScene(s, true),
  onFiles: (files) => void addFiles(files),
  onClear: () => void resetAll(),
  onActivity: () => motion.poke(performance.now()),
  onPause: () => void setPaused(!paused),
  onMotion: () => toggleMotion(),
  onVoice: (id) => setVoice(id, true),
  onHelp: () => openHelp(),
});

// ---------------------------------------------------------------- scenes

function resetPlay(): void {
  if (!scene) return;
  playRng = createRng(`play:${scene.seed}:${epoch}`);
  scheduler = new GrainScheduler(playRng, scene.layers);
  loops.clear();
  nextSelfPlay = 0;
}

async function loadScene(seedInput: string, announce = false): Promise<void> {
  if (loadingScene) return;
  loadingScene = true;
  try {
    const seed = normalizeSeed(seedInput) || freshSeed();
    pool = await listPool();
    const next = deriveScene(seed, pool.map((p) => p.id));
    await engine.setScene(next, pool);
    scene = next;
    settings = { ...next.settings };
    epoch = 0;
    resetPlay();
    controls.setSettings(settings);
    controls.setSeed(seed);
    try {
      localStorage.setItem(SEED_KEY, seed);
    } catch {
      /* storage may be blocked */
    }
    field.haze = settings.haze;
    if (announce) announceScene();
  } catch (e) {
    controls.toast(`Could not load sounds: ${(e as Error).message}`);
  } finally {
    loadingScene = false;
  }
}

function initialSeed(): string {
  const fromUrl = new URLSearchParams(location.search).get('seed');
  if (fromUrl && normalizeSeed(fromUrl)) return normalizeSeed(fromUrl);
  try {
    const saved = localStorage.getItem(SEED_KEY);
    if (saved) return saved;
  } catch {
    /* ignore */
  }
  return freshSeed();
}

// ---------------------------------------------------------------- playing

/** Each layer has its own colour family, taken from the seed. Pitch moves it a little. */
function hueFor(layer: number, semitone: number): number {
  const dir = scene?.layers[layer]?.direction ?? 30;
  return (dir + (0.5 - semitoneToY(semitone)) * 70 + 360) % 360;
}

/** Picks the layer to play a tap on, favouring the ones you can hear most right now. */
function pickLayer(): number {
  const n = scene?.layers.length ?? 1;
  const w = Array.from({ length: n }, (_, i) => (lastGains[i] ?? 0.6) ** 2 + 0.05);
  let r = playRng.next() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < n; i++) {
    r -= w[i];
    if (r <= 0) return i;
  }
  return n - 1;
}

/** A tapped note. Movement shifts its pitch and position as it plays, so loops follow you. */
function playNote(n: NoteEvent, first = false): void {
  const semitone = stepPentatonic(n.semitone, currentSound.transposeSteps);
  engine.fire(n.layer, {
    pan: clamp(xToPan(n.x) + currentSound.panBias, -1, 1),
    semitone,
    gain: 0.4 * n.gain,
    tone: Math.min(1, n.gain * 1.1),
    durSec: n.durSec,
    offsetFrac: n.offsetFrac,
    shape: n.shape,
  });
  const size = n.gain + 0.2 + (n.shape ? (n.shape.length - 1) * 0.15 : 0);
  field.add(n.x, first ? n.y : semitoneToY(semitone), size, hueFor(n.layer, semitone));
}

function addTap(x: number, y: number, pressMs = 0): void {
  if (!scene) return;
  const layer = pickLayer();
  const durSec = (scene.layers[layer].grainMs / 1000) * 2;
  const shape = tapShape(x, y, pressMs, playRng);
  playNote(loops.add(x, y, layer, durSec, performance.now(), playRng, settings.density, shape), true);
}

/** A short audible answer when a dial moves, so you can hear what it does. */
function previewSetting(which: keyof SoundSettings): void {
  if (!begun || !scene || paused || resetting) return;
  const now = performance.now();
  if (now - (lastPreview[which] ?? 0) < 220) return;
  lastPreview[which] = now;
  const layer = pickLayer();
  const note = (semitone: number, delay: number) =>
    later(() => {
      engine.fire(layer, { pan: 0, semitone, gain: 0.12, tone: 0.5, durSec: 1.1, offsetFrac: playRng.next() });
      field.add(0.5, semitoneToY(semitone), 0.5, hueFor(layer, semitone));
    }, delay);

  if (which === 'haze') {
    note(0, 0);
  } else if (which === 'density') {
    // More density, a faster flurry.
    const count = 1 + Math.round(settings.density * 4);
    for (let i = 0; i < count; i++) note(stepPentatonic(0, i % 3), i * 90);
  } else {
    // More drift, a more scattered run.
    const spread = Math.round(settings.drift * 6);
    for (let i = 0; i < 3; i++) {
      const steps = spread === 0 ? 0 : playRng.int(spread * 2 + 1) - spread;
      note(stepPentatonic(0, steps), i * 130);
    }
  }
}

/** Get lost and typing a seed answer with one soft note per new layer. */
function announceScene(): void {
  if (!scene) return;
  field.add(0.5, 0.5, 1.6, scene.layers[0].direction);
  scene.layers.forEach((spec, i) => {
    const semitone = stepPentatonic(0, i * 2);
    later(() => {
      engine.fire(i, {
        pan: (i - 1) * 0.6,
        semitone,
        gain: 0.15,
        tone: 0.55,
        durSec: 1.4,
        offsetFrac: playRng.next(),
      });
      field.add(0.3 + i * 0.2, semitoneToY(semitone), 0.9, spec.direction);
    }, 350 + i * 150);
  });
}

// ---------------------------------------------------------------- voice and motion switches

function setVoice(id: VoiceId, preview: boolean): void {
  voice = id;
  engine.setVoice(id);
  controls.setVoice(id);
  try {
    localStorage.setItem(VOICE_KEY, id);
  } catch {
    /* ignore */
  }
  controls.toast(controls.voiceTitle(id), 1200);
  if (preview && begun && scene && !paused && !resetting) {
    const layer = pickLayer();
    // A little phrase: it shows how the voice starts, rings and fades.
    [0, 2, 4].forEach((steps, i) =>
      later(() => {
        const semitone = stepPentatonic(0, steps);
        engine.fire(layer, { pan: 0, semitone, gain: 0, tone: 0.8, durSec: 1.2, offsetFrac: 0 });
        field.add(0.4 + i * 0.1, semitoneToY(semitone), 0.8, hueFor(layer, semitone));
      }, i * 220),
    );
  }
}

function startSensors(): void {
  if (!permission || source) return;
  if (!usable(permission.orientation) && !usable(permission.motion)) return;
  source = new MotionSource({
    onOrientation: (a, b, g, t) => motion.feedOrientation(a, b, g, t),
    onMotion: (mag, t) => motion.feedMotion(mag, t),
  });
  source.start();
  window.setTimeout(() => {
    if (motionOn && source && !source.hasData()) controls.toast('No motion data arrived. Touch controls still work.', 5000);
  }, 2500);
}

function applyMotion(on: boolean): void {
  motionOn = on;
  motion.setEnabled(on);
  controls.setMotion(on);
}

/** The button handler. Asking for iOS permission has to start right here, inside the tap. */
function toggleMotion(): void {
  if (!begun) return;
  motion.poke(performance.now());
  if (motionOn) {
    applyMotion(false);
    controls.toast('Motion off. Touch still works.', 1800);
    return;
  }
  const needAsk = !permission || (!usable(permission.orientation) && !usable(permission.motion));
  const ask = needAsk ? requestMotionPermissions() : Promise.resolve(permission as MotionPermissionResult);
  void ask.then((r) => {
    permission = r;
    if (!usable(r.orientation) && !usable(r.motion)) {
      applyMotion(false);
      controls.toast('Motion is unavailable or was not allowed. Touch still works.', 4500);
      return;
    }
    startSensors();
    applyMotion(true);
    controls.toast('Motion on', 1500);
  });
}

// ---------------------------------------------------------------- pause, reset, help

async function setPaused(p: boolean): Promise<void> {
  if (!begun || resetting || p === paused) return;
  paused = p;
  controls.setPaused(p);
  pausedEl.hidden = !p;
  if (p) {
    pausedAt = performance.now();
    pointers.clear();
    hold.cancel();
    await engine.pause();
  } else {
    await engine.unpause();
    // Time stood still, so push repeats back by as long as we were paused.
    loops.shift(performance.now() - pausedAt);
    motion.poke(performance.now());
  }
}

/**
 * Full reset: every sound stops, loops and pending notes are dropped, motion is
 * recentred, and nothing plays again until the next tap.
 */
async function resetAll(): Promise<void> {
  if (!begun || resetting) return;
  resetting = true;
  try {
    cancelLater();
    awake = false;
    epoch++;
    resetPlay();
    motion.recenter();
    field.clear();
    paused = false;
    controls.setPaused(false);
    pausedEl.hidden = true;
    pointers.clear();
    hold.cancel();
    await engine.silenceAll();
    hintEl.hidden = false;
    motion.poke(performance.now());
    controls.toast('Reset. Tap to start again.', 2500);
  } finally {
    resetting = false;
  }
}

function openHelp(): void {
  document.getElementById('help-motion')!.textContent =
    `Motion: ${motionOn ? 'on' : 'off'} (${describePermissions(permission)}).`;
  helpEl.hidden = false;
}
const closeHelp = () => {
  helpEl.hidden = true;
};
document.getElementById('help-close')!.addEventListener('click', closeHelp);
helpEl.addEventListener('click', (e) => {
  if (e.target === helpEl) closeHelp();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeHelp();
});

/** Shake: loops go, the random stream changes. */
function shakeAway(): void {
  if (!scene || paused || resetting) return;
  epoch++;
  resetPlay();
  field.add(0.5, 0.5, 2, scene.layers[0].direction);
  lastShakeAt = performance.now();
}

motion.onShake = shakeAway;

// ---------------------------------------------------------------- the loop

function tick(): void {
  if (!begun || !scene || !scheduler || paused || resetting) return;
  const now = performance.now();
  const thin = motion.still.thin(now);
  const f = motion.frame();
  currentSound = motionToSound(f);

  scene.layers.forEach((spec, i) => {
    const m = layerMix(spec.direction, f.heading, f.tilt, layerPosition(i, scene!.layers.length), f.amount);
    lastGains[i] = m.gain * spec.level;
    engine.setLayerMix(i, { gain: m.gain * spec.level * (1 - 0.6 * thin), pan: m.pan });
  });
  const haze = clamp(settings.haze + f.hazeOffset, 0, 1);
  engine.setHaze(haze);
  field.haze = haze;

  if (hold.poll(now)) {
    motion.recenter();
    field.add(holdPos.x, holdPos.y, 1.4, scene.layers[0].direction);
    holdFired = true;
    controls.toast('Recentred', 1200);
  }

  // Nothing plays by itself until the first tap.
  if (!awake) return;

  const density = clamp(settings.density + currentSound.densityBoost, 0, 1);
  for (const e of scheduler.update(now, { density, drift: settings.drift, thin })) {
    const semitone = stepPentatonic(e.semitone, currentSound.transposeSteps);
    engine.fire(e.layer, { ...e, semitone, pan: clamp(e.pan + currentSound.panBias, -1, 1) });
    // A faint bloom for each background grain, so Density and Drift can be seen.
    field.add(clamp(0.5 + e.pan * 0.5, 0, 1), semitoneToY(semitone), 0.3, hueFor(e.layer, semitone));
  }
  for (const n of loops.update(now, playRng, settings.drift, density)) playNote(n);

  if (motion.still.isSelfPlaying(now) && now >= nextSelfPlay) {
    addTap(playRng.range(0.1, 0.9), playRng.range(0.1, 0.9));
    nextSelfPlay = now + playRng.range(5000, 12000);
  }
}

// ---------------------------------------------------------------- touch

interface Ptr {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startT: number;
  moved: boolean;
}
const pointers = new Map<number, Ptr>();
let multi = false;
let holdFired = false;
const holdPos = { x: 0.5, y: 0.5 };

canvasEl.addEventListener('pointerdown', (e) => {
  if (!begun || paused || resetting) return;
  controls.closePanels();
  canvasEl.setPointerCapture(e.pointerId);
  const now = performance.now();
  motion.poke(now);
  pointers.set(e.pointerId, {
    x: e.clientX,
    y: e.clientY,
    startX: e.clientX,
    startY: e.clientY,
    startT: now,
    moved: false,
  });
  if (pointers.size === 1) {
    multi = false;
    holdFired = false;
    holdPos.x = e.clientX / window.innerWidth;
    holdPos.y = e.clientY / window.innerHeight;
    hold.start(now, e.clientX, e.clientY);
  } else {
    multi = true;
    hold.cancel();
  }
});

canvasEl.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  motion.poke(performance.now());
  const dx = e.clientX - p.x;
  const dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  if (Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > 12) {
    p.moved = true;
    hold.move(e.clientX, e.clientY);
  }
  if (pointers.size >= 2) {
    // Two fingers: sideways turns around, up/down changes haze.
    motion.touchTurn(dx * 0.25);
    motion.touchHazeBy((-dy / window.innerHeight) * 0.6);
  } else if (p.moved) {
    // One finger dragging sideways tilts the crossfade.
    motion.touchTiltBy(dx / (window.innerWidth * 0.5));
  }
});

function endPointer(e: PointerEvent, cancelled: boolean): void {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  pointers.delete(e.pointerId);
  hold.cancel();
  const pressMs = performance.now() - p.startT;
  if (!cancelled && !p.moved && !multi && !holdFired && pressMs < 600) {
    if (!awake) {
      awake = true;
      hintEl.hidden = true;
    }
    addTap(clamp(p.x / window.innerWidth, 0, 1), clamp(p.y / window.innerHeight, 0, 1), pressMs);
  }
}
canvasEl.addEventListener('pointerup', (e) => endPointer(e, false));
canvasEl.addEventListener('pointercancel', (e) => endPointer(e, true));

// ---------------------------------------------------------------- audio import

async function addFiles(files: File[]): Promise<void> {
  const ok = files.filter(
    (f) => (f.type.startsWith('audio/') || /\.(wav|mp3|ogg|m4a|aac|flac|opus|webm)$/i.test(f.name)) && f.size <= MAX_IMPORT_BYTES,
  );
  const skipped = files.length - ok.length;
  let added = 0;
  for (const f of ok) {
    try {
      await importFile(f);
      added++;
    } catch (e) {
      controls.toast(`Could not store ${f.name}: ${(e as Error).message}`);
    }
  }
  pool = await listPool();
  const parts: string[] = [];
  if (added) parts.push(`Added ${added} clip${added > 1 ? 's' : ''}. Tap Get lost to hear ${added > 1 ? 'them' : 'it'} in the mix.`);
  if (skipped) parts.push(`${skipped} skipped (not audio, or over 60 MB).`);
  if (parts.length) controls.toast(parts.join(' '), 5000);
}

// ---------------------------------------------------------------- begin

const beginBtn = document.getElementById('begin-btn') as HTMLButtonElement;
const beginNote = document.getElementById('begin-note') as HTMLElement;

beginBtn.addEventListener('click', async () => {
  beginBtn.disabled = true;
  // Both permission prompts and the audio unlock must start inside this tap,
  // before any await.
  const motionPromise = requestMotionPermissions();
  const enginePromise = engine.start();
  try {
    await enginePromise;
  } catch (e) {
    beginNote.textContent = `Audio could not start: ${(e as Error).message}`;
    beginBtn.disabled = false;
    return;
  }
  permission = await motionPromise;
  startSensors();
  applyMotion(!!permission && (usable(permission.orientation) || usable(permission.motion)));

  try {
    const saved = localStorage.getItem(VOICE_KEY);
    if (isVoiceId(saved)) voice = saved;
  } catch {
    /* ignore */
  }
  engine.setVoice(voice);
  controls.setVoice(voice);

  await loadScene(initialSeed(), false);
  begun = true;
  hintEl.hidden = false;
  motion.poke(performance.now());
  document.getElementById('begin')!.hidden = true;
  controls.show();

  if (!motionOn) {
    controls.toast('Motion is off. Drag with one or two fingers, or tap the phone button.', 5000);
  }
  try {
    await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<unknown> } }).wakeLock?.request('screen');
  } catch {
    /* optional */
  }
});

// ---------------------------------------------------------------- timers

window.setInterval(tick, 50);

function frame(now: number): void {
  field.advance(paused ? 0 : Math.min(100, now - lastFrameT));
  lastFrameT = now;
  field.draw();
  frames++;
  requestAnimationFrame(frame);
}
let lastFrameT = performance.now();
requestAnimationFrame(frame);
window.setInterval(() => {
  fps = frames;
  frames = 0;
}, 1000);

// ---------------------------------------------------------------- service worker

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${BASE}sw.js`, { scope: BASE })
      .then((r) => {
        swState = r.active ? 'active' : 'installing';
      })
      .catch((e: Error) => {
        swState = `failed: ${e.message}`;
      });
  });
}

// ---------------------------------------------------------------- debug

if (isDebug()) {
  const round = (v: number) => Math.round(v * 100) / 100;
  const w = window as unknown as Record<string, unknown>;
  startDebugPanel(document.getElementById('debug') as HTMLElement, () => {
    const now = performance.now();
    const f = motion.frame();
    return {
      seed: scene?.seed ?? '-',
      environment: {
        audioContext: typeof w.AudioContext,
        webkitAudioContext: typeof w.webkitAudioContext,
        audioParam: typeof w.AudioParam,
        secureContext: window.isSecureContext,
        standalone: (navigator as Navigator & { standalone?: boolean }).standalone ?? false,
        userAgent: navigator.userAgent,
      },
      awake,
      paused,
      resetting,
      motionOn,
      voice,
      pendingTimers: timers.size,
      base: BASE,
      serviceWorker: swState,
      fps,
      audio: engine.debugInfo(),
      motionPermission: describePermissions(permission),
      permissionDetail: permission,
      sensorEvents: source?.counts ?? 'no source',
      rawAlphaBetaGamma: source ? [round(source.last.alpha), round(source.last.beta), round(source.last.gamma)] : '-',
      accelMagnitude: source ? round(source.last.acc) : '-',
      smoothedAlphaBetaGamma: [round(motion.alpha.value), round(motion.beta.value), round(motion.gamma.value)],
      frame: { heading: round(f.heading), tilt: round(f.tilt), hazeOffset: round(f.hazeOffset), amount: round(f.amount), energy: round(f.energy) },
      motionSound: currentSound,
      touch: { heading: round(motion.touchHeading), tilt: round(motion.touchTilt), haze: round(motion.touchHaze) },
      settings,
      stillSeconds: Math.round(motion.still.stillMs(now) / 1000),
      thin: round(motion.still.thin(now)),
      loops: loops.size,
      blooms: field.count,
      msSinceShake: lastShakeAt ? Math.round(now - lastShakeAt) : 'never',
      poolSize: pool.length,
      pool: pool.map((p) => `${p.kind}:${p.id}`),
    };
  });
}
