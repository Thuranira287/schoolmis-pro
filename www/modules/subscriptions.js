import { apiFetch } from '../sync/postgres-client.js';

const PLAN_NAMES = Object.freeze({ basic: 'Basic', premium: 'Premium' });

/**
 * Normalize the server's plan identifier (plan) and the UI's stable id/name
 * contract. Older payloads using id are accepted during rolling deployments.
 */
export function normalizeSubscriptionPlan(plan) {
  if (!plan || typeof plan !== 'object') return null;
  const id = String(plan.id ?? plan.plan ?? '').trim().toLowerCase();
  if (!Object.hasOwn(PLAN_NAMES, id)) return null;

  const rawPrice = plan.monthly_price_kes ?? plan.monthlyPriceKes;
  const monthlyPriceKes = rawPrice == null ? null : Number(rawPrice);

  return {
    ...plan,
    id,
    plan: id,
    name: String(plan.name || PLAN_NAMES[id]),
    monthly_price_kes: Number.isSafeInteger(monthlyPriceKes) && monthlyPriceKes > 0
      ? monthlyPriceKes
      : null
  };
}

export const getSubscriptionPlans = () => apiFetch('/subscriptions/plans');
export const getMySubscription = () => apiFetch('/subscriptions/me');
export const submitSubscriptionPayment = (plan, transactionCode) => apiFetch('/subscriptions/payments', {
  method: 'POST', body: JSON.stringify({ plan, transactionCode })
});
export const updatePlanPrice = (plan, monthlyPriceKes) => apiFetch(`/subscriptions/plans/${encodeURIComponent(plan)}`, {
  method: 'PUT', body: JSON.stringify({ monthlyPriceKes })
});
export const getPendingSubscriptionPayments = () => apiFetch('/subscriptions/payments/pending');
export const reviewSubscriptionPayment = (id, decision, confirmedAmountKes, note) => apiFetch(`/subscriptions/payments/${encodeURIComponent(id)}/review`, {
  method: 'PATCH', body: JSON.stringify({ decision, confirmedAmountKes, note })
});
export const getSubscriptionEvents = () => apiFetch('/subscriptions/events');

export const getSubscriptionDashboard = () => apiFetch('/subscriptions/dashboard');

export const getLicence = (schoolId) => apiFetch('/subscriptions/licence' + (schoolId ? `?schoolId=${encodeURIComponent(schoolId)}` : ''));
export const getPlanFeatures = () => apiFetch('/subscriptions/plan-features');
