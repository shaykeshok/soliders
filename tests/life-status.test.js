import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeLoans} from '../lib/loan-store.js';
import {initializeData} from '../lib/data-schema.js';
import {readData,mutateData} from '../lib/data-store.js';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import vm from 'node:vm';
const admin={role:'admin',email:'admin@example.com'};const commander={role:'command',unit:'a',email:'commander@example.com'};
const mutate=(db,user,changes)=>mutateData(db,user,{operationId:randomUUID(),changes});
test('statuses seed once, admins manage the list, and cards preserve unset or retired status without accepting arbitrary values',async()=>{
 const db=new PGlite();try{
  await initializeLoans(db);await initializeData(db);
  let data=await readData(db,admin);assert.deepEqual(data.catalogs.filter(c=>c.category==='lifeStatuses').map(c=>c.name).sort(),['פעיל','גר בחו"ל','במשרד הביטחון'].sort());
  await mutate(db,admin,[{kind:'people',data:{id:'one',unit:'a',name:'חייל'}}]);data=await readData(db,commander);assert.equal(data.people[0].lifeStatus,undefined);
  const person=data.people[0];await assert.rejects(mutate(db,commander,[{kind:'people',data:{...person,lifeStatus:'ערך שלא הוגדר'},version:1}]),/מתוך הרשימה/);
  await mutate(db,commander,[{kind:'people',data:{...person,lifeStatus:'פעיל'},version:1}]);
  await assert.rejects(mutate(db,commander,[{kind:'catalogs',data:{id:'forbidden',name:'סטטוס אחר',category:'lifeStatuses'}}]),e=>e.status===403);
  await mutate(db,admin,[{kind:'catalogs',data:{id:'custom',name:'סטטוס נוסף',category:'lifeStatuses'}}]);
  const active=(await readData(db,admin)).catalogs.find(c=>c.name==='פעיל');await mutate(db,admin,[{kind:'catalogs',data:active,version:active._version,deleted:true}]);
  await initializeData(db);assert.ok(!(await readData(db,admin)).catalogs.some(c=>c.name==='פעיל'));
  const current=(await readData(db,commander)).people[0];await mutate(db,commander,[{kind:'people',data:{...current,phone:'0501234567'},version:current._version}]);
  await assert.rejects(mutate(db,admin,[{kind:'people',data:{id:'two',name:'חדש',unit:'a',lifeStatus:'פעיל'}}]),/מתוך הרשימה/);
  const updated=(await readData(db,commander)).people[0];await mutate(db,commander,[{kind:'people',data:{...updated,lifeStatus:'סטטוס נוסף'},version:updated._version}]);assert.equal((await readData(db,commander)).people[0].lifeStatus,'סטטוס נוסף');
 }finally{await db.close();}
});
test('soldier card uses a single-choice status, retains missing and retired values, and admin catalog screen exposes the new list',()=>{
 const dom=new JSDOM(readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://soliders.vercel.app/',runScripts:'outside-only'});const w=dom.window;w.structuredClone=structuredClone;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 try{vm.runInContext(readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'')+`\ncurrentUser={role:'admin'};state.catalogs=[{id:'active',name:'פעיל',category:'lifeStatuses'},{id:'abroad',name:'גר בחו"ל',category:'lifeStatuses'}];state.people=[{id:'one',name:'חייל',unit:'a',lifeStatus:'גר בחו"ל'}];personForm(state.people[0]);`,dom.getInternalVMContext());
  const select=w.document.querySelector('[name="lifeStatus"]');assert.equal(select.multiple,false);assert.equal(select.value,'גר בחו"ל');assert.equal(select.options.length,3);
  assert.ok(!w.eval('rosterRows()').includes('גר בחו&quot;ל'));w.eval("filters.status=''");assert.match(w.eval('rosterRows()'),/גר בחו&quot;ל/);assert.match(w.eval('catalogs()'),/סטטוס מילואים/);
  w.eval("personForm({id:'old',name:'חייל',unit:'a',lifeStatus:'סטטוס קודם'})");assert.equal(w.document.querySelector('[name="lifeStatus"]').value,'סטטוס קודם');assert.match(w.document.querySelector('[name="lifeStatus"]').textContent,/הוסר מהרשימה/);
  w.eval("personForm({unit:'a'})");assert.equal(w.document.querySelector('[name="lifeStatus"]').value,'');
 }finally{dom.window.close();}
});
