import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSeriesTitle,
  pickPosterUrl,
  hasEpisodeElements,
  doonungonlineProvider
} from '../providers/doonungonline.js';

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

describe('doonungonline getStreams', () => {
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
