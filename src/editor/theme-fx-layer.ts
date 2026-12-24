/**
 * Puts the theme effect (theme-fx.ts) on screen.
 *
 * Each bar that shows the effect gets one host element, clipped to the
 * bar and lying between its background and its controls. The host holds
 * the moving layers. What moves is only `transform` and `opacity`, in
 * CSS (style.css, "Theme effects"), so once a layer is painted the
 * graphics chip does the work and the thread that handles typing is
 * never woken.
 *
 * Rules that keep it that way:
 *   - Colors, speed and the paused state are set on the hosts, never on
 *     the root: a custom property written on the root restyles the whole
 *     document. The root gets two attributes, and only when the setting
 *     or the theme changes.
 *   - Off mounts nothing.
 *   - The desktop app turns off background throttling, so a window that
 *     is behind another would keep animating. Losing focus pauses it.
 */

import type { AppTheme, AppThemeMode } from './app-theme.js';
import { roundModeActive, subscribeRoundMode } from './round-mode/round-mode.js';
import {
  effectivePalette,
  haloGradient,
  loopGradient,
  spread,
  themeFxColors,
  themeFxSeconds,
  type ThemeFx,
  type ThemeFxColors,
  type ThemeFxEffect,
} from './theme-fx.js';

/** Where each effect is drawn. The title strip has no host of its own:
 *  it turns see-through for the effects that fill the bars, and shows
 *  the top of the ribbon, which lies under it. */
const PLACES: Readonly<Record<Exclude<ThemeFxEffect, 'off'>, readonly string[]>> = {
  edge: ['#ribbon'],
  comet: ['#ribbon'],
  breathe: ['#ribbon'],
  flow: ['#ribbon', '#status-bar'],
  aurora: ['#ribbon', '#status-bar', '.pmd-home-screen'],
};

interface BatteryLike extends EventTarget {
  charging: boolean;
}
type BatteryNavigator = Navigator & { getBattery?: () => Promise<BatteryLike> };

/** Whether this browser can say if the computer is on battery. */
export function batteryKnown(): boolean {
  return typeof (navigator as BatteryNavigator).getBattery === 'function';
}

let hosts: HTMLElement[] = [];
let current: ThemeFx | null = null;
let appliedKey = '';
let battery: BatteryLike | null = null;
let batteryAsked = false;
let listening = false;

function layer(className: string, background?: string): HTMLElement {
  const el = document.createElement('i');
  el.className = className;
  if (background) el.style.backgroundImage = background;
  return el;
}

function layersFor(effect: ThemeFxEffect, colors: ThemeFxColors, home: boolean): HTMLElement[] {
  switch (effect) {
    case 'edge':
    case 'breathe':
      return [
        layer('pmd-fx-halo', haloGradient(colors.glow)),
        layer('pmd-fx-line', loopGradient(colors.glow)),
      ];
    case 'comet': {
      // Nested, so the streak's own box stays small while the box that
      // carries it across is as wide as the bar.
      const track = layer('pmd-fx-comet');
      const [tail, ...rest] = [...colors.glow].reverse();
      track.appendChild(layer('pmd-fx-comet-head', `linear-gradient(90deg, ${tail}00, ${[tail, ...rest].join(', ')})`));
      return [layer('pmd-fx-rest', loopGradient(colors.glow)), track];
    }
    case 'flow':
      return [layer('pmd-fx-wash', loopGradient(colors.surface))];
    case 'aurora': {
      const glows = spread(colors.surface, home ? 2 : 3).map((color, i) =>
        layer(`pmd-fx-aurora pmd-fx-aurora-${i + 1}`, `radial-gradient(closest-side, ${color}, ${color}00)`),
      );
      // The home screen's text sits in a column down the middle: a still
      // band of the plain background covers the glows behind it.
      return home ? [...glows, layer('pmd-fx-home-cover')] : glows;
    }
    default:
      return [];
  }
}

function unmount(): void {
  for (const host of hosts) host.remove();
  hosts = [];
}

/** Whether the effect has a reason to hold still right now. Reduce
 *  motion is not one of them: style.css handles it for every animation
 *  in the app. */
function shouldHold(fx: ThemeFx): boolean {
  return (
    !document.hasFocus() ||
    document.visibilityState === 'hidden' ||
    (fx.holdInRound && roundModeActive()) ||
    (fx.holdOnBattery && battery !== null && !battery.charging)
  );
}

function refreshHold(): void {
  if (!current || hosts.length === 0) return;
  const hold = shouldHold(current);
  for (const host of hosts) host.toggleAttribute('data-hold', hold);
}

function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('focus', refreshHold);
  window.addEventListener('blur', refreshHold);
  document.addEventListener('visibilitychange', refreshHold);
  subscribeRoundMode(refreshHold);
}

function askBattery(): void {
  if (batteryAsked || !batteryKnown()) return;
  batteryAsked = true;
  void (navigator as BatteryNavigator).getBattery!().then(
    (b) => {
      battery = b;
      b.addEventListener('chargingchange', refreshHold);
      refreshHold();
    },
    () => {},
  );
}

/** Set the speed. A new duration alone would throw every layer to a
 *  different place, since the time already run counts against it; keep
 *  each at the same share of its period instead. */
function setSpeed(seconds: number): void {
  for (const host of hosts) {
    const before = Number.parseFloat(host.style.getPropertyValue('--fx-dur'));
    host.style.setProperty('--fx-dur', `${seconds}s`);
    if (!before || before === seconds) continue;
    for (const animation of host.getAnimations?.({ subtree: true }) ?? []) {
      if (typeof animation.currentTime === 'number') animation.currentTime *= seconds / before;
    }
  }
}

/** Bring the screen in line with the setting. Cheap when nothing it
 *  depends on has changed, so every settings change may call it. */
export function applyThemeFx(theme: AppTheme, fx: ThemeFx, mode: AppThemeMode): void {
  const root = document.documentElement;
  current = fx;
  const effect = fx.effect;
  if (effect === 'off') {
    if (appliedKey !== '') {
      unmount();
      appliedKey = '';
      root.removeAttribute('data-theme-fx');
      root.removeAttribute('data-theme-fx-base');
    }
    return;
  }
  const parents = PLACES[effect].flatMap((place) => {
    const el = document.querySelector<HTMLElement>(place);
    return el ? [{ el, home: place === '.pmd-home-screen' }] : [];
  });
  // How many places there are is part of it: the home screen may be
  // built after the first call.
  const key = JSON.stringify([
    effect,
    effectivePalette(theme, fx),
    mode,
    theme.colors,
    theme.intensity,
    parents.length,
  ]);
  if (key !== appliedKey) {
    unmount();
    appliedKey = key;
    root.setAttribute('data-theme-fx', effect);
    // The rainbow over the built-in palette comes with bars of its own
    // (near-black in dark mode).
    root.toggleAttribute('data-theme-fx-base', theme.colors.length === 0);
    const colors = themeFxColors(theme, fx, mode);
    for (const { el, home } of parents) {
      const host = document.createElement('div');
      host.className = 'pmd-fx';
      host.setAttribute('aria-hidden', 'true');
      host.append(...layersFor(effect, colors, home));
      el.prepend(host);
      hosts.push(host);
    }
  }
  setSpeed(themeFxSeconds(fx.speed));
  listen();
  if (fx.holdOnBattery) askBattery();
  refreshHold();
}
