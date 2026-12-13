import {createHash,timingSafeEqual} from 'node:crypto';
export default async function handler(req,res,dependencies={}){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Referrer-Policy','no-referrer');
 if(req.method!=='GET')return res.status(405).end();
 let cfg;try{cfg=JSON.parse(process.env.OWNER_EXPORT_CONFIG||'null');}catch{}
 const token=req.query?.token;
 if(!cfg||!Number.isFinite(cfg.expiresAt)||Date.now()>cfg.expiresAt||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(cfg.tokenHash||''))return res.status(404).end();
 const digest=createHash('sha256').update(token).digest();
 if(!timingSafeEqual(digest,Buffer.from(cfg.tokenHash,'hex')))return res.status(404).end();
 try{
  const db=dependencies.db||(await import('../lib/loan-store.js')).loanDatabase();
  const read=dependencies.readData||(await import('../lib/data-store.js')).readData;
  const data=await read(db,{role:'command',unit:cfg.unit});
  const unit=data.units.find(u=>u.id===cfg.unit);if(!unit)return res.status(404).end();
  return res.status(200).json({exportedAt:new Date().toISOString(),unit:unit.id,unitName:unit.name,people:data.people,units:data.units,catalogs:data.catalogs});
 }catch{return res.status(503).json({error:'EXPORT_UNAVAILABLE'});}
}
