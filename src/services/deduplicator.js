import crypto from 'node:crypto';
import { normalizeTitle } from './normalize.js';
import { buildPosterUrl } from './posterBadge.js';

/**
 * Build a stable Stremio item ID in the format sat:<type>:<hash>.
 */
export function buildItemId(type, normalizedKeys) {
  const canonical = normalizedKeys[0] || 'unknown';
  const hash = crypto
    .createHash('sha1')
    .update(`${type}:${canonical}`)
    .digest('hex')
    .slice(0, 12);
  return `sat:${type}:${hash}`;
}

function mergeAudioTypes(a, b) {
  const parts = new Set();
  for (const val of [a, b]) {
    if (!val) continue;
    if (val.includes('พากย์ไทย')) parts.add('พากย์ไทย');
    if (val.includes('ซับไทย')) parts.add('ซับไทย');
  }
  if (parts.has('พากย์ไทย') && parts.has('ซับไทย')) return 'พากย์ไทย+ซับไทย';
  if (parts.has('พากย์ไทย')) return 'พากย์ไทย';
  if (parts.has('ซับไทย')) return 'ซับไทย';
  return null;
}

/**
 * Deduplicate catalog items across providers by normalized keys and persist IDs.
 */
export function deduplicateItems(type, items, idMap) {
  const groups = [];

  for (const item of items) {
    const norm = normalizeTitle(item.rawTitle || item.name);
    const keys = norm.keys.length ? norm.keys : [String(item.name || item.url).toLowerCase()];

    let group = groups.find((g) => keys.some((k) => g.keys.has(k)));
    if (!group) {
      const existing = idMap?.findByNormalizedKey(type, keys);
      const id = existing ? existing.id : buildItemId(type, keys);

      group = {
        id,
        type,
        name: item.name,
        poster: item.poster || '',
        description: item.description || '',
        audioType: item.audioType || null,
        keys: new Set(keys),
        sources: {}
      };
      groups.push(group);
    } else {
      for (const k of keys) group.keys.add(k);
      if (!group.poster && item.poster) group.poster = item.poster;
      if (!group.description && item.description) group.description = item.description;
      group.audioType = mergeAudioTypes(group.audioType, item.audioType);
    }

    group.sources[item.provider] = {
      url: item.url,
      title: item.name,
      audioType: item.audioType || null,
      poster: item.poster || ''
    };
  }

  return groups.map((g) => {
    const normalizedKeys = Array.from(g.keys);
    idMap?.upsert(g.id, {
      type: g.type,
      name: g.name,
      poster: g.poster,
      description: g.description,
      audioType: g.audioType,
      normalizedKeys,
      sources: g.sources
    });

    return {
      id: g.id,
      type: g.type,
      name: g.name,
      poster: buildPosterUrl(g.poster, g.audioType),
      ...(g.description ? { description: g.description } : {})
    };
  });
}
