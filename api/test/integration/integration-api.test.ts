import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, seedBasics, subscribe, type TestContext } from '../helpers.js';

let t: TestContext;

beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(async () => {
  await t.reset();
  await seedBasics(t.pool);
});
afterAll(() => t.close());

const transactions = [
  {
    externalId: 'CBC-1',
    plate: 'GH482KL',
    cardLast4: '4821',
    occurredAt: '2026-11-03T08:10:00+01:00',
    liters: 46.2,
    amountEur: 79.46,
    product: 'diesel',
    station: 'Total Rouen Nord',
  },
  {
    externalId: 'CBC-2',
    plate: 'ZZ-999-ZZ',
    cardLast4: '1234',
    occurredAt: '2026-11-19T19:30:00+01:00',
    liters: 52,
    amountEur: 89.44,
    product: 'diesel',
  },
];

describe('API d’intégration (client credentials)', () => {
  it('est réservée au rôle integration', async () => {
    const res = await t.app.inject({ url: '/api/integration/vehicles', headers: await t.managerHeaders() });
    expect(res.statusCode).toBe(403);
  });

  it('importe un export CSV sans doublon, même rejoué', async () => {
    const headers = await t.integrationHeaders();
    const first = await t.app.inject({
      method: 'POST',
      url: '/api/integration/fuel-transactions/bulk',
      headers,
      payload: { items: transactions },
    });
    expect(first.json()).toEqual({ received: 2, inserted: 2, skipped: 0 });

    const second = await t.app.inject({
      method: 'POST',
      url: '/api/integration/fuel-transactions/bulk',
      headers,
      payload: { items: transactions },
    });
    expect(second.json()).toEqual({ received: 2, inserted: 0, skipped: 2 });

    const list = await t.app.inject({
      url: '/api/integration/fuel-transactions?from=2026-11-01T00:00:00Z&to=2026-12-01T00:00:00Z',
      headers,
    });
    expect(list.json().map((x: { plate: string }) => x.plate)).toEqual(['GH-482-KL', 'ZZ-999-ZZ']);
  });

  it('refuse une période inversée', async () => {
    const res = await t.app.inject({
      url: '/api/integration/fuel-transactions?from=2026-12-01T00:00:00Z&to=2026-11-01T00:00:00Z',
      headers: await t.integrationHeaders(),
    });
    expect(res.statusCode).toBe(400);
  });

  it('enregistre les anomalies une seule fois et prévient les abonnés', async () => {
    await subscribe(t.pool, ['anomalies.detected']);
    const headers = await t.integrationHeaders();
    await t.app.inject({ method: 'POST', url: '/api/integration/fuel-transactions/bulk', headers, payload: { items: transactions } });

    const anomalies = {
      items: [
        {
          fingerprint: 'a1b2c3d4e5f6',
          kind: 'plaque_inconnue',
          plate: 'ZZ-999-ZZ',
          externalTransactionId: 'CBC-2',
          details: { liters: 52 },
        },
      ],
    };
    const first = await t.app.inject({ method: 'POST', url: '/api/integration/anomalies/bulk', headers, payload: anomalies });
    expect(first.json()).toEqual({ received: 1, inserted: 1, skipped: 0 });
    const second = await t.app.inject({ method: 'POST', url: '/api/integration/anomalies/bulk', headers, payload: anomalies });
    expect(second.json()).toEqual({ received: 1, inserted: 0, skipped: 1 });

    // Un seul webhook : le second envoi n'a rien créé.
    const delivered = t.fetchImpl.mock.calls.filter(([, init]) => JSON.parse(init.body as string).type === 'anomalies.detected');
    expect(delivered).toHaveLength(1);

    const list = await t.app.inject({ url: '/api/anomalies', headers: await t.managerHeaders() });
    expect(list.json()[0]).toMatchObject({ kind: 'plaque_inconnue', plate: 'ZZ-999-ZZ', transactionExternalId: 'CBC-2' });
  });
});
