import { load } from 'cheerio';
import { fetchText } from '../src/utils/http.js';
import {
  parseGetPlayerEmbedUrl,
  deriveGetPlayerStreamId,
  resolveGetPlayerMedia
} from '../src/utils/getplayer.js';
import { detectAudioType } from '../src/services/normalize.js';

const BASE_URL = 'https://goseries4k.com';
const DOHD_HOSTS = ['dohd007.com'];
const CATEGORY_URLS = {
  'sat-series-cn': `${BASE_URL}/category/${encodeURIComponent('ดู-ซีรี่ย์จีน-ออนไลน์')}/`,
  'sat-series-kr': `${BASE_URL}/category/${encodeURIComponent('ดูซีรี่ย์เกาหลี-ออนไลน์')}/`
};

function parseCards(html) {
  const $ = load(html);
  const items = [];

  $('.-movie').each((_, el) => {
    const card = $(el);
    const linkEl = card.find('.pic a').first();
    const url = linkEl.attr('href');
    if (!url || !url.startsWith(BASE_URL)) return;

    const imgEl = card.find('.pic img').first();
    const titleText =
      card.find('.info .entry-title a').first().text().trim() ||
      imgEl.attr('alt')?.trim() ||
      '';
    const altText = (linkEl.attr('alt') || titleText).replace(/^image\s*:\s*/i, '').trim();

    const dataSrc = imgEl.attr('data-src') || '';
    const src = imgEl.attr('src') || '';
    const poster = dataSrc || (src.startsWith('data:') ? '' : src);

    const badgeText = `${card.find('.qa-label').text()} ${card.find('.imdb').text()} ${altText}`;

    items.push({
      provider: 'goseries4k',
      url,
      name: titleText || altText,
      rawTitle: altText || titleText,
      poster,
      audioType: detectAudioType(badgeText)
    });
  });

  return items;
}

function parseEpisodeNumber(text, fallbackIndex) {
  const match = String(text || '').match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : fallbackIndex;
}

function extractEpisodes(html) {
  const $ = load(html);
  const groups = [];

  $('.mp-ep-group').each((_, el) => {
    const group = $(el);
    const list = group.children('.mp-epg-list').first();
    if (!list.length) return;
    const label = group.children('.mp-epg-title').first().text().trim();
    const episodes = [];

    list.find('.mp-ep-btn').each((idx, btnEl) => {
      const btn = $(btnEl);
      const epId = btn.attr('data-id');
      if (!epId) return;
      const title = btn.text().trim() || `EP ${idx + 1}`;
      episodes.push({
        epId,
        title,
        episode: parseEpisodeNumber(title, idx + 1)
      });
    });

    if (episodes.length) groups.push({ label, episodes });
  });

  const buttons = [];
  if (!groups.length) {
    $('.mp-ep-btn').each((idx, el) => {
      const btn = $(el);
      const epId = btn.attr('data-id');
      if (!epId) return;
      const title = btn.text().trim() || `EP ${idx + 1}`;
      buttons.push({
        epId,
        title,
        episode: parseEpisodeNumber(title, idx + 1)
      });
    });
  }

  let epCache = {};
  const cacheMatch = html.match(/window\.miru_ep_cache\s*=\s*(\{[\s\S]*?\});/);
  if (cacheMatch) {
    try {
      epCache = JSON.parse(cacheMatch[1]);
    } catch {
      epCache = {};
    }
  }

  const description =
    $('meta[name="description"]').attr('content')?.trim() ||
    $('.entry-content p').first().text().trim() ||
    '';

  return { groups, buttons, epCache, description };
}

function extractIframeUrl(fragmentHtml) {
  if (!fragmentHtml) return '';
  const $ = load(fragmentHtml);
  const iframe = $('iframe').first();
  const dataSrc = iframe.attr('data-src') || '';
  const src = iframe.attr('src') || '';
  if (dataSrc && dataSrc !== 'about:blank') return dataSrc;
  if (src && src !== 'about:blank') return src;
  return '';
}

export function parseDohdEmbedUrl(value) {
  return parseGetPlayerEmbedUrl(value, DOHD_HOSTS);
}

export function deriveDohdStreamId(md5, secretKey) {
  return deriveGetPlayerStreamId(md5, secretKey);
}

export const goseries4kProvider = {
  name: 'goseries4k',

  async getCatalog(type, catalogId, extra = {}) {
    if (type !== 'series') return [];

    const page = Math.floor((extra.skip || 0) / 16) + 1;
    let targetUrl = null;

    if (catalogId === 'sat-series-search') {
      if (!extra.search) return [];
      const baseSearch = `${BASE_URL}/?s=${encodeURIComponent(extra.search)}`;
      targetUrl = page > 1 ? `${baseSearch}&paged=${page}` : baseSearch;
    } else if (CATEGORY_URLS[catalogId]) {
      const baseCat = CATEGORY_URLS[catalogId];
      targetUrl = page > 1 ? `${baseCat}page/${page}/` : baseCat;
    } else {
      return [];
    }

    const html = await fetchText(targetUrl);
    return parseCards(html);
  },

  async getMeta(source) {
    const html = await fetchText(source.url);
    const { groups, buttons, description } = extractEpisodes(html);

    const episodeMap = new Map();
    if (groups.length) {
      for (const group of groups) {
        for (const ep of group.episodes) {
          if (!episodeMap.has(ep.episode)) episodeMap.set(ep.episode, ep.title);
        }
      }
    } else {
      for (const ep of buttons) {
        if (!episodeMap.has(ep.episode)) episodeMap.set(ep.episode, ep.title);
      }
    }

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
    const html = await fetchText(source.url);
    const { groups, buttons, epCache } = extractEpisodes(html);

    const hasGroups = groups.length > 0;
    const targets = [];

    if (hasGroups) {
      for (const group of groups) {
        const target = group.episodes.find((ep) => ep.episode === episode);
        if (!target) continue;
        const tabAudio = detectAudioType(group.label);
        targets.push({
          ...target,
          audioLabel: tabAudio || group.label || source.audioType || 'ซับไทย'
        });
      }
    } else {
      let target = buttons.find((b) => b.episode === episode);
      if (!target) target = buttons[episode - 1] || buttons[0];
      if (target) {
        targets.push({
          ...target,
          audioLabel: source.audioType || 'ซับไทย'
        });
      }
    }

    if (!targets.length) return [];

    const streams = await Promise.all(
      targets.map(async (target) => {
        let playerUrl = '';
        if (epCache[target.epId]) {
          playerUrl = extractIframeUrl(epCache[target.epId]);
        } else if (!hasGroups) {
          const fallback = Object.values(epCache)[episode - 1] || Object.values(epCache)[0];
          playerUrl = extractIframeUrl(fallback);
        }

        if (!playerUrl) return null;

        const isDirect = /\.(m3u8|mp4)(\?|$)/i.test(playerUrl);
        let directUrl = isDirect ? playerUrl : '';
        let proxyHeaders = null;
        if (!directUrl) {
          const resolved = await resolveGetPlayerMedia(playerUrl, {
            hosts: DOHD_HOSTS,
            parent: 'goseries4k.com'
          });
          if (resolved) {
            directUrl = resolved.url;
            proxyHeaders = resolved.headers;
          }
        }

        return {
          name: `goseries4k [${target.audioLabel}]`,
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
