/* Only fields in this allowlist are eligible for blank-only completion. */
(function(root){
 'use strict';
 const fields=[
  ['identity','תעודת זהות'],['phone','טלפון'],['gender','מין'],['address','כתובת'],['region','אזור מגורים'],
  ['vehicleType','סוג רכב'],['vehicleColor','צבע רכב'],['vehicleNumber','מספר רכב'],['marital','מצב משפחתי'],
  ['partner','שם בן/בת זוג'],['partnerPhone','טלפון בן/בת זוג']
 ].map(([key,label])=>({key,label}));
 const blank=value=>value==null||String(value).trim()==='';
 const relevant=(p,key)=>!['partner','partnerPhone'].includes(key)||p.marital==='נשוי/אה';
 const missing=p=>fields.filter(f=>relevant(p,f.key)&&blank(p[f.key]));
 const normalized=value=>String(value??'').trim().replace(/\s+/g,' ');
 const textCell=cell=>{if(cell.formula||cell.value?.formula)throw new Error('נוסחאות אינן נתמכות. יש להזין ערכים רגילים');if(cell.value==null)return '';if(typeof cell.value==='object')throw new Error('יש להזין טקסט רגיל בתאים');return String(cell.value).trim();};
 function cleanField(key,value){
  let v=String(value).trim();if(!v)return '';
  if(v.length>200)throw new Error('הערך ארוך מדי');
  if(key==='identity'){v=v.replace(/[ -]/g,'');if(!/^\d{8,9}$/.test(v))throw new Error('תעודת זהות צריכה להכיל 9 ספרות');v=v.padStart(9,'0');let sum=0;for(let i=0;i<9;i++){let n=Number(v[i])*(i%2+1);sum+=n>9?n-9:n;}if(sum%10)throw new Error('ספרת הביקורת בתעודת הזהות אינה תקינה');}
  if(['phone','partnerPhone'].includes(key)){v=v.replace(/[\s()\-]/g,'');if(/^\+?972/.test(v))v='0'+v.replace(/^\+?972/,'');if(!v.startsWith('0')&&/^\d{8,9}$/.test(v))v='0'+v;if(!/^0\d{8,9}$/.test(v))throw new Error('מספר הטלפון אינו תקין');}
  const values={gender:['זכר','נקבה','אחר'],region:['צפון','מרכז','דרום'],marital:['רווק/ה','נשוי/אה']};
  if(values[key]&&!values[key].includes(v))throw new Error('ערכים אפשריים: '+values[key].join(', '));
  if(key==='vehicleNumber'){v=v.replace(/[ -]/g,'');if(!/^\d{5,8}$/.test(v))throw new Error('מספר הרכב צריך להכיל 5–8 ספרות');}
  return v;
 }
 function validateCompletion(before,after){
  const allowed=new Set(fields.map(f=>f.key));
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
   if(JSON.stringify(before[key])===JSON.stringify(after[key]))continue;
   if(!allowed.has(key)||!blank(before[key])||typeof after[key]!=='string'||blank(after[key])||cleanField(key,after[key])!==after[key])throw new Error('קליטה יכולה להשלים רק פרטים חסרים ותקינים, ללא שינוי נתונים קיימים');
  }
  if((after.partner||after.partnerPhone)&&after.marital!=='נשוי/אה'&&(!before.partner&&!before.partnerPhone))throw new Error('יש לציין מצב משפחתי נשוי/אה לפני פרטי בן/בת זוג');
 }
 function requestText(p){return ['שלום '+p.name+',','אשמח להשלמת הפרטים החסרים שלך:',...missing(p).map(f=>f.label+': '),'','אפשר להשיב להודעה הזו. אין צורך להיכנס לאפליקציה.','אם אין רכב, אפשר לציין שאין רכב.'].join('\n');}
 function plan(rows,persons){
  const updates=[],issues=[],seen=new Set();let ignored=0;
  for(const row of rows){
   const p=persons.find(p=>p.id===row.id),line=row.line||'?';
   if(!p){issues.push('שורה '+line+': החייל לא נמצא במסגרת המורשית');continue;}
   if(seen.has(p.id)){issues.push('שורה '+line+': חייל מופיע יותר מפעם אחת');continue;}seen.add(p.id);
   if(normalized(row.name)!==normalized(p.name)||normalized(row.number)!==normalized(p.number)){issues.push('שורה '+line+': השם או המספר האישי אינם תואמים לכרטיס החייל');continue;}
   const patch={},changes=[];
   for(const field of fields){
    const raw=row[field.key];if(blank(raw))continue;
    if(!blank(p[field.key])){ignored++;continue;}
    try{const value=cleanField(field.key,raw);patch[field.key]=value;changes.push({...field,value});}catch(error){issues.push('שורה '+line+' — '+p.name+' — '+field.label+': '+error.message);}
   }
   const effective={...p,...patch};for(const key of ['partner','partnerPhone'])if(patch[key]&&effective.marital!=='נשוי/אה'){issues.push('שורה '+line+': יש לציין נשוי/אה לפני הוספת פרטי בן/בת זוג');delete patch[key];}
   if(Object.keys(patch).length)updates.push({id:p.id,name:p.name,version:p._version,patch,changes:changes.filter(c=>Object.hasOwn(patch,c.key))});
  }
  return {updates,issues,ignored};
 }
 async function workbook(ExcelJS,persons){
  const book=new ExcelJS.Workbook();book.creator='מסגרת';
  const instructions=book.addWorksheet('הנחיות',{views:[{rightToLeft:true}]});
  ['השלמת פרטים חסרים בלבד','אין לשנות מזהה חייל, שם או מספר אישי. תאים ריקים לא ימחקו נתונים.','ימולאו רק פרטים שחסרים במערכת; נתונים קיימים נשארים ללא שינוי.','מין: זכר / נקבה / אחר. אזור: צפון / מרכז / דרום. מצב משפחתי: רווק/ה / נשוי/אה.','אין צורך בחשבון באפליקציה. אפשר להחזיר את הקובץ למפקד.','ניתן למחוק שורות של חיילים אחרים ולשלוח לכל חייל רק את השורה שלו.','רכב: אם אין רכב אפשר להשאיר ריק. פרטי בן/בת זוג רלוונטיים לנשוי/אה בלבד.','לאחר מילוי: הצוות > השלמת פרטים > קליטת אקסל; השינויים יוצגו לפני שמירה.'].forEach(s=>instructions.addRow([s]));instructions.getColumn(1).width=115;
  const sheet=book.addWorksheet('השלמת פרטים',{views:[{rightToLeft:true,state:'frozen',ySplit:1}]});
  sheet.columns=[{header:'מזהה חייל — לא לשנות',key:'id',width:38},{header:'שם מלא — לא לשנות',key:'name',width:24},{header:'מספר אישי — לא לשנות',key:'number',width:22},...fields.map(f=>({header:f.label,key:f.key,width:23}))];
  for(const p of persons){const row=sheet.addRow({id:p.id,name:p.name,number:p.number||''});row.eachCell({includeEmpty:true},c=>{c.numFmt='@';});for(const f of fields){const c=row.getCell(f.key);c.numFmt='@';c.value=blank(p[f.key])?'':String(p[f.key]);c.fill={type:'pattern',pattern:'solid',fgColor:{argb:!blank(p[f.key])?'FFE9EDE8':'FFFFF6D5'}};if(['gender','region','marital'].includes(f.key)){const options={gender:'זכר,נקבה,אחר',region:'צפון,מרכז,דרום',marital:'רווק/ה,נשוי/אה'};c.dataValidation={type:'list',allowBlank:true,formulae:['"'+options[f.key]+'"'],showErrorMessage:true,error:'יש לבחור ערך מהרשימה'};}}}
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF35573D'}};sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:sheet.columnCount}};
  return book;
 }
 function readWorkbook(book){
  const sheet=book.getWorksheet('השלמת פרטים');if(!sheet)throw new Error('לא נמצא גיליון ״השלמת פרטים״. יש להשתמש בקובץ שיוצא מהמערכת');
  if(sheet.rowCount>2001)throw new Error('ניתן לקלוט עד 2,000 שורות בקובץ');
  const headers=['מזהה חייל — לא לשנות','שם מלא — לא לשנות','מספר אישי — לא לשנות',...fields.map(f=>f.label)];
  headers.forEach((h,i)=>{if(textCell(sheet.getRow(1).getCell(i+1))!==h)throw new Error('כותרות הקובץ שונו. יש להשתמש בקובץ המקורי');});
  const keys=['id','name','number',...fields.map(f=>f.key)],rows=[];
  for(let n=2;n<=sheet.rowCount;n++){const row=sheet.getRow(n);if(!row.values.some(v=>v!=null&&v!==''))continue;const item={line:n};keys.forEach((key,i)=>item[key]=textCell(row.getCell(i+1)));rows.push(item);}return rows;
 }
 root.ProfileCompletion=Object.freeze({fields,missing,requestText,plan,workbook,readWorkbook,validateCompletion});
})(globalThis);
