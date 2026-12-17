import 'dotenv/config';
import express from 'express';
import { createIdMap } from './services/idMap.js';
import { createAggregator } from './services/aggregator.js';
import { createAddonRouter } from './router.js';
import { getEnabledProviders } from '../providers/index.js';

const PORT = Number(process.env.PORT) || 7000;
const RAW_BASE_PATH = process.env.BASE_PATH || '/stream-aggregator-th';
const BASE_PATH = RAW_BASE_PATH === '/' ? '/' : `/${RAW_BASE_PATH.replace(/^\/+|\/+$/g, '')}`;

const idMap = createIdMap();
await idMap.load();

const providers = getEnabledProviders();
const aggregator = createAggregator({ providers, idMap });
const router = createAddonRouter({ aggregator, providers });

const app = express();
app.set('trust proxy', true);

if (BASE_PATH !== '/') {
  app.use(BASE_PATH, router);
}
app.use('/', router);

const server = app.listen(PORT, () => {
  console.log(`[server] Listening on http://localhost:${PORT} (BASE_PATH: ${BASE_PATH})`);
  console.log(`[server] Enabled providers: ${providers.map((p) => p.name).join(', ') || 'none'}`);

  const warmupTimer = setTimeout(() => {
    console.log('[catalog] warm-up started');
    aggregator.warmCatalogs().catch((err) => {
      console.warn('[catalog] warm-up failed:', err?.message || err);
    });
  }, 2000);
  warmupTimer.unref();
});

async function shutdown(signal) {
  console.log(`[server] Received ${signal}, flushing ID map...`);
  await idMap.flush();
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
