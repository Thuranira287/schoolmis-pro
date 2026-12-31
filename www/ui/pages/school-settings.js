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
  getMySchoolDeletionRequest,
  submitSchoolDeletionRequest,
  getPlatformNotifications,
  markPlatformNotificationRead,
} from '../../modules/school-deletion.js';
import { showToast } from '../components.js';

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

  if (user.role === 'admin') {
    const deletionCard = document.createElement('section');
    deletionCard.className = 'settings-card';
    deletionCard.innerHTML = `
      <h3>Request School Data Deletion</h3>
      <p class="hint">Submit a formal request to close this school's School MIS Pro account. After platform review, a three-day final notice is issued, access is blocked, and an encrypted recovery archive is retained for one year. This workflow does not permanently erase records; permanent disposal requires a separate approved process.</p>
      <label>
        <span class="field-label">Reason (optional)</span>
        <textarea data-deletion-reason rows="3" maxlength="2000" placeholder="Tell us why the school is requesting deletion."></textarea>
      </label>
      <div data-deletion-status class="hint">Checking deletion request status...</div>
      <button type="button" class="btn-secondary" data-deletion-submit>Submit deletion request</button>
    `;
    const reason = deletionCard.querySelector('[data-deletion-reason]');
    const status = deletionCard.querySelector('[data-deletion-status]');
    const submit = deletionCard.querySelector('[data-deletion-submit]');
    try {
      const request = await getMySchoolDeletionRequest();
      if (request && ['requested','notice_period','blocked'].includes(request.status)) {
        status.textContent = request.status === 'requested'
          ? `Request submitted on ${new Date(request.requested_at).toLocaleString()}. Processing target: ${new Date(request.processing_due_at).toLocaleDateString()}.`
          : request.status === 'notice_period'
            ? `Final notice issued. Access is scheduled to be blocked on ${new Date(request.access_blocked_at).toLocaleString()}.`
            : 'School access is blocked under this deletion request. Contact support for recovery assistance.';
        submit.disabled = true;
        reason.disabled = true;
      } else if (request?.status === 'restored') {
        status.textContent = 'The previous deletion request was restored. A new request may be submitted if required.';
      } else {
        status.textContent = 'No active deletion request.';
      }
    } catch (error) {
      status.textContent = error.message || 'Deletion request status is unavailable.';
      submit.disabled = true;
    }
    submit.addEventListener('click', async () => {
      if (!confirm('Submit a formal account-closure request? This starts a review and notice process; it does not immediately or permanently erase school records.')) return;
      submit.disabled = true;
      try {
        const result = await submitSchoolDeletionRequest(reason.value.trim());
        showToast(result.message || 'Deletion request submitted.', 'success');
        status.textContent = 'Request submitted. The platform administrator has been notified.';
        reason.disabled = true;
      } catch (error) {
        showToast(error.message || 'Unable to submit deletion request.', 'danger');
        submit.disabled = false;
      }
    });
    page.appendChild(deletionCard);

    const notices = document.createElement('section');
    notices.className = 'settings-card';
    notices.innerHTML = '<h3>Platform Notifications</h3><div data-school-notifications><p class="hint">Loading notifications...</p></div>';
    const noticesHost = notices.querySelector('[data-school-notifications]');
    try {
      const items = await getPlatformNotifications();
      noticesHost.replaceChildren();
      if (!items?.length) {
        noticesHost.textContent = 'No platform notifications.';
      } else {
        for (const item of items) {
          const article = document.createElement('article');
          article.className = 'school-subscription-payment-review';
          const title = document.createElement('strong');
          title.textContent = item.title;
          const message = document.createElement('p');
          message.textContent = item.message;
          const date = document.createElement('p');
          date.className = 'hint';
          date.textContent = new Date(item.created_at).toLocaleString();
          article.append(title, message, date);
          if (!item.read_at) {
            const markRead = document.createElement('button');
            markRead.type = 'button';
            markRead.className = 'btn-secondary';
            markRead.textContent = 'Mark read';
            markRead.addEventListener('click', async () => {
              try {
                await markPlatformNotificationRead(item.id);
                article.remove();
              } catch (error) {
                showToast(error.message || 'Unable to update notification.', 'danger');
              }
            });
            article.appendChild(markRead);
          }
          noticesHost.appendChild(article);
        }
      }
    } catch (error) {
      noticesHost.textContent = error.message || 'Platform notifications could not be loaded.';
    }
    page.appendChild(notices);
  }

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
