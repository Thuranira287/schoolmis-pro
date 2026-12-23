// ui/pages/users.js — user account management; super_admin sees users grouped by school.
import { registerUser, adminResetPassword, setUserActive, deleteUser } from '../../core/auth.js';
import { listUsersForSchool } from '../../modules/users.js';
import { listSchools } from '../../modules/settings.js';
import { hasPermission } from '../../core/rbac.js';
import { showToast, renderTable, promptForPassword } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';

const ROLE_LABELS = {
  super_admin: 'Super Admin',
  admin: 'School Admin',
  principal: 'Principal',
  deputy_principal: 'Deputy Principal',
  teacher: 'Teacher',
  accountant: 'Accountant',
  student: 'Student'
};

export async function renderUsersPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>User Accounts</h2>';

  const canCreate = hasPermission(user, 'users', 'create');
  const canEdit = hasPermission(user, 'users', 'edit');
  const canDelete = hasPermission(user, 'users', 'delete');

  if (canCreate) {
    const form = document.createElement('form');
    form.className = 'inline-form';
    const roleOptions = user.role === 'super_admin'
      ? ['super_admin', 'admin', 'principal', 'deputy_principal', 'teacher', 'accountant', 'student']
      : ['principal', 'deputy_principal', 'teacher', 'accountant', 'student'];
    form.innerHTML = `
      <label><span class="field-label">Full Name</span>
        <input name="name" placeholder="Full name" required></label>
      <label><span class="field-label">Email</span>
        <input name="email" type="email" placeholder="Email address" required></label>
      <label><span class="field-label">Temporary Password</span>
        <input name="password" type="password" placeholder="Min 8 characters" required></label>
      <label><span class="field-label">Role</span><select name="role" required>${roleOptions.map(r => `<option value="${r}">${ROLE_LABELS[r] || r}</option>`).join('')}</select></label>
      <label><span class="field-label">School Access Key</span>
        <input name="schoolId" placeholder="School key" value="${user.role === 'super_admin' ? '' : sanitize(user.schoolId || '')}" ${user.role === 'super_admin' ? '' : 'readonly'}></label>
      <button type="submit">${iconHTML('plus', 15)}<span>Create Account</span></button>
    `;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await registerUser(user, {
          name: fd.get('name'), email: fd.get('email'), password: fd.get('password'),
          role: fd.get('role'), schoolId: fd.get('role') === 'super_admin' ? null : fd.get('schoolId')
        });
        showToast('Account created', 'success');
        form.reset();
        renderList();
      } catch (err) { showToast(err.message, 'danger'); }
    };
    page.appendChild(form);
  }

  const listContainer = document.createElement('div');
  page.appendChild(listContainer);

  async function renderList() {
    const users = await listUsersForSchool(user);
    listContainer.innerHTML = '';
    const columns = [
      { key: 'name', label: 'Name' },
      { key: 'email', label: 'Email' },
      { label: 'Role', render: r => ROLE_LABELS[r.role] || r.role },
      { key: 'schoolId', label: 'School Key' },
      { label: 'Status', render: r => r.active === false ? 'Inactive' : 'Active' }
    ];
    if (canEdit || canDelete) {
      columns.push({
        label: 'Actions',
        render: r => {
          const wrap = document.createElement('span');
          wrap.style.display = 'inline-flex';
          wrap.style.gap = '6px';
          const resetBtn = document.createElement('button');
          resetBtn.type = 'button';
          resetBtn.className = 'btn-secondary';
          resetBtn.innerHTML = `${iconHTML('lock', 14)}<span>Reset Password</span>`;
          resetBtn.onclick = async () => {
            const newPassword = prompt('Enter a temporary password for this user:');
            if (!newPassword) return;
            const confirmPassword = await promptForPassword('Confirm YOUR OWN password to authorize this reset.');
            if (confirmPassword === null) return;
            try {
              await adminResetPassword(user, r.id, newPassword, confirmPassword);
              showToast('Password reset', 'success');
            } catch (err) { showToast(err.message, 'danger'); }
          };
          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'btn-secondary';
          toggleBtn.innerHTML = `${iconHTML('lock', 14)}<span>${r.active === false ? 'Activate' : 'Deactivate'}</span>`;
          toggleBtn.onclick = async () => {
            try {
              await setUserActive(user, r.id, r.active === false);
              showToast('Account updated', 'success');
              await renderList();
            } catch (err) { showToast(err.message, 'danger'); }
          };
          wrap.append(resetBtn, toggleBtn);
          if (canDelete && r.id !== user.id) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn-danger';
            del.textContent = 'Delete';
            del.onclick = async () => {
              if (!confirm(`Permanently delete account ${r.email}? This cannot be undone.`)) return;
              try {
                await deleteUser(user, r.id);
                showToast('User deleted', 'success');
                await renderList();
              } catch (err) { showToast(err.message, 'danger'); }
            };
            wrap.appendChild(del);
          }
          return wrap;
        }
      });
    }

    if (user.role === 'super_admin') {
      const schools = await listSchools(user).catch(() => []);
      const schoolName = Object.fromEntries(schools.map(s => [s.adminKey || s.id, s.name || s.adminKey]));
      const groups = new Map();
      for (const account of users) {
        const key = account.role === 'super_admin' ? '__platform__' : (account.schoolId || '__unassigned__');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(account);
      }
      for (const [key, rows] of groups) {
        const heading = document.createElement('h3');
        heading.textContent = key === '__platform__'
          ? 'Platform (Super Admin)'
          : key === '__unassigned__'
            ? 'Unassigned school'
            : (schoolName[key] || key);
        listContainer.appendChild(heading);
        listContainer.appendChild(renderTable(columns, rows));
      }
    } else {
      listContainer.appendChild(renderTable(columns, users));
    }
  }
  await renderList();

  return page;
}
