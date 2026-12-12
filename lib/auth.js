import { Auth } from '@auth/core';
import Google from '@auth/core/providers/google';
import { membership } from './membership.js';

export function authConfig(db) {
  return {
    basePath: '/api/auth',
    secret: process.env.AUTH_SECRET,
    trustHost: true,
    useSecureCookies: true,
    providers: [Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      checks: ['pkce', 'state', 'nonce']
    })],
    session: { strategy: 'jwt', maxAge: 8 * 60 * 60 },
    pages: { signIn: '/', error: '/' },
    callbacks: {
      async signIn({ account, profile }) {
        return account?.provider === 'google' && profile?.email_verified === true &&
          Boolean(await membership(profile.email, db));
      },
      jwt({ token, account, profile }) {
        if (account) {
          if (account.provider !== 'google' || profile?.email_verified !== true) return null;
          token.email = profile.email;
          token.sub = profile.sub;
        }
        return token;
      },
      async session({ session, token }) {
        const access = await membership(token.email, db);
        session.user = access && token.sub ? {
          ...access,
          id: token.sub,
          name: access.name || session.user?.name || access.email
        } : null;
        return session;
      },
      redirect({ url, baseUrl }) {
        const origin = process.env.AUTH_URL || baseUrl;
        const destination = new URL(url, origin);
        return destination.origin === new URL(origin).origin ? destination.href : origin;
      }
    },
    logger: {
      error(error) { console.error('Authentication error', error.type || 'unknown'); }
    }
  };
}

export function authRequest(url, init, db) {
  return Auth(new Request(url, init), authConfig(db));
}

export async function currentSession(req, db) {
  const origin = process.env.AUTH_URL || 'https://soliders.vercel.app';
  const response = await authRequest(new URL('/api/auth/session', origin), {
    headers: { cookie: req.headers.cookie || '' }
  }, db);
  if (!response.ok) return null;
  return response.json();
}
