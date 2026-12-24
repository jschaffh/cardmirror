// @vitest-environment jsdom
/** What the theme effect puts on the page, and when it holds still. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_THEME, type AppTheme } from '../../src/editor/app-theme.js';
import { DEFAULT_THEME_FX, THEME_FX_EFFECTS, type ThemeFx } from '../../src/editor/theme-fx.js';

const round = vi.hoisted(() => ({ on: false, listeners: new Set<() => void>() }));
vi.mock('../../src/editor/round-mode/round-mode.js', () => ({
  roundModeActive: () => round.on,
  subscribeRoundMode: (fn: () => void) => {
    round.listeners.add(fn);
    return () => round.listeners.delete(fn);
  },
}));

const plain: AppTheme = { ...DEFAULT_APP_THEME, colors: [] };
const fx = (part: Partial<ThemeFx>): ThemeFx => ({ ...DEFAULT_THEME_FX, ...part });
const root = document.documentElement;
const hosts = () => [...document.querySelectorAll<HTMLElement>('.pmd-fx')];
const held = () => hosts().map((h) => h.hasAttribute('data-hold'));

let focused = true;
let battery: EventTarget & { charging: boolean };
let layer: typeof import('../../src/editor/theme-fx-layer.js');

beforeEach(async () => {
  document.body.innerHTML =
    '<header id="ribbon"><button>B</button></header><div id="status-bar"></div><div id="title-bar"></div>';
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  focused = true;
  round.on = false;
  round.listeners.clear();
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  battery = Object.assign(new EventTarget(), { charging: true });
  Object.defineProperty(navigator, 'getBattery', { configurable: true, value: () => Promise.resolve(battery) });
  vi.resetModules();
  layer = await import('../../src/editor/theme-fx-layer.js');
});

describe('mounting', () => {
  it('off adds nothing to the page', () => {
    const before = document.documentElement.outerHTML;
    const listen = vi.spyOn(window, 'addEventListener');
    layer.applyThemeFx(plain, fx({ effect: 'off' }), 'dark');
    expect(document.documentElement.outerHTML).toBe(before);
    expect(listen).not.toHaveBeenCalled();
    listen.mockRestore();
  });

  it('draws each effect where it belongs, hidden from screen readers', () => {
    const where = (effect: ThemeFx['effect']) => {
      layer.applyThemeFx(plain, fx({ effect }), 'dark');
      for (const h of hosts()) expect(h.getAttribute('aria-hidden')).toBe('true');
      expect(root.getAttribute('data-theme-fx')).toBe(effect);
      return hosts().map((h) => h.parentElement!.id);
    };
    expect(where('edge')).toEqual(['ribbon']);
    expect(where('comet')).toEqual(['ribbon']);
    expect(where('breathe')).toEqual(['ribbon']);
    expect(where('flow')).toEqual(['ribbon', 'status-bar']);
    expect(where('aurora')).toEqual(['ribbon', 'status-bar']);
  });

  it('leaves nothing behind when switched, or turned off', () => {
    for (const effect of [...THEME_FX_EFFECTS, 'edge', 'off'] as const) {
      layer.applyThemeFx(plain, fx({ effect }), 'light');
    }
    expect(hosts()).toEqual([]);
    expect(root.hasAttribute('data-theme-fx')).toBe(false);
    expect(root.hasAttribute('data-theme-fx-base')).toBe(false);
    expect(document.getElementById('ribbon')!.innerHTML).toBe('<button>B</button>');
  });

  it('keeps the same layers when nothing it shows has changed', () => {
    layer.applyThemeFx(plain, fx({ effect: 'edge' }), 'dark');
    const [first] = hosts();
    layer.applyThemeFx({ ...plain }, fx({ effect: 'edge', holdInRound: true, speed: 8 }), 'dark');
    expect(hosts()).toEqual([first]);
    layer.applyThemeFx(plain, fx({ effect: 'edge' }), 'light');
    expect(hosts()[0]).not.toBe(first);
  });

  it('reaches the home screen even when that is built later', () => {
    layer.applyThemeFx(plain, fx({ effect: 'aurora' }), 'dark');
    const home = document.createElement('div');
    home.className = 'pmd-home-screen';
    document.body.appendChild(home);
    layer.applyThemeFx(plain, fx({ effect: 'aurora' }), 'dark');
    expect(home.querySelectorAll('.pmd-fx .pmd-fx-aurora')).toHaveLength(2);
    expect(home.querySelector('.pmd-fx')!.lastElementChild!.className).toBe('pmd-fx-home-cover');
  });

  it('brings the near-black bars only when there are no theme colors', () => {
    layer.applyThemeFx(plain, fx({ effect: 'edge' }), 'dark');
    expect(root.hasAttribute('data-theme-fx-base')).toBe(true);
    layer.applyThemeFx({ ...plain, colors: [{ h: 200, c: 1 }] }, fx({ effect: 'edge' }), 'dark');
    expect(root.hasAttribute('data-theme-fx-base')).toBe(false);
  });

  it('a new speed keeps each layer at the same share of its period', () => {
    layer.applyThemeFx(plain, fx({ effect: 'edge', speed: 4 }), 'dark');
    const animation = { currentTime: 7000 };
    hosts()[0]!.getAnimations = () => [animation] as unknown as Animation[];
    layer.applyThemeFx(plain, fx({ effect: 'edge', speed: 8 }), 'dark');
    expect(hosts()[0]!.style.getPropertyValue('--fx-dur')).toBe('7s');
    expect(animation.currentTime).toBe(3500);
  });
});

describe('holding still', () => {
  it('while the window is in the background', () => {
    layer.applyThemeFx(plain, fx({ effect: 'flow' }), 'dark');
    expect(held()).toEqual([false, false]);
    focused = false;
    window.dispatchEvent(new Event('blur'));
    expect(held()).toEqual([true, true]);
    focused = true;
    window.dispatchEvent(new Event('focus'));
    expect(held()).toEqual([false, false]);
  });

  it('starts still in a window opened behind another', () => {
    focused = false;
    layer.applyThemeFx(plain, fx({ effect: 'edge' }), 'dark');
    expect(held()).toEqual([true]);
  });

  it('during Round Mode, only if asked to', () => {
    layer.applyThemeFx(plain, fx({ effect: 'edge' }), 'dark');
    round.on = true;
    for (const fn of round.listeners) fn();
    expect(held()).toEqual([false]);
    layer.applyThemeFx(plain, fx({ effect: 'edge', holdInRound: true }), 'dark');
    expect(held()).toEqual([true]);
    round.on = false;
    for (const fn of round.listeners) fn();
    expect(held()).toEqual([false]);
  });

  it('on battery, only if asked to, and moves again once plugged in', async () => {
    battery.charging = false;
    layer.applyThemeFx(plain, fx({ effect: 'edge' }), 'dark');
    await Promise.resolve();
    expect(held()).toEqual([false]);
    layer.applyThemeFx(plain, fx({ effect: 'edge', holdOnBattery: true }), 'dark');
    await vi.waitFor(() => expect(held()).toEqual([true]));
    battery.charging = true;
    battery.dispatchEvent(new Event('chargingchange'));
    expect(held()).toEqual([false]);
  });

  it('copes with a browser that cannot tell about the battery', () => {
    Reflect.deleteProperty(navigator, 'getBattery');
    expect(layer.batteryKnown()).toBe(false);
    layer.applyThemeFx(plain, fx({ effect: 'edge', holdOnBattery: true }), 'dark');
    expect(held()).toEqual([false]);
  });
});
