import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signPayload } from '../../src/lib/hmac.js';
import { createTestContext, seedBasics, subscribe, WEBHOOK_SECRET, type TestContext } from '../helpers.js';

let t: TestContext;

beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(async () => {
  await t.reset();
  await seedBasics(t.pool);
});
afterAll(() => t.close());

function fuelEvent(overrides: Record<string, unknown> = {}, eventId = 'evt_001') {
  return {
    id: eventId,
    type: 'transaction.created',
    data: {
      transaction_id: 'CBC-500001',
      plate: 'gh 482 kl',
      card_last4: '4821',
      occurred_at: '2026-11-14T08:30:00+01:00',
      liters: 45.2,
      amount_eur: 77.74,
      product: 'diesel',
      station: 'Esso Yvetot',
      ...overrides,
    },
  };
}

async function send(event: object, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify(event);
  return t.app.inject({
    method: 'POST',
    url: '/webhooks/fuel-cards',
    headers: { 'content-type': 'application/json', 'x-carbucard-signature': signPayload(secret, body) },
    payload: body,
  });
}

describe('webhooks entrants (cartes carburant)', () => {
  it('refuse une signature invalide sans rien enregistrer', async () => {
    const res = await send(fuelEvent(), 'mauvais-secret-de-test');
    expect(res.statusCode).toBe(401);
    const { rows } = await t.pool.query('SELECT count(*)::int AS n FROM inbound_events');
    expect(rows[0].n).toBe(0);
  });

  it('enregistre la transaction et la rattache au véhicule', async () => {
    const res = await send(fuelEvent());
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ received: true, duplicate: false });

    const { rows } = await t.pool.query(
      `SELECT t.plate, t.liters, t.source, v.plate AS vehicle_plate
       FROM fuel_transactions t LEFT JOIN vehicles v ON v.id = t.vehicle_id`,
    );
    expect(rows).toEqual([{ plate: 'GH-482-KL', liters: 45.2, source: 'webhook', vehicle_plate: 'GH-482-KL' }]);
    const event = await t.pool.query('SELECT status FROM inbound_events');
    expect(event.rows[0].status).toBe('processed');
  });

  it('absorbe les renvois du même événement (idempotence)', async () => {
    await send(fuelEvent());
    const again = await send(fuelEvent());
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ received: true, duplicate: true });
    const { rows } = await t.pool.query('SELECT count(*)::int AS n FROM fuel_transactions');
    expect(rows[0].n).toBe(1);
  });

  it('marque en échec un événement aux données invalides, sans le rejouer', async () => {
    const res = await send(fuelEvent({ liters: -3 }));
    expect(res.statusCode).toBe(202);
    const { rows } = await t.pool.query('SELECT status, error FROM inbound_events');
    expect(rows[0].status).toBe('failed');
    expect(rows[0].error).toContain('liters');
  });

  it('garde la transaction d’une plaque inconnue, sans véhicule', async () => {
    await send(fuelEvent({ plate: 'ZZ-999-ZZ', transaction_id: 'CBC-500002' }, 'evt_002'));
    const { rows } = await t.pool.query('SELECT vehicle_id FROM fuel_transactions');
    expect(rows[0].vehicle_id).toBeNull();
  });
});

describe('webhooks sortants', () => {
  it('prévient les abonnés et journalise la livraison', async () => {
    await subscribe(t.pool, ['fuel_transaction.created']);
    await send(fuelEvent());

    expect(t.fetchImpl).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(t.fetchImpl.mock.calls[0]![1].body as string);
    expect(payload).toMatchObject({ type: 'fuel_transaction.created', data: { plate: 'GH-482-KL', knownVehicle: true } });

    const deliveries = await t.app.inject({ url: '/api/webhook-deliveries', headers: await t.managerHeaders() });
    expect(deliveries.json()[0]).toMatchObject({ status: 'delivered', attempts: 1, lastStatusCode: 200 });
  });

  it('enregistre l’échec quand le destinataire répond en erreur', async () => {
    t.fetchImpl.mockResolvedValueOnce({ ok: false, status: 503 });
    await subscribe(t.pool, ['fuel_transaction.created']);
    await send(fuelEvent());

    const { rows } = await t.pool.query('SELECT status, last_status_code, last_error FROM webhook_deliveries');
    expect(rows[0]).toEqual({ status: 'failed', last_status_code: 503, last_error: 'Réponse HTTP 503' });
  });

  it('ne livre pas aux abonnés d’autres événements', async () => {
    await subscribe(t.pool, ['incident.created']);
    await send(fuelEvent());
    expect(t.fetchImpl).not.toHaveBeenCalled();
  });

  it('crée un abonnement et ne montre son secret qu’une fois', async () => {
    const headers = await t.managerHeaders();
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/webhook-subscriptions',
      headers,
      payload: { url: 'https://compta.test.example/fleetsync', eventTypes: ['anomalies.detected'] },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().secret).toMatch(/^whsec_/);

    const list = await t.app.inject({ url: '/api/webhook-subscriptions', headers });
    expect(list.json().items[0]).not.toHaveProperty('secret');
  });
});
