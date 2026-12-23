import { dbGet, dbPut } from './db.js';
import { getCurrentUser } from './auth.js';
import { setCookie } from '../security/cookies.js';
import { apiFetch, isConfigured, resolveApiUrl, getToken } from '../sync/postgres-client.js';

const SESSION_COOKIE = 'mis_session';
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
const MAX_DIM = 512;
const JPEG_QUALITY = 0.82;

function localAvatarKey(userId) {
  return `smp_avatar_${userId}`;
}

export function personIconSVG(size = 40) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
    <circle cx="12" cy="8" r="3.5"/>
    <path d="M5.5 19.5c1.8-3.2 4-4.8 6.5-4.8s4.7 1.6 6.5 4.8"/>
  </svg>`;
}

export function fileToAvatarDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith('image/')) {
      reject(new Error('Choose an image file (JPG, PNG, or WebP).'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('Image must be under 8 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
      };
      img.onerror = () => reject(new Error('Invalid image.'));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function patchSessionMeta(fields) {
  const user = getCurrentUser();
  if (!user) return null;
  const next = { ...user, ...fields };
  if (next.avatarUrl && String(next.avatarUrl).startsWith('data:')) {
    next.avatarUrl = 'local';
    next.avatar_url = 'local';
  }
  setCookie(SESSION_COOKIE, JSON.stringify(next), { maxAgeSeconds: SESSION_MAX_AGE_SECONDS });
  return getCurrentUser();
}

export async function persistLocalAvatar(userId, avatarUrl) {
  if (!userId) return null;
  try {
    if (avatarUrl && String(avatarUrl).startsWith('data:')) {
      localStorage.setItem(localAvatarKey(userId), avatarUrl);
    } else if (!avatarUrl) {
      localStorage.removeItem(localAvatarKey(userId));
    } else {
      localStorage.setItem(localAvatarKey(userId), avatarUrl);
    }
  } catch (err) {
    console.warn('Avatar localStorage failed', err);
  }
  try {
    const row = await dbGet('users', userId);
    if (row) {
      const stored = avatarUrl && String(avatarUrl).startsWith('data:') ? 'local' : avatarUrl;
      await dbPut('users', { ...row, avatarUrl: stored, avatar_url: stored });
    }
  } catch { /*----*/ }
  patchSessionMeta({ avatarUrl: avatarUrl && String(avatarUrl).startsWith('data:') ? 'local' : avatarUrl, avatar_url: avatarUrl && String(avatarUrl).startsWith('data:') ? 'local' : avatarUrl });
  return avatarUrl;
}

export async function uploadAvatar(file) {
  const user = getCurrentUser();
  if (!user) throw new Error('Not signed in.');
  const dataUrl = await fileToAvatarDataUrl(file);

  if (isConfigured() || (resolveApiUrl() && getToken())) {
    try {
      const updated = await apiFetch('/users/me/avatar', {
        method: 'POST',
        body: JSON.stringify({ dataUrl })
      });
      const url = updated.avatar_url || updated.avatarUrl;
      await persistLocalAvatar(user.id, url);
      return { mode: 'cloud', url, user: getCurrentUser() };
    } catch (err) {
      console.warn('Cloud avatar upload failed, using local', err.message);
    }
  }

  await persistLocalAvatar(user.id, dataUrl);
  return { mode: 'local', url: dataUrl, user: getCurrentUser() };
}

export async function clearAvatar() {
  const user = getCurrentUser();
  if (!user) throw new Error('Not signed in.');
  if (isConfigured() || (resolveApiUrl() && getToken())) {
    try { await apiFetch('/users/me/avatar', { method: 'DELETE' }); } catch { /* offline */ }
  }
  await persistLocalAvatar(user.id, null);
  return getCurrentUser();
}

export function avatarUrlOf(user) {
  if (!user) return null;
  const id = user.id;
  try {
    const local = id ? localStorage.getItem(localAvatarKey(id)) : null;
    if (local) return local;
  } catch { /******/ }
  const u = user.avatarUrl || user.avatar_url || null;
  if (u && u !== 'local' && !String(u).startsWith('data:')) return u;
  return null;
}

export function renderAvatarEl(user, size = 40) {
  const wrap = document.createElement('div');
  wrap.className = 'profile-avatar';
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  const url = avatarUrlOf(user);
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.width = size;
    img.height = size;
    wrap.appendChild(img);
  } else {
    wrap.innerHTML = personIconSVG(Math.round(size * 0.55));
    wrap.classList.add('profile-avatar-placeholder');
  }
  return wrap;
}
