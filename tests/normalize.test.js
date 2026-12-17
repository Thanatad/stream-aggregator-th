import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle, detectAudioType } from '../src/services/normalize.js';

describe('normalizeTitle', () => {
  it('strips Thai streaming tags, EP, quality, year, and splits mixed English/Thai keys', () => {
    const res = normalizeTitle('ดูซีรี่ย์จีน Tamed (2026) กฎเหล็กล่ามรัก ซับไทย EP.1-12 HD');
    assert.equal(res.primary, 'tamed กฎเหล็กล่ามรัก');
    assert.equal(res.english, 'tamed');
    assert.ok(res.keys.includes('tamed'));
    assert.ok(res.keys.includes('กฎเหล็กล่ามรัก'));
  });

  it('strips goseries4k image prefix, จบ, and G4 suffix', () => {
    const res = normalizeTitle('image : ดูซีรี่ย์ The Story Untold ดวงใจในรอยเงา (2026) ซับไทย EP.1-22 จบ G4');
    assert.equal(res.primary, 'the story untold ดวงใจในรอยเงา');
    assert.ok(res.keys.includes('the story untold'));
    assert.ok(res.keys.includes('ดวงใจในรอยเงา'));
  });

  it('extracts parenthesized English title when Thai title is outside', () => {
    const res = normalizeTitle('กฎเหล็กล่ามรัก (Tamed) (2026) พากย์ไทย 4K Season 1');
    assert.equal(res.english, 'tamed');
    assert.equal(res.primary, 'กฎเหล็กล่ามรัก');
    assert.deepEqual(res.keys, ['tamed', 'กฎเหล็กล่ามรัก']);
  });

  it('normalizes Season/ภาค and Thai episode markers', () => {
    const res = normalizeTitle('ซีรีส์เกาหลี Squid Game ภาค 2 ตอนที่ 1-7 เต็มเรื่อง พากย์ไทย');
    assert.equal(res.primary, 'squid game');
  });

  it('strips series prefixes and generic markers so unrelated titles stay separate', () => {
    const substitute = normalizeTitle('ดูซีรี่ส์ The Substitute (2026) ซับไทย ครบทุกตอน');
    assert.deepEqual(substitute.keys, ['the substitute']);

    const junji = normalizeTitle(
      'ดูซีรี่ส์ Strange: Junji Ito s Tales for Sleepless Nights (2026) ซับไทย'
    );
    assert.ok(!junji.keys.includes('ดูซีรี่ส์'));
    assert.equal(junji.english, 'strange junji ito s tales for sleepless nights');

    const princess = normalizeTitle(
      'ดูซีรี่ย์จีน | รักจริงของเจ้าหญิงกำมะลอ (2024) พากย์ไทย EP.1-24 (END)'
    );
    assert.deepEqual(princess.keys, ['รักจริงของเจ้าหญิงกำมะลอ']);

    const season = normalizeTitle('ดูซีรีส์ A Shop for Killers ซีซั่น 2');
    assert.deepEqual(season.keys, ['a shop for killers']);
  });
});

describe('detectAudioType', () => {
  it('detects Thai dub, Thai sub, and both', () => {
    assert.equal(detectAudioType('หนังใหม่ พากย์ไทย'), 'พากย์ไทย');
    assert.equal(detectAudioType('ซีรี่ย์จีน ซับไทย'), 'ซับไทย');
    assert.equal(detectAudioType('พากย์ไทย + ซับไทย'), 'พากย์ไทย+ซับไทย');
    assert.equal(detectAudioType('Unknown'), null);
  });
});
