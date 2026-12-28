import {
  cache,
  CATALOG_TTL_MS,
  CATALOG_FAILURE_TTL_MS,
  META_TTL_MS,
  STREAM_TTL_MS,
  STREAM_FAILURE_TTL_MS
} from './cache.js';
import { deduplicateItems } from './deduplicator.js';
import { sortStreams } from './streamSorter.js';

export const HOME_CATALOGS = [
  { type: 'movie', catalogId: 'sat-movies-latest' },
  { type: 'series', catalogId: 'sat-series-cn' },
  { type: 'series', catalogId: 'sat-series-kr' },
  { type: 'series', catalogId: 'sat-series-jp' },
  { type: 'series', catalogId: 'sat-series-th' }
];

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

function isTimeoutError(error) {
  const name = error?.name || '';
  const message = error?.message || '';
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    /timeout|timed out|aborted/i.test(message)
  );
}

function formatCatalogLabel(type, catalogId, extra) {
  const parts = [`${type}/${catalogId}`];
  if (extra.search) {
    parts.push(`search=${JSON.stringify(String(extra.search).slice(0, 60))}`);
  }
  if (extra.skip) {
    parts.push(`skip=${extra.skip}`);
  }
  return parts.join(' ');
}

/**
 * Create the aggregator service coordinating providers, caching, deduplication, and sorting.
 */
export function createAggregator({
  providers,
  idMap,
  catalogTtlMs = CATALOG_TTL_MS,
  streamTtlMs = STREAM_TTL_MS,
  streamFailureTtlMs = STREAM_FAILURE_TTL_MS
}) {
  const providerByName = new Map(providers.map((p) => [p.name, p]));
  const inFlightCatalogs = new Map();

  async function fetchCatalog(cacheKey, type, catalogId, extra, cacheState) {
    const label = formatCatalogLabel(type, catalogId, extra);
    const startedAt = Date.now();

    const results = await Promise.allSettled(
      providers.map(async (provider) => {
        const providerStartedAt = Date.now();
        try {
          const items = await provider.getCatalog(type, catalogId, extra);
          const elapsed = Date.now() - providerStartedAt;
          const count = Array.isArray(items) ? items.length : 0;
          console.log(`[catalog] ${label} ${provider.name} ${elapsed}ms items=${count}`);
          return items;
        } catch (error) {
          const elapsed = Date.now() - providerStartedAt;
          const status = isTimeoutError(error) ? 'timeout' : 'failed';
          console.warn(
            `[catalog] ${label} ${provider.name} ${status} ${elapsed}ms: ${error?.message || error}`
          );
          throw error;
        }
      })
    );

    const rawItems = [];
    for (const result of results) {
      if (result.status === 'fulfilled' && Array.isArray(result.value)) {
        rawItems.push(...result.value);
      }
    }

    const hadFailure = results.some((result) => result.status === 'rejected');
    const metas = deduplicateItems(type, rawItems, idMap);
    const ttlMs =
      hadFailure && rawItems.length === 0
        ? Math.min(catalogTtlMs, CATALOG_FAILURE_TTL_MS)
        : catalogTtlMs;
    cache.set(cacheKey, metas, ttlMs);
    console.log(
      `[catalog] ${label} total ${Date.now() - startedAt}ms items=${metas.length} (${cacheState}${
        hadFailure ? ', provider-failed' : ''
      }, ttl=${Math.round(ttlMs / 1000)}s)`
    );
    return metas;
  }

  function revalidateCatalog(cacheKey, type, catalogId, extra) {
    if (inFlightCatalogs.has(cacheKey)) return;
    const promise = fetchCatalog(cacheKey, type, catalogId, extra, 'stale-revalidate');
    inFlightCatalogs.set(cacheKey, promise);
    promise
      .catch((error) => {
        console.warn(
          `[catalog] ${formatCatalogLabel(type, catalogId, extra)} revalidate failed:`,
          error?.message || error
        );
      })
      .finally(() => inFlightCatalogs.delete(cacheKey));
  }

  async function getCatalog(type, catalogId, extra = {}) {
    const cacheKey = `catalog:${type}:${catalogId}:${extra.search || ''}:${extra.skip || 0}`;
    const cached = cache.getEntry(cacheKey);

    if (cached && !cached.expired) return cached.value;

    if (cached && cached.expired) {
      setImmediate(() => revalidateCatalog(cacheKey, type, catalogId, extra));
      return cached.value;
    }

    if (inFlightCatalogs.has(cacheKey)) return inFlightCatalogs.get(cacheKey);

    const promise = fetchCatalog(cacheKey, type, catalogId, extra, 'miss');
    inFlightCatalogs.set(cacheKey, promise);
    promise.then(
      () => inFlightCatalogs.delete(cacheKey),
      () => inFlightCatalogs.delete(cacheKey)
    );
    return promise;
  }

  async function warmCatalogs(catalogs = HOME_CATALOGS) {
    const startedAt = Date.now();
    const results = [];

    for (const { type, catalogId, extra = {} } of catalogs) {
      try {
        await getCatalog(type, catalogId, extra);
        results.push({ type, catalogId, status: 'fulfilled' });
      } catch (error) {
        results.push({ type, catalogId, status: 'rejected', reason: error });
        console.warn(
          `[catalog] warm-up ${formatCatalogLabel(type, catalogId, extra)} failed:`,
          error?.message || error
        );
      }
    }

    console.log(`[catalog] warm-up finished in ${Date.now() - startedAt}ms`);
    return results;
  }

  async function getMeta(type, id) {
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
      poster,
      ...(description ? { description } : {}),
      ...(type === 'series' ? { videos } : {})
    };

    cache.set(cacheKey, metaObj, META_TTL_MS);
    return metaObj;
  }

  async function getStreams(type, rawId) {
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
    cache.set(cacheKey, sorted, sorted.length ? streamTtlMs : streamFailureTtlMs);
    return sorted;
  }

  return { getCatalog, getMeta, getStreams, warmCatalogs };
}
