/**
 * APS Portfolio — public form gateway (Cloudflare Worker, ES module format).
 *
 * Why this exists: GitHub Pages is static, so a visitor cannot write to the
 * repository directly. This worker accepts the contact and project forms,
 * validates the payload, and commits it to _data/*.json with a server-side
 * GitHub token. The token never reaches the browser.
 *
 * Deploy:  wrangler deploy worker.js --name aps-portfolio-forms
 * Secrets: wrangler secret put GITHUB_TOKEN
 * Vars:    GITHUB_REPO, ALLOWED_ORIGIN, DATA_BRANCH (see APS-ADMIN.md)
 */

const JSON_TYPE = 'application/json; charset=utf-8';

/* ------------------------------ helpers ------------------------------ */

function cors(env, request) {
  const configured = env.ALLOWED_ORIGIN || '*';
  const origin = request.headers.get('Origin') || '';
  let allow = '*';
  if (configured !== '*') {
    const list = configured.split(',').map((item) => item.trim());
    allow = list.includes(origin) ? origin : list[0];
  }
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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

function encodeUtf8Base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function decodeUtf8Base64(value) {
  const binary = atob(String(value).replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/* --------------------------- GitHub Contents --------------------------- */

function contentsUrl(env, path) {
  const repo = env.GITHUB_REPO || 'AungPyaeSoneUCS/AungPyaeSoneUCS';
  return `https://api.github.com/repos/${repo}/contents/${path}`;
}

async function github(env, method, path, body) {
  return fetch(contentsUrl(env, path), {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'aps-portfolio-forms',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function readJson(env, path) {
  const res = await github(env, 'GET', `${path}?ref=${encodeURIComponent(env.DATA_BRANCH || 'main')}`);
  if (!res.ok) throw new Error(`GitHub read failed (${res.status})`);
  const file = await res.json();
  return { sha: file.sha, data: JSON.parse(decodeUtf8Base64(file.content)) };
}

async function writeJson(env, path, data, message) {
  const branch = env.DATA_BRANCH || 'main';
  const serialized = `${JSON.stringify(data, null, 2)}\n`;

  // Retry once if the SHA changed between read and write (concurrent submits).
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { sha } = await readJson(env, path);
    const res = await github(env, 'PUT', path, {
      message,
      content: encodeUtf8Base64(serialized),
      sha,
      branch,
    });
    if (res.ok) return;
    if (attempt === 0 && (res.status === 409 || res.status === 422)) continue;
    throw new Error(`GitHub write failed (${res.status})`);
  }
}

/* ------------------------------- payloads ------------------------------- */

function buildMessage(body) {
  return {
    id: crypto.randomUUID(),
    name: clean(body.name, 80),
    email: clean(body.email, 120),
    message: clean(body.message, 4000),
    createdAt: new Date().toISOString(),
    status: 'new',
  };
}

function buildProject(body) {
  return {
    id: crypto.randomUUID(),
    title: clean(body.title, 120),
    url: clean(body.url, 300),
    description: clean(body.description, 1200),
    category: clean(body.category, 40) || 'web',
    submittedBy: clean(body.submittedBy, 120),
    createdAt: new Date().toISOString(),
    status: 'pending',
  };
}

/* -------------------------------- handler -------------------------------- */

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(env, request) });
    }
    if (request.method !== 'POST') {
      return respond({ error: 'Method not allowed' }, 405, env, request);
    }
    if (!env.GITHUB_TOKEN) {
      return respond({ error: 'Form gateway is not configured.' }, 503, env, request);
    }

    const path = new URL(request.url).pathname.replace(/\/$/, '');
    const kind = path === '/message' ? 'message' : path === '/project' ? 'project' : null;
    if (!kind) return respond({ error: 'Unknown endpoint' }, 404, env, request);

    let body;
    try {
      body = await request.json();
    } catch {
      return respond({ error: 'Invalid JSON body' }, 400, env, request);
    }

    // Honeypot: bots fill hidden fields, humans never see them.
    if (clean(body.website, 200)) return respond({ ok: true }, 200, env, request);

    try {
      if (kind === 'message') {
        const entry = buildMessage(body);
        if (!entry.name || !isEmail(entry.email) || entry.message.length < 10) {
          return respond({ error: 'Please provide a name, a valid email, and a message of at least 10 characters.' }, 422, env, request);
        }
        const file = await readJson(env, '_data/messages.json');
        const messages = Array.isArray(file.data.messages) ? file.data.messages : [];
        messages.unshift(entry);
        await writeJson(env, '_data/messages.json', { messages: messages.slice(0, 500) }, `chore: receive message from ${entry.name}`);
        return respond({ ok: true }, 201, env, request);
      }

      const entry = buildProject(body);
      if (!entry.title || !isWebUrl(entry.url) || entry.description.length < 10) {
        return respond({ error: 'Please provide a title, a valid http(s) URL, and a description of at least 10 characters.' }, 422, env, request);
      }
      const file = await readJson(env, '_data/projects.json');
      const pending = Array.isArray(file.data.pending) ? file.data.pending : [];
      if (pending.some((item) => item.url === entry.url)) {
        return respond({ ok: true }, 200, env, request);
      }
      pending.unshift(entry);
      await writeJson(env, '_data/projects.json', { ...file.data, pending: pending.slice(0, 200) }, `chore: receive project suggestion ${entry.title}`);
      return respond({ ok: true }, 201, env, request);
    } catch (error) {
      return respond({ error: 'Could not save your submission. Please try again later.' }, 502, env, request);
    }
  },
};
