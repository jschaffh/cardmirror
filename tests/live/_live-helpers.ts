/** Shared builders for the live-bridge tests: small speech docs, and a stub
 *  view running the plugins that rewrite documents behind an edit. */
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection, type Plugin, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { history } from 'prosemirror-history';
import { schema } from '../../src/schema/index.js';
import { readModePlugin } from '../../src/editor/read-mode-plugin.js';
import { readerViewPlugin } from '../../src/editor/reader-view.js';
import { commentsPlugin } from '../../src/editor/comments-plugin.js';
import { commentGuardPlugin } from '../../src/editor/comment-guard.js';
import { editCoordinatorPlugin } from '../../src/editor/ai/edit-coordinator.js';
import { transclusionEmptyZoneReaper } from '../../src/editor/transclusion-selection-guard.js';
import { containerIntegrityPlugin } from '../../src/editor/container-integrity-plugin.js';
import { absorbPlugin } from '../../src/editor/absorb-plugin.js';
import { citeClassifierPlugin } from '../../src/editor/cite-classifier-plugin.js';
import { namedStyleNormalizerPlugin } from '../../src/editor/named-style-normalizer-plugin.js';
import { headingIdGuardPlugin } from '../../src/editor/heading-id-guard.js';

const n = schema.nodes;

/** A heading id that reads as `h7` in a failure but is a legal UUID. */
export function id(k: number): string {
  return `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
}

export const text = (t: string, ...marks: string[]): PMNode =>
  schema.text(t, marks.map((m) => schema.marks[m]!.create()));
export const head = (kind: 'pocket' | 'hat' | 'block', k: number, t: string): PMNode =>
  n[kind]!.create({ id: id(k) }, t ? schema.text(t) : null);
export const para = (t = ''): PMNode => n['paragraph']!.create(null, t ? schema.text(t) : null);
export const body = (...content: PMNode[]): PMNode => n['card_body']!.create(null, content);
export const card = (k: number, t: string, ...rest: PMNode[]): PMNode =>
  n['card']!.createChecked(null, [n['tag']!.create({ id: id(k) }, schema.text(t)), ...rest]);
export const cite = (name: string, rest = ', professor'): PMNode =>
  n['cite_paragraph']!.create(null, [text(name, 'cite_mark'), schema.text(rest)]);
export const analytic = (k: number, t: string, ...rest: PMNode[]): PMNode =>
  n['analytic_unit']!.createChecked(null, [
    n['analytic']!.create({ id: id(k) }, schema.text(t)),
    ...rest,
  ]);
export const zone = (...content: PMNode[]): PMNode =>
  n['transclusion_ref']!.createChecked({ source_heading_id: 'x' }, content);
export const doc = (...content: PMNode[]): PMNode => n['doc']!.createChecked(null, content);

/** The doc as one line per line of the outline: `hat 1 Text`. Anything that
 *  is not a line shows as its type and text. */
export function shape(d: PMNode): string[] {
  const out: string[] = [];
  d.descendants((node) => {
    if (!node.isTextblock) return true;
    const k = typeof node.attrs['id'] === 'string' ? Number(node.attrs['id'].slice(-12)) : null;
    out.push(`${node.type.name}${k === null ? '' : ` ${k}`} ${node.textContent}`.trim());
    return false;
  });
  return out;
}

export const docPlugins = (): Plugin[] => [
  history(),
  readModePlugin,
  commentsPlugin,
  commentGuardPlugin(),
  editCoordinatorPlugin,
  transclusionEmptyZoneReaper,
  containerIntegrityPlugin,
  absorbPlugin,
  citeClassifierPlugin,
  namedStyleNormalizerPlugin,
  headingIdGuardPlugin,
  readerViewPlugin,
];

/** Only `state`, `editable` and `dispatch`: an edit from another app has no
 *  business touching focus, scrolling or coordinates, so there are none. */
export function stubView(
  d: PMNode,
  opts: { plugins?: Plugin[]; caret?: number; onDispatch?: (prev: EditorState) => void } = {},
): { view: EditorView; dispatched: Transaction[] } {
  let state = EditorState.create({ doc: d, plugins: opts.plugins ?? docPlugins() });
  if (opts.caret !== undefined) {
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, opts.caret)));
  }
  const dispatched: Transaction[] = [];
  const view = {
    editable: true,
    get state(): EditorState {
      return state;
    },
    dispatch(tr: Transaction): void {
      dispatched.push(tr);
      const prev = state;
      state = state.apply(tr);
      opts.onDispatch?.(prev);
    },
  };
  return { view: view as unknown as EditorView, dispatched };
}

/** Position just inside the first text run reading `t`. */
export function posOf(d: PMNode, t: string): number {
  let at = -1;
  d.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(t)) at = pos + node.text!.indexOf(t);
    return at < 0;
  });
  if (at < 0) throw new Error(`no text "${t}"`);
  return at;
}

/** The short numbers of the doc's lines, in order. */
export const liveIds = (d: PMNode): number[] =>
  shape(d).flatMap((s) => (/^\w+ (\d+) /.test(s) ? [Number(s.split(' ')[1])] : []));
