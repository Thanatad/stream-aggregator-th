export const CATALOG_TTL_MS = 15 * 60 * 1000;
export const CATALOG_FAILURE_TTL_MS = 30 * 1000;
export const META_TTL_MS = 6 * 60 * 60 * 1000;
export const STREAM_TTL_MS = 30 * 60 * 1000;
export const STREAM_FAILURE_TTL_MS = 30 * 1000;

/**
 * Create an in-memory LRU cache with per-entry TTL.
 */
export function createCache(maxSize = 500) {
  const store = new Map();

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },

    getEntry(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      const expired = Date.now() > entry.expiresAt;
      if (!expired) {
        store.delete(key);
        store.set(key, entry);
      }
      return { value: entry.value, expired };
    },

    set(key, value, ttlMs) {
      if (store.has(key)) {
        store.delete(key);
      } else if (store.size >= maxSize) {
        const oldestKey = store.keys().next().value;
        store.delete(oldestKey);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },

    clear() {
      store.clear();
    }
  };
}

export const cache = createCache();
