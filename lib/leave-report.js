import {readFile} from 'node:fs/promises';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';

const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const clean=value=>String(value??'').replace(/[\r\n\t]+/g,' ').trim();
function dateLabel(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value+'T12:00:00Z').toISOString().slice(0,10)!==value)throw new Error('INVALID_REPORT_DATE');
 return value.split('-').reverse().join('/');
}
export function unitContains(root,target,units){
 const seen=new Set();for(let current=target;current&&!seen.has(current);current=units.find(u=>u.id===current)?.parent){if(current===root)return true;seen.add(current);}return false;
}
export function leaveReportModel(event,people,unit,now=new Date(),units=[]){
 const issuedDate=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric'}).format(now);
 const issuedTime=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
 const dateKey=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const names=new Map(people.filter(p=>event.people.includes(p.id)).map(p=>[p.id,clean(p.name)]));
 const registered=new Set(event.people);
 const nonAttendees=[...new Map(people.filter(p=>String(p.lifeStatus||'').trim()==='פעיל'&&unitContains(event.unit,p.unit,units)&&!registered.has(p.id)).map(p=>[p.id,clean(p.name)])).values()].sort((a,b)=>a.localeCompare(b,'he'));
 const moment=(date,time)=>({date:dateLabel(date),time:/^([01]\d|2[0-3]):[0-5]\d$/.test(time||'')?time:'לא צוינה שעה'});
 const rows=(event.leaves||[]).filter(l=>names.has(l.person)).slice().sort((a,b)=>a.out.localeCompare(b.out)||(a.outTime||'99:99').localeCompare(b.outTime||'99:99')||names.get(a.person).localeCompare(names.get(b.person),'he')).map(l=>({name:names.get(l.person),out:moment(l.out,l.outTime),back:moment(l.back,l.backTime)}));
 const safeName=Array.from(clean(event.name).replace(/[\\/<>:"|?*\x00-\x1f]/g,'')).slice(0,80).join('')||'אירוע';
 return {title:clean(event.name),unit:clean(unit),period:dateLabel(event.start)+' - '+dateLabel(event.end),issuedDate,issuedTime,rows,nonAttendees,attendees:[...names.values()].sort((a,b)=>a.localeCompare(b,'he')),filename:'דוח יציאות וחזרות - '+safeName+' - '+dateKey+'.pdf'};
}
let fontCss,executablePromise;
function browserExecutable(){
 if(!executablePromise)executablePromise=chromium.executablePath().catch(error=>{executablePromise=null;throw error;});
 return executablePromise;
}
async function reportFonts(){
 if(!fontCss){const [hebrew,latin]=await Promise.all([
  readFile(new URL('../node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff2',import.meta.url)),
  readFile(new URL('../node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-latin-400-normal.woff2',import.meta.url))]);
  const face=(font,range)=>`@font-face{font-family:Report;src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2');font-style:normal;font-weight:400;font-display:block;unicode-range:${range}}`;
  fontCss=face(hebrew,'U+0590-05FF,U+FB1D-FB4F,U+200C-2010,U+20AA')+face(latin,'U+0000-00FF,U+2000-206F,U+20AC,U+2122,U+2212');
 }return fontCss;
}
export async function leaveReportHtml(model){
 const attendees=model.attendees||[],nonAttendees=model.nonAttendees||[];
 const heading=subtitle=>`<div class="eyebrow">מסגרת · ניהול צוות ופעילות</div><h1>${escape(model.title)}</h1><div class="subtitle">${escape(subtitle)}</div><div class="meta"><div><span>תאריך הפקת הדוח: <bdi dir="ltr">${escape(model.issuedDate)}</bdi></span><span>שעה: <bdi dir="ltr">${escape(model.issuedTime)}</bdi> · שעון ישראל</span></div><div><span>תקופת האירוע: <bdi dir="ltr">${escape(model.period)}</bdi></span>${model.unit?`<span>מסגרת: ${escape(model.unit)}</span>`:''}</div></div>`;
 const roster=(kind,title,list,empty,total,description='')=>`<section class="attendee-report" data-group="${kind}">${heading(title)}${description?`<p class="roster-description">${escape(description)}</p>`:''}<table><thead><tr><th class="attendee-number">מס׳ סידורי</th><th>שם החייל</th></tr></thead><tbody>${list.length?list.map((name,index)=>`<tr><td>${index+1}</td><td>${escape(name)}</td></tr>`).join(''):`<tr><td colspan="2" class="empty">${escape(empty)}</td></tr>`}</tbody></table><div class="total">סך הכול ${list.length} ${escape(total)}</div></section>`;
 const cell=part=>`<bdi dir="ltr" class="date">${escape(part.date)}</bdi><div class="time"><bdi dir="auto">${escape(part.time)}</bdi></div>`;
 return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${escape(model.title)} - דוח יציאות וחזרות</title><style>
 ${await reportFonts()}
 @page{size:A4;margin:17mm 15mm 20mm}*{box-sizing:border-box}body{font-family:Report,Arial,sans-serif;color:#202f24;font-size:11pt;line-height:1.5;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
 .eyebrow{font-size:10pt;color:#52715a;margin-bottom:5mm}h1{font-size:24pt;font-weight:400;line-height:1.3;margin:0 0 2mm;overflow-wrap:anywhere}.subtitle{font-size:15pt;margin-bottom:5mm}.meta{font-size:10pt;color:#526158;line-height:1.9;border-top:2px solid #365a3d;padding-top:4mm;margin-bottom:6mm}.meta span{display:inline-block;margin-inline-end:8mm}
 table{width:100%;border-collapse:collapse;table-layout:fixed;text-align:right}thead{display:table-header-group}th{font-weight:400;background:#365a3d;color:#fff;padding:3mm 4mm;font-size:11pt}td{border-bottom:1px solid #dce4dc;padding:3mm 4mm;vertical-align:middle;overflow-wrap:anywhere}tbody tr:nth-child(even){background:#f2f5ef}tr{break-inside:avoid;page-break-inside:avoid}.name{width:44%}.moment{width:28%}.time{font-size:10pt;color:#59675b;margin-top:1mm}.date{font-variant-numeric:tabular-nums}.empty{text-align:center;padding:10mm 4mm;color:#657164}.total{margin-top:5mm;font-size:10pt;color:#526158}.attendee-report{break-before:page;page-break-before:always}.roster-description{font-size:10pt;color:#526158;margin:0 0 3mm}.attendee-number{width:14%}.attendee-report td{font-size:10pt;line-height:1.25;padding:1.2mm 4mm}.attendee-report th{padding:2mm 4mm}
 </style></head><body>${heading('דוח יציאות וחזרות')}
 <table><thead><tr><th class="name">שם החייל</th><th class="moment">מתי יוצא</th><th class="moment">מתי חוזר</th></tr></thead><tbody>${model.rows.length?model.rows.map(row=>`<tr><td>${escape(row.name)}</td><td>${cell(row.out)}</td><td>${cell(row.back)}</td></tr>`).join(''):'<tr><td colspan="3" class="empty">אין יציאות וחזרות רשומות באירוע זה</td></tr>'}</tbody></table><div class="total">סך הכול ${model.rows.length} יציאות רשומות</div>
 ${roster('attending','מגיעים לאירוע',attendees,'אין משתתפים רשומים לאירוע','משתתפים רשומים')}
 ${roster('not-attending','לא מגיעים לאירוע',nonAttendees,'אין חיילים פעילים בצוות שאינם רשומים לאירוע','חיילים פעילים שאינם רשומים לאירוע','חיילי הצוות בסטטוס פעיל שאינם רשומים כמשתתפים באירוע.')}
 </body></html>`;
}
export async function renderLeaveReport(model){
 chromium.setGraphicsMode=false;
 const browser=await puppeteer.launch({args:await puppeteer.defaultArgs({args:chromium.args,headless:'shell'}),executablePath:await browserExecutable(),headless:'shell',timeout:25000});
 try{
  const page=await browser.newPage();await page.setJavaScriptEnabled(false);await page.setRequestInterception(true);
  page.on('request',request=>{if(request.url().startsWith('data:')||request.url()==='about:blank')request.continue();else request.abort();});
  await page.setContent(await leaveReportHtml(model),{waitUntil:'load',timeout:20000});
  const buffer=await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true,waitForFonts:true,timeout:20000,displayHeaderFooter:true,headerTemplate:'<span></span>',footerTemplate:'<div style="width:100%;text-align:center;font:9px Arial;color:#657164"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'});
  return Buffer.from(buffer);
 }finally{await browser.close();}
}

