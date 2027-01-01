import {
  listSchools,
  resetSchoolSubscription,
} from '../../modules/settings.js';
import {
  isConfigured as isCloudConfigured,
} from '../../sync/postgres-client.js';

import {
  getSubscriptionPlans,
  getMySubscription,
  normalizeSubscriptionPlan,
  updatePlanPrice,
  getPendingSubscriptionPayments,
  reviewSubscriptionPayment,
  getSubscriptionEvents,
  getLicence,
} from '../../modules/subscriptions.js';

import {
  loadSchoolConfig,
  renderSchoolAccessKey,
  renderSchoolConfiguration,
  renderAttendanceGeofence,
  renderCloudSyncSettings,
} from './settings-common.js';

import { showToast } from '../components.js';
import { renderSchoolBackupTools } from '../components/school-backup.js';
import {
  getSchoolDeletionRequests,
  initiateSchoolDeletion,
  restoreSchoolDeletion,
  getPlatformNotifications,
  markPlatformNotificationRead,
} from '../../modules/school-deletion.js';
import { sanitize } from '../../security/sanitize.js';
import {
  verifyLicenceSignature,
} from '../../core/licence.js';

const safe = (value) => sanitize(String(value ?? ''));

const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
};

const formatKES = (value) =>
  `KES ${Number(value || 0).toLocaleString('en-KE')}`;

const eventLabel = (value) =>
  String(value || 'Activity')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

export async function renderAdminSettingsPage(user) {
  const page = document.createElement('div');
  page.className = 'page';

  page.innerHTML = `
    <div class="page-header">
      <h2>Platform Command Center</h2>
      <p class="hint">Manage schools, subscriptions and platform configuration.</p>
    </div>
  `;

  const managedSchools = await listSchools(user).catch(() => []);
  let activeSchoolId =
    user.settingsTargetSchoolId ||
    managedSchools[0]?.adminKey ||
    managedSchools[0]?.id ||
    null;

  const selectorCard = document.createElement('section');
  selectorCard.className = 'settings-card';
  selectorCard.innerHTML = `
    <h3>Selected School</h3>
    <p class="hint">Choose the school whose configuration and licence you want to inspect.</p>
    <label>
      <span class="field-label">School</span>
      <select data-managed-school>
        <option value="">Select a school</option>
      </select>
    </label>
  `;

  const selector = selectorCard.querySelector('[data-managed-school]');

  for (const school of managedSchools) {
    const option = document.createElement('option');
    option.value = String(school.adminKey || school.id);
    option.textContent = school.name || school.adminKey || school.id;
    selector.appendChild(option);
  }

  if (activeSchoolId) selector.value = String(activeSchoolId);
  page.appendChild(selectorCard);

  const schoolArea = document.createElement('div');
  schoolArea.className = 'admin-selected-school-settings';
  page.appendChild(schoolArea);

  async function renderSelectedSchool() {
    schoolArea.replaceChildren();

    if (!activeSchoolId) {
      schoolArea.innerHTML = `
        <section class="settings-card">
          <p class="hint">No school is available to manage.</p>
        </section>
      `;
      return;
    }

    const selectedSchool = managedSchools.find(
      (school) => String(school.adminKey || school.id) === String(activeSchoolId)
    );

    const config = await loadSchoolConfig(user, activeSchoolId).catch(() => ({}));

    const title = document.createElement('section');
    title.className = 'settings-card';
    title.innerHTML = `
      <h3>${safe(selectedSchool?.name || 'Selected School')}</h3>
      <p class="hint">School-specific configuration and licence status.</p>
    `;
    schoolArea.appendChild(title);

    renderSchoolAccessKey(
      schoolArea,
      selectedSchool?.adminKey || activeSchoolId
    );

    renderSchoolConfiguration(
      schoolArea,
      user,
      activeSchoolId,
      config || {}
    );

    await renderSelectedSchoolLicence(schoolArea, activeSchoolId);

    renderAttendanceGeofence(
      schoolArea,
      user,
      activeSchoolId,
      config || {}
    );

    renderCloudSyncSettings(schoolArea, user, config || {});
    renderSchoolBackupTools(schoolArea, user, activeSchoolId);
  }

  selector.addEventListener('change', async () => {
    activeSchoolId = selector.value || null;
    await renderSelectedSchool();
  });

  async function renderSelectedSchoolLicence(host, schoolId) {
    const card = document.createElement('section');
    card.className = 'settings-card subscription-status-card';
    card.innerHTML = `
      <h3>School Licence Verification</h3>
      <p class="hint">Checking the selected school's server licence...</p>
    `;
    host.appendChild(card);

    try {
      const serverLicence = await getLicence(schoolId);

      const valid =
        serverLicence &&
        String(serverLicence.schoolId) === String(schoolId) &&
        await verifyLicenceSignature(serverLicence);

      if (!valid) {
        card.innerHTML = `
          <h3>School Licence Verification</h3>
          <p class="hint">The server licence could not be verified for this school.</p>
        `;
        return;
      }

      const expiry = serverLicence.expiresAt || serverLicence.expiry;
      const expiryDate = expiry ? new Date(expiry) : null;
      const unexpired =
        expiryDate &&
        !Number.isNaN(expiryDate.getTime()) &&
        expiryDate.getTime() > Date.now();

      card.innerHTML = `
        <h3>School Licence Verification</h3>
        <div class="school-subscription-overview-grid">
          <div>
            <span class="school-subscription-label">PLAN</span>
            <strong>${safe(serverLicence.plan || '—')}</strong>
          </div>
          <div>
            <span class="school-subscription-label">STATUS</span>
            <strong>${unexpired ? 'Verified active access' : 'Expired or inactive'}</strong>
          </div>
          <div>
            <span class="school-subscription-label">EXPIRY</span>
            <strong>${safe(formatDate(expiry))}</strong>
          </div>
        </div>
      `;
    } catch (error) {
      card.innerHTML = `
        <h3>School Licence Verification</h3>
        <p class="hint">
          Licence verification failed: ${safe(error?.message || 'Unable to verify licence.')}
        </p>
      `;
    }
  }

  await renderSelectedSchool();

  const operationsCard = document.createElement('section');
  operationsCard.className = 'settings-card';
  operationsCard.innerHTML = `
    <h3>School Subscription Operations</h3>
    <p class="hint">Reset trials or grant a subscription to an onboarded school.</p>
    <div data-school-subscription-operations>
      <p class="hint">Loading schools...</p>
    </div>
  `;
  page.appendChild(operationsCard);

  const operationsHost = operationsCard.querySelector(
    '[data-school-subscription-operations]'
  );

  async function renderOperations() {
    operationsHost.replaceChildren();

    const schools = await listSchools(user).catch(() => []);

    if (!schools.length) {
      operationsHost.innerHTML = '<p class="hint">No schools onboarded yet.</p>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `
      <thead>
        <tr><th>School</th><th>Plan</th><th>Expires</th><th>Actions</th></tr>
      </thead>
    `;

    const tbody = document.createElement('tbody');

    for (const school of schools) {
      const plan = school.plan || 'trial';
      const expiry = plan === 'trial'
        ? school.trialEndsAt || school.trial_ends_at
        : school.subscriptionExpiresAt || school.subscription_expires_at;

      const row = document.createElement('tr');

      const nameCell = document.createElement('td');
      nameCell.textContent = school.name || school.adminKey || school.id;

      const planCell = document.createElement('td');
      planCell.textContent = plan;

      const expiryCell = document.createElement('td');
      expiryCell.textContent = formatDate(expiry);

      const actionsCell = document.createElement('td');
      actionsCell.style.display = 'flex';
      actionsCell.style.flexWrap = 'wrap';
      actionsCell.style.gap = '6px';

      const makeButton = (label, planValue, days) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-secondary';
        button.textContent = label;

        button.addEventListener('click', async () => {
          const schoolName = school.name || school.adminKey || school.id;
          const message = planValue === 'trial'
            ? `Reset ${schoolName} to a new ${days}-day free trial?`
            : `Grant/extend ${schoolName} on ${planValue} for ${days} days?`;

          if (!confirm(message)) return;

          try {
            await resetSchoolSubscription(
              user,
              school.id,
              planValue,
              { durationDays: days }
            );

            showToast(`${schoolName}: ${planValue} set for ${days} days.`, 'success');
            await renderOperations();
          } catch (error) {
            showToast(error?.message || 'Unable to update school subscription.', 'danger');
          }
        });

        return button;
      };

      actionsCell.append(
        makeButton('Reset trial (14d)', 'trial', 14),
        makeButton('Basic +30d', 'basic', 30),
        makeButton('Premium +30d', 'premium', 30)
      );

      row.append(nameCell, planCell, expiryCell, actionsCell);
      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    operationsHost.appendChild(table);
  }

  await renderOperations();

  const billingCard = document.createElement('section');
  billingCard.className = 'settings-card';
  billingCard.innerHTML = `
    <h3>Platform Subscription Management</h3>
    <div data-platform-billing>
      <p class="hint">Loading platform billing information...</p>
    </div>
  `;
  page.appendChild(billingCard);

  const billingHost = billingCard.querySelector('[data-platform-billing]');

  async function renderPlatformBilling() {
    billingHost.replaceChildren();

    if (!isCloudConfigured()) {
      billingHost.innerHTML = `
        <p class="hint">
          Connect the cloud backend before managing platform subscription payments.
        </p>
      `;
      return;
    }

    try {
      const [plans, context] = await Promise.all([
        getSubscriptionPlans(),
        getMySubscription(),
      ]);

      if (!context?.platformWide) {
        billingHost.innerHTML = `
          <p class="hint">
            Platform-wide subscription controls are not available for this account.
          </p>
        `;
        return;
      }

      const priceSection = document.createElement('div');
      priceSection.innerHTML = `
        <h4>Subscription Plan Pricing</h4>
        <p class="hint">Set the monthly price charged for each subscription plan.</p>
      `;

      const normalizedPlans = (plans || [])
        .map(normalizeSubscriptionPlan)
        .filter(Boolean);

      if (!normalizedPlans.length) {
        priceSection.insertAdjacentHTML(
          'beforeend',
          '<p class="hint">No configurable subscription plans were returned by the platform.</p>'
        );
      }

      for (const plan of normalizedPlans) {
        const form = document.createElement('form');
        form.className = 'settings-fields';
        form.style.marginBottom = '12px';

        const label = document.createElement('label');
        label.innerHTML = `
          <span class="field-label">${safe(plan.name || plan.id)} — Monthly Price (KES)</span>
        `;

        const input = document.createElement('input');
        input.type = 'number';
        input.min = '1';
        input.step = '1';
        input.required = true;
        input.value = String(plan.monthly_price_kes ?? '');

        const button = document.createElement('button');
        button.type = 'submit';
        button.className = 'btn-secondary';
        button.textContent = 'Update Price';

        label.appendChild(input);
        form.append(label, button);

        form.addEventListener('submit', async (event) => {
          event.preventDefault();

          const price = Number(input.value);
          if (!Number.isSafeInteger(price) || price <= 0) {
            showToast('Enter a valid positive whole-number price.', 'warning');
            return;
          }

          try {
            const updated = await updatePlanPrice(plan.id, price);
            plan.monthly_price_kes = Number(updated?.monthly_price_kes ?? price);
            input.value = String(plan.monthly_price_kes);
            showToast(`${plan.name} price updated.`, 'success');
          } catch (error) {
            showToast(error?.message || 'Unable to update plan price.', 'danger');
          }
        });

        priceSection.appendChild(form);
      }

      billingHost.appendChild(priceSection);

      const pendingSection = document.createElement('div');
      pendingSection.innerHTML = `
        <h4>Pending M-Pesa Payment Reviews</h4>
        <p class="hint">
          Review submitted payment requests. Approval should only follow
          confirmation against trusted payment records.
        </p>
      `;

      const pendingPayments = await getPendingSubscriptionPayments();

      if (!pendingPayments?.length) {
        pendingSection.insertAdjacentHTML(
          'beforeend',
          '<p class="hint">No pending subscription payments.</p>'
        );
      }

      for (const payment of pendingPayments || []) {
        const item = document.createElement('div');
        item.className = 'school-subscription-payment-review';

        const details = document.createElement('div');
        details.innerHTML = `
          <strong>${safe(payment.schoolName || payment.school_name || 'School')}</strong>
          <p>${safe(payment.plan || '—')} · ${formatKES(payment.amount_kes ?? payment.amount)}</p>
          <p>Transaction: ${safe(payment.transactionCode || payment.transaction_code || '—')}</p>
          <p>Status: ${safe(payment.status || 'Pending')}</p>
        `;

        const controls = document.createElement('div');
        controls.className = 'settings-fields';

        const amount = document.createElement('input');
        amount.type = 'number';
        amount.min = '1';
        amount.step = '1';
        amount.value = String(payment.amount_kes ?? payment.amount ?? '');

        const note = document.createElement('input');
        note.type = 'text';
        note.placeholder = 'Review note (optional)';
        note.maxLength = 500;

        const approve = document.createElement('button');
        approve.type = 'button';
        approve.className = 'btn-primary';
        approve.textContent = 'Approve and Activate';

        const reject = document.createElement('button');
        reject.type = 'button';
        reject.className = 'btn-secondary';
        reject.textContent = 'Reject';

        approve.addEventListener('click', async () => {
          const confirmedAmount = Number(amount.value);

          if (!Number.isSafeInteger(confirmedAmount) || confirmedAmount <= 0) {
            showToast('Enter a valid payment amount.', 'warning');
            return;
          }

          if (!confirm('Approve this payment and activate the subscription?')) return;

          try {
            await reviewSubscriptionPayment(
              payment.id,
              'approve',
              confirmedAmount,
              note.value.trim()
            );

            showToast('Payment review submitted.', 'success');
            await renderPlatformBilling();
          } catch (error) {
            showToast(error?.message || 'Unable to approve payment.', 'danger');
          }
        });

        reject.addEventListener('click', async () => {
          if (!confirm('Reject this subscription payment request?')) return;

          try {
            await reviewSubscriptionPayment(
              payment.id,
              'reject',
              Number(amount.value) || 0,
              note.value.trim()
            );

            showToast('Payment rejected.', 'success');
            await renderPlatformBilling();
          } catch (error) {
            showToast(error?.message || 'Unable to reject payment.', 'danger');
          }
        });

        controls.append(amount, note, approve, reject);
        item.append(details, controls);
        pendingSection.appendChild(item);
      }

      billingHost.appendChild(pendingSection);

      const activitySection = document.createElement('div');
      activitySection.innerHTML = `
        <h4>Platform Subscription Audit Trail</h4>
      `;

      const events = await getSubscriptionEvents();

      if (!events?.length) {
        activitySection.insertAdjacentHTML(
          'beforeend',
          '<p class="hint">No subscription events recorded.</p>'
        );
      } else {
        const list = document.createElement('ol');
        list.className = 'school-subscription-timeline';

        for (const event of events.slice(0, 20)) {
          const item = document.createElement('li');
          const title = document.createElement('strong');
          title.textContent = eventLabel(event.event_type || event.type);

          const details = document.createElement('span');
          details.textContent = [
            event.school_name || event.schoolName || '',
            formatDate(event.created_at || event.createdAt),
            event.plan || '',
          ].filter(Boolean).join(' · ');

          item.append(title, details);
          list.appendChild(item);
        }

        activitySection.appendChild(list);
      }

      billingHost.appendChild(activitySection);
    } catch (error) {
      billingHost.innerHTML = `
        <p class="hint">
          Platform billing information could not be loaded:
          ${safe(error?.message || 'Unknown error')}
        </p>
      `;
    }
  }

  await renderPlatformBilling();

  const deletionCard = document.createElement('section');
  deletionCard.className = 'settings-card';
  deletionCard.innerHTML = `
    <h3>School Data Deletion Requests</h3>
    <p class="hint">Review account-closure requests, issue the three-day final notice, and restore schools during the one-year encrypted recovery period. This workflow does not permanently purge school records; permanent disposal requires a separate approved process.</p>
    <div data-deletion-requests><p class="hint">Loading deletion requests...</p></div>
  `;
  page.appendChild(deletionCard);
  const deletionHost = deletionCard.querySelector('[data-deletion-requests]');

  async function renderDeletionRequests() {
    deletionHost.replaceChildren();
    try {
      const requests = await getSchoolDeletionRequests();
      if (!requests?.length) {
        deletionHost.textContent = 'No active school deletion requests.';
        return;
      }
      const table = document.createElement('table');
      table.className = 'data-table';
      table.innerHTML = '<thead><tr><th>School</th><th>Request date</th><th>Processing target</th><th>Status</th><th>Action</th></tr></thead>';
      const tbody = document.createElement('tbody');
      for (const request of requests) {
        const row = document.createElement('tr');
        const school = document.createElement('td');
        school.textContent = request.school_name || request.school_id;
        const requested = document.createElement('td');
        requested.textContent = formatDate(request.requested_at);
        const due = document.createElement('td');
        due.textContent = formatDate(request.processing_due_at);
        const state = document.createElement('td');
        state.textContent = request.status === 'notice_period'
          ? `Notice until ${formatDate(request.access_blocked_at)}`
          : request.status;
        const action = document.createElement('td');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-secondary';
        if (request.status === 'requested') {
          button.textContent = 'Initiate 3-day notice';
          button.addEventListener('click', async () => {
            if (!confirm(`Start the three-day final access notice for ${request.school_name || request.school_id}? This will block access after the deadline, regardless of subscription.`)) return;
            try {
              await initiateSchoolDeletion(request.id);
              showToast('Three-day deletion notice initiated.', 'success');
              await renderDeletionRequests();
            } catch (error) {
              showToast(error.message || 'Unable to initiate deletion.', 'danger');
            }
          });
        } else {
          button.textContent = 'Restore school';
          button.addEventListener('click', async () => {
            if (!confirm(`Restore ${request.school_name || request.school_id} and cancel the deletion restriction?`)) return;
            try {
              await restoreSchoolDeletion(request.id);
              showToast('School restored. Subscription eligibility still applies.', 'success');
              await renderDeletionRequests();
            } catch (error) {
              showToast(error.message || 'Unable to restore school.', 'danger');
            }
          });
        }
        action.appendChild(button);
        row.append(school, requested, due, state, action);
        tbody.appendChild(row);
      }
      table.appendChild(tbody);
      deletionHost.appendChild(table);
    } catch (error) {
      deletionHost.textContent = error.message || 'Deletion requests could not be loaded.';
    }
  }
  await renderDeletionRequests();

  const notificationsCard = document.createElement('section');
  notificationsCard.className = 'settings-card';
  notificationsCard.innerHTML = '<h3>Platform Notifications</h3><div data-platform-notifications><p class="hint">Loading notifications...</p></div>';
  page.appendChild(notificationsCard);
  const notificationsHost = notificationsCard.querySelector('[data-platform-notifications]');
  try {
    const notifications = await getPlatformNotifications();
    notificationsHost.replaceChildren();
    if (!notifications?.length) {
      notificationsHost.textContent = 'No platform notifications.';
    } else {
      for (const notification of notifications) {
        const item = document.createElement('article');
        item.className = 'school-subscription-payment-review';
        const details = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = notification.title;
        const message = document.createElement('p');
        message.textContent = notification.message;
        const meta = document.createElement('p');
        meta.className = 'hint';
        meta.textContent = formatDate(notification.created_at);
        details.append(title, message, meta);
        item.appendChild(details);
        if (!notification.read_at) {
          const markRead = document.createElement('button');
          markRead.type = 'button';
          markRead.className = 'btn-secondary';
          markRead.textContent = 'Mark read';
          markRead.addEventListener('click', async () => {
            try {
              await markPlatformNotificationRead(notification.id);
              item.remove();
            } catch (error) {
              showToast(error.message || 'Unable to update notification.', 'danger');
            }
          });
          item.appendChild(markRead);
        }
        notificationsHost.appendChild(item);
      }
    }
  } catch (error) {
    notificationsHost.textContent = error.message || 'Platform notifications could not be loaded.';
  }

  return page;
}
