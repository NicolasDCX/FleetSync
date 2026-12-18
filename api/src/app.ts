import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import { createAuthorize, type TokenVerifier } from './auth/oidc.js';
import type { AppContext } from './context.js';
import { errorHandler } from './lib/errors.js';
import { alertRoutes } from './modules/alerts/alerts.js';
import { anomalyRoutes } from './modules/anomalies/anomalies.routes.js';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { incidentRoutes } from './modules/incidents/incidents.routes.js';
import { integrationRoutes } from './modules/integration/integration.routes.js';
import { meRoutes } from './modules/me/me.routes.js';
import { referentialRoutes } from './modules/referentials/referentials.routes.js';
import { vehicleRoutes } from './modules/vehicles/vehicles.routes.js';
import { inboundWebhookRoutes } from './modules/webhooks/inbound.routes.js';
import { subscriptionRoutes } from './modules/webhooks/subscriptions.routes.js';

export interface AppOptions extends Omit<AppContext, 'authorize'> {
  verifyToken: TokenVerifier;
  corsOrigin: string | string[];
  /** Sonde de santé de Redis, absente en mode sans Redis. */
  pingRedis?: () => Promise<unknown>;
  /** Journal pino partagé avec le reste du processus ; absent = pas de journaux (tests). */
  logger?: FastifyBaseLogger;
}

export async function buildApp(opts: AppOptions) {
  const app = (opts.logger ? Fastify({ loggerInstance: opts.logger }) : Fastify({ logger: false })).withTypeProvider<TypeBoxTypeProvider>();

  const ctx: AppContext = {
    pool: opts.pool,
    queue: opts.queue,
    cache: opts.cache,
    fuelWebhookSecret: opts.fuelWebhookSecret,
    authorize: createAuthorize(opts.verifyToken),
  };

  app.setErrorHandler(errorHandler);
  await app.register(cors, {
    origin: opts.corsOrigin,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type'],
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'FleetSync API',
        version: '1.0.0',
        description: 'Gestion de flotte : véhicules, conducteurs, carburant, sinistres, intégrations.',
      },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      security: [{ bearer: [] }],
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.get('/health', { schema: { tags: ['Supervision'], summary: 'État de l’API et de ses dépendances', security: [] } }, async (_req, reply) => {
    const checks: Record<string, string> = {};
    try {
      await ctx.pool.query('SELECT 1');
      checks.database = 'ok';
    } catch {
      checks.database = 'indisponible';
    }
    if (opts.pingRedis) {
      checks.redis = await opts.pingRedis().then(
        () => 'ok',
        () => 'indisponible',
      );
    }
    const healthy = Object.values(checks).every((v) => v === 'ok');
    return reply.status(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'degrade', checks });
  });

  for (const routes of [
    dashboardRoutes,
    vehicleRoutes,
    referentialRoutes,
    incidentRoutes,
    anomalyRoutes,
    alertRoutes,
    subscriptionRoutes,
    meRoutes,
    integrationRoutes,
  ]) {
    await app.register(routes, { ctx });
  }
  await app.register(inboundWebhookRoutes, { ctx });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
