import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('security/cookies.js — file:// fallback (Electron)', () => {
  test('on file:// protocol, setCookie/getCookie/deleteCookie use localStorage and never touch document.cookie', async () => {
    globalThis.location = { protocol: 'file:' };
    const store = new Map();
    globalThis.localStorage = {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    };
    globalThis.document = { cookie: '' };

    const { setCookie, getCookie, deleteCookie } = await import('../www/security/cookies.js?file-branch');

    setCookie('mis_session', JSON.stringify({ role: 'super_admin' }), { maxAgeSeconds: 3600 });
    assert.equal(document.cookie, '', 'document.cookie must stay untouched on file:// — this is the whole point of the fallback');
    assert.equal(store.get('mis_session'), JSON.stringify({ role: 'super_admin' }));

    assert.equal(getCookie('mis_session'), JSON.stringify({ role: 'super_admin' }));

    deleteCookie('mis_session');
    assert.equal(getCookie('mis_session'), null);
    assert.equal(store.has('mis_session'), false);
  });

  test('on https:// protocol, the same API uses real cookies, not localStorage', async () => {
    globalThis.location = { protocol: 'https:' };
    let localStorageTouched = false;
    globalThis.localStorage = {
      getItem: () => { localStorageTouched = true; return null; },
      setItem: () => { localStorageTouched = true; },
      removeItem: () => { localStorageTouched = true; }
    };
    const cookieJar = new Map();
    globalThis.document = {
      get cookie() { return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; '); },
      set cookie(str) {
        const [pair, ...attrs] = str.split(';').map(s => s.trim());
        const eq = pair.indexOf('=');
        const name = pair.slice(0, eq);
        const isDeletion = attrs.some(a => /^max-age=0$/i.test(a));
        if (isDeletion) cookieJar.delete(name); else cookieJar.set(name, pair.slice(eq + 1));
      }
    };

    const { setCookie, getCookie } = await import('../www/security/cookies.js?https-branch');

    setCookie('mis_session', 'abc', { maxAgeSeconds: 3600 });
    assert.equal(localStorageTouched, false, 'localStorage must not be touched on https://');
    assert.ok(document.cookie.includes('mis_session=abc'));
    assert.equal(getCookie('mis_session'), 'abc');
  });
});
