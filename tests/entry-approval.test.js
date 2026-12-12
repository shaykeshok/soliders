import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'');
const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
function setup(){
 const dom=new JSDOM(html,{url:'https://soliders.vercel.app/',runScripts:'outside-only'});
 const {window}=dom;
 window.structuredClone=structuredClone;
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
 window.fetch=async()=>({ok:false,status:503,json:async()=>({error:'DB_NOT_CONFIGURED'})});
 vm.runInContext(source+`\ncurrentUser={id:'commander',role:'command',unit:'a',name:'מפקד'};
 state.people=[
  {id:'one',unit:'a',name:'חייל ראשון',phone:'0500000001',number:'00123',identity:'000000001',vehicleType:'רכב בדיקה',vehicleColor:'לבן',vehicleNumber:'001-23-456'},
  {id:'two',unit:'a',name:'חייל שמצטרף בהמשך',phone:'0500000002',number:'00124',identity:'000000002'},
  {id:'other',unit:'b',name:'מחוץ למסגרת'}
 ];
 state.events=[{id:'event',unit:'a',name:'פעילות בדיקה',type:'אימון',start:'2026-12-13',end:'2026-12-17',people:['one','two','other'],leaves:[{id:'leave',person:'two',out:'2026-12-13',back:'2026-12-15'}]}];`,dom.getInternalVMContext());
 return dom;
}

test('copy format has exact title, true event start date and all authorized participants regardless of leaves',()=>{
 const dom=setup();try{
  const text=dom.window.eval('entryApprovalText(state.events[0])');
  assert.ok(text.startsWith('פורמט אישור כניסה למשמר הנגב סיירת 846\nיום ראשון תאריך 13/12/2026\n\n'));
  assert.ok(text.includes('שם מלא: חייל ראשון\nפלאפון: 0500000001\nמ.א.: 00123\nת.ז.: 000000001\nסוג רכב: רכב בדיקה\nצבע: לבן\nמספר רכב: 001-23-456'));
  assert.ok(text.includes('שם מלא: חייל שמצטרף בהמשך'));
  assert.ok(!text.includes('מחוץ למסגרת'));
  assert.ok(!text.includes('15/12/2026'));
  assert.ok(text.includes('סוג רכב: לא הוזן\nצבע: לא הוזן\nמספר רכב: לא הוזן'));
 }finally{dom.window.close();}
});

test('invalid dates and empty participant lists produce actionable errors',()=>{
 const dom=setup();try{
  dom.window.eval("state.events[0].start='2026-02-31'");
  assert.throws(()=>dom.window.eval('entryApprovalText(state.events[0])'),/תאריך/);
  dom.window.eval("state.events[0].start='2026-12-13';state.events[0].people=[]");
  assert.throws(()=>dom.window.eval('entryApprovalText(state.events[0])'),/אין משתתפים/);
 }finally{dom.window.close();}
});

test('event copy button writes text to clipboard and exposes manual copy if permission is denied',async()=>{
 const dom=setup();try{
  let copied='';
  Object.defineProperty(dom.window.navigator,'clipboard',{configurable:true,value:{writeText:async value=>{copied=value;}}});
  dom.window.eval('showEvent(state.events[0])');
  const button=dom.window.document.querySelector('[data-action="copyEntryApprovals"]');
  assert.ok(button);
  await dom.window.eval('copyEntryApprovals(state.events[0],document.querySelector(\'[data-action="copyEntryApprovals"]\'))');
  assert.equal(copied,dom.window.eval('entryApprovalText(state.events[0])'));
  assert.equal(button.disabled,false);
  Object.defineProperty(dom.window.navigator,'clipboard',{value:{writeText:async()=>{throw new Error('denied');}}});
  await dom.window.eval('copyEntryApprovals(state.events[0],document.querySelector(\'[data-action="copyEntryApprovals"]\'))');
  const fallback=dom.window.document.getElementById('entryApprovalText');
  assert.equal(fallback.value,copied);
  assert.equal(fallback.selectionEnd,copied.length);
  dom.window.eval("currentUser={role:'member',unit:'a',person:'one'};showEvent(state.events[0])");
  assert.equal(dom.window.document.querySelector('[data-action="copyEntryApprovals"]'),null);
 }finally{dom.window.close();}
});

test('vehicle fields save through the normal soldier form and survive reopening older cards',async()=>{
 const dom=setup();try{
  const window=dom.window;
  window.fetch=async(url,options)=>{assert.equal(url,'/api/data');const request=JSON.parse(options.body);assert.ok(request.changes.some(c=>c.kind==='people'));return {ok:true,json:async()=>({...window.eval('structuredClone(state)'),units:window.eval('structuredClone(units)')})};};
  window.eval("personForm({unit:'a'})");
  const form=window.document.querySelector('dialog form');
  form.elements.name.value='חייל עם רכב';
  form.elements.phone.value='0500000003';
  form.elements.number.value='00125';
  form.elements.identity.value='000000003';
  form.elements.vehicleType.value='רכב נוסף';
  form.elements.vehicleColor.value='כחול';
  form.elements.vehicleNumber.value='00-123-45';
  form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  for(let n=0;n<50&&window.document.querySelector('dialog').open;n++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(window.document.querySelector('dialog').open,false);
  const saved=window.eval("state.people.find(person=>person.name==='חייל עם רכב')");
  assert.equal(window.localStorage.getItem('misgeret-v1'),null);
  assert.equal(saved.vehicleType,'רכב נוסף');assert.equal(saved.vehicleColor,'כחול');assert.equal(saved.vehicleNumber,'00-123-45');
  window.eval("personForm(state.people.find(person=>person.name==='חייל עם רכב'))");
  assert.equal(window.document.querySelector('dialog form').elements.vehicleNumber.value,'00-123-45');
  window.eval("personForm(state.people.find(person=>person.id==='two'))");
  assert.equal(window.document.querySelector('dialog form').elements.vehicleNumber.value,'');
 }finally{dom.window.close();}
});
