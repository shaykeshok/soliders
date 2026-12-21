import test from 'node:test';
import assert from 'node:assert/strict';
import {readData} from '../lib/data-store.js';
import {app,command,mutate,click,submit,navigate} from './helpers/browser.js';
const event={id:'leave-event',name:'אירוע בדיקה',unit:'a',start:'2027-02-21',end:'2027-02-25',people:['one'],leaves:[]};

test('leave reason saves and reopens in the form, updates in event and daily movement lists and is rendered as text',async()=>{
 const a=await app(),{w,db}=a;try{
  await mutate(db,command,[{kind:'events',data:event}]);await a.refresh();w.eval('showEvent(state.events[0])');click(w,'leaveNew');let f=w.document.querySelector('form');assert.ok(f.elements.reason);assert.equal(f.elements.reason.maxLength,500);f.elements.out.value='2027-02-22';f.elements.back.value='2027-02-23';f.elements.reason.value='  יציאה הביתה — סידור משפחתי  ';await submit(w);
  assert.equal((await readData(db,command)).events[0].leaves[0].reason,'יציאה הביתה — סידור משפחתי');assert.match(w.document.querySelector('dialog').textContent,/יציאה הביתה — סידור משפחתי/);
  click(w,'leaveEdit');f=w.document.querySelector('form');assert.equal(f.elements.reason.value,'יציאה הביתה — סידור משפחתי');f.elements.reason.value='תור רפואי <img src=x onerror="window.attacked=true">';await submit(w);assert.equal(w.document.querySelector('dialog img'),null);assert.ok(w.document.querySelector('dialog').textContent.includes('<img'));
  w.document.getElementById('modal').close();navigate(w,'daily');w.eval("dailyView={date:'2027-02-22',time:'12:00'};render()");assert.match(w.document.getElementById('view').textContent,/תור רפואי/);assert.equal(w.document.querySelector('#view img'),null);w.eval("dailyView.date='2027-02-23';render()");assert.match(w.document.getElementById('view').textContent,/תור רפואי/);assert.equal(w.attacked,undefined);
  w.eval('showEvent(state.events[0])');click(w,'leaveEdit');w.document.querySelector('form').elements.reason.value='';await submit(w);assert.equal((await readData(db,command)).events[0].leaves[0].reason,'');
 }finally{await a.close();}
});
test('server retains legacy leaves and rejects invalid or oversized reasons without changing the event',async()=>{
 const a=await app(),{db}=a;try{
  await mutate(db,command,[{kind:'events',data:{...event,leaves:[{id:'old',person:'one',out:'2027-02-22',back:'2027-02-23'}]}}]);let e=(await readData(db,command)).events[0];assert.equal(e.leaves[0].reason,undefined);
  for(const reason of [5,{text:'סיבה'},'x'.repeat(501)]){
   const changed={...e,leaves:[{...e.leaves[0],reason}]};await assert.rejects(mutate(db,command,[{kind:'events',data:changed,version:e._version}]),error=>error.status===400&&/סיבת היציאה/.test(error.message));assert.equal((await readData(db,command)).events[0]._version,e._version);
  }
  await mutate(db,command,[{kind:'events',data:{...e,leaves:[{...e.leaves[0],reason:'  חזרה הביתה  '}]},version:e._version}]);e=(await readData(db,command)).events[0];assert.equal(e.leaves[0].reason,'חזרה הביתה');
 }finally{await a.close();}
});
