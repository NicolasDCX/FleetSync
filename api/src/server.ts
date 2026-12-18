import { Redis } from 'ioredis';
import pino from 'pino';
import { buildApp } from './app.js';
import { createTokenVerifier, remoteKeys } from './auth/oidc.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createJobHandlers } from './jobs/handlers.js';
import { MemoryCache, RedisCache } from './lib/cache.js';
import { BullMqQueue, InlineQueue, type JobQueue } from './lib/queue.js';
import { createTriager } from './modules/incidents/triage.js';

const config = loadConfig();
// Les jetons et signatures ne doivent jamais apparaître dans les journaux.
const logger = pino({
  level: config.LOG_LEVEL,
  redact: ['req.headers.authorization', 'req.headers["x-carbucard-signature"]'],
});
const pool = createPool(config.DATABASE_URL);
const redis = config.REDIS_URL ? new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 }) : undefined;
const cache = redis ? new RedisCache(redis) : new MemoryCache();
const inline = redis ? undefined : new InlineQueue(logger);
const queue: JobQueue = config.REDIS_URL ? new BullMqQueue(config.REDIS_URL) : inline!;

const app = await buildApp({
  pool,
  queue,
  cache,
  fuelWebhookSecret: config.FUEL_PROVIDER_WEBHOOK_SECRET,
  corsOrigin: config.CORS_ORIGIN.split(',').map((o) => o.trim()),
  verifyToken: createTokenVerifier({
    issuer: config.OIDC_ISSUER,
    audience: config.OIDC_AUDIENCE,
    keys: remoteKeys(config.jwksUrl),
  }),
  pingRedis: redis ? () => redis.ping() : undefined,
  logger,
});

if (inline) {
  // Sans Redis, les tâches tournent dans ce processus (pratique en développement, pas en production).
  app.log.warn('REDIS_URL absent : file de tâches et cache en mémoire');
  const triager = createTriager({ enabled: config.aiTriageEnabled, model: config.AI_TRIAGE_MODEL }, logger);
  inline.bind(createJobHandlers({ pool, queue: inline, cache, triager }));
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Arrêt en cours');
  await app.close();
  await queue.close();
  await redis?.quit();
  await pool.end();
  process.exit(0);
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.HOST, port: config.PORT });
