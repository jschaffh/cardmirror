// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import type { Node as PMNode } from 'prosemirror-model';
import { installLiveHost } from '../../src/editor/live/live-host.js';
import { liveWatchPlugin } from '../../src/editor/live/watch-plugin.js';
import { parseSourceToken } from '../../src/editor/plugin-source-token.js';
import { PMD_READ_MODE_TOGGLE } from '../../src/editor/read-mode-plugin.js';
import { markSyncOrigin } from '../../src/editor/sync-origin.js';
import { schema } from '../../src/schema/index.js';
import { analytic, body, card, cite, doc, docPlugins, head, id, liveIds, posOf, text } from './_live-helpers.js';

const speech = () =>
  doc(
    head('hat', 1, 'Deterrence DA'),
    card(3, 'Arms sales', cite('Smith 24'), body(text('secret evidence'))),
    analytic(4, 'Two is about signal'),
  );

let send: (req: any) => void;
let sent: any[];
let views: Map<string, EditorView>;
let access: { roomId: string; canEdit: boolean } | null;

function open(uid: string, d: PMNode): EditorView {
  const view = new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc: d, plugins: [...docPlugins(), liveWatchPlugin] }),
  });
  views.set(uid, view);
  return view;
}
const type = (view: EditorView, t: string) => view.dispatch(view.state.tr.insertText(t, posOf(view.state.doc, 'signal')));

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  views = new Map();
  access = null;
  (window as any).electronAPI = {
    onLiveRequest: (h: any) => ((send = h), () => {}),
    sendLiveResult: (r: any) => sent.push(r),
  };
  installLiveHost({
    viewForUid: (uid) => views.get(uid) ?? null,
    docFor: (uid) => ({ id: `doc-${uid}`, title: 'Speech 2NC.cmir' }),
    sessionFor: () => access,
  });
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as any).electronAPI;
});

describe('live host: watch', () => {
  it('describes the doc at once', () => {
    open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    expect(sent).toHaveLength(1);
    const { requestId, digest, doc: d, lines } = sent[0];
    expect(requestId).toBe('r1');
    expect(typeof digest).toBe('string');
    expect(d).toEqual({ id: 'doc-u1', locked: false, roomId: null });
    expect(lines.map((l: any) => [l.id, l.kind, l.text, l.cite])).toEqual([
      [id(1), 'hat', 'Deterrence DA', undefined],
      [id(3), 'tag', 'Arms sales', 'Smith 24'],
      [id(4), 'analytic', 'Two is about signal', undefined],
    ]);
  });

  it('gives each line a source token the old routes understand, with no card text in it', () => {
    open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    expect(parseSourceToken(sent[0].lines[1].source)).toEqual({
      docId: 'doc-u1', docTitle: 'Speech 2NC.cmir', headingId: id(3), scopeId: id(3), anchor: null,
    });
    const everything = JSON.stringify(sent) + sent[0].lines.map((l: any) => atob(l.source.split('.')[1])).join();
    expect(everything).not.toContain('secret');
  });

  it('holds while nothing has changed, then answers a burst of typing once', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: sent[0].digest });
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 8; i++) {
      type(view, 'x');
      vi.advanceTimersByTime(200);
    }
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(49);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].lines[2].text).toBe('Two is about xxxxxxxxsignal');
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(2);
  });

  it('a new watch in the middle of typing waits for the pause too', () => {
    const view = open('u1', speech());
    type(view, 'x');
    vi.advanceTimersByTime(100);
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(150);
    expect(sent).toHaveLength(1);
  });

  it('keeps holding when a change was undone before the pause', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: sent[0].digest });
    type(view, 'x');
    const at = posOf(view.state.doc, 'xsignal');
    view.dispatch(view.state.tr.delete(at, at + 1));
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(1);
  });

  it('runs no timer when nobody is watching', () => {
    const view = open('u1', speech());
    type(view, 'x');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('answers what it has when the wait is over, even mid-burst', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    const { digest } = sent[0];
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: digest });
    send({ requestId: 'r2', op: 'flush' });
    expect(sent[1]).toEqual({ requestId: 'r2', same: true });
    send({ requestId: 'r3', op: 'watch', uid: 'u1', since: digest });
    type(view, 'x');
    send({ requestId: 'r3', op: 'flush' });
    expect(sent[2].lines[2].text).toBe('Two is about xsignal');
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(3);
  });

  it('forgets a canceled watch', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: sent[0].digest });
    send({ requestId: 'r2', op: 'cancel' });
    type(view, 'x');
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(1);
  });

  it('counts a co-editor\'s change', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: sent[0].digest });
    view.dispatch(markSyncOrigin(view.state.tr.insertText('theirs ', posOf(view.state.doc, 'signal'))));
    vi.advanceTimersByTime(250);
    expect(sent[1].lines[2].text).toBe('Two is about theirs signal');
  });

  it('says when the doc is locked, and answers when that changes', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: sent[0].digest });
    view.dispatch(view.state.tr.setMeta(PMD_READ_MODE_TOGGLE, true));
    vi.advanceTimersByTime(250);
    expect(sent[1].doc.locked).toBe(true);
  });

  it('passes on the room, and a view-only co-editor is locked', () => {
    open('u1', speech());
    access = { roomId: 'room-9', canEdit: false };
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    expect(sent[0].doc).toEqual({ id: 'doc-u1', locked: true, roomId: 'room-9' });
  });

  it('says so when the doc is not in this window', () => {
    send({ requestId: 'r1', op: 'watch', uid: 'elsewhere', since: null });
    expect(sent).toEqual([{ requestId: 'r1', error: 'not-mine' }]);
  });
});

describe('live host: apply', () => {
  const change = { do: 'insert', after: id(1), lines: [{ id: id(20), kind: 'tag', text: 'New' }] };

  it('makes the changes, and says what the doc was and is', () => {
    const view = open('u1', speech());
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'apply', uid: 'u1', doc: 'doc-u1', undo: true, changes: [change] });
    expect(sent[1].before).toBe(sent[0].digest);
    expect(sent[1].digest).not.toBe(sent[0].digest);
    expect(sent[1].made).toHaveLength(1);
    expect(sent[1].made[0][0]).toMatchObject({ id: id(20), kind: 'tag', text: 'New' });
    expect(parseSourceToken(sent[1].made[0][0].source)!.headingId).toBe(id(20));
    expect(liveIds(view.state.doc)).toEqual([1, 20, 3, 4]);
    // The same digest `watch` would now report.
    vi.advanceTimersByTime(250);
    send({ requestId: 'r3', op: 'watch', uid: 'u1', since: null });
    expect(sent[2].digest).toBe(sent[1].digest);
  });

  it('refuses another doc, a locked doc and a bad change', () => {
    const view = open('u1', speech());
    const apply = (extra: object) =>
      send({ requestId: 'r', op: 'apply', uid: 'u1', doc: 'doc-u1', undo: true, changes: [change], ...extra });
    apply({ doc: 'doc-u2' });
    apply({ changes: [change, { do: 'remove', id: id(99) }] });
    apply({ changes: 'nonsense' });
    access = { roomId: 'room-9', canEdit: false };
    apply({});
    expect(sent.map((s) => [s.error, s.at])).toEqual([
      ['wrong-doc', undefined], ['changed', 1], ['bad-request', undefined], ['locked', undefined],
    ]);
    expect(liveIds(view.state.doc)).toEqual([1, 3, 4]);
  });

  it('answers even when the edit throws', () => {
    const view = open('u1', speech());
    vi.spyOn(view, 'dispatch').mockImplementation(() => {
      throw new Error('boom');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    send({ requestId: 'r1', op: 'apply', uid: 'u1', doc: 'doc-u1', undo: true, changes: [change] });
    expect(sent).toEqual([{ requestId: 'r1', error: 'internal' }]);
  });

  it('takes no focus and moves no scroll', () => {
    const view = open('u1', speech());
    const focus = vi.spyOn(view, 'focus');
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    send({ requestId: 'r1', op: 'apply', uid: 'u1', doc: 'doc-u1', undo: true, changes: [change] });
    expect(focus).not.toHaveBeenCalled();
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe('live host: typing', () => {
  it('costs a keystroke nothing that grows with the doc', () => {
    const d = doc(...Array.from({ length: 2000 }, (_, i) => card(i + 1, `Tag ${i}`, body(schema.text('words '.repeat(200))))));
    const view = open('u1', d);
    send({ requestId: 'r1', op: 'watch', uid: 'u1', since: null });
    send({ requestId: 'r2', op: 'watch', uid: 'u1', since: sent[0].digest });
    const walk = vi.spyOn(Object.getPrototypeOf(view.state.doc), 'descendants');
    const plugin = liveWatchPlugin.spec.view!(view);
    const prev = view.state;
    const next = prev.apply(prev.tr.insertText('x', 3));
    walk.mockClear();
    for (let i = 0; i < 100; i++) plugin.update!({ ...view, state: next } as never, prev);
    expect(walk).not.toHaveBeenCalled();
  });
});
