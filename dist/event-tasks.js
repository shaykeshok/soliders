/* Civil dates and local clock times are interpreted in Asia/Jerusalem.
   Endpoints are exclusive: adjacent shifts do not overlap. */
(function(root){
 'use strict';
 const datePattern=/^\d{4}-\d{2}-\d{2}$/;
 const timePattern=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
 const validDate=value=>typeof value==='string'&&datePattern.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
 const day=value=>Math.floor(Date.parse(value+'T00:00:00Z')/86400000);
 const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3));
 const nextDate=value=>new Date((day(value)+1)*86400000).toISOString().slice(0,10);
 const isActive=person=>String(person?.lifeStatus||'').trim()==='פעיל';
 function datesBetween(start,end){
  if(!validDate(start)||!validDate(end)||end<start)throw new Error('יש לבחור טווח תאריכים תקין');
  const count=day(end)-day(start)+1;if(count>366)throw new Error('ניתן להגדיר עד 366 ימים בכל שיבוץ');
  return Array.from({length:count},(_,i)=>new Date((day(start)+i)*86400000).toISOString().slice(0,10));
 }
 function interval(shift){
  const start=day(shift.date)*1440;
  return shift.allDay?[start,start+1440]:[start+minutes(shift.startTime),start+minutes(shift.endTime)+(shift.nextDay?1440:0)];
 }
 const overlaps=(a,b)=>a[0]<b[1]&&b[0]<a[1];
 function validate(event,persons,previous={}){
  if(!Array.isArray(event.tasks||[])||!Array.isArray(event.taskShifts||[]))throw new Error('רשימת המשימות אינה תקינה');
  const tasks=event.tasks||[],shifts=event.taskShifts||[];
  if(tasks.length>100||shifts.length>5000)throw new Error('כמות המשימות או השיבוצים חורגת מהמותר');
  const taskIds=new Set(),names=new Set(),shiftIds=new Set(),windows=new Set();
  for(const task of tasks){
   if(typeof task.id!=='string'||!task.id||task.id.length>100||taskIds.has(task.id)||typeof task.name!=='string'||!task.name.trim()||task.name.length>150|| (task.archived!=null&&typeof task.archived!=='boolean'))throw new Error('פרטי משימה לא תקינים או מזהה כפול');
   const normalized=task.name.trim().toLocaleLowerCase();if(names.has(normalized))throw new Error('כבר קיימת באירוע משימה בשם הזה');names.add(normalized);taskIds.add(task.id);
  }
  for(const shift of shifts){
   const task=tasks.find(t=>t.id===shift.taskId),old=(previous.taskShifts||[]).find(s=>s.id===shift.id);
   if(typeof shift.id!=='string'||!shift.id||shift.id.length>100||shiftIds.has(shift.id)||!task||typeof shift.seriesId!=='string'||!shift.seriesId||shift.seriesId.length>100)throw new Error('פרטי שיבוץ לא תקינים');shiftIds.add(shift.id);
   if(task.archived&&(!old||old.taskId!==shift.taskId))throw new Error('לא ניתן להוסיף שיבוץ חדש למשימה שבארכיון');
   if(!validDate(shift.date)||shift.date<event.start||shift.date>event.end||typeof shift.allDay!=='boolean'||typeof shift.nextDay!=='boolean')throw new Error('תאריך השיבוץ חייב להיות בתוך תאריכי האירוע');
   if(!shift.allDay&&(!timePattern.test(shift.startTime||'')||!timePattern.test(shift.endTime||'')))throw new Error('יש להזין שעות התחלה וסיום תקינות');
   const span=interval(shift);if(span[1]<=span[0]||span[1]-span[0]>1440)throw new Error('שעת הסיום חייבת להיות אחרי ההתחלה. למשמרת לילה יש לסמן סיום ביום הבא');
   if(span[1]>(day(event.end)+1)*1440)throw new Error('המשמרת מסתיימת אחרי סוף האירוע');
   const window=JSON.stringify([shift.taskId,...span]);if(windows.has(window))throw new Error('כבר קיים שיבוץ למשימה באותו תאריך ובאותן שעות');windows.add(window);
   if(!Array.isArray(shift.people)||new Set(shift.people).size!==shift.people.length||shift.people.some(id=>typeof id!=='string'||!event.people.includes(id)||!persons.some(p=>p.id===id)))throw new Error('ניתן לשבץ רק משתתפים הרשומים לאירוע. יש לטפל בשיבוצים לפני הסרת משתתף');
   for(const id of shift.people)if(!old?.people.includes(id)&&!isActive(persons.find(p=>p.id===id)))throw new Error('ניתן להוסיף לשיבוץ רק חיילים בסטטוס פעיל');
   if(shift.note!=null&&(typeof shift.note!=='string'||shift.note.length>2000))throw new Error('הערת השיבוץ ארוכה מדי');
  }
 }
 function conflicts(event){
  const shifts=event.taskShifts||[],warnings=[];
  for(let i=0;i<shifts.length;i++){
   const a=shifts[i],span=interval(a);
   for(let j=i+1;j<shifts.length;j++){
    const b=shifts[j];if(!overlaps(span,interval(b)))continue;
    const ids=a.people.filter(id=>b.people.includes(id));if(!ids.length)continue;
    warnings.push({kind:'shift',people:ids,taskIds:[a.taskId,b.taskId],date:a.date,key:JSON.stringify(['shift',...[a,b].map(s=>JSON.stringify([s.id,s.taskId,...interval(s)])).sort(),[...ids].sort()])});
   }
   for(const leave of event.leaves||[]){
    if(!a.people.includes(leave.person))continue;
    const leaveSpan=[day(leave.out)*1440+(timePattern.test(leave.outTime||'')?minutes(leave.outTime):0),day(leave.back)*1440+(timePattern.test(leave.backTime||'')?minutes(leave.backTime):1440)];
    if(overlaps(span,leaveSpan))warnings.push({kind:'leave',people:[leave.person],taskIds:[a.taskId],date:a.date,key:JSON.stringify(['leave',a.id,a.taskId,...span,leave.person,...leaveSpan])});
   }
  }
  return warnings;
 }
 function warningText(warning,persons,tasks){
  const names=warning.people.map(id=>persons.find(p=>p.id===id)?.name||'משתתף').join(', ');
  const taskNames=warning.taskIds.map(id=>tasks.find(t=>t.id===id)?.name||'משימה').join(' / ');
  return warning.date.split('-').reverse().join('/')+' — '+names+': '+(warning.kind==='leave'?'שיבוץ חופף ליציאה':'שיבוצים חופפים')+' ('+taskNames+')';
 }
 function forDay(event,date,taskId='',shiftId=''){
  if(!validDate(date))return [];
  const span=[day(date)*1440,(day(date)+1)*1440];
  return (event.taskShifts||[]).filter(s=>(!taskId||s.taskId===taskId)&&(!shiftId||s.id===shiftId)&&overlaps(interval(s),span)).sort((a,b)=>interval(a)[0]-interval(b)[0]||a.id.localeCompare(b.id));
 }
 function timeLabel(shift){return shift.allDay?'יום מלא':shift.startTime+'–'+shift.endTime+(shift.nextDay?' (סיום ביום הבא)':'');}
 function rosterText(event,date,taskId,shiftId,persons){
  const shifts=forDay(event,date,taskId,shiftId);if(!shifts.length)throw new Error('אין שיבוצים לבחירה הזו');
  const line=value=>String(value??'').trim().replace(/[\r\n]+/g,' ');
  const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone:'Asia/Jerusalem'}).format(new Date(date+'T12:00:00Z'));
  const unique=new Set();const blocks=shifts.map(shift=>{
   const task=(event.tasks||[]).find(t=>t.id===shift.taskId);
   const people=persons.filter(p=>shift.people.includes(p.id)).sort((a,b)=>a.name.localeCompare(b.name,'he'));
   people.forEach(p=>unique.add(p.id));
   return ['משימה: '+line(task?.name||'משימה'),'תאריך תחילת המשמרת: '+shift.date.split('-').reverse().join('/'),'שעות: '+timeLabel(shift),'','שם מלא | מספר אישי',...(people.length?people.map(p=>line(p.name)+' | '+(line(p.number)||'לא הוזן')):['ללא משתתפים משובצים']),'','סה״כ במשמרת: '+people.length].join('\n');
  });
  return ['שבצ״ק — '+line(event.name),weekday+' | '+date.split('-').reverse().join('/'),'כל השעות לפי שעון ישראל','',blocks.join('\n\n────────\n\n'),'','סה״כ חיילים ייחודיים: '+unique.size].join('\n');
 }
 root.EventTasks=Object.freeze({validDate,nextDate,datesBetween,interval,overlaps,validate,conflicts,warningText,forDay,timeLabel,rosterText});
})(globalThis);
