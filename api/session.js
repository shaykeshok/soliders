import { currentSession } from '../lib/auth.js';
import { configured, memberships } from '../lib/membership.js';

export default async function handler(req, res, dependencies = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie');
  if (req.method !== 'GET') return res.status(405).end();
  try {
    if (!configured()) return res.status(503).json({ error: 'AUTH_NOT_CONFIGURED' });
    const session = await currentSession(req, dependencies.db);
    if (!session?.user) return res.status(401).json({ error: 'SIGN_IN_REQUIRED' });
    res.status(200).json({
      user: session.user,
      ...(session.user.role === 'admin' ? { members: await memberships(dependencies.db) } : {})
    });
  } catch {
    res.status(503).json({ error: 'AUTH_UNAVAILABLE' });
  }
}
