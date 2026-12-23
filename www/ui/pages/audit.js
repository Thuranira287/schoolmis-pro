import { getAuditLogs } from '../../core/audit.js';
import { listUsersForSchool } from '../../modules/users.js';
import { renderTable } from '../components.js';

export async function renderAuditPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Audit Log</h2>';
  let logs = await getAuditLogs();
  if (user.role !== 'super_admin') {
    const schoolUsers = await listUsersForSchool(user);
    const allowedUserIds = new Set(schoolUsers.map(account => account.id));
    logs = logs.filter(entry => allowedUserIds.has(entry.userId));
  }
  logs = logs.slice(0, 200);
  page.appendChild(renderTable([
    { key: 'timestamp', label: 'Time' }, { key: 'userId', label: 'User' }, { key: 'action', label: 'Action' }
  ], logs));
  return page;
}
