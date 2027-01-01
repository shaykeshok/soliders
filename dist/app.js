'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const id = () => crypto.randomUUID();
const dateKey = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateAt = offset => { const date = new Date(); date.setDate(date.getDate()+offset); return dateKey(date); };
const format = (value, options={day:'numeric',month:'short'}) => new Intl.DateTimeFormat('he-IL',options).format(new Date(value.slice(0,10)+'T12:00:00'));
const range = (start,end) => start === end ? format(start) : format(start)+' – '+format(end);
const units = [{id:'c',name:'פלוגה א׳'},{id:'a',name:'מחלקה 1',parent:'c'},{id:'b',name:'מחלקה 2',parent:'c'},{id:'givati-recon',name:'סיירת גבעתי'},{id:'givati-niud',name:'מחלקת ניוד — סיירת גבעתי',parent:'givati-recon'}];
const roles = {admin:'אדמין',command:'מפקד',logistics:'רס״פ',member:'חייל'};
const types = ['אימון','קו','פעילות אחרת'];
const regions = ['צפון','מרכז','דרום'];
const initial = {users:[],people:[],events:[],stock:[],catalogs:[]};
let state=structuredClone(initial);
let baseline=structuredClone(initial);
let pendingSave=null;
let lastSaveRequest=null;
let currentUser = null;
let serverMembers = [];
let month = new Date();
let filters = {search:'',unit:'',status:'פעיל'};
let toastTimer;
const user = () => currentUser;
const unitName = uid => units.find(x=>x.id===uid)?.name ?? 'כל היחידות';
function scope(root, target) {
 for (let current=target; current; current=units.find(x=>x.id===current)?.parent) if(current===root) return true;
 return false;
}
const canUnit = unit => user().role==='admin' || scope(user().unit,unit);
const canManage = unit => ['admin','command'].includes(user().role) && canUnit(unit);
const canStock = unit => ['admin','command','logistics'].includes(user().role) && canUnit(unit);
const people = () => state.people.filter(p=>user().role==='member'?p.id===user().person:canUnit(p.unit));
const events = () => state.events.filter(e=>user().role==='member'?e.people.includes(user().person):canUnit(e.unit)||scope(e.unit,user().unit));
const stock = () => state.stock.filter(s=>canStock(s.unit));
const reserveStatus = person => String(person.lifeStatus||'').trim();
const activePeople = () => people().filter(person=>reserveStatus(person)==='פעיל');
const icons = {
 home:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
 people:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m4 10v-2a5 5 0 0 0-3-5"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h3m3 0h2"/>',
 reports:'<path d="M3 20h18M6 16v-5m6 5V5m6 11V8"/>',
 stock:'<path d="m3 7 9-4 9 4v10l-9 4-9-4V7zm0 0 9 4 9-4m-9 4v10m-4-16 9 4"/>',
 admin:'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z"/><path d="m9 12 2 2 4-5"/>'
};
const icon = key => '<svg viewBox="0 0 24 24" aria-hidden="true">'+icons[key==='loans'?'stock':key]+'</svg>';
const pages = {home:'סקירה כללית',people:'הצוות',calendar:'יומן אירועים',reports:'דוחות',stock:'מלאי',admin:'ניהול הרשאות'};
pages.daily='היום שלי';pages.completion='השלמת פרטים';icons.daily=icons.calendar;icons.completion=icons.people;
pages.loans='השאלות ציוד';pages.catalogs='רשימות מערכת';icons.catalogs=icons.admin;
const btn = (label,action,ident='',variant='')=>'<button type="button" class="btn '+variant+'" data-action="'+action+'" data-id="'+esc(ident)+'">'+esc(label)+'</button>';
const opt = (value,label,selected)=>'<option value="'+esc(value)+'" '+(value===selected?'selected':'')+'>'+esc(label)+'</option>';
const unitOptions = (value, predicate=canUnit)=>units.filter(u=>predicate(u.id)).map(u=>opt(u.id,u.name,value)).join('');
const pill = text => '<span class="pill">'+esc(text)+'</span>';
const empty = text => '<div class="empty">'+esc(text)+'</div>';
const head = (title,desc,button='')=>'<div class="pagehead"><div><h1>'+title+'</h1><p>'+desc+'</p></div>'+button+'</div>';
const table = (headers,rows)=>'<div class="tablewrap"><table><thead><tr>'+headers.map(t=>'<th scope="col">'+t+'</th>').join('')+'</tr></thead><tbody>'+rows.map(cols=>'<tr>'+cols.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const card = body => '<section class="card pad">'+body+'</section>';
const section = (title,link='',caption='')=>'<div class="sectionhead"><h2>'+title+'</h2>'+(link?'<a href="#'+link+'">'+caption+' ←</a>':'')+'</div>';
const eventRow = e => '<div class="row"><div class="rowTitle"><div class="datebox"><strong>'+Number(e.start.slice(8))+'</strong>'+format(e.start,{month:'short'})+'</div><div><strong>'+esc(e.name)+'</strong><div class="muted">'+range(e.start,e.end)+' · '+esc(unitName(e.unit))+'</div></div></div><div class="actions">'+pill(e.type)+btn('פרטים','event',e.id)+'</div></div>';
const permitted = page => (page!=='completion'||canManage(user().unit)) && (!['admin','catalogs'].includes(page)||user().role==='admin') && (page!=='stock'||user().role!=='member');
function dashboard() {
 const upcoming=events().filter(e=>e.end>=today).sort((a,b)=>a.start.localeCompare(b.start));
 const metric=(label,val,caption,key)=>'<div class="metric"><div>'+label+'<span class="icon">'+icon(key)+'</span></div><strong>'+val+'</strong><small>'+caption+'</small></div>';
 return '<div class="hero"><div><div class="eyebrow">'+esc(unitName(user().unit))+' · '+format(today,{weekday:'long',day:'numeric',month:'long'})+'</div><h1>הצוות שלך והפעילות הקרובה</h1><p>חיילי הצוות, האירועים והמשימות שבאחריותך.</p><a class="btn primary" href="#daily">היום שלי ←</a></div>'+(canManage(user().unit)?btn('+ אירוע חדש','eventNew','','primary'):'')+'</div>'+
 '<div class="metrics">'+metric('חיילים פעילים במסגרת',activePeople().length,'חיילים בסטטוס פעיל','people')+metric('אירועים קרובים',upcoming.length,'אירועים שטרם הסתיימו','calendar')+metric('יציאות מתוכננות',upcoming.flatMap(visibleLeaves).filter(l=>l.out>=today).length,'יציאות מהיום ואילך','reports')+metric('השאלות פתוחות של הצוות',loansReady?equipmentLoans.filter(loan=>loan.status==='active'&&(user().role==='member'||canUnit(loan.unit))).length:'—',loansReady?'השאלות ציוד פעילות במסגרת שלך':loanLoadError?'לא ניתן לטעון את ההשאלות':'טוענים השאלות…','loans')+'</div>'+
 '<div class="cols">'+card(section('אירועים קרובים','calendar','ליומן האירועים')+(upcoming.slice(0,4).map(eventRow).join('')||empty('אין אירועים קרובים')))+card(section('חיילים פעילים לפי מסגרת','people','הצגת החיילים')+(units.filter(u=>canUnit(u.id)).map(u=>'<div class="row"><strong>'+u.name+'</strong>'+pill(activePeople().filter(p=>p.unit===u.id).length+' פעילים בשיוך ישיר')+'</div>').join('')||empty('אין מסגרות בתצוגה')) )+'</div>';
}
function roster() {
 return head('הצוות','החיילים שבאחריותך לפי מסגרת',canManage(user().unit)?'<div class="actions">'+btn('השלמת פרטים','completionOpen')+btn('+ הוספת חייל','personNew','','primary')+'</div>':'')+
 card('<div class="toolbar"><input id="search" type="search" aria-label="חיפוש חיילים" placeholder="חיפוש לפי שם או מספר אישי" value="'+esc(filters.search)+'"><select id="unitFilter" aria-label="סינון לפי מסגרת">'+opt('','כל המסגרות',filters.unit)+unitOptions(filters.unit)+'</select><select id="statusFilter" aria-label="סינון לפי סטטוס מילואים">'+rosterStatusOptions()+'</select></div><div id="rosterRows">'+rosterRows()+'</div>');
}
function rosterStatusOptions(){
 const statuses=[...new Set(['פעיל',...state.catalogs.filter(c=>c.category==='lifeStatuses').map(c=>String(c.name||'').trim()),...people().map(reserveStatus)].filter(Boolean))];
 return opt('','כל הסטטוסים',filters.status)+statuses.map(name=>opt(name,name,filters.status)).join('')+opt('__unset__','לא הוגדר',filters.status);
}
function rosterRows() {
 const list=people().filter(p=>(!filters.unit||p.unit===filters.unit)&&(!filters.status||(filters.status==='__unset__'?!reserveStatus(p):reserveStatus(p)===filters.status))&&[p.name,p.number].join(' ').toLowerCase().includes(filters.search.trim().toLowerCase())).sort((a,b)=>String(a.name||'').trim().localeCompare(String(b.name||'').trim(),'he',{sensitivity:'base',numeric:true}));
 return list.length?table(['שם','מסגרת','מספר אישי','אזור','סטטוס מילואים','פעולות'],list.map(p=>[esc(p.name),pill(unitName(p.unit)),esc(p.number||'—'),esc(p.region||'—'),esc(p.lifeStatus||'לא הוגדר'),'<div class="actions">'+btn('כרטיס חייל','person',p.id)+(canManage(p.unit)?btn('מחיקה','personDelete',p.id,'danger'):'')+'</div>'])):empty('לא נמצאו חיילים');
}
function calendar() {
 const year=month.getFullYear(), m=month.getMonth(), first=new Date(year,m,1), count=new Date(year,m+1,0).getDate();
 const monthEvents=events().filter(e=>e.start<=dateKey(new Date(year,m,count))&&e.end>=dateKey(first)).sort((a,b)=>a.start.localeCompare(b.start));
 let days=Array.from({length:first.getDay()},()=>'<div class="day"></div>').join('');
 for(let n=1;n<=count;n++){
  const key=dateKey(new Date(year,m,n));
  days+='<div class="day '+(key===today?'today':'')+'">'+n+monthEvents.filter(e=>e.start<=key&&key<=e.end).map(e=>'<button title="'+esc(e.name)+'" data-action="event" data-id="'+esc(e.id)+'">'+esc(e.name)+'</button>').join('')+'</div>';
 }
 return head('יומן אירועים','פעילויות, משתתפים ויציאות במהלך האירוע',canManage(user().unit)?btn('+ אירוע חדש','eventNew','','primary'):'')+
 card('<div class="monthhead"><h2>'+format(dateKey(first),{month:'long',year:'numeric'})+'</h2><div class="actions">'+btn('חודש קודם','prev')+btn('החודש','current')+btn('חודש הבא','next')+'</div></div><div class="calendar">'+['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'].map(x=>'<div class="weekday">'+x+'</div>').join('')+days+'</div><div class="eventlist">'+(monthEvents.map(eventRow).join('')||empty('אין אירועים בחודש הזה'))+'</div>');
}
const visibleParticipants = e => people().filter(p=>e.people.includes(p.id));
const visibleLeaves = e => e.leaves.filter(l=>visibleParticipants(e).some(p=>p.id===l.person));
function report(){
 const list=events().sort((a,b)=>b.start.localeCompare(a.start));
 return head('דוחות','סיכום משתתפים ויציאות לפי אירוע',btn('הורדת CSV','csv','','primary'))+card(list.length?table(['אירוע','תאריכים','מסגרת','משתתפים','יציאות'],list.map(e=>[esc(e.name),range(e.start,e.end),esc(unitName(e.unit)),visibleParticipants(e).length,visibleLeaves(e).length])):empty('אין אירועים לדוח'));
}
function inventory(){
 const list=stock();
 return head('ניהול מלאי','כמויות וספי מינימום לפי מסגרת',btn('+ פריט חדש','stockNew','','primary'))+card(list.length?table(['פריט','מסגרת','כמות','סף מינימום','מצב','פעולות'],list.map(s=>[esc(s.name),esc(unitName(s.unit)),s.qty,s.min,s.qty<s.min?'<span class="stocklow">מתחת לסף</span>':pill('תקין'),'<div class="actions">'+btn('עדכון','stockEdit',s.id)+btn('מחיקה','stockDelete',s.id,'danger')+'</div>'])):empty('אין פריטים במלאי'));
}
function admin(){
 return head('ניהול הרשאות','משתמשים, תפקידים ומסגרות',btn('+ משתמש חדש','userNew','','primary'))+card(table(['שם','דוא״ל','תפקיד','מסגרת','פעולות'],state.users.map(u=>[esc(u.name),esc(u.email),pill(roles[u.role]),esc(unitName(u.unit)),btn('עריכה','userEdit',u.id)+btn('הסרה','userDelete',u.id,'danger')])));
}
function userForm(u={role:'command'}){
 dialog('הרשאות משתמש','<form><div class="formgrid">'+field('שם','name',u.name,'text','required')+field('דוא״ל Google','email',u.email,'email','required '+(u.id?'readonly':''))+select('תפקיד','role',Object.entries(roles).map(([v,n])=>opt(v,n,u.role)).join(''))+select('מסגרת','unit',opt('','ללא מסגרת',u.unit)+unitOptions(u.unit))+select('כרטיס חייל משויך — לכל תפקיד','person',opt('','ללא שיוך',u.person)+state.people.map(p=>opt(p.id,p.name,u.person)).join(''))+'</div></form>',fd=>{const data=Object.fromEntries(fd);data.email=data.email.trim().toLowerCase();data.id=data.email;const old=state.users.find(x=>x.id===u.id);if(old)Object.assign(old,data);else state.users.push(data);return finish();});
}
const catalogLabels={licenses:'רישיונות נהיגה',courses:'קורסים',qualifications:'הסמכות נשק',lifeStatuses:'סטטוס מילואים'};
function catalogs(){return head('רשימות מערכת','רישיונות, קורסים, הסמכות וסטטוס מילואים')+Object.entries(catalogLabels).map(([key,label])=>card(section(label)+btn('+ הוספת סוג','catalogNew',key)+table(['שם','פעולות'],state.catalogs.filter(c=>c.category===key).map(c=>[esc(c.name),btn('מחיקה','catalogDelete',c.id,'danger')])))).join('');}
function lifeStatusOptions(value=''){
 const names=state.catalogs.filter(c=>c.category==='lifeStatuses').map(c=>c.name);
 return opt('','לא הוגדר',value)+[...new Set([...names,...(value?[value]:[])])].map(name=>opt(name,name+(names.includes(name)?'':' (הוסר מהרשימה)'),value)).join('');
}
function catalogField(category,value){
 const chosen=Array.isArray(value)?value:(value?[value]:[]);const names=[...new Set([...state.catalogs.filter(c=>c.category===category).map(c=>c.name),...chosen])];
 return '<details class="catalog-group"><summary>'+catalogLabels[category]+'</summary><div class="catalog-options">'+names.map(name=>'<label class="catalog-option"><input type="checkbox" name="'+category+'" value="'+esc(name)+'" '+(chosen.includes(name)?'checked':'')+'><span>'+esc(name)+'</span></label>').join('')+(!names.length?'<span class="muted catalog-empty">אין סוגים מוגדרים. ניתן להוסיף במסך רשימות מערכת.</span>':'')+'</div></details>';
}
const renderers={home:dashboard,people:roster,calendar,reports:report,stock:inventory,admin,catalogs,loans:loansScreen,daily:dailyScreen,completion:completionScreen};
function render(){
 if (!currentUser) return;
 const requested=location.hash.slice(1);
 const page=Object.hasOwn(pages,requested)&&permitted(requested)?requested:'home';
 $('nav').innerHTML=Object.keys(pages).filter(permitted).map(k=>'<a class="navlink '+(k===page?'active':'')+'" '+(k===page?'aria-current="page"':'')+' href="#'+k+'">'+icon(k)+pages[k]+'</a>').join('');
 $('account').innerHTML='<div><strong>'+esc(currentUser.name)+'</strong><div class="muted">'+esc(roles[currentUser.role])+' · '+esc(unitName(currentUser.unit))+'</div></div>'+btn('הפרטים שלי','myProfile')+btn('רענון נתונים','dataRefresh')+btn('התנתקות','signOut');
 $('crumb').textContent='מסגרת / '+pages[page];
 $('view').innerHTML=renderers[page]();
}
async function dataApi(body,confirmed=false){
 const response=await fetch('/api/data',{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 const data=await response.json();
 if(!response.ok&&data.code==='TASK_CONFLICT_CONFIRMATION'&&body&&!confirmed){
  const message=(data.warnings||[]).slice(0,12).join('\n')+((data.warnings||[]).length>12?'\nועוד חפיפות נוספות':'')+'\n\nלשמור בכל זאת את השיבוצים?';
  if(window.confirm(message))return dataApi({...body,confirmTaskWarnings:true},true);
  throw new Error('השינויים לא נשמרו. יש להתאים את השיבוץ או את היציאות.');
 }
 if(!response.ok)throw new Error(data.error||'לא ניתן לשמור נתונים');return data;
}
function applyData(data){if(currentUser&&Object.hasOwn(data,'selfPerson'))currentUser=Object.freeze({...currentUser,person:data.selfPerson||undefined});state=data;baseline=structuredClone(data);serverMembers=data.users;units.splice(0,units.length,...data.units);}
async function save(message='השינויים נשמרו במסד הנתונים',options={}){
 if(pendingSave)throw new Error('ממתינים לסיום השמירה הקודמת');
 const changes=[];
 for(const kind of ['people','events','stock','users','catalogs']){
  const old=new Map((baseline[kind]||[]).map(x=>[x.id,x]));
  for(const data of state[kind]||[]){const before=old.get(data.id);old.delete(data.id);if(JSON.stringify(before)!==JSON.stringify(data))changes.push({kind,data,version:before?._version});}
  for(const data of old.values())changes.push({kind,data,version:data._version,deleted:true});
 }
 const fingerprint=JSON.stringify({changes,options});
 const operation=lastSaveRequest?.fingerprint===fingerprint?lastSaveRequest.operation:{operationId:id(),changes,...options};
 lastSaveRequest={fingerprint,operation};
 pendingSave=dataApi(operation);
 try{applyData(await pendingSave);lastSaveRequest=null;render();$('toast').textContent=message;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',4000);}
 catch(error){state=structuredClone(baseline);render();throw error;}
 finally{pendingSave=null;}
}
async function importLegacy(){
 let raw;try{raw=localStorage.getItem('misgeret-v1');}catch{return;}
 if(!raw||user().role==='member')return;
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)))).map(x=>x.toString(16).padStart(2,'0')).join('');
 const marker='misgeret-db-import:'+user().id;
 if(localStorage.getItem(marker)===digest)return;
 const legacy=JSON.parse(raw);const changes=[];
 for(const kind of ['people','events','stock'])for(const data of legacy[kind]||[])changes.push({kind,data});
 if(changes.length){const result=await dataApi({operationId:id(),import:true,changes});applyData(result);$('toast').textContent='ייבוא נתוני הדפדפן הושלם. '+result.imported+' רשומות נשמרו. '+result.skipped+' רשומות קיימות או מחוץ להרשאה דולגו. העותק המקורי בדפדפן נשמר.';}
 localStorage.setItem(marker,digest);
}
const field = (label,name,val='',type='text',more='')=>'<label>'+label+'<input type="'+type+'" name="'+name+'" value="'+esc(val)+'" '+more+'></label>';
const select = (label,name,options,more='')=>'<label>'+label+'<select name="'+name+'" '+more+'>'+options+'</select></label>';
function dialog(title,body,onsubmit,submitLabel='שמירה'){
 $('dialog-content').innerHTML='<div class="sectionhead"><h2 id="dialog-title">'+esc(title)+'</h2>'+btn('סגירה','close')+'</div>'+body;
 $('modal').setAttribute('aria-labelledby','dialog-title');
 const form=$('dialog-content').querySelector('form');
 if(form&&onsubmit){
  form.insertAdjacentHTML('beforeend','<div class="formfoot"><button class="btn primary" type="submit">'+esc(submitLabel)+'</button>'+btn('ביטול','close')+'</div><div class="notice" role="alert" hidden></div>');
  form.onsubmit=async ev=>{
   ev.preventDefault();
   const submit=form.querySelector('[type="submit"]');
   if(submit.disabled)return;
   submit.disabled=true;
   try {
    const error=await onsubmit(new FormData(form),form);
    if(error){const notice=form.querySelector('[role="alert"]');notice.textContent=error;notice.hidden=false;}
   } catch(error) { const notice=form.querySelector('[role="alert"]');notice.textContent=error.message||'השמירה לא הושלמה. נסו שוב.';notice.hidden=false; }
   finally { submit.disabled=false; }
  };
 }
 if(!$('modal').open)$('modal').showModal();
}
async function finish(message,options){await save(message,options);$('modal').close();}
function myProfile(){
 const existing=state.people.find(p=>p.id===user().person);
 if(existing){personForm(existing,true);return;}
 if(user().role==='member'){dialog('הפרטים שלי','<p>יש לפנות למנהל המערכת לשיוך כרטיס החייל לחשבון שלך.</p>');return;}
 dialog('הפרטים שלי','<p>שייך כרטיס קיים כדי להימנע מכפילות, או צור כרטיס חדש. לאחר השמירה ניתן לבחור אותך כמשתתף באירוע וכחותם על ציוד.</p><form>'+select('כרטיס החייל שלי','person',opt('','בחירת כרטיס קיים','')+people().map(p=>opt(p.id,p.name+' · '+unitName(p.unit),'')).join(''),'required')+'</form><div class="spaced">'+btn('יצירת כרטיס חדש עבורי','myProfileNew')+'</div>',async fd=>{applyData(await dataApi({operationId:id(),changes:[],selfLink:fd.get('person')}));render();personForm(state.people.find(p=>p.id===user().person),true);},'שיוך הכרטיס לחשבון שלי');
}
function personForm(p={unit:user().unit},own=false){
 const personId=p.id||id();
 const edit=own?['admin','command','logistics'].includes(user().role):canManage(p.unit)||(!p.id&&user().role==='admin');
 const children=p.children??[];
 dialog(own?'הפרטים שלי':p.id?'כרטיס חייל':'הוספת חייל','<form><fieldset class="formgrid" style="border:0;padding:0">'+
 field('שם מלא','name',p.name,'text','required')+select('מסגרת','unit',own&&p.id?opt(p.unit,unitName(p.unit),p.unit):(own?opt('','בחירת מסגרת',p.unit):'')+unitOptions(p.unit,own?(uid=>user().role==='admin'||uid===user().unit):canManage),'required '+(own&&p.id?'disabled':''))+
 select('סטטוס מילואים','lifeStatus',lifeStatusOptions(p.lifeStatus))+field('תפקיד מרגמות','mortarRole',p.mortarRole,'text','maxlength="200"')+field('תפקיד ניוד','mobilityRole',p.mobilityRole,'text','maxlength="200"')+field('פק״ל','pakal',p.pakal,'text','maxlength="200"')+field('תעודת זהות','identity',p.identity)+field('מספר אישי','number',p.number)+select('מין','gender',['','זכר','נקבה','אחר'].map(v=>opt(v,v||'לבחירה',p.gender)).join(''))+
 field('כתובת','address',p.address)+select('אזור מגורים','region',['',...regions].map(v=>opt(v,v||'לבחירה',p.region)).join(''))+field('טלפון','phone',p.phone,'tel')+
 field('סוג רכב','vehicleType',p.vehicleType,'text','maxlength="100"')+field('צבע רכב','vehicleColor',p.vehicleColor,'text','maxlength="50"')+field('מספר רכב','vehicleNumber',p.vehicleNumber,'text','maxlength="30"')+
 catalogField('licenses',p.licenses)+catalogField('qualifications',p.qualifications)+catalogField('courses',p.courses)+
 select('סוג הנשק שעליו החייל חותם','weaponType',['','מיקרו תבור','M4'].map(v=>opt(v,v||'לא הוגדר',p.weaponType)).join(''))+
 select('צד הנשק','weaponSide',['','ימין','שמאל'].map(v=>opt(v,v||'לא הוגדר',p.weaponSide)).join(''))+
 select('מצב משפחתי','marital',['רווק/ה','נשוי/אה'].map(v=>opt(v,v,p.marital)).join(''))+
 '<div id="family" class="full formgrid" '+(p.marital==='נשוי/אה'?'':'hidden')+'>'+field('שם בן/בת זוג','partner',p.partner)+field('טלפון בן/בת זוג','partnerPhone',p.partnerPhone,'tel')+field('מספר ילדים','childCount',children.length,'number','min="0" max="30"')+'<div id="children" class="full formgrid"></div></div></fieldset></form>',
 edit?async(fd)=>{
  const data=Object.fromEntries(fd);
  if(own&&p.id)data.unit=p.unit;
  if(!data.name.trim()||(!own&&!canManage(data.unit)))return 'יש להזין שם ולבחור מסגרת מורשית';
  if(!['','מיקרו תבור','M4'].includes(data.weaponType)||!['','ימין','שמאל'].includes(data.weaponSide))return 'יש לבחור סוג נשק וצד נשק מהרשימה';
  if(data.marital==='נשוי/אה'){
   data.children=Array.from({length:Number(data.childCount)},(_,i)=>({name:fd.get('childName'+i),age:fd.get('childAge'+i)}));
  }else{data.partner='';data.partnerPhone='';data.children=[];}
  for(const key of Object.keys(data))if(/^(childCount|childName|childAge)/.test(key))delete data[key];
  for(const category of ['licenses','courses','qualifications'])data[category]=fd.getAll(category);
  if(p.id){
   Object.assign(state.people.find(x=>x.id===p.id),data);
  }else state.people.push({...data,id:personId});
  return finish(own?'הפרטים שלך נשמרו ויהיו זמינים באירועים ובהשאלות':undefined,own?{selfProfile:true}:{});
 }:null);
 const form=$('dialog-content').querySelector('form');
 if(!edit){
  form.elements.unit.innerHTML=opt(p.unit,unitName(p.unit),p.unit);
 }
 const renderChildren=()=>{
  const existing=[...$('children').querySelectorAll('input')].map(i=>i.value);
  $('children').innerHTML=Array.from({length:Math.min(30,Math.max(0,Number(form.elements.childCount.value)||0))},(_,i)=>
   field('שם ילד/ה '+(i+1),'childName'+i,existing[i*2]??children[i]?.name)+field('גיל','childAge'+i,existing[i*2+1]??children[i]?.age,'number','min="0" max="120"')).join('');
 };
 form.elements.marital.onchange=()=>{$('family').hidden=form.elements.marital.value!=='נשוי/אה';};
 form.elements.childCount.oninput=renderChildren;
 renderChildren();
 if(!edit)form.querySelectorAll('input,select,textarea,button').forEach(control=>control.disabled=true);
}
function eventForm(e={unit:user().unit,start:today,end:today,people:[],leaves:[]}){
 const eventId=e.id||id();
 dialog(e.id?'עריכת אירוע':'אירוע חדש','<form><div class="formgrid">'+
 field('שם האירוע','name',e.name,'text','required')+select('סוג פעילות','type',types.map(t=>opt(t,t,e.type)).join(''))+
 select('מסגרת','unit',unitOptions(e.unit,canManage),'required')+
 field('תאריך התחלה','start',e.start,'date','required')+field('תאריך סיום','end',e.end,'date','required')+
 '<div class="full"><h2>משתתפים</h2><div id="checkPeople" class="checks"></div></div></div></form>',fd=>{
  const data=Object.fromEntries(fd);
  const retainedInactive=e.people.filter(pid=>people().some(p=>p.id===pid&&String(p.lifeStatus||'').trim()!=='פעיל'&&scope(data.unit,p.unit)));
  const participants=[...new Set([...fd.getAll('person'),...retainedInactive])];
  delete data.person;
  if(!data.name.trim()||!canManage(data.unit))return 'יש להזין שם ולבחור מסגרת מורשית';
  if(data.start>data.end)return 'תאריך הסיום חייב להיות שווה לתאריך ההתחלה או אחריו';
  if(e.leaves.some(l=>participants.includes(l.person)&&(l.out<data.start||l.back>data.end)))return 'יש לעדכן את היציאות החורגות מטווח האירוע לפני שינוי התאריכים';
  if((e.taskShifts||[]).some(shift=>shift.people.some(pid=>!participants.includes(pid))))return 'יש להסיר או להחליף את החייל בשיבוצי המשימות לפני הסרתו מהאירוע';
  data.people=participants;
  data.leaves=e.leaves.filter(l=>participants.includes(l.person));
  if(e.id)Object.assign(state.events.find(x=>x.id===e.id),data);else state.events.push({...data,id:eventId});
  month=new Date(data.start+'T12:00:00');
  return finish().then(()=>{location.hash='calendar';});
 });
 const form=$('dialog-content').querySelector('form');
 const chosen=new Set(e.people);
 const checks=()=>{
  const list=people().filter(p=>scope(form.elements.unit.value,p.unit)&&String(p.lifeStatus||'').trim()==='פעיל').sort((a,b)=>String(a.name||'').trim().localeCompare(String(b.name||'').trim(),'he',{sensitivity:'base',numeric:true}));
  const retained=e.people.filter(pid=>people().some(p=>p.id===pid&&String(p.lifeStatus||'').trim()!=='פעיל'&&scope(form.elements.unit.value,p.unit)));
  $('checkPeople').innerHTML=list.map(p=>'<label><input type="checkbox" name="person" value="'+esc(p.id)+'" '+(chosen.has(p.id)?'checked':'')+'>'+esc(p.name)+'</label>').join('')||empty('אין חיילים פעילים במסגרת זו');
  if(retained.length)$('checkPeople').insertAdjacentHTML('beforeend','<p class="notice full">באירוע רשומים '+retained.length+' משתתפים שאינם פעילים כעת. הרישום הקיים שלהם נשמר.</p>');
 };
 form.elements.unit.onchange=checks;
 $('checkPeople').onchange=ev=>{const input=ev.target;if(input.checked)chosen.add(input.value);else chosen.delete(input.value);};
 checks();
}
function showEvent(e){
 const editable=canManage(e.unit), participants=visibleParticipants(e), leaves=visibleLeaves(e);
 const personName=pid=>participants.find(p=>p.id===pid)?.name??'';
 dialog(e.name,'<p>'+range(e.start,e.end)+' · '+esc(unitName(e.unit))+' · '+esc(e.type)+'</p>'+
 '<div class="spaced"><div class="sectionhead"><h2>משתתפים</h2>'+(['admin','command','logistics'].includes(user().role)&&participants.length?btn('העתקת אישורי כניסה','copyEntryApprovals',e.id):'')+'</div>'+(participants.length?participants.map(p=>pill(p.name)).join(' '):empty('אין משתתפים בתצוגה זו'))+'</div>'+
 '<div class="spaced"><div class="sectionhead"><h2>יציאות וחזרות</h2>'+'<div class="actions">'+(['admin','command','logistics'].includes(user().role)?btn('ייצוא דוח PDF','eventLeavesPdf',e.id):'')+(editable&&participants.length?btn('+ רישום יציאה','leaveNew',e.id):'')+'</div></div>'+
 (leaves.length?table(['חייל','יציאה','חזרה','סיבת יציאה / לאן יוצא',...(editable?['פעולות']:[])],leaves.map(l=>[esc(personName(l.person)),format(l.out)+' '+esc(l.outTime),format(l.back)+' '+esc(l.backTime),'<span class="leave-reason">'+esc(l.reason||'—')+'</span>',...(editable?['<div class="actions">'+btn('עריכה','leaveEdit',e.id+'|'+l.id)+btn('מחיקה','leaveDelete',e.id+'|'+l.id,'danger')+'</div>']:[])])):empty('אין יציאות רשומות'))+'</div>'+
 taskSection(e)+(editable?'<div class="formfoot">'+btn('עריכת אירוע','eventEdit',e.id,'primary')+btn('מחיקת אירוע','eventDelete',e.id,'danger')+'</div>':''));
}

function entryApprovalText(event) {
 const start=String(event.start||'').slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start))throw new Error('תאריך תחילת האירוע אינו תקין.');
 const date=new Date(start+'T12:00:00Z');
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==start)throw new Error('תאריך תחילת האירוע אינו תקין.');
 const participants=visibleParticipants(event);
 if(!participants.length)throw new Error('אין משתתפים הרשומים לאירוע במסגרת שלך.');
 const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone:'Asia/Jerusalem'}).format(date);
 const displayDate=start.split('-').reverse().join('/');
 const value=field=>String(field??'').trim().replace(/[\r\n]+/g,' ')||'לא הוזן';
 const blocks=participants.map(person=>[
  'שם מלא: '+value(person.name),
  'פלאפון: '+value(person.phone),
  'מ.א.: '+value(person.number),
  'ת.ז.: '+value(person.identity),
  'סוג רכב: '+value(person.vehicleType),
  'צבע: '+value(person.vehicleColor),
  'מספר רכב: '+value(person.vehicleNumber)
 ].join('\n'));
 return 'פורמט אישור כניסה למשמר הנגב סיירת 846\n'+weekday+' תאריך '+displayDate+'\n\n'+blocks.join('\n\n');
}

async function copyEntryApprovals(event,button) {
 button.disabled=true;
 try {
  const text=entryApprovalText(event);
  try {
   await navigator.clipboard.writeText(text);
   $('toast').textContent='הועתקו אישורי הכניסה לכל '+visibleParticipants(event).length+' המשתתפים בתצוגה.';
   clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',4000);
  } catch {
   dialog('אישורי כניסה להעתקה','<p>אפשר לסמן את הטקסט ולהעתיק אותו ידנית.</p><textarea id="entryApprovalText" aria-label="אישורי כניסה" dir="rtl" rows="16" readonly style="width:100%;margin-top:12px">'+esc(text)+'</textarea><div class="formfoot">'+btn('סימון הטקסט','selectEntryText')+'</div>');
   $('entryApprovalText').focus();$('entryApprovalText').select();
  }
 } catch(error) {
  $('toast').textContent=error.message;
 } finally { button.disabled=false; }
}

async function exportEventLeavesPdf(e,button){
 const label=button.textContent;button.disabled=true;button.textContent='מכינים PDF…';
 try{
  const response=await fetch('/api/event-leaves-pdf?event='+encodeURIComponent(e.id),{credentials:'same-origin',cache:'no-store'});
  if(!response.ok){let data;try{data=await response.json();}catch{}throw new Error(data?.error||'לא ניתן להפיק את הדוח כרגע');}
  if(!response.headers.get('content-type')?.includes('application/pdf'))throw new Error('הדוח לא התקבל כקובץ PDF. נסו שוב.');
  const blob=await response.blob();let filename='דוח יציאות וחזרות.pdf';
  const header=response.headers.get('content-disposition')||'',match=header.match(/filename\*=UTF-8''([^;]+)/i);if(match)try{filename=decodeURIComponent(match[1]);}catch{}
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  $('toast').textContent='דוח ה־PDF מוכן להורדה';
 }catch(error){$('toast').textContent=error.message||'לא ניתן להפיק את הדוח כרגע';}
 finally{button.disabled=false;button.textContent=label;}
}

function leaveForm(e,l={out:e.start,back:e.end}){
 const leaveId=l.id||id();
 dialog(l.id?'עריכת יציאה':'רישום יציאה','<form><div class="formgrid">'+select('חייל','person',visibleParticipants(e).map(p=>opt(p.id,p.name,l.person)).join(''),'required')+
 field('תאריך יציאה','out',l.out,'date','required min="'+e.start+'" max="'+e.end+'"')+field('שעת יציאה (רשות)','outTime',l.outTime,'time')+
 field('תאריך חזרה','back',l.back,'date','required min="'+e.start+'" max="'+e.end+'"')+field('שעת חזרה (רשות)','backTime',l.backTime,'time')+'<label class="full">סיבת יציאה / לאן יוצא<textarea name="reason" maxlength="500" rows="2" placeholder="לדוגמה: יציאה הביתה, תור רפואי או סידור אישי">'+esc(l.reason||'')+'</textarea></label></div></form>',fd=>{
  const data=Object.fromEntries(fd);data.reason=String(data.reason||'').trim();
  if(data.reason.length>500)return 'סיבת היציאה יכולה להכיל עד 500 תווים';
  if(data.back<data.out||(data.back===data.out&&data.outTime&&data.backTime&&data.backTime<data.outTime))return 'החזרה חייבת להיות בשעת היציאה או אחריה';
  if(!e.people.includes(data.person)||data.out<e.start||data.back>e.end)return 'יש לבחור משתתף וטווח בתוך תאריכי האירוע';
  const current=state.events.find(x=>x.id===e.id);if(l.id)Object.assign(current.leaves.find(x=>x.id===l.id),data);else current.leaves.push({...data,id:leaveId});
  return save().then(()=>showEvent(state.events.find(x=>x.id===e.id)));
 });
}
function stockForm(s={unit:user().unit,min:0,qty:0}){
 const stockId=s.id||id();
 dialog(s.id?'עדכון פריט':'פריט מלאי חדש','<form><div class="formgrid">'+field('שם הפריט','name',s.name,'text','required')+select('מסגרת','unit',unitOptions(s.unit,canStock),'required')+field('כמות','qty',s.qty,'number','min="0" step="1" required')+field('סף מינימום','min',s.min,'number','min="0" step="1" required')+'</div></form>',fd=>{
  const data=Object.fromEntries(fd);
  if(!data.name.trim()||!canStock(data.unit))return 'יש להזין שם פריט ולבחור מסגרת';
  data.qty=Number(data.qty);data.min=Number(data.min);
  if(s.id)Object.assign(state.stock.find(x=>x.id===s.id),data);else state.stock.push({...data,id:stockId});
  return finish();
 });
}
function confirmDelete(label,apply){
 dialog('אישור מחיקה','<form><p>'+esc(label)+'</p></form>',async()=>{try{await apply();await finish('הרשומה נמחקה');}catch(error){return error.message;}},'מחיקה');
}
function download(){
 const safe=value=>{let s=String(value);if(/^[\s]*[=+@-]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 const rows=[['אירוע','התחלה','סיום','מסגרת','משתתפים','יציאות'],...events().map(e=>[e.name,e.start,e.end,unitName(e.unit),visibleParticipants(e).length,visibleLeaves(e).length])];
 const url=URL.createObjectURL(new Blob(['\ufeff',rows.map(row=>row.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download='event-report.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.addEventListener('click',ev=>{
 const control=ev.target.closest('[data-action]');if(!control)return;
 const {action,id:ident=''}=control.dataset;
 if (action==='signIn') { authAction('signin/google',control); return; }
 if (action==='signOut') { authAction('signout',control); return; }
 if (action==='retrySession') { loadSession(); return; }
 if (!currentUser) return;
 const [eid,lid]=ident.split('|');
 const e=events().find(x=>x.id===eid);
 const l=e?.leaves.find(x=>x.id===lid);
 const p=people().find(x=>x.id===ident);
 const s=stock().find(x=>x.id===ident);
 switch(action){
  case 'myProfile': myProfile();break;
  case 'myProfileNew': if(!user().person&&user().role!=='member')personForm({name:user().name,unit:user().unit},true);break;
  case 'dataRefresh': if(!pendingSave){control.disabled=true;dataApi().then(async data=>{applyData(data);await loadEquipmentLoans();render();}).catch(error=>{$('toast').textContent=error.message;control.disabled=false;});}break;
  case 'userNew': if(user().role==='admin')userForm();break;
  case 'userEdit': if(user().role==='admin')userForm(state.users.find(x=>x.id===ident));break;
  case 'userDelete': if(user().role==='admin')confirmDelete('להסיר הרשאת גישה?',()=>{state.users=state.users.filter(x=>x.id!==ident);});break;
  case 'catalogNew': {const catalogId=id();if(user().role==='admin'&&catalogLabels[ident])dialog('הוספת סוג','<form>'+field('שם','name','','text','required')+'</form>',fd=>{state.catalogs.push({id:catalogId,name:fd.get('name'),category:ident});return finish();});break;}
  case 'catalogDelete': if(user().role==='admin')confirmDelete('למחוק את הסוג מהרשימה? הפרטים השמורים בחיילים יישמרו.',()=>{state.catalogs=state.catalogs.filter(x=>x.id!==ident);});break;
  case 'eventLeavesPdf': if(e&&['admin','command','logistics'].includes(user().role))exportEventLeavesPdf(e,control);break;
  case 'copyEntryApprovals': if(e&&['admin','command','logistics'].includes(user().role))copyEntryApprovals(e,control);break;
  case 'selectEntryText': {const text=$('entryApprovalText');if(text){text.focus();text.select();}break;}
  case 'loanNew': if(['admin','command','logistics'].includes(user().role))newEquipmentLoan();break;
  case 'loanView': {const loan=equipmentLoans.find(x=>x.id===ident);if(loan)showEquipmentLoan(loan);break;}
  case 'loanChange': {const [loanId,change]=ident.split('|');const loan=equipmentLoans.find(x=>x.id===loanId);if(loan&&canStock(loan.unit))changeEquipmentLoan(loan,change);break;}
  case 'loanRefresh': control.disabled=true;loadEquipmentLoans().then(render);break;
  case 'loanInitialize': if(user().role==='admin')initializeEquipmentLoans(control);break;
  case 'close': $('modal').close(); break;
  case 'prev': case 'next': month=new Date(month.getFullYear(),month.getMonth()+(action==='prev'?-1:1),1);render();break;
  case 'current': month=new Date();render();break;
  case 'personNew': if(canManage(user().unit))personForm();break;
  case 'person': if(p)personForm(p);break;
  case 'personDelete': if(p&&canManage(p.unit))confirmDelete('למחוק את '+p.name+' מהצוות ומהאירועים המשויכים?',async()=>{
   state.people=state.people.filter(x=>x.id!==p.id);
  });break;
  case 'eventNew': if(canManage(user().unit))eventForm();break;
  case 'event': if(e)showEvent(e);break;
  case 'eventEdit': if(e&&canManage(e.unit))eventForm(e);break;
  case 'eventDelete': if(e&&canManage(e.unit))confirmDelete('למחוק את האירוע '+e.name+' ואת היציאות שנרשמו בו?',()=>state.events=state.events.filter(x=>x.id!==e.id));break;
  case 'leaveNew': if(e&&canManage(e.unit)&&visibleParticipants(e).length)leaveForm(e);break;
  case 'leaveEdit': if(e&&l&&canManage(e.unit))leaveForm(e,l);break;
  case 'leaveDelete': if(e&&l&&canManage(e.unit))dialog('מחיקת יציאה','<form><p>למחוק את רישום היציאה?</p></form>',()=>{e.leaves=e.leaves.filter(x=>x.id!==l.id);return save('היציאה נמחקה').then(()=>showEvent(state.events.find(x=>x.id===e.id)));},'מחיקה');break;
  case 'stockNew': if(canStock(user().unit))stockForm();break;
  case 'stockEdit': if(s)stockForm(s);break;
  case 'stockDelete': if(s)confirmDelete('למחוק את פריט המלאי '+s.name+'?',()=>state.stock=state.stock.filter(x=>x.id!==s.id));break;
  case 'csv': download();break;
 }
});
document.addEventListener('input',ev=>{if(ev.target.id==='search'){filters.search=ev.target.value;$('rosterRows').innerHTML=rosterRows();}});
document.addEventListener('change',ev=>{
 if(ev.target.id==='unitFilter'){filters.unit=ev.target.value;$('rosterRows').innerHTML=rosterRows();}
 if(ev.target.id==='statusFilter'){filters.status=ev.target.value;$('rosterRows').innerHTML=rosterRows();}
});
window.addEventListener('hashchange',()=>{render();if(!location.hash||['#home','#loans'].includes(location.hash))loadEquipmentLoans().then(render);});
window.addEventListener('focus',async()=>{if(!currentUser||pendingSave||$('modal').open)return;try{applyData(await dataApi());await loadEquipmentLoans();render();}catch{$('toast').textContent='הרענון נכשל. נסו לטעון מחדש.';}});

function loginScreen(message, canSignIn=false) {
 currentUser=null;
 serverMembers=[];
 $('nav').innerHTML='';
 $('account').innerHTML='';
 $('crumb').textContent='מסגרת';
 $('view').innerHTML=card('<h1>כניסה למסגרת</h1><p class="spaced">'+esc(message)+'</p><div class="formfoot">'+
  (canSignIn?btn('כניסה עם Google','signIn','','primary'):btn('בדיקה חוזרת','retrySession'))+'</div>');
}

async function loadSession() {
 try {
  const response=await fetch('/api/session',{cache:'no-store',credentials:'same-origin'});
  const data=await response.json();
  if (!response.ok) {
   const error=new URLSearchParams(location.search).get('error');
   const message=data.error==='AUTH_NOT_CONFIGURED'
    ?'הכניסה למערכת ממתינה להגדרת חיבור Google ושיוך המשתמשים על ידי מנהל המערכת.'
    :response.status===401
     ?(error==='AccessDenied'?'לחשבון הזה אין הרשאה. יש לפנות למנהל המערכת לצורך שיוך תפקיד ומסגרת.':error?'ההתחברות לא הושלמה. אפשר לנסות שוב.':'יש להתחבר עם חשבון Google ששויך לתפקיד ולמסגרת שלך.')
     :'לא ניתן לבדוק כרגע את ההתחברות. נסו שוב.';
   loginScreen(message,response.status===401);
   return;
  }
  if (!data.user || !Object.hasOwn(roles,data.user.role) || (data.user.role!=='admin'&&!units.some(u=>u.id===data.user.unit))) {
   throw new Error('Invalid account membership');
  }
  currentUser=Object.freeze(data.user);
  applyData(await dataApi());
  try{await importLegacy();}catch(error){$('toast').textContent='הייבוא טרם הושלם. הנתונים בדפדפן נשמרו. '+error.message;}
  filters={search:'',unit:'',status:'פעיל'};
  if (location.search) history.replaceState(null,'',location.pathname+location.hash);
  await loadEquipmentLoans();
  render();
 } catch { loginScreen('לא ניתן לבדוק כרגע את ההתחברות. נסו שוב.'); }
}

async function authAction(action,button) {
 button.disabled=true;
 try {
  const response=await fetch('/api/auth/csrf',{cache:'no-store',credentials:'same-origin'});
  if (!response.ok) throw new Error('Authentication unavailable');
  const {csrfToken}=await response.json();
  if (!csrfToken) throw new Error('Missing CSRF token');
  const form=document.createElement('form');
  form.method='POST';
  form.action='/api/auth/'+action;
  for (const [name,value] of Object.entries({csrfToken,callbackUrl:location.origin+'/'})) {
   const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;form.append(input);
  }
  document.body.append(form);
  form.submit();
 } catch { button.disabled=false;$('toast').textContent='ההתחברות אינה זמינה כרגע. נסו שוב.'; }
}

let equipmentLoans=[];
let loanTeam=[];
let loansReady=false;
let loanLoadError='';
let loansLoading=null;
const loanStatuses={active:'בהשאלה',returned:'הוחזר',lost:'אבד',stolen:'נגנב',external:'הועבר מחוץ לצוות'};
const loanActions={create:'השאלה חדשה',transfer:'החלפת חותם',returned:'החזרה וזיכוי',lost:'דיווח אובדן',stolen:'דיווח גניבה',external:'העברה מחוץ לצוות'};
const loanDate=value=>new Intl.DateTimeFormat('he-IL',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'}).format(new Date(value));

function loanErrorText(error) {
 return ({DB_NOT_CONFIGURED:'מסד הנתונים המשותף עדיין לא מחובר. יש להשלים חיבור PostgreSQL לשרת כדי לנהל השאלות והיסטוריה.',
  DB_NOT_INITIALIZED:'נדרש אתחול טבלאות ההשאלות על ידי אדמין.',
  SIGN_IN_REQUIRED:'יש להתחבר מחדש למערכת.',FORBIDDEN:'אין הרשאה לבצע את הפעולה.',NOT_FOUND:'ההשאלה לא נמצאה במסגרת שלך.'})[error]||error||'הפעולה לא הושלמה. נסו שוב.';
}

async function loanApi(body) {
 const response=await fetch('/api/loans',body?{
  method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
 }:{cache:'no-store',credentials:'same-origin'});
 const data=await response.json();
 if(!response.ok){const error=new Error(loanErrorText(data.error));error.code=data.error;error.status=response.status;throw error;}
 return data;
}

async function loadEquipmentLoans() {
 if(loansLoading)return loansLoading;
 loansLoading=(async()=>{
  try{
   let data=await loanApi();
   equipmentLoans=data.loans;loanTeam=data.team;loansReady=true;loanLoadError='';
  }catch(error){loansReady=false;loanLoadError=error.code||error.message;}
  finally{loansLoading=null;}
 })();
 return loansLoading;
}

async function initializeEquipmentLoans(button) {
 button.disabled=true;
 try{await loanApi({action:'initialize'});await loadEquipmentLoans();render();}
 catch(error){$('toast').textContent=error.message;button.disabled=false;}
}

function loansScreen() {
 const manage=['admin','command','logistics'].includes(user().role);
 return head('השאלות ציוד','חותמים, החזרות והיסטוריית העברות',manage&&loansReady?btn('+ השאלה חדשה','loanNew','','primary'):'')+
  (loanLoadError?'<div class="notice" role="alert">'+esc(loanErrorText(loanLoadError))+
   (loanLoadError==='DB_NOT_INITIALIZED'&&user().role==='admin'?'<div class="spaced">'+btn('אתחול טבלאות השאלות','loanInitialize','','primary')+'</div>':'')+'</div>':'')+
  card('<div class="toolbar"><input id="loanSearch" type="search" placeholder="חיפוש פריט, חותם או מספר צ׳" aria-label="חיפוש השאלות">'+
   '<select id="loanStatus" aria-label="סינון סטטוס השאלה">'+opt('','כל הסטטוסים','')+Object.entries(loanStatuses).map(([value,label])=>opt(value,label,'')).join('')+'</select>'+btn('רענון','loanRefresh')+'</div><div id="loanRows">'+loanRows()+'</div>');
}

function loanRows() {
 const query=($('loanSearch')?.value||'').trim().toLowerCase();
 const status=$('loanStatus')?.value||'';
 const list=equipmentLoans.filter(loan=>(!status||loan.status===status)&&[
  loan.name,loan.serial,...loan.history.flatMap(e=>[e.from?.name,e.to?.name,e.recipient])
 ].join(' ').toLowerCase().includes(query));
 return list.length?table(['פריט','כמות','מספר צ׳','חותם אחרון','מסגרת','סטטוס','פעולות'],list.map(loan=>[
  esc(loan.name),loan.quantity,esc(loan.serial||'—'),esc(loan.holder.name),esc(unitName(loan.unit)),pill(loanStatuses[loan.status]),btn('פרטים והיסטוריה','loanView',loan.id)
 ])):empty(loansReady?'אין השאלות המתאימות לחיפוש.':loanLoadError?'הנתונים אינם זמינים כרגע.':'טוענים השאלות…');
}

function signerPicker() {
 return '<div class="full"><label class="field">חיפוש חותם מתוך הצוות<input type="search" id="signerSearch" placeholder="הקלידו שם חייל" autocomplete="off"></label><div id="signerChoices" class="signer-choices"></div><p id="chosenSigner" class="muted"></p></div>';
}

function setupSignerPicker(form,unit,exclude='') {
 const container=$('signerChoices');
 let selected='';
 const draw=()=>{
  const root=typeof unit==='function'?unit():unit;
  const query=$('signerSearch').value.trim().toLowerCase();
  const eligible=loanTeam.filter(p=>scope(root,p.unit)&&p.id!==exclude);
  if(!eligible.some(p=>p.id===selected))selected='';
  container.innerHTML=eligible.filter(p=>p.name.toLowerCase().includes(query)).map(p=>
   '<label><input type="radio" name="signerChoice" value="'+esc(p.id)+'" '+(p.id===selected?'checked':'')+'>'+esc(p.name)+' <span class="muted">'+esc(unitName(p.unit))+'</span></label>'
  ).join('')||empty(eligible.length?'לא נמצאו שמות התואמים לחיפוש.':'לא נמצאו חיילים בצוות. הוסיפו חיילים במסך הצוות ורעננו את ההשאלות.');
  $('chosenSigner').textContent=selected?'החותם שנבחר — '+eligible.find(p=>p.id===selected).name:'';
 };
 $('signerSearch').oninput=draw;
 container.onchange=event=>{if(event.target.name==='signerChoice'){selected=event.target.value;draw();}};
 if(form.elements.unit)form.elements.unit.onchange=()=>{selected='';draw();};
 draw();
 return ()=>selected;
}

async function equipmentPhoto(file) {
 if(!file?.size)return '';
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>15000000)throw new Error('בחרו תמונת JPEG, PNG או WebP עד 15MB.');
 const bitmap=await createImageBitmap(file);
 try{
  const factor=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*factor));canvas.height=Math.max(1,Math.round(bitmap.height*factor));
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  let result=canvas.toDataURL('image/jpeg',.75);
  if(result.length>700000)result=canvas.toDataURL('image/jpeg',.45);
  if(result.length>700000)throw new Error('התמונה גדולה מדי גם לאחר הקטנה. בחרו תמונה קטנה יותר.');
  return result;
 }finally{bitmap.close();}
}

function newEquipmentLoan() {
 if(!loansReady)return;
 const loanId=id(),operation=id();
 dialog('השאלה חדשה','<form><div class="formgrid">'+
  field('שם הפריט','itemName','','text','required maxlength="150"')+
  field('כמות','quantity',1,'number','required min="1" max="1000000" step="1"')+
  select('מסגרת הצוות','unit',unitOptions(user().unit,canStock),'required')+
  field('מספר צ׳ (רשות)','serial','','text','maxlength="100"')+
  '<label class="full">תמונת הפריט (רשות)<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"><img id="loanPhotoPreview" class="loan-photo" alt="תצוגה מקדימה של הפריט" hidden></label>'+
  signerPicker()+'<label class="full">הערה (רשות)<textarea name="note" maxlength="2000" rows="3"></textarea></label></div></form>',async(fd)=>{
   const signer=chosen();if(!signer)return 'יש לבחור חותם מתוך הצוות.';
   try{
    const photo=await equipmentPhoto(fd.get('photo'));
    const data=await loanApi({action:'create',id:loanId,operationId:operation,unit:fd.get('unit'),name:fd.get('itemName'),quantity:Number(fd.get('quantity')),serial:fd.get('serial'),signer,note:fd.get('note'),photo});
    equipmentLoans=[data.loan,...equipmentLoans.filter(x=>x.id!==data.loan.id)];render();showEquipmentLoan(data.loan);
   }catch(error){return error.message;}
  },'יצירת השאלה');
 const form=$('dialog-content').querySelector('form');
 const chosen=setupSignerPicker(form,()=>form.elements.unit.value);
 let previewUrl='';
 form.elements.photo.onchange=()=>{
  if(previewUrl)URL.revokeObjectURL(previewUrl);
  const file=form.elements.photo.files[0];const preview=$('loanPhotoPreview');preview.hidden=!file;
  if(file){previewUrl=URL.createObjectURL(file);preview.src=previewUrl;}
 };
 $('modal').addEventListener('close',()=>{if(previewUrl)URL.revokeObjectURL(previewUrl);},{once:true});
}

function whatsappPhone(value) {
 const raw=String(value??'').trim();
 if(!raw||!/^[+\d\s().-]+$/.test(raw)||raw.slice(1).includes('+'))return '';
 let digits=raw.replace(/[^\d]/g,'');
 const international=raw.startsWith('+')||digits.startsWith('00');
 if(digits.startsWith('00'))digits=digits.slice(2);
 if(/^05\d{8}$/.test(digits)&&!international)return '972'+digits.slice(1);
 if(/^97205\d{8}$/.test(digits))digits='972'+digits.slice(4);
 if(digits.startsWith('972'))return /^9725\d{8}$/.test(digits)?digits:'';
 return international&&/^[1-9]\d{7,14}$/.test(digits)?digits:'';
}
function loanWhatsAppMessages(loan,event) {
 if(!event||!['create','transfer','returned'].includes(event.action))return [];
 const date=new Date(event.at);
 if(!Number.isFinite(date.getTime()))return [];
 const when=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'2-digit',timeZone:'Asia/Jerusalem'}).format(date).replaceAll('/','.');
 const line=value=>String(value??'').replace(/[\r\n]+/g,' ').trim();
 const detail='פריט: '+line(loan.name)+'\nכמות: '+loan.quantity+'\nתאריך: '+when+(loan.serial?'\nמספר צ׳: '+line(loan.serial):'');
 const recipients=event.action==='create'?[{person:event.to,summary:'נרשמה על שמך השאלת ציוד חדשה.'}]:event.action==='returned'?[{person:event.from,summary:'הציוד הוחזר, והחתימה שלך על ההשאלה זוכתה.'}]:[
  {person:event.to,summary:'השאלת הציוד הועברה אליך ונרשמה על שמך.'},
  {person:event.from,summary:'הציוד שהיה חתום על שמך הועבר לחייל אחר, והחתימה שלך על ההשאלה זוכתה.'}
 ];
 return recipients.filter(item=>item.person).map(({person,summary})=>{
  const record=people().find(p=>p.id===person.id);
  const name=record?.name||person.name;
  const phone=whatsappPhone(record?.phone);
  const message='שלום '+line(name)+',\n'+summary+'\n\n'+detail+'\n\nההודעה הופקה ממערכת מסגרת.';
  return {id:person.id,name,message,url:phone?'https://wa.me/'+phone+'?text='+encodeURIComponent(message):''};
 });
}
const whatsappIcon='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.5 11.6a8.5 8.5 0 0 1-12.7 7.4L3 20.5l1.5-4.7a8.5 8.5 0 1 1 16-4.2Z"/><path d="M8 7.5c-.6 0-1 1-1 1.6 0 2.5 3.9 6.4 6.4 6.4.6 0 1.6-.4 1.6-1l-2-1-1 1c-1.5-.7-2.8-2-3.5-3.5l1-1-1-2Z"/></svg>';
function loanWhatsAppLinks(loan,event) {
 if(!canStock(loan.unit))return '';
 return loanWhatsAppMessages(loan,event).map(item=>item.url?
  '<a class="btn whatsapp-link" href="'+esc(item.url)+'" target="_blank" rel="noopener noreferrer" aria-label="'+esc('פתיחת WhatsApp אל '+item.name+' — '+loanActions[event.action])+'" title="ההודעה מוכנה לעריכה ולשליחה ב־WhatsApp">'+whatsappIcon+'<span>'+esc(item.name)+'</span></a>':
  '<span class="whatsapp-missing"><span class="btn whatsapp-link" role="link" aria-disabled="true" title="יש לעדכן מספר נייד תקין בכרטיס החייל">'+whatsappIcon+'<span>'+esc(item.name)+'</span></span><small>יש לעדכן מספר נייד תקין בכרטיס החייל</small></span>'
 ).join('');
}

function showEquipmentLoan(loan) {
 const active=loan.status==='active'&&loansReady&&canStock(loan.unit);
 const actions=active?'<div class="actions spaced">'+['transfer','returned','lost','stolen','external'].map(action=>btn(loanActions[action],'loanChange',loan.id+'|'+action)).join('')+'</div>':'';
 const notify=canStock(loan.unit);
 const latestLinks=loanWhatsAppLinks(loan,loan.history.at(-1));
 const notification=latestLinks?'<section class="loan-whatsapp spaced"><h2>עדכון ב־WhatsApp על הפעולה האחרונה</h2><p>הקישור פותח שיחה עם הודעה מוכנה. מאשרים את השליחה ב־WhatsApp.</p><div class="actions spaced">'+latestLinks+'</div></section>':'';
 const history=table(['מועד','פעולה','ממי','אל מי / למי הועבר','מי זוכה','מבצע הפעולה','הערה',...(notify?['עדכון ב־WhatsApp']:[])],loan.history.slice().reverse().map(event=>[
  loanDate(event.at),esc(loanActions[event.action]),esc(event.from?.name||'—'),esc(event.to?.name||event.recipient||'—'),
  ['transfer','returned','external'].includes(event.action)?esc(event.from?.name||'—'):'—',esc(event.actor.name),esc(event.note||'—'),...(notify?['<div class="actions">'+loanWhatsAppLinks(loan,event)+'</div>']:[])
 ]));
 dialog(loan.name,'<div class="row">'+pill(loanStatuses[loan.status])+pill(unitName(loan.unit))+'</div><p>כמות '+loan.quantity+' · מספר צ׳ '+esc(loan.serial||'לא הוזן')+'</p>'+
  '<p class="spaced">'+(loan.status==='active'?'חתום כעת על שם ':'החותם האחרון — ')+esc(loan.holder.name)+'</p>'+
  (loan.hasPhoto?'<img class="loan-photo" src="/api/loans?photo='+encodeURIComponent(loan.id)+'" alt="'+esc(loan.name)+'">':'')+
  notification+actions+'<h2 class="spaced">היסטוריית השאלה</h2>'+history);
}

function changeEquipmentLoan(loan,action) {
 if(!['transfer','returned','lost','stolen','external'].includes(action)||loan.status!=='active')return;
 const operation=id();
 dialog(loanActions[action]+' — '+loan.name,'<form><p>הפעולה חלה על מלוא הכמות — '+loan.quantity+'. החותם הנוכחי הוא '+esc(loan.holder.name)+'.</p><div class="formgrid">'+
  (action==='transfer'?signerPicker():'')+
  (action==='external'?field('למי הועבר מחוץ לצוות','recipient','','text','required maxlength="150"'):'')+
  '<label class="full">הערה (רשות)<textarea name="note" rows="3" maxlength="2000"></textarea></label></div></form>',async fd=>{
   const signer=action==='transfer'?chosen():undefined;
   if(action==='transfer'&&!signer)return 'יש לבחור חותם חדש מתוך הצוות.';
   try{
    const data=await loanApi({id:loan.id,version:loan.version,operationId:operation,action,signer,recipient:fd.get('recipient')||'',note:fd.get('note')});
    equipmentLoans=equipmentLoans.map(x=>x.id===loan.id?data.loan:x);render();showEquipmentLoan(data.loan);
   }catch(error){if(error.status===409)await loadEquipmentLoans();return error.message;}
  },'אישור הפעולה');
 const form=$('dialog-content').querySelector('form');
 const chosen=action==='transfer'?setupSignerPicker(form,loan.unit,loan.holder.id):()=>'';
}

document.addEventListener('input',event=>{if(event.target.id==='loanSearch')$('loanRows').innerHTML=loanRows();});
document.addEventListener('change',event=>{if(event.target.id==='loanStatus')$('loanRows').innerHTML=loanRows();});

const taskFilters=new Map();
const taskEvent=eid=>state.events.find(e=>e.id===eid);
const taskNames=(e,taskId)=>(e.tasks||[]).find(t=>t.id===taskId)?.name||'משימה';
function taskSection(e){
 const tasks=e.tasks||[],shifts=e.taskShifts||[];
 return '<section class="spaced"><div class="sectionhead"><h2>משימות ושיבוץ</h2>'+((canManage(e.unit)||tasks.length)?btn('משימות ושיבוץ','taskBoard',e.id):'')+'</div><p>'+ (tasks.length?tasks.filter(t=>!t.archived).length+' משימות פעילות, '+shifts.length+' משמרות רשומות':'לא הוגדרו משימות באירוע זה')+'</p></section>';
}
function taskViewFilter(e){
 if(!taskFilters.has(e.id))taskFilters.set(e.id,{date:today>=e.start&&today<=e.end?today:e.start,taskId:'',shiftId:'',mode:'day'});
 const view=taskFilters.get(e.id);if(view.date<e.start||view.date>e.end)view.date=e.start;
 if(!(e.tasks||[]).some(t=>t.id===view.taskId))view.taskId='';return view;
}
function taskBoard(e){
 const view=taskViewFilter(e),manage=canManage(e.unit),tasks=e.tasks||[];
 const shifts=EventTasks.forDay(e,view.date,view.taskId);
 if(!shifts.some(s=>s.id===view.shiftId))view.shiftId='';
 const selectedShifts=shifts.filter(s=>!view.shiftId||s.id===view.shiftId);
 const list=view.mode==='task'?(e.taskShifts||[]).filter(s=>!view.taskId||s.taskId===view.taskId).sort((a,b)=>EventTasks.interval(a)[0]-EventTasks.interval(b)[0]):selectedShifts;
 const names=shift=>visibleParticipants(e).filter(p=>shift.people.includes(p.id)).sort((a,b)=>a.name.localeCompare(b.name,'he'));
 let roster='';if(selectedShifts.length)roster=EventTasks.rosterText(e,view.date,view.taskId,view.shiftId,visibleParticipants(e));
 const cards=list.map(shift=>'<article class="task-shift"><div class="sectionhead"><div><h3>'+esc(taskNames(e,shift.taskId))+'</h3><p>'+esc(EventTasks.timeLabel(shift))+(view.mode==='task'||shift.date!==view.date?' · התחלה '+format(shift.date,{day:'numeric',month:'short',year:'numeric'}):'')+'</p></div>'+pill(names(shift).length+' משתתפים')+'</div><div class="task-assignees">'+(names(shift).map(p=>pill(p.name)).join(' ')||'<span class="muted">טרם שובצו משתתפים</span>')+'</div>'+(shift.note?'<p class="spaced">'+esc(shift.note)+'</p>':'')+(manage?'<div class="actions spaced">'+btn('עריכת שיבוץ','taskShiftEdit',e.id+'|'+shift.id)+btn('מחיקת שיבוץ','taskShiftDelete',e.id+'|'+shift.id,'danger')+'</div>':'')+'</article>').join('');
 const catalog=tasks.map(task=>'<div class="row"><strong>'+esc(task.name)+(task.archived?' <span class="muted">(בארכיון)</span>':'')+'</strong>'+(manage?'<div class="actions">'+btn('עריכה','taskEdit',e.id+'|'+task.id)+btn(task.archived?'החזרה לשימוש':'העברה לארכיון','taskArchive',e.id+'|'+task.id)+'</div>':'')+'</div>').join('');
 dialog('משימות ושיבוץ — '+e.name,'<div class="actions">'+btn('חזרה לאירוע','taskBack',e.id)+(manage?btn('+ משימה חדשה','taskNew',e.id)+btn('+ שיבוץ חדש','taskShiftNew',e.id,'primary')+btn('שכפול שיבוצים','taskDuplicate',e.id)+btn('היסטוריית שינויים','taskHistory',e.id):'')+'</div><details class="spaced task-catalog"><summary>משימות האירוע ('+tasks.length+')</summary>'+(catalog||empty('טרם הוגדרו משימות'))+'</details><div class="task-toolbar spaced" data-event="'+esc(e.id)+'">'+select('תצוגה','taskViewMode',opt('day','יום נבחר',view.mode)+opt('task','כל התאריכים למשימה',view.mode),'id="taskBoardMode"')+field('יום להצגה ולהעתקה','taskDay',view.date,'date','id="taskBoardDate" min="'+e.start+'" max="'+e.end+'"')+select('משימה','taskFilter',opt('','כל המשימות',view.taskId)+tasks.map(t=>opt(t.id,t.name+(t.archived?' (בארכיון)':''),view.taskId)).join(''),'id="taskBoardTask"')+select('משמרת','shiftFilter',opt('','כל המשמרות',view.shiftId)+shifts.map(s=>opt(s.id,taskNames(e,s.taskId)+' — '+EventTasks.timeLabel(s)+(s.date!==view.date?' (התחלה ביום קודם)':''),view.shiftId)).join(''),'id="taskBoardShift"')+'</div><h3 class="spaced">'+(view.mode==='task'?'כל השיבוצים למשימה':'שיבוצים ביום הנבחר')+'</h3>'+ (cards||empty('אין שיבוצים בבחירה הזו'))+(roster?'<section class="task-roster spaced"><div class="sectionhead"><h2>שבצ״ק</h2>'+(['admin','command','logistics'].includes(user().role)?btn('העתקת שבצ״ק','taskCopy',e.id,'primary'):'')+'</div><pre>'+esc(roster)+'</pre></section>':''));
}
async function persistTaskChange(eid,change){
 const event=taskEvent(eid);if(!event||!canManage(event.unit))throw new Error('אין הרשאה לשינוי משימות באירוע');
 change(event);await save('השיבוצים נשמרו');taskBoard(taskEvent(eid));
}
function taskForm(e,task={}){
 const taskId=task.id||id();
 dialog(task.id?'עריכת משימה':'משימה חדשה באירוע','<form>'+field('שם המשימה','taskName',task.name||'','text','required maxlength="150"')+'<p class="notice">המשימה שייכת לאירוע הזה. את הימים, השעות והמשתתפים מגדירים בשיבוץ.</p></form>',async fd=>{
  const name=String(fd.get('taskName')||'').trim();if(!name)return 'יש להזין שם משימה';
  await persistTaskChange(e.id,current=>{const tasks=current.tasks||(current.tasks=[]);const existing=tasks.find(t=>t.id===taskId);if(existing)existing.name=name;else tasks.push({id:taskId,name,archived:false});});
 });
}
function archiveTask(e,task){
 dialog(task.archived?'החזרת משימה לשימוש':'העברת משימה לארכיון','<form><p>'+esc(task.name)+'</p><p class="notice">השיבוצים הקיימים נשמרים. משימה בארכיון לא תהיה זמינה לשיבוצים חדשים.</p></form>',()=>persistTaskChange(e.id,current=>{const target=current.tasks.find(t=>t.id===task.id);target.archived=!task.archived;}),'אישור');
}
function taskShiftForm(e,shift){
 const fresh=!shift,seriesId=shift?.seriesId||id();const idsByDate=new Map();
 const base=shift||{date:taskViewFilter(e).date,taskId:taskViewFilter(e).taskId||e.tasks?.find(t=>!t.archived)?.id,allDay:true,startTime:'08:00',endTime:'16:00',nextDay:false,people:[],note:''};
 const group=(e.taskShifts||[]).filter(s=>s.seriesId===seriesId).sort((a,b)=>a.date.localeCompare(b.date));
 const available=(e.tasks||[]).filter(t=>!t.archived||t.id===base.taskId);if(!available.length){taskForm(e);return;}
 const chosen=new Set(base.people);
 dialog(fresh?'שיבוץ חדש':'עריכת שיבוץ','<form><div class="formgrid">'+select('משימה','taskId',available.map(t=>opt(t.id,t.name,base.taskId)).join(''),'required')+(!fresh?select('היקף השינוי','editScope',opt('day','היום הזה בלבד','day')+opt('series','כל טווח השיבוץ','day')):'')+field('מתאריך','from',base.date,'date','required min="'+e.start+'" max="'+e.end+'"')+field('עד תאריך (כולל)','to',base.date,'date','required min="'+e.start+'" max="'+e.end+'"')+select('סוג שיבוץ','mode',opt('day','יום מלא',base.allDay?'day':'hours')+opt('hours','לפי שעות',base.allDay?'day':'hours'))+'<div id="taskHours" class="full formgrid">'+field('שעת התחלה','startTime',base.startTime||'08:00','time','required')+field('שעת סיום','endTime',base.endTime||'16:00','time','required')+'<label class="task-inline full"><input type="checkbox" name="nextDay" '+(base.nextDay?'checked':'')+'> מסתיים ביום הבא</label></div><p class="notice full">טווח תאריכים יוצר משמרת נפרדת בכל יום. שינוי בכל הטווח יחליף גם שינויים נקודתיים וייצור מחדש את הימים בטווח. חפיפות מול שיבוצים ויציאות יוצגו לאישור לפני השמירה.</p><div class="full"><h2>משתתפים מתוך האירוע</h2><input id="taskPersonSearch" type="search" placeholder="חיפוש משתתף" aria-label="חיפוש משתתף למשימה"><div id="taskPersonChoices" class="catalog-options spaced"></div></div><label class="full">הערה<textarea name="note" maxlength="2000" rows="2">'+esc(base.note||'')+'</textarea></label></div></form>',async fd=>{
  const from=String(fd.get('from')),to=String(fd.get('to'));const allDay=fd.get('mode')==='day';
  let dates;try{dates=EventTasks.datesBetween(from,to);}catch(error){return error.message;}
  if(from<e.start||to>e.end)return 'יש לבחור טווח בתוך האירוע';
  if(!fresh&&fd.get('editScope')!=='series'&&from!==to)return 'בעריכת יום יחיד יש לבחור אותו תאריך התחלה וסיום, או לבחור שינוי בכל טווח השיבוץ';
  const selected=[...chosen];const targetTask=String(fd.get('taskId'));
  const oldGroup=(fd.get('editScope')==='series'?group:shift?[shift]:[]);
  const records=dates.map(date=>{
   const old=oldGroup.find(s=>s.date===date);if(!idsByDate.has(date))idsByDate.set(date,old?.id||id());
   return {id:idsByDate.get(date),seriesId,taskId:targetTask,date,allDay,startTime:allDay?'':String(fd.get('startTime')),endTime:allDay?'':String(fd.get('endTime')),nextDay:allDay?false:fd.get('nextDay')==='on',people:selected,note:String(fd.get('note')||'')};
  });
  const removed=new Set(oldGroup.map(s=>s.id));
  const draft={...taskEvent(e.id),taskShifts:[...(taskEvent(e.id).taskShifts||[]).filter(s=>!removed.has(s.id)),...records]};
  try{EventTasks.validate(draft,people(),taskEvent(e.id));}catch(error){return error.message;}
  await persistTaskChange(e.id,current=>{current.taskShifts=draft.taskShifts;});
 });
 const form=$('dialog-content').querySelector('form');
 const toggleHours=()=>{const dayMode=form.elements.mode.value==='day';$('taskHours').hidden=dayMode;for(const input of $('taskHours').querySelectorAll('input'))input.disabled=dayMode;};form.elements.mode.onchange=toggleHours;toggleHours();
 if(form.elements.editScope)form.elements.editScope.onchange=()=>{const whole=form.elements.editScope.value==='series';form.elements.from.value=whole?group[0].date:shift.date;form.elements.to.value=whole?group.at(-1).date:shift.date;};
 const draw=()=>{
  const query=$('taskPersonSearch').value.trim().toLocaleLowerCase();
  const list=visibleParticipants(e).filter(p=>reserveStatus(p)==='פעיל'||base.people.includes(p.id)).sort((a,b)=>a.name.localeCompare(b.name,'he')).filter(p=>p.name.toLocaleLowerCase().includes(query));
  $('taskPersonChoices').innerHTML=list.map(p=>'<label class="catalog-option"><input type="checkbox" name="taskPerson" value="'+esc(p.id)+'" '+(chosen.has(p.id)?'checked':'')+'><span>'+esc(p.name)+(reserveStatus(p)!=='פעיל'?' (אינו פעיל)':'')+'</span></label>').join('')||empty('אין משתתפים מתאימים באירוע');
 };
 $('taskPersonSearch').oninput=draw;$('taskPersonChoices').onchange=ev=>{if(ev.target.checked)chosen.add(ev.target.value);else chosen.delete(ev.target.value);};draw();
}
function deleteTaskShift(e,shift){
 const group=(e.taskShifts||[]).filter(s=>s.seriesId===shift.seriesId);
 dialog('מחיקת שיבוץ','<form><p>'+esc(taskNames(e,shift.taskId))+' — '+format(shift.date)+'</p>'+ (group.length>1?select('היקף המחיקה','scope',opt('day','היום הזה בלבד','day')+opt('series','כל טווח השיבוץ','day')):'')+'<p class="notice">התיעוד הקודם יישמר בהיסטוריית השינויים.</p></form>',fd=>persistTaskChange(e.id,current=>{current.taskShifts=current.taskShifts.filter(s=>fd.get('scope')==='series'?s.seriesId!==shift.seriesId:s.id!==shift.id);}),'מחיקת שיבוץ');
}
async function copyTaskRoster(e,button){
 const view=taskViewFilter(e);const text=EventTasks.rosterText(e,view.date,view.taskId,view.shiftId,visibleParticipants(e));button.disabled=true;
 try{await navigator.clipboard.writeText(text);$('toast').textContent='השבצ״ק הועתק';clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',4000);}
 catch{dialog('שבצ״ק להעתקה','<p>אפשר לסמן ולהעתיק את הטקסט ידנית.</p><textarea id="taskRosterText" aria-label="שבצ״ק להעתקה" dir="rtl" rows="16" readonly style="width:100%">'+esc(text)+'</textarea><div class="formfoot">'+btn('סימון הטקסט','taskSelectText',e.id)+btn('חזרה לשיבוצים','taskBoard',e.id)+'</div>');$('taskRosterText').focus();$('taskRosterText').select();}
 finally{button.disabled=false;}
}
async function taskHistory(e){
 try{
  const response=await fetch('/api/task-history?event='+encodeURIComponent(e.id),{cache:'no-store',credentials:'same-origin'});const data=await response.json();if(!response.ok)throw new Error(data.error);
  const snapshot=state=>{const roster=state.roster||[];return '<p>משימות: '+esc((state.tasks||[]).map(t=>t.name+(t.archived?' (בארכיון)':'')).join(', ')||'לא הוגדרו')+'</p><ul>'+((state.taskShifts||[]).map(s=>'<li>'+esc((state.tasks||[]).find(t=>t.id===s.taskId)?.name||'משימה')+' — '+esc(s.date)+' — '+esc(EventTasks.timeLabel(s))+': '+esc(s.people.map(id=>roster.find(p=>p.id===id)?.name||'חייל שהוסר').join(', ')||'ללא משתתפים')+'</li>').join('')||'<li>ללא שיבוצים</li>')+'</ul>';};
  dialog('היסטוריית שיבוצים — '+e.name,btn('חזרה לשיבוצים','taskBoard',e.id)+(data.history.length?data.history.map(entry=>'<details class="task-audit spaced"><summary>'+esc(loanDate(entry.at))+' — '+esc(entry.actor.name||entry.actor.email)+'</summary><h3>לפני</h3>'+snapshot(entry.before_data)+'<h3>אחרי</h3>'+snapshot(entry.after_data)+'</details>').join(''):empty('אין עדיין שינויים מתועדים'))+'<p class="spaced muted">מוצגים עד 100 השינויים האחרונים.</p>');
 }catch(error){$('toast').textContent=error.message;}
}
document.addEventListener('click',async ev=>{
 const button=ev.target.closest('[data-action]');if(!button||!currentUser||!button.dataset.action.startsWith('task'))return;
 const action=button.dataset.action;const [eid,target]=String(button.dataset.id||'').split('|');const e=events().find(e=>e.id===eid);if(!e)return;
 try{
  if(action==='taskBack')showEvent(e);
  else if(action==='taskBoard')taskBoard(e);
  else if(action==='taskCopy'&&['admin','command','logistics'].includes(user().role))await copyTaskRoster(e,button);
  else if(action==='taskSelectText'){$('taskRosterText')?.focus();$('taskRosterText')?.select();}
  else if(canManage(e.unit)){
   if(action==='taskNew')taskForm(e);
   else if(action==='taskHistory')await taskHistory(e);
   else if(action==='taskShiftNew')taskShiftForm(e);
   else if(action==='taskEdit'){const task=e.tasks?.find(t=>t.id===target);if(task)taskForm(e,task);}
   else if(action==='taskArchive'){const task=e.tasks?.find(t=>t.id===target);if(task)archiveTask(e,task);}
   else if(action==='taskShiftEdit'){const shift=e.taskShifts?.find(s=>s.id===target);if(shift)taskShiftForm(e,shift);}
   else if(action==='taskShiftDelete'){const shift=e.taskShifts?.find(s=>s.id===target);if(shift)deleteTaskShift(e,shift);}
  }
 }catch(error){$('toast').textContent=error.message;}
});
document.addEventListener('change',ev=>{
 if(!['taskBoardDate','taskBoardTask','taskBoardShift','taskBoardMode'].includes(ev.target.id))return;
 const toolbar=ev.target.closest('[data-event]');const e=events().find(e=>e.id===toolbar?.dataset.event);if(!e)return;
 const view=taskViewFilter(e);
 if(ev.target.id==='taskBoardMode'){view.mode=ev.target.value;view.shiftId='';if(view.mode==='task'&&!view.taskId)view.taskId=e.tasks?.[0]?.id||'';}
 if(ev.target.id==='taskBoardDate'){if(!EventTasks.validDate(ev.target.value)||ev.target.value<e.start||ev.target.value>e.end){$('toast').textContent='יש לבחור יום בתוך האירוע';return;}view.date=ev.target.value;view.shiftId='';}
 if(ev.target.id==='taskBoardTask'){view.taskId=ev.target.value;view.shiftId='';}
 if(ev.target.id==='taskBoardShift')view.shiftId=ev.target.value;
 taskBoard(e);
});


let dailyView=null;
function dailyScreen(){
 const now=CommanderTools.israelClock();if(!dailyView)dailyView={...now};
 const day=CommanderTools.dailySnapshot(events(),people(),dailyView.date,dailyView.time);
 const personName=pid=>people().find(p=>p.id===pid)?.name||'';
 const names=list=>list.length?'<div class="task-assignees">'+list.map(p=>btn(p.name,'person',p.id)).join('')+'</div>':empty('אין חיילים ברשימה הזו');
 const metric=(label,number)=>'<div class="metric"><div>'+label+'</div><strong>'+number+'</strong></div>';
 const leaveList=(list,key)=>list.length?table(['חייל','אירוע','שעה','סיבת יציאה / לאן יוצא'],list.map(l=>[esc(personName(l.person)),esc(l.eventName),esc(l[key]||'לא הוזנה'),'<span class="leave-reason">'+esc(l.reason||'—')+'</span>'])):empty('אין תנועות מתוכננות');
 return head('היום שלי','תמונת מצב לפי התכנון באירועים — אינה דיווח נוכחות בפועל',btn('עכשיו','dailyNow','','primary'))+
 card('<div class="toolbar daily-toolbar">'+field('תאריך','dailyDate',dailyView.date,'date','id="dailyDate" required')+field('שעה לפי שעון ישראל','dailyTime',dailyView.time,'time','id="dailyTime" required')+'</div><p class="muted">המצב מחושב לפי האירועים, היציאות והשיבוצים בתאריך ובשעה שנבחרו.</p>')+
 '<div class="metrics spaced">'+metric('משתתפים באירועי היום',day.participants.length)+metric('במסגרת לפי התכנון',day.present.length)+metric('ביציאה בשעה שנבחרה',day.outside.length)+metric('ללא שיבוץ בשעה שנבחרה',day.unassigned.length)+'</div>'+
 (!day.events.length?card(empty('אין אירועים בתאריך שנבחר. אפשר לבחור יום אחר.')):
 '<div class="cols">'+card(section('במסגרת לפי התכנון')+names(day.present))+card(section('ביציאה')+names(day.outside))+card(section('משובצים בשעה שנבחרה')+names(day.assigned))+card(section('במסגרת וללא שיבוץ בשעה שנבחרה')+names(day.unassigned))+card(section('יוצאים ביום הנבחר')+leaveList(day.leaving,'outTime'))+card(section('חוזרים ביום הנבחר')+leaveList(day.returning,'backTime'))+'</div>'+
 (day.unknownTimes?'<p class="notice spaced">כשלא הוזנה שעת יציאה או חזרה, היציאה מחושבת מתחילת יום היציאה ועד סוף יום החזרה.</p>':'')+
 card(section('משימות לאורך היום')+(day.shifts.length?day.shifts.map(s=>'<article class="task-shift"><div class="sectionhead"><div><h3>'+esc(s.taskName)+'</h3><p>'+esc(s.eventName)+' · '+esc(EventTasks.timeLabel(s))+(s.date!==dailyView.date?' · התחלה '+format(s.date):'')+'</p></div>'+btn('לשיבוצים','dailyTask',s.eventId)+'</div><div class="task-assignees">'+(s.people.map(pid=>pill(personName(pid))).join(' ')||'<span class="muted">טרם שובצו חיילים</span>')+'</div></article>').join(''):empty('אין משימות ביום הזה')))+card(section('אירועי היום')+day.events.map(eventRow).join('')));
}
function taskDuplicateForm(e){
 const view=taskViewFilter(e);
 dialog('שכפול שיבוצים','<form><div class="formgrid">'+field('תחילת טווח המקור','from',view.date,'date','required min="'+e.start+'" max="'+e.end+'"')+field('סוף טווח המקור (כולל)','to',view.date,'date','required min="'+e.start+'" max="'+e.end+'"')+field('העתקה החל מתאריך','target',view.date<e.end?EventTasks.nextDate(view.date):e.end,'date','required min="'+e.start+'" max="'+e.end+'"')+'<label class="task-inline full"><input type="checkbox" name="includePeople" checked> העתקה גם של החיילים המשובצים</label><p class="notice full">אפשר להעתיק יום או טווח ימים בתוך האירוע. כל השיבוצים שמתחילים בטווח יועתקו לפי הפרש הימים; משמרות לילה שומרות על שעותיהן. שיבוץ זהה שכבר קיים ביעד ידולג. שיבוצים קיימים לא יוחלפו.</p></div></form>',fd=>{
  const preview=CommanderTools.copyShifts(e,String(fd.get('from')),String(fd.get('to')),String(fd.get('target')),fd.get('includePeople')==='on',people(),id);
  if(!preview.records.length)return 'אין שיבוצים חדשים להעתקה. '+preview.skipped+' שיבוצים זהים כבר קיימים ביעד.';
  taskDuplicatePreview(e,preview);
 },'תצוגה מקדימה');
}
function taskDuplicatePreview(e,preview){
 const oldKeys=new Set(EventTasks.conflicts(e).map(w=>w.key));const warnings=EventTasks.conflicts(preview.event).filter(w=>!oldKeys.has(w.key));
 dialog('אישור שכפול שיבוצים','<form><p>ייווצרו '+preview.records.length+' שיבוצים חדשים. '+preview.skipped+' שיבוצים זהים דולגו.</p>'+table(['תאריך','משימה','שעות','משתתפים'],preview.records.map(s=>[format(s.date),esc(taskNames(e,s.taskId)),esc(EventTasks.timeLabel(s)),s.people.length]))+(warnings.length?'<div class="notice spaced">נמצאו '+warnings.length+' חפיפות. לפני שמירה יידרש אישור מפורש.</div>':'')+'</form>',async()=>{
  const current=taskEvent(e.id);if(!current||current._version!==e._version)throw new Error('האירוע השתנה. יש לפתוח מחדש את השכפול');
  await persistTaskChange(e.id,event=>{event.taskShifts=[...(event.taskShifts||[]),...preview.records];});
 },'אישור שכפול');
}
let completionSearch='',completionPreview=null,excelLibraryPromise;
const completionPeople=()=>people().filter(p=>canManage(p.unit));
function completionScreen(){
 const list=completionPeople().filter(p=>ProfileCompletion.missing(p).length&&(!completionSearch||[p.name,p.number].join(' ').includes(completionSearch))).sort((a,b)=>a.name.localeCompare(b.name,'he'));
 return head('השלמת פרטים','איסוף פרטים בלי כניסת החיילים לאפליקציה')+
 card('<p>אפשר להעתיק בקשה אישית לווטסאפ, או להוריד קובץ אקסל למילוי ולהעלות אותו בחזרה. יתווספו רק פרטים חסרים; לפני שמירה תוצג רשימת השינויים.</p><div class="actions spaced">'+btn('הורדת אקסל למסגרת','completionExport','','primary')+btn('קליטת אקסל שמולא','completionImport')+'</div><p class="muted spaced">לשליחה לחייל בודד, השתמש בכפתור ״אקסל אישי״ ליד שמו. הקובץ יכלול רק אותו.</p>')+
 card('<label>חיפוש חייל<input type="search" id="completionSearch" value="'+esc(completionSearch)+'" placeholder="שם או מספר אישי"></label><p class="spaced">'+list.length+' חיילים עם פרטים חסרים בתצוגה</p><div id="completionRows">'+completionRows(list)+'</div>');
}
function completionRows(list){return list.length?table(['חייל','מספר אישי','פרטים חסרים','פעולות'],list.map(p=>[esc(p.name),esc(p.number||'—'),ProfileCompletion.missing(p).map(f=>pill(f.label)).join(' '),'<div class="actions">'+btn('העתקת בקשה','completionRequest',p.id)+btn('אקסל אישי','completionExport',p.id)+btn('כרטיס חייל','person',p.id)+'</div>'])):empty('לא נמצאו חיילים עם פרטים חסרים');}
function excelLibrary(){
 if(window.ExcelJS)return Promise.resolve(window.ExcelJS);
 if(!excelLibraryPromise)excelLibraryPromise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/vendor/exceljs.min.js';script.onload=()=>window.ExcelJS?resolve(window.ExcelJS):reject(new Error('לא ניתן לטעון את כלי האקסל'));script.onerror=()=>reject(new Error('לא ניתן לטעון את כלי האקסל. יש לבדוק את החיבור ולנסות שוב'));document.head.appendChild(script);}).catch(error=>{excelLibraryPromise=null;throw error;});
 return excelLibraryPromise;
}
async function exportCompletion(personId){
 const list=completionPeople().filter(p=>(!personId||p.id===personId)&&ProfileCompletion.missing(p).length);if(!list.length)throw new Error('אין פרטים חסרים לייצוא');
 const lib=await excelLibrary(),book=await ProfileCompletion.workbook(lib,list);
 const data=await book.xlsx.writeBuffer(),blob=new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob);
 const a=document.createElement('a');a.href=url;a.download='השלמת-פרטים-'+(personId?list[0].name.replace(/[^\p{L}\p{N} -]/gu,''):'מסגרת')+'-'+today+'.xlsx';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function completionImportForm(){
 completionPreview=null;
 dialog('קליטת פרטים מאקסל','<form><label>קובץ שמולא<input name="file" type="file" accept=".xlsx" required></label><p class="notice spaced">יש להשתמש בקובץ שיוצא ממסך זה. תאים ריקים לא ימחקו נתונים. ערכים קיימים לא יוחלפו. הקובץ יעובד לתצוגה מקדימה לפני כל שמירה.</p></form>',async(fd,form)=>{
  const file=form.elements.file.files[0];if(!file||!/\.xlsx$/i.test(file.name))return 'יש לבחור קובץ xlsx';if(file.size>2*1024*1024)return 'הקובץ גדול מדי. יש לבחור קובץ עד 2MB';
  const lib=await excelLibrary(),book=new lib.Workbook();try{await book.xlsx.load(await file.arrayBuffer());}catch{throw new Error('לא ניתן לקרוא את הקובץ. יש לבחור קובץ xlsx תקין שיוצא מהמערכת');}
  completionPreview=ProfileCompletion.plan(ProfileCompletion.readWorkbook(book),completionPeople());completionPreviewDialog();
 },'בדיקה ותצוגה מקדימה');
}
function completionPreviewDialog(){
 const preview=completionPreview;
 dialog('בדיקת השלמת פרטים','<form><p>'+preview.updates.length+' חיילים לעדכון. '+preview.ignored+' תאים עם נתונים קיימים דולגו.</p>'+(preview.issues.length?'<div class="notice spaced"><strong>יש לתקן את השגיאות בקובץ ולקלוט מחדש. דבר לא יישמר כעת.</strong><ul>'+preview.issues.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></div>':'')+(preview.updates.length?table(['חייל','פרט','ערך שיוכנס'],preview.updates.flatMap(p=>p.changes.map(c=>[esc(p.name),esc(c.label),esc(c.value)]))):empty('אין פרטים חדשים להשלמה'))+'</form><div class="actions spaced">'+btn('בחירת קובץ אחר','completionImport')+'</div>',async()=>{
  if(preview.issues.length)throw new Error('יש לתקן את השגיאות בקובץ לפני שמירה');if(!preview.updates.length)throw new Error('אין שינויים לשמירה');
  for(const update of preview.updates){const p=state.people.find(p=>p.id===update.id);if(!p||!canManage(p.unit)||p._version!==update.version)throw new Error('נתוני החייל השתנו מאז הבדיקה. יש לקלוט מחדש את הקובץ');}
  for(const update of preview.updates)Object.assign(state.people.find(p=>p.id===update.id),update.patch);
  await finish('הפרטים החסרים נשמרו במסד הנתונים',{completion:true});completionPreview=null;
 },'שמירת הפרטים החסרים');
 if(preview.issues.length||!preview.updates.length)$('dialog-content').querySelector('[type="submit"]').disabled=true;
}
async function completionRequest(p){
 const text=ProfileCompletion.requestText(p);try{await navigator.clipboard.writeText(text);$('toast').textContent='הבקשה הועתקה. אפשר להדביק אותה בווטסאפ';}
 catch{dialog('בקשה להשלמת פרטים','<textarea id="completionRequestText" rows="15" readonly style="width:100%" aria-label="בקשה להשלמת פרטים">'+esc(text)+'</textarea>');$('completionRequestText').focus();$('completionRequestText').select();}
}
document.addEventListener('click',async ev=>{
 const button=ev.target.closest('[data-action]');if(!button||!currentUser)return;const action=button.dataset.action,ident=button.dataset.id;
 if(!['dailyNow','dailyTask','taskDuplicate','completionOpen','completionExport','completionImport','completionRequest'].includes(action))return;
 try{
  if(action==='dailyNow'){dailyView=CommanderTools.israelClock();render();}
  else if(action==='dailyTask'){const e=taskEvent(ident);if(e){taskViewFilter(e).date=dailyView.date;taskBoard(e);}}
  else if(action==='taskDuplicate'){const e=taskEvent(ident);if(e&&canManage(e.unit))taskDuplicateForm(e);}
  else if(canManage(user().unit)){
   if(action==='completionOpen')location.hash='completion';
   else if(action==='completionImport')completionImportForm();
   else if(action==='completionExport'){button.disabled=true;try{await exportCompletion(ident);}finally{button.disabled=false;}}
   else if(action==='completionRequest'){const p=completionPeople().find(p=>p.id===ident);if(p)await completionRequest(p);}
  }
 }catch(error){dialog('הפעולה לא הושלמה','<p role="alert">'+esc(error.message||'יש לנסות שוב')+'</p>');}
});
document.addEventListener('change',ev=>{
 if(!currentUser)return;
 if(['dailyDate','dailyTime'].includes(ev.target.id)&&ev.target.value){const value=ev.target.value;dailyView= dailyView||CommanderTools.israelClock();if(ev.target.id==='dailyDate'){if(!EventTasks.validDate(value))return;dailyView.date=value;}else{if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return;dailyView.time=value;}render();}
});
document.addEventListener('input',ev=>{if(ev.target.id==='completionSearch'){completionSearch=ev.target.value.trim();const list=completionPeople().filter(p=>ProfileCompletion.missing(p).length&&[p.name,p.number].join(' ').includes(completionSearch)).sort((a,b)=>a.name.localeCompare(b.name,'he'));$('completionRows').innerHTML=completionRows(list);}});

loadSession();



