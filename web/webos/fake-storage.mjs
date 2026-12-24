// In-memory Web Storage double shared by web/webos/*.test.mjs.
export function createFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([key, value]) => [key, String(value)]));
  const writes = [];

  return {
    map,
    writes,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      const text = String(value);
      writes.push({ key, value: text, bytes: Buffer.byteLength(text) });
      map.set(key, text);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}
