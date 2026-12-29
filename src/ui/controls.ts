import { VOICES, type VoiceId } from '../audio/voices';
import { formatSeed, normalizeSeed } from '../chance/rng';
import type { SoundSettings } from '../chance/scene';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface ControlHandlers {
  onSettings(s: SoundSettings, changed: keyof SoundSettings): void;
  onGetLost(): void;
  onSeed(seed: string): void;
  onFiles(files: File[]): void;
  onClear(): void;
  onActivity(): void;
  onPause(): void;
  onMotion(): void;
  onVoice(id: VoiceId): void;
  onHelp(): void;
}

/**
 * A round dial. Drag up or down to change it. The ring shows the value and the
 * picture inside changes with it, so its shape says what it does.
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
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.1 : 0.03;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') this.set(this.value + step, true);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') this.set(this.value - step, true);
      else return;
      e.preventDefault();
    });
  }

  set(v: number, notify = false): void {
    this.value = clamp01(v);
    this.fill.style.strokeDasharray = `${this.value * 100} 100`;
    this.el.setAttribute('aria-valuenow', String(Math.round(this.value * 100)));
    this.paintGlyph(this.value);
    if (notify) this.onChange(this.value);
  }

  get name(): string {
    return this.label;
  }
}

export class Controls {
  private dials: Record<keyof SoundSettings, Dial>;
  private seedInput = $<HTMLInputElement>('seed');
  private toastEl = $('toast');
  private tipEl = $('tip');
  private sheet = $('sheet');
  private voicesPanel = $('voices');
  private toastTimer = 0;
  private tipTimer = 0;

  constructor(private h: ControlHandlers) {
    const changed = (name: keyof SoundSettings) => (v: number) => {
      this.tip(`${this.dials[name].name} ${Math.round(v * 100)}`);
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

    $('lost').addEventListener('click', () => {
      this.closePanels();
      h.onActivity();
      h.onGetLost();
    });
    $('pause').addEventListener('click', () => h.onPause());
    $('motion').addEventListener('click', () => h.onMotion());
    $('clear').addEventListener('click', () => {
      this.closePanels();
      h.onActivity();
      h.onClear();
    });
    $('help-btn').addEventListener('click', () => {
      this.closePanels();
      h.onHelp();
    });

    $('more').addEventListener('click', () => this.togglePanel(this.sheet));
    $('sound').addEventListener('click', () => this.togglePanel(this.voicesPanel));
    this.voicesPanel.querySelectorAll<HTMLButtonElement>('.voice').forEach((b) => {
      b.addEventListener('click', () => {
        h.onActivity();
        h.onVoice(b.dataset.voice as VoiceId);
        this.closePanels();
      });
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

    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) h.onFiles(files);
    });

    const commitSeed = () => {
      const s = normalizeSeed(this.seedInput.value);
      if (s) h.onSeed(s);
    };
    this.seedInput.addEventListener('change', commitSeed);
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        commitSeed();
        this.seedInput.blur();
        this.closePanels();
      }
    });
    this.seedInput.addEventListener('focus', () => this.seedInput.select());

    for (const d of Object.values(this.dials)) d.set(d.value);
  }

  // ---- panels

  private togglePanel(p: HTMLElement): void {
    const open = p.hidden;
    this.closePanels();
    p.hidden = !open;
    this.h.onActivity();
  }

  closePanels(): void {
    this.sheet.hidden = true;
    this.voicesPanel.hidden = true;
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
    this.seedInput.value = formatSeed(seed);
  }

  setPaused(p: boolean): void {
    const b = $('pause');
    b.classList.toggle('is-paused', p);
    b.classList.toggle('on', p);
    b.setAttribute('aria-label', p ? 'Play' : 'Pause');
  }

  setMotion(on: boolean): void {
    const b = $('motion');
    b.classList.toggle('on', on);
    b.classList.toggle('off', !on);
    b.setAttribute('aria-pressed', String(on));
  }

  setVoice(id: VoiceId): void {
    this.voicesPanel.querySelectorAll<HTMLButtonElement>('.voice').forEach((b) => {
      const sel = b.dataset.voice === id;
      b.classList.toggle('sel', sel);
      b.setAttribute('aria-checked', String(sel));
    });
  }

  voiceTitle(id: VoiceId): string {
    return VOICES.find((v) => v.id === id)?.title ?? id;
  }

  show(): void {
    $('ui').hidden = false;
  }

  // ---- feedback

  /** Short label near the dials while one is being moved. */
  tip(text: string): void {
    this.tipEl.textContent = text;
    this.tipEl.classList.add('on');
    window.clearTimeout(this.tipTimer);
    this.tipTimer = window.setTimeout(() => this.tipEl.classList.remove('on'), 900);
  }

  toast(message: string, ms = 3500): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }
}
