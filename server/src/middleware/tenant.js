import { withSuperAdminContext } from '../db.js';
import { getSubscriptionAccess, isBillingRoute } from '../utils/subscription-access.js';

export async function applyTenant(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not authenticated.' });
  if (req.user.role === 'super_admin') {
    req.tenant = { schoolId: null, isSuperAdmin: true };
    return next();
  }
  const schoolId = req.user.schoolId;
  if (!schoolId) return res.status(403).json({ error: 'This account is not linked to a school.' });
  try {
    const school = await withSuperAdminContext(client => client.query(
      `SELECT admin_key,active,status,plan,trial_ends_at,subscription_expires_at
       FROM schools WHERE admin_key=$1`, [schoolId]
    ).then(result => result.rows[0] || null));
    const access = getSubscriptionAccess(school);
    req.tenant = { schoolId, isSuperAdmin: false };
    req.subscriptionAccess = access;
    if (!access.allowed && !isBillingRoute(req.baseUrl, req.path, req.method)) {
      return res.status(access.reason === 'suspended' ? 403 : 402).json({
        error: access.reason === 'suspended'
          ? 'This school account is suspended. Contact the platform administrator.'
          : 'Subscription expired. Renew the school subscription to restore cloud access.',
        subscriptionExpired: access.reason !== 'suspended',
        subscription: access
      });
    }
    return next();
  } catch (error) {
    return next(error);
  }
}
