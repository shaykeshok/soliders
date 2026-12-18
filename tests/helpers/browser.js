import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {initializeLoans} from '../../lib/loan-store.js';
import {initializeData} from '../../lib/data-schema.js';
import {readData,mutateData} from '../../lib/data-store.js';
import dataHandler from '../../api/data.js';
import loanHandler from '../../api/loans.js';
import historyHandler from '../../api/task-history.js';
export const admin={role:'admin',email:'admin@example.com',name:'מנהל בדיקה'};
export const command={role:'command',email:'commander@example.com',name:'מפקד בדיקה',unit:'a'};
export const mutate=(db,user,changes)=>mutateData(db,user,{operationId:randomUUID(),changes});
export function response(){return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;},send(b){this.body=b;return this;},end(){return this;}};}
export async function app(actor=command){
 const db=new PGlite();await initializeLoans(db);await initializeData(db);
 await mutate(db,admin,[
  {kind:'users',data:{...admin,id:admin.email}},
  {kind:'users',data:{...command,id:command.email}},
  ...[{id:'one',name:'אביב בדיקה',number:'1000001',unit:'a',lifeStatus:'פעיל'},{id:'two',name:'ברק בדיקה',number:'1000002',unit:'a',lifeStatus:'פעיל'},{id:'inactive',name:'גדי בדיקה',number:'1000003',unit:'a',lifeStatus:'גר בחו"ל'},{id:'outside',name:'חייל במסגרת אחרת',number:'1000004',unit:'b',lifeStatus:'פעיל'}].map(data=>({kind:'people',data}))
 ]);
 if(actor.role==='member')await mutate(db,admin,[{kind:'users',data:{...actor,id:actor.email}}]);
 const html=readFileSync(new URL('../../dist/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'https://soliders.vercel.app/',runScripts:'outside-only'}),w=dom.window;
 w.structuredClone=structuredClone;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let writes=0;
 w.fetch=async(url,options={})=>{const res=response(),method=options.body?'POST':'GET';if(options.body)writes++;
  const request={method,headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},body:options.body,query:{event:URL.canParse(url,'https://soliders.vercel.app')?new URL(url,'https://soliders.vercel.app').searchParams.get('event'):undefined}};
  const handler=url.startsWith('/api/loans')?loanHandler:url.startsWith('/api/task-history')?historyHandler:dataHandler;
  await handler(request,res,{db,session:async()=>({user:actor})});return {ok:res.statusCode<400,status:res.statusCode,json:async()=>res.body};
 };
 for(const file of ['event-tasks.js','commander-tools.js','profile-completion.js','app.js']){
  const path=new URL('../../dist/'+file,import.meta.url);vm.runInContext(readFileSync(path,'utf8').replace(/loadSession\(\);\s*$/,''),dom.getInternalVMContext(),{filename:path.pathname});
 }
 w.__user=actor;w.__data=await readData(db,actor);w.eval('currentUser=__user;applyData(__data);render()');
 return {w,db,writes:()=>writes,refresh:async()=>{w.__data=await readData(db,actor);w.eval('applyData(__data);render()');},close:async()=>{w.close();await db.close();}};
}
export async function wait(check){for(let i=0;i<1000;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}throw new Error('UI operation timed out');}
export async function submit(w){const form=w.document.querySelector('dialog form');form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(()=>!w.document.getElementById('modal').open||form!==w.document.querySelector('dialog form')||(!form.querySelector('[type="submit"]').disabled&&!form.querySelector('[role="alert"]').hidden));}
export function change(w,input,value){input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));}
export function click(w,action){const button=w.document.querySelector('[data-action="'+action+'"]');if(!button)throw new Error('Missing action '+action);button.click();}
export function navigate(w,page){w.location.hash=page;w.eval('render()');}
