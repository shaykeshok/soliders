import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { initializeLoans } from '../lib/loan-store.js';
import { initializeData } from '../lib/data-schema.js';
import { mutateData, readData } from '../lib/data-store.js';
import { randomUUID } from 'node:crypto';
const admin={email:'admin@example.com',role:'admin'};
const command={email:'command@example.com',role:'command',unit:'a'};
const change=(kind,data,version,deleted)=>({kind,data,version,deleted});
const mutate=(db,user,changes,extra={})=>mutateData(db,user,{changes,operationId:randomUUID(),...extra});
test('shared DB persistence, scope, concurrency, atomic rollback, roster and immutable import',async()=>{
 const db=new PGlite();await initializeLoans(db);await initializeData(db);
 try{
  let result=await mutate(db,admin,[change('people',{id:'one',name:'אחד',unit:'a',identity:'123',lifeStatus:'פעיל'}),change('people',{id:'two',name:'שניים',unit:'b',lifeStatus:'פעיל'}),change('stock',{id:'s',name:'ציוד',unit:'a',qty:2,min:1})]);
  assert.equal(result.people.length,2);assert.equal((await readData(db,command)).people.length,1);
  const p=result.people.find(p=>p.id==='one');
  result=await mutate(db,command,[change('people',{...p,name:'עודכן'},p._version)]);
  await assert.rejects(mutate(db,command,[change('people',{...p,name:'ישן'},p._version)]),e=>e.status===409);
  await assert.rejects(mutate(db,command,[change('people',{id:'foreign',name:'אסור',unit:'b'})]),e=>e.status===403);
  await assert.rejects(mutate(db,{...command,role:'member',person:'one'},[change('stock',{id:'x',name:'אסור',unit:'a',qty:1,min:0})]),e=>e.status===403);
  await assert.rejects(mutate(db,admin,[change('stock',{id:'rollback',name:'ציוד',unit:'a',qty:1,min:0}),change('events',{id:'bad',name:'bad',unit:'a',start:'2026-12-15',end:'2026-12-13',people:[],leaves:[]})]));
  assert.equal((await readData(db,admin)).stock.length,1);
  const op={operationId:randomUUID(),changes:[change('events',{id:'event',name:'אימון',unit:'c',start:'2026-12-13',end:'2026-12-14',people:['one','two'],leaves:[]})]};
  await mutateData(db,admin,op);await mutateData(db,admin,op);
  assert.deepEqual((await readData(db,command)).events[0].people,['one']);
  const scoped=await readData(db,command);await mutate(db,command,[change('people',scoped.people[0],scoped.people[0]._version,true)]);
  assert.equal((await db.query("SELECT active FROM loan_team_members WHERE id='one'")).rows[0].active,false);
  assert.deepEqual((await readData(db,admin)).events[0].people,['two']);
  await mutate(db,admin,[change('people',{id:'one',name:'قديم',unit:'a'})],{import:true});
  assert.equal((await readData(db,admin)).people.length,1);
  const imported=await mutate(db,command,[change('people',{id:'new',name:'חדש',unit:'a'}),change('people',{id:'foreign',name:'דילוג',unit:'b'})],{import:true});
  assert.equal(imported.skipped,1);assert.equal(imported.people.length,1);
 }finally{await db.close();}
});
test('DB memberships bootstrap once and catalog is admin only',async()=>{
 const db=new PGlite();const saved=process.env.AUTH_USERS_JSON;process.env.AUTH_USERS_JSON=JSON.stringify([{...admin,name:'Admin'}]);
 try{await initializeLoans(db);await initializeData(db);
  const data=await readData(db,admin);assert.equal(data.users.length,1);
  await assert.rejects(mutate(db,admin,[change('users',data.users[0],1,true)]),/אדמין/);
  await assert.rejects(mutate(db,command,[change('catalogs',{id:'course',name:'קורס',category:'courses'})]),e=>e.status===403);
  await mutate(db,admin,[change('catalogs',{id:'course',name:'קורס',category:'courses'})]);assert.equal((await readData(db,command)).catalogs.length,4);
  await db.query("UPDATE app_records SET deleted=true WHERE kind='users'");await initializeData(db);assert.equal((await readData(db,admin)).users.length,0);
 }finally{if(saved===undefined)delete process.env.AUTH_USERS_JSON;else process.env.AUTH_USERS_JSON=saved;await db.close();}
});

test('real API with two browser clients shares writes and reports errors without local fallback',async()=>{
 const {default:handler}=await import('../api/data.js');
 const {JSDOM}=await import('jsdom');const {readFileSync}=await import('node:fs');const vm=await import('node:vm');
 const db=new PGlite();await initializeLoans(db);await initializeData(db);
 const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');const script=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'');
 const browsers=[];
 async function request(body,user=command,origin='https://soliders.vercel.app'){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;},end(){return this;}};
  await handler({method:body?'POST':'GET',headers:{origin,'content-type':'application/json'},body},res,{db,session:async()=>user?{user}:null});return res;
 }
 async function browser(){
  const dom=new JSDOM(html,{url:'https://soliders.vercel.app/',runScripts:'outside-only'});browsers.push(dom);const w=dom.window;w.structuredClone=structuredClone;
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.fetch=async(url,options={})=>{assert.equal(url,'/api/data');const res=await request(options.body?JSON.parse(options.body):null);return {ok:res.statusCode<400,status:res.statusCode,json:async()=>res.body};};
  vm.runInContext(script+'\ncurrentUser='+JSON.stringify(command)+';',dom.getInternalVMContext());await w.eval('dataApi().then(applyData)');return w;
 }
 try{
  assert.equal((await request(null,null)).statusCode,401);assert.equal((await request({changes:[],operationId:randomUUID()},command,'https://evil.example')).statusCode,403);
  const first=await browser();first.eval("state.people.push({id:'shared',name:'משותף',unit:'a',vehicleNumber:'123'});");await first.eval('save()');
  assert.equal(first.localStorage.getItem('misgeret-v1'),null);
  const second=await browser();assert.equal(second.eval('state.people[0].vehicleNumber'),'123');
  first.eval("state.people[0].phone='0501234567'");await first.eval('save()');
  second.eval("state.people[0].phone='0500000000'");await assert.rejects(second.eval('save()'),/משתמש אחר/);
  assert.equal((await readData(db,command)).people[0].phone,'0501234567');
  await second.eval('dataApi().then(applyData)');second.eval("personForm(state.people[0])");assert.equal(second.document.querySelector('form').elements.phone.value,'0501234567');
 }finally{for(const dom of browsers)dom.window.close();await db.close();}
});
