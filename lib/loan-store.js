import { neon } from '@neondatabase/serverless';
import { LoanError, loanUnits, canReadUnit, inUnit } from './loans.js';

let database;
export function loanDatabase() {
  if (!process.env.DATABASE_URL) throw new LoanError('DB_NOT_CONFIGURED', 503);
  if (!database) {
    const sql = neon(process.env.DATABASE_URL);
    database = { query: (query, values = []) => sql.query(query, values, { fullResults: true }) };
  }
  return database;
}

export async function initializeLoans(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS loan_team_members (
    id text PRIMARY KEY, unit_id text NOT NULL, name text NOT NULL, active boolean NOT NULL DEFAULT true
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS equipment_loans (
    id uuid PRIMARY KEY, unit_id text NOT NULL, version integer NOT NULL,
    data jsonb NOT NULL, photo bytea, photo_type text
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS equipment_loans_unit_idx ON equipment_loans(unit_id)');
}

export async function readLoan(db, id) {
  const { rows } = await db.query('SELECT data, photo IS NOT NULL AS has_photo FROM equipment_loans WHERE id = $1', [id]);
  return rows[0] ? { ...rows[0].data, hasPhoto: rows[0].has_photo } : null;
}

export async function listLoans(db, user) {
  const allowed = loanUnits.filter(unit => user.role === 'member' ?
    inUnit(unit.id, user.unit) : canReadUnit(user, unit.id)).map(unit => unit.id);
  const { rows } = await db.query(`SELECT data, photo IS NOT NULL AS has_photo FROM equipment_loans
    WHERE unit_id = ANY($1::text[]) ORDER BY (data->>'updatedAt') DESC`, [allowed]);
  return rows.map(row => ({ ...row.data, hasPhoto: row.has_photo }));
}

export async function teamMember(db, id) {
  const { rows } = await db.query('SELECT id, unit_id AS unit, name FROM loan_team_members WHERE id=$1 AND active', [id]);
  return rows[0] || null;
}

export async function insertLoan(db, loan, photo) {
  const { rows } = await db.query(`INSERT INTO equipment_loans (id, unit_id, version, data, photo, photo_type)
    SELECT $1,$2,$3,$4::jsonb,$5,$6 WHERE EXISTS
    (SELECT 1 FROM loan_team_members WHERE id=$7 AND unit_id=$8 AND active)
    ON CONFLICT (id) DO NOTHING RETURNING id`,
    [loan.id, loan.unit, loan.version, JSON.stringify(loan), photo?.bytes || null, photo?.type || null, loan.holder.id, loan.holder.unit]);
  return Boolean(rows.length);
}

export async function updateLoan(db, loan, expectedVersion) {
  const { rows } = await db.query(`UPDATE equipment_loans SET data=$1::jsonb, version=$2
    WHERE id=$3 AND version=$4 AND ($5::boolean OR EXISTS
    (SELECT 1 FROM loan_team_members WHERE id=$6 AND unit_id=$7 AND active)) RETURNING id`,
    [JSON.stringify(loan), loan.version, loan.id, expectedVersion, loan.history.at(-1).action !== 'transfer', loan.holder.id, loan.holder.unit]);
  return Boolean(rows.length);
}
