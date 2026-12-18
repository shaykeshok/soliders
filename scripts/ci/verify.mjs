import {readdirSync,readFileSync,mkdirSync,writeFileSync,appendFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {JSDOM} from 'jsdom';
import {testEnvironment} from './test-environment.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
process.chdir(root);
mkdirSync('reports',{recursive:true});
for(const name of ['junit.xml','lcov.info','summary.md'])rmSync('reports/'+name,{force:true});
// Tests never inherit live credentials from Vercel, including import/bootstrap data.
const env={...testEnvironment(process.env),TZ:'Asia/Jerusalem'};
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(join(dir,entry.name)):[join(dir,entry.name)]);}
let status=0;
for(const path of ['api','lib','dist','scripts','tests'].flatMap(files).filter(p=>/\.(m?js)$/.test(p)&&!p.startsWith('dist/vendor/'))){
 const result=spawnSync(process.execPath,['--check',path],{stdio:'inherit',env});if(result.status!==0){status=result.status||1;break;}
}
if(!status){
 const tests=files('tests').filter(path=>path.endsWith('.test.js')).sort();
 if(!tests.length)throw new Error('No tests discovered. Deployment is blocked.');
 const result=spawnSync(process.execPath,[
  '--test','--test-concurrency=2','--experimental-test-coverage',
  '--test-coverage-include=api/*.js','--test-coverage-include=lib/*.js','--test-coverage-include=dist/*-*.js',
  '--test-coverage-lines=90','--test-coverage-branches=80','--test-coverage-functions=90',
  '--test-reporter=spec','--test-reporter-destination=stdout',
  '--test-reporter=junit','--test-reporter-destination=reports/junit.xml',
  '--test-reporter=lcov','--test-reporter-destination=reports/lcov.info',...tests
 ],{stdio:'inherit',env});status=result.status|| (result.signal?1:0);
}
let result='';
try{
 const doc=new JSDOM(readFileSync('reports/junit.xml','utf8'),{contentType:'text/xml'}).window.document;
 const tests=[...doc.querySelectorAll('testcase')],failed=tests.filter(t=>t.querySelector('failure,error'));
 const safe=value=>String(value).replace(/[\r\n|`<>]/g,' ');
 result=`Tests: ${tests.length}; failed: ${failed.length}.\n\n`+(failed.length?'Failed tests:\n'+failed.map(t=>'- '+safe(t.getAttribute('name'))).join('\n'):'All test cases passed.');
}catch{result='Test execution or syntax validation did not produce a complete report.';}
const summary=`# ${status?'❌ Release blocked':'✅ Checks passed'}\n\n${result}\n\nCoverage thresholds: 90% lines, 80% branches, 90% functions for server and shared domain code. UI behavior is covered by DOM integration tests.\n\nExit code: ${status}. A nonzero result blocks the build before assets, database initialization or deployment.\n`;
writeFileSync('reports/summary.md',summary);
if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
if(status)console.error('RELEASE_BLOCKED: verification failed. No release preparation or database initialization was run.');
else console.log('RELEASE_CHECKS_PASSED');
process.exitCode=status;
