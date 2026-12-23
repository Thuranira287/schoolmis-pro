/**
 * Optional helpers for Electron / Capacitor.
 * Feature pages (notes, notice board, communication, archive, revision)
 * work fully without this module. Callers must try/catch or dynamic-import.
 */
export function isElectron() {
  return !!(typeof window !== 'undefined' && window.electronAPI?.isElectron);
}

export async function showNativeNotification(title, body, opts = {}) {
  try {
    if (isElectron() && window.electronAPI?.showNotification) {
      return await window.electronAPI.showNotification(title, body, opts);
    }
  } catch { /* ignore */ }
  try {
    const mod = await import('../../android/plugins/notifications.js').catch(() => null);
    if (mod?.sendLocalNotification) {
      await mod.sendLocalNotification(title, body);
      return true;
    }
  } catch { /* ignore */ }
  return false;
}
