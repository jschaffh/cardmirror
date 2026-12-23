/**
 * Renderer half of the live bridge (reference-docs/live-bridge.md). Main
 * holds the HTTP calls; this side knows the docs.
 *
 * Main asks with `live:request` and gets one `live:result` per request:
 *
 *   watch   describe the doc once it differs from the digest `since` and has
 *           been still for 250 ms (`since: null` means it always differs)
 *   flush   the wait is over: answer that watch now
 *   cancel  nobody is waiting for that watch anymore
 *   apply   make a list of changes
 *   files   search the user's files
 *   outline list one file's lines
 */

import type { EditorView } from 'prosemirror-view';
import { hashFragmentJSON } from '../transclusion.js';
import { mintSourceToken } from '../plugin-source-token.js';
import { applyLive, isLocked, refsIn } from './apply.js';
import { createFileShare, type Block, type FileShare } from './files.js';
import { liveLines, type LiveLine } from './outline.js';
import { lastChange, onLiveChange } from './watch-plugin.js';

/** How long a doc must be still before it is described. */
const STILL_MS = 250;

interface LiveRequest {
  requestId: string;
  op: 'watch' | 'flush' | 'cancel' | 'apply' | 'files' | 'outline';
  uid: string;
  since: string | null;
  doc: string;
  undo: boolean;
  changes: unknown;
  query: string;
  limit: number;
  file: string;
}

/** The preload's half, as a structural type so the web build doesn't depend
 *  on the desktop one. */
interface LiveApi {
  onLiveRequest(handler: (req: LiveRequest) => void): () => void;
  sendLiveResult(result: { requestId: string } & Record<string, unknown>): void;
}

export interface LiveHostOpts {
  viewForUid(uid: string): EditorView | null;
  /** The doc's permanent id, given one now if it has never had one. */
  docFor(uid: string): { id: string; title: string };
  /** The co-editing session on this doc, if there is one. */
  sessionFor(uid: string): { roomId: string; canEdit: boolean } | null;
  files?: FileShare;
}

/** Mount the handler. Does nothing where there is no desktop bridge. */
export function installLiveHost(opts: LiveHostOpts): () => void {
  const api = (window as unknown as { electronAPI?: Partial<LiveApi> }).electronAPI;
  if (!api?.onLiveRequest || !api.sendLiveResult) return () => {};
  const send = api.sendLiveResult;
  const share = opts.files ?? createFileShare();

  const waiting = new Map<string, { uid: string; since: string | null }>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const locked = (uid: string, view: EditorView): boolean =>
    isLocked(view) || opts.sessionFor(uid)?.canEdit === false;

  function describe(uid: string, view: EditorView) {
    const { id, title } = opts.docFor(uid);
    const lines = liveLines(view.state.doc);
    const doc = { id, locked: locked(uid, view), roomId: opts.sessionFor(uid)?.roomId ?? null };
    // The title is left out: main has it, and watches it.
    return { doc, title, lines, digest: hashFragmentJSON([doc, lines]) };
  }

  /** A line as it goes out. The token names the heading and nothing else: a
   *  text anchor would quote the card around it. */
  const outgoing = (l: LiveLine, docId: string, docTitle: string) => ({
    ...l,
    source: mintSourceToken({ docId, docTitle, headingId: l.id, scopeId: l.id, anchor: null }),
  });

  /** Answer the watches on `uid` that have something new to hear. */
  function answer(uid: string, view: EditorView): void {
    const { doc, title, lines, digest } = describe(uid, view);
    for (const [requestId, w] of waiting) {
      if (w.uid !== uid || w.since === digest) continue;
      waiting.delete(requestId);
      send({ requestId, digest, doc, lines: lines.map((l) => outgoing(l, doc.id, title)) });
    }
  }

  /** Answer for every watched doc that is still, and come back for the rest. */
  function check(): void {
    timer = null;
    let wait = Infinity;
    for (const uid of new Set([...waiting.values()].map((w) => w.uid))) {
      const view = opts.viewForUid(uid);
      if (!view) continue;
      const left = lastChange(view) + STILL_MS - Date.now();
      if (left > 0) wait = Math.min(wait, left);
      else answer(uid, view);
    }
    if (wait < Infinity) timer = setTimeout(check, wait);
  }

  function apply({ requestId, uid, doc, changes, undo }: LiveRequest, blocks: ReadonlyMap<string, Block>): void {
    const view = opts.viewForUid(uid);
    if (!view) {
      send({ requestId, error: 'not-mine' });
      return;
    }
    const before = describe(uid, view);
    if (doc !== before.doc.id) send({ requestId, error: 'wrong-doc' });
    else if (before.doc.locked) send({ requestId, error: 'locked' });
    else {
      const r = applyLive(view, changes, undo !== false, blocks);
      if (r.ok) {
        const made = r.made.map((m) => m.map((l) => outgoing(l, before.doc.id, before.title)));
        send({ requestId, made, before: before.digest, digest: describe(uid, view).digest });
      } else send({ requestId, error: r.error, ...(r.at === undefined ? {} : { at: r.at }) });
    }
  }

  /** Answers now, or when the promise it returns is done. */
  function handle(req: LiveRequest): Promise<void> | void {
    const { requestId, uid } = req;
    if (req.op === 'files') return share.files(req.query, req.limit).then((r) => send({ ...r, requestId }));
    if (req.op === 'outline') return share.outline(req.file).then((r) => send({ ...r, requestId }));
    if (req.op === 'cancel') {
      waiting.delete(requestId);
      return;
    }
    if (req.op === 'flush') {
      const w = waiting.get(requestId);
      if (!w) return; // answered on its way here
      const view = opts.viewForUid(w.uid);
      if (view) answer(w.uid, view);
      if (waiting.delete(requestId)) send({ requestId, same: true });
      return;
    }
    if (req.op === 'apply') {
      const refs = refsIn(req.changes);
      if (refs.length > 0) return share.blocks(refs).then((blocks) => apply(req, blocks));
      apply(req, new Map());
      return;
    }
    if (!opts.viewForUid(uid)) {
      send({ requestId, error: 'not-mine' });
      return;
    }
    waiting.set(requestId, { uid, since: req.since });
    if (timer === null) check();
  }

  onLiveChange(() => {
    if (waiting.size > 0 && timer === null) timer = setTimeout(check, STILL_MS);
  });
  const off = api.onLiveRequest((req) => {
    const failed = (err: unknown): void => {
      console.error('[live] request failed:', err);
      waiting.delete(req.requestId);
      send({ requestId: req.requestId, error: 'internal' });
    };
    try {
      handle(req)?.catch(failed);
    } catch (err) {
      failed(err);
    }
  });
  return () => {
    off();
    onLiveChange(null);
    if (timer !== null) clearTimeout(timer);
    waiting.clear();
  };
}
