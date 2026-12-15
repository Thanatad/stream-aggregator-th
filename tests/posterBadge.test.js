import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  buildPosterUrl,
  parseBadgeStyle,
  evictPosterCache,
  createPosterService
} from '../src/services/posterBadge.js';

describe('buildPosterUrl', () => {
  it('returns original poster when PUBLIC_BASE_URL is empty or audioType is missing', () => {
    const orig = 'https://example.com/poster.jpg';
    assert.equal(buildPosterUrl(orig, 'พากย์ไทย', { publicBaseUrl: '' }), orig);
    assert.equal(buildPosterUrl(orig, null, { publicBaseUrl: 'https://demo.ts.net' }), orig);
  });

  it('builds /poster URL with encoded poster and tags when PUBLIC_BASE_URL is set', () => {
    const orig = 'https://example.com/p.jpg?a=1';
    const result = buildPosterUrl(orig, 'พากย์ไทย+ซับไทย', {
      publicBaseUrl: 'https://demo.ts.net/',
      basePath: '/stream-aggregator-th'
    });
    assert.equal(
      result,
      `https://demo.ts.net/stream-aggregator-th/poster?url=${encodeURIComponent(orig)}&tags=dub,sub`
    );
  });
});

describe('parseBadgeStyle', () => {
  it('maps dub, sub, and dub,sub to Thai labels', () => {
    assert.equal(parseBadgeStyle('dub')?.label, 'พากย์ไทย');
    assert.equal(parseBadgeStyle('sub')?.label, 'ซับไทย');
    assert.equal(parseBadgeStyle('dub,sub')?.label, 'พากย์ไทย/ซับไทย');
    assert.equal(parseBadgeStyle(''), null);
  });
});

describe('evictPosterCache', () => {
  it('evicts oldest files when total directory size exceeds maxBytes', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sat-cache-test-'));
    try {
      const f1 = path.join(tmpDir, 'old.webp');
      const f2 = path.join(tmpDir, 'mid.webp');
      const f3 = path.join(tmpDir, 'new.webp');

      await fs.writeFile(f1, Buffer.alloc(100));
      await fs.utimes(f1, new Date(1000), new Date(1000));
      await fs.writeFile(f2, Buffer.alloc(100));
      await fs.utimes(f2, new Date(2000), new Date(2000));
      await fs.writeFile(f3, Buffer.alloc(100));
      await fs.utimes(f3, new Date(3000), new Date(3000));

      const res = await evictPosterCache(tmpDir, 150);
      assert.equal(res.deleted, 2);
      assert.equal(res.remainingBytes, 100);

      const remaining = await fs.readdir(tmpDir);
      assert.deepEqual(remaining, ['new.webp']);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('posterBadge rendering & disk cache', () => {
  it('renders a WebP image with embedded Thai font badge and caches it on disk', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sat-poster-test-'));
    try {
      const samplePng = await sharp({
        create: { width: 300, height: 450, channels: 3, background: { r: 30, g: 41, b: 59 } }
      })
        .png()
        .toBuffer();

      let fetchCalls = 0;
      const service = createPosterService({
        cacheDir: tmpDir,
        fetchImage: async () => {
          fetchCalls += 1;
          return samplePng;
        }
      });

      const first = await service.getBadgedPoster('https://example.com/p.png', 'dub');
      assert.equal(first.contentType, 'image/webp');
      assert.equal(first.cacheHit, false);
      assert.ok(Buffer.isBuffer(first.buffer) && first.buffer.length > 500);
      const meta = await sharp(first.buffer).metadata();
      assert.equal(meta.format, 'webp');

      const second = await service.getBadgedPoster('https://example.com/p.png', 'dub');
      assert.equal(second.cacheHit, true);
      assert.equal(fetchCalls, 1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
