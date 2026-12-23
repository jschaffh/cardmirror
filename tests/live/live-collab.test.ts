// @vitest-environment jsdom
/** The live bridge in a co-edited doc: real CRDT peers, real undo manager. */
import { describe, expect, it } from 'vitest';
import type { EditorView } from 'prosemirror-view';
import { LoroUndoPlugin } from 'loro-prosemirror';
import { UndoManager, type LoroDoc } from 'loro-crdt';
import { createUndoGuard, type UndoGuard } from '../../src/editor/collab/undo-guard.js';
import { headingIdGuardPlugin } from '../../src/editor/heading-id-guard.js';
import { applyLive } from '../../src/editor/live/apply.js';
import { liveLines } from '../../src/editor/live/outline.js';
import { schema } from '../../src/schema/index.js';
import { createLoroPeers, settle, type LoroPeer } from '../collab/_loro-helpers.js';
import { analytic, body, card, doc, head, id, liveIds, posOf, text } from './_live-helpers.js';

async function rig() {
  (globalThis as { __CM_MOVABLE_LIST__?: boolean }).__CM_MOVABLE_LIST__ = true;
  const guards: UndoGuard[] = [];
  const views: EditorView[] = [];
  const peers = await createLoroPeers(
    doc(head('hat', 1, 'DA'), card(3, 'Arms', body(text('evidence'))), analytic(4, 'Signal')),
    2,
    (ldoc: LoroDoc) => {
      const um = new UndoManager(ldoc, { mergeInterval: 1000 });
      const i = guards.length;
      const g = createUndoGuard({ doc: ldoc, undoManager: um, getView: () => views[i] ?? null, onBlocked: () => {} });
      guards.push(g);
      return [headingIdGuardPlugin, LoroUndoPlugin({ doc: ldoc as never, undoManager: um }), g.plugin];
    },
  );
  peers.forEach((p) => views.push(p.view));
  await settle();
  const sync = async () => {
    for (let r = 0; r < 3; r++) {
      const blobs = peers.map((p) => p.exportAll());
      peers.forEach((p) => blobs.forEach((b) => p.import(b)));
      await settle();
    }
  };
  const undo = async (i: number) => {
    const v = views[i]!;
    guards[i]!.undo(v.state, (tr) => v.dispatch(tr), v);
    await settle(6);
    await sync();
  };
  return { a: peers[0] as LoroPeer, b: peers[1] as LoroPeer, sync, undo, end: () => peers.forEach((p) => p.destroy()) };
}
const partnerLine = { do: 'insert', after: id(3), lines: [{ id: id(20), kind: 'analytic', text: 'From a partner' }] };

describe('live bridge in a co-edited doc', () => {
  it('its changes reach the other computer, ids, cards and all', async () => {
    const r = await rig();
    const r1 = applyLive(r.a.view, [partnerLine, { do: 'move', ids: [id(3)], after: id(4) }], true);
    expect(r1.ok).toBe(true);
    await settle();
    await r.sync();
    expect(liveIds(r.b.doc())).toEqual([1, 20, 4, 3]);
    expect(liveLines(r.b.doc())).toEqual(liveLines(r.a.doc()));
    r.end();
  });

  it('undo passes over a change made with undo off, and takes back your own', async () => {
    const r = await rig();
    r.a.view.dispatch(r.a.view.state.tr.insertText('mine ', posOf(r.a.doc(), 'Signal')));
    await settle();
    applyLive(r.a.view, [partnerLine], false);
    await settle();
    await r.sync();
    await r.undo(0);
    expect(liveLines(r.a.doc()).map((l) => l.text)).toEqual(['DA', 'Arms', 'From a partner', 'Signal']);
    // Nothing is left to undo, so the partner's line is safe for good.
    await r.undo(0);
    expect(liveIds(r.a.doc())).toEqual([1, 3, 20, 4]);
    expect(r.a.doc().eq(r.b.doc())).toBe(true);
    r.end();
  });

  it('with undo on, one undo takes back the call and not what you typed before it', async () => {
    const r = await rig();
    r.a.view.dispatch(r.a.view.state.tr.insertText('mine ', posOf(r.a.doc(), 'Signal')));
    await settle();
    applyLive(r.a.view, [partnerLine], true);
    await settle();
    await r.undo(0);
    expect(liveLines(r.a.doc()).map((l) => l.text)).toEqual(['DA', 'Arms', 'mine Signal']);
    r.end();
  });

  it('a stamp is the same on both computers', async () => {
    const r = await rig();
    const at = posOf(r.a.doc(), 'evidence');
    r.a.view.dispatch(r.a.view.state.tr.addMark(at, at + 4, schema.marks['highlight']!.create({ color: 'cyan' })));
    await settle();
    await r.sync();
    expect(liveLines(r.b.doc())).toEqual(liveLines(r.a.doc()));
    r.end();
  });
});
