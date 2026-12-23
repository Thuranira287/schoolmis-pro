const KEY = 'smp_theme';

export function getThemePreference() {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'dark' || v === 'light' || v === 'system') return v;
  } catch { /**/ }
  return 'system';
}

export function getTheme() {
  const pref = getThemePreference();
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function setTheme(theme) {
  const t = theme === 'dark' || theme === 'light' || theme === 'system' ? theme : 'system';
  try { localStorage.setItem(KEY, t); } catch { /* ignore */ }
  applyTheme();
  return t;
}

export function applyTheme() {
  const resolved = getTheme();
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', resolved);
  }
  return resolved;
}

export function toggleTheme() {
  return setTheme(getTheme() === 'dark' ? 'light' : 'dark');
}

export function watchSystemTheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (getThemePreference() === 'system') applyTheme();
  };
  if (mq.addEventListener) mq.addEventListener('change', onChange);
  else if (mq.addListener) mq.addListener(onChange);
}
