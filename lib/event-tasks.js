import '../dist/event-tasks.js';
export const EventTasks=globalThis.EventTasks;
export async function recordTaskHistory(db,before,after,user,reason='edit'){
 const previous={tasks:before?.tasks||[],taskShifts:before?.taskShifts||[]};
 const next={tasks:after?.tasks||[],taskShifts:after?.taskShifts||[]};
 if(JSON.stringify(previous)===JSON.stringify(next))return;
 const ids=[...new Set([...previous.taskShifts,...next.taskShifts].flatMap(s=>s.people))];
 const roster=(await db.query("SELECT id,data->>'name' AS name,data->>'number' AS number FROM app_records WHERE kind='people' AND id=ANY($1::text[])",[ids])).rows;
 await db.query(`INSERT INTO app_task_history(event_id,actor,reason,before_data,after_data)
 VALUES($1,$2::jsonb,$3,$4::jsonb,$5::jsonb)`,[after?.id||before.id,JSON.stringify({email:user.email,name:user.name||user.email}),reason,JSON.stringify({...previous,roster}),JSON.stringify({...next,roster})]);
}
