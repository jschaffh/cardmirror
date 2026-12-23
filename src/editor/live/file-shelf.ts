/**
 * Files other apps are looking at, parsed and kept open, for the live bridge
 * (reference-docs/live-bridge.md).
 *
 * Runs in a worker (`file-worker.ts`), so a long file never holds up typing.
 * No DOM, and no writing: it only ever has a copy of a file's bytes.
 *
 * Live views and linked copies are flattened to plain cards first, the way
 * they are when a section goes into a speech doc. The list then has exactly
 * the lines that inserting would bring, in the same order.
 */

import type { Node as PMNode } from 'prosemirror-model';
import { fromDocx } from '../../import/index.js';
import { parseNative } from '../../native/index.js';
import { newHeadingId } from '../../schema/index.js';
import { collectHeadings, computeHeadingRange, type HeadingEntry } from '../headings.js';
import { flattenSelfRefs } from '../self-transclusion.js';
import { flattenZones, hashFragmentJSON, idIndependentHash } from '../transclusion.js';
import { shortCite } from './cite.js';

export type FileFormat = 'cmir' | 'docx';

export interface FileLine {
  /** Finds this line again, in a later version of the file too. */
  key: string;
  level: number;
  kind: string;
  text: string;
  cite?: string;
}

/** A line and everything under it. */
export interface FileSection {
  /** A ProseMirror fragment, as JSON. */
  content: unknown;
  /** How many lines it has. */
  lines: number;
}

export interface Shelf {
  open(file: string, bytes: Uint8Array, format: FileFormat): Promise<void>;
  lines(file: string): Promise<FileLine[]>;
  /** Null when the line isn't in the file anymore. */
  section(file: string, key: string): Promise<FileSection | null>;
  close(file: string): Promise<void>;
}

interface OpenFile {
  doc: PMNode;
  heads: HeadingEntry[];
  /** Whether a heading's id will be the same the next time the file is read. */
  keepsId(id: string | null): id is string;
}

async function parse(bytes: Uint8Array, format: FileFormat): Promise<OpenFile> {
  const doc = format === 'docx' ? await fromDocx(bytes) : parseNative(bytes).doc;
  // A live view's copy of a line gets an id made up here.
  const madeUp = new Set<string>();
  const plain = flattenSelfRefs(doc, () => {
    const id = newHeadingId();
    madeUp.add(id);
    return id;
  });
  const flat = plain.copy(flattenZones(plain.content));
  return {
    doc: flat,
    heads: collectHeadings(flat, { skipCite: true }),
    // Word files mostly have no ids, and get new ones on every read.
    keepsId: (id): id is string => id !== null && format === 'cmir' && !madeUp.has(id),
  };
}

const wordsKey = (h: HeadingEntry): string => `t:${hashFragmentJSON([h.type, h.text])}`;

function sectionHash({ doc }: OpenFile, h: HeadingEntry): string {
  const range = computeHeadingRange(doc, h)!;
  return idIndependentHash(doc.slice(range.from, range.to).content);
}

/** A line with no lasting id is known by its words. When others have the same
 *  words, what is under it is part of the key too. */
function keysOf(file: OpenFile): string[] {
  const words = file.heads.map(wordsKey);
  const count = new Map<string, number>();
  for (const w of words) count.set(w, (count.get(w) ?? 0) + 1);
  return file.heads.map((h, i) =>
    file.keepsId(h.id) ? h.id : count.get(words[i]!)! > 1 ? `${words[i]}:${sectionHash(file, h)}` : words[i]!,
  );
}

function find(file: OpenFile, key: string): HeadingEntry | null {
  if (!key.startsWith('t:')) return file.heads.find((h) => file.keepsId(h.id) && h.id === key) ?? null;
  const [, words, under] = key.split(':');
  const same = file.heads.filter((h) => wordsKey(h) === `t:${words}`);
  // Never a guess: the wrong card under the right words would go unnoticed.
  if (under === undefined) return same.length === 1 ? same[0]! : null;
  return same.find((h) => sectionHash(file, h) === under) ?? null;
}

export function createShelf(): Shelf {
  const files = new Map<string, OpenFile>();
  const get = (name: string): OpenFile => {
    const file = files.get(name);
    if (!file) throw new Error('file is not open');
    return file;
  };
  return {
    async open(name, bytes, format) {
      files.set(name, await parse(bytes, format));
    },
    async lines(name) {
      const file = get(name);
      const keys = keysOf(file);
      return file.heads.map((h, i) => {
        // A tag's card is the node around it.
        const cite = h.type === 'tag' ? shortCite(file.doc.nodeAt(h.pos - 1)!) : '';
        return { key: keys[i]!, level: h.level, kind: h.type, text: h.text, ...(cite ? { cite } : {}) };
      });
    },
    async section(name, key) {
      const file = get(name);
      const head = find(file, key);
      const range = head && computeHeadingRange(file.doc, head);
      if (!range) return null;
      return {
        content: file.doc.slice(range.from, range.to).content.toJSON(),
        lines: file.heads.filter((h) => h.pos >= range.from && h.pos < range.to).length,
      };
    },
    async close(name) {
      files.delete(name);
    },
  };
}
