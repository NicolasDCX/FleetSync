import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import type { Db } from '../../db/pool.js';
import { notFound } from '../../lib/errors.js';
import { NumericIdParams } from '../../lib/schemas.js';

export const ANOMALY_KINDS = [
  'plaque_inconnue',
  'depassement_reservoir',
  'mauvais_carburant',
  'pleins_rapproches',
  'surconsommation',
] as const;

export const AnomalyKind = Type.Union(ANOMALY_KINDS.map((k) => Type.Literal(k)));

export interface DetectedAnomaly {
  fingerprint: string;
  kind: (typeof ANOMALY_KINDS)[number];
  plate: string;
  externalTransactionId?: string | null;
  details: Record<string, unknown>;
}

/** Enregistre les anomalies calculées par le job de rapprochement ; une empreinte déjà connue est ignorée. */
export async function upsertAnomalies(db: Db, items: DetectedAnomaly[]) {
  const { rows } = await db.query<{ id: number; kind: string; plate: string }>(
    `INSERT INTO anomalies (fingerprint, kind, vehicle_id, fuel_transaction_id, details)
     SELECT a.fingerprint, a.kind, v.id, ft.id, a.details
     FROM jsonb_to_recordset($1::jsonb) AS a(
       fingerprint text, kind text, plate text, "externalTransactionId" text, details jsonb)
     LEFT JOIN vehicles v ON v.plate = a.plate
     LEFT JOIN fuel_transactions ft ON ft.external_id = a."externalTransactionId"
     ON CONFLICT (fingerprint) DO NOTHING
     RETURNING id, kind, details->>'plate' AS plate`,
    [JSON.stringify(items.map((a) => ({ ...a, details: { ...a.details, plate: a.plate } })))],
  );
  return { received: items.length, inserted: rows.length, skipped: items.length - rows.length, new: rows };
}

export const anomalyRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const managerOnly = { preHandler: ctx.authorize('fleet_manager') };

  app.get(
    '/api/anomalies',
    {
      ...managerOnly,
      schema: {
        tags: ['Anomalies'],
        summary: 'Anomalies de carburant détectées par le rapprochement',
        querystring: Type.Object({ open: Type.Boolean({ default: true }), kind: Type.Optional(AnomalyKind) }),
      },
    },
    async (request) => {
      const { rows } = await ctx.pool.query(
        `SELECT a.id, a.kind, a.details, a.detected_at AS "detectedAt", a.resolved_at AS "resolvedAt",
                a.resolution_note AS "resolutionNote", a.vehicle_id AS "vehicleId",
                COALESCE(v.plate, a.details->>'plate') AS plate,
                ft.external_id AS "transactionExternalId", ft.occurred_at AS "transactionAt",
                ft.liters, ft.amount_eur AS "amountEur", ft.station
         FROM anomalies a
         LEFT JOIN vehicles v ON v.id = a.vehicle_id
         LEFT JOIN fuel_transactions ft ON ft.id = a.fuel_transaction_id
         WHERE ($1 IS FALSE OR a.resolved_at IS NULL)
           AND ($2::text IS NULL OR a.kind = $2)
         ORDER BY a.detected_at DESC, a.id DESC
         LIMIT 200`,
        [request.query.open, request.query.kind ?? null],
      );
      return rows;
    },
  );

  app.post(
    '/api/anomalies/:id/resolve',
    {
      ...managerOnly,
      schema: {
        tags: ['Anomalies'],
        summary: 'Clore une anomalie après vérification',
        params: NumericIdParams,
        body: Type.Object({ note: Type.String({ minLength: 3, maxLength: 1000 }) }, { additionalProperties: false }),
      },
    },
    async (request) => {
      const { rows } = await ctx.pool.query(
        `UPDATE anomalies SET resolved_at = COALESCE(resolved_at, now()), resolution_note = $2
         WHERE id = $1
         RETURNING id, resolved_at AS "resolvedAt", resolution_note AS "resolutionNote"`,
        [request.params.id, request.body.note],
      );
      if (!rows[0]) throw notFound('Anomalie');
      await ctx.cache.delete('dashboard');
      return rows[0];
    },
  );
};
