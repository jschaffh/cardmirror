// @vitest-environment jsdom
/** Both halves joined: real HTTP calls, the real bridge, a real editor. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { promises as fs } from 'node:fs';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { undo } from 'prosemirror-history';
import { ipcListeners, makeMockWindow, resetElectronStub } from '../desktop/_electron-stub.js';
import * as bridge from '../../apps/desktop/src/fast-paste-bridge.js';
import { installLiveHost } from '../../src/editor/live/live-host.js';
import { liveWatchPlugin } from '../../src/editor/live/watch-plugin.js';
import { schema } from '../../src/schema/index.js';
import { body, card, cite, doc, docPlugins, head, id, liveIds, posOf, text } from './_live-helpers.js';

let view: EditorView;
let off: () => void;

function post(route: string, payload: object): Promise<any> {
  const { port, token } = bridge.getRunningEndpoint()!;
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: `/live/v1/${route}`, method: 'POST', headers: { connection: 'close', 'x-bridge-token': token, 'x-app-id': 'testapp' } },
      (res) => {
        let out = '';
        res.on('data', (c) => (out += c));
        res.on('end', () => resolve(JSON.parse(out)));
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}

beforeEach(async () => {
  const dir = path.join(os.tmpdir(), `cardmirror-live-e2e-${process.pid}`);
  await fs.mkdir(dir, { recursive: true });
  resetElectronStub(dir);
  bridge.resetExternalConsentForTests();
  bridge.consentGateForTests().setState({ policy: 'ask', apps: { testapp: 'allow' } });
  view = new EditorView(document.createElement('div'), {
    state: EditorState.create({
      doc: doc(head('hat', 1, 'Deterrence DA'), card(2, 'Arms sales', cite('Smith 24'), body(text('secret evidence')))),
      plugins: [...docPlugins(), liveWatchPlugin],
    }),
  });
  // The two IPC channels, as a structured clone each way.
  const win = makeMockWindow();
  let toRenderer: (req: unknown) => void = () => {};
  win.webContents.send = (channel, payload) => {
    if (channel === 'live:request') setTimeout(() => toRenderer(structuredClone(payload)), 0);
  };
  (window as any).electronAPI = {
    onLiveRequest: (h: any) => ((toRenderer = h), () => {}),
    sendLiveResult: (r: any) => setTimeout(() => (ipcListeners.get('live:result') ?? []).forEach((l) => l(null, structuredClone(r))), 0),
  };
  off = installLiveHost({
    viewForUid: (uid) => (uid === 'u1' ? view : null),
    docFor: () => ({ id: 'd-1', title: 'Speech 2NC.cmir' }),
    sessionFor: () => null,
  });
  bridge.setDocDirectory({
    listDocs: () => [{ uid: 'u1', filename: 'Speech 2NC.cmir', windowId: win.id }],
    ownerWindow: () => win as never,
    speechUid: () => 'u1',
  });
  await bridge.startFastPasteBridge();
});
afterEach(async () => {
  await bridge.stopFastPasteBridge();
  bridge.setDocDirectory(null);
  off();
  delete (window as any).electronAPI;
});

describe('live bridge, end to end', () => {
  it('watch, apply, and watch again', async () => {
    const first = await post('watch', {});
    expect(first.lines.map((l: any) => [l.kind, l.text, l.cite])).toEqual([['hat', 'Deterrence DA', undefined], ['tag', 'Arms sales', 'Smith 24']]);

    const call = { doc: first.doc.id, call: 'c-1', undo: true, changes: [{ do: 'insert', after: id(1), lines: [{ id: id(9), kind: 'analytic', text: 'New' }] }] };
    const done = await post('apply', call);
    expect(done).toMatchObject({ ok: true, made: [[{ id: id(9), kind: 'analytic', text: 'New' }]] });

    // Sent twice, done once.
    expect(await post('apply', call)).toEqual(done);
    expect(liveIds(view.state.doc)).toEqual([1, 9, 2]);

    // Its own change is not news.
    expect(await post('watch', { rev: done.rev, wait: 400 })).toEqual({ ok: true, rev: done.rev });

    // Yours is: a highlight changes one stamp.
    const next = post('watch', { rev: done.rev });
    const at = posOf(view.state.doc, 'secret');
    setTimeout(() => view.dispatch(view.state.tr.addMark(at, at + 6, schema.marks['highlight']!.create())), 50);
    const seen = await next;
    expect(seen.rev).toBeGreaterThan(done.rev);
    expect(seen.lines.map((l: any) => l.stamp === [first.lines[0], done.made[0][0], first.lines[1]].find((o: any) => o.id === l.id).stamp)).toEqual([true, true, false]);
    expect(JSON.stringify([first, done, seen])).not.toContain('evidence');

    // One undo for the highlight, one for the call.
    undo(view.state, (tr) => view.dispatch(tr));
    undo(view.state, (tr) => view.dispatch(tr));
    expect(liveIds(view.state.doc)).toEqual([1, 2]);
  });
});
