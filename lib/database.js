import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

let pool;
export function appDatabase() {
  if (!process.env.DATABASE_URL) throw new Error('DB_NOT_CONFIGURED');
  if (!pool) {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5,
      idleTimeoutMillis: 5000, connectionTimeoutMillis: 10000, allowExitOnIdle: true });
    attachDatabasePool(pool);
  }
  return pool;
}

export async function transaction(db, callback) {
  if (db.transaction) return db.transaction(callback);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
