export const unitDefinitions = [
  { id: 'c', name: 'פלוגה א׳' }, { id: 'a', name: 'מחלקה 1', parent: 'c' },
  { id: 'b', name: 'מחלקה 2', parent: 'c' }, { id: 'givati-recon', name: 'סיירת גבעתי' },
  { id: 'givati-niud', name: 'מחלקת ניוד — סיירת גבעתי', parent: 'givati-recon' }
];

export async function initializeData(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS app_records (
    kind text NOT NULL, id text NOT NULL, unit_id text, data jsonb NOT NULL,
    version integer NOT NULL DEFAULT 1, deleted boolean NOT NULL DEFAULT false,
    import_source text, PRIMARY KEY(kind,id)
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS app_records_scope_idx ON app_records(kind,unit_id,deleted)');
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS app_catalog_name_idx ON app_records
    ((data->>'category'),(data->>'normalizedName')) WHERE kind='catalogs' AND NOT deleted`);
  await db.query('CREATE TABLE IF NOT EXISTS app_clock(id integer PRIMARY KEY, revision bigint NOT NULL)');
  await db.query('INSERT INTO app_clock(id,revision) VALUES(1,1) ON CONFLICT(id) DO NOTHING');
  await db.query(`CREATE TABLE IF NOT EXISTS app_operations(
    id text PRIMARY KEY, actor text NOT NULL, request_hash text NOT NULL, result jsonb NOT NULL
  )`);
  await db.query('CREATE TABLE IF NOT EXISTS app_migrations(id text PRIMARY KEY)');
  for (const unit of unitDefinitions) {
    await db.query(`INSERT INTO app_records(kind,id,data) VALUES('units',$1,$2::jsonb)
      ON CONFLICT(kind,id) DO NOTHING`, [unit.id, JSON.stringify(unit)]);
  }
  const lifeStatuses=[{id:'life-status-active',name:'פעיל'},{id:'life-status-abroad',name:'גר בחו"ל'},{id:'life-status-defense',name:'במשרד הביטחון'}].map(d=>({...d,category:'lifeStatuses',normalizedName:d.name}));
  await db.query(`WITH claimed AS (
    INSERT INTO app_migrations(id) VALUES('life-statuses-v1') ON CONFLICT DO NOTHING RETURNING id
  ) INSERT INTO app_records(kind,id,data)
    SELECT 'catalogs',x.value->>'id',x.value FROM jsonb_array_elements($1::jsonb) x,claimed
    ON CONFLICT DO NOTHING`,[JSON.stringify(lifeStatuses)]);
  await db.query(`CREATE TABLE IF NOT EXISTS app_task_history(id bigserial PRIMARY KEY,event_id text NOT NULL,at timestamptz NOT NULL DEFAULT now(),actor jsonb NOT NULL,reason text NOT NULL,before_data jsonb NOT NULL,after_data jsonb NOT NULL)`);
  await db.query('CREATE INDEX IF NOT EXISTS app_task_history_event_idx ON app_task_history(event_id,id)');
  const users = JSON.parse(process.env.AUTH_USERS_JSON || '[]');
  if (!Array.isArray(users)) throw new Error('Invalid bootstrap membership configuration');
  const emails=new Set();
  for (const user of users) {
    if (!user.email || !['admin','command','logistics','member'].includes(user.role) ||
      (user.role !== 'admin' && !unitDefinitions.some(unit => unit.id === user.unit))) {
      throw new Error('Invalid bootstrap membership');
    }
    user.email = user.email.trim().toLowerCase();
    if(emails.has(user.email))throw new Error('Duplicate bootstrap membership');
    emails.add(user.email);
    user.id = user.email;
  }
  if(users.length)await db.query(`WITH claimed AS (
    INSERT INTO app_migrations(id) VALUES('users-from-environment-v1') ON CONFLICT DO NOTHING RETURNING id
  ) INSERT INTO app_records(kind,id,unit_id,data)
    SELECT 'users',x.value->>'email',x.value->>'unit',x.value
    FROM jsonb_array_elements($1::jsonb) x,claimed ON CONFLICT(kind,id) DO NOTHING`, [JSON.stringify(users)]);
  await db.query(`INSERT INTO app_records(kind,id,unit_id,data,import_source)
    SELECT 'people',id,unit_id,jsonb_build_object('id',id,'name',name,'unit',unit_id),'loan-roster'
    FROM loan_team_members WHERE active ON CONFLICT(kind,id) DO NOTHING`);
}
