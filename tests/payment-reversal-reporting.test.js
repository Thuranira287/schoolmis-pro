import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateTermFees } from '../www/modules/report-fees.js';

test('term balances use net payments after partial and full reversals', () => {
  const payments = [
    {
      amount: 12000,
      net_amount: 7000,
      term: 'Term 1 2027',
      paidAt: '2027-01-10T09:00:00.000Z'
    },
    {
      amount: 5000,
      net_amount: 1000,
      term: 'Term 2 2027',
      paidAt: '2027-05-10T09:00:00.000Z'
    }
  ];

  const termOne = calculateTermFees(payments, 'Term 1 2027', 10000);
  assert.equal(termOne.paid, 7000);
  assert.equal(termOne.balance, 3000);
  assert.equal(termOne.credit, 0);

  const termTwo = calculateTermFees(payments, 'Term 2 2027', 10000);
  assert.equal(termTwo.paid, 1000);
  assert.equal(termTwo.balance, 9000);
  assert.equal(termTwo.credit, 0);
});

test('legacy offline payment rows without reversal metadata retain their original amount', () => {
  const result = calculateTermFees([
    { amount: 2500, term: 'Term 1 2027', paidAt: '2027-01-10T09:00:00.000Z' }
  ], 'Term 1 2027', 5000);

  assert.equal(result.paid, 2500);
  assert.equal(result.balance, 2500);
});
