/* Planning uses Israeli civil dates and wall-clock times, including DST days. */
(function(root){
 'use strict';
 const T=()=>root.EventTasks;
 const minute=(date,time)=>Date.parse(date+'T00:00:00Z')/60000+Number(time.slice(0,2))*60+Number(time.slice(3));
 function israelClock(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute};
 }
 function dailySnapshot(events,people,date,time){
  if(!T().validDate(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw new Error('יש לבחור תאריך ושעה תקינים');
  const point=minute(date,time),available=new Map(people.map(p=>[p.id,p]));
  const current=events.filter(e=>e.start<=date&&date<=e.end);
  const ids=new Set(current.flatMap(e=>e.people).filter(id=>available.has(id)));
  const leaves=current.flatMap(e=>(e.leaves||[]).filter(l=>ids.has(l.person)).map(l=>({...l,eventId:e.id,eventName:e.name})));
  const outsideIds=new Set(leaves.filter(l=>minute(l.out,l.outTime||'00:00')<=point&&point<(l.backTime?minute(l.back,l.backTime):minute(T().nextDate(l.back),'00:00'))).map(l=>l.person));
  const shifts=current.flatMap(e=>T().forDay(e,date).map(s=>({...s,eventId:e.id,eventName:e.name,taskName:(e.tasks||[]).find(t=>t.id===s.taskId)?.name||'משימה',people:s.people.filter(id=>ids.has(id))}))).sort((a,b)=>T().interval(a)[0]-T().interval(b)[0]);
  const onDuty=new Set(shifts.filter(s=>{const [a,b]=T().interval(s);return a<=point&&point<b;}).flatMap(s=>s.people));
  const list=set=>[...set].map(id=>available.get(id)).filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name,'he'));
  return {events:current,participants:list(ids),present:list(new Set([...ids].filter(id=>!outsideIds.has(id)))),outside:list(outsideIds),assigned:list(onDuty),unassigned:list(new Set([...ids].filter(id=>!outsideIds.has(id)&&!onDuty.has(id)))),leaving:leaves.filter(l=>l.out===date),returning:leaves.filter(l=>l.back===date),shifts,unknownTimes:leaves.some(l=>!l.outTime||!l.backTime)};
 }
 function copyShifts(event,from,to,target,includePeople,persons,makeId){
  const dates=T().datesBetween(from,to);if(!T().validDate(target))throw new Error('יש לבחור תאריך יעד תקין');
  if(from<event.start||to>event.end)throw new Error('טווח המקור חייב להיות בתוך האירוע');
  const offset=Date.parse(target)-Date.parse(from),move=date=>new Date(Date.parse(date)+offset).toISOString().slice(0,10);
  if(target<event.start||move(to)>event.end)throw new Error('כל טווח היעד חייב להיות בתוך האירוע');
  const source=(event.taskShifts||[]).filter(s=>dates.includes(s.date));if(!source.length)throw new Error('אין שיבוצים שמתחילים בטווח המקור');
  const groups=new Map(),records=[];let skipped=0;
  const windows=new Set((event.taskShifts||[]).map(s=>JSON.stringify([s.taskId,...T().interval(s)])));
  for(const old of source){
   if((event.tasks||[]).find(t=>t.id===old.taskId)?.archived)throw new Error('בטווח המקור יש משימה בארכיון. יש להחזיר אותה לשימוש לפני שכפול');
   const next={...old,id:makeId(),date:move(old.date),people:includePeople?[...old.people]:[]};
   const key=JSON.stringify([next.taskId,...T().interval(next)]);if(windows.has(key)){skipped++;continue;}
   if(!groups.has(old.seriesId))groups.set(old.seriesId,makeId());next.seriesId=groups.get(old.seriesId);windows.add(key);records.push(next);
  }
  const result={...event,taskShifts:[...(event.taskShifts||[]),...records]};T().validate(result,persons,event);
  return {records,skipped,targetEnd:move(to),event:result};
 }
 root.CommanderTools=Object.freeze({israelClock,dailySnapshot,copyShifts});
})(globalThis);
