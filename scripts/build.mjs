import {spawnSync} from 'node:child_process';
// Sequence is intentional: no asset/schema work takes place before ALL checks pass.
for(const script of ['scripts/ci/verify.mjs','scripts/prepare-assets.mjs','scripts/initialize-loans.mjs']){
 const result=spawnSync(process.execPath,[script],{stdio:'inherit'});
 if(result.status!==0){console.error('BUILD_BLOCKED at '+script);process.exit(result.status||1);}
}
