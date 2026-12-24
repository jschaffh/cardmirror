// @vitest-environment jsdom
/** Where the theme effect is kept: the normal CardMirror shares this
 *  storage and drops settings it does not know. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore } from '../../src/editor/settings.js';
import { DEFAULT_THEME_FX, type ThemeFx } from '../../src/editor/theme-fx.js';
import { memoryStorage } from '../live/_storage.js';

const KEY = 'cardmirror-live-theme-fx';
const mine: ThemeFx = { effect: 'aurora', palette: 'theme', speed: 7, holdInRound: true, holdOnBattery: false };

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

describe('themeFx', () => {
  it('starts off, and survives damaged storage', () => {
    expect(new SettingsStore().get('themeFx')).toEqual(DEFAULT_THEME_FX);
    localStorage.setItem(KEY, '{nope');
    expect(new SettingsStore().get('themeFx')).toEqual(DEFAULT_THEME_FX);
  });

  it('outlives the normal CardMirror rewriting the shared settings', () => {
    const s = new SettingsStore();
    s.set('themeFx', mine);
    s.set('navWidth', 333);
    const blob = JSON.parse(localStorage.getItem('pmd-settings')!);
    expect(blob).not.toHaveProperty('themeFx');
    localStorage.setItem('pmd-settings', JSON.stringify({ ...blob, navWidth: 300 }));
    const again = new SettingsStore();
    expect(again.get('themeFx')).toEqual(mine);
    expect(again.get('navWidth')).toBe(300);
  });

  it('follows a change made in another window', () => {
    const s = new SettingsStore();
    localStorage.setItem(KEY, JSON.stringify(mine));
    window.dispatchEvent(Object.assign(new Event('storage'), { key: KEY, storageArea: localStorage }));
    expect(s.get('themeFx')).toEqual(mine);
  });

  it('is in a settings backup, and comes back from one', () => {
    const s = new SettingsStore();
    s.set('themeFx', mine);
    const backup = JSON.parse(JSON.stringify(s.exportObject()));
    s.set('themeFx', { ...DEFAULT_THEME_FX });
    s.replaceAll(backup);
    expect(s.get('themeFx')).toEqual(mine);
    expect(new SettingsStore().get('themeFx')).toEqual(mine);
  });
});
