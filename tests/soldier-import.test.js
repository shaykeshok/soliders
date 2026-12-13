import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeLoans} from '../lib/loan-store.js';
import {initializeData} from '../lib/data-schema.js';
import {importSoldiers} from '../lib/soldier-import.js';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import vm from 'node:vm';
const input=(overrides={})=>({unit:'givati-niud',rows:[{number:'1000001',firstName:'חייל',lastName:'בדיקה',mortarRole:'טען',mobilityRole:'נווט?',weaponSide:'ימין',pakal:'רובאי 08'},{number:'1000002',firstName:'עוד',lastName:'בדיקה',mortarRole:'נהג',mobilityRole:'',weaponSide:'',pakal:''}],...overrides});
async function setup(){const db=new PGlite();await initializeLoans(db);await initializeData(db);return db;}
test('import merges by personal number, preserves blanks and other details, synchronizes signers and is idempotent',async()=>{
 const db=await setup();try{
  const old={id:'existing',unit:'givati-niud',name:'שם קודם',number:'1000001',phone:'0501234567',vehicleNumber:'1234567',lifeStatus:'פעיל',courses:['קורס']};
  await db.query("INSERT INTO app_records(kind,id,unit_id,data) VALUES('people',$1,$2,$3::jsonb)",[old.id,old.unit,JSON.stringify(old)]);
  const report=await importSoldiers(db,input());assert.deepEqual(report,{total:2,created:1,updated:1,unchanged:0,verified:2});
  const people=(await db.query("SELECT data FROM app_records WHERE kind='people' ORDER BY data->>'number'")).rows.map(r=>r.data);
  assert.equal(people[0].id,'existing');assert.equal(people[0].name,'חייל בדיקה');assert.equal(people[0].phone,old.phone);assert.equal(people[0].vehicleNumber,old.vehicleNumber);assert.equal(people[0].lifeStatus,'פעיל');assert.deepEqual(people[0].courses,['קורס']);assert.equal(people[0].mobilityRole,'נווט?');assert.equal(people[1].weaponSide,undefined);assert.equal(people[1].lifeStatus,undefined);
  assert.equal((await db.query('SELECT * FROM loan_team_members WHERE active')).rows.length,2);
  assert.equal((await importSoldiers(db,input())).replayed,true);assert.equal((await db.query("SELECT * FROM app_records WHERE kind='people'")).rows.length,2);
  const snapshot=(await db.query('SELECT before_data FROM app_import_runs')).rows[0].before_data;assert.equal(snapshot[0].data.phone,old.phone);
  const changed=input();changed.rows[0].weaponSide='';changed.rows[0].mortarRole='מפקד עמדה';await importSoldiers(db,changed);
  assert.equal((await db.query("SELECT data FROM app_records WHERE id='existing'")).rows[0].data.weaponSide,'ימין');
 }finally{await db.close();}
});
test('conflicting units, deleted records and duplicate identifiers roll back the entire import',async()=>{
 const db=await setup();try{
  await db.query("INSERT INTO app_records(kind,id,unit_id,data) VALUES('people','foreign','a',$1::jsonb)",[JSON.stringify({id:'foreign',unit:'a',number:'1000002',name:'מחוץ לצוות'})]);
  await assert.rejects(importSoldiers(db,input()),e=>e.code==='IMPORT_UNIT_CONFLICT');assert.equal((await db.query('SELECT * FROM loan_team_members')).rows.length,0);assert.equal((await db.query("SELECT * FROM app_records WHERE kind='people'")).rows.length,1);
  const duplicate=input();duplicate.rows.push({...duplicate.rows[0]});await assert.rejects(importSoldiers(db,duplicate),e=>e.code==='IMPORT_DUPLICATE_NUMBER');
  await db.query("UPDATE app_records SET unit_id='givati-niud',deleted=true WHERE id='foreign'");await assert.rejects(importSoldiers(db,input()),e=>e.code==='IMPORT_DELETED_PERSON');
 }finally{await db.close();}
});
test('existing numberless roster card is reused by exact full name and imported roles appear in the soldier card',async()=>{
 const db=await setup();const dom=new JSDOM(readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://soliders.vercel.app/',runScripts:'outside-only'});const w=dom.window;w.structuredClone=structuredClone;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 try{
  await db.query("INSERT INTO app_records(kind,id,unit_id,data) VALUES('people','roster','givati-niud',$1::jsonb)",[JSON.stringify({id:'roster',unit:'givati-niud',name:'חייל בדיקה'})]);await importSoldiers(db,input());
  const person=(await db.query("SELECT data FROM app_records WHERE id='roster'")).rows[0].data;assert.equal(person.number,'1000001');
  const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'');vm.runInContext(source+'\ncurrentUser={role:"admin"};',dom.getInternalVMContext());w.__person=person;w.eval('personForm(__person)');const form=w.document.querySelector('form');assert.equal(form.elements.mortarRole.value,'טען');assert.equal(form.elements.mobilityRole.value,'נווט?');assert.equal(form.elements.pakal.value,'רובאי 08');
 }finally{dom.window.close();await db.close();}
});
