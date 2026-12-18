import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedDemoData } from '../../src/db/seed.js';
import { createTestContext, subscribe, type TestContext } from '../helpers.js';

let t: TestContext;

beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(async () => {
  await t.reset();
  await seedDemoData(t.pool);
});
afterAll(() => t.close());

describe('rappels d’échéances (tâche planifiée)', () => {
  it('crée les alertes à 30 jours une seule fois, même relancée', async () => {
    await subscribe(t.pool, ['vehicle.maintenance_due']);
    const headers = await t.managerHeaders();

    await t.app.inject({ method: 'POST', url: '/api/jobs/daily-reminders', headers });
    await t.app.inject({ method: 'POST', url: '/api/jobs/daily-reminders', headers });

    const alerts = (await t.app.inject({ url: '/api/alerts', headers })).json();
    // Données de démo : entretiens à J-3, J+8, J+12, J+30 et contrôles à J+9, J+21, J+25 (le véhicule réformé est exclu).
    expect(alerts).toHaveLength(7);
    expect(alerts[0]).toMatchObject({ plate: 'EK-730-RZ', kind: 'entretien', daysLeft: -3 });
    expect(t.fetchImpl).toHaveBeenCalledTimes(7);
  });
});

describe('tableau de bord', () => {
  it('calcule les indicateurs en SQL', async () => {
    const res = await t.app.inject({ url: '/api/dashboard', headers: await t.managerHeaders() });
    const { kpis, upcoming, fuelByMonth } = res.json();

    expect(kpis).toMatchObject({
      activeVehicles: 7,
      inMaintenance: 1,
      dueWithin30Days: 6,
      openIncidents: 1,
      openAnomalies: 0,
    });
    expect(kpis.fuelCostThisMonth).toBeCloseTo((42 + 45) * 1.72, 1);
    expect(upcoming[0]).toMatchObject({ plate: 'EK-730-RZ', kind: 'entretien', daysLeft: -3 });
    expect(fuelByMonth).toHaveLength(6);
    expect(fuelByMonth.at(-2).liters).toBeGreaterThan(900);
  });

  it('sert la valeur en cache tant qu’elle n’est pas invalidée', async () => {
    const headers = await t.managerHeaders();
    const first = (await t.app.inject({ url: '/api/dashboard', headers })).json();
    await t.pool.query(`UPDATE vehicles SET status = 'maintenance'`);
    const cachedValue = (await t.app.inject({ url: '/api/dashboard', headers })).json();
    expect(cachedValue.generatedAt).toBe(first.generatedAt);
  });
});
