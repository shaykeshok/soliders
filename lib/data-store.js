import '../dist/profile-completion.js';
import {EventTasks,recordTaskHistory} from './event-tasks.js';
import { transaction } from './database.js';
export class DataError extends Error { constructor(message,status=400){super(message);this.status=status;} }
const fail=(message,status)=>{throw new DataError(message,status);};
const clean=value=>{const copy=structuredClone(value);delete copy._version;return copy;};
const kinds=['people','events','stock','users','catalogs'];
export async function readData(db,user){
 const {rows}=await db.query('SELECT kind,data,version FROM app_records WHERE NOT deleted ORDER BY kind,id');
 const units=rows.filter(r=>r.kind==='units').map(r=>r.data);
 const scope=(root,target)=>{const seen=new Set();for(let u=target;u&&!seen.has(u);u=units.find(x=>x.id===u)?.parent){if(u===root)return true;seen.add(u);}return false;};
 const allowed=unit=>user.role==='admin'||scope(user.unit,unit);
 const result={units,people:[],events:[],stock:[],users:[],catalogs:[],selfPerson:rows.find(r=>r.kind==='users'&&r.data.email===user.email)?.data.person||null};
 for(const row of rows){const d={...row.data,_version:row.version};
  if(row.kind==='people'&&(user.role==='member'?d.id===user.person:allowed(d.unit)))result.people.push(d);
  if(row.kind==='stock'&&user.role!=='member'&&allowed(d.unit))result.stock.push(d);
  if(row.kind==='catalogs')result.catalogs.push(d);
  if(row.kind==='users'&&user.role==='admin')result.users.push(d);
 }
 const ids=new Set(result.people.map(p=>p.id));
 for(const row of rows.filter(r=>r.kind==='events')){const d={...row.data,_version:row.version};
  if(user.role==='member'?d.people.includes(user.person):allowed(d.unit)||scope(d.unit,user.unit)){
   d.people=d.people.filter(id=>ids.has(id));d.leaves=d.leaves.filter(l=>ids.has(l.person));
   d.taskShifts=(d.taskShifts||[]).map(shift=>({...shift,people:shift.people.filter(id=>ids.has(id))}));
   if(user.role==='member')d.taskShifts=d.taskShifts.filter(shift=>shift.people.includes(user.person));
   d.tasks=(d.tasks||[]).filter(task=>user.role!=='member'||d.taskShifts.some(shift=>shift.taskId===task.id));
   result.events.push(d);
  }
 }
 result.revision=Number((await db.query('SELECT revision FROM app_clock WHERE id=1')).rows[0].revision);
 return result;
}
export async function mutateData(db,user,input){
 if(!input||!Array.isArray(input.changes)||input.changes.length>5000||!/^[-\w]{10,100}$/.test(input.operationId||''))fail('בקשה לא תקינה');
 return transaction(db,async tx=>{
  await tx.query('SELECT revision FROM app_clock WHERE id=1 FOR UPDATE');
  const operation=await tx.query('SELECT actor,request_hash FROM app_operations WHERE id=$1',[input.operationId]);
  const hash=JSON.stringify({import:Boolean(input.import),changes:input.changes,selfProfile:Boolean(input.selfProfile),selfLink:input.selfLink||null,completion:Boolean(input.completion)});
  if(operation.rows.length){if(operation.rows[0].actor!==user.email||operation.rows[0].request_hash!==hash)fail('פעולה כפולה לא תקינה',409);return readData(tx,user);}
  const {rows}=await tx.query('SELECT * FROM app_records');
  const units=rows.filter(r=>r.kind==='units'&&!r.deleted).map(r=>r.data);
  const scope=(root,target)=>{for(let u=target;u;u=units.find(x=>x.id===u)?.parent)if(u===root)return true;return false;};
  const allowed=(kind,d)=>['users','catalogs'].includes(kind)?user.role==='admin':(kind==='stock'?['admin','command','logistics']:['admin','command']).includes(user.role)&&(user.role==='admin'||scope(user.unit,d.unit));
  const all=new Map(rows.map(r=>[r.kind+':'+r.id,r]));const pending=[];const seen=new Set();let skipped=0;
  const own=all.get('users:'+user.email);
  const selfMode=Boolean(input.selfProfile||input.selfLink);
  let selfId=null;
  if(selfMode){
   if(input.import||!own||own.deleted||!['admin','command','logistics'].includes(user.role))fail('אין הרשאה לעדכון פרופיל',403);
   if(input.selfLink){
    if(input.selfProfile||input.changes.length||typeof input.selfLink!=='string')fail('בקשת שיוך לא תקינה');
    selfId=input.selfLink;
    const target=all.get('people:'+selfId);
    if(!target||target.deleted||(user.role!=='admin'&&!scope(user.unit,target.data.unit)))fail('כרטיס החייל אינו במסגרת שלך',403);
   }else{
    if(input.changes.length!==1||input.changes[0].kind!=='people'||input.changes[0].deleted)fail('בקשת פרופיל לא תקינה');
    const d=input.changes[0].data;if(!d||typeof d.id!=='string')fail('כרטיס חייל לא תקין');selfId=d.id;
    const previous=all.get('people:'+selfId);
    if(own.data.person&&own.data.person!==selfId)fail('החשבון כבר משויך לכרטיס חייל אחר',409);
    if(previous&&!own.data.person)fail('הכרטיס כבר קיים. יש לבחור שיוך לכרטיס קיים',409);
    if(previous&&d.unit!==previous.data.unit)fail('לשינוי המסגרת יש לפנות למנהל המערכת',403);
    if(!previous&&user.role!=='admin'&&d.unit!==user.unit)fail('יש לבחור את המסגרת שלך',403);
   }
   if(own.data.person&&own.data.person!==selfId)fail('החשבון כבר משויך לכרטיס אחר',409);
   if([...all.values()].some(r=>r.kind==='users'&&!r.deleted&&r.id!==own.id&&r.data.person===selfId))fail('כרטיס החייל משויך לחשבון אחר',409);
  }

  for(const change of input.changes){
   const {kind}=change;const data=clean(change.data||{});const key=kind+':'+data.id;
   if(!kinds.includes(kind)||typeof data.id!=='string'||!data.id||data.id.length>150||seen.has(key))fail('רשומה לא תקינה');seen.add(key);
   const old=all.get(key);
   if(input.import&&['users','catalogs'].includes(kind)){skipped++;continue;}
   if(!selfMode&&((old&&!allowed(kind,old.data))||(!change.deleted&&!allowed(kind,data)))){if(input.import){skipped++;continue;}fail('אין הרשאה לשינוי במסגרת הזו',403);}
   if(input.import&&old&&(old.import_source!=='loan-roster'||old.deleted)){skipped++;continue;}
   if(!input.import&&(old?old.deleted||old.version!==change.version:change.version!=null))fail('הרשומה עודכנה על ידי משתמש אחר. סגרו את החלון ורעננו לפני ניסיון נוסף.',409);
   if(input.completion){
    if(input.import||selfMode||kind!=='people'||!old||old.deleted||change.deleted)fail('קליטת פרטים יכולה לעדכן רק חיילים קיימים',403);
    try{globalThis.ProfileCompletion.validateCompletion(old.data,data);}catch(error){fail(error.message);}
   }
   if(input.import&&old?.import_source==='loan-roster'){data.name=old.data.name;data.unit=old.data.unit;}
   if(!change.deleted){
    if(typeof data.name!=='string'||!data.name.trim()||data.name.length>200)fail('יש להזין שם תקין');
    if(['people','events','stock'].includes(kind)&&!units.some(u=>u.id===data.unit))fail('מסגרת לא תקינה');
    if(kind==='people'){
     for(const key of ['mortarRole','mobilityRole','pakal'])if(data[key]!=null&&(typeof data[key]!=='string'||data[key].length>200))fail('תפקיד או פק״ל אינם תקינים');
     if(data.children&&!Array.isArray(data.children))fail('פרטי ילדים לא תקינים');
     if(data.weaponType&&!['מיקרו תבור','M4'].includes(data.weaponType))fail('סוג נשק לא תקין');
     if(data.weaponSide&&!['ימין','שמאל'].includes(data.weaponSide))fail('צד נשק לא תקין');
    }
    if(kind==='stock'&&(!Number.isSafeInteger(data.qty)||data.qty<0||!Number.isSafeInteger(data.min)||data.min<0))fail('כמות לא תקינה');
    if(kind==='catalogs'){if(!['licenses','courses','qualifications','lifeStatuses'].includes(data.category))fail('סוג רשימה לא תקין');data.normalizedName=data.name.trim().toLocaleLowerCase();}
    if(kind==='users'){
     data.email=String(data.email||'').trim().toLowerCase();
     if(data.id!==data.email||!/^\S+@\S+\.\S+$/.test(data.email)||!['admin','command','logistics','member'].includes(data.role)||(data.role!=='admin'&&!units.some(u=>u.id===data.unit)))fail('פרטי משתמש לא תקינים');
    }
   }
   if(kind==='users'&&data.id===user.email&&(change.deleted||data.role!=='admin'))fail('לא ניתן להסיר את הרשאת האדמין של החשבון הפעיל');
   const record={kind,id:data.id,unit_id:data.unit||null,data,version:(old?.version||0)+1,deleted:Boolean(change.deleted)};
   all.set(key,record);pending.push(record);
  }
  if(selfMode){const linked={...own,data:{...own.data,person:selfId},version:own.version+1};all.set('users:'+own.id,linked);pending.push(linked);}
  const persons=[...all.values()].filter(r=>r.kind==='people'&&!r.deleted);
  for(const r of pending.filter(r=>r.kind==='people'&&!r.deleted)){
   const status=r.data.lifeStatus;
   if(status!=null&&(typeof status!=='string'||status.length>200))fail('סטטוס מילואים לא תקין');
   const previous=rows.find(p=>p.kind==='people'&&p.id===r.id)?.data.lifeStatus;
   if(status&&status!==previous&&![...all.values()].some(c=>c.kind==='catalogs'&&!c.deleted&&c.data.category==='lifeStatuses'&&c.data.name===status))fail('יש לבחור סטטוס מילואים מתוך הרשימה שהגדיר האדמין');
  }
  for(const r of pending.filter(r=>r.kind==='events'&&!r.deleted)){
   const d=r.data;const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
   if(!validDate(d.start)||!validDate(d.end)||d.start>d.end||!Array.isArray(d.people)||!Array.isArray(d.leaves))fail('תאריכי אירוע או משתתפים לא תקינים');
   if(d.people.some(id=>!persons.some(p=>p.id===id&&scope(d.unit,p.data.unit))))fail('משתתף אינו במסגרת האירוע');
   const previousParticipants=rows.find(old=>old.kind==='events'&&old.id===r.id&&!old.deleted)?.data.people||[];
   if(d.people.some(id=>!previousParticipants.includes(id)&&!persons.some(p=>p.id===id&&String(p.data.lifeStatus||'').trim()==='פעיל')))fail('ניתן להוסיף לאירוע רק חיילים בסטטוס פעיל');
   if(d.leaves.some(l=>!d.people.includes(l.person)||!validDate(l.out)||!validDate(l.back)||l.out<d.start||l.back>d.end||l.back<l.out||(l.out===l.back&&l.outTime&&l.backTime&&l.outTime>l.backTime)))fail('יציאה מחוץ לתאריכי האירוע');
   if(d.leaves.some(l=>l.reason!=null&&(typeof l.reason!=='string'||l.reason.length>500)))fail('סיבת היציאה חייבת להיות טקסט באורך של עד 500 תווים');
   for(const leave of d.leaves)if(typeof leave.reason==='string')leave.reason=leave.reason.trim();
   const previous=rows.find(old=>old.kind==='events'&&old.id===r.id&&!old.deleted)?.data||{};
   try{EventTasks.validate(d,persons.map(p=>p.data),previous);}catch(error){fail(error.message);}
   const oldConflicts=new Set(EventTasks.conflicts(previous).map(w=>w.key));
   const warnings=EventTasks.conflicts(d).filter(w=>!oldConflicts.has(w.key));
   if(warnings.length&&!input.confirmTaskWarnings){const error=new DataError('נמצאו חפיפות בשיבוץ. נדרש אישור מפורש כדי לשמור.',409);error.taskWarnings=warnings.map(w=>EventTasks.warningText(w,persons.map(p=>p.data),d.tasks||[]));throw error;}
  }
  for(const r of [...all.values()].filter(r=>r.kind==='users'&&!r.deleted&&r.data.role==='member'))if(!persons.some(p=>p.id===r.data.person&&p.data.unit===r.data.unit)){
   const deletedPerson=pending.some(p=>p.kind==='people'&&p.id===r.data.person);
   if(deletedPerson){const person=persons.find(p=>p.id===r.data.person);r.deleted=!person;if(person){r.data.unit=person.data.unit;r.unit_id=person.data.unit;}r.version++;pending.push(r);}else fail('יש לבחור חייל משויך למשתמש');
  }
  const linkedPeople=new Set();
  for(const r of [...all.values()].filter(r=>r.kind==='users'&&!r.deleted&&r.data.person)){
   const person=persons.find(p=>p.id===r.data.person);
   if(!person&&pending.some(p=>p.kind==='people'&&p.id===r.data.person&&p.deleted))continue;
   if(!person||(r.data.role!=='admin'&&!scope(r.data.unit,person.data.unit)))fail('כרטיס החייל המשויך אינו במסגרת המשתמש');
   if(linkedPeople.has(r.data.person))fail('כרטיס החייל כבר משויך לחשבון אחר',409);
   linkedPeople.add(r.data.person);
  }
  for(const r of [...all.values()].filter(r=>r.kind==='users'&&!r.deleted&&r.data.role!=='member'&&r.data.person)){
   if(pending.some(p=>p.kind==='people'&&p.id===r.data.person&&p.deleted)){r.data={...r.data};delete r.data.person;r.version++;if(!pending.includes(r))pending.push(r);}
  }
  for(const r of pending){
   if(r.kind==='events')await recordTaskHistory(tx,rows.find(old=>old.kind==='events'&&old.id===r.id)?.data,r.deleted?null:r.data,user,r.deleted?'delete-event':'edit');
   await tx.query(`INSERT INTO app_records(kind,id,unit_id,data,version,deleted) VALUES($1,$2,$3,$4::jsonb,$5,$6)
    ON CONFLICT(kind,id) DO UPDATE SET unit_id=EXCLUDED.unit_id,data=EXCLUDED.data,version=EXCLUDED.version,deleted=EXCLUDED.deleted,import_source=NULL`,[r.kind,r.id,r.unit_id,JSON.stringify(r.data),r.version,r.deleted]);
   if(r.kind==='people'){
    await tx.query(`INSERT INTO loan_team_members(id,unit_id,name,active) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET unit_id=EXCLUDED.unit_id,name=EXCLUDED.name,active=EXCLUDED.active`,[r.id,r.data.unit,r.data.name,!r.deleted]);
    // Remove stale participant references in events outside the user's current view as well.
    for(const event of [...all.values()].filter(e=>e.kind==='events'&&!e.deleted&&e.data.people.includes(r.id)&& (r.deleted||!scope(e.data.unit,r.data.unit)))){
     const before=structuredClone(event.data);
     event.data.taskShifts=(event.data.taskShifts||[]).map(shift=>({...shift,people:shift.people.filter(id=>id!==r.id)}));
     event.data.people=event.data.people.filter(id=>id!==r.id);event.data.leaves=event.data.leaves.filter(l=>l.person!==r.id);
     await recordTaskHistory(tx,before,event.data,user,'remove-person');
     await tx.query("UPDATE app_records SET data=$1::jsonb,version=version+1 WHERE kind='events' AND id=$2",[JSON.stringify(event.data),event.id]);
    }
   }
  }
  await tx.query('UPDATE app_clock SET revision=revision+1 WHERE id=1');
  await tx.query('INSERT INTO app_operations(id,actor,request_hash,result) VALUES($1,$2,$3,$4::jsonb)',[input.operationId,user.email,hash,JSON.stringify({skipped})]);
  return {...await readData(tx,user),imported:pending.length,skipped};
 });
}


