import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import type { Db } from '../../db/pool.js';
import { cached } from '../../lib/cache.js';

export async function computeDashboard(db: Db) {
  const [kpis, upcoming, fuelByMonth] = await Promise.all([
    db.query(
      `WITH fleet AS (
         SELECT count(*) FILTER (WHERE status <> 'retired') AS "activeVehicles",
                count(*) FILTER (WHERE status = 'maintenance') AS "inMaintenance",
                count(*) FILTER (WHERE status <> 'retired'
                                   AND LEAST(next_service_at, next_inspection_at) <= current_date + 30) AS "dueWithin30Days"
         FROM vehicles
       ), fuel AS (
         SELECT COALESCE(sum(amount_eur) FILTER (WHERE occurred_at >= date_trunc('month', now())), 0) AS "fuelCostThisMonth",
                COALESCE(sum(amount_eur) FILTER (WHERE occurred_at < date_trunc('month', now())), 0) AS "fuelCostLastMonth"
         FROM fuel_transactions
         WHERE occurred_at >= date_trunc('month', now()) - interval '1 month'
       )
       SELECT fleet.*, fuel.*,
              (SELECT count(*) FROM anomalies WHERE resolved_at IS NULL) AS "openAnomalies",
              (SELECT count(*) FROM incidents WHERE status <> 'closed') AS "openIncidents",
              (SELECT count(*) FROM incidents WHERE status <> 'closed' AND severity = 'elevee') AS "severeIncidents",
              (SELECT count(*) FROM alerts WHERE acknowledged_at IS NULL) AS "openAlerts"
       FROM fleet, fuel`,
    ),
    // Prochaines échéances : une ligne par entretien ou contrôle technique (LATERAL déplie les deux dates).
    db.query(
      `SELECT v.id AS "vehicleId", v.plate, v.make, v.model, d.kind, d.due_date AS "dueDate",
              d.due_date - current_date AS "daysLeft"
       FROM vehicles v
       CROSS JOIN LATERAL (VALUES ('entretien', v.next_service_at),
                                  ('controle_technique', v.next_inspection_at)) AS d(kind, due_date)
       WHERE v.status <> 'retired' AND d.due_date <= current_date + 30
       ORDER BY d.due_date, v.plate
       LIMIT 8`,
    ),
    // Dépense carburant des 6 derniers mois, mois sans transaction inclus (generate_series + LEFT JOIN).
    db.query(
      `SELECT to_char(m.month, 'YYYY-MM') AS month,
              COALESCE(sum(t.amount_eur), 0) AS "amountEur",
              COALESCE(sum(t.liters), 0) AS liters
       FROM generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') AS m(month)
       LEFT JOIN fuel_transactions t
              ON t.occurred_at >= m.month AND t.occurred_at < m.month + interval '1 month'
       GROUP BY m.month
       ORDER BY m.month`,
    ),
  ]);
  return { kpis: kpis.rows[0], upcoming: upcoming.rows, fuelByMonth: fuelByMonth.rows, generatedAt: new Date().toISOString() };
}

export const dashboardRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  app.get(
    '/api/dashboard',
    {
      preHandler: ctx.authorize('fleet_manager'),
      schema: {
        tags: ['Tableau de bord'],
        summary: 'Indicateurs de la flotte',
        description: 'Mis en cache 60 secondes (Redis), invalidé quand une action du gestionnaire change les chiffres.',
      },
    },
    async () => cached(ctx.cache, 'dashboard', 60, () => computeDashboard(ctx.pool)),
  );
};
