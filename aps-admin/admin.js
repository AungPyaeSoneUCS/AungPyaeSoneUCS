/* APS Control Room — email/password login against the SQLite-backed worker.
 *
 * The password is never stored here. Sign-in returns a short-lived signed
 * token kept in sessionStorage for this tab only.
 *
 * Set window.APS_API_BASE in index.html to the deployed worker URL.
 */
(() => {
  'use strict';

  const API = (window.APS_API_BASE || '').replace(/\/$/, '');
  const TOKEN_KEY = 'aps_admin_token';
  const EMAIL_KEY = 'aps_admin_email';
  const $ = (id) => document.getElementById(id);

  const views = { login: $('login-view'), dashboard: $('dashboard-view') };
  const loginForm = $('login-form');
  const loginError = $('login-error');
  const loginSubmit = $('login-submit');
  const toast = $('toast');

  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let accountEmail = sessionStorage.getItem(EMAIL_KEY) || '';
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

  /* --------------------------------- API --------------------------------- */

  async function api(path, options = {}) {
    if (!API) {
      throw new Error('Admin API is not configured. Set APS_API_BASE in aps-admin/index.html.');
    }
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });
    let body = {};
    try { body = await response.json(); } catch { /* empty response */ }
    if (!response.ok) {
      if (response.status === 401) signOut();
      throw new Error(body.error || `Request failed (${response.status})`);
    }
    return body;
  }

  /* -------------------------------- auth --------------------------------- */

  function showDashboard() {
    views.login.hidden = true;
    views.dashboard.hidden = false;
    $('account-line').textContent = accountEmail;
    load();
  }

  function showLogin() {
    views.dashboard.hidden = true;
    views.login.hidden = false;
    loginForm.reset();
    clearError(loginError);
    $('password-dialog').close?.();
  }

  function signOut() {
    token = '';
    accountEmail = '';
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    showLogin();
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearError(loginError);
    loginSubmit.disabled = true;
    try {
      const result = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          email: $('admin-email').value.trim(),
          password: $('admin-password').value,
        }),
      });
      token = result.token;
      accountEmail = result.email;
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(EMAIL_KEY, accountEmail);
      showDashboard();
      notify('Signed in.');
    } catch (error) {
      showError(loginError, error.message || 'Could not sign in.');
    } finally {
      loginSubmit.disabled = false;
    }
  });

  $('signout-btn').addEventListener('click', signOut);
  $('refresh-btn').addEventListener('click', () => load(true));

  /* ---------------------------- change password --------------------------- */

  const passwordDialog = $('password-dialog');
  $('password-btn').addEventListener('click', () => {
    clearError($('password-error'));
    $('password-form').reset();
    passwordDialog.showModal();
  });
  const closePassword = () => passwordDialog.close();
  $('password-close').addEventListener('click', closePassword);
  $('password-cancel').addEventListener('click', closePassword);

  $('password-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $('password-error');
    clearError(error);
    const newPassword = $('new-password').value;
    if (newPassword.length < 10) {
      showError(error, 'New password must be at least 10 characters.');
      return;
    }
    try {
      await api('/api/password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: $('current-password').value,
          newPassword,
        }),
      });
      passwordDialog.close();
      $('password-form').reset();
      notify('Password updated.');
    } catch (caught) {
      showError(error, caught.message || 'Could not update password.');
    }
  });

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

  let messages = [];
  let pending = [];
  let approved = [];

  function messageItem(item) {
    return `<li class="entry">
      <div class="entry-head">
        <h3 class="entry-title">${escapeHtml(item.name || 'Anonymous')}</h3>
        <span class="entry-meta">${escapeHtml(formatDate(item.created_at))}</span>
      </div>
      <p class="entry-meta"><a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a></p>
      <p class="entry-body">${escapeHtml(item.message)}</p>
      <div class="entry-actions">
        <button class="btn btn--danger btn--sm" type="button" data-action="delete-message" data-id="${escapeHtml(item.id)}">Delete</button>
      </div>
    </li>`;
  }

  function projectItem(item, isApproved) {
    return `<li class="entry">
      <div class="entry-head">
        <h3 class="entry-title">${escapeHtml(item.title)}${isApproved ? ' <span class="badge">approved</span>' : ''}</h3>
        <span class="entry-meta">${escapeHtml(formatDate(item.created_at))}</span>
      </div>
      <p class="entry-meta">${escapeHtml(item.category || 'web')} · via ${escapeHtml(item.submitted_by || 'Anonymous')}</p>
      <p class="entry-body">${escapeHtml(item.description)}</p>
      <p class="entry-link"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.url)}</a></p>
      <div class="entry-actions">
        ${isApproved
          ? `<button class="btn btn--ghost btn--sm" type="button" data-action="unapprove" data-id="${escapeHtml(item.id)}">Move back to pending</button>`
          : `<button class="btn btn--primary btn--sm" type="button" data-action="accept" data-id="${escapeHtml(item.id)}">Accept</button>
             <button class="btn btn--danger btn--sm" type="button" data-action="reject" data-id="${escapeHtml(item.id)}">Reject</button>`}
      </div>
    </li>`;
  }

  function render() {
    $('stat-messages').textContent = String(messages.length);
    $('stat-pending').textContent = String(pending.length);
    $('stat-approved').textContent = String(approved.length);

    $('messages-empty').hidden = messages.length > 0;
    $('message-list').innerHTML = messages.map(messageItem).join('');

    $('pending-empty').hidden = pending.length > 0;
    $('pending-list').innerHTML = pending.map((item) => projectItem(item, false)).join('');

    $('approved-empty').hidden = approved.length > 0;
    $('approved-list').innerHTML = approved.map((item) => projectItem(item, true)).join('');

    $('last-updated').textContent = `SQLite · synced ${new Date().toLocaleTimeString('en-GB')}`;
  }

  async function load(announce = false) {
    try {
      const [messageData, projectData] = await Promise.all([
        api('/api/messages'),
        api('/api/projects'),
      ]);
      messages = Array.isArray(messageData.messages) ? messageData.messages : [];
      pending = Array.isArray(projectData.pending) ? projectData.pending : [];
      approved = Array.isArray(projectData.approved) ? projectData.approved : [];
      render();
      if (announce) notify('Up to date.');
    } catch (error) {
      if (token) notify(error.message || 'Could not load data.', true);
    }
  }

  /* -------------------------------- actions ------------------------------- */

  $('dashboard-view').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const { action, id } = button.dataset;
    button.disabled = true;
    try {
      if (action === 'delete-message') {
        await api(`/api/messages/${encodeURIComponent(id)}`, { method: 'DELETE' });
        messages = messages.filter((item) => item.id !== id);
        notify('Message deleted.');
      } else if (action === 'accept') {
        await api(`/api/projects/${encodeURIComponent(id)}/accept`, { method: 'POST' });
        notify('Project accepted.');
      } else if (action === 'reject') {
        await api(`/api/projects/${encodeURIComponent(id)}/reject`, { method: 'POST' });
        notify('Project rejected.');
      } else if (action === 'unapprove') {
        await api(`/api/projects/${encodeURIComponent(id)}/unapprove`, { method: 'POST' });
        notify('Moved back to pending.');
      }
      await load();
    } catch (error) {
      notify(error.message || 'Action failed.', true);
    } finally {
      button.disabled = false;
    }
  });

  /* --------------------------------- boot --------------------------------- */

  if (token) {
    (async () => {
      try {
        const session = await api('/api/session');
        accountEmail = session.email || accountEmail;
        sessionStorage.setItem(EMAIL_KEY, accountEmail);
        showDashboard();
      } catch {
        signOut();
      }
    })();
  } else {
    showLogin();
  }
})();
