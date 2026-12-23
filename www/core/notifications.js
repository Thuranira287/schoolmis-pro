// System notifications: subscription / trial expiry reminders.
// Non-blocking: banners + optional toast. Does not alter access control
// (licence.js / server middleware remain the authority).

import { dbGet, dbPut } from './db.js';
import { getEntitlement, getStoredLicence, refreshLicenceFromServer } from './licence.js';
import { listSchools } from '../modules/settings.js';

const DISMISS_KEY = 'subscription_notice_dismissals';

function daysUntil(iso, now = Date.now()) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - now) / 86400000);
}

async function loadDismissals() {
  try {
    const row = await dbGet('settings', DISMISS_KEY);
    return row?.value && typeof row.value === 'object' ? row.value : {};
  } catch {
    return {};
  }
}

async function saveDismissals(map) {
  await dbPut('settings', { key: DISMISS_KEY, value: map });
}

/** Build reminder messages for the current user. */
export async function collectExpiryNotices(user, now = Date.now()) {
  if (!user) return [];
  const notices = [];

  // Refresh only the current school's licence.
  // Super-admin notifications cover multiple schools and do not use
  // a single school entitlement.
  if (user.role !== 'super_admin' && user.schoolId) {
    try {
      await refreshLicenceFromServer(user.schoolId);
    } catch {
      // Offline or cloud refresh unavailable; use the cached licence.
    }
  }

  if (user.role === 'super_admin') {
    let schools = [];
    try { schools = await listSchools(user); } catch { schools = []; }
    for (const school of schools) {
      if (school.active === false) continue;
      const plan = school.plan || 'trial';
      const expiresAt = plan === 'trial'
        ? (school.trialEndsAt || school.trial_ends_at)
        : (school.subscriptionExpiresAt || school.subscription_expires_at);
      const d = daysUntil(expiresAt, now);
      if (d == null) continue;
      const name = school.name || school.adminKey || school.id;
      if (d < 0) {
        notices.push({
          id: `school-${school.adminKey || school.id}-expired`,
          level: 'danger',
          title: 'Subscription expired',
          message: `${name}: ${plan} plan expired ${Math.abs(d)} day(s) ago.`,
          schoolId: school.adminKey || school.id,
          days: d
        });
      } else if (d <= 7) {
        notices.push({
          id: `school-${school.adminKey || school.id}-soon`,
          level: d <= 3 ? 'danger' : 'warning',
          title: d === 0 ? 'Expires today' : `Expires in ${d} day(s)`,
          message: `${name}: ${plan} plan ends ${new Date(expiresAt).toLocaleDateString()}.`,
          schoolId: school.adminKey || school.id,
          days: d
        });
      }
    }
    return notices;
  }

  // School roles — own entitlement
  const ent = await getEntitlement(user.schoolId, now);
  const licence = ent.licence || (await getStoredLicence());
  const plan = ent.plan || licence?.plan || 'trial';
  const expiresAt = ent.expiresAt || licence?.expiresAt;
  const d = daysUntil(expiresAt, now);

  if (!ent.allowed && (ent.reason === 'expired' || ent.reason === 'trial_expired' || ent.reason === 'subscription_expired')) {
    notices.push({
      id: `self-expired-${plan}`,
      level: 'danger',
      title: 'Subscription expired',
      message: `Your school’s ${plan} access has ended. Open Settings to renew via M-Pesa, or contact the platform administrator.`,
      days: d
    });
    return notices;
  }

  if (d != null && d >= 0 && d <= 7) {
    notices.push({
      id: `self-soon-${plan}-${expiresAt}`,
      level: d <= 3 ? 'danger' : 'warning',
      title: d === 0 ? 'Subscription ends today' : `Subscription ends in ${d} day(s)`,
      message: `Your ${plan} plan expires on ${new Date(expiresAt).toLocaleDateString()}. Renew in Settings to avoid interruption.`,
      days: d
    });
  }

  return notices;
}

/**
 * Render a dismissible banner strip into the shell (status area).
 * Returns number of visible notices.
 */
export async function renderExpiryNotifications(user, hostEl) {
  if (!hostEl || !user) return 0;
  const existing = hostEl.querySelector('.system-notice-stack');
  if (existing) existing.remove();

  const notices = await collectExpiryNotices(user);
  if (!notices.length) return 0;

  const dismissals = await loadDismissals();
  const visible = notices.filter(n => {
    const until = dismissals[n.id];
    return !until || Date.now() > Number(until);
  });
  if (!visible.length) return 0;

  // Optional native toast (Electron / Android). Banners still render if this fails.
  try {
    const { showNativeNotification } = await import('./native-bridge.js');
    for (const n of visible.slice(0, 3)) {
      const key = `native_notified_${n.id}`;
      if (!sessionStorage.getItem(key)) {
        await showNativeNotification(n.title, n.message, {
          level: n.level,
          route: '#settings'
        });
        sessionStorage.setItem(key, '1');
      }
    }
  } catch { /* keep in-app banners only */ }


  const stack = document.createElement('div');
  stack.className = 'system-notice-stack';

  for (const n of visible) {
    const bar = document.createElement('div');
    bar.className = `system-notice system-notice-${n.level || 'info'}`;
    bar.setAttribute('role', 'status');
    const text = document.createElement('div');
    text.className = 'system-notice-body';
    text.innerHTML = `<strong>${escapeHtml(n.title)}</strong><span>${escapeHtml(n.message)}</span>`;
    const actions = document.createElement('div');
    actions.className = 'system-notice-actions';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'btn-secondary';
    go.textContent = 'Open Settings';
    go.onclick = () => { location.hash = 'settings'; };
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'btn-secondary';
    dismiss.textContent = 'Dismiss';
    dismiss.onclick = async () => {
      // Dismiss until next day (or until expiry moment if sooner)
      const dismissMs = Math.min(24 * 3600 * 1000, Math.max(3600 * 1000, (n.days != null && n.days >= 0 ? n.days * 86400000 : 86400000)));
      dismissals[n.id] = Date.now() + dismissMs;
      await saveDismissals(dismissals);
      bar.remove();
      if (!stack.children.length) stack.remove();
    };
    actions.append(go, dismiss);
    bar.append(text, actions);
    stack.appendChild(bar);
  }

  hostEl.prepend(stack);
  return visible.length;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
