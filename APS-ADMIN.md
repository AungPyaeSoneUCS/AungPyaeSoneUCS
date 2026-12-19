# APS Admin — SQLite backend setup

The admin console at **`/aps-admin/`** now uses a SQLite database (Cloudflare D1) through `worker.js`. There is no GitHub token and no GitHub-based data storage. Messages, project suggestions, and the admin account all live in SQLite.

## Architecture

| Layer | What it does |
| --- | --- |
| `aps-admin/index.html` + `admin.js` | Login (email + password), inbox, project review, password change |
| `worker.js` | API: login, sessions, messages, projects, public form submission |
| `migrations/0001_init.sql` | SQLite schema + admin account seed |
| `wrangler.toml` | D1 binding and allowed origin |
| `index.html` | Public contact form and project suggestion dialog |

Passwords are stored as **PBKDF2-HMAC-SHA256 hashes** (150,000 iterations, random salt), never in plaintext. Login returns a signed 8-hour token held in `sessionStorage`. Failed logins are rate-limited in the database.

## 1. Create the database

```bash
npm install -g wrangler
wrangler login

wrangler d1 create aps-portfolio
```

Copy the `database_id` from the output into `wrangler.toml` (replace `REPLACE_WITH_YOUR_D1_DATABASE_ID`).

Apply the schema and seed the admin account:

```bash
wrangler d1 execute aps-portfolio --file=migrations/0001_init.sql --remote
```

This creates the `admins`, `messages`, `projects`, and `login_attempts` tables, and inserts:

- email: `aungpyaesone.ucsm@gmail.com`
- password hash for the password you supplied (only the hash is in the repo)

## 2. Set secrets and deploy

```bash
wrangler secret put JWT_SECRET      # a long random string, e.g. openssl rand -hex 32
wrangler deploy
```

`ALLOWED_ORIGIN` is already set to `https://aungpyaesone.vercel.app` in `wrangler.toml`. Change it if the site moves.

Copy the deployed worker URL into **both** places:

- `index.html` → `window.APS_SUBMIT_ENDPOINT`
- `aps-admin/index.html` → `window.APS_API_BASE`

Example: `https://aps-portfolio-forms.<your-subdomain>.workers.dev` (no trailing slash).

Push the change so Vercel rebuilds the site. Until the endpoint is set, public forms fall back to a `mailto:` draft and the admin shows a configuration error.

## 3. Use the admin

Open **https://aungpyaesone.vercel.app/aps-admin/**

1. Enter the admin email and password.
2. Read/delete contact messages under **Messages**.
3. Under **Projects**, **Accept**, **Reject**, or **Move back to pending** suggestions.
4. Use **Change password** to rotate the stored password. The new hash and salt are written straight to SQLite.

## 4. API reference

All `/api/*` routes except login require `Authorization: Bearer <token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/login` | Email + password → signed token |
| GET | `/api/session` | Validate current token |
| POST | `/api/password` | Change stored password |
| GET | `/api/messages` | List messages |
| DELETE | `/api/messages/:id` | Delete a message |
| GET | `/api/projects` | Pending + approved lists |
| POST | `/api/projects/:id/accept` | Approve a suggestion |
| POST | `/api/projects/:id/reject` | Delete a suggestion |
| POST | `/api/projects/:id/unapprove` | Return to pending |
| POST | `/message` | Public contact submission |
| POST | `/project` | Public project suggestion |

## 5. Security notes

- Only a password **hash** is in the repo. The plaintext password is not committed anywhere.
- `JWT_SECRET` must be a strong secret set via `wrangler secret put`; tokens are invalid if it changes.
- `/aps-admin/` is `noindex` and disallowed in `robots.txt`, but that is advisory, not access control — the login is what protects it.
- Add Cloudflare rate limiting / Turnstile on the public endpoints before heavy public traffic. The admin endpoints already throttle failed logins at 8 attempts per 15 minutes.
- Rotate the password you originally supplied: it was previously exposed in the old client-side admin gate.
