/**
 * APS portfolio backend — Cloudflare Worker + D1 (SQLite).
 *
 * Stores contact messages, project suggestions and the admin account in
 * SQLite. The admin signs in with email + password only; a short-lived signed
 * token is returned and kept in the browser tab (sessionStorage).
 *
 * Setup: see APS-ADMIN.md. Schema: migrations/0001_init.sql.
 */

const JSON_TYPE = 'application/json; charset=utf-8';
const PBKDF2_ITERATIONS = 150000;
const TOKEN_TTL = 8 * 60 * 60; // seconds
const MAX_FAILURES = 8;
const LOCKOUT = 15 * 60; // seconds

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------ basics ---------------------------------- */

function cors(env, request) {
  const configured = env.ALLOWED_ORIGIN || '*';
  const origin = request.headers.get('Origin') || '';
  const list = configured.split(',').map((item) => item.trim());
  const allow = configured === '*' ? '*' : (list.includes(origin) ? origin : list[0] || '*');
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function respond(data, status, env, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': JSON_TYPE, ...cors(env, request) },
  });
}

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const isWebUrl = (value) => /^https?:\/\/[^\s]+$/i.test(value);

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  return Uint8Array.from(String(hex).replace(/\s/g, '').match(/../g) || [], (pair) => parseInt(pair, 16));
}

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  let base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) base64 += '=';
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/* ---------------------------- crypto helpers ---------------------------- */

async function pbkdf2Hex(password, saltHex) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: hexToBytes(saltHex),
    iterations: PBKDF2_ITERATIONS,
    hash: 'SHA-256',
  }, key, 256);
  return bytesToHex(new Uint8Array(bits));
}

async function hmac(message, secret) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return toBase64Url(new Uint8Array(signature));
}

async function createToken(payload, secret) {
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signed = `${header}.${body}`;
  return `${signed}.${await hmac(signed, secret)}`;
}

async function readToken(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  if (!timingSafeEqual(signature, await hmac(`${header}.${body}`, secret))) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function requireAuth(request, env) {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = await readToken(token, env.JWT_SECRET);
  if (!payload) throw new HttpError(401, 'Session expired. Sign in again.');
  return payload;
}

/* --------------------------- login throttling --------------------------- */

const clientKey = (request) => String(
  request.headers.get('CF-Connecting-IP') ||
  request.headers.get('X-Forwarded-For') ||
  'unknown'
).slice(0, 100);

async function loginAllowed(env, key) {
  const row = await env.DB.prepare(
    'SELECT failures, locked_until FROM login_attempts WHERE key = ?'
  ).bind(key).first();
  const now = Math.floor(Date.now() / 1000);
  if (row && row.locked_until > now) {
    throw new HttpError(429, `Too many attempts. Try again in ${row.locked_until - now} seconds.`);
  }
  return row;
}

async function loginFailed(env, key, row) {
  const failures = (row?.failures || 0) + 1;
  const lockedUntil = failures >= MAX_FAILURES ? Math.floor(Date.now() / 1000) + LOCKOUT : 0;
  await env.DB.prepare(`
    INSERT INTO login_attempts (key, failures, locked_until) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until
  `).bind(key, failures, lockedUntil).run();
}

async function loginSucceeded(env, key) {
  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run();
}

/* ------------------------------- handlers ------------------------------- */

async function login(request, env) {
  const key = clientKey(request);
  const row = await loginAllowed(env, key);
  const body = await request.json().catch(() => ({}));
  const email = clean(body.email, 160).toLowerCase();
  const password = String(body.password ?? '');

  if (!email || !password) throw new HttpError(400, 'Email and password are required.');

  const admin = await env.DB.prepare(
    'SELECT id, email, password_hash, salt FROM admins WHERE email = ?'
  ).bind(email).first();

  const hash = admin ? await pbkdf2Hex(password, admin.salt) : null;
  if (!admin || !timingSafeEqual(hash, admin.password_hash)) {
    await loginFailed(env, key, row);
    throw new HttpError(401, 'Incorrect email or password.');
  }

  await loginSucceeded(env, key);
  const token = await createToken({
    sub: admin.id,
    email: admin.email,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL,
  }, env.JWT_SECRET);
  return respond({ token, email: admin.email }, 200, env, request);
}

async function changePassword(request, env) {
  const auth = await requireAuth(request, env);
  const body = await request.json().catch(() => ({}));
  const current = String(body.currentPassword ?? '');
  const next = String(body.newPassword ?? '');
  if (next.length < 10) throw new HttpError(422, 'New password must be at least 10 characters.');

  const admin = await env.DB.prepare('SELECT password_hash, salt FROM admins WHERE id = ?')
    .bind(auth.sub).first();
  if (!admin) throw new HttpError(401, 'Account not found. Sign in again.');

  if (!timingSafeEqual(await pbkdf2Hex(current, admin.salt), admin.password_hash)) {
    throw new HttpError(401, 'Current password is incorrect.');
  }

  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pbkdf2Hex(next, salt);
  await env.DB.prepare('UPDATE admins SET password_hash = ?, salt = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .bind(hash, salt, auth.sub).run();
  return respond({ ok: true }, 200, env, request);
}

async function listMessages(env, request) {
  const result = await env.DB.prepare(
    'SELECT id, name, email, message, status, created_at FROM messages ORDER BY created_at DESC LIMIT 500'
  ).all();
  return respond({ messages: result.results }, 200, env, request);
}

async function deleteMessage(id, env, request) {
  await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(id).run();
  return respond({ ok: true }, 200, env, request);
}

async function listProjects(env, request) {
  const result = await env.DB.prepare(
    `SELECT id, title, url, description, category, submitted_by, status, created_at, reviewed_at
     FROM projects ORDER BY created_at DESC LIMIT 500`
  ).all();
  const rows = result.results;
  return respond({
    pending: rows.filter((row) => row.status === 'pending'),
    approved: rows.filter((row) => row.status === 'approved'),
  }, 200, env, request);
}

async function reviewProject(id, action, env, request) {
  const project = await env.DB.prepare('SELECT id, title, status FROM projects WHERE id = ?').bind(id).first();
  if (!project) throw new HttpError(404, 'Project not found.');

  if (action === 'accept') {
    await env.DB.prepare(`UPDATE projects SET status = 'approved', reviewed_at = datetime('now') WHERE id = ?`)
      .bind(id).run();
  } else if (action === 'reject') {
    await env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
  } else if (action === 'unapprove') {
    await env.DB.prepare("UPDATE projects SET status = 'pending', reviewed_at = NULL WHERE id = ?")
      .bind(id).run();
  } else {
    throw new HttpError(404, 'Unknown action.');
  }
  return respond({ ok: true, title: project.title }, 200, env, request);
}

/* ---------------------------- public submits ---------------------------- */

async function submitMessage(request, env) {
  const body = await request.json().catch(() => ({}));
  // Honeypot: hidden field only bots fill.
  if (clean(body.website, 200)) return respond({ ok: true }, 200, env, request);

  const entry = {
    id: crypto.randomUUID(),
    name: clean(body.name, 80),
    email: clean(body.email, 120),
    message: clean(body.message, 4000),
    createdAt: new Date().toISOString(),
  };
  if (!entry.name || !isEmail(entry.email) || entry.message.length < 10) {
    throw new HttpError(422, 'Provide a name, a valid email and a message of at least 10 characters.');
  }
  await env.DB.prepare(`
    INSERT INTO messages (id, name, email, message, created_at) VALUES (?, ?, ?, ?, ?)
  `).bind(entry.id, entry.name, entry.email, entry.message, entry.createdAt).run();
  return respond({ ok: true }, 201, env, request);
}

async function submitProject(request, env) {
  const body = await request.json().catch(() => ({}));
  if (clean(body.website, 200)) return respond({ ok: true }, 200, env, request);

  const entry = {
    id: crypto.randomUUID(),
    title: clean(body.title, 120),
    url: clean(body.url, 300),
    description: clean(body.description, 1200),
    category: clean(body.category, 40) || 'web',
    submittedBy: clean(body.submittedBy, 120) || 'Anonymous',
  };
  if (!entry.title || !isWebUrl(entry.url) || entry.description.length < 10) {
    throw new HttpError(422, 'Provide a title, a valid http(s) URL and a description of at least 10 characters.');
  }
  const existing = await env.DB.prepare('SELECT id FROM projects WHERE url = ?').bind(entry.url).first();
  if (existing) return respond({ ok: true }, 200, env, request);

  await env.DB.prepare(`
    INSERT INTO projects (id, title, url, description, category, submitted_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(entry.id, entry.title, entry.url, entry.description, entry.category, entry.submittedBy, new Date().toISOString()).run();
  return respond({ ok: true }, 201, env, request);
}

/* -------------------------------- router -------------------------------- */

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(env, request) });
    }

    const path = (new URL(request.url).pathname.replace(/\/+$/, '') || '/');
    const method = request.method;

    try {
      if (!env.DB) throw new HttpError(503, 'Database is not configured.');

      if (path === '/api/login' && method === 'POST') return await login(request, env);
      if (path === '/api/session' && method === 'GET') {
        const auth = await requireAuth(request, env);
        return respond({ email: auth.email }, 200, env, request);
      }
      if (path === '/api/password' && method === 'POST') return await changePassword(request, env);

      // Everything below /api/ requires a valid session.
      if (path.startsWith('/api/')) await requireAuth(request, env);

      if (path === '/api/messages' && method === 'GET') return await listMessages(env, request);
      let match = path.match(/^\/api\/messages\/([^/]+)$/);
      if (match && method === 'DELETE') return await deleteMessage(match[1], env, request);

      if (path === '/api/projects' && method === 'GET') return await listProjects(env, request);
      match = path.match(/^\/api\/projects\/([^/]+)\/(accept|reject|unapprove)$/);
      if (match && method === 'POST') return await reviewProject(match[1], match[2], env, request);

      if (path === '/message' && method === 'POST') return await submitMessage(request, env);
      if (path === '/project' && method === 'POST') return await submitProject(request, env);

      throw new HttpError(404, 'Not found');
    } catch (error) {
      if (error instanceof HttpError) return respond({ error: error.message }, error.status, env, request);
      return respond({ error: 'Server error.' }, 500, env, request);
    }
  },
};
