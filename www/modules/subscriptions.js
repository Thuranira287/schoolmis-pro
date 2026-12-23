import { apiFetch } from '../sync/postgres-client.js';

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
