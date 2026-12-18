// Invoked only by the trusted CI reporting job, never with production app secrets.
const token=process.env.GITHUB_TOKEN,repository=process.env.GITHUB_REPOSITORY,runId=process.env.GITHUB_RUN_ID;
if(!token||!/^[-\w]+\/[-\w.]+$/.test(repository||'')||!/^\d+$/.test(runId||''))throw new Error('CI reporting context is missing');
const owner=repository.split('/')[0],sha=process.env.REPORT_SHA||process.env.GITHUB_SHA;
if(!/^[0-9a-f]{40}$/.test(sha||''))throw new Error('Invalid commit SHA');
const api='https://api.github.com/repos/'+repository;
async function request(path,method='GET',body){
 const response=await fetch(api+path,{method,headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','content-type':'application/json','x-github-api-version':'2022-11-28'},body:body?JSON.stringify(body):undefined});
 if(!response.ok)throw new Error('GitHub reporting failed: '+response.status+' '+path);return response.status===204?null:response.json();
}
const jobs=await request('/actions/runs/'+runId+'/jobs?per_page=100');
const failed=(jobs.jobs||[]).filter(j=>['failure','timed_out','action_required'].includes(j.conclusion));
const link='https://github.com/'+repository+'/actions/runs/'+runId;
const marker='<!-- ci-failure:'+sha+' -->';
const body=[marker,'@'+owner,'','❌ הבדיקות נכשלו. הגרסה לא מאושרת לפריסה.','',
 'Commit: `'+sha+'`','[פתיחת דוח הבדיקות והלוגים]('+link+')','',
 ...failed.map(j=>'- ['+j.name.replace(/[\r\n\[\]]/g,' ')+']('+j.html_url+')'),'',
 'בלשונית Summary וב־Artifacts של הריצה נמצאים שמות הטסטים שנכשלו, דוח JUnit ודוח כיסוי.','',
 'Vercel מריץ את אותן בדיקות לפני בניית הגרסה. כישלון בבדיקות חוסם את הבנייה והאתר נשאר בגרסה התקינה הקודמת.'
].join('\n');
const issues=await request('/issues?state=all&per_page=100');
const existing=issues.find(issue=>!issue.pull_request&&issue.body?.includes(marker));
if(existing){await request('/issues/'+existing.number,'PATCH',{body,state:'open'});console.log('CI_FAILURE_REPORTED: '+existing.html_url);}
else{const issue=await request('/issues','POST',{title:'[CI] גרסה נחסמה — בדיקות נכשלו ('+sha.slice(0,7)+')',body,assignees:[owner]});console.log('CI_FAILURE_REPORTED: '+issue.html_url);}
