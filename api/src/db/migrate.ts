import { readdir, readFile } from 'node:fs/promises';
import type pg from 'pg';

export const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url);

// Verrou consultatif : l'API et le worker peuvent démarrer en même temps sans appliquer deux fois une migration.
const LOCK_ID = 727_001;

/**
 * Applique, dans l'ordre, les fichiers SQL de `migrations/` qui ne l'ont pas encore été.
 * Chaque fichier tourne dans sa propre transaction et est inscrit dans `schema_migrations`.
 */
export async function runMigrations(pool: pg.Pool, dir: URL = MIGRATIONS_DIR): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version     text PRIMARY KEY,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Set(
      (await client.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).toSorted();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(new URL(file, dir), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Échec de la migration ${file} : ${(err as Error).message}`, { cause: err });
      }
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    client.release();
  }
}
