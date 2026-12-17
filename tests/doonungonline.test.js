import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSeriesTitle, pickPosterUrl, hasEpisodeElements } from '../providers/doonungonline.js';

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
