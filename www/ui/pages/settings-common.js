import {
  getSchoolConfig,
  updateSchoolConfig,
} from '../../modules/settings.js';

import {
  isConfigured as isCloudConfigured,
  resolveApiUrl,
  getApiUrl,
} from '../../sync/postgres-client.js';

import { showToast } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';

const safe = (value) => sanitize(String(value ?? ''));

export async function loadSchoolConfig(user, schoolId = null) {
  return getSchoolConfig(user, schoolId);
}

export function renderSchoolAccessKey(page, key) {
  if (!key) return;

  const card = document.createElement('section');
  card.className = 'settings-card';
  card.innerHTML = `
    <h3>School Access Key</h3>
    <p class="hint">Your school's unique access identifier.</p>
    <div class="settings-fields">
      <label>
        <span class="field-label">Access key</span>
        <input type="password" readonly value="${safe(key)}"
               data-school-access-key />
      </label>
      <button type="button" class="btn-secondary"
              data-toggle-school-key>
        ${iconHTML('eye', 15)}
        <span>View key</span>
      </button>
    </div>
  `;

  const input = card.querySelector('[data-school-access-key]');
  const toggle = card.querySelector('[data-toggle-school-key]');

  toggle.addEventListener('click', () => {
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    toggle.querySelector('span').textContent =
      visible ? 'Hide key' : 'View key';
  });

  page.appendChild(card);
}

export function renderSchoolConfiguration(page, user, schoolId, config = {}) {
  const card = document.createElement('section');
  card.className = 'settings-card';
  card.innerHTML = `
    <h3>School Configuration</h3>
    <p class="hint">Manage your school profile, current term and fee structure.</p>

    <form class="settings-form-grid" data-school-config-form>
      <div>
        <h4>School Profile</h4>
        <div class="settings-fields">
          <label>
            <span class="field-label">School Name</span>
            <input name="schoolName" required maxlength="180"
                   value="${safe(config.schoolName)}" />
          </label>
          <label>
            <span class="field-label">Email</span>
            <input name="email" type="email"
                   value="${safe(config.email)}" />
          </label>
          <label>
            <span class="field-label">Phone</span>
            <input name="phone" type="tel"
                   value="${safe(config.phone)}" />
          </label>
          <label>
            <span class="field-label">Address</span>
            <input name="address"
                   value="${safe(config.address)}" />
          </label>
        </div>
      </div>

      <div>
        <h4>Current Term</h4>
        <div class="settings-fields">
          <label>
            <span class="field-label">Term Start</span>
            <input name="termStart" type="date"
                   value="${safe(config.termStart)}" />
          </label>
          <label>
            <span class="field-label">Term End</span>
            <input name="termEnd" type="date"
                   value="${safe(config.termEnd)}" />
          </label>
        </div>
      </div>

      <div>
        <h4>Current Term Fees (KES)</h4>
        <div class="settings-fields">
          ${feeInput('lower_primary', 'Lower Primary', config.feeAmounts)}
          ${feeInput('upper_primary', 'Upper Primary', config.feeAmounts)}
          ${feeInput('junior', 'Junior School', config.feeAmounts)}
          ${feeInput('senior', 'Senior School', config.feeAmounts)}
        </div>
      </div>

      <div>
        <h4>Next Term</h4>
        <div class="settings-fields">
          <label>
            <span class="field-label">Next Term Name</span>
            <input name="nextTermName"
                   value="${safe(config.nextTermName)}" />
          </label>
          <label>
            <span class="field-label">Next Term Begins</span>
            <input name="nextTermBegins" type="date"
                   value="${safe(config.nextTermBegins)}" />
          </label>
          <label>
            <span class="field-label">Next Term Ends</span>
            <input name="nextTermEnds" type="date"
                   value="${safe(config.nextTermEnds)}" />
          </label>
        </div>
      </div>

      <div>
        <h4>Next Term Fees (KES)</h4>
        <div class="settings-fields">
          ${feeInput('lower_primary', 'Lower Primary', config.nextTermFeeAmounts, 'nextFee_')}
          ${feeInput('upper_primary', 'Upper Primary', config.nextTermFeeAmounts, 'nextFee_')}
          ${feeInput('junior', 'Junior School', config.nextTermFeeAmounts, 'nextFee_')}
          ${feeInput('senior', 'Senior School', config.nextTermFeeAmounts, 'nextFee_')}
        </div>
      </div>

      <div>
        <button class="btn-primary" type="submit">
          ${iconHTML('save', 15)}
          Save School Configuration
        </button>
      </div>
    </form>
  `;

  function feeInput(key, label, amounts = {}, prefix = '') {
    const value = amounts?.[key] ?? '';
    return `
      <label>
        <span class="field-label">${label}</span>
        <input name="${prefix}${key}" type="number" min="0" step="1"
               value="${safe(value)}" />
      </label>
    `;
  }

  const form = card.querySelector('[data-school-config-form]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const data = new FormData(form);
    const read = (name) => String(data.get(name) ?? '').trim();

    const feeAmounts = {};
    const nextTermFeeAmounts = {};

    for (const level of ['lower_primary', 'upper_primary', 'junior', 'senior']) {
      const current = read(level);
      const next = read(`nextFee_${level}`);

      if (current !== '') feeAmounts[level] = Number(current);
      if (next !== '') nextTermFeeAmounts[level] = Number(next);
    }

    const payload = {
      schoolName: read('schoolName'),
      email: read('email'),
      phone: read('phone'),
      address: read('address'),
      termStart: read('termStart'),
      termEnd: read('termEnd'),
      nextTermName: read('nextTermName'),
      nextTermBegins: read('nextTermBegins'),
      nextTermEnds: read('nextTermEnds'),
      feeAmounts,
      nextTermFeeAmounts,
    };

    try {
      await updateSchoolConfig(user, payload, schoolId);
      showToast('School configuration saved.', 'success');
    } catch (error) {
      showToast(error?.message || 'Unable to save school configuration.', 'danger');
    }
  });

  page.appendChild(card);
}

export function renderAttendanceGeofence(page, user, schoolId, config = {}) {
  const location = config.location || {};
  const card = document.createElement('section');
  card.className = 'settings-card';

  card.innerHTML = `
    <h3>Staff Attendance Location</h3>
    <p class="hint">
      Configure the permitted location and radius for staff attendance.
    </p>
    <form class="settings-fields" data-geofence-form>
      <label>
        <span class="field-label">Latitude</span>
        <input name="latitude" type="number" step="any"
               value="${safe(location.latitude ?? '')}" />
      </label>
      <label>
        <span class="field-label">Longitude</span>
        <input name="longitude" type="number" step="any"
               value="${safe(location.longitude ?? '')}" />
      </label>
      <label>
        <span class="field-label">Allowed Radius (metres)</span>
        <input name="radiusMeters" type="number" min="10"
               value="${safe(location.radiusMeters ?? 150)}" />
      </label>
      <div class="settings-fields">
        <button type="button" class="btn-secondary" data-use-current-location>
          ${iconHTML('map-pin', 15)}
          <span>Use My Current Location</span>
        </button>
        <button type="submit" class="btn-primary">
          ${iconHTML('lock', 15)}
          Save Location
        </button>
      </div>
    </form>
  `;

  const form = card.querySelector('[data-geofence-form]');

  card.querySelector('[data-use-current-location]').addEventListener('click', async () => {
    try {
      const { getCurrentPosition } = await import('../../core/geolocation.js');
      const position = await getCurrentPosition();

      form.elements.latitude.value = position.latitude;
      form.elements.longitude.value = position.longitude;
      showToast('Current location captured.', 'success');
    } catch (error) {
      showToast(error?.message || 'Unable to get your current location.', 'danger');
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const latitude = Number(form.elements.latitude.value);
    const longitude = Number(form.elements.longitude.value);
    const radiusMeters = Number(form.elements.radiusMeters.value);

    if (
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(radiusMeters) || radiusMeters < 10
    ) {
      showToast('Enter valid coordinates and a radius of at least 10 metres.', 'warning');
      return;
    }

    try {
      await updateSchoolConfig(user, {
        location: { latitude, longitude, radiusMeters },
      }, schoolId);

      showToast('Attendance location saved.', 'success');
    } catch (error) {
      showToast(error?.message || 'Unable to save attendance location.', 'danger');
    }
  });

  page.appendChild(card);
}

export function renderCloudSyncSettings(page, user, config = {}, onConnected = null) {
  const card = document.createElement('section');
  card.className = 'settings-card';

  const detectedUrl = config.postgresApiUrl || getApiUrl() || resolveApiUrl() || '';

  card.innerHTML = `
    <h3>Cloud Sync Provider</h3>
    <p class="hint">
      Configure the cloud service used to synchronize school data. PostgreSQL is the supported cloud provider.
      Firebase sync is temporarily unavailable until Firebase Authentication and server-enforced school-tenant security rules are configured.
    </p>
    <form class="settings-form-grid" data-cloud-provider-form>
      <div class="settings-fields">
        <label>
          <span class="field-label">Cloud Sync Provider</span>
          <select name="cloudProvider">
            <option value="none">None</option>
            <option value="firebase" disabled>Firebase (temporarily unavailable)</option>
            <option value="postgres">PostgreSQL Backend</option>
          </select>
        </label>
        <label>
          <span class="field-label">API URL</span>
          <input name="postgresApiUrl" type="url"
                 placeholder="https://your-api.example.com"
                 value="${safe(detectedUrl)}" />
        </label>
      </div>
      <button class="btn-primary" type="submit">
        ${iconHTML('cloud', 15)}
        Save Cloud Settings
      </button>
    </form>

    <div class="settings-connection">
      <h4>PostgreSQL Connection</h4>
      <p class="hint">Connect this application to the configured backend.</p>
      <form class="settings-fields" data-cloud-connect-form>
        <label>
          <span class="field-label">Email</span>
          <input name="email" type="email" required
                 value="${safe(user?.email || '')}" />
        </label>
        <label>
          <span class="field-label">Password</span>
          <input name="password" type="password" required
                 autocomplete="current-password" />
        </label>
        <button class="btn-secondary" type="submit">
          ${iconHTML('plug', 15)}
          Connect to PostgreSQL Backend
        </button>
      </form>
    </div>
  `;

  const providerForm = card.querySelector('[data-cloud-provider-form]');
  providerForm.elements.cloudProvider.value =
    config.cloudProvider || (detectedUrl ? 'postgres' : 'none');

  providerForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const cloudProvider = providerForm.elements.cloudProvider.value;
    const postgresApiUrl = providerForm.elements.postgresApiUrl.value.trim();

    if (cloudProvider === 'firebase') {
      showToast('Firebase sync is disabled until secure Firebase Authentication and school-level Firestore rules are configured. Select PostgreSQL Backend instead.', 'warning');
      return;
    }
    if (cloudProvider === 'postgres' && !postgresApiUrl) {
      showToast('Enter the PostgreSQL API URL.', 'warning');
      return;
    }

    try {
      await updateSchoolConfig(user, {
        cloudProvider,
        postgresApiUrl,
      });

      showToast('Cloud settings saved.', 'success');
    } catch (error) {
      showToast(error?.message || 'Unable to save cloud settings.', 'danger');
    }
  });

  const connectForm = card.querySelector('[data-cloud-connect-form]');

  connectForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const button = connectForm.querySelector('button[type="submit"]');
    const email = connectForm.elements.email.value.trim();
    const password = connectForm.elements.password.value;

    if (!password) {
      showToast('Enter your password.', 'warning');
      return;
    }

    button.disabled = true;

    try {
      const { setApiUrl, connectToServer } =
        await import('../../sync/postgres-client.js');

      const currentConfig = await getSchoolConfig(user);

      if (!currentConfig?.postgresApiUrl) {
        throw new Error('Configure the PostgreSQL API URL first.');
      }

      setApiUrl(currentConfig.postgresApiUrl);

      await connectToServer(email, password, user.schoolId || '');

      connectForm.elements.password.value = '';
      showToast('Connected to PostgreSQL backend.', 'success');

      if (typeof onConnected === 'function') {
        await onConnected();
      }
    } catch (error) {
      showToast(error?.message || 'Unable to connect to PostgreSQL backend.', 'danger');
    } finally {
      button.disabled = false;
    }
  });

  page.appendChild(card);
}
