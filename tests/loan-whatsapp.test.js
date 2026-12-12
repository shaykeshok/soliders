import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/loadSession\(\);\s*$/,'');
const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
function setup(){
 const dom=new JSDOM(html,{url:'https://soliders.vercel.app/',runScripts:'outside-only'});const w=dom.window;w.structuredClone=structuredClone;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 vm.runInContext(source+`\ncurrentUser={role:'command',unit:'a'};loansReady=true;
 state.people=[{id:'dor',name:'דור כהן',unit:'a',phone:'054-123-4567'},{id:'noam',name:'נועם לוי',unit:'a',phone:'+972 52 765 4321'}];
 const testLoan={id:'loan',name:'חולצה & מכנסיים',quantity:1,serial:'צ123',unit:'a',holder:{id:'dor',name:'דור כהן'},status:'active',history:[{id:'created',action:'create',at:'2026-12-12T10:00:00Z',to:{id:'dor',name:'שם היסטורי'},from:null,actor:{name:'מפקד'},note:''}]};`,dom.getInternalVMContext());
 return dom;
}
test('WhatsApp link uses soldier phone and a safely encoded Hebrew message with the saved action date',()=>{
 const dom=setup();try{const w=dom.window;w.eval('showEquipmentLoan(testLoan)');
 const link=w.document.querySelector('.loan-whatsapp a');assert.ok(link?.querySelector('svg'));assert.equal(link.target,'_blank');assert.match(link.rel,/noopener/);
 const url=new URL(link.href);assert.equal(url.hostname,'wa.me');assert.equal(url.pathname,'/972541234567');
 assert.equal(url.searchParams.get('text'),'שלום דור כהן,\nנרשמה על שמך השאלת ציוד חדשה.\n\nפריט: חולצה & מכנסיים\nכמות: 1\nתאריך: 12.12.26\nמספר צ׳: צ123\n\nההודעה הופקה ממערכת מסגרת.');
 assert.match(link.getAttribute('aria-label'),/דור כהן/);
 // Israel's date may differ from the UTC date of the stored action.
 w.eval("testLoan.history[0].at='2026-12-12T23:30:00Z'");assert.match(w.eval('loanWhatsAppMessages(testLoan,testLoan.history[0])[0].message'),/13\.12\.26/);
 }finally{dom.window.close();}
});
test('transfer targets both soldiers with the appropriate signed/discharged message and return targets the discharged soldier',()=>{
 const dom=setup();try{const w=dom.window;
 w.eval("testLoan.history.push({id:'transfer',action:'transfer',at:'2026-12-13T09:00:00Z',from:{id:'dor',name:'דור כהן'},to:{id:'noam',name:'נועם לוי'},actor:{name:'מפקד'}});testLoan.holder={id:'noam',name:'נועם לוי'};showEquipmentLoan(testLoan)");
 const links=[...w.document.querySelectorAll('.loan-whatsapp a')];assert.equal(links.length,2);
 assert.equal(new URL(links[0].href).pathname,'/972527654321');assert.match(new URL(links[0].href).searchParams.get('text'),/הועברה אליך ונרשמה על שמך/);
 assert.equal(new URL(links[1].href).pathname,'/972541234567');assert.match(new URL(links[1].href).searchParams.get('text'),/זוכתה/);
 w.eval("testLoan.status='returned';testLoan.history.push({id:'return',action:'returned',at:'2026-12-14T09:00:00Z',from:{id:'noam',name:'נועם לוי'},to:null,actor:{name:'מפקד'}});showEquipmentLoan(testLoan)");
 const returned=w.document.querySelector('.loan-whatsapp a');assert.equal(new URL(returned.href).pathname,'/972527654321');assert.match(new URL(returned.href).searchParams.get('text'),/הציוד הוחזר/);
 assert.equal(w.document.querySelectorAll('a.whatsapp-link').length,5); // create + both transfer recipients + return + latest return
 }finally{dom.window.close();}
});
test('missing/invalid phones never generate a link, phone edits are reflected, and soldiers cannot notify others',()=>{
 const dom=setup();try{const w=dom.window;
 for(const phone of ['', '054123','0541234567 ext 2','javascript:alert(1)','+972000000000','0541234567+']){
  w.eval('state.people[0].phone='+JSON.stringify(phone)+';showEquipmentLoan(testLoan)');assert.equal(w.document.querySelector('a.whatsapp-link'),null);assert.ok(w.document.querySelector('[aria-disabled="true"]'));assert.match(w.document.querySelector('.loan-whatsapp').textContent,/לעדכן מספר נייד/);
 }
 for(const phone of ['0541234567','+972541234567','00972541234567','972541234567','+972 (0)54-123-4567'])assert.equal(w.eval('whatsappPhone('+JSON.stringify(phone)+')'),'972541234567');
 assert.equal(w.eval("whatsappPhone('+1 (415) 555-2671')"),'14155552671');
 w.eval("state.people[0].phone='0501111111';showEquipmentLoan(testLoan)");assert.equal(new URL(w.document.querySelector('.loan-whatsapp a').href).pathname,'/972501111111');
 w.eval("state.people=[];showEquipmentLoan(testLoan)");assert.equal(w.document.querySelector('a.whatsapp-link'),null);
 w.eval("currentUser={role:'member',unit:'a',person:'dor'};showEquipmentLoan(testLoan)");assert.equal(w.document.querySelector('.loan-whatsapp'),null);assert.equal(w.document.querySelector('.whatsapp-link'),null);
 }finally{dom.window.close();}
});
