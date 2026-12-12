import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { encode } from '@auth/core/jwt';
import { configured, membership, memberships } from '../lib/membership.js';
import { authConfig, currentSession } from '../lib/auth.js';
import sessionHandler from '../api/session.js';
import authHandler from '../api/auth-handler.js';

process.env.DATABASE_URL='postgres://test';
process.env.AUTH_URL = 'https://soliders.vercel.app';
process.env.AUTH_SECRET = 'test-only-secret-at-least-thirty-two-characters';
process.env.AUTH_GOOGLE_ID = 'test-client.apps.googleusercontent.com';
process.env.AUTH_GOOGLE_SECRET = 'test-only-google-secret';
const records = [
  { email: 'company@example.com', role: 'command', unit: 'c' },
  { email: 'platoon@example.com', role: 'command', unit: 'a' },
  { email: 'admin@example.com', role: 'admin' }
];
process.env.AUTH_USERS_JSON = JSON.stringify(records);

function responseMock() {
  return {
    headers: {}, statusCode: 200,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    end() { return this; }
  };
}

async function cookie(email) {
  const name = '__Secure-authjs.session-token';
  const token = await encode({
    token: { sub: 'google-user-1', email, name: 'User' },
    secret: process.env.AUTH_SECRET, salt: name, maxAge: 60
  });
  return name + '=' + token;
}

const db={query:async(sql,values)=>({rows:(sql.includes('id=$1')?records.filter(r=>r.email===values[0]):records).map(data=>({data,version:1}))})};
test('membership reads only DB records and normalizes email', async()=>{
 assert.equal((await membership(' COMPANY@EXAMPLE.COM ',db)).unit,'c');
 assert.equal(await membership('unknown@example.com',db),null);
 assert.equal((await memberships(db)).length,3);
});

test('Google login requires verified email and existing membership', async () => {
  const { signIn } = authConfig(db).callbacks;
  const account = { provider: 'google' };
  assert.equal(await signIn({ account, profile: { email: records[0].email, email_verified: true } }), true);
  assert.equal(await signIn({ account, profile: { email: records[0].email, email_verified: false } }), false);
  assert.equal(await signIn({ account, profile: { email: 'unknown@example.com', email_verified: true } }), false);
  assert.equal(await signIn({ account: { provider: 'other' }, profile: { email: records[0].email, email_verified: true } }), false);
});

test('session uses server membership and honors role changes and removal', async () => {
  const request = { headers: { cookie: await cookie(records[0].email) } };
  assert.equal((await currentSession(request,db)).user.unit, 'c');
  const old={...records[0]};
  try {records[0].unit='a';assert.equal((await currentSession(request,db)).user.unit,'a');records.shift();assert.equal((await currentSession(request,db)).user,null);}
  finally {if(records[0]?.email===old.email)records[0]=old;else records.unshift(old);}
});

test('session endpoint rejects anonymous and forged cookies, only admin gets directory', async () => {
  for (const value of ['', '__Secure-authjs.session-token=forged']) {
    const res = responseMock();
    await sessionHandler({ method: 'GET', headers: { cookie: value } }, res,{db});
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.user, undefined);
  }
  for (const record of [records[0], records[2]]) {
    const res = responseMock();
    await sessionHandler({ method: 'GET', headers: { cookie: await cookie(record.email) } }, res,{db});
    assert.equal(res.statusCode, 200);
    assert.equal(Boolean(res.body.members), record.role === 'admin');
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
  }
});

test('auth route emits CSRF cookies through Vercel rewrite and fails closed without config', async () => {
  const res = responseMock();
  await authHandler({ method: 'GET', url: '/api/auth-handler?authAction=csrf', headers: {}, query: { authAction: 'csrf' } }, res,{db});
  assert.equal(res.statusCode, 200);
  assert.ok(JSON.parse(res.body.toString()).csrfToken);
  assert.ok(res.headers['Set-Cookie'].some(value => value.includes('HttpOnly') && value.includes('Secure')));
  const saved = process.env.AUTH_GOOGLE_ID;
  try {
    delete process.env.AUTH_GOOGLE_ID;
    assert.equal(configured(), false);
    const blocked = responseMock();
    await sessionHandler({ method: 'GET', headers: {} }, blocked);
    assert.equal(blocked.statusCode, 503);
  } finally { process.env.AUTH_GOOGLE_ID = saved; }
});

test('company and platoon views follow account scope without local role fallback', () => {
  const nodes = new Map();
  const element = key => {
    if (!nodes.has(key)) nodes.set(key, { innerHTML: '', textContent: '' });
    return nodes.get(key);
  };
  const context = vm.createContext({
    document: { getElementById: element, addEventListener() {} },
    window: { addEventListener() {} },
    localStorage: { getItem() { return null; } },
    structuredClone, crypto: { randomUUID: () => 'id' },
    location: { hash: '', search: '', pathname: '/', origin: 'https://soliders.vercel.app' },
    URLSearchParams, setTimeout, clearTimeout,
    fetch: async () => ({ ok: false, status: 401, json: async () => ({ error: 'SIGN_IN_REQUIRED' }) })
  });
  const script = readFileSync(new URL('../dist/app.js', import.meta.url), 'utf8');
  vm.runInContext(script.replace(/loadSession\(\);\s*$/, ''), context);
  assert.equal(vm.runInContext('user()', context), null);
  vm.runInContext("state.people=Array.from({length:8},(_,i)=>({id:'p'+i,unit:i<5?'a':'b'}))", context);
  for (const [unit, count] of [['c', 8], ['a', 5], ['b', 3]]) {
    vm.runInContext('currentUser = ' + JSON.stringify({ name: 'User', role: 'command', unit }), context);
    assert.equal(vm.runInContext('people().length', context), count);
  }
  assert.equal(vm.runInContext("canManage('a')", context), false);
  assert.equal(vm.runInContext("canManage('b')", context), true);
  vm.runInContext("state.users=[{id:'fake',role:'admin'}]", context);
  assert.equal(vm.runInContext("user().role", context), 'command');
  assert.equal(script.includes('viewerId'), false);
  assert.equal(readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8').includes('id="viewer"'), false);
});
