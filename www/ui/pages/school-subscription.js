import { getSubscriptionPlans, getMySubscription, getSubscriptionEvents } from '../../modules/subscriptions.js';
import { showToast } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';

const escapeHTML = (value) => sanitize(String(value ?? ''));

const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
};

const humanizeEvent = (value) => {
  const labels = {
    trial_started: 'Free trial started',
    trial_extended: 'Free trial extended',
    payment_submitted: 'Payment submitted for verification',
    payment_approved: 'Payment verified',
    payment_rejected: 'Payment verification rejected',
    subscription_activated: 'Subscription activated',
    subscription_extended: 'Subscription extended',
    subscription_expired: 'Subscription expired',
    subscription_suspended: 'Subscription suspended',
  };

  const key = String(value || '').toLowerCase();
  if (labels[key]) return labels[key];

  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || 'Subscription activity';
};

const formatKES = (amount) =>
  `KES ${Number(amount || 0).toLocaleString('en-KE')}`;

export async function renderSchoolSubscription({
  user,
  onManualPayment,
}) {
  const section = document.createElement('section');
  section.className = 'settings-card school-subscription';

  section.innerHTML = `
    <div class="school-subscription-heading">
      <div>
        <h3>My School Subscription</h3>
        <p class="hint">Manage your school's plan, trial and payments.</p>
      </div>
      <span class="school-subscription-verified" hidden>
        ${iconHTML('shield-check', 15)}
        Subscription verified
      </span>
    </div>

    <div class="school-subscription-overview" aria-live="polite">
      <p class="hint">Loading subscription details...</p>
    </div>

    <div class="school-subscription-plans">
      <h4>Available plans</h4>
      <div class="school-subscription-plan-list">
        <p class="hint">Loading available plans...</p>
      </div>
    </div>

    <div class="school-subscription-payment">
      <h4>Make a payment</h4>

      <div class="school-subscription-methods" role="tablist"
           aria-label="M-Pesa payment method">
        <button type="button" class="btn-secondary active"
                data-payment-method="stk" role="tab"
                aria-selected="true">
          ${iconHTML('smartphone', 15)}
          STK Push
        </button>
        <button type="button" class="btn-secondary"
                data-payment-method="manual" role="tab"
                aria-selected="false">
          ${iconHTML('receipt', 15)}
          Manual M-Pesa
        </button>
      </div>

      <div class="school-subscription-method-panel"
           data-method-panel="stk">
        <p class="hint">
          Request an M-Pesa payment prompt on your phone. Confirm the
          payment on your handset before leaving this page.
        </p>

        <form class="school-subscription-stk-form">
          <label>
            <span class="field-label">Subscription plan</span>
            <select name="plan" required>
              <option value="">Select a plan</option>
            </select>
          </label>

          <label>
            <span class="field-label">M-Pesa phone number</span>
            <input name="phone" type="tel"
                   placeholder="07XXXXXXXX or 2547XXXXXXXX"
                   autocomplete="tel" required
                   pattern="(?:\\+?254|0)7[0-9]{8}"
                   title="Enter a valid Kenyan Safaricom mobile number." />
          </label>

          <div class="school-subscription-selected-amount"
               data-stk-amount>Choose a plan to see the amount.</div>

          <button type="submit" class="btn-primary" disabled>
            ${iconHTML('smartphone', 15)}
            Request STK Push
          </button>
        </form>

        <p class="school-subscription-integration-note">
          STK Push processing will be enabled after the Daraja backend
          integration is completed.
        </p>
      </div>

      <div class="school-subscription-method-panel" data-method-panel="manual" hidden>
        <p class="hint">
          Pay using the configured M-Pesa business payment details,
          then submit the Safaricom transaction code for verification.
        </p>

        <form class="school-subscription-manual-form">
          <label>
            <span class="field-label">Subscription plan</span>
            <select name="plan" required>
              <option value="">Select a plan</option>
            </select>
          </label>

          <label>
            <span class="field-label">Safaricom transaction code</span>
            <input name="transactionCode" type="text"
                   placeholder="e.g. QWE123ABC45"
                   minlength="8" maxlength="12"
                   pattern="[A-Za-z0-9]{8,12}"
                   autocomplete="off" autocapitalize="characters"
                   required />
          </label>

          <div class="school-subscription-selected-amount"
               data-manual-amount>Choose a plan to see the amount.</div>

          <button type="submit" class="btn-primary">
            ${iconHTML('shield-check', 15)}
            Submit for Verification
          </button>
        </form>

        <p class="school-subscription-integration-note">
          Submitting a transaction code does not itself confirm payment.
          Verification must be completed against trusted Safaricom
          transaction records before your subscription is activated.
        </p>
      </div>
    </div>

    <div class="school-subscription-history">
      <h4>Payment history</h4>
      <div data-payment-history>
        <p class="hint">Loading payment history...</p>
      </div>
    </div>

    <div class="school-subscription-activity">
      <h4>Subscription activity</h4>
      <div data-subscription-activity>
        <p class="hint">Loading activity...</p>
      </div>
    </div>
  `;

  const overview = section.querySelector('.school-subscription-overview');
  const planList = section.querySelector('.school-subscription-plan-list');
  const stkForm = section.querySelector('.school-subscription-stk-form');
  const manualForm = section.querySelector('.school-subscription-manual-form');
  const historyHost = section.querySelector('[data-payment-history]');
  const activityHost = section.querySelector('[data-subscription-activity]');
  const verifiedBadge = section.querySelector('.school-subscription-verified');

  let plans = [];
  let subscriptionContext = null;

  const getPlan = (planId) =>
    plans.find((plan) => String(plan.id) === String(planId));

  const populatePlanOptions = () => {
    for (const form of [stkForm, manualForm]) {
      const select = form.elements.plan;
      select.innerHTML = '<option value="">Select a plan</option>';

      for (const plan of plans) {
        const option = document.createElement('option');
        option.value = String(plan.id);
        option.textContent =
          `${plan.name || plan.id} — ${formatKES(plan.monthly_price_kes)}/month`;
        select.appendChild(option);
      }
    }
  };

  const updateAmount = (form, targetSelector) => {
    const plan = getPlan(form.elements.plan.value);
    const target = section.querySelector(targetSelector);
    target.textContent = plan
      ? `Amount payable: ${formatKES(plan.monthly_price_kes)}`
      : 'Choose a plan to see the amount.';
  };

  const renderOverview = () => {
    const school = subscriptionContext?.school;
    const subscription = school?.subscription || school || {};
    const plan = subscription.plan || school?.plan || 'trial';
    const expiry =
      subscription.subscriptionExpiresAt ||
      subscription.subscription_expires_at ||
      subscription.trialEndsAt ||
      subscription.trial_ends_at;

    const expiryDate = expiry ? new Date(expiry) : null;
    const daysRemaining = expiryDate && !Number.isNaN(expiryDate.getTime())
      ? Math.ceil((expiryDate.getTime() - Date.now()) / 86400000)
      : null;

    const status = String(subscription.status || school?.status || '').toLowerCase();
    const active = status === 'active' ||
      (expiryDate && expiryDate.getTime() > Date.now());

    const displayPlan = plan === 'trial'
      ? 'Free Trial'
      : String(plan).replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

    const schoolName = school?.name || 'Your school';

    overview.innerHTML = `
      <div class="school-subscription-overview-top">
        <div>
          <span class="school-subscription-label">SCHOOL</span>
          <h4>${escapeHTML(schoolName)}</h4>
        </div>
        <span class="school-subscription-status ${active ? 'is-active' : 'is-inactive'}">
          ${active ? 'Active' : 'Action required'}
        </span>
      </div>
      <div class="school-subscription-overview-grid">
        <div>
          <span class="school-subscription-label">CURRENT PLAN</span>
          <strong>${escapeHTML(displayPlan)}</strong>
        </div>
        <div>
          <span class="school-subscription-label">EXPIRY / TRIAL END</span>
          <strong>${escapeHTML(formatDate(expiry))}</strong>
        </div>
        <div>
          <span class="school-subscription-label">TIME REMAINING</span>
          <strong>${
            daysRemaining === null
              ? 'Not available'
              : daysRemaining < 0
                ? `${Math.abs(daysRemaining)} days overdue`
                : daysRemaining === 0
                  ? 'Ends today'
                  : `${daysRemaining} days`
          }</strong>
        </div>
      </div>
      ${
        !active
          ? `<p class="school-subscription-expired-note">
               Your subscription or trial may have expired. Payment must
               be verified before access can be restored.
             </p>`
          : ''
      }
    `;

    verifiedBadge.hidden = subscriptionContext?.entitlement?.allowed !== true;
  };

  const renderPlans = () => {
    if (!plans.length) {
      planList.innerHTML = `
        <p class="hint">
          Subscription packages and pricing will be available soon.
          Contact SchoolMIS Support for assistance.
        </p>`;
      for (const form of [stkForm, manualForm]) {
        form.querySelector('button[type="submit"]').disabled = true;
      }
      return;
    }

    planList.innerHTML = '';
    for (const plan of plans) {
      const card = document.createElement('div');
      card.className = 'school-subscription-plan-card';

      const name = document.createElement('strong');
      name.textContent = plan.name || plan.id;

      const price = document.createElement('span');
      price.textContent = `${formatKES(plan.monthly_price_kes)} / month`;

      card.append(name, price);
      planList.appendChild(card);
    }

    for (const form of [stkForm, manualForm]) {
      form.querySelector('button[type="submit"]').disabled = false;
    }
  };

  const renderHistory = () => {
    const payments = subscriptionContext?.payments || [];

    if (!payments.length) {
      historyHost.innerHTML = '<p class="hint">No subscription payments recorded yet.</p>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `
      <thead><tr>
        <th>Plan</th><th>Amount</th><th>Status</th><th>Date</th>
      </tr></thead>`;

    const tbody = document.createElement('tbody');

    for (const payment of payments) {
      const row = document.createElement('tr');
      const values = [
        payment.plan || '—',
        formatKES(payment.amount_kes ?? payment.amount),
        payment.status || 'Pending',
        formatDate(payment.created_at || payment.createdAt),
      ];

      for (const value of values) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      }
      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    historyHost.replaceChildren(table);
  };

  const renderActivity = async () => {
    try {
      const events = await getSubscriptionEvents();
      const schoolId = user.schoolId;
      const ownEvents = (Array.isArray(events) ? events : [])
        .filter((event) => !event.school_id || event.school_id === schoolId)
        .slice(0, 10);

      if (!ownEvents.length) {
        activityHost.innerHTML = '<p class="hint">No recent subscription activity.</p>';
        return;
      }

      const list = document.createElement('ol');
      list.className = 'school-subscription-timeline';

      for (const event of ownEvents) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = humanizeEvent(event.event_type || event.type);

        const date = document.createElement('span');
        date.textContent = formatDate(event.created_at || event.createdAt);

        item.append(title, date);
        list.appendChild(item);
      }

      activityHost.replaceChildren(list);
    } catch {
      activityHost.innerHTML = '<p class="hint">Subscription activity is temporarily unavailable.</p>';
    }
  };

  section.querySelectorAll('[data-payment-method]').forEach((button) => {
    button.addEventListener('click', () => {
      const method = button.dataset.paymentMethod;

      section.querySelectorAll('[data-payment-method]').forEach((tab) => {
        const selected = tab === button;
        tab.classList.toggle('active', selected);
        tab.setAttribute('aria-selected', String(selected));
      });

      section.querySelectorAll('[data-method-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.methodPanel !== method;
      });
    });
  });

  stkForm.elements.plan.addEventListener('change', () =>
    updateAmount(stkForm, '[data-stk-amount]'));

  manualForm.elements.plan.addEventListener('change', () =>
    updateAmount(manualForm, '[data-manual-amount]'));

  stkForm.addEventListener('submit', (event) => {
    event.preventDefault();
    showToast(
      'STK Push will be available after the Safaricom Daraja backend is connected.',
      'info'
    );
  });

  manualForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const plan = getPlan(manualForm.elements.plan.value);
    const transactionCode = manualForm.elements.transactionCode.value
      .trim()
      .toUpperCase();

    if (!plan) {
      showToast('Select a subscription plan.', 'warning');
      return;
    }

    if (!/^[A-Z0-9]{8,12}$/.test(transactionCode)) {
      showToast('Enter a validly formatted Safaricom transaction code.', 'warning');
      return;
    }

    if (typeof onManualPayment !== 'function') {
      showToast('Manual payment submission is not connected yet.', 'warning');
      return;
    }

    const submitButton = manualForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;

    try {
      await onManualPayment({
        plan,
        transactionCode,
      });

      manualForm.reset();
      updateAmount(manualForm, '[data-manual-amount]');
    } catch (error) {
      showToast(error?.message || 'Unable to submit payment.', 'danger');
    } finally {
      submitButton.disabled = false;
    }
  });

  try {
    const [availablePlans, context] = await Promise.all([
      getSubscriptionPlans(),
      getMySubscription(),
    ]);

    subscriptionContext = context || {};
    plans = (Array.isArray(availablePlans) ? availablePlans : [])
      .filter((plan) =>
        Number.isSafeInteger(Number(plan.monthly_price_kes)) &&
        Number(plan.monthly_price_kes) > 0
      );

    renderOverview();
    populatePlanOptions();
    renderPlans();
    renderHistory();
    await renderActivity();
  } catch {
    overview.innerHTML = `
      <p class="hint">
        Subscription details are temporarily unavailable. You can still
        view this section again when the service is restored.
      </p>`;
    planList.innerHTML = `
      <p class="hint">
        Subscription packages and pricing are temporarily unavailable.
      </p>`;
  }

  return section;
}
