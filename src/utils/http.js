const DEFAULT_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS) || 5000;
export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const ACCEPT_HTML = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

function isCloudflareChallenge(status, body) {
  if (status !== 403 && status !== 503) return false;
  return /cf-browser-verification|Just a moment|Checking your browser|challenge-platform/i.test(body);
}

async function fetchViaFlareSolverr(url, flareSolverrUrl, timeoutMs) {
  const endpoint = `${flareSolverrUrl.replace(/\/+$/, '')}/v1`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: 'request.get', url, maxTimeout: timeoutMs }),
    signal: AbortSignal.timeout(timeoutMs + 2000)
  });
  if (!res.ok) {
    throw new Error(`FlareSolverr HTTP ${res.status} for ${url}`);
  }
  const data = await res.json();
  if (data.status !== 'ok' || !data.solution?.response) {
    throw new Error(`FlareSolverr failed for ${url}: ${data.message || 'unknown error'}`);
  }
  return data.solution.response;
}

/**
 * Fetch text content with timeout, optional CF_COOKIE, and optional FLARESOLVERR_URL fallback.
 */
export async function fetchText(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const acceptStatuses = options.acceptStatuses || [];
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: ACCEPT_HTML,
    'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
    ...options.headers
  };

  if (process.env.CF_COOKIE && !headers.Cookie) {
    headers.Cookie = process.env.CF_COOKIE;
  }

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body,
    signal: AbortSignal.timeout(timeoutMs)
  });

  const text = await res.text();
  const flareUrl = process.env.FLARESOLVERR_URL;
  if (flareUrl && !options.body && isCloudflareChallenge(res.status, text)) {
    return fetchViaFlareSolverr(url, flareUrl, timeoutMs);
  }

  if (!res.ok && !acceptStatuses.includes(res.status)) {
    const error = new Error(`HTTP ${res.status} for ${url}`);
    error.status = res.status;
    throw error;
  }
  return text;
}

/**
 * Fetch and parse JSON with timeout.
 */
export async function fetchJson(url, options = {}) {
  const text = await fetchText(url, options);
  return JSON.parse(text);
}
