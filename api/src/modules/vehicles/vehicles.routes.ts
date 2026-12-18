import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { RouteOptions } from '../../context.js';
import { notFound, unprocessable } from '../../lib/errors.js';
import { FuelType, IdParams, IsoDate, Pagination, Plate, Uuid, VehicleStatus, normalizePlate } from '../../lib/schemas.js';
import { createVehicle, getVehicleDetail, listVehicles, updateVehicle } from './vehicles.repo.js';

const ListQuery = Type.Object({
  status: Type.Optional(VehicleStatus),
  clientId: Type.Optional(Uuid),
  search: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
  dueWithinDays: Type.Optional(Type.Integer({ minimum: 0, maximum: 365 })),
  sort: Type.Optional(
    Type.Union([Type.Literal('immatriculation'), Type.Literal('echeance'), Type.Literal('kilometrage')]),
  ),
  ...Pagination,
});

const CreateBody = Type.Object(
  {
    clientId: Uuid,
    plate: Plate,
    make: Type.String({ minLength: 1, maxLength: 60 }),
    model: Type.String({ minLength: 1, maxLength: 60 }),
    fuelType: FuelType,
    tankCapacityL: Type.Optional(Type.Union([Type.Number({ exclusiveMinimum: 0, maximum: 500 }), Type.Null()])),
    odometerKm: Type.Optional(Type.Integer({ minimum: 0 })),
    nextServiceAt: Type.Optional(Type.Union([IsoDate, Type.Null()])),
    nextInspectionAt: Type.Optional(Type.Union([IsoDate, Type.Null()])),
  },
  { additionalProperties: false },
);

const PatchBody = Type.Object(
  {
    make: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
    model: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
    status: Type.Optional(VehicleStatus),
    nextServiceAt: Type.Optional(Type.Union([IsoDate, Type.Null()])),
    nextInspectionAt: Type.Optional(Type.Union([IsoDate, Type.Null()])),
    assignedDriverId: Type.Optional(Type.Union([Uuid, Type.Null()])),
  },
  { additionalProperties: false, minProperties: 1 },
);

export const vehicleRoutes: FastifyPluginAsyncTypebox<RouteOptions> = async (app, { ctx }) => {
  const managerOnly = { preHandler: ctx.authorize('fleet_manager') };

  app.get(
    '/api/vehicles',
    { ...managerOnly, schema: { tags: ['Véhicules'], summary: 'Liste filtrée et paginée', querystring: ListQuery } },
    async (request) => listVehicles(ctx.pool, request.query),
  );

  app.get(
    '/api/vehicles/:id',
    { ...managerOnly, schema: { tags: ['Véhicules'], summary: 'Fiche véhicule', params: IdParams } },
    async (request) => {
      const detail = await getVehicleDetail(ctx.pool, request.params.id);
      if (!detail) throw notFound('Véhicule');
      return detail;
    },
  );

  app.post(
    '/api/vehicles',
    { ...managerOnly, schema: { tags: ['Véhicules'], summary: 'Ajouter un véhicule', body: CreateBody } },
    async (request, reply) => {
      const body = request.body;
      if (body.fuelType !== 'electrique' && !body.tankCapacityL) {
        throw unprocessable('La capacité du réservoir est obligatoire pour un véhicule thermique ou hybride.');
      }
      const id = await createVehicle(ctx.pool, { ...body, plate: normalizePlate(body.plate) });
      await ctx.cache.delete('dashboard');
      return reply.status(201).header('location', `/api/vehicles/${id}`).send(await getVehicleDetail(ctx.pool, id));
    },
  );

  app.patch(
    '/api/vehicles/:id',
    { ...managerOnly, schema: { tags: ['Véhicules'], summary: 'Modifier un véhicule', params: IdParams, body: PatchBody } },
    async (request) => {
      const found = await updateVehicle(ctx.pool, request.params.id, request.body);
      if (!found) throw notFound('Véhicule');
      await ctx.cache.delete('dashboard');
      return getVehicleDetail(ctx.pool, request.params.id);
    },
  );
};
