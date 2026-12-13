import {createHash,randomUUID} from 'node:crypto';
import {transaction} from './database.js';
const error=code=>{const e=new Error(code);e.code=code;throw e;};
const normalized=value=>String(value??'').trim().replace(/\s+/g,' ');
const fields=['number','name','mortarRole','mobilityRole','weaponSide','pakal'];
export async function importSoldiers(db,input){
 if(!input||typeof input.unit!=='string'||!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1000)error('IMPORT_INVALID_SOURCE');
 const records=input.rows.map(row=>{
  if(!row||typeof row.number!=='string'||!/^\d{7}$/.test(row.number)||!normalized(row.firstName)||!normalized(row.lastName))error('IMPORT_INVALID_PERSON');
  const data={number:row.number,name:normalized(row.firstName)+' '+normalized(row.lastName)};
  for(const field of ['mortarRole','mobilityRole','weaponSide','pakal']){
   const value=row[field];if(value!=null&&(typeof value!=='string'||value.length>200))error('IMPORT_INVALID_FIELD');
   if(normalized(value))data[field]=normalized(value);
  }
  if(data.weaponSide&&!['ימין','שמאל'].includes(data.weaponSide))error('IMPORT_INVALID_WEAPON_SIDE');
  return data;
 });
 if(new Set(records.map(r=>r.number)).size!==records.length)error('IMPORT_DUPLICATE_NUMBER');
 const digest=createHash('sha256').update(JSON.stringify({unit:input.unit,records})).digest('hex');
 const migration='soldier-import:'+digest;
 return transaction(db,async tx=>{
  await tx.query('SELECT revision FROM app_clock WHERE id=1 FOR UPDATE');
  await tx.query(`CREATE TABLE IF NOT EXISTS app_import_runs(id text PRIMARY KEY,unit_id text NOT NULL,result jsonb NOT NULL,before_data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`);
  const prior=await tx.query('SELECT result FROM app_import_runs WHERE id=$1',[migration]);
  if(prior.rows.length)return {...prior.rows[0].result,replayed:true};
  const unit=await tx.query("SELECT id FROM app_records WHERE kind='units' AND id=$1 AND NOT deleted",[input.unit]);if(!unit.rows.length)error('IMPORT_UNKNOWN_UNIT');
  const {rows}=await tx.query("SELECT * FROM app_records WHERE kind='people'");
  const plan=[];const matched=new Set();
  for(const source of records){
   let matches=rows.filter(r=>normalized(r.data.number)===source.number);
   if(!matches.length)matches=rows.filter(r=>!r.deleted&&r.unit_id===input.unit&&!normalized(r.data.number)&&normalized(r.data.name)===source.name);
   if(matches.length>1)error('IMPORT_AMBIGUOUS_PERSON');
   const old=matches[0];
   if(old?.deleted)error('IMPORT_DELETED_PERSON');
   if(old&&old.unit_id!==input.unit)error('IMPORT_UNIT_CONFLICT');
   if(old&&matched.has(old.id))error('IMPORT_AMBIGUOUS_PERSON');if(old)matched.add(old.id);
   const data={...(old?.data||{}),...source,id:old?.id||randomUUID(),unit:input.unit};
   const changed=!old||fields.some(field=>data[field]!==old.data[field]);
   plan.push({old,data,changed});
  }
  const result={total:records.length,created:0,updated:0,unchanged:0,verified:0};
  for(const {old,data,changed} of plan){
   if(changed){
    await tx.query(`INSERT INTO app_records(kind,id,unit_id,data,version,import_source) VALUES('people',$1,$2,$3::jsonb,$4,'authorized-excel')
     ON CONFLICT(kind,id) DO UPDATE SET data=EXCLUDED.data,version=EXCLUDED.version,import_source=EXCLUDED.import_source`,[data.id,input.unit,JSON.stringify(data),(old?.version||0)+1]);
    if(old)result.updated++;else result.created++;
   }else result.unchanged++;
   await tx.query(`INSERT INTO loan_team_members(id,unit_id,name,active) VALUES($1,$2,$3,true) ON CONFLICT(id) DO UPDATE SET unit_id=EXCLUDED.unit_id,name=EXCLUDED.name,active=true`,[data.id,input.unit,data.name]);
  }
  const verified=await tx.query("SELECT data FROM app_records WHERE kind='people' AND NOT deleted AND unit_id=$1",[input.unit]);
  for(const source of records){const matching=verified.rows.filter(r=>r.data.number===source.number);if(matching.length!==1||Object.entries(source).some(([key,value])=>matching[0].data[key]!==value))error('IMPORT_VERIFICATION_FAILED');result.verified++;}
  await tx.query('UPDATE app_clock SET revision=revision+1 WHERE id=1');
  await tx.query('INSERT INTO app_import_runs(id,unit_id,result,before_data) VALUES($1,$2,$3::jsonb,$4::jsonb)',[migration,input.unit,JSON.stringify(result),JSON.stringify(plan.filter(p=>p.old).map(p=>p.old))]);
  return result;
 });
}
