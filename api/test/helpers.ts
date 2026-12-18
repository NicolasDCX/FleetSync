import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type pg from 'pg';
import { inject, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createTokenVerifier, type Role } from '../src/auth/oidc.js';
import { createPool } from '../src/db/pool.js';
import { createJobHandlers } from '../src/jobs/handlers.js';
import { MemoryCache } from '../src/lib/cache.js';
import { InlineQueue } from '../src/lib/queue.js';
import { RuleBasedTriager, type IncidentTriager } from '../src/modules/incidents/triage.js';
import type { FetchLike } from '../src/modules/webhooks/delivery.js';

export const ISSUER = 'http://keycloak.test/realms/fleetsync';
export const AUDIENCE = 'fleetsync-api';
export const WEBHOOK_SECRET = 'secret-de-test-du-fournisseur-carburant';
export const DRIVER_SUBJECT = 'sujet-conducteur-test';

const TABLES = [
  'webhook_deliveries',
  'webhook_subscriptions',
  'inbound_events',
  'alerts',
  'anomalies',
  'incidents',
  'fuel_transactions',
  'mileage_readings',
  'vehicles',
  'drivers',
  'clients',
];

/**
 * Application complète branchée sur la vraie base de test, avec :
 * - un fournisseur OIDC simulé (paire de clés RSA locale) pour signer des jetons ;
 * - une file en mémoire : les tâches s'exécutent avant la fin de la requête, les tests restent déterministes ;
 * - un faux `fetch` pour observer les webhooks sortants.
 */
export async function createTestContext(opts: { triager?: IncidentTriager; fetchImpl?: FetchLike } = {}) {
  const pool = createPool(inject('databaseUrl'));
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'test-key' }] });

  const cache = new MemoryCache();
  const queueErrors = vi.fn();
  const queue = new InlineQueue({ error: queueErrors });
  const fetchImpl = vi.fn<FetchLike>(opts.fetchImpl ?? (async () => ({ ok: true, status: 200 })));
  queue.bind(createJobHandlers({ pool, queue, cache, triager: opts.triager ?? new RuleBasedTriager(), fetchImpl }));

  const app = await buildApp({
    pool,
    queue,
    cache,
    fuelWebhookSecret: WEBHOOK_SECRET,
    corsOrigin: 'http://localhost:5173',
    verifyToken: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys }),
  });

  async function token(
    roles: Role[],
    { subject = 'sujet-gestionnaire', issuer = ISSUER, audience = AUDIENCE, expiresIn = '5m' as string | number } = {},
  ) {
    return new SignJWT({ realm_access: { roles }, name: 'Utilisateur de test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject(subject)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(privateKey);
  }

  const auth = async (roles: Role[], subject?: string) => ({ authorization: `Bearer ${await token(roles, { subject })}` });

  return {
    app,
    pool,
    queueErrors,
    fetchImpl,
    token,
    auth,
    managerHeaders: () => auth(['fleet_manager']),
    driverHeaders: () => auth(['driver'], DRIVER_SUBJECT),
    integrationHeaders: () => auth(['integration'], 'service-account-fleetsync-data'),
    async reset() {
      await pool.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
      await cache.delete('dashboard');
      queueErrors.mockClear();
      fetchImpl.mockClear();
    },
    async close() {
      await app.close();
      await pool.end();
    },
  };
}

export type TestContext = Awaited<ReturnType<typeof createTestContext>>;

/** Un client, un conducteur relié au compte de test, et son véhicule (diesel, réservoir de 60 L). */
export async function seedBasics(pool: pg.Pool) {
  const client = await pool.query<{ id: string }>(`INSERT INTO clients (name) VALUES ('Transports Test') RETURNING id`);
  const clientId = client.rows[0]!.id;
  const driver = await pool.query<{ id: string }>(
    `INSERT INTO drivers (client_id, full_name, email, oidc_subject)
     VALUES ($1, 'Camille Test', 'camille@test.example', $2) RETURNING id`,
    [clientId, DRIVER_SUBJECT],
  );
  const driverId = driver.rows[0]!.id;
  const vehicle = await pool.query<{ id: string }>(
    `INSERT INTO vehicles (client_id, plate, make, model, fuel_type, tank_capacity_l, odometer_km,
                           next_service_at, next_inspection_at, assigned_driver_id)
     VALUES ($1, 'GH-482-KL', 'Renault', 'Kangoo', 'diesel', 60, 48000, current_date + 10, current_date + 200, $2)
     RETURNING id`,
    [clientId, driverId],
  );
  return { clientId, driverId, vehicleId: vehicle.rows[0]!.id };
}

export async function subscribe(pool: pg.Pool, eventTypes: string[], url = 'https://erp.test.example/hooks') {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO webhook_subscriptions (url, secret, event_types) VALUES ($1, 'whsec_test', $2) RETURNING id`,
    [url, eventTypes],
  );
  return rows[0]!.id;
}
