const roles = new Set(['admin', 'command', 'logistics', 'member']);
const units = new Set(['c', 'a', 'b', 'givati-recon', 'givati-niud']);

export function memberships() {
  const records = JSON.parse(process.env.AUTH_USERS_JSON || '[]');
  if (!Array.isArray(records)) throw new Error('Invalid membership configuration');
  const emails = new Set();
  return records.map(record => {
    const email = String(record.email || '').trim().toLowerCase();
    if (!email || !roles.has(record.role) || emails.has(email)) {
      throw new Error('Invalid membership configuration');
    }
    if (record.role !== 'admin' && !units.has(record.unit)) {
      throw new Error('Missing unit membership');
    }
    if (record.role === 'member' && !record.person) {
      throw new Error('Missing soldier membership');
    }
    emails.add(email);
    return {
      email,
      role: record.role,
      ...(record.role !== 'admin' ? { unit: record.unit } : {}),
      ...(record.role === 'member' ? { person: record.person } : {}),
      ...(record.name ? { name: String(record.name) } : {})
    };
  });
}

export function membership(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return memberships().find(record => record.email === normalized) || null;
}

export function configured() {
  return Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET &&
    process.env.AUTH_SECRET && memberships().length);
}
