import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCache } from '../src/services/cache.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createCache', () => {
  it('keeps expired entries available through getEntry for stale reads', async () => {
    const localCache = createCache(10);
    localCache.set('key', ['stale-value'], 1);

    assert.deepEqual(localCache.getEntry('key'), { value: ['stale-value'], expired: false });

    await sleep(25);

    assert.deepEqual(localCache.getEntry('key'), { value: ['stale-value'], expired: true });
    assert.deepEqual(localCache.getEntry('key'), { value: ['stale-value'], expired: true });

    assert.equal(localCache.get('key'), undefined);
    assert.equal(localCache.getEntry('key'), undefined);
  });

  it('evicts the least recently used entry when maxSize is exceeded', () => {
    const localCache = createCache(2);
    localCache.set('a', 1, 1000);
    localCache.set('b', 2, 1000);
    localCache.get('a');
    localCache.set('c', 3, 1000);

    assert.equal(localCache.get('a'), 1);
    assert.equal(localCache.get('b'), undefined);
    assert.equal(localCache.get('c'), 3);
  });
});
