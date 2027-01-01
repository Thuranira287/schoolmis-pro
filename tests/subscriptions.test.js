import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSubscriptionPlan } from '../www/modules/subscriptions.js';

test('normalizes API plan identifiers into the Command Center id/name contract', () => {
  assert.deepEqual(
    normalizeSubscriptionPlan({ plan: 'basic', monthly_price_kes: 1000 }),
    { plan: 'basic', id: 'basic', name: 'Basic', monthly_price_kes: 1000 }
  );
  assert.deepEqual(
    normalizeSubscriptionPlan({ plan: 'premium', monthly_price_kes: '2000' }),
    { plan: 'premium', id: 'premium', name: 'Premium', monthly_price_kes: 2000 }
  );
});

test('accepts the legacy id field while retaining the canonical plan identifier', () => {
  assert.deepEqual(
    normalizeSubscriptionPlan({ id: 'basic', monthlyPriceKes: 1500 }),
    { id: 'basic', plan: 'basic', name: 'Basic', monthlyPriceKes: 1500, monthly_price_kes: 1500 }
  );
});

test('rejects unknown plans and malformed values instead of rendering arbitrary plan controls', () => {
  assert.equal(normalizeSubscriptionPlan({ plan: 'enterprise', monthly_price_kes: 5000 }), null);
  assert.equal(normalizeSubscriptionPlan(null), null);
  assert.equal(normalizeSubscriptionPlan({ plan: 'basic', monthly_price_kes: 'not-a-price' }).monthly_price_kes, null);
  assert.equal(normalizeSubscriptionPlan({ plan: 'premium', monthly_price_kes: -1 }).monthly_price_kes, null);
});
