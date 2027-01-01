import {currentSession} from '../lib/auth.js';
import {appDatabase} from '../lib/database.js';
import {readData} from '../lib/data-store.js';
import {leaveReportModel,renderLeaveReport,unitContains} from '../lib/leave-report.js';
export default async function handler(req,res,dependencies={}){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Cookie');
 if(req.method!=='GET')return res.status(405).end();
 try{
  const db=dependencies.db||appDatabase(),session=await(dependencies.session||currentSession)(req,db),user=session?.user;
  if(!user)return res.status(401).json({error:'נדרשת התחברות'});
  if(!['admin','command','logistics'].includes(user.role))return res.status(403).json({error:'אין הרשאה לייצוא דוח יציאות וחזרות'});
  const eventId=req.query?.event;if(typeof eventId!=='string'||!eventId||eventId.length>150)return res.status(400).json({error:'יש לבחור אירוע לדוח'});
  const data=await readData(db,user),event=data.events.find(e=>e.id===eventId);if(!event)return res.status(404).json({error:'האירוע לא נמצא'});
  const frame=user.role==='admin'||unitContains(user.unit,event.unit,data.units)?event.unit:user.unit;
  const unit=data.units.find(u=>u.id===frame)?.name||'';
  const model=leaveReportModel(event,data.people,unit,dependencies.now?.()||new Date(),data.units);
  const pdf=await(dependencies.renderPdf||renderLeaveReport)(model);
  res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="event-leaves.pdf"; filename*=UTF-8''${encodeURIComponent(model.filename)}`);res.setHeader('X-Content-Type-Options','nosniff');
  return res.status(200).send(pdf);
 }catch(error){console.error('Leave PDF export failed',error.code||error.name||'unavailable');return res.status(503).json({error:'לא ניתן להפיק את דוח ה־PDF כרגע. נסו שוב.'});}
}

