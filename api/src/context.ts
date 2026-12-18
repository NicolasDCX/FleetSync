import type pg from 'pg';
import type { createAuthorize } from './auth/oidc.js';
import type { Cache } from './lib/cache.js';
import type { JobQueue } from './lib/queue.js';

/** Dépendances partagées par les routes. Injectées, donc remplaçables dans les tests. */
export interface AppContext {
  pool: pg.Pool;
  queue: JobQueue;
  cache: Cache;
  authorize: ReturnType<typeof createAuthorize>;
  fuelWebhookSecret: string;
}

export interface RouteOptions {
  ctx: AppContext;
}
