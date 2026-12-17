import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateItems, buildItemId } from '../src/services/deduplicator.js';

function createMemoryIdMap() {
  const store = new Map();
  return {
    get: (id) => store.get(id) || null,
    findByNormalizedKey: (type, keys) => {
      for (const entry of store.values()) {
        if (entry.type === type && keys.some((k) => entry.normalizedKeys.includes(k))) {
          return entry;
        }
      }
      return null;
    },
    upsert: (id, data) => {
      const prev = store.get(id) || {};
      const next = {
        ...prev,
        ...data,
        id,
        sources: { ...(prev.sources || {}), ...(data.sources || {}) }
      };
      store.set(id, next);
      return next;
    }
  };
}

describe('deduplicateItems', () => {
  it('merges same series across two providers using parenthesized English title', () => {
    const idMap = createMemoryIdMap();
    const items = [
      {
        provider: 'wowdrama',
        url: 'https://wow-drama.com/tamed-2026/',
        name: 'กฎเหล็กล่ามรัก',
        rawTitle: 'ดูซีรี่ย์จีน กฎเหล็กล่ามรัก (Tamed) (2026) ซับไทย',
        poster: 'https://wow-drama.com/poster.webp',
        audioType: 'ซับไทย'
      },
      {
        provider: 'goseries4k',
        url: 'https://goseries4k.com/tamed/',
        name: 'Tamed พากย์ไทย',
        rawTitle: 'Tamed (2026) พากย์ไทย HD',
        poster: '',
        audioType: 'พากย์ไทย'
      }
    ];

    const metas = deduplicateItems('series', items, idMap);
    assert.equal(metas.length, 1);
    assert.match(metas[0].id, /^sat:series:[a-f0-9]{12}$/);
    assert.equal(metas[0].poster, 'https://wow-drama.com/poster.webp');

    const saved = idMap.get(metas[0].id);
    assert.equal(saved.audioType, 'พากย์ไทย+ซับไทย');
    assert.ok(saved.sources.wowdrama);
    assert.ok(saved.sources.goseries4k);
  });

  it('merges wowdrama and goseries4k when English+Thai titles are formatted differently', () => {
    const idMap = createMemoryIdMap();
    const items = [
      {
        provider: 'wowdrama',
        url: 'https://wow-drama.com/the-story-untold-2026/',
        name: 'ดวงใจในรอยเงา',
        rawTitle: 'ดูซีรี่ย์จีน The Story Untold (2026) ดวงใจในรอยเงา ซับไทย ครบทุกตอน',
        poster: 'https://wow-drama.com/poster.webp',
        audioType: 'ซับไทย'
      },
      {
        provider: 'goseries4k',
        url: 'https://goseries4k.com/the-story-untold/',
        name: 'ดวงใจในรอยเงา',
        rawTitle: 'image : ดูซีรี่ย์ The Story Untold ดวงใจในรอยเงา (2026) พากย์ไทย EP.1-22 จบ G4',
        poster: 'https://goseries4k.com/poster.png',
        audioType: 'พากย์ไทย'
      }
    ];

    const metas = deduplicateItems('series', items, idMap);
    assert.equal(metas.length, 1);
    assert.equal(metas[0].poster, 'https://wow-drama.com/poster.webp');
    const saved = idMap.get(metas[0].id);
    assert.equal(saved.audioType, 'พากย์ไทย+ซับไทย');
    assert.ok(saved.sources.wowdrama);
    assert.ok(saved.sources.goseries4k);
  });

  it('does not merge unrelated series that share a streaming-site prefix', () => {
    const idMap = createMemoryIdMap();
    const items = [
      {
        provider: 'wowdrama',
        url: 'https://wow-drama.com/the-substitute-2026/',
        name: 'The Substitute',
        rawTitle: 'ดูซีรี่ส์ The Substitute (2026) ซับไทย ครบทุกตอน',
        poster: 'https://wow-drama.com/the-substitute.webp',
        audioType: 'ซับไทย'
      },
      {
        provider: 'wowdrama',
        url: 'https://wow-drama.com/strange-junji-ito-2026/',
        name: 'เรื่องประหลาด เล่าขานราตรี',
        rawTitle: 'ดูซีรี่ส์ Strange: Junji Ito s Tales for Sleepless Nights (2026) ซับไทย',
        poster: 'https://wow-drama.com/strange.webp',
        audioType: 'ซับไทย'
      }
    ];

    const metas = deduplicateItems('series', items, idMap);
    assert.equal(metas.length, 2);
    assert.notEqual(metas[0].id, metas[1].id);
    assert.equal(metas[0].name, 'The Substitute');
    assert.equal(metas[0].poster, 'https://wow-drama.com/the-substitute.webp');
    assert.equal(metas[1].name, 'เรื่องประหลาด เล่าขานราตรี');
  });

  it('reuses existing ID from idMap on subsequent calls', () => {
    const idMap = createMemoryIdMap();
    const first = deduplicateItems(
      'movie',
      [{ provider: 'doonungonline', url: 'https://a.test/1', name: 'Inception', rawTitle: 'Inception (2010) พากย์ไทย', poster: 'p1', audioType: 'พากย์ไทย' }],
      idMap
    );
    const second = deduplicateItems(
      'movie',
      [{ provider: 'doonungonline', url: 'https://a.test/1', name: 'Inception', rawTitle: 'Inception (2010) พากย์ไทย', poster: 'p1', audioType: 'พากย์ไทย' }],
      idMap
    );
    assert.equal(first[0].id, second[0].id);
    assert.equal(first[0].id, buildItemId('movie', ['inception']));
    assert.equal(first[0].poster, 'p1');
  });
});
