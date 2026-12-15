import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sortStreams } from '../src/services/streamSorter.js';

describe('sortStreams', () => {
  it('places Thai-dubbed ("พากย์ไทย") streams first while preserving relative order', () => {
    const input = [
      { name: 'wowdrama [ซับไทย]', title: 'EP 1', externalUrl: 'https://a.test/sub', audioType: 'ซับไทย' },
      { name: 'goseries4k [พากย์ไทย]', title: 'EP 1', externalUrl: 'https://b.test/dub1', audioType: 'พากย์ไทย' },
      { name: 'unknown', title: 'EP 1', externalUrl: 'https://c.test/other' },
      { name: 'wowdrama [พากย์ไทย]', title: 'EP 1', externalUrl: 'https://d.test/dub2', audioType: 'พากย์ไทย' }
    ];

    const sorted = sortStreams(input);
    assert.deepEqual(
      sorted.map((s) => s.externalUrl),
      ['https://b.test/dub1', 'https://d.test/dub2', 'https://a.test/sub', 'https://c.test/other']
    );
    assert.equal('audioType' in sorted[0], false);
  });
});
