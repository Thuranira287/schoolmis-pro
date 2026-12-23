import { renderAdminSettingsPage } from './admin-settings.js';
import { renderSchoolSettingsPage } from './school-settings.js';

export async function renderSettingsPage(user) {
  if (user?.role === 'super_admin') {
    return renderAdminSettingsPage(user);
  }

  if (user?.role === 'admin') {
    return renderSchoolSettingsPage(user);
  }

  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = `
    <h2>Settings unavailable</h2>
    <p class="hint">You do not have permission to manage these settings.</p>
  `;
  return page;
}
