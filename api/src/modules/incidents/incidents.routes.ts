import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import { notFound } from '../../lib/errors.js';
import { IdParams, IncidentCategory, IncidentStatus, Severity } from '../../lib/schemas.js';
import { getIncident, INCIDENT_SELECT, type Incident } from './incidents.repo.js';

const PatchBody = Type.Object(
  {
    status: Type.Optional(IncidentStatus),
    category: Type.Optional(IncidentCategory),
    severity: Type.Optional(Severity),
    vehicleImmobilized: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false, minProperties: 1 },
);

export const incidentRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const managerOnly = { preHandler: ctx.authorize('fleet_manager') };

  app.get(
    '/api/incidents',
    {
      ...managerOnly,
      schema: {
        tags: ['Sinistres'],
        summary: 'Sinistres déclarés, les plus graves d’abord',
        querystring: Type.Object({ status: Type.Optional(IncidentStatus), open: Type.Optional(Type.Boolean()) }),
      },
    },
    async (request) => {
      const { status, open } = request.query;
      const { rows } = await ctx.pool.query<Incident>(
        `${INCIDENT_SELECT}
         WHERE ($1::incident_status IS NULL OR i.status = $1)
           AND ($2::boolean IS NOT TRUE OR i.status <> 'closed')
         ORDER BY CASE i.severity WHEN 'elevee' THEN 0 WHEN 'moyenne' THEN 1 WHEN 'faible' THEN 2 ELSE 3 END,
                  i.created_at DESC
         LIMIT 200`,
        [status ?? null, open ?? null],
      );
      return rows;
    },
  );

  app.patch(
    '/api/incidents/:id',
    {
      ...managerOnly,
      schema: {
        tags: ['Sinistres'],
        summary: 'Mettre à jour le statut ou corriger le tri',
        description:
          'Modifier la catégorie, la gravité ou l’immobilisation marque le tri comme validé par un gestionnaire : ' +
          'il ne sera plus modifié automatiquement.',
        params: IdParams,
        body: PatchBody,
      },
    },
    async (request) => {
      const { status, category, severity, vehicleImmobilized } = request.body;
      const correctsTriage = category !== undefined || severity !== undefined || vehicleImmobilized !== undefined;
      const { rowCount } = await ctx.pool.query(
        `UPDATE incidents
         SET status = COALESCE($2::incident_status, status),
             category = COALESCE($3, category),
             severity = COALESCE($4, severity),
             vehicle_immobilized = COALESCE($5, vehicle_immobilized),
             triage_source = CASE WHEN $6 THEN 'gestionnaire' ELSE triage_source END,
             updated_at = now()
         WHERE id = $1`,
        [request.params.id, status ?? null, category ?? null, severity ?? null, vehicleImmobilized ?? null, correctsTriage],
      );
      if (rowCount !== 1) throw notFound('Sinistre');
      await ctx.cache.delete('dashboard');
      return getIncident(ctx.pool, request.params.id);
    },
  );
};
