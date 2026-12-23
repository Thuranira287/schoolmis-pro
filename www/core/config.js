const STORAGE_KEY = 'mis_pg_api_url';

export function getStoredApiUrl() {
  try {
    return (localStorage.getItem(STORAGE_KEY) || '').replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function setStoredApiUrl(url) {
  if (!url) return;
  try {
    localStorage.setItem(STORAGE_KEY, String(url).replace(/\/$/, ''));
  } catch { /*.....*/ }
}

export function resolveDefaultApiUrl() {
  const stored = getStoredApiUrl();
  if (stored) return stored;

  try {
    if (typeof window !== 'undefined' && window.__SCHOOLMIS_API_URL__) {
      return String(window.__SCHOOLMIS_API_URL__).replace(/\/$/, '');
    }
  } catch {/******/ }

  try {
    const meta = typeof document !== 'undefined'
      && document.querySelector('meta[name="schoolmis-api-url"]');
    if (meta?.content && !/YOUR-API-HOST/i.test(meta.content)) {
      return String(meta.content).replace(/\/$/, '');
    }
  } catch {/******/}

  try {
    if (typeof location !== 'undefined' && location.origin && location.protocol !== 'file:') {
      return `${location.origin.replace(/\/$/, '')}/api`;
    }
  } catch {/******/}

  return '';
}

//Async discovery
export async function discoverApiUrl() {
  let base = resolveDefaultApiUrl();
  if (base) {
    try {
      const res = await fetch(`${base}/public-config`, { method: 'GET' });
      if (res.ok) {
        const data = await res.json();
        if (data.publicApiUrl) {
          setStoredApiUrl(data.publicApiUrl);
          return String(data.publicApiUrl).replace(/\/$/, '');
        }
      }
    } catch { /******/ }
    return base;
  }
  return '';
}
