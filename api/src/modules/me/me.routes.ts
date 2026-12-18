import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { principalOf } from '../../auth/oidc.js';
import type { RouteOptions } from '../../context.js';
import { withTransaction, type Db } from '../../db/pool.js';
import { forbidden, unprocessable } from '../../lib/errors.js';
import { getVehicleByDriver } from '../vehicles/vehicles.repo.js';
import { publishEvent } from '../webhooks/events.js';
import { createIncident, getIncident, INCIDENT_SELECT } from '../incidents/incidents.repo.js';

/** Au-delà, la saisie est probablement une faute de frappe (un zéro de trop). */
export const MAX_MILEAGE_JUMP_KM = 10_000;

interface DriverProfile {
  id: string;
  fullName: string;
  email: string;
  clientName: string;
}

async function findDriver(db: Db, subject: string): Promise<DriverProfile | undefined> {
  const { rows } = await db.query<DriverProfile>(
    `SELECT d.id, d.full_name AS "fullName", d.email, c.name AS "clientName"
     FROM drivers d JOIN clients c ON c.id = d.client_id
     WHERE d.oidc_subject = $1`,
    [subject],
  );
  return rows[0];
}

/** Espace conducteur : son véhicule, ses relevés kilométriques et ses déclarations de sinistre. */
export const meRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const driverOnly = { preHandler: ctx.authorize('driver') };

  async function requireDriver(subject: string) {
    const driver = await findDriver(ctx.pool, subject);
    if (!driver) throw forbidden('Aucun profil conducteur n’est associé à ce compte.');
    return driver;
  }

  async function requireVehicle(driverId: string) {
    const vehicle = await getVehicleByDriver(ctx.pool, driverId);
    if (!vehicle) throw unprocessable('Aucun véhicule ne vous est attribué : contactez votre gestionnaire de flotte.');
    return vehicle;
  }

  app.get(
    '/api/me',
    { preHandler: ctx.authorize(), schema: { tags: ['Mon espace'], summary: 'Profil de l’utilisateur connecté' } },
    async (request) => {
      const principal = principalOf(request);
      const driver = principal.roles.includes('driver') ? await findDriver(ctx.pool, principal.subject) : undefined;
      const vehicle = driver ? await getVehicleByDriver(ctx.pool, driver.id) : undefined;
      return { ...principal, driver: driver ?? null, vehicle: vehicle ?? null };
    },
  );

  app.post(
    '/api/me/mileage',
    {
      ...driverOnly,
      schema: {
        tags: ['Mon espace'],
        summary: 'Déclarer le kilométrage de mon véhicule',
        body: Type.Object({ readingKm: Type.Integer({ minimum: 0, maximum: 2_000_000 }) }, { additionalProperties: false }),
      },
    },
    async (request, reply) => {
      const driver = await requireDriver(principalOf(request).subject);
      const vehicle = await requireVehicle(driver.id);
      const { readingKm } = request.body;

      if (readingKm < vehicle.odometerKm) {
        throw unprocessable(
          `Le kilométrage saisi (${readingKm} km) est inférieur au dernier relevé (${vehicle.odometerKm} km).`,
        );
      }
      if (readingKm - vehicle.odometerKm > MAX_MILEAGE_JUMP_KM) {
        throw unprocessable(
          `Écart de plus de ${MAX_MILEAGE_JUMP_KM} km avec le dernier relevé (${vehicle.odometerKm} km) : vérifiez la saisie.`,
        );
      }

      // Relevé et compteur du véhicule sont mis à jour ensemble ou pas du tout.
      const reading = await withTransaction(ctx.pool, async (tx) => {
        const { rows } = await tx.query(
          `INSERT INTO mileage_readings (vehicle_id, driver_id, reading_km, source)
           VALUES ($1, $2, $3, 'driver')
           RETURNING id, reading_km AS "readingKm", read_at AS "readAt"`,
          [vehicle.id, driver.id, readingKm],
        );
        await tx.query(
          'UPDATE vehicles SET odometer_km = GREATEST(odometer_km, $2), updated_at = now() WHERE id = $1',
          [vehicle.id, readingKm],
        );
        return rows[0];
      });
      return reply.status(201).send({ ...reading, vehiclePlate: vehicle.plate });
    },
  );

  app.get(
    '/api/me/incidents',
    { ...driverOnly, schema: { tags: ['Mon espace'], summary: 'Mes déclarations de sinistre' } },
    async (request) => {
      const driver = await requireDriver(principalOf(request).subject);
      const { rows } = await ctx.pool.query(`${INCIDENT_SELECT} WHERE i.driver_id = $1 ORDER BY i.created_at DESC`, [
        driver.id,
      ]);
      return rows;
    },
  );

  app.post(
    '/api/me/incidents',
    {
      ...driverOnly,
      schema: {
        tags: ['Mon espace'],
        summary: 'Déclarer un sinistre',
        description: 'La déclaration est enregistrée tout de suite ; son tri (catégorie, gravité) se fait en arrière-plan.',
        body: Type.Object(
          {
            occurredAt: Type.String({ format: 'date-time' }),
            description: Type.String({ minLength: 10, maxLength: 4000 }),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (request, reply) => {
      const driver = await requireDriver(principalOf(request).subject);
      const vehicle = await requireVehicle(driver.id);
      const { occurredAt, description } = request.body;
      if (new Date(occurredAt).getTime() > Date.now() + 5 * 60_000) {
        throw unprocessable('La date du sinistre ne peut pas être dans le futur.');
      }

      const id = await createIncident(ctx.pool, {
        vehicleId: vehicle.id,
        driverId: driver.id,
        occurredAt,
        description: description.trim(),
      });
      // L'événement « créé » part avant le tri, pour que les abonnés les reçoivent dans l'ordre.
      await publishEvent(ctx.pool, ctx.queue, 'incident.created', { incidentId: id, vehiclePlate: vehicle.plate });
      await ctx.queue.add('triage-incident', { incidentId: id });
      await ctx.cache.delete('dashboard');
      return reply.status(201).send(await getIncident(ctx.pool, id));
    },
  );
};
