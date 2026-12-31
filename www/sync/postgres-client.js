import { resolveDefaultApiUrl, discoverApiUrl, setStoredApiUrl, getStoredApiUrl } from '../core/config.js';

const TOKEN_KEY = 'mis_pg_token';
const TOKEN_IDENTITY_KEY = 'mis_pg_token_identity';

export function getApiUrl() {
  return getStoredApiUrl() || resolveDefaultApiUrl() || '';
}

export function resolveApiUrl() {
  return getApiUrl();
}

export function assertSecureApiUrl(apiUrl) {
  let parsed;
  try {
    parsed = new URL(apiUrl);
  } catch {
    throw new Error('The cloud API URL is invalid.');
  }
  const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
  if (parsed.protocol !== 'https:' && !localHosts.has(parsed.hostname)) {
    throw new Error('Cloud login requires HTTPS. Configure an HTTPS API URL before sending account credentials.');
  }
  return parsed;
}

export function setApiUrl(url) {
  setStoredApiUrl(url);
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function getTokenIdentity() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_IDENTITY_KEY) || 'null');
  } catch {
    return null;
  }
}

export function setToken(token, identity = null) {
  localStorage.setItem(TOKEN_KEY, token);
  if (identity && typeof identity === 'object') {
    localStorage.setItem(TOKEN_IDENTITY_KEY, JSON.stringify({
      email: String(identity.email || '').toLowerCase(),
      role: identity.role || '',
      schoolId: identity.school_id ?? identity.schoolId ?? null
    }));
  } else {
    localStorage.removeItem(TOKEN_IDENTITY_KEY);
  }
}

export function clearConnection() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_IDENTITY_KEY);
}

export function clearAllCloudConfig() {
  clearConnection();
  try { localStorage.removeItem('mis_pg_api_url'); } catch { /* ignore */ }
}

export function isConfigured() {
  return !!(resolveApiUrl() && getToken());
}

export async function ensureApiUrl() {
  const url = await discoverApiUrl();
  if (url) setApiUrl(url);
  return url;
}

export async function isApiReachable(apiUrl = resolveApiUrl(), timeoutMs = 4000) {
  if (!apiUrl) return false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiUrl}/health`, { method: 'GET', signal: controller?.signal });
    return !!res;
  } catch {
    try {
      await fetch(`${apiUrl}/public-config`, { method: 'GET', signal: controller?.signal });
      return true;
    } catch {
      return false;
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function connectToServer(email, password, schoolId) {
  const apiUrl = (await ensureApiUrl()) || resolveApiUrl();
  if (!apiUrl) throw new Error('Cloud API URL is not configured. Set PUBLIC_API_URL on the server and restart the API.');
  assertSecureApiUrl(apiUrl);
  setApiUrl(apiUrl);
  const res = await fetch(`${apiUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, schoolId })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Cloud sync login failed.');
  setToken(body.token, body.user);
  return { ...body.user, billingOnly: !!body.billingOnly };
}

export async function apiFetch(path, options = {}) {
  const apiUrl = resolveApiUrl();
  const token = getToken();
  if (!apiUrl || !token) {
    const err = new Error('Cloud sync is not configured for this school yet.');
    err.notConfigured = true;
    throw err;
  }
  assertSecureApiUrl(apiUrl);
  const res = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  if (res.status === 401) {
    clearConnection();
    const err = new Error('Cloud sync session expired — reconnect in Settings.');
    err.notConfigured = true;
    throw err;
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(body.error || `Cloud sync request failed (${res.status}).`);
    error.status = res.status;
    error.code = body.code;
    throw error;
  }
  return body;
}
