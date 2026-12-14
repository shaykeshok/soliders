import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {EventTasks as T} from '../lib/event-tasks.js';
import {initializeLoans} from '../lib/loan-store.js';
import {initializeData} from '../lib/data-schema.js';
import {readData,mutateData} from '../lib/data-store.js';
import dataHandler from '../api/data.js';
import historyHandler from '../api/task-history.js';
const admin={role:'admin',email:'admin@example.com',name:'אדמין'};
const commander={role:'command',unit:'a',email:'commander@example.com',name:'מפקד'};
const persons=[{id:'one',name:'חייל ראשון',number:'1000001',unit:'a',lifeStatus:'פעיל'},{id:'two',name:'חייל שני',number:'1000002',unit:'a',lifeStatus:'פעיל'},{id:'outside',name:'חייל אחר',number:'1000003',unit:'b',lifeStatus:'פעיל'}];
const event=(extra={})=>({id:'event',name:'תעסוקה',unit:'a',start:'2027-02-21',end:'2027-02-25',people:['one','two'],leaves:[],tasks:[{id:'patrol',name:'סיור בוקר',archived:false}],taskShifts:[],...extra});
const shift=(extra={})=>({id:'s1',seriesId:'series',taskId:'patrol',date:'2027-02-21',allDay:false,startTime:'08:00',endTime:'16:00',nextDay:false,people:['one'],note:'',...extra});
const mutate=(db,user,changes,extra={})=>mutateData(db,user,{operationId:randomUUID(),changes,...extra});
async function setup(){const db=new PGlite();await initializeLoans(db);await initializeData(db);await mutate(db,admin,persons.map(data=>({kind:'people',data})));await mutate(db,commander,[{kind:'events',data:event()}]);return db;}
function response(){return {statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;},end(){return this;}};}
test('daily recurrence, all-day and overnight intervals use inclusive calendar dates and exclusive interval ends',()=>{
 assert.deepEqual(T.datesBetween('2027-02-21','2027-02-23'),['2027-02-21','2027-02-22','2027-02-23']);assert.throws(()=>T.datesBetween('2027-02-30','2027-03-02'));
 const evening=shift({startTime:'16:00',endTime:'00:00',nextDay:true});T.validate(event({taskShifts:[evening]}),persons);assert.equal(T.interval(evening)[1]-T.interval(evening)[0],480);
 const late=shift({startTime:'22:00',endTime:'06:00',nextDay:true});assert.equal(T.forDay(event({taskShifts:[late]}),'2027-02-22').length,1);assert.equal(T.forDay(event({taskShifts:[evening]}),'2027-02-22').length,0);
 assert.throws(()=>T.validate(event({taskShifts:[shift({date:'2027-02-25',startTime:'22:00',endTime:'06:00',nextDay:true})]}),persons),/אחרי סוף האירוע/);
 T.validate(event({taskShifts:[shift({date:'2027-02-25',startTime:'16:00',endTime:'00:00',nextDay:true})]}),persons);
 assert.throws(()=>T.validate(event({taskShifts:[shift({startTime:'16:00',endTime:'00:00'})]}),persons),/ביום הבא/);
});
test('task and assignment validation rejects outsiders, inactive new assignees, duplicate windows and new assignments on archived tasks',()=>{
 assert.throws(()=>T.validate(event({taskShifts:[shift({people:['outside']})]}),persons),/רק משתתפים/);
 assert.throws(()=>T.validate(event({taskShifts:[shift()]}),persons.map(p=>({...p,lifeStatus:'גר בחו"ל'}))),/פעיל/);
 T.validate(event({taskShifts:[shift()]}),persons.map(p=>({...p,lifeStatus:'גר בחו"ל'})),event({taskShifts:[shift()]}));
 assert.throws(()=>T.validate(event({taskShifts:[shift(),shift({id:'s2'})]}),persons),/כבר קיים שיבוץ/);
 assert.throws(()=>T.validate(event({tasks:[{id:'patrol',name:'סיור',archived:true}],taskShifts:[shift()]}),persons),/בארכיון/);
 T.validate(event({tasks:[{id:'patrol',name:'סיור',archived:true}],taskShifts:[shift()]}),persons,event({taskShifts:[shift()]}));
});
test('conflicts detect cross-midnight and leave overlaps but allow adjacent shifts; roster contains selected task/day/shift only',()=>{
 const e=event({tasks:[{id:'patrol',name:'סיור'},{id:'guard',name:'שמירה'}],taskShifts:[shift(),shift({id:'s2',taskId:'guard',startTime:'16:00',endTime:'00:00',nextDay:true}),shift({id:'s3',date:'2027-02-22',startTime:'00:00',endTime:'08:00'})]});assert.equal(T.conflicts(e).length,0);
 e.taskShifts[1].endTime='02:00';assert.equal(T.conflicts(e).filter(w=>w.kind==='shift').length,1);
 e.leaves=[{id:'leave',person:'one',out:'2027-02-21',outTime:'10:00',back:'2027-02-21',backTime:'11:00'}];assert.ok(T.conflicts(e).some(w=>w.kind==='leave'));
 const text=T.rosterText(e,'2027-02-22','guard','s2',persons);assert.match(text,/שבצ״ק — תעסוקה/);assert.match(text,/שם מלא \| מספר אישי\nחייל ראשון \| 1000001/);assert.match(text,/תאריך תחילת המשמרת: 21\/02\/2027/);assert.match(text,/סיום ביום הבא/);assert.ok(!text.includes('חייל שני'));assert.match(text,/סה״כ חיילים ייחודיים: 1/);
});
test('server checks overlap acknowledgement, optimistic versions and history, while read projections hide other units and members',async()=>{
 const db=await setup();try{
  let e=(await readData(db,commander)).events[0];e.taskShifts=[shift(),shift({id:'s2',startTime:'12:00',endTime:'20:00',taskId:'other'})];e.tasks.push({id:'other',name:'חמל'});
  await assert.rejects(mutate(db,commander,[{kind:'events',data:e,version:e._version}]),error=>error.taskWarnings?.length===1);
  let data=await mutate(db,commander,[{kind:'events',data:e,version:e._version}],{confirmTaskWarnings:true});assert.equal(data.events[0].taskShifts.length,2);
  await assert.rejects(mutate(db,commander,[{kind:'events',data:e,version:e._version}],{confirmTaskWarnings:true}),error=>error.status===409);
  const history=response();await historyHandler({method:'GET',headers:{},query:{event:'event'}},history,{db,session:async()=>({user:commander})});assert.equal(history.statusCode,200);assert.equal(history.body.history.length,2);assert.equal(history.body.history[0].after_data.roster[0].number,'1000001');
  const denied=response();await historyHandler({method:'GET',headers:{},query:{event:'event'}},denied,{db,session:async()=>({user:{role:'member',unit:'a',person:'one'}})});assert.equal(denied.statusCode,403);
  const other={role:'command',unit:'b',email:'other@example.com'};await assert.rejects(mutate(db,other,[{kind:'events',data:data.events[0],version:data.events[0]._version}]),error=>error.status===403);
  assert.equal((await readData(db,{role:'member',unit:'a',person:'two'})).events[0].taskShifts.length,0);
  assert.equal((await readData(db,{role:'member',unit:'a',person:'one'})).events[0].taskShifts.length,2);
  e=data.events[0];e.people=['two'];await assert.rejects(mutate(db,commander,[{kind:'events',data:e,version:e._version}]),/טיפול|לטפל/);
  const person=data.people.find(p=>p.id==='one');await mutate(db,commander,[{kind:'people',data:person,version:person._version,deleted:true}]);data=await readData(db,commander);assert.ok(data.events[0].taskShifts.every(s=>!s.people.includes('one')));
  assert.ok((await db.query("SELECT * FROM app_task_history WHERE reason='remove-person'")).rows.length);
 }finally{await db.close();}
});
async function makeBrowser(db){
 const dom=new JSDOM(readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://soliders.vercel.app/',runScripts:'outside-only'});const w=dom.window;w.structuredClone=structuredClone;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.fetch=async(url,options={})=>{const res=response();const deps={db,session:async()=>({user:commander})};if(url.startsWith('/api/task-history'))await historyHandler({method:'GET',headers:{},query:{event:'event'}},res,deps);else{assert.equal(url,'/api/data');await dataHandler({method:options.body?'POST':'GET',headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},body:options.body},res,deps);}return {ok:res.statusCode<400,status:res.statusCode,json:async()=>res.body};};
 vm.runInContext(readFileSync(new URL('../dist/event-tasks.js',import.meta.url),'utf8')+'\n'+readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'')+'\ncurrentUser='+JSON.stringify(commander)+';',dom.getInternalVMContext());w.__data=await readData(db,commander);w.eval('applyData(__data);showEvent(state.events[0])');return dom;
}
async function wait(check){for(let i=0;i<1000;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}assert.fail('UI operation did not complete');}
async function submit(w){const form=w.document.querySelector('dialog form');form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(()=>!w.document.querySelector('dialog form')||(!form.querySelector('[type="submit"]').disabled&&form.querySelector('[role="alert"]')?.hidden===false));}
function change(w,input,value){input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));}
test('real UI creates optional tasks and timed daily ranges, edits one day or series, copies selected roster and preserves audit',async()=>{
 const db=await setup();const dom=await makeBrowser(db);const w=dom.window;try{
  w.document.querySelector('[data-action="taskBoard"]').click();assert.ok(w.document.querySelector('[data-action="taskShiftNew"]'));
  w.document.querySelector('[data-action="taskShiftNew"]').click();let form=w.document.querySelector('form');form.elements.from.value='2027-02-21';form.elements.to.value='2027-02-23';change(w,form.elements.mode,'hours');form.elements.startTime.value='08:00';form.elements.endTime.value='16:00';w.document.querySelector('[name="taskPerson"][value="one"]').click();await submit(w);
  let stored=(await readData(db,commander)).events[0];assert.equal(stored.taskShifts.length,3);assert.ok(stored.taskShifts.every(s=>s.startTime==='08:00'&&s.people[0]==='one'));assert.equal(new Set(stored.taskShifts.map(s=>s.seriesId)).size,1);
  change(w,w.document.getElementById('taskBoardDate'),'2027-02-22');w.document.querySelector('[data-action="taskShiftEdit"]').click();form=w.document.querySelector('form');w.document.querySelector('[name="taskPerson"][value="one"]').click();w.document.querySelector('[name="taskPerson"][value="two"]').click();await submit(w);
  stored=(await readData(db,commander)).events[0];assert.deepEqual(stored.taskShifts.find(s=>s.date==='2027-02-22').people,['two']);assert.ok(stored.taskShifts.filter(s=>s.date!=='2027-02-22').every(s=>s.people[0]==='one'));
  let copied='';Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text;}}});w.document.querySelector('[data-action="taskCopy"]').click();await wait(()=>copied.length>0&&!w.document.querySelector('[data-action="taskCopy"]').disabled);assert.match(copied,/חייל שני \| 1000002/);assert.ok(!copied.includes('חייל ראשון'));
  Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('denied');}}});w.document.querySelector('[data-action="taskCopy"]').click();await wait(()=>!!w.document.getElementById('taskRosterText'));assert.match(w.document.getElementById('taskRosterText').value,/חייל שני/);w.document.querySelector('[data-action="taskBoard"]').click();
  change(w,w.document.getElementById('taskBoardMode'),'task');assert.equal(w.document.querySelectorAll('.task-shift').length,3);
  change(w,w.document.getElementById('taskBoardMode'),'day');w.document.querySelector('[data-action="taskShiftEdit"]').click();form=w.document.querySelector('form');change(w,form.elements.editScope,'series');assert.equal(form.elements.from.value,'2027-02-21');assert.equal(form.elements.to.value,'2027-02-23');form.elements.note.value='כל הטווח';await submit(w);stored=(await readData(db,commander)).events[0];assert.ok(stored.taskShifts.every(s=>s.people[0]==='two'&&s.note==='כל הטווח'));
  w.document.querySelector('[data-action="taskShiftDelete"]').click();await submit(w);assert.equal((await readData(db,commander)).events[0].taskShifts.length,2);
  w.document.querySelector('[data-action="taskHistory"]').click();await wait(()=>w.document.querySelectorAll('.task-audit').length>0);assert.match(w.document.querySelector('dialog').textContent,/חייל שני/);
  assert.ok((await db.query('SELECT * FROM app_task_history')).rows.length>=5);
 }finally{w.close();await db.close();}
});
test('UI warnings require an explicit acknowledgement and canceling leaves the DB unchanged',async()=>{
 const db=await setup();let e=(await readData(db,commander)).events[0];e.taskShifts=[shift()];await mutate(db,commander,[{kind:'events',data:e,version:e._version}]);const dom=await makeBrowser(db);const w=dom.window;try{
  let confirmations=0;w.confirm=message=>{confirmations++;assert.match(message,/חופפ/);return false;};w.document.querySelector('[data-action="taskBoard"]').click();w.document.querySelector('[data-action="taskNew"]').click();w.document.querySelector('form').elements.taskName.value='חמל';await submit(w);
  w.document.querySelector('[data-action="taskShiftNew"]').click();const form=w.document.querySelector('form');const task=(await readData(db,commander)).events[0].tasks.find(t=>t.name==='חמל');form.elements.taskId.value=task.id;w.document.querySelector('[name="taskPerson"][value="one"]').click();await submit(w);assert.equal(confirmations,1);assert.equal((await readData(db,commander)).events[0].taskShifts.length,1);assert.match(form.querySelector('[role="alert"]').textContent,/לא נשמרו/);
  w.confirm=()=>true;await submit(w);assert.equal((await readData(db,commander)).events[0].taskShifts.length,2);
 }finally{w.close();await db.close();}
});
