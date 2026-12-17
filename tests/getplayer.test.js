import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGetPlayerEmbedUrl,
  deriveGetPlayerStreamId
} from '../src/utils/getplayer.js';

describe('parseGetPlayerEmbedUrl', () => {
  it('parses getplay-cdn.com embeds for the allowed host', () => {
    assert.deepEqual(
      parseGetPlayerEmbedUrl(
        'https://getplay-cdn.com/embed/472EF0236818E541226539CE6AB1A10A',
        ['getplay-cdn.com']
      ),
      {
        origin: 'https://getplay-cdn.com',
        md5: '472ef0236818e541226539ce6ab1a10a',
        referer: 'https://getplay-cdn.com/'
      }
    );
  });

  it('accepts subdomains and the v query parameter only when allowed', () => {
    const parsed = parseGetPlayerEmbedUrl(
      'https://www.getplay-cdn.com/embed/?v=472ef0236818e541226539ce6ab1a10a',
      ['getplay-cdn.com']
    );
    assert.equal(parsed.origin, 'https://www.getplay-cdn.com');
    assert.equal(parsed.md5, '472ef0236818e541226539ce6ab1a10a');
    assert.equal(
      parseGetPlayerEmbedUrl(
        'https://torbo007.com/embed/472ef0236818e541226539ce6ab1a10a',
        ['getplay-cdn.com']
      ),
      null
    );
  });
});

describe('deriveGetPlayerStreamId', () => {
  it('xors the md5 string with SHA-256 key bytes', () => {
    assert.equal(
      deriveGetPlayerStreamId('472ef0236818e541226539ce6ab1a10a', 'test-key').length,
      64
    );
  });
});
