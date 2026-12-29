import './style.css';
import { Engine } from './audio/engine';
import { GrainScheduler } from './audio/layers';
import { LoopEngine, type NoteEvent } from './audio/loops';
import { semitoneToY, stepPentatonic, xToPan } from './audio/pitch';
import { importFile, listPool, type SampleInfo } from './audio/samples';
import { listClips, removeClip } from './audio/store';
import { FULL_PRESS_MS, tapShape } from './audio/taps';
import { DEFAULT_VOICE, isVoiceId, type VoiceId } from './audio/voices';
import { createRng, formatSeed, freshSeed, normalizeSeed, type Rng } from './chance/rng';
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
import { Controls, MAX_SEED_LENGTH } from './ui/controls';
import { isDebug, startDebugPanel } from './ui/debug';

const BASE = import.meta.env.BASE_URL;
const SEED_KEY = 'drift.seed';
const VOICE_KEY = 'drift.voice';
/** Bigger files take too much memory to decode on a phone. */
const MAX_IMPORT_BYTES = 12 * 1024 * 1024;
/** A press this long recentres motion. Anything shorter is a tap, softer the longer it is. */
const HOLD_MS = FULL_PRESS_MS;
/** The hold ring appears this long into a press, so ordinary taps don't flash it. */
const HOLD_RING_DELAY_MS = 250;

const canvasEl = document.getElementById('field') as HTMLCanvasElement;
const engine = new Engine();
const field = new Bloomfield(canvasEl);
const motion = new MotionController(performance.now());
const loops = new LoopEngine();
const hold = new HoldDetector(HOLD_MS, 12);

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
/** Stays false, and the background stays silent, until the first tap. */
let awake = false;
let lastGains: number[] = [];
const lastPreview: Record<string, number> = {};
let paused = false;
let pausedAt = 0;
let resetting = false;
let motionOn = false;
let voice: VoiceId = DEFAULT_VOICE;
let wakeLock: WakeLockSentinel | null = null;
/** What movement is doing to the notes right now. Updated every tick. */
let currentSound: MotionSound = { densityBoost: 0, transposeSteps: 0, panBias: 0 };

const hintEl = document.getElementById('hint') as HTMLElement;
const pausedEl = document.getElementById('paused') as HTMLElement;
const helpEl = document.getElementById('help') as HTMLDialogElement;
const ringEl = document.getElementById('hold-ring') as HTMLElement;
const beginEl = document.getElementById('begin') as HTMLElement;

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
  onShare: () => void shareSeed(),
  onFiles: (files) => void addFiles(files),
  onRemoveClip: (id) => void removeUserClip(id),
  onReset: () => void resetAll(),
  onActivity: () => motion.poke(performance.now()),
  onPause: () => void setPaused(!paused),
  onMotion: () => toggleMotion(),
  onVoice: (id) => setVoice(id, true),
  onHelp: () => openHelp(),
});

// ---------------------------------------------------------------- scenes

const cleanSeed = (s: string) => normalizeSeed(s).slice(0, MAX_SEED_LENGTH);

function resetPlay(): void {
  if (!scene) return;
  playRng = createRng(`play:${scene.seed}:${epoch}`);
  scheduler = new GrainScheduler(playRng, scene.layers);
  loops.clear();
  nextSelfPlay = 0;
}

/** Saves the seed for next time and puts it in the address bar, so a copied link opens this scene. */
function rememberSeed(seed: string): void {
  try {
    localStorage.setItem(SEED_KEY, seed);
  } catch {
    /* storage may be blocked */
  }
  try {
    const url = new URL(location.href);
    url.searchParams.set('seed', seed);
    history.replaceState(history.state, '', url);
  } catch {
    /* ignore */
  }
}

function couldNotPlay(titles: string[]): void {
  if (!titles.length) return;
  controls.toast(
    `Couldn't play ${titles.join(', ')}, so a built-in sound is used instead. You can remove it under More.`,
    0,
    'error',
  );
}

async function loadScene(seedInput: string, announce = false): Promise<void> {
  if (loadingScene) return;
  loadingScene = true;
  try {
    const seed = cleanSeed(seedInput) || freshSeed();
    pool = await listPool();
    const next = deriveScene(seed, pool.map((p) => p.id));
    const failed = await engine.setScene(next, pool);
    scene = next;
    settings = { ...next.settings };
    epoch = 0;
    resetPlay();
    controls.setSettings(settings);
    controls.setSeed(seed);
    rememberSeed(seed);
    field.haze = settings.haze;
    if (announce) announceScene();
    couldNotPlay(failed);
  } catch (e) {
    controls.toast(`Could not load sounds: ${(e as Error).message}`, 0, 'error');
  } finally {
    loadingScene = false;
  }
}

function initialSeed(): string {
  const fromUrl = cleanSeed(new URLSearchParams(location.search).get('seed') ?? '');
  if (fromUrl) return fromUrl;
  try {
    const saved = cleanSeed(localStorage.getItem(SEED_KEY) ?? '');
    if (saved) return saved;
  } catch {
    /* ignore */
  }
  return freshSeed();
}

/** Share sheet where there is one, otherwise copy the link. */
async function shareSeed(): Promise<void> {
  if (!scene) return;
  const url = new URL(BASE, location.origin);
  url.searchParams.set('seed', scene.seed);
  const link = url.href;
  try {
    if (typeof navigator.share === 'function') {
      await navigator.share({ title: 'Drift', text: `Drift seed ${formatSeed(scene.seed)}`, url: link });
      return;
    }
    await navigator.clipboard.writeText(link);
    controls.toast('Link copied', 1800);
  } catch (e) {
    if ((e as Error).name === 'AbortError') return; // the share sheet was closed
    controls.toast(`Couldn't share or copy. The link is ${link}`, 0, 'error');
  }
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

/** A tap from the screen or the keyboard. The first one wakes the background. */
function tapAt(x: number, y: number, pressMs: number): void {
  if (!awake) {
    awake = true;
    hintEl.hidden = true;
  }
  addTap(clamp(x, 0, 1), clamp(y, 0, 1), pressMs);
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

// ---------------------------------------------------------------- screen wake lock

/** Keeps the screen on while playing. Browsers drop the lock whenever the page is hidden. */
async function keepAwake(on: boolean): Promise<void> {
  if (!on) {
    const held = wakeLock;
    wakeLock = null;
    await held?.release().catch(() => undefined);
    return;
  }
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (wakeLock && !wakeLock.released) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    /* optional: low battery mode or an old browser can refuse */
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && begun && !paused) void keepAwake(true);
});

// ---------------------------------------------------------------- pause, reset, help

async function setPaused(p: boolean): Promise<void> {
  if (!begun || resetting || p === paused) return;
  paused = p;
  controls.setPaused(p);
  pausedEl.hidden = !p;
  hintEl.hidden = p || awake;
  if (p) {
    pausedAt = performance.now();
    pointers.clear();
    cancelHold();
    void keepAwake(false);
    await engine.pause();
  } else {
    await engine.unpause();
    // Time stood still, so push repeats back by as long as we were paused.
    loops.shift(performance.now() - pausedAt);
    motion.poke(performance.now());
    void keepAwake(true);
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
    const wasPaused = paused;
    paused = false;
    controls.setPaused(false);
    pausedEl.hidden = true;
    pointers.clear();
    cancelHold();
    await engine.silenceAll();
    hintEl.hidden = false;
    motion.poke(performance.now());
    if (wasPaused) void keepAwake(true);
    controls.toast('Reset. Tap to start again.', 2500);
  } finally {
    resetting = false;
  }
}

function openHelp(): void {
  controls.closePanels();
  document.getElementById('help-motion')!.textContent =
    `Motion: ${motionOn ? 'on' : 'off'} (${describePermissions(permission)}).`;
  if (!helpEl.open) helpEl.showModal();
}
// A click on the backdrop lands on the dialog element itself.
helpEl.addEventListener('click', (e) => {
  if (e.target === helpEl) helpEl.close();
});
helpEl.querySelectorAll('[data-close-help]').forEach((b) => b.addEventListener('click', () => helpEl.close()));

/** Shake: loops go, the random stream changes. */
function shakeAway(): void {
  if (!scene || paused || resetting) return;
  epoch++;
  resetPlay();
  field.add(0.5, 0.5, 2, scene.layers[0].direction);
  lastShakeAt = performance.now();
}

motion.onShake = shakeAway;

// ---------------------------------------------------------------- keyboard

/**
 * 1 to 9 play notes from low to high, Space pauses, H opens help, Escape closes
 * panels. The help dialog handles its own Escape.
 */
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    controls.closePanels(true);
    return;
  }
  if (!begun || helpEl.open || e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (target.closest('input, textarea, [role="slider"], [role="radiogroup"]')) return;

  if (e.key === ' ') {
    if (target.closest('button, summary')) return; // let Space press the focused button
    e.preventDefault();
    void setPaused(!paused);
  } else if (e.key === 'h' || e.key === 'H' || e.key === '?') {
    openHelp();
  } else if (/^[1-9]$/.test(e.key) && !e.repeat && !paused && !resetting) {
    const k = (Number(e.key) - 1) / 8;
    controls.closePanels();
    motion.poke(performance.now());
    tapAt(0.1 + 0.8 * k, 0.9 - 0.8 * k, 0);
  }
});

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

  if (hold.poll(now)) recentreAt(holdPos.x, holdPos.y);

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
let ringTimer = 0;

/** Shows a ring closing in on the finger, so a hold doesn't come as a surprise. */
function armRing(x: number, y: number): void {
  window.clearTimeout(ringTimer);
  ringTimer = window.setTimeout(() => {
    ringEl.style.left = `${x}px`;
    ringEl.style.top = `${y}px`;
    ringEl.classList.remove('on');
    void ringEl.offsetWidth; // restart the animation
    ringEl.classList.add('on');
  }, HOLD_RING_DELAY_MS);
}

function cancelHold(): void {
  hold.cancel();
  window.clearTimeout(ringTimer);
  ringEl.classList.remove('on');
}

function recentreAt(x: number, y: number): void {
  holdFired = true;
  cancelHold();
  motion.recenter();
  if (scene) field.add(x, y, 1.4, scene.layers[0].direction);
  controls.toast('Recentred', 1200);
}

canvasEl.addEventListener('pointerdown', (e) => {
  if (!begun || resetting) return;
  controls.closePanels();
  if (paused) {
    controls.nudgePause();
    controls.toast('Paused. Press Play to carry on.', 1800);
    return;
  }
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
    armRing(e.clientX, e.clientY);
  } else {
    multi = true;
    cancelHold();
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
  if (!p.moved && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > 12) {
    p.moved = true;
    cancelHold();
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

/**
 * Lifting a finger. Shorter than HOLD_MS is a tap; at HOLD_MS or longer it is a
 * hold. The tick usually fires the hold first, but if the finger lifts between
 * ticks the hold still counts, so there is no length of press that does nothing.
 */
function endPointer(e: PointerEvent, cancelled: boolean): void {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  pointers.delete(e.pointerId);
  cancelHold();
  if (cancelled || p.moved || multi || holdFired) return;
  const pressMs = performance.now() - p.startT;
  const x = p.x / window.innerWidth;
  const y = p.y / window.innerHeight;
  if (pressMs < HOLD_MS) tapAt(x, y, pressMs);
  else recentreAt(x, y);
}
canvasEl.addEventListener('pointerup', (e) => endPointer(e, false));
canvasEl.addEventListener('pointercancel', (e) => endPointer(e, true));

// ---------------------------------------------------------------- your own audio

const isAudioFile = (f: File) =>
  f.type.startsWith('audio/') || /\.(wav|mp3|ogg|m4a|aac|flac|opus|webm|aif|aiff)$/i.test(f.name);

async function refreshClips(): Promise<void> {
  const clips = await listClips();
  controls.setClips(clips.map((c) => ({ id: c.id, name: c.name, bytes: c.blob.size })));
}

/** Puts a new clip into the loudest layer right away, so you hear it without a new scene. */
async function useClipNow(info: SampleInfo): Promise<void> {
  if (!scene || loadingScene) return;
  loadingScene = true;
  try {
    let loudest = 0;
    scene.layers.forEach((_, i) => {
      if ((lastGains[i] ?? 0) > (lastGains[loudest] ?? 0)) loudest = i;
    });
    const next: Scene = {
      ...scene,
      layers: scene.layers.map((l, i) => (i === loudest ? { ...l, sampleId: info.id } : l)),
    };
    couldNotPlay(await engine.setScene(next, pool));
    scene = next;
  } finally {
    loadingScene = false;
  }
}

async function addFiles(files: File[]): Promise<void> {
  if (!begun) {
    controls.toast('Press Begin first, then add your audio.', 3000);
    return;
  }
  const audio = files.filter(isAudioFile);
  const notAudio = files.length - audio.length;
  const tooBig = audio.filter((f) => f.size > MAX_IMPORT_BYTES);
  const ok = audio.filter((f) => f.size <= MAX_IMPORT_BYTES);

  const added: SampleInfo[] = [];
  const unreadable: string[] = [];
  if (ok.length) controls.toast(ok.length > 1 ? `Adding ${ok.length} clips…` : `Adding ${ok[0].name}…`, 60_000);
  for (const f of ok) {
    try {
      added.push(await importFile(f, (bytes) => engine.decode(bytes)));
    } catch {
      unreadable.push(f.name);
    }
  }

  if (added.length) {
    // Ask the browser not to clear stored clips when space runs low. It may say no.
    void navigator.storage?.persist?.().catch(() => false);
    pool = await listPool();
    await useClipNow(added[added.length - 1]);
    await refreshClips();
  }

  const parts: string[] = [];
  if (added.length === 1) parts.push(`Added ${added[0].title}. It's in the mix now.`);
  else if (added.length > 1) parts.push(`Added ${added.length} clips. The last one is in the mix now.`);
  if (unreadable.length) parts.push(`Couldn't read ${unreadable.join(', ')}. Try WAV or MP3.`);
  if (tooBig.length) parts.push(`Over 12 MB, skipped: ${tooBig.map((f) => f.name).join(', ')}.`);
  if (notAudio) parts.push(`${notAudio} file${notAudio > 1 ? 's' : ''} skipped: not audio.`);
  const failed = unreadable.length + tooBig.length + notAudio > 0;
  if (parts.length) controls.toast(parts.join(' '), 5000, failed ? 'error' : 'info');
}

async function removeUserClip(id: string): Promise<void> {
  try {
    await removeClip(id);
  } catch (e) {
    controls.toast(`Couldn't remove it: ${(e as Error).message}`, 0, 'error');
    return;
  }
  engine.forget(id);
  pool = await listPool();
  await refreshClips();
  const inUse = scene?.layers.some((l) => l.sampleId === id);
  controls.toast(inUse ? 'Removed. It keeps playing until you press Get lost.' : 'Removed.', 2500);
}

// ---------------------------------------------------------------- begin

const beginBtn = document.getElementById('begin-btn') as HTMLButtonElement;
const beginNote = document.getElementById('begin-note') as HTMLElement;

beginBtn.addEventListener('click', async () => {
  beginBtn.disabled = true;
  beginNote.textContent = '';
  // Both permission prompts and the audio unlock must start inside this tap,
  // before any await.
  const motionPromise = requestMotionPermissions();
  const enginePromise = engine.start();
  try {
    await enginePromise;
  } catch (e) {
    // The technical detail goes to the console and the debug panel, not the screen.
    console.warn('Drift: audio could not start.', e);
    engine.lastError = (e as Error).message;
    beginNote.textContent =
      "Sound couldn't start in this browser. Try Safari or Chrome. On iPhone, Lockdown Mode blocks it.";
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
  await refreshClips();
  begun = true;
  hintEl.hidden = false;
  motion.poke(performance.now());
  // Fade the Begin screen into the sky that is already drawing behind it.
  beginEl.classList.add('gone');
  window.setTimeout(() => {
    beginEl.hidden = true;
  }, 700);
  controls.show();

  if (!motionOn) {
    controls.toast('Motion is off. Drag with one or two fingers, or tap the Motion button.', 5000);
  }
  void keepAwake(true);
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
      wakeLock: wakeLock && !wakeLock.released ? 'held' : 'off',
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
