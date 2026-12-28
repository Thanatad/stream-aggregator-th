import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createAggregator, HOME_CATALOGS } from '../src/services/aggregator.js';
import { cache } from '../src/services/cache.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createFakeIdMap() {
  return {
    get: () => null,
    findByNormalizedKey: () => null,
    upsert: () => {}
  };
}

function makeItem(name, url) {
  return {
    provider: 'test',
    url,
    name,
    rawTitle: name,
    poster: '',
    audioType: null
  };
}

describe('aggregator catalog cache', () => {
  beforeEach(() => {
    cache.clear();
  });

  it('returns stale data immediately and revalidates in the background', async () => {
    let calls = 0;
    let releaseSecond;
    let secondResolved = false;
    const secondGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });

    const provider = {
      name: 'test',
      async getCatalog() {
        calls += 1;
        if (calls > 1) {
          await secondGate;
          secondResolved = true;
        }
        const name = calls === 1 ? 'Old Movie' : 'New Movie';
        return [makeItem(name, `https://example.test/${calls}`)];
      }
    };

    const aggregator = createAggregator({
      providers: [provider],
      idMap: createFakeIdMap(),
      catalogTtlMs: 100
    });

    const first = await aggregator.getCatalog('movie', 'sat-test-swr', {});
    assert.equal(first[0].name, 'Old Movie');
    assert.equal(calls, 1);

    await sleep(150);

    const stale = await aggregator.getCatalog('movie', 'sat-test-swr', {});
    assert.equal(stale[0].name, 'Old Movie');
    assert.equal(secondResolved, false);

    releaseSecond();
    await sleep(20);

    assert.equal(calls, 2);
    assert.equal(secondResolved, true);

    const fresh = await aggregator.getCatalog('movie', 'sat-test-swr', {});
    assert.equal(fresh[0].name, 'New Movie');
  });

  it('caches empty stream results briefly so transient failures can recover', async () => {
    let streamCalls = 0;
    const provider = {
      name: 'test',
      async getStreams() {
        streamCalls += 1;
        if (streamCalls === 1) return [];
        return [
          {
            name: 'test [พากย์ไทย]',
            title: 'EP 7',
            url: 'https://cdn.test/7.m3u8',
            audioType: 'พากย์ไทย'
          }
        ];
      }
    };
    const idMap = {
      get: (id) =>
        id === 'sat:series:test'
          ? { name: 'Test Series', sources: { test: { url: 'https://wow.test/series/' } } }
          : null
    };
    const aggregator = createAggregator({
      providers: [provider],
      idMap,
      streamTtlMs: 5000,
      streamFailureTtlMs: 50
    });

    const rawId = 'sat:series:test:1:7';
    const first = await aggregator.getStreams('series', rawId);
    assert.deepEqual(first, []);
    assert.equal(streamCalls, 1);

    const cachedEmpty = await aggregator.getStreams('series', rawId);
    assert.deepEqual(cachedEmpty, []);
    assert.equal(streamCalls, 1);

    await sleep(60);

    const recovered = await aggregator.getStreams('series', rawId);
    assert.equal(recovered.length, 1);
    assert.equal(streamCalls, 2);

    await aggregator.getStreams('series', rawId);
    assert.equal(streamCalls, 2);
  });

  it('warms all home catalogs', async () => {
    const provider = {
      name: 'test',
      async getCatalog() {
        return [];
      }
    };

    const aggregator = createAggregator({
      providers: [provider],
      idMap: createFakeIdMap()
    });

    const results = await aggregator.warmCatalogs();

    assert.equal(results.length, HOME_CATALOGS.length);
    assert.ok(results.every((result) => result.status === 'fulfilled'));
  });
});
