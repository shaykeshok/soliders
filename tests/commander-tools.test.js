import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import ExcelJS from 'exceljs/dist/exceljs.min.js';
import {PGlite} from '@electric-sql/pglite';
import '../dist/event-tasks.js';
import '../dist/commander-tools.js';
import '../dist/profile-completion.js';
import {initializeLoans} from '../lib/loan-store.js';
import {initializeData} from '../lib/data-schema.js';
import {mutateData,readData} from '../lib/data-store.js';
import dataHandler from '../api/data.js';
const C=globalThis.CommanderTools,P=globalThis.ProfileCompletion;
const admin={role:'admin',email:'admin@example.com',name:'אדמין'};
const commander={role:'command',unit:'a',email:'commander@example.com',name:'מפקד'};
const persons=[{id:'one',name:'חייל ראשון',number:'1000001',unit:'a',lifeStatus:'פעיל',phone:'0540000001'},{id:'two',name:'חייל שני',number:'1000002',unit:'a',lifeStatus:'פעיל'},{id:'outside',name:'חייל אחר',number:'1000003',unit:'b',lifeStatus:'פעיל'}];
const shift=(extra={})=>({id:'s1',seriesId:'series',taskId:'patrol',date:'2027-02-21',allDay:false,startTime:'08:00',endTime:'16:00',nextDay:false,people:['one'],note:'הערה',...extra});
const event=(extra={})=>({id:'event',name:'תעסוקה',unit:'a',start:'2027-02-21',end:'2027-03-05',people:['one','two'],leaves:[],tasks:[{id:'patrol',name:'סיור',archived:false}],taskShifts:[shift()],...extra});
const mutate=(db,user,changes,extra={})=>mutateData(db,user,{operationId:randomUUID(),changes,...extra});
async function setup(){const db=new PGlite();await initializeLoans(db);await initializeData(db);await mutate(db,admin,persons.map(data=>({kind:'people',data})));await mutate(db,commander,[{kind:'events',data:event()}]);return db;}
function response(){return {statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;},end(){return this;}};}
test('daily snapshot uses Israeli time, deduplicates soldiers across events, handles exact return times and overnight shifts',()=>{
 assert.deepEqual(C.israelClock(new Date('2026-12-14T22:05:00Z')),{date:'2026-12-15',time:'00:05'});
 assert.deepEqual(C.israelClock(new Date('2027-07-01T21:05:00Z')),{date:'2027-07-02',time:'00:05'});
 const e=event({leaves:[{id:'l',person:'two',out:'2027-02-21',outTime:'10:00',back:'2027-02-21',backTime:'12:00'}]});
 let d=C.dailySnapshot([e,{...e,id:'second',leaves:[],taskShifts:[]}],persons,'2027-02-21','11:00');assert.equal(d.participants.length,2);assert.equal(d.present.length,1);assert.equal(d.outside[0].id,'two');assert.equal(d.assigned[0].id,'one');assert.equal(d.unassigned.length,0);assert.equal(d.returning.length,1);
 d=C.dailySnapshot([e],persons,'2027-02-21','12:00');assert.equal(d.present.length,2);assert.equal(d.unassigned[0].id,'two');
 d=C.dailySnapshot([e],persons,'2027-02-21','16:00');assert.equal(d.assigned.length,0);assert.equal(d.unassigned.length,2);
 d=C.dailySnapshot([event({taskShifts:[shift({startTime:'22:00',endTime:'06:00',nextDay:true})]})],persons,'2027-02-22','05:00');assert.equal(d.shifts.length,1);assert.equal(d.assigned.length,1);
 assert.equal(C.dailySnapshot([e],persons,'2027-04-01','08:00').participants.length,0);
 const unknown=event({leaves:[{id:'l',person:'one',out:'2027-02-21',back:'2027-02-22'}]});assert.equal(C.dailySnapshot([unknown],persons,'2027-02-22','23:59').outside.length,1);assert.equal(C.dailySnapshot([unknown],persons,'2027-02-23','00:00').outside.length,0);
});
test('copy shifts preserves daily offsets and overnight hours, groups fresh series, skips duplicates and never replaces existing shifts',()=>{
 const e=event({taskShifts:[shift(),shift({id:'s2',date:'2027-02-22'}),shift({id:'night',seriesId:'night',startTime:'22:00',endTime:'06:00',nextDay:true})]});
 let result=C.copyShifts(e,'2027-02-21','2027-02-22','2027-02-28',true,persons,randomUUID);assert.equal(result.records.length,3);assert.equal(result.event.taskShifts.length,6);assert.deepEqual(e.taskShifts.map(s=>s.date),['2027-02-21','2027-02-22','2027-02-21']);assert.equal(result.records[0].date,'2027-02-28');assert.equal(result.records[1].date,'2027-03-01');assert.equal(result.records[0].seriesId,result.records[1].seriesId);assert.notEqual(result.records[0].seriesId,e.taskShifts[0].seriesId);assert.equal(result.records[2].nextDay,true);assert.deepEqual(result.records[0].people,['one']);
 const second=C.copyShifts(result.event,'2027-02-21','2027-02-22','2027-02-28',false,persons,randomUUID);assert.equal(second.records.length,0);assert.equal(second.skipped,3);assert.deepEqual(second.event.taskShifts[3].people,['one']);
 result=C.copyShifts(e,'2027-02-21','2027-02-22','2027-02-28',false,persons,randomUUID);assert.ok(result.records.every(s=>s.people.length===0));
 assert.throws(()=>C.copyShifts(e,'2027-02-21','2027-02-22','2027-03-05',true,persons,randomUUID),/כל טווח היעד/);
 assert.throws(()=>C.copyShifts(e,'2027-02-21','2027-02-21','2027-03-05',true,persons,randomUUID),/אחרי סוף האירוע/);
 const inactive=persons.map(p=>p.id==='one'?{...p,lifeStatus:'גר בחו"ל'}:p);assert.throws(()=>C.copyShifts(e,'2027-02-21','2027-02-21','2027-02-23',true,inactive,randomUUID),/פעיל/);
 assert.equal(C.copyShifts(e,'2027-02-21','2027-02-21','2027-02-23',false,inactive,randomUUID).records.length,2);
 const dst=event({start:'2027-03-20',end:'2027-04-10',taskShifts:[shift({date:'2027-03-25'})]});assert.equal(C.copyShifts(dst,'2027-03-25','2027-03-25','2027-03-26',true,persons,randomUUID).records[0].startTime,'08:00');
});
test('xlsx roundtrip is a real editable RTL workbook; import matches exact cards, completes blanks and rejects malformed or formula cells',async()=>{
 const book=await P.workbook(ExcelJS,[persons[0]]),buffer=await book.xlsx.writeBuffer();const loaded=new ExcelJS.Workbook();await loaded.xlsx.load(buffer);const sheet=loaded.getWorksheet('השלמת פרטים');assert.equal(sheet.rowCount,2);assert.equal(sheet.views[0].rightToLeft,true);const headers=sheet.getRow(1).values;const column=key=>headers.indexOf(P.fields.find(f=>f.key===key).label);
 sheet.getRow(2).getCell(column('identity')).value='000000018';sheet.getRow(2).getCell(column('vehicleNumber')).value='12345678';sheet.getRow(2).getCell(column('phone')).value='0549999999';
 let plan=P.plan(P.readWorkbook(loaded),[persons[0]]);assert.equal(plan.issues.length,0);assert.deepEqual(plan.updates[0].patch,{identity:'000000018',vehicleNumber:'12345678'});assert.equal(plan.ignored,1);assert.ok(!('unit' in plan.updates[0].patch));
 assert.ok(P.plan([{id:'outside',name:persons[2].name,number:persons[2].number,phone:'0540000002'}],[persons[0]]).issues.length);
 assert.ok(P.plan([{id:'one',name:'לא תואם',number:'1000001',identity:'000000018'}],[persons[0]]).issues.length);
 assert.ok(P.plan([{id:'one',name:persons[0].name,number:'1000001',identity:'123456789'}],[persons[0]]).issues.length);
 const raw={id:'two',name:persons[1].name,number:'1000002',phone:549000001};assert.equal(P.plan([raw],persons).updates[0].patch.phone,'0549000001');assert.ok(P.plan([raw,raw],persons).issues.length);
 sheet.getRow(2).getCell(column('identity')).value={formula:'1+1',result:2};assert.throws(()=>P.readWorkbook(loaded),/נוסחאות/);
 assert.ok(!P.requestText(persons[0]).includes(persons[0].phone));assert.match(P.requestText(persons[0]),/אין צורך להיכנס/);
 const noPartner=P.missing({marital:'רווק/ה'});assert.ok(!noPartner.some(f=>f.key==='partner'));assert.ok(P.missing({marital:'נשוי/אה'}).some(f=>f.key==='partner'));
});
test('blank-only completion is enforced atomically by the real API with roles, scope, stale versions and retry safety',async()=>{
 const db=await setup();try{
  const data=await readData(db,commander),p=data.people.find(p=>p.id==='one'),two=data.people.find(p=>p.id==='two');const changes=[{kind:'people',data:{...p,identity:'000000018'},version:p._version}];const op={operationId:randomUUID(),completion:true,changes};
  const res=response();await dataHandler({method:'POST',headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},body:op},res,{db,session:async()=>({user:commander})});assert.equal(res.statusCode,200);assert.equal(res.body.people.find(p=>p.id==='one').identity,'000000018');await mutateData(db,commander,op);
  await assert.rejects(mutate(db,commander,[{kind:'people',data:{...p,address:'כתובת'},version:p._version}],{completion:true}),e=>e.status===409);
  const current=(await readData(db,commander)).people.find(p=>p.id==='one');await assert.rejects(mutate(db,commander,[{kind:'people',data:{...current,phone:'0540000002'},version:current._version},{kind:'people',data:{...two,address:'כתובת'},version:two._version}],{completion:true}),/רק פרטים חסרים/);assert.equal((await readData(db,commander)).people.find(p=>p.id==='two').address,undefined);
  await assert.rejects(mutate(db,{role:'logistics',unit:'a',email:'log@example.com'},[{kind:'people',data:{...two,address:'כתובת'},version:two._version}],{completion:true}),e=>e.status===403);
  const outsider=(await readData(db,admin)).people.find(p=>p.id==='outside');await assert.rejects(mutate(db,commander,[{kind:'people',data:{...outsider,address:'כתובת'},version:outsider._version}],{completion:true}),e=>e.status===403);
  await assert.rejects(mutate(db,commander,[{kind:'people',data:two,version:two._version,deleted:true}],{completion:true}),e=>e.status===403);
 }finally{await db.close();}
});
async function browser(db,actor=commander){
 const dom=new JSDOM(readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://soliders.vercel.app/',runScripts:'outside-only'}),w=dom.window;w.structuredClone=structuredClone;w.ExcelJS=ExcelJS;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.fetch=async(url,options={})=>{assert.equal(url,'/api/data');const res=response();await dataHandler({method:options.body?'POST':'GET',headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},body:options.body},res,{db,session:async()=>({user:actor})});return {ok:res.statusCode<400,status:res.statusCode,json:async()=>res.body};};
 const source=['event-tasks.js','commander-tools.js','profile-completion.js','app.js'].map(p=>readFileSync(new URL('../dist/'+p,import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'')).join('\n');vm.runInContext(source+'\ncurrentUser='+JSON.stringify(actor)+';',dom.getInternalVMContext());w.__data=await readData(db,actor);w.eval('applyData(__data);render()');return dom;
}
async function wait(check){for(let i=0;i<500;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}assert.fail('UI did not complete');}
async function submit(w){const form=w.document.querySelector('dialog form');form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(()=>!w.document.getElementById('modal').open||!w.document.querySelector('dialog form')||form!==w.document.querySelector('dialog form')||(!form.querySelector('[type="submit"]').disabled&&form.querySelector('[role="alert"]')?.hidden===false));}
function change(w,input,value){input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));}
test('commander UI shows the selected day, previews then persists copies, and imports a filled xlsx only after review',async()=>{
 const db=await setup(),dom=await browser(db),w=dom.window;try{
  w.location.hash='daily';w.eval("dailyView={date:'2027-02-21',time:'09:00'};render()");assert.match(w.document.getElementById('view').textContent,/חייל ראשון/);change(w,w.document.getElementById('dailyTime'),'16:00');assert.match(w.document.getElementById('view').textContent,/ללא שיבוץ/);
  w.eval('taskBoard(state.events[0])');w.document.querySelector('[data-action="taskDuplicate"]').click();let f=w.document.querySelector('form');f.elements.from.value='2027-02-21';f.elements.to.value='2027-02-21';f.elements.target.value='2027-02-22';await submit(w);assert.match(w.document.querySelector('dialog').textContent,/אישור שכפול/);assert.equal((await readData(db,commander)).events[0].taskShifts.length,1);await submit(w);assert.equal((await readData(db,commander)).events[0].taskShifts.length,2);
  w.document.getElementById('modal').close();w.location.hash='completion';w.eval('render()');assert.match(w.document.getElementById('view').textContent,/אין צורך|בלי כניסת/);assert.ok(!w.document.getElementById('view').textContent.includes('חייל אחר'));
  let copied='';Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text;}}});w.document.querySelector('[data-action="completionRequest"]').click();await wait(()=>copied.length>0);assert.match(copied,/אין צורך להיכנס/);
  const book=await P.workbook(ExcelJS,[persons[1]]),sheet=book.getWorksheet('השלמת פרטים');sheet.getRow(2).getCell('phone').value='0540000002';const buffer=await book.xlsx.writeBuffer();w.eval('completionImportForm()');f=w.document.querySelector('form');Object.defineProperty(f.elements.file,'files',{value:[{name:'filled.xlsx',size:buffer.length,arrayBuffer:async()=>buffer}]});await submit(w);assert.match(w.document.querySelector('dialog').textContent,/0540000002/);assert.equal((await readData(db,commander)).people.find(p=>p.id==='two').phone,undefined);await submit(w);assert.equal((await readData(db,commander)).people.find(p=>p.id==='two').phone,'0540000002');
 }finally{w.close();await db.close();}
});
test('logistics UI does not expose completion or scheduling mutations',async()=>{
 const db=await setup(),dom=await browser(db,{role:'logistics',unit:'a',email:'log@example.com'}),w=dom.window;try{w.location.hash='completion';w.eval('render()');assert.ok(!w.document.querySelector('a[href="#completion"]'));w.eval('taskBoard(state.events[0])');assert.equal(w.document.querySelector('[data-action="taskDuplicate"]'),null);}finally{w.close();await db.close();}
});
