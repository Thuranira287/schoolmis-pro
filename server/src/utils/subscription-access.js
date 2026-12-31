export function isBillingRoute(baseUrl, path, method = 'GET') {
  const verb = String(method).toUpperCase();
  if (baseUrl === '/auth' && verb === 'POST' && path === '/change-password') return true;
  if (baseUrl === '/school-deletion') {
    if (verb === 'POST' && path === '/request') return true;
    if (verb === 'GET' && ['/request', '/notifications'].includes(path)) return true;
  }
  if (baseUrl !== '/subscriptions') return false;
  if (verb === 'GET' && ['/me', '/plans', '/dashboard', '/events', '/payments/pending', '/licence', '/plan-features'].includes(path)) return true;
  if (verb === 'POST' && path === '/payments') return true;
  return verb === 'PATCH' && /^\/payments\/[0-9a-f-]{36}\/review$/i.test(path);
}

export function getSubscriptionAccess(school, now = Date.now()) {
  if (!school || school.active === false || school.status === 'suspended' || school.status === 'trial_expired') {
    return { allowed: false, reason: 'suspended' };
  }
  if (school.plan === 'trial') {
    const expiry = school.trial_ends_at ? new Date(school.trial_ends_at).getTime() : NaN;
    return Number.isFinite(expiry) && expiry > now
      ? { allowed: true, expiresAt: school.trial_ends_at, plan: 'trial' }
      : { allowed: false, reason: 'trial_expired', expiresAt: school.trial_ends_at || null };
  }
  if (school.plan === 'basic' || school.plan === 'premium') {
    const expiry = school.subscription_expires_at ? new Date(school.subscription_expires_at).getTime() : NaN;
    return Number.isFinite(expiry) && expiry > now
      ? { allowed: true, expiresAt: school.subscription_expires_at, plan: school.plan }
      : { allowed: false, reason: 'subscription_expired', expiresAt: school.subscription_expires_at || null };
  }
  return { allowed: false, reason: 'invalid_plan' };
}
