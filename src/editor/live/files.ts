/**
 * The files another app may see through the live bridge
 * (reference-docs/live-bridge.md): the search folders, the outline of each
 * file in them, and blocks to insert.
 *
 * Everything here waits for "Allow file search for other apps". An answer has
 * names, headings and cites in it, and never card text or where the folder
 * is. Files are only read.
 */

import type { Fragment } from 'prosemirror-model';
import { checkedSliceFromJSON } from '../../schema/slice-check.js';
import { dirName, isPathExcluded } from '../file-search.js';
import { getFileIndexClient, type FileIndexClient } from '../file-search-client.js';
import { getElectronHost } from '../host/index.js';
import { effectivePins } from '../pins-store.js';
import { fromBase64Url, toBase64Url } from '../plugin-source-token.js';
import { settings } from '../settings.js';
import { hashFragmentJSON } from '../transclusion.js';
import { createShelf, type FileFormat, type Shelf } from './file-shelf.js';

/** How many parsed files to keep, so going back to one is instant. */
const KEEP_OPEN = 6;
/** How often to have the folders checked for new files. Every search can't:
 *  a check walks every folder. */
const RECHECK_MS = 60_000;

/** What a `ref` stands for: the section to insert, or why there is none. */
export type Block = { content: Fragment; lines: number } | 'stale-ref' | 'files-disabled';

export interface FileShare {
  files(query: string, limit: number): Promise<Record<string, unknown>>;
  outline(file: string): Promise<Record<string, unknown>>;
  /** Refs that make no sense are left out. */
  blocks(refs: readonly string[]): Promise<Map<string, Block>>;
}

export interface FileShareDeps {
  client(): Promise<FileIndexClient | null>;
  stat(path: string): Promise<{ mtimeMs: number; size: number } | null>;
  read(path: string): Promise<{ bytes: Uint8Array; format: FileFormat } | null>;
}

const hostDeps: FileShareDeps = {
  client: getFileIndexClient,
  stat: async (path) => (await getElectronHost()?.statFile(path)) ?? null,
  read: async (path) => (await getElectronHost()?.readFileAtPath(path)) ?? null,
};

// ---------------------------------------------------------------------------
// Tokens
//
// A `file` is [folder, path inside it], and a `ref` adds the line's key. The
// folder is a hash, because its path would say where it is. They mean the
// same thing after a restart, so another app can save them.

const mint = (prefix: string, parts: string[]): string => `${prefix}.${toBase64Url(JSON.stringify(parts))}`;

function parseToken(token: string, prefix: string, length: number): string[] | null {
  if (!token.startsWith(`${prefix}.`)) return null;
  try {
    const parts: unknown = JSON.parse(fromBase64Url(token.slice(prefix.length + 1)) ?? '');
    return Array.isArray(parts) && parts.length === length && parts.every((p) => typeof p === 'string') ? parts : null;
  } catch {
    return null;
  }
}

/** The path a token names, or null unless it is a document in one of today's
 *  search folders, and not one the user leaves out of search. */
function pathOf(folder: string, inside: string): string | null {
  if (!/\.(cmir|docx)$/i.test(inside) || inside.split(/[\\/]/).includes('..')) return null;
  for (const root of settings.get('fileSearchRoots')) {
    const base = root.replace(/[\\/]+$/, '') + (/^([a-z]:|\\\\)/i.test(root) ? '\\' : '/');
    if (hashFragmentJSON(base) !== folder) continue;
    return isPathExcluded(base + inside, settings.get('fileSearchExclusions')) ? null : base + inside;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The shelf, in a worker

/** Without workers (tests), the shelf runs here. `lost` is called if the
 *  worker dies, taking its files with it. */
function startShelf(lost: () => void): Shelf {
  if (typeof Worker === 'undefined') return createShelf();
  const worker = new Worker(new URL('./file-worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  let last = 0;
  worker.onmessage = (e: MessageEvent): void => {
    const { id, result, error } = e.data as { id: number; result?: never; error?: string };
    const w = waiting.get(id);
    waiting.delete(id);
    if (error === undefined) w?.resolve(result as never);
    else w?.reject(new Error(error));
  };
  worker.onerror = (): void => {
    worker.terminate();
    lost();
    for (const w of waiting.values()) w.reject(new Error('file worker failed'));
    waiting.clear();
  };
  const ask =
    (op: keyof Shelf) =>
    (...args: unknown[]): Promise<never> =>
      new Promise((resolve, reject) => {
        waiting.set(++last, { resolve, reject });
        worker.postMessage({ id: last, op, args });
      });
  return { open: ask('open'), lines: ask('lines'), section: ask('section'), close: ask('close') };
}

// ---------------------------------------------------------------------------

export function createFileShare(deps: FileShareDeps = hostDeps): FileShare {
  let shelf: Shelf | null = null;
  /** The files on the shelf by path, least recently used first. Each version
   *  of a file has a name of its own there, so a slow read of an old one can't
   *  replace a newer one. */
  const open = new Map<string, { name: string; ready: Promise<void>; used: Promise<unknown> }>();
  let checked = { roots: '', at: 0 };

  function putAway(path: string): void {
    const file = open.get(path)!;
    open.delete(path);
    const on = shelf;
    void file.used.then(() => on?.close(file.name)).catch(() => {});
  }

  /** Runs `use` on `path`'s saved copy. Null if the file is gone or can't be
   *  read. */
  async function withFile<T>(path: string, use: (on: Shelf, name: string) => Promise<T>): Promise<T | null> {
    const stat = await deps.stat(path);
    if (!stat) return null;
    const on = (shelf ??= startShelf(() => {
      shelf = null;
      open.clear();
    }));
    const name = `${path}\n${stat.mtimeMs}\n${stat.size}`;
    let file = open.get(path);
    if (file?.name !== name) {
      if (file) putAway(path);
      const read = async (): Promise<void> => {
        const saved = await deps.read(path);
        if (!saved) throw new Error('unreadable');
        await on.open(name, saved.bytes, saved.format);
      };
      file = { name, ready: read(), used: Promise.resolve() };
    }
    const result = file.ready.then(() => use(on, name));
    file.used = Promise.allSettled([file.used, result]);
    open.delete(path);
    open.set(path, file);
    if (open.size > KEEP_OPEN) putAway(open.keys().next().value!);
    try {
      await file.ready;
    } catch {
      // Not remembered: a file still downloading can be read later.
      if (open.get(path) === file) open.delete(path);
      return null;
    }
    return result;
  }

  async function block(folder: string, inside: string, key: string): Promise<Block> {
    const path = pathOf(folder, inside);
    const section = path && (await withFile(path, (on, name) => on.section(name, key)));
    if (!section) return 'stale-ref';
    return { content: checkedSliceFromJSON({ content: section.content }).content, lines: section.lines };
  }

  const allowed = (): boolean => settings.get('externalFileSearch');
  /** Checked again at the end: the switch may go off while a file is read. */
  async function ifAllowed(work: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
    const answer = allowed() ? await work() : {};
    return allowed() ? answer : { error: 'files-disabled' };
  }

  return {
    files: (query, limit) =>
      ifAllowed(async () => {
        const roots = settings.get('fileSearchRoots');
        if (roots.length === 0) return { error: 'no-folders' };
        const client = await deps.client();
        if (!client) return { error: 'internal' };
        const now = { roots: JSON.stringify(roots), at: Date.now() };
        if (now.roots !== checked.roots || now.at - checked.at > RECHECK_MS) {
          checked = now;
          await client.configure(roots);
        }
        // What the `f` search in quick-card-search-ui.ts asks for.
        const { rows } = await client.query({
          query,
          roots,
          exclusions: settings.get('fileSearchExclusions'),
          formats: settings.get('fileSearchFormats'),
          tiebreak: settings.get('fileSearchTiebreak'),
          folderPriority: {
            highest: settings.get('fileSearchHighestFolders'),
            preferred: settings.get('fileSearchPreferredFolders'),
          },
          pins: [...effectivePins([], false)],
          partitionPins: true,
          limit,
        });
        return {
          files: rows.map((r) => ({
            file: mint('cmfile1', [hashFragmentJSON(r.path.slice(0, -r.relPath.length)), r.relPath]),
            name: r.name,
            folder: dirName(r.relPath).replace(/\\/g, '/'),
            modified: Math.round(r.mtimeMs),
            pinned: r.pinned,
          })),
        };
      }),

    outline: (file) =>
      ifAllowed(async () => {
        const at = parseToken(file, 'cmfile1', 2);
        if (!at) return { error: 'bad-request' };
        const path = pathOf(at[0]!, at[1]!);
        const lines = path && (await withFile(path, (on, name) => on.lines(name)));
        if (!lines) return { error: 'no-file' };
        return { lines: lines.map(({ key, ...line }) => ({ ref: mint('cmref1', [...at, key]), ...line })) };
      }),

    async blocks(refs) {
      const out = new Map<string, Block>();
      for (const ref of new Set(refs)) {
        const at = parseToken(ref, 'cmref1', 3);
        if (!at) continue;
        const found = allowed() ? await block(at[0]!, at[1]!, at[2]!) : 'files-disabled';
        out.set(ref, allowed() ? found : 'files-disabled');
      }
      return out;
    },
  };
}
