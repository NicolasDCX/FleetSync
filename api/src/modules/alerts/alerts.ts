import { type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type pg from 'pg';
import type { RouteOptions } from '../../context.js';
import { notFound } from '../../lib/errors.js';
import type { JobHandler, JobQueue } from '../../lib/queue.js';
import { NumericIdParams } from '../../lib/schemas.js';
import { publishEvent } from '../webhooks/events.js';

/**
 * Tâche planifiée quotidienne : crée une alerte pour chaque entretien ou contrôle technique
 * à échéance dans les `horizonDays` jours. La contrainte UNIQUE (véhicule, type, date) rend la tâche
 * rejouable : relancée deux fois le même jour, elle ne crée pas de doublon ni de second webhook.
 */
export function createReminderJob(pool: pg.Pool, queue: JobQueue): JobHandler<'daily-reminders'> {
  return async ({ horizonDays }) => {
    const { rows } = await pool.query<{ vehicleId: string; plate: string; kind: string; dueDate: string }>(
      `WITH due AS (
         SELECT v.id AS vehicle_id, d.kind, d.due_date
         FROM vehicles v
         CROSS JOIN LATERAL (VALUES ('entretien', v.next_service_at),
                                    ('controle_technique', v.next_inspection_at)) AS d(kind, due_date)
         WHERE v.status <> 'retired'
           AND d.due_date IS NOT NULL
           AND d.due_date <= current_date + $1::int
       ), created AS (
         INSERT INTO alerts (vehicle_id, kind, due_date)
         SELECT vehicle_id, kind, due_date FROM due
         ON CONFLICT (vehicle_id, kind, due_date) DO NOTHING
         RETURNING vehicle_id, kind, due_date
       )
       SELECT c.vehicle_id AS "vehicleId", v.plate, c.kind, c.due_date AS "dueDate"
       FROM created c JOIN vehicles v ON v.id = c.vehicle_id
       ORDER BY c.due_date`,
      [horizonDays],
    );
    for (const alert of rows) {
      await publishEvent(pool, queue, 'vehicle.maintenance_due', alert);
    }
  };
}

export const alertRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const managerOnly = { preHandler: ctx.authorize('fleet_manager') };

  app.get(
    '/api/alerts',
    { ...managerOnly, schema: { tags: ['Échéances'], summary: 'Alertes d’entretien et de contrôle technique non traitées' } },
    async () => {
      const { rows } = await ctx.pool.query(
        `SELECT a.id, a.kind, a.due_date AS "dueDate", a.due_date - current_date AS "daysLeft",
                v.id AS "vehicleId", v.plate, v.make, v.model, c.name AS "clientName"
         FROM alerts a
         JOIN vehicles v ON v.id = a.vehicle_id
         JOIN clients c ON c.id = v.client_id
         WHERE a.acknowledged_at IS NULL
         ORDER BY a.due_date, v.plate`,
      );
      return rows;
    },
  );

  app.post(
    '/api/alerts/:id/acknowledge',
    { ...managerOnly, schema: { tags: ['Échéances'], summary: 'Marquer une alerte comme prise en charge', params: NumericIdParams } },
    async (request) => {
      const { rows } = await ctx.pool.query(
        `UPDATE alerts SET acknowledged_at = COALESCE(acknowledged_at, now()) WHERE id = $1
         RETURNING id, acknowledged_at AS "acknowledgedAt"`,
        [request.params.id],
      );
      if (!rows[0]) throw notFound('Alerte');
      await ctx.cache.delete('dashboard');
      return rows[0];
    },
  );

  app.post(
    '/api/jobs/daily-reminders',
    {
      ...managerOnly,
      schema: {
        tags: ['Échéances'],
        summary: 'Lancer tout de suite le calcul des échéances',
        description: 'Normalement planifié chaque matin à 7 h par le worker.',
      },
    },
    async (_request, reply) => {
      await ctx.queue.add('daily-reminders', { horizonDays: 30 });
      await ctx.cache.delete('dashboard');
      return reply.status(202).send({ queued: true });
    },
  );
};
