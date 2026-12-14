import {currentSession} from '../lib/auth.js';
import {appDatabase} from '../lib/database.js';
import {readData} from '../lib/data-store.js';
export default async function handler(req,res,dependencies={}){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Cookie');
 if(req.method!=='GET')return res.status(405).end();
 try{
  const db=dependencies.db||appDatabase();const session=await(dependencies.session||currentSession)(req,db);const user=session?.user;
  if(!user)return res.status(401).json({error:'נדרשת התחברות'});
  if(!['admin','command'].includes(user.role))return res.status(403).json({error:'אין הרשאה לצפייה בהיסטוריית השיבוצים'});
  const data=await readData(db,user);const event=data.events.find(e=>e.id===req.query?.event);let allowed=user.role==='admin';
  if(event&&!allowed)for(let unit=event.unit;unit;unit=data.units.find(u=>u.id===unit)?.parent)if(unit===user.unit){allowed=true;break;}
  if(!event||!allowed)return res.status(404).json({error:'האירוע לא נמצא'});
  const {rows}=await db.query('SELECT id,at,actor,reason,before_data,after_data FROM app_task_history WHERE event_id=$1 ORDER BY id DESC LIMIT 100',[event.id]);
  return res.status(200).json({history:rows});
 }catch{return res.status(503).json({error:'לא ניתן לטעון את היסטוריית השיבוצים'});}
}
