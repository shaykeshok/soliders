import { currentSession } from '../lib/auth.js';
import { LoanError, loanUnits, text, canReadUnit, canReadLoan, canWriteUnit,
  createLoan, transitionLoan, operationId, replay, decodePhoto } from '../lib/loans.js';
import { loanDatabase, initializeLoans, readLoan, listLoans, teamMember,
  insertLoan, updateLoan } from '../lib/loan-store.js';

export async function handleLoans(req, res, dependencies = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).end();
  try {
    const session = await (dependencies.session || currentSession)(req);
    const user = session?.user;
    if (!user) throw new LoanError('SIGN_IN_REQUIRED', 401);
    if (req.method === 'POST') {
      const origin = new URL(process.env.AUTH_URL || 'https://soliders.vercel.app').origin;
      if (req.headers.origin !== origin) throw new LoanError('INVALID_ORIGIN', 403);
      if (!req.headers['content-type']?.startsWith('application/json')) throw new LoanError('JSON_REQUIRED', 415);
    }
    const db = dependencies.db || loanDatabase();
    const query = req.query || {};
    if (req.method === 'GET') {
      if (query.photo) {
        const id = operationId(query.photo);
        const loan = await readLoan(db, id);
        if (!loan || !canReadLoan(user, loan)) throw new LoanError('NOT_FOUND', 404);
        const { rows } = await db.query('SELECT photo, photo_type FROM equipment_loans WHERE id=$1', [id]);
        if (!rows[0]?.photo) throw new LoanError('NOT_FOUND', 404);
        res.setHeader('Content-Type', rows[0].photo_type);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(Buffer.from(rows[0].photo));
      }
      const loans = (await listLoans(db, user)).filter(loan => canReadLoan(user, loan));
      const allowed = loanUnits.filter(unit => canReadUnit(user, unit.id)).map(unit => unit.id);
      const { rows } = await db.query(`SELECT id, unit_id AS unit, name FROM loan_team_members
        WHERE unit_id = ANY($1::text[]) AND active ORDER BY name`, [allowed]);
      return res.status(200).json({ loans, team: user.role === 'member' ? rows.filter(row => row.id === user.person) : rows });
    }
    let input;
    try { input = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
    catch { throw new LoanError('בקשה לא תקינה'); }
    if (!input || typeof input !== 'object') throw new LoanError('בקשה לא תקינה');
    if (input.action === 'initialize') {
      if (user.role !== 'admin') throw new LoanError('ADMIN_REQUIRED', 403);
      await initializeLoans(db);
      return res.status(200).json({ initialized: true });
    }
    if (['saveMember', 'removeMember'].includes(input.action)) {
      if (!['admin', 'command'].includes(user.role)) throw new LoanError('FORBIDDEN', 403);
      const id = text(input.record?.id, 100, true);
      const { rows } = await db.query('SELECT unit_id AS unit FROM loan_team_members WHERE id=$1', [id]);
      if (rows[0] && !canWriteUnit(user, rows[0].unit)) throw new LoanError('FORBIDDEN', 403);
      if (input.action === 'removeMember') {
        await db.query('UPDATE loan_team_members SET active=false WHERE id=$1', [id]);
      } else {
        const { unit, name } = input.record;
        if (!loanUnits.some(value => value.id === unit) || !canWriteUnit(user, unit)) throw new LoanError('FORBIDDEN', 403);
        await db.query(`INSERT INTO loan_team_members(id,unit_id,name) VALUES($1,$2,$3)
          ON CONFLICT(id) DO UPDATE SET unit_id=EXCLUDED.unit_id,name=EXCLUDED.name,active=true`, [id, unit, text(name, 150, true)]);
      }
      return res.status(200).json({ saved: true });
    }
    if (input.action === 'syncTeam') {
      if (!['admin', 'command'].includes(user.role)) throw new LoanError('FORBIDDEN', 403);
      if (!Array.isArray(input.records) || input.records.length > 500) throw new LoanError('רשימת חיילים לא תקינה');
      const records = input.records.map(record => {
        if (!loanUnits.some(unit => unit.id === record.unit) || !canWriteUnit(user, record.unit)) {
          throw new LoanError('חייל מחוץ למסגרת המורשית', 403);
        }
        return { id: text(record.id, 100, true), name: text(record.name, 150, true), unit_id: record.unit };
      });
      if (new Set(records.map(record => record.id)).size !== records.length) throw new LoanError('מזהי חיילים כפולים');
      await db.query(`INSERT INTO loan_team_members(id,unit_id,name)
        SELECT id,unit_id,name FROM jsonb_to_recordset($1::jsonb) AS x(id text,unit_id text,name text)
        ON CONFLICT(id) DO NOTHING`, [JSON.stringify(records)]);
      return res.status(200).json({ synced: true });
    }
    operationId(input.id);
    operationId(input.operationId);
    if (input.action === 'create') {
      if (!canWriteUnit(user, input.unit)) throw new LoanError('FORBIDDEN', 403);
      const existing = await readLoan(db, input.id);
      if (existing) {
        if (!canReadLoan(user, existing)) throw new LoanError('NOT_FOUND', 404);
        if (replay(existing, input, user)) return res.status(200).json({ loan: existing });
        throw new LoanError('מזהה ההשאלה כבר קיים', 409);
      }
      const signer = await teamMember(db, input.signer);
      const loan = createLoan(input, user, signer);
      const photo = decodePhoto(input.photo);
      const inserted = await insertLoan(db, loan, photo);
      if (!inserted) {
        const current = await readLoan(db, input.id);
        if (!current || !canReadLoan(user, current) || !replay(current, input, user)) {
          throw new LoanError('ההשאלה נוצרה במקביל. רעננו את הרשימה.', 409);
        }
        return res.status(200).json({ loan: current });
      }
      return res.status(201).json({ loan: { ...loan, hasPhoto: Boolean(photo) } });
    }
    const loan = await readLoan(db, input.id);
    if (!loan || !canReadLoan(user, loan)) throw new LoanError('NOT_FOUND', 404);
    if (!canWriteUnit(user, loan.unit)) throw new LoanError('FORBIDDEN', 403);
    const signer = input.action === 'transfer' ? await teamMember(db, input.signer) : null;
    const updated = transitionLoan(loan, input, user, signer);
    if (updated === loan) return res.status(200).json({ loan });
    if (!(await updateLoan(db, updated, loan.version))) {
      const current = await readLoan(db, loan.id);
      if (replay(current, input, user)) return res.status(200).json({ loan: current });
      throw new LoanError('ההשאלה עודכנה על ידי משתמש אחר. רעננו ונסו שוב.', 409);
    }
    return res.status(200).json({ loan: { ...updated, hasPhoto: loan.hasPhoto } });
  } catch (error) {
    if (error.code === '42P01') return res.status(503).json({ error: 'DB_NOT_INITIALIZED' });
    return res.status(error instanceof LoanError ? error.status : 503).json({
      error: error instanceof LoanError ? error.message : 'לא ניתן לשמור או לקרוא את הנתונים כרגע. נסו שוב.'
    });
  }
}

export default handleLoans;
