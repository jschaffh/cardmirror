// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_APP_THEME, type AppTheme } from '../../src/editor/app-theme.js';
import { DEFAULT_THEME_FX, THEME_LOOKS, type ThemeFx } from '../../src/editor/theme-fx.js';
import { buildThemeFxPicker, type ThemeFxPickerDeps } from '../../src/editor/theme-fx-picker.js';

function mount(start: Partial<ThemeFx> = {}, colors: AppTheme['colors'] = [], deps: Partial<ThemeFxPickerDeps> = {}) {
  let fx: ThemeFx = { ...DEFAULT_THEME_FX, ...start };
  let theme: AppTheme = { ...DEFAULT_APP_THEME, colors, grain: 0.4 };
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  const picker = buildThemeFxPicker({
    getFx: () => fx,
    setFx: (next) => ((fx = next), tell()),
    getTheme: () => theme,
    setTheme: (next) => ((theme = next), tell()),
    motionReduced: () => false,
    batteryKnown: true,
    roundMode: true,
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    ...deps,
  });
  document.body.appendChild(picker.el);
  const btn = (row: string, value: string) =>
    picker.el.querySelector<HTMLButtonElement>(`.pmd-theme-fx-${row} [data-value="${value}"]`)!;
  const pressed = (row: string) =>
    [...picker.el.querySelectorAll<HTMLElement>(`.pmd-theme-fx-${row} [aria-pressed="true"]`)].map((b) => b.dataset['value']);
  return {
    picker, btn, pressed, listeners,
    fx: () => fx,
    theme: () => theme,
    speed: picker.el.querySelector<HTMLInputElement>('.pmd-theme-fx-speed input')!,
    checks: [...picker.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')],
    still: picker.el.querySelector<HTMLElement>('.pmd-theme-fx-still')!,
  };
}

beforeEach(() => document.body.replaceChildren());

describe('theme effect picker', () => {
  it('starts off, with nothing to adjust', () => {
    const p = mount();
    expect(p.pressed('effects')).toEqual(['off']);
    expect(p.pressed('looks')).toEqual([]);
    expect(p.speed.disabled).toBe(true);
    expect(p.checks.every((c) => c.disabled)).toBe(true);
  });

  it('a look sets the effect and the theme colors, and keeps the rest', () => {
    const p = mount({ speed: 9, holdInRound: true }, [{ h: 1, c: 1 }]);
    for (const look of THEME_LOOKS) {
      p.btn('looks', look.label).click();
      expect(p.pressed('looks')).toEqual([look.label]);
      expect(p.theme().colors).toEqual(look.colors);
      expect(p.theme().grain).toBe(0.4);
      expect(p.fx()).toEqual({ effect: look.effect, palette: look.palette, speed: 9, holdInRound: true, holdOnBattery: false });
    }
    p.btn('effects', 'off').click();
    expect(p.pressed('looks')).toEqual([]);
  });

  it('sets the effect, speed and when it holds still', () => {
    const p = mount({ effect: 'edge' });
    p.btn('effects', 'comet').click();
    expect(p.fx().effect).toBe('comet');
    p.speed.value = '8';
    p.speed.dispatchEvent(new Event('input'));
    expect(p.fx().speed).toBe(8);
    p.checks[0]!.click();
    p.checks[1]!.click();
    expect(p.fx()).toMatchObject({ holdInRound: true, holdOnBattery: true });
  });

  it('offers your own colors only when there are some', () => {
    const none = mount({ effect: 'edge', palette: 'theme' });
    expect(none.btn('palettes', 'theme').disabled).toBe(true);
    expect(none.pressed('palettes')).toEqual(['rgb']);
    const some = mount({ effect: 'edge' }, [{ h: 200, c: 1 }]);
    some.btn('palettes', 'theme').click();
    expect(some.fx().palette).toBe('theme');
    expect(some.pressed('palettes')).toEqual(['theme']);
  });

  it('says so when Reduce motion holds it still', () => {
    expect(mount({ effect: 'edge' }).still.hidden).toBe(true);
    expect(mount({ effect: 'edge' }, [], { motionReduced: () => true }).still.hidden).toBe(false);
    expect(mount({ effect: 'off' }, [], { motionReduced: () => true }).still.hidden).toBe(true);
  });

  it('leaves out what this device or build does not have', () => {
    expect(mount({}, [], { batteryKnown: false }).checks).toHaveLength(1);
    const neither = mount({}, [], { batteryKnown: false, roundMode: false });
    expect(neither.picker.el.querySelector<HTMLElement>('.pmd-theme-fx-holds')!.hidden).toBe(true);
  });

  it('destroy drops the subscription', () => {
    const p = mount();
    p.picker.destroy();
    expect(p.listeners.size).toBe(0);
  });
});
