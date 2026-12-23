// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { promises as fs } from 'node:fs';
import { ipcListeners, makeMockWindow, resetElectronStub, sentToRenderer, setMockFocusedWindow, type MockWin } from './_electron-stub.js';
import * as bridge from '../../apps/desktop/src/fast-paste-bridge.js';

const tmpRoot = path.join(os.tmpdir(), `cardmirror-live-test-${process.pid}`);

let port: number;
let token: string;
let docs: Array<{ uid: string; filename: string | null; win: MockWin }>;
let speech: string | null;

interface Call {
  done: Promise<{ status: number; json: any }>;
  abort: () => void;
}
function call(method: string, url: string, body?: unknown, opts: { appId?: string | null; token?: string | null } = {}): Call {
  const headers: Record<string, string> = { connection: 'close' };
  const appId = opts.appId === undefined ? 'testapp' : opts.appId;
  if (appId !== null) headers['x-app-id'] = appId;
  const tok = opts.token === undefined ? token : opts.token;
  if (tok !== null) headers['x-bridge-token'] = tok;
  let req!: http.ClientRequest;
  const done = new Promise<{ status: number; json: any }>((resolve, reject) => {
    req = http.request({ host: '127.0.0.1', port, path: url, method, headers }, (res) => {
      let out = '';
      res.on('data', (c) => (out += c));
      res.on('end', () => resolve({ status: res.statusCode!, json: out ? JSON.parse(out) : null }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
  done.catch(() => {});
  return { done, abort: () => req.destroy() };
}
const hello = (opts = {}) => call('GET', '/live/v1/hello', undefined, opts).done;
const watch = (body: unknown, opts = {}) => call('POST', '/live/v1/watch', body, opts);
const apply = (body: object, opts = {}) => call('POST', '/live/v1/apply', { doc: 'd-1', undo: true, changes: [], ...body }, opts);

const requests = (op?: string) =>
  sentToRenderer.filter((s) => s.channel === 'live:request' && (!op || s.payload.op === op)).map((s) => s.payload);
async function until<T>(read: () => T | undefined | false, what: string): Promise<T> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const v = read();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error(`never saw ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const nth = (op: string, n: number) => until(() => requests(op)[n - 1], `${op} request ${n}`);
const reply = (payload: object) => {
  for (const l of ipcListeners.get('live:result') ?? []) l(null, payload);
};
const LINE = { id: 'h1', kind: 'hat', text: 'Deterrence DA', stamp: 'a1', source: 'cmsrc1.x' };
const snapshot = (requestId: string, digest: string, extra: object = {}) =>
  reply({ requestId, digest, doc: { id: 'd-1', locked: false, roomId: null }, lines: [LINE], ...extra });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Resolves to 'waiting' if `p` has not settled within `ms`. */
const state = (p: Promise<unknown>, ms = 250) => Promise.race([p.then(() => 'answered'), pause(ms).then(() => 'waiting')]);

/** Run a first watch, so the bridge knows digest `digest`; returns its rev. */
async function known(digest: string): Promise<number> {
  const n = requests('watch').length + 1;
  const w = watch({});
  snapshot((await nth('watch', n)).requestId, digest);
  return (await w.done).json.rev;
}

beforeEach(async () => {
  await fs.mkdir(tmpRoot, { recursive: true });
  resetElectronStub(tmpRoot);
  bridge.resetExternalConsentForTests();
  bridge.consentGateForTests().setState({ policy: 'ask', apps: { testapp: 'allow', other: 'allow', denied: 'deny' } });
  const win = makeMockWindow();
  setMockFocusedWindow(win);
  docs = [
    { uid: 'u1', filename: 'Speech 2NC 12-23 1-05PM.cmir', win },
    { uid: 'u2', filename: 'Speech 1NR.cmir', win },
  ];
  speech = 'u1';
  bridge.setDocDirectory({
    listDocs: () => docs.map((d) => ({ uid: d.uid, filename: d.filename, windowId: d.win.id })),
    ownerWindow: (uid) => (docs.find((d) => d.uid === uid)?.win ?? null) as never,
    speechUid: () => speech,
  });
  await bridge.startFastPasteBridge();
  ({ port, token } = bridge.getRunningEndpoint()!);
});
afterEach(async () => {
  await bridge.stopFastPasteBridge();
  bridge.setDocDirectory(null);
});

describe('GET /live/v1/hello', () => {
  it('says this is the fork and what it can do, with no permission and nothing about docs', async () => {
    expect(await hello({ appId: null })).toEqual({ status: 200, json: { ok: true, live: 1, features: ['sync'] } });
    expect(sentToRenderer).toEqual([]);
  });

  it('still needs the token', async () => {
    expect((await hello({ token: null })).status).toBe(403);
    expect((await hello({ token: 'x'.repeat(token.length) })).status).toBe(403);
  });

  it('leaves everything else under /live/ a 404, files and outline included', async () => {
    for (const [m, u] of [['GET', '/live/v2/hello'], ['POST', '/live/v1/hello'], ['POST', '/live/v1/files'], ['POST', '/live/v1/outline'], ['GET', '/live/v1/watch']]) {
      expect(await call(m!, u!, m === 'POST' ? {} : undefined).done).toEqual({ status: 404, json: { ok: false, error: 'bad-request' } });
    }
  });
});

describe('permission', () => {
  it.each([
    ['an unnamed app', null, { ok: false, error: 'unidentified' }],
    ['a refused app', 'denied', { ok: false, error: 'not-allowed' }],
  ])('turns away %s', async (_n, appId, want) => {
    for (const r of [await watch({ wait: 0 }, { appId }).done, await apply({ call: 'c1' }, { appId }).done]) {
      expect(r.json).toMatchObject(want);
    }
    expect(requests()).toEqual([]);
  });

  it('is off when external apps are off', async () => {
    bridge.consentGateForTests().setState({ policy: 'off', apps: {} });
    expect((await watch({ wait: 0 }).done).json).toEqual({ ok: false, error: 'inserts-disabled' });
  });

  it('asks about a new app once, and changes nothing meanwhile', async () => {
    const w = await watch({ wait: 0 }, { appId: 'newapp' }).done;
    expect(w.json).toEqual({ ok: true, pending: 'consent' });
    const a = await apply({ call: 'c1' }, { appId: 'newapp' }).done;
    // Not `ok`: the caller must not take the changes as made.
    expect(a.json).toEqual({ ok: false, error: 'not-allowed', pending: 'consent' });
    const prompts = sentToRenderer.filter((s) => s.channel === 'external:consent-prompt');
    expect(prompts).toHaveLength(1);
    for (const l of ipcListeners.get('external:consent-prompt-result')!) l(null, { requestId: prompts[0]!.payload.requestId, outcome: 'allow-always' });
    await pause(20);
    expect(requests()).toEqual([]);
    const again = watch({}, { appId: 'newapp' });
    snapshot((await nth('watch', 1)).requestId, 'A');
    expect((await again.done).json.ok).toBe(true);
  });
});

describe('POST /live/v1/watch', () => {
  it('describes the speech doc', async () => {
    const w = watch({});
    const req = await nth('watch', 1);
    expect(req).toMatchObject({ uid: 'u1', since: null });
    snapshot(req.requestId, 'A');
    const { status, json } = await w.done;
    expect(status).toBe(200);
    expect(json).toEqual({
      ok: true, rev: expect.any(Number),
      doc: { id: 'd-1', title: 'Speech 2NC 12-23 1-05PM.cmir', locked: false },
      lines: [LINE],
    });
  });

  it('holds a caller that is up to date until something changes', async () => {
    const rev = await known('A');
    const w = watch({ rev });
    const req = await nth('watch', 2);
    expect(req.since).toBe('A');
    expect(await state(w.done)).toBe('waiting');
    snapshot(req.requestId, 'B');
    const { json } = await w.done;
    expect(json.rev).toBeGreaterThan(rev);
    expect(json.lines).toHaveLength(1);
  });

  it('answers a caller that is behind right away, with the current rev', async () => {
    const rev = await known('A');
    const w = watch({ rev: rev - 1 });
    const req = await nth('watch', 2);
    expect(req.since).toBeNull();
    snapshot(req.requestId, 'A');
    expect((await w.done).json.rev).toBe(rev);
  });

  it('says nothing changed when the wait is over', async () => {
    const rev = await known('A');
    const w = watch({ rev, wait: 60 });
    const { requestId } = await nth('watch', 2);
    expect((await nth('flush', 1)).requestId).toBe(requestId);
    reply({ requestId, same: true });
    expect((await w.done).json).toEqual({ ok: true, rev });
  });

  it('one app\'s watching never hides a change from another', async () => {
    const rev = await known('A');
    const o = watch({}, { appId: 'other' });
    snapshot((await nth('watch', 2)).requestId, 'B');
    await o.done;
    watch({ rev });
    expect((await nth('watch', 3)).since).toBe('A');
  });

  it('waits for a doc to be marked, then gives up', async () => {
    speech = null;
    const w = watch({ wait: 150 });
    expect(await state(w.done, 80)).toBe('waiting');
    expect((await w.done).json).toEqual({ ok: false, error: 'no-speech-doc' });
    const later = watch({ wait: 5000 });
    await pause(30);
    speech = 'u1';
    snapshot((await nth('watch', 1)).requestId, 'A');
    expect((await later.done).json.ok).toBe(true);
  });

  it('answers right away when a different doc is marked', async () => {
    const rev = await known('A');
    const w = watch({ rev });
    const first = await nth('watch', 2);
    speech = 'u2';
    expect((await nth('cancel', 1)).requestId).toBe(first.requestId);
    const second = await nth('watch', 3);
    expect(second).toMatchObject({ uid: 'u2', since: null });
    // A late answer about the old doc is nobody's.
    snapshot(first.requestId, 'A');
    expect(await state(w.done, 50)).toBe('waiting');
    snapshot(second.requestId, 'A', { doc: { id: 'd-2', locked: false, roomId: null } });
    const { json } = await w.done;
    expect(json.doc).toMatchObject({ id: 'd-2', title: 'Speech 1NR.cmir' });
    expect(json.rev).toBeGreaterThan(rev);
  });

  it('answers when the doc is renamed', async () => {
    const rev = await known('A');
    const w = watch({ rev });
    await nth('watch', 2);
    docs[0]!.filename = 'Speech 1NR.cmir';
    snapshot((await nth('watch', 3)).requestId, 'A');
    const { json } = await w.done;
    expect(json.doc.title).toBe('Speech 1NR.cmir');
    expect(json.rev).toBeGreaterThan(rev);
  });

  it('asks again when the window was not ready', async () => {
    const w = watch({});
    reply({ requestId: (await nth('watch', 1)).requestId, error: 'not-mine' });
    snapshot((await nth('watch', 2)).requestId, 'A');
    expect((await w.done).json.ok).toBe(true);
  });

  it('gives a co-edited doc a name every computer agrees on, never the room id', async () => {
    const seen: string[] = [];
    for (const [i, roomId] of ['room-secret-1', 'room-secret-1', 'room-secret-2'].entries()) {
      const w = watch({});
      snapshot((await nth('watch', i + 1)).requestId, `d${i}`, { doc: { id: 'd-1', locked: false, roomId } });
      const { json } = await w.done;
      expect(JSON.stringify(json)).not.toContain('secret');
      seen.push(json.doc.shared);
    }
    expect(seen[0]).toMatch(/^r-[0-9a-f]{16,}$/);
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).not.toBe(seen[0]);
  });

  it('never sends a full path', async () => {
    docs[0]!.filename = '/Users/me/Debate/Speech 2NC.cmir';
    const w = watch({});
    snapshot((await nth('watch', 1)).requestId, 'A');
    expect((await w.done).json.doc.title).toBe('Speech 2NC.cmir');
  });

  it('lets go when the caller hangs up', async () => {
    const w = watch({});
    const { requestId } = await nth('watch', 1);
    w.abort();
    expect((await nth('cancel', 1)).requestId).toBe(requestId);
  });

  it('is answered before the bridge closes', async () => {
    const rev = await known('A');
    const w = watch({ rev, wait: 20_000 });
    await nth('watch', 2);
    const t = Date.now();
    await bridge.stopFastPasteBridge();
    expect(Date.now() - t).toBeLessThan(1000);
    expect((await w.done).json).toEqual({ ok: true, rev });
  });

  it('refuses a body that is not an object', async () => {
    for (const body of ['nope', 'null', '[]', '"x"']) {
      expect(await watch(body).done).toEqual({ status: 400, json: { ok: false, error: 'bad-request' } });
    }
  });
});

describe('POST /live/v1/apply', () => {
  const change = { do: 'remove', id: 'h6' };
  const applied = (requestId: string, before: string, digest: string) => reply({ requestId, before, digest, made: [[]] });

  it('hands the changes to the window with the speech doc', async () => {
    const a = apply({ call: 'c1', undo: false, changes: [change] });
    const req = await nth('apply', 1);
    expect(req).toMatchObject({ uid: 'u1', doc: 'd-1', undo: false, changes: [change] });
    applied(req.requestId, 'A', 'B');
    expect((await a.done).json).toEqual({ ok: true, rev: expect.any(Number), made: [[]] });
  });

  it('makes an undo step unless told not to', async () => {
    apply({ call: 'c1', undo: undefined });
    expect((await nth('apply', 1)).undo).toBe(true);
  });

  it('gives the same call the same answer and changes nothing, even while the first is running', async () => {
    const a = apply({ call: 'c1', changes: [change] });
    const b = apply({ call: 'c1', changes: [change] });
    applied((await nth('apply', 1)).requestId, 'A', 'B');
    const first = (await a.done).json;
    expect((await b.done).json).toEqual(first);
    expect((await apply({ call: 'c1', changes: [change] }).done).json).toEqual(first);
    expect(requests('apply')).toHaveLength(1);
  });

  it('repeats a refusal too', async () => {
    const a = apply({ call: 'c1', changes: [change] });
    reply({ requestId: (await nth('apply', 1)).requestId, error: 'changed', at: 0 });
    expect((await a.done).json).toEqual({ ok: false, error: 'changed', at: 0 });
    expect((await apply({ call: 'c1' }).done).json).toEqual({ ok: false, error: 'changed', at: 0 });
    expect(requests('apply')).toHaveLength(1);
  });

  it('remembers the last 50 calls of each app', async () => {
    const run = async (c: string, appId: string) => {
      const n = requests('apply').length;
      const a = apply({ call: c }, { appId });
      const sent = await Promise.race([a.done.then(() => false), until(() => requests('apply').length > n, 'apply').then(() => true)]);
      if (sent) applied(requests('apply')[n].requestId, 'A', 'A');
      await a.done;
      return sent;
    };
    expect(await run('c1', 'testapp')).toBe(true);
    for (let i = 2; i <= 50; i++) await run(`c${i}`, 'testapp');
    expect(await run('c1', 'other')).toBe(true);
    expect(await run('c1', 'testapp')).toBe(false);
    await run('c51', 'testapp');
    expect(await run('c1', 'testapp')).toBe(true);
  });

  it('its rev is what the next watch waits from', async () => {
    const before = await known('A');
    const a = apply({ call: 'c1' });
    applied((await nth('apply', 1)).requestId, 'A', 'B');
    const { rev } = (await a.done).json;
    expect(rev).toBeGreaterThan(before);
    watch({ rev });
    expect((await nth('watch', 2)).since).toBe('B');
  });

  it('never hides a change the caller has not seen yet', async () => {
    await known('A');
    const a = apply({ call: 'c1' });
    // You typed between the watch and the apply: the doc was not at A.
    applied((await nth('apply', 1)).requestId, 'A2', 'B');
    watch({ rev: (await a.done).json.rev });
    expect((await nth('watch', 2)).since).toBeNull();
  });

  it('refuses a malformed call without asking the window', async () => {
    for (const body of ['nope', 'null', { doc: 'd-1', changes: [] }, { call: 'c1', changes: [] }, { doc: 'd-1', call: 'c1' }, { doc: 'd-1', call: 'c1', changes: [], undo: 'no' }]) {
      const r = await call('POST', '/live/v1/apply', body).done;
      expect(r).toEqual({ status: 400, json: { ok: false, error: 'bad-request' } });
    }
    expect(requests('apply')).toEqual([]);
  });

  it('passes on a bad change with its place in the list', async () => {
    const a = apply({ call: 'c1', changes: [change, {}] });
    reply({ requestId: (await nth('apply', 1)).requestId, error: 'bad-request', at: 1 });
    expect(await a.done).toEqual({ status: 400, json: { ok: false, error: 'bad-request', at: 1 } });
  });

  it('says so when no doc is marked', async () => {
    speech = null;
    expect((await apply({ call: 'c1' }).done).json).toEqual({ ok: false, error: 'no-speech-doc' });
  });

  it('a slow window gets an answer out in time, and the same call then learns what happened', async () => {
    const a = apply({ call: 'c1' });
    const { requestId } = await nth('apply', 1);
    const t = Date.now();
    expect(await a.done).toEqual({ status: 500, json: { ok: false, error: 'internal' } });
    // Ebb gives up on a call after 3 seconds.
    expect(Date.now() - t).toBeLessThan(2900);
    applied(requestId, 'A', 'B');
    expect((await apply({ call: 'c1' }).done).json).toMatchObject({ ok: true, made: [[]] });
    expect(requests('apply')).toHaveLength(1);
  });

  it('does not hold up quitting', async () => {
    const a = apply({ call: 'c1' });
    await nth('apply', 1);
    const t = Date.now();
    await bridge.stopFastPasteBridge();
    expect(Date.now() - t).toBeLessThan(1000);
    expect((await a.done).json).toEqual({ ok: false, error: 'internal' });
  });
});
