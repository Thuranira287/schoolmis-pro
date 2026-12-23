// School staff notice board — shared per school (not personal Notes, not system alerts).
import { dbPut, dbGet, dbDelete, dbGetAllForSchool, dbGetAll } from '../core/db.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';

const READ_KEY = user => `smp_notice_reads_${user.schoolId || 'platform'}_${user.id}`;

function loadReadMap(user) {
  try { return JSON.parse(localStorage.getItem(READ_KEY(user)) || '{}'); }
  catch { return {}; }
}

function saveReadMap(user, map) {
  localStorage.setItem(READ_KEY(user), JSON.stringify(map));
}

export function canPostNotices(user) {
  return ['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user?.role);
}

export function canManageNotices(user) {
  return canPostNotices(user);
}

export async function listStaffNotices(user) {
  if (!user) return [];
  let rows;
  if (user.role === 'super_admin' && !user.schoolId) {
    rows = await dbGetAll('staff_notices');
  } else {
    rows = await dbGetAllForSchool('staff_notices', user.schoolId);
  }
  return (rows || []).slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function createStaffNotice(user, { title, body, priority = 'normal' }) {
  if (!canPostNotices(user)) throw new Error('Only admin, principal or deputy can post staff notices.');
  const titleClean = sanitize(String(title || '').trim());
  const bodyClean = sanitize(String(body || '').trim());
  if (!titleClean) throw new Error('Title is required.');
  if (!bodyClean) throw new Error('Notice body is required.');
  const pri = ['normal', 'important', 'urgent'].includes(priority) ? priority : 'normal';
  const record = scopeToSchool({
    title: titleClean,
    body: bodyClean,
    priority: pri,
    authorId: user.id,
    authorName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || user.role,
    authorRole: user.role,
    createdAt: new Date().toISOString()
  }, user);
  const saved = await dbPut('staff_notices', record);
  await writeAuditLog(user.id, 'staff_notice_created', { id: saved.id, title: titleClean });
  try {
    const { showNativeNotification } = await import('../core/native-bridge.js');
    await showNativeNotification('Staff notice', titleClean, { route: '#notice_board' });
  } catch { /* optional */ }
  return saved;
}

export async function deleteStaffNotice(user, id) {
  if (!canManageNotices(user)) throw new Error('You cannot delete staff notices.');
  const existing = await dbGet('staff_notices', id);
  if (!existing) throw new Error('Notice not found.');
  if (user.role !== 'super_admin') assertSameSchool(existing, user);
  await dbDelete('staff_notices', id);
  await writeAuditLog(user.id, 'staff_notice_deleted', { id });
}

export function markNoticeRead(user, noticeId) {
  const map = loadReadMap(user);
  map[noticeId] = Date.now();
  saveReadMap(user, map);
}

export function markAllNoticesRead(user, notices) {
  const map = loadReadMap(user);
  const now = Date.now();
  (notices || []).forEach(n => { map[n.id] = now; });
  saveReadMap(user, map);
}

export function isNoticeRead(user, noticeId) {
  return !!loadReadMap(user)[noticeId];
}

export async function countUnreadStaffNotices(user) {
  if (!user || user.role === 'student') return 0;
  const notices = await listStaffNotices(user).catch(() => []);
  const map = loadReadMap(user);
  return notices.filter(n => !map[n.id]).length;
}
