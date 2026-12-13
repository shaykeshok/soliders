import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeData} from '../lib/data-schema.js';
import {initializeLoans} from '../lib/loan-store.js';
import {updateSoldierContacts} from '../lib/soldier-contacts.js';
async function setup(){const db=new PGlite();await initializeLoans(db);await initializeData(db);const records=[{id:'one',unit:'givati-niud',number:'1000001',name:'חייל בדיקה',phone:'0500000000',vehicleNumber:'1234567',courses:['קורס']},{id:'two',unit:'givati-niud',number:'1000002',name:'חייל נוסף',identity:'000000018'},{id:'outside',unit:'a',number:'1000003',name:'חייל מחוץ למסגרת'}];for(const r of records)await db.query("INSERT INTO app_records(kind,id,unit_id,data) VALUES('people',$1,$2,$3::jsonb)",[r.id,r.unit,JSON.stringify(r)]);return db;}
test('only matching existing soldiers update, missing details stay intact, unrelated fields and personal numbers survive, and retries are safe',async()=>{
 const db=await setup();try{
  const payload={unit:'givati-niud',rows:[{number:'1000001',name:'חייל בדיקה',identity:'000000026',phone:'050-000-0001'},{number:'1000002',name:'חייל נוסף'},{number:'1000003',name:'חייל מחוץ למסגרת',identity:'000000018'},{number:'1000004',name:'חייל לא קיים',identity:'000000018'}]};
  const result=await updateSoldierContacts(db,payload);assert.equal(result.matched,2);assert.equal(result.updated,1);assert.equal(result.ignored,2);assert.equal(result.missingDetails,1);assert.equal(result.verified,1);
  const data=(await db.query("SELECT data FROM app_records WHERE id='one'")).rows[0].data;assert.equal(data.number,'1000001');assert.equal(data.identity,'000000026');assert.equal(data.phone,'0500000001');assert.equal(data.vehicleNumber,'1234567');assert.deepEqual(data.courses,['קורס']);
  assert.equal((await db.query("SELECT data FROM app_records WHERE id='two'")).rows[0].data.identity,'000000018');assert.equal((await db.query("SELECT * FROM app_records WHERE kind='people'")).rows.length,3);
  assert.equal((await updateSoldierContacts(db,payload)).replayed,true);
  const audit=(await db.query('SELECT before_data FROM app_contact_update_runs')).rows[0].before_data;assert.equal(audit[0].data.phone,'0500000000');
 }finally{await db.close();}
});
test('mismatched names roll back all changes and invalid IDs are rejected',async()=>{
 const db=await setup();try{
  const payload={unit:'givati-niud',rows:[{number:'1000001',name:'חייל בדיקה',phone:'0500000001'},{number:'1000002',name:'שם לא מתאים',identity:'000000026'}]};await assert.rejects(updateSoldierContacts(db,payload),e=>e.code==='CONTACTS_NAME_MISMATCH_ROW_2');assert.equal((await db.query("SELECT data FROM app_records WHERE id='one'")).rows[0].data.phone,'0500000000');
  await assert.rejects(updateSoldierContacts(db,{unit:'givati-niud',rows:[{number:'1000001',name:'חייל בדיקה',identity:'000000001'}]}),e=>e.code==='CONTACTS_INVALID_IDENTITY');
 }finally{await db.close();}
});
