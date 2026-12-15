import express from 'express';
import { buildManifest } from './manifest.js';

function parseExtra(extraStr) {
  if (!extraStr) return {};
  const params = new URLSearchParams(extraStr);
  const extra = {};
  for (const [key, value] of params.entries()) {
    if (key === 'skip') {
      const parsed = Number.parseInt(value, 10);
      if (!Number.isNaN(parsed)) extra.skip = parsed;
    } else {
      extra[key] = value;
    }
  }
  return extra;
}

/**
 * Create the Express router handling Stremio endpoints, poster badges, and health checks.
 */
export function createAddonRouter({ aggregator, providers, posterService }) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      providers: providers.map((p) => p.name)
    });
  });

  router.get('/manifest.json', (_req, res) => {
    res.json(buildManifest());
  });

  async function handleCatalog(req, res) {
    try {
      const type = decodeURIComponent(req.params.type);
      const id = decodeURIComponent(req.params.id);
      const extra = parseExtra(req.params.extra ? decodeURIComponent(req.params.extra) : '');
      const metas = await aggregator.getCatalog(type, id, extra);
      res.json({ metas });
    } catch (err) {
      console.error('[router] catalog error:', err);
      res.status(500).json({ metas: [] });
    }
  }

  router.get('/catalog/:type/:id.json', handleCatalog);
  router.get('/catalog/:type/:id/:extra.json', handleCatalog);

  router.get('/meta/:type/:id.json', async (req, res) => {
    try {
      const type = decodeURIComponent(req.params.type);
      const id = decodeURIComponent(req.params.id);
      const meta = await aggregator.getMeta(type, id);
      if (!meta) return res.status(404).json({ meta: null });
      return res.json({ meta });
    } catch (err) {
      console.error('[router] meta error:', err);
      return res.status(500).json({ meta: null });
    }
  });

  router.get('/stream/:type/:id.json', async (req, res) => {
    try {
      const type = decodeURIComponent(req.params.type);
      const id = decodeURIComponent(req.params.id);
      const streams = await aggregator.getStreams(type, id);
      res.json({ streams });
    } catch (err) {
      console.error('[router] stream error:', err);
      res.status(500).json({ streams: [] });
    }
  });

  router.get('/poster', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const tags = String(req.query.tags || '').trim();

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid poster url' });
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return res.status(400).json({ error: 'Unsupported poster protocol' });
    }

    if (!posterService || !tags) {
      return res.redirect(302, rawUrl);
    }

    try {
      const result = await posterService.getBadgedPoster(rawUrl, tags);
      if (!result) {
        return res.redirect(302, rawUrl);
      }
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Cache-Control', 'public, max-age=604800');
      return res.send(result.buffer);
    } catch (err) {
      console.warn('[poster] Fallback to original URL:', err.message);
      return res.redirect(302, rawUrl);
    }
  });

  return router;
}
