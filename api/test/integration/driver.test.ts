import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifySignature } from '../../src/lib/hmac.js';
import { createTestContext, seedBasics, subscribe, type TestContext } from '../helpers.js';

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

const declareMileage = async (readingKm: number) =>
  t.app.inject({ method: 'POST', url: '/api/me/mileage', headers: await t.driverHeaders(), payload: { readingKm } });

describe('espace conducteur', () => {
  it('renvoie le profil et le véhicule attribué', async () => {
    const res = await t.app.inject({ url: '/api/me', headers: await t.driverHeaders() });
    expect(res.json()).toMatchObject({
      roles: ['driver'],
      driver: { fullName: 'Camille Test', clientName: 'Transports Test' },
      vehicle: { plate: 'GH-482-KL', odometerKm: 48000 },
    });
  });

  it('refuse un compte conducteur sans profil associé', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/me/mileage',
      headers: await t.auth(['driver'], 'compte-inconnu'),
      payload: { readingKm: 50_000 },
    });
    expect(res.statusCode).toBe(403);
  });

  describe('déclaration du kilométrage', () => {
    it('enregistre le relevé et met à jour le compteur du véhicule', async () => {
      const res = await declareMileage(48_750);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ readingKm: 48_750, vehiclePlate: 'GH-482-KL' });
      const { rows } = await t.pool.query('SELECT odometer_km FROM vehicles WHERE id = $1', [ids.vehicleId]);
      expect(rows[0].odometer_km).toBe(48_750);
    });

    it('refuse un kilométrage inférieur au dernier relevé', async () => {
      const res = await declareMileage(47_000);
      expect(res.statusCode).toBe(422);
      expect(res.json().detail).toContain('inférieur au dernier relevé (48000 km)');
    });

    it('refuse un saut de kilométrage invraisemblable', async () => {
      const res = await declareMileage(480_000);
      expect(res.statusCode).toBe(422);
      expect(res.json().detail).toContain('vérifiez la saisie');
    });
  });

  describe('déclaration de sinistre', () => {
    it('enregistre, trie automatiquement et prévient les systèmes abonnés', async () => {
      await subscribe(t.pool, ['incident.created', 'incident.triaged']);

      const res = await t.app.inject({
        method: 'POST',
        url: '/api/me/incidents',
        headers: await t.driverHeaders(),
        payload: {
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'Crevaison du pneu avant gauche sur la rocade, roue de secours montée.',
        },
      });
      expect(res.statusCode).toBe(201);

      const incident = await t.app.inject({ url: '/api/incidents', headers: await t.managerHeaders() });
      expect(incident.json()[0]).toMatchObject({
        vehiclePlate: 'GH-482-KL',
        driverName: 'Camille Test',
        status: 'triaged',
        category: 'pneumatique',
        triageSource: 'regles',
      });

      // Deux webhooks sortants, signés avec le secret de l'abonnement.
      expect(t.fetchImpl).toHaveBeenCalledTimes(2);
      const [url, init] = t.fetchImpl.mock.calls[0]!;
      expect(url).toBe('https://erp.test.example/hooks');
      const headers = init.headers as Record<string, string>;
      expect(headers['x-fleetsync-event']).toBe('incident.created');
      expect(verifySignature(headers['x-fleetsync-signature'], Buffer.from(init.body as string), 'whsec_test')).toBe(true);
      expect(t.queueErrors).not.toHaveBeenCalled();
    });

    it('refuse une date dans le futur', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/me/incidents',
        headers: await t.driverHeaders(),
        payload: { occurredAt: new Date(Date.now() + 86_400_000).toISOString(), description: 'Rayure sur la portière.' },
      });
      expect(res.statusCode).toBe(422);
    });

    it('ne remplace jamais le tri d’un gestionnaire', async () => {
      const created = await t.app.inject({
        method: 'POST',
        url: '/api/me/incidents',
        headers: await t.driverHeaders(),
        payload: { occurredAt: new Date().toISOString(), description: 'Bruit métallique au freinage depuis ce matin.' },
      });
      const id = created.json().id;
      const patched = await t.app.inject({
        method: 'PATCH',
        url: `/api/incidents/${id}`,
        headers: await t.managerHeaders(),
        payload: { severity: 'elevee', status: 'in_progress' },
      });
      expect(patched.json()).toMatchObject({ severity: 'elevee', status: 'in_progress', triageSource: 'gestionnaire' });
    });
  });
});
