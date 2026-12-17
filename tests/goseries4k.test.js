import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseDohdEmbedUrl, deriveDohdStreamId, goseries4kProvider } from '../providers/goseries4k.js';

describe('parseDohdEmbedUrl', () => {
  it('parses md5 from path and returns the dohd referer', () => {
    assert.deepEqual(
      parseDohdEmbedUrl('https://dohd007.com/embed/9C26E712D75FA040E127BFCAE28544B8'),
      {
        origin: 'https://dohd007.com',
        md5: '9c26e712d75fa040e127bfcae28544b8',
        referer: 'https://dohd007.com/'
      }
    );
  });

  it('accepts the md5 from the v query parameter', () => {
    const parsed = parseDohdEmbedUrl(
      'https://www.dohd007.com/embed/?v=dfc45574067b34404a132c37a5dbeb88'
    );
    assert.equal(parsed.md5, 'dfc45574067b34404a132c37a5dbeb88');
    assert.equal(parsed.origin, 'https://www.dohd007.com');
  });

  it('rejects other hosts and malformed ids', () => {
    assert.equal(
      parseDohdEmbedUrl('https://torbo007.com/embed/dfc45574067b34404a132c37a5dbeb88'),
      null
    );
    assert.equal(parseDohdEmbedUrl('https://dohd007.com/embed/not-an-md5'), null);
    assert.equal(parseDohdEmbedUrl('https://ok-nah.com/play/9c26e712d75fa040e127bfcae28544b8'), null);
    assert.equal(parseDohdEmbedUrl('not a url'), null);
  });
});

describe('deriveDohdStreamId', () => {
  it('xors the md5 string with SHA-256 key bytes', () => {
    assert.equal(
      deriveDohdStreamId('9c26e712d75fa040e127bfcae28544b8', 'test-key'),
      '5bccb53213789ebccc18f37a88f4f7a0ee5d8b4a245c002ffb6a4549bc69d2d7'
    );
  });

  it('returns a different id for a different key', () => {
    const md5 = '9c26e712d75fa040e127bfcae28544b8';
    assert.notEqual(deriveDohdStreamId(md5, 'key-a'), deriveDohdStreamId(md5, 'key-b'));
  });
});

const MULTI_TAB_HTML = `
  <meta name="description" content="Multi tab series" />
  <div class="mp-ep-group">
    <div class="mp-epg-title">ซับไทย</div>
    <div class="mp-epg-list">
      <button class="mp-ep-btn" data-id="sub-1">EP 1</button>
      <button class="mp-ep-btn" data-id="sub-2">EP 2</button>
    </div>
  </div>
  <div class="mp-ep-group">
    <div class="mp-epg-title">พากย์ไทย</div>
    <div class="mp-epg-list">
      <button class="mp-ep-btn" data-id="dub-1">EP 1</button>
    </div>
  </div>
  <script>
    window.miru_ep_cache = {
      "sub-1": "<iframe data-src='https://cdn.example.com/sub1.m3u8'></iframe>",
      "sub-2": "<iframe data-src='https://cdn.example.com/sub2.m3u8'></iframe>",
      "dub-1": "<iframe data-src='https://cdn.example.com/dub1.m3u8'></iframe>"
    };
  </script>
`;

const TORBO_HTML = `
  <div class="mp-ep-group">
    <div class="mp-epg-title">พากย์ไทย</div>
    <div class="mp-epg-list">
      <button class="mp-ep-btn" data-id="ep-1">EP 1</button>
    </div>
  </div>
  <script>
    window.miru_ep_cache = {
      "ep-1": "<iframe data-src='https://torbo007.com/embed/dfc45574067b34404a132c37a5dbeb88'></iframe>"
    };
  </script>
`;

describe('goseries4k provider audio tabs', () => {
  it('merges episodes across tabs and returns streams for every audio tab', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url) === 'https://goseries4k.com/multi-tab/') {
        return { ok: true, status: 200, text: async () => MULTI_TAB_HTML };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    try {
      const source = { url: 'https://goseries4k.com/multi-tab/', title: 'Multi Tab', audioType: 'ซับไทย' };
      const meta = await goseries4kProvider.getMeta(source);
      assert.deepEqual(
        meta.videos.map((video) => video.episode),
        [1, 2]
      );

      const ep1 = await goseries4kProvider.getStreams(source, { episode: 1 });
      assert.deepEqual(
        ep1.map((stream) => stream.audioType),
        ['ซับไทย', 'พากย์ไทย']
      );
      assert.match(ep1[0].name, /^goseries4k \[ซับไทย\]$/);
      assert.match(ep1[1].name, /^goseries4k \[พากย์ไทย\]$/);
      assert.match(ep1[0].url, /\/sub1\.m3u8$/);
      assert.match(ep1[1].url, /\/dub1\.m3u8$/);

      const ep2 = await goseries4kProvider.getStreams(source, { episode: 2 });
      assert.deepEqual(
        ep2.map((stream) => stream.audioType),
        ['ซับไทย']
      );
      assert.match(ep2[0].url, /\/sub2\.m3u8$/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('falls back to externalUrl for torbo007 embeds', async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls = [];
    globalThis.fetch = async (url) => {
      fetchCalls.push(String(url));
      if (String(url) === 'https://goseries4k.com/torbo/') {
        return { ok: true, status: 200, text: async () => TORBO_HTML };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    try {
      const source = { url: 'https://goseries4k.com/torbo/', title: 'Torbo', audioType: 'พากย์ไทย' };
      const streams = await goseries4kProvider.getStreams(source, { episode: 1 });
      assert.equal(streams.length, 1);
      assert.equal(streams[0].audioType, 'พากย์ไทย');
      assert.equal(streams[0].url, undefined);
      assert.equal(
        streams[0].externalUrl,
        'https://torbo007.com/embed/dfc45574067b34404a132c37a5dbeb88'
      );
      assert.equal(streams[0].behaviorHints.notWebReady, true);
      assert.deepEqual(fetchCalls, ['https://goseries4k.com/torbo/']);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
