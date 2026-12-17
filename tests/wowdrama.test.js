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
    var epData = {"1":{"title":"EP 1","embed":"https://player.test/embed/1"}};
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
});
