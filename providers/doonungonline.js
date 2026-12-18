import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { fetchText, fetchJson, USER_AGENT } from '../src/utils/http.js';
import { detectAudioType } from '../src/services/normalize.js';

const BASE_URL = 'https://doonungonline.com';
const REQUEST_HEADERS = { Referer: `${BASE_URL}/` };
const PROXYPLAYER_ORIGIN = 'https://proxyplayerth.com/';
const SERIES_CATEGORY_IDS = new Set([15850, 15838, 15846, 15847, 15853]);
const SERIES_MARKERS =
  /ซีรีส์|ซีรีย์|ซีรี่ส์|ซีรี่|ซีซั่น|ซีซัน|\bSeason\b|\bSS\.?\s*\d+|\bEP\.?\s*\d+|ตอนที่|ตอนเดียว|จบแล้ว|ครบทุกตอน|ยังไม่จบ|\bthe series\b/i;
const IMAGE_ATTRS = [
  'src',
  'data-src',
  'data-lazy-src',
  'data-original',
  'data-lazy',
  'data-image',
  'data-bg'
];
const SRCSET_ATTRS = ['srcset', 'data-srcset'];
const PLACEHOLDER_PATTERN =
  /(?:^|[/_-])(?:blank|placeholder|spacer|transparent|lazy|loading|no[-_]?image|1x1|pixel)(?:[/_.-]|$)/i;
const EPISODE_ELEMENT_PATTERN =
  /class\s*=\s*["'][^"']*\bepisode-button\b|data-episode\s*=|\bdata-name\s*=\s*["']EP\s*0?\d+/i;
const DETAIL_CHECK_CONCURRENCY = 6;
const DETAIL_CHECK_TIMEOUT_MS = 10000;
const DETAIL_CACHE_MAX = 2000;
const DETAIL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CATALOG_PAGE_SIZE = 32;
const CATALOG_LIST_TTL_MS = 15 * 60 * 1000;
const CATALOG_LIST_MAX = 20;
const CATALOG_MAX_PAGES_PER_REQUEST = 5;
const CATALOG_REST_TIMEOUT_MS = 15000;
const REST_FIELDS = 'id,link,title,date,categories,_links,_embedded';
const catalogLists = new Map();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DETAIL_CACHE_PATH = path.resolve(__dirname, '../data/doonung-detail-cache.json');

function detailCachePath() {
  return process.env.DOONUNG_DETAIL_CACHE_PATH || DEFAULT_DETAIL_CACHE_PATH;
}

function fetchPage(url, options = {}) {
  return fetchText(url, {
    headers: REQUEST_HEADERS,
    acceptStatuses: [500],
    ...options
  });
}

function isPlaceholderImage(value) {
  const src = String(value || '').trim();
  if (!src) return true;
  if (/^(?:data|blob|about):/i.test(src)) return true;
  if (/\.svg(?:[?#]|$)/i.test(src)) return true;
  return PLACEHOLDER_PATTERN.test(src);
}

function resolveImageUrl(value, baseUrl = BASE_URL) {
  const src = String(value || '').trim();
  if (!src) return '';
  try {
    const url = new URL(src, `${baseUrl}/`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

/**
 * Pick the first real (non-placeholder) image URL and make it absolute.
 */
export function pickPosterUrl(candidates, baseUrl = BASE_URL) {
  for (const candidate of candidates || []) {
    if (isPlaceholderImage(candidate)) continue;
    const resolved = resolveImageUrl(candidate, baseUrl);
    if (resolved) return resolved;
  }
  return '';
}

function extractPoster(imgEl) {
  const candidates = [];
  for (const attr of IMAGE_ATTRS) {
    const value = imgEl.attr(attr);
    if (value) candidates.push(value);
  }
  for (const attr of SRCSET_ATTRS) {
    const value = imgEl.attr(attr);
    if (!value) continue;
    for (const part of value.split(',')) {
      const src = part.trim().split(/\s+/)[0];
      if (src) candidates.push(src);
    }
  }
  return pickPosterUrl(candidates);
}

function isProxyPlayerUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'proxyplayerth.com' || host.endsWith('.proxyplayerth.com');
  } catch {
    return false;
  }
}

function extractDirectMedia(html) {
  const text = String(html).replace(/\\\//g, '/');
  const assigned = text.match(
    /(?<![\w-])(?:url|file|src|source)\s*[:=]\s*['"]([^'"]+?\.(?:m3u8|mp4)(?:\?[^'"]*)?)['"]/i
  );
  if (assigned) return assigned[1];

  const m3u8 = text.match(/https?:[^"'\\\s<>]+?\.m3u8(?:\?[^"'\\\s<>]*)?/i);
  if (m3u8) return m3u8[0];

  const mp4 = text.match(/https?:[^"'\\\s<>]+?\.mp4(?:\?[^"'\\\s<>]*)?/i);
  return mp4 ? mp4[0] : '';
}

function mediaUrlVariants(url) {
  const variants = [url];
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/');
    const index = segments.findIndex(
      (segment, i) => i < segments.length - 1 && /\.(?:mp4|mkv|avi|mov)$/i.test(segment)
    );
    if (index === -1) return variants;

    const name = segments[index];
    const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    const stem = name.slice(0, -(ext.length + 1));
    const candidates = new Set([
      stem
        .split('.')
        .map((token) => token.charAt(0).toUpperCase() + token.slice(1))
        .join('.'),
      stem.toLowerCase()
    ]);

    for (const candidate of candidates) {
      if (candidate === stem) continue;
      const next = [...segments];
      next[index] = `${candidate}.${ext}`;
      parsed.pathname = next.join('/');
      const variant = parsed.toString();
      if (!variants.includes(variant)) variants.push(variant);
    }
  } catch {
    return variants;
  }
  return variants;
}

function isHlsBody(body) {
  return /#EXTM3U/.test(String(body).slice(0, 512));
}

async function probeHls(url) {
  const request = async (withRange) => {
    try {
      const headers = {
        Referer: PROXYPLAYER_ORIGIN,
        'User-Agent': USER_AGENT,
        Accept: '*/*'
      };
      if (withRange) headers.Range = 'bytes=0-2047';
      const body = await fetchText(url, { headers, timeoutMs: 4000 });
      return { body, status: 200 };
    } catch (error) {
      return { body: '', status: Number(error?.status) || 0 };
    }
  };

  let result = await request(true);
  if (isHlsBody(result.body)) return { playable: true, status: 200 };
  if (result.status !== 404) {
    result = await request(false);
    if (isHlsBody(result.body)) return { playable: true, status: 200 };
  }
  return { playable: false, status: result.status };
}

async function resolvePlayableMedia(url) {
  for (const candidate of mediaUrlVariants(url)) {
    const { playable, status } = await probeHls(candidate);
    if (playable) return candidate;
    if (status !== 404) break;
  }
  return '';
}

async function resolveProxyMedia(url, depth = 0, visited = new Set()) {
  if (depth > 4 || !url || visited.has(url) || !isProxyPlayerUrl(url)) return '';
  visited.add(url);

  const isStreamPage = /\/vod-stream\//.test(url);
  let html;
  try {
    html = await fetchText(url, {
      headers: {
        Referer: isStreamPage ? PROXYPLAYER_ORIGIN : `${BASE_URL}/`,
        'User-Agent': USER_AGENT
      },
      timeoutMs: 6000
    });
  } catch {
    return '';
  }

  const $ = load(html);
  const playerIframe = $('#player_iframe').first();
  const dataSrc = playerIframe.attr('data-src');
  const iframeSrc = dataSrc && dataSrc !== 'about:blank' ? dataSrc : playerIframe.attr('src');
  if (iframeSrc && iframeSrc !== 'about:blank' && /^https?:/i.test(iframeSrc)) {
    return resolveProxyMedia(iframeSrc, depth + 1, visited);
  }

  if (/ads_movie|skip_ads/i.test(html)) return '';
  return extractDirectMedia(html);
}

function canonicalUrl(value) {
  try {
    return decodeURIComponent(new URL(value).pathname).replace(/\/+$/, '').toLowerCase();
  } catch {
    return String(value || '').replace(/\/+$/, '').toLowerCase();
  }
}

function extractSlug(value) {
  try {
    const path = new URL(value).pathname.replace(/^\/+|\/+$/g, '');
    return path && !path.includes('/') ? path : '';
  } catch {
    return '';
  }
}

export function isSeriesTitle(value) {
  return SERIES_MARKERS.test(String(value || ''));
}

function isSeriesCard(url, title) {
  if (isSeriesTitle(title)) return true;
  let decodedUrl = url;
  try {
    decodedUrl = decodeURIComponent(url);
  } catch {
    decodedUrl = String(url || '');
  }
  return /ซีรี่|ซีรีส์|ซีรีย์|ซีรี่ส์|\/series(?:[-/]|$)/i.test(decodedUrl);
}

export function hasEpisodeElements(html) {
  return EPISODE_ELEMENT_PATTERN.test(String(html || ''));
}

const detailSeriesCache = new Map();
let detailCacheLoaded = false;
let detailSaveTimer = null;

function loadDetailCache() {
  if (detailCacheLoaded) return;
  detailCacheLoaded = true;
  try {
    const raw = fs.readFileSync(detailCachePath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    const now = Date.now();
    for (const [url, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.value !== 'boolean') continue;
      if (entry.expiresAt && entry.expiresAt <= now) continue;
      detailSeriesCache.set(url, entry);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('[doonungonline] detail cache unreadable, starting fresh:', error.message);
    }
  }
}

function saveDetailCache() {
  const cachePath = detailCachePath();
  const payload = JSON.stringify(Object.fromEntries(detailSeriesCache));
  const dir = path.dirname(cachePath);
  const tmpPath = `${cachePath}.tmp`;
  fsp
    .mkdir(dir, { recursive: true })
    .then(() => fsp.writeFile(tmpPath, payload, 'utf8'))
    .then(() => fsp.rename(tmpPath, cachePath))
    .catch((error) => {
      console.warn('[doonungonline] detail cache write failed:', error.message);
    });
}

function scheduleDetailCacheSave() {
  if (detailSaveTimer) clearTimeout(detailSaveTimer);
  detailSaveTimer = setTimeout(() => {
    detailSaveTimer = null;
    saveDetailCache();
  }, 500);
  detailSaveTimer.unref?.();
}

function rememberDetailSeries(url, value) {
  loadDetailCache();
  if (!detailSeriesCache.has(url) && detailSeriesCache.size >= DETAIL_CACHE_MAX) {
    const oldest = detailSeriesCache.keys().next().value;
    detailSeriesCache.delete(oldest);
  }
  detailSeriesCache.set(url, { value, expiresAt: Date.now() + DETAIL_CACHE_TTL_MS });
  scheduleDetailCacheSave();
}

function extractHtmlTitle(html) {
  const match = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? match[1].trim() : '';
}

async function isSeriesDetail(url) {
  loadDetailCache();
  const cached = detailSeriesCache.get(url);
  if (cached) {
    if (!cached.expiresAt || cached.expiresAt > Date.now()) return cached.value;
    detailSeriesCache.delete(url);
  }
  try {
    const html = await fetchPage(url, { timeoutMs: DETAIL_CHECK_TIMEOUT_MS });
    const result = hasEpisodeElements(html) || isSeriesTitle(extractHtmlTitle(html));
    rememberDetailSeries(url, result);
    return result;
  } catch {
    return false;
  }
}

async function filterSeriesDetails(items) {
  if (!items.length) return items;
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await isSeriesDetail(items[index].url);
    }
  }

  const workers = Array.from(
    { length: Math.min(DETAIL_CHECK_CONCURRENCY, items.length) },
    worker
  );
  await Promise.all(workers);
  return items.filter((_, index) => !results[index]);
}

async function fetchSeriesUrlSet(items) {
  const slugs = Array.from(new Set(items.map((item) => extractSlug(item.url)).filter(Boolean)));
  if (!slugs.length) return new Set();

  const targetUrl = `${BASE_URL}/wp-json/wp/v2/posts?slug=${slugs.join(',')}&per_page=100&_fields=link,categories`;
  const posts = await fetchJson(targetUrl, {
    headers: { ...REQUEST_HEADERS, Accept: 'application/json' }
  });

  const seriesUrls = new Set();
  if (Array.isArray(posts)) {
    for (const post of posts) {
      const categories = Array.isArray(post.categories) ? post.categories : [];
      if (categories.some((id) => SERIES_CATEGORY_IDS.has(id))) {
        seriesUrls.add(canonicalUrl(post.link));
      }
    }
  }
  return seriesUrls;
}

function parseMovieCards(html) {
  const $ = load(html);
  const items = [];

  $('.movie_box').each((_, el) => {
    const card = $(el);
    const linkEl = card.find('a').first();
    const url = linkEl.attr('href');
    if (!url || !url.startsWith(BASE_URL)) return;

    const imgEl = card.find('img').first();
    const pText = card.find('p').first().text().trim();
    const altText = imgEl.attr('alt')?.trim() || pText;
    const rawTitle = altText || pText;
    if (!rawTitle) return;

    const poster = extractPoster(imgEl);
    const langText = card.find('.movie-lang').text().trim();

    items.push({
      provider: 'doonungonline',
      url,
      name: pText || rawTitle,
      rawTitle,
      poster,
      audioType: detectAudioType(`${langText} ${rawTitle}`)
    });
  });

  return items;
}

function decodeHtml(value) {
  return load(String(value || '')).text().trim();
}

function mapRestPost(post) {
  const title = decodeHtml(post?.title?.rendered || '');
  if (!title) return null;
  const url = post?.link || '';
  if (!url) return null;

  const media = post?._embedded?.['wp:featuredmedia']?.[0];
  const poster =
    media?.source_url ||
    media?.media_details?.sizes?.full?.source_url ||
    media?.media_details?.sizes?.large?.source_url ||
    '';

  return {
    provider: 'doonungonline',
    url,
    name: title,
    rawTitle: title,
    poster,
    audioType: detectAudioType(title),
    categories: Array.isArray(post?.categories) ? post.categories : []
  };
}

function buildRestPostsUrl(page, search) {
  const params = new URLSearchParams({
    per_page: String(CATALOG_PAGE_SIZE),
    page: String(page),
    orderby: 'date',
    order: 'desc',
    _embed: 'wp:featuredmedia',
    _fields: REST_FIELDS
  });
  if (search) params.set('search', search);
  return `${BASE_URL}/wp-json/wp/v2/posts?${params.toString()}`;
}

function fetchRestPosts(page, search) {
  return fetchJson(buildRestPostsUrl(page, search), {
    headers: { ...REQUEST_HEADERS, Accept: 'application/json' },
    timeoutMs: CATALOG_REST_TIMEOUT_MS
  });
}

function isSeriesByMetadata(item) {
  if ((item.categories || []).some((id) => SERIES_CATEGORY_IDS.has(id))) return true;
  return isSeriesCard(item.url, item.name);
}

async function filterRestSeries(items) {
  const prelimMovies = items.filter((item) => !isSeriesByMetadata(item));
  return filterSeriesDetails(prelimMovies);
}

function getCatalogList(key) {
  const now = Date.now();
  const existing = catalogLists.get(key);
  if (existing && existing.expiresAt > now) return existing;

  if (existing) catalogLists.delete(key);
  const state = {
    items: [],
    nextPage: 1,
    exhausted: false,
    expiresAt: now + CATALOG_LIST_TTL_MS,
    loading: null
  };
  catalogLists.set(key, state);
  while (catalogLists.size > CATALOG_LIST_MAX) {
    catalogLists.delete(catalogLists.keys().next().value);
  }
  return state;
}

async function loadNextCatalogPage(state, search) {
  if (state.exhausted) return;
  if (state.loading) return state.loading;

  state.loading = (async () => {
    const page = state.nextPage;
    let posts;
    try {
      posts = await fetchRestPosts(page, search);
    } catch (error) {
      if (Number(error?.status) === 400) {
        state.exhausted = true;
        return;
      }
      throw error;
    }

    if (!Array.isArray(posts) || posts.length === 0) {
      state.exhausted = true;
      return;
    }

    const mapped = posts.map(mapRestPost).filter(Boolean);
    const movies = await filterRestSeries(mapped);
    state.items.push(...movies);
    state.nextPage = page + 1;
    if (posts.length < CATALOG_PAGE_SIZE) state.exhausted = true;
  })().finally(() => {
    state.loading = null;
  });

  return state.loading;
}

async function getMovieCatalogFromRest(catalogId, extra) {
  const search = catalogId === 'sat-movies-search' ? String(extra.search || '').trim() : '';
  if (catalogId === 'sat-movies-search' && !search) return [];

  const skip = Math.max(0, Number.parseInt(extra.skip, 10) || 0);
  const key = catalogId === 'sat-movies-search' ? `search:${search.toLowerCase()}` : 'latest';
  const state = getCatalogList(key);

  let pagesLoaded = 0;
  while (
    !state.exhausted &&
    state.items.length <= skip &&
    pagesLoaded < CATALOG_MAX_PAGES_PER_REQUEST
  ) {
    await loadNextCatalogPage(state, search);
    pagesLoaded += 1;
  }

  return state.items.slice(skip, skip + CATALOG_PAGE_SIZE);
}

async function getMovieCatalogFromHomepage(catalogId, extra = {}) {
  const page = Math.floor((Number(extra.skip) || 0) / 32) + 1;
  let targetUrl = null;

  if (catalogId === 'sat-movies-search') {
    if (!extra.search) return [];
    targetUrl = `${BASE_URL}/search_movie/?keyword=${encodeURIComponent(extra.search)}`;
  } else {
    targetUrl = page > 1 ? `${BASE_URL}/page/${page}/` : `${BASE_URL}/`;
  }

  const html = await fetchPage(targetUrl);
  const items = parseMovieCards(html);
  const prelimMovies = items.filter(
    (item) => !isSeriesCard(item.url, `${item.name} ${item.rawTitle}`)
  );

  const [seriesUrls, detailMovies] = await Promise.all([
    fetchSeriesUrlSet(items).catch(() => new Set()),
    filterSeriesDetails(prelimMovies)
  ]);

  return detailMovies.filter((item) => !seriesUrls.has(canonicalUrl(item.url)));
}

export const doonungonlineProvider = {
  name: 'doonungonline',

  async getCatalog(type, catalogId, extra = {}) {
    if (type !== 'movie') return [];
    if (catalogId !== 'sat-movies-latest' && catalogId !== 'sat-movies-search') return [];
    if (catalogId === 'sat-movies-search' && !extra.search) return [];

    try {
      return await getMovieCatalogFromRest(catalogId, extra);
    } catch (error) {
      console.warn(
        '[doonungonline] REST catalog failed, falling back to homepage:',
        error?.message || error
      );
      return getMovieCatalogFromHomepage(catalogId, extra);
    }
  },

  async getMeta(source, context = {}) {
    const html = await fetchPage(source.url);
    const $ = load(html);
    if (context.type === 'movie' && hasEpisodeElements(html)) return null;

    const description =
      $('meta[name="description"]').attr('content')?.trim() ||
      $('.entry-content p').first().text().trim() ||
      '';

    return {
      description,
      poster: source.poster
    };
  },

  async getStreams(source, context = {}) {
    const html = await fetchPage(source.url);
    const $ = load(html);
    if (context.type === 'movie' && hasEpisodeElements(html)) return [];

    const seenUrls = new Set();
    const playerUrls = [];

    $('iframe').each((_, el) => {
      const playerUrl = $(el).attr('src') || $(el).attr('data-src') || '';
      if (!playerUrl || seenUrls.has(playerUrl)) return;
      if (/facebook\.com|youtube\.com|google/i.test(playerUrl)) return;
      seenUrls.add(playerUrl);
      playerUrls.push(playerUrl);
    });

    const audioLabel = source.audioType || 'พากย์ไทย';
    const streams = [];

    for (const playerUrl of playerUrls) {
      let directUrl = /\.(m3u8|mp4)(\?|$)/i.test(playerUrl) ? playerUrl : '';
      let viaProxy = false;

      if (!directUrl && isProxyPlayerUrl(playerUrl)) {
        const extracted = await resolveProxyMedia(playerUrl);
        if (extracted) {
          viaProxy = true;
          directUrl = (await resolvePlayableMedia(extracted)) || extracted;
        }
      }

      if (!directUrl) continue;

      streams.push({
        name: `doonungonline [${audioLabel}]`,
        title: source.title,
        audioType: audioLabel,
        url: directUrl,
        ...(viaProxy
          ? {
              behaviorHints: {
                notWebReady: true,
                proxyHeaders: {
                  request: {
                    Referer: PROXYPLAYER_ORIGIN,
                    'User-Agent': USER_AGENT
                  }
                }
              }
            }
          : {})
      });
    }

    return streams;
  }
};
