import {
  cache,
  CATALOG_TTL_MS,
  META_TTL_MS,
  STREAM_TTL_MS
} from './cache.js';
import { deduplicateItems } from './deduplicator.js';
import { sortStreams } from './streamSorter.js';
import { buildPosterUrl } from './posterBadge.js';

function parseSeriesEpisodeId(rawId) {
  const parts = rawId.split(':');
  if (parts.length >= 5 && parts[0] === 'sat' && parts[1] === 'series') {
    const season = Number.parseInt(parts[3], 10);
    const episode = Number.parseInt(parts[4], 10);
    return {
      baseId: parts.slice(0, 3).join(':'),
      season: Number.isNaN(season) ? 1 : season,
      episode: Number.isNaN(episode) ? 1 : episode
    };
  }
  return { baseId: rawId, season: null, episode: null };
}

/**
 * Create the aggregator service coordinating providers, caching, deduplication, and sorting.
 */
export function createAggregator({ providers, idMap }) {
  const providerByName = new Map(providers.map((p) => [p.name, p]));

  return {
    async getCatalog(type, catalogId, extra = {}) {
      const cacheKey = `catalog:${type}:${catalogId}:${extra.search || ''}:${extra.skip || 0}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;

      const results = await Promise.allSettled(
        providers.map((p) => p.getCatalog(type, catalogId, extra))
      );

      const rawItems = [];
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          rawItems.push(...res.value);
        } else if (res.status === 'rejected') {
          console.warn(`[catalog] ${providers[idx].name} failed:`, res.reason?.message || res.reason);
        }
      });

      const metas = deduplicateItems(type, rawItems, idMap);
      cache.set(cacheKey, metas, CATALOG_TTL_MS);
      return metas;
    },

    async getMeta(type, id) {
      const cacheKey = `meta:${type}:${id}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;

      const entry = idMap.get(id);
      if (!entry) return null;

      const sourceEntries = Object.entries(entry.sources || {});
      const results = await Promise.allSettled(
        sourceEntries.map(([name, source]) => {
          const provider = providerByName.get(name);
          if (!provider?.getMeta) return Promise.resolve(null);
          return provider.getMeta(source, { type, id });
        })
      );

      let description = entry.description || '';
      let poster = entry.poster || '';
      const videosByKey = new Map();

      results.forEach((res, idx) => {
        if (res.status !== 'fulfilled' || !res.value) {
          if (res.status === 'rejected') {
            console.warn(`[meta] ${sourceEntries[idx][0]} failed:`, res.reason?.message || res.reason);
          }
          return;
        }
        const meta = res.value;
        if (!description && meta.description) description = meta.description;
        if (!poster && meta.poster) poster = meta.poster;

        if (Array.isArray(meta.videos)) {
          for (const video of meta.videos) {
            const season = video.season ?? 1;
            const episode = video.episode ?? 1;
            const vKey = `${season}:${episode}`;
            if (!videosByKey.has(vKey)) {
              videosByKey.set(vKey, {
                id: `${id}:${season}:${episode}`,
                title: video.title || `EP ${episode}`,
                season,
                episode,
                released: video.released || new Date(0).toISOString()
              });
            }
          }
        }
      });

      const videos = Array.from(videosByKey.values()).sort(
        (a, b) => a.season - b.season || a.episode - b.episode
      );

      const metaObj = {
        id,
        type,
        name: entry.name,
        poster: buildPosterUrl(poster, entry.audioType),
        ...(description ? { description } : {}),
        ...(type === 'series' ? { videos } : {})
      };

      cache.set(cacheKey, metaObj, META_TTL_MS);
      return metaObj;
    },

    async getStreams(type, rawId) {
      const cacheKey = `stream:${type}:${rawId}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;

      const { baseId, season, episode } =
        type === 'series'
          ? parseSeriesEpisodeId(rawId)
          : { baseId: rawId, season: null, episode: null };

      const entry = idMap.get(baseId);
      if (!entry) return [];

      const sourceEntries = Object.entries(entry.sources || {});
      const results = await Promise.allSettled(
        sourceEntries.map(([name, source]) => {
          const provider = providerByName.get(name);
          if (!provider?.getStreams) return Promise.resolve([]);
          return provider.getStreams(source, { type, id: rawId, baseId, season, episode });
        })
      );

      const rawStreams = [];
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          rawStreams.push(...res.value);
        } else if (res.status === 'rejected') {
          console.warn(`[stream] ${sourceEntries[idx][0]} failed:`, res.reason?.message || res.reason);
        }
      });

      const sorted = sortStreams(rawStreams);
      cache.set(cacheKey, sorted, STREAM_TTL_MS);
      return sorted;
    }
  };
}
