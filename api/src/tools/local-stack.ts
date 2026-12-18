/**
 * Démonstration locale SANS Docker : `npm run local`
 *  - PostgreSQL embarqué (données conservées dans api/.local/postgres) ;
 *  - migrations, puis données de démonstration si la base est vide ;
 *  - fournisseur OpenID Connect de développement sur http://localhost:8080 (comptes de démo) ;
 *  - API sur http://localhost:3000, tâches exécutées dans le même processus (pas de Redis).
 * Puis, dans web/ : `npm run dev` → http://localhost:5173
 */
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { createPool } from '../db/pool.js';
import { runMigrations } from '../db/migrate.js';
import { isEmpty, seedDemoData } from '../db/seed.js';
import { startDevOidcProvider } from './dev-oidc.js';

const PG_PORT = 54329;
const dataDir = fileURLToPath(new URL('../../.local/postgres', import.meta.url));

const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'fleetsync',
  password: 'fleetsync',
  port: PG_PORT,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
});

const firstRun = !existsSync(path.join(dataDir, 'PG_VERSION'));
if (firstRun) {
  await mkdir(path.dirname(dataDir), { recursive: true });
  await postgres.initialise();
}
await postgres.start();
await postgres.createDatabase('fleetsync').catch((err: { code?: string }) => {
  if (err.code !== '42P04') throw err; // 42P04 : la base existe déjà
});
const databaseUrl = `postgres://fleetsync:fleetsync@localhost:${PG_PORT}/fleetsync`;

const pool = createPool(databaseUrl);
try {
  const applied = await runMigrations(pool);
  if (applied.length) console.log(`Migrations appliquées : ${applied.join(', ')}`);
  if (await isEmpty(pool)) {
    await seedDemoData(pool);
    console.log('Données de démonstration chargées.');
  }
} finally {
  await pool.end();
}

const oidc = await startDevOidcProvider({ port: 8080 });
console.log(`Fournisseur OIDC de développement : ${oidc.issuer}`);

process.env.DATABASE_URL = databaseUrl;
process.env.OIDC_ISSUER = oidc.issuer;
process.env.OIDC_JWKS_URL = oidc.jwksUrl;
process.env.FUEL_PROVIDER_WEBHOOK_SECRET ??= 'change-me-carbucard-dev-secret';
// Démonstration : l'API n'écoute que sur cette machine, pas sur le réseau local.
process.env.HOST ??= '127.0.0.1';
delete process.env.REDIS_URL;

// À l'arrêt (Ctrl+C), PostgreSQL est stoppé proprement.
process.once('SIGINT', () => {
  oidc.close();
  void postgres.stop().finally(() => process.exit(0));
});

await import('../server.js');
