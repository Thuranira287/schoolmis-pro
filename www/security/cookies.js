function isFileProtocol() {
  return typeof location !== 'undefined' && location.protocol === 'file:';
}

function isSecureContext() {
  return typeof location !== 'undefined' && location.protocol === 'https:';
}

export function setCookie(name, value, { maxAgeSeconds } = {}) {
  if (isFileProtocol()) {
    localStorage.setItem(name, value);
    return;
  }
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Strict'];
  if (maxAgeSeconds) parts.push(`Max-Age=${maxAgeSeconds}`);
  if (isSecureContext()) parts.push('Secure');
  document.cookie = parts.join('; ');
}

export function getCookie(name) {
  if (isFileProtocol()) {
    return localStorage.getItem(name);
  }
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const cookie of cookies) {
    const eq = cookie.indexOf('=');
    if (eq === -1) continue;
    if (cookie.slice(0, eq) === name) return decodeURIComponent(cookie.slice(eq + 1));
  }
  return null;
}

export function deleteCookie(name) {
  if (isFileProtocol()) {
    localStorage.removeItem(name);
    return;
  }
  document.cookie = `${name}=; Path=/; SameSite=Strict; Max-Age=0`;
}
