import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../helpers.js';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

describe('authentification OAuth2 / OpenID Connect', () => {
  it('refuse une requête sans jeton (401, Problem Details)', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/vehicles' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.headers['www-authenticate']).toBe('Bearer');
    expect(res.json()).toMatchObject({ status: 401, title: 'Authentification requise' });
  });

  it.each([
    ['un autre émetteur', { issuer: 'http://pirate.example/realms/fleetsync' }],
    ['une autre audience', { audience: 'autre-api' }],
    ['un jeton expiré', { expiresIn: Math.floor(Date.now() / 1000) - 60 }],
  ])('refuse %s', async (_label, overrides) => {
    const token = await t.token(['fleet_manager'], overrides);
    const res = await t.app.inject({ method: 'GET', url: '/api/vehicles', headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(401);
  });

  it('refuse un jeton altéré', async () => {
    const token = await t.token(['driver']);
    const [header, , signature] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: 'x', realm_access: { roles: ['fleet_manager'] } })).toString(
      'base64url',
    );
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/vehicles',
      headers: { authorization: `Bearer ${header}.${forgedPayload}.${signature}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('refuse un rôle insuffisant (403)', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/vehicles', headers: await t.driverHeaders() });
    expect(res.statusCode).toBe(403);
  });

  it('accepte un gestionnaire de flotte', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/vehicles', headers: await t.managerHeaders() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it('renvoie le profil et les rôles issus du jeton', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/me', headers: await t.managerHeaders() });
    expect(res.json()).toMatchObject({ subject: 'sujet-gestionnaire', roles: ['fleet_manager'], driver: null });
  });
});
