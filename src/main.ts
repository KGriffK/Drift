import './style.css';
import { Engine } from './audio/engine';
import { GrainScheduler } from './audio/layers';
import { LoopEngine, type NoteEvent } from './audio/loops';
import { xToPan } from './audio/pitch';
import { importFile, listPool, type SampleInfo } from './audio/samples';
import { createRng, freshSeed, normalizeSeed, type Rng } from './chance/rng';
import { deriveScene, type Scene, type SoundSettings } from './chance/scene';
import { MotionController } from './motion/controller';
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

const controls = new Controls({
  onSettings: (s) => {
    settings = s;
    motion.poke(performance.now());
  },
  onGetLost: () => void loadScene(freshSeed()),
  onSeed: (s) => void loadScene(s),
  onFiles: (files) => void addFiles(files),
  onClear: () => shakeAway(),
  onActivity: () => motion.poke(performance.now()),
});

// ---------------------------------------------------------------- scenes

function resetPlay(): void {
  if (!scene) return;
  playRng = createRng(`play:${scene.seed}:${epoch}`);
  scheduler = new GrainScheduler(playRng, scene.layers);
  loops.clear();
  nextSelfPlay = 0;
}

async function loadScene(seedInput: string): Promise<void> {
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
    field.add(0.5, 0.5, 1.6);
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

function playNote(n: NoteEvent): void {
  engine.fire(n.layer, {
    pan: xToPan(n.x),
    semitone: n.semitone,
    gain: n.gain,
    durSec: n.durSec,
    offsetFrac: n.offsetFrac,
  });
  field.add(n.x, n.y, n.gain + 0.2);
}

function addTap(x: number, y: number): void {
  if (!scene) return;
  const layer = playRng.int(scene.layers.length);
  const durSec = (scene.layers[layer].grainMs / 1000) * 2;
  playNote(loops.add(x, y, layer, durSec, performance.now(), playRng));
}

/** Shake or the clear button: loops go, the random stream changes. */
function shakeAway(): void {
  if (!scene) return;
  epoch++;
  resetPlay();
  field.add(0.5, 0.5, 2);
  lastShakeAt = performance.now();
}

motion.onShake = shakeAway;

function tick(): void {
  if (!begun || !scene || !scheduler) return;
  const now = performance.now();
  const thin = motion.still.thin(now);
  const f = motion.frame();

  scene.layers.forEach((spec, i) => {
    const m = layerMix(spec.direction, f.heading, f.tilt, layerPosition(i, scene!.layers.length), f.amount);
    engine.setLayerMix(i, { gain: m.gain * spec.level * (1 - 0.6 * thin), pan: m.pan });
  });
  engine.setHaze(clamp(settings.haze + f.hazeOffset, 0, 1));

  for (const e of scheduler.update(now, { density: settings.density, drift: settings.drift, thin })) {
    engine.fire(e.layer, e);
  }
  for (const n of loops.update(now, playRng, settings.drift)) playNote(n);

  if (motion.still.isSelfPlaying(now) && now >= nextSelfPlay) {
    addTap(playRng.range(0.1, 0.9), playRng.range(0.1, 0.9));
    nextSelfPlay = now + playRng.range(5000, 12000);
  }

  if (hold.poll(now)) {
    motion.recenter();
    field.add(holdPos.x, holdPos.y, 1.4);
    holdFired = true;
    controls.toast('Recentred', 1200);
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
  if (!begun) return;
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
  const quick = performance.now() - p.startT < 600;
  if (!cancelled && !p.moved && !multi && !holdFired && quick) {
    addTap(clamp(p.x / window.innerWidth, 0, 1), clamp(p.y / window.innerHeight, 0, 1));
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

function startSensors(): void {
  if (!permission) return;
  if (!usable(permission.orientation) && !usable(permission.motion)) return;
  source = new MotionSource({
    onOrientation: (a, b, g, t) => motion.feedOrientation(a, b, g, t),
    onMotion: (mag, t) => motion.feedMotion(mag, t),
  });
  source.start();
  window.setTimeout(() => {
    if (source && !source.hasData()) controls.toast('No motion data arrived. Touch controls still work.', 5000);
  }, 2500);
}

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

  await loadScene(initialSeed());
  begun = true;
  motion.poke(performance.now());
  document.getElementById('begin')!.hidden = true;
  controls.show();

  if (!permission || (!usable(permission.orientation) && !usable(permission.motion))) {
    controls.toast('Motion is off. Drag with one or two fingers instead.', 5000);
  }
  try {
    await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<unknown> } }).wakeLock?.request('screen');
  } catch {
    /* optional */
  }
});

// ---------------------------------------------------------------- loops

window.setInterval(tick, 50);

function frame(now: number): void {
  field.draw(now);
  frames++;
  requestAnimationFrame(frame);
}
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
  startDebugPanel(document.getElementById('debug') as HTMLElement, () => {
    const now = performance.now();
    const f = motion.frame();
    return {
      seed: scene?.seed ?? '-',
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
      frame: { heading: round(f.heading), tilt: round(f.tilt), hazeOffset: round(f.hazeOffset), amount: round(f.amount) },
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
