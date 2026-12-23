import test from 'node:test';
import assert from 'node:assert/strict';
import { getSubscriptionAccess, isBillingRoute } from '../src/utils/subscription-access.js';

const now = Date.parse('2026-11-16T08:00:00Z');

test('valid trial and paid subscriptions allow cloud access', () => {
  assert.equal(getSubscriptionAccess({ active: true, status: 'active', plan: 'trial', trial_ends_at: '2026-11-17T08:00:00Z' }, now).allowed, true);
  assert.equal(getSubscriptionAccess({ active: true, status: 'active', plan: 'basic', subscription_expires_at: '2026-12-16T08:00:00Z' }, now).allowed, true);
});

test('expired, missing-expiry, invalid-plan and suspended subscriptions fail closed', () => {
  for (const school of [
    { active: true, status: 'active', plan: 'trial', trial_ends_at: '2026-11-15T08:00:00Z' },
    { active: true, status: 'active', plan: 'premium', subscription_expires_at: null },
    { active: true, status: 'active', plan: 'unknown' },
    { active: true, status: 'suspended', plan: 'premium', subscription_expires_at: '2027-01-01T00:00:00Z' },
    { active: true, status: 'trial_expired', plan: 'trial', trial_ends_at: '2027-01-01T00:00:00Z' },
    null
  ]) assert.equal(getSubscriptionAccess(school, now).allowed, false);
});

test('only subscription endpoints and password change are billing exceptions', () => {
  assert.equal(isBillingRoute('/subscriptions', '/me', 'GET'), true);
  assert.equal(isBillingRoute('/subscriptions', '/payments', 'POST'), true);
  assert.equal(isBillingRoute('/subscriptions', '/unregistered-route', 'GET'), false);
  assert.equal(isBillingRoute('/auth', '/change-password', 'POST'), true);
  assert.equal(isBillingRoute('/students', '/'), false);
  assert.equal(isBillingRoute('/auth', '/register'), false);
});
