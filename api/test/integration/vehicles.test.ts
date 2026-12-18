import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, seedBasics, type TestContext } from '../helpers.js';

let t: TestContext;
let ids: Awaited<ReturnType<typeof seedBasics>>;

beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(async () => {
  await t.reset();
  ids = await seedBasics(t.pool);
});
afterAll(() => t.close());

async function createVehicle(body: Record<string, unknown>) {
  return t.app.inject({
    method: 'POST',
    url: '/api/vehicles',
    headers: await t.managerHeaders(),
    payload: { clientId: ids.clientId, make: 'Peugeot', model: 'Partner', fuelType: 'diesel', tankCapacityL: 53, ...body },
  });
}

describe('véhicules', () => {
  it('crée un véhicule et normalise l’immatriculation', async () => {
    const res = await createVehicle({ plate: 'ft219bc' });
    expect(res.statusCode).toBe(201);
    expect(res.headers.location).toMatch(/^\/api\/vehicles\/[0-9a-f-]{36}$/);
    expect(res.json()).toMatchObject({ plate: 'FT-219-BC', clientName: 'Transports Test', status: 'active' });
  });

  it('refuse une immatriculation déjà utilisée (409)', async () => {
    const res = await createVehicle({ plate: 'GH-482-KL' });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toBe('Un véhicule avec cette immatriculation existe déjà.');
  });

  it('exige la capacité du réservoir pour un véhicule thermique (422)', async () => {
    const res = await createVehicle({ plate: 'AA-111-AA', tankCapacityL: undefined });
    expect(res.statusCode).toBe(422);
    expect(res.json().detail).toContain('capacité du réservoir');
  });

  it('valide le format des champs (400)', async () => {
    const res = await createVehicle({ plate: 'PAS-UNE-PLAQUE', fuelType: 'kerosene' });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.length).toBeGreaterThan(0);
  });

  it('filtre, recherche et pagine', async () => {
    await createVehicle({ plate: 'AB-123-CD', model: 'Expert' });
    await createVehicle({ plate: 'EF-456-GH', model: 'Boxer', nextInspectionAt: null });
    const headers = await t.managerHeaders();

    const search = await t.app.inject({ url: '/api/vehicles?search=boxer', headers });
    expect(search.json().items.map((v: { plate: string }) => v.plate)).toEqual(['EF-456-GH']);

    const due = await t.app.inject({ url: '/api/vehicles?dueWithinDays=30', headers });
    expect(due.json().items.map((v: { plate: string }) => v.plate)).toEqual(['GH-482-KL']);

    const page = await t.app.inject({ url: '/api/vehicles?pageSize=2&page=2', headers });
    expect(page.json()).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.json().items).toHaveLength(1);
  });

  it('traite les jokers SQL de la recherche comme du texte', async () => {
    const res = await t.app.inject({ url: '/api/vehicles?search=%25', headers: await t.managerHeaders() });
    expect(res.json().total).toBe(0);
  });

  it('modifie le statut et renvoie la fiche', async () => {
    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/vehicles/${ids.vehicleId}`,
      headers: await t.managerHeaders(),
      payload: { status: 'maintenance' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'maintenance', mileageReadings: [], openAlerts: [] });
  });

  it('explique pourquoi un conducteur ne peut pas avoir deux véhicules (409)', async () => {
    const other = await createVehicle({ plate: 'AB-123-CD' });
    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/vehicles/${other.json().id}`,
      headers: await t.managerHeaders(),
      payload: { assignedDriverId: ids.driverId },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toBe('Ce conducteur a déjà un véhicule attribué : retirez-le d’abord de l’autre véhicule.');
  });

  it('renvoie 404 pour un véhicule inconnu', async () => {
    const res = await t.app.inject({
      url: '/api/vehicles/00000000-0000-4000-8000-000000000000',
      headers: await t.managerHeaders(),
    });
    expect(res.statusCode).toBe(404);
  });
});
