import { appDatabase } from './database.js';

export async function memberships(db = appDatabase()) {
  const { rows } = await db.query("SELECT data,version FROM app_records WHERE kind='users' AND NOT deleted ORDER BY id");
  return rows.map(row => ({ ...row.data, _version: row.version }));
}

export async function membership(email, db = appDatabase()) {
  const normalized = String(email || '').trim().toLowerCase();
  const { rows } = await db.query("SELECT data,version FROM app_records WHERE kind='users' AND id=$1 AND NOT deleted", [normalized]);
  return rows[0] ? { ...rows[0].data, _version: rows[0].version } : null;
}

export function configured() {
  return Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET &&
    process.env.AUTH_SECRET && process.env.DATABASE_URL);
}
