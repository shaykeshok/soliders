import { currentSession } from '../lib/auth.js';
import { appDatabase } from '../lib/database.js';
import { DataError, readData, mutateData } from '../lib/data-store.js';
export default async function handler(req,res,dependencies={}){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Cookie');
 if(!['GET','POST'].includes(req.method))return res.status(405).end();
 try{
  const db=dependencies.db||appDatabase();
  const session=await (dependencies.session||currentSession)(req,db);
  if(!session?.user)return res.status(401).json({error:'נדרשת התחברות'});
  if(req.method==='GET')return res.status(200).json(await readData(db,session.user));
  if(req.headers.origin!==new URL(process.env.AUTH_URL||'https://soliders.vercel.app').origin)return res.status(403).json({error:'מקור בקשה לא מורשה'});
  if(!req.headers['content-type']?.startsWith('application/json'))return res.status(415).json({error:'נדרשת בקשת JSON'});
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
  return res.status(200).json(await mutateData(db,session.user,body));
 }catch(error){if(error.taskWarnings)return res.status(409).json({error:error.message,code:'TASK_CONFLICT_CONFIRMATION',warnings:error.taskWarnings});if(error.code==='23505')return res.status(409).json({error:'השם הזה כבר קיים ברשימה'});console.error('Application data request failed',error.code||error.status||'unavailable');return res.status(error instanceof DataError?error.status:503).json({error:error instanceof DataError?error.message:'לא ניתן לשמור או לטעון נתונים. נסו שוב.'});}
}
