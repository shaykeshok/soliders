import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {JSDOM} from 'jsdom';
import {readData} from '../lib/data-store.js';
import {leaveReportModel,leaveReportHtml,renderLeaveReport,unitContains} from '../lib/leave-report.js';
import handler from '../api/event-leaves-pdf.js';
import {app,admin,command,mutate,response,click,wait} from './helpers/browser.js';
const people=[{id:'one',name:'חייל ראשון',identity:'987654321',phone:'0549999999'},{id:'outside',name:'חייל במסגרת אחרת'}];
const event={id:'report-event',name:'אימון בדיקה',unit:'c',start:'2027-02-21',end:'2027-02-25',people:['one','outside'],leaves:[{id:'l2',person:'one',out:'2027-02-24',back:'2027-02-25'},{id:'foreign',person:'outside',out:'2027-02-22',outTime:'12:00',back:'2027-02-23',backTime:'08:00'},{id:'l1',person:'one',out:'2027-02-21',outTime:'16:30',back:'2027-02-22',backTime:'09:00'}]};
const now=new Date('2026-12-31T22:30:00Z');
function request(id=event.id,method='GET'){return {method,headers:{},query:{event:id}};}
test('report model uses Israel issue date, preserves multiple departures, sorts chronologically and excludes unauthorized and unrelated personal fields',async()=>{
 const m=leaveReportModel(event,[people[0]],'מחלקה לדוגמה',now);assert.equal(m.title,'אימון בדיקה');assert.equal(m.issuedDate,'01.01.2027');assert.equal(m.issuedTime,'00:30');assert.equal(m.rows.length,2);assert.equal(m.rows[0].out.time,'16:30');assert.equal(m.rows[0].back.date,'22/02/2027');assert.equal(m.rows[1].out.time,'לא צוינה שעה');assert.ok(m.filename.endsWith('2027-01-01.pdf'));
 const html=await leaveReportHtml(m);assert.match(html,/dir="rtl"/);assert.ok(!html.includes(people[1].name));assert.ok(!html.includes(people[0].identity));assert.ok(!html.includes(people[0].phone));assert.match(html,/תאריך הפקת הדוח/);assert.match(html,/מתי יוצא/);assert.match(html,/מתי חוזר/);
 const hostile=leaveReportModel({...event,name:'<script>bad()</script>',leaves:[event.leaves[2]]},[{...people[0],name:'<img onerror="bad()">'}],'מסגרת',now);const safe=await leaveReportHtml(hostile);assert.ok(!safe.includes('<script>'));assert.ok(!safe.includes('<img'));assert.match(safe,/&lt;script&gt;/);
 assert.throws(()=>leaveReportModel({...event,start:'2027-02-30'},people,'מסגרת',now),/INVALID_REPORT_DATE/);
});
test('PDF endpoint applies real DB scope for commanders/logistics/admins, uses a downloadable filename and never mutates events',async()=>{
 const a=await app(),{db}=a;try{
  await mutate(db,admin,[{kind:'events',data:{...event,people:[...event.people,'two']}}]);
  const inactive=(await db.query("SELECT data,version FROM app_records WHERE kind='people' AND id='two'")).rows[0];await mutate(db,command,[{kind:'people',data:{...inactive.data,lifeStatus:'גר בחו\"ל'},version:inactive.version}]);let before=(await db.query("SELECT version FROM app_records WHERE kind='events' AND id=$1",[event.id])).rows[0].version;
  for(const actor of [command,{...command,role:'logistics'},admin]){
   let captured;const res=response();await handler(request(),res,{db,session:async()=>({user:actor}),now:()=>now,renderPdf:async model=>{captured=model;return Buffer.from('%PDF-1.7\nsynthetic');}});
   assert.equal(res.statusCode,200);assert.equal(res.headers['Content-Type'],'application/pdf');assert.match(res.headers['Cache-Control'],/no-store/);assert.match(res.headers['Content-Disposition'],/attachment; filename=/);assert.match(res.headers['Content-Disposition'],/filename\*=UTF-8''/);assert.equal(captured.rows.length,actor.role==='admin'?3:2);assert.equal(captured.attendees.length,actor.role==='admin'?3:2);assert.ok(captured.attendees.includes('ברק בדיקה'));assert.equal(captured.attendees.includes('חייל במסגרת אחרת'),actor.role==='admin');assert.equal(res.body.subarray(0,5).toString(),'%PDF-');
  }
  assert.equal((await db.query("SELECT version FROM app_records WHERE kind='events' AND id=$1",[event.id])).rows[0].version,before);
 }finally{await a.close();}
});
test('PDF endpoint rejects unauthenticated/member/out-of-scope/invalid requests before rendering and reports rendering outages safely',async()=>{
 const a=await app(),{db}=a;let rendered=0;const renderPdf=async()=>{rendered++;return Buffer.from('%PDF-');};try{
  await mutate(db,admin,[{kind:'events',data:{...event,id:'private',unit:'b',people:['outside'],leaves:[event.leaves[1]]}}]);
  for(const [req,user,status] of [[request(),null,401],[request(),{...command,role:'member',person:'one'},403],[request('private'),command,404],[request('missing'),command,404],[request(['bad']),command,400],[request(''),command,400],[request(event.id,'POST'),command,405]]){
   const res=response();await handler(req,res,{db,session:async()=>user?{user}:null,renderPdf});assert.equal(res.statusCode,status);
  }assert.equal(rendered,0);
  await mutate(db,admin,[{kind:'events',data:event}]);const res=response();await handler(request(),res,{db,session:async()=>({user:command}),renderPdf:async()=>{throw new Error('private browser launch details');}});assert.equal(res.statusCode,503);assert.ok(!res.body.error.includes('private'));
 }finally{await a.close();}
});
test('real packaged Chromium renders valid Hebrew PDFs for short, empty and multipage reports',async()=>{
 const short=leaveReportModel(event,[people[0]],'מחלקה לדוגמה',now);const [pdf,parallel]=await Promise.all([renderLeaveReport(short),renderLeaveReport(short)]);assert.equal((await PDFDocument.load(parallel)).getPageCount(),3);assert.equal(pdf.subarray(0,5).toString(),'%PDF-');let doc=await PDFDocument.load(pdf);assert.equal(doc.getPageCount(),3);assert.ok(Math.abs(doc.getPage(0).getWidth()-595)<2);assert.ok(Math.abs(doc.getPage(0).getHeight()-842)<2);
 const many={...short,attendees:Array.from({length:100},(_,i)=>'משתתף בדיקה '+i+' שם משפחה לדוגמה'),rows:Array.from({length:100},(_,i)=>({...short.rows[0],name:'חייל בדיקה '+i+' בעל שם משפחה ארוך במיוחד כדי לוודא שבירת שורות'}))};const long=await renderLeaveReport(many);doc=await PDFDocument.load(long);assert.ok(doc.getPageCount()>=3);assert.ok(doc.getPageCount()<20);
 const empty={...short,rows:[],attendees:[],nonAttendees:[]};assert.match(await leaveReportHtml(empty),/אין יציאות וחזרות רשומות/);assert.match(await leaveReportHtml(empty),/אין משתתפים רשומים לאירוע/);assert.equal((await PDFDocument.load(await renderLeaveReport(empty))).getPageCount(),3);
});
test('event PDF button downloads a binary response with its Hebrew filename and restores its state on failed/repeated attempts',async()=>{
 const a=await app(),{w,db}=a;try{
  await mutate(db,admin,[{kind:'events',data:event}]);await a.refresh();w.eval('showEvent(state.events[0])');const button=w.document.querySelector('[data-action="eventLeavesPdf"]');assert.ok(button);let download='',blob,requests=0;
  w.URL.createObjectURL=value=>{blob=value;return 'blob:https://soliders.vercel.app/test';};w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){download=this.download;};
  const filename='דוח יציאות וחזרות - אימון.pdf';w.fetch=async url=>{requests++;assert.equal(url,'/api/event-leaves-pdf?event='+event.id);return {ok:true,headers:{get:name=>name==='content-type'?'application/pdf':"attachment; filename*=UTF-8''"+encodeURIComponent(filename)},blob:async()=>new w.Blob(['%PDF-1.7\nsynthetic'],{type:'application/pdf'})};};
  click(w,'eventLeavesPdf');click(w,'eventLeavesPdf');await wait(()=>!button.disabled);assert.equal(requests,1);assert.equal(download,filename);assert.equal(blob.type,'application/pdf');assert.match(w.document.getElementById('toast').textContent,/מוכן להורדה/);
  w.fetch=async()=>({ok:false,json:async()=>({error:'לא ניתן להפיק כרגע'})});click(w,'eventLeavesPdf');await wait(()=>!button.disabled);assert.match(w.document.getElementById('toast').textContent,/לא ניתן להפיק כרגע/);
  download='';w.fetch=async()=>({ok:true,headers:{get:()=> 'text/html'}});click(w,'eventLeavesPdf');await wait(()=>!button.disabled);assert.equal(download,'');assert.match(w.document.getElementById('toast').textContent,/לא התקבל כקובץ PDF/);
 }finally{await a.close();}
});
test('members do not receive the export button even when they can view their own event',async()=>{
 const a=await app({role:'member',unit:'a',person:'one',email:'member@example.com',name:'חייל בדיקה'}),{w,db}=a;try{await mutate(db,admin,[{kind:'events',data:event}]);await a.refresh();w.eval('showEvent(state.events[0])');assert.equal(w.document.querySelector('[data-action="eventLeavesPdf"]'),null);}finally{await a.close();}
});

test('attendee appendix starts on its own page, lists all registered soldiers once alphabetically and includes soldiers without leave',async()=>{
 const extra={id:'arrival',name:'אביב מגיע',lifeStatus:'גר בחו"ל',phone:'0501234567',identity:'123456789'};
 const model=leaveReportModel({...event,people:['one','arrival','one']},[people[0],extra,people[1]],'מחלקה',now);
 assert.deepEqual(model.attendees,['אביב מגיע','חייל ראשון']);assert.equal(model.rows.length,2);
 const html=await leaveReportHtml(model),appendix=html.slice(html.indexOf('<section class="attendee-report"'));
 assert.match(html,/break-before:page/);assert.match(appendix,/מגיעים לאירוע/);assert.match(appendix,/אימון בדיקה/);assert.match(appendix,/תאריך הפקת הדוח/);assert.match(appendix,/אביב מגיע/);assert.match(appendix,/סך הכול 2 משתתפים/);assert.ok(!appendix.includes(extra.phone));assert.ok(!appendix.includes(extra.identity));assert.ok(!appendix.includes(people[1].name));
 const hostile=await leaveReportHtml({...model,attendees:['<img src=x onerror="bad()">']});assert.ok(!hostile.includes('<img'));assert.match(hostile,/&lt;img/);
});


test('non-attendees are the deduplicated complementary event-unit roster, with active status only and no unrelated units',async()=>{
 const units=[{id:'c'},{id:'a',parent:'c'},{id:'b',parent:'c'},{id:'other'},{id:'loop',parent:'loop'}];
 const roster=[{id:'one',name:'זאב מגיע',unit:'a',lifeStatus:'גר בחו"ל'},{id:'two',name:'ברק לא מגיע',unit:'a',lifeStatus:' פעיל '},{id:'inactive',name:'אדם לא מגיע',unit:'a',lifeStatus:'גר בחו"ל'},{id:'unset',name:'ללא סטטוס',unit:'a'},{id:'defense',name:'במשרד הביטחון',unit:'a',lifeStatus:'במשרד הביטחון'},{id:'b',name:'מישהו במחלקה אחרת',unit:'b',lifeStatus:'פעיל'},{id:'foreign',name:'מסגרת אחרת',unit:'other'}];
 const e={...event,unit:'a',people:['one'],leaves:[]};const m=leaveReportModel(e,[...roster,roster[1]],'מחלקה',now,units);
 assert.deepEqual(m.attendees,['זאב מגיע']);assert.deepEqual(m.nonAttendees,['ברק לא מגיע']);assert.equal(m.rows.length,0);
 const dom=new JSDOM(await leaveReportHtml(m));try{const arriving=dom.window.document.querySelector('[data-group="attending"]'),absent=dom.window.document.querySelector('[data-group="not-attending"]');assert.equal(arriving.querySelector('.subtitle').textContent,'מגיעים לאירוע');assert.equal(absent.querySelector('.subtitle').textContent,'לא מגיעים לאירוע');assert.ok(!arriving.textContent.includes('ברק לא מגיע'));assert.ok(!absent.textContent.includes('זאב מגיע'));assert.ok(!absent.textContent.includes('מסגרת אחרת'));assert.ok(!absent.textContent.includes('אדם לא מגיע'));assert.match(absent.textContent,/בסטטוס פעיל/);assert.equal(absent.querySelectorAll('tbody tr').length,1);}finally{dom.window.close();}
 const company=leaveReportModel({...e,unit:'c'},roster,'פלוגה',now,units);assert.ok(company.nonAttendees.includes('מישהו במחלקה אחרת'));assert.ok(!company.nonAttendees.includes('מסגרת אחרת'));
 assert.equal(unitContains('c','a',units),true);assert.equal(unitContains('a','b',units),false);assert.equal(unitContains('missing','loop',units),false);
});
test('API absent list and report frame intersect event hierarchy with viewer scope, including admin/parent/child/logistics views',async()=>{
 const a=await app(),{db}=a;try{
  await mutate(db,admin,[{kind:'people',data:{id:'unrelated',name:'חייל ביחידה נפרדת',unit:'givati-niud',lifeStatus:'פעיל'}},{kind:'events',data:{...event,id:'unit-a',unit:'a',people:['one'],leaves:[]}},{kind:'events',data:{...event,id:'company-c',people:['one','outside'],leaves:[]}}]);
  const units=(await readData(db,admin)).units,company={...command,unit:'c'},other={...command,unit:'b'};
  for(const [id,actor,attending,notAttending,frame] of [['unit-a',admin,1,1,'a'],['unit-a',company,1,1,'a'],['unit-a',command,1,1,'a'],['company-c',admin,2,1,'c'],['company-c',company,2,1,'c'],['company-c',command,1,1,'a'],['company-c',{...command,role:'logistics'},1,1,'a'],['company-c',other,1,0,'b']]){
   let m;const res=response();await handler(request(id),res,{db,session:async()=>({user:actor}),now:()=>now,renderPdf:async model=>{m=model;return Buffer.from('%PDF-');}});assert.equal(res.statusCode,200);assert.equal(m.attendees.length,attending);assert.equal(m.nonAttendees.length,notAttending);assert.ok(!m.nonAttendees.includes('חייל ביחידה נפרדת'));assert.equal(m.unit,units.find(u=>u.id===frame).name);assert.ok(m.nonAttendees.every(name=>!m.attendees.includes(name)));
  }
 }finally{await a.close();}
});
