import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { wowdramaProvider } from '../providers/wowdrama.js';

const CATEGORY_HTML = `
  <div class="-movie">
    <div class="imdb">พากย์ไทย</div>
    <div class="pic">
      <a href="https://wow-drama.com/test-series-2026/" alt="Test Series">
        <img data-wpfc-original-src="https://wow-drama.com/poster.webp" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
      </a>
    </div>
    <div class="info"><h2 class="entry-title"><a href="https://wow-drama.com/test-series-2026/">Test Series</a></h2></div>
  </div>
`;

const DETAIL_HTML = `
  <meta name="description" content="Test description" />
  <script>
    var epData = {"1":{"title":"EP 1","embed":"https://cdn.test/detail.m3u8"}};
    var miruAjaxUrl = "https://wow-drama.com/wp-admin/admin-ajax.php";
    var miruNonce = "nonce";
  </script>
`;

const MULTI_TAB_HTML = `
  <meta name="description" content="Multi tab description" />
  <div class="miru-group-tabs">
    <button class="miru-tab-btn active" data-target="miru-group-1">ซับไทย</button>
    <button class="miru-tab-btn" data-target="miru-group-2">พากย์ไทย</button>
  </div>
  <div class="miru-ep-grid active" id="miru-group-1">
    <div class="miru-ep-btn" data-ep-id="101"><span class="miru-ep-title">EP 1</span></div>
    <div class="miru-ep-btn" data-ep-id="102"><span class="miru-ep-title">EP 2</span></div>
  </div>
  <div class="miru-ep-grid" id="miru-group-2">
    <div class="miru-ep-btn" data-ep-id="201"><span class="miru-ep-title">EP 1</span></div>
  </div>
  <script>
    var epData = {
      "101": {"title": "EP 1", "embed": ""},
      "102": {"title": "EP 2", "embed": ""},
      "201": {"title": "EP 1", "embed": ""}
    };
    var miruAjaxUrl = "https://wow-drama.com/wp-admin/admin-ajax.php";
    var miruNonce = "nonce";
  </script>
`;

describe('wowdrama provider', () => {
  it('prefetches all categories once and reuses cached pages', async () => {
    const originalFetch = globalThis.fetch;
    const calls = new Map();
    globalThis.fetch = async (url) => {
      calls.set(url, (calls.get(url) || 0) + 1);
      const html = String(url).includes('/category/') ? CATEGORY_HTML : DETAIL_HTML;
      return { ok: true, status: 200, text: async () => html };
    };

    try {
      const cn = await wowdramaProvider.getCatalog('series', 'sat-series-cn');
      assert.equal(cn.length, 1);
      assert.equal(cn[0].poster, 'https://wow-drama.com/poster.webp');
      assert.equal(cn[0].audioType, 'พากย์ไทย');

      const kr = await wowdramaProvider.getCatalog('series', 'sat-series-kr');
      const jp = await wowdramaProvider.getCatalog('series', 'sat-series-jp');
      const th = await wowdramaProvider.getCatalog('series', 'sat-series-th');
      assert.equal(kr.length, 1);
      assert.equal(jp.length, 1);
      assert.equal(th.length, 1);

      const paths = [
        'https://wow-drama.com/category/doo-free-24/',
        'https://wow-drama.com/category/series-korea/',
        'https://wow-drama.com/category/japan-series/',
        'https://wow-drama.com/category/the-series-th/'
      ];
      for (const path of paths) {
        assert.equal(calls.get(path), 1);
      }

      const meta = await wowdramaProvider.getMeta({ url: 'https://wow-drama.com/test-series-2026/' });
      const streams = await wowdramaProvider.getStreams(
        { url: 'https://wow-drama.com/test-series-2026/', title: 'Test Series', audioType: 'พากย์ไทย' },
        { episode: 1 }
      );
      assert.equal(meta.videos.length, 1);
      assert.equal(streams.length, 1);
      assert.equal(calls.get('https://wow-drama.com/test-series-2026/'), 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('merges episodes across audio tabs and returns streams for every audio tab', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target === 'https://wow-drama.com/multi-tab-2026/') {
        return { ok: true, status: 200, text: async () => MULTI_TAB_HTML };
      }
      if (target.includes('admin-ajax.php')) {
        const epId = new URLSearchParams(String(options.body || '')).get('ep_id');
        const md5 = epId === '101' ? 'a'.repeat(32) : 'b'.repeat(32);
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ success: true, data: { url: `https://getplay-cdn.com/embed/${md5}` } })
        };
      }
      if (target.includes('/api/v2/stream/')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 1, stream_id: 'deadbeef' }) };
      }
      if (target.endsWith('/index.m3u8')) {
        return { ok: true, status: 200, text: async () => '#EXTM3U\n#EXT-X-VERSION:3\n' };
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const source = { url: 'https://wow-drama.com/multi-tab-2026/', title: 'Multi Tab', audioType: 'ซับไทย' };
      const meta = await wowdramaProvider.getMeta(source);
      assert.deepEqual(
        meta.videos.map((video) => video.episode),
        [1, 2]
      );

      const ep1 = await wowdramaProvider.getStreams(source, { episode: 1 });
      assert.deepEqual(
        ep1.map((stream) => stream.audioType),
        ['ซับไทย', 'พากย์ไทย']
      );
      for (const stream of ep1) {
        assert.match(stream.url, /^https:\/\/getplay-cdn\.com\/api\/stream\/deadbeef\/index\.m3u8$/);
        assert.equal(stream.behaviorHints.proxyHeaders.request.Referer, 'https://getplay-cdn.com/');
      }

      const ep2 = await wowdramaProvider.getStreams(source, { episode: 2 });
      assert.deepEqual(
        ep2.map((stream) => stream.audioType),
        ['ซับไทย']
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('uses the provider timeout for the miru AJAX player lookup', async () => {
    const originalFetch = globalThis.fetch;
    const originalTimeout = AbortSignal.timeout;
    const timeouts = [];
    let ajaxTimeout = 0;

    AbortSignal.timeout = (ms) => {
      timeouts.push(ms);
      return originalTimeout.call(AbortSignal, ms);
    };
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === 'https://wow-drama.com/ajax-only-2026/') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            `<script>var epData = {"7":{"title":"EP 7","embed":""}}; var miruAjaxUrl = "https://wow-drama.com/wp-admin/admin-ajax.php"; var miruNonce = "nonce";</script>`
        };
      }
      if (target.includes('admin-ajax.php')) {
        ajaxTimeout = timeouts.at(-1) || 0;
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              success: true,
              data: { url: `https://getplay-cdn.com/embed/${'d'.repeat(32)}` }
            })
        };
      }
      if (target.includes('/api/v2/stream/')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: 1, stream_id: 'deadbeef' })
        };
      }
      if (target.endsWith('/index.m3u8')) {
        return { ok: true, status: 200, text: async () => '#EXTM3U\n#EXT-X-VERSION:3\n' };
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const source = {
        url: 'https://wow-drama.com/ajax-only-2026/',
        title: 'Ajax Only',
        audioType: 'พากย์ไทย'
      };
      const streams = await wowdramaProvider.getStreams(source, { type: 'series', episode: 7 });
      assert.equal(streams.length, 1);
      assert.equal(ajaxTimeout, Number(process.env.WOWDRAMA_TIMEOUT_MS) || 60000);
    } finally {
      globalThis.fetch = originalFetch;
      AbortSignal.timeout = originalTimeout;
    }
  });

  it('skips embeds that cannot be resolved instead of returning externalUrl', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === 'https://wow-drama.com/unresolvable-2026/') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            `<script>var epData = {"1":{"title":"EP 1","embed":"https://getplay-cdn.com/embed/${'c'.repeat(32)}"}};</script>`
        };
      }
      if (target.includes('/api/v2/stream/')) {
        return { ok: false, status: 500, text: async () => 'error' };
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    try {
      const source = {
        url: 'https://wow-drama.com/unresolvable-2026/',
        title: 'Unresolvable',
        audioType: 'ซับไทย'
      };
      const streams = await wowdramaProvider.getStreams(source, { episode: 1 });
      assert.deepEqual(streams, []);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
