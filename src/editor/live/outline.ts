/**
 * The speech doc as a list of lines, for the live bridge
 * (reference-docs/live-bridge.md).
 *
 * A line is a pocket, hat, block, tag or analytic, together with the text
 * below it down to the next line. For a tag that is the rest of its card;
 * for a heading it is any loose text before the next line, never the cards
 * under it.
 *
 * Card text never leaves here. A line carries its own words, its cite, and
 * a stamp: a hash of everything it covers, highlighting included, which is
 * how the other side can tell a card was worked on without reading it.
 */

import type { Node as PMNode } from 'prosemirror-model';
import { HEADING_CONTAINER } from '../external-insert.js';
import { collectHeadings } from '../headings.js';
import { hashFragmentJSON } from '../transclusion.js';
import { shortCite } from './cite.js';

export interface LiveLine {
  id: string;
  kind: string;
  text: string;
  cite?: string;
  stamp: string;
}

/** A line's place in the doc. */
export interface OutlineLine {
  id: string | null;
  kind: string;
  text: string;
  cite: string | null;
  /** The heading node itself. */
  head: number;
  /** The line and the text below it: `[start, end)`. */
  start: number;
  end: number;
  /** Where something put after this line goes. The same as `end`, except in
   *  a linked copy, where it is after the whole copy: refreshing the copy
   *  would throw away anything put inside. */
  after: number;
}

export interface Outline {
  lines: OutlineLine[];
  /** Where something put at the top goes: before the first line, but after
   *  any text already above it. */
  top: number;
}

/** Blank lines at the very end belong to no line. They are where the caret
 *  waits in a new doc, so they stay last whatever is added above them. */
function contentEnd(doc: PMNode): number {
  let end = doc.content.size;
  for (let i = doc.childCount - 1; i >= 0; i--) {
    const node = doc.child(i);
    if (node.type.name !== 'paragraph' || node.content.size > 0) break;
    end -= node.nodeSize;
  }
  return end;
}

export function outlineOf(doc: PMNode, opts: { cites?: boolean } = {}): Outline {
  const heads = collectHeadings(doc, { skipCite: true });
  const lines = new Array<OutlineLine>(heads.length);
  // From the bottom up, so each line knows where the next one starts.
  let next = contentEnd(doc);
  let zone = { pos: -1, next: 0, after: 0 };
  for (let i = heads.length - 1; i >= 0; i--) {
    const h = heads[i]!;
    const start = HEADING_CONTAINER[h.type] ? h.pos - 1 : h.pos;
    let end = next;
    let after = next;
    if (h.zonePos === null) {
      next = start;
    } else {
      if (zone.pos !== h.zonePos) {
        const size = doc.nodeAt(h.zonePos)!.nodeSize;
        zone = { pos: h.zonePos, next: h.zonePos + size - 1, after: next };
      }
      end = zone.next;
      after = zone.after;
      zone.next = start;
      next = h.zonePos;
    }
    // A tag's card is the node around it.
    const cite = opts.cites && h.type === 'tag' ? shortCite(doc.nodeAt(h.pos - 1)!) : '';
    lines[i] = { id: h.id, kind: h.type, text: h.text, cite: cite || null, head: h.pos, start, end, after };
  }
  return { lines, top: next };
}

/** Nodes never change in place and an edit keeps every node it didn't touch,
 *  so after a keystroke only one card is hashed again. */
const nodeHashes = new WeakMap<PMNode, string>();

function nodeHash(node: PMNode): string {
  let hash = nodeHashes.get(node);
  if (hash === undefined) {
    // A heading's id says which line it is, not what it says.
    const { id: _id, ...attrs } = node.attrs;
    const parts: unknown[] = [];
    // A live view only mirrors lines that are elsewhere in the doc, so its
    // contents changing is not a change here.
    if (node.type.name !== 'self_ref') {
      node.forEach((child) => {
        parts.push(child.isText ? [child.text, marksOf(child)] : nodeHash(child));
      });
    }
    hash = hashFragmentJSON([node.type.name, attrs, marksOf(node), parts]);
    nodeHashes.set(node, hash);
  }
  return hash;
}

const marksOf = (node: PMNode): unknown[] => node.marks.map((m) => [m.type.name, m.attrs]);

/** One stamp per line of `outlineOf(doc).lines`. */
export function stampsOf(doc: PMNode, lines: readonly OutlineLine[]): string[] {
  const parts: string[][] = lines.map(() => []);
  let at = -1;
  const visit = (parent: PMNode, base: number): void => {
    parent.forEach((node, offset) => {
      const pos = base + offset;
      const following = lines[at + 1];
      if (following && node.type.name === 'transclusion_ref' && following.start > pos && following.start < pos + node.nodeSize) {
        visit(node, pos + 1);
        return;
      }
      if (following && following.start <= pos) at++;
      const line = lines[at];
      if (line && pos >= line.start && pos < line.end) parts[at]!.push(nodeHash(node));
    });
  };
  visit(doc, 0);
  return parts.map((p) => hashFragmentJSON(p));
}

/** Every line, in order, as the other side sees it. A heading with no id yet
 *  can't be named, so it waits until it has one. */
export function liveLines(doc: PMNode): LiveLine[] {
  const { lines } = outlineOf(doc, { cites: true });
  const stamps = stampsOf(doc, lines);
  return lines.flatMap((l, i) =>
    l.id === null
      ? []
      : [{ id: l.id, kind: l.kind, text: l.text, ...(l.cite ? { cite: l.cite } : {}), stamp: stamps[i]! }],
  );
}
