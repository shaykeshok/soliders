import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import { JSDOM } from 'jsdom';
import { handleLoans } from '../api/loans.js';
import { initializeLoans, readLoan, updateLoan } from '../lib/loan-store.js';
import { transitionLoan, decodePhoto } from '../lib/loans.js';

const admin={id:'admin-id',email:'admin@example.com',name:'Admin',role:'admin'};
const company={id:'company-id',name:'Company',role:'command',unit:'c'};
const platoon={id:'platoon-id',name:'Platoon',role:'command',unit:'a'};
const other={id:'other-id',name:'Other',role:'command',unit:'b'};
const soldier={id:'soldier-id',name:'Soldier',role:'member',unit:'a',person:'one'};
let db;
function response(){
 return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},
  json(body){this.body=body;return this;},send(body){this.body=body;return this;},end(){return this;}};
}
async function api(body,user=platoon,query={}){
 const res=response();
 await handleLoans({method:body?'POST':'GET',headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},body,query},res,{db,session:async()=>user?{user}:null});
 return res;
}
const input=(extra={})=>({action:'create',id:randomUUID(),operationId:randomUUID(),name:'פח אשפה',quantity:2,unit:'a',signer:'one',serial:'צ123',note:'נמסר לצוות',...extra});
const action=(loan,change,extra={})=>({id:loan.id,version:loan.version,operationId:randomUUID(),action:change,note:'הערת פעולה',...extra});

before(async()=>{
 process.env.AUTH_URL='https://soliders.vercel.app';
 db=new PGlite();await initializeLoans(db);
 for(const p of [{id:'one',name:'חייל ראשון',unit:'a'},{id:'two',name:'חייל שני',unit:'a'},{id:'outside',name:'חייל מחלקה אחרת',unit:'b'}])await db.query('INSERT INTO loan_team_members(id,name,unit_id) VALUES($1,$2,$3)',[p.id,p.name,p.unit]);
});
after(async()=>{await db.close();});

test('create, transfer and return preserve complete signed history and notes',async()=>{
 let res=await api(input());assert.equal(res.statusCode,201);
 let loan=res.body.loan;const original=structuredClone(loan.history[0]);
 res=await api(action(loan,'transfer',{signer:'two'}));assert.equal(res.statusCode,200);
 loan=res.body.loan;
 assert.equal(loan.holder.id,'two');assert.equal(loan.history[1].from.id,'one');assert.equal(loan.history[1].to.id,'two');
 assert.deepEqual(loan.history[0],original);
 res=await api(action(loan,'returned'));assert.equal(res.statusCode,200);
 loan=res.body.loan;assert.equal(loan.status,'returned');assert.equal(loan.history[2].from.id,'two');
 assert.equal(loan.history[2].note,'הערת פעולה');assert.equal(loan.history[2].actor.id,platoon.id);
 assert.equal((await api(action(loan,'lost'))).statusCode,409);
 const stored=await readLoan(db,loan.id);assert.equal(stored.history.length,3);assert.equal(stored.quantity,2);
});

test('lost, stolen and external transitions require proper recipient and preserve responsibility',async()=>{
 for(const status of ['lost','stolen','external']){
  const loan=(await api(input())).body.loan;
  if(status==='external')assert.equal((await api(action(loan,status))).statusCode,400);
  const res=await api(action(loan,status,{recipient:'רס״פ יחידה שכנה'}));assert.equal(res.statusCode,200);
  assert.equal(res.body.loan.status,status);
  assert.equal(res.body.loan.history[1].from.name,'חייל ראשון');
  assert.equal(res.body.loan.history[1].recipient,status==='external'?'רס״פ יחידה שכנה':'');
 }
});

test('all write paths require authentication, role, team membership and same origin',async()=>{
 const loan=(await api(input())).body.loan;
 assert.equal((await api(null,null)).statusCode,401);
 assert.equal((await api(input(),soldier)).statusCode,403);
 assert.equal((await api(input({unit:'b'}))).statusCode,403);
 assert.equal((await api(input({signer:'outside'}))).statusCode,400);
 assert.equal((await api(input({signer:'missing'}))).statusCode,400);
 assert.equal((await api(action(loan,'transfer',{signer:'outside'}))).statusCode,400);
 assert.equal((await api(action(loan,'returned'),other)).statusCode,404);
 assert.equal((await api({action:'syncTeam',records:[{id:'fake',name:'fake',unit:'b'}]})).statusCode,409);
 assert.equal((await api({action:'initialize'},platoon)).statusCode,403);
 const res=response();
 await handleLoans({method:'POST',headers:{origin:'https://other.example','content-type':'application/json'},body:input()},res,{db,session:async()=>({user:admin})});
 assert.equal(res.statusCode,403);
});

test('company and platoon reads are scoped, soldiers can view their own company-level loan history',async()=>{
 const companyLoan=(await api(input({unit:'c'}),company)).body.loan;
 const companyList=(await api(null,company)).body.loans;
 assert.ok(companyList.some(loan=>loan.id===companyLoan.id));
 assert.ok(!(await api(null,other)).body.loans.some(loan=>loan.id===companyLoan.id));
 assert.ok((await api(null,soldier)).body.loans.some(loan=>loan.id===companyLoan.id));
 assert.ok(!(await api(null,{...soldier,person:'not-signed'})).body.loans.length);
});

test('retries are idempotent and conflicting updates do not overwrite history',async()=>{
 const request=input();let res=await api(request);const loan=res.body.loan;
 res=await api(request);assert.equal(res.statusCode,200);assert.equal(res.body.loan.history.length,1);
 assert.equal((await api({...request,name:'Different'})).statusCode,409);
 const change=action(loan,'transfer',{signer:'two'});
 res=await api(change);assert.equal(res.statusCode,200);
 res=await api(change);assert.equal(res.statusCode,200);assert.equal(res.body.loan.history.length,2);
 assert.equal((await api(action(loan,'returned'))).statusCode,409);
 const stored=await readLoan(db,loan.id);assert.equal(stored.holder.id,'two');assert.equal(stored.history.length,2);
});

test('two writers racing on the same version have exactly one winner in PostgreSQL',async()=>{
 const loan=(await api(input())).body.loan;
 const left=transitionLoan(loan,action(loan,'returned'),platoon,null);
 const right=transitionLoan(loan,action(loan,'lost'),platoon,null);
 const results=await Promise.all([updateLoan(db,left,loan.version),updateLoan(db,right,loan.version)]);
 assert.equal(results.filter(Boolean).length,1);
 assert.equal((await readLoan(db,loan.id)).history.length,2);
});

test('photo is persisted and served only to authorized accounts, invalid image bodies are rejected',async()=>{
 const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPZkAAAAASUVORK5CYII=';
 const res=await api(input({photo}));assert.equal(res.statusCode,201);assert.equal(res.body.loan.hasPhoto,true);
 const read=await api(null,platoon,{photo:res.body.loan.id});assert.equal(read.statusCode,200);
 assert.equal(read.headers['Content-Type'],'image/png');assert.ok(Buffer.isBuffer(read.body));
 assert.equal((await api(null,other,{photo:res.body.loan.id})).statusCode,404);
 assert.throws(()=>decodePhoto('data:image/png;base64,PHNjcmlwdD4='));
 assert.equal((await api(input({photo:'data:image/svg+xml;base64,PHN2Zz4='}))).statusCode,400);
});

test('bad quantities and long notes are rejected and missing DB returns explicit configuration status',async()=>{
 for(const quantity of [0,-1,1.5,1000001])assert.equal((await api(input({quantity}))).statusCode,400);
 assert.equal((await api(input({note:'x'.repeat(2001)}))).statusCode,400);
 const old=process.env.DATABASE_URL;delete process.env.DATABASE_URL;
 try{
  const res=response();await handleLoans({method:'GET',headers:{}},res,{session:async()=>({user:admin})});
  assert.equal(res.statusCode,503);assert.equal(res.body.error,'DB_NOT_CONFIGURED');
 }finally{if(old)process.env.DATABASE_URL=old;}
});

test('removed team members cannot sign again through stale browser imports, history remains',async()=>{
 const personId=randomUUID();
 const record={id:personId,name:'חותם שיצא מהצוות',unit:'a'};
 await db.query('INSERT INTO loan_team_members(id,name,unit_id) VALUES($1,$2,$3)',[personId,record.name,record.unit]);
 const loan=(await api(input({signer:personId}))).body.loan;
 await db.query('UPDATE loan_team_members SET active=false WHERE id=$1',[personId]);
 assert.equal((await api({action:'syncTeam',records:[record]})).statusCode,409);
 assert.equal((await api(input({signer:personId}))).statusCode,400);
 assert.ok(!(await api(null)).body.team.some(person=>person.id===personId));
 assert.equal((await readLoan(db,loan.id)).history[0].to.name,record.name);
 assert.equal((await api(action(loan,'returned'))).statusCode,200);
});

test('new client uses authenticated API, keeps optional fields and exposes history actions',()=>{
 const nodes=new Map();const node=key=>{if(!nodes.has(key))nodes.set(key,{innerHTML:'',textContent:'',value:''});return nodes.get(key);};
 const context=vm.createContext({document:{addEventListener(){},getElementById:node},window:{addEventListener(){}},
  localStorage:{getItem(){return null;}},structuredClone,crypto:{randomUUID},URLSearchParams,setTimeout,clearTimeout,
  location:{hash:'#loans',search:'',origin:'https://soliders.vercel.app'}});
 const script=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
 vm.runInContext(script.replace(/loadSession\(\);\s*$/,''),context);
 vm.runInContext("currentUser={role:'command',unit:'a'};loansReady=true",context);
 assert.match(vm.runInContext('loansScreen()',context),/השאלה חדשה/);
 vm.runInContext("currentUser={role:'member',unit:'a'}",context);
 assert.ok(!vm.runInContext('loansScreen()',context).includes('השאלה חדשה'));
 assert.match(script,/מספר צ׳ \(רשות\)/);
 assert.match(script,/היסטוריית השאלה/);
 assert.match(script,/מלוא הכמות/);
 assert.ok(!script.includes('state.loans='));
});

test('normal UI creates a loan, searches team names, replaces the signer and returns the item',async()=>{
 const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'https://soliders.vercel.app/',runScripts:'outside-only'});
 const window=dom.window;
 window.structuredClone=structuredClone;
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
 let requests=0;
 window.fetch=async(url,options={})=>{
  assert.equal(url,'/api/loans');
  requests++;
  const res=await api(options.body?JSON.parse(options.body):null);
  return {ok:res.statusCode<400,status:res.statusCode,json:async()=>res.body};
 };
 const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
 vm.runInContext(source.replace(/loadSession\(\);\s*$/,'')+'\ncurrentUser='+JSON.stringify(platoon)+";state.people=[{id:'one',name:'חייל ראשון',unit:'a',phone:'0541234567'},{id:'two',name:'חייל שני',unit:'a',phone:'0527654321'}];",dom.getInternalVMContext());
 const waitFor=async check=>{
  for(let n=0;n<100;n++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}
  assert.fail('UI did not reach expected state');
 };
 try{
  await window.eval('loadEquipmentLoans()');
  window.location.hash='#loans';window.eval('render()');
  window.document.querySelector('[data-action="loanNew"]').click();
  let form=window.document.querySelector('dialog form');
  form.elements.itemName.value='ציוד לבדיקת ממשק';form.elements.quantity.value='3';
  form.elements.serial.value='בדיקה-123';form.elements.note.value='הערת השאלה';
  const search=window.document.getElementById('signerSearch');search.value='ראשון';search.dispatchEvent(new window.Event('input'));
  assert.equal(window.document.querySelectorAll('[name="signerChoice"]').length,1);
  window.document.querySelector('[name="signerChoice"]').click();
  form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>window.document.querySelector('dialog h2')?.textContent==='ציוד לבדיקת ממשק');
  assert.match(window.document.querySelector('dialog').textContent,/הערת השאלה/);
  assert.equal(new URL(window.document.querySelector('.loan-whatsapp a').href).pathname,'/972541234567');
  window.document.querySelector('[data-action="loanChange"][data-id$="|transfer"]').click();
  form=window.document.querySelector('dialog form');
  assert.equal(window.document.querySelector('[name="signerChoice"][value="one"]'),null);
  window.document.querySelector('[name="signerChoice"][value="two"]').click();
  form.elements.note.value='הועבר לחותם אחר';
  form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>window.document.querySelector('dialog h2')?.textContent==='ציוד לבדיקת ממשק');
  assert.match(window.document.querySelector('dialog').textContent,/הועבר לחותם אחר/);
  const targets=[...window.document.querySelectorAll('.loan-whatsapp a')].map(a=>new URL(a.href).pathname);assert.deepEqual(targets,['/972527654321','/972541234567']);
  window.document.querySelector('[data-action="loanChange"][data-id$="|returned"]').click();
  form=window.document.querySelector('dialog form');form.elements.note.value='הוחזר תקין';
  form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>window.document.querySelector('dialog h2')?.textContent==='ציוד לבדיקת ממשק');
  const details=window.document.querySelector('dialog').textContent;
  assert.match(details,/הוחזר תקין/);assert.match(details,/חייל ראשון/);assert.match(details,/חייל שני/);
  assert.equal(window.document.querySelector('[data-action="loanChange"]'),null);
  const returnedLink=new URL(window.document.querySelector('.loan-whatsapp a').href);assert.equal(returnedLink.pathname,'/972527654321');assert.match(returnedLink.searchParams.get('text'),/הציוד הוחזר/);
  assert.ok(requests>=4);
 }finally{window.close();}
});
