function requiredEnv(name) {
  const v = process.env[name];
  if (!v) {
    const err = new Error(`${name} is not configured on the server.`);
    err.statusCode = 503;
    throw err;
  }
  return v;
}

export function isCloudinaryConfigured() {
  return !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
}

/**
 * @param {string} dataUrl - data:image/...;base64,...
 * @param {string} publicId - e.g. user UUID
 */
export async function uploadDataUrl(dataUrl, publicId) {
  if (!isCloudinaryConfigured()) {
    const err = new Error('Cloudinary is not configured. Set CLOUDINARY_* in server .env.');
    err.statusCode = 503;
    throw err;
  }
  const cloud = requiredEnv('CLOUDINARY_CLOUD_NAME');
  const apiKey = requiredEnv('CLOUDINARY_API_KEY');
  const apiSecret = requiredEnv('CLOUDINARY_API_SECRET');
  const folder = (process.env.CLOUDINARY_FOLDER || 'schoolmis-pro/avatars').replace(/\/$/, '');

  if (!dataUrl || !String(dataUrl).startsWith('data:image/')) {
    const err = new Error('Avatar must be an image data URL.');
    err.statusCode = 400;
    throw err;
  }
  // size guard (~1.5MB base64)
  if (dataUrl.length > 2_000_000) {
    const err = new Error('Image is too large. Use a photo under about 1 MB.');
    err.statusCode = 400;
    throw err;
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const public_id = `${folder}/${publicId}`.replace(/\/+/g, '/');
  const crypto = await import('node:crypto');
  const toSign = `public_id=${public_id}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');

  const body = new URLSearchParams();
  body.set('file', dataUrl);
  body.set('api_key', apiKey);
  body.set('timestamp', String(timestamp));
  body.set('public_id', public_id);
  body.set('signature', signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error?.message || 'Cloudinary upload failed.');
    err.statusCode = 502;
    throw err;
  }
  return json.secure_url || json.url;
}
