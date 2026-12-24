/**
 * Theme effects: slow animated light on the app chrome, in an RGB
 * rainbow or in the user's own theme colors.
 *
 * This module is the model (the setting, its colors and the one-click
 * looks) and touches no DOM. theme-fx-layer.ts puts it on screen, and
 * the `pmd-fx` rules in style.css hold the motion.
 *
 * Two kinds of color come out of here. The glow is vivid, and is only
 * drawn along the ribbon's bottom edge. The surface colors lie under
 * the text of the title strip, ribbon and status bar, so each one is
 * moved away from the text until the text is readable on it.
 */

import {
  contrastRatio,
  depthOf,
  generateAppTheme,
  linkedColor,
  oklchToHex,
  type AppTheme,
  type AppThemeColor,
  type AppThemeMode,
} from './app-theme.js';

export const THEME_FX_EFFECTS = ['off', 'edge', 'flow', 'aurora', 'comet', 'breathe'] as const;
export type ThemeFxEffect = (typeof THEME_FX_EFFECTS)[number];

/** `rgb` is the full rainbow; `theme` uses the colors of `appTheme`. */
export type ThemeFxPalette = 'rgb' | 'theme';

export interface ThemeFx {
  effect: ThemeFxEffect;
  palette: ThemeFxPalette;
  /** `THEME_FX_SPEED.min` (slowest) to `THEME_FX_SPEED.max`. */
  speed: number;
  /** Hold still while Round Mode is on. */
  holdInRound: boolean;
  /** Hold still while the computer runs on battery. */
  holdOnBattery: boolean;
}

export const THEME_FX_SPEED = { min: 1, max: 10 } as const;

export const DEFAULT_THEME_FX: Readonly<ThemeFx> = {
  effect: 'off',
  palette: 'rgb',
  speed: 4,
  holdInRound: false,
  holdOnBattery: false,
};

/** Seconds for the colors to travel once across the window. The other
 *  effects' periods are multiples of it (see style.css). */
export function themeFxSeconds(speed: number): number {
  return Math.round((56 / speed) * 10) / 10;
}

/** Scrub a stored value; anything unusable falls back to its default. */
export function sanitizeThemeFx(raw: unknown): ThemeFx {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const speed = r['speed'];
  return {
    effect: THEME_FX_EFFECTS.find((e) => e === r['effect']) ?? DEFAULT_THEME_FX.effect,
    palette: r['palette'] === 'theme' ? 'theme' : 'rgb',
    speed:
      typeof speed === 'number' && Number.isFinite(speed)
        ? Math.min(THEME_FX_SPEED.max, Math.max(THEME_FX_SPEED.min, Math.round(speed)))
        : DEFAULT_THEME_FX.speed,
    holdInRound: r['holdInRound'] === true,
    holdOnBattery: r['holdOnBattery'] === true,
  };
}

// ─── Looks ─────────────────────────────────────────────────────────

/** A one-click combination of theme colors, effect and palette. */
export interface ThemeLook {
  label: string;
  /** What it looks like, for the button's tooltip. */
  hint: string;
  colors: readonly AppThemeColor[];
  effect: ThemeFxEffect;
  palette: ThemeFxPalette;
}

export const THEME_LOOKS: readonly ThemeLook[] = [
  { label: 'RGB', hint: 'Plain toolbars with a flowing rainbow edge', colors: [], effect: 'edge', palette: 'rgb' },
  { label: 'RGB Max', hint: 'Rainbow toolbars', colors: [], effect: 'flow', palette: 'rgb' },
  {
    label: 'Ice',
    hint: 'Drifting cyan, blue and violet glows',
    colors: [{ h: 215, c: 1 }, { h: 265, c: 1 }, { h: 305, c: 1 }],
    effect: 'aurora',
    palette: 'theme',
  },
  {
    label: 'Ember',
    hint: 'A slow red, orange and pink glow',
    colors: [{ h: 25, c: 1 }, { h: 55, c: 1 }, { h: 5, c: 1 }],
    effect: 'breathe',
    palette: 'theme',
  },
];

/** Whether the current settings are exactly `look`. Speed and the
 *  hold-still choices belong to the user, not to a look. */
export function isThemeLook(look: ThemeLook, theme: AppTheme, fx: ThemeFx): boolean {
  return (
    fx.effect === look.effect &&
    effectivePalette(theme, fx) === look.palette &&
    theme.colors.length === look.colors.length &&
    theme.colors.every((c, i) => c.h === look.colors[i]!.h && c.c === look.colors[i]!.c && c.l === undefined)
  );
}

// ─── Colors ────────────────────────────────────────────────────────

/** The palette in use: with no theme colors there is only the rainbow. */
export function effectivePalette(theme: AppTheme, fx: ThemeFx): ThemeFxPalette {
  return theme.colors.length === 0 ? 'rgb' : fx.palette;
}

const RAINBOW: readonly AppThemeColor[] = [25, 60, 105, 150, 200, 255, 300, 345].map((h) => ({ h, c: 1 }));

/** Text colors of the bars while an RGB effect runs with no theme
 *  colors. style.css sets exactly these (`data-theme-fx-base`); a test
 *  holds the two together. */
export const RGB_BASE_TEXT: Readonly<Record<AppThemeMode, Readonly<Record<string, string>>>> = {
  light: {
    'pmd-c-text': '#222222',
    'pmd-c-text-secondary': '#444444',
    'pmd-c-text-muted': '#525252',
    'pmd-c-text-faint': '#6b6b6b',
  },
  dark: {
    'pmd-c-text': '#e6e6e6',
    'pmd-c-text-secondary': '#c6c6cc',
    'pmd-c-text-muted': '#ababb3',
    'pmd-c-text-faint': '#8c8c95',
  },
};

/** Contrast each text token must keep on every surface color. A little
 *  over what is wanted (4.5, and 3 for faint text), because the browser
 *  blends between two colors through ones slightly off both. */
const TEXT_FLOORS: readonly (readonly [token: string, min: number])[] = [
  ['pmd-c-text', 7],
  ['pmd-c-text-secondary', 5],
  ['pmd-c-text-muted', 4.8],
  ['pmd-c-text-faint', 3.2],
];

/** Where a surface color starts, before it is moved for readability. */
const SURFACE: Readonly<Record<AppThemeMode, { l: number; c: number }>> = {
  light: { l: 0.86, c: 0.11 },
  dark: { l: 0.37, c: 0.12 },
};

function surfaceStop(color: AppThemeColor, strength: number, text: Readonly<Record<string, string>>, mode: AppThemeMode): string {
  const step = mode === 'light' ? 0.01 : -0.01;
  const c = SURFACE[mode].c * color.c * strength;
  let l = SURFACE[mode].l;
  let hex = oklchToHex(l, c, color.h);
  while (TEXT_FLOORS.some(([token, min]) => contrastRatio(text[token]!, hex) < min) && l > 0 && l < 1) {
    l = Math.min(1, Math.max(0, l + step));
    hex = oklchToHex(l, c, color.h);
  }
  return hex;
}

function glowStop(color: AppThemeColor, mode: AppThemeMode): string {
  const [low, high] = mode === 'light' ? [0.5, 0.68] : [0.62, 0.82];
  return oklchToHex(Math.min(high, Math.max(low, depthOf(color))), 0.2 * color.c, color.h);
}

export interface ThemeFxColors {
  /** One period of the glow, in order, without repeating the first. */
  glow: string[];
  /** The same for the colors that lie under text. */
  surface: string[];
}

/** The colors of `fx` over `theme`. */
export function themeFxColors(theme: AppTheme, fx: ThemeFx, mode: AppThemeMode): ThemeFxColors {
  const rgb = effectivePalette(theme, fx) === 'rgb';
  const first = theme.colors[0];
  // One color alone has nothing to flow into: give it its neighbours on
  // both sides, as the picker's "+" would.
  const seeds = rgb
    ? RAINBOW
    : theme.colors.length === 1
      ? [first!, linkedColor(first!), first!, { ...first!, h: (first!.h + 325) % 360 }]
      : theme.colors;
  const text = generateAppTheme(theme, mode)?.tokens ?? RGB_BASE_TEXT[mode];
  // A theme's Intensity governs these too, down to a floor: at zero the
  // effect would be picked and invisible.
  const strength = rgb ? 1 : 0.35 + 0.65 * theme.intensity;
  return {
    glow: seeds.map((s) => glowStop(s, mode)),
    surface: seeds.map((s) => surfaceStop(s, strength, text, mode)),
  };
}

/** A gradient holding exactly two periods of `colors`, so a layer twice
 *  as wide as its box can slide left by half and start over unseen. */
export function loopGradient(colors: readonly string[]): string {
  return `linear-gradient(90deg, ${[...colors, ...colors, colors[0]!].join(', ')})`;
}

/** The soft glow above the edge line, over the same two periods: one
 *  half-ellipse per color, sitting on the bottom edge. Built from
 *  gradients because a blur filter on a moving layer is worked out
 *  again on every frame. */
export function haloGradient(colors: readonly string[]): string {
  const stops = [...colors, ...colors, colors[0]!];
  const step = 100 / (stops.length - 1);
  const width = Math.round(step * 160) / 100;
  return stops
    .map((color, i) => {
      const x = Math.round(step * i * 1000) / 1000;
      return `radial-gradient(${width}% 100% at ${x}% 100%, ${color}80, ${color}00)`;
    })
    .join(', ');
}

/** `count` colors spread evenly over the period, for the aurora's glows. */
export function spread(colors: readonly string[], count: number): string[] {
  return Array.from({ length: count }, (_, i) => colors[Math.floor((i * colors.length) / count)]!);
}
