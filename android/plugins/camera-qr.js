const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

// QR SCANNING
export async function scanQRCode() {
  if (!isNative) {
    return prompt('Paste QR data (web fallback):');
  }
  const { BarcodeScanner } = await import('@capacitor/barcode-scanner');
  await BarcodeScanner.checkPermission({ force: true });
  BarcodeScanner.hideBackground();
  document.body.classList.add('scanner-active');
  const result = await BarcodeScanner.startScan();
  BarcodeScanner.showBackground();
  document.body.classList.remove('scanner-active');
  return result.hasContent ? result.content : null;
}
