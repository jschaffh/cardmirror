/** Theme effect model: what is stored, and colors text can be read on. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_THEME_PRESET_PAGES,
  DEFAULT_APP_THEME,
  contrastRatio,
  generateAppTheme,
  type AppTheme,
  type AppThemeMode,
} from '../../src/editor/app-theme.js';
import {
  DEFAULT_THEME_FX,
  RGB_BASE_TEXT,
  THEME_FX_EFFECTS,
  THEME_LOOKS,
  effectivePalette,
  haloGradient,
  isThemeLook,
  loopGradient,
  sanitizeThemeFx,
  spread,
  themeFxColors,
  themeFxSeconds,
  type ThemeFx,
} from '../../src/editor/theme-fx.js';

const MODES: AppThemeMode[] = ['light', 'dark'];
const plain: AppTheme = { ...DEFAULT_APP_THEME, colors: [] };
const fx = (part: Partial<ThemeFx> = {}): ThemeFx => ({ ...DEFAULT_THEME_FX, effect: 'flow', ...part });

/** The colors a browser paints between two stops (sRGB). */
function between(a: string, b: string, steps = 8): string[] {
  const at = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return Array.from({ length: steps + 1 }, (_, k) =>
    '#' + [0, 1, 2]
      .map((i) => Math.round(at(a, i) + ((at(b, i) - at(a, i)) * k) / steps).toString(16).padStart(2, '0'))
      .join(''),
  );
}

describe('sanitizeThemeFx', () => {
  it('is off for a new user and for junk', () => {
    expect(DEFAULT_THEME_FX.effect).toBe('off');
    for (const junk of [null, undefined, 3, 'edge', [], { effect: 'strobe', palette: 7, speed: 'fast' }]) {
      expect(sanitizeThemeFx(junk)).toEqual(DEFAULT_THEME_FX);
    }
  });
  it('keeps good values and brings the speed into range', () => {
    for (const effect of THEME_FX_EFFECTS) expect(sanitizeThemeFx({ effect }).effect).toBe(effect);
    const good: ThemeFx = { effect: 'aurora', palette: 'theme', speed: 7, holdInRound: true, holdOnBattery: true };
    expect(sanitizeThemeFx(good)).toEqual(good);
    expect(sanitizeThemeFx({ speed: 99 }).speed).toBe(10);
    expect(sanitizeThemeFx({ speed: -4 }).speed).toBe(1);
    expect(sanitizeThemeFx({ speed: NaN }).speed).toBe(DEFAULT_THEME_FX.speed);
    expect(sanitizeThemeFx({ holdInRound: 'yes' }).holdInRound).toBe(false);
  });
});

describe('speed', () => {
  it('shortens the period, and never enough to flicker', () => {
    expect(themeFxSeconds(1)).toBeGreaterThan(themeFxSeconds(10));
    // Breathe is the only effect that changes brightness; one swell takes
    // 0.4 periods. Far below three flashes a second.
    expect(themeFxSeconds(10) * 0.4).toBeGreaterThan(1.5);
  });
});

describe('colors', () => {
  it('uses the rainbow when there are no theme colors, whatever is stored', () => {
    expect(effectivePalette(plain, fx({ palette: 'theme' }))).toBe('rgb');
    expect(themeFxColors(plain, fx({ palette: 'theme' }), 'dark')).toEqual(themeFxColors(plain, fx(), 'dark'));
  });

  it('gives a single color neighbours to flow into', () => {
    const { glow } = themeFxColors({ ...plain, colors: [{ h: 200, c: 1 }] }, fx({ palette: 'theme' }), 'dark');
    expect(new Set(glow).size).toBeGreaterThan(2);
  });

  it('keeps text readable on everything it lays under text', () => {
    const themes: AppTheme[] = [plain];
    for (const page of APP_THEME_PRESET_PAGES) {
      for (const preset of page.presets) {
        for (const intensity of [0, 0.5, 1]) themes.push({ colors: preset.colors, intensity, grain: 0 });
        themes.push({ colors: preset.colors.map((c) => ({ ...c, l: 0.3 })), intensity: 1, grain: 0 });
        themes.push({ colors: preset.colors.map((c) => ({ ...c, l: 0.85 })), intensity: 1, grain: 0 });
      }
    }
    const floors: [string, number][] = [
      ['pmd-c-text', 4.5],
      ['pmd-c-text-secondary', 4.5],
      ['pmd-c-text-muted', 4.5],
      ['pmd-c-text-faint', 3],
    ];
    for (const mode of MODES) {
      for (const theme of themes) {
        for (const palette of ['rgb', 'theme'] as const) {
          const { surface } = themeFxColors(theme, fx({ palette }), mode);
          const text = generateAppTheme(theme, mode)?.tokens ?? RGB_BASE_TEXT[mode];
          surface.forEach((stop, i) => {
            for (const color of between(stop, surface[(i + 1) % surface.length]!)) {
              for (const [token, min] of floors) {
                const ratio = contrastRatio(text[token]!, color);
                if (ratio < min) {
                  expect.fail(`${mode} ${palette} ${JSON.stringify(theme.colors)} ${token} on ${color}: ${ratio}`);
                }
              }
            }
          });
        }
      }
    }
  });

  it('really shows a rainbow: strong, different colors in both modes', () => {
    for (const mode of MODES) {
      const { glow, surface } = themeFxColors(plain, fx(), mode);
      expect(new Set(glow).size).toBe(8);
      expect(new Set(surface).size).toBe(8);
      for (const hex of [...glow, ...surface]) {
        const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        expect(Math.max(...rgb) - Math.min(...rgb), hex).toBeGreaterThan(20);
      }
    }
  });

  it('the stylesheet sets the text colors the contrast was worked out from', () => {
    const css = readFileSync(resolve(__dirname, '../../src/editor/style.css'), 'utf8');
    const block = (start: string): string => {
      const at = css.indexOf(start);
      expect(at, start).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };
    const light = block('\n:root[data-theme-fx-base] :is(');
    const dark = block('\n:root[data-theme="dark"][data-theme-fx-base] :is(');
    for (const token of ['pmd-c-text-secondary', 'pmd-c-text-muted', 'pmd-c-text-faint']) {
      const mirror = token.replace('pmd-', '--pmd-user-');
      expect(light).toContain(`--${token}: var(${mirror}, ${RGB_BASE_TEXT.light[token]})`);
      expect(dark).toContain(`--${token}: var(${mirror}, ${RGB_BASE_TEXT.dark[token]})`);
    }
  });
});

describe('gradients', () => {
  it('hold exactly two periods, so half the width later looks the same', () => {
    const colors = ['#ff0000', '#00ff00', '#0000ff'];
    const stops = loopGradient(colors).match(/#[0-9a-f]{6}/g)!;
    expect(stops).toHaveLength(2 * colors.length + 1);
    for (let i = 0; i <= colors.length; i++) expect(stops[i]).toBe(stops[i + colors.length]);
    expect(haloGradient(colors).match(/radial-gradient/g)).toHaveLength(2 * colors.length + 1);
  });
  it('spreads glows over the whole period', () => {
    expect(spread(['a', 'b', 'c', 'd', 'e', 'f'], 3)).toEqual(['a', 'c', 'e']);
    expect(spread(['a', 'b'], 3)).toHaveLength(3);
  });
});

describe('looks', () => {
  it('are recognized as themselves and no other', () => {
    for (const look of THEME_LOOKS) {
      const theme = { ...plain, colors: look.colors.map((c) => ({ ...c })) };
      const current = fx({ effect: look.effect, palette: look.palette, speed: 9 });
      expect(THEME_LOOKS.filter((l) => isThemeLook(l, theme, current))).toEqual([look]);
    }
    expect(THEME_LOOKS.some((l) => isThemeLook(l, plain, DEFAULT_THEME_FX))).toBe(false);
  });
});
