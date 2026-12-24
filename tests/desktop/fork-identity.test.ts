/**
 * CardMirror Live is a fork. Two things must stay true through every
 * merge from upstream: a normal CardMirror release never replaces it,
 * and the two install side by side. The rest of the identity (data
 * folder, bridge id) must stay the SAME as upstream's.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_NAME as mainName, UPDATES_ENABLED as mainFlag } from '../../apps/desktop/src/fork-build.js';
import { APP_NAME as rendererName, UPDATES_ENABLED as rendererFlag } from '../../src/editor/fork-build.js';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(resolve(root, 'apps/desktop/package.json'), 'utf8'));
const main = readFileSync(resolve(root, 'apps/desktop/src/main.ts'), 'utf8');

describe('updates', () => {
  it('builds without an update feed', () => {
    // An explicit null. With the key missing, electron-builder works the
    // feed out from the git remote, which is the upstream repo.
    expect(pkg.build).toHaveProperty('publish', null);
  });

  it('are off in both processes', () => {
    expect(mainFlag).toBe(false);
    expect(rendererFlag).toBe(false);
  });

  it('every path to the updater checks the flag first', () => {
    const body = (start: string): string => {
      const at = main.indexOf(start);
      expect(at, start).toBeGreaterThan(-1);
      return main.slice(at, main.indexOf('autoUpdater', at));
    };
    for (const start of [
      "ipcMain.handle('host:check-for-updates'",
      'function runUpdateCheck(',
      'function startAutoUpdate(',
    ]) {
      expect(body(start), start).toContain('!UPDATES_ENABLED');
    }
  });
});

describe('identity', () => {
  it('installs beside the normal CardMirror', () => {
    expect(pkg.build.productName).toBe('CardMirror Live');
    expect(pkg.build.appId).toBe('com.cardmirror.live');
    // This, not productName, names the .app and the .exe. Left at
    // `cardmirror`, the fork would be copied over the normal app.
    expect(pkg.build.executableName).toBe('CardMirror Live');
    expect(pkg.build.linux.executableName).toBe('cardmirror-live');
    expect(pkg.build.linux.artifactName).toContain('cardmirror-live-');
  });

  it('shows the name it is installed under', () => {
    expect(mainName).toBe(pkg.build.productName);
    expect(rendererName).toBe(pkg.build.productName);
    // Setting it on the app object would move the shared data folder.
    expect(main).not.toContain('app.setName');
  });

  it('shares the data folder, which is named after the package', () => {
    expect(pkg.name).toBe('@cardmirror/desktop');
    expect(pkg).not.toHaveProperty('productName');
  });
});
