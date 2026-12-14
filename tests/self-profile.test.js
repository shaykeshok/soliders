import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeLoans,teamMember} from '../lib/loan-store.js';
import {initializeData} from '../lib/data-schema.js';
import {mutateData,readData} from '../lib/data-store.js';
import {membership} from '../lib/membership.js';
import {createLoan} from '../lib/loans.js';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import vm from 'node:vm';
const admin={id:'google-admin',email:'admin@example.com',name:'שייקה',role:'admin'};
const commander={id:'google-commander',email:'commander@example.com',name:'מפקד',role:'command',unit:'a'};
async function setup(){const db=new PGlite();await initializeLoans(db);const saved=process.env.AUTH_USERS_JSON;process.env.AUTH_USERS_JSON=JSON.stringify([admin,commander]);await initializeData(db);if(saved===undefined)delete process.env.AUTH_USERS_JSON;else process.env.AUTH_USERS_JSON=saved;return db;}
const mutate=(db,user,changes,extra={})=>mutateData(db,user,{changes,operationId:randomUUID(),...extra});
test('admin personal card is saved, linked without changing privileges, included in event approvals and eligible to sign loans',async()=>{
 const db=await setup();const dom=new JSDOM(readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://soliders.vercel.app/',runScripts:'outside-only'});const w=dom.window;w.structuredClone=structuredClone;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'');
 w.fetch=async(url,options)=>{assert.equal(url,'/api/data');try{const result=await mutateData(db,admin,JSON.parse(options.body));return {ok:true,json:async()=>result};}catch(error){return {ok:false,json:async()=>({error:error.message})};}};
 try{
  vm.runInContext(source+'\ncurrentUser='+JSON.stringify(admin)+';',dom.getInternalVMContext());w.__data=await readData(db,admin);w.eval('applyData(__data);render()');
  w.document.querySelector('[data-action="myProfile"]').click();w.document.querySelector('[data-action="myProfileNew"]').click();
  const form=w.document.querySelector('dialog form');form.elements.name.value='שייקה שוק';form.elements.unit.value='a';form.elements.lifeStatus.value='פעיל';form.elements.phone.value='0501234567';form.elements.identity.value='123456789';form.elements.number.value='12345';form.elements.vehicleType.value='רכב';form.elements.vehicleColor.value='לבן';form.elements.vehicleNumber.value='123-45-678';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  for(let i=0;i<100&&w.document.querySelector('dialog').open;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(w.document.querySelector('dialog').open,false);
  const access=await membership(admin.email,db);assert.equal(access.role,'admin');assert.ok(access.person);assert.equal(w.eval('user().person'),access.person);
  const data=await readData(db,admin);assert.equal(data.people.length,1);assert.equal(data.people[0].vehicleNumber,'123-45-678');
  const signer=await teamMember(db,access.person);assert.equal(signer.name,'שייקה שוק');
  const loan=createLoan({id:randomUUID(),operationId:randomUUID(),unit:'a',name:'חולצה',quantity:1},admin,signer);assert.equal(loan.holder.id,access.person);
  const event={id:'training',name:'אימון',unit:'a',type:'אימון',start:'2026-12-13',end:'2026-12-15',people:[access.person],leaves:[]};await mutate(db,admin,[{kind:'events',data:event}]);
  w.__data=await readData(db,admin);w.eval('applyData(__data)');const text=w.eval('entryApprovalText(state.events[0])');assert.match(text,/שם מלא: שייקה שוק/);assert.match(text,/מספר רכב: 123-45-678/);
  w.eval('myProfile()');assert.equal(w.document.querySelector('form').elements.vehicleNumber.value,'123-45-678');
 }finally{dom.window.close();await db.close();}
});
test('existing card can be linked without duplication and self-service cannot edit another person or change unit or role',async()=>{
 const db=await setup();try{
  const a={id:'existing',name:'מפקד',unit:'a'};const b={id:'outside',name:'אחר',unit:'b'};
  await mutate(db,admin,[{kind:'people',data:a},{kind:'people',data:b}]);
  await assert.rejects(mutate(db,commander,[],{selfLink:'outside'}),e=>e.status===403);
  const result=await mutate(db,commander,[],{selfLink:'existing'});assert.equal(result.people.length,1);assert.equal(result.selfPerson,'existing');
  const own=result.people[0];await mutate(db,commander,[{kind:'people',data:{...own,phone:'0501234567'},version:own._version}],{selfProfile:true});
  assert.equal((await membership(commander.email,db)).role,'command');
  await assert.rejects(mutate(db,commander,[{kind:'people',data:{...own,unit:'b'},version:2}],{selfProfile:true}),e=>e.status===403);
  await assert.rejects(mutate(db,commander,[{kind:'users',data:{id:commander.email,name:'hack',email:commander.email,role:'admin'}}],{selfProfile:true}));
  await assert.rejects(mutate(db,admin,[],{selfLink:'existing'}),e=>e.status===409);
  await mutate(db,admin,[{kind:'people',data:{...own},version:2,deleted:true}]);assert.equal((await membership(commander.email,db)).role,'command');assert.equal((await membership(commander.email,db)).person,undefined);
 }finally{await db.close();}
});
