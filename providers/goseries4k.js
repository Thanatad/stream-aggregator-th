import { load } from 'cheerio';
import { fetchText } from '../src/utils/http.js';
import { detectAudioType } from '../src/services/normalize.js';

const BASE_URL = 'https://goseries4k.com';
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
  const buttons = [];

  $('.mp-ep-btn').each((idx, el) => {
    const btn = $(el);
    const epId = btn.attr('data-id');
    const title = btn.text().trim() || `EP ${idx + 1}`;
    if (epId) {
      buttons.push({
        epId,
        title,
        episode: parseEpisodeNumber(title, idx + 1)
      });
    }
  });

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

  return { buttons, epCache, description };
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
    const { buttons, description } = extractEpisodes(html);

    const videos = buttons.length
      ? buttons.map((b) => ({
          season: 1,
          episode: b.episode,
          title: b.title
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
    const { buttons, epCache } = extractEpisodes(html);

    let target = buttons.find((b) => b.episode === episode);
    if (!target) {
      target = buttons[episode - 1] || buttons[0];
    }

    let playerUrl = '';
    if (target && epCache[target.epId]) {
      playerUrl = extractIframeUrl(epCache[target.epId]);
    } else {
      const firstCached = Object.values(epCache)[episode - 1] || Object.values(epCache)[0];
      playerUrl = extractIframeUrl(firstCached);
    }

    if (!playerUrl) return [];

    const audioLabel = source.audioType || 'ซับไทย';
    const isDirect = /\.(m3u8|mp4)(\?|$)/i.test(playerUrl);

    return [
      {
        name: `goseries4k [${audioLabel}]`,
        title: `${source.title} - ${target?.title || `EP ${episode}`}`,
        audioType: audioLabel,
        ...(isDirect
          ? { url: playerUrl }
          : { externalUrl: playerUrl, behaviorHints: { notWebReady: true } })
      }
    ];
  }
};
