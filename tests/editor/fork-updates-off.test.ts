// @vitest-environment jsdom
/** What a manual check says in a build that never updates itself. */
import { expect, it, vi } from 'vitest';

const toasts: string[] = [];
vi.mock('../../src/editor/toast.js', () => ({ showToast: (m: string) => void toasts.push(m) }));
vi.mock('../../src/editor/host/index.js', () => ({
  getElectronHost: () => ({ checkForUpdates: async () => ({ status: 'off' }) }),
}));

import { checkForUpdatesNow } from '../../src/editor/update-check.js';

it('says updates are off instead of reporting a failure', async () => {
  await checkForUpdatesNow();
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toMatch(/doesn't update itself/);
  expect(toasts[0]).not.toMatch(/failed/i);
});
