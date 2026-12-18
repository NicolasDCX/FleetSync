import pg from 'pg';

// Conversions des types PostgreSQL vers JavaScript :
// - numeric (1700) en nombre : litres et montants restent loin des limites de précision d'un double ;
// - bigint (20) en nombre : les identifiants séquentiels ne dépasseront pas 2^53 ;
// - date (1082) gardée en texte "AAAA-MM-JJ" pour éviter tout décalage de fuseau horaire.
pg.types.setTypeParser(1700, (v) => Number.parseFloat(v));
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));
pg.types.setTypeParser(1082, (v) => v);

export type Db = pg.Pool | pg.PoolClient;

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
}

/** Exécute `fn` dans une transaction : COMMIT si tout passe, ROLLBACK sinon. */
export async function withTransaction<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
