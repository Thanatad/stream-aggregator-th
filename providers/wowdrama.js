import { load } from 'cheerio';
import { fetchText, fetchJson } from '../src/utils/http.js';
import { resolveGetPlayerMedia } from '../src/utils/getplayer.js';
import { detectAudioType } from '../src/services/normalize.js';

const BASE_URL = 'https://wow-drama.com';
const GETPLAY_HOSTS = ['getplay-cdn.com'];
const CATEGORY_URLS = {
  'sat-series-cn': `${BASE_URL}/category/doo-free-24/`,
  'sat-series-kr': `${BASE_URL}/category/series-korea/`,
  'sat-series-jp': `${BASE_URL}/category/japan-series/`,
  'sat-series-th': `${BASE_URL}/category/the-series-th/`
};
const REQUEST_TIMEOUT_MS = Number(process.env.WOWDRAMA_TIMEOUT_MS) || 60000;
const PAGE_CACHE_TTL_MS = 15 * 60 * 1000;
const PAGE_CACHE_MAX = 50;

const pageCache = new Map();
const inFlightPages = new Map();

async function fetchPage(url) {
  const cached = pageCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    pageCache.delete(url);
    pageCache.set(url, cached);
    return cached.html;
  }

  if (inFlightPages.has(url)) return inFlightPages.get(url);

  const promise = fetchText(url, { timeoutMs: REQUEST_TIMEOUT_MS })
    .then((html) => {
      if (pageCache.size >= PAGE_CACHE_MAX) {
        pageCache.delete(pageCache.keys().next().value);
      }
      pageCache.set(url, { html, expiresAt: Date.now() + PAGE_CACHE_TTL_MS });
      return html;
    })
    .finally(() => {
      inFlightPages.delete(url);
    });

  inFlightPages.set(url, promise);
  return promise;
}

function prefetchCategoryPages(activeUrl) {
  for (const url of Object.values(CATEGORY_URLS)) {
    if (url === activeUrl) continue;
    fetchPage(url).catch(() => {});
  }
}

function parseCards(html) {
  const $ = load(html);
  const items = [];

  $('.-movie').each((_, el) => {
    const card = $(el);
    const linkEl = card.find('.pic a').first();
    const url = linkEl.attr('href');
    if (!url) return;

    const titleText = card.find('.info .entry-title a').first().text().trim();
    const altText = linkEl.attr('alt') || linkEl.attr('title') || titleText;
    const imgEl = card.find('.pic img').first();
    const dataSrc = imgEl.attr('data-wpfc-original-src') || imgEl.attr('data-src') || '';
    const src = imgEl.attr('src') || '';
    const poster = dataSrc || (src.startsWith('data:') ? '' : src);
    const langText = card.find('.imdb').text().trim();

    items.push({
      provider: 'wowdrama',
      url,
      name: titleText || altText,
      rawTitle: altText || titleText,
      poster,
      audioType: detectAudioType(`${langText} ${altText}`)
    });
  });

  return items;
}

export function extractPlayerConfig(html) {
  const $ = load(html);
  let epData = {};
  let miruAjaxUrl = `${BASE_URL}/wp-admin/admin-ajax.php`;
  let miruNonce = '';

  $('script').each((_, el) => {
    const scriptText = $(el).html() || '';
    if (!scriptText.includes('epData')) return;

    const epMatch = scriptText.match(/var\s+epData\s*=\s*(\{[\s\S]*?\});/);
    if (epMatch) {
      try {
        epData = JSON.parse(epMatch[1]);
      } catch {
        epData = {};
      }
    }

    const ajaxMatch = scriptText.match(/var\s+miruAjaxUrl\s*=\s*"([^"]+)"/);
    if (ajaxMatch) miruAjaxUrl = ajaxMatch[1];

    const nonceMatch = scriptText.match(/var\s+miruNonce\s*=\s*"([^"]+)"/);
    if (nonceMatch) miruNonce = nonceMatch[1];
  });

  const tabLabels = {};
  $('.miru-tab-btn').each((_, el) => {
    const btn = $(el);
    const target = btn.attr('data-target');
    if (target) tabLabels[target] = btn.text().trim();
  });

  const groups = [];
  $('.miru-ep-grid').each((_, el) => {
    const grid = $(el);
    const groupId = grid.attr('id') || '';
    const label = tabLabels[groupId] || '';
    const episodes = [];

    grid.find('.miru-ep-btn').each((idx, btnEl) => {
      const btn = $(btnEl);
      const epId = btn.attr('data-ep-id') || btn.attr('data-id');
      if (!epId) return;
      const title =
        btn.find('.miru-ep-title').text().trim() ||
        btn.attr('title')?.trim() ||
        `EP ${idx + 1}`;
      episodes.push({
        epId,
        title,
        episode: parseEpisodeNumber(title, idx + 1)
      });
    });

    if (episodes.length) groups.push({ label, episodes });
  });

  const description =
    $('meta[name="description"]').attr('content')?.trim() ||
    $('.entry-content p').first().text().trim() ||
    '';

  return { epData, miruAjaxUrl, miruNonce, description, groups };
}

function parseEpisodeNumber(title, fallbackIndex) {
  const match = String(title || '').match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : fallbackIndex;
}

function collectEpisodeMap({ epData, groups }) {
  const episodes = new Map();
  if (groups.length) {
    for (const group of groups) {
      for (const ep of group.episodes) {
        if (!episodes.has(ep.episode)) episodes.set(ep.episode, ep.title);
      }
    }
    return episodes;
  }

  Object.values(epData).forEach((ep, idx) => {
    const epNum = parseEpisodeNumber(ep.title, idx + 1);
    if (!episodes.has(epNum)) episodes.set(epNum, ep.title || `EP ${epNum}`);
  });
  return episodes;
}

export const wowdramaProvider = {
  name: 'wowdrama',

  async getCatalog(type, catalogId, extra = {}) {
    if (type !== 'series') return [];

    let targetUrl = null;
    const page = Math.floor((extra.skip || 0) / 16) + 1;

    if (catalogId === 'sat-series-search') {
      if (!extra.search) return [];
      const baseSearch = `${BASE_URL}/?s=${encodeURIComponent(extra.search)}`;
      targetUrl = page > 1 ? `${baseSearch}&paged=${page}` : baseSearch;
    } else if (CATEGORY_URLS[catalogId]) {
      const baseCat = CATEGORY_URLS[catalogId];
      targetUrl = page > 1 ? `${baseCat}page/${page}/` : baseCat;
      if (page === 1) prefetchCategoryPages(targetUrl);
    } else {
      return [];
    }

    const html = await fetchPage(targetUrl);
    return parseCards(html);
  },

  async getMeta(source) {
    const html = await fetchPage(source.url);
    const { epData, groups, description } = extractPlayerConfig(html);

    const episodeMap = collectEpisodeMap({ epData, groups });
    const videos = episodeMap.size
      ? [...episodeMap.entries()]
          .sort(([a], [b]) => a - b)
          .map(([episode, title]) => ({
            season: 1,
            episode,
            title: title || `EP ${episode}`
          }))
      : [{ season: 1, episode: 1, title: 'EP 1' }];

    return {
      description,
      poster: source.poster,
      videos
    };
  },

  async getStreams(source, { episode = 1 }) {
    const html = await fetchPage(source.url);
    const { epData, miruAjaxUrl, miruNonce, groups } = extractPlayerConfig(html);

    const targets = [];
    if (groups.length) {
      for (const group of groups) {
        const targetEp = group.episodes.find((ep) => ep.episode === episode);
        if (!targetEp) continue;
        const tabAudio = detectAudioType(group.label);
        targets.push({
          epId: targetEp.epId,
          title: targetEp.title,
          audioLabel: tabAudio || group.label || source.audioType || 'ซับไทย'
        });
      }
    } else {
      const entries = Object.entries(epData);
      if (!entries.length) return [];
      let targetEntry = entries.find(
        ([, ep], idx) => parseEpisodeNumber(ep.title, idx + 1) === episode
      );
      if (!targetEntry) targetEntry = entries[episode - 1] || entries[0];
      if (targetEntry) {
        targets.push({
          epId: targetEntry[0],
          title: targetEntry[1].title || `EP ${episode}`,
          audioLabel: source.audioType || 'ซับไทย'
        });
      }
    }

    const streams = await Promise.all(
      targets.map(async (target) => {
        let playerUrl = epData[target.epId]?.embed || '';

        if (!playerUrl && miruNonce) {
          try {
            const body = new URLSearchParams({
              action: 'miru_get_api_player_url',
              ep_id: target.epId,
              server_idx: '0',
              nonce: miruNonce
            });
            const res = await fetchJson(miruAjaxUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: source.url
              },
              body: body.toString()
            });
            if (res?.success && res.data?.url) {
              playerUrl = res.data.url;
            }
          } catch {
            return null;
          }
        }

        if (!playerUrl) return null;

        const isDirect = /\.(m3u8|mp4)(\?|$)/i.test(playerUrl);
        let directUrl = isDirect ? playerUrl : '';
        let proxyHeaders = null;
        if (!directUrl) {
          const resolved = await resolveGetPlayerMedia(playerUrl, {
            hosts: GETPLAY_HOSTS,
            parent: 'wow-drama.com'
          });
          if (resolved) {
            directUrl = resolved.url;
            proxyHeaders = resolved.headers;
          }
        }

        return {
          name: `wowdrama [${target.audioLabel}]`,
          title: `${source.title} - ${target.title || `EP ${episode}`}`,
          audioType: target.audioLabel,
          ...(directUrl
            ? {
                url: directUrl,
                ...(proxyHeaders
                  ? {
                      behaviorHints: {
                        notWebReady: true,
                        proxyHeaders: { request: proxyHeaders }
                      }
                    }
                  : {})
              }
            : { externalUrl: playerUrl, behaviorHints: { notWebReady: true } })
        };
      })
    );

    return streams.filter(Boolean);
  }
};
