import 'fake-indexeddb/auto';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';

const testLicenceKeys = crypto.generateKeyPairSync('ed25519');

globalThis.__SMP_TEST_LICENCE_PUBLIC_KEY_SPKI_B64 =
  testLicenceKeys.publicKey.export({
    type: 'spki',
    format: 'der'
  }).toString('base64');

globalThis.__SMP_TEST_LICENCE_PRIVATE_KEY_PEM =
  testLicenceKeys.privateKey.export({
    type: 'pkcs8',
    format: 'pem'
  });

function makeStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
}

if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = makeStorage();
}
if (typeof globalThis.sessionStorage === 'undefined') {
  globalThis.sessionStorage = makeStorage();
}
if (typeof globalThis.document === 'undefined') {
  const cookieJar = new Map();
  globalThis.document = {
    addEventListener: () => {},
    get cookie() {
      return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    set cookie(cookieString) {
      const [pair, ...attrs] = cookieString.split(';').map(s => s.trim());
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const isDeletion = attrs.some(a => /^max-age=0$/i.test(a));
      if (isDeletion) cookieJar.delete(name);
      else cookieJar.set(name, value);
    }
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}

export async function resetTestEnvironment() {
  const { IDBFactory } = await import('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
}
