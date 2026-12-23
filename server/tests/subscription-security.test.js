import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMpesaCode, hashTransactionCode, safeTokenEquals, darajaResultMatches, darajaConversationMatches } from '../src/utils/subscription-security.js';

test('M-Pesa transaction codes normalize case and whitespace', () => {
  assert.equal(normalizeMpesaCode(' abC 123xy9 '), 'ABC123XY9');
  assert.equal(hashTransactionCode('abc123xy9'), hashTransactionCode(' ABC123XY9 '));
});

test('M-Pesa transaction codes reject malformed values', () => {
  for (const value of ['', 'ABC 12', '1234567', 'TOO-LONG-TRANSACTION', 'ABC123!@#']) {
    assert.throws(() => normalizeMpesaCode(value));
  }
});

test('callback capability token requires a 32-character secret and constant-time comparison', () => {
  const secret = 'a'.repeat(48);
  assert.equal(safeTokenEquals(secret, secret), true);
  assert.equal(safeTokenEquals(secret.slice(1), secret), false);
  assert.equal(safeTokenEquals('short', 'short'), false);
});

test('Daraja result only matches when result, receipt and amount all match', () => {
  const code = 'QWERTY1234';
  const expectedCodeHash = hashTransactionCode(code);
  const base = { resultCode: 0, amount: 1500, receipt: code, expectedAmount: 1500, expectedCodeHash };
  assert.equal(darajaResultMatches(base), true);
  assert.equal(darajaResultMatches({ ...base, amount: 1499 }), false);
  assert.equal(darajaResultMatches({ ...base, receipt: 'DIFFERENT123' }), false);
  assert.equal(darajaResultMatches({ ...base, resultCode: 1 }), false);
});

test('Daraja callbacks require both exact server-issued conversation identifiers', () => {
  const payment = { daraja_conversation_id: 'conv-1', daraja_originator_conversation_id: 'origin-1' };
  assert.equal(darajaConversationMatches(payment, { ConversationID: 'conv-1', OriginatorConversationID: 'origin-1' }), true);
  assert.equal(darajaConversationMatches(payment, { ConversationID: 'conv-1' }), false);
  assert.equal(darajaConversationMatches({ ...payment, daraja_conversation_id: null }, { ConversationID: 'conv-1', OriginatorConversationID: 'origin-1' }), false);
});
