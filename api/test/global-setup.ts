import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../src/db/migrate.js';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/**
 * Base de test : celle de TEST_DATABASE_URL (service PostgreSQL de la CI),
 * sinon un PostgreSQL embarqué lancé pour la durée des tests (aucun Docker nécessaire).
 */
export default async function setup(project: TestProject) {
  let url = process.env.TEST_DATABASE_URL;
  let teardown: (() => Promise<void>) | undefined;

  if (!url) {
    // Import à la demande : en CI (TEST_DATABASE_URL), les binaires embarqués ne sont jamais chargés.
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const dir = await mkdtemp(path.join(tmpdir(), 'fleetsync-pg-'));
    const port = 55_000 + Math.floor(Math.random() * 1_000);
    const postgres = new EmbeddedPostgres({
      databaseDir: dir,
      user: 'fleetsync',
      password: 'fleetsync',
      port,
      persistent: false,
      // Sous Windows, initdb choisirait l'encodage du système (WIN1252) : on impose UTF-8 comme en production.
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: () => {},
      onError: () => {},
    });
    await postgres.initialise();
    await postgres.start();
    await postgres.createDatabase('fleetsync_test');
    url = `postgres://fleetsync:fleetsync@localhost:${port}/fleetsync_test`;
    teardown = async () => {
      await postgres.stop();
      await rm(dir, { recursive: true, force: true });
    };
  }

  const pool = new pg.Pool({ connectionString: url });
  try {
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
  project.provide('databaseUrl', url);
  return async () => {
    await teardown?.();
  };
}
