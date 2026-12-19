/* APS Control Room — GitHub Contents API backed admin.
 *
 * Auth model:
 *  - Step 1 (email/password) is a cosmetic UI gate. It is intentionally
 *    visible in source; it is NOT a security boundary.
 *  - Step 2 (GitHub PAT) is the real credential. It is held in sessionStorage
 *    only, sent to api.github.com, and never persisted to a file.
 *
 * Change CONFIG below if the repo, branch, or data paths move.
 */
(() => {
  'use strict';

  const CONFIG = {
    owner: 'AungPyaeSoneUCS',
    repo: 'AungPyaeSoneUCS',
    branch: 'main',
    files: {
      messages: '_data/messages.json',
      projects: '_data/projects.json',
    },
    // Cosmetic gate only — see the note above. Do not reuse this password elsewhere.
    account: {
      email: 'aungpyaesone.ucsm@gmail.com',
      password: 'Soh@#$2026',
    },
  };

  const TOKEN_KEY = 'aps_admin_token';
  const $ = (id) => document.getElementById(id);

  const views = { login: $('login-view'), dashboard: $('dashboard-view') };
  const accountForm = $('account-form');
  const tokenForm = $('token-form');
  const accountError = $('account-error');
  const tokenError = $('token-error');
  const toast = $('toast');

  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let snapshot = { messages: [], pending: [], approved: [] };
  let revision = { messages: '', projects: '' };
  let toastTimer;

  /* ------------------------------- helpers ------------------------------- */

  const showError = (element, message) => {
    element.textContent = message;
    element.hidden = false;
  };
  const clearError = (element) => {
    element.textContent = '';
    element.hidden = true;
  };

  function notify(message, isError = false) {
    toast.textContent = message;
    toast.classList.toggle('is-error', isError);
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3200);
  }

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);

  const formatDate = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  };

  /* ---------------------------- GitHub API ------------------------------- */

  async function api(path, options = {}) {
    const response = await fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    if (response.status === 401 || response.status === 403) {
      signOut();
      throw new Error('GitHub rejected this token. Sign in again.');
    }
    if (!response.ok) {
      let detail = `Request failed (${response.status})`;
      try {
        const body = await response.json();
        if (body.message) detail = body.message;
      } catch { /* keep the status text */ }
      throw new Error(detail);
    }
    return response.status === 204 ? null : response.json();
  }

  const repoPath = () => `/repos/${CONFIG.owner}/${CONFIG.repo}`;

  async function readFile(path) {
    const file = await api(`${repoPath()}/contents/${path}?ref=${encodeURIComponent(CONFIG.branch)}`);
    const binary = atob(String(file.content).replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    return { sha: file.sha, data };
  }

  async function writeFile(path, data, message, sha) {
    const bytes = new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    await api(`${repoPath()}/contents/${path}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content: btoa(binary), sha, branch: CONFIG.branch }),
    });
  }

  /* -------------------------------- auth --------------------------------- */

  function showDashboard() {
    views.login.hidden = true;
    views.dashboard.hidden = false;
    load();
  }

  function showLogin() {
    views.dashboard.hidden = true;
    views.login.hidden = false;
    tokenForm.hidden = true;
    accountForm.hidden = false;
    $('account-email').value = '';
    $('account-password').value = '';
    $('admin-token').value = '';
    clearError(accountError);
    clearError(tokenError);
  }

  function signOut() {
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    showLogin();
  }

  accountForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = $('account-email').value.trim().toLowerCase();
    const password = $('account-password').value;
    if (email !== CONFIG.account.email || password !== CONFIG.account.password) {
      showError(accountError, 'Those account details do not match.');
      return;
    }
    clearError(accountError);
    accountForm.hidden = true;
    tokenForm.hidden = false;
    $('admin-token').focus();
  });

  $('back-to-account').addEventListener('click', () => {
    tokenForm.hidden = true;
    accountForm.hidden = false;
    clearError(tokenError);
  });

  tokenForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const candidate = $('admin-token').value.trim();
    if (!candidate) {
      showError(tokenError, 'Paste a GitHub token to continue.');
      return;
    }
    const submit = $('token-submit');
    submit.disabled = true;
    clearError(tokenError);
    try {
      token = candidate;
      await api(`${repoPath()}`);
      sessionStorage.setItem(TOKEN_KEY, token);
      showDashboard();
      notify('Signed in.');
    } catch (error) {
      token = '';
      showError(tokenError, error.message || 'Could not verify that token.');
    } finally {
      submit.disabled = false;
    }
  });

  $('signout-btn').addEventListener('click', signOut);
  $('refresh-btn').addEventListener('click', () => load(true));

  /* -------------------------------- tabs --------------------------------- */

  function selectTab(name) {
    document.querySelectorAll('.tab').forEach((tab) => {
      const active = tab.dataset.tab === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    $('panel-messages').hidden = name !== 'messages';
    $('panel-projects').hidden = name !== 'projects';
  }
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.tab));
  });

  /* ------------------------------- render --------------------------------- */

  function messageItem(message) {
    return `<li class="entry" data-id="${escapeHtml(message.id)}">
      <div class="entry-head">
        <h3 class="entry-title">${escapeHtml(message.name || 'Anonymous')}</h3>
        <span class="entry-meta">${escapeHtml(formatDate(message.createdAt))}</span>
      </div>
      <p class="entry-meta"><a href="mailto:${escapeHtml(message.email)}">${escapeHtml(message.email)}</a></p>
      <p class="entry-body">${escapeHtml(message.message)}</p>
      <div class="entry-actions">
        <button class="btn btn--danger btn--sm" type="button" data-action="delete-message" data-id="${escapeHtml(message.id)}">Delete</button>
      </div>
    </li>`;
  }

  function projectItem(project, approved) {
    return `<li class="entry" data-id="${escapeHtml(project.id)}">
      <div class="entry-head">
        <h3 class="entry-title">${escapeHtml(project.title)}${approved ? ' <span class="badge">approved</span>' : ''}</h3>
        <span class="entry-meta">${escapeHtml(formatDate(project.createdAt))}</span>
      </div>
      <p class="entry-meta">${escapeHtml(project.category || 'web')} · via ${escapeHtml(project.submittedBy || 'anonymous')}</p>
      <p class="entry-body">${escapeHtml(project.description)}</p>
      <p class="entry-link"><a href="${escapeHtml(project.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(project.url)}</a></p>
      <div class="entry-actions">
        ${approved
          ? `<button class="btn btn--ghost btn--sm" type="button" data-action="unapprove" data-id="${escapeHtml(project.id)}">Move back to pending</button>`
          : `<button class="btn btn--primary btn--sm" type="button" data-action="accept" data-id="${escapeHtml(project.id)}">Accept</button>
             <button class="btn btn--danger btn--sm" type="button" data-action="reject" data-id="${escapeHtml(project.id)}">Reject</button>`}
      </div>
    </li>`;
  }

  function render() {
    const messages = snapshot.messages;
    $('stat-messages').textContent = String(messages.length);
    $('stat-pending').textContent = String(snapshot.pending.length);
    $('stat-approved').textContent = String(snapshot.approved.length);

    $('messages-empty').hidden = messages.length > 0;
    $('message-list').innerHTML = messages.map(messageItem).join('');

    $('pending-empty').hidden = snapshot.pending.length > 0;
    $('pending-list').innerHTML = snapshot.pending.map((item) => projectItem(item, false)).join('');

    $('approved-empty').hidden = snapshot.approved.length > 0;
    $('approved-list').innerHTML = snapshot.approved.map((item) => projectItem(item, true)).join('');

    $('last-updated').textContent = `Synced ${new Date().toLocaleTimeString('en-GB')} · ${CONFIG.owner}/${CONFIG.repo} @ ${CONFIG.branch}`;
  }

  /* --------------------------------- load -------------------------------- */

  async function load(announce = false) {
    try {
      const [messagesFile, projectsFile] = await Promise.all([
        readFile(CONFIG.files.messages),
        readFile(CONFIG.files.projects),
      ]);
      revision.messages = messagesFile.sha;
      revision.projects = projectsFile.sha;
      snapshot = {
        messages: Array.isArray(messagesFile.data.messages) ? messagesFile.data.messages : [],
        pending: Array.isArray(projectsFile.data.pending) ? projectsFile.data.pending : [],
        approved: Array.isArray(projectsFile.data.approved) ? projectsFile.data.approved : [],
      };
      render();
      if (announce) notify('Up to date.');
    } catch (error) {
      if (token) notify(error.message || 'Could not load data.', true);
    }
  }

  /* ------------------------------- actions -------------------------------- */

  async function saveMessages(messages, message) {
    await writeFile(CONFIG.files.messages, { messages }, message, revision.messages);
  }

  async function saveProjects(next, message) {
    await writeFile(CONFIG.files.projects, next, message, revision.projects);
    snapshot.pending = next.pending;
    snapshot.approved = next.approved;
  }

  document.getElementById('dashboard-view').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const { action, id } = button.dataset;
    button.disabled = true;

    try {
      if (action === 'delete-message') {
        const messages = snapshot.messages.filter((item) => item.id !== id);
        await saveMessages(messages, 'chore: delete contact message');
        snapshot.messages = messages;
        render();
        notify('Message deleted.');
        return;
      }

      const index = snapshot.pending.findIndex((item) => item.id === id);
      const approvedIndex = snapshot.approved.findIndex((item) => item.id === id);
      const next = {
        pending: snapshot.pending.slice(),
        approved: snapshot.approved.slice(),
      };

      if (action === 'accept' && index !== -1) {
        const [project] = next.pending.splice(index, 1);
        project.status = 'approved';
        project.reviewedAt = new Date().toISOString();
        next.approved.unshift(project);
        await saveProjects(next, `chore: accept project ${project.title}`);
        render();
        notify('Project accepted.');
      } else if (action === 'reject' && index !== -1) {
        next.pending.splice(index, 1);
        await saveProjects(next, 'chore: reject project suggestion');
        render();
        notify('Project rejected.');
      } else if (action === 'unapprove' && approvedIndex !== -1) {
        const [project] = next.approved.splice(approvedIndex, 1);
        project.status = 'pending';
        delete project.reviewedAt;
        next.pending.unshift(project);
        await saveProjects(next, `chore: unapprove project ${project.title}`);
        render();
        notify('Moved back to pending.');
      }
    } catch (error) {
      notify(error.message || 'Action failed. Try refreshing.', true);
      await load();
    } finally {
      button.disabled = false;
    }
  });

  /* --------------------------------- boot --------------------------------- */

  if (token) {
    (async () => {
      try {
        await api(`${repoPath()}`);
        showDashboard();
      } catch {
        signOut();
      }
    })();
  } else {
    showLogin();
  }
})();
