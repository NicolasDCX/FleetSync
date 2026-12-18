import { Redis } from 'ioredis';
import pino from 'pino';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createJobHandlers } from './jobs/handlers.js';
import { RedisCache } from './lib/cache.js';
import { BullMqQueue, startWorker } from './lib/queue.js';
import { createTriager } from './modules/incidents/triage.js';

/**
 * Worker : traite les tâches de la file Redis (webhooks entrants et sortants, tri des sinistres, rappels).
 * Processus séparé de l'API : un pic de webhooks ou une IA lente ne ralentit pas les écrans.
 */
const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL, name: 'worker' });
if (!config.REDIS_URL) {
  logger.fatal('REDIS_URL est obligatoire pour le worker.');
  process.exit(1);
}

const pool = createPool(config.DATABASE_URL);
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
const queue = new BullMqQueue(config.REDIS_URL);
const handlers = createJobHandlers({
  pool,
  queue,
  cache: new RedisCache(redis),
  triager: createTriager({ enabled: config.aiTriageEnabled, model: config.AI_TRIAGE_MODEL }, logger),
});

const worker = startWorker(config.REDIS_URL, handlers, logger);
await queue.scheduleRecurringJobs();
logger.info({ aiTriage: config.aiTriageEnabled }, 'Worker démarré');

const shutdown = async () => {
  await worker.close();
  await queue.close();
  await redis.quit();
  await pool.end();
  process.exit(0);
};
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
