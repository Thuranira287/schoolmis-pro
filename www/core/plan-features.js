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

export function assertClientFeature(plan, featureKey) {
  const features = featuresForPlan(plan);
  if (!features[featureKey]) {
    throw new Error(`Your ${features.label || plan} plan does not include this feature. Upgrade to Premium or renew your subscription.`);
  }
}

export function assertClientLimit(plan, limitKey, currentCount) {
  const features = featuresForPlan(plan);
  const max = features[limitKey];
  if (typeof max === 'number' && currentCount >= max) {
    throw new Error(`Plan limit reached (${limitKey}: ${max}). Upgrade your SchoolMIS Pro subscription.`);
  }
}
