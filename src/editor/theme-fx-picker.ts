/**
 * The "Theme effect" control in Settings → Appearance: one-click looks,
 * the effect, its colors, speed, and when it holds still. Like the
 * theme colors picker above it, every change is written at once, so the
 * app itself is the preview.
 */

import type { AppTheme } from './app-theme.js';
import {
  THEME_FX_SPEED,
  THEME_LOOKS,
  effectivePalette,
  isThemeLook,
  type ThemeFx,
  type ThemeFxEffect,
  type ThemeFxPalette,
} from './theme-fx.js';

export interface ThemeFxPickerDeps {
  getFx(): ThemeFx;
  setFx(fx: ThemeFx): void;
  getTheme(): AppTheme;
  setTheme(theme: AppTheme): void;
  /** Whether Reduce motion is in force, which holds every effect still. */
  motionReduced(): boolean;
  /** Whether this device can say it is on battery. */
  batteryKnown: boolean;
  /** Whether this build has Round Mode. */
  roundMode: boolean;
  /** Called when any of the above changes; returns an unsubscribe. */
  subscribe(listener: () => void): () => void;
}

const EFFECTS: readonly (readonly [value: ThemeFxEffect, label: string, hint: string])[] = [
  ['off', 'Off', 'No effect'],
  ['edge', 'Edge', 'A glowing line under the ribbon, with colors flowing along it'],
  ['flow', 'Flow', 'Colors drifting across the title bar, ribbon and status bar'],
  ['aurora', 'Aurora', 'Soft glows drifting behind the bars and in the home screen margins'],
  ['comet', 'Comet', 'A streak of light crossing under the ribbon'],
  ['breathe', 'Breathe', 'The glow under the ribbon slowly swells and fades'],
];

const PALETTES: readonly (readonly [value: ThemeFxPalette, label: string, hint: string])[] = [
  ['rgb', 'RGB', 'The full rainbow'],
  ['theme', 'My colors', 'Your theme colors'],
];

/** A labelled row of buttons, one of them pressed. */
function buttonRow(
  label: string,
  name: string,
  buttons: readonly { value: string; label: string; hint: string; onClick: () => void }[],
): { el: HTMLElement; press(value: string | null): void; button(value: string): HTMLButtonElement } {
  const el = document.createElement('div');
  el.className = `pmd-theme-fx-row pmd-theme-fx-${name}`;
  const text = document.createElement('span');
  text.className = 'pmd-theme-fx-label';
  text.textContent = label;
  const group = document.createElement('div');
  group.className = 'pmd-theme-editor';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const byValue = new Map<string, HTMLButtonElement>();
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pmd-theme-editor-btn';
    btn.textContent = b.label;
    btn.title = b.hint;
    btn.dataset['value'] = b.value;
    btn.addEventListener('click', b.onClick);
    byValue.set(b.value, btn);
    group.appendChild(btn);
  }
  el.append(text, group);
  return {
    el,
    press: (value) => {
      for (const [v, btn] of byValue) btn.setAttribute('aria-pressed', v === value ? 'true' : 'false');
    },
    button: (value) => byValue.get(value)!,
  };
}

function checkbox(label: string, onChange: (on: boolean) => void): { el: HTMLElement; input: HTMLInputElement } {
  const el = document.createElement('label');
  el.className = 'pmd-theme-fx-check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.addEventListener('change', () => onChange(input.checked));
  el.append(input, document.createTextNode(label));
  return { el, input };
}

/** Build the picker. `destroy` drops the subscription. */
export function buildThemeFxPicker(deps: ThemeFxPickerDeps): { el: HTMLElement; destroy: () => void } {
  const el = document.createElement('div');
  el.className = 'pmd-theme-fx';
  const change = (part: Partial<ThemeFx>): void => deps.setFx({ ...deps.getFx(), ...part });

  const looks = buttonRow(
    'Looks',
    'looks',
    THEME_LOOKS.map((look) => ({
      value: look.label,
      label: look.label,
      hint: `${look.hint}. Replaces your theme colors.`,
      onClick: () => {
        deps.setTheme({ ...deps.getTheme(), colors: look.colors.map((c) => ({ ...c })) });
        change({ effect: look.effect, palette: look.palette });
      },
    })),
  );
  const effects = buttonRow(
    'Effect',
    'effects',
    EFFECTS.map(([value, label, hint]) => ({ value, label, hint, onClick: () => change({ effect: value }) })),
  );
  const palettes = buttonRow(
    'Colors',
    'palettes',
    PALETTES.map(([value, label, hint]) => ({ value, label, hint, onClick: () => change({ palette: value }) })),
  );

  const speedRow = document.createElement('label');
  speedRow.className = 'pmd-theme-fx-row pmd-theme-fx-speed';
  const speedText = document.createElement('span');
  speedText.className = 'pmd-theme-fx-label';
  speedText.textContent = 'Speed';
  const speed = document.createElement('input');
  speed.type = 'range';
  speed.min = String(THEME_FX_SPEED.min);
  speed.max = String(THEME_FX_SPEED.max);
  speed.step = '1';
  speed.addEventListener('input', () => change({ speed: Number(speed.value) }));
  speedRow.append(speedText, speed);

  const still = document.createElement('div');
  still.className = 'pmd-theme-fx-still';
  still.textContent = 'Reduce motion is on, so the effect holds still.';

  const holds = document.createElement('div');
  holds.className = 'pmd-theme-fx-row pmd-theme-fx-holds';
  const holdsText = document.createElement('span');
  holdsText.className = 'pmd-theme-fx-label';
  holdsText.textContent = 'Hold still';
  const inRound = checkbox('During Round Mode', (on) => change({ holdInRound: on }));
  const onBattery = checkbox('On battery', (on) => change({ holdOnBattery: on }));
  holds.append(holdsText);
  if (deps.roundMode) holds.append(inRound.el);
  if (deps.batteryKnown) holds.append(onBattery.el);
  holds.hidden = !deps.roundMode && !deps.batteryKnown;

  el.append(looks.el, effects.el, palettes.el, speedRow, still, holds);

  function render(): void {
    const fx = deps.getFx();
    const theme = deps.getTheme();
    const off = fx.effect === 'off';
    looks.press(THEME_LOOKS.find((look) => isThemeLook(look, theme, fx))?.label ?? null);
    effects.press(fx.effect);
    palettes.press(effectivePalette(theme, fx));
    const mine = palettes.button('theme');
    mine.disabled = theme.colors.length === 0;
    mine.title = mine.disabled ? 'Pick theme colors first, above' : PALETTES[1]![2];
    speed.value = String(fx.speed);
    speed.disabled = off;
    inRound.input.checked = fx.holdInRound;
    onBattery.input.checked = fx.holdOnBattery;
    inRound.input.disabled = off;
    onBattery.input.disabled = off;
    still.hidden = off || !deps.motionReduced();
  }

  render();
  return { el, destroy: deps.subscribe(render) };
}
