import { loanDatabase, initializeLoans } from '../lib/loan-store.js';

if (!process.env.DATABASE_URL) {
  console.log('Loan database is not connected in this environment. Schema setup skipped.');
} else {
  try {
    const db = loanDatabase();
    await initializeLoans(db);
    await db.query('SELECT id, unit_id, name, active FROM loan_team_members LIMIT 0');
    await db.query('SELECT id, unit_id, version, data, photo, photo_type FROM equipment_loans LIMIT 0');
    console.log('LOANS_DATABASE_READY: connection and loan tables verified.');
  } catch (error) {
    console.error('Loan database initialization failed.', error.code || error.name || 'DatabaseError');
    process.exitCode = 1;
  }
}
