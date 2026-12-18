import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import { Uuid } from '../../lib/schemas.js';

/** Données de référence : entreprises clientes et conducteurs. */
export const referentialRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const managerOnly = { preHandler: ctx.authorize('fleet_manager') };

  app.get('/api/clients', { ...managerOnly, schema: { tags: ['Référentiels'], summary: 'Entreprises clientes' } }, async () => {
    const { rows } = await ctx.pool.query(
      `SELECT c.id, c.name,
              count(v.id) FILTER (WHERE v.status <> 'retired') AS "vehicleCount",
              count(DISTINCT d.id) AS "driverCount"
       FROM clients c
       LEFT JOIN vehicles v ON v.client_id = c.id
       LEFT JOIN drivers d ON d.client_id = c.id
       GROUP BY c.id
       ORDER BY c.name`,
    );
    return rows;
  });

  app.get(
    '/api/drivers',
    {
      ...managerOnly,
      schema: {
        tags: ['Référentiels'],
        summary: 'Conducteurs et véhicule attribué',
        querystring: Type.Object({ clientId: Type.Optional(Uuid) }),
      },
    },
    async (request) => {
      const { rows } = await ctx.pool.query(
        `SELECT d.id, d.full_name AS "fullName", d.email, d.client_id AS "clientId", c.name AS "clientName",
                v.id AS "vehicleId", v.plate AS "vehiclePlate", (d.oidc_subject IS NOT NULL) AS "hasAccount"
         FROM drivers d
         JOIN clients c ON c.id = d.client_id
         LEFT JOIN vehicles v ON v.assigned_driver_id = d.id
         WHERE $1::uuid IS NULL OR d.client_id = $1
         ORDER BY d.full_name`,
        [request.query.clientId ?? null],
      );
      return rows;
    },
  );
};
