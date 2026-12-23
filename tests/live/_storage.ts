/** `localStorage` in memory. Node 25 and later define their own, which is
 *  undefined without a flag and hides jsdom's, so tests that need one can't
 *  count on either. */
export function memoryStorage(): Storage {
  const held = new Map<string, string>();
  return {
    get length() {
      return held.size;
    },
    key: (i) => [...held.keys()][i] ?? null,
    getItem: (k) => held.get(k) ?? null,
    setItem: (k, v) => void held.set(k, String(v)),
    removeItem: (k) => void held.delete(k),
    clear: () => held.clear(),
  };
}
