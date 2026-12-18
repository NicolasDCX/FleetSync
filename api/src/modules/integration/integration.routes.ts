import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import { badRequest } from '../../lib/errors.js';
import { AnomalyKind, upsertAnomalies } from '../anomalies/anomalies.routes.js';
import { importTransactions } from '../fuel/fuel.service.js';
import { publishEvent } from '../webhooks/events.js';

const Period = Type.Object({
  from: Type.String({ format: 'date-time' }),
  to: Type.String({ format: 'date-time' }),
});

const ImportedTransaction = Type.Object(
  {
    externalId: Type.String({ minLength: 1, maxLength: 100 }),
    plate: Type.String({ minLength: 1, maxLength: 20 }),
    cardLast4: Type.String({ pattern: '^[0-9]{4}$' }),
    occurredAt: Type.String({ format: 'date-time' }),
    liters: Type.Number({ exclusiveMinimum: 0, maximum: 2000 }),
    amountEur: Type.Number({ minimum: 0, maximum: 10_000 }),
    product: Type.Union([Type.Literal('diesel'), Type.Literal('essence')]),
    station: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
  },
  { additionalProperties: false },
);

const DetectedAnomaly = Type.Object(
  {
    fingerprint: Type.String({ minLength: 8, maxLength: 128 }),
    kind: AnomalyKind,
    plate: Type.String({ minLength: 1, maxLength: 20 }),
    externalTransactionId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    details: Type.Record(Type.String(), Type.Unknown()),
  },
  { additionalProperties: false },
);

function checkPeriod(from: string, to: string) {
  if (new Date(from) >= new Date(to)) throw badRequest('"from" doit précéder "to".');
}

/**
 * API d'intégration pour les traitements automatisés (job Python de rapprochement).
 * Accès par jeton OAuth2 « client credentials » portant le rôle `integration`, sans utilisateur.
 */
export const integrationRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const integrationOnly = { preHandler: ctx.authorize('integration') };
  const tags = ['Intégration (OAuth2 client credentials)'];

  app.get('/api/integration/vehicles', { ...integrationOnly, schema: { tags, summary: 'Référentiel des véhicules' } }, async () => {
    const { rows } = await ctx.pool.query(
      `SELECT v.id, v.plate, v.fuel_type AS "fuelType", v.tank_capacity_l AS "tankCapacityL", v.status,
              c.name AS "clientName"
       FROM vehicles v JOIN clients c ON c.id = v.client_id ORDER BY v.plate`,
    );
    return rows;
  });

  app.get(
    '/api/integration/fuel-transactions',
    { ...integrationOnly, schema: { tags, summary: 'Transactions carburant d’une période', querystring: Period } },
    async (request) => {
      checkPeriod(request.query.from, request.query.to);
      const { rows } = await ctx.pool.query(
        `SELECT external_id AS "externalId", plate, card_last4 AS "cardLast4", occurred_at AS "occurredAt",
                liters, amount_eur AS "amountEur", product, station
         FROM fuel_transactions
         WHERE occurred_at >= $1 AND occurred_at < $2
         ORDER BY occurred_at`,
        [request.query.from, request.query.to],
      );
      return rows;
    },
  );

  app.get(
    '/api/integration/mileage-readings',
    { ...integrationOnly, schema: { tags, summary: 'Relevés kilométriques d’une période', querystring: Period } },
    async (request) => {
      checkPeriod(request.query.from, request.query.to);
      const { rows } = await ctx.pool.query(
        `SELECT v.plate, r.reading_km AS "readingKm", r.read_at AS "readAt", r.source
         FROM mileage_readings r JOIN vehicles v ON v.id = r.vehicle_id
         WHERE r.read_at >= $1 AND r.read_at < $2
         ORDER BY r.read_at`,
        [request.query.from, request.query.to],
      );
      return rows;
    },
  );

  app.post(
    '/api/integration/fuel-transactions/bulk',
    {
      ...integrationOnly,
      bodyLimit: 5 * 1024 * 1024,
      schema: {
        tags,
        summary: 'Importer des transactions (export CSV du fournisseur)',
        description: 'Idempotent : une transaction déjà connue (même externalId) est ignorée.',
        body: Type.Object({ items: Type.Array(ImportedTransaction, { minItems: 1, maxItems: 5000 }) }),
      },
    },
    async (request) => {
      const result = await importTransactions(ctx.pool, request.body.items);
      if (result.inserted > 0) {
        await publishEvent(ctx.pool, ctx.queue, 'fuel_transactions.imported', result);
        await ctx.cache.delete('dashboard');
      }
      return result;
    },
  );

  app.post(
    '/api/integration/anomalies/bulk',
    {
      ...integrationOnly,
      bodyLimit: 5 * 1024 * 1024,
      schema: {
        tags,
        summary: 'Enregistrer les anomalies détectées',
        description: 'Idempotent grâce à l’empreinte (fingerprint) calculée par le job.',
        body: Type.Object({ items: Type.Array(DetectedAnomaly, { maxItems: 5000 }) }),
      },
    },
    async (request) => {
      const { new: created, ...result } = await upsertAnomalies(ctx.pool, request.body.items);
      if (created.length > 0) {
        await publishEvent(ctx.pool, ctx.queue, 'anomalies.detected', {
          count: created.length,
          anomalies: created.map((a) => ({ id: a.id, kind: a.kind, plate: a.plate })),
        });
        await ctx.cache.delete('dashboard');
      }
      return result;
    },
  );
};
