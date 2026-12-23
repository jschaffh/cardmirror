/**
 * The live bridge: routes under `/live/v1/` that keep another app in step
 * with the speech doc, both ways, and let it look through the user's files.
 * Only this fork has them.
 *
 * Wire contract: `reference-docs/live-bridge.md`.
 *
 *   GET  /live/v1/hello    says this is the fork, and what it can do
 *   POST /live/v1/watch    waits for the speech doc to change, then lists it
 *   POST /live/v1/apply    makes a list of changes in it, all or none
 *   POST /live/v1/files    searches the user's files
 *   POST /live/v1/outline  lists one file's lines
 *
 * This side holds the waiting calls and remembers past ones. The renderer
 * with the doc describes and edits it (`src/editor/live/live-host.ts`), and
 * a renderer reads the files too (`src/editor/live/files.ts`): the search
 * settings and the switch that allows any of this are there.
 *
 * `fast-paste-bridge.ts` owns the server, the token check and the per-app
 * permission, and hands calls over just before its final 404.
 */

import { ipcMain, type BrowserWindow } from 'electron';
import type * as http from 'node:http';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import type { ConsentGate } from './external-consent.js';
import type { DocDirectory } from './fast-paste-bridge.js';

const DEFAULT_WAIT_MS = 20_000;
const MAX_WAIT_MS = 30_000;
/** How often a waiting call looks for a different speech doc. It runs only
 *  while a call is waiting, and reads two variables. */
const POLL_MS = 100;
/** How long a window has to answer something it can answer at once. */
const ACK_MS = 1200;
/** Ebb gives up on a call after 3 seconds; answer before it does. */
const APPLY_ANSWER_MS = 2500;
/** By now a window that never answered an apply is not going to. */
const APPLY_LOST_MS = 60_000;
const REMEMBERED_CALLS = 50;
/** A long Word file takes a while to read. Ebb gives an outline 15 seconds,
 *  and other calls 3. */
const OUTLINE_ANSWER_MS = 14_000;
const FILES_ANSWER_MS = 2500;
const DEFAULT_FILES = 50;
const MAX_FILES = 500;
/** Permission's "last seen" is written to settings, so not on every call. */
const SEEN_EVERY_MS = 60_000;

/** What the bridge lends to these routes. */
export interface LiveDeps {
  consent: ConsentGate;
  docs(): DocDirectory | null;
  /** Every window that can answer. */
  windows(): BrowserWindow[];
  appId(req: http.IncomingMessage): string | null;
  notifyUnidentified(): void;
  noteSeen(appId: string): void;
  readBody(req: http.IncomingMessage): Promise<string>;
  json(res: http.ServerResponse, status: number, body: unknown): void;
}

type Answer = Record<string, unknown>;
type Result = { requestId: string; error?: string; [key: string]: unknown };

// ---------------------------------------------------------------------------
// Asking a window

let subscribed = false;
const pending = new Map<string, (result: Result) => void>();

function onResult(_evt: unknown, result: Result): void {
  const resolve = pending.get(result?.requestId);
  if (!resolve) return;
  pending.delete(result.requestId);
  resolve(result);
}

/** Send a request; `then` gets its one answer. Returns the request's id. */
function ask(win: BrowserWindow, request: Answer, then: (result: Result) => void): string {
  if (!subscribed) {
    ipcMain.on('live:result', onResult);
    subscribed = true;
  }
  const requestId = crypto.randomBytes(8).toString('hex');
  pending.set(requestId, then);
  tell(win, { requestId, ...request });
  return requestId;
}

function tell(win: BrowserWindow | null, message: Answer): void {
  try {
    if (win && !win.isDestroyed()) win.webContents.send('live:request', message);
  } catch {
    // The window went away in between. Whoever is waiting has a timer.
  }
}

/** The speech doc right now, and the window that has it. */
function speechDoc(deps: LiveDeps): { uid: string; title: string; win: BrowserWindow } | null {
  const dir = deps.docs();
  const uid = dir?.speechUid();
  const win = uid ? dir!.ownerWindow(uid) : null;
  if (!uid || !win) return null;
  const name = dir!.listDocs().find((d) => d.uid === uid)?.filename;
  return { uid, title: name ? path.basename(name) : 'Untitled', win };
}

// ---------------------------------------------------------------------------
// Revs

/** What each app was last told, so `rev` can say whether it is up to date.
 *  Per app: one app hearing of a change must not hide it from another. A
 *  null digest is a state the app knows it hasn't seen in full. */
const told = new Map<string, { doc: string; digest: string | null; rev: number }>();
let lastRev = 0;

/** Starts from the clock, so a rev from before a restart never matches. */
function nextRev(): number {
  return (lastRev = Math.max(lastRev + 1, Date.now()));
}

const docKey = (d: { uid: string; title: string }): string => `${d.uid}\n${d.title}`;

function tellApp(appId: string, doc: string, digest: string): number {
  const was = told.get(appId);
  if (was?.doc === doc && was.digest === digest) return was.rev;
  const rev = nextRev();
  told.set(appId, { doc, digest, rev });
  return rev;
}

// ---------------------------------------------------------------------------
// watch

interface Watch {
  deps: LiveDeps;
  appId: string;
  res: http.ServerResponse;
  rev: unknown;
  /** The doc this is waiting on, and the request its window is holding. */
  doc: string | null;
  win: BrowserWindow | null;
  requestId: string | null;
  /** Whether the app already has this doc's current state. */
  upToDate: boolean;
  timer: NodeJS.Timeout;
}

const watches = new Set<Watch>();
let poll: NodeJS.Timeout | null = null;

function startWatch(deps: LiveDeps, appId: string, res: http.ServerResponse, rev: unknown, wait: number): void {
  const w: Watch = {
    deps, appId, res, rev,
    doc: null, win: null, requestId: null, upToDate: false,
    timer: setTimeout(() => waitOver(w), wait),
  };
  watches.add(w);
  res.on('close', () => finish(w, null));
  aim(w);
  poll ??= setInterval(() => watches.forEach(aim), POLL_MS);
}

/** Point a watch at the speech doc, if it isn't already. */
function aim(w: Watch): void {
  const now = speechDoc(w.deps);
  const doc = now ? docKey(now) : null;
  if (w.requestId !== null && w.doc === doc && w.win === now?.win) return;
  drop(w);
  w.doc = doc;
  w.win = now?.win ?? null;
  if (!now || !doc) return;
  const was = told.get(w.appId);
  const since = was && was.doc === doc && was.rev === w.rev ? was.digest : null;
  w.upToDate = since !== null;
  w.requestId = ask(now.win, { op: 'watch', uid: now.uid, since }, (r) => {
    w.requestId = null;
    if (typeof r['digest'] === 'string') {
      const d = r['doc'] as { id: string; locked: boolean; roomId: string | null };
      finish(w, {
        ok: true,
        rev: tellApp(w.appId, doc, r['digest']),
        doc: { id: d.id, title: now.title, locked: d.locked, ...(d.roomId ? { shared: sharedName(d.roomId) } : {}) },
        lines: r['lines'],
      });
    } else if (r['same']) {
      finish(w, { ok: true, rev: w.rev });
    } else if (r.error !== 'not-mine') {
      finish(w, { ok: false, error: 'internal' });
    }
    // `not-mine`: the window is still opening the doc. The poll asks again.
  });
}

/** The same on every computer in the session. The room id itself is what
 *  lets someone join, so it stays here. */
function sharedName(roomId: string): string {
  return `r-${crypto.createHash('sha256').update(`cardmirror-live:${roomId}`).digest('hex').slice(0, 32)}`;
}

function waitOver(w: Watch): void {
  if (w.requestId === null) {
    finish(w, unchanged(w));
    return;
  }
  // The doc may have changed a moment ago and not be still yet, so ask for
  // what there is.
  w.timer = setTimeout(() => finish(w, unchanged(w)), ACK_MS);
  tell(w.win, { requestId: w.requestId, op: 'flush' });
}

function unchanged(w: Watch): Answer {
  if (w.upToDate) return { ok: true, rev: w.rev };
  return { ok: false, error: w.requestId === null ? 'no-speech-doc' : 'internal' };
}

/** Stop waiting on the window. */
function drop(w: Watch): void {
  if (w.requestId === null) return;
  pending.delete(w.requestId);
  tell(w.win, { requestId: w.requestId, op: 'cancel' });
  w.requestId = null;
}

/** Answer, or with null just let go: the caller hung up. */
function finish(w: Watch, answer: Answer | null): void {
  if (!watches.delete(w)) return;
  clearTimeout(w.timer);
  drop(w);
  if (watches.size === 0 && poll) {
    clearInterval(poll);
    poll = null;
  }
  if (answer) w.deps.json(w.res, answer['error'] === 'internal' ? 500 : 200, answer);
}

// ---------------------------------------------------------------------------
// apply

/** Each app's recent calls, oldest first. Kept while they run too, so a
 *  resend joins the first instead of starting a second. */
const calls = new Map<string, Map<string, Promise<Answer>>>();

function applyOnce(deps: LiveDeps, appId: string, body: Answer): Promise<Answer> {
  const mine = calls.get(appId) ?? new Map<string, Promise<Answer>>();
  calls.set(appId, mine);
  const call = body['call'] as string;
  const known = mine.get(call);
  if (known) return known;
  const answer = runApply(deps, appId, body, () => mine.delete(call));
  mine.set(call, answer);
  if (mine.size > REMEMBERED_CALLS) mine.delete(mine.keys().next().value!);
  return answer;
}

function runApply(deps: LiveDeps, appId: string, body: Answer, forget: () => void): Promise<Answer> {
  const target = speechDoc(deps);
  if (!target) return Promise.resolve({ ok: false, error: 'no-speech-doc' });
  return new Promise((resolve) => {
    const request = { op: 'apply', uid: target.uid, doc: body['doc'], undo: body['undo'] !== false, changes: body['changes'] };
    const requestId = ask(target.win, request, (r) => {
      clearTimeout(lost);
      if (r.error) {
        resolve({ ok: false, error: r.error === 'not-mine' ? 'no-speech-doc' : r.error, ...(r['at'] === undefined ? {} : { at: r['at'] }) });
        return;
      }
      const doc = docKey(target);
      const was = told.get(appId);
      let rev: number;
      if (was?.doc === doc && was.digest === r['before']) {
        rev = tellApp(appId, doc, r['digest'] as string);
      } else {
        // The doc had already moved on from what the app was told, and this
        // answer doesn't say how. Its next watch must, so nothing matches.
        rev = nextRev();
        told.set(appId, { doc, digest: null, rev });
      }
      resolve({ ok: true, rev, made: r['made'] });
    });
    const lost = setTimeout(() => {
      forget();
      pending.get(requestId)?.({ requestId, error: 'internal' });
      pending.delete(requestId);
    }, APPLY_LOST_MS);
    lost.unref?.();
  });
}

// ---------------------------------------------------------------------------
// files and outline

/** Ask about the user's files. Any window can answer; the one with the speech
 *  doc goes first, because a file it has read is then ready to insert from. */
function askFiles(deps: LiveDeps, request: Answer, within: number): Promise<Answer> {
  const win = speechDoc(deps)?.win ?? deps.windows()[0];
  if (!win) return Promise.resolve({ ok: false, error: 'no-window' });
  return new Promise((resolve) => {
    const id = ask(win, request, ({ requestId: _id, error, ...answer }) => {
      clearTimeout(timer);
      resolve(error ? { ok: false, error } : { ok: true, ...answer });
    });
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: 'internal' });
    }, within);
  });
}

// ---------------------------------------------------------------------------
// Routes

function reply(deps: LiveDeps, res: http.ServerResponse, answer: Answer): void {
  deps.json(res, answer['error'] === 'bad-request' ? 400 : answer['error'] === 'internal' ? 500 : 200, answer);
}

/** The body as an object, or null after answering `bad-request`. */
async function bodyOf(deps: LiveDeps, req: http.IncomingMessage, res: http.ServerResponse): Promise<Answer | null> {
  try {
    const body: unknown = JSON.parse(await deps.readBody(req));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Answer;
  } catch {
    // Not JSON, too big, or cut off.
  }
  deps.json(res, 400, { ok: false, error: 'bad-request' });
  return null;
}

const seenAt = new Map<string, number>();

/** The caller's id if the user allows it, or null after answering. */
function allowed(deps: LiveDeps, req: http.IncomingMessage, res: http.ServerResponse, asking: Answer): string | null {
  const appId = deps.appId(req);
  switch (deps.consent.check(appId)) {
    case 'allow': {
      const id = appId ?? '';
      if (id && Date.now() - (seenAt.get(id) ?? 0) > SEEN_EVERY_MS) {
        seenAt.set(id, Date.now());
        deps.noteSeen(id);
      }
      return id;
    }
    case 'ask':
      // Nothing is held for later: by the time the user answers, the doc may
      // be different. The caller asks again.
      deps.consent.enqueue(appId!, () => {});
      deps.json(res, 200, { ...asking, pending: 'consent' });
      return null;
    case 'unidentified':
      deps.notifyUnidentified();
      deps.json(res, 200, {
        ok: false,
        error: 'unidentified',
        message: 'This CardMirror requires apps to identify themselves with an X-App-Id header. Update the sending app.',
      });
      return null;
    case 'off':
      deps.json(res, 200, { ok: false, error: 'inserts-disabled' });
      return null;
    case 'deny':
      deps.json(res, 200, { ok: false, error: 'not-allowed' });
      return null;
  }
}

/** Counts calls to `stopLiveBridge`, so a call that was still sending its
 *  body when the bridge stopped doesn't start waiting afterwards. */
let stops = 0;

/** Answer a `/live/` call. False when it isn't one, for the bridge's 404. */
export async function handleLiveRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: string,
  deps: LiveDeps,
): Promise<boolean> {
  const route = `${req.method} ${url}`;
  if (route === 'GET /live/v1/hello') {
    // Like /ping: no permission, and nothing about the user's docs.
    deps.json(res, 200, { ok: true, live: 1, features: ['sync', 'files'] });
    return true;
  }

  if (route === 'POST /live/v1/watch') {
    const started = stops;
    const body = await bodyOf(deps, req, res);
    const appId = body && allowed(deps, req, res, { ok: true });
    if (!body || appId === null) return true;
    const wait = typeof body['wait'] === 'number' ? body['wait'] : DEFAULT_WAIT_MS;
    startWatch(deps, appId, res, body['rev'], stops === started ? Math.min(Math.max(wait, 0), MAX_WAIT_MS) : 0);
    return true;
  }

  if (route === 'POST /live/v1/apply') {
    const body = await bodyOf(deps, req, res);
    if (!body) return true;
    const { doc, call, changes, undo } = body;
    if (typeof doc !== 'string' || typeof call !== 'string' || !call || !Array.isArray(changes) || (undo !== undefined && typeof undo !== 'boolean')) {
      deps.json(res, 400, { ok: false, error: 'bad-request' });
      return true;
    }
    // Not `ok` while the user is being asked: the caller would take the
    // changes as made.
    const appId = allowed(deps, req, res, { ok: false, error: 'not-allowed' });
    if (appId === null) return true;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<Answer>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: 'internal' }), APPLY_ANSWER_MS);
    });
    const answer = await Promise.race([applyOnce(deps, appId, body), late]);
    clearTimeout(timer);
    reply(deps, res, answer);
    return true;
  }

  if (route === 'POST /live/v1/files' || route === 'POST /live/v1/outline') {
    const body = await bodyOf(deps, req, res);
    if (!body) return true;
    const { query = '', limit = DEFAULT_FILES, file } = body;
    const search = route === 'POST /live/v1/files';
    if (search ? typeof query !== 'string' || typeof limit !== 'number' || !(limit >= 1) : typeof file !== 'string') {
      reply(deps, res, { ok: false, error: 'bad-request' });
      return true;
    }
    if (allowed(deps, req, res, { ok: false, error: 'not-allowed' }) === null) return true;
    const answer = search
      ? askFiles(deps, { op: 'files', query, limit: Math.min(Math.floor(limit as number), MAX_FILES) }, FILES_ANSWER_MS)
      : askFiles(deps, { op: 'outline', file }, OUTLINE_ANSWER_MS);
    reply(deps, res, await answer);
    return true;
  }

  return false;
}

/** Answer everything that is waiting. Call it before `server.close`, which
 *  waits for open calls. */
export function stopLiveBridge(): void {
  stops++;
  for (const w of [...watches]) {
    w.res.setHeader('Connection', 'close');
    finish(w, unchanged(w));
  }
  for (const [requestId, resolve] of [...pending]) {
    pending.delete(requestId);
    resolve({ requestId, error: 'internal' });
  }
  calls.clear();
  told.clear();
  seenAt.clear();
  if (subscribed) {
    (ipcMain as unknown as { removeListener?: (ch: string, l: typeof onResult) => void }).removeListener?.('live:result', onResult);
    subscribed = false;
  }
}
