import { applyTheme } from '../core/theme.js';
import { renderAvatarEl } from '../core/profile.js';
import { login, getCurrentUser, isAuthenticated } from '../core/auth.js';
import { formatClassTeacherScope, getAssignedStreams } from '../core/class-teacher.js';
import { claimStudentIdentity, getActiveClaim, completeStudentRegistration } from '../core/student-claim.js';
import { dualLogin, dualRegisterSchool } from '../core/cloud-auth.js';
import { ensureApiUrl, resolveApiUrl } from '../sync/postgres-client.js';
import { isSupportedSyncProvider } from '../sync/provider-policy.js';
import { getEntitlement, refreshLicenceFromServer, saveLicence } from '../core/licence.js';
import { renderExpiryNotifications } from '../core/notifications.js';
import { renderSidebar } from './sidebar.js';
import { showToast } from './components.js';
import { iconHTML } from './icons.js';
import { dbQueryByIndex } from '../core/db.js';
import { getSchoolConfig } from '../modules/settings.js';
import { canAccessPage } from '../core/permissions-matrix.js';
//SideBar Pages
import { renderDashboard } from '../modules/dashboard.js';
import { renderSbaPage } from './sba-page.js';
import { renderStudentsPage } from './pages/students.js';
import { renderTeachersPage } from './pages/teachers.js';
import { renderMarksPage } from './pages/marks.js';
import { renderAttendancePage } from './pages/attendance.js';
import { renderPaymentsPage } from './pages/payments.js';
import { renderReportsPage } from './pages/reports.js';
import { renderStudentPortalPage } from './pages/student-portal.js';
import { renderAnalyticsPage } from './pages/analytics.js';
import { renderSettingsPage } from './pages/settings.js';
import { renderSchoolsPage } from './pages/schools.js';
import { renderUsersPage } from './pages/users.js';
import { renderMyAccountPage } from './pages/my-account.js';
import { renderNotesPage } from './pages/notes.js';
import { renderStaffNoticesPage } from './pages/staff-notices.js';
import { renderArchivePage } from './pages/archive.js';
import { renderRevisionPage } from './pages/revision.js';
import { renderCommunicationPage } from './pages/communication.js';
import { renderAuditPage } from './pages/audit.js';

const root = document.getElementById('app-root');

// LOGIN SCREEN 
function wirePasswordToggle(form) {
  form.querySelectorAll('.password-field').forEach(field => {
    const input = field.querySelector('input[type="password"], input[type="text"]');
    const toggle = field.querySelector('.password-toggle');
    if (!input || !toggle) return;
    toggle.onclick = () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      toggle.innerHTML = show
        ? '<svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9"/><path d="M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7c1 0 1.9-.2 2.8-.5"/></svg>'
        : '<svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    };
  });
}

function renderLogin() {
  root.innerHTML = '';
  const wrapper = document.createElement('div');
  wrapper.className = 'login-wrapper';

  const form = document.createElement('form');
  form.className = 'login-form';
  form.innerHTML = `
    <div class="login-brand">
      <img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48">
      <span>SchoolMIS <strong>Pro</strong></span>
    </div>
    <p class="login-eyebrow">SCHOOL MANAGEMENT PLATFORM</p>
    <h1>Welcome back</h1>
    <p class="login-subtitle">Sign in to manage your school with confidence.</p>
    <label>Email address<input name="email" type="email" placeholder="name@school.ac.ke" autocomplete="username" required></label>
    <label>Password
      <span class="password-field">
        <input name="password" type="password" placeholder="Enter your password" autocomplete="current-password" required>
        <button type="button" class="password-toggle" aria-label="Show password" aria-pressed="false" title="Show password">
          <svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </span>
    </label>
    <label>School access key<input name="schoolId" type="text" placeholder="Enter school key, if required"></label>
    <button type="submit">Sign in securely <span aria-hidden="true">→</span></button>
    <div class="login-actions-row">
      <button type="button" class="btn-secondary login-register-button" id="open-student-portal">Student portal</button>
      <button type="button" class="btn-secondary login-register-button" id="open-register-school">Register School</button>
    </div>
    <p class="login-footnote">Secure access · SchoolMIS Pro</p>
  `;
  const toggle = form.querySelector('.password-toggle');
  const passwordInput = form.querySelector('input[name="password"]');
  toggle.onclick = () => {
    const show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    toggle.innerHTML = show
      ? '<svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9"/><path d="M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7c1 0 1.9-.2 2.8-.5"/></svg>'
      : '<svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    toggle.setAttribute('title', show ? 'Hide password' : 'Show password');
    toggle.setAttribute('aria-pressed', String(show));
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton?.disabled) return;
    const originalLabel = submitButton?.textContent || 'Sign in securely →';
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Signing in securely…';
    }
    const fd = new FormData(form);
    try {
      await dualLogin(fd.get('email'), fd.get('password'), fd.get('schoolId'));
      boot();
    } catch (err) {
      showToast(err.message, 'danger');
    } finally {
      if (submitButton?.isConnected) {
        submitButton.disabled = false;
        submitButton.textContent = originalLabel;
      }
    }
  };
  wrapper.appendChild(form);

  const footer = document.createElement('footer');
  footer.className = 'login-footer';
  const year = new Date().getFullYear();
  footer.innerHTML = `
    <p>&copy; ${year} <a href="https://almarktechsolutions.co.ke" target="_blank" rel="noopener">Almark Tech Solutions</a>. All rights reserved.</p>
    <nav>
      <a href="/schools/">Product overview</a>
      <a href="legal/about.html">About</a>
      <a href="legal/privacy-policy.html">Privacy Policy</a>
      <a href="legal/terms-of-service.html">Terms of Service</a>
      <a href="legal/contact.html">Contact</a>
    </nav>
  `;
  wrapper.appendChild(footer);

  root.appendChild(wrapper);
  wrapper.querySelector('#open-register-school')?.addEventListener('click', () => renderRegisterSchool());
  wrapper.querySelector('#open-student-portal')?.addEventListener('click', () => { location.hash = 'student-portal'; renderStudentPortalHome(); });
}

async function renderRegisterSchool() {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'login-wrapper';
  const form = document.createElement('form');
  form.className = 'login-form';
  form.innerHTML = `
    <div class="login-brand"><img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48"><span>SchoolMIS <strong>Pro</strong></span></div>
    <h1>Register your school</h1>
    <p class="login-subtitle">Starts a 14-day trial. The cloud API is loaded automatically from the server configuration.</p>
    <label>School name<input name="schoolName" required></label>
    <label>School access key<input name="adminKey" required placeholder="e.g. GREENHILL01"></label>
    <label>Address<input name="address"></label>
    <label>Admin full name<input name="adminName" required></label>
    <label>Admin email<input name="email" type="email" required></label>
    <label>Password
      <span class="password-field">
        <input name="password" type="password" placeholder="Create a password" autocomplete="new-password" required minlength="8">
        <button type="button" class="password-toggle" aria-label="Show password" aria-pressed="false" title="Show password">
          <svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </span>
    </label>
    <button type="submit">Create school & start trial</button>
    <button type="button" class="btn-secondary" id="back-login">Back to sign in</button>
  `;
  const registerPassword = form.querySelector('input[name="password"]');
  const registerToggle = form.querySelector('.password-toggle');
  registerToggle?.addEventListener('click', () => {
    const show = registerPassword.type === 'password';
    registerPassword.type = show ? 'text' : 'password';
    registerToggle.innerHTML = show
      ? '<svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9"/><path d="M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7c1 0 1.9-.2 2.8-.5"/></svg>'
      : '<svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    registerToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    registerToggle.setAttribute('title', show ? 'Hide password' : 'Show password');
    registerToggle.setAttribute('aria-pressed', String(show));
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await ensureApiUrl();
      const result = await dualRegisterSchool({
        schoolName: fd.get('schoolName'),
        adminKey: fd.get('adminKey'),
        address: fd.get('address'),
        adminName: fd.get('adminName'),
        email: fd.get('email'),
        password: fd.get('password')
      });
      showToast(
        result.mode === 'cloud'
          ? 'School registered with a 14-day trial. Sign in with your admin email.'
          : 'School registered on this device with a 14-day local trial. Sign in with your admin email.',
        'success'
      );
      renderLogin();
    } catch (err) {
      showToast(err.message, 'danger');
    }
  };
  wrap.appendChild(form);
  root.appendChild(wrap);
  form.querySelector('#back-login').onclick = () => renderLogin();
}

// STUDENT PORTAL
function renderStudentPortalHome() {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'login-wrapper';
  const box = document.createElement('div');
  box.className = 'login-form';
  box.innerHTML = `
    <div class="login-brand"><img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48"><span>SchoolMIS <strong>Pro</strong></span></div>
    <h1>Student portal</h1>
    <p class="login-subtitle">No school access key needed. Verify your details, then set an email and password for next time.</p>
    <button type="button" class="btn-primary" id="stu-claim">I am a new student — verify me</button>
    <button type="button" class="btn-secondary" id="stu-login" style="margin-top:8px">I already have an account — sign in</button>
    <button type="button" class="btn-secondary" id="stu-back" style="margin-top:8px">Back to staff login</button>
  `;
  wrap.appendChild(box);
  root.appendChild(wrap);
  box.querySelector('#stu-claim').onclick = () => renderStudentClaim();
  box.querySelector('#stu-login').onclick = () => renderStudentLogin();
  box.querySelector('#stu-back').onclick = () => { location.hash = ''; renderLogin(); };
}

function renderStudentClaim() {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'login-wrapper';
  const form = document.createElement('form');
  form.className = 'login-form';
  form.innerHTML = `
    <div class="login-brand"><img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48"><span>Student <strong>verify</strong></span></div>
    <h1>Verify learner</h1>
    <p class="login-subtitle">Enter your learner details and the single-use activation code provided by your school.</p>
    <label>Full name<input name="fullName" required placeholder="e.g. Susan Mwende" autocomplete="name"></label>
    <label>Admission or assessment (KNEC) no.<input name="studentCode" required placeholder="Admission no. or KNEC no."></label>
    <label>School name<input name="schoolName" required placeholder="As registered (e.g. DEB Kiguma Senior School)"></label>
    <label>School activation code<input name="activationCode" required autocomplete="one-time-code" autocapitalize="characters" placeholder="Enter your one-time code"></label>
    <button type="submit">Continue</button>
    <button type="button" class="btn-secondary" id="stu-back2">Back</button>
  `;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      const claim = await claimStudentIdentity({
        fullName: fd.get('fullName'),
        studentCode: fd.get('studentCode'),
        schoolName: fd.get('schoolName'),
        activationCode: fd.get('activationCode')
      });
      showToast('Details entered. Complete account setup to redeem your school activation code.', 'info');
      renderStudentSetupAccount(claim);
    } catch (err) { showToast(err.message, 'danger'); }
  };
  wrap.appendChild(form);
  root.appendChild(wrap);
  form.querySelector('#stu-back2').onclick = () => renderStudentPortalHome();
}

function renderStudentSetupAccount(claim) {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'login-wrapper';
  const form = document.createElement('form');
  form.className = 'login-form';
  form.innerHTML = `
    <div class="login-brand"><img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48"><span>Create <strong>account</strong></span></div>
    <h1>Set email & password</h1>
    <p class="login-subtitle">${claim.fullName} · ${claim.schoolName}${claim.admNo ? ' · Adm ' + claim.admNo : ''}</p>
    <label>Email<input name="email" type="email" required autocomplete="username"></label>
    <label>Password<span class="password-field">
        <input name="password" type="password" required minlength="8" autocomplete="new-password">
        <button type="button" class="password-toggle" aria-label="Show password" aria-pressed="false" title="Show password">
          <svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </span></label>
    <label>Confirm password<span class="password-field">
        <input name="confirm" type="password" required minlength="8" autocomplete="new-password">
        <button type="button" class="password-toggle" aria-label="Show password" aria-pressed="false" title="Show password">
          <svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </span></label>
    <button type="submit">Create student account</button>
  `;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    if (fd.get('password') !== fd.get('confirm')) return showToast('Passwords do not match', 'danger');
    try {
      await completeStudentRegistration({ email: fd.get('email'), password: fd.get('password') });
      await dualLogin(fd.get('email'), fd.get('password'), '');
      showToast('Account created. Welcome!', 'success');
      location.hash = 'my_progress';
      boot();
    } catch (err) { showToast(err.message, 'danger'); }
  };
  wrap.appendChild(form);
  root.appendChild(wrap);
  wirePasswordToggle(form);
}

function renderStudentLogin() {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'login-wrapper';
  const form = document.createElement('form');
  form.className = 'login-form';
  form.innerHTML = `
    <div class="login-brand"><img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48"><span>Student <strong>sign in</strong></span></div>
    <h1>Student login</h1>
    <p class="login-subtitle">Use the email and password you created. No school access key.</p>
    <label>Email<input name="email" type="email" required autocomplete="username"></label>
    <label>Password<span class="password-field">
        <input name="password" type="password" required minlength="8" autocomplete="current-password">
        <button type="button" class="password-toggle" aria-label="Show password" aria-pressed="false" title="Show password">
          <svg class="password-eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </span></label>
    <button type="submit">Sign in</button>
    <button type="button" class="btn-secondary" id="stu-back3">Back</button>
  `;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      if (typeof dualLogin === 'function') {
        await dualLogin(fd.get('email'), fd.get('password'), '');
      } else {
        const { login } = await import('../core/auth.js');
        await login(fd.get('email'), fd.get('password'), '');
      }
      location.hash = 'my_progress';
      boot();
    } catch (err) { showToast(err.message, 'danger'); }
  };
  wrap.appendChild(form);
  root.appendChild(wrap);
  wirePasswordToggle(form);
  form.querySelector('#stu-back3').onclick = () => renderStudentPortalHome();
}

// APP SHELL + ROUTER
const PAGES = {
  dashboard: (user) => user.role === 'student' ? renderStudentPortalPage(user) : renderDashboard(user),
  students: (user) => renderStudentsPage(user),
  teachers: (user) => renderTeachersPage(user),
  marks: (user) => renderMarksPage(user),
  attendance: (user) => renderAttendancePage(user),
  payments: (user) => renderPaymentsPage(user),
  reports: (user) => renderReportsPage(user),
  analytics: (user) => renderAnalyticsPage(user),
  sba: (user) => renderSbaPage(user),
  settings: (user) => renderSettingsPage(user),
  schools: (user) => renderSchoolsPage(user),
  users: (user) => renderUsersPage(user),
  my_progress: (user) => renderStudentPortalPage(user),
  my_account: (user) => renderMyAccountPage(user),
  notes: (user) => renderNotesPage(user),
  revision: (user) => renderRevisionPage(user),
  notice_board: (user) => renderStaffNoticesPage(user),
  archive: (user) => renderArchivePage(user),
  communication: (user) => renderCommunicationPage(user),
  audit_logs: (user) => renderAuditPage(user)
};

async function navigate(page, user, contentEl, sidebarEl) {
  if (!canAccessPage(user, page)) {
    contentEl.replaceChildren();
    const denied = document.createElement('section');
    denied.className = 'settings-card';
    denied.innerHTML = '<h2>Access restricted</h2><p class="hint">Your account role does not have access to this page.</p>';
    contentEl.appendChild(denied);
    showToast('You do not have permission to open that page.', 'warning');
    return;
  }
  sidebarEl?.querySelectorAll('a[data-page]').forEach(a => a.classList.toggle('active', a.dataset.page === page));
  contentEl.innerHTML = '<p class="loading">Loading…</p>';
  try {
    const view = await (PAGES[page] || PAGES.dashboard)(user);
    contentEl.innerHTML = '';
    contentEl.appendChild(view);
  } catch (err) {
    contentEl.innerHTML = '';
    showToast(err.message, 'danger');
  }
}

// TOP STATUS BAR 
function renderStatusBar(user) {
  const bar = document.createElement('div');
  bar.className = 'status-bar';

  const identity = document.createElement('div');
  identity.className = 'status-identity';
  const identityName = document.createElement('strong');
  identityName.className = 'status-identity-name';
  identityName.textContent = user.name || user.email || 'Signed-in user';
  
  const identityMeta = document.createElement('span');
  identityMeta.className = 'status-identity-role';
  const roleLabel = String(user.role || 'user').replace(/_/g, ' ');
  identityMeta.textContent = `${roleLabel} · ${user.role === 'super_admin' ? 'System-wide access' : (user.schoolId || 'School not assigned')}`;
  
  const identityClassTeacher = document.createElement('span');
  identityClassTeacher.className = 'status-identity-class-teacher';
  identityClassTeacher.hidden = true;
  
  const identityAvatar = renderAvatarEl(user, 40);
  identityAvatar.classList.add('status-avatar');
  
  const identityText = document.createElement('div');
  identityText.className = 'status-identity-text';
  identityText.append(identityName, identityMeta, identityClassTeacher);
  identity.append(identityAvatar, identityText);
  window.addEventListener('smp-avatar-updated', () => {
    const fresh = renderAvatarEl(getCurrentUser() || user, 40);
    fresh.classList.add('status-avatar');
    identityAvatar.replaceWith(fresh);
  });
  
  if (user.role !== 'super_admin' && user.schoolId) {
    dbQueryByIndex('schools', 'adminKey', user.schoolId).then(rows => {
      if (rows[0]?.name) identityMeta.textContent = `${roleLabel} · ${rows[0].name}`;
    }).catch(() => {});
  }
  
  if (['teacher', 'principal', 'deputy_principal'].includes(user.role)) {
    getAssignedStreams(user).then(assigned => {
      const scope = formatClassTeacherScope(assigned);
      if (scope) {
        identityClassTeacher.hidden = false;
        identityClassTeacher.textContent = `Class teacher · ${scope}`;
      }
    }).catch(() => {});
  }
  
  const connection = document.createElement('span');
  connection.className = 'status-connection';
  const syncBtn = document.createElement('button');
  syncBtn.className = 'status-sync-btn';
  syncBtn.innerHTML = `${iconHTML('sync', 15)}<span>Sync Now</span>`;

  let syncInProgress = false;

  async function refreshConnectionState() {
    const browserOnline = navigator.onLine;
    let apiOk = false;
    try {
      const { isApiReachable, resolveApiUrl, getToken } = await import('../sync/postgres-client.js');
      const url = resolveApiUrl();
      apiOk = browserOnline && url ? await isApiReachable(url) : false;
      let label = browserOnline ? 'Online' : 'Offline';
      if (user.role === 'super_admin') {
        if (!browserOnline) label = 'Offline';
        else if (apiOk && getToken()) label = 'Online · API connected';
        else if (apiOk) label = 'Online · API reachable';
        else label = 'Online · local mode';
      }
      connection.innerHTML = `${iconHTML(apiOk || browserOnline ? 'online' : 'offline', 15)}<span>${label}</span>`;
      connection.classList.toggle('online', browserOnline);
      connection.classList.toggle('offline', !browserOnline);
      connection.title = url ? `API: ${url}` : 'No API URL configured';
    } catch {
      connection.innerHTML = `${iconHTML(browserOnline ? 'online' : 'offline', 15)}<span>${browserOnline ? 'Online' : 'Offline'}</span>`;
    }
    syncBtn.disabled = !browserOnline;
  }
  
  refreshConnectionState();
  window.addEventListener('online', async () => {
    await refreshConnectionState();
    // IndexedDB remains the durable local source of truth while offline.
    // When connectivity returns, retry the PostgreSQL push/pull cycle without
    // requiring the user to reopen Settings or press Sync manually.
    if (syncInProgress) return;
    const config = await getSchoolConfig(user).catch(() => ({}));
    if (config.cloudProvider === 'postgres' && !syncInProgress) {
      syncBtn.click();
    }
  });
  window.addEventListener('offline', () => refreshConnectionState());

  syncBtn.onclick = async () => {
    if (syncInProgress) return;
    syncInProgress = true;
    syncBtn.disabled = true;
    const originalHTML = syncBtn.innerHTML;
    syncBtn.innerHTML = `${iconHTML('sync', 15)}<span>Syncing…</span>`;
    try {
      const config = await getSchoolConfig(user).catch(() => ({}));
      const provider = config.cloudProvider || 'none';
      if (provider === 'none') {
        showToast('Cloud sync is not enabled — set a provider in Settings.', 'info');
        return;
      }
      if (provider === 'firebase') {
        showToast('Firebase sync is disabled until secure Firebase Authentication and school-level Firestore rules are configured. Use PostgreSQL Backend.', 'warning');
        return;
      }
      if (provider !== 'postgres') {
        showToast('Choose a supported cloud sync provider in Settings.', 'warning');
        return;
      }
      const { fullSync } = await import('../sync/postgres-sync.js');
      const result = await fullSync();
      if (result.status === 'synced') showToast(`Synced ${result.pushed} record(s) to the cloud`, 'success');
      else if (result.status === 'offline') showToast('No connection — sync will resume automatically once online', 'info');
      else if (result.status === 'not_configured') showToast('Connect to the PostgreSQL backend in Settings first.', 'danger');
    } catch (err) {
      showToast(err.message || 'Cloud sync is not configured for this school yet.', 'danger');
    } finally {
      syncInProgress = false;
      syncBtn.disabled = !navigator.onLine;
      syncBtn.innerHTML = originalHTML;
    }
  };

  bar.append(identity, connection, syncBtn);
  return bar;
}

function renderShell(user) {
  root.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = 'app-shell';

  const pageContainer = document.createElement('div');
  let sidebar;
  sidebar = renderSidebar(user, (page) => {
    location.hash = page;
    navigate(page, user, pageContainer, sidebar);
  });

  const content = document.createElement('main');
  content.className = 'app-content';

  const topBar = document.createElement('div');
  topBar.className = 'content-topbar';
  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'menu-toggle';
  menuBtn.setAttribute('aria-label', 'Open menu');
  menuBtn.innerHTML = '<span class="menu-toggle-bars" aria-hidden="true"></span><span>Menu</span>';
  menuBtn.onclick = () => document.body.classList.toggle('sidebar-open');
  topBar.appendChild(menuBtn);
  content.appendChild(topBar);

  content.appendChild(renderStatusBar(user));

  const noticeHost = document.createElement('div');
  noticeHost.className = 'system-notice-host';
  content.appendChild(noticeHost);
  renderExpiryNotifications(user, noticeHost).catch(() => {});

  content.appendChild(pageContainer);

  const backdrop = document.createElement('div');
  backdrop.className = 'sidebar-backdrop';
  backdrop.onclick = () => document.body.classList.remove('sidebar-open');

  shell.append(sidebar, content, backdrop);
  root.appendChild(shell);

  const initialPage = location.hash.replace('#', '') || 'dashboard';
  navigate(initialPage, user, pageContainer, sidebar);
  window.addEventListener('hashchange', () => {
    const nextPage = location.hash.replace('#', '') || 'dashboard';
    navigate(nextPage, user, pageContainer, sidebar);
  });
}

// BOOT 
async function boot() {
  // Apply the saved theme (Dark/Light) on every boot
  applyTheme();
  
  const hash = (location.hash || '').replace(/^#/, '');
  if (!isAuthenticated() && (hash === 'student-portal' || hash === 'student-claim' || hash === 'student-login')) {
    if (hash === 'student-login') return renderStudentLogin();
    if (hash === 'student-claim') return renderStudentClaim();
    return renderStudentPortalHome();
  }

  try { await ensureApiUrl(); } catch { /* ignore */ }
  if (!isAuthenticated()) {
    renderLogin();
    return;
  }
  const user = getCurrentUser();

  // Super Admin is not tied to an individual school's licence.
  if (user?.role === 'super_admin') {
    renderShell(user);
    return;
  }

  // Every school account must be explicitly bound to a school.
  if (!user?.schoolId) {
    renderBillingLock(user, {
      allowed: false,
      reason: 'school_id_missing'
    });
    return;
  }

  // Network failures are handled by refreshLicenceFromServer
  try {
    await refreshLicenceFromServer(user.schoolId);
  } catch {
    renderBillingLock(user, {
      allowed: false,
      reason: 'invalid_licence'
    });
    return;
  }

  const entitlement = await getEntitlement(user.schoolId);
  if (!entitlement.allowed) {
    renderBillingLock(user, entitlement);
    return;
  }

  renderShell(user);
}

function renderBillingLock(user, entitlement) {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'login-wrapper';
  wrap.innerHTML = `
    <div class="login-form">
      <div class="login-brand"><img class="login-logo" src="assets/logo.png" alt="School MIS Pro logo" width="48" height="48"><span>SchoolMIS <strong>Pro</strong></span></div>
      <h1>Subscription required</h1>
      <p class="login-subtitle">Your school trial or paid plan has expired (or no valid licence was found). Disconnecting from the internet cannot extend access.</p>
      <p class="hint">Reason: ${entitlement.reason || 'expired'}${entitlement.expiresAt ? ` · Ended ${new Date(entitlement.expiresAt).toLocaleDateString()}` : ''}</p>
      <p class="hint">Signed in as ${user?.email || 'user'} (${user?.role || ''})</p>
      <button type="button" id="open-billing">Open billing / renew</button>
      <button type="button" id="retry-licence" class="btn-secondary">Refresh licence</button>
    </div>
  `;
  root.appendChild(wrap);
  wrap.querySelector('#open-billing').onclick = () => {
    location.hash = 'settings';
    renderShell(user);
  };
  wrap.querySelector('#retry-licence').onclick = async () => {
    const currentUser = getCurrentUser();

    if (!currentUser?.schoolId) {
      boot();
      return;
    }

    try {
      await refreshLicenceFromServer(currentUser.schoolId);
    } catch {
      renderBillingLock(currentUser, {
        allowed: false,
        reason: 'invalid_licence'
      });
      return;
    }

    await boot();
  };
}

window.addEventListener('message', async (e) => {
  if (e.data?.type !== 'RUN_BACKGROUND_SYNC') return;

  const currentUser = getCurrentUser();
  if (!currentUser || !navigator.onLine) return;

  try {
    // Read the selected provider and allow authorized users'
    // pending school settings to synchronize first.
    const config = await getSchoolConfig(currentUser);
    const provider = config.cloudProvider || 'none';

    // Background sync must obey the same provider allow-list as the
    // manual control. In particular, old Firebase registrations must not
    // reactivate the retired Firebase engine after a settings upgrade.
    if (!isSupportedSyncProvider(provider)) return;

    const syncModule = await import('../sync/postgres-sync.js');
    const result = await syncModule.fullSync();

    if (result.status === 'synced') {
      console.info(
        `[Background Sync] ${provider}: ${result.pushed} record(s) synchronized.`
      );
    }
  } catch (error) {
    console.warn('[Background Sync] Synchronization failed:', error);
  }
});

boot();

