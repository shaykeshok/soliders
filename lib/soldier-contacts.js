import {createHash} from 'node:crypto';
import {transaction} from './database.js';
const fail=code=>{const error=new Error(code);error.code=code;throw error;};
const normalized=v=>String(v??'').trim().replace(/\s+/g,' ');
const editableFields=['identity','phone','partner','partnerPhone','marital'];
const counters={identity:'identityUpdated',phone:'phoneUpdated',partner:'partnerUpdated',partnerPhone:'partnerPhoneUpdated',marital:'maritalUpdated'};
function validIdentity(value){return /^\d{9}$/.test(value)&&[...value].reduce((sum,digit,index)=>{const n=Number(digit)*(index%2+1);return sum+(n>9?n-9:n);},0)%10===0;}
export async function updateSoldierContacts(db,input){
 if(!input||typeof input.unit!=='string'||!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1000)fail('CONTACTS_INVALID_SOURCE');
 const records=input.rows.map(row=>{
  if(typeof row.number!=='string'||!/^\d{7}$/.test(row.number)||!normalized(row.name))fail('CONTACTS_INVALID_PERSON');
  const record={number:row.number,name:normalized(row.name)};
  if(row.identity!=null&&row.identity!==''){if(typeof row.identity!=='string'||!validIdentity(row.identity))fail('CONTACTS_INVALID_IDENTITY');record.identity=row.identity;}
  for(const field of ['phone','partnerPhone'])if(row[field]!=null&&row[field]!==''){const phone=normalized(row[field]).replace(/[\s()-]/g,'');if(!/^05\d{8}$/.test(phone))fail('CONTACTS_INVALID_PHONE');record[field]=phone;}
  if(row.partner!=null&&row.partner!==''){if(typeof row.partner!=='string'||normalized(row.partner).length>150)fail('CONTACTS_INVALID_PARTNER');record.partner=normalized(row.partner);}
  if(record.partner||record.partnerPhone)record.marital='נשוי/אה';
  return record;
 });
 if(new Set(records.map(row=>row.number)).size!==records.length)fail('CONTACTS_DUPLICATE_NUMBER');
 const hash=createHash('sha256').update(JSON.stringify({unit:input.unit,records})).digest('hex');
 return transaction(db,async tx=>{
  await tx.query('SELECT revision FROM app_clock WHERE id=1 FOR UPDATE');
  await tx.query(`CREATE TABLE IF NOT EXISTS app_contact_update_runs(id text PRIMARY KEY,unit_id text NOT NULL,result jsonb NOT NULL,before_data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`);
  const previous=await tx.query('SELECT result FROM app_contact_update_runs WHERE id=$1',[hash]);if(previous.rows.length)return {...previous.rows[0].result,replayed:true};
  const unit=await tx.query("SELECT id FROM app_records WHERE kind='units' AND id=$1 AND NOT deleted",[input.unit]);if(!unit.rows.length)fail('CONTACTS_UNKNOWN_UNIT');
  const all=(await tx.query("SELECT * FROM app_records WHERE kind='people' AND NOT deleted")).rows;
  const result={total:records.length,matched:0,updated:0,unchanged:0,ignored:0,missingDetails:0,identityUpdated:0,phoneUpdated:0,partnerUpdated:0,partnerPhoneUpdated:0,maritalUpdated:0,verified:0,rows:[]};const before=[];const written=[];
  for(const [index,record] of records.entries()){
   const matches=all.filter(row=>normalized(row.data.number)===record.number&&row.unit_id===input.unit);
   if(matches.length>1)fail('CONTACTS_AMBIGUOUS_MATCH');
   if(!matches.length){result.ignored++;result.rows.push({row:index+1,status:'not_found'});continue;}
   const old=matches[0];if(normalized(old.data.name)!==record.name)fail('CONTACTS_NAME_MISMATCH_ROW_'+(index+1));
   result.matched++;
   if(!editableFields.some(field=>record[field])){result.missingDetails++;result.rows.push({row:index+1,status:'missing_details'});continue;}
   const data={...old.data};let changed=false;
   for(const field of editableFields)if(record[field]&&data[field]!==record[field]){data[field]=record[field];changed=true;result[counters[field]]++;}
   if(changed){
    before.push(old);
    await tx.query("UPDATE app_records SET data=$1::jsonb,version=version+1 WHERE kind='people' AND id=$2",[JSON.stringify(data),old.id]);result.updated++;
   }else result.unchanged++;
   written.push({id:old.id,record});result.rows.push({row:index+1,status:changed?'updated':'unchanged'});
  }
  for(const {id,record} of written){const data=(await tx.query("SELECT data FROM app_records WHERE kind='people' AND id=$1 AND NOT deleted",[id])).rows[0]?.data;if(!data||data.number!==record.number||normalized(data.name)!==record.name||editableFields.some(field=>record[field]&&data[field]!==record[field]))fail('CONTACTS_VERIFICATION_FAILED');result.verified++;}
  if(result.updated)await tx.query('UPDATE app_clock SET revision=revision+1 WHERE id=1');
  await tx.query('INSERT INTO app_contact_update_runs(id,unit_id,result,before_data) VALUES($1,$2,$3::jsonb,$4::jsonb)',[hash,input.unit,JSON.stringify(result),JSON.stringify(before)]);
  return result;
 });
}
