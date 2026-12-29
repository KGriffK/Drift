import { formatSeed, normalizeSeed } from '../chance/rng';
import type { SoundSettings } from '../chance/scene';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

export interface ControlHandlers {
  onSettings(s: SoundSettings, changed: keyof SoundSettings): void;
  onGetLost(): void;
  onSeed(seed: string): void;
  onFiles(files: File[]): void;
  onClear(): void;
  onActivity(): void;
}

export class Controls {
  private sliders = {
    density: $<HTMLInputElement>('density'),
    drift: $<HTMLInputElement>('drift'),
    haze: $<HTMLInputElement>('haze'),
  };
  private seedInput = $<HTMLInputElement>('seed');
  private toastEl = $('toast');
  private toastTimer = 0;

  constructor(private h: ControlHandlers) {
    for (const [name, s] of Object.entries(this.sliders) as Array<[keyof SoundSettings, HTMLInputElement]>) {
      s.addEventListener('input', () => {
        this.showValues();
        h.onActivity();
        h.onSettings(this.settings(), name);
      });
    }

    $('lost').addEventListener('click', () => {
      h.onActivity();
      h.onGetLost();
    });
    $('clear').addEventListener('click', () => {
      h.onActivity();
      h.onClear();
    });

    const file = $<HTMLInputElement>('file');
    $('add').addEventListener('click', () => file.click());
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
      }
    });
    this.seedInput.addEventListener('focus', () => this.seedInput.select());
    this.showValues();
  }

  settings(): SoundSettings {
    return {
      density: Number(this.sliders.density.value),
      drift: Number(this.sliders.drift.value),
      haze: Number(this.sliders.haze.value),
    };
  }

  setSettings(s: SoundSettings): void {
    this.sliders.density.value = String(s.density);
    this.sliders.drift.value = String(s.drift);
    this.sliders.haze.value = String(s.haze);
    this.showValues();
  }

  private showValues(): void {
    for (const [name, s] of Object.entries(this.sliders)) {
      const el = document.getElementById(`${name}-val`);
      if (el) el.textContent = String(Math.round(Number(s.value) * 100));
      s.style.setProperty('--v', `${Number(s.value) * 100}%`);
    }
  }

  setSeed(seed: string): void {
    this.seedInput.value = formatSeed(seed);
  }

  show(): void {
    $('ui').hidden = false;
  }

  toast(message: string, ms = 3500): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }
}
