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
