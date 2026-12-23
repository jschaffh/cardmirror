// @vitest-environment node
/** The main-process half of `files` and `outline`: permission, which window is
 *  asked, and how long it gets. tests/live/ covers what the window answers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import { promises as fs } from 'node:fs';
import { ipcListeners, makeMockWindow, resetElectronStub, sentToRenderer, setMockAllWindows, type MockWin } from './_electron-stub.js';
import * as bridge from '../../apps/desktop/src/fast-paste-bridge.js';

const tmpRoot = path.join(os.tmpdir(), `cardmirror-live-files-${process.pid}`);
let speech: MockWin | null;

async function call(route: string, body: unknown, appId: string | null = 'testapp'): Promise<{ status: number; json: any }> {
  const { port, token } = bridge.getRunningEndpoint()!;
  const res = await fetch(`http://127.0.0.1:${port}/live/v1/${route}`, {
    method: 'POST',
    headers: { connection: 'close', 'x-bridge-token': token, ...(appId === null ? {} : { 'x-app-id': appId }) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}
const asked = () => sentToRenderer.filter((s) => s.channel === 'live:request').map((s) => s.payload);
async function request(n = 1): Promise<any> {
  await vi.waitFor(() => expect(asked().length).toBeGreaterThanOrEqual(n), { timeout: 2000 });
  return asked()[n - 1];
}
const reply = (payload: object) => (ipcListeners.get('live:result') ?? []).forEach((l) => l(null, payload));

beforeEach(async () => {
  await fs.mkdir(tmpRoot, { recursive: true });
  resetElectronStub(tmpRoot);
  bridge.resetExternalConsentForTests();
  bridge.consentGateForTests().setState({ policy: 'ask', apps: { testapp: 'allow', denied: 'deny' } });
  speech = null;
  bridge.setDocDirectory({
    listDocs: () => (speech ? [{ uid: 'u1', filename: 'Speech 2NC.cmir', windowId: speech.id }] : []),
    ownerWindow: () => speech as never,
    speechUid: () => (speech ? 'u1' : null),
  });
  await bridge.startFastPasteBridge();
});
afterEach(async () => {
  vi.useRealTimers();
  await bridge.stopFastPasteBridge();
  bridge.setDocDirectory(null);
});

describe('POST /live/v1/files', () => {
  it('passes the search to a window, and its answer back', async () => {
    const a = call('files', { query: 'deterrence', limit: 5 });
    const req = await request();
    expect(req).toMatchObject({ op: 'files', query: 'deterrence', limit: 5 });
    const files = [{ file: 'cmfile1.x', name: 'Deterrence DA', folder: 'Neg', modified: 1, pinned: true }];
    reply({ requestId: req.requestId, files });
    expect(await a).toEqual({ status: 200, json: { ok: true, files } });
  });

  it('fills in a search left out, and caps the limit', async () => {
    void call('files', {});
    expect(await request(1)).toMatchObject({ query: '', limit: 50 });
    void call('files', { limit: 1e9 });
    expect((await request(2)).limit).toBe(500);
  });

  it('refuses a malformed call without asking the window', async () => {
    for (const body of ['nope', { query: 3 }, { limit: '5' }, { limit: 0 }, { limit: -1 }]) {
      expect(await call('files', body)).toEqual({ status: 400, json: { ok: false, error: 'bad-request' } });
    }
    expect(asked()).toEqual([]);
  });

  it('passes on that sharing is off', async () => {
    const a = call('files', {});
    reply({ requestId: (await request()).requestId, error: 'files-disabled' });
    expect(await a).toEqual({ status: 200, json: { ok: false, error: 'files-disabled' } });
  });
});

describe('POST /live/v1/outline', () => {
  it('passes the file to a window, and its lines back', async () => {
    const a = call('outline', { file: 'cmfile1.x' });
    const req = await request();
    expect(req).toMatchObject({ op: 'outline', file: 'cmfile1.x' });
    reply({ requestId: req.requestId, lines: [] });
    expect(await a).toEqual({ status: 200, json: { ok: true, lines: [] } });
  });

  it('refuses a malformed call without asking the window', async () => {
    for (const body of ['nope', {}, { file: 3 }]) expect((await call('outline', body)).status).toBe(400);
    expect(asked()).toEqual([]);
  });
});

describe('both', () => {
  const routes = [['files', {}], ['outline', { file: 'cmfile1.x' }]] as const;

  it.each(routes)('%s needs permission, and says nothing meanwhile', async (route, body) => {
    expect((await call(route, body, null)).json).toMatchObject({ ok: false, error: 'unidentified' });
    expect((await call(route, body, 'denied')).json).toEqual({ ok: false, error: 'not-allowed' });
    expect((await call(route, body, 'newapp')).json).toEqual({ ok: false, error: 'not-allowed', pending: 'consent' });
    bridge.consentGateForTests().setState({ policy: 'off', apps: {} });
    expect((await call(route, body)).json).toEqual({ ok: false, error: 'inserts-disabled' });
    expect(asked()).toEqual([]);
  });

  it.each(routes)('%s asks the window with the speech doc, which keeps the file open for the insert', async (route, body) => {
    const sent: string[] = [];
    const [a, b] = [makeMockWindow(), makeMockWindow()];
    a.webContents.send = () => sent.push('a');
    b.webContents.send = (_c, req) => (sent.push('b'), setTimeout(() => reply({ requestId: req.requestId }), 0));
    setMockAllWindows([a, b]);
    speech = b;
    await call(route, body);
    expect(sent).toEqual(['b']);
  });

  it.each(routes)('%s works with no speech doc, never through the timer window', async (route, body) => {
    const sent: string[] = [];
    const [timer, win] = [makeMockWindow({ url: 'file:///app/timer.html' }), makeMockWindow()];
    timer.webContents.send = () => sent.push('timer');
    win.webContents.send = (_c, req) => (sent.push('win'), setTimeout(() => reply({ requestId: req.requestId }), 0));
    setMockAllWindows([timer, win]);
    await call(route, body);
    expect(sent).toEqual(['win']);
    setMockAllWindows([timer]);
    expect((await call(route, body)).json).toEqual({ ok: false, error: 'no-window' });
  });

  it.each([['files', {}, 2900], ['outline', { file: 'cmfile1.x' }, 14_900]] as const)(
    '%s answers before Ebb gives up when a window does not',
    async (route, body, by) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const a = call(route, body);
      while (asked().length === 0) await new Promise((r) => setImmediate(r));
      vi.advanceTimersByTime(by);
      expect(await a).toEqual({ status: 500, json: { ok: false, error: 'internal' } });
    },
  );

  it.each(routes)('%s does not hold up quitting', async (route, body) => {
    const a = call(route, body);
    await request();
    const t = Date.now();
    await bridge.stopFastPasteBridge();
    expect(Date.now() - t).toBeLessThan(1000);
    expect((await a).json).toEqual({ ok: false, error: 'internal' });
  });
});
