// Existing shareFile kept; adds soft helpers for Communication page.
const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

export async function shareFile(title, text, url) {
  if (!isNative && navigator.share) {
    return navigator.share({ title, text, url });
  }
  if (!isNative) {
    if (url) window.open(url, '_blank', 'noopener');
    return;
  }
  const { Share } = await import('@capacitor/share');
  await Share.share({ title, text, url });
}

export async function shareText(title, text, url) {
  return shareFile(title, text, url);
}
