import { VOICES, type VoiceId } from '../audio/voices';
import { formatSeed, normalizeSeed } from '../chance/rng';
import type { SoundSettings } from '../chance/scene';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Longest seed accepted from the seed box or the URL. */
export const MAX_SEED_LENGTH = 24;

export type ToastKind = 'info' | 'error';

interface Toast {
  message: string;
  ms: number;
  kind: ToastKind;
}

/** Errors stay this long unless tapped away. */
const ERROR_TOAST_MS = 10_000;

export interface ClipRow {
  id: string;
  name: string;
  bytes: number;
}

export interface ControlHandlers {
  onSettings(s: SoundSettings, changed: keyof SoundSettings): void;
  onGetLost(): void;
  onSeed(seed: string): void;
  onShare(): void;
  onFiles(files: File[]): void;
  onRemoveClip(id: string): void;
  onReset(): void;
  onActivity(): void;
  onPause(): void;
  onMotion(): void;
  onVoice(id: VoiceId): void;
  onHelp(): void;
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/**
 * A round dial. Drag up or down, scroll, or use the arrow keys. The ring shows
 * the value and the picture inside changes with it.
 */
class Dial {
  value = 0.5;
  private fill: SVGCircleElement;
  private startY = 0;
  private startValue = 0;
  private dragging = false;

  constructor(
    private el: HTMLElement,
    private label: string,
    private onChange: (v: number) => void,
    private paintGlyph: (v: number) => void,
  ) {
    this.fill = el.querySelector('.fill') as SVGCircleElement;

    el.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.startY = e.clientY;
      this.startValue = this.value;
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.set(this.startValue + (this.startY - e.clientY) / 150, true);
    });
    const end = () => {
      this.dragging = false;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.set(this.value + Math.max(-0.08, Math.min(0.08, -e.deltaY / 800)), true);
      },
      { passive: false },
    );
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.1 : 0.03;
      let v: number;
      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowRight':
          v = this.value + step;
          break;
        case 'ArrowDown':
        case 'ArrowLeft':
          v = this.value - step;
          break;
        case 'PageUp':
          v = this.value + 0.1;
          break;
        case 'PageDown':
          v = this.value - 0.1;
          break;
        case 'Home':
          v = 0;
          break;
        case 'End':
          v = 1;
          break;
        default:
          return;
      }
      e.preventDefault();
      this.set(v, true);
    });
  }

  set(v: number, notify = false): void {
    this.value = clamp01(v);
    const pct = Math.round(this.value * 100);
    this.fill.style.strokeDasharray = `${this.value * 100} 100`;
    this.el.setAttribute('aria-valuenow', String(pct));
    this.el.setAttribute('aria-valuetext', `${this.label} ${pct} percent`);
    this.paintGlyph(this.value);
    if (notify) this.onChange(this.value);
  }

  get name(): string {
    return this.label;
  }

  /** The dial's own colour, from its --c custom property. */
  get color(): string {
    return getComputedStyle(this.el).getPropertyValue('--c').trim();
  }
}

export class Controls {
  private dials: Record<keyof SoundSettings, Dial>;
  private seedInput = $<HTMLInputElement>('seed');
  private toastEl = $('toast');
  private tipEl = $('tip');
  private sheet = $('sheet');
  private voicesPanel = $('voices');
  private moreBtn = $('more');
  private soundBtn = $('sound');
  private pauseBtn = $('pause');
  private motionBtn = $('motion');
  private clipsBox = $('clips-box');
  private clipsList = $('clips');
  private clipsLabel = $('clips-label');
  private dropEl = $('drop');
  private toastTimer = 0;
  private tipTimer = 0;
  private pulseTimer = 0;
  private toastNow: Toast | null = null;
  private toastQueue: Toast[] = [];
  /** The seed currently playing. The seed box goes back to it if you leave without pressing Enter. */
  private seed = '';

  constructor(private h: ControlHandlers) {
    const changed = (name: keyof SoundSettings) => (v: number) => {
      const dial = this.dials[name];
      this.tip(`${dial.name} ${Math.round(v * 100)}`, dial.color);
      h.onActivity();
      h.onSettings(this.settings(), name);
    };

    const dots = Array.from($('dial-density').querySelectorAll('.glyph circle')) as SVGCircleElement[];
    const wave = $('dial-drift').querySelector('.wave') as SVGPathElement;
    const h2 = $('dial-haze').querySelector('.h2') as SVGCircleElement;
    const h3 = $('dial-haze').querySelector('.h3') as SVGCircleElement;

    this.dials = {
      density: new Dial($('dial-density'), 'Density', changed('density'), (v) => {
        const shown = Math.round(1 + v * (dots.length - 1));
        dots.forEach((c, i) => (c.style.opacity = i < shown ? '1' : '0.18'));
      }),
      drift: new Dial($('dial-drift'), 'Drift', changed('drift'), (v) => {
        // The wave is flat at 0 and wide at 1.
        const s = 0.12 + 0.88 * v;
        wave.setAttribute('transform', `translate(0 ${12 - 12 * s}) scale(1 ${s})`);
      }),
      haze: new Dial($('dial-haze'), 'Haze', changed('haze'), (v) => {
        h2.setAttribute('r', String(4 + v * 3));
        h3.setAttribute('r', String(6 + v * 5));
        h2.style.opacity = String(0.9 - 0.3 * v);
        h3.style.opacity = String(0.3 + 0.5 * (1 - v));
      }),
    };

    // ---- dock buttons

    $('lost').addEventListener('click', () => {
      this.closePanels();
      h.onActivity();
      h.onGetLost();
    });
    this.pauseBtn.addEventListener('click', () => h.onPause());
    this.motionBtn.addEventListener('click', () => h.onMotion());
    this.moreBtn.addEventListener('click', () => this.togglePanel(this.sheet, this.moreBtn));
    this.soundBtn.addEventListener('click', () => this.togglePanel(this.voicesPanel, this.soundBtn));

    // ---- More sheet

    $('reset').addEventListener('click', () => {
      this.closePanels();
      h.onActivity();
      h.onReset();
    });
    $('help-btn').addEventListener('click', () => {
      this.closePanels();
      h.onHelp();
    });
    $('share').addEventListener('click', () => {
      h.onActivity();
      h.onShare();
    });

    const file = $<HTMLInputElement>('file');
    $('add').addEventListener('click', () => {
      this.closePanels();
      file.click();
    });
    file.addEventListener('change', () => {
      if (file.files?.length) h.onFiles(Array.from(file.files));
      file.value = '';
    });

    // ---- Main sound picker: a radio group, so arrow keys move and select.

    this.voiceButtons().forEach((b) => {
      b.addEventListener('click', () => {
        h.onActivity();
        h.onVoice(b.dataset.voice as VoiceId);
        this.closePanels(true);
      });
    });
    this.voicesPanel.addEventListener('keydown', (e) => {
      const buttons = this.voiceButtons();
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      let j: number;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % buttons.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + buttons.length) % buttons.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = buttons.length - 1;
      else return;
      e.preventDefault();
      buttons[j].focus();
      h.onActivity();
      h.onVoice(buttons[j].dataset.voice as VoiceId);
    });

    // ---- Drag and drop, with an overlay while files hover over the window.

    let dragDepth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      dragDepth++;
      this.dropEl.hidden = false;
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) this.dropEl.hidden = true;
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.dropEl.hidden = true;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) h.onFiles(files);
    });

    // ---- Seed box. Only Enter loads a seed; leaving the box puts the current one back.

    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const s = normalizeSeed(this.seedInput.value).slice(0, MAX_SEED_LENGTH);
        if (s && s !== this.seed) {
          this.seed = s;
          h.onSeed(s);
        }
        this.seedInput.blur();
        this.closePanels();
      } else if (e.key === 'Escape') {
        this.seedInput.blur();
      }
    });
    this.seedInput.addEventListener('blur', () => {
      this.seedInput.value = formatSeed(this.seed);
    });
    this.seedInput.addEventListener('focus', () => this.seedInput.select());

    // ---- Toasts: errors can be tapped away.

    this.toastEl.addEventListener('click', () => {
      if (this.toastNow?.kind === 'error') this.hideToast();
    });

    for (const d of Object.values(this.dials)) d.set(d.value);
  }

  // ---- panels

  private voiceButtons(): HTMLButtonElement[] {
    return Array.from(this.voicesPanel.querySelectorAll<HTMLButtonElement>('.voice'));
  }

  private togglePanel(p: HTMLElement, button: HTMLElement): void {
    const open = p.hidden;
    this.closePanels();
    p.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open && p === this.voicesPanel) {
      (this.voiceButtons().find((b) => b.classList.contains('sel')) ?? this.voiceButtons()[0])?.focus();
    }
    this.h.onActivity();
  }

  /** Closes both panels. With `restoreFocus`, focus goes back to the button that opened the panel. */
  closePanels(restoreFocus = false): void {
    const opener = !this.sheet.hidden ? this.moreBtn : !this.voicesPanel.hidden ? this.soundBtn : null;
    this.sheet.hidden = true;
    this.voicesPanel.hidden = true;
    this.moreBtn.setAttribute('aria-expanded', 'false');
    this.soundBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus && opener) opener.focus();
  }

  // ---- state in

  settings(): SoundSettings {
    return {
      density: this.dials.density.value,
      drift: this.dials.drift.value,
      haze: this.dials.haze.value,
    };
  }

  setSettings(s: SoundSettings): void {
    this.dials.density.set(s.density);
    this.dials.drift.set(s.drift);
    this.dials.haze.set(s.haze);
  }

  setSeed(seed: string): void {
    this.seed = seed;
    if (document.activeElement !== this.seedInput) this.seedInput.value = formatSeed(seed);
  }

  setPaused(p: boolean): void {
    this.pauseBtn.classList.toggle('is-paused', p);
    this.pauseBtn.classList.toggle('on', p);
    this.pauseBtn.setAttribute('aria-label', p ? 'Play' : 'Pause');
  }

  /** A short pulse on the Play button, when someone taps the screen while paused. */
  nudgePause(): void {
    this.pauseBtn.classList.remove('pulse');
    void this.pauseBtn.offsetWidth; // restart the animation
    this.pauseBtn.classList.add('pulse');
    window.clearTimeout(this.pulseTimer);
    this.pulseTimer = window.setTimeout(() => this.pauseBtn.classList.remove('pulse'), 1300);
  }

  setMotion(on: boolean): void {
    this.motionBtn.classList.toggle('on', on);
    this.motionBtn.classList.toggle('off', !on);
    this.motionBtn.setAttribute('aria-pressed', String(on));
  }

  setVoice(id: VoiceId): void {
    this.voiceButtons().forEach((b) => {
      const sel = b.dataset.voice === id;
      b.classList.toggle('sel', sel);
      b.setAttribute('aria-checked', String(sel));
      b.tabIndex = sel ? 0 : -1;
    });
  }

  voiceTitle(id: VoiceId): string {
    return VOICES.find((v) => v.id === id)?.title ?? id;
  }

  /** The list of imported clips in the More sheet. Names go in as text, never as HTML. */
  setClips(clips: ClipRow[]): void {
    this.clipsList.replaceChildren();
    this.clipsBox.hidden = clips.length === 0;
    const total = clips.reduce((sum, c) => sum + c.bytes, 0);
    this.clipsLabel.textContent = `Your audio · ${clips.length} clip${clips.length === 1 ? '' : 's'}, ${formatBytes(total)}`;
    for (const c of clips) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = c.name;
      name.title = c.name;
      const size = document.createElement('span');
      size.className = 'size';
      size.textContent = formatBytes(c.bytes);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${c.name}`);
      remove.addEventListener('click', () => this.h.onRemoveClip(c.id));
      li.append(name, size, remove);
      this.clipsList.append(li);
    }
  }

  show(): void {
    $('ui').hidden = false;
  }

  // ---- feedback

  /** Short label near the dials while one is being moved, in the dial's colour. */
  tip(text: string, color = ''): void {
    this.tipEl.textContent = text;
    this.tipEl.style.color = color;
    this.tipEl.classList.add('on');
    window.clearTimeout(this.tipTimer);
    this.tipTimer = window.setTimeout(() => this.tipEl.classList.remove('on'), 900);
  }

  /**
   * Shows a message at the top. A new info message replaces the one showing.
   * Errors stay for 10 s or until tapped, and anything that arrives meanwhile
   * waits its turn instead of covering them.
   */
  toast(message: string, ms = 3500, kind: ToastKind = 'info'): void {
    const t: Toast = { message, ms, kind };
    if (this.toastNow?.kind === 'error') {
      const dup = this.toastNow.message === message || this.toastQueue.some((q) => q.message === message);
      if (!dup) this.toastQueue.push(t);
      if (this.toastQueue.length > 3) this.toastQueue.shift();
      return;
    }
    this.showToast(t);
  }

  private showToast(t: Toast): void {
    this.toastNow = t;
    this.toastEl.textContent = t.message;
    this.toastEl.classList.toggle('err', t.kind === 'error');
    this.toastEl.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.hideToast(), t.kind === 'error' ? ERROR_TOAST_MS : t.ms);
  }

  private hideToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toastNow = null;
    this.toastEl.classList.remove('on');
    const next = this.toastQueue.shift();
    if (next) {
      this.toastTimer = window.setTimeout(() => this.showToast(next), 350);
    }
  }
}
