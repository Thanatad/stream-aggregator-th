import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FONT_PATH = path.resolve(__dirname, '../../assets/fonts/NotoSansThai-Bold.ttf');
const DEFAULT_CACHE_DIR = path.resolve(__dirname, '../../cache/posters');
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_BYTES = 250 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS) || 5000;

let cachedFontBase64 = null;

async function getFontBase64(fontPath = DEFAULT_FONT_PATH) {
  if (cachedFontBase64) return cachedFontBase64;
  const buf = await fs.readFile(fontPath);
  cachedFontBase64 = buf.toString('base64');
  return cachedFontBase64;
}

/**
 * Convert an internal audioType string to query tag values ("dub", "sub", or "dub,sub").
 */
export function audioTypeToTags(audioType) {
  const val = String(audioType || '');
  const hasDub = val.includes('พากย์ไทย');
  const hasSub = val.includes('ซับไทย');
  if (hasDub && hasSub) return 'dub,sub';
  if (hasDub) return 'dub';
  if (hasSub) return 'sub';
  return '';
}

/**
 * Resolve display label and badge color from a tags query string.
 */
export function parseBadgeStyle(tagsParam) {
  const raw = String(tagsParam || '').toLowerCase();
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  const hasDub = tokens.includes('dub') || raw.includes('พากย์ไทย');
  const hasSub = tokens.includes('sub') || raw.includes('ซับไทย');

  if (hasDub && hasSub) {
    return { label: 'พากย์ไทย/ซับไทย', color: '#D97706' };
  }
  if (hasDub) {
    return { label: 'พากย์ไทย', color: '#16A34A' };
  }
  if (hasSub) {
    return { label: 'ซับไทย', color: '#2563EB' };
  }
  return null;
}

/**
 * Build a /poster proxy URL when PUBLIC_BASE_URL is configured and audio tags exist.
 */
export function buildPosterUrl(originalPoster, audioType, options = {}) {
  if (!originalPoster) return '';
  const publicBaseUrl = (options.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? '').trim();
  if (!publicBaseUrl) return originalPoster;

  const tags = audioTypeToTags(audioType);
  if (!tags) return originalPoster;

  const basePath = (options.basePath ?? process.env.BASE_PATH ?? '/stream-aggregator-th').trim();
  const cleanBase = publicBaseUrl.replace(/\/+$/, '');
  const cleanPath =
    !basePath || basePath === '/' ? '' : `/${basePath.replace(/^\/+|\/+$/g, '')}`;

  return `${cleanBase}${cleanPath}/poster?url=${encodeURIComponent(originalPoster)}&tags=${tags}`;
}

function buildBadgeSvg({ width, height, label, color, fontBase64 }) {
  const safeWidth = Math.max(width || 400, 200);
  const scale = Math.max(0.75, Math.min(safeWidth / 400, 2.0));
  const fontSize = Math.round(20 * scale);
  const padX = Math.round(14 * scale);
  const badgeH = Math.round(36 * scale);
  const margin = Math.round(12 * scale);
  const approxTextW = Math.round(label.length * fontSize * 0.62);
  const badgeW = Math.min(approxTextW + padX * 2, safeWidth - margin * 2);
  const radius = Math.round(8 * scale);
  const textX = margin + Math.round(badgeW / 2);
  const textY = margin + Math.round(badgeH / 2) + Math.round(fontSize * 0.34);

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${height || 600}">
  <defs>
    <style>
      @font-face {
        font-family: 'NotoSansThai';
        src: url('data:font/ttf;base64,${fontBase64}') format('truetype');
        font-weight: 700;
        font-style: normal;
      }
    </style>
  </defs>
  <rect x="${margin}" y="${margin}" width="${badgeW}" height="${badgeH}" rx="${radius}" ry="${radius}" fill="${color}" fill-opacity="0.93" stroke="#FFFFFF" stroke-width="${Math.max(1, Math.round(1.5 * scale))}" stroke-opacity="0.7" />
  <text x="${textX}" y="${textY}" text-anchor="middle" font-family="NotoSansThai, sans-serif" font-size="${fontSize}" font-weight="700" fill="#FFFFFF">${label}</text>
</svg>`
  );
}

/**
 * Evict oldest files in cacheDir until total size is at or below maxBytes.
 */
export async function evictPosterCache(cacheDir, maxBytes = MAX_CACHE_BYTES) {
  let entries;
  try {
    entries = await fs.readdir(cacheDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { deleted: 0, remainingBytes: 0 };
    throw err;
  }

  const files = [];
  let totalBytes = 0;

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
    const fullPath = path.join(cacheDir, entry.name);
    try {
      const stat = await fs.stat(fullPath);
      totalBytes += stat.size;
      files.push({ path: fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
    } catch {
      // Ignore files removed concurrently
    }
  }

  if (totalBytes <= maxBytes) {
    return { deleted: 0, remainingBytes: totalBytes };
  }

  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let deleted = 0;
  for (const file of files) {
    if (totalBytes <= maxBytes) break;
    try {
      await fs.unlink(file.path);
      totalBytes -= file.size;
      deleted += 1;
    } catch {
      // Ignore concurrent unlink
    }
  }

  return { deleted, remainingBytes: totalBytes };
}

async function defaultFetchImage(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching poster ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Create the poster badge service with disk caching and SVG font overlay.
 */
export function createPosterService(options = {}) {
  const cacheDir = options.cacheDir || DEFAULT_CACHE_DIR;
  const ttlMs = options.ttlMs ?? SEVEN_DAYS_MS;
  const maxBytes = options.maxBytes ?? MAX_CACHE_BYTES;
  const fontPath = options.fontPath || DEFAULT_FONT_PATH;
  const fetchImage = options.fetchImage || defaultFetchImage;

  return {
    async renderBadgeBuffer(imageBuffer, style) {
      const fontBase64 = await getFontBase64(fontPath);
      const image = sharp(imageBuffer);
      const meta = await image.metadata();
      const svg = buildBadgeSvg({
        width: meta.width || 400,
        height: meta.height || 600,
        label: style.label,
        color: style.color,
        fontBase64
      });

      return image
        .composite([{ input: svg, top: 0, left: 0 }])
        .webp({ quality: 82 })
        .toBuffer();
    },

    async getBadgedPoster(imageUrl, tagsParam) {
      const style = parseBadgeStyle(tagsParam);
      if (!style) {
        return null;
      }

      const key = crypto
        .createHash('sha1')
        .update(`${imageUrl}|${style.label}`)
        .digest('hex');
      const filePath = path.join(cacheDir, `${key}.webp`);

      try {
        const stat = await fs.stat(filePath);
        if (Date.now() - stat.mtimeMs <= ttlMs) {
          const buf = await fs.readFile(filePath);
          return { buffer: buf, contentType: 'image/webp', cacheHit: true, filePath };
        }
        await fs.unlink(filePath).catch(() => {});
      } catch {
        // Cache miss
      }

      const sourceBuffer = await fetchImage(imageUrl);
      const outputBuffer = await this.renderBadgeBuffer(sourceBuffer, style);

      await fs.mkdir(cacheDir, { recursive: true });
      const tmpPath = `${filePath}.${Date.now()}.tmp`;
      await fs.writeFile(tmpPath, outputBuffer);
      await fs.rename(tmpPath, filePath);
      await evictPosterCache(cacheDir, maxBytes);

      return { buffer: outputBuffer, contentType: 'image/webp', cacheHit: false, filePath };
    }
  };
}
