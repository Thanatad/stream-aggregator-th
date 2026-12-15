import { load } from 'cheerio';
import { fetchText } from '../src/utils/http.js';
import { detectAudioType } from '../src/services/normalize.js';

const BASE_URL = 'https://doonungonline.com';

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

    if (!rawTitle || /ซีรี่ย์|ซีรีส์/i.test(rawTitle)) return;

    const poster = imgEl.attr('data-src') || imgEl.attr('src') || '';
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

export const doonungonlineProvider = {
  name: 'doonungonline',

  async getCatalog(type, catalogId, extra = {}) {
    if (type !== 'movie') return [];

    const page = Math.floor((extra.skip || 0) / 32) + 1;
    let targetUrl = null;

    if (catalogId === 'sat-movies-search') {
      if (!extra.search) return [];
      targetUrl = `${BASE_URL}/search_movie/?keyword=${encodeURIComponent(extra.search)}`;
    } else if (catalogId === 'sat-movies-latest') {
      targetUrl = page > 1 ? `${BASE_URL}/page/${page}/` : `${BASE_URL}/`;
    } else {
      return [];
    }

    const html = await fetchText(targetUrl);
    return parseMovieCards(html);
  },

  async getMeta(source) {
    const html = await fetchText(source.url);
    const $ = load(html);
    const description =
      $('meta[name="description"]').attr('content')?.trim() ||
      $('.entry-content p').first().text().trim() ||
      '';

    return {
      description,
      poster: source.poster
    };
  },

  async getStreams(source) {
    const html = await fetchText(source.url);
    const $ = load(html);
    const streams = [];
    const seenUrls = new Set();

    $('iframe').each((_, el) => {
      const playerUrl = $(el).attr('src') || $(el).attr('data-src') || '';
      if (!playerUrl || seenUrls.has(playerUrl)) return;
      if (/facebook\.com|youtube\.com|google/i.test(playerUrl)) return;
      seenUrls.add(playerUrl);

      const audioLabel = source.audioType || 'พากย์ไทย';
      const isDirect = /\.(m3u8|mp4)(\?|$)/i.test(playerUrl);

      streams.push({
        name: `doonungonline [${audioLabel}]`,
        title: source.title,
        audioType: audioLabel,
        ...(isDirect
          ? { url: playerUrl }
          : { externalUrl: playerUrl, behaviorHints: { notWebReady: true } })
      });
    });

    return streams;
  }
};
