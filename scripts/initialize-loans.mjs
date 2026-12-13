import pg from 'pg';
import { updateSoldierContacts } from '../lib/soldier-contacts.js';
import { importSoldiers } from '../lib/soldier-import.js';
import { loanDatabase, initializeLoans } from '../lib/loan-store.js';
import { initializeData } from '../lib/data-schema.js';

if (!process.env.DATABASE_URL) {
  console.log('Loan database is not connected in this environment. Schema setup skipped.');
} else {
  try {
    const db = loanDatabase();
    await initializeLoans(db);
    await initializeData(db);
    await db.query('SELECT id, unit_id, name, active FROM loan_team_members LIMIT 0');
    await db.query('SELECT id, unit_id, version, data, photo, photo_type FROM equipment_loans LIMIT 0');
    await db.query('SELECT kind,id,version FROM app_records LIMIT 0');
    const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
    try {
      await pool.query('SELECT revision FROM app_clock WHERE id=1');
      if(process.env.VERCEL_ENV==='production'&&process.env.SOLDIER_CONTACT_UPDATE_JSON){
        const result=await updateSoldierContacts(pool,JSON.parse(process.env.SOLDIER_CONTACT_UPDATE_JSON));
        console.log('SOLDIER_CONTACTS_VERIFIED: '+JSON.stringify(result));
      }
      if(process.env.VERCEL_ENV==='production'&&process.env.SOLDIER_IMPORT_JSON){
        const result=await importSoldiers(pool,JSON.parse(process.env.SOLDIER_IMPORT_JSON));
        console.log('SOLDIER_IMPORT_VERIFIED: '+JSON.stringify(result));
      }
    }finally{await pool.end();}
    console.log('APPLICATION_DATABASE_READY: shared application and loan tables verified.');
  } catch (error) {
    console.error('Loan database initialization failed.', error.code || error.name || 'DatabaseError');
    process.exitCode = 1;
  }
}
