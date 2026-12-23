/** `file-shelf.ts` off the main thread: { id, op, args } in, one answer out. */

import { createShelf, type Shelf } from './file-shelf.js';

const shelf = createShelf();
const post = (message: unknown): void => (self as unknown as { postMessage(m: unknown): void }).postMessage(message);

self.onmessage = (e: MessageEvent): void => {
  const { id, op, args } = e.data as { id: number; op: keyof Shelf; args: never[] };
  (shelf[op] as (...a: never[]) => Promise<unknown>)(...args).then(
    (result) => post({ id, result }),
    (err: unknown) => post({ id, error: err instanceof Error ? err.message : String(err) }),
  );
};
