import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTermFees, normalizeTerm, termsMatch } from '../www/modules/report-fees.js';

test('normalizes whitespace and compares complete term labels', () => {
  assert.equal(normalizeTerm(' Term   1 2026 '), 'term 1 2026');
  assert.equal(termsMatch('Term 1 2026', 'term 1 2026'), true);
  assert.equal(termsMatch('Term 1 2026', 'Term 1 2025'), false);
});

test('calculates outstanding balance in selected term', () => {
  const payments = [
    { term: 'Term 1 2026', amount: 10000, paidAt: '2026-02-01' },
    { term: 'Term 2 2026', amount: 6000, paidAt: '2026-06-01' }
  ];
  assert.deepEqual(calculateTermFees(payments, 'Term 2 2026', 10000), {
    balance: 4000, credit: 0, paid: 6000, termFee: 10000
  });
});

test('carries previous-term overpayment forward as credit', () => {
  const payments = [
    { term: 'Term 1 2026', amount: 12000, paidAt: '2026-02-01' },
    { term: 'Term 2 2026', amount: 6000, paidAt: '2026-06-01' }
  ];
  assert.deepEqual(calculateTermFees(payments, 'Term 2 2026', 10000), {
    balance: 2000, credit: 0, paid: 6000, termFee: 10000
  });
});

test('reports selected-term credit after full payment and prior credit', () => {
  const payments = [
    { term: 'Term 1 2026', amount: 13000, paidAt: '2026-02-01' },
    { term: 'Term 2 2026', amount: 10000, paidAt: '2026-06-01' }
  ];
  assert.deepEqual(calculateTermFees(payments, 'Term 2 2026', 10000), {
    balance: 0, credit: 3000, paid: 10000, termFee: 10000
  });
});

test('does not apply later-term payments to an earlier report', () => {
  const payments = [
    { term: 'Term 1 2026', amount: 4000, paidAt: '2026-02-01' },
    { term: 'Term 2 2026', amount: 10000, paidAt: '2026-06-01' },
    { term: 'Term 3 2026', amount: 10000, paidAt: '2026-10-01' }
  ];
  assert.deepEqual(calculateTermFees(payments, 'Term 1 2026', 10000), {
    balance: 6000, credit: 0, paid: 4000, termFee: 10000
  });
});

test('returns full fee when selected term has no payment records', () => {
  assert.deepEqual(calculateTermFees([], 'Term 3 2026', 8500), {
    balance: 8500, credit: 0, paid: 0, termFee: 8500
  });
});

test('deduplicates normalized duplicate term labels', () => {
  const payments = [
    { term: 'Term 1 2026', amount: 5000, paidAt: '2026-02-01' },
    { term: ' term 1   2026 ', amount: 5000, paidAt: '2026-02-02' }
  ];
  assert.deepEqual(calculateTermFees(payments, 'TERM 1 2026', 10000), {
    balance: 0, credit: 0, paid: 10000, termFee: 10000
  });
});
