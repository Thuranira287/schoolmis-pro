import { menuFor } from '../core/rbac.js';
import { logout } from '../core/auth.js';
import { iconHTML } from './icons.js';
import { dbQueryByIndex } from '../core/db.js';

const NAV_ITEMS = {
  dashboard: { label: 'Dashboard', icon: 'dashboard' },
  schools: { label: 'Schools', icon: 'school' },
  users: { label: 'User Accounts', icon: 'users' },
  students: { label: 'Students', icon: 'student' },
  teachers: { label: 'Teachers', icon: 'teacher' },
  marks: { label: 'Marks', icon: 'marks' },
  attendance: { label: 'Attendance', icon: 'attendance' },
  payments: { label: 'Payments', icon: 'payments' },
  reports: { label: 'Reports', icon: 'reports' },
  my_progress: { label: 'My Progress', icon: 'reports' },
  sba: { label: 'SBA Results', icon: 'marks' },
  analytics: { label: 'Analytics', icon: 'analytics' },
  notes: { label: 'Notes', icon: 'audit' },
  notice_board: { label: 'Notice Board', icon: 'audit' },
  revision: { label: 'Revision', icon: 'reports' },
  archive: { label: 'Archive', icon: 'audit' },
  communication: { label: 'Communication', icon: 'payments' },
  settings: { label: 'Settings', icon: 'settings' },
  audit_logs: { label: 'Audit Log', icon: 'audit' }
};

export function renderSidebar(user, onNavigate) {
  const nav = document.createElement('nav');
  nav.className = 'sidebar';
  nav.id = 'app-sidebar';
  nav.setAttribute('aria-label', 'Main menu');

  const brand = document.createElement('div');
  brand.className = 'sidebar-brand';
  brand.innerHTML = `${iconHTML('school', 22)}<span>School MIS Pro</span>`;
  nav.appendChild(brand);

  const schoolLabel = document.createElement('div');
  schoolLabel.className = 'sidebar-school';
  schoolLabel.textContent = user.role === 'super_admin' ? 'All Schools' : (user.schoolId || 'School not assigned');
  if (user.role !== 'super_admin' && user.schoolId) {
    dbQueryByIndex('schools', 'adminKey', user.schoolId).then(rows => {
      if (rows[0]?.name) schoolLabel.textContent = rows[0].name;
    }).catch(() => {});
  }
  nav.appendChild(schoolLabel);

  const list = document.createElement('ul');
  menuFor(user.role).forEach(page => {
    const item = NAV_ITEMS[page] || { label: page, icon: 'dashboard' };
    const itemLabel = page === 'settings' && user.role === 'super_admin' ? 'Platform Command Center' : item.label;
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = `#${page}`;
    link.dataset.page = page;
    link.innerHTML = `${iconHTML(item.icon)}<span class="nav-label">${itemLabel}</span>`;
    if (page === 'notice_board') {
      const badge = document.createElement('span');
      badge.className = 'nav-badge';
      badge.hidden = true;
      badge.dataset.noticeBadge = '1';
      link.appendChild(badge);
    }
    link.onclick = (e) => { e.preventDefault(); onNavigate(page); };
    li.appendChild(link);
    list.appendChild(li);
  });

  async function refreshNoticeBadge() {
    try {
      const { countUnreadStaffNotices } = await import('../modules/staff-notices.js');
      const n = await countUnreadStaffNotices(user);
      nav.querySelectorAll('[data-notice-badge]').forEach(b => {
        if (n > 0) {
          b.hidden = false;
          b.textContent = n > 99 ? '99+' : String(n);
        } else {
          b.hidden = true;
          b.textContent = '';
        }
      });
    } catch { /***/ }
  }
  refreshNoticeBadge();
  window.addEventListener('smp:notices-changed', refreshNoticeBadge);
  const badgeTimer = setInterval(refreshNoticeBadge, 60000);
  nav.addEventListener('remove', () => clearInterval(badgeTimer), { once: true });
  nav.appendChild(list);

  const accountBtn = document.createElement('a');
  accountBtn.href = '#my_account';
  accountBtn.className = 'sidebar-account';
  accountBtn.innerHTML = `${iconHTML('lock', 16)}<span>My Account</span>`;
  accountBtn.onclick = (e) => { e.preventDefault(); document.body.classList.remove('sidebar-open'); onNavigate('my_account'); };
  nav.appendChild(accountBtn);

  const logoutBtn = document.createElement('button');
  logoutBtn.className = 'sidebar-logout';
  logoutBtn.innerHTML = `${iconHTML('logout', 16)}<span>Log out</span>`;
  logoutBtn.onclick = async () => { await logout(); location.reload(); };
  nav.appendChild(logoutBtn);

  return nav;
}
