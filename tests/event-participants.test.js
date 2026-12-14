import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeLoans} from '../lib/loan-store.js';
import {initializeData} from '../lib/data-schema.js';
import {readData,mutateData} from '../lib/data-store.js';
import handler from '../api/data.js';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import vm from 'node:vm';
const admin={role:'admin',email:'admin@example.com'};const command={role:'command',unit:'a',email:'command@example.com'};
const mutate=(db,user,changes)=>mutateData(db,user,{operationId:randomUUID(),changes});
const event=(extra={})=>({id:'event',name:'פעילות',unit:'a',type:'אימון',start:'2027-02-21',end:'2027-04-15',people:['active-a'],leaves:[],...extra});
async function setup(){const db=new PGlite();await initializeLoans(db);await initializeData(db);await mutate(db,admin,[
 {kind:'people',data:{id:'active-z',name:'תמר לדוגמה',unit:'a',lifeStatus:'פעיל'}},
 {kind:'people',data:{id:'active-a',name:'אביעד לדוגמה',unit:'a',lifeStatus:'פעיל'}},
 {kind:'people',data:{id:'abroad',name:'חייל בחול',unit:'a',lifeStatus:'גר בחו"ל'}},
 {kind:'people',data:{id:'office',name:'חייל במשרד',unit:'a',lifeStatus:'במשרד הביטחון'}},
 {kind:'people',data:{id:'unset',name:'חייל בלי סטטוס',unit:'a'}},
 {kind:'people',data:{id:'outside',name:'חייל אחר',unit:'b',lifeStatus:'פעיל'}}]);return db;}
async function browser(db){
 const dom=new JSDOM(readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://soliders.vercel.app/',runScripts:'outside-only'});const w=dom.window;w.structuredClone=structuredClone;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.fetch=async(url,options={})=>{assert.equal(url,'/api/data');const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(data){this.body=data;return this;},end(){return this;}};await handler({method:options.body?'POST':'GET',headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},body:options.body},res,{db,session:async()=>({user:command})});return {ok:res.code<400,json:async()=>res.body};};
 vm.runInContext(readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'')+'\ncurrentUser='+JSON.stringify(command)+';',dom.getInternalVMContext());w.__data=await readData(db,command);w.eval('applyData(__data)');return dom;
}
async function submit(w){const form=w.document.querySelector('dialog form');form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));for(let i=0;i<1000&&w.document.querySelector('dialog').open;i++)await new Promise(r=>setTimeout(r,10));assert.equal(w.document.querySelector('dialog').open,false,w.document.querySelector('[role="alert"]')?.textContent);}
test('normal event form saves to DB without own/p errors, lists active soldiers only, and sorts in Hebrew',async()=>{
 const db=await setup();const dom=await browser(db);try{const w=dom.window;w.eval('eventForm()');
  assert.deepEqual([...w.document.querySelectorAll('#checkPeople input')].map(i=>i.value),['active-a','active-z']);
  const form=w.document.querySelector('dialog form');form.elements.name.value='אימון בדיקה';form.elements.start.value='2027-02-21';form.elements.end.value='2027-04-15';w.document.querySelector('[name="person"][value="active-a"]').click();await submit(w);
  const data=await readData(db,command);assert.equal(data.events.length,1);assert.deepEqual(data.events[0].people,['active-a']);assert.equal(data.events[0].name,'אימון בדיקה');
  w.eval('eventForm(state.events[0])');w.document.querySelector('form').elements.name.value='אימון מעודכן';await submit(w);assert.equal((await readData(db,command)).events[0].name,'אימון מעודכן');
 }finally{dom.window.close();await db.close();}
});
test('server rejects newly selected inactive/unset soldiers and existing inactive attendees and leaves survive editing',async()=>{
 const db=await setup();let dom;try{
  for(const person of ['abroad','office','unset'])await assert.rejects(mutate(db,command,[{kind:'events',data:event({id:randomUUID(),people:[person]})}]),/רק חיילים בסטטוס פעיל/);
  await mutate(db,command,[{kind:'events',data:event({leaves:[{id:'leave',person:'active-a',out:'2027-02-22',back:'2027-02-23'}]})}]);
  const p=(await readData(db,admin)).people.find(p=>p.id==='active-a');await mutate(db,admin,[{kind:'people',data:{...p,lifeStatus:'גר בחו"ל'},version:p._version}]);
  dom=await browser(db);const w=dom.window;w.eval('eventForm(state.events[0])');assert.deepEqual([...w.document.querySelectorAll('#checkPeople input')].map(i=>i.value),['active-z']);assert.match(w.document.querySelector('#checkPeople').textContent,/הרישום הקיים שלהם נשמר/);
  w.document.querySelector('form').elements.name.value='עדכון ללא מחיקת משתתף';await submit(w);const saved=(await readData(db,command)).events[0];assert.deepEqual(saved.people,['active-a']);assert.equal(saved.leaves.length,1);
 }finally{dom?.window.close();await db.close();}
});
