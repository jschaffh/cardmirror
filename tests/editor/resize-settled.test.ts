// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RESIZE_SETTLE_MS, onWindowResizeSettled } from '../../src/editor/resize-settled.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const resizeWindow = () => window.dispatchEvent(new Event('resize'));

describe('onWindowResizeSettled', () => {
  it('waits for a drag to end, then runs once', () => {
    const fn = vi.fn();
    const stop = onWindowResizeSettled(fn);
    for (let i = 0; i < 20; i++) {
      resizeWindow();
      vi.advanceTimersByTime(16);
    }
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RESIZE_SETTLE_MS);
    expect(fn).toHaveBeenCalledTimes(1);
    stop();
  });

  it('runs nothing once stopped, even with a resize pending', () => {
    const fn = vi.fn();
    const stop = onWindowResizeSettled(fn);
    resizeWindow();
    stop();
    resizeWindow();
    vi.advanceTimersByTime(RESIZE_SETTLE_MS * 2);
    expect(fn).not.toHaveBeenCalled();
  });

  it('is how both views follow the window with the card width estimate', () => {
    // The write restyles every card, so it must not run per resize step.
    for (const file of ['index.ts', 'multi-pane-shell.ts']) {
      const src = readFileSync(resolve(__dirname, '../../src/editor', file), 'utf8');
      expect(src, file).toMatch(/onWindowResizeSettled\([^;]*Intrinsic/);
      expect(src, file).not.toMatch(/addEventListener\('resize', [^)]*Intrinsic/);
    }
  });
});
