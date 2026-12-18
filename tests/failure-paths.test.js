import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {transaction,appDatabase} from '../lib/database.js';
import {loanDatabase} from '../lib/loan-store.js';
import {authConfig} from '../lib/auth.js';
import dataHandler from '../api/data.js';
import loanHandler from '../api/loans.js';
import historyHandler from '../api/task-history.js';
import authHandler from '../api/auth-handler.js';
import sessionHandler from '../api/session.js';
import {response,admin} from './helpers/browser.js';
const req=(method='GET',extra={})=>({method,headers:{origin:'https://soliders.vercel.app','content-type':'application/json'},...extra});
const session=async()=>({user:admin});

test('pool adapter commits/rolls back real PostgreSQL-engine transactions and always releases the client',async()=>{
 const db=new PGlite();try{
  await db.query('CREATE TABLE guard_test(id integer PRIMARY KEY)');const statements=[];let released=0;
  const pool={connect:async()=>({query:async(sql,values)=>{statements.push(sql);return db.query(sql,values);},release:()=>released++})};
  const value=await transaction(pool,async tx=>{await tx.query('INSERT INTO guard_test VALUES($1)',[1]);return 17;});assert.equal(value,17);assert.equal(statements[0],'BEGIN');assert.equal(statements.at(-1),'COMMIT');assert.equal(released,1);
  await assert.rejects(transaction(pool,async tx=>{await tx.query('INSERT INTO guard_test VALUES(2)');throw new Error('intentional failure');}),/intentional failure/);assert.equal(statements.at(-1),'ROLLBACK');assert.equal(released,2);assert.deepEqual((await db.query('SELECT * FROM guard_test')).rows,[{id:1}]);
 }finally{await db.close();}
});
test('database factories fail closed without configuration and reuse configured clients without opening a network connection',async()=>{
 const before=process.env.DATABASE_URL;let pool;try{delete process.env.DATABASE_URL;assert.throws(()=>appDatabase(),/DB_NOT_CONFIGURED/);assert.throws(()=>loanDatabase(),/DB_NOT_CONFIGURED/);process.env.DATABASE_URL='postgresql://test:synthetic@localhost:1/test';pool=appDatabase();assert.equal(appDatabase(),pool);assert.equal(loanDatabase(),loanDatabase());}finally{if(pool)await pool.end();if(before===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=before;}
});
test('all API endpoints reject unsupported methods, incorrect JSON content type, missing sessions and DB outages without leaking internals',async()=>{
 for(const handler of [dataHandler,loanHandler,historyHandler,sessionHandler]){const res=response();await handler(req('DELETE'),res);assert.equal(res.statusCode,405);}
 for(const handler of [dataHandler,loanHandler,historyHandler]){const res=response();await handler(req(),res,{db:{},session:async()=>null});assert.equal(res.statusCode,401);assert.match(res.headers['Cache-Control'],/no-store/);}
 for(const handler of [dataHandler,loanHandler]){let res=response();await handler(req('POST',{headers:{origin:'https://soliders.vercel.app','content-type':'text/plain'}}),res,{db:{},session});assert.equal(res.statusCode,415);
  res=response();await handler(req('POST',{body:'{broken'}),res,{db:{},session});assert.ok([400,503].includes(res.statusCode));assert.ok(!JSON.stringify(res.body).includes('SyntaxError'));
  res=response();await handler(req(),res,{db:{query:async()=>{throw new Error('private connection password');}},session});assert.equal(res.statusCode,503);assert.ok(!JSON.stringify(res.body).includes('password'));
 }
 const history=response();await historyHandler(req('GET',{query:{event:'missing'}}),history,{db:{query:async()=>{throw new Error('private SQL');}},session});assert.equal(history.statusCode,503);assert.ok(!JSON.stringify(history.body).includes('private'));
});
test('OAuth rejects invalid routes/providers/foreign origins and redirects, preserving verified identity in JWT callbacks',async()=>{
 const previous={...process.env};try{
  Object.assign(process.env,{AUTH_URL:'https://soliders.vercel.app',DATABASE_URL:'postgres://test',AUTH_SECRET:'test-only-secret-thirty-two-characters',AUTH_GOOGLE_ID:'test-client',AUTH_GOOGLE_SECRET:'test-only-google-secret'});
  for(const extra of [{url:'/api/auth-handler',query:{authAction:'bad'}},{url:'/api/auth-handler',query:{authAction:'signin',authProvider:'other'}},{url:'https://foreign.example/api/auth/csrf',query:{}}]){const res=response();await authHandler(req('GET',extra),res);assert.ok([400,404].includes(res.statusCode));}
  const c=authConfig({query:async()=>({rows:[]})}).callbacks;assert.equal(c.redirect({url:'https://foreign.example',baseUrl:'https://soliders.vercel.app'}),'https://soliders.vercel.app');assert.equal(c.redirect({url:'/calendar',baseUrl:'https://soliders.vercel.app'}),'https://soliders.vercel.app/calendar');assert.equal(c.jwt({token:{},account:{provider:'other'},profile:{email_verified:true}}),null);assert.equal(c.jwt({token:{},account:{provider:'google'},profile:{email_verified:false}}),null);assert.deepEqual(c.jwt({token:{},account:{provider:'google'},profile:{email:'test@example.com',sub:'verified',email_verified:true}}),{email:'test@example.com',sub:'verified'});
  const res=response();await sessionHandler(req(),res,{db:{query:async()=>{throw new Error('db unavailable');}}});assert.ok([401,503].includes(res.statusCode));
 }finally{for(const key of ['AUTH_URL','DATABASE_URL','AUTH_SECRET','AUTH_GOOGLE_ID','AUTH_GOOGLE_SECRET'])if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}
});
