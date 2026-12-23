export const PLAN_FEATURES = {
  trial: {
    label: 'Trial',
    maxStudents: 10_000,
    maxTeachers: 500,
    sbaImport: true,
    analytics: true,
    cloudSync: true,
    advancedReports: true,
    qrTransfer: true
  },
  basic: {
    label: 'Basic',
    maxStudents: 500,
    maxTeachers: 40,
    sbaImport: false,
    analytics: true,
    cloudSync: true,
    advancedReports: false,
    qrTransfer: true
  },
  premium: {
    label: 'Premium',
    maxStudents: 10_000,
    maxTeachers: 500,
    sbaImport: true,
    analytics: true,
    cloudSync: true,
    advancedReports: true,
    qrTransfer: true
  }
};

export function featuresForPlan(plan) {
  return PLAN_FEATURES[plan] || PLAN_FEATURES.basic;
}

export function assertFeature(plan, featureKey) {
  const features = featuresForPlan(plan);
  if (!features[featureKey]) {
    const err = new Error(`The ${features.label || plan} plan does not include “${featureKey}”. Upgrade to Premium.`);
    err.statusCode = 402;
    err.code = 'PLAN_FEATURE';
    throw err;
  }
  return true;
}

export function assertWithinLimit(plan, limitKey, currentCount) {
  const features = featuresForPlan(plan);
  const max = features[limitKey];
  if (typeof max === 'number' && currentCount >= max) {
    const err = new Error(`Plan limit reached for ${limitKey.replace(/^max/, '').toLowerCase()} (${max}). Upgrade your subscription.`);
    err.statusCode = 402;
    err.code = 'PLAN_LIMIT';
    throw err;
  }
}
