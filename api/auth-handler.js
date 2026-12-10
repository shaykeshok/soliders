import { authRequest } from '../lib/auth.js';
import { configured } from '../lib/membership.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!configured()) return res.status(503).json({ error: 'AUTH_NOT_CONFIGURED' });
    const origin = process.env.AUTH_URL || 'https://soliders.vercel.app';
    const url = new URL(req.url, origin);
    if (url.pathname === '/api/auth-handler') {
      const action = req.query?.authAction || url.searchParams.get('authAction');
      const provider = req.query?.authProvider || url.searchParams.get('authProvider');
      if (!['csrf', 'signin', 'signout', 'callback', 'session', 'providers', 'error'].includes(action)) {
        return res.status(404).end();
      }
      if (provider && provider !== 'google') return res.status(404).end();
      url.pathname = '/api/auth/' + action + (provider ? '/' + provider : '');
      url.searchParams.delete('authAction');
      url.searchParams.delete('authProvider');
    }
    if (url.origin !== new URL(origin).origin) return res.status(400).end();
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value && !['host', 'content-length'].includes(key)) {
        headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
    }
    headers.set('host', new URL(origin).host);
    let body;
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) body = req.body;
      else if (headers.get('content-type')?.includes('application/x-www-form-urlencoded')) {
        body = new URLSearchParams(req.body || {}).toString();
      } else body = JSON.stringify(req.body || {});
    }
    const response = await authRequest(url, { method: req.method, headers, body });
    response.headers.forEach((value, key) => {
      if (key !== 'set-cookie') res.setHeader(key, value);
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.status(response.status).send(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.status(503).json({ error: 'AUTH_UNAVAILABLE' });
  }
}
