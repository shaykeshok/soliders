import { createHash } from 'node:crypto';

export const loanUnits = [
  { id: 'c' }, { id: 'a', parent: 'c' }, { id: 'b', parent: 'c' },
  { id: 'givati-recon' }, { id: 'givati-niud', parent: 'givati-recon' }
];
export const statuses = ['active', 'returned', 'lost', 'stolen', 'external'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LoanError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function inUnit(root, target) {
  for (let current = target; current; current = loanUnits.find(unit => unit.id === current)?.parent) {
    if (current === root) return true;
  }
  return false;
}

export function canReadUnit(user, unit) {
  return user.role === 'admin' || inUnit(user.unit, unit);
}

export function canWriteUnit(user, unit) {
  return ['admin', 'command', 'logistics'].includes(user.role) && canReadUnit(user, unit);
}

export function canReadLoan(user, loan) {
  if (user.role === 'member') {
    return inUnit(loan.unit, user.unit) && loan.history.some(event =>
      event.from?.id === user.person || event.to?.id === user.person);
  }
  return canReadUnit(user, loan.unit);
}

export function text(value, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new LoanError('יש למלא את השדות באורך המותר');
  }
  return value.trim();
}

export function operationId(value) {
  if (!uuid.test(value || '')) throw new LoanError('מזהה פעולה חסר או שגוי');
  return value;
}

export function fingerprint(input) {
  return createHash('sha256').update(JSON.stringify([
    input.action, input.unit, input.name, input.quantity, input.serial, input.signer,
    input.recipient, input.note, input.photo
  ])).digest('hex');
}

export function replay(loan, input, user) {
  const event = loan.history.find(event => event.id === input.operationId);
  if (!event) return false;
  if (event.actor.id !== user.id || event.fingerprint !== fingerprint(input)) {
    throw new LoanError('מזהה הפעולה כבר נמצא בשימוש', 409);
  }
  return true;
}

function signerFor(unit, signer) {
  if (!signer || !inUnit(unit, signer.unit)) throw new LoanError('יש לבחור חותם מתוך הצוות');
  return { id: signer.id, name: signer.name, unit: signer.unit };
}

export function createLoan(input, user, signer, now = new Date().toISOString()) {
  operationId(input.id);
  operationId(input.operationId);
  if (!loanUnits.some(unit => unit.id === input.unit) || !canWriteUnit(user, input.unit)) {
    throw new LoanError('אין הרשאה לניהול השאלות במסגרת הזו', 403);
  }
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 1000000) {
    throw new LoanError('יש להזין כמות שלמה וחיובית');
  }
  const holder = signerFor(input.unit, signer);
  const note = text(input.note, 2000);
  return {
    id: input.id, unit: input.unit, name: text(input.name, 150, true),
    quantity: input.quantity, serial: text(input.serial, 100),
    holder, status: 'active', version: 1, createdAt: now, updatedAt: now,
    history: [{
      id: input.operationId, action: 'create', at: now, from: null, to: holder,
      note, recipient: '', actor: { id: user.id, name: user.name || user.email },
      fingerprint: fingerprint(input)
    }]
  };
}

export function transitionLoan(loan, input, user, signer, now = new Date().toISOString()) {
  if (!canWriteUnit(user, loan.unit)) throw new LoanError('אין הרשאה לעדכון ההשאלה', 403);
  operationId(input.operationId);
  if (replay(loan, input, user)) return loan;
  if (input.version !== loan.version) throw new LoanError('ההשאלה עודכנה על ידי משתמש אחר. רעננו ונסו שוב.', 409);
  if (loan.status !== 'active') throw new LoanError('ההשאלה כבר הסתיימה. ניתן לעיין בהיסטוריה.', 409);
  if (!['transfer', 'returned', 'lost', 'stolen', 'external'].includes(input.action)) {
    throw new LoanError('פעולה לא נתמכת');
  }
  let to = null;
  if (input.action === 'transfer') {
    to = signerFor(loan.unit, signer);
    if (to.id === loan.holder.id) throw new LoanError('יש לבחור חותם אחר');
  }
  const recipient = input.action === 'external' ? text(input.recipient, 150, true) : '';
  const event = {
    id: input.operationId, action: input.action, at: now,
    from: loan.holder, to, recipient, note: text(input.note, 2000),
    actor: { id: user.id, name: user.name || user.email }, fingerprint: fingerprint(input)
  };
  return {
    ...loan, holder: to || loan.holder,
    status: input.action === 'transfer' ? 'active' : input.action,
    version: loan.version + 1, updatedAt: now, history: [...loan.history, event]
  };
}

export function decodePhoto(photo) {
  if (!photo) return null;
  if (typeof photo !== 'string' || photo.length > 750000) throw new LoanError('התמונה גדולה מדי');
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
  if (!match) throw new LoanError('יש לבחור תמונת JPEG, PNG או WebP');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 550000) throw new LoanError('התמונה גדולה מדי');
  const valid = match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 :
    match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) :
    bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP';
  if (!valid) throw new LoanError('קובץ התמונה אינו תקין');
  return { bytes, type: 'image/' + match[1] };
}
