import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.resolve(__dirname, '../../data/id-map.json');

/**
 * Persistent ID mapping store backed by a JSON file with debounced atomic writes.
 */
export function createIdMap(filePath = DEFAULT_DB_PATH, debounceMs = 500) {
  let map = {};
  let timer = null;
  let dirty = false;
  let writeChain = Promise.resolve();

  async function writeToDisk() {
    if (!dirty) return;
    dirty = false;
    const dir = path.dirname(filePath);
    const tmpPath = `${filePath}.tmp`;
    const payload = JSON.stringify(map, null, 2);

    writeChain = writeChain.then(async () => {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(tmpPath, payload, 'utf8');
      await fs.rename(tmpPath, filePath);
    });

    await writeChain;
  }

  function scheduleWrite() {
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      writeToDisk().catch((err) => {
        console.error('[idMap] Failed to write:', err.message);
      });
    }, debounceMs);
    timer.unref?.();
  }

  return {
    async load() {
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        map = raw.trim() ? JSON.parse(raw) : {};
      } catch (err) {
        if (err.code !== 'ENOENT') {
          console.warn('[idMap] Could not read existing file, starting fresh:', err.message);
        }
        map = {};
      }
    },

    get(id) {
      return map[id] || null;
    },

    findByNormalizedKey(type, keys) {
      for (const entry of Object.values(map)) {
        if (entry.type !== type) continue;
        const entryKeys = entry.normalizedKeys || [];
        if (keys.some((k) => entryKeys.includes(k))) {
          return entry;
        }
      }
      return null;
    },

    upsert(id, data) {
      const existing = map[id] || {};
      const mergedSources = { ...(existing.sources || {}), ...(data.sources || {}) };
      const mergedKeys = Array.from(
        new Set([...(existing.normalizedKeys || []), ...(data.normalizedKeys || [])])
      );
      map[id] = {
        ...existing,
        ...data,
        id,
        normalizedKeys: mergedKeys,
        sources: mergedSources,
        updatedAt: Date.now()
      };
      scheduleWrite();
      return map[id];
    },

    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      await writeToDisk();
    }
  };
}
