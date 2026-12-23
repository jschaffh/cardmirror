/**
 * Turns a list of changes from another app into one transaction, for the
 * live bridge (reference-docs/live-bridge.md).
 *
 * All of the changes happen or none do. Each one is checked against what the
 * other app believed when it sent it, so a line you have reworded, worked on
 * or deleted in the meantime is never written over.
 *
 * Silent, like `/replace`: no focus, no scrolling, and the caret stays in
 * the words it was in, even when their card moves.
 */

import type { Node as PMNode } from 'prosemirror-model';
import { Fragment } from 'prosemirror-model';
import { EditorState, NodeSelection, TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { closeHistory } from 'prosemirror-history';
import { HEADING_CONTAINER } from '../external-insert.js';
import { buildExternalReplaceTransaction } from '../external-replace.js';
import { readModePlugin } from '../read-mode-plugin.js';
import { readerViewPlugin } from '../reader-view.js';
import { rewriteHeadingIdsInFragment } from '../transclusion.js';
import type { Block } from './files.js';
import { liveLines, outlineOf, stampsOf, type LiveLine, type Outline, type OutlineLine } from './outline.js';

/** Why a change can't be made. */
type Refusal = 'changed' | 'bad-request' | 'stale-ref' | 'files-disabled';
export type LiveError = Refusal | 'locked' | 'internal';
export type ApplyResult =
  | { ok: true; made: LiveLine[][] }
  | { ok: false; error: LiveError; at?: number };

/** Kept out of the co-editing undo stack. The same string as
 *  `UNDO_SKIP_ORIGIN` in collab/undo-guard.ts, which can't be imported here:
 *  it loads the co-editing engine. tests/live/live-collab.test.ts checks the
 *  two agree. */
const UNDO_SKIP_ORIGIN = 'cm-undo-skip';

const MAX_TEXT = 8 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const RUN_MARKS: Record<string, string> = { b: 'bold', i: 'italic', u: 'underline_direct' };

type Raw = Record<string, unknown>;
type Run = [from: number, to: number, mark: string];

/** Thrown while building; nothing has reached the doc yet. */
class Refused extends Error {
  constructor(readonly code: Refusal) {
    super(code);
  }
}
const bad = (): never => {
  throw new Refused('bad-request');
};
const gone = (): never => {
  throw new Refused('changed');
};

const str = (v: unknown): string => (typeof v === 'string' ? v : bad());
/** One line of words: what a heading can hold. */
const words = (v: unknown): string => {
  const s = str(v);
  return s.length === 0 || s.length > MAX_TEXT || /[\r\n]/.test(s) ? bad() : s;
};
const list = (v: unknown): unknown[] => (Array.isArray(v) && v.length > 0 ? v : bad());
const after = (v: unknown): string | null => (v === null ? null : str(v));

function runsOf(v: unknown): Run[] | null {
  if (v === undefined) return null;
  if (!Array.isArray(v)) return bad();
  return v.map((r: unknown) =>
    Array.isArray(r) && Number.isInteger(r[0]) && Number.isInteger(r[1]) && typeof r[2] === 'string'
      ? [r[0], r[1], r[2]]
      : bad(),
  );
}

/** Make a line's bold, italic and underline exactly `runs`. Kinds the line
 *  can't hold are skipped, and so are ones this version doesn't know. */
function setRuns(tr: Transaction, head: number, runs: Run[]): void {
  const node = tr.doc.nodeAt(head)!;
  // Where each character sits: an image or a footnote takes up a position
  // but no character.
  const at: number[] = [];
  node.forEach((child, offset) => {
    for (let i = 0; child.isText && i < child.text!.length; i++) at.push(head + 1 + offset + i);
  });
  for (const [key, name] of Object.entries(RUN_MARKS)) {
    const type = node.type.schema.marks[name];
    if (!type || !node.type.allowsMarkType(type)) continue;
    const want = at.map((_, i) => runs.some(([from, to, k]) => k === key && i >= from && i < to));
    at.forEach((pos, i) => {
      const has = type.isInSet(tr.doc.nodeAt(pos)!.marks) !== undefined;
      if (want[i] && !has) tr.addMark(pos, pos + 1, type.create());
      if (!want[i] && has) tr.removeMark(pos, pos + 1, type);
    });
  }
}

function find(outline: Outline, id: string): OutlineLine {
  return outline.lines.find((l) => l.id === id) ?? gone();
}
const placeAfter = (outline: Outline, id: string | null): number =>
  id === null ? outline.top : find(outline, id).after;

function changeText(tr: Transaction, c: Raw): void {
  const [id, was, text, runs] = [str(c['id']), str(c['was']), words(c['text']), runsOf(c['runs'])];
  const line = outlineOf(tr.doc).lines.find((l) => l.id === id && l.text === was) ?? gone();
  const from = line.head + 1;
  // The rule `/replace` follows: only the words that differ are touched, so
  // formatting, comments and links on the rest survive.
  const edit = buildExternalReplaceTransaction(EditorState.create({ doc: tr.doc }), {
    from,
    to: from + tr.doc.nodeAt(line.head)!.content.size,
    text,
  });
  for (const step of (edit ?? bad()).steps) tr.step(step);
  if (runs) setRuns(tr, line.head, runs);
}

function insertLines(tr: Transaction, c: Raw): string[] {
  const anchor = after(c['after']);
  const { schema } = tr.doc.type;
  const wanted = list(c['lines']).map((raw) => {
    const l = (raw ?? bad()) as Raw;
    const [id, kind, text] = [str(l['id']), str(l['kind']), words(l['text'])];
    if (!UUID.test(id) || !Object.hasOwn(HEADING_CONTAINER, kind)) bad();
    return { id, kind, text, runs: runsOf(l['runs']) };
  });
  const outline = outlineOf(tr.doc);
  const taken = new Set(outline.lines.map((l) => l.id));
  let at = placeAfter(outline, anchor);
  for (const { id, kind, text, runs } of wanted) {
    if (taken.has(id)) gone();
    taken.add(id);
    const heading = schema.nodes[kind]!.create({ id }, schema.text(text));
    const container = HEADING_CONTAINER[kind];
    const node = container ? schema.nodes[container]!.create(null, heading) : heading;
    tr.insert(at, node);
    if (runs) setRuns(tr, container ? at + 1 : at, runs);
    at += node.nodeSize;
  }
  return wanted.map((l) => l.id);
}

/** A block from a file, already read: `blocks` has what each `ref` names. */
function insertBlock(tr: Transaction, c: Raw, blocks: ReadonlyMap<string, Block>): string[] {
  const anchor = after(c['after']);
  const ids = list(c['ids']).map(str);
  if (!ids.every((id) => UUID.test(id)) || c['lines'] !== undefined) bad();
  const block = blocks.get(str(c['ref'])) ?? bad();
  if (typeof block === 'string') throw new Refused(block);
  // The file has changed since it was listed. Going on would put the ids, and
  // whatever the other app keeps with them, on the wrong cards.
  if (ids.length !== block.lines) throw new Refused('stale-ref');
  const outline = outlineOf(tr.doc);
  const taken = new Set(outline.lines.map((l) => l.id));
  for (const id of ids) {
    if (taken.has(id)) gone();
    taken.add(id);
  }
  let next = 0;
  tr.insert(placeAfter(outline, anchor), rewriteHeadingIdsInFragment(block.content, () => ids[next++]!));
  return ids;
}

function moveLines(tr: Transaction, c: Raw): void {
  const ids = list(c['ids']).map(str);
  const anchor = after(c['after']);
  if (new Set(ids).size < ids.length || (anchor !== null && ids.includes(anchor))) bad();
  const outline = outlineOf(tr.doc);
  const lines = ids.map((id) => find(outline, id));
  const first = placeAfter(outline, anchor);
  if (lines.every((l, i) => l.start === (i === 0 ? first : lines[i - 1]!.end))) return; // already there

  const { selection } = tr;
  const steps = tr.steps.length;
  let content = Fragment.empty;
  const pieces = lines.map(({ start, end }) => {
    const offset = content.size;
    content = content.append(tr.doc.slice(start, end).content);
    return { start, end, offset };
  });
  for (const { start, end } of [...pieces].sort((a, b) => b.start - a.start)) tr.delete(start, end);
  const at = placeAfter(outlineOf(tr.doc), anchor);
  tr.insert(at, content);

  // The caret goes with its words.
  const map = (pos: number): number => {
    const piece = pieces.find((p) => pos >= p.start && pos < p.end);
    return piece ? at + piece.offset + pos - piece.start : tr.mapping.slice(steps).map(pos);
  };
  if (selection instanceof TextSelection) {
    tr.setSelection(TextSelection.create(tr.doc, map(selection.anchor), map(selection.head)));
  } else if (selection instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, map(selection.from)));
  }
}

function removeLine(tr: Transaction, c: Raw): void {
  const id = str(c['id']);
  const stamp = c['stamp'] === undefined ? null : str(c['stamp']);
  const { lines } = outlineOf(tr.doc);
  const stamps = stamp === null ? null : stampsOf(tr.doc, lines);
  // Two copies of one line can meet after a dropped connection. The stamp
  // says which one to take; if they are the same, take the later one.
  const line = lines.findLast((l, i) => l.id === id && (!stamps || stamps[i] === stamp)) ?? gone();
  tr.delete(line.start, line.end);
  if (tr.doc.childCount === 0) tr.insert(0, tr.doc.type.schema.nodes['paragraph']!.create());
}

/** The transaction for `changes`, and the ids each one adds. */
function build(
  tr: Transaction,
  changes: readonly unknown[],
  blocks: ReadonlyMap<string, Block>,
): string[][] | { error: Refusal; at: number } {
  const made: string[][] = [];
  for (const [at, raw] of changes.entries()) {
    try {
      const c = (raw ?? bad()) as Raw;
      let ids: string[] = [];
      if (c['do'] === 'text') changeText(tr, c);
      else if (c['do'] === 'insert') ids = c['ref'] === undefined ? insertLines(tr, c) : insertBlock(tr, c, blocks);
      else if (c['do'] === 'move') moveLines(tr, c);
      else if (c['do'] === 'remove') removeLine(tr, c);
      else bad();
      made.push(ids);
    } catch (err) {
      if (err instanceof Refused) return { error: err.code, at };
      throw err;
    }
  }
  return made;
}

/** Read mode and the reading view refuse every edit. */
export function isLocked(view: EditorView): boolean {
  return (
    !view.editable ||
    readModePlugin.getState(view.state)?.on === true ||
    readerViewPlugin.getState(view.state)?.on === true
  );
}

/** The blocks from files that `changes` need, to be read before `applyLive`:
 *  once it starts, nothing else can touch the doc until it is done. */
export function refsIn(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((c: Raw | null) => (c?.['do'] === 'insert' && typeof c['ref'] === 'string' ? [c['ref']] : []));
}

/** Make `changes` in `view`'s doc. With `undoable` they are one undo step;
 *  without it, undo passes over them. */
export function applyLive(
  view: EditorView,
  changes: unknown,
  undoable: boolean,
  blocks: ReadonlyMap<string, Block> = new Map(),
): ApplyResult {
  if (!Array.isArray(changes)) return { ok: false, error: 'bad-request' };
  if (isLocked(view)) return { ok: false, error: 'locked' };
  const before = view.state.doc;
  const tr = view.state.tr;
  const ids = build(tr, changes, blocks);
  if (!Array.isArray(ids)) return { ok: false, ...ids };

  if (tr.docChanged) {
    if (undoable) closeHistory(tr);
    else tr.setMeta('addToHistory', false).setMeta('cmCommitOrigin', UNDO_SKIP_ORIGIN);
    // An edit clears the formatting you've turned on but not typed with yet.
    if (view.state.storedMarks) tr.setStoredMarks(view.state.storedMarks);
    // Once, through the view: undo, autosave and co-editing hang off it.
    view.dispatch(tr);
    // An AI edit in progress locks its own part of the doc, and drops this.
    if (view.state.doc === before) return { ok: false, error: 'locked' };
  }

  const lines = new Map(liveLines(view.state.doc).map((l) => [l.id, l]));
  const made = ids.map((of) => of.flatMap((id) => lines.get(id) ?? []));
  // The lines are in, but not under the ids they were given, so the caller
  // must read the doc again rather than trust its own list.
  if (made.some((m, i) => m.length < ids[i]!.length)) return { ok: false, error: 'internal' };
  return { ok: true, made };
}
