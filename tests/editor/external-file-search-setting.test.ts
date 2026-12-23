// @vitest-environment jsdom
/** "Allow file search for other apps": off until asked for, and kept where the
 *  normal CardMirror, which shares this storage, won't drop it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore } from '../../src/editor/settings.js';
import { memoryStorage } from '../live/_storage.js';

const KEY = 'cardmirror-live-file-search';
const other = (key: string, change: () => void) => {
  change();
  window.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea: localStorage }));
};

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

describe('externalFileSearch', () => {
  it('is off to start with, and for anything but a clear yes', () => {
    expect(new SettingsStore().get('externalFileSearch')).toBe(false);
    localStorage.setItem(KEY, 'maybe');
    expect(new SettingsStore().get('externalFileSearch')).toBe(false);
  });

  it('is kept under its own key, never in the shared settings', () => {
    const s = new SettingsStore();
    s.set('externalFileSearch', true);
    s.set('navWidth', 333);
    expect(localStorage.getItem('pmd-settings')).not.toContain('externalFileSearch');
    // The normal CardMirror rewrites the shared settings without it.
    const blob = JSON.parse(localStorage.getItem('pmd-settings')!);
    localStorage.setItem('pmd-settings', JSON.stringify({ ...blob, navWidth: 300 }));
    expect(new SettingsStore().get('externalFileSearch')).toBe(true);
    s.set('externalFileSearch', false);
    expect(new SettingsStore().get('externalFileSearch')).toBe(false);
  });

  it('cannot be turned on through the shared settings', () => {
    localStorage.setItem('pmd-settings', JSON.stringify({ externalFileSearch: true }));
    expect(new SettingsStore().get('externalFileSearch')).toBe(false);
  });

  it('follows a change made in another window, and does not undo it', () => {
    const s = new SettingsStore();
    s.set('externalFileSearch', true);
    other(KEY, () => localStorage.setItem(KEY, 'off'));
    expect(s.get('externalFileSearch')).toBe(false);
    s.set('externalFileSearch', true);
    // Turned off elsewhere, and this window saves something before it hears.
    localStorage.setItem(KEY, 'off');
    s.set('navWidth', 301);
    expect(new SettingsStore().get('externalFileSearch')).toBe(false);
  });

  it('is left out of an export, and an import cannot change it', () => {
    const s = new SettingsStore();
    s.set('externalFileSearch', true);
    expect(s.exportObject()).not.toHaveProperty('externalFileSearch');
    s.replaceAll({ externalFileSearch: false });
    expect(s.get('externalFileSearch')).toBe(true);
    s.set('externalFileSearch', false);
    s.replaceAll({ externalFileSearch: true });
    expect(s.get('externalFileSearch')).toBe(false);
  });
});
