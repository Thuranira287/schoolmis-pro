// Uses native WebCrypto — no libraries needed
const CRYPTO_KEY_NAME = 'mis_enc_key';

async function getOrCreateKey() {
  const stored = localStorage.getItem(CRYPTO_KEY_NAME);
  if (stored) {
    const raw = Uint8Array.from(atob(stored), c => c.charCodeAt(0));
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const exported = await crypto.subtle.exportKey('raw', key);
  localStorage.setItem(CRYPTO_KEY_NAME, btoa(String.fromCharCode(...new Uint8Array(exported))));
  return key;
}

export async function encryptData(plaintext) {
  const key = await getOrCreateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return btoa([...new Uint8Array(iv), ...new Uint8Array(enc)].join(','));
}

export async function decryptData(ciphertext) {
  const key = await getOrCreateKey();
  const bytes = Uint8Array.from(atob(ciphertext).split(',').map(Number));
  const iv = bytes.slice(0, 12);
  const data = bytes.slice(12);
  const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
  return new TextDecoder().decode(dec);
}
