(function attachSchoolMisCachePolicy(root) {
  function shouldCacheRequest(request, origin) {
    if (!request || request.method !== 'GET') return false;

    let url;
    try {
      url = new URL(request.url, origin);
    } catch {
      return false;
    }

    if (url.origin !== origin) return false;

    const headers = request.headers;
    if (headers?.has?.('Authorization')) return false;

    const accept = headers?.get?.('Accept') || '';
    if (/application\/(?:[a-z0-9.+-]*\+)?json/i.test(accept)) return false;

    const cacheControl = headers?.get?.('Cache-Control') || '';
    if (/\b(?:no-store|private)\b/i.test(cacheControl)) return false;

    const path = url.pathname;
    if (/^\/(?:api|auth|sync|students|teachers|marks|attendance|payments|users|settings)(?:\/|$)/i.test(path)) {
      return false;
    }

    if (path === '/' || path === '/index.html' || path === '/schools/') {
      return true;
    }

    return /\.(?:html|js|mjs|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|json)$/i.test(path);
  }

  function shouldCacheResponse(response) {
    if (!response || response.status !== 200 || response.type === 'opaque') {
      return false;
    }

    const headers = response.headers;
    const cacheControl = headers?.get?.('Cache-Control') || '';
    if (/\b(?:no-store|private)\b/i.test(cacheControl)) return false;

    const vary = headers?.get?.('Vary') || '';
    if (vary.trim() === '*') return false;

    return true;
  }

  root.SchoolMisCachePolicy = Object.freeze({
    shouldCacheRequest,
    shouldCacheResponse
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.SchoolMisCachePolicy;
  }
})(typeof self !== 'undefined' ? self : globalThis);
