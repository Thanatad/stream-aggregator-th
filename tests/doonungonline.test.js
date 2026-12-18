import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  isSeriesTitle,
  pickPosterUrl,
  hasEpisodeElements,
  doonungonlineProvider
} from '../providers/doonungonline.js';

process.env.DOONUNG_DETAIL_CACHE_PATH = path.join(
  os.tmpdir(),
  `doonung-detail-cache-test-${process.pid}.json`
);

describe('isSeriesTitle', () => {
  it('matches all Thai series spellings and episode markers', () => {
    for (const title of [
      'ซีรีย์วาย สัมผัสกันต์ธีร์ Teach Me Touch Me (2026)',
      'ดูซีรีส์จีน The Substitute Princess',
      'ซีรี่ส์เกาหลี Signal 2',
      'ซีรี่ฝรั่ง Season 1',
      'ตอนที่ 5',
      'ตอนเดียวจบ',
      'EP01',
      'EP. 12',
      'SS2',
      'Season 3',
      'The Series'
    ]) {
      assert.equal(isSeriesTitle(title), true, title);
    }
  });

  it('does not flag standalone movie titles', () => {
    for (const title of [
      'Trust (2025) ล่อเธอไปเชือด',
      'The Substitute (2026)',
      'The Good Boss (2026) เจ้านายแสนดี',
      'ท่าแร่ Tha Rae: The Exorcist',
      'Avatar: Fire and Ash (2025) ชนโรง',
      'Pressure (2026)'
    ]) {
      assert.equal(isSeriesTitle(title), false, title);
    }
  });
});

describe('hasEpisodeElements', () => {
  it('detects real episode buttons but ignores CSS/JS selectors', () => {
    assert.equal(
      hasEpisodeElements('<button class="episode-button" data-source="x">EP01</button>'),
      true
    );
    assert.equal(hasEpisodeElements('<div class="episode-button">EP02</div>'), true);
    assert.equal(hasEpisodeElements('<button data-episode="1">Part 1</button>'), true);
    assert.equal(hasEpisodeElements('<button data-name="EP02">EP02</button>'), true);
    assert.equal(
      hasEpisodeElements('<style>.episode-button{color:red}</style><script>jQuery(".episode-button").click()</script>'),
      false
    );
  });
});

describe('pickPosterUrl', () => {
  const base = 'https://doonungonline.com';

  it('prefers a real image over placeholder src and resolves relative URLs', () => {
    assert.equal(
      pickPosterUrl(['data:image/gif;base64,R0lGODlhAQABAAAAACw=', '/wp-content/a.jpg'], base),
      'https://doonungonline.com/wp-content/a.jpg'
    );
    assert.equal(
      pickPosterUrl(
        ['https://doonungonline.com/wp-content/blank.gif', 'data:image/gif;base64,abc', '/a/b.png'],
        base
      ),
      'https://doonungonline.com/a/b.png'
    );
  });

  it('resolves protocol-relative URLs and keeps absolute image URLs', () => {
    assert.equal(pickPosterUrl(['//cdn.example.com/p.jpg'], base), 'https://cdn.example.com/p.jpg');
    assert.equal(
      pickPosterUrl(['https://cdn.example.com/p.jpg'], base),
      'https://cdn.example.com/p.jpg'
    );
  });

  it('returns an empty string when every candidate is a placeholder', () => {
    assert.equal(pickPosterUrl(['data:image/svg+xml;base64,abc', '', null], base), '');
  });
});

function mockResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

const SOURCE_PAGE = `
  <iframe id="player_iframe" src="https://proxyplayerth.com/vod/TOKEN"></iframe>
`;

const VOD_PAGE = `
  <iframe id="player_iframe" data-src="https://proxyplayerth.com/vod-stream/TOKEN"></iframe>
`;

const DIRECT_M3U8 = 'https://cdn.test/movie.m3u8';

function restPost({ id, slug, title, categories = [], poster }) {
  return {
    id,
    link: `https://doonungonline.com/${slug}/`,
    title: { rendered: title },
    categories,
    _embedded: poster ? { 'wp:featuredmedia': [{ source_url: poster }] } : {}
  };
}

const MOVIE_DETAIL_HTML = '<html><head><title>Movie</title></head><body>description</body></html>';
const SERIES_DETAIL_HTML =
  '<html><body><button class="episode-button" data-name="EP01">EP01</button></body></html>';

describe('doonungonline getCatalog (WP REST)', () => {
  it('maps REST movies, filters series, and slices by skip offset without duplicates', async () => {
    const originalFetch = globalThis.fetch;
    const requested = [];
    globalThis.fetch = async (url) => {
      const target = String(url);
      requested.push(target);
      const parsed = new URL(target);

      if (parsed.pathname === '/wp-json/wp/v2/posts') {
        const page = Number(parsed.searchParams.get('page'));
        if (parsed.searchParams.get('search')) {
          if (page === 1) {
            const filler = Array.from({ length: 29 }, (_, index) =>
              restPost({
                id: 200 + index,
                slug: `search-filler-${index}`,
                title: `Search Filler ${index}`,
                categories: [15838]
              })
            );
            return mockResponse(
              200,
              JSON.stringify([
                restPost({ id: 1, slug: 'search-movie-a', title: 'Search Movie A (2026)' }),
                restPost({ id: 2, slug: 'search-movie-b', title: 'Search Movie B (2026)' }),
                restPost({ id: 3, slug: 'search-series', title: 'Search Series Season 1' }),
                ...filler
              ])
            );
          }
          if (page === 2) {
            return mockResponse(
              200,
              JSON.stringify([
                restPost({ id: 4, slug: 'search-movie-c', title: 'Search Movie C (2026)' }),
                restPost({ id: 5, slug: 'search-movie-d', title: 'Search Movie D (2026)' })
              ])
            );
          }
          return mockResponse(400, JSON.stringify({ code: 'rest_post_invalid_page_number' }));
        }

        if (page === 1) {
          return mockResponse(
            200,
            JSON.stringify([
              restPost({
                id: 10,
                slug: 'morena-2026',
                title: 'Morena (2026) พากย์ไทย',
                categories: [1],
                poster: 'https://doonungonline.com/wp-content/morena.jpg'
              }),
              restPost({
                id: 11,
                slug: 'category-series',
                title: 'Category Series (2026)',
                categories: [15838]
              }),
              restPost({ id: 12, slug: 'title-series', title: 'Signal 2 Season 1' }),
              restPost({ id: 13, slug: 'hidden-series', title: 'Hidden Series (2026)' }),
              restPost({ id: 14, slug: 'trust-2025', title: 'Trust (2025)', categories: [1] })
            ])
          );
        }
        return mockResponse(400, JSON.stringify({ code: 'rest_post_invalid_page_number' }));
      }

      if (target === 'https://doonungonline.com/category-series/') {
        return mockResponse(200, SERIES_DETAIL_HTML);
      }
      if (target === 'https://doonungonline.com/hidden-series/') {
        return mockResponse(200, SERIES_DETAIL_HTML);
      }
      if (
        target === 'https://doonungonline.com/morena-2026/' ||
        target === 'https://doonungonline.com/trust-2025/'
      ) {
        return mockResponse(200, MOVIE_DETAIL_HTML);
      }
      if (target.startsWith('https://doonungonline.com/search-movie-')) {
        return mockResponse(200, MOVIE_DETAIL_HTML);
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const latest = await doonungonlineProvider.getCatalog('movie', 'sat-movies-latest', {
        skip: 0
      });
      assert.deepEqual(
        latest.map((item) => item.name),
        ['Morena (2026) พากย์ไทย', 'Trust (2025)']
      );
      assert.equal(latest[0].poster, 'https://doonungonline.com/wp-content/morena.jpg');
      assert.equal(latest[0].audioType, 'พากย์ไทย');
      assert.equal(latest[1].audioType, null);
      assert.equal(
        requested.includes('https://doonungonline.com/category-series/'),
        false
      );
      assert.equal(requested.includes('https://doonungonline.com/title-series/'), false);

      const firstSearch = await doonungonlineProvider.getCatalog(
        'movie',
        'sat-movies-search',
        { search: 'paginationtest', skip: 0 }
      );
      assert.deepEqual(
        firstSearch.map((item) => item.name),
        ['Search Movie A (2026)', 'Search Movie B (2026)']
      );

      const secondSearch = await doonungonlineProvider.getCatalog(
        'movie',
        'sat-movies-search',
        { search: 'paginationtest', skip: firstSearch.length }
      );
      assert.deepEqual(
        secondSearch.map((item) => item.name),
        ['Search Movie C (2026)', 'Search Movie D (2026)']
      );
      assert.equal(
        secondSearch.some((item) => firstSearch.some((prev) => prev.url === item.url)),
        false
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('doonungonline getStreams', () => {
  it('ignores episode text in unrelated links on movie detail pages', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === 'https://doonungonline.com/movie-with-ep-link/') {
        return mockResponse(
          200,
          '<html><body><a href="/other/">EP 1</a><iframe src="https://cdn.test/direct.m3u8"></iframe></body></html>'
        );
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const source = {
        url: 'https://doonungonline.com/movie-with-ep-link/',
        title: 'Movie (2026)',
        audioType: 'พากย์ไทย'
      };
      const streams = await doonungonlineProvider.getStreams(source, { type: 'movie' });
      assert.equal(streams.length, 1);
      assert.equal(streams[0].url, 'https://cdn.test/direct.m3u8');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns the extracted m3u8 even when the probe check fails', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === 'https://doonungonline.com/movie-2026/') {
        return mockResponse(200, SOURCE_PAGE);
      }
      if (target === 'https://proxyplayerth.com/vod/TOKEN') {
        return mockResponse(200, VOD_PAGE);
      }
      if (target === 'https://proxyplayerth.com/vod-stream/TOKEN') {
        return mockResponse(200, `<script>file: "${DIRECT_M3U8}"</script>`);
      }
      if (target === DIRECT_M3U8) {
        return mockResponse(200, 'not-an-hls-playlist');
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const source = {
        url: 'https://doonungonline.com/movie-2026/',
        title: 'Movie (2026)',
        audioType: 'พากย์ไทย'
      };
      const streams = await doonungonlineProvider.getStreams(source, { type: 'movie' });
      assert.equal(streams.length, 1);
      assert.equal(streams[0].url, DIRECT_M3U8);
      assert.equal(streams[0].externalUrl, undefined);
      assert.equal(streams[0].behaviorHints.notWebReady, true);
      assert.equal(
        streams[0].behaviorHints.proxyHeaders.request.Referer,
        'https://proxyplayerth.com/'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('skips proxyplayer embeds that cannot be resolved instead of externalUrl', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === 'https://doonungonline.com/broken-2026/') {
        return mockResponse(200, SOURCE_PAGE);
      }
      if (target === 'https://proxyplayerth.com/vod/TOKEN') {
        return mockResponse(200, VOD_PAGE);
      }
      if (target === 'https://proxyplayerth.com/vod-stream/TOKEN') {
        return mockResponse(500, '<html>Server Error</html>');
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const source = {
        url: 'https://doonungonline.com/broken-2026/',
        title: 'Broken (2026)',
        audioType: 'พากย์ไทย'
      };
      const streams = await doonungonlineProvider.getStreams(source, { type: 'movie' });
      assert.deepEqual(streams, []);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
