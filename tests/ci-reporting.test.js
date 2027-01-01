import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {testEnvironment} from '../scripts/ci/test-environment.mjs';
const sha='1'.repeat(40);
test('CI test environment strips live credentials, import data and preload flags while keeping required OS settings',()=>{
 const source={PATH:'/bin',HOME:'/home/test',TZ:'UTC',DATABASE_URL:'private',POSTGRES_URL:'private',AUTH_SECRET:'private',AUTH_USERS_JSON:'private',SOLDIER_IMPORT_JSON:'private',SOLDIER_CONTACT_UPDATE_JSON:'private',AUTH_GOOGLE_SECRET:'private',GITHUB_TOKEN:'private',NODE_OPTIONS:'--import=unsafe',VERCEL:'1',VERCEL_OIDC_TOKEN:'private'};
 assert.deepEqual(testEnvironment(source),{PATH:'/bin',HOME:'/home/test',TZ:'UTC',VERCEL:'1'});assert.equal(source.DATABASE_URL,'private');
});
async function report(existing=false,status=200){
 const calls=[],log=[];const context={process:{env:{GITHUB_TOKEN:'synthetic-ci-token',GITHUB_REPOSITORY:'owner/soliders',GITHUB_RUN_ID:'123',GITHUB_SHA:sha}},console:{log:value=>log.push(value)},fetch:async(url,options)=>{
  calls.push({url,options,body:options.body?JSON.parse(options.body):null});let value={};if(url.includes('/jobs?'))value={jobs:[{name:'Verify (Node 24.x)',conclusion:'failure',html_url:'https://github.com/owner/soliders/actions/runs/123/job/1'}]};else if(url.includes('issues?'))value=existing?[{number:7,html_url:'https://github.com/owner/soliders/issues/7',body:'<!-- ci-failure:'+sha+' -->'}]:[];else value={html_url:'https://github.com/owner/soliders/issues/7'};return {ok:status===200,status,json:async()=>value};
 }};
 const source=readFileSync(new URL('../scripts/ci/report-failure.mjs',import.meta.url),'utf8');await vm.runInNewContext('(async()=>{'+source+'})()',context);return {calls,log};
}
test('CI failure notification assigns/mentions the owner with failed job links and updates an existing report on retry',async()=>{
 let r=await report();let call=r.calls.find(c=>c.options.method==='POST');assert.match(call.body.body,/@owner/);assert.ok(call.body.body.includes('/actions/runs/123'));assert.deepEqual(call.body.assignees,['owner']);assert.ok(!call.body.body.includes('synthetic-ci-token'));assert.match(r.log[0],/CI_FAILURE_REPORTED/);
 r=await report(true);assert.equal(r.calls.filter(c=>c.options.method==='POST').length,0);assert.equal(r.calls.filter(c=>c.options.method==='PATCH').length,1);
 await assert.rejects(report(false,403),/GitHub reporting failed: 403/);
});

