import { describe, expect, it } from 'vitest';
import { TextSelection } from 'prosemirror-state';
import { undo, undoDepth } from 'prosemirror-history';
import type { EditorView } from 'prosemirror-view';
import { schema } from '../../src/schema/index.js';
import { applyLive } from '../../src/editor/live/apply.js';
import { liveLines } from '../../src/editor/live/outline.js';
import { PMD_READ_MODE_TOGGLE } from '../../src/editor/read-mode-plugin.js';
import { claimRegion } from '../../src/editor/ai/edit-coordinator.js';
import { analytic, body, card, cite, doc, head, id, para, posOf, shape, stubView, text, zone } from './_live-helpers.js';

const speech = () =>
  doc(
    head('hat', 1, 'Deterrence DA'),
    head('block', 2, 'Link'),
    card(3, 'Arms sales', cite('Smith 24'), body(text('evidence one'))),
    analytic(4, 'Two is about signal'),
    card(5, 'Defensive arms', cite('Jones 25'), body(text('evidence two'))),
  );
const stampOf = (view: EditorView, k: number) => liveLines(view.state.doc).find((l) => l.id === id(k))!.stamp;
const line = (k: number, kind: string, t: string, runs?: unknown) => ({ id: id(k), kind, text: t, ...(runs ? { runs } : {}) });

describe('apply: text', () => {
  it('replaces only the words that changed', () => {
    const { view } = stubView(
      doc(analytic(1, 'x', body(text('b'))), schema.nodes['analytic_unit']!.createChecked(null, [
        schema.nodes['analytic']!.create({ id: id(2) }, [text('2AC 1 ['), text('xxx', 'italic'), text('] No link')]),
      ])),
    );
    const r = applyLive(view, [{ do: 'text', id: id(2), was: '2AC 1 [xxx] No link', text: '2AC 2 [xxx] No link' }], true);
    expect(r).toEqual({ ok: true, made: [[]] });
    expect(shape(view.state.doc)[2]).toBe('analytic 2 2AC 2 [xxx] No link');
    expect(view.state.doc.nodeAt(posOf(view.state.doc, 'xxx'))!.marks.map((m) => m.type.name)).toEqual(['italic']);
  });

  it('refuses when the line reads differently now', () => {
    const { view, dispatched } = stubView(speech());
    expect(applyLive(view, [{ do: 'text', id: id(4), was: 'something else', text: 'new' }], true))
      .toEqual({ ok: false, error: 'changed', at: 0 });
    expect(dispatched).toHaveLength(0);
  });

  it('sets the formatting when runs come with it, even if no word changed', () => {
    const { view } = stubView(speech());
    const was = 'Two is about signal';
    applyLive(view, [{ do: 'text', id: id(4), was, text: was, runs: [[13, 19, 'u']] }], true);
    expect(view.state.doc.nodeAt(posOf(view.state.doc, 'signal'))!.marks.map((m) => m.type.name)).toEqual(['underline_direct']);
    applyLive(view, [{ do: 'text', id: id(4), was, text: was, runs: [] }], true);
    expect(view.state.doc.nodeAt(posOf(view.state.doc, 'signal'))!.marks).toEqual([]);
  });

  it('leaves formatting alone when no runs come', () => {
    const { view } = stubView(speech());
    const was = 'Two is about signal';
    applyLive(view, [{ do: 'text', id: id(4), was, text: was, runs: [[0, 3, 'b']] }], true);
    applyLive(view, [{ do: 'text', id: id(4), was, text: 'Two is about signals' }], true);
    expect(view.state.doc.nodeAt(posOf(view.state.doc, 'Two'))!.marks.map((m) => m.type.name)).toEqual(['bold']);
  });
});

describe('apply: insert', () => {
  it('puts lines after a line and the text below it, with the ids it was given', () => {
    const { view } = stubView(speech());
    const r = applyLive(view, [
      { do: 'insert', after: id(3), lines: [line(20, 'analytic', 'Link is about signal', [[14, 20, 'u']]), line(21, 'tag', 'New card')] },
    ], true);
    expect(shape(view.state.doc)).toEqual([
      'hat 1 Deterrence DA', 'block 2 Link',
      'tag 3 Arms sales', 'cite_paragraph Smith 24, professor', 'card_body evidence one',
      'analytic 20 Link is about signal', 'tag 21 New card',
      'analytic 4 Two is about signal',
      'tag 5 Defensive arms', 'cite_paragraph Jones 25, professor', 'card_body evidence two',
    ]);
    const lines = liveLines(view.state.doc);
    expect(r).toEqual({ ok: true, made: [lines.filter((l) => l.id === id(20) || l.id === id(21))] });
    const u = view.state.doc.nodeAt(posOf(view.state.doc, 'signal'))!;
    expect(u.marks.map((m) => m.type.name)).toEqual(['underline_direct']);
  });

  it('null is the top of the doc', () => {
    const { view } = stubView(speech());
    applyLive(view, [{ do: 'insert', after: null, lines: [line(20, 'pocket', 'Top')] }], true);
    expect(shape(view.state.doc)[0]).toBe('pocket 20 Top');
  });

  it('a heading\'s loose text stays under it', () => {
    const { view } = stubView(doc(head('block', 1, 'Overview'), para('read slowly'), card(2, 'Tag')));
    applyLive(view, [{ do: 'insert', after: id(1), lines: [line(20, 'analytic', 'New')] }], true);
    expect(shape(view.state.doc)).toEqual(['block 1 Overview', 'paragraph read slowly', 'analytic 20 New', 'tag 2 Tag']);
  });

  it('text above the first line stays above', () => {
    const { view } = stubView(doc(para('my notes'), head('hat', 1, 'A')));
    applyLive(view, [{ do: 'insert', after: null, lines: [line(20, 'hat', 'New')] }], true);
    expect(shape(view.state.doc)).toEqual(['paragraph my notes', 'hat 20 New', 'hat 1 A']);
  });

  it('fills a new speech doc without leaving a blank line in the middle', () => {
    for (const start of [doc(para()), doc(head('pocket', 1, '2NC'), para())]) {
      const first = start.childCount === 2 ? id(1) : null;
      const { view } = stubView(start, { caret: start.content.size - 1 });
      applyLive(view, [
        { do: 'insert', after: first, lines: [line(20, 'hat', 'DA')] },
        { do: 'insert', after: id(20), lines: [line(21, 'block', 'Link')] },
        { do: 'insert', after: id(21), lines: [line(22, 'tag', 'Card')] },
      ], true);
      const got = shape(view.state.doc);
      expect(got.slice(-4)).toEqual(['hat 20 DA', 'block 21 Link', 'tag 22 Card', 'card_body']);
      // The caret is still in that blank line.
      expect(view.state.selection.$head.parent.type.name).toBe('card_body');
      expect(view.state.selection.$head.parent.content.size).toBe(0);
    }
  });

  it('refuses an id the doc already has, and an anchor it does not', () => {
    const { view } = stubView(speech());
    expect(applyLive(view, [{ do: 'insert', after: id(1), lines: [line(5, 'tag', 'again')] }], true)).toEqual({ ok: false, error: 'changed', at: 0 });
    expect(applyLive(view, [{ do: 'insert', after: id(99), lines: [line(20, 'tag', 'x')] }], true)).toEqual({ ok: false, error: 'changed', at: 0 });
  });

  it('after a line in a linked copy means after the whole copy', () => {
    const { view } = stubView(doc(head('hat', 1, 'A'), zone(head('block', 2, 'B'), card(3, 'C')), card(4, 'D')));
    applyLive(view, [{ do: 'insert', after: id(2), lines: [line(20, 'tag', 'New')] }], true);
    expect(shape(view.state.doc)).toEqual(['hat 1 A', 'block 2 B', 'tag 3 C', 'tag 20 New', 'tag 4 D']);
    expect(view.state.doc.child(1).childCount).toBe(2);
  });
});

describe('apply: move', () => {
  it('a tag brings its whole card, highlighting and comments included', () => {
    const marked = schema.text('evidence one', [
      schema.marks['highlight']!.create(),
      schema.marks['comment_range']!.create({ threadId: 't1' }),
    ]);
    const { view } = stubView(doc(head('hat', 1, 'A'), card(3, 'Arms', cite('Smith 24'), body(marked)), analytic(4, 'x'), card(5, 'Last')));
    const was = stampOf(view, 3);
    expect(applyLive(view, [{ do: 'move', ids: [id(3)], after: id(5) }], true)).toEqual({ ok: true, made: [[]] });
    expect(shape(view.state.doc)).toEqual(['hat 1 A', 'analytic 4 x', 'tag 5 Last', 'tag 3 Arms', 'cite_paragraph Smith 24, professor', 'card_body evidence one']);
    expect(stampOf(view, 3)).toBe(was);
  });

  it('a heading does not bring the lines under it unless they are named', () => {
    const start = () => doc(head('hat', 1, 'A'), head('block', 2, 'B'), para('loose'), card(3, 'C'), head('hat', 4, 'D'));
    const alone = stubView(start()).view;
    applyLive(alone, [{ do: 'move', ids: [id(2)], after: id(4) }], true);
    expect(shape(alone.state.doc)).toEqual(['hat 1 A', 'tag 3 C', 'hat 4 D', 'block 2 B', 'paragraph loose']);
    const both = stubView(start()).view;
    applyLive(both, [{ do: 'move', ids: [id(2), id(3)], after: id(4) }], true);
    expect(shape(both.state.doc)).toEqual(['hat 1 A', 'hat 4 D', 'block 2 B', 'paragraph loose', 'tag 3 C']);
  });

  it('moves up and to the top', () => {
    const { view } = stubView(speech());
    applyLive(view, [{ do: 'move', ids: [id(5), id(4)], after: null }], true);
    expect(liveLines(view.state.doc).map((l) => l.id)).toEqual([5, 4, 1, 2, 3].map(id));
  });

  it('keeps the caret in the card it moves', () => {
    const d = speech();
    const { view } = stubView(d, { caret: posOf(d, 'evidence two') + 4 });
    applyLive(view, [{ do: 'move', ids: [id(5)], after: id(1) }], true);
    const { $head } = view.state.selection;
    expect($head.parent.textContent).toBe('evidence two');
    expect($head.parentOffset).toBe(4);
  });

  it('refuses a line that is gone, and moving a line after itself', () => {
    const { view } = stubView(speech());
    expect(applyLive(view, [{ do: 'move', ids: [id(3), id(99)], after: id(1) }], true)).toEqual({ ok: false, error: 'changed', at: 0 });
    expect(applyLive(view, [{ do: 'move', ids: [id(3)], after: id(3) }], true)).toEqual({ ok: false, error: 'bad-request', at: 0 });
  });
});

describe('apply: remove', () => {
  it('takes the line and the text below it', () => {
    const { view } = stubView(speech());
    applyLive(view, [{ do: 'remove', id: id(3), stamp: stampOf(view, 3) }, { do: 'remove', id: id(2) }], true);
    expect(shape(view.state.doc)).toEqual(['hat 1 Deterrence DA', 'analytic 4 Two is about signal', 'tag 5 Defensive arms', 'cite_paragraph Jones 25, professor', 'card_body evidence two']);
  });

  it('refuses when the card was worked on since', () => {
    const { view } = stubView(speech());
    const was = stampOf(view, 3);
    const at = posOf(view.state.doc, 'evidence one');
    view.dispatch(view.state.tr.addMark(at, at + 8, schema.marks['highlight']!.create()));
    expect(applyLive(view, [{ do: 'remove', id: id(3), stamp: was }], true)).toEqual({ ok: false, error: 'changed', at: 0 });
    expect(liveLines(view.state.doc)).toHaveLength(5);
  });

  it('of two lines with one id, takes the one whose stamp it was given', () => {
    // Two copies of one line can meet after a dropped connection.
    const { view } = stubView(doc(card(1, 'Same', body(text('full card'))), card(1, 'Same')));
    const [, bare] = liveLines(view.state.doc);
    applyLive(view, [{ do: 'remove', id: id(1), stamp: bare!.stamp }], true);
    expect(shape(view.state.doc)).toEqual(['tag 1 Same', 'card_body full card']);
  });

  it('leaves a line to type on when nothing is left', () => {
    const { view } = stubView(doc(card(1, 'Only')));
    applyLive(view, [{ do: 'remove', id: id(1) }], true);
    expect(shape(view.state.doc)).toEqual(['paragraph']);
  });
});

describe('apply: the whole call', () => {
  const mixed = [
    { do: 'text', id: id(4), was: 'Two is about signal', text: 'Two is about resolve' },
    { do: 'insert', after: id(4), lines: [line(20, 'analytic', 'New')] },
    { do: 'move', ids: [id(3)], after: id(20) },
    { do: 'remove', id: id(5) },
  ];

  it('is one transaction and one undo step', () => {
    const { view, dispatched } = stubView(speech());
    const before = view.state.doc;
    const r = applyLive(view, mixed, true);
    expect(r.ok && r.made.map((m) => m.length)).toEqual([0, 1, 0, 0]);
    expect(dispatched).toHaveLength(1);
    expect(liveLines(view.state.doc).map((l) => l.id)).toEqual([1, 2, 4, 20, 3].map(id));
    undo(view.state, (tr) => view.dispatch(tr));
    expect(view.state.doc.eq(before)).toBe(true);
  });

  it('does not join the step you just typed', () => {
    const { view } = stubView(speech());
    const at = posOf(view.state.doc, 'signal') + 6;
    view.dispatch(view.state.tr.insertText('!', at));
    applyLive(view, [{ do: 'text', id: id(4), was: 'Two is about signal!', text: 'Two is about signal!?' }], true);
    undo(view.state, (tr) => view.dispatch(tr));
    expect(shape(view.state.doc)[5]).toBe('analytic 4 Two is about signal!');
  });

  it('changes nothing when any change is refused, and says which', () => {
    const { view, dispatched } = stubView(speech());
    expect(applyLive(view, [...mixed, { do: 'remove', id: id(99) }], true)).toEqual({ ok: false, error: 'changed', at: 4 });
    expect(dispatched).toHaveLength(0);
  });

  it('undo false stays off the undo stack, in a shared doc too', () => {
    const { view, dispatched } = stubView(speech());
    view.dispatch(view.state.tr.insertText('mine ', posOf(view.state.doc, 'Two')));
    applyLive(view, [{ do: 'insert', after: id(1), lines: [line(20, 'tag', 'Partner')] }], false);
    expect(undoDepth(view.state)).toBe(1);
    // What the co-editing undo manager leaves out (see live-collab.test.ts).
    expect(dispatched[1]!.getMeta('cmCommitOrigin')).toBe('cm-undo-skip');
    undo(view.state, (tr) => view.dispatch(tr));
    expect(liveLines(view.state.doc).map((l) => l.text)).toContain('Partner');
    expect(liveLines(view.state.doc).map((l) => l.text)).toContain('Two is about signal');
  });

  it('never moves the caret, and never asks to scroll', () => {
    const d = speech();
    const { view, dispatched } = stubView(d);
    const sel = TextSelection.create(d, posOf(d, 'signal'), posOf(d, 'signal') + 6);
    view.dispatch(view.state.tr.setSelection(sel));
    applyLive(view, [
      { do: 'insert', after: id(1), lines: [line(20, 'tag', 'Above')] },
      { do: 'move', ids: [id(5)], after: id(1) },
      { do: 'remove', id: id(3) },
    ], true);
    const { from, to } = view.state.selection;
    expect(view.state.doc.textBetween(from, to)).toBe('signal');
    expect(dispatched[1]!.scrolledIntoView).toBe(false);
  });

  it('keeps the bold you turned on but have not typed with yet', () => {
    const d = speech();
    const { view } = stubView(d, { caret: posOf(d, 'signal') });
    view.dispatch(view.state.tr.setStoredMarks([schema.marks['bold']!.create()]));
    applyLive(view, [{ do: 'insert', after: id(1), lines: [line(20, 'tag', 'Above')] }], true);
    expect(view.state.storedMarks?.map((m) => m.type.name)).toEqual(['bold']);
  });

  it('refuses while the doc is locked', () => {
    const reading = stubView(speech()).view;
    reading.dispatch(reading.state.tr.setMeta(PMD_READ_MODE_TOGGLE, true));
    expect(applyLive(reading, mixed, true)).toEqual({ ok: false, error: 'locked' });
    const leased = stubView(speech()).view;
    const at = posOf(leased.state.doc, 'signal');
    claimRegion(leased, { from: at, to: at + 5 }, { label: 'test' });
    expect(applyLive(leased, [mixed[0]!], true)).toEqual({ ok: false, error: 'locked' });
  });

  it.each([
    ['no such change', { do: 'paint', id: id(1) }],
    ['a block from a file, which is not built yet', { do: 'insert', after: id(1), ref: 'cmref1.x', ids: [id(20)] }],
    ['an id that is not a UUID', { do: 'insert', after: null, lines: [{ id: 'h20', kind: 'tag', text: 'x' }] }],
    ['a kind that is not a line', { do: 'insert', after: null, lines: [line(20, 'card_body', 'x')] }],
    ['two lines in one', { do: 'insert', after: null, lines: [line(20, 'tag', 'x\ny')] }],
    ['empty text', { do: 'text', id: id(4), was: 'Two is about signal', text: '' }],
    ['a missing after', { do: 'insert', lines: [line(20, 'tag', 'x')] }],
    ['runs that are not ranges', { do: 'insert', after: null, lines: [line(20, 'tag', 'x', ['b'])] }],
    ['null', null],
  ])('refuses %s as a bad request', (_name, change) => {
    const { view, dispatched } = stubView(speech());
    expect(applyLive(view, [change], true)).toEqual({ ok: false, error: 'bad-request', at: 0 });
    expect(dispatched).toHaveLength(0);
  });

  it('keeps runs inside the text and skips kinds it does not know', () => {
    const { view } = stubView(speech());
    const r = applyLive(view, [{ do: 'insert', after: null, lines: [line(20, 'tag', 'abc', [[1, 99, 'i'], [0, 1, 'z']])] }], true);
    expect(r.ok).toBe(true);
    expect(view.state.doc.nodeAt(posOf(view.state.doc, 'bc'))!.marks.map((m) => m.type.name)).toEqual(['italic']);
  });
});
