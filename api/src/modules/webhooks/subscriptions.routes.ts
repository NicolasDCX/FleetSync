import { randomBytes } from 'node:crypto';
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import { notFound } from '../../lib/errors.js';
import { IdParams } from '../../lib/schemas.js';
import { EVENT_TYPES, publishEvent } from './events.js';

const EventType = Type.Union(EVENT_TYPES.map((e) => Type.Literal(e)));

const CreateBody = Type.Object(
  {
    url: Type.String({ format: 'uri', pattern: '^https?://', maxLength: 500 }),
    eventTypes: Type.Array(EventType, { minItems: 1, uniqueItems: true }),
    description: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);

const SUBSCRIPTION_COLUMNS = `id, url, event_types AS "eventTypes", description, active, created_at AS "createdAt"`;

/** Abonnements aux webhooks sortants : un système externe reçoit les événements de FleetSync, signés. */
export const subscriptionRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const managerOnly = { preHandler: ctx.authorize('fleet_manager') };

  app.get(
    '/api/webhook-subscriptions',
    { ...managerOnly, schema: { tags: ['Webhooks sortants'], summary: 'Abonnements (sans leur secret)' } },
    async () => {
      const { rows } = await ctx.pool.query(
        `SELECT ${SUBSCRIPTION_COLUMNS},
                (SELECT count(*) FROM webhook_deliveries d WHERE d.subscription_id = s.id AND d.status = 'failed') AS "failedDeliveries"
         FROM webhook_subscriptions s ORDER BY created_at DESC`,
      );
      return { eventTypes: EVENT_TYPES, items: rows };
    },
  );

  app.post(
    '/api/webhook-subscriptions',
    {
      ...managerOnly,
      schema: {
        tags: ['Webhooks sortants'],
        summary: 'Créer un abonnement',
        description: 'Le secret de signature n’est renvoyé qu’à la création : il faut le conserver côté destinataire.',
        body: CreateBody,
      },
    },
    async (request, reply) => {
      const secret = `whsec_${randomBytes(24).toString('base64url')}`;
      const { url, eventTypes, description } = request.body;
      const { rows } = await ctx.pool.query(
        `INSERT INTO webhook_subscriptions (url, secret, event_types, description)
         VALUES ($1, $2, $3, $4) RETURNING ${SUBSCRIPTION_COLUMNS}`,
        [url, secret, eventTypes, description ?? null],
      );
      return reply.status(201).send({ ...rows[0], secret });
    },
  );

  app.delete(
    '/api/webhook-subscriptions/:id',
    { ...managerOnly, schema: { tags: ['Webhooks sortants'], summary: 'Supprimer un abonnement', params: IdParams } },
    async (request, reply) => {
      const { rowCount } = await ctx.pool.query('DELETE FROM webhook_subscriptions WHERE id = $1', [request.params.id]);
      if (rowCount !== 1) throw notFound('Abonnement');
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/webhook-subscriptions/:id/ping',
    { ...managerOnly, schema: { tags: ['Webhooks sortants'], summary: 'Envoyer un événement de test', params: IdParams } },
    async (request, reply) => {
      const count = await publishEvent(ctx.pool, ctx.queue, 'ping', { message: 'Test de FleetSync' }, {
        subscriptionId: request.params.id,
      });
      if (count === 0) throw notFound('Abonnement actif');
      return reply.status(202).send({ queued: true });
    },
  );

  app.get(
    '/api/webhook-deliveries',
    {
      ...managerOnly,
      schema: {
        tags: ['Webhooks sortants'],
        summary: 'Dernières livraisons',
        querystring: Type.Object({ limit: Type.Integer({ minimum: 1, maximum: 200, default: 50 }) }),
      },
    },
    async (request) => {
      const { rows } = await ctx.pool.query(
        `SELECT d.id, d.subscription_id AS "subscriptionId", s.url, d.event_type AS "eventType", d.status,
                d.attempts, d.last_status_code AS "lastStatusCode", d.last_error AS "lastError",
                d.created_at AS "createdAt", d.delivered_at AS "deliveredAt"
         FROM webhook_deliveries d JOIN webhook_subscriptions s ON s.id = d.subscription_id
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT $1`,
        [request.query.limit],
      );
      return rows;
    },
  );
};
