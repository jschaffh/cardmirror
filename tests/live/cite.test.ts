/** People give evidence the cite style too. It must not go out as a cite. */
import { describe, expect, it } from 'vitest';
import type { Node as PMNode } from 'prosemirror-model';
import { applyLive } from '../../src/editor/live/apply.js';
import { createShelf } from '../../src/editor/live/file-shelf.js';
import { liveLines } from '../../src/editor/live/outline.js';
import { serializeNative } from '../../src/native/index.js';
import { schema } from '../../src/schema/index.js';
import { body, card, cite, doc, head, id, stubView, text, zone } from './_live-helpers.js';

const styled = (t: string): PMNode => schema.nodes['cite_paragraph']!.create(null, [text(t, 'cite_mark')]);
const speech = (): PMNode =>
  doc(
    head('hat', 1, 'Link'),
    card(2, 'Plain', cite('Smith 24'), body(text('evidence'))),
    card(3, 'Evidence below', cite('Jones 25'), styled('leaked evidence')),
    card(4, 'Evidence beside', styled(`Lee 25 ${'leaked evidence '.repeat(50)}`)),
    card(5, 'No cite', body(text('evidence'))),
    zone(card(6, 'In a linked copy', cite('Kim 25'), styled('leaked evidence'))),
  );
const cites = (lines: readonly { cite?: string }[]) => lines.map((l) => l.cite);

describe('cites', () => {
  it('watch lists the citation, not evidence in the cite style', () => {
    const got = cites(liveLines(speech()));
    expect([...got.slice(0, 3), ...got.slice(4)]).toEqual([undefined, 'Smith 24', 'Jones 25', undefined, 'Kim 25']);
    expect(got[3]).toMatch(/^Lee 25 .*…$/);
    expect(got[3]!.length).toBeLessThanOrEqual(101);
  });

  it('watch, apply and outline all say the same', async () => {
    const shelf = createShelf();
    await shelf.open('f', serializeNative(speech()), 'cmir');
    const lines = await shelf.lines('f');
    expect(cites(lines)).toEqual(cites(liveLines(speech())));

    const { content, lines: count } = (await shelf.section('f', id(1)))!;
    const { view } = stubView(doc(head('pocket', 90, '2NC')));
    const ids = Array.from({ length: count }, (_, i) => id(20 + i));
    const fragment = schema.nodeFromJSON({ type: 'doc', content }).content;
    const r = applyLive(view, [{ do: 'insert', after: id(90), ref: 'r', ids }], true, new Map([['r', { content: fragment, lines: count }]]));
    expect(r.ok && cites(r.made[0]!)).toEqual(cites(lines));
  });

  it('a change to a cite still shows, and so does one to the evidence', () => {
    const was = liveLines(doc(card(1, 'T', cite('Smith 24'), styled('one'))))[0]!;
    const evidence = liveLines(doc(card(1, 'T', cite('Smith 24'), styled('two'))))[0]!;
    const cited = liveLines(doc(card(1, 'T', cite('Smith 25'), styled('one'))))[0]!;
    expect(evidence.cite).toBe(was.cite);
    expect(evidence.stamp).not.toBe(was.stamp);
    expect(cited.cite).toBe('Smith 25');
  });
});
