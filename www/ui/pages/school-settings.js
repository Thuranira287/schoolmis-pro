import {
  loadSchoolConfig,
  renderSchoolAccessKey,
  renderSchoolConfiguration,
  renderAttendanceGeofence,
  renderCloudSyncSettings,
} from './settings-common.js';

import { renderSchoolSubscription } from './school-subscription.js';
import { renderSchoolBackupTools } from '../components/school-backup.js';
import { renderSyncConflictReview } from '../components/sync-conflict-review.js';

import {
  submitSubscriptionPayment,
} from '../../modules/subscriptions.js';

export async function renderSchoolSettingsPage(user) {
  const page = document.createElement('div');
  page.className = 'page';

  page.innerHTML = `
    <div class="page-header">
      <h2>School Settings</h2>
      <p class="hint">Manage your school's configuration and subscription.</p>
    </div>
  `;

  if (!user?.schoolId) {
    page.insertAdjacentHTML(
      'beforeend',
      '<div class="settings-card"><p class="hint">Your account is not linked to a school. Contact your platform administrator.</p></div>'
    );
    return page;
  }

  let config;

  try {
    config = await loadSchoolConfig(user, user.schoolId);
  } catch {
    page.insertAdjacentHTML(
      'beforeend',
      '<div class="settings-card"><p class="hint">School settings could not be loaded. Please try again later.</p></div>'
    );
    return page;
  }

  renderSchoolAccessKey(page, user.schoolId);
  renderSchoolConfiguration(page, user, user.schoolId, config || {});

  const subscriptionHost = document.createElement('div');
  subscriptionHost.className = 'school-subscription-host';

  try {
    const subscription = await renderSchoolSubscription({
      user,
        onManualPayment: async ({ plan, transactionCode }) => {
        return submitSubscriptionPayment(plan.id, transactionCode);
      },
    });

    subscriptionHost.appendChild(subscription);
  } catch {
    subscriptionHost.innerHTML = `
      <section class="settings-card">
        <h3>My School Subscription</h3>
        <p class="hint">
          Subscription information is temporarily unavailable.
          Please try again later.
        </p>
      </section>
    `;
  }

  page.appendChild(subscriptionHost);

  renderAttendanceGeofence(page, user, user.schoolId, config || {});

  renderCloudSyncSettings(
    page,
    user,
    config || {},
    async () => {
      const { renderSettingsPage } = await import('./settings.js');
      const refreshed = await renderSettingsPage(user);
      page.replaceWith(refreshed);
    }
  );

  renderSyncConflictReview(page, user);
  renderSchoolBackupTools(page, user, user.schoolId);

  return page;
}
