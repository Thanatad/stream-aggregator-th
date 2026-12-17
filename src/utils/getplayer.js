import crypto from 'node:crypto';
import { fetchText, USER_AGENT } from './http.js';

const TIMEOUT_MS = 6000;
const FALLBACK_STREAM_KEY = 'fallback_stream_secret_key_2026';

function matchesHost(hostname, allowedHosts) {
  return allowedHosts.some((allowed) => {
    const host = String(allowed).toLowerCase();
    return hostname === host || hostname.endsWith(`.${host}`);
  });
}

export function parseGetPlayerEmbedUrl(value, allowedHosts) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!matchesHost(url.hostname.toLowerCase(), allowedHosts || [])) return null;

  const pathMd5 = url.pathname.split('/').filter(Boolean).pop() || '';
  const queryMd5 = url.searchParams.get('v') || '';
  const md5 = /^[a-f0-9]{32}$/i.test(pathMd5)
    ? pathMd5.toLowerCase()
    : /^[a-f0-9]{32}$/i.test(queryMd5)
      ? queryMd5.toLowerCase()
      : '';
  if (!md5) return null;

  return { origin: url.origin, md5, referer: `${url.origin}/` };
}

export function deriveGetPlayerStreamId(md5, secretKey) {
  const keyBytes = crypto.createHash('sha256').update(secretKey).digest();
  let hex = '';
  for (let i = 0; i < md5.length; i += 1) {
    const xorByte = md5.charCodeAt(i) ^ keyBytes[i % keyBytes.length];
    hex += xorByte.toString(16).padStart(2, '0');
  }
  return hex;
}

function isHlsBody(body) {
  return /#EXTM3U/.test(String(body).slice(0, 512));
}

async function probeHls(url, headers) {
  const request = async (withRange) => {
    try {
      const requestHeaders = { ...headers, Accept: '*/*' };
      if (withRange) requestHeaders.Range = 'bytes=0-2047';
      const body = await fetchText(url, { headers: requestHeaders, timeoutMs: TIMEOUT_MS });
      return { body, status: 200 };
    } catch (error) {
      return { body: '', status: Number(error?.status) || 0 };
    }
  };

  let result = await request(true);
  if (isHlsBody(result.body)) return true;
  if (result.status !== 404) {
    result = await request(false);
    if (isHlsBody(result.body)) return true;
  }
  return false;
}

export async function resolveGetPlayerMedia(embedUrl, { hosts, parent }) {
  const parsed = parseGetPlayerEmbedUrl(embedUrl, hosts);
  if (!parsed) return null;

  const headers = {
    Referer: parsed.referer,
    'User-Agent': USER_AGENT
  };

  let config;
  try {
    const configUrl = `${parsed.origin}/api/v2/stream/${parsed.md5}?parent=${encodeURIComponent(parent)}&_=${Date.now()}`;
    const text = await fetchText(configUrl, {
      headers: { ...headers, Accept: 'application/json' },
      timeoutMs: TIMEOUT_MS
    });
    config = JSON.parse(text);
  } catch {
    return null;
  }

  if (!config || (config.status !== undefined && config.status !== 1)) return null;

  const streamId =
    typeof config.stream_id === 'string' && /^[a-f0-9]+$/i.test(config.stream_id)
      ? config.stream_id
      : deriveGetPlayerStreamId(parsed.md5, config.stream_key || FALLBACK_STREAM_KEY);

  const m3u8Url = `${parsed.origin}/api/stream/${streamId}/index.m3u8`;
  const playable = await probeHls(m3u8Url, headers);
  if (!playable) return null;

  return { url: m3u8Url, headers };
}
