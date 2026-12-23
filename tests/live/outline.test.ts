import { describe, expect, it } from 'vitest';
import { EditorState } from 'prosemirror-state';
import { schema } from '../../src/schema/index.js';
import { liveLines } from '../../src/editor/live/outline.js';
import { analytic, body, card, cite, doc, head, id, para, posOf, text, zone } from './_live-helpers.js';

const speech = () =>
  doc(
    head('hat', 1, 'Deterrence DA'),
    head('block', 2, 'Link---Signaling'),
    card(3, 'Arms sales signal resolve', cite('Smith 24'), body(text('secret evidence text'))),
    analytic(4, 'Link is about signal'),
    card(5, 'Defensive arms signal too', cite('Jones 25'), body(text('another evidence text'))),
  );

const stamps = (d: ReturnType<typeof speech>) => liveLines(d).map((l) => l.stamp);
/** Which lines' stamps differ between two versions of a doc. */
const changed = (a: ReturnType<typeof speech>, b: ReturnType<typeof speech>) => {
  const was = stamps(a);
  return stamps(b).flatMap((s, i) => (s === was[i] ? [] : [i + 1]));
};
const edit = (d: ReturnType<typeof speech>, fn: (s: EditorState) => { doc: ReturnType<typeof speech> }) =>
  fn(EditorState.create({ doc: d })).doc;

describe('live lines', () => {
  it('lists every pocket, hat, block, tag and analytic in order', () => {
    const lines = liveLines(speech());
    expect(lines.map(({ stamp: _s, ...l }) => l)).toEqual([
      { id: id(1), kind: 'hat', text: 'Deterrence DA' },
      { id: id(2), kind: 'block', text: 'Link---Signaling' },
      { id: id(3), kind: 'tag', text: 'Arms sales signal resolve', cite: 'Smith 24' },
      { id: id(4), kind: 'analytic', text: 'Link is about signal' },
      { id: id(5), kind: 'tag', text: 'Defensive arms signal too', cite: 'Jones 25' },
    ]);
  });

  it('never carries card text', () => {
    expect(JSON.stringify(liveLines(speech()))).not.toContain('evidence text');
  });

  it('highlighting one word changes that card\'s stamp and no other', () => {
    const a = speech();
    const at = posOf(a, 'secret');
    const b = edit(a, (s) => s.tr.addMark(at, at + 6, schema.marks['highlight']!.create()));
    expect(changed(a, b)).toEqual([3]);
  });

  it('cutting text changes that card\'s stamp and no other', () => {
    const a = speech();
    const at = posOf(a, 'another');
    expect(changed(a, edit(a, (s) => s.tr.delete(at, at + 8)))).toEqual([5]);
  });

  it('is the same for the same content, whatever the ids', () => {
    const one = liveLines(doc(card(1, 'Tag', body(text('x')))))[0]!;
    const two = liveLines(doc(card(2, 'Tag', body(text('x')))))[0]!;
    expect(one.stamp).toBe(two.stamp);
  });

  it('counts loose text under a heading as part of that heading', () => {
    const a = doc(head('block', 1, 'Overview'), para('read slowly'), card(2, 'Tag'));
    const b = doc(head('block', 1, 'Overview'), para('read fast'), card(2, 'Tag'));
    expect(changed(a, b)).toEqual([1]);
  });

  it('ignores the blank line at the end of a doc', () => {
    expect(changed(doc(head('hat', 1, 'A')), doc(head('hat', 1, 'A'), para()))).toEqual([]);
  });

  it('lists lines inside a linked copy, each with its own stamp', () => {
    const a = doc(head('hat', 1, 'A'), zone(head('block', 2, 'B'), card(3, 'C', body(text('one')))), card(4, 'D'));
    const b = doc(head('hat', 1, 'A'), zone(head('block', 2, 'B'), card(3, 'C', body(text('two')))), card(4, 'D'));
    expect(liveLines(a).map((l) => l.text)).toEqual(['A', 'B', 'C', 'D']);
    expect(changed(a, b)).toEqual([3]);
  });

  it('a live view follows its source without changing the line above it', () => {
    const view = (t: string) =>
      schema.nodes['self_ref']!.createChecked({ source_heading_id: id(2) }, [
        schema.nodes['card']!.createChecked(null, [schema.nodes['tag']!.create(null, schema.text(t))]),
      ]);
    const a = doc(head('hat', 1, 'A'), view('mirrored'), card(2, 'mirrored'));
    const b = doc(head('hat', 1, 'A'), view('reworded'), card(2, 'reworded'));
    expect(liveLines(a).map((l) => l.id)).toEqual([id(1), id(2)]);
    expect(changed(a, b)).toEqual([2]);
  });

  it('rehashes only the card that changed', () => {
    const cards = Array.from({ length: 400 }, (_, i) => card(i + 1, `Tag ${i}`, body(text(`body ${i}`))));
    const a = doc(...cards);
    liveLines(a);
    const b = edit(a, (s) => s.tr.insertText('!', posOf(a, 'body 200')));
    let read = 0;
    b.forEach((node, _pos, i) => {
      const real = node.attrs;
      Object.defineProperty(node, 'attrs', {
        get: () => {
          if (b.child(i) !== a.child(i)) read++;
          else throw new Error(`card ${i} was hashed again`);
          return real;
        },
      });
    });
    expect(liveLines(b)).toHaveLength(400);
    expect(read).toBeGreaterThan(0);
  });
});
