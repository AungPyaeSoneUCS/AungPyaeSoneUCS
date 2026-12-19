# APS Admin — setup

A hidden admin console at **`/aps-admin/`** backed by the GitHub Contents API, plus two public forms that write into the repo through a small Cloudflare Worker.

## Files

| Path | Purpose |
| --- | --- |
| `aps-admin/index.html` | Login + dashboard UI |
| `aps-admin/admin.js` | GitHub API calls, accept/reject/delete actions |
| `aps-admin/admin.css` | Scoped admin styling |
| `worker.js` | Cloudflare Worker that accepts public form posts |
| `_data/messages.json` | Inbox for contact-form messages |
| `_data/projects.json` | `pending` and `approved` project lists |
| `index.html` | Contact form + "Suggest a project" dialog |

## 1. Deploy the form worker

```bash
npm install -g wrangler
wrangler login
wrangler deploy worker.js --name aps-portfolio-forms
```

Set the secret and variables:

```bash
wrangler secret put GITHUB_TOKEN        # fine-grained PAT, Contents: read+write on this repo
wrangler secret put ALLOWED_ORIGIN      # https://AungPyaeSoneUCS.github.io
wrangler secret put DATA_BRANCH         # main
```

`GITHUB_REPO` defaults to `AungPyaeSoneUCS/AungPyaeSoneUCS`. Override it with `wrangler secret put GITHUB_REPO` if the repo moves.

After deploying, copy the worker URL into `index.html`:

```html
<script>
  window.APS_SUBMIT_ENDPOINT = 'https://aps-portfolio-forms.<your-subdomain>.workers.dev';
</script>
```

Until that value is set, the public forms fall back to opening a `mailto:` draft.

## 2. Use the admin

Open `https://AungPyaeSoneUCS.github.io/AungPyaeSoneUCS/aps-admin/`.

1. **Account step** — email `aungpyaesone.ucsm@gmail.com` and the configured password.
2. **GitHub step** — paste a fine-grained Personal Access Token with `Contents: read and write` for this repository.

The token is kept in `sessionStorage` for the current tab only and is sent directly to `api.github.com`. Signing out clears it.

In the dashboard you can:

- read and delete contact messages;
- **Accept** a pending project (moves it to the approved list);
- **Reject** a pending project (removes it);
- **Move back to pending** an approved project.

Every change is a real commit to `_data/*.json`, so the history is auditable. The view auto-syncs on refresh and every action re-reads the latest SHA before writing.

## 3. Security notes — read this

- The account step is **cosmetic**. Its credentials live in `aps-admin/admin.js` and are visible to anyone who views source. It is a UI gate, not a security boundary.
- The **GitHub token is the actual authentication**. Never commit a token to the repo. Do not put the worker's `GITHUB_TOKEN` in client-side code.
- Treat the email/password you supplied as compromised: change it anywhere else it is reused.
- `/aps-admin/` and `/_data/` are disallowed in `robots.txt` and excluded from the service worker, but `robots.txt` is advisory — it does not hide the page from determined visitors. For real protection, put the admin behind an authenticated proxy or a private repository.
- The worker has a hidden honeypot field and basic length/URL validation, but no strong rate limiting. Add Cloudflare rate limiting / Turnstile before exposing the forms to public traffic.

## 4. Token scope (fine-grained PAT)

- **Repository access:** only `AungPyaeSoneUCS/AungPyaeSoneUCS`
- **Permissions → Repository contents:** Read and write

A classic PAT needs the `repo` scope instead.
