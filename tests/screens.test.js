import test from 'node:test';
import assert from 'node:assert/strict';
import {readData} from '../lib/data-store.js';
import {app,admin,command,mutate,wait,submit,change,click,navigate} from './helpers/browser.js';

test('home, team search/status/unit filters and navigation show scoped active data and remain safe with HTML in names',async()=>{
 const a=await app(),{w,db}=a;try{
  assert.equal(w.document.querySelector('.metric strong').textContent,'2');assert.ok(!w.document.getElementById('view').textContent.includes('חייל במסגרת אחרת'));
  navigate(w,'people');assert.equal(w.document.querySelectorAll('#rosterRows tbody tr').length,2);change(w,w.document.getElementById('statusFilter'),'');assert.equal(w.document.querySelectorAll('#rosterRows tbody tr').length,3);change(w,w.document.getElementById('statusFilter'),'גר בחו"ל');assert.match(w.document.getElementById('rosterRows').textContent,/גדי בדיקה/);
  change(w,w.document.getElementById('statusFilter'),'פעיל');const search=w.document.getElementById('search');search.value='1000002';search.dispatchEvent(new w.Event('input',{bubbles:true}));assert.match(w.document.getElementById('rosterRows').textContent,/ברק בדיקה/);assert.ok(!w.document.getElementById('rosterRows').textContent.includes('אביב בדיקה'));
  const p=(await readData(db,command)).people.find(p=>p.id==='one');await mutate(db,command,[{kind:'people',version:p._version,data:{...p,name:'<img src=x onerror="window.attacked=true">'}}]);await a.refresh();w.eval("filters.search='';filters.status='פעיל';render()");assert.equal(w.document.querySelector('#rosterRows img'),null);assert.ok(w.document.getElementById('rosterRows').textContent.includes('<img'));assert.equal(w.attacked,undefined);
  navigate(w,'unknown');assert.match(w.document.getElementById('crumb').textContent,/סקירה כללית/);navigate(w,'admin');assert.equal(w.document.querySelector('a[href="#admin"]'),null);assert.match(w.document.getElementById('crumb').textContent,/סקירה כללית/);
 }finally{await a.close();}
});

test('soldier card saves family, vehicle, weapon and catalog selections through the real API and removes family details on status change',async()=>{
 const a=await app(),{w,db}=a;try{
  await mutate(db,admin,['licenses','courses','qualifications'].map((category,i)=>({kind:'catalogs',data:{id:'catalog'+i,name:'אפשרות '+category,category}})));await a.refresh();
  w.eval("personForm(state.people.find(p=>p.id==='one'))");let f=w.document.querySelector('form');f.elements.phone.value='0540000001';f.elements.vehicleType.value='רכב בדיקה';f.elements.vehicleNumber.value='12345678';f.elements.weaponType.value='M4';f.elements.weaponSide.value='שמאל';change(w,f.elements.marital,'נשוי/אה');f.elements.partner.value='בת זוג בדיקה';f.elements.partnerPhone.value='0540000002';f.elements.childCount.value='1';f.elements.childCount.dispatchEvent(new w.Event('input',{bubbles:true}));f.elements.childName0.value='ילד בדיקה';f.elements.childAge0.value='4';
  for(const cat of ['licenses','courses','qualifications'])f.querySelector('[name="'+cat+'"]').click();await submit(w);
  let p=(await readData(db,command)).people.find(p=>p.id==='one');assert.equal(p.weaponSide,'שמאל');assert.equal(p.vehicleNumber,'12345678');assert.equal(p.children[0].name,'ילד בדיקה');assert.equal(p.partnerPhone,'0540000002');assert.deepEqual(p.courses,['אפשרות courses']);
  w.eval("personForm(state.people.find(p=>p.id==='one'))");f=w.document.querySelector('form');assert.equal(f.elements.phone.value,'0540000001');change(w,f.elements.marital,'רווק/ה');await submit(w);p=(await readData(db,command)).people.find(p=>p.id==='one');assert.deepEqual(p.children,[]);assert.equal(p.partner,'');
 }finally{await a.close();}
});

test('calendar creates and edits an event, validates leave chronology, edits/deletes leave and then deletes the event',async()=>{
 const a=await app(),{w,db}=a;try{
  navigate(w,'calendar');const original=w.document.querySelector('.monthhead h2').textContent;click(w,'next');assert.notEqual(w.document.querySelector('.monthhead h2').textContent,original);click(w,'prev');assert.equal(w.document.querySelector('.monthhead h2').textContent,original);
  click(w,'eventNew');let f=w.document.querySelector('form');f.elements.name.value='אירוע בדיקה';f.elements.start.value='2027-02-21';f.elements.end.value='2027-02-25';f.querySelector('[name="person"][value="one"]').click();await submit(w);let e=(await readData(db,command)).events[0];assert.deepEqual(e.people,['one']);
  w.eval('showEvent(state.events[0])');click(w,'leaveNew');f=w.document.querySelector('form');f.elements.out.value='2027-02-22';f.elements.back.value='2027-02-22';f.elements.outTime.value='16:00';f.elements.backTime.value='08:00';await submit(w);assert.match(f.querySelector('[role="alert"]').textContent,/החזרה חייבת/);assert.equal((await readData(db,command)).events[0].leaves.length,0);
  f.elements.back.value='2027-02-23';await submit(w);assert.equal((await readData(db,command)).events[0].leaves.length,1);click(w,'leaveEdit');f=w.document.querySelector('form');f.elements.backTime.value='09:00';await submit(w);assert.equal((await readData(db,command)).events[0].leaves[0].backTime,'09:00');click(w,'leaveDelete');await submit(w);assert.equal((await readData(db,command)).events[0].leaves.length,0);
  w.eval('showEvent(state.events[0])');click(w,'eventEdit');f=w.document.querySelector('form');f.elements.name.value='אירוע עודכן';await submit(w);assert.equal((await readData(db,command)).events[0].name,'אירוע עודכן');w.eval('showEvent(state.events[0])');click(w,'eventDelete');await submit(w);assert.equal((await readData(db,command)).events.length,0);
 }finally{await a.close();}
});

test('stock UI creates, rejects negative quantities atomically, updates and deletes items; failed network saves keep persisted data',async()=>{
 const a=await app(),{w,db}=a;try{
  navigate(w,'stock');click(w,'stockNew');let f=w.document.querySelector('form');f.elements.name.value='ציוד בדיקה';f.elements.qty.value='5';f.elements.min.value='2';await submit(w);assert.equal((await readData(db,command)).stock[0].qty,5);
  click(w,'stockEdit');f=w.document.querySelector('form');f.elements.qty.value='-1';await submit(w);assert.match(f.querySelector('[role="alert"]').textContent,/כמות/);assert.equal((await readData(db,command)).stock[0].qty,5);f.elements.qty.value='1';await submit(w);assert.match(w.document.getElementById('view').textContent,/מתחת לסף/);
  const realFetch=w.fetch;w.fetch=async()=>{throw new Error('אין חיבור בדיקה');};click(w,'stockEdit');f=w.document.querySelector('form');f.elements.qty.value='9';await submit(w);assert.match(f.querySelector('[role="alert"]').textContent,/אין חיבור/);assert.equal(w.eval('state.stock[0].qty'),1);w.fetch=realFetch;w.document.getElementById('modal').close();click(w,'stockDelete');await submit(w);assert.equal((await readData(db,command)).stock.length,0);
 }finally{await a.close();}
});

test('admin UI manages system catalogs and accounts without allowing self-removal',async()=>{
 const a=await app(admin),{w,db}=a;try{
  navigate(w,'catalogs');for(const category of ['licenses','courses','qualifications','lifeStatuses']){
   w.document.querySelector('[data-action="catalogNew"][data-id="'+category+'"]').click();w.document.querySelector('form').elements.name.value='חדש '+category;await submit(w);
  }assert.equal((await readData(db,admin)).catalogs.filter(c=>c.name.startsWith('חדש ')).length,4);
  const ident=(await readData(db,admin)).catalogs.find(c=>c.category==='courses').id;w.document.querySelector('[data-action="catalogDelete"][data-id="'+ident+'"]').click();await submit(w);assert.ok(!(await readData(db,admin)).catalogs.some(c=>c.id===ident));
  navigate(w,'admin');click(w,'userNew');let f=w.document.querySelector('form');f.elements.name.value='משתמש בדיקה';f.elements.email.value='new@example.com';f.elements.unit.value='a';await submit(w);assert.ok((await readData(db,admin)).users.some(u=>u.email==='new@example.com'));
  w.document.querySelector('[data-action="userEdit"][data-id="new@example.com"]').click();f=w.document.querySelector('form');f.elements.role.value='logistics';await submit(w);assert.equal((await readData(db,admin)).users.find(u=>u.email==='new@example.com').role,'logistics');w.document.querySelector('[data-action="userDelete"][data-id="new@example.com"]').click();await submit(w);assert.ok(!(await readData(db,admin)).users.some(u=>u.email==='new@example.com'));
  w.document.querySelector('[data-action="userDelete"][data-id="admin@example.com"]').click();await submit(w);assert.match(w.document.querySelector('[role="alert"]').textContent,/אדמין/);assert.ok((await readData(db,admin)).users.some(u=>u.email===admin.email));
 }finally{await a.close();}
});

test('member UI is read-only, hides admin/stock/completion routes and never exposes other team cards',async()=>{
 const a=await app({role:'member',unit:'a',person:'one',email:'member@example.com',name:'חייל בדיקה'}),{w}=a;try{
  navigate(w,'people');assert.match(w.document.getElementById('rosterRows').textContent,/אביב בדיקה/);assert.ok(!w.document.getElementById('rosterRows').textContent.includes('ברק בדיקה'));assert.equal(w.document.querySelector('[data-action="personNew"]'),null);click(w,'person');assert.ok([...w.document.querySelectorAll('dialog input,dialog select')].every(input=>input.disabled));
  for(const page of ['admin','catalogs','stock','completion']){navigate(w,page);assert.match(w.document.getElementById('crumb').textContent,/סקירה כללית/);assert.equal(w.document.querySelector('a[href="#'+page+'"]'),null);}
  assert.equal(a.writes(),0);
 }finally{await a.close();}
});

test('report CSV exports only scoped events and escapes spreadsheet formula injection',async()=>{
 const a=await app(),{w,db}=a;try{
  await mutate(db,admin,[{kind:'events',data:{id:'e1',name:'=HYPERLINK("x")',unit:'a',start:'2027-02-21',end:'2027-02-22',people:['one'],leaves:[]}},{kind:'events',data:{id:'e2',name:'אירוע מסגרת אחרת',unit:'b',start:'2027-02-21',end:'2027-02-22',people:['outside'],leaves:[]}}]);await a.refresh();navigate(w,'reports');assert.ok(!w.document.getElementById('view').textContent.includes('אירוע מסגרת אחרת'));let contents='';w.Blob=class{constructor(parts){contents=parts.join('');}};w.URL.createObjectURL=()=> 'blob:https://soliders.vercel.app/test';w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){};click(w,'csv');assert.ok(contents.includes("'=HYPERLINK"));assert.ok(!contents.includes('אירוע מסגרת אחרת'));assert.match(contents,/משתתפים/);
 }finally{await a.close();}
});

test('double-submit cannot create duplicate event writes',async()=>{
 const a=await app(),{w,db}=a;try{
  w.eval('eventForm()');const f=w.document.querySelector('form');f.elements.name.value='אירוע יחיד';f.elements.start.value='2027-02-21';f.elements.end.value='2027-02-21';const ev=()=>new w.Event('submit',{bubbles:true,cancelable:true});f.dispatchEvent(ev());f.dispatchEvent(ev());await wait(()=>!w.document.getElementById('modal').open);assert.equal(a.writes(),1);assert.equal((await readData(db,command)).events.length,1);
 }finally{await a.close();}
});
